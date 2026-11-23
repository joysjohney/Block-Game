/**
 * Block Puzzle Blast - Scoring, Progression, & T-Spin Calculation Engine
 * Implements standard Tetris scoring: Single, Double, Triple, Tetris (4-line),
 * T-Spin Mini & Full T-Spins (Single, Double, Triple), Back-to-Back bonuses,
 * Soft/Hard Drop points, and balanced 20+ Level Gravity curve.
 */

import { Storage } from './storage.js';

export class TetrisScoring {
  constructor(mode = 'classic') {
    this.mode = mode; // 'classic', 'sprint', 'ultra', 'zen', 'challenge', 'daily'
    this.score = 0;
    this.highScore = Storage.getHighScore(mode);
    this.lines = 0;
    this.level = 1;
    this.isNewRecord = false;
    this.isB2BActive = false;
    this.combo = 0;
    this.piecesPlaced = 0;
    this.tetrisCount = 0;
    this.tspinCount = 0;
    this.perfectClearCount = 0;
    this.finesseFaults = 0;
  }

  reset(mode = this.mode) {
    this.mode = mode;
    this.score = 0;
    this.highScore = Storage.getHighScore(mode);
    this.lines = 0;
    this.level = 1;
    this.isNewRecord = false;
    this.isB2BActive = false;
    this.combo = 0;
    this.piecesPlaced = 0;
    this.tetrisCount = 0;
    this.tspinCount = 0;
    this.perfectClearCount = 0;
    this.finesseFaults = 0;
  }

  recordPiecePlaced() {
    this.piecesPlaced++;
  }

  recordFinesseFault() {
    this.finesseFaults++;
  }

  getFinesseAccuracy() {
    if (this.piecesPlaced === 0) return 100;
    const accuracy = Math.max(0, 100 - Math.round((this.finesseFaults / this.piecesPlaced) * 100));
    return accuracy;
  }

  getPPS(elapsedSec) {
    if (!elapsedSec || elapsedSec <= 0) return '0.00';
    return (this.piecesPlaced / elapsedSec).toFixed(2);
  }

  getLPM(elapsedSec) {
    if (!elapsedSec || elapsedSec <= 0) return '0.0';
    return ((this.lines / elapsedSec) * 60).toFixed(1);
  }

  addPerfectClearBonus() {
    this.perfectClearCount++;
    const bonus = 3500 * this.level;
    this.score += bonus;
    this.checkRecord();
    return bonus;
  }

  addSoftDropPoints(cells = 1) {
    const pts = cells * 1;
    this.score += pts;
    this.checkRecord();
    return pts;
  }

  addHardDropPoints(cells = 1) {
    const pts = cells * 2;
    this.score += pts;
    this.checkRecord();
    return pts;
  }

  /**
   * Calculates points earned from completed lines and/or T-Spins.
   * @param {number} lineCount - Number of lines cleared (0-4)
   * @param {Object} tspinInfo - { isTSpin, isMini }
   */
  processClear(lineCount, tspinInfo = { isTSpin: false, isMini: false }) {
    const isTSpin = tspinInfo.isTSpin;
    const isMini = tspinInfo.isMini;

    if (lineCount === 0 && !isTSpin) {
      this.combo = 0;
      return {
        points: 0,
        isTetris: false,
        isTSpin: false,
        isMini: false,
        isB2B: false,
        levelUp: false,
        combo: 0,
        actionName: ''
      };
    }

    if (isTSpin) {
      this.tspinCount++;
    }

    this.lines += lineCount;

    // In Zen mode, level stays calm; in Classic/Sprint/Ultra, level rises every 10 lines
    const oldLevel = this.level;
    if (this.mode !== 'zen') {
      this.level = Math.min(25, 1 + Math.floor(this.lines / 10));
    }
    const levelUp = this.level > oldLevel;

    let basePoints = 0;
    let actionName = '';
    const isTetris = (lineCount === 4);
    let isDifficult = false; // Tetris or T-Spin line clear maintains B2B streak

    if (isTSpin) {
      if (lineCount === 0) {
        basePoints = (isMini ? 100 : 400) * this.level;
        actionName = isMini ? 'T-SPIN MINI' : 'T-SPIN';
      } else if (lineCount === 1) {
        basePoints = (isMini ? 200 : 800) * this.level;
        actionName = isMini ? 'T-SPIN MINI SINGLE' : 'T-SPIN SINGLE';
        isDifficult = true;
      } else if (lineCount === 2) {
        basePoints = (isMini ? 400 : 1200) * this.level;
        actionName = isMini ? 'T-SPIN MINI DOUBLE' : 'T-SPIN DOUBLE';
        isDifficult = true;
      } else if (lineCount === 3) {
        basePoints = 1600 * this.level;
        actionName = 'T-SPIN TRIPLE';
        isDifficult = true;
      }
    } else {
      // Standard line clears
      const standardTable = {
        1: { pts: 100, name: 'SINGLE' },
        2: { pts: 300, name: 'DOUBLE' },
        3: { pts: 500, name: 'TRIPLE' },
        4: { pts: 800, name: 'TETRIS' }
      };
      const def = standardTable[lineCount] || { pts: 100, name: 'SINGLE' };
      basePoints = def.pts * this.level;
      actionName = def.name;
      if (isTetris) {
        this.tetrisCount++;
        isDifficult = true;
      }
    }

    // Back-to-Back bonus: 1.5x multiplier on consecutive difficult clears
    let isB2B = false;
    if (isDifficult) {
      if (this.isB2BActive) {
        basePoints = Math.floor(basePoints * 1.5);
        isB2B = true;
      }
      this.isB2BActive = true;
    } else if (lineCount > 0) {
      // Normal single, double, triple resets B2B
      this.isB2BActive = false;
    }

    // Combo streak calculation
    let comboBonus = 0;
    if (lineCount > 0) {
      this.combo++;
      if (this.combo > 1) {
        comboBonus = 50 * (this.combo - 1) * this.level;
      }
    }

    const totalPoints = basePoints + comboBonus;
    this.score += totalPoints;
    this.checkRecord();

    return {
      points: totalPoints,
      isTetris,
      isTSpin,
      isMini,
      isB2B,
      levelUp,
      combo: this.combo,
      actionName
    };
  }

  checkRecord() {
    if (this.score > this.highScore) {
      this.highScore = this.score;
      this.isNewRecord = true;
    }
  }

  /**
   * Carefully tuned progression speed curve across 20+ levels (milliseconds per row drop)
   */
  getGravityInterval() {
    if (this.mode === 'zen') {
      return 850; // Constant relaxed pace
    }

    const speedCurve = [
      1000, // Level 1: Beginner
      820,  // Level 2
      680,  // Level 3
      550,  // Level 4: Moderate
      450,  // Level 5
      360,  // Level 6
      280,  // Level 7: Fast
      220,  // Level 8
      170,  // Level 9
      130,  // Level 10: Advanced
      100,  // Level 11
      80,   // Level 12
      65,   // Level 13
      50,   // Level 14
      40,   // Level 15: Expert
      32,   // Level 16
      26,   // Level 17
      21,   // Level 18
      17,   // Level 19
      14,   // Level 20+: Master
      12
    ];

    const idx = Math.min(this.level - 1, speedCurve.length - 1);
    return speedCurve[idx];
  }
}
