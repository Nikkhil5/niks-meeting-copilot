import React, { useEffect, useRef } from 'react';

export default function LaunchScreen({ onLaunch }) {
  const heroCanvasRef = useRef(null);

  useEffect(() => {
    const cv = heroCanvasRef.current;
    if (!cv) return undefined;
    const ctx = cv.getContext?.('2d');
    if (!ctx) return undefined;

    const n = 64;
    const gap = 5;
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
        const youColor =
          getComputedStyle(document.documentElement).getPropertyValue('--you').trim() || '#6554E8';
        ctx.fillStyle = youColor;
        for (let i = 0; i < n; i += 1) {
          const env = Math.sin((i / n) * Math.PI);
          const wob = 0.5 + 0.5 * Math.sin(t * 2 + i * 0.55) * Math.sin(t * 1.3 + i * 0.21);
          const l = 0.35 + 0.3 * Math.sin(t * 0.6);
          const tv = Math.max(0.04, l * env * (0.35 + 0.65 * wob));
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
  }, []);

  return (
    <section
      id="launch"
      className="min-h-screen grid place-items-center p-6 text-center"
      style={{ background: 'var(--bg, #F3F4FB)', color: 'var(--text, #14183A)' }}
    >
      <div className="w-full max-w-[760px] mx-auto">
        <span className="niks-brand">
          <i className="niks-logo" aria-hidden="true" />
          NIKS
        </span>

        <h1
          className="mt-7 mb-4 font-extrabold tracking-tight leading-none"
          style={{
            fontFamily: '"Bricolage Grotesque", "Instrument Sans", system-ui, sans-serif',
            fontSize: 'clamp(36px, 6.5vw, 68px)',
            letterSpacing: '-0.035em',
          }}
        >
          Hear the question. Know the answer.
        </h1>

        <p
          className="mx-auto mb-7 max-w-[520px] text-[17px]"
          style={{ color: 'var(--mute, #5E6488)' }}
        >
          NIKS listens to your meeting, labels every voice, and drafts answers from your own documents while the question is still hanging in the air.
        </p>

        <canvas
          ref={heroCanvasRef}
          id="hero"
          className="w-full h-[140px] block mx-auto mb-7"
        />

        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            id="go"
            onClick={onLaunch}
            className="px-8 py-3.5 rounded-full font-semibold text-base transition-transform hover:-translate-y-0.5 cursor-pointer"
            style={{
              background: 'var(--text, #14183A)',
              color: 'var(--bg, #F3F4FB)',
              boxShadow: '0 10px 30px -10px var(--you, #6554E8)',
            }}
          >
            Launch NIKS
          </button>
          <span className="text-xs" style={{ color: 'var(--mute, #5E6488)' }}>
            Real-time meeting assistant with speaker diarization &amp; RAG answers.
          </span>
        </div>
      </div>
    </section>
  );
}
