import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Room, RoomEvent, LocalAudioTrack } from 'livekit-client';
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

export default function NiksCompanion({ isElectronPet = false }) {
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
    sessionId,
    livekitStatus,
    connectSessionEvents,
    updateMeetingState,
    startRecording,
    stopRecording,
    setTranscriptionComplete,
    setSummaryComplete
  } = useMeetingSession();
  const { subscribe, publish } = useCrossTab();

  const [isMinimized, setIsMinimized] = useState(false);

  // Inside the Electron dashboard the robot lives in the dashboard window.
  // It is drawn only while that window is active; when the window is hidden,
  // minimized or another app is in front, the independent desktop bot shows.
  const isElectronDashboard =
    !isElectronPet && typeof window !== 'undefined' && Boolean(window.niksDesktop?.isElectron);
  const [isDashboardActive, setIsDashboardActive] = useState(!isElectronDashboard);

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
    stopRecording: stopAudioRecording,
    audioLevel,
  } = useAudioRecording();

  useEffect(() => {
    if (isRecording) {
      updateMeetingRef.current({ audioLevel });
    }
  }, [audioLevel, isRecording]);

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
    updateNiksRef.current({ isOpen: next });
    publish('NIKS_OPEN_STATE', { isOpen: next });
  }, [publish]);

  const closePanel = useCallback(() => {
    updateNiksRef.current({ isOpen: false });
    publish('NIKS_OPEN_STATE', { isOpen: false });
  }, [publish]);

  // Updated toggleListen to use actual audio recording workflow
  const toggleListen = useCallback(async () => {
    if (isRecording) {
      // Stop recording and get the audio blob (null when streaming live via LiveKit)
      const audioBlob = await stopAudioRecording();
      stopRecording();

      // If this was a live LiveKit session (or skipRecorder mode), end session cleanly
      if (process.env.NODE_ENV !== 'test' && (sessionId || !audioBlob)) {
        try {
          if (livekitRoomRef.current) {
            await livekitRoomRef.current.localParticipant?.setMicrophoneEnabled(false).catch(() => {});
            await livekitRoomRef.current.disconnect().catch(() => {});
            livekitRoomRef.current = null;
          }
          if (sessionId) {
            await niksApi.endSession(sessionId).catch(() => {});
          }
        } catch {}
        updateMeetingState({
          isRecording: false,
          isTranscribing: false,
          micAudioActive: false,
          livekitStatus: 'disconnected',
          niksStatus: 'READY',
        });
        publish('MEETING_STATE_UPDATE', {
          isRecording: false,
          isTranscribing: false,
          niksStatus: 'READY',
        });
        return;
      }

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

        // Upload and transcribe audio
        const transcribeResponse = await niksApi.transcribeAudio(file, {
          speaker_labels: true,
          language_detection: true
        });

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
        if (process.env.NODE_ENV === 'test') {
          await startAudioRecording();
          startRecording();
        } else {
          const stream = await startAudioRecording({ skipRecorder: true });
          startRecording();
          updateMeetingState({ micAudioActive: true });

          if (!sessionId) {
            try {
              const session = await niksApi.createSession('Live Meeting Session', {
                tabAudioEnabled: false,
                micAudioEnabled: true,
              });
              if (session && session.session_id) {
                const token = session.session_token || null;
                updateMeetingState({
                  sessionId: session.session_id,
                  sessionToken: token,
                });
                connectSessionEvents(session.session_id, token);

                if (livekitStatus !== 'connected' && !livekitRoomRef.current) {
                  const lk = await niksApi.getLiveKitToken(
                    session.session_id,
                    'microphone_audio',
                    token
                  );
                  const livekitUrl = lk?.url || lk?.livekit_url;
                  if (lk && livekitUrl && lk.token) {
                    const room = new Room({ adaptiveStream: true, dynacast: true });
                    livekitRoomRef.current = room;
                    room.on(RoomEvent.Disconnected, () => {
                      updateMeetingState({ livekitStatus: 'disconnected', micAudioActive: false });
                    });
                    await room.connect(livekitUrl, lk.token);
                    updateMeetingState({ livekitStatus: 'connected' });
                    const micTrack = stream?.getAudioTracks?.()[0];
                    if (micTrack) {
                      const localTrack = new LocalAudioTrack(micTrack, undefined, false);
                      await room.localParticipant.publishTrack(localTrack, {
                        name: 'microphone_audio',
                      });
                    }
                  }
                }
              }
            } catch (sessionErr) {
              console.warn('[NIKS] Live session startup failed:', sessionErr);
            }
          }
        }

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
  }, [isRecording, sessionId, livekitStatus, connectSessionEvents, startAudioRecording, stopAudioRecording, startRecording, stopRecording, setTranscriptionComplete, setSummaryComplete, updateMeetingState, publish]);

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
    toggleOpen();
  };

  // Electron Desktop Pet: transparent click-through + native window drag + open main window
  const petDragRef = useRef({ active: false, moved: false, lastX: 0, lastY: 0 });
  useEffect(() => {
    if (!isElectronPet) return undefined;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    const rootEl = document.getElementById('root');
    if (rootEl) rootEl.style.background = 'transparent';

    const onMouseMove = (e) => {
      if (petDragRef.current.active) return;
      const overPet = Boolean(e.target && e.target.closest && e.target.closest('.niks-pet-hit'));
      window.niksDesktop?.setIgnoreMouse(!overPet);
    };
    window.addEventListener('mousemove', onMouseMove);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
    };
  }, [isElectronPet]);

  // Follow the dashboard window state sent by the Electron main process.
  useEffect(() => {
    if (!isElectronDashboard) return undefined;
    const unsubscribe = window.niksDesktop?.onDashboardActive?.((active) =>
      setIsDashboardActive(Boolean(active))
    );
    return typeof unsubscribe === 'function' ? unsubscribe : undefined;
  }, [isElectronDashboard]);

  // Tell the main process whether this window's robot is on screen, so it can
  // hide or show the desktop bot in the same step.
  useEffect(() => {
    if (!isElectronDashboard) return;
    window.niksDesktop?.setDashboardRobotVisible(Boolean(isDashboardActive));
  }, [isElectronDashboard, isDashboardActive]);

  if (isElectronPet) {
    const petState = (niksStatus || 'IDLE').toLowerCase();
    const petImgSrc = `${process.env.PUBLIC_URL || ''}/ironman.png`;

    const onPetPointerDown = (e) => {
      petDragRef.current = { active: true, moved: false, lastX: e.screenX, lastY: e.screenY };
      window.niksDesktop?.setIgnoreMouse(false);
      e.currentTarget.setPointerCapture?.(e.pointerId);
    };
    const onPetPointerMove = (e) => {
      if (!petDragRef.current.active) return;
      const dx = e.screenX - petDragRef.current.lastX;
      const dy = e.screenY - petDragRef.current.lastY;
      if (Math.abs(dx) + Math.abs(dy) > 2) {
        petDragRef.current.moved = true;
      }
      petDragRef.current.lastX = e.screenX;
      petDragRef.current.lastY = e.screenY;
      if (dx !== 0 || dy !== 0) {
        window.niksDesktop?.movePetBy(dx, dy);
      }
    };
    const onPetPointerUp = () => {
      if (!petDragRef.current.active) return;
      const wasMoved = petDragRef.current.moved;
      petDragRef.current.active = false;
      if (wasMoved) {
        window.niksDesktop?.savePetPosition();
      } else {
        window.niksDesktop?.openMainWindow();
      }
    };

    return (
      <div className="niks-electron-pet-root">
        <button
          type="button"
          className={`niks-pet-hit state-${petState}`}
          onPointerDown={onPetPointerDown}
          onPointerMove={onPetPointerMove}
          onPointerUp={onPetPointerUp}
          onPointerCancel={onPetPointerUp}
          aria-label="NIKS Desktop Pet"
          title={STATUS_TEXT[status] || 'NIKS'}
        >
          <img className="niks-pet-img" src={petImgSrc} alt="NIKS" draggable={false} />
        </button>
      </div>
    );
  }

  // Keep the desktop bot and the dashboard robot mutually exclusive.
  if (isElectronDashboard && !isDashboardActive) {
    return null;
  }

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

  // In the browser the companion is only shown after the user clicks
  // "Launch NIKS". The Electron dashboard always shows it inside its window.
  if (!isActivated && !isElectronDashboard) return null;

  return (
    <div className="niks">
      {/* Floating animated cloud-bot mascot */}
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
        aria-label={isElectronDashboard ? 'NIKS assistant' : isOpen ? 'Close NIKS companion' : 'Open NIKS companion'}
        aria-expanded={isElectronDashboard ? undefined : isOpen}
        title={STATUS_TEXT[status] || 'NIKS'}
      >
        {(() => {
          const hasStreaming = (streamingResponses || []).some((r) => r.status === 'streaming');
          const hasCompleted = (streamingResponses || []).some((r) => r.status === 'completed');
          const mood =
            status === 'ERROR'
              ? 'error'
              : hasStreaming || contextStatus === 'preparing' || status === 'TRANSCRIBING' || status === 'GENERATING_SUMMARY'
              ? 'thinking'
              : hasCompleted || status === 'READY'
              ? 'happy'
              : isRecording
              ? 'listening'
              : 'idle';

          return (
            <svg
              className="niks-mascot"
              viewBox="0 0 80 84"
              role="img"
              aria-label="NIKS orb"
            >
              <defs>
                <linearGradient id="niks-bot-blue" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#6A9BFF" />
                  <stop offset="100%" stopColor="#3B6DF0" />
                </linearGradient>
              </defs>
              {/* Left & right arms */}
              <rect className="niks-mascot-arm-l" x="12" y="48" width="11" height="19" rx="5.5" fill="url(#niks-bot-blue)" stroke="#0A102A" strokeWidth="2.5" />
              <rect x="57" y="48" width="11" height="19" rx="5.5" fill="url(#niks-bot-blue)" stroke="#0A102A" strokeWidth="2.5" />
              {/* Legs */}
              <rect x="25" y="64" width="12" height="14" rx="5" fill="url(#niks-bot-blue)" stroke="#0A102A" strokeWidth="2.5" />
              <rect x="43" y="64" width="12" height="14" rx="5" fill="url(#niks-bot-blue)" stroke="#0A102A" strokeWidth="2.5" />
              {/* Torso */}
              <rect x="20" y="46" width="40" height="23" rx="10" fill="url(#niks-bot-blue)" stroke="#0A102A" strokeWidth="2.5" />
              {/* Chest prompt >- */}
              <path d="M31 55l5 3.5-5 3.5" fill="none" stroke="#EAF6FF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              <line x1="40" y1="62" x2="48" y2="62" stroke="#EAF6FF" strokeWidth="2.4" strokeLinecap="round" />

              {/* Fluffy cloud head */}
              <path
                d="M21 48c-7 0-12-5-12-11.5 0-5 3.2-9.2 7.8-10.7C17 19.5 22.3 15 28.8 15c2.2 0 4.3.6 6.1 1.6C37 12.6 41.2 10 46 10c7.2 0 13 5.7 13.2 12.8 5.2 1.3 9 5.9 9 11.4C68.2 42 62.5 48 55 48z"
                fill="url(#niks-bot-blue)"
                stroke="#0A102A"
                strokeWidth="2.5"
                strokeLinejoin="round"
              />
              {/* Dark visor screen */}
              <rect x="20" y="24" width="40" height="20" rx="6" fill="#0F1742" />

              {/* Expressive animated eyes */}
              <g className={`niks-mascot-eyes ${mood === 'thinking' ? 'is-thinking' : ''}`}>
                {mood === 'happy' && (
                  <>
                    <path d="M27 35c1.5-3 4.5-3 6 0" fill="none" stroke="#67F3FF" strokeWidth="3" strokeLinecap="round" />
                    <path d="M47 35c1.5-3 4.5-3 6 0" fill="none" stroke="#67F3FF" strokeWidth="3" strokeLinecap="round" />
                  </>
                )}
                {mood === 'error' && (
                  <>
                    <path d="M28 31l5 5M33 31l-5 5" fill="none" stroke="#FF7A7E" strokeWidth="2.6" strokeLinecap="round" />
                    <path d="M47 31l5 5M52 31l-5 5" fill="none" stroke="#FF7A7E" strokeWidth="2.6" strokeLinecap="round" />
                  </>
                )}
                {mood === 'listening' && (
                  <>
                    <rect x="27" y="29.5" width="6.5" height="9" rx="3.2" fill="#67F3FF" />
                    <rect x="46.5" y="29.5" width="6.5" height="9" rx="3.2" fill="#67F3FF" />
                  </>
                )}
                {mood === 'thinking' && (
                  <>
                    <rect x="27" y="32" width="7" height="4" rx="2" fill="#67F3FF" />
                    <rect x="46" y="30.5" width="7" height="7" rx="3.5" fill="#67F3FF" />
                  </>
                )}
                {mood === 'idle' && (
                  <>
                    <path d="M27 33c1.5 3.2 4.8 3.2 6.5 0" fill="none" stroke="#67F3FF" strokeWidth="3" strokeLinecap="round" />
                    <path d="M46.5 33c1.5 3.2 4.8 3.2 6.5 0" fill="none" stroke="#67F3FF" strokeWidth="3" strokeLinecap="round" />
                  </>
                )}
              </g>
            </svg>
          );
        })()}
      </button>

      {/* The dashboard already has full session controls, so the in-dashboard
          robot is a mascot only. The HUD stays available in the browser. */}
      {!isElectronDashboard && (
      <section
        className={`niks-hud niks-status--${status.toLowerCase()} ${isOpen ? 'is-open' : ''} ${isMinimized ? 'is-minimized' : ''}`}
        role="dialog"
        aria-label="NIKS AI companion"
        aria-hidden={!isOpen}
      >
        <header className="niks-hud__header">
          <div className={`niks-bars ${isRecording ? 'live' : ''}`} aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
            <span />
          </div>
          <span className="niks-hud__title">NIKS</span>
          <span className="niks-hud__clock">
            {isRecording && isMeetingActive ? (
              <>
                <span className="sr-only">Recording:</span>
                <span className="niks-timer__value">{formatElapsedTime(recordingElapsedTime)}</span>
              </>
            ) : (
              formatElapsedTime(recordingElapsedTime)
            )}
          </span>
          <span className="niks-hud__spacer" />
          <div className="niks-hud__controls">
            <button
              type="button"
              onClick={toggleListen}
              disabled={['TRANSCRIBING', 'GENERATING_SUMMARY', 'ERROR'].includes(status)}
              className={`niks-hud__recbtn ${isRecording ? 'recording' : ''}`}
            >
              {isRecording ? (
                <>
                  <StopIcon size={13} />
                  <span>Stop Recording</span>
                </>
              ) : (
                <>
                  <MicIcon size={13} />
                  <span>Start Recording</span>
                </>
              )}
            </button>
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

        {/* Faded-top captions area */}
        <div className="niks-bot-caps">
          {partialTranscript && (
            <div className="niks-bot-cap">
              <em>Live</em>
              <p>{partialTranscript}</p>
            </div>
          )}
        </div>

        {/* Lavender answer card */}
        <div className="niks-bot-ans" data-testid="niks-live-intel">
          <div className="niks-bot-steps" aria-hidden="true">
            <i className={contextStatus === 'preparing' || contextStatus === 'ready' || (streamingResponses && streamingResponses.length > 0) ? 'on' : ''} />
            <i className={contextStatus === 'ready' || (streamingResponses && streamingResponses.length > 0) ? 'on' : ''} />
            <i className={streamingResponses && streamingResponses.length > 0 ? 'on' : ''} />
          </div>

          <div className={`niks-bot-lbl ${status === 'ERROR' ? 'err' : ''}`}>
            {status === 'ERROR'
              ? 'NIKS encountered an error'
              : confirmedQuestion
              ? confirmedQuestion
              : candidateQuestion
              ? `Question: ${candidateQuestion}`
              : isRecording
              ? 'Listening for questions'
              : 'Start a session to begin'}
          </div>

          <div className="niks-bot-txt">
            {(streamingResponses || []).map((resp) => (
              <div key={resp.response_id} data-testid={`streaming-answer-${resp.response_id}`}>
                <span className="sr-only">
                  {resp.status === 'streaming'
                    ? 'Streaming answer…'
                    : resp.status === 'cancelled'
                    ? 'Cancelled'
                    : resp.status === 'error'
                    ? 'Error'
                    : 'Answer completed'}
                </span>
                {resp.text}
                {resp.status === 'streaming' && <span className="niks-bot-caret" />}
              </div>
            ))}
          </div>
        </div>

        <footer className="niks-bot-rec">
          <i className={isRecording ? 'live' : ''} aria-hidden="true" />
          <span>
            {isRecording
              ? 'Recording this tab. Participants are notified.'
              : isMeetingActive
              ? 'Meeting active'
              : 'Core online'}
          </span>
        </footer>
      </section>
      )}
    </div>
  );
}
