/**
 * Block Puzzle Blast - Comprehensive Storage, Progression, & Profiles Engine
 * Manages persistent state in LocalStorage:
 * - High score & Mode-specific leaderboards (Classic, Sprint, Ultra, Daily)
 * - Lifetime Game Statistics & Records
 * - Achievement System (12+ achievements)
 * - Daily Challenge Streaks & History
 * - Challenge Missions Progression (Stars & Objectives)
 * - User Settings (Theme, Block Style, Colorblind Palette, Audio Volumes, Custom Keybindings, DAS/ARR)
 */

export const THEMES = {
  DARK: 'dark',
  LIGHT: 'light',
  SYNTHWAVE: 'synthwave',
  GAMEBOY: 'gameboy'
};

export const BLOCK_STYLES = {
  GLOSSY: 'glossy',
  FLAT: 'flat',
  NEON: 'neon',
  PIXEL: 'pixel'
};

export const COLORBLIND_MODES = {
  DEFAULT: 'default',
  DEUTERANOPIA: 'deuteranopia',
  TRITANOPIA: 'tritanopia',
  CONTRAST: 'contrast'
};

const STORAGE_KEYS = {
  SETTINGS: 'bpb_settings_v2',
  STATS: 'bpb_stats_v2',
  LEADERBOARD_PREFIX: 'bpb_leaderboard_',
  ACHIEVEMENTS: 'bpb_achievements_v2',
  CHALLENGES: 'bpb_challenges_v2',
  DAILY: 'bpb_daily_v2'
};

export const DEFAULT_KEYBINDINGS = {
  moveLeft: ['ArrowLeft', 'KeyA'],
  moveRight: ['ArrowRight', 'KeyD'],
  softDrop: ['ArrowDown', 'KeyS'],
  hardDrop: ['Space'],
  rotateCW: ['ArrowUp', 'KeyW'],
  rotateCCW: ['KeyZ'],
  hold: ['KeyC', 'ShiftLeft', 'ShiftRight'],
  pause: ['KeyP', 'Escape']
};

export const DEFAULT_SETTINGS = {
  sound: true,
  sfxVolume: 0.8,
  music: true,
  musicVolume: 0.4,
  haptic: true,
  theme: THEMES.DARK,
  blockStyle: BLOCK_STYLES.GLOSSY,
  colorblind: COLORBLIND_MODES.DEFAULT,
  reducedMotion: false,
  playerName: 'Player 1',
  playerAvatar: '⚡',
  das: 150, // Delayed Auto Shift (ms)
  arr: 35,  // Auto Repeat Rate (ms)
  keybindings: DEFAULT_KEYBINDINGS
};

export const INITIAL_ACHIEVEMENTS = [
  { id: 'first_line', title: 'First Drop', desc: 'Clear your very first line.', icon: '🎯', unlocked: false },
  { id: 'tetris_clear', title: 'Tetris Master', desc: 'Clear 4 lines at once.', icon: '⚡', unlocked: false },
  { id: 'back_to_back', title: 'Back-to-Back', desc: 'Perform two consecutive 4-line Tetris clears.', icon: '🔥', unlocked: false },
  { id: 't_spin_pro', title: 'T-Spin Magician', desc: 'Execute a T-Spin Double or Triple.', icon: '✨', unlocked: false },
  { id: 'combo_5', title: 'Combo King', desc: 'Achieve a 5x line-clear combo streak.', icon: '👑', unlocked: false },
  { id: 'level_10', title: 'Decade Veteran', desc: 'Reach Level 10 in Classic Mode.', icon: '🚀', unlocked: false },
  { id: 'level_20', title: 'Grandmaster', desc: 'Reach Level 20 in Classic Mode.', icon: '🏆', unlocked: false },
  { id: 'score_25k', title: 'High Roller', desc: 'Score 25,000+ points in a single session.', icon: '💎', unlocked: false },
  { id: 'sprint_clear', title: 'Sprint Finisher', desc: 'Complete Sprint Mode (clear 40 lines).', icon: '⏱️', unlocked: false },
  { id: 'ultra_10k', title: 'Ultra Striker', desc: 'Score over 10,000 points in Ultra 3-Min Mode.', icon: '⭐', unlocked: false },
  { id: 'daily_hero', title: 'Daily Devotee', desc: 'Complete a Daily Challenge.', icon: '📅', unlocked: false },
  { id: 'streak_3', title: 'Streak Keeper', desc: 'Maintain a 3-day Daily Challenge streak.', icon: '🌟', unlocked: false },
  { id: 'zen_100', title: 'Zen Nirvana', desc: 'Place 100 blocks in relaxed Zen Mode.', icon: '🧘', unlocked: false },
  { id: 'perfect_clear', title: 'Perfectionist', desc: 'Execute a Perfect Clear (completely empty the board).', icon: '🌈', unlocked: false }
];

export const INITIAL_CHALLENGES = [
  { id: 'ch_1', title: 'Clean Slate', desc: 'Clear 10 lines with 0 hard drops.', target: 10, type: 'lines_no_harddrop', stars: 0 },
  { id: 'ch_2', title: 'Tetris Strike', desc: 'Score at least 2 Tetris (4-line) clears.', target: 2, type: 'tetrises', stars: 0 },
  { id: 'ch_3', title: 'Speed Run', desc: 'Score 3,000 points in under 60 seconds.', target: 3000, timeLimit: 60, type: 'speed_score', stars: 0 },
  { id: 'ch_4', title: 'Combo Streak', desc: 'Chain together a 4x line-clear combo.', target: 4, type: 'combo', stars: 0 },
  { id: 'ch_5', title: 'T-Spin Mastery', desc: 'Perform a successful T-Spin clear.', target: 1, type: 'tspin', stars: 0 },
  { id: 'ch_6', title: 'Iron Hands', desc: 'Clear 15 lines without using the Hold slot.', target: 15, type: 'no_hold', stars: 0 }
];

const DEFAULT_STATS = {
  gamesPlayed: 0,
  totalScore: 0,
  totalLinesCleared: 0,
  totalPiecesPlaced: 0,
  totalTetrises: 0,
  totalTSpins: 0,
  totalTimePlayedSec: 0,
  highestScore: 0,
  highestCombo: 0,
  sprintBestMs: null,
  ultraBestScore: 0,
  dailyStreak: 0,
  lastDailyDate: null
};

export const Storage = {
  getSettings() {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (!data) return { ...DEFAULT_SETTINGS };
      const parsed = JSON.parse(data);
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        keybindings: { ...DEFAULT_KEYBINDINGS, ...(parsed.keybindings || {}) }
      };
    } catch (e) {
      console.warn('Storage read settings failed:', e);
      return { ...DEFAULT_SETTINGS };
    }
  },

  saveSettings(settings) {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    } catch (e) {
      console.warn('Storage save settings failed:', e);
    }
  },

  getStats() {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.STATS);
      const parsed = data ? JSON.parse(data) : {};
      return {
        gamesPlayed: Math.max(0, Number(parsed.gamesPlayed) || 0),
        totalScore: Math.max(0, Number(parsed.totalScore) || 0),
        totalLinesCleared: Math.max(0, Number(parsed.totalLinesCleared) || 0),
        totalPiecesPlaced: Math.max(0, Number(parsed.totalPiecesPlaced) || 0),
        totalTetrises: Math.max(0, Number(parsed.totalTetrises) || 0),
        totalTSpins: Math.max(0, Number(parsed.totalTSpins) || 0),
        totalTimePlayedSec: Math.max(0, Number(parsed.totalTimePlayedSec) || 0),
        highestScore: Math.max(0, Number(parsed.highestScore) || 0),
        highestCombo: Math.max(0, Number(parsed.highestCombo) || 0),
        sprintBestMs: (parsed.sprintBestMs && Number(parsed.sprintBestMs) > 0) ? Number(parsed.sprintBestMs) : null,
        ultraBestScore: Math.max(0, Number(parsed.ultraBestScore) || 0),
        dailyStreak: Math.max(0, Number(parsed.dailyStreak) || 0),
        lastDailyDate: parsed.lastDailyDate || null
      };
    } catch (e) {
      return { ...DEFAULT_STATS };
    }
  },

  saveStats(stats) {
    try {
      localStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(stats));
    } catch (e) {
      console.warn('Storage save stats failed:', e);
    }
  },

  recordGameSession({ mode, score, lines, pieces, tetrises, tspins, durationSec, combo, completed }) {
    const stats = this.getStats();
    stats.gamesPlayed++;
    stats.totalScore = (stats.totalScore || 0) + Math.max(0, Number(score) || 0);
    stats.totalLinesCleared += Math.max(0, Number(lines) || 0);
    stats.totalPiecesPlaced += Math.max(0, Number(pieces) || 0);
    stats.totalTetrises += Math.max(0, Number(tetrises) || 0);
    stats.totalTSpins += Math.max(0, Number(tspins) || 0);
    stats.totalTimePlayedSec += Math.max(0, Math.round(durationSec || 0));

    stats.highestScore = Math.max(stats.highestScore || 0, Math.max(0, Number(score) || 0));
    stats.highestCombo = Math.max(stats.highestCombo || 0, Math.max(0, Number(combo) || 0));

    if (mode === 'sprint' && completed) {
      const ms = Math.round(durationSec * 1000);
      if (ms > 0) {
        stats.sprintBestMs = stats.sprintBestMs ? Math.min(stats.sprintBestMs, ms) : ms;
      }
    } else if (mode === 'ultra') {
      stats.ultraBestScore = Math.max(stats.ultraBestScore || 0, Math.max(0, Number(score) || 0));
    }

    this.saveStats(stats);
    return stats;
  },

  getHighScore(mode = 'classic') {
    const stats = this.getStats();
    if (mode === 'ultra') return stats.ultraBestScore || 0;
    return stats.highestScore || 0;
  },

  // -------------------------------------------------------------------------
  // ACHIEVEMENTS
  // -------------------------------------------------------------------------
  getAchievements() {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.ACHIEVEMENTS);
      if (!data) {
        localStorage.setItem(STORAGE_KEYS.ACHIEVEMENTS, JSON.stringify(INITIAL_ACHIEVEMENTS));
        return [...INITIAL_ACHIEVEMENTS];
      }
      const saved = JSON.parse(data);
      // Merge in any newly introduced achievements
      return INITIAL_ACHIEVEMENTS.map(initial => {
        const found = saved.find(s => s.id === initial.id);
        return found ? { ...initial, ...found } : initial;
      });
    } catch (e) {
      return [...INITIAL_ACHIEVEMENTS];
    }
  },

  unlockAchievement(achievementId) {
    try {
      const list = this.getAchievements();
      const target = list.find(a => a.id === achievementId);
      if (target && !target.unlocked) {
        target.unlocked = true;
        target.unlockedAt = new Date().toISOString();
        localStorage.setItem(STORAGE_KEYS.ACHIEVEMENTS, JSON.stringify(list));
        return target; // Return unlocked achievement for notification popup
      }
      return null;
    } catch (e) {
      return null;
    }
  },

  // -------------------------------------------------------------------------
  // MODE LEADERBOARDS
  // -------------------------------------------------------------------------
  getLeaderboard(mode = 'classic') {
    try {
      const key = `${STORAGE_KEYS.LEADERBOARD_PREFIX}${mode}`;
      const data = localStorage.getItem(key);
      if (!data) {
        // Starter records for good initial UX
        const defaults = mode === 'sprint' ? [
          { name: 'SpeedBlade', timeMs: 94200, date: '2026-11-20' },
          { name: 'FlashDrop', timeMs: 112500, date: '2026-11-21' },
          { name: 'Acrobat', timeMs: 135000, date: '2026-11-22' }
        ] : mode === 'ultra' ? [
          { name: 'UltraMaster', score: 18400, lines: 48, date: '2026-11-20' },
          { name: 'ScoreNova', score: 14200, lines: 36, date: '2026-11-21' },
          { name: 'HyperBlock', score: 9800, lines: 25, date: '2026-11-22' }
        ] : [
          { name: 'PuzzleMaster', score: 28400, level: 12, lines: 52, date: '2026-11-20' },
          { name: 'ArcadeChamp', score: 21500, level: 10, lines: 44, date: '2026-11-21' },
          { name: 'BlockBlaster', score: 17200, level: 8, lines: 36, date: '2026-11-22' },
          { name: 'GridHero', score: 13400, level: 7, lines: 28, date: '2026-11-22' },
          { name: 'ZenPuzzler', score: 9800, level: 5, lines: 20, date: '2026-11-23' }
        ];
        localStorage.setItem(key, JSON.stringify(defaults));
        return defaults;
      }
      return JSON.parse(data);
    } catch (e) {
      return [];
    }
  },

  addLeaderboardEntry(mode, entry) {
    try {
      const key = `${STORAGE_KEYS.LEADERBOARD_PREFIX}${mode}`;
      const list = this.getLeaderboard(mode);
      const safeEntry = {
        name: (entry.name && entry.name.trim()) ? entry.name.trim().slice(0, 16) : 'Player',
        date: new Date().toISOString().split('T')[0],
        ...entry
      };

      list.push(safeEntry);

      if (mode === 'sprint') {
        // Ascending by time
        list.sort((a, b) => a.timeMs - b.timeMs);
      } else {
        // Descending by score
        list.sort((a, b) => b.score - a.score);
      }

      const top10 = list.slice(0, 10);
      localStorage.setItem(key, JSON.stringify(top10));
      return top10;
    } catch (e) {
      console.warn('Leaderboard save failed:', e);
      return [];
    }
  },

  // -------------------------------------------------------------------------
  // CHALLENGES PROGRESS
  // -------------------------------------------------------------------------
  getChallenges() {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.CHALLENGES);
      if (!data) {
        localStorage.setItem(STORAGE_KEYS.CHALLENGES, JSON.stringify(INITIAL_CHALLENGES));
        return [...INITIAL_CHALLENGES];
      }
      const saved = JSON.parse(data);
      return INITIAL_CHALLENGES.map(ch => {
        const found = saved.find(s => s.id === ch.id);
        return found ? { ...ch, ...found } : ch;
      });
    } catch (e) {
      return [...INITIAL_CHALLENGES];
    }
  },

  saveChallengeProgress(id, stars) {
    try {
      const list = this.getChallenges();
      const ch = list.find(c => c.id === id);
      if (ch) {
        if (stars > ch.stars) {
          ch.stars = stars;
          ch.completed = true;
          localStorage.setItem(STORAGE_KEYS.CHALLENGES, JSON.stringify(list));
        }
      }
      return list;
    } catch (e) {
      return [];
    }
  },

  // -------------------------------------------------------------------------
  // DAILY CHALLENGE & STREAKS
  // -------------------------------------------------------------------------
  getDailyState() {
    const today = new Date().toISOString().split('T')[0];
    try {
      const data = localStorage.getItem(STORAGE_KEYS.DAILY);
      const state = data ? JSON.parse(data) : { history: {}, currentStreak: 0, lastPlayedDate: null };
      return {
        today,
        isCompletedToday: !!state.history[today],
        todayRecord: state.history[today] || null,
        currentStreak: state.currentStreak || 0,
        history: state.history || {}
      };
    } catch (e) {
      return { today, isCompletedToday: false, todayRecord: null, currentStreak: 0, history: {} };
    }
  },

  recordDailyCompletion(score, lines) {
    const today = new Date().toISOString().split('T')[0];
    try {
      const data = localStorage.getItem(STORAGE_KEYS.DAILY);
      const state = data ? JSON.parse(data) : { history: {}, currentStreak: 0, lastPlayedDate: null };

      // Calculate streak
      const last = state.lastPlayedDate;
      let streak = state.currentStreak || 0;

      if (!state.history[today]) {
        if (last) {
          const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
          if (last === yesterday) {
            streak++;
          } else if (last !== today) {
            streak = 1;
          }
        } else {
          streak = 1;
        }
      }

      state.history[today] = {
        score,
        lines,
        completedAt: new Date().toISOString()
      };
      state.currentStreak = streak;
      state.lastPlayedDate = today;

      localStorage.setItem(STORAGE_KEYS.DAILY, JSON.stringify(state));

      // Also update stats
      const stats = this.getStats();
      stats.dailyStreak = streak;
      stats.lastDailyDate = today;
      this.saveStats(stats);

      return { streak, isFirstCompletion: true };
    } catch (e) {
      console.warn('Daily save failed:', e);
      return { streak: 1, isFirstCompletion: false };
    }
  },

  // -------------------------------------------------------------------------
  // RESET DATA HELPERS
  // -------------------------------------------------------------------------
  resetStats() {
    try {
      localStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(DEFAULT_STATS));
    } catch (e) {}
  },

  resetAllLeaderboards() {
    try {
      ['classic', 'sprint', 'ultra', 'daily'].forEach(m => {
        localStorage.removeItem(`${STORAGE_KEYS.LEADERBOARD_PREFIX}${m}`);
      });
    } catch (e) {}
  }
};
