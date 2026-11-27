# Block Puzzle Blast — Pro Arcade Falling Block Puzzle 🎮🧱

A world-class, premium falling-block arcade puzzle game featuring multiple game modes, full Super Rotation System (SRS) with wall kicks, standard 3-corner T-Spin detection, 3-piece Next preview queue, procedural Web Audio synthesized soundtrack, unlockable themes, customizable block art styles, colorblind accessibility, rebindable desktop keyboard controls, and tactile mobile touch controls.

---

## 🌟 Key Features

### 🕹️ 1. Professional Gameplay Engine
- **10×20 Matrix Board (200 visible cells):** Standard official dimensions with responsive cell scaling and 3D glossy block rendering.
- **7 Standard Tetrominoes:** Complete set of official shapes (`I`, `O`, `T`, `L`, `J`, `S`, `Z`) with vivid arcade neon colors.
- **Fair 7-Bag Randomizer:** Guarantees fair piece distribution—every piece appears once per 7-piece bag without long droughts.
- **Seeded Daily Randomizer:** Deterministic Mulberry32 seeded RNG ensuring identical piece sequences for all players on any given day.
- **Super Rotation System (SRS) & Wall Kicks:** Official clockwise and counter-clockwise rotation matrices with comprehensive 5-test wall kick tables (handles wall bumps, floor kicks, and tight slot spins).
- **Standard 3-Corner T-Spin Detection:** Detects both Full T-Spins and T-Spin Minis based on front-corner checks, awarding massive points, special fanfare, and achievements.
- **Ghost Piece Projection:** Real-time translucent projection indicating the exact landing spot of the falling piece.
- **3-Piece Next Queue & Hold Slot:**
  - Dedicated Hold slot (swap current piece once per drop).
  - Multi-piece Next Queue displaying the next 3 upcoming tetrominoes.
- **Dynamic 20+ Level Gravity:**
  - Balanced progression curve from Level 1 (1000ms/row) down to Level 20+ (14ms/row).
  - 500ms lock delay allows last-second shifts and rotations before locking (with up to 15 move-resets).

---

### 🏆 2. Six Rich Game Modes

1. **Classic Mode:**
   - Traditional endless falling-block gameplay.
   - Gravity accelerates every 10 lines across 20+ levels.
   - High-score leaderboard attack.
2. **Sprint Mode (40 Lines):**
   - Speedrun challenge: Clear 40 lines as fast as humanly possible!
   - Real-time stopwatch HUD (`MM:SS.ms`), personal best time tracking, and Sprint Leaderboard.
3. **Ultra Mode (3 Minutes):**
   - Fixed 180-second score attack session with countdown timer.
   - Maximize points, T-Spins, and Tetrises before the buzzer sounds!
4. **Zen Mode:**
   - Relaxed, calm endless flow state with gentle gravity and zero stress.
   - If blocks stack to the ceiling, top rows gently clear so you can continue relaxing.
5. **Daily Challenge:**
   - Fresh seeded challenge every calendar day (`YYYY-MM-DD`).
   - Clear 25 lines to maintain your daily streak badge (`🔥 X-Day Streak`) and record daily history.

---

### 🎨 3. Visual Themes, Block Styles & Accessibility

- **4 Visual Themes:**
  - **Premium Dark:** Deep Navy (`#11182B`) with soft lavender and arcade neon accents.
  - **Clean Light:** Crisp modern daylight aesthetic (`#F3F5FC`) with subtle shadows.
  - **Neon Synthwave:** 80s retro arcade vibes with hot magenta and cyan glow (`#120924`).
  - **Retro GameBoy:** Authentic 4-color monochrome olive/green nostalgic palette (`#8B956D`).
- **4 Block Art Styles:**
  - **Glossy 3D (Default):** Multi-layer specular bevels, reflections, and soft inset shadows.
  - **Minimalist Flat:** Ultra-clean flat colors with subtle borders.
  - **Neon Glow:** Hollow glowing borders with translucent core and vivid bloom.
  - **Retro Pixel:** Chunky pixel-art borders with retro specular corner notches.
- **4 Colorblind Palettes:**
  - Standard Colors, Deuteranopia / Protanopia, Tritanopia, High Contrast.
- **Accessibility:**
  - Reduced Motion toggle switch (minimizes screen shakes and particle explosions).
  - High-contrast typography and clear labels.

---

### 🎵 4. Procedural Web Audio Engine & Background Music

- **100% Synthesized Procedural Audio:** Zero external MP3/WAV dependencies, zero network latency, offline-ready.
- **Synthesized Background Music (BGM):**
  - An original 16-step upbeat synth-arpeggio bassline groove generated via Web Audio API oscillators, biquad lowpass filters, and gain envelopes.
  - Loops seamlessly, zero memory leaks, smoothly paused and resumed.
- **Independent Audio Controls:**
  - SFX Volume Slider (0% to 100%) and Mute toggle.
  - BGM Volume Slider (0% to 100%) and Mute toggle.
  - Mobile haptic vibration feedback via `navigator.vibrate`.

---

### 🎮 5. Mobile-First & Desktop Controls

#### Desktop Keyboard
- `Left Arrow` / `A`: Move Left (with customizable DAS and ARR)
- `Right Arrow` / `D`: Move Right (with customizable DAS and ARR)
- `Down Arrow` / `S`: Soft Drop (+1 pt per cell)
- `Up Arrow` / `W`: Rotate Clockwise
- `Z`: Rotate Counter-Clockwise
- `Spacebar`: Hard Drop (+2 pts per cell, instant lock)
- `C` / `Shift`: Hold Piece
- `P` / `Escape`: Pause / Menu
- **Rebindable Keys:** Click any key chip in Settings to map your own custom key!
- **Handling Sliders:** Tune your own DAS (80ms - 250ms) and ARR (15ms - 60ms).

#### Mobile Touch & Gestures
- **On-Screen Control Pad:**
  - Tactile D-Pad (`◀`, `▶`, `▼` with press-and-hold auto-repeat).
  - Dedicated action buttons: **Rotate (↻)**, **Hard Drop (⚡)**, **Hold (⇄)**, and **Pause (⏸)**.
- **Board Touch & Swipe Gestures:**
  - Swipe Left / Right to move.
  - Swipe Down for Soft Drop.
  - Tap board to Rotate.
- **Safe-Area Aware:** Complete padding adjustments for iPhone notches and dynamic viewport sizing (`env(safe-area-inset-*)`).

---

### 📊 6. Achievements, Profile & Leaderboards

- **12+ In-Game Achievements:** "First Drop", "Tetris Master", "Back-to-Back", "T-Spin Magician", "Combo King", "Decade Veteran", "Grandmaster", "High Roller", "Sprint Finisher", "Ultra Striker", "Daily Devotee", "Streak Keeper", "Zen Nirvana".
- **Achievement Toast Notifications:** Animated banner slides down in real-time when an achievement is unlocked.
- **Player Profile:** Choose your custom avatar (`⚡`, `🔥`, `👑`, `💎`, `🚀`, `👾`), enter your handle, and review lifetime stats.
- **Mode-Specific Leaderboards:** Separate Top 10 rankings for Classic, Sprint (40L), Ultra (3M), and Daily records.

---

## 🚀 How to Run Locally

Because this project uses ES6 JavaScript modules (`import` / `export`), modern browsers require it to be served via a local web server:

```bash
# In the project directory:
python3 -m http.server 8080
```
Open [http://localhost:8080](http://localhost:8080) in your browser.
Mobile devices on the same Wi-Fi can open `http://<your-local-ip>:8080`.

### Local Supabase Backend (Optional)
1. Start Docker Desktop and install the [Supabase CLI](https://supabase.com/docs/guides/cli).
2. Start the local stack (`supabase/config.jsonc`):
   ```bash
   supabase start
   ```
   This applies the local migration sequence (`20261123000001` → `20261126000002` → `20261126000003`) in disposable Docker containers without touching any remote project.

---

## 🛠️ Technology Stack

- **Frontend:** Vanilla HTML5, CSS3, ES6 Modules (`js/*.js`), PWA (`manifest.json`, `sw.js`), Web Audio API.
- **Backend / Database:** Supabase PostgreSQL (RLS + `SECURITY DEFINER` RPCs), Supabase Auth (Google OAuth + Guest fallback), Supabase Edge Functions (Deno / TypeScript).
- **Hosting:** Static site deployment on Netlify (`https://idyllic-eclair-3df966.netlify.app`).

---

## 🔐 Environment Variables & Configuration

- See [`.env.example`](.env.example) for required variables (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).
- Frontend public configuration lives in [`js/supabase-config.js`](js/supabase-config.js) (only the public `supabaseUrl` and publishable/anon key belong in client code; never commit `service_role` keys or `.env` files).

---

## 🧪 Testing Instructions

Run the Node.js verification suites:

```bash
node test/suite.js                         # Core Tetris engine & anti-cheat
node test/phase4-suite.js                  # Phase 4 client/offline/leaderboard tests
node test/stage3-security-verification.js  # Stage 3 SQL invariants, batch sync, rank parity
node test/get-leaderboard-validation.js    # get-leaderboard parameter & rank validation
node test/leaderboard-xss.js               # Leaderboard & avatar XSS regression tests
node test/supabase-security-penetration.js # Simulated RLS & Edge Function security checks
```

---

## 🗄️ Supabase Architecture & Migration Process

- **Tables:** `public.profiles`, `public.player_stats`, `public.scores`, `public.leaderboard_entries` (all protected by Row Level Security; client writes to `scores`, `player_stats`, and `leaderboard_entries` are denied).
- **Edge Functions:** `submit-score` (live + offline batch delegation), `get-leaderboard` (deterministic tie-breaking: `time_ms ASC, updated_at ASC, user_id ASC` for Sprint; `score DESC, updated_at ASC, user_id ASC` otherwise), `migrate-guest`, `update-profile`.
- **Migrations (`supabase/migrations/`):**
  1. `20261123000001_initial_schema.sql` — Base tables, indexes, and RLS policies.
  2. `20261126000002_stage3_schema_and_backups.sql` — Preflight checks, restricted backups, `(user_id, game_session_id)` uniqueness, daily duplicate consolidation, surrogate `id` PK, and deterministic ordering indexes.
  3. `20261126000003_stage3_rpcs_and_grants.sql` — `private.*` validators/processors and `submit_live_score` / `submit_offline_batch` RPCs.
- **Rollback & Recovery (`supabase/scripts/`):** `rollback_stage3.sql` and `recover_stage3_from_archive.sql` (manual operator scripts, not auto-applied).

---

## 🌐 Netlify Deployment

- The repository is a zero-build static site (publish directory: repository root `.`).
- Pushing to the connected production branch (`main` on `origin`) may trigger an automatic Netlify production deployment to `https://idyllic-eclair-3df966.netlify.app`.
- **Important:** Always ensure remote Supabase migrations and Edge Functions are deployed and verified in staging before deploying incompatible client changes to production.

---

## ⚠️ Known Limitations

- `recover_stage3_from_archive.sql` restores schema/data only; `20261126000003_stage3_rpcs_and_grants.sql` must be re-applied to restore RPCs/grants after a rollback, and `is_new_record` is not preserved for non-conflict legacy rows across a rollback/recovery cycle.
- Stage 3 migrations (`20261126000002`, `20261126000003`) have been verified on the local Docker Supabase stack, **not** yet against a live remote staging/production database or live Deno Edge Function runtime.
