/**
 * Block Puzzle Blast - Core Tetris Game Engine (Pro Arcade Edition)
 * Manages game loop via requestAnimationFrame, delta-time gravity,
 * SRS rotations (CW & CCW) with wall kicks, lock delay, line clear handling,
 * 7-bag generation with 3-piece next queue, hold slot, T-Spin detection,
 * multiple game modes (Classic, Sprint, Ultra, Zen, Challenge, Daily),
 * session timers, achievements evaluation, and game state transitions.
 */

import { TetrisBoard } from './board.js';
import { BagRandomizer, getWallKicks, TETROMINOES, createTetrominoInstance } from './pieces.js';
import { TetrisScoring } from './scoring.js';
import { ControlsManager } from './controls.js';
import { Audio } from './audio.js';
import { Storage } from './storage.js';
import { LeaderboardAPI } from './leaderboard-api.js';
import { Auth } from './auth-service.js';

export const GAME_STATES = {
  READY: 'READY',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  GAMEOVER: 'GAMEOVER',
  VICTORY: 'VICTORY'
};

export const GAME_MODES = {
  CLASSIC: 'classic',
  SPRINT: 'sprint',
  ULTRA: 'ultra',
  ZEN: 'zen',
  CHALLENGE: 'challenge',
  DAILY: 'daily'
};

export class TetrisGameEngine {
  constructor(uiManager) {
    this.ui = uiManager;
    this.board = new TetrisBoard();
    this.scoring = new TetrisScoring(GAME_MODES.CLASSIC);
    this.bag = new BagRandomizer();

    this.state = GAME_STATES.READY;
    this.mode = GAME_MODES.CLASSIC;
    this.challengeConfig = null; // Current challenge mission if in Challenge mode

    // Active falling piece & queues
    this.activePiece = null;
    this.nextPieces = [];
    this.heldPiece = null;
    this.canHold = true;

    // Movement tracking for T-Spin & Finesse
    this.lastActionWasRotate = false;
    this.currentPieceMoves = 0;
    this.currentPieceRotations = 0;

    // Gravity & timing
    this.lastTime = 0;
    this.gravityTimer = 0;
    this.isSoftDropping = false;

    // Session timers (seconds & ms)
    this.sessionStartTime = 0;
    this.elapsedTimeSec = 0;
    this.ultraRemainingSec = 180; // 3 minutes for Ultra

    // Lock delay (500ms when piece is grounded)
    this.lockDelay = 500;
    this.lockTimer = 0;
    this.isGrounded = false;
    this.lockResetMoves = 0;
    this.maxLockResets = 15;

    // Animation loop reference
    this.rafId = null;
    this.isLineClearing = false;

    // Controls
    this.controls = new ControlsManager(this);
  }

  init() {
    this.ui.init();
    const boardWrapper = document.getElementById('board-wrapper');
    this.controls.init(boardWrapper);

    // Auto-pause when player leaves tab
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.isPlaying()) {
        this.togglePause();
      }
    });
  }

  isPlaying() {
    return this.state === GAME_STATES.PLAYING && !this.isLineClearing;
  }

  startNewGame(mode = GAME_MODES.CLASSIC, challengeConfig = null) {
    if (!Auth.isAuthenticated()) {
      console.warn('[Game] Unauthenticated game start blocked. Google sign-in required.');
      if (this.ui) {
        this.ui.showScreen('home');
        if (this.ui.authModal) {
          this.ui.renderAuthModal();
          this.ui.openModal(this.ui.authModal);
        }
      }
      return false;
    }

    this.mode = mode;
    this.challengeConfig = challengeConfig;

    this.board.reset();
    this.scoring.reset(mode);

    // Setup Bag Randomizer (seeded for Daily Challenge)
    if (mode === GAME_MODES.DAILY) {
      const today = new Date().toISOString().split('T')[0];
      this.bag.setSeed(`daily-${today}`);
    } else {
      this.bag.setSeed(null);
    }
    this.bag.reset();

    this.heldPiece = null;
    this.canHold = true;
    this.isLineClearing = false;
    this.lastActionWasRotate = false;

    // Initialize 3-piece next queue
    this.nextPieces = [
      this.bag.nextPiece(),
      this.bag.nextPiece(),
      this.bag.nextPiece()
    ];
    this.spawnNextPiece();

    this.state = GAME_STATES.PLAYING;
    this.gameSessionId = LeaderboardAPI.generateGameSessionId();
    this.lastTime = performance.now();
    this.sessionStartTime = performance.now();
    this.elapsedTimeSec = 0;
    this.ultraRemainingSec = 180;
    this.gravityTimer = 0;

    // Start background music if enabled
    Audio.startBgm();

    this.ui.updateDashboard(0, this.scoring.highScore, this.scoring.level, 0, 0, this.mode, {
      elapsedSec: 0,
      ultraRemainingSec: this.ultraRemainingSec,
      sprintTarget: 40,
      challenge: this.challengeConfig
    });

    this.ui.showScreen('game');

    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop.bind(this));
  }

  spawnNextPiece() {
    this.activePiece = this.nextPieces.shift();
    this.nextPieces.push(this.bag.nextPiece());

    this.canHold = true;
    this.isGrounded = false;
    this.lockTimer = 0;
    this.lockResetMoves = 0;
    this.lastActionWasRotate = false;
    this.currentPieceMoves = 0;
    this.currentPieceRotations = 0;

    // Update UI previews for Next (all 3 in queue) and Hold
    this.ui.renderNextQueue(this.nextPieces);
    this.ui.renderHoldPiece(this.heldPiece ? TETROMINOES[this.heldPiece.type] : null, this.canHold);

    // Check game over collision upon spawn
    if (!this.board.canPlace(this.activePiece, this.activePiece.x, this.activePiece.y, this.activePiece.rotation)) {
      if (this.mode === GAME_MODES.ZEN) {
        // In Zen mode, instead of a sudden game over, clear the top 6 rows so player can continue flowing
        this.board.clearLines([0, 1, 2, 3, 4, 5]);
        Audio.playClear(4);
        this.render();
        return true;
      }
      this.triggerGameOver();
      return false;
    }

    this.render();
    return true;
  }

  loop(currentTime) {
    if (this.state !== GAME_STATES.PLAYING) return;

    const delta = Math.min(currentTime - this.lastTime, 100);
    this.lastTime = currentTime;

    // Update session timers
    this.elapsedTimeSec = (currentTime - this.sessionStartTime) / 1000;

    if (this.mode === GAME_MODES.ULTRA) {
      this.ultraRemainingSec = Math.max(0, 180 - this.elapsedTimeSec);
      if (this.ultraRemainingSec <= 0) {
        this.triggerVictory('Time Up!');
        return;
      }
    }

    // Update HUD timers
    this.ui.updateTimer(this.elapsedTimeSec, this.ultraRemainingSec, this.mode);

    if (!this.isLineClearing && this.activePiece) {
      this.update(delta);
    }

    this.rafId = requestAnimationFrame(this.loop.bind(this));
  }

  update(delta) {
    let interval = this.scoring.getGravityInterval();
    if (this.isSoftDropping) {
      interval = Math.min(40, interval / 14);
    }

    this.gravityTimer += delta;

    if (this.gravityTimer >= interval) {
      this.gravityTimer = 0;

      // Try stepping down 1 row
      if (this.board.canPlace(this.activePiece, this.activePiece.x, this.activePiece.y + 1, this.activePiece.rotation)) {
        this.activePiece.y++;
        this.lastActionWasRotate = false; // Step down cancels T-spin status
        if (this.isSoftDropping) {
          this.scoring.addSoftDropPoints(1);
          Audio.playSoftDrop();
          this.ui.updateDashboard(this.scoring.score, this.scoring.highScore, this.scoring.level, this.scoring.lines, this.scoring.combo, this.mode);
        }
        this.isGrounded = false;
        this.lockTimer = 0;
      } else {
        this.isGrounded = true;
      }
    }

    // Check lock delay if piece is resting on a surface
    if (this.isGrounded) {
      this.lockTimer += delta;
      if (this.lockTimer >= this.lockDelay) {
        this.lockActivePiece();
      }
    }

    this.render();
  }

  render() {
    if (!this.activePiece) return;
    const ghostY = this.board.getGhostPosition(this.activePiece);
    this.ui.renderBoard(this.board, this.activePiece, ghostY);
  }

  resetLockDelay() {
    if (this.isGrounded && this.lockResetMoves < this.maxLockResets) {
      this.lockTimer = 0;
      this.lockResetMoves++;
    }
  }

  checkGrounded() {
    if (!this.activePiece) return;
    this.isGrounded = !this.board.canPlace(this.activePiece, this.activePiece.x, this.activePiece.y + 1, this.activePiece.rotation);
  }

  moveLeft() {
    if (!this.isPlaying() || !this.activePiece) return;

    if (this.board.canPlace(this.activePiece, this.activePiece.x - 1, this.activePiece.y, this.activePiece.rotation)) {
      this.activePiece.x--;
      this.lastActionWasRotate = false;
      this.currentPieceMoves++;
      Audio.playMove();
      this.checkGrounded();
      this.resetLockDelay();
      this.render();
    }
  }

  moveRight() {
    if (!this.isPlaying() || !this.activePiece) return;

    if (this.board.canPlace(this.activePiece, this.activePiece.x + 1, this.activePiece.y, this.activePiece.rotation)) {
      this.activePiece.x++;
      this.lastActionWasRotate = false;
      this.currentPieceMoves++;
      Audio.playMove();
      this.checkGrounded();
      this.resetLockDelay();
      this.render();
    }
  }

  setSoftDrop(active) {
    if (!this.isPlaying()) return;
    this.isSoftDropping = !!active;
  }

  /**
   * Rotates the piece with SRS and wall kicks (clockwise or counter-clockwise)
   */
  rotate(clockwise = true) {
    if (!this.isPlaying() || !this.activePiece) return;

    const fromRot = this.activePiece.rotation;
    const toRot = clockwise ? (fromRot + 1) % 4 : (fromRot + 3) % 4;

    const kicks = getWallKicks(this.activePiece.type, fromRot, toRot);

    for (let i = 0; i < kicks.length; i++) {
      const [kx, ky] = kicks[i];
      // Note: SRS kicks standard y is upwards (+y is up), so board y is y - ky
      const targetX = this.activePiece.x + kx;
      const targetY = this.activePiece.y - ky;

      if (this.board.canPlace(this.activePiece, targetX, targetY, toRot)) {
        this.activePiece.x = targetX;
        this.activePiece.y = targetY;
        this.activePiece.rotation = toRot;
        this.lastActionWasRotate = true; // Mark rotation for potential T-Spin!
        this.currentPieceRotations++;
        Audio.playRotate();
        this.checkGrounded();
        this.resetLockDelay();
        this.render();
        return;
      }
    }
  }

  hardDrop() {
    if (!this.isPlaying() || !this.activePiece) return;

    let dropDistance = 0;
    while (this.board.canPlace(this.activePiece, this.activePiece.x, this.activePiece.y + 1, this.activePiece.rotation)) {
      this.activePiece.y++;
      dropDistance++;
    }

    if (dropDistance > 0) {
      this.scoring.addHardDropPoints(dropDistance);
    }

    Audio.playHardDrop();
    this.ui.triggerDropEffect(this.activePiece);

    this.lockActivePiece();
  }

  holdPiece() {
    if (!this.isPlaying() || !this.canHold || !this.activePiece) return;

    Audio.playHold();
    this.canHold = false;
    this.isSoftDropping = false;

    const currentType = this.activePiece.type;

    if (this.heldPiece) {
      const swapType = this.heldPiece.type;
      this.heldPiece = { type: currentType };
      this.activePiece = createTetrominoInstance(swapType);
    } else {
      this.heldPiece = { type: currentType };
      this.activePiece = this.nextPieces.shift();
      this.nextPieces.push(this.bag.nextPiece());
    }

    this.lastActionWasRotate = false;
    this.isGrounded = false;
    this.lockTimer = 0;

    this.ui.renderHoldPiece(TETROMINOES[this.heldPiece.type], false);
    this.ui.renderNextQueue(this.nextPieces);

    if (!this.board.canPlace(this.activePiece, this.activePiece.x, this.activePiece.y, this.activePiece.rotation)) {
      this.triggerGameOver();
      return;
    }

    this.render();
  }

  /**
   * Locks active piece, evaluates T-Spins, clears lines, updates scores & achievements.
   */
  lockActivePiece() {
    if (!this.activePiece) return;

    // Check T-Spin BEFORE locking into grid
    const tspinInfo = this.board.checkTSpin(this.activePiece, this.lastActionWasRotate);

    // Lock piece into board matrix
    const lockedBlocks = this.board.lockPiece(this.activePiece);
    this.scoring.recordPiecePlaced();

    // Check Finesse (excessive rotations or excessive moves)
    if (this.currentPieceRotations > 3 || this.currentPieceMoves > 8) {
      this.scoring.recordFinesseFault();
    }

    // Check achievements for Zen / placement milestones
    if (this.mode === GAME_MODES.ZEN && this.scoring.piecesPlaced >= 100) {
      this.checkAndAwardAchievement('zen_100');
    }

    // Find completed lines
    const fullRows = this.board.findCompletedLines();

    if (fullRows.length > 0 || tspinInfo.isTSpin) {
      const clearResult = this.scoring.processClear(fullRows.length, tspinInfo);

      // Play appropriate sound
      if (clearResult.isTSpin) {
        Audio.playTSpin();
        this.checkAndAwardAchievement('t_spin_pro');
      } else if (clearResult.isTetris) {
        Audio.playTetris();
        this.checkAndAwardAchievement('tetris_clear');
        if (clearResult.isB2B) {
          this.checkAndAwardAchievement('back_to_back');
        }
      } else {
        Audio.playClear(fullRows.length, clearResult.combo);
      }

      if (clearResult.levelUp) {
        Audio.playLevelUp();
        if (this.scoring.level >= 10) this.checkAndAwardAchievement('level_10');
        if (this.scoring.level >= 20) this.checkAndAwardAchievement('level_20');
      }

      if (clearResult.combo >= 5) {
        this.checkAndAwardAchievement('combo_5');
      }

      if (this.scoring.score >= 25000) {
        this.checkAndAwardAchievement('score_25k');
      }

      if (this.scoring.lines >= 1) {
        this.checkAndAwardAchievement('first_line');
      }

      // Show banner announcement
      if (clearResult.actionName) {
        const prefix = clearResult.isB2B ? 'B2B ' : '';
        this.ui.showAnnouncement(`${prefix}${clearResult.actionName}`);
      }

      // Check Mode Specific Objectives:
      // 1. Sprint Mode: 40 Lines clear
      if (this.mode === GAME_MODES.SPRINT && this.scoring.lines >= 40) {
        this.isLineClearing = true;
        this.ui.animateLineClear(fullRows, () => {
          this.board.clearLines(fullRows);
          this.isLineClearing = false;
          this.checkAndAwardAchievement('sprint_clear');
          this.triggerVictory('Sprint Completed!');
        });
        return;
      }

      // 2. Daily Challenge: 25 lines target
      if (this.mode === GAME_MODES.DAILY && this.scoring.lines >= 25) {
        this.isLineClearing = true;
        this.ui.animateLineClear(fullRows, () => {
          this.board.clearLines(fullRows);
          this.isLineClearing = false;
          this.checkAndAwardAchievement('daily_hero');
          this.triggerVictory('Daily Goal Cleared!');
        });
        return;
      }

      // Animate line collapse
      if (fullRows.length > 0) {
        this.isLineClearing = true;
        this.ui.animateLineClear(fullRows, () => {
          this.board.clearLines(fullRows);
          this.isLineClearing = false;

          // Check Perfect Clear (Board completely empty!)
          if (this.board.isBoardEmpty()) {
            this.scoring.addPerfectClearBonus();
            Audio.playTetris();
            this.ui.showAnnouncement('PERFECT CLEAR!');
            this.checkAndAwardAchievement('perfect_clear');
          }

          this.ui.updateDashboard(this.scoring.score, this.scoring.highScore, this.scoring.level, this.scoring.lines, this.scoring.combo, this.mode);
          this.spawnNextPiece();
        });
      } else {
        // T-Spin with 0 lines
        this.ui.updateDashboard(this.scoring.score, this.scoring.highScore, this.scoring.level, this.scoring.lines, this.scoring.combo, this.mode);
        this.spawnNextPiece();
      }
    } else {
      // No lines cleared
      this.scoring.processClear(0);
      this.ui.updateDashboard(this.scoring.score, this.scoring.highScore, this.scoring.level, this.scoring.lines, 0, this.mode);
      this.spawnNextPiece();
    }
  }

  checkAndAwardAchievement(id) {
    const unlocked = Storage.unlockAchievement(id);
    if (unlocked) {
      Audio.playSuccess();
      this.ui.showAchievementToast(unlocked);
    }
  }

  togglePause() {
    if (this.state === GAME_STATES.PLAYING) {
      this.state = GAME_STATES.PAUSED;
      this.controls.clearAllTimers();
      Audio.stopBgm();
      this.ui.openModal(this.ui.pauseModal);
    } else if (this.state === GAME_STATES.PAUSED) {
      this.resumeGame();
    }
  }

  pauseWithoutModal() {
    if (this.state !== GAME_STATES.PLAYING) return;
    this.state = GAME_STATES.PAUSED;
    this.controls.clearAllTimers();
    Audio.stopBgm();
  }

  abortToHome() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.controls.clearAllTimers();
    Audio.stopBgm();
    this.state = GAME_STATES.READY;
  }

  resumeGame() {
    if (this.state !== GAME_STATES.PAUSED) return;
    this.ui.closeModal(this.ui.pauseModal);
    this.state = GAME_STATES.PLAYING;
    this.lastTime = performance.now();
    Audio.startBgm();
  }

  triggerVictory(message = 'Victory!') {
    this.state = GAME_STATES.VICTORY;
    this.controls.clearAllTimers();
    Audio.stopBgm();
    Audio.playSuccess();

    this.recordSessionCompletion(true);
    this.ui.showGameOverModal(this.scoring, this.mode, true, message, this.elapsedTimeSec);
  }

  triggerGameOver() {
    this.state = GAME_STATES.GAMEOVER;
    this.controls.clearAllTimers();
    Audio.stopBgm();
    Audio.playGameOver();

    this.recordSessionCompletion(false);
    this.ui.showGameOverModal(this.scoring, this.mode, false, 'Game Over', this.elapsedTimeSec);
  }

  recordSessionCompletion(isVictory) {
    const duration = this.elapsedTimeSec;
    const settings = Storage.getSettings();
    const playerName = settings.playerName || 'Player';

    // 1. Record in Lifetime Stats
    Storage.recordGameSession({
      mode: this.mode,
      score: this.scoring.score,
      lines: this.scoring.lines,
      pieces: this.scoring.piecesPlaced,
      tetrises: this.scoring.tetrisCount,
      tspins: this.scoring.tspinCount,
      durationSec: duration,
      combo: this.scoring.combo,
      completed: isVictory
    });

    // 2. Submit score to Leaderboard API (Online backend or local fallback)
    LeaderboardAPI.submitScore({
      mode: this.mode,
      score: this.scoring.score,
      lines: this.scoring.lines,
      level: this.scoring.level,
      durationSec: duration,
      piecesPlaced: this.scoring.piecesPlaced,
      playerName,
      gameSessionId: this.gameSessionId
    }).catch(err => console.warn('[Game] Leaderboard submit caught error:', err));

    // 2. Add to Mode Leaderboard
    if (this.mode === GAME_MODES.SPRINT && isVictory) {
      Storage.addLeaderboardEntry('sprint', {
        name: playerName,
        timeMs: Math.round(duration * 1000)
      });
    } else if (this.mode === GAME_MODES.ULTRA) {
      if (this.scoring.score >= 10000) this.checkAndAwardAchievement('ultra_10k');
      Storage.addLeaderboardEntry('ultra', {
        name: playerName,
        score: this.scoring.score,
        lines: this.scoring.lines
      });
    } else if (this.mode === GAME_MODES.DAILY && isVictory) {
      const res = Storage.recordDailyCompletion(this.scoring.score, this.scoring.lines);
      if (res.streak >= 3) {
        this.checkAndAwardAchievement('streak_3');
      }
      Storage.addLeaderboardEntry('daily', {
        name: playerName,
        score: this.scoring.score,
        lines: this.scoring.lines
      });
    } else if (this.mode === GAME_MODES.CLASSIC) {
      Storage.addLeaderboardEntry('classic', {
        name: playerName,
        score: this.scoring.score,
        level: this.scoring.level,
        lines: this.scoring.lines
      });
    }
  }
}
