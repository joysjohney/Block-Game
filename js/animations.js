/**
 * Block Puzzle Blast - Visual Effects & Particle Engine
 * Manages high-performance 60fps Canvas particle effects (block bursts, sparkles, confetti)
 * along with DOM floating score popups and screen shakes.
 */

const COLOR_MAP = {
  'color-blue': '#438CFF',
  'color-coral': '#FF657A',
  'color-purple': '#9B72F2',
  'color-mint': '#42D6AE',
  'color-yellow': '#FFD45C',
  'color-orange': '#FF984F',
  'color-pink': '#F47CC8'
};

class ParticleEngine {
  constructor() {
    this.canvas = null;
    this.ctx = null;
    this.particles = [];
    this.animating = false;
    this.reducedMotion = false;
  }

  init(canvasElement) {
    this.canvas = canvasElement;
    if (this.canvas) {
      this.ctx = this.canvas.getContext('2d');
      this.resize();
      window.addEventListener('resize', () => this.resize());
    }
  }

  setReducedMotion(enabled) {
    this.reducedMotion = !!enabled;
  }

  resize() {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = rect.width * dpr;
    this.canvas.height = rect.height * dpr;
    if (this.ctx) {
      this.ctx.resetTransform?.();
      this.ctx.scale(dpr, dpr);
    }
  }

  /**
   * Spawns an explosion of particles at a given viewport coordinate.
   */
  spawnBlockShatter(x, y, colorClass, count = 14) {
    if (this.reducedMotion || !this.ctx) return;

    const baseColor = COLOR_MAP[colorClass] || '#FFD45C';

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.5 + Math.random() * 5.5;
      const size = 4 + Math.random() * 6;

      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.5,
        size,
        color: baseColor,
        alpha: 1,
        decay: 0.02 + Math.random() * 0.025,
        rotation: Math.random() * 360,
        rotSpeed: (Math.random() - 0.5) * 12,
        gravity: 0.18,
        shape: Math.random() > 0.4 ? 'square' : 'circle'
      });
    }

    if (!this.animating) {
      this.animating = true;
      requestAnimationFrame(() => this.loop());
    }
  }

  /**
   * Confetti celebration burst for High Scores or Big Combos.
   */
  spawnConfetti(x, y, count = 40) {
    if (this.reducedMotion || !this.ctx) return;

    const colors = Object.values(COLOR_MAP);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 4 + Math.random() * 8;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 4,
        size: 5 + Math.random() * 6,
        color: colors[Math.floor(Math.random() * colors.length)],
        alpha: 1,
        decay: 0.015 + Math.random() * 0.015,
        rotation: Math.random() * 360,
        rotSpeed: (Math.random() - 0.5) * 18,
        gravity: 0.15,
        shape: 'square'
      });
    }

    if (!this.animating) {
      this.animating = true;
      requestAnimationFrame(() => this.loop());
    }
  }

  loop() {
    if (!this.ctx || !this.canvas) return;

    const rect = this.canvas.getBoundingClientRect();
    this.ctx.clearRect(0, 0, rect.width, rect.height);

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];

      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.gravity;
      p.vx *= 0.98;
      p.rotation += p.rotSpeed;
      p.alpha -= p.decay;

      if (p.alpha <= 0) {
        this.particles.splice(i, 1);
        continue;
      }

      this.ctx.save();
      this.ctx.globalAlpha = Math.max(0, p.alpha);
      this.ctx.translate(p.x, p.y);
      this.ctx.rotate((p.rotation * Math.PI) / 180);

      this.ctx.fillStyle = p.color;
      if (p.shape === 'square') {
        this.ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      } else {
        this.ctx.beginPath();
        this.ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
        this.ctx.fill();
      }

      this.ctx.restore();
    }

    if (this.particles.length > 0) {
      requestAnimationFrame(() => this.loop());
    } else {
      this.animating = false;
    }
  }
}

export const FX = new ParticleEngine();

/**
 * Creates an animated floating score text in the DOM.
 */
export function showFloatingScore(text, x, y, container = document.body) {
  const el = document.createElement('div');
  el.className = 'floating-score';
  el.textContent = `+${text}`;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;

  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 900);
}

/**
 * Creates a prominent combo announcement banner.
 */
export function showComboBanner(message, multiplier, container = document.body) {
  const existing = container.querySelector('.combo-banner');
  if (existing) existing.remove();

  const banner = document.createElement('div');
  banner.className = 'combo-banner';
  banner.innerHTML = `
    <div class="combo-text-big">${message}</div>
    <div class="combo-multiplier-tag">COMBO ×${multiplier}</div>
  `;

  container.appendChild(banner);
  setTimeout(() => {
    banner.remove();
  }, 1150);
}

/**
 * Triggers a subtle tactile screen shake.
 */
export function triggerScreenShake(targetElement) {
  const el = (targetElement && targetElement.classList)
    ? targetElement
    : (document.getElementById('board-wrapper') || document.getElementById('app-container'));
  if (!el || !el.classList) return;
  el.classList.remove('screen-shake');
  void el.offsetWidth; // Force reflow
  el.classList.add('screen-shake');
  setTimeout(() => {
    el.classList.remove('screen-shake');
  }, 380);
}

/**
 * Animates a numeric counter smoothly.
 */
export function animateCounter(element, start, end, duration = 400) {
  if (!element) return;
  if (start === end) {
    element.textContent = end.toLocaleString();
    return;
  }

  const startTime = performance.now();
  const diff = end - start;

  function update(now) {
    const elapsed = now - startTime;
    const progress = Math.min(elapsed / duration, 1);
    // Ease out cubic
    const ease = 1 - Math.pow(1 - progress, 3);
    const current = Math.round(start + diff * ease);

    element.textContent = current.toLocaleString();

    if (progress < 1) {
      requestAnimationFrame(update);
    } else {
      element.textContent = end.toLocaleString();
    }
  }

  requestAnimationFrame(update);
}
