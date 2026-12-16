import React, { useId } from 'react';
import './BotMascot.css';

// Shared animated cloud-bot mascot. `mood` drives the face and body animation:
// idle | listening | thinking | speaking | happy | error.
export default function BotMascot({ mood = 'idle', audioLevel = 0, waving = false, className = '' }) {
  const rawId = useId();
  const gradId = `nm-blue-${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const level = Math.max(0.15, Math.min(1, Number(audioLevel) || 0));

  return (
    <svg
      className={`nm nm--${mood} ${waving ? 'nm--waving' : ''} ${className}`.trim()}
      viewBox="0 0 80 88"
      role="img"
      aria-label={`NIKS orb ${mood}`}
      style={{ '--nm-level': level }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#8EA8FF" />
          <stop offset="48%" stopColor="#5C7BFF" />
          <stop offset="100%" stopColor="#3F4FE6" />
        </linearGradient>
      </defs>

      {/* Listening ripple */}
      <g className="nm-ring">
        <circle cx="40" cy="31" r="27" fill="none" stroke="#7DF9FF" strokeWidth="1.6" />
      </g>

      <g className="nm-body">
        {/* Arms */}
        <g className="nm-arm nm-arm--l">
          <rect
            x="12" y="48" width="11" height="24" rx="5.5"
            fill={`url(#${gradId})`} stroke="#0A102A" strokeWidth="2.5"
          />
        </g>
        <g className="nm-arm nm-arm--r">
          <rect
            x="57" y="48" width="11" height="24" rx="5.5"
            fill={`url(#${gradId})`} stroke="#0A102A" strokeWidth="2.5"
          />
        </g>

        {/* Legs */}
        <rect x="25" y="64" width="12" height="19" rx="5.5" fill={`url(#${gradId})`} stroke="#0A102A" strokeWidth="2.5" />
        <rect x="43" y="64" width="12" height="19" rx="5.5" fill={`url(#${gradId})`} stroke="#0A102A" strokeWidth="2.5" />

        {/* Torso */}
        <rect x="20" y="46" width="40" height="23" rx="10" fill={`url(#${gradId})`} stroke="#0A102A" strokeWidth="2.5" />
        <path d="M31 55l5 3.5-5 3.5" fill="none" stroke="#EAF6FF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        <line x1="40" y1="62" x2="48" y2="62" stroke="#EAF6FF" strokeWidth="2.4" strokeLinecap="round" />

        {/* Fluffy head */}
        <g className="nm-head">
          <path
            d="M21 48c-7 0-12-5-12-11.5 0-5 3.2-9.2 7.8-10.7C17 19.5 22.3 15 28.8 15c2.2 0 4.3.6 6.1 1.6C37 12.6 41.2 10 46 10c7.2 0 13 5.7 13.2 12.8 5.2 1.3 9 5.9 9 11.4C68.2 42 62.5 48 55 48z"
            fill={`url(#${gradId})`}
            stroke="#0A102A"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          {/* Antenna light */}
          <circle className="nm-antenna" cx="40" cy="9" r="2.6" fill="#7DF9FF" stroke="#0A102A" strokeWidth="1.6" />

          {/* Dark visor */}
          <rect x="19" y="23" width="42" height="23" rx="7" fill="#0F1742" />

          {/* Eyes */}
          <g className="nm-eyes">
            {mood === 'happy' && (
              <>
                <path d="M27 35c1.5-3.5 5-3.5 6.5 0" fill="none" stroke="#7DF9FF" strokeWidth="3" strokeLinecap="round" />
                <path d="M46.5 35c1.5-3.5 5-3.5 6.5 0" fill="none" stroke="#7DF9FF" strokeWidth="3" strokeLinecap="round" />
              </>
            )}
            {mood === 'speaking' && (
              <>
                <path d="M27 33.5c1.5-3 4.8-3 6.3 0" fill="none" stroke="#7DF9FF" strokeWidth="3" strokeLinecap="round" />
                <path d="M46.7 33.5c1.5-3 4.8-3 6.3 0" fill="none" stroke="#7DF9FF" strokeWidth="3" strokeLinecap="round" />
              </>
            )}
            {mood === 'error' && (
              <>
                <path d="M28 30l5 5M33 30l-5 5" fill="none" stroke="#FF8A8D" strokeWidth="2.6" strokeLinecap="round" />
                <path d="M47 30l5 5M52 30l-5 5" fill="none" stroke="#FF8A8D" strokeWidth="2.6" strokeLinecap="round" />
              </>
            )}
            {mood === 'listening' && (
              <>
                <rect x="27" y="28.5" width="6.5" height="9" rx="3.2" fill="#7DF9FF" />
                <rect x="46.5" y="28.5" width="6.5" height="9" rx="3.2" fill="#7DF9FF" />
              </>
            )}
            {mood === 'thinking' && (
              <>
                <rect x="27" y="31" width="7" height="4.5" rx="2.2" fill="#7DF9FF" />
                <rect x="46" y="29" width="7" height="7" rx="3.5" fill="#7DF9FF" />
              </>
            )}
            {mood === 'idle' && (
              <>
                <path d="M27 33c1.5 3.2 4.8 3.2 6.5 0" fill="none" stroke="#7DF9FF" strokeWidth="3" strokeLinecap="round" />
                <path d="M46.5 33c1.5 3.2 4.8 3.2 6.5 0" fill="none" stroke="#7DF9FF" strokeWidth="3" strokeLinecap="round" />
              </>
            )}
          </g>

          {/* Mouth / speech bars */}
          <g className="nm-mouth">
            {mood === 'speaking' ? (
              <>
                <rect className="nm-talk nm-talk--1" x="33" y="38.5" width="2.4" height="4" rx="1.2" fill="#7DF9FF" />
                <rect className="nm-talk nm-talk--2" x="37" y="38.5" width="2.4" height="4" rx="1.2" fill="#7DF9FF" />
                <rect className="nm-talk nm-talk--3" x="41" y="38.5" width="2.4" height="4" rx="1.2" fill="#7DF9FF" />
                <rect className="nm-talk nm-talk--4" x="45" y="38.5" width="2.4" height="4" rx="1.2" fill="#7DF9FF" />
              </>
            ) : mood === 'error' ? (
              <path d="M35 42c2-2 8-2 10 0" fill="none" stroke="#FF8A8D" strokeWidth="2" strokeLinecap="round" />
            ) : mood === 'thinking' ? (
              <>
                <circle className="nm-dot nm-dot--1" cx="35" cy="40.5" r="1.3" fill="#7DF9FF" />
                <circle className="nm-dot nm-dot--2" cx="40" cy="40.5" r="1.3" fill="#7DF9FF" />
                <circle className="nm-dot nm-dot--3" cx="45" cy="40.5" r="1.3" fill="#7DF9FF" />
              </>
            ) : (
              <path d="M35 40c2 2.4 8 2.4 10 0" fill="none" stroke="#7DF9FF" strokeWidth="2" strokeLinecap="round" />
            )}
          </g>
        </g>
      </g>

      {/* Happy sparkles */}
      <g className="nm-sparkles">
        <path d="M68 14l1.4 3.4 3.4 1.4-3.4 1.4L68 23l-1.4-2.8-3.4-1.4 3.4-1.4z" fill="#FFD76A" />
        <path d="M12 20l1 2.4 2.4 1-2.4 1L12 27.8 11 24.4l-2.4-1 2.4-1z" fill="#FFD76A" />
      </g>
    </svg>
  );
}
