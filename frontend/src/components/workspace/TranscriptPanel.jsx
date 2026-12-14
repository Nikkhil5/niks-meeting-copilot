import React, { useState, useEffect, useRef } from 'react';
import { Send, ArrowDownToLine } from 'lucide-react';
import { useMeetingSession } from '../../context/MeetingSessionContext';
import { niksApi } from '../../services/niksApi';

function getSpeakerColor(speaker, isUser) {
  if (isUser) return 'var(--you)';
  const match = String(speaker || '').match(/(\d+)$/);
  if (match && parseInt(match[1], 10) % 2 === 0) return 'var(--s2)';
  return 'var(--s1)';
}

const TranscriptMessageRow = React.memo(function TranscriptMessageRow({ seg }) {
  const isUser =
    seg.source_type === 'microphone_audio' ||
    seg.speaker === 'YOU' ||
    seg.speaker === 'You';
  const displayName = isUser
    ? 'You'
    : seg.speaker && seg.speaker !== 'INTERVIEWER'
    ? seg.speaker
    : 'Speaker 1';
  const colorVar = getSpeakerColor(seg.speaker, isUser);

  return (
    <div className={`niks-msg ${isUser ? 'me' : ''}`}>
      <div className="niks-msg-who" style={{ color: colorVar }}>
        <span>{displayName}</span>
        {seg.pitchHz && (
          <span style={{ color: 'var(--mute)', fontWeight: 400, fontSize: 11 }}>
            ~{Math.round(seg.pitchHz)} Hz
          </span>
        )}
        <span style={{ color: 'var(--mute)', fontWeight: 400, fontSize: 11 }}>
          {seg.timestamp}
        </span>
      </div>
      <div className="niks-msg-bub">{seg.text}</div>
    </div>
  );
});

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
    if (el) el.scrollTop = el.scrollHeight;
  }, [transcriptSegments, partialTranscript, autoScroll]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const nearBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 24;
    if (!nearBottom && autoScroll) setAutoScroll(false);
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
          {isLiveConnected && !isPaused && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--ok)' }}>
              <span className="niks-live-dot niks-live-dot--active" style={{ width: 6, height: 6 }} />
              CC LIVE
            </span>
          )}
          {isPaused && (
            <span className="text-xs font-semibold" style={{ color: 'var(--s1)' }}>
              Paused
            </span>
          )}
          {niksStatus === 'ERROR' && (
            <span className="text-xs font-semibold" style={{ color: 'var(--danger)' }}>
              Error
            </span>
          )}
        </div>

        <button
          type="button"
          className="niks-btn"
          style={{
            padding: '4px 10px',
            fontSize: '12px',
            color: autoScroll ? 'var(--you)' : 'var(--mute)',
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
        aria-live="polite"
      >
        {transcriptSegments.length === 0 && !partialTranscript ? (
          <div className="my-auto text-center py-8 px-4 text-sm" style={{ color: 'var(--mute)' }}>
            {niksStatus === 'OFFLINE'
              ? 'Backend offline. Start the NIKS backend to stream transcripts.'
              : isPaused
              ? 'Session is paused. Resume to continue transcription.'
              : !isRecording && niksStatus === 'READY'
              ? 'Session ended. Press Start to listen again.'
              : 'Waiting for speech… Finalized and live segments will appear here.'}
          </div>
        ) : (
          <>
            {transcriptSegments.map((seg) => (
              <TranscriptMessageRow key={seg.id} seg={seg} />
            ))}

            {partialTranscript && (
              <div className="niks-msg">
                <div className="niks-msg-who" style={{ color: 'var(--you)' }}>
                  <span>{partialSpeaker || 'Speaking'}</span>
                  {partialPitchHz && (
                    <span style={{ color: 'var(--mute)', fontWeight: 400, fontSize: 11 }}>
                      ~{Math.round(partialPitchHz)} Hz
                    </span>
                  )}
                  <span className="niks-cc-pill">CC</span>
                </div>
                <div className="niks-msg-bub">{partialTranscript}</div>
              </div>
            )}
          </>
        )}
      </div>

      <form
        onSubmit={handleAskSubmit}
        className="p-3 flex flex-col gap-1.5"
        style={{ borderTop: '1px solid var(--line)', background: 'var(--panel)' }}
      >
        {askError && <p className="text-xs text-[#E5484D] m-0">{askError}</p>}
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={askInput}
            onChange={(e) => setAskInput(e.target.value)}
            placeholder="Ask NIKS about this meeting…"
            className="flex-1 rounded-xl px-3.5 py-2 text-sm focus:outline-none"
            style={{
              background: 'var(--panel2)',
              color: 'var(--text)',
              border: '1px solid var(--line)',
            }}
          />
          <button
            type="submit"
            className="niks-btn niks-btn--primary"
            disabled={!askInput.trim() || isAsking || niksStatus === 'OFFLINE' || !sessionId}
          >
            <Send size={14} />
            {isAsking ? 'Asking…' : 'Ask'}
          </button>
        </div>
      </form>
    </section>
  );
}
