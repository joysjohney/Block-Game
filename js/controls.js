/**
 * Block Puzzle Blast - Player Controls Engine (Tetris Edition)
 * Handles Desktop Keyboard (configurable keybindings, custom DAS/ARR auto-repeat),
 * Mobile Gestures (swipe left/right/down, tap to rotate),
 * and On-Screen Virtual Controls with repeat-while-held.
 */

import { Storage, DEFAULT_KEYBINDINGS } from './storage.js';

export class ControlsManager {
  constructor(game) {
    this.game = game;

    // Load custom settings
    const settings = Storage.getSettings();
    this.keybindings = settings.keybindings || { ...DEFAULT_KEYBINDINGS };
    this.dasDelay = settings.das || 150; // Initial delay before repeat (ms)
    this.arrDelay = settings.arr || 35;  // Auto-repeat rate (ms)

    // Key states and timers
    this.keyState = {};
    this.dasTimers = {};

    // Touch gesture tracking
    this.touchStartX = 0;
    this.touchStartY = 0;
    this.touchStartTime = 0;
    this.swipeThreshold = 22; // Min distance for swipe detection (px)
    this.hasSwiped = false;

    // Mobile button repeat intervals
    this.holdIntervals = {};

    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);

    // Rebinding state
    this.isRebinding = false;
    this.rebindingAction = null;
    this.onRebindComplete = null;
  }

  init(boardWrapperEl) {
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);

    if (boardWrapperEl) {
      this.bindBoardGestures(boardWrapperEl);
    }

    this.bindOnScreenControls();
  }

  updateSettings() {
    const s = Storage.getSettings();
    this.keybindings = s.keybindings || { ...DEFAULT_KEYBINDINGS };
    this.dasDelay = s.das || 150;
    this.arrDelay = s.arr || 35;
  }

  destroy() {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    this.clearAllTimers();
  }

  clearAllTimers() {
    Object.values(this.dasTimers).forEach(t => clearTimeout(t));
    this.dasTimers = {};
    Object.values(this.holdIntervals).forEach(i => clearInterval(i));
    this.holdIntervals = {};
    this.keyState = {};
  }

  /**
   * Listen for next keypress to rebind an action
   */
  startRebinding(actionName, callback) {
    this.isRebinding = true;
    this.rebindingAction = actionName;
    this.onRebindComplete = callback;
  }

  cancelRebinding() {
    this.isRebinding = false;
    this.rebindingAction = null;
    this.onRebindComplete = null;
  }

  handleKeyDown(e) {
    // If in rebinding mode
    if (this.isRebinding && this.rebindingAction) {
      e.preventDefault();
      const code = e.code;
      const settings = Storage.getSettings();
      settings.keybindings[this.rebindingAction] = [code];
      Storage.saveSettings(settings);
      this.keybindings = settings.keybindings;

      const cb = this.onRebindComplete;
      const act = this.rebindingAction;
      this.cancelRebinding();
      if (cb) cb(act, code);
      return;
    }

    // Check pause action first
    if (this.isActionKey('pause', e.code)) {
      e.preventDefault();
      this.game.togglePause();
      return;
    }

    if (!this.game.isPlaying()) return;

    // Prevent default scroll keys
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) {
      e.preventDefault();
    }

    if (this.keyState[e.code]) return; // Already held
    this.keyState[e.code] = true;

    if (this.isActionKey('moveLeft', e.code)) {
      this.game.moveLeft();
      this.startDAS(e.code, () => this.game.moveLeft());
    } else if (this.isActionKey('moveRight', e.code)) {
      this.game.moveRight();
      this.startDAS(e.code, () => this.game.moveRight());
    } else if (this.isActionKey('softDrop', e.code)) {
      this.game.setSoftDrop(true);
    } else if (this.isActionKey('rotateCW', e.code)) {
      this.game.rotate(true); // Clockwise
    } else if (this.isActionKey('rotateCCW', e.code)) {
      this.game.rotate(false); // Counter-Clockwise
    } else if (this.isActionKey('hardDrop', e.code)) {
      this.game.hardDrop();
    } else if (this.isActionKey('hold', e.code)) {
      this.game.holdPiece();
    }
  }

  handleKeyUp(e) {
    this.keyState[e.code] = false;
    if (this.dasTimers[e.code]) {
      clearTimeout(this.dasTimers[e.code]);
      clearInterval(this.dasTimers[e.code]);
      delete this.dasTimers[e.code];
    }

    if (this.isActionKey('softDrop', e.code)) {
      this.game.setSoftDrop(false);
    }
  }

  isActionKey(action, code) {
    const list = this.keybindings[action];
    return Array.isArray(list) && list.includes(code);
  }

  startDAS(code, action) {
    if (this.dasTimers[code]) clearTimeout(this.dasTimers[code]);

    this.dasTimers[code] = setTimeout(() => {
      this.dasTimers[code] = setInterval(() => {
        if (this.keyState[code] && this.game.isPlaying()) {
          action();
        } else {
          clearInterval(this.dasTimers[code]);
          delete this.dasTimers[code];
        }
      }, this.arrDelay);
    }, this.dasDelay);
  }

  /**
   * Swipe, tap, and drag controls on the board container
   */
  bindBoardGestures(el) {
    if (!el) return;
    el.style.touchAction = 'none';

    el.addEventListener('pointerdown', (e) => {
      if (!this.game.isPlaying()) return;
      if (e.cancelable) e.preventDefault();
      this.touchStartX = e.clientX;
      this.touchStartY = e.clientY;
      this.touchStartTime = performance.now();
      this.hasSwiped = false;
    }, { passive: false });

    el.addEventListener('pointermove', (e) => {
      if (!this.game.isPlaying() || this.touchStartTime === 0) return;
      if (e.cancelable) e.preventDefault();

      const dx = e.clientX - this.touchStartX;
      const dy = e.clientY - this.touchStartY;

      // Calculate dynamic step threshold based on board cell scale
      const cellWidth = Math.max(16, (el.offsetWidth || 200) / 10);
      const moveThreshold = cellWidth * 0.8;

      // Horizontal dragging / swipe
      if (Math.abs(dx) >= moveThreshold && Math.abs(dx) > Math.abs(dy)) {
        if (dx > 0) {
          this.game.moveRight();
        } else {
          this.game.moveLeft();
        }
        this.touchStartX = e.clientX;
        this.touchStartY = e.clientY;
        this.hasSwiped = true;
      }
      // Vertical swipe down (soft drop step)
      else if (dy > moveThreshold * 1.3 && dy > Math.abs(dx) * 1.2) {
        this.game.setSoftDrop(true);
        this.touchStartY = e.clientY;
        this.hasSwiped = true;
      }
    }, { passive: false });

    const endTouch = () => {
      if (!this.game.isPlaying() || this.touchStartTime === 0) return;
      const duration = performance.now() - this.touchStartTime;

      // Quick tap without swipe -> Rotate
      if (!this.hasSwiped && duration < 240) {
        this.game.rotate(true);
      }

      this.game.setSoftDrop(false);
      this.touchStartTime = 0;
      this.hasSwiped = false;
    };

    el.addEventListener('pointerup', endTouch, { passive: true });
    el.addEventListener('pointercancel', endTouch, { passive: true });
  }

  /**
   * Bind on-screen mobile controller buttons
   */
  bindOnScreenControls() {
    const bindRepeatButton = (btnId, action) => {
      const btn = document.getElementById(btnId);
      if (!btn) return;

      const startAction = (e) => {
        e.preventDefault();
        try {
          if (btn.setPointerCapture) btn.setPointerCapture(e.pointerId);
        } catch (err) {}
        if (!this.game.isPlaying()) return;
        action();

        if (this.holdIntervals[btnId]) clearInterval(this.holdIntervals[btnId]);

        this.dasTimers[btnId] = setTimeout(() => {
          this.holdIntervals[btnId] = setInterval(() => {
            if (this.game.isPlaying()) {
              action();
            } else {
              clearInterval(this.holdIntervals[btnId]);
            }
          }, this.arrDelay);
        }, this.dasDelay);
      };

      const stopAction = (e) => {
        if (e) {
          e.preventDefault();
          try {
            if (btn.releasePointerCapture && btn.hasPointerCapture(e.pointerId)) {
              btn.releasePointerCapture(e.pointerId);
            }
          } catch (err) {}
        }
        clearTimeout(this.dasTimers[btnId]);
        clearInterval(this.holdIntervals[btnId]);
        delete this.holdIntervals[btnId];
        delete this.dasTimers[btnId];
      };

      btn.addEventListener('pointerdown', startAction);
      btn.addEventListener('pointerup', stopAction);
      btn.addEventListener('pointerleave', stopAction);
      btn.addEventListener('pointercancel', stopAction);
    };

    // D-Pad left & right with auto-repeat
    bindRepeatButton('btn-ctrl-left', () => this.game.moveLeft());
    bindRepeatButton('btn-ctrl-right', () => this.game.moveRight());

    // Down soft drop button
    const btnDown = document.getElementById('btn-ctrl-down');
    if (btnDown) {
      btnDown.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try { if (btnDown.setPointerCapture) btnDown.setPointerCapture(e.pointerId); } catch (err) {}
        this.game.setSoftDrop(true);
      });
      const endDown = (e) => {
        if (e) {
          e.preventDefault();
          try {
            if (btnDown.releasePointerCapture && btnDown.hasPointerCapture(e.pointerId)) {
              btnDown.releasePointerCapture(e.pointerId);
            }
          } catch (err) {}
        }
        this.game.setSoftDrop(false);
      };
      btnDown.addEventListener('pointerup', endDown);
      btnDown.addEventListener('pointerleave', endDown);
      btnDown.addEventListener('pointercancel', endDown);
    }

    // Action Buttons
    const btnRotate = document.getElementById('btn-ctrl-rotate');
    btnRotate?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.game.rotate(true);
    });

    const btnHardDrop = document.getElementById('btn-ctrl-harddrop');
    btnHardDrop?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.game.hardDrop();
    });

    const btnHold = document.getElementById('btn-ctrl-hold');
    btnHold?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.game.holdPiece();
    });
  }
}
