import { useEffect, useRef } from 'react';

/** Cue's colours: the accent, with a few lavender and sand particles for warmth. */
const COLOURS = ['#b2bed1', '#b2bed1', '#b2bed1', '#b2bed1', '#c9d2e0', '#d0bce1', '#dbba95'];

interface Particle { x: number; y: number; vx: number; vy: number; tx: number; ty: number; size: number; colour: string; phase: number; word: boolean }

/**
 * Drifting particles. With a word, most of them gather into its letters and scatter from the pointer.
 * Reduced motion draws the settled frame once.
 */
export default function ParticleField({ word, density = 1 }: { word?: string; density?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const pointer = { x: -9999, y: -9999 };
    let particles: Particle[] = [];
    let width = 0;
    let height = 0;
    let frame = 0;
    let cancelled = false;

    const random = (min: number, max: number) => min + Math.random() * (max - min);
    const colour = () => COLOURS[Math.floor(Math.random() * COLOURS.length)];

    /** Points inside the word's letters, sampled from an offscreen rendering in the page's font. */
    function wordPoints(): [number, number][] {
      if (!word) return [];
      const size = Math.min(width * 0.34, height * 0.42, 420);
      const gap = Math.max(4, Math.round(size / 46));
      const scratch = document.createElement('canvas');
      scratch.width = width;
      scratch.height = height;
      const pen = scratch.getContext('2d', { willReadFrequently: true })!;
      pen.fillStyle = '#fff';
      pen.textAlign = 'center';
      pen.textBaseline = 'middle';
      pen.font = `700 ${size}px "Figtree Variable", Figtree, system-ui, sans-serif`;
      pen.fillText(word, width / 2, height * 0.42);
      const pixels = pen.getImageData(0, 0, width, height).data;
      const points: [number, number][] = [];
      for (let y = 0; y < height; y += gap) {
        for (let x = 0; x < width; x += gap) {
          if (pixels[(y * width + x) * 4 + 3] > 128) points.push([x + random(-0.6, 0.6), y + random(-0.6, 0.6)]);
        }
      }
      return points;
    }

    function build() {
      const ratio = Math.min(window.devicePixelRatio, 2);
      width = element!.clientWidth;
      height = element!.clientHeight;
      element!.width = Math.round(width * ratio);
      element!.height = Math.round(height * ratio);
      context!.setTransform(ratio, 0, 0, ratio, 0, 0);
      const targets = wordPoints();
      // Dots scale with the letter grid, so the word reads as solid at any size.
      const dot = Math.max(1, Math.min(width * 0.34, height * 0.42, 420) / 46);
      const ambient = Math.round((width * height) / 9000 * density);
      const settled = still.matches;
      particles = [
        ...targets.map(([tx, ty]) => ({
          // The word forms from particles that start scattered across the page.
          x: settled ? tx : random(0, width), y: settled ? ty : random(0, height), vx: 0, vy: 0, tx, ty,
          size: random(0.2, 0.32) * dot, colour: colour(), phase: random(0, Math.PI * 2), word: true,
        })),
        ...Array.from({ length: ambient }, () => {
          const x = random(0, width);
          const y = random(0, height);
          return { x, y, vx: random(-0.15, 0.15), vy: random(-0.15, 0.15), tx: x, ty: y,
            size: random(0.6, 1.6), colour: colour(), phase: random(0, Math.PI * 2), word: false };
        }),
      ];
    }

    function draw(time: number) {
      context!.clearRect(0, 0, width, height);
      for (const particle of particles) {
        if (!still.matches) {
          if (particle.word) {
            // Spring toward the letter, breathe a little, and scatter from the pointer.
            const breathe = Math.sin(time / 900 + particle.phase) * 0.6;
            particle.vx += (particle.tx + breathe - particle.x) * 0.018;
            particle.vy += (particle.ty + breathe - particle.y) * 0.018;
          } else {
            particle.vx += Math.sin(time / 2400 + particle.phase) * 0.004;
            particle.vy += Math.cos(time / 2700 + particle.phase) * 0.004;
          }
          const dx = particle.x - pointer.x;
          const dy = particle.y - pointer.y;
          const distance = Math.hypot(dx, dy);
          if (distance < 110 && distance > 0.1) {
            const push = (110 - distance) / 110 * 1.4;
            particle.vx += dx / distance * push;
            particle.vy += dy / distance * push;
          }
          particle.vx *= particle.word ? 0.86 : 0.985;
          particle.vy *= particle.word ? 0.86 : 0.985;
          particle.x += particle.vx;
          particle.y += particle.vy;
          if (!particle.word) {
            if (particle.x < -10) particle.x = width + 10;
            if (particle.x > width + 10) particle.x = -10;
            if (particle.y < -10) particle.y = height + 10;
            if (particle.y > height + 10) particle.y = -10;
          }
        }
        context!.globalAlpha = particle.word ? 0.95 : 0.45;
        context!.fillStyle = particle.colour;
        context!.beginPath();
        context!.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
        context!.fill();
      }
      context!.globalAlpha = 1;
      if (!still.matches && !cancelled) frame = requestAnimationFrame(draw);
    }

    const start = () => {
      cancelAnimationFrame(frame);
      build();
      frame = requestAnimationFrame(draw);
    };
    const move = (event: PointerEvent) => {
      const box = element.getBoundingClientRect();
      pointer.x = event.clientX - box.left;
      pointer.y = event.clientY - box.top;
    };
    const leave = () => { pointer.x = -9999; pointer.y = -9999; };
    const observer = new ResizeObserver(start);
    // Sample the word only once its font has loaded, so the letters match the page.
    void document.fonts.load('700 200px "Figtree Variable"').catch(() => {}).then(() => {
      if (cancelled) return;
      observer.observe(element);
      element.dataset.ready = 'true';
    });
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerleave', leave);
    still.addEventListener('change', start);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerleave', leave);
      still.removeEventListener('change', start);
    };
  }, [word, density]);

  return <canvas ref={canvas} className="particle-field" aria-hidden="true" />;
}
