/**
 * Block Puzzle Blast - Audio & Haptics Engine (Tetris Edition)
 * Procedural synthesized sound effects AND background music using the Web Audio API.
 * Zero external audio assets, zero latency, offline-ready, customizable volumes.
 */

class SoundController {
  constructor() {
    this.ctx = null;
    this.soundEnabled = true;
    this.sfxVolume = 0.8;
    this.musicEnabled = true;
    this.musicVolume = 0.4;
    this.hapticEnabled = true;

    // Background music nodes
    this.bgmGainNode = null;
    this.bgmTimer = null;
    this.isBgmPlaying = false;
    this.bgmStep = 0;
  }

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  setSoundEnabled(enabled) {
    this.soundEnabled = !!enabled;
  }

  setSfxVolume(volume) {
    this.sfxVolume = Math.max(0, Math.min(1, volume));
  }

  setMusicEnabled(enabled) {
    this.musicEnabled = !!enabled;
    if (!this.musicEnabled) {
      this.stopBgm();
    } else if (this.isBgmPlaying) {
      this.startBgm();
    }
  }

  setMusicVolume(volume) {
    this.musicVolume = Math.max(0, Math.min(1, volume));
    if (this.bgmGainNode && this.ctx) {
      this.bgmGainNode.gain.setValueAtTime(this.musicVolume * 0.15, this.ctx.currentTime);
    }
  }

  setHapticEnabled(enabled) {
    this.hapticEnabled = !!enabled;
  }

  vibrate(pattern) {
    if (!this.hapticEnabled) return;
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate(pattern);
      } catch (e) {}
    }
  }

  createEnvelope(startTime, attack, decay, peakGain) {
    const gain = this.ctx.createGain();
    const effectivePeak = peakGain * this.sfxVolume;
    gain.gain.setValueAtTime(0, startTime);
    gain.gain.linearRampToValueAtTime(effectivePeak, startTime + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + attack + decay);
    return gain;
  }

  // 1. Move piece left/right
  playMove() {
    if (!this.soundEnabled || this.sfxVolume <= 0) return;
    this.init();
    if (!this.ctx) return;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.createEnvelope(t, 0.002, 0.035, 0.12);

    osc.type = 'sine';
    osc.frequency.setValueAtTime(440, t);
    osc.frequency.exponentialRampToValueAtTime(280, t + 0.035);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(t);
    osc.stop(t + 0.04);
  }

  // 2. Rotate piece
  playRotate() {
    if (!this.soundEnabled || this.sfxVolume <= 0) return;
    this.init();
    if (!this.ctx) return;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.createEnvelope(t, 0.005, 0.06, 0.18);

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(360, t);
    osc.frequency.exponentialRampToValueAtTime(620, t + 0.06);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(t);
    osc.stop(t + 0.07);

    this.vibrate(10);
  }

  // 3. Soft Drop Step
  playSoftDrop() {
    if (!this.soundEnabled || this.sfxVolume <= 0) return;
    this.init();
    if (!this.ctx) return;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.createEnvelope(t, 0.001, 0.02, 0.08);

    osc.type = 'sine';
    osc.frequency.setValueAtTime(200, t);
    osc.frequency.exponentialRampToValueAtTime(100, t + 0.02);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(t);
    osc.stop(t + 0.025);
  }

  // 4. Hard Drop Impact
  playHardDrop() {
    if (!this.soundEnabled || this.sfxVolume <= 0) return;
    this.init();
    if (!this.ctx) return;

    const t = this.ctx.currentTime;

    // Deep bass impact
    const osc = this.ctx.createOscillator();
    const gain = this.createEnvelope(t, 0.005, 0.14, 0.35);

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.14);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(t);
    osc.stop(t + 0.15);

    // Punchy snap
    const click = this.ctx.createOscillator();
    const clickGain = this.createEnvelope(t, 0.001, 0.025, 0.22);
    click.type = 'square';
    click.frequency.setValueAtTime(600, t);
    click.frequency.exponentialRampToValueAtTime(150, t + 0.025);

    click.connect(clickGain);
    clickGain.connect(this.ctx.destination);

    click.start(t);
    click.stop(t + 0.03);

    this.vibrate(28);
  }

  // 5. Piece Hold Swap
  playHold() {
    if (!this.soundEnabled || this.sfxVolume <= 0) return;
    this.init();
    if (!this.ctx) return;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.createEnvelope(t, 0.008, 0.09, 0.18);

    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(740, t + 0.09);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(t);
    osc.stop(t + 0.1);

    this.vibrate(15);
  }

  // 6. Line Clear (Single, Double, Triple)
  playClear(lines = 1, combo = 0) {
    if (!this.soundEnabled || this.sfxVolume <= 0) return;
    this.init();
    if (!this.ctx) return;

    const t = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.50]; // C5, E5, G5, C6
    const count = Math.min(lines + 1, 4);

    for (let i = 0; i < count; i++) {
      const noteTime = t + (i * 0.05);
      const osc = this.ctx.createOscillator();
      const gain = this.createEnvelope(noteTime, 0.01, 0.25, 0.2);

      const freq = notes[i] * (combo > 1 ? 1.15 : 1);
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, noteTime);

      osc.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start(noteTime);
      osc.stop(noteTime + 0.28);
    }

    this.vibrate(lines > 1 ? [30, 20, 40] : 25);
  }

  // 7. TETRIS! (4 lines clear)
  playTetris() {
    if (!this.soundEnabled || this.sfxVolume <= 0) return;
    this.init();
    if (!this.ctx) return;

    const t = this.ctx.currentTime;
    const fanfareNotes = [523.25, 659.25, 783.99, 1046.50, 1318.51];

    fanfareNotes.forEach((freq, idx) => {
      const noteTime = t + (idx * 0.06);
      const osc = this.ctx.createOscillator();
      const gain = this.createEnvelope(noteTime, 0.015, 0.35, 0.22);

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, noteTime);

      osc.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start(noteTime);
      osc.stop(noteTime + 0.38);
    });

    this.vibrate([40, 25, 40, 25, 60]);
  }

  // 8. T-SPIN Chime (Magical ascending arpeggio)
  playTSpin() {
    if (!this.soundEnabled || this.sfxVolume <= 0) return;
    this.init();
    if (!this.ctx) return;

    const t = this.ctx.currentTime;
    const notes = [587.33, 739.99, 880.00, 1174.66]; // D5, F#5, A5, D6

    notes.forEach((freq, i) => {
      const noteTime = t + (i * 0.05);
      const osc = this.ctx.createOscillator();
      const gain = this.createEnvelope(noteTime, 0.01, 0.3, 0.22);

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, noteTime);

      osc.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start(noteTime);
      osc.stop(noteTime + 0.32);
    });

    this.vibrate([30, 20, 50]);
  }

  // 9. Level Up Fanfare
  playLevelUp() {
    if (!this.soundEnabled || this.sfxVolume <= 0) return;
    this.init();
    if (!this.ctx) return;

    const t = this.ctx.currentTime;
    const chords = [
      [523.25, 659.25],
      [659.25, 783.99],
      [783.99, 1046.50]
    ];

    chords.forEach((chord, i) => {
      const noteTime = t + (i * 0.08);
      chord.forEach(freq => {
        const osc = this.ctx.createOscillator();
        const gain = this.createEnvelope(noteTime, 0.015, 0.3, 0.15);

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, noteTime);

        osc.connect(gain);
        gain.connect(this.ctx.destination);

        osc.start(noteTime);
        osc.stop(noteTime + 0.32);
      });
    });

    this.vibrate([20, 20, 30, 20, 50]);
  }

  // 10. Game Over Drop
  playGameOver() {
    if (!this.soundEnabled || this.sfxVolume <= 0) return;
    this.init();
    if (!this.ctx) return;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.createEnvelope(t, 0.02, 0.7, 0.3);

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.exponentialRampToValueAtTime(65, t + 0.7);

    // Filter to soften harshness
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, t);
    filter.frequency.linearRampToValueAtTime(200, t + 0.7);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(t);
    osc.stop(t + 0.75);

    this.vibrate([60, 40, 100]);
  }

  // 11. UI Button Click
  playClick() {
    if (!this.soundEnabled || this.sfxVolume <= 0) return;
    this.init();
    if (!this.ctx) return;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.createEnvelope(t, 0.001, 0.015, 0.1);

    osc.type = 'sine';
    osc.frequency.setValueAtTime(800, t);
    osc.frequency.exponentialRampToValueAtTime(350, t + 0.015);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(t);
    osc.stop(t + 0.02);

    this.vibrate(8);
  }

  // 12. Mission Success Fanfare
  playSuccess() {
    if (!this.soundEnabled || this.sfxVolume <= 0) return;
    this.init();
    if (!this.ctx) return;

    const t = this.ctx.currentTime;
    const notes = [440, 554.37, 659.25, 880]; // A major

    notes.forEach((freq, idx) => {
      const noteTime = t + (idx * 0.07);
      const osc = this.ctx.createOscillator();
      const gain = this.createEnvelope(noteTime, 0.01, 0.35, 0.2);

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, noteTime);

      osc.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start(noteTime);
      osc.stop(noteTime + 0.38);
    });

    this.vibrate([30, 20, 60]);
  }

  // -------------------------------------------------------------------------
  // PROCEDURAL SYNTHESIZED BACKGROUND MUSIC (BGM)
  // An original upbeat synth-arpeggio rhythm composed via Web Audio API.
  // Zero external files, zero memory leaks, loops smoothly.
  // -------------------------------------------------------------------------
  startBgm() {
    this.isBgmPlaying = true;
    if (!this.musicEnabled || this.musicVolume <= 0) return;
    this.init();
    if (!this.ctx) return;

    if (this.bgmTimer) return; // Already running

    if (!this.bgmGainNode) {
      this.bgmGainNode = this.ctx.createGain();
      this.bgmGainNode.connect(this.ctx.destination);
    }
    this.bgmGainNode.gain.setValueAtTime(this.musicVolume * 0.15, this.ctx.currentTime);

    // 16-step melodic loop (E minor / C major arcade groove)
    const melody = [
      329.63, 0, 392.00, 0, 493.88, 440.00, 392.00, 329.63,
      261.63, 0, 329.63, 0, 392.00, 349.23, 329.63, 293.66
    ];

    const bass = [
      82.41, 0, 82.41, 0, 110.00, 0, 110.00, 0,
      65.41, 0, 65.41, 0, 73.42, 0, 73.42, 0
    ];

    const stepDuration = 0.15; // 100 BPM approx
    let nextNoteTime = this.ctx.currentTime + 0.05;
    this.bgmStep = 0;

    const schedule = () => {
      if (!this.isBgmPlaying || !this.musicEnabled) return;

      while (nextNoteTime < this.ctx.currentTime + 0.3) {
        const step = this.bgmStep % 16;
        const melFreq = melody[step];
        const bassFreq = bass[step];

        // Lead synth note
        if (melFreq > 0) {
          const osc = this.ctx.createOscillator();
          const noteGain = this.ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(melFreq, nextNoteTime);

          noteGain.gain.setValueAtTime(0.001, nextNoteTime);
          noteGain.gain.linearRampToValueAtTime(0.2, nextNoteTime + 0.01);
          noteGain.gain.exponentialRampToValueAtTime(0.001, nextNoteTime + stepDuration * 0.85);

          osc.connect(noteGain);
          noteGain.connect(this.bgmGainNode);

          osc.start(nextNoteTime);
          osc.stop(nextNoteTime + stepDuration);
        }

        // Bassline note
        if (bassFreq > 0) {
          const bassOsc = this.ctx.createOscillator();
          const bassGain = this.ctx.createGain();
          bassOsc.type = 'sawtooth';
          bassOsc.frequency.setValueAtTime(bassFreq, nextNoteTime);

          // Low pass filter on bass
          const filter = this.ctx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(320, nextNoteTime);

          bassGain.gain.setValueAtTime(0.001, nextNoteTime);
          bassGain.gain.linearRampToValueAtTime(0.25, nextNoteTime + 0.02);
          bassGain.gain.exponentialRampToValueAtTime(0.001, nextNoteTime + stepDuration * 0.9);

          bassOsc.connect(filter);
          filter.connect(bassGain);
          bassGain.connect(this.bgmGainNode);

          bassOsc.start(nextNoteTime);
          bassOsc.stop(nextNoteTime + stepDuration);
        }

        nextNoteTime += stepDuration;
        this.bgmStep++;
      }

      this.bgmTimer = setTimeout(schedule, 120);
    };

    schedule();
  }

  stopBgm() {
    this.isBgmPlaying = false;
    if (this.bgmTimer) {
      clearTimeout(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  toggleBgm() {
    if (this.isBgmPlaying) {
      this.stopBgm();
      return false;
    } else {
      this.startBgm();
      return true;
    }
  }
}

export const Audio = new SoundController();
