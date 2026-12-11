import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Room, RoomEvent } from 'livekit-client';
import { useNiks } from '../context/NiksContext';
import { useMeetingSession, useMeetingTimer } from '../context/MeetingSessionContext';
import { useCrossTab } from '../context/CrossTabContext';
import { niksApi } from '../services/niksApi';
import { useAudioRecording } from '../hooks/useAudioRecording';
import './NiksCompanion.css';

/* ---------- Inline SVG icons (no external icon dependency) ---------------- */

const Svg = (props) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    {...props}
  />
);

const MicIcon = ({ size = 20 }) => (
  <Svg width={size} height={size}>
    <rect x="9" y="2" width="6" height="12" rx="3" />
    <path d="M5 10a7 7 0 0 0 14 0" />
    <line x1="12" y1="19" x2="12" y2="22" />
  </Svg>
);
const StopIcon = ({ size = 18 }) => (
  <Svg width={size} height={size}>
    <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none" />
  </Svg>
);
const CloseIcon = ({ size = 16 }) => (
  <Svg width={size} height={size}>
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </Svg>
);
const MinimizeIcon = ({ size = 16 }) => (
  <Svg width={size} height={size}>
    <line x1="5" y1="12" x2="19" y2="12" />
  </Svg>
);
const ExpandIcon = ({ size = 16 }) => (
  <Svg width={size} height={size}>
    <polyline points="6 9 12 15 18 9" />
  </Svg>
);

/* ---------- Status metadata ---------------------------------------------- */

const STATUS_TEXT = {
  OFFLINE: 'Core offline — start the NIKS backend',
  ONLINE: 'Online and ready',
  RECORDING: 'Recording meeting audio…',
  TRANSCRIBING: 'Transcribing audio…',
  GENERATING_SUMMARY: 'Generating meeting summary…',
  READY: 'Meeting processed',
  ERROR: 'NIKS encountered an error'
};

const AVATAR_STATE = {
  OFFLINE: 'is-offline',
  ONLINE: 'is-online',
  RECORDING: 'is-recording',
  TRANSCRIBING: 'is-transcribing',
  GENERATING_SUMMARY: 'is-generating',
  READY: 'is-ready',
  ERROR: 'is-error'
};

const AVATAR_SIZE = 68;
const MARGIN = 8;

/* ---------- Component ----------------------------------------------------- */

export default function NiksCompanion() {
  const { isActivated, isOpen, position, isDragging, updateNiksState } = useNiks();
  const recordingElapsedTime = useMeetingTimer();
  const {
    isMeetingActive,
    isRecording,
    isTranscribing,
    isGeneratingSummary,
    partialTranscript,
    candidateQuestion,
    confirmedQuestion,
    contextStatus,
    streamingResponses,
    niksStatus,
    meetingId,
    updateMeetingState,
    startRecording,
    stopRecording,
    setTranscriptionComplete,
    setSummaryComplete
  } = useMeetingSession();
  const { subscribe, publish } = useCrossTab();

  const [isMinimized, setIsMinimized] = useState(false);
  const [imgError, setImgError] = useState(false);

  // Canonical LiveKit WebRTC microphone publishing while recording
  const livekitRoomRef = useRef(null);
  useEffect(() => {
    if (process.env.NODE_ENV === 'test' || !isRecording || !meetingId) {
      return;
    }
    if (livekitRoomRef.current) {
      return;
    }

    let cancelled = false;
    const room = new Room({ adaptiveStream: true, dynacast: true });
    livekitRoomRef.current = room;

    room.on(RoomEvent.Disconnected, () => {
      if (!cancelled) {
        updateMeetingState({ micAudioActive: false });
      }
    });

    (async () => {
      try {
        const tokenRes = await niksApi.getLiveKitToken(meetingId, `web-user-${meetingId.slice(0, 8)}`);
        if (cancelled || !tokenRes?.token || !tokenRes?.livekit_url) {
          throw new Error('Invalid LiveKit token response');
        }

        await room.connect(tokenRes.livekit_url, tokenRes.token);
        if (cancelled) {
          await room.disconnect();
          return;
        }
        await room.localParticipant.setMicrophoneEnabled(true);
        if (!cancelled) {
          updateMeetingState({ micAudioActive: true, error: null });
        }
      } catch (err) {
        const msg = err?.name === 'NotAllowedError'
          ? 'Microphone permission denied. Please allow mic access.'
          : (err?.message || 'LiveKit connection failed');
        console.warn('[LIVEKIT] WebRTC mic publish failed:', msg);
        if (!cancelled) {
          updateMeetingState({ micAudioActive: false, error: msg });
        }
      }
    })();

    return () => {
      cancelled = true;
      livekitRoomRef.current = null;
      updateMeetingState({ micAudioActive: false });
      try {
        room.localParticipant?.setMicrophoneEnabled(false).catch(() => {});
        room.disconnect().catch(() => {});
      } catch {}
    };
  }, [isRecording, meetingId, updateMeetingState]);

  // Audio recording hook
  const {
    startRecording: startAudioRecording,
    stopRecording: stopAudioRecording
  } = useAudioRecording();

  const avatarRef = useRef(null);
  const dragRef = useRef({ dragging: false, moved: false, suppressClick: false });

  // Refs mirror the latest reactive values so mount-once effects/handlers avoid
  // stale closures without re-subscribing on every render.
  const statusRef = useRef(niksStatus);
  const meetingActiveRef = useRef(isMeetingActive);
  const recordingRef = useRef(isRecording);
  const transcribingRef = useRef(isTranscribing);
  const generatingRef = useRef(isGeneratingSummary);
  const openRef = useRef(isOpen);
  const positionRef = useRef(position);
  const updateNiksRef = useRef(updateNiksState);
  const updateMeetingRef = useRef(updateMeetingState);

  useEffect(() => { statusRef.current = niksStatus; }, [niksStatus]);
  useEffect(() => { meetingActiveRef.current = isMeetingActive; }, [isMeetingActive]);
  useEffect(() => { recordingRef.current = isRecording; }, [isRecording]);
  useEffect(() => { transcribingRef.current = isTranscribing; }, [isTranscribing]);
  useEffect(() => { generatingRef.current = isGeneratingSummary; }, [isGeneratingSummary]);
  useEffect(() => { openRef.current = isOpen; }, [isOpen]);
  useEffect(() => { positionRef.current = position; }, [position]);
  useEffect(() => { updateNiksRef.current = updateNiksState; });
  useEffect(() => { updateMeetingRef.current = updateMeetingState; });

  const status = niksStatus || 'OFFLINE';
  const avatarSrc = `${process.env.PUBLIC_URL || ''}/ironman.png`;

  /* --- Backend health polling (real GET /health, no fabricated data) ------ */
  useEffect(() => {
    let active = true;
    const check = async () => {
      let healthy = false;
      try {
        healthy = await niksApi.checkHealth();
      } catch {
        healthy = false;
      }
      if (!active) return;
      const current = statusRef.current;
      if (!healthy) {
        if (current !== 'OFFLINE') updateMeetingRef.current({ niksStatus: 'OFFLINE' });
      } else if (current === 'OFFLINE' && !meetingActiveRef.current) {
        // Promote to idle state when backend comes online and no meeting active
        updateMeetingRef.current({ niksStatus: 'ONLINE' });
      }
    };
    check();
    const id = setInterval(check, 8000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  /* --- Cross-tab sync: mirror open/listening/position/data across tabs ---- */
  useEffect(() => {
    const unsubscribe = subscribe(({ type, payload }) => {
      const p = payload || {};
      switch (type) {
        case 'NIKS_OPEN_STATE':
          console.log('[NIKS] Received NIKS_OPEN_STATE from other tab:', p.isOpen);
          updateNiksRef.current({ isOpen: !!p.isOpen });
          break;
        case 'NIKS_POSITION_UPDATE':
          if (p.position) updateNiksRef.current({ position: p.position });
          break;
        case 'MEETING_STATE_UPDATE':
          if (p.isMeetingActive !== undefined) updateMeetingRef.current({ isMeetingActive: p.isMeetingActive });
          if (p.isRecording !== undefined) updateMeetingRef.current({ isRecording: p.isRecording });
          if (p.isTranscribing !== undefined) updateMeetingRef.current({ isTranscribing: p.isTranscribing });
          if (p.isGeneratingSummary !== undefined) updateMeetingRef.current({ isGeneratingSummary: p.isGeneratingSummary });
          if (p.latestTranscript !== undefined) updateMeetingRef.current({ latestTranscript: p.latestTranscript });
          if (p.transcriptId !== undefined) updateMeetingRef.current({ transcriptId: p.transcriptId });
          if (p.summary !== undefined) updateMeetingRef.current({ summary: p.summary });
          if (p.discussionPoints !== undefined) updateMeetingRef.current({ discussionPoints: p.discussionPoints });
          if (p.actionItems !== undefined) updateMeetingRef.current({ actionItems: p.actionItems });
          if (p.niksStatus !== undefined) updateMeetingRef.current({ niksStatus: p.niksStatus });
          break;
        default:
          break;
      }
    });
    return unsubscribe;
  }, [subscribe]);

  /* --- Actions ------------------------------------------------------------ */
  const toggleOpen = useCallback(() => {
    const next = !openRef.current;
    console.log('[NIKS] Avatar clicked, toggling open state from', openRef.current, 'to', next);
    updateNiksRef.current({ isOpen: next });
    publish('NIKS_OPEN_STATE', { isOpen: next });
  }, [publish]);

  const closePanel = useCallback(() => {
    console.log('[NIKS] Close panel button clicked');
    updateNiksRef.current({ isOpen: false });
    publish('NIKS_OPEN_STATE', { isOpen: false });
  }, [publish]);

  // Updated toggleListen to use actual audio recording workflow
  const toggleListen = useCallback(async () => {
        console.log("[DEBUG] toggleListen called");
    if (isRecording) {
      // Stop recording and get the audio blob
      const audioBlob = await stopAudioRecording();
      stopRecording();

      // Notify other tabs
      publish('MEETING_STATE_UPDATE', {
        isRecording: false,
        isTranscribing: true,
        niksStatus: 'TRANSCRIBING'
      });

      // Process the recorded audio
      try {
        if (!audioBlob) {
          throw new Error('No audio data recorded');
        }

        // Create file from recorded blob
        const file = new File([audioBlob], `meeting_${Date.now()}.webm`, {
          type: 'audio/webm'
        });
        console.log("[DEBUG] File created:", file, "size:", file.size);

        // Upload and transcribe audio
        const transcribeResponse = await niksApi.transcribeAudio(file, {
          speaker_labels: true,
          language_detection: true
        });

        console.log("[DEBUG] Transcription response:", transcribeResponse);
        // Update meeting state with transcription results
        setTranscriptionComplete(transcribeResponse);

        // Notify other tabs
        publish('MEETING_STATE_UPDATE', {
          latestTranscript: transcribeResponse.text,
          transcriptId: transcribeResponse.transcript_id,
          isTranscribing: false,
          isGeneratingSummary: true,
          niksStatus: 'GENERATING_SUMMARY'
        });

        // Skip summary API when recording has no detected speech
        if (!transcribeResponse?.text || !transcribeResponse.text.trim()) {
          const emptySummary = {
            summary: 'No speech detected in the recording. Please speak clearly and try again.',
            discussion_points: [],
            action_items: []
          };
          setSummaryComplete(emptySummary);
          publish('MEETING_STATE_UPDATE', {
            ...emptySummary,
            isGeneratingSummary: false,
            niksStatus: 'READY'
          });
          return;
        }

        // Generate summary
        console.log("[DEBUG] About to call getSummaryFromTranscript with ID:", transcribeResponse.transcript_id);
        try {
          const summaryResponse = await niksApi.getSummaryFromTranscript(
            transcribeResponse.transcript_id
          );

          setSummaryComplete(summaryResponse);

          // Notify other tabs
          publish('MEETING_STATE_UPDATE', {
            summary: summaryResponse.summary,
            discussionPoints: summaryResponse.discussion_points || [],
            actionItems: summaryResponse.action_items || [],
            isGeneratingSummary: false,
            niksStatus: 'READY'
          });

        } catch (summaryError) {
          console.error('Failed to generate summary:', summaryError);
          updateMeetingState({
            isGeneratingSummary: false,
            niksStatus: 'ERROR'
          });

          // Notify other tabs
          publish('MEETING_STATE_UPDATE', {
            niksStatus: 'ERROR'
          });
        }
      } catch (processError) {
        console.error('Failed to process audio:', processError);
        updateMeetingState({
          isTranscribing: false,
          niksStatus: 'ERROR'
        });

        // Notify other tabs
        publish('MEETING_STATE_UPDATE', {
          niksStatus: 'ERROR'
        });
      }
    } else {
      // Start recording
      try {
        await startAudioRecording();
        startRecording();

        // Notify other tabs
        publish('MEETING_STATE_UPDATE', {
          isRecording: true,
          niksStatus: 'RECORDING'
        });
      } catch (err) {
        console.error('Microphone access error:', err);
        updateMeetingState({
          niksStatus: 'ERROR'
        });

        // Notify other tabs
        publish('MEETING_STATE_UPDATE', {
          niksStatus: 'ERROR'
        });
      }
    }
  }, [isRecording, startAudioRecording, stopAudioRecording, startRecording, stopRecording, setTranscriptionComplete, setSummaryComplete, updateMeetingState, publish]);

  /* --- Keyboard shortcuts: Alt+N toggle, Esc close ------------------------ */
  useEffect(() => {
    const onKey = (e) => {
      if (e.altKey && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        toggleOpen();
      } else if (e.key === 'Escape' && openRef.current) {
        closePanel();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [toggleOpen, closePanel]);

  /* --- Keep the orb inside the viewport on resize ------------------------- */
  useEffect(() => {
    const clamp = () => {
      const p = positionRef.current || { x: 0, y: 0 };
      const x = Math.max(MARGIN, Math.min(p.x, window.innerWidth - AVATAR_SIZE - MARGIN));
      const y = Math.max(MARGIN, Math.min(p.y, window.innerHeight - AVATAR_SIZE - MARGIN));
      if (x !== p.x || y !== p.y) updateNiksRef.current({ position: { x, y } });
    };
    clamp();
    window.addEventListener('resize', clamp);
    return () => window.removeEventListener('resize', clamp);
  }, []);

  /* --- Drag handling (pointer events, click-vs-drag disambiguation) ------- */
  const onPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const rect = avatarRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragRef.current = {
      dragging: true,
      moved: false,
      suppressClick: false,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      startX: e.clientX,
      startY: e.clientY,
    };
    avatarRef.current.setPointerCapture?.(e.pointerId);
    updateNiksRef.current({ isDragging: true });
  };

  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d.dragging) return;
    if (Math.abs(e.clientX - d.startX) > 4 || Math.abs(e.clientY - d.startY) > 4) d.moved = true;
    let x = e.clientX - d.offsetX;
    let y = e.clientY - d.offsetY;
    x = Math.max(MARGIN, Math.min(x, window.innerWidth - AVATAR_SIZE - MARGIN));
    y = Math.max(MARGIN, Math.min(y, window.innerHeight - AVATAR_SIZE - MARGIN));
    updateNiksRef.current({ position: { x, y } });
  };

  const endDrag = (e) => {
    const d = dragRef.current;
    if (!d.dragging) return;
    d.dragging = false;
    avatarRef.current?.releasePointerCapture?.(e.pointerId);
    updateNiksRef.current({ isDragging: false });
    if (d.moved) {
      d.suppressClick = true;
      publish('NIKS_POSITION_UPDATE', { position: positionRef.current });
    }
  };

  const onAvatarClick = () => {
    if (dragRef.current.suppressClick) {
      dragRef.current.suppressClick = false;
      return;
    }
    console.log('[NIKS] Avatar clicked directly');
    toggleOpen();
  };

  /* --- Render ------------------------------------------------------------- */
  const avatarClass = [
    'niks-avatar',
    AVATAR_STATE[status] || 'is-idle',
    isOpen ? 'is-open' : '',
    isDragging ? 'is-dragging' : '',
  ]
    .filter(Boolean)
    .join(' ');

  // Format elapsed time as MM:SS
  const formatElapsedTime = (ms) => {
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  };

  console.log('[NIKS] rendered', { isActivated, isOpen, position });

  // The companion is only shown after the user clicks "Launch NIKS".
  // NOTE: visibility is gated on isActivated ONLY — never on isOpen.
  // isOpen === false means the HUD is closed, NOT that the avatar is hidden.
  if (!isActivated) return null;

  return (
    <div className="niks">
      {/* Floating companion orb */}
      <button
        ref={avatarRef}
        type="button"
        className={avatarClass}
        style={{ left: `${position.x}px`, top: `${position.y}px` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={onAvatarClick}
        aria-label={isOpen ? 'Close NIKS companion' : 'Open NIKS companion'}
        aria-expanded={isOpen}
        title={STATUS_TEXT[status] || 'NIKS'}
      >
        <span className="niks-avatar__ring" />
        <span className="niks-avatar__pulse" />
        {imgError ? (
          <span className="niks-avatar__img" aria-hidden="true" />
        ) : (
          <img
            className="niks-avatar__img"
            src={avatarSrc}
            alt=""
            draggable={false}
            onError={() => setImgError(true)}
          />
        )}
        <span className="niks-avatar__status" />
        {!isOpen && <span className="niks-avatar__badge" />}
      </button>

      {/* HUD panel - Phase 1 restored UI */}
      <section
        className={`niks-hud niks-status--${status.toLowerCase()} ${isOpen ? 'is-open' : ''} ${isMinimized ? 'is-minimized' : ''}`}
        role="dialog"
        aria-label="NIKS AI companion"
        aria-hidden={!isOpen}
      >
        <header className="niks-hud__header">
          <span className="niks-hud__logo" aria-hidden="true" />
          <span className="niks-hud__brand">
            <span className="niks-hud__title">NIKS</span>
            <span className="niks-hud__subtitle">AI Meeting Copilot</span>
          </span>
          <span className="niks-hud__spacer" />
          <div className="niks-hud__controls">
            <button
              type="button"
              className="niks-hud__btn"
              onClick={() => setIsMinimized((m) => !m)}
              aria-label={isMinimized ? 'Expand panel' : 'Minimize panel'}
              title={isMinimized ? 'Expand' : 'Minimize'}
            >
              {isMinimized ? <ExpandIcon /> : <MinimizeIcon />}
            </button>
            <button
              type="button"
              className="niks-hud__btn"
              onClick={closePanel}
              aria-label="Close panel"
              title="Close (Esc)"
            >
              <CloseIcon />
            </button>
          </div>
        </header>

        <div className="niks-hud__statusbar">
          <span className="niks-hud__dot" />
          <span className="niks-hud__status-text">{STATUS_TEXT[status] || 'NIKS'}</span>
        </div>
        <div className="niks-hud__scan" aria-hidden="true" />

        <div className="niks-hud__body">
          {/* Recording button */}
          <div className="niks-record-button-container">
            <button
              type="button"
              onClick={toggleListen}
              disabled={[
                'TRANSCRIBING',
                'GENERATING_SUMMARY',
                'ERROR'
              ].includes(status)}
              className={`w-full px-4 py-2 bg-[#C88A3D] text-[#161412] font-['Space_Grotesk'] font-semibold rounded-lg hover:bg-[#B07835] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B07835] disabled:opacity-50 disabled:cursor-not-allowed ${
                isRecording ? 'bg-[#B07835] hover:bg-[#A0682E]' : ''
              }`}
            >
              {isRecording ? (
                <React.Fragment>
                  <StopIcon size={18} className="mr-2" />
                  Stop Recording
                </React.Fragment>
              ) : (
                <React.Fragment>
                  <MicIcon size={18} className="mr-2" />
                  Start Recording
                </React.Fragment>
              )}
            </button>
          </div>

          {/* Simple status display for Phase 1 */}
          <div className="niks-simple-status">
            <>
              {status === 'OFFLINE' && (
                <div className="niks-status-offline">
                  <span className="niks-status-icon">●</span>
                  <span>Core offline — start the NIKS backend</span>
                </div>
              )}
              {status === 'ONLINE' && (
                <div className="niks-status-online">
                  <span className="niks-status-icon">●</span>
                  <span>Online and ready</span>
                </div>
              )}
              {status === 'RECORDING' && (
                <div className="niks-status-recording">
                  <span className="niks-status-icon">●</span>
                  <span>Recording meeting audio…</span>
                  {isMeetingActive && (
                    <div className="niks-timer">
                      <span className="niks-timer__label">Recording:</span>
                      <span className="niks-timer__value">{formatElapsedTime(recordingElapsedTime)}</span>
                    </div>
                  )}
                </div>
              )}
              {status === 'TRANSCRIBING' && (
                <div className="niks-status-transcribing">
                  <span className="niks-status-icon">●</span>
                  <span>Transcribing audio…</span>
                </div>
              )}
              {status === 'GENERATING_SUMMARY' && (
                <div className="niks-status-generating">
                  <span className="niks-status-icon">●</span>
                  <span>Generating meeting summary…</span>
                </div>
              )}
              {status === 'READY' && (
                <div className="niks-status-ready">
                  <span className="niks-status-icon">●</span>
                  <span>Meeting processed</span>
                </div>
              )}
              {status === 'ERROR' && (
                <div className="niks-status-error">
                  <span className="niks-status-icon">●</span>
                  <span>NIKS encountered an error</span>
                </div>
              )}
            </>
          </div>

          {(partialTranscript || candidateQuestion || confirmedQuestion || (streamingResponses && streamingResponses.length > 0)) && (
            <div className="niks-live-intel" data-testid="niks-live-intel" style={{ marginTop: 10, fontSize: 12 }}>
              {partialTranscript && (
                <div style={{ color: '#A8A095', marginBottom: 6 }}>
                  Live: {partialTranscript}
                </div>
              )}
              {candidateQuestion && (
                <div style={{ color: '#C88A3D', marginBottom: 4 }}>
                  Candidate question: {candidateQuestion} {contextStatus === 'preparing' ? '(preparing context…)' : ''}
                </div>
              )}
              {confirmedQuestion && (
                <div style={{ color: '#EDE8DF', fontWeight: 600, marginBottom: 6 }}>
                  Q: {confirmedQuestion}
                </div>
              )}
              {(streamingResponses || []).map((resp) => (
                <div
                  key={resp.response_id}
                  data-testid={`streaming-answer-${resp.response_id}`}
                  style={{
                    background: '#1D1A17',
                    border: '1px solid rgba(200, 138, 61, 0.4)',
                    borderRadius: 8,
                    padding: '8px 10px',
                    marginBottom: 6,
                    color: '#EDE8DF',
                  }}
                >
                  <div style={{ fontSize: 11, color: '#C88A3D', marginBottom: 4 }}>
                    {resp.status === 'streaming'
                      ? 'Streaming answer…'
                      : resp.status === 'cancelled'
                      ? 'Cancelled'
                      : resp.status === 'error'
                      ? 'Error'
                      : 'Answer completed'}
                  </div>
                  <div>{resp.text}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <footer className="niks-hud__footer">
          <span className="niks-hud__dot" />
          <span>{isMeetingActive ? 'Meeting active' : 'Core online'}</span>
          <span className="niks-hud__spacer" style={{ flex: 1 }} />
          <span>
            <span className="niks-kbd">Alt</span>&nbsp;<span className="niks-kbd">N</span> toggle
            &nbsp;·&nbsp;<span className="niks-kbd">Esc</span> close
          </span>
        </footer>
      </section>
    </div>
  );
}
