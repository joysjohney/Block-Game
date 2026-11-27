/**
 * Block Puzzle Blast - Main Application Bootstrap (Pro Arcade Edition)
 * Initializes audio synthesizers, BGM engine, particle engine,
 * interactive screens, modals, custom keybindings, and event handlers.
 */

import { TetrisUI } from './ui.js';
import { TetrisGameEngine, GAME_MODES } from './game.js';
import { FX } from './animations.js';
import { Audio } from './audio.js';
import { Storage } from './storage.js';
import { Auth, AUTH_STATUS } from './auth-service.js';
import { ProfileEngine } from './profile-service.js';
import { LeaderboardAPI } from './leaderboard-api.js';

function initApp() {
  // 1. Initialize UI & Game Engine
  const ui = new TetrisUI();
  const game = new TetrisGameEngine(ui);
  window.__APP_INITIALIZED__ = true;
  window.__game = game;
  window.__ui = ui;

  // Initialize Canvas Particle Engine
  const fxCanvas = document.getElementById('fx-canvas');
  if (fxCanvas) {
    FX.init(fxCanvas);
  }

  // 2. Load & Apply Saved Settings
  const settings = Storage.getSettings();
  Audio.setSoundEnabled(settings.sound);
  Audio.setSfxVolume(settings.sfxVolume !== undefined ? settings.sfxVolume : 0.8);
  Audio.setMusicEnabled(settings.music !== undefined ? settings.music : true);
  Audio.setMusicVolume(settings.musicVolume !== undefined ? settings.musicVolume : 0.4);
  Audio.setHapticEnabled(settings.haptic);
  FX.setReducedMotion(settings.reducedMotion);

  if (settings.reducedMotion) {
    document.body.classList.add('reduced-motion');
  }

  // Populate settings form controls
  const soundToggle = document.getElementById('setting-sound');
  const musicToggle = document.getElementById('setting-music');
  const hapticToggle = document.getElementById('setting-haptic');
  const motionToggle = document.getElementById('setting-motion');
  const sfxSlider = document.getElementById('slider-sfx-volume');
  const bgmSlider = document.getElementById('slider-bgm-volume');
  const themeSelect = document.getElementById('select-theme');
  const blockStyleSelect = document.getElementById('select-block-style');
  const colorblindSelect = document.getElementById('select-colorblind');
  const dasSlider = document.getElementById('slider-das');
  const arrSlider = document.getElementById('slider-arr');
  const valDas = document.getElementById('val-das');
  const valArr = document.getElementById('val-arr');

  if (soundToggle) soundToggle.checked = settings.sound;
  if (musicToggle) musicToggle.checked = settings.music !== undefined ? settings.music : true;
  if (hapticToggle) hapticToggle.checked = settings.haptic;
  if (motionToggle) motionToggle.checked = settings.reducedMotion;
  if (sfxSlider) sfxSlider.value = settings.sfxVolume !== undefined ? settings.sfxVolume : 0.8;
  if (bgmSlider) bgmSlider.value = settings.musicVolume !== undefined ? settings.musicVolume : 0.4;
  if (themeSelect) themeSelect.value = settings.theme || 'dark';
  if (blockStyleSelect) blockStyleSelect.value = settings.blockStyle || 'glossy';
  if (colorblindSelect) colorblindSelect.value = settings.colorblind || 'default';
  if (dasSlider) dasSlider.value = settings.das || 150;
  if (arrSlider) arrSlider.value = settings.arr || 35;
  if (valDas) valDas.textContent = settings.das || 150;
  if (valArr) valArr.textContent = settings.arr || 35;

  updateSoundIcon(settings.sound);
  updateMusicIcon(settings.music !== undefined ? settings.music : true);

  // Initialize game & controls
  game.init();

  // Show Home Screen initially
  ui.showScreen('home');

  // Initialize Supabase Authentication & Profile Listeners (non-blocking for Guest Mode)
  Auth.init();
  Auth.onAuthStateChanged(async (user, status) => {
    ui.updateHomeCard();
    if (status === AUTH_STATUS.AUTHENTICATED && user && !user.isGuest) {
      ui.closeModal(ui.authModal);
      await ProfileEngine.migrateGuestToGoogleAccount(user);
      await LeaderboardAPI.syncOfflineQueue();
      try {
        const pendingMode = typeof localStorage !== 'undefined' ? localStorage.getItem('bpb_pending_play_mode') : null;
        if (pendingMode) {
          localStorage.removeItem('bpb_pending_play_mode');
          ui.closeModal(ui.playChoiceModal);
          game.startNewGame(pendingMode);
        }
      } catch (e) {}
    }
    if (ui.profileModal.classList.contains('active')) {
      ui.renderProfile();
    }
  });

  // 3. Audio unlock on first user gesture
  const unlockAudio = () => {
    Audio.init();
    document.removeEventListener('pointerdown', unlockAudio);
    document.removeEventListener('keydown', unlockAudio);
  };
  document.addEventListener('pointerdown', unlockAudio);
  document.addEventListener('keydown', unlockAudio);

  // 4. Wire Up Navigation & Game Actions

  // Home Screen: Single PLAY Button -> Opens Choose How to Play Modal
  const homePlayBtn = document.getElementById('btn-home-play');
  homePlayBtn?.addEventListener('click', () => {
    Audio.playClick();
    ui.updateHomeCard();
    ui.openModal(ui.playChoiceModal);
  });

  // Choose How to Play Modal: Option 1 (Play as Guest) & Option 2 (Sign in with Google)
  const btnChoiceGuest = document.getElementById('btn-choice-guest');
  btnChoiceGuest?.addEventListener('click', () => {
    Audio.playClick();
    Auth.enterGuestMode();
    ui.closeModal(ui.playChoiceModal);
    game.startNewGame(GAME_MODES.CLASSIC);
  });

  const btnChoiceGoogle = document.getElementById('btn-choice-google');
  btnChoiceGoogle?.addEventListener('click', async () => {
    Audio.playClick();
    if (Auth.isAuthenticated()) {
      ui.closeModal(ui.playChoiceModal);
      game.startNewGame(GAME_MODES.CLASSIC);
      return;
    }

    const errBanner = document.getElementById('play-choice-error-msg');
    if (errBanner) errBanner.style.display = 'none';
    const labelEl = document.getElementById('btn-choice-google-text');
    const originalText = labelEl ? labelEl.textContent : 'Sign in with Google';
    if (labelEl) labelEl.textContent = 'Signing in...';
    btnChoiceGoogle.disabled = true;

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('bpb_pending_play_mode', GAME_MODES.CLASSIC);
      }
    } catch (e) {}

    const res = await Auth.signInWithGoogle();
    btnChoiceGoogle.disabled = false;
    if (labelEl) labelEl.textContent = originalText;

    if (!res.success && !res.cancelled) {
      try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem('bpb_pending_play_mode');
      } catch (e) {}
      if (errBanner) {
        errBanner.textContent = res.error || 'Failed to sign in with Google.';
        errBanner.style.display = 'block';
      }
    }
  });

  // Home Screen: Modes Hub
  const homeModesBtn = document.getElementById('btn-home-modes');
  homeModesBtn?.addEventListener('click', () => {
    Audio.playClick();
    ui.openModal(ui.modesModal);
  });

  // Home Screen: Quick Daily Challenge
  const quickDailyBtn = document.getElementById('btn-quick-daily');
  quickDailyBtn?.addEventListener('click', () => {
    Audio.playClick();
    game.startNewGame(GAME_MODES.DAILY);
  });

  // Mode Cards in Mode Modal
  const modeCards = document.querySelectorAll('.mode-card');
  modeCards.forEach(card => {
    const playBtn = card.querySelector('.btn-mode-start') || card;
    playBtn.addEventListener('click', () => {
      Audio.playClick();
      const mode = card.dataset.mode || GAME_MODES.CLASSIC;
      ui.closeModal(ui.modesModal);
      game.startNewGame(mode);
    });
  });

  // Home Screen: Profile
  const homeProfileBtn = document.getElementById('btn-home-profile');
  homeProfileBtn?.addEventListener('click', async () => {
    Audio.playClick();
    ui.openModal(ui.profileModal);
    await ui.renderProfile();
  });

  // Home Screen: Achievements
  const homeAchievementsBtn = document.getElementById('btn-home-achievements');
  homeAchievementsBtn?.addEventListener('click', () => {
    Audio.playClick();
    ui.renderAchievements();
    ui.openModal(ui.achievementsModal);
  });

  // Home Screen: Leaderboard
  const homeLeaderboardBtn = document.getElementById('btn-home-leaderboard');
  homeLeaderboardBtn?.addEventListener('click', () => {
    Audio.playClick();
    ui.renderLeaderboard('classic');
    ui.openModal(ui.leaderboardModal);
  });

  // Home Screen: How to Play
  const homeHelpBtn = document.getElementById('btn-home-help');
  homeHelpBtn?.addEventListener('click', () => {
    Audio.playClick();
    ui.openModal(ui.howToPlayModal);
  });

  // Home Screen: Settings
  const homeSettingsBtn = document.getElementById('btn-home-settings');
  homeSettingsBtn?.addEventListener('click', () => {
    Audio.playClick();
    ui.renderKeybinds(game.controls);
    ui.openModal(ui.settingsModal);
  });

  let ignoreNextPopState = false;
  let isHandlingNavigation = false;

  function exitToHome({ fromPopState = false } = {}) {
    ui.closeModal(ui.pauseModal);
    ui.closeModal(ui.leaveGameModal);
    ui.closeModal(ui.gameOverModal);
    ui.closeModal(ui.modesModal);
    ui.closeModal(ui.playChoiceModal);
    game.abortToHome();
    ui.showScreen('home');

    if (!fromPopState && typeof window !== 'undefined' && window.history?.state?.screen === 'game') {
      ignoreNextPopState = true;
      window.history.back();
    }
  }

  function handleHomeNavigation({ fromPopState = false } = {}) {
    if (isHandlingNavigation) return;
    isHandlingNavigation = true;
    try {
      if (game.state === 'PLAYING') {
        if (fromPopState && typeof window !== 'undefined' && window.history) {
          window.history.pushState({ screen: 'game' }, '');
        }
        game.pauseWithoutModal();
        ui.openModal(ui.leaveGameModal);
      } else {
        exitToHome({ fromPopState });
      }
    } finally {
      isHandlingNavigation = false;
    }
  }

  // Header Home Button
  const headerHomeBtn = document.getElementById('btn-game-home');
  headerHomeBtn?.addEventListener('click', () => {
    Audio.playClick();
    handleHomeNavigation();
  });

  // Leave Game Confirmation Modal Actions
  const btnLeaveResume = document.getElementById('btn-leave-resume');
  btnLeaveResume?.addEventListener('click', () => {
    Audio.playClick();
    ui.closeModal(ui.leaveGameModal);
    game.resumeGame();
  });

  const btnLeaveConfirm = document.getElementById('btn-leave-confirm');
  btnLeaveConfirm?.addEventListener('click', () => {
    Audio.playClick();
    exitToHome();
  });

  // Android / Browser Back Navigation
  window.addEventListener('popstate', () => {
    if (ignoreNextPopState) {
      ignoreNextPopState = false;
      return;
    }
    if (ui.gameScreen?.classList.contains('active')) {
      handleHomeNavigation({ fromPopState: true });
    }
  });

  // Header Brand click -> Return to Home or Pause
  const headerBrand = document.getElementById('header-brand');
  headerBrand?.addEventListener('click', () => {
    Audio.playClick();
    if (game.isPlaying()) {
      game.togglePause();
    } else {
      exitToHome();
    }
  });

  // Header Sound Toggle Button
  const headerSoundBtn = document.getElementById('btn-sound-toggle');
  headerSoundBtn?.addEventListener('click', () => {
    const current = Storage.getSettings();
    const updated = !current.sound;
    current.sound = updated;
    Storage.saveSettings(current);
    Audio.setSoundEnabled(updated);

    if (soundToggle) soundToggle.checked = updated;
    updateSoundIcon(updated);
    if (updated) Audio.playClick();
  });

  // Header Music Toggle Button
  const headerMusicBtn = document.getElementById('btn-music-toggle');
  headerMusicBtn?.addEventListener('click', () => {
    const current = Storage.getSettings();
    const updated = !(current.music !== undefined ? current.music : true);
    current.music = updated;
    Storage.saveSettings(current);
    Audio.setMusicEnabled(updated);

    if (musicToggle) musicToggle.checked = updated;
    updateMusicIcon(updated);
    if (updated) Audio.playClick();
  });

  // Header Pause Button
  const headerPauseBtn = document.getElementById('btn-game-pause');
  headerPauseBtn?.addEventListener('click', () => {
    game.togglePause();
  });

  // Pause Modal: Resume Button
  const btnPauseResume = document.getElementById('btn-pause-resume');
  btnPauseResume?.addEventListener('click', () => {
    game.resumeGame();
  });

  // Pause Modal: Restart Button
  const btnPauseRestart = document.getElementById('btn-pause-restart');
  btnPauseRestart?.addEventListener('click', () => {
    ui.closeModal(ui.pauseModal);
    game.startNewGame(game.mode);
  });

  // Pause Modal: Change Mode Button
  const btnPauseModes = document.getElementById('btn-pause-modes');
  btnPauseModes?.addEventListener('click', () => {
    ui.closeModal(ui.pauseModal);
    ui.openModal(ui.modesModal);
  });

  // Hold Tray Direct Click/Tap
  const trayHold = document.getElementById('tray-hold');
  trayHold?.addEventListener('click', () => {
    if (game.isPlaying()) {
      Audio.playClick();
      game.holdPiece();
    }
  });

  // Bottom Controls
  const btnRestart = document.getElementById('btn-restart');
  btnRestart?.addEventListener('click', () => {
    Audio.playClick();
    game.startNewGame(game.mode);
  });

  const btnBottomModes = document.getElementById('btn-bottom-modes');
  btnBottomModes?.addEventListener('click', () => {
    Audio.playClick();
    if (game.isPlaying()) game.togglePause();
    ui.openModal(ui.modesModal);
  });

  const btnBottomLeaderboard = document.getElementById('btn-bottom-leaderboard');
  btnBottomLeaderboard?.addEventListener('click', () => {
    Audio.playClick();
    if (game.isPlaying()) game.togglePause();
    ui.renderLeaderboard(game.mode, ui.activeLeaderboardTimeframe, ui.activeLeaderboardScope);
    ui.openModal(ui.leaderboardModal);
  });

  const btnBottomHelp = document.getElementById('btn-bottom-help');
  btnBottomHelp?.addEventListener('click', () => {
    Audio.playClick();
    if (game.isPlaying()) game.togglePause();
    ui.openModal(ui.howToPlayModal);
  });

  // Game Over Modal: Play Again
  const btnGoPlayAgain = document.getElementById('btn-go-play-again');
  btnGoPlayAgain?.addEventListener('click', () => {
    Audio.playClick();
    ui.closeModal(ui.gameOverModal);
    game.startNewGame(game.mode);
  });

  // Game Over Modal: Modes
  const btnGoModes = document.getElementById('btn-go-modes');
  btnGoModes?.addEventListener('click', () => {
    Audio.playClick();
    ui.closeModal(ui.gameOverModal);
    ui.openModal(ui.modesModal);
  });

  // Game Over Modal: Leaderboard
  const btnGoLeaderboard = document.getElementById('btn-go-leaderboard');
  btnGoLeaderboard?.addEventListener('click', () => {
    Audio.playClick();
    ui.closeModal(ui.gameOverModal);
    ui.renderLeaderboard(game.mode, ui.activeLeaderboardTimeframe, ui.activeLeaderboardScope);
    ui.openModal(ui.leaderboardModal);
  });

  // Leaderboard Category Tabs (Overall, Classic, Sprint, Ultra, Daily)
  const lbTabs = document.querySelectorAll('.leaderboard-tabs .tab-btn');
  lbTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      Audio.playClick();
      const tabMode = tab.dataset.tab;
      ui.renderLeaderboard(tabMode, ui.activeLeaderboardTimeframe, ui.activeLeaderboardScope);
    });
  });

  // Leaderboard Scope Toggle (Global Online vs Local Device)
  document.getElementById('btn-lb-scope-global')?.addEventListener('click', () => {
    Audio.playClick();
    ui.renderLeaderboard(ui.activeLeaderboardTab, ui.activeLeaderboardTimeframe, 'global');
  });

  document.getElementById('btn-lb-scope-local')?.addEventListener('click', () => {
    Audio.playClick();
    ui.renderLeaderboard(ui.activeLeaderboardTab, ui.activeLeaderboardTimeframe, 'local');
  });

  // Leaderboard Timeframe Buttons (All-Time, Weekly, Monthly)
  const tfButtons = document.querySelectorAll('.leaderboard-timeframe-row .tf-btn');
  tfButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      Audio.playClick();
      ui.renderLeaderboard(ui.activeLeaderboardTab, btn.dataset.tf, 'global');
    });
  });

  // Profile Modal: Avatar selection
  const avatarOptions = document.querySelectorAll('.avatar-option');
  avatarOptions.forEach(av => {
    av.addEventListener('click', () => {
      Audio.playClick();
      avatarOptions.forEach(a => a.classList.remove('active'));
      av.classList.add('active');

      const s = Storage.getSettings();
      s.playerAvatar = av.dataset.avatar || '⚡';
      Storage.saveSettings(s);
      if (ui.homeAvatarPill) ui.homeAvatarPill.textContent = s.playerAvatar;
    });
  });

  // Profile Modal: Save Name Button
  const btnSaveProfileName = document.getElementById('btn-save-profile-name');
  btnSaveProfileName?.addEventListener('click', async () => {
    Audio.playClick();
    const nameInput = document.getElementById('profile-name-input');
    if (nameInput) {
      await ProfileEngine.updateDisplayName(nameInput.value);
      btnSaveProfileName.textContent = 'Saved!';
      setTimeout(() => { if (btnSaveProfileName) btnSaveProfileName.textContent = 'Save'; }, 1500);
      ui.updateHomeCard();
      ui.renderProfile();
    }
  });

  // Profile Modal: Copy Player ID to Clipboard
  const profileIdChip = document.getElementById('profile-id-chip');
  profileIdChip?.addEventListener('click', () => {
    Audio.playClick();
    const user = Auth.getCurrentUser();
    if (navigator.clipboard) {
      navigator.clipboard.writeText(user.uid).then(() => {
        const idValEl = document.getElementById('profile-id-val');
        if (idValEl) {
          const original = idValEl.textContent;
          idValEl.textContent = 'Copied to clipboard!';
          setTimeout(() => { if (idValEl) idValEl.textContent = original; }, 1800);
        }
      }).catch(() => {});
    }
  });

  // Profile Modal: Manage / Sign in with Google Action
  const btnProfileAuthAction = document.getElementById('btn-profile-auth-action');
  btnProfileAuthAction?.addEventListener('click', () => {
    Audio.playClick();
    ui.renderAuthModal();
    ui.openModal(ui.authModal);
  });

  // Auth Modal: Sign In with Google Button
  const btnModalGoogleSignIn = document.getElementById('btn-modal-google-signin');
  btnModalGoogleSignIn?.addEventListener('click', async () => {
    Audio.playClick();
    const btnText = btnModalGoogleSignIn.querySelector('span');
    const originalText = btnText ? btnText.textContent : 'Continue with Google';
    if (btnText) btnText.textContent = 'Signing in...';
    btnModalGoogleSignIn.disabled = true;

    const errBanner = document.getElementById('auth-error-msg');
    if (errBanner) errBanner.style.display = 'none';

    const res = await Auth.signInWithGoogle();
    btnModalGoogleSignIn.disabled = false;
    if (btnText) btnText.textContent = originalText;

    if (res.success) {
      if (res.user) {
        await ProfileEngine.migrateGuestToGoogleAccount(res.user);
      }
      ui.updateHomeCard();
      ui.closeModal(ui.authModal);
      if (ui.profileModal.classList.contains('active')) {
        ui.renderProfile();
      }
    } else if (res.error && !res.cancelled) {
      if (errBanner) {
        errBanner.textContent = res.error;
        errBanner.style.display = 'block';
      }
    }
  });

  // Auth Modal: Continue Playing as Guest Button
  const btnModalPlayGuest = document.getElementById('btn-modal-play-guest');
  btnModalPlayGuest?.addEventListener('click', () => {
    Audio.playClick();
    Auth.enterGuestMode();
    ui.updateHomeCard();
    ui.closeModal(ui.authModal);
  });

  // Auth Modal: Sign Out Button
  const btnModalGoogleSignOut = document.getElementById('btn-modal-google-signout');
  btnModalGoogleSignOut?.addEventListener('click', async () => {
    Audio.playClick();
    await Auth.signOut();
    ui.updateHomeCard();
    ui.renderAuthModal();
    if (ui.profileModal.classList.contains('active')) {
      ui.renderProfile();
    }
  });

  // Settings: Audio Toggles & Sliders
  soundToggle?.addEventListener('change', (e) => {
    const s = Storage.getSettings();
    s.sound = e.target.checked;
    Storage.saveSettings(s);
    Audio.setSoundEnabled(s.sound);
    updateSoundIcon(s.sound);
  });

  musicToggle?.addEventListener('change', (e) => {
    const s = Storage.getSettings();
    s.music = e.target.checked;
    Storage.saveSettings(s);
    Audio.setMusicEnabled(s.music);
    updateMusicIcon(s.music);
  });

  sfxSlider?.addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    const s = Storage.getSettings();
    s.sfxVolume = val;
    Storage.saveSettings(s);
    Audio.setSfxVolume(val);
  });

  bgmSlider?.addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    const s = Storage.getSettings();
    s.musicVolume = val;
    Storage.saveSettings(s);
    Audio.setMusicVolume(val);
  });

  hapticToggle?.addEventListener('change', (e) => {
    const s = Storage.getSettings();
    s.haptic = e.target.checked;
    Storage.saveSettings(s);
    Audio.setHapticEnabled(s.haptic);
  });

  motionToggle?.addEventListener('change', (e) => {
    const s = Storage.getSettings();
    s.reducedMotion = e.target.checked;
    Storage.saveSettings(s);
    FX.setReducedMotion(s.reducedMotion);
    document.body.classList.toggle('reduced-motion', s.reducedMotion);
  });

  // Settings: Themes & Styles
  themeSelect?.addEventListener('change', (e) => {
    const val = e.target.value;
    const s = Storage.getSettings();
    s.theme = val;
    Storage.saveSettings(s);
    ui.applyTheme(val);
    Audio.playClick();
  });

  blockStyleSelect?.addEventListener('change', (e) => {
    const val = e.target.value;
    const s = Storage.getSettings();
    s.blockStyle = val;
    Storage.saveSettings(s);
    ui.applyBlockStyle(val);
    Audio.playClick();
  });

  colorblindSelect?.addEventListener('change', (e) => {
    const val = e.target.value;
    const s = Storage.getSettings();
    s.colorblind = val;
    Storage.saveSettings(s);
    ui.applyColorblind(val);
    Audio.playClick();
  });

  // Settings: Handling DAS & ARR
  dasSlider?.addEventListener('input', (e) => {
    const val = parseInt(e.target.value, 10);
    if (valDas) valDas.textContent = val;
    const s = Storage.getSettings();
    s.das = val;
    Storage.saveSettings(s);
    game.controls.updateSettings();
  });

  arrSlider?.addEventListener('input', (e) => {
    const val = parseInt(e.target.value, 10);
    if (valArr) valArr.textContent = val;
    const s = Storage.getSettings();
    s.arr = val;
    Storage.saveSettings(s);
    game.controls.updateSettings();
  });

  // Settings: Reset Buttons
  const btnResetStats = document.getElementById('btn-reset-stats');
  btnResetStats?.addEventListener('click', () => {
    if (confirm('Are you sure you want to reset all lifetime statistics?')) {
      Storage.resetStats();
      ui.updateHomeCard();
      Audio.playClick();
      alert('Lifetime statistics have been reset.');
    }
  });

  const btnResetLeaderboard = document.getElementById('btn-reset-leaderboard');
  btnResetLeaderboard?.addEventListener('click', () => {
    if (confirm('Are you sure you want to reset all local leaderboards?')) {
      Storage.resetAllLeaderboards();
      Audio.playClick();
      alert('Leaderboards have been reset.');
    }
  });

  // Modal Close Buttons
  const closeButtons = document.querySelectorAll('[data-close-modal]');
  closeButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      Audio.playClick();
      const modal = btn.closest('.modal-backdrop');
      ui.closeModal(modal);
      if ((modal === ui.pauseModal || modal === ui.leaveGameModal) && game.state === 'PAUSED') {
        game.resumeGame();
      }
    });
  });

  // Modal Backdrop click to close (except pause & game over)
  const dismissableModals = [ui.settingsModal, ui.leaderboardModal, ui.howToPlayModal, ui.modesModal, ui.achievementsModal, ui.profileModal, ui.playChoiceModal];
  dismissableModals.forEach(modal => {
    modal?.addEventListener('click', (e) => {
      if (e.target === modal) {
        ui.closeModal(modal);
      }
    });
  });

  function updateSoundIcon(enabled) {
    const on = document.getElementById('icon-sound-on');
    const off = document.getElementById('icon-sound-off');
    if (on && off) {
      on.style.display = enabled ? 'block' : 'none';
      off.style.display = enabled ? 'none' : 'block';
    }
  }

  function updateMusicIcon(enabled) {
    const on = document.getElementById('icon-music-on');
    const off = document.getElementById('icon-music-off');
    if (on && off) {
      on.style.display = enabled ? 'block' : 'none';
      off.style.display = enabled ? 'none' : 'block';
    }
  }

  // Register Production Service Worker for offline play resilience
  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then((registration) => {
        console.info('[PWA] Service Worker registered successfully, scope:', registration.scope);
      }).catch((err) => {
        console.warn('[PWA] Service Worker registration failed (non-blocking):', err);
      });
    });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
