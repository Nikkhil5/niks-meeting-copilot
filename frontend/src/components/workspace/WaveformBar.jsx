import React, { useEffect, useRef } from 'react';
import WorkspaceBot from './WorkspaceBot';

export default function WaveformBar({ audioLevel = 0, isRecording = false, isPaused = false }) {
  const canvasRef = useRef(null);
  const levelRef = useRef(0.06);
  const mode = isPaused ? 'paused' : isRecording ? 'live' : 'idle';

  useEffect(() => {
    levelRef.current = mode === 'live' ? Math.max(0.22, Math.min(1, audioLevel)) : 0.05;
  }, [audioLevel, mode]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return undefined;
    const ctx = cv.getContext?.('2d');
    if (!ctx) return undefined;

    const n = 90;
    const gap = 3;
    const vals = new Array(n).fill(0);
    let t = 0;
    let rafId = null;

    const fit = () => {
      const r = cv.getBoundingClientRect();
      const d = window.devicePixelRatio || 1;
      cv.width = Math.max(1, r.width * d);
      cv.height = Math.max(1, r.height * d);
      ctx.setTransform(d, 0, 0, d, 0, 0);
    };
    fit();
    window.addEventListener('resize', fit);

    const frame = () => {
      const r = cv.getBoundingClientRect();
      if (r.width > 0) {
        t += 0.05;
        ctx.clearRect(0, 0, r.width, r.height);
        const w = (r.width - gap * (n - 1)) / n;
        const cssVar = mode === 'live' ? '--you' : '--mute';
        ctx.fillStyle =
          getComputedStyle(document.documentElement).getPropertyValue(cssVar).trim() || '#6554E8';
        const curLevel = levelRef.current;
        for (let i = 0; i < n; i += 1) {
          const env = Math.sin((i / n) * Math.PI);
          const wob = 0.5 + 0.5 * Math.sin(t * 2 + i * 0.55) * Math.sin(t * 1.3 + i * 0.21);
          const tv = Math.max(0.04, curLevel * env * (0.35 + 0.65 * wob));
          vals[i] += (tv - vals[i]) * 0.25;
          const h = Math.max(3, vals[i] * r.height);
          ctx.globalAlpha = 0.35 + 0.65 * env;
          const x = i * (w + gap);
          ctx.beginPath();
          if (ctx.roundRect) {
            ctx.roundRect(x, (r.height - h) / 2, w, h, w / 2);
          } else {
            ctx.rect(x, (r.height - h) / 2, w, h);
          }
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);

    return () => {
      window.removeEventListener('resize', fit);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [mode]);

  return (
    <footer className="niks-waveform-bar">
      <span className="text-[13px] font-semibold whitespace-nowrap">
        {mode === 'live' ? 'Listening' : mode === 'paused' ? 'Paused' : 'Idle'}
      </span>
      <canvas
        ref={canvasRef}
        id="wave"
        className="flex-1 h-[44px] block min-w-0"
        aria-label={`Microphone waveform ${mode}`}
      />
      <WorkspaceBot />
    </footer>
  );
}
