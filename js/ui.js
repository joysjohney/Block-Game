/**
 * Block Puzzle Blast - UI & DOM Management (Pro Arcade Edition)
 * Handles 10x20 matrix rendering, active & ghost tetrominoes,
 * 3-piece Next Queue, Hold slot, score dashboard, HUD timer,
 * announcement banners, achievement toasts, tabs, and full modal workflows.
 */

import { FX, animateCounter, showFloatingScore, showComboBanner, triggerScreenShake } from './animations.js';
import { Storage, THEMES, BLOCK_STYLES, COLORBLIND_MODES } from './storage.js';
import { TETROMINOES } from './pieces.js';
import { Auth, AUTH_STATUS } from './auth-service.js';
import { ProfileEngine } from './profile-service.js';
import { LeaderboardAPI } from './leaderboard-api.js';

export class TetrisUI {
  constructor() {
    // Screens
    this.homeScreen = document.getElementById('home-screen');
    this.gameScreen = document.getElementById('game-screen');

    // Board & Containers
    this.boardEl = document.getElementById('grid-board');
    this.boardWrapperEl = document.getElementById('board-wrapper');
    this.nextPiece1El = document.getElementById('preview-next-1');
    this.nextPiece2El = document.getElementById('preview-next-2');
    this.nextPiece3El = document.getElementById('preview-next-3');
    this.holdPieceEl = document.getElementById('preview-hold');

    // HUD Elements
    this.hudModeBadge = document.getElementById('hud-mode-badge');
    this.hudTimerContainer = document.getElementById('hud-timer-container');
    this.hudTimerIcon = document.getElementById('hud-timer-icon');
    this.hudTimerVal = document.getElementById('hud-timer-val');

    // Score Dashboards
    this.scoreValEl = document.getElementById('val-score');
    this.bestValEl = document.getElementById('val-best');
    this.levelValEl = document.getElementById('val-level');
    this.linesValEl = document.getElementById('val-lines');
    this.comboPillEl = document.getElementById('combo-pill');
    this.homeBestValEl = document.getElementById('home-best-val');
    this.homeDailyStreakEl = document.getElementById('home-daily-streak');
    this.homeDailyStatusEl = document.getElementById('home-daily-status');
    this.homeAvatarPill = document.getElementById('home-avatar-pill');
    this.homeUsernamePill = document.getElementById('home-username-pill');
    this.homeOnlineDot = document.getElementById('home-online-dot');
    this.homeAuthBtnText = document.getElementById('btn-auth-header-text');

    // Modals
    this.pauseModal = document.getElementById('modal-pause');
    this.leaveGameModal = document.getElementById('modal-leave-game');
    this.gameOverModal = document.getElementById('modal-game-over');
    this.modesModal = document.getElementById('modal-modes');
    this.settingsModal = document.getElementById('modal-settings');
    this.leaderboardModal = document.getElementById('modal-leaderboard');
    this.achievementsModal = document.getElementById('modal-achievements');
    this.profileModal = document.getElementById('modal-profile');
    this.howToPlayModal = document.getElementById('modal-how-to-play');
    this.authModal = document.getElementById('modal-auth');
    this.playChoiceModal = document.getElementById('modal-play-choice');

    // Game Over Elements
    this.goTitleEl = document.getElementById('go-title');
    this.goSubtitleEl = document.getElementById('go-subtitle');
    this.goFinalScoreEl = document.getElementById('go-final-score');
    this.goBestScoreEl = document.getElementById('go-best-score');
    this.goLinesEl = document.getElementById('go-lines');
    this.goTimeEl = document.getElementById('go-time');
    this.goTetrisesEl = document.getElementById('go-tetrises');
    this.goTSpinsEl = document.getElementById('go-tspins');
    this.goSpeedStatEl = document.getElementById('go-speed-stat');
    this.goFinesseStatEl = document.getElementById('go-finesse-stat');
    this.goNewBestBadgeEl = document.getElementById('go-new-best-badge');

    // Matrix cell element references & diff cache for high performance
    this.cellElements = [];
    this.cellCache = new Array(200).fill('');

    // Announcement banner & achievement toast
    this.announcementEl = document.getElementById('banner-announcement');
    this.achievementToastEl = document.getElementById('toast-achievement');
    this.toastTitleEl = document.getElementById('toast-title');

    this.displayedScore = 0;
    this.activeLeaderboardScope = 'global';
    this.activeLeaderboardTab = 'overall';
    this.activeLeaderboardTimeframe = 'all';
  }

  init() {
    this.createBoardCells();
    this.createPreviewGrids();
    this.loadAndApplyCustomizations();
    this.updateHomeCard();
  }

  loadAndApplyCustomizations() {
    const s = Storage.getSettings();
    this.applyTheme(s.theme);
    this.applyBlockStyle(s.blockStyle);
    this.applyColorblind(s.colorblind);

    if (this.homeAvatarPill) {
      this.homeAvatarPill.textContent = s.playerAvatar || '⚡';
    }
  }

  applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme || THEMES.DARK);
  }

  applyBlockStyle(style) {
    document.documentElement.setAttribute('data-style', style || BLOCK_STYLES.GLOSSY);
  }

  applyColorblind(mode) {
    document.documentElement.setAttribute('data-colorblind', mode || COLORBLIND_MODES.DEFAULT);
  }

  showScreen(screenName) {
    if (screenName === 'home') {
      this.closeModal(this.playChoiceModal);
      this.gameScreen?.classList.remove('active');
      this.homeScreen?.classList.add('active');
      this.updateHomeCard();
    } else if (screenName === 'game') {
      this.homeScreen?.classList.remove('active');
      this.gameScreen?.classList.add('active');
      if (typeof window !== 'undefined' && window.history && window.history.state?.screen !== 'game') {
        window.history.pushState({ screen: 'game' }, '');
      }
    }
  }

  updateHomeCard() {
    const stats = Storage.getStats();
    if (this.homeBestValEl) {
      this.homeBestValEl.textContent = stats.highestScore.toLocaleString();
    }

    const daily = Storage.getDailyState();
    if (this.homeDailyStreakEl) {
      this.homeDailyStreakEl.textContent = `${daily.currentStreak}-Day Streak`;
    }
    if (this.homeDailyStatusEl) {
      this.homeDailyStatusEl.textContent = daily.isCompletedToday
        ? `Completed! (Score: ${daily.todayRecord.score.toLocaleString()})`
        : 'Ready to Play';
    }

    const user = Auth.getCurrentUser();
    const settings = Storage.getSettings();

    if (this.homeUsernamePill) {
      this.homeUsernamePill.textContent = user.isGuest ? (settings.playerName || 'Player 1') : (user.displayName || 'Player');
    }

    if (this.homeAvatarPill) {
      let isValidPhoto = false;
      if (user.photoURL && typeof user.photoURL === 'string') {
        if (!user.photoURL.includes('"') && !user.photoURL.includes("'") && !user.photoURL.includes('<') && !user.photoURL.includes('>')) {
          try {
            const parsedUrl = new URL(user.photoURL);
            if (parsedUrl.protocol === 'https:') {
              const img = document.createElement('img');
              img.className = 'avatar-img-pill';
              img.src = user.photoURL;
              img.alt = 'Avatar';
              this.homeAvatarPill.textContent = '';
              this.homeAvatarPill.appendChild(img);
              isValidPhoto = true;
            }
          } catch {
            // Invalid URL format, fall back to avatar emoji below
          }
        }
      }
      if (!isValidPhoto) {
        this.homeAvatarPill.textContent = settings.playerAvatar || '⚡';
      }
    }

    if (this.homeOnlineDot) {
      this.homeOnlineDot.className = user.isGuest ? 'status-dot offline' : 'status-dot online';
      this.homeOnlineDot.title = user.isGuest ? 'Local Device Mode' : 'Online & Synced with Google';
    }

    if (this.homeAuthBtnText) {
      this.homeAuthBtnText.textContent = user.isGuest ? 'Sign In' : (user.displayName ? user.displayName.split(' ')[0] : 'Account');
    }

    const homeProfileBtn = document.getElementById('btn-home-profile');
    const homeGuestBadge = document.getElementById('home-guest-badge');
    const gameGuestBadge = document.getElementById('game-guest-badge');
    const choiceGoogleText = document.getElementById('btn-choice-google-text');
    const isAuthenticatedRegistered = Auth.isAuthenticated() && !user.isGuest;

    if (homeProfileBtn) {
      homeProfileBtn.style.display = isAuthenticatedRegistered ? 'inline-flex' : 'none';
    }
    if (homeGuestBadge) {
      homeGuestBadge.style.display = isAuthenticatedRegistered ? 'none' : 'inline-flex';
    }
    if (gameGuestBadge) {
      gameGuestBadge.style.display = isAuthenticatedRegistered ? 'none' : 'inline-flex';
    }
    if (!isAuthenticatedRegistered && this.profileModal && this.profileModal.classList.contains('active')) {
      this.closeModal(this.profileModal);
    }
    if (choiceGoogleText) {
      if (!isAuthenticatedRegistered) {
        choiceGoogleText.textContent = 'Sign in with Google';
      } else {
        const firstName = user.displayName ? user.displayName.split(' ')[0] : 'Account';
        choiceGoogleText.textContent = `Continue as ${firstName} (Google)`;
      }
    }
  }

  createBoardCells() {
    if (!this.boardEl) return;
    this.boardEl.innerHTML = '';
    this.cellElements = [];
    this.cellCache = new Array(200).fill('');

    for (let r = 0; r < 20; r++) {
      const rowArr = [];
      for (let c = 0; c < 10; c++) {
        const cell = document.createElement('div');
        cell.className = 'grid-cell';
        cell.dataset.row = r;
        cell.dataset.col = c;
        this.boardEl.appendChild(cell);
        rowArr.push(cell);
      }
      this.cellElements.push(rowArr);
    }
  }

  createPreviewGrids() {
    const setupMiniGrid = (container, rows = 4, cols = 4) => {
      if (!container) return;
      container.innerHTML = '';
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const miniCell = document.createElement('div');
          miniCell.className = 'mini-cell';
          miniCell.dataset.row = r;
          miniCell.dataset.col = c;
          container.appendChild(miniCell);
        }
      }
    };

    setupMiniGrid(this.holdPieceEl, 4, 4);
    setupMiniGrid(this.nextPiece1El, 4, 4);
    setupMiniGrid(this.nextPiece2El, 4, 4);
    setupMiniGrid(this.nextPiece3El, 4, 4);
  }

  renderBoard(boardState, activePiece, ghostY) {
    if (!this.boardEl || !this.cellElements || this.cellElements.length === 0) return;

    const activeBlocksMap = new Map();
    if (activePiece) {
      activePiece.getBlocks().forEach(([x, y]) => {
        if (y >= 0 && y < 20 && x >= 0 && x < 10) {
          activeBlocksMap.set(`${y},${x}`, activePiece.color);
        }
      });
    }

    const ghostBlocksMap = new Set();
    if (activePiece && ghostY !== null && ghostY !== undefined) {
      activePiece.getBlocks(activePiece.x, ghostY, activePiece.rotation).forEach(([x, y]) => {
        if (y >= 0 && y < 20 && x >= 0 && x < 10) {
          ghostBlocksMap.add(`${y},${x}`);
        }
      });
    }

    let idx = 0;
    for (let r = 0; r < 20; r++) {
      for (let c = 0; c < 10; c++) {
        const key = `${r},${c}`;
        const lockedColor = boardState.getCell(r, c);
        let sig = '';

        if (lockedColor) {
          sig = `L:${lockedColor}`;
        } else if (activeBlocksMap.has(key)) {
          sig = `A:${activeBlocksMap.get(key)}`;
        } else if (ghostBlocksMap.has(key)) {
          sig = `G:${activePiece.color}`;
        } else {
          sig = 'E';
        }

        if (this.cellCache[idx] !== sig) {
          this.cellCache[idx] = sig;
          const cellEl = this.cellElements[r][c];
          if (!cellEl) continue;

          if (sig.startsWith('L:')) {
            cellEl.className = 'grid-cell filled';
            cellEl.innerHTML = `<div class="block-filled ${lockedColor}"></div>`;
          } else if (sig.startsWith('A:')) {
            cellEl.className = 'grid-cell active-piece';
            cellEl.innerHTML = `<div class="block-filled ${activeBlocksMap.get(key)}"></div>`;
          } else if (sig.startsWith('G:')) {
            cellEl.className = 'grid-cell ghost-cell';
            cellEl.innerHTML = `<div class="ghost-block ${activePiece.color}"></div>`;
          } else {
            cellEl.className = 'grid-cell';
            cellEl.innerHTML = '';
          }
        }
        idx++;
      }
    }
  }

  renderNextQueue(nextPieces) {
    if (!nextPieces || nextPieces.length === 0) return;
    this.renderMiniPreview(this.nextPiece1El, TETROMINOES[nextPieces[0].type]);
    if (nextPieces.length > 1) {
      this.renderMiniPreview(this.nextPiece2El, TETROMINOES[nextPieces[1].type]);
    }
    if (nextPieces.length > 2) {
      this.renderMiniPreview(this.nextPiece3El, TETROMINOES[nextPieces[2].type]);
    }
  }

  renderHoldPiece(pieceDef, canHold) {
    this.renderMiniPreview(this.holdPieceEl, pieceDef, !canHold);
  }

  renderMiniPreview(container, pieceDef, isLocked = false) {
    if (!container) return;
    const cells = container.querySelectorAll('.mini-cell');
    cells.forEach(c => {
      c.className = 'mini-cell';
      c.innerHTML = '';
    });

    if (!pieceDef) return;

    const shape = pieceDef.rotations[0];
    let minX = 4, maxX = 0, minY = 4, maxY = 0;
    shape.forEach(([x, y]) => {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    });

    const pieceW = maxX - minX + 1;
    const pieceH = maxY - minY + 1;
    const offsetX = Math.floor((4 - pieceW) / 2) - minX;
    const offsetY = Math.floor((4 - pieceH) / 2) - minY;

    shape.forEach(([x, y]) => {
      const targetR = y + offsetY;
      const targetC = x + offsetX;
      const cell = container.querySelector(`[data-row="${targetR}"][data-col="${targetC}"]`);
      if (cell) {
        cell.className = isLocked ? 'mini-cell filled locked' : 'mini-cell filled';
        cell.innerHTML = `<div class="block-filled ${pieceDef.color}"></div>`;
      }
    });
  }

  updateDashboard(score, best, level, lines, combo = 0, mode = 'classic') {
    if (this.scoreValEl) {
      animateCounter(this.scoreValEl, this.displayedScore, score, 200);
      this.displayedScore = score;
    }
    if (this.bestValEl) {
      this.bestValEl.textContent = best.toLocaleString();
    }
    if (this.levelValEl) {
      this.levelValEl.textContent = level;
    }
    if (this.linesValEl) {
      if (mode === 'sprint') {
        this.linesValEl.textContent = `${lines} / 40`;
      } else if (mode === 'daily') {
        this.linesValEl.textContent = `${lines} / 25`;
      } else {
        this.linesValEl.textContent = lines;
      }
    }
    if (this.hudModeBadge) {
      this.hudModeBadge.textContent = mode.toUpperCase();
    }

    if (this.comboPillEl) {
      if (combo > 1) {
        this.comboPillEl.textContent = `COMBO ×${combo}`;
        this.comboPillEl.classList.add('visible');
      } else {
        this.comboPillEl.classList.remove('visible');
      }
    }
  }

  updateTimer(elapsedSec, ultraRemainingSec, mode) {
    if (!this.hudTimerVal) return;

    if (mode === 'ultra') {
      const mins = Math.floor(ultraRemainingSec / 60);
      const secs = Math.floor(ultraRemainingSec % 60);
      this.hudTimerVal.textContent = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
      if (this.hudTimerIcon) this.hudTimerIcon.textContent = '⏳';
    } else {
      const mins = Math.floor(elapsedSec / 60);
      const secs = Math.floor(elapsedSec % 60);
      const ms = Math.floor((elapsedSec % 1) * 10);
      this.hudTimerVal.textContent = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms}`;
      if (this.hudTimerIcon) this.hudTimerIcon.textContent = '⏱️';
    }
  }

  animateLineClear(rowsToClear, callback) {
    if (!rowsToClear || rowsToClear.length === 0) {
      if (callback) callback();
      return;
    }

    triggerScreenShake(this.boardWrapperEl);

    rowsToClear.forEach(r => {
      for (let c = 0; c < 10; c++) {
        const cell = this.boardEl.querySelector(`[data-row="${r}"][data-col="${c}"]`);
        if (cell) {
          cell.classList.add('line-clear-flash');
          const rect = cell.getBoundingClientRect();
          FX.spawnExplosion(rect.left + rect.width / 2, rect.top + rect.height / 2, '#FFFFFF', 3);
        }
      }
    });

    setTimeout(() => {
      rowsToClear.forEach(r => {
        for (let c = 0; c < 10; c++) {
          const cell = this.boardEl.querySelector(`[data-row="${r}"][data-col="${c}"]`);
          if (cell) cell.classList.remove('line-clear-flash');
        }
      });
      if (callback) callback();
    }, 200);
  }

  triggerDropEffect(piece) {
    triggerScreenShake(this.boardWrapperEl);
  }

  showAnnouncement(text) {
    if (!this.announcementEl) return;
    this.announcementEl.textContent = text;
    this.announcementEl.classList.remove('show');
    void this.announcementEl.offsetWidth; // Trigger reflow
    this.announcementEl.classList.add('show');
    setTimeout(() => {
      this.announcementEl.classList.remove('show');
    }, 1200);
  }

  showAchievementToast(achievement) {
    if (!this.achievementToastEl || !achievement) return;
    if (this.toastTitleEl) this.toastTitleEl.textContent = achievement.title;
    this.achievementToastEl.style.display = 'flex';
    this.achievementToastEl.classList.add('toast-enter');

    setTimeout(() => {
      this.achievementToastEl.classList.remove('toast-enter');
      this.achievementToastEl.style.display = 'none';
    }, 3500);
  }

  showGameOverModal(scoring, mode, isVictory, title, durationSec) {
    if (this.goTitleEl) this.goTitleEl.textContent = isVictory ? title : 'GAME OVER';
    if (this.goSubtitleEl) {
      this.goSubtitleEl.textContent = isVictory
        ? 'Outstanding performance!'
        : 'Better luck next drop!';
    }
    if (this.goFinalScoreEl) this.goFinalScoreEl.textContent = scoring.score.toLocaleString();
    if (this.goBestScoreEl) this.goBestScoreEl.textContent = scoring.highScore.toLocaleString();
    if (this.goLinesEl) this.goLinesEl.textContent = scoring.lines;

    const mins = Math.floor(durationSec / 60);
    const secs = Math.floor(durationSec % 60);
    if (this.goTimeEl) this.goTimeEl.textContent = `${mins}m ${secs}s`;
    if (this.goTetrisesEl) this.goTetrisesEl.textContent = scoring.tetrisCount;
    if (this.goTSpinsEl) this.goTSpinsEl.textContent = scoring.tspinCount;

    if (this.goSpeedStatEl) {
      this.goSpeedStatEl.textContent = `${scoring.getPPS(durationSec)} / ${scoring.getLPM(durationSec)}`;
    }
    if (this.goFinesseStatEl) {
      this.goFinesseStatEl.textContent = `${scoring.getFinesseAccuracy()}% / ${scoring.perfectClearCount} PC`;
    }

    if (this.goNewBestBadgeEl) {
      this.goNewBestBadgeEl.style.display = scoring.isNewRecord ? 'inline-block' : 'none';
    }

    if (scoring.isNewRecord || isVictory) {
      FX.spawnConfetti();
    }

    this.openModal(this.gameOverModal);
  }

  // -------------------------------------------------------------------------
  // MODAL ROUTING & RENDERING
  // -------------------------------------------------------------------------
  openModal(modalEl) {
    if (!modalEl) return;
    modalEl.classList.add('active');
  }

  closeModal(modalEl) {
    if (!modalEl) return;
    modalEl.classList.remove('active');
    if (this.homeScreen?.classList.contains('active')) {
      this.updateHomeCard();
    }
  }

  async renderLeaderboard(category = this.activeLeaderboardTab, timeframe = this.activeLeaderboardTimeframe, scope = this.activeLeaderboardScope) {
    if (scope === 'global' && !Auth.isAuthenticated()) {
      // Guest users must sign in with Google to view global rankings; prompt without silent OAuth redirect
      this.activeLeaderboardScope = 'local';
      this.renderAuthModal();
      this.openModal(this.authModal);
      scope = 'local';
    }
    this.activeLeaderboardTab = category;
    this.activeLeaderboardTimeframe = timeframe;
    this.activeLeaderboardScope = scope;

    const listEl = document.getElementById('leaderboard-list');
    const badgeEl = document.getElementById('lb-source-badge');
    const tfRow = document.getElementById('lb-timeframe-row');
    const pinCard = document.getElementById('lb-player-pin');
    const pinRank = document.getElementById('lb-pin-rank');
    const pinName = document.getElementById('lb-pin-name');
    const pinScore = document.getElementById('lb-pin-score');

    if (!listEl) return;

    // Update Category Tabs
    const catTabs = document.querySelectorAll('#lb-category-tabs .tab-btn');
    catTabs.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === category);
    });

    // Update Scope Buttons
    const btnGlobal = document.getElementById('btn-lb-scope-global');
    const btnLocal = document.getElementById('btn-lb-scope-local');
    if (btnGlobal) btnGlobal.classList.toggle('active', scope === 'global');
    if (btnLocal) btnLocal.classList.toggle('active', scope === 'local');

    // Update Timeframe Buttons
    const tfBtns = document.querySelectorAll('.leaderboard-timeframe-row .tf-btn');
    tfBtns.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tf === timeframe);
    });

    const user = Auth.getCurrentUser();

    if (scope === 'global') {
      if (tfRow) tfRow.style.display = 'flex';
      if (badgeEl) {
        badgeEl.textContent = '● Global Online';
        badgeEl.className = 'leaderboard-source-badge online';
      }

      // Render Skeleton Shimmer Loading
      listEl.innerHTML = `
        <li class="leaderboard-skeleton"><div class="skeleton-bar" style="width: 30%;"></div><div class="skeleton-bar" style="width: 25%;"></div></li>
        <li class="leaderboard-skeleton"><div class="skeleton-bar" style="width: 45%;"></div><div class="skeleton-bar" style="width: 20%;"></div></li>
        <li class="leaderboard-skeleton"><div class="skeleton-bar" style="width: 35%;"></div><div class="skeleton-bar" style="width: 30%;"></div></li>
        <li class="leaderboard-skeleton"><div class="skeleton-bar" style="width: 40%;"></div><div class="skeleton-bar" style="width: 22%;"></div></li>
      `;

      // Fetch global rankings
      const data = await LeaderboardAPI.fetchGlobalRankings(category, timeframe);

      listEl.innerHTML = '';

      if (!data) {
        const isConfigured = !!LeaderboardAPI.apiBaseUrl;
        listEl.innerHTML = `
          <li class="leaderboard-empty" style="flex-direction: column; gap: 8px; text-align: center;">
            <span>${isConfigured ? '📡 Network offline or leaderboard server unreachable.' : '🌐 Online leaderboards require Supabase configuration.'}</span>
            <div style="display: flex; gap: 8px; justify-content: center; margin-top: 4px;">
              ${isConfigured ? '<button id="btn-lb-retry" class="btn-secondary" style="font-size: 0.78rem; padding: 4px 10px;">Retry</button>' : ''}
              <button id="btn-lb-switch-local" class="btn-secondary" style="font-size: 0.78rem; padding: 4px 10px;">
                View Local Device Records
              </button>
            </div>
          </li>
        `;
        document.getElementById('btn-lb-retry')?.addEventListener('click', () => {
          this.renderLeaderboard(category, timeframe, 'global');
        });
        document.getElementById('btn-lb-switch-local')?.addEventListener('click', () => {
          this.renderLeaderboard(category, timeframe, 'local');
        });
        if (pinCard) pinCard.style.display = 'none';
        return;
      }

      if (!data.entries || data.entries.length === 0) {
        listEl.innerHTML = '<li class="leaderboard-empty">No global scores recorded for this timeframe yet! Be the first!</li>';
        if (pinCard) pinCard.style.display = 'none';
        return;
      }

      // Display pinned player standing
      if (pinCard && (data.playerRank || data.playerEntry)) {
        pinCard.style.display = 'flex';
        if (pinRank) pinRank.textContent = `#${data.playerRank || '--'}`;
        if (pinName) pinName.textContent = user.displayName || (data.playerEntry && data.playerEntry.displayName) || 'You';
        if (pinScore && data.playerEntry) {
          pinScore.textContent = category === 'sprint'
            ? `${(data.playerEntry.timeMs / 1000).toFixed(1)}s`
            : `${data.playerEntry.score.toLocaleString()} pts`;
        }
      } else if (pinCard) {
        pinCard.style.display = 'none';
      }

      // Populate Global Entries
      data.entries.forEach((item, index) => {
        const li = document.createElement('li');
        const isCurrentPlayer = !!(user && user.uid && user.uid === item.userId);
        li.className = `leaderboard-item ${isCurrentPlayer ? 'current-player' : ''}`;

        const lbLeft = document.createElement('div');
        lbLeft.className = 'lb-left';

        // Rank Badge
        const rankSpan = document.createElement('span');
        if (index === 0) {
          rankSpan.className = 'rank-medal gold';
          rankSpan.textContent = '🥇';
        } else if (index === 1) {
          rankSpan.className = 'rank-medal silver';
          rankSpan.textContent = '🥈';
        } else if (index === 2) {
          rankSpan.className = 'rank-medal bronze';
          rankSpan.textContent = '🥉';
        } else {
          rankSpan.className = 'rank-num';
          rankSpan.textContent = String(item.rank || index + 1);
        }
        lbLeft.appendChild(rankSpan);

        // Avatar Container
        const avatarContainer = document.createElement('div');
        avatarContainer.className = 'avatar-container';
        avatarContainer.style.width = '24px';
        avatarContainer.style.height = '24px';

        let isValidPhoto = false;
        if (item.photoURL && typeof item.photoURL === 'string') {
          // Reject attribute injection attempts containing quotes or HTML delimiters
          if (!item.photoURL.includes('"') && !item.photoURL.includes("'") && !item.photoURL.includes('<') && !item.photoURL.includes('>')) {
            try {
              const parsedUrl = new URL(item.photoURL);
              if (parsedUrl.protocol === 'https:') {
                const img = document.createElement('img');
                img.className = 'lb-avatar-img';
                img.src = item.photoURL;
                img.alt = 'Avatar';
                avatarContainer.appendChild(img);
                isValidPhoto = true;
              }
            } catch {
              isValidPhoto = false;
            }
          }
        }

        if (!isValidPhoto) {
          const fallbackIcon = document.createElement('span');
          fallbackIcon.className = 'lb-avatar-icon';
          fallbackIcon.textContent = item.isGuest ? '⚡' : '👤';
          avatarContainer.appendChild(fallbackIcon);
        }
        lbLeft.appendChild(avatarContainer);

        // User info (Name & Date)
        const lbUser = document.createElement('div');
        lbUser.className = 'lb-user';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'user-name';
        nameSpan.textContent = item.displayName || 'Player';

        if (isCurrentPlayer) {
          nameSpan.appendChild(document.createTextNode(' '));
          const youTag = document.createElement('span');
          youTag.className = 'user-you-tag';
          youTag.textContent = 'YOU';
          nameSpan.appendChild(youTag);
        }
        lbUser.appendChild(nameSpan);

        const dateSpan = document.createElement('span');
        dateSpan.className = 'user-date';
        dateSpan.textContent = item.timestamp ? new Date(item.timestamp).toLocaleDateString() : '';
        lbUser.appendChild(dateSpan);

        lbLeft.appendChild(lbUser);
        li.appendChild(lbLeft);

        // Score display
        const scoreSpan = document.createElement('span');
        scoreSpan.className = 'entry-score';
        if (category === 'sprint' && item.timeMs) {
          scoreSpan.textContent = `${(item.timeMs / 1000).toFixed(1)}s`;
        } else {
          scoreSpan.textContent = `${(item.score || 0).toLocaleString()} pts`;
        }
        li.appendChild(scoreSpan);

        listEl.appendChild(li);
      });

    } else {
      // Local Scope
      if (tfRow) tfRow.style.display = 'none';
      if (pinCard) pinCard.style.display = 'none';
      if (badgeEl) {
        badgeEl.textContent = '○ Local Records';
        badgeEl.className = 'leaderboard-source-badge local';
      }

      const entries = Storage.getLeaderboard(category === 'overall' ? 'classic' : category);
      listEl.innerHTML = '';

      if (entries.length === 0) {
        listEl.innerHTML = '<li class="leaderboard-empty">No local scores recorded on this device yet!</li>';
        return;
      }

      entries.forEach((item, index) => {
        const li = document.createElement('li');
        li.className = 'leaderboard-item';

        const lbLeft = document.createElement('div');
        lbLeft.className = 'lb-left';

        const rankSpan = document.createElement('span');
        if (index === 0) {
          rankSpan.className = 'rank-medal gold';
          rankSpan.textContent = '🥇';
        } else if (index === 1) {
          rankSpan.className = 'rank-medal silver';
          rankSpan.textContent = '🥈';
        } else if (index === 2) {
          rankSpan.className = 'rank-medal bronze';
          rankSpan.textContent = '🥉';
        } else {
          rankSpan.className = 'rank-num';
          rankSpan.textContent = String(index + 1);
        }
        lbLeft.appendChild(rankSpan);

        const lbUser = document.createElement('div');
        lbUser.className = 'lb-user';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'user-name';
        nameSpan.textContent = item.name || 'Player';
        lbUser.appendChild(nameSpan);

        const dateSpan = document.createElement('span');
        dateSpan.className = 'user-date';
        dateSpan.textContent = item.date || '';
        lbUser.appendChild(dateSpan);

        lbLeft.appendChild(lbUser);
        li.appendChild(lbLeft);

        const scoreSpan = document.createElement('span');
        scoreSpan.className = 'entry-score';
        if (category === 'sprint') {
          const sec = (item.timeMs / 1000).toFixed(1);
          scoreSpan.textContent = `${sec}s`;
        } else {
          scoreSpan.textContent = `${(item.score || 0).toLocaleString()} pts`;
        }
        li.appendChild(scoreSpan);

        listEl.appendChild(li);
      });
    }
  }

  renderAchievements() {
    const grid = document.getElementById('achievements-grid');
    if (!grid) return;
    grid.innerHTML = '';

    const list = Storage.getAchievements();
    list.forEach(item => {
      const card = document.createElement('div');
      card.className = `achievement-card ${item.unlocked ? 'unlocked' : 'locked'}`;

      card.innerHTML = `
        <div class="ach-icon">${item.icon}</div>
        <div class="ach-info">
          <div class="ach-title-row">
            <h4>${item.title}</h4>
            <span class="ach-badge">${item.unlocked ? 'COMPLETED' : 'LOCKED'}</span>
          </div>
          <p class="ach-desc">${item.desc}</p>
        </div>
      `;
      grid.appendChild(card);
    });
  }

  async renderProfile() {
    const user = Auth.getCurrentUser();
    if (!Auth.isAuthenticated() || user.isGuest) {
      this.closeModal(this.profileModal);
      return;
    }

    const profile = await ProfileEngine.getFullProfile();
    const settings = Storage.getSettings();

    // 1. Header avatar & hero card
    const avatarEmojiEl = document.getElementById('profile-avatar-emoji');
    const avatarImgEl = document.getElementById('profile-avatar-img');
    const headerIconEl = document.getElementById('modal-profile-header-icon');

    if (profile.photoURL) {
      if (avatarImgEl) {
        avatarImgEl.src = profile.photoURL;
        avatarImgEl.style.display = 'block';
      }
      if (avatarEmojiEl) avatarEmojiEl.style.display = 'none';
      if (headerIconEl) headerIconEl.textContent = '👤';
    } else {
      if (avatarImgEl) avatarImgEl.style.display = 'none';
      if (avatarEmojiEl) {
        avatarEmojiEl.style.display = 'block';
        avatarEmojiEl.textContent = profile.avatarEmoji;
      }
      if (headerIconEl) headerIconEl.textContent = profile.avatarEmoji;
    }

    // 2. Display name & unique ID
    const nameInput = document.getElementById('profile-name-input');
    if (nameInput) nameInput.value = profile.displayName;

    const idValEl = document.getElementById('profile-id-val');
    if (idValEl) idValEl.textContent = profile.userId;

    const createdEl = document.getElementById('profile-created-date');
    if (createdEl) createdEl.textContent = `Joined ${profile.creationDate}`;

    // 3. Global standing
    const rankValEl = document.getElementById('profile-global-rank');
    if (rankValEl) rankValEl.textContent = profile.globalRank;

    const rankBadgeEl = document.getElementById('profile-rank-badge');
    if (rankBadgeEl) rankBadgeEl.textContent = profile.globalRankBadge;

    // 4. Account strip
    const accLabel = document.getElementById('profile-account-status-label');
    const accDesc = document.getElementById('profile-account-status-desc');
    const authBtnText = document.getElementById('btn-profile-auth-text');

    if (accLabel && accDesc && authBtnText) {
      if (profile.isGuest) {
        accLabel.textContent = 'Guest Player';
        accDesc.textContent = 'Sign in with Google to sync scores and rank globally.';
        authBtnText.textContent = 'Sign In with Google';
      } else {
        accLabel.textContent = `${profile.displayName} (Google)`;
        accDesc.textContent = profile.email || 'Cloud synchronization active';
        authBtnText.textContent = 'Manage Account';
      }
    }

    // 5. Achievements progress bar
    const achCountEl = document.getElementById('profile-ach-count');
    const achFillEl = document.getElementById('profile-ach-fill');
    if (achCountEl) {
      achCountEl.textContent = `${profile.achievementsCount} / ${profile.achievementsTotal} (${profile.achievementsPercent}%)`;
    }
    if (achFillEl) {
      achFillEl.style.width = `${profile.achievementsPercent}%`;
    }

    // 6. Avatar picker options (highlight current)
    const avatars = document.querySelectorAll('.avatar-option');
    avatars.forEach(av => {
      av.classList.toggle('active', av.dataset.avatar === settings.playerAvatar);
    });

    // 7. Lifetime stats grid
    const grid = document.getElementById('profile-stats-grid');
    if (!grid) return;

    const sprintBest = profile.sprintBestMs ? `${(profile.sprintBestMs / 1000).toFixed(1)}s` : '--';
    const ultraBest = profile.ultraBestScore ? `${profile.ultraBestScore.toLocaleString()} pts` : '--';

    const items = [
      { label: 'Games Played', val: profile.gamesPlayed.toLocaleString() },
      { label: 'Total Career Score', val: profile.totalScore.toLocaleString() },
      { label: 'Highest Score', val: profile.highestScore.toLocaleString() },
      { label: 'Average Score', val: profile.averageScore.toLocaleString() },
      { label: 'Total Lines Cleared', val: profile.totalLinesCleared.toLocaleString() },
      { label: 'Total Blocks Placed', val: profile.totalPiecesPlaced.toLocaleString() },
      { label: 'Sprint Record (40L)', val: sprintBest },
      { label: 'Ultra Record (3M)', val: ultraBest },
      { label: 'Daily Streak', val: `${profile.dailyStreak} Days` },
      { label: 'Global Standing', val: profile.globalRank }
    ];

    grid.innerHTML = items.map(i => `
      <div class="stat-box">
        <span class="stat-box-label">${i.label}</span>
        <span class="stat-box-val">${i.val}</span>
      </div>
    `).join('');
  }

  renderAuthModal() {
    const isAuthed = Auth.isAuthenticated();
    const guestView = document.getElementById('auth-view-guest');
    const userView = document.getElementById('auth-view-logged-in');
    const userPic = document.getElementById('auth-user-pic');
    const userName = document.getElementById('auth-user-name');
    const userEmail = document.getElementById('auth-user-email');

    if (isAuthed) {
      const user = Auth.getCurrentUser();
      if (guestView) guestView.style.display = 'none';
      if (userView) userView.style.display = 'flex';
      if (userPic) userPic.src = user.photoURL || '';
      if (userName) userName.textContent = user.displayName || 'Player';
      if (userEmail) userEmail.textContent = user.email || '';
    } else {
      if (guestView) guestView.style.display = 'flex';
      if (userView) userView.style.display = 'none';
    }
  }

  renderKeybinds(controlsManager) {
    const container = document.getElementById('keybinds-grid');
    if (!container) return;
    container.innerHTML = '';

    const actionLabels = {
      moveLeft: 'Move Left',
      moveRight: 'Move Right',
      softDrop: 'Soft Drop',
      hardDrop: 'Hard Drop',
      rotateCW: 'Rotate CW',
      rotateCCW: 'Rotate CCW',
      hold: 'Hold Piece',
      pause: 'Pause / Menu'
    };

    const keys = controlsManager.keybindings;

    Object.entries(actionLabels).forEach(([action, label]) => {
      const chip = document.createElement('div');
      chip.className = 'keybind-row';
      const boundKeys = (keys[action] || []).map(k => k.replace('Key', '').replace('Arrow', '🡡 ')).join(' or ');

      chip.innerHTML = `
        <span class="keybind-label">${label}</span>
        <button class="keybind-chip" data-action="${action}">${boundKeys}</button>
      `;

      const btn = chip.querySelector('.keybind-chip');
      btn.addEventListener('click', () => {
        btn.textContent = 'Press any key...';
        btn.classList.add('recording');
        controlsManager.startRebinding(action, (act, code) => {
          this.renderKeybinds(controlsManager);
        });
      });

      container.appendChild(chip);
    });
  }
}
