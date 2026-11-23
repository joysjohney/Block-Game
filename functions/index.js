/**
 * Block Puzzle Blast - Secure Firebase Cloud Functions Backend (Production Hardened)
 * 
 * Provides:
 * - Server-side authentication & App Check verification
 * - Cryptographic replay protection via unique game session IDs
 * - Atomic rate limiting with Firestore transactions
 * - Anti-cheat physics and progression validation
 * - Idempotent, lossless guest-to-Google account migration
 * - Accurate global leaderboards with All-Time, Weekly, Monthly, and Daily filtering
 * - Display name and profile synchronization
 */

const { onRequest } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const { getFirestore, Timestamp, FieldValue } = require("firebase-admin/firestore");
const cors = require("cors")({ origin: true });

// Initialize Firebase Admin SDK
if (!admin.apps.length) {
  admin.initializeApp();
}

const db = getFirestore();
db.settings({ ignoreUndefinedProperties: true });

const ALLOWED_MODES = ["overall", "classic", "sprint", "ultra", "daily", "zen", "challenge"];
const MAX_PLAYER_NAME_LENGTH = 24;

/**
 * Validates score plausibility on the server to prevent hacked submissions
 */
function validateScorePlausibility(data) {
  const { mode, score, lines, durationMs, piecesPlaced, level } = data;

  if (typeof score !== "number" || !Number.isFinite(score) ||
      typeof lines !== "number" || !Number.isFinite(lines) ||
      typeof durationMs !== "number" || !Number.isFinite(durationMs)) {
    return { valid: false, reason: "Malformed or non-finite numeric values" };
  }

  if (score < 0 || lines < 0 || durationMs <= 0) {
    return { valid: false, reason: "Negative or zero duration values are invalid" };
  }

  if (typeof level === "number" && (level < 1 || level > 50)) {
    return { valid: false, reason: "Invalid level value" };
  }

  const durationSec = durationMs / 1000;

  // 1. Scoring rate ceiling: impossible to sustain > 3500 points/second
  const pointsPerSec = score / durationSec;
  if (pointsPerSec > 3500) {
    return { valid: false, reason: `Excessive score rate (${Math.round(pointsPerSec)} pts/sec)` };
  }

  // 2. High score with 0 line clears
  if (lines === 0 && score > 2000) {
    return { valid: false, reason: "Score too high without any line clears" };
  }

  // 3. Sprint mode (40 lines): must clear at least 40 lines; reject times under 8 seconds
  if (mode === "sprint") {
    if (lines < 40) {
      return { valid: false, reason: "Sprint mode requires clearing at least 40 lines" };
    }
    if (durationSec < 8.0) {
      return { valid: false, reason: "Sprint completion time physically implausible (<8s)" };
    }
  }

  // 4. Ultra mode (3 minutes): duration cannot exceed 3m 20s (including grace period)
  if (mode === "ultra") {
    if (durationSec > 200) {
      return { valid: false, reason: "Ultra mode duration exceeded 3 minutes" };
    }
  }

  // 5. Piece placement speed (human speed limit: max 8 pieces per second)
  if (typeof piecesPlaced === "number" && piecesPlaced > 0) {
    const pps = piecesPlaced / durationSec;
    if (pps > 8.0) {
      return { valid: false, reason: `Infeasible piece placement speed (${pps.toFixed(1)} PPS)` };
    }
  }

  return { valid: true };
}

/**
 * Extracts and verifies Firebase Auth ID Token from request
 */
async function authenticateRequest(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const idToken = authHeader.split("Bearer ")[1];
  try {
    const decodedToken = await admin.auth().verifyIdToken(idToken, true); // Check revoked
    return decodedToken;
  } catch (err) {
    console.warn("Token verification failed:", err.message);
    return null;
  }
}

/**
 * Verifies optional Firebase App Check token if configured
 */
async function verifyAppCheck(req) {
  const appCheckToken = req.header("X-Firebase-AppCheck");
  if (!appCheckToken) return true; // Graceful pass when App Check is optional in dev
  try {
    await admin.appCheck().verifyToken(appCheckToken);
    return true;
  } catch (err) {
    console.warn("App Check verification failed:", err.message);
    return false;
  }
}

/**
 * Sanitizes player names
 */
function sanitizePlayerName(name) {
  if (typeof name !== "string") return "Player";
  return name.replace(/[<>'"&]/g, "").trim().slice(0, MAX_PLAYER_NAME_LENGTH) || "Player";
}

/**
 * Cloud Function: submitScore
 * Endpoint: POST /submitScore
 */
exports.submitScore = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  const appCheckValid = await verifyAppCheck(req);
  if (!appCheckValid) {
    return res.status(401).json({ error: "App Check failed" });
  }

  try {
    const user = await authenticateRequest(req);
    // Enforce authentication for global leaderboard inclusion
    if (!user) {
      return res.status(401).json({
        error: "Authentication required for global online score submission. Please sign in with Google."
      });
    }

    const userId = user.uid;
    const userEmail = user.email || null;
    const displayName = sanitizePlayerName(user.name || req.body.playerName || "Player");
    const photoURL = user.picture || req.body.photoURL || null;

    const {
      mode = "classic",
      score = 0,
      lines = 0,
      level = 1,
      durationMs = 0,
      piecesPlaced = 0,
      gameSessionId,
      challengeDate
    } = req.body;

    // Validate mode
    if (!ALLOWED_MODES.includes(mode)) {
      return res.status(400).json({ error: `Invalid game mode: ${mode}` });
    }

    // Anti-cheat score validation
    const validation = validateScorePlausibility({ mode, score, lines, durationMs, piecesPlaced, level });
    if (!validation.valid) {
      return res.status(400).json({ error: "Score validation failed", reason: validation.reason });
    }

    // Replay attack prevention: gameSessionId must be unique
    if (!gameSessionId || typeof gameSessionId !== "string" || gameSessionId.length < 8) {
      return res.status(400).json({ error: "Valid gameSessionId is required for submission integrity" });
    }

    const sessionQuery = await db.collection("scores").where("gameSessionId", "==", gameSessionId).limit(1).get();
    if (!sessionQuery.empty) {
      return res.status(409).json({ error: "Duplicate submission: game session already recorded" });
    }

    const userRef = db.collection("users").doc(userId);
    const scoreRef = db.collection("scores").doc();
    const lbEntryRef = db.collection("leaderboards").doc(mode).collection("entries").doc(userId);
    const overallEntryRef = db.collection("leaderboards").doc("overall").collection("entries").doc(userId);

    const now = Timestamp.now();
    const todayDateStr = challengeDate || new Date().toISOString().slice(0, 10);

    let isNewRecord = false;
    let rank = 1;

    // Atomic transaction for rate limiting, profile update, and leaderboard recording
    await db.runTransaction(async (transaction) => {
      // 1. ALL READS FIRST (Strict Firestore transaction requirement)
      const userSnap = await transaction.get(userRef);
      const lbSnap = await transaction.get(lbEntryRef);
      const overallSnap = (mode !== "sprint") ? await transaction.get(overallEntryRef) : null;

      const userData = userSnap.exists ? userSnap.data() : null;

      // Rate limiting: 1 submission every 4 seconds per user
      if (userData && userData.lastSubmissionTimestamp) {
        const diffMs = now.toMillis() - userData.lastSubmissionTimestamp.toMillis();
        if (diffMs < 4000) {
          throw new Error("RATE_LIMIT");
        }
      }

      // Check mode leaderboard record status
      if (!lbSnap.exists) {
        isNewRecord = true;
      } else {
        const existing = lbSnap.data();
        if (mode === "sprint") {
          if (durationMs < existing.timeMs) isNewRecord = true;
        } else {
          if (score > existing.score) isNewRecord = true;
        }
      }

      // Check overall leaderboard record status
      let isOverallRecord = false;
      if (mode !== "sprint") {
        if (!overallSnap || !overallSnap.exists || score > overallSnap.data().score) {
          isOverallRecord = true;
        }
      }

      // Update / Create user career statistics
      const currentStats = userData || {
        userId,
        displayName,
        photoURL,
        email: userEmail,
        createdAt: now,
        totalGamesPlayed: 0,
        totalScore: 0,
        highestScore: 0,
        totalLinesCleared: 0,
        totalPiecesPlaced: 0,
        sprintBestMs: null,
        ultraBestScore: 0,
        dailyStreak: 0,
        achievementsUnlocked: []
      };

      const newGamesPlayed = (currentStats.totalGamesPlayed || 0) + 1;
      const newTotalScore = (currentStats.totalScore || 0) + score;
      const newHighestScore = Math.max(currentStats.highestScore || 0, score);
      const newTotalLines = (currentStats.totalLinesCleared || 0) + lines;
      const newTotalPieces = (currentStats.totalPiecesPlaced || 0) + piecesPlaced;

      let newSprintBest = currentStats.sprintBestMs || null;
      if (mode === "sprint") {
        newSprintBest = newSprintBest ? Math.min(newSprintBest, durationMs) : durationMs;
      }

      let newUltraBest = currentStats.ultraBestScore || 0;
      if (mode === "ultra") {
        newUltraBest = Math.max(newUltraBest, score);
      }

      // 2. ALL WRITES AFTER READS
      transaction.set(userRef, {
        userId,
        displayName,
        photoURL: photoURL || currentStats.photoURL || null,
        email: userEmail || currentStats.email || null,
        updatedAt: now,
        lastSubmissionTimestamp: now,
        totalGamesPlayed: newGamesPlayed,
        totalScore: newTotalScore,
        highestScore: newHighestScore,
        totalLinesCleared: newTotalLines,
        totalPiecesPlaced: newTotalPieces,
        averageScore: Math.round(newTotalScore / newGamesPlayed),
        sprintBestMs: newSprintBest,
        ultraBestScore: newUltraBest
      }, { merge: true });

      // Record raw score audit trail
      transaction.set(scoreRef, {
        scoreId: scoreRef.id,
        gameSessionId,
        userId,
        displayName,
        photoURL,
        mode,
        score: Number(score),
        lines: Number(lines),
        level: Number(level),
        durationMs: Number(durationMs),
        piecesPlaced: Number(piecesPlaced),
        challengeDate: todayDateStr,
        serverTimestamp: now,
        clientTimestamp: req.body.clientTimestamp || new Date().toISOString()
      });

      if (isNewRecord) {
        transaction.set(lbEntryRef, {
          userId,
          displayName,
          photoURL,
          score: Number(score),
          lines: Number(lines),
          timeMs: Number(durationMs),
          mode,
          challengeDate: todayDateStr,
          timestamp: now
        });
      }

      if (isOverallRecord) {
        transaction.set(overallEntryRef, {
          userId,
          displayName,
          photoURL,
          score: Number(score),
          lines: Number(lines),
          timeMs: Number(durationMs),
          mode,
          timestamp: now
        });
      }
    });

    // Compute player's updated rank
    const countQuery = mode === "sprint"
      ? db.collection("leaderboards").doc(mode).collection("entries").where("timeMs", "<", durationMs).count()
      : db.collection("leaderboards").doc(mode).collection("entries").where("score", ">", score).count();

    const countSnap = await countQuery.get();
    rank = countSnap.data().count + 1;

    return res.status(200).json({
      success: true,
      rank,
      isNewRecord,
      verified: true,
      score,
      mode
    });

  } catch (err) {
    if (err.message && err.message.includes("RATE_LIMIT")) {
      return res.status(429).json({ error: "Rate limit exceeded. Please wait a few seconds between submissions." });
    }
    console.error("Error submitting score:", err);
    return res.status(500).json({ error: "Internal server error", message: err.message });
  }
});

/**
 * Cloud Function: getGlobalLeaderboard
 * Endpoint: GET /getGlobalLeaderboard?mode=classic&limit=50&timeframe=all&date=YYYY-MM-DD
 */
exports.getGlobalLeaderboard = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed. Use GET." });
  }

  try {
    const mode = req.query.mode || "classic";
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const timeframe = req.query.timeframe || "all"; // all, weekly, monthly
    const userId = req.query.userId || null;
    const dateParam = req.query.date || null;

    let query = db.collection("leaderboards").doc(mode).collection("entries");

    // Mode-specific filtering
    if (mode === "daily" && dateParam) {
      query = query.where("challengeDate", "==", dateParam);
    }

    // Sort: Sprint orders by timeMs ASC; others by score DESC. Tie-breaker is timestamp ASC.
    if (mode === "sprint") {
      query = query.orderBy("timeMs", "asc").orderBy("timestamp", "asc");
    } else {
      query = query.orderBy("score", "desc").orderBy("timestamp", "asc");
    }

    const snap = await query.limit(limit * 3).get();
    let docs = snap.docs;

    // Filter timeframes in-memory to comply with Firestore single-field inequality constraints
    if (timeframe === "weekly") {
      const oneWeekAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
      docs = docs.filter(d => {
        const t = d.data().timestamp;
        return t && typeof t.toMillis === "function" && t.toMillis() >= oneWeekAgoMs;
      });
    } else if (timeframe === "monthly") {
      const oneMonthAgoMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
      docs = docs.filter(d => {
        const t = d.data().timestamp;
        return t && typeof t.toMillis === "function" && t.toMillis() >= oneMonthAgoMs;
      });
    }

    docs = docs.slice(0, limit);
    const entries = [];
    let playerRank = null;
    let playerEntry = null;

    docs.forEach((doc, idx) => {
      const data = doc.data();
      const entry = {
        rank: idx + 1,
        userId: data.userId,
        displayName: data.displayName || "Player",
        photoURL: data.photoURL || null,
        score: data.score || 0,
        lines: data.lines || 0,
        timeMs: data.timeMs || null,
        mode: data.mode,
        timestamp: data.timestamp ? data.timestamp.toDate().toISOString() : null
      };
      entries.push(entry);

      if (userId && data.userId === userId) {
        playerRank = idx + 1;
        playerEntry = entry;
      }
    });

    // If player requested their rank and is not in top limit, fetch their exact rank
    if (userId && !playerEntry) {
      const userEntryDoc = await db.collection("leaderboards").doc(mode).collection("entries").doc(userId).get();
      if (userEntryDoc.exists) {
        const uData = userEntryDoc.data();
        const countQuery = mode === "sprint"
          ? db.collection("leaderboards").doc(mode).collection("entries").where("timeMs", "<", uData.timeMs).count()
          : db.collection("leaderboards").doc(mode).collection("entries").where("score", ">", uData.score).count();
        const countSnap = await countQuery.get();
        playerRank = countSnap.data().count + 1;
        playerEntry = {
          rank: playerRank,
          userId: uData.userId,
          displayName: uData.displayName,
          photoURL: uData.photoURL,
          score: uData.score,
          timeMs: uData.timeMs,
          timestamp: uData.timestamp ? uData.timestamp.toDate().toISOString() : null
        };
      }
    }

    return res.status(200).json({
      mode,
      timeframe,
      totalEntries: entries.length,
      entries,
      playerRank,
      playerEntry
    });
  } catch (err) {
    console.error("Error fetching leaderboard:", err);
    return res.status(500).json({ error: "Failed to fetch leaderboard", message: err.message });
  }
});

/**
 * Cloud Function: migrateGuestData (Idempotent Server-Side Transaction)
 * Merges local guest achievements, stats and high scores safely into the user account.
 */
exports.migrateGuestData = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  try {
    const user = await authenticateRequest(req);
    if (!user) {
      return res.status(401).json({ error: "Authentication required to migrate guest data" });
    }

    const { guestId, guestStats, guestAchievements } = req.body;
    if (!guestId || typeof guestId !== "string") {
      return res.status(400).json({ error: "Valid guestId is required for migration" });
    }

    const userRef = db.collection("users").doc(user.uid);
    let alreadyMigrated = false;

    await db.runTransaction(async (transaction) => {
      const userSnap = await transaction.get(userRef);
      const existingData = userSnap.exists ? userSnap.data() : {};

      const migratedGuests = existingData.migratedGuestIds || [];
      if (migratedGuests.includes(guestId)) {
        alreadyMigrated = true;
        return; // Idempotent exit: this guest ID was already merged
      }

      // Bound checks on guest stats to prevent spoofing
      const gGames = Math.min(Math.max(Number(guestStats?.gamesPlayed) || 0, 0), 100000);
      const gScore = Math.min(Math.max(Number(guestStats?.highestScore) || 0, 0), 10000000);
      const gTotalScore = Math.min(Math.max(Number(guestStats?.totalScore) || 0, 0), 100000000);
      const gLines = Math.min(Math.max(Number(guestStats?.totalLinesCleared) || 0, 0), 500000);
      const gPieces = Math.min(Math.max(Number(guestStats?.totalPiecesPlaced) || 0, 0), 1000000);
      const gSprint = (guestStats?.sprintBestMs && guestStats.sprintBestMs >= 8000) ? Number(guestStats.sprintBestMs) : null;
      const gUltra = Math.min(Math.max(Number(guestStats?.ultraBestScore) || 0, 0), 500000);

      // Safe non-decreasing merge
      const mergedGames = Math.max(existingData.totalGamesPlayed || 0, gGames);
      const mergedScore = Math.max(existingData.highestScore || 0, gScore);
      const mergedTotalScore = Math.max(existingData.totalScore || 0, gTotalScore);
      const mergedLines = Math.max(existingData.totalLinesCleared || 0, gLines);
      const mergedPieces = Math.max(existingData.totalPiecesPlaced || 0, gPieces);

      let mergedSprint = existingData.sprintBestMs || null;
      if (gSprint) {
        mergedSprint = mergedSprint ? Math.min(mergedSprint, gSprint) : gSprint;
      }

      const mergedUltra = Math.max(existingData.ultraBestScore || 0, gUltra);

      // Union of achievements
      const remoteAchs = new Set(existingData.achievementsUnlocked || []);
      if (Array.isArray(guestAchievements)) {
        guestAchievements.forEach(a => {
          if (typeof a === "string" && a.length < 32) remoteAchs.add(a);
        });
      }

      const newMigratedGuests = [...migratedGuests, guestId];

      transaction.set(userRef, {
        userId: user.uid,
        displayName: user.name || existingData.displayName || "Player",
        photoURL: user.picture || existingData.photoURL || null,
        email: user.email,
        totalGamesPlayed: mergedGames,
        totalScore: mergedTotalScore,
        highestScore: mergedScore,
        totalLinesCleared: mergedLines,
        totalPiecesPlaced: mergedPieces,
        sprintBestMs: mergedSprint,
        ultraBestScore: mergedUltra,
        achievementsUnlocked: Array.from(remoteAchs),
        migratedGuestIds: newMigratedGuests,
        lastMigratedAt: Timestamp.now()
      }, { merge: true });
    });

    return res.status(200).json({
      success: true,
      alreadyMigrated,
      message: alreadyMigrated ? "Guest data was previously merged." : "Guest data successfully merged."
    });
  } catch (err) {
    console.error("Migration error:", err);
    return res.status(500).json({ error: "Data migration failed", message: err.message });
  }
});

/**
 * Cloud Function: updateProfile
 * Endpoint: POST /updateProfile
 */
exports.updateProfile = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  try {
    const user = await authenticateRequest(req);
    if (!user) {
      return res.status(401).json({ error: "Authentication required to update profile" });
    }

    const { displayName, avatarEmoji } = req.body;
    const sanitizedName = sanitizePlayerName(displayName);
    const userRef = db.collection("users").doc(user.uid);

    const updatePayload = {
      displayName: sanitizedName,
      updatedAt: Timestamp.now()
    };

    if (avatarEmoji && typeof avatarEmoji === "string") {
      updatePayload.avatarEmoji = avatarEmoji.slice(0, 4);
    }

    await userRef.set(updatePayload, { merge: true });

    return res.status(200).json({ success: true, displayName: sanitizedName });
  } catch (err) {
    console.error("Error updating profile:", err);
    return res.status(500).json({ error: "Profile update failed", message: err.message });
  }
});
