import React from 'react';
import './BotMascot.css';
import sprite from './robot-sprite.png'; // 6 frames (506x440 each), side by side

// Animated mascot that uses the exact robot artwork (sprite sheet) instead of
// hand-drawn SVG. `mood` picks which frames play and which motion is added:
// idle | sleepy | listening | hearing | noticed | thinking | speaking | happy | error
//
// Every mood does a rep every 4s (except sleepy/error). Same props as before.
export default function BotMascot({ mood = 'idle', audioLevel = 0, waving = false, className = '' }) {
  const level = Math.max(0.15, Math.min(1, Number(audioLevel) || 0));

  return (
    <div
      className={`nm nm--${mood} ${waving ? 'nm--waving' : ''} ${className}`.trim()}
      role="img"
      aria-label={`NIKS bot ${mood}`}
      style={{ '--nm-level': level }}
    >
      {(mood === 'listening' || mood === 'hearing') && <div className="nm-ring" />}

      <div className="nm-body">
        <div className="nm-stage">
          <img className="nm-strip nm-strip--a" src={sprite} alt="" draggable="false" />
          <img className="nm-strip nm-strip--b" src={sprite} alt="" draggable="false" />
        </div>
      </div>

      {mood === 'sleepy' && <span className="nm-fx nm-zzz" aria-hidden="true">z</span>}
      {mood === 'noticed' && <span className="nm-fx nm-bang" aria-hidden="true">!</span>}
      {mood === 'happy' && (
        <>
          <span className="nm-fx nm-spark nm-spark--1" aria-hidden="true">✦</span>
          <span className="nm-fx nm-spark nm-spark--2" aria-hidden="true">✦</span>
        </>
      )}
    </div>
  );
}
