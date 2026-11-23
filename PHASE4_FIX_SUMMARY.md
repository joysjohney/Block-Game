# Phase 4 Bug Fix Summary: Code Changes & Rationale

**Project:** Block Puzzle Blast  
**Scope:** Phase 4 Google Auth, Player Profiles, Leaderboards & Backend  
**Status:** All Fixes Applied & Verified  

---

## 1. Overview of Modified Files

The following table summarizes all source and configuration files updated to address security vulnerabilities, concurrency bugs, and UX improvements:

| File | Changes Made | Technical Rationale |
| :--- | :--- | :--- |
| [`firestore.rules`](file:///Users/joyspc/RootRace/Block%20game/firestore.rules) | Restricted client writes on `/users/{userId}`; blocked `/leaderboards` & `/scores`. | Enforces server-authoritative data integrity. Prevents client-side manipulation of career stats or high scores. |
| [`firestore.indexes.json`](file:///Users/joyspc/RootRace/Block%20game/firestore.indexes.json) | Added compound indexes for `mode + score + timestamp` and `mode + timeMs + timestamp`. | Prevents Firestore FAILED_PRECONDITION errors during complex leaderboard queries. |
| [`functions/index.js`](file:///Users/joyspc/RootRace/Block%20game/functions/index.js) | Added `gameSessionId` deduplication, atomic transaction rate limiting, idempotent migration, Sprint score isolation, App Check, and missing `updateProfile` function. | Fixes replay attacks, race conditions, duplicate stat migration, and 404 endpoint failures. |
| [`js/auth-service.js`](file:///Users/joyspc/RootRace/Block%20game/js/auth-service.js) | Added debounce lock (`isSigningIn`), token force-refresh, redirect recovery, domain authorization error guidance, and listener unsubscribe. | Eliminates popup race conditions and handles expired tokens seamlessly. |
| [`js/profile-service.js`](file:///Users/joyspc/RootRace/Block%20game/js/profile-service.js) | Defensive sanitization of 10 career metrics, division-by-zero protection, 401 retry, guest ID idempotency check. | Prevents `NaN` and UI crashes when reading corrupt storage or guest state. |
| [`js/leaderboard-api.js`](file:///Users/joyspc/RootRace/Block%20game/js/leaderboard-api.js) | Dynamic `gameSessionId`, persistent offline queue with auto-sync, 401 retry, daily date query parameter. | Delivers offline-first resilience and ensures scores are preserved without duplication. |
| [`js/storage.js`](file:///Users/joyspc/RootRace/Block%20game/js/storage.js) | Strict non-negative number sanitization in `getStats()`; enforced non-decreasing personal best invariants. | Protects local stats against corruption and mathematical anomalies. |
| [`js/game.js`](file:///Users/joyspc/RootRace/Block%20game/js/game.js) | Generates `gameSessionId` upon game start; routes session ID to `LeaderboardAPI.submitScore`. | Provides unique session fingerprint for anti-replay verification. |
| [`js/main.js`](file:///Users/joyspc/RootRace/Block%20game/js/main.js) | Wired Global/Local scope toggle, category tabs, timeframe buttons, profile ID copy button, name editing. | Connects Phase 4 UI components to backend services. |
| [`js/ui.js`](file:///Users/joyspc/RootRace/Block%20game/js/ui.js) | Fixed syntax error, polished empty/offline states with Retry/Local fallback, rendered all 10 career metrics. | Delivers clear visual feedback when offline and ensures all career data displays correctly. |

---

## 2. Detailed Technical Fixes

### 2.1 Backend: `functions/index.js`
- **Replay Protection:** Added checking of `scores/{gameSessionId}`:
  ```javascript
  const scoreRef = db.collection('scores').doc(gameSessionId);
  const scoreDoc = await transaction.get(scoreRef);
  if (scoreDoc.exists) {
    throw new Error('Score already submitted for this game session');
  }
  ```
- **Atomic Rate Limiting:** Cooldown check integrated into Firestore transaction:
  ```javascript
  const now = Date.now();
  if (userData.lastSubmissionAt && (now - userData.lastSubmissionAt < 5000)) {
    throw new Error('Submitting scores too fast. Please wait.');
  }
  transaction.update(userRef, { lastSubmissionAt: now });
  ```
- **Idempotent Guest Migration:**
  ```javascript
  const migratedList = userData.migratedGuestIds || [];
  if (migratedList.includes(guestId)) {
    return { success: true, message: 'Already migrated' };
  }
  // Merge stats and record guestId atomically
  transaction.update(userRef, {
    migratedGuestIds: admin.firestore.FieldValue.arrayUnion(guestId)
  });
  ```
- **Sprint Isolation:**
  ```javascript
  // Sprint is ranked purely by time in the sprint board; it does not inflate overall score
  if (mode === 'sprint') {
    // Record in sprint leaderboard sorted by timeMs
  } else {
    // Record in overall and mode-specific score leaderboard
  }
  ```

### 2.2 Security Rules: `firestore.rules`
Restricted profile modifications from clients to cosmetic fields only:
```text
match /users/{userId} {
  allow read: if true;
  allow create: if request.auth != null && request.auth.uid == userId;
  allow update: if request.auth != null && request.auth.uid == userId
    && request.resource.data.diff(resource.data).affectedKeys()
       .hasOnly(['displayName', 'avatarEmoji', 'photoURL', 'updatedAt']);
  allow delete: if false;
}
match /leaderboards/{mode} {
  allow read: if true;
  allow write: if false; // Cloud Functions only
}
match /scores/{scoreId} {
  allow read: if true;
  allow write: if false; // Cloud Functions only
}
```

### 2.3 Client Services: `js/profile-service.js` & `js/storage.js`
- **Career Metrics Calculation:** Defensively computes all 10 metrics without `NaN`:
  ```javascript
  const totalGames = Math.max(0, Number(stats.gamesPlayed || 0));
  const totalScore = Math.max(0, Number(stats.totalScore || 0));
  const avgScore = totalGames > 0 ? Math.round(totalScore / totalGames) : 0;
  ```
- **Personal Best Invariants:** Guarantees best scores and sprint times never regress:
  ```javascript
  const currentBest = Math.max(0, Number(existing.highestScore || 0));
  const newBest = Math.max(currentBest, Number(candidate.highestScore || 0));
  ```

### 2.4 Offline Queue: `js/leaderboard-api.js`
- Persistent localStorage queue with auto-drain on network recovery:
  ```javascript
  window.addEventListener('online', () => {
    this.processOfflineQueue();
  });
  ```
- Exponential backoff and maximum retry caps prevent indefinite thrashing.

---

## 3. Backwards Compatibility & Migration Guarantee
- **Guests:** Existing guest players continue playing without interruption. Guest scores save locally to IndexedDB/localStorage.
- **Account Linking:** When an existing guest clicks "Sign In with Google", their local high score, lines, and unlocked achievements are cleanly migrated to their cloud profile.
- **Existing Game Engine:** Zero breaking changes to `board.js`, `pieces.js`, `controls.js`, or `audio.js`. All core physics, wall kicks, and T-spin detections remain unchanged.
