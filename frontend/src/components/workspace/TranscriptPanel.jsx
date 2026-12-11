import React, { useState, useEffect, useRef } from 'react';
import { Send, ArrowDownToLine } from 'lucide-react';
import { useMeetingSession } from '../../context/MeetingSessionContext';
import { niksApi } from '../../services/niksApi';

const SPEAKER_PALETTE = [
  { bg: 'rgba(191, 143, 79, 0.2)', fg: '#bf8f4f' },
  { bg: 'rgba(167, 139, 250, 0.2)', fg: '#a78bfa' },
  { bg: 'rgba(56, 189, 248, 0.2)', fg: '#38bdf8' },
  { bg: 'rgba(52, 211, 153, 0.2)', fg: '#34d399' },
  { bg: 'rgba(251, 146, 60, 0.2)', fg: '#fb923c' },
  { bg: 'rgba(244, 114, 182, 0.2)', fg: '#f472b6' },
];

function getSpeakerStyle(speaker, isUser) {
  const match = String(speaker || '').match(/(\d+)$/);
  if (match) {
    const idx = (parseInt(match[1], 10) - 1) % SPEAKER_PALETTE.length;
    return SPEAKER_PALETTE[Math.max(0, idx)];
  }
  return isUser ? SPEAKER_PALETTE[0] : SPEAKER_PALETTE[1];
}

function getSpeakerInitials(speaker, isUser) {
  const match = String(speaker || '').match(/(\d+)$/);
  if (match) return `S${match[1]}`;
  return isUser ? 'Y' : 'I';
}

export default function TranscriptPanel({ className = '' }) {
  const {
    sessionId,
    transcriptSegments,
    partialTranscript,
    partialSpeaker,
    partialPitchHz,
    niksStatus,
    wsStatus,
    isPaused,
    isRecording,
    handleSessionEvent,
  } = useMeetingSession();

  const [autoScroll, setAutoScroll] = useState(true);
  const [askInput, setAskInput] = useState('');
  const [isAsking, setIsAsking] = useState(false);
  const [askError, setAskError] = useState('');
  const scrollContainerRef = useRef(null);

  useEffect(() => {
    if (!autoScroll) return;
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [transcriptSegments, partialTranscript, autoScroll]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const nearBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 24;
    if (!nearBottom && autoScroll) {
      setAutoScroll(false);
    }
  };

  const handleAskSubmit = async (e) => {
    e.preventDefault();
    const q = askInput.trim();
    if (!q || isAsking) return;
    setIsAsking(true);
    setAskError('');
    try {
      const resp = await niksApi.askMeetingQuestion(sessionId, q);
      if (resp && resp.answer) {
        handleSessionEvent({
          type: 'assistant.response',
          payload: {
            response_id: `ask-${Date.now()}`,
            question: q,
            answer: resp.answer,
          },
        });
      }
      setAskInput('');
    } catch (err) {
      setAskError(err.message || 'Failed to ask NIKS');
    } finally {
      setIsAsking(false);
    }
  };

  const isLiveConnected = wsStatus === 'connected' || isRecording;

  return (
    <section
      className={`niks-panel ${className}`}
      aria-label="Live transcript"
      data-testid="conversation-timeline"
    >
      <div className="niks-panel__head">
        <div className="flex items-center gap-2">
          <h2 className="niks-panel__title">Transcript</h2>
          {isPaused && (
            <span className="text-xs niks-mono text-[#f59e0b]">(Paused)</span>
          )}
          {niksStatus === 'ERROR' && (
            <span className="text-xs niks-mono text-[#ef4444]">(Error)</span>
          )}
        </div>

        <button
          type="button"
          className="niks-btn"
          style={{
            padding: '3px 8px',
            fontSize: '0.72rem',
            borderColor: autoScroll ? 'rgba(167, 139, 250, 0.5)' : undefined,
            color: autoScroll ? '#a78bfa' : '#8a8fa3',
          }}
          onClick={() => setAutoScroll((v) => !v)}
          aria-pressed={autoScroll}
        >
          <ArrowDownToLine size={12} />
          Auto-scroll {autoScroll ? 'On' : 'Off'}
        </button>
      </div>

      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="niks-panel__body"
      >
        {transcriptSegments.length === 0 && !partialTranscript ? (
          <div className="my-auto text-center py-8 px-4 text-sm text-[#8a8fa3]">
            {niksStatus === 'OFFLINE'
              ? 'Backend offline. Start the NIKS backend to stream transcripts.'
              : isPaused
              ? 'Session is paused. Resume to continue transcription.'
              : 'Waiting for speech… Finalized and live segments will appear here.'}
          </div>
        ) : (
          <>
            {transcriptSegments.map((seg) => {
              const isUser = seg.source_type === 'microphone_audio' || seg.speaker === 'YOU';
              const displayName =
                seg.speaker && seg.speaker !== 'YOU' && seg.speaker !== 'INTERVIEWER'
                  ? seg.speaker
                  : isUser
                  ? 'You'
                  : 'Interviewer';
              const initial = getSpeakerInitials(seg.speaker, isUser);
              const palette = getSpeakerStyle(seg.speaker, isUser);
              return (
                <div key={seg.id} className="flex items-start gap-2.5">
                  <div
                    className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold flex-shrink-0"
                    style={{
                      background: palette.bg,
                      color: palette.fg,
                      border: '1px solid rgba(138, 143, 163, 0.25)',
                    }}
                  >
                    {initial}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline gap-2 mb-1">
                      <span className="text-xs font-semibold text-[#f2efe8]">{displayName}</span>
                      {seg.pitchHz && (
                        <span className="text-[10px] niks-mono text-[#8a8fa3]">
                          ~{Math.round(seg.pitchHz)} Hz
                        </span>
                      )}
                      <span className="text-[11px] niks-mono text-[#8a8fa3]">{seg.timestamp}</span>
                    </div>
                    <div
                      className="text-sm leading-relaxed px-3 py-2 rounded-lg text-[#f2efe8]"
                      style={{
                        background: '#171510',
                        border: '1px solid rgba(138, 143, 163, 0.2)',
                      }}
                    >
                      {seg.text}
                    </div>
                  </div>
                </div>
              );
            })}

            {partialTranscript && (
              <div className="niks-partial-bubble">
                <div className="flex items-center gap-1.5 mb-1">
                  <span
                    className={`niks-live-dot ${isLiveConnected ? 'niks-live-dot--active' : ''}`}
                  />
                  <span className="text-[11px] niks-mono font-semibold text-[#22c55e]">
                    LIVE
                  </span>
                  {partialSpeaker && (
                    <span className="text-[11px] niks-mono text-[#a78bfa]">
                      · {partialSpeaker}
                      {partialPitchHz ? ` (~${Math.round(partialPitchHz)} Hz)` : ''}
                    </span>
                  )}
                </div>
                <p className="text-sm text-[#f2efe8] m-0">{partialTranscript}</p>
              </div>
            )}
          </>
        )}
      </div>

      {/* Zoom-style Live Captions Strip */}
      {(isRecording || isPaused || partialTranscript) && (
        <div
          className="px-3.5 py-2 border-t border-[rgba(167,139,250,0.25)] bg-[rgba(167,139,250,0.08)] flex items-center gap-2.5"
          data-testid="zoom-live-captions"
        >
          <span
            className={`niks-live-dot ${isLiveConnected && !isPaused ? 'niks-live-dot--active' : isPaused ? 'niks-live-dot--paused' : ''}`}
          />
          <span className="text-[11px] niks-mono font-semibold text-[#a78bfa] flex-shrink-0">
            {isPaused ? 'CC PAUSED' : 'CC LIVE'}
          </span>
          <span className="text-xs text-[#f2efe8] truncate">
            {isPaused
              ? 'Live captions paused'
              : partialTranscript || 'Listening… speak to see live captions'}
          </span>
        </div>
      )}

      <form
        onSubmit={handleAskSubmit}
        className="p-3 border-t border-[rgba(138,143,163,0.2)] bg-[#171510] flex flex-col gap-1.5"
      >
        {askError && <p className="text-xs text-[#fca5a5] m-0">{askError}</p>}
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={askInput}
            onChange={(e) => setAskInput(e.target.value)}
            placeholder="Ask NIKS about this meeting…"
            className="flex-1 bg-[#15140f] border border-[rgba(138,143,163,0.28)] rounded-lg px-3 py-2 text-sm text-[#f2efe8] placeholder-[#8a8fa3] focus:outline-none focus:border-[#a78bfa]"
          />
          <button
            type="submit"
            className="niks-btn niks-btn--primary"
            disabled={!askInput.trim() || isAsking || niksStatus === 'OFFLINE'}
          >
            <Send size={14} />
            {isAsking ? 'Asking…' : 'Ask'}
          </button>
        </div>
      </form>
    </section>
  );
}
