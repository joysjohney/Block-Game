/**
 * Block Puzzle Blast - Player Profile & Account Synchronization Engine (Supabase Hardened)
 * 
 * Manages player profile state, career metrics calculations,
 * and lossless, idempotent guest-to-account progression migration.
 */

import { Storage } from './storage.js';
import { Auth, AUTH_STATUS } from './auth-service.js';
import { LeaderboardAPI } from './leaderboard-api.js';

class ProfileService {
  constructor() {
    this.creationDateKey = 'bpb_account_created_at';
    this.initAccountCreationDate();
  }

  initAccountCreationDate() {
    try {
      if (typeof localStorage !== 'undefined' && !localStorage.getItem(this.creationDateKey)) {
        localStorage.setItem(this.creationDateKey, new Date().toISOString());
      }
    } catch (e) {}
  }

  getAccountCreationDate(user) {
    if (user && user.metadata && user.metadata.creationTime) {
      try {
        return new Date(user.metadata.creationTime).toLocaleDateString(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric'
        });
      } catch (e) {}
    }
    try {
      const stored = localStorage.getItem(this.creationDateKey);
      if (stored) {
        return new Date(stored).toLocaleDateString(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric'
        });
      }
    } catch (e) {}
    return 'Nov 2026';
  }

  /**
   * Compiles the complete player profile metrics for display in the Profile Screen
   */
  async getFullProfile() {
    const user = Auth.getCurrentUser();
    const stats = Storage.getStats();
    const settings = Storage.getSettings();
    const achievements = Storage.getAchievements();

    const unlockedAchievements = achievements.filter(a => a && a.unlocked);
    const achievementsCount = unlockedAchievements.length;
    const achievementsTotal = Math.max(achievements.length, 1);
    const achievementsPercent = Math.min(100, Math.round((achievementsCount / achievementsTotal) * 100));

    const gamesPlayed = Math.max(0, Number(stats.gamesPlayed) || 0);
    const totalScore = Math.max(0, Number(stats.totalScore) || (Number(stats.highestScore) || 0));
    const averageScore = gamesPlayed > 0 ? Math.round(totalScore / gamesPlayed) : 0;

    // Fetch estimated global rank only for authenticated Google users
    let globalRank = '--';
    let globalRankBadge = 'Local';
    if (Auth.isAuthenticated() && !user.isGuest) {
      try {
        const rankInfo = await LeaderboardAPI.fetchPlayerRank('classic', user.uid);
        if (rankInfo && rankInfo.rank) {
          globalRank = `#${rankInfo.rank}`;
          globalRankBadge = rankInfo.rank <= 10 ? 'Top 10' : (rankInfo.rank <= 100 ? 'Top 100' : 'Global');
        }
      } catch (e) {
        // Offline fallback
      }
    }

    return {
      userId: user.uid,
      displayName: user.isGuest ? (settings.playerName || 'Player 1') : (user.displayName || settings.playerName || 'Player'),
      photoURL: user.photoURL,
      avatarEmoji: settings.playerAvatar || '⚡',
      isGuest: user.isGuest,
      email: user.email,
      creationDate: this.getAccountCreationDate(user),
      
      // Lifetime Performance Statistics (10 Career Metrics)
      gamesPlayed,
      totalScore,
      highestScore: Math.max(0, Number(stats.highestScore) || 0),
      totalLinesCleared: Math.max(0, Number(stats.totalLinesCleared) || 0),
      totalPiecesPlaced: Math.max(0, Number(stats.totalPiecesPlaced) || 0),
      averageScore,
      sprintBestMs: stats.sprintBestMs,
      ultraBestScore: Math.max(0, Number(stats.ultraBestScore) || 0),
      dailyStreak: Math.max(0, Number(stats.dailyStreak) || 0),
      
      // Progression
      achievementsCount,
      achievementsTotal,
      achievementsPercent,
      globalRank,
      globalRankBadge
    };
  }

  /**
   * Helper to post to Edge Function with fallback support
   */
  async _callFunction(functionKebab, functionCamel, payload, idToken) {
    if (!LeaderboardAPI.apiBaseUrl) return null;
    const base = LeaderboardAPI.apiBaseUrl.replace(/\/+$/, '');
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${idToken}`
    };

    let url = `${base}/${functionKebab}`;
    let res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    }).catch(async () => {
      url = `${base}/${functionCamel}`;
      return await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
      });
    });

    if (res.status === 401) {
      const refreshedToken = await Auth.getIdToken(true);
      if (refreshedToken) {
        headers['Authorization'] = `Bearer ${refreshedToken}`;
        res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        });
      }
    }

    return res;
  }

  /**
   * Updates display name both locally and on backend profile (if authenticated)
   */
  async updateDisplayName(newName) {
    const trimmed = (newName || '').trim();
    if (!trimmed) return { success: false, error: 'Name cannot be empty' };

    // 1. Update local settings
    const settings = Storage.getSettings();
    settings.playerName = trimmed;
    Storage.saveSettings(settings);

    // 2. If authenticated and online, sync to Supabase backend
    const user = Auth.getCurrentUser();
    if (!user.isGuest) {
      try {
        const idToken = await Auth.getIdToken(false);
        if (idToken) {
          await this._callFunction(
            'update-profile',
            'updateProfile',
            { displayName: trimmed, avatarEmoji: settings.playerAvatar },
            idToken
          );
        }
      } catch (err) {
        console.warn('Could not sync name to online profile:', err);
      }
    }

    return { success: true, displayName: trimmed };
  }

  /**
   * Migrates local guest achievements and high scores to newly authenticated account.
   * Uses idempotent server-side validation and tracks migration state.
   */
  async migrateGuestToGoogleAccount(user) {
    if (!user || user.isGuest) return;

    const migrationKey = `bpb_migrated_${user.uid}`;
    try {
      if (localStorage.getItem(migrationKey) === 'true') {
        return { success: true, alreadyMigrated: true };
      }
    } catch (e) {}

    console.log('[Migration] Initiating lossless guest-to-account migration for:', user.displayName);

    const stats = Storage.getStats();
    const achievements = Storage.getAchievements();
    const unlockedIds = achievements.filter(a => a && a.unlocked).map(a => a.id);

    try {
      const idToken = await Auth.getIdToken(false);
      if (idToken) {
        const res = await this._callFunction(
          'migrate-guest',
          'migrateGuestData',
          {
            guestId: Auth.guestId,
            guestStats: stats,
            guestAchievements: unlockedIds
          },
          idToken
        );

        if (res && res.ok) {
          const data = await res.json();
          console.log('[Migration] Server migration response:', data.message);
          try {
            localStorage.setItem(migrationKey, 'true');
          } catch (e) {}
          console.log('[Migration] Guest migration completed successfully!');
        }
      }
    } catch (err) {
      console.warn('[Migration] Offline or error during guest migration:', err);
    }
  }
}

export const ProfileEngine = new ProfileService();
