import { useEffect, useRef } from 'react';
import type { PictureParticles } from '@tb/core/link';

// Offline positioning aid only. The connected preview reads the finished frame from OBS.
const palette = [
  ['#f4fbff'], ['#fffef2', '#ffedbd'], ['#ffc050', '#ffedab', '#fffbeb'], ['#ffafcd', '#ffe3eb'],
  ['#ff636c', '#79dfff', '#ffe275', '#ce98ff', '#67ffcd'], ['#c0deff'], ['#ff7425', '#ffc455'],
  ['#f7ff73', '#baff93'], ['#fffaff', '#bde4ff'], ['#94ebff', '#ffceee'], ['#ffa126', '#dc541a']
];

export function StageParticles({ shape, strength, speed, density, drift, fall }: PictureParticles) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const colors = palette[shape]!;
    let frame = 0, previous = -Infinity;
    const draw = (now: number) => {
      if (!reduce.matches) frame = requestAnimationFrame(draw);
      if (now - previous < 40) return;
      previous = now;
      const { width, height } = canvas;
      const short = Math.min(width, height);
      if (!short) return;
      const time = now * speed / 100000;
      ctx.clearRect(0, 0, width, height);
      const count = Math.min(420, Math.round(105 * (density / 100) ** 2 * width * height / (short * short)));
      for (let i = 1; i <= count; i++) {
        const depth = (i * 0.618034) % 1;
        const phase = i * 137.5 + time * (0.85 + depth);
        const travel = time * short * (0.55 + depth * 1.5) / 1000;
        const radius = Math.max(0.7, short * (0.0017 + 0.014 * depth ** 6) * (shape === 9 ? 2.6 : 1));
        const sway = shape === 5 ? 0 : short * Math.sin(phase) * 0.021;
        const wrap = (n: number, range: number) => ((n % range) + range) % range;
        const x = wrap(i * 0.754878 * width + drift * travel + sway, width + 2 * radius) - radius;
        const y = wrap(i * 0.56984 * height + fall * travel, height + 2 * radius) - radius;
        const twinkle = shape >= 6 && shape <= 8 ? 0.6 + 0.4 * Math.sin(phase * 2) : 1;
        ctx.globalAlpha = (0.5 + depth * 0.42) * twinkle;
        ctx.fillStyle = ctx.strokeStyle = colors[i % colors.length]!;
        const angle = shape === 5 ? 0.22 : shape === 1 ? -Math.atan2(drift, fall) : phase;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        if (shape === 2 || shape === 4) {
          const w = radius * (0.15 + 0.72 * Math.abs(Math.cos(phase)));
          ctx.fillRect(-w, -radius, 2 * w, 2 * radius);
        } else if (shape === 8) {
          ctx.fillRect(-radius * 2, -0.5, radius * 4, 1);
          ctx.fillRect(-0.5, -radius * 2, 1, radius * 4);
        } else {
          const narrow = shape === 0 || shape === 7 || shape === 9 ? 1 : 0.54;
          ctx.beginPath();
          ctx.ellipse(0, 0, shape === 5 ? 0.55 : narrow * radius, shape === 5 ? radius * 4 : radius, 0, 0, Math.PI * 2);
          if (shape === 9) ctx.stroke();
          else ctx.fill();
        }
        ctx.restore();
      }
    };
    const resize = new ResizeObserver(([box]) => {
      if (!box) return;
      const { width, height } = box.contentRect;
      const scale = Math.min(window.devicePixelRatio, 960 / Math.max(1, width, height));
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      cancelAnimationFrame(frame);
      previous = -Infinity;
      draw(performance.now());
    });
    resize.observe(canvas);
    return () => { resize.disconnect(); cancelAnimationFrame(frame); };
  }, [shape, speed, density, drift, fall]);
  return <canvas ref={ref} aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none',
    width: '100%', height: '100%', opacity: strength / 100 }} />;
}
