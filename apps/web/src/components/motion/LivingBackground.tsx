"use client";

import { useEffect, useRef } from "react";
import { POD, podRing } from "@/lib/pod-logo";
import { isPageLoading } from "@/lib/client/route-loading";
import { prefersReducedMotion, useBackgroundMotion } from "@/lib/client/motion";
import { useTheme } from "@/lib/client/theme";

/** One logo floating behind the page. x and y are shares of the screen, size a share of its shorter side. */
interface Pod {
  x: number;
  y: number;
  size: number;
  /** 0 is far away, 1 is close: close ones move more with the cursor and the scroll. */
  near: number;
  /** Turns a second. */
  spin: number;
  phase: number;
  soft?: boolean;
}

const PODS: Pod[] = [
  { x: 0.87, y: 0.26, size: 0.25, near: 0.7, spin: 0.028, phase: 0.4 },
  { x: 0.24, y: 0.86, size: 0.2, near: 0.55, spin: -0.034, phase: 2.1 },
  { x: 0.6, y: 0.66, size: 0.11, near: 0.3, spin: 0.05, phase: 3.6 },
  { x: 0.64, y: 0.13, size: 0.08, near: 0.18, spin: -0.06, phase: 5.2 },
  { x: 0.96, y: 0.88, size: 0.3, near: 1, spin: 0.02, phase: 1.3, soft: true },
];
/** A phone gets fewer: its screen is small and its battery matters. */
const PHONE_PODS = [PODS[0]!, PODS[1]!];
/** The ones that are not in the middle of the page. */
const EDGE_PODS = [PODS[0]!, PODS[1]!, PODS[4]!];
const SPECKS = 34;

const INNER = podRing(POD.inner);
const OUTER = podRing(POD.outer);
const EDGE = POD.outer.radius + POD.dot;

const FRAME_MS = 1000 / 30;
const PUSH_RADIUS = 150;
const RIPPLE_MS = 1100;

interface Dot {
  x: number;
  y: number;
  z: number;
  r: number;
  sprite: HTMLCanvasElement;
}

/** A small lit ball, drawn once and then stamped: far cheaper than drawing a gradient for every dot. */
function ball(rgb: string, light: string, soft: boolean): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const fill = soft ? g.createRadialGradient(32, 32, 0, 32, 32, 32) : g.createRadialGradient(24, 22, 2, 32, 32, 30);
  if (soft) {
    fill.addColorStop(0, `rgb(${rgb} / 0.6)`);
    fill.addColorStop(1, `rgb(${rgb} / 0)`);
  } else {
    fill.addColorStop(0, `rgb(${light})`);
    fill.addColorStop(0.45, `rgb(${rgb})`);
    fill.addColorStop(1, `rgb(${rgb} / 0.35)`);
  }
  g.fillStyle = fill;
  g.beginPath();
  g.arc(32, 32, soft ? 32 : 30, 0, Math.PI * 2);
  g.fill();
  return c;
}

/** Turns a point of a ring (flat, facing us) by `ax` around the horizontal axis and `ay` around the vertical one. */
function turn(x: number, y: number, ax: number, ay: number): [number, number, number] {
  const y1 = y * Math.cos(ax);
  const z1 = y * Math.sin(ax);
  return [x * Math.cos(ay) + z1 * Math.sin(ay), y1, z1 * Math.cos(ay) - x * Math.sin(ay)];
}

const wrap = (v: number, size: number) => ((v % size) + size) % size;

/**
 * The moving background: ScalePods logos in 3D, their rings tilting like a gyroscope and now and then lining up into
 * the mark. They lean with the cursor, dots move away from it, and a click sends a ripple through them. Drawn behind
 * everything, takes no clicks, stops in a hidden tab, and stops for good on a computer that cannot keep up.
 */
export function LivingBackground({ belowFold = false, calm = false }: { /** Rest while the first screenful, which has its own video, covers it. */ belowFold?: boolean; /** Behind work screens: fainter, and only near the edges, so text stays easy to read. */ calm?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [on] = useBackgroundMotion();
  const [theme] = useTheme();

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const css = getComputedStyle(document.documentElement);
    const token = (name: string) => css.getPropertyValue(name).trim();
    const dark = theme === "dark";
    const green = token("--accent-green-rgb");
    const blue = token("--accent-blue-rgb");
    const pale = dark ? "255 255 255" : "235 245 228";
    const sprites = (soft: boolean) => ({
      core: ball(dark ? "226 236 220" : green, "255 255 255", soft),
      green: ball(green, pale, soft),
      blue: ball(blue, pale, soft),
    });
    const sharp = sprites(false);
    const blurred = sprites(true);
    const strength = (dark ? 0.46 : 0.36) * (calm ? 0.4 : 1);

    const phone = window.matchMedia("(max-width: 767px)").matches;
    const pods = phone ? PHONE_PODS : calm ? EDGE_PODS : PODS;
    // the same sky on every visit
    const specks = Array.from({ length: phone ? 14 : SPECKS }, (_, i) => ({ x: wrap(i * 0.618034, 1), y: wrap(i * 0.754877 + 0.1, 1), near: 0.1 + wrap(i * 0.381966, 0.6), r: 1 + wrap(i * 0.33, 1.3) }));

    let w = 0;
    let h = 0;
    const pointer = { x: -9999, y: -9999, seen: false };
    const lean = { x: 0, y: 0 };
    let ripples: { x: number; y: number; at: number }[] = [];
    let clock = 0;
    let turns = 0;
    let speed = 1;

    /** How far the cursor and the ripples move something that is at (x, y). */
    const pushed = (x: number, y: number, now: number): [number, number] => {
      let px = 0;
      let py = 0;
      const dx = x - pointer.x;
      const dy = y - pointer.y;
      const d = Math.hypot(dx, dy);
      if (d < PUSH_RADIUS && d > 0.5) {
        const f = (1 - d / PUSH_RADIUS) ** 2 * 34;
        px += (dx / d) * f;
        py += (dy / d) * f;
      }
      for (const r of ripples) {
        const age = (now - r.at) / RIPPLE_MS;
        const rx = x - r.x;
        const ry = y - r.y;
        const rd = Math.hypot(rx, ry) || 1;
        const f = Math.exp(-(((rd - age * 900) / 90) ** 2)) * (1 - age) * 30;
        px += (rx / rd) * f;
        py += (ry / rd) * f;
      }
      return [px, py];
    };

    const draw = (now: number) => {
      ctx.clearRect(0, 0, w, h);
      const unit = Math.min(w, h);
      const scrolled = window.scrollY;

      for (const s of specks) {
        const x = s.x * w + lean.x * s.near * 40;
        const y = wrap(s.y * h - scrolled * s.near * 0.12 - clock * 4 * s.near, h);
        const [px, py] = pushed(x, y, now);
        ctx.globalAlpha = strength * 0.5 * (0.6 + 0.4 * Math.sin(clock * 0.9 + s.x * 40));
        ctx.drawImage(sharp.green, x + px - s.r, y + py - s.r, s.r * 2, s.r * 2);
      }

      for (const pod of pods) {
        const radius = pod.size * unit;
        const k = radius / EDGE;
        const span = h + radius * 2.4;
        const cx = pod.x * w + lean.x * pod.near * 46;
        const cy = wrap(pod.y * h + lean.y * pod.near * 34 + Math.sin(clock * 0.35 + pod.phase) * radius * 0.12 - scrolled * pod.near * 0.14 + radius * 1.2, span) - radius * 1.2;
        const set = pod.soft ? blurred : sharp;
        const alpha = strength * (pod.soft ? 0.5 : 0.45 + pod.near * 0.5);
        const swayX = Math.sin(clock * 0.21 + pod.phase) * 1.05 + lean.y * 0.5;
        const swayY = Math.cos(clock * 0.17 + pod.phase * 1.7) * 0.75 + lean.x * 0.6;

        const dots: Dot[] = [{ x: 0, y: 0, z: 0, r: POD.core, sprite: set.core }];
        const rings = [
          { ring: INNER, ax: swayX, ay: swayY, spin: turns * pod.spin * -1.7, reach: POD.inner.radius },
          { ring: OUTER, ax: -swayX * 0.8, ay: swayY * 1.15, spin: turns * pod.spin, reach: POD.outer.radius },
        ];

        for (const [n, { ring, ax, ay, spin, reach }] of rings.entries()) {
          // the path the dots travel on: a hairline that makes the tilt readable
          if (!pod.soft) {
            ctx.beginPath();
            for (let i = 0; i <= 40; i++) {
              const a = (i / 40) * Math.PI * 2;
              const [x, y, z] = turn(Math.cos(a) * reach, Math.sin(a) * reach, ax, ay);
              const p = 320 / (320 - z);
              if (i) ctx.lineTo(cx + x * p * k, cy + y * p * k);
              else ctx.moveTo(cx + x * p * k, cy + y * p * k);
            }
            ctx.globalAlpha = alpha * 0.16;
            ctx.strokeStyle = `rgb(${n ? blue : green})`;
            ctx.stroke();
          }
          const c = Math.cos(spin * Math.PI * 2);
          const s = Math.sin(spin * Math.PI * 2);
          for (const [i, d] of ring.entries()) {
            const [x, y, z] = turn(d.x * c - d.y * s, d.x * s + d.y * c, ax, ay);
            dots.push({ x, y, z, r: POD.dot, sprite: n && i % 3 ? set.blue : set.green });
          }
        }

        dots.sort((a, b) => a.z - b.z);
        for (const d of dots) {
          const p = 320 / (320 - d.z);
          const x = cx + d.x * p * k;
          const y = cy + d.y * p * k;
          const r = d.r * p * k * (pod.soft ? 1.7 : 1);
          const [px, py] = pushed(x, y, now);
          ctx.globalAlpha = Math.min(1, alpha * (0.72 + (0.45 * d.z) / POD.outer.radius));
          ctx.drawImage(d.sprite, x + px - r, y + py - r, r * 2, r * 2);
        }
      }
      ctx.globalAlpha = 1;
    };

    const resize = () => {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
      draw(performance.now());
    };
    resize();
    window.addEventListener("resize", resize);

    // Still picture: the switch in Settings, or the device's own setting.
    if (!on || prefersReducedMotion()) return () => window.removeEventListener("resize", resize);

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.seen = true;
    };
    const onLeave = () => {
      pointer.x = pointer.y = -9999;
      pointer.seen = false;
    };
    const onDown = (e: PointerEvent) => {
      ripples = [...ripples.slice(-2), { x: e.clientX, y: e.clientY, at: performance.now() }];
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);

    let frame = 0;
    let last = performance.now();
    let drawn = last;
    // Two slow stretches in a row and it stays still. The first seconds do not count: the page itself is still loading.
    let count = 0;
    let slow = 0;
    let strikes = 0;
    let judgeFrom = last + 4000;

    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const gap = now - last;
      last = now;
      if (gap > 1000) judgeFrom = now + 2000; // was hidden or asleep
      else if (now > judgeFrom) {
        count++;
        if (gap > 55) slow++;
        if (count === 90) {
          strikes = slow > 45 ? strikes + 1 : 0;
          count = slow = 0;
          if (strikes === 2) {
            cancelAnimationFrame(frame);
            return;
          }
        }
      }
      if (now - drawn < FRAME_MS - 4) return;
      const dt = Math.min(0.1, (now - drawn) / 1000);
      drawn = now;
      if (belowFold && window.scrollY < h * 0.4) return;

      // while a screen loads the logos spin up, then settle again
      speed += ((isPageLoading() ? 7 : 1) - speed) * Math.min(1, dt * 3.5);
      clock += dt * (0.7 + speed * 0.3);
      turns += dt * speed;
      const tx = pointer.seen ? (pointer.x / w) * 2 - 1 : 0;
      const ty = pointer.seen ? (pointer.y / h) * 2 - 1 : 0;
      lean.x += (tx - lean.x) * Math.min(1, dt * 2.5);
      lean.y += (ty - lean.y) * Math.min(1, dt * 2.5);
      ripples = ripples.filter((r) => now - r.at < RIPPLE_MS);
      draw(now);
    };
    frame = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [on, theme, belowFold, calm]);

  return <canvas ref={ref} aria-hidden="true" className="living-background" />;
}
