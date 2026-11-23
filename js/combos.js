/**
 * Block Puzzle Blast - Combo System
 * Tracks consecutive line-clearing turns, computes multipliers, and returns celebratory messages.
 */

const COMBO_MESSAGES = [
  { minStreak: 5, text: 'INCREDIBLE!' },
  { minStreak: 4, text: 'EXCELLENT!' },
  { minStreak: 3, text: 'AMAZING!' },
  { minStreak: 2, text: 'GREAT!' },
  { minStreak: 1, text: 'NICE!' }
];

export class ComboTracker {
  constructor() {
    this.streak = 0;
    this.highestCombo = 0;
  }

  reset() {
    this.streak = 0;
  }

  /**
   * Called after each piece placement.
   * If lines were cleared, streak increments.
   * If no lines were cleared, streak resets to 0.
   */
  processTurn(linesCleared) {
    if (linesCleared > 0) {
      this.streak++;
      if (this.streak > this.highestCombo) {
        this.highestCombo = this.streak;
      }

      let message = 'NICE!';
      for (const item of COMBO_MESSAGES) {
        if (this.streak >= item.minStreak) {
          message = item.text;
          break;
        }
      }

      return {
        hasCombo: this.streak >= 2,
        streak: this.streak,
        message,
        multiplier: this.streak
      };
    } else {
      this.streak = 0;
      return {
        hasCombo: false,
        streak: 0,
        message: null,
        multiplier: 1
      };
    }
  }

  getStreak() {
    return this.streak;
  }

  getHighestCombo() {
    return this.highestCombo;
  }
}
