import { useEffect, useMemo, useRef } from 'react';
import type { AmbientEffectId, ThemeSettings } from '../shared/types';
import { hexToRgb, isCompatibleAmbientPair, resolveFullThemeTokens } from '../shared/themes';

interface AmbientBackgroundProps {
  theme?: Partial<ThemeSettings> | null;
  previewMode?: boolean;
  className?: string;
}

interface Particle {
  x: number;
  y: number;
  /** Velocity in CSS pixels per second (frame-rate independent) */
  vx: number;
  /** Velocity in CSS pixels per second (frame-rate independent) */
  vy: number;
  size: number;
  baseAlpha: number;
  phase: number;
  twinkleSpeed: number;
  twinkleSpeed2: number;
  depth: number;
  sparkle: boolean;
  hueShift: number;
  rot: number;
  rotSpeed: number;
  swayAmp: number;
  layer: 'primary' | 'secondary';
  effect: AmbientEffectId;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildParticles(
  effect: AmbientEffectId,
  layer: 'primary' | 'secondary',
  w: number,
  h: number,
  densityMult: number,
  sizeMult: number,
  previewMode: boolean,
): Particle[] {
  if (effect === 'none' || effect === 'aurora') return [];
  const areaScale = Math.max(0.5, Math.min(2.2, (w * h) / (1440 * 900)));
  const previewCap = previewMode ? 0.5 : 1;
  const secondaryScale = layer === 'secondary' ? 0.65 : 1;
  const mult = areaScale * densityMult * previewCap * secondaryScale;
  const rand = seededRand(effect.length * 919 + (layer === 'secondary' ? 409 : 73));

  const countFor = (base: number, min: number, max: number) =>
    Math.round(Math.max(min, Math.min(max, base * mult)));

  const items: Particle[] = [];

  if (effect === 'starfield') {
    const count = countFor(165, previewMode ? 48 : 70, previewMode ? 120 : 300);
    for (let i = 0; i < count; i++) {
      const r = rand();
      // 3 distinct depth tiers: far (60%), mid (28%), near sparkle (12%)
      const isNear = r >= 0.88;
      const isMid = !isNear && r >= 0.6;
      const depth = isNear ? 1.15 : isMid ? 0.78 : 0.45;

      // Calm, clearly perceptible continuous drift in CSS px/sec
      const vx = isNear
        ? 13.5 + rand() * 8.5
        : isMid
          ? 7.2 + rand() * 5.2
          : 3.4 + rand() * 3.2;
      const vy = isNear
        ? -3.4 + rand() * 6.8
        : isMid
          ? -2.2 + rand() * 4.4
          : -1.3 + rand() * 2.6;

      const baseSize = isNear
        ? 1.55 + rand() * 0.8
        : isMid
          ? 1.05 + rand() * 0.65
          : 0.7 + rand() * 0.48;

      const baseAlpha = isNear
        ? 0.74 + rand() * 0.24
        : isMid
          ? 0.52 + rand() * 0.26
          : 0.34 + rand() * 0.24;

      items.push({
        x: rand() * w,
        y: rand() * h,
        vx: previewMode ? vx * 0.72 : vx,
        vy: previewMode ? vy * 0.72 : vy,
        size: baseSize * sizeMult,
        baseAlpha,
        phase: rand() * Math.PI * 2,
        // Gentle organic twinkle periods (~2.4s to 6.0s), varied per star
        twinkleSpeed: 1.05 + rand() * 1.65,
        twinkleSpeed2: 0.45 + rand() * 0.9,
        depth,
        sparkle: isNear && rand() > 0.32,
        hueShift: rand(),
        rot: 0,
        rotSpeed: 0,
        swayAmp: 0,
        layer,
        effect,
      });
    }
    return items;
  }

  if (effect === 'static_constellations') {
    const count = countFor(38, 18, previewMode ? 30 : 58);
    for (let i = 0; i < count; i++) {
      const depth = 0.75 + rand() * 0.45;
      items.push({
        x: (0.04 + rand() * 0.92) * w,
        y: (0.05 + rand() * 0.9) * h,
        vx: (-3.2 + rand() * 6.4) * depth,
        vy: (-2.2 + rand() * 4.4) * depth,
        size: (1.15 + rand() * 1.15) * sizeMult,
        baseAlpha: 0.46 + rand() * 0.4,
        phase: rand() * Math.PI * 2,
        twinkleSpeed: 0.9 + rand() * 1.15,
        twinkleSpeed2: 0.35 + rand() * 0.55,
        depth,
        sparkle: rand() > 0.72,
        hueShift: rand(),
        rot: 0,
        rotSpeed: 0,
        swayAmp: 0,
        layer,
        effect,
      });
    }
    return items;
  }

  if (effect === 'floating_dust') {
    const count = countFor(52, 22, previewMode ? 36 : 90);
    for (let i = 0; i < count; i++) {
      const depth = 0.45 + rand() * 0.75;
      items.push({
        x: rand() * w,
        y: rand() * h,
        vx: (-6.5 + rand() * 13) * depth,
        vy: -(5.5 + rand() * 10) * depth,
        size: (1.0 + rand() * 2.0) * sizeMult,
        baseAlpha: 0.24 + rand() * 0.34,
        phase: rand() * Math.PI * 2,
        twinkleSpeed: 0.8 + rand() * 1.1,
        twinkleSpeed2: 0.3 + rand() * 0.5,
        depth,
        sparkle: false,
        hueShift: rand(),
        rot: 0,
        rotSpeed: 0,
        swayAmp: 8 + rand() * 14,
        layer,
        effect,
      });
    }
    return items;
  }

  if (effect === 'fireflies') {
    const count = countFor(24, 10, previewMode ? 16 : 44);
    for (let i = 0; i < count; i++) {
      items.push({
        x: rand() * w,
        y: rand() * h,
        vx: -8 + rand() * 16,
        vy: -6.5 + rand() * 13,
        size: (1.7 + rand() * 1.8) * sizeMult,
        baseAlpha: 0.42 + rand() * 0.45,
        phase: rand() * Math.PI * 2,
        twinkleSpeed: 1.0 + rand() * 1.4,
        twinkleSpeed2: 0.4 + rand() * 0.6,
        depth: 0.8 + rand() * 0.5,
        sparkle: false,
        hueShift: rand(),
        rot: 0,
        rotSpeed: 0,
        swayAmp: 12 + rand() * 22,
        layer,
        effect,
      });
    }
    return items;
  }

  if (effect === 'snowfall') {
    const count = countFor(72, 26, previewMode ? 48 : 130);
    for (let i = 0; i < count; i++) {
      const depth = 0.45 + rand() * 0.75;
      items.push({
        x: rand() * w,
        y: rand() * h,
        vx: (-6 + rand() * 12) * depth,
        vy: (18 + rand() * 26) * depth,
        size: (1.1 + rand() * 2.0) * sizeMult,
        baseAlpha: 0.28 + rand() * 0.42,
        phase: rand() * Math.PI * 2,
        twinkleSpeed: 0.8 + rand() * 1.0,
        twinkleSpeed2: 0.35 + rand() * 0.5,
        depth,
        sparkle: false,
        hueShift: rand(),
        rot: 0,
        rotSpeed: 0,
        swayAmp: 10 + rand() * 16,
        layer,
        effect,
      });
    }
    return items;
  }

  if (effect === 'gentle_rain') {
    const count = countFor(68, 24, previewMode ? 40 : 120);
    for (let i = 0; i < count; i++) {
      const depth = 0.5 + rand() * 0.7;
      items.push({
        x: rand() * w,
        y: rand() * h,
        vx: 36 * depth,
        vy: (190 + rand() * 130) * depth,
        size: (9 + rand() * 12) * sizeMult,
        baseAlpha: 0.14 + rand() * 0.2,
        phase: rand() * Math.PI * 2,
        twinkleSpeed: 0.4,
        twinkleSpeed2: 0.2,
        depth,
        sparkle: false,
        hueShift: rand(),
        rot: 0,
        rotSpeed: 0,
        swayAmp: 0,
        layer,
        effect,
      });
    }
    return items;
  }

  if (effect === 'falling_leaves') {
    const count = countFor(20, 8, previewMode ? 14 : 38);
    for (let i = 0; i < count; i++) {
      const depth = 0.55 + rand() * 0.65;
      items.push({
        x: rand() * w,
        y: rand() * h,
        vx: (10 + rand() * 16) * depth,
        vy: (16 + rand() * 20) * depth,
        size: (3.4 + rand() * 2.8) * sizeMult,
        baseAlpha: 0.26 + rand() * 0.34,
        phase: rand() * Math.PI * 2,
        twinkleSpeed: 0.75 + rand() * 0.9,
        twinkleSpeed2: 0.35 + rand() * 0.45,
        depth,
        sparkle: false,
        hueShift: rand(),
        rot: rand() * Math.PI * 2,
        rotSpeed: -0.6 + rand() * 1.2,
        swayAmp: 12 + rand() * 20,
        layer,
        effect,
      });
    }
    return items;
  }

  if (effect === 'celebration_shimmer') {
    const count = countFor(48, 20, previewMode ? 32 : 84);
    for (let i = 0; i < count; i++) {
      const depth = 0.5 + rand() * 0.7;
      items.push({
        x: rand() * w,
        y: rand() * h,
        vx: (-4 + rand() * 8) * depth,
        vy: -(8 + rand() * 14) * depth,
        size: (1.0 + rand() * 1.45) * sizeMult,
        baseAlpha: 0.34 + rand() * 0.44,
        phase: rand() * Math.PI * 2,
        twinkleSpeed: 1.3 + rand() * 1.7,
        twinkleSpeed2: 0.55 + rand() * 0.9,
        depth,
        sparkle: rand() > 0.55,
        hueShift: rand(),
        rot: 0,
        rotSpeed: 0,
        swayAmp: 6 + rand() * 10,
        layer,
        effect,
      });
    }
    return items;
  }

  return items;
}

export function AmbientBackground({ theme, previewMode = false, className = '' }: AmbientBackgroundProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mouseRef = useRef({ x: 0, y: 0, targetX: 0, targetY: 0 });

  const resolved = useMemo(() => resolveFullThemeTokens(theme), [theme]);
  const { ambient, advanced, ambientTint, palette } = resolved;

  const activeEffectsKey = useMemo(() => {
    if (!ambient.enabled || ambient.primary === 'none') return '';
    const list: AmbientEffectId[] = [ambient.primary];
    if (ambient.secondary !== 'none' && isCompatibleAmbientPair(ambient.primary, ambient.secondary)) {
      list.push(ambient.secondary);
    }
    return list.join('|');
  }, [ambient.enabled, ambient.primary, ambient.secondary]);

  const activeEffects = useMemo(
    () => (activeEffectsKey ? (activeEffectsKey.split('|') as AmbientEffectId[]) : []),
    [activeEffectsKey],
  );

  // Live mutable ref so slider tweaks (speed, opacity, glow, motion) apply smoothly
  // on the very next animation frame WITHOUT tearing down or resetting star positions.
  const liveParamsRef = useRef({
    enabled: ambient.enabled,
    opacity: ambient.opacity,
    speed: ambient.speed,
    glow: ambient.glow,
    reducedMotion: ambient.reducedMotion,
    tintRgb: hexToRgb(ambientTint),
    accentRgb: hexToRgb(palette.accent),
    aiRgb: hexToRgb(palette.ai),
  });

  liveParamsRef.current = {
    enabled: ambient.enabled,
    opacity: ambient.opacity,
    speed: ambient.speed,
    glow: ambient.glow,
    reducedMotion: ambient.reducedMotion,
    tintRgb: hexToRgb(ambientTint),
    accentRgb: hexToRgb(palette.accent),
    aiRgb: hexToRgb(palette.ai),
  };

  const showAurora = activeEffects.includes('aurora') || resolved.backgroundStyle === 'aurora';
  const showOrnaments = advanced.ornamentsVisible;
  const shouldAnimate = ambient.enabled && activeEffects.length > 0 && !ambient.reducedMotion;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const canvasEffects = activeEffects.filter((e) => e !== 'aurora' && e !== 'none');

    // Note: Only the user's explicit in-app `ambient.reducedMotion` toggle freezes the canvas.
    // OS `prefers-reduced-motion` softens motion velocity gently rather than killing the starfield
    // silently inside sandboxed previews or VMs that default that media query to true.
    const osPrefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = Math.max(1, container.clientWidth || window.innerWidth || 1);
    let height = Math.max(1, container.clientHeight || window.innerHeight || 1);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let particles: Particle[] = [];

    const populate = (w: number, h: number) => {
      particles = [];
      canvasEffects.forEach((effect, idx) => {
        particles.push(
          ...buildParticles(
            effect,
            idx === 0 ? 'primary' : 'secondary',
            w,
            h,
            ambient.density,
            ambient.size,
            previewMode,
          ),
        );
      });
    };

    const applyCanvasSize = (newW: number, newH: number) => {
      const prevW = width;
      const prevH = height;
      width = Math.max(1, newW);
      height = Math.max(1, newH);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (particles.length === 0) {
        populate(width, height);
      } else if (prevW > 0 && prevH > 0) {
        // Rescale existing particle coordinates proportionally so drift never snaps back to t=0
        const sx = width / prevW;
        const sy = height / prevH;
        for (const p of particles) {
          p.x *= sx;
          p.y *= sy;
        }
      }
    };

    populate(width, height);
    applyCanvasSize(width, height);

    const drawFrame = (timeSec: number, dt: number) => {
      const params = liveParamsRef.current;
      const { tintRgb, accentRgb, aiRgb } = params;
      ctx.clearRect(0, 0, width, height);
      if (!params.enabled || particles.length === 0) return;

      const userStopped = Boolean(params.reducedMotion);
      const motionScale = userStopped ? 0 : osPrefersReduced ? 0.65 : 1;
      const speedMult = params.speed * motionScale;
      const globalOpacity = Math.max(0.15, params.opacity);
      const glowStrength = params.glow;

      if (!previewMode && !userStopped) {
        mouseRef.current.x += (mouseRef.current.targetX - mouseRef.current.x) * 0.045;
        mouseRef.current.y += (mouseRef.current.targetY - mouseRef.current.y) * 0.045;
      }

      const pxBase = previewMode || userStopped ? 0 : mouseRef.current.x * 8;
      const pyBase = previewMode || userStopped ? 0 : mouseRef.current.y * 6;

      // Draw constellation connectors first (behind nodes)
      const constellationPts = particles.filter((p) => p.effect === 'static_constellations');
      if (constellationPts.length > 1) {
        const maxDist = previewMode ? 68 : 152;
        ctx.lineWidth = 0.75;
        for (let i = 0; i < constellationPts.length; i++) {
          const a = constellationPts[i];
          const ax = a.x + pxBase * a.depth;
          const ay = a.y + pyBase * a.depth;
          let links = 0;
          for (let j = i + 1; j < constellationPts.length && links < 3; j++) {
            const b = constellationPts[j];
            const bx = b.x + pxBase * b.depth;
            const by = b.y + pyBase * b.depth;
            const dx = bx - ax;
            const dy = by - ay;
            const distSq = dx * dx + dy * dy;
            if (distSq < maxDist * maxDist) {
              const dist = Math.sqrt(distSq);
              const lineAlpha = (1 - dist / maxDist) * 0.2 * globalOpacity;
              ctx.strokeStyle = `rgba(${tintRgb.r}, ${tintRgb.g}, ${tintRgb.b}, ${lineAlpha.toFixed(3)})`;
              ctx.beginPath();
              ctx.moveTo(ax, ay);
              ctx.lineTo(bx, by);
              ctx.stroke();
              links++;
            }
          }
        }
      }

      for (const p of particles) {
        if (speedMult > 0 && dt > 0) {
          p.x += p.vx * dt * speedMult;
          p.y += p.vy * dt * speedMult;
          p.rot += p.rotSpeed * dt * speedMult;

          if (p.x > width + 20) p.x -= width + 40;
          else if (p.x < -20) p.x += width + 40;
          if (p.y > height + 20) p.y -= height + 40;
          else if (p.y < -20) p.y += height + 40;
        }

        const swayX =
          p.swayAmp > 0 && !userStopped
            ? Math.sin(timeSec * p.twinkleSpeed * 0.75 + p.phase) * p.swayAmp * 0.5
            : 0;
        const dx = p.x + swayX + pxBase * p.depth;
        const dy = p.y + pyBase * p.depth;

        // Organic dual-harmonic twinkle: smoothly breathes between ~28% and 100%
        const twinkle = userStopped
          ? 0.85
          : 0.28 +
            0.72 *
              (0.5 +
                0.34 * Math.sin(timeSec * p.twinkleSpeed + p.phase) +
                0.16 * Math.sin(timeSec * p.twinkleSpeed2 * 2.1 + p.phase * 1.7));

        const alpha = Math.max(0, Math.min(1, p.baseAlpha * twinkle * globalOpacity));

        if (p.effect === 'starfield' || p.effect === 'static_constellations') {
          const isWarm = p.hueShift > 0.82;
          const isCool = p.hueShift < 0.28;
          const r = isWarm ? 255 : isCool ? tintRgb.r : 238;
          const g = isWarm ? 236 : isCool ? tintRgb.g : 244;
          const b = isWarm ? 208 : isCool ? tintRgb.b : 255;

          if (glowStrength > 0.05 && p.size > 0.95) {
            const haloR = p.size * (2.8 + glowStrength * 2.6);
            const grad = ctx.createRadialGradient(dx, dy, 0, dx, dy, haloR);
            grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(alpha * 0.48 * glowStrength).toFixed(3)})`);
            grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(dx, dy, haloR, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(dx, dy, p.size, 0, Math.PI * 2);
          ctx.fill();

          // Delicate 4-point pinpoint sparkle that gently expands as the star peaks in brightness
          if (p.sparkle && twinkle > 0.56) {
            const sparkleStrength = (twinkle - 0.56) / 0.44;
            const arm = p.size * (2.2 + 2.2 * sparkleStrength);
            ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(alpha * 0.62 * (0.4 + 0.6 * sparkleStrength)).toFixed(3)})`;
            ctx.lineWidth = 0.7;
            ctx.beginPath();
            ctx.moveTo(dx - arm, dy);
            ctx.lineTo(dx + arm, dy);
            ctx.moveTo(dx, dy - arm);
            ctx.lineTo(dx, dy + arm);
            ctx.stroke();
          }
        } else if (p.effect === 'floating_dust') {
          const mixRgb = p.hueShift > 0.5 ? tintRgb : accentRgb;
          const haloR = p.size * 2.4;
          const grad = ctx.createRadialGradient(dx, dy, 0, dx, dy, haloR);
          grad.addColorStop(0, `rgba(${mixRgb.r}, ${mixRgb.g}, ${mixRgb.b}, ${alpha.toFixed(3)})`);
          grad.addColorStop(1, `rgba(${mixRgb.r}, ${mixRgb.g}, ${mixRgb.b}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(dx, dy, haloR, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.effect === 'fireflies') {
          const pulse = userStopped
            ? 0.7
            : 0.2 + 0.8 * Math.pow(0.5 + 0.5 * Math.sin(timeSec * p.twinkleSpeed + p.phase), 2);
          const fa = alpha * pulse;
          const fRgb =
            p.hueShift > 0.5 ? { r: 238, g: 218, b: 132 } : { r: tintRgb.r, g: tintRgb.g, b: tintRgb.b };
          const haloR = p.size * (4.0 + glowStrength * 3.0);
          const grad = ctx.createRadialGradient(dx, dy, 0, dx, dy, haloR);
          grad.addColorStop(0, `rgba(${fRgb.r}, ${fRgb.g}, ${fRgb.b}, ${(fa * 0.9).toFixed(3)})`);
          grad.addColorStop(0.35, `rgba(${fRgb.r}, ${fRgb.g}, ${fRgb.b}, ${(fa * 0.32).toFixed(3)})`);
          grad.addColorStop(1, `rgba(${fRgb.r}, ${fRgb.g}, ${fRgb.b}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(dx, dy, haloR, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.effect === 'snowfall') {
          ctx.fillStyle = `rgba(236, 244, 255, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(dx, dy, p.size, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.effect === 'gentle_rain') {
          ctx.strokeStyle = `rgba(${tintRgb.r}, ${tintRgb.g}, ${tintRgb.b}, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(dx, dy);
          ctx.lineTo(dx + p.size * 0.22, dy + p.size);
          ctx.stroke();
        } else if (p.effect === 'falling_leaves') {
          const leafColor =
            p.hueShift < 0.35
              ? `rgba(216, 146, 86, ${alpha.toFixed(3)})`
              : p.hueShift < 0.7
                ? `rgba(196, 114, 78, ${alpha.toFixed(3)})`
                : `rgba(${aiRgb.r}, ${aiRgb.g}, ${aiRgb.b}, ${(alpha * 0.8).toFixed(3)})`;
          ctx.save();
          ctx.translate(dx, dy);
          ctx.rotate(p.rot);
          ctx.fillStyle = leafColor;
          ctx.beginPath();
          ctx.ellipse(0, 0, p.size, p.size * 0.45, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else if (p.effect === 'celebration_shimmer') {
          const isGold = p.hueShift < 0.62;
          const isPearl = p.hueShift >= 0.85;
          const r = isPearl ? 248 : isGold ? 242 : tintRgb.r;
          const g = isPearl ? 244 : isGold ? 210 : tintRgb.g;
          const b = isPearl ? 236 : isGold ? 132 : tintRgb.b;
          const pulse = userStopped
            ? 0.75
            : 0.18 + 0.82 * Math.pow(0.5 + 0.5 * Math.sin(timeSec * p.twinkleSpeed + p.phase), 2);
          const sa = Math.min(1, alpha * pulse);
          if (glowStrength > 0.05) {
            const haloR = p.size * (3.0 + glowStrength * 2.4);
            const grad = ctx.createRadialGradient(dx, dy, 0, dx, dy, haloR);
            grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(sa * 0.42 * glowStrength).toFixed(3)})`);
            grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(dx, dy, haloR, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${sa.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(dx, dy, p.size, 0, Math.PI * 2);
          ctx.fill();
          if (p.sparkle && pulse > 0.58) {
            const arm = p.size * (2.0 + 1.8 * ((pulse - 0.58) / 0.42));
            ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(sa * 0.7).toFixed(3)})`;
            ctx.lineWidth = 0.7;
            ctx.beginPath();
            ctx.moveTo(dx - arm, dy);
            ctx.lineTo(dx + arm, dy);
            ctx.moveTo(dx, dy - arm);
            ctx.lineTo(dx, dy + arm);
            ctx.stroke();
          }
        }
      }
    };

    // Initial crisp paint
    drawFrame(0, 0);

    if (canvasEffects.length === 0) {
      return;
    }

    let rafId = 0;
    let lastTs = 0;
    let elapsed = 0;
    let disposed = false;

    const isDocumentVisible = () =>
      typeof document === 'undefined' || document.visibilityState !== 'hidden';

    const loop = (now: number) => {
      if (disposed) return;
      if (!isDocumentVisible()) {
        rafId = 0;
        return;
      }
      // Always synchronize first frame to rAF's own timestamp epoch
      const dt = lastTs === 0 ? 0.016 : Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      if (!liveParamsRef.current.reducedMotion && liveParamsRef.current.enabled) {
        elapsed += dt;
        drawFrame(elapsed, dt);
      } else {
        // Still redraw once if settings changed while reducedMotion/disabled
        drawFrame(elapsed, 0);
      }
      rafId = window.requestAnimationFrame(loop);
    };

    const ensureRunning = () => {
      if (disposed || rafId !== 0) return;
      if (!isDocumentVisible()) return;
      lastTs = 0;
      rafId = window.requestAnimationFrame(loop);
    };

    const onVisibility = () => {
      if (isDocumentVisible()) {
        ensureRunning();
      } else if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (previewMode) return;
      mouseRef.current.targetX = (ev.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
      mouseRef.current.targetY = (ev.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    };

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (disposed) return;
            applyCanvasSize(container.clientWidth, container.clientHeight);
            drawFrame(elapsed, 0);
            ensureRunning();
          })
        : null;
    ro?.observe(container);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', ensureRunning);
    window.addEventListener('pageshow', ensureRunning);
    if (!previewMode) window.addEventListener('pointermove', onPointerMove, { passive: true });

    // Start continuously immediately on mount
    ensureRunning();

    return () => {
      disposed = true;
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', ensureRunning);
      window.removeEventListener('pageshow', ensureRunning);
      if (!previewMode) window.removeEventListener('pointermove', onPointerMove);
    };
  }, [activeEffects, ambient.density, ambient.size, previewMode]);

  const illuminationAlpha = (ambient.enabled ? ambient.illumination : 0) * 0.28;
  const accentRgb = hexToRgb(palette.accent);
  const aiRgb = hexToRgb(palette.ai);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-ambient-effect={ambient.enabled ? ambient.primary : 'none'}
      data-ambient-state={shouldAnimate ? 'running' : 'static'}
      className={`pointer-events-none absolute inset-0 z-0 overflow-hidden select-none ${className}`}
    >
      {/* Subtle atmospheric corner illumination */}
      {illuminationAlpha > 0.005 && (
        <div
          className="absolute inset-0 transition-opacity duration-500"
          style={{
            background: `radial-gradient(ellipse 60% 42% at 18% 0%, rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${(illuminationAlpha * 0.72).toFixed(3)}) 0%, transparent 65%), radial-gradient(ellipse 52% 40% at 86% 100%, rgba(${aiRgb.r}, ${aiRgb.g}, ${aiRgb.b}, ${(illuminationAlpha * 0.62).toFixed(3)}) 0%, transparent 68%)`,
          }}
        />
      )}

      {/* Optional serene Aurora veil ribbons (GPU-only transform/opacity) */}
      {showAurora && ambient.enabled && (
        <div className="absolute inset-0 overflow-hidden">
          <div
            className="qg-aurora-ribbon absolute -top-1/4 left-[5%] h-[58%] w-[68%] rounded-full blur-3xl"
            style={{
              background: `radial-gradient(ellipse at center, rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${(0.2 * ambient.opacity).toFixed(3)}) 0%, transparent 70%)`,
            }}
          />
          <div
            className="qg-aurora-ribbon absolute -top-1/5 right-[-4%] h-[50%] w-[56%] rounded-full blur-3xl"
            style={{
              animationDelay: '-9s',
              background: `radial-gradient(ellipse at center, rgba(${aiRgb.r}, ${aiRgb.g}, ${aiRgb.b}, ${(0.18 * ambient.opacity).toFixed(3)}) 0%, transparent 70%)`,
            }}
          />
        </div>
      )}

      {/* Delicate geometric micro-grid ornament */}
      {showOrnaments && <div className="qg-ornament-layer absolute inset-0" />}

      {/* Hardware-light continuous particle canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" />
    </div>
  );
}
