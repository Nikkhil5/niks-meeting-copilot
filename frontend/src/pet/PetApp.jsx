import React, { useEffect, useRef, useState } from 'react';
import BotMascot from '../components/BotMascot';
import './PetApp.css';

const DRAG_THRESHOLD = 3;
const VALID_MOODS = new Set([
  'sleepy', 'idle', 'listening', 'hearing', 'noticed', 'thinking', 'speaking', 'happy', 'error',
]);

function getDebugMood() {
  if (process.env.NODE_ENV === 'production' || typeof window === 'undefined') return null;
  try {
    const q = new URLSearchParams(window.location.search || window.location.hash.split('?')[1] || '');
    const m = q.get('debugMood');
    return VALID_MOODS.has(m) ? m : null;
  } catch {
    return null;
  }
}

export default function PetApp() {
  const [mood, setMood] = useState(() => getDebugMood() || 'idle');
  const [level, setLevel] = useState(0.15);
  const [waving, setWaving] = useState(false);
  const [bubble, setBubble] = useState(null);
  const [anchor, setAnchor] = useState({ h: 'right', v: 'bottom' });
  const [expanded, setExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [copied, setCopied] = useState(false);

  const press = useRef({ down: false, dragging: false, x: 0, y: 0 });
  const waveTimer = useRef(null);
  const dismissTimer = useRef(null);
  const debugMood = getDebugMood();

  useEffect(() => {
    document.documentElement.classList.add('niks-pet-doc');
    const api = window.niksPet;
    if (!api) return undefined;

    let alive = true;
    api.getState().then((s) => {
      if (!alive || !s) return;
      if (!debugMood && s.mood) setMood(s.mood);
      if (typeof s.level === 'number') setLevel(s.level);
      if (s.bubble !== undefined) setBubble(s.bubble);
      if (s.anchor) setAnchor(s.anchor);
    });
    const offState = api.onState((s) => {
      if (!debugMood && s?.mood) setMood(s.mood);
    });
    const offLevel = api.onLevel(setLevel);
    const offBubble = api.onBubble((next) => {
      setBubble(next);
      setExpanded(false);
      setCopied(false);
    });
    const offAnchor = api.onAnchor((next) => next && setAnchor(next));

    return () => {
      alive = false;
      offState();
      offLevel();
      offBubble?.();
      offAnchor?.();
      clearTimeout(waveTimer.current);
      clearTimeout(dismissTimer.current);
    };
  }, [debugMood]);

  // Force pet:interactive=false when bubble unmounts
  useEffect(() => {
    if (!bubble) {
      setHovered(false);
      window.niksPet?.setInteractive(false);
    }
  }, [bubble]);

  // Auto-dismiss completed answers (6s + 40ms/char, max 20s) and errors (8s), paused on hover/expand
  useEffect(() => {
    clearTimeout(dismissTimer.current);
    if (!bubble || hovered || expanded) return undefined;
    if (bubble.kind !== 'answer' && bubble.kind !== 'error') return undefined;

    const delay =
      bubble.kind === 'error'
        ? 8000
        : Math.min(20000, 6000 + (bubble.text?.length || 0) * 40);

    dismissTimer.current = setTimeout(() => {
      setBubble(null);
      setExpanded(false);
    }, delay);
    return () => clearTimeout(dismissTimer.current);
  }, [bubble, hovered, expanded]);

  const setInteractive = (val) => {
    window.niksPet?.setInteractive(Boolean(val));
  };

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    press.current = { down: true, dragging: false, x: e.screenX, y: e.screenY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e) => {
    const p = press.current;
    if (!p.down || p.dragging) return;
    if (Math.hypot(e.screenX - p.x, e.screenY - p.y) > DRAG_THRESHOLD) {
      p.dragging = true;
      window.niksPet?.dragStart();
    }
  };

  const finish = (e, cancelled) => {
    const p = press.current;
    if (!p.down) return;
    press.current = { down: false, dragging: false, x: 0, y: 0 };
    if (p.dragging) {
      window.niksPet?.dragEnd();
      setInteractive(false);
    } else if (!cancelled) {
      setWaving(true);
      clearTimeout(waveTimer.current);
      waveTimer.current = setTimeout(() => setWaving(false), 1400);
      window.niksPet?.action('open-dashboard');
    }
  };

  const handleCopy = (e) => {
    e.stopPropagation();
    window.niksPet?.copyAnswer();
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleOpenDashboard = (e) => {
    e.stopPropagation();
    window.niksPet?.action('open-dashboard');
  };

  return (
    <div className={`niks-pet niks-pet--h-${anchor.h} niks-pet--v-${anchor.v}`}>
      {bubble && (
        <div
          className={`niks-cloud niks-cloud--${bubble.kind} ${expanded ? 'is-expanded' : ''}`}
          role="status"
          aria-live="polite"
          onMouseEnter={() => { setHovered(true); setInteractive(true); }}
          onMouseLeave={() => { setHovered(false); setInteractive(false); }}
          onClick={() => {
            if (bubble.kind === 'answer') setExpanded((v) => !v);
          }}
        >
          <div className="niks-cloud__head">
            <span className="niks-cloud__icon" aria-hidden="true">
              {bubble.kind === 'preparing' || bubble.kind === 'streaming'
                ? '◌'
                : bubble.kind === 'answer'
                ? '✓'
                : bubble.kind === 'error'
                ? '!'
                : '?'}
            </span>
            <div className="niks-cloud__meta">
              <div className="niks-cloud__title">{bubble.title}</div>
              <div className="niks-cloud__status">{bubble.status}</div>
            </div>
          </div>

          {bubble.text && (
            <div className={`niks-cloud__body ${bubble.kind === 'streaming' ? 'is-streaming' : ''}`}>
              {bubble.text}
            </div>
          )}

          {bubble.kind === 'answer' && (
            <div className="niks-cloud__actions">
              <button type="button" className="niks-cloud__btn" onClick={handleCopy}>
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button type="button" className="niks-cloud__btn" onClick={handleOpenDashboard}>
                Open in dashboard
              </button>
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        className="niks-pet__btn"
        aria-label="NIKS assistant"
        onMouseEnter={() => setInteractive(true)}
        onMouseLeave={() => { if (!hovered) setInteractive(false); }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finish(e, false)}
        onPointerCancel={(e) => finish(e, true)}
        onLostPointerCapture={(e) => finish(e, true)}
      >
        <BotMascot className="niks-pet__mascot" mood={mood} audioLevel={level} waving={waving} />
      </button>
    </div>
  );
}
