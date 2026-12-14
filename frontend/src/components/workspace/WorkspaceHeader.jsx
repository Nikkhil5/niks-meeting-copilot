import React from 'react';
import { Pause, Play, Square, PanelRightClose, PanelRightOpen, Mic, ChevronLeft } from 'lucide-react';
import { useMeetingSession, useMeetingTimer } from '../../context/MeetingSessionContext';

const formatDuration = (ms) => {
  const totalSeconds = Math.floor((ms || 0) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
};

function ElapsedTimer() {
  const elapsedMs = useMeetingTimer();
  return (
    <span className="niks-ws-pill niks-mono" id="timer" data-testid="ws-elapsed-time">
      {formatDuration(elapsedMs)}
    </span>
  );
}

export default function WorkspaceHeader({
  onToggleRecord,
  onTogglePause,
  onStop,
  isAnswerOpen,
  onToggleAnswer,
  onBackToHome,
}) {
  const {
    meetingTitle,
    platform,
    niksStatus,
    wsStatus,
    isRecording,
    isPaused,
    isMeetingActive,
  } = useMeetingSession();

  const isLive = wsStatus === 'connected' || isRecording;
  const dotClass =
    niksStatus === 'ERROR'
      ? 'niks-live-dot niks-live-dot--error'
      : isPaused
      ? 'niks-live-dot niks-live-dot--paused'
      : isLive
      ? 'niks-live-dot niks-live-dot--active'
      : 'niks-live-dot';

  const statusLabel =
    wsStatus === 'reconnecting'
      ? 'RECONNECTING'
      : isPaused
      ? 'Paused'
      : isRecording
      ? 'Live'
      : niksStatus || 'OFFLINE';

  return (
    <header className={`niks-ws-header ${isPaused ? 'paused' : ''}`}>
      {onBackToHome && (
        <button
          type="button"
          className="niks-btn"
          onClick={onBackToHome}
          aria-label="Back to home"
          title="Back to home"
          style={{ padding: '6px 10px' }}
        >
          <ChevronLeft size={16} />
        </button>
      )}

      <span className="niks-brand">
        <i className="niks-logo niks-logo--sm" aria-hidden="true" />
        NIKS
      </span>

      <span className="niks-ws-pill" data-testid="ws-status-badge">
        <span className={dotClass} />
        <span id="status">{statusLabel}</span>
      </span>

      <ElapsedTimer />

      <span className="niks-ws-pill" title="Meeting Name">
        {meetingTitle || 'Live Meeting Session'}
      </span>
      <span className="niks-ws-pill" title="Platform">
        {platform || 'Google Meet'}
      </span>

      <span className="flex-1" />

      <div className="flex items-center gap-2">
        {!isRecording && !isPaused ? (
          <button
            type="button"
            className="niks-btn niks-btn--primary"
            onClick={onToggleRecord}
            disabled={['TRANSCRIBING', 'GENERATING_SUMMARY'].includes(niksStatus)}
          >
            <Mic size={14} />
            Start
          </button>
        ) : (
          <button
            type="button"
            className="niks-btn"
            onClick={onTogglePause}
            disabled={!isMeetingActive}
          >
            {isPaused ? <Play size={14} /> : <Pause size={14} />}
            {isPaused ? 'Resume' : 'Pause'}
          </button>
        )}

        <button
          type="button"
          className="niks-btn niks-btn--danger"
          onClick={onStop}
          disabled={!isRecording && !isMeetingActive}
          title="Stop recording and end session"
        >
          <Square size={14} />
          Stop
        </button>

        <button
          type="button"
          className="niks-btn"
          onClick={onToggleAnswer}
          aria-label={isAnswerOpen ? 'Collapse answer panel' : 'Expand answer panel'}
          title={isAnswerOpen ? 'Collapse Answer' : 'Expand Answer'}
        >
          {isAnswerOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
        </button>
      </div>
    </header>
  );
}
