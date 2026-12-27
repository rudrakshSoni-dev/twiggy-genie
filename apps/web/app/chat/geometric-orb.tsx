"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion, type MotionValue } from "motion/react";

export type OrbMode = "idle" | "think" | "stream" | "listen" | "speak";

/**
 * A port of uicapsule's Geometric Orb (21st.dev) to a plain 2D canvas, so the page needs no
 * three.js: latitude rings flow from pole to pole with a slight wobble, lit brighter on the side
 * facing you. Drag to turn it. Genie's state speeds the flow up and the voice level adds wobble.
 */
const CONFIG = { numLines: 20, radius: 1.5, speed: 20, lineWidth: 2, squiggleAmount: 0.04, squiggleFrequency: 4, squiggleSpeed: 2, pointsPerLine: 96 };
/** Camera distance from the original scene; it sets how strong the perspective looks. */
const DISTANCE = 8;

export function GeometricOrb({ activity, mode, className, ...props }: { activity: MotionValue<number>; mode: OrbMode; className?: string; "aria-label"?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduce = useReducedMotion();
  const live = useRef({ mode, reduce });
  live.current = { mode, reduce };

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;

    let rgb = [238, 238, 238];
    const readColor = () => {
      const m = getComputedStyle(el).color.match(/\d+(\.\d+)?/g);
      if (m) rgb = m.slice(0, 3).map(Number);
    };
    readColor();
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", readColor);

    let size = 0;
    let dpr = 1;
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      size = el.clientWidth;
      el.width = Math.round(size * dpr);
      el.height = Math.round(size * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    // Drag to orbit, like the original's OrbitControls (without zoom or pan).
    let yaw = 0;
    let pitch = 0;
    let drag: { x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      drag = { x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      yaw += (e.clientX - drag.x) * 0.01;
      pitch = Math.max(-1.4, Math.min(1.4, pitch + (e.clientY - drag.y) * 0.01));
      drag = { x: e.clientX, y: e.clientY };
    };
    const up = () => {
      drag = null;
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);

    const { numLines, radius, speed, squiggleFrequency: freq, squiggleSpeed, pointsPerLine } = CONFIG;
    const xs = new Float32Array(pointsPerLine);
    const ys = new Float32Array(pointsPerLine);
    const lit = new Float32Array(pointsPerLine);
    let clock = 0;
    let last = performance.now();
    let frame = 0;

    const draw = (now: number) => {
      const { mode, reduce } = live.current;
      const a = activity.get();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      // Working runs the flow three times faster; voice pushes it with its loudness.
      const rate = mode === "think" || mode === "stream" ? 3 : mode === "listen" ? 1 + 4 * a : mode === "speak" ? 1 + 2 * a : 1;
      if (!reduce) clock += dt * rate;
      const squiggle = CONFIG.squiggleAmount + a * 0.12;

      const w = size * dpr;
      ctx.clearRect(0, 0, w, w);
      if (!w) return;
      // Scale so the sphere fills most of the canvas while keeping the original perspective.
      const f = (0.44 * w * DISTANCE) / radius;
      const c = w / 2;
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      // The original draws 2px lines on a ~270px sphere; keep that ratio at any size.
      ctx.lineWidth = Math.max(0.75, (CONFIG.lineWidth * 0.88 * size) / 270) * dpr;
      ctx.lineCap = "butt";

      for (let u = 0; u < numLines; u++) {
        const lat = (((clock + (u / numLines) * speed) % speed) / speed) * Math.PI;
        const ring = Math.sin(lat) * radius;
        const height = Math.cos(lat) * radius;
        const spin = (u / numLines) * Math.PI;
        for (let i = 0; i < pointsPerLine; i++) {
          const g = (i / pointsPerLine) * Math.PI * 2;
          const k = Math.sin(g * freq + clock * squiggleSpeed + u * 0.5) * squiggle;
          const s = Math.cos(g * freq * 1.3 + clock * squiggleSpeed * 0.8) * squiggle * 0.5;
          const q = Math.sin(g * freq * 0.7 + clock * squiggleSpeed * 1.2) * squiggle * 0.4;
          const r = ring + (k + s) * ring;
          // Each ring is turned about the vertical axis by its own angle, then the whole orb by the drag.
          const lx = Math.cos(g + spin) * r;
          const lz = Math.sin(g + spin) * r;
          const ly = height + q * ring;
          const x1 = lx * cy + lz * sy;
          const z1 = -lx * sy + lz * cy;
          const y2 = ly * cp - z1 * sp;
          const z2 = ly * sp + z1 * cp;
          const depth = f / (DISTANCE - z2);
          xs[i] = c + x1 * depth;
          ys[i] = c - y2 * depth;
          lit[i] = ((z2 / radius + 1) / 2) * 0.85 + 0.15;
        }
        for (let i = 0; i < pointsPerLine; i++) {
          const j = (i + 1) % pointsPerLine;
          ctx.strokeStyle = `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]} / ${((lit[i] + lit[j]) / 2).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(xs[i], ys[i]);
          ctx.lineTo(xs[j], ys[j]);
          ctx.stroke();
        }
      }
    };

    const loop = (now: number) => {
      draw(now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      scheme.removeEventListener("change", readColor);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
  }, [activity]);

  return <canvas ref={canvas} role="img" className={className} style={{ touchAction: "none", cursor: "grab" }} {...props} />;
}
