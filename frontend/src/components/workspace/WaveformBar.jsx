import React from 'react';

const BAR_WEIGHTS = [0.35, 0.55, 0.78, 0.95, 1.0, 0.88, 0.65, 0.92, 0.75, 0.5, 0.8, 0.42];

export default function WaveformBar({ audioLevel = 0, isRecording = false, isPaused = false }) {
  const mode = isPaused
    ? 'paused'
    : isRecording
    ? 'live'
    : 'idle';

  const level = mode === 'live' ? Math.max(0.08, Math.min(1, audioLevel)) : 0;

  return (
    <footer className="niks-waveform-bar">
      <div className="flex items-center gap-3">
        <span className="text-xs niks-mono text-[#8a8fa3]">
          Mic Waveform: <strong className="text-[#a78bfa] uppercase">{mode}</strong>
        </span>
        <div className="niks-waveform-bars" aria-label={`Microphone waveform ${mode}`}>
          {BAR_WEIGHTS.map((weight, idx) => {
            const heightPx =
              mode === 'live'
                ? Math.max(4, Math.round(4 + level * weight * 20))
                : mode === 'paused'
                ? 6
                : 4;
            return (
              <span
                key={idx}
                className="niks-waveform-bar-item"
                style={{
                  height: `${heightPx}px`,
                  opacity: mode === 'live' ? 0.95 : mode === 'paused' ? 0.45 : 0.3,
                }}
              />
            );
          })}
        </div>
      </div>

      <div className="hidden sm:flex items-center gap-2 text-xs text-[#8a8fa3] niks-mono">
        <span className="niks-kbd">Alt</span>
        <span className="niks-kbd">N</span>
        <span>toggle HUD</span>
        <span>·</span>
        <span className="niks-kbd">Esc</span>
        <span>close</span>
      </div>
    </footer>
  );
}
