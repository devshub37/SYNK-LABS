'use client';

import React, { useEffect, useRef } from 'react';
import { useTheme } from '@/context/ThemeContext';

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface Particle {
  /** Rest position in CSS pixels */
  refX: number;
  refY: number;
  /** Current radial displacement offset */
  offX: number;
  offY: number;
  /** Eased scale [0..~1.6] */
  scale: number;
  /** Smoothed velocity/energy */
  velocity: number;
  /** Binary glyph index: 0 or 1 */
  bit: 0 | 1;
  /** Per-particle phase offset for subtle autonomous shimmer */
  seed: number;
}

interface Palette {
  stops: [RGB, RGB, RGB];
  lowVelTint: RGB;
  maxAlpha: number;
}

const LIGHT_PALETTE: Palette = {
  // Deep Cobalt -> Coral Crimson -> Rich Amber Gold (crisp against #FAF8F5 warm ivory)
  stops: [
    { r: 37, g: 99, b: 235 },
    { r: 224, g: 72, b: 62 },
    { r: 217, g: 119, b: 6 },
  ],
  lowVelTint: { r: 63, g: 46, b: 38 }, // Harmonizes with #1F1612 espresso foreground
  maxAlpha: 0.9,
};

const DARK_PALETTE: Palette = {
  // Electric Sky Cyan -> Luminous Coral Rose -> Champagne Gold (crisp against #23272A slate)
  stops: [
    { r: 56, g: 189, b: 248 },
    { r: 251, g: 113, b: 133 },
    { r: 251, g: 191, b: 36 },
  ],
  lowVelTint: { r: 225, g: 210, b: 192 }, // Harmonizes with #E1D2C0 champagne foreground
  maxAlpha: 0.92,
};

const ATLAS_STEPS = 32;
const GLYPH_CELL = 64;
const ATLAS_FONT_PX = 38;

// 2D Simplex-like fast gradient noise for smooth organic waves and color flow
const PERM = new Uint8Array(512);
const VAL_TABLE = new Float32Array(256);
(() => {
  let s = 1337;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    p[i] = i;
    VAL_TABLE[i] = rand() * 2 - 1;
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) {
    PERM[i] = p[i & 255];
  }
})();

function valueNoise1D(x: number): number {
  const xi = Math.floor(x);
  const xf = x - xi;
  const u = xf * xf * (3 - 2 * xf);
  const a = VAL_TABLE[xi & 255];
  const b = VAL_TABLE[(xi + 1) & 255];
  return a + (b - a) * u;
}

const GRAD2: [number, number][] = [
  [1, 1], [-1, 1], [1, -1], [-1, -1],
  [1, 0], [-1, 0], [0, 1], [0, -1],
];

function noise2D(x: number, y: number): number {
  const X = Math.floor(x) & 255;
  const Y = Math.floor(y) & 255;
  const xf = x - Math.floor(x);
  const yf = y - Math.floor(y);
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);

  const g00 = GRAD2[PERM[X + PERM[Y]] & 7];
  const g10 = GRAD2[PERM[X + 1 + PERM[Y]] & 7];
  const g01 = GRAD2[PERM[X + PERM[Y + 1]] & 7];
  const g11 = GRAD2[PERM[X + 1 + PERM[Y + 1]] & 7];

  const n00 = g00[0] * xf + g00[1] * yf;
  const n10 = g10[0] * (xf - 1) + g10[1] * yf;
  const n01 = g01[0] * xf + g01[1] * (yf - 1);
  const n11 = g11[0] * (xf - 1) + g11[1] * (yf - 1);

  const nx0 = n00 + (n10 - n00) * u;
  const nx1 = n01 + (n11 - n01) * u;
  return nx0 + (nx1 - nx0) * v;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerpRGB(a: RGB, b: RGB, t: number): RGB {
  return {
    r: Math.round(a.r + (b.r - a.r) * t),
    g: Math.round(a.g + (b.g - a.g) * t),
    b: Math.round(a.b + (b.b - a.b) * t),
  };
}

/** Parse CSS rgb(...) or space-separated "R G B" string */
function parseRGB(cssColor: string): RGB | null {
  const fnMatch = cssColor.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (fnMatch) {
    return {
      r: Number(fnMatch[1]),
      g: Number(fnMatch[2]),
      b: Number(fnMatch[3]),
    };
  }
  const spaceMatch = cssColor.trim().match(/^(\d+)\s+(\d+)\s+(\d+)$/);
  if (spaceMatch) {
    return {
      r: Number(spaceMatch[1]),
      g: Number(spaceMatch[2]),
      b: Number(spaceMatch[3]),
    };
  }
  return null;
}

function relativeLuminance({ r, g, b }: RGB): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(l1: number, l2: number): number {
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Ensure a digit color maintains crisp visual contrast against the active background */
function ensureContrast(color: RGB, bgLuminance: number): RGB {
  const ratio = contrastRatio(relativeLuminance(color), bgLuminance);
  if (ratio >= 2.8) return color;
  // Nudge away from background luminance (darken on light bg, lighten on dark bg)
  const target: RGB = bgLuminance > 0.5 ? { r: 20, g: 16, b: 14 } : { r: 245, g: 247, b: 250 };
  return lerpRGB(color, target, 0.35);
}

/** Bridson's Poisson-disc sampling for organic, non-grid distribution */
function poissonDiscSample(
  width: number,
  height: number,
  minDist: number,
  tries = 18
): Array<{ x: number; y: number }> {
  const cellSize = minDist / Math.SQRT2;
  const cols = Math.ceil(width / cellSize);
  const rows = Math.ceil(height / cellSize);
  const grid = new Int32Array(cols * rows).fill(-1);
  const points: Array<{ x: number; y: number }> = [];
  const active: number[] = [];

  const minDistSq = minDist * minDist;

  const insertPoint = (x: number, y: number) => {
    const idx = points.length;
    points.push({ x, y });
    active.push(idx);
    const gx = Math.floor(x / cellSize);
    const gy = Math.floor(y / cellSize);
    if (gx >= 0 && gx < cols && gy >= 0 && gy < rows) {
      grid[gy * cols + gx] = idx;
    }
  };

  insertPoint(width * 0.5, height * 0.5);

  while (active.length > 0) {
    const randActiveIdx = Math.floor(Math.random() * active.length);
    const pt = points[active[randActiveIdx]];
    let found = false;

    for (let k = 0; k < tries; k++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = minDist * (1 + Math.random());
      const nx = pt.x + Math.cos(angle) * radius;
      const ny = pt.y + Math.sin(angle) * radius;

      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;

      const gx = Math.floor(nx / cellSize);
      const gy = Math.floor(ny / cellSize);
      let ok = true;

      for (let dy = -2; dy <= 2 && ok; dy++) {
        const nyGrid = gy + dy;
        if (nyGrid < 0 || nyGrid >= rows) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const nxGrid = gx + dx;
          if (nxGrid < 0 || nxGrid >= cols) continue;
          const neighborIdx = grid[nyGrid * cols + nxGrid];
          if (neighborIdx !== -1) {
            const np = points[neighborIdx];
            const distSq = (nx - np.x) ** 2 + (ny - np.y) ** 2;
            if (distSq < minDistSq) {
              ok = false;
              break;
            }
          }
        }
      }

      if (ok) {
        insertPoint(nx, ny);
        found = true;
        break;
      }
    }

    if (!found) {
      active.splice(randActiveIdx, 1);
    }
  }

  return points;
}

/** Build a tiny offscreen sprite atlas of crisp '0' and '1' glyphs across the gradient stops */
function buildGlyphAtlas(palette: Palette, bgLuminance: number): HTMLCanvasElement {
  const atlas = document.createElement('canvas');
  atlas.width = ATLAS_STEPS * GLYPH_CELL;
  atlas.height = GLYPH_CELL * 2;
  const ctx = atlas.getContext('2d');
  if (!ctx) return atlas;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${ATLAS_FONT_PX}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace`;

  const [c1, c2, c3] = palette.stops;
  const split = 0.55;

  for (let i = 0; i < ATLAS_STEPS; i++) {
    const t = i / (ATLAS_STEPS - 1);
    const baseColor =
      t < split
        ? lerpRGB(c1, c2, t / split)
        : lerpRGB(c2, c3, (t - split) / (1 - split));
    // Blend gently toward the theme's harmonious ink tint on the ends for cohesion
    const harmonized = lerpRGB(baseColor, palette.lowVelTint, 0.08);
    const safeColor = ensureContrast(harmonized, bgLuminance);

    ctx.fillStyle = `rgb(${safeColor.r}, ${safeColor.g}, ${safeColor.b})`;
    const cx = i * GLYPH_CELL + GLYPH_CELL * 0.5;
    ctx.fillText('0', cx, GLYPH_CELL * 0.5);
    ctx.fillText('1', cx, GLYPH_CELL * 1.5);
  }

  return atlas;
}

export default function BinaryCursorField() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { theme } = useTheme();
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const paletteVersionRef = useRef<() => void>(() => {});

  // Rebuild adaptive color atlas whenever React theme state updates
  useEffect(() => {
    paletteVersionRef.current();
  }, [theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let prefersReducedMotion = reducedMotionQuery.matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    let particles: Particle[] = [];
    let atlas: HTMLCanvasElement | null = null;
    let isDarkBg = themeRef.current === 'dark';

    const syncPaletteFromBackground = () => {
      // Read --background-rgb directly so CSS transitions on body don't lag color detection
      const rootStyles = getComputedStyle(document.documentElement);
      const varRgb = rootStyles.getPropertyValue('--background-rgb');
      const parsed =
        parseRGB(varRgb) ?? parseRGB(getComputedStyle(document.body).backgroundColor);
      const lum = parsed
        ? relativeLuminance(parsed)
        : document.documentElement.classList.contains('dark')
          ? 0.02
          : 0.94;
      isDarkBg = lum < 0.5;
      const palette = isDarkBg ? DARK_PALETTE : LIGHT_PALETTE;
      atlas = buildGlyphAtlas(palette, lum);
    };

    paletteVersionRef.current = syncPaletteFromBackground;

    const initParticles = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      const isNarrow = width <= 768;
      // Keep spacing clean so binary 0/1 digits remain distinct and readable
      const minDist = prefersReducedMotion ? 38 : isNarrow ? 34 : 28;
      const sampled = poissonDiscSample(width, height, minDist, prefersReducedMotion ? 12 : 18);

      particles = sampled.map((pt, idx) => ({
        refX: pt.x,
        refY: pt.y,
        offX: 0,
        offY: 0,
        scale: 0,
        velocity: 0,
        bit: Math.random() < 0.5 ? 0 : 1,
        seed: (idx * 0.6180339887) % 1,
      }));
    };

    syncPaletteFromBackground();
    initParticles();

    // Watch root class changes (e.g. initial theme hydration or external class toggles)
    const classObserver = new MutationObserver(() => {
      requestAnimationFrame(syncPaletteFromBackground);
    });
    classObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    });

    const handleMotionChange = (e: MediaQueryListEvent) => {
      prefersReducedMotion = e.matches;
      initParticles();
    };
    reducedMotionQuery.addEventListener('change', handleMotionChange);

    // Cursor & ring center state (Antigravity-style smooth follow + subtle organic wander)
    const pointer = {
      x: width * 0.5,
      y: height * 0.45,
      hasMoved: false,
      inside: false,
    };
    const ringPos = {
      x: width * 0.5,
      y: height * 0.45,
    };

    const handleMouseMove = (e: MouseEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.hasMoved = true;
      pointer.inside = true;
    };

    const handlePointerDown = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.hasMoved = true;
      pointer.inside = true;
    };

    const handleMouseLeave = () => {
      pointer.inside = false;
    };

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const handleResize = () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        initParticles();
      }, 150);
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    document.addEventListener('mouseleave', handleMouseLeave);
    window.addEventListener('resize', handleResize);

    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    let isPageVisible = document.visibilityState === 'visible';

    const handleVisibilityChange = () => {
      isPageVisible = document.visibilityState === 'visible';
      if (isPageVisible) {
        lastTime = performance.now();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      if (!isPageVisible || !atlas) return;

      const dt = Math.min((now - lastTime) * 0.001, 0.05);
      lastTime = now;
      if (!prefersReducedMotion) {
        elapsed += dt;
      }

      const time = elapsed;
      const frameScale = dt * 60;

      // Unit scale proportional to viewport (mirrors Antigravity's normalized [-1, 1] space)
      const unitRadius = clamp(Math.min(width, height) * 0.5, 200, 480);

      // Autonomous organic drift noise
      const driftX = valueNoise1D(time * 0.35 + 11.7);
      const driftY = valueNoise1D(time * 0.35 + 47.3);

      let targetX: number;
      let targetY: number;
      let followRate: number;

      if (pointer.hasMoved && pointer.inside) {
        targetX = pointer.x + driftX * unitRadius * 0.06;
        targetY = pointer.y + driftY * unitRadius * 0.06;
        followRate = 1 - Math.pow(1 - 0.045, frameScale);
      } else {
        // Gentle idle hover around center when cursor hasn't entered or moved
        targetX = width * 0.5 + driftX * width * 0.16;
        targetY = height * 0.48 + driftY * height * 0.12;
        followRate = 1 - Math.pow(1 - 0.014, frameScale);
      }

      ringPos.x += (targetX - ringPos.x) * followRate;
      ringPos.y += (targetY - ringPos.y) * followRate;

      // Breathing ring radius (mirrors uRingRadius = 0.175 + sin(t)*0.03 + cos(3t)*0.02)
      const ringRadius =
        (0.31 + Math.sin(time * 1.05) * 0.042 + Math.cos(time * 3.0) * 0.024) * unitRadius;
      const ringWidth1 = 0.08 * unitRadius;
      const ringWidth2 = 0.24 * unitRadius;
      const displacementStrength = 0.42;
      const offsetDecay = Math.pow(0.82, frameScale);
      const scaleEase = 1 - Math.pow(1 - 0.2, frameScale);
      const baseFontPx = width <= 768 ? 10 : 11;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const dx = p.refX - ringPos.x;
        const dy = p.refY - ringPos.y;
        const dist = Math.hypot(dx, dy);

        // Soft organic perturbation on ring perimeter
        const nx = p.refX * 0.0045;
        const ny = p.refY * 0.0045;
        const nPerturb = noise2D(nx * 2.2 + time * 0.35, ny * 2.2 - time * 0.25);
        const distPerturbed = Math.max(0, dist + nPerturb * 14);

        // Ring band 1 (sharp halo crest)
        const band1 = Math.max(
          0,
          1 - Math.abs(distPerturbed - ringRadius) / Math.max(1, ringWidth1)
        );
        const t1 = band1 * band1;

        // Ring band 2 (wider soft glow & radial push)
        const band2 = Math.max(
          0,
          1 - Math.abs(distPerturbed - ringRadius) / Math.max(1, ringWidth2)
        );
        const t2 = band2 * band2 * band2;

        // Interior shimmer inside the ring
        const t3 = smoothstep(ringRadius + ringWidth2, ringRadius * 0.35, dist);

        // Ambient field noise so digits outside the ring subtly shimmer instead of disappearing harshly
        const ambientNoise = Math.max(0, noise2D(nx + time * 0.18, ny - time * 0.14) * 0.5 + 0.35);
        const innerNoise = Math.max(0, noise2D(nx * 5.0 + time * 0.5, ny * 5.0) * 0.4 + 0.3);

        const targetScale =
          t1 * 0.85 +
          t2 * 1.15 +
          t3 * (0.28 + innerNoise * 0.35) +
          ambientNoise * 0.22;

        // Ambient wave displacement
        const waveX =
          noise2D(nx * 1.6 + time * 0.4, ny * 1.6) * 8 +
          Math.sin(p.refX * 0.025 + time * 2.6) * 4 * clamp(dist / unitRadius, 0, 1);
        const waveY =
          noise2D(nx * 1.6, ny * 1.6 - time * 0.4) * 8 +
          Math.cos(p.refY * 0.025 + time * 2.1) * 4 * clamp(dist / unitRadius, 0, 1);

        // Radial push along the t2 ring band
        p.offX *= offsetDecay;
        p.offY *= offsetDecay;
        if (dist > 0.001 && t2 > 0.001) {
          const push = Math.pow(t2, 0.75) * displacementStrength * 26;
          p.offX += ((dx + waveX) / dist) * push;
          p.offY += ((dy + waveY) / dist) * push;
        }

        // Smooth scale and velocity easing
        p.scale += (targetScale - p.scale) * scaleEase;
        p.velocity = p.velocity * 0.5 + p.scale * 0.25;

        if (p.scale <= 0.12) continue;

        const alpha = smoothstep(0.12, 0.35, p.scale) * (isDarkBg ? 0.88 : 0.82);
        if (alpha < 0.015) continue;

        const drawX = p.refX + waveX + p.offX * 0.45;
        const drawY = p.refY + waveY + p.offY * 0.45;

        // Subtle angular sway oriented gently with the field without flipping digits upside-down
        const radialAngle = Math.atan2(dy, dx);
        const swayAngle = Math.sin(radialAngle + nPerturb * 1.5 + p.seed * 6.28) * 0.2;

        // Flowing 3-stop color gradient sampled from smooth 2D+time noise
        const colorWave = noise2D(nx * 1.35 + time * 0.22, ny * 1.35 + time * 0.16) * 0.5 + 0.5;
        const colorNorm = smoothstep(0.08, 0.92, Math.pow(colorWave, 1.15));
        const colorIdx = clamp(Math.round(colorNorm * (ATLAS_STEPS - 1)), 0, ATLAS_STEPS - 1);

        const glyphScale = (clamp(p.scale, 0.15, 1.35) * baseFontPx) / ATLAS_FONT_PX;
        const drawSize = GLYPH_CELL * glyphScale;
        const halfSize = drawSize * 0.5;

        const cos = Math.cos(swayAngle);
        const sin = Math.sin(swayAngle);

        // Boost opacity near the active ring crest, keep ambient digits delicate
        const ringHighlight = clamp(0.28 + p.velocity * 1.15, 0.24, 1);
        ctx.globalAlpha = alpha * ringHighlight;
        ctx.setTransform(
          cos * dpr,
          sin * dpr,
          -sin * dpr,
          cos * dpr,
          drawX * dpr,
          drawY * dpr
        );

        ctx.drawImage(
          atlas,
          colorIdx * GLYPH_CELL,
          p.bit * GLYPH_CELL,
          GLYPH_CELL,
          GLYPH_CELL,
          -halfSize,
          -halfSize,
          drawSize,
          drawSize
        );
      }

      ctx.globalAlpha = 1;
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      if (resizeTimer) clearTimeout(resizeTimer);
      classObserver.disconnect();
      reducedMotionQuery.removeEventListener('change', handleMotionChange);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('mouseleave', handleMouseLeave);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none select-none"
    />
  );
}
