import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Room, LocalAudioTrack } from 'livekit-client';
import { useMeetingSession } from '../../context/MeetingSessionContext';
import { useCrossTab } from '../../context/CrossTabContext';
import { useAudioRecording } from '../../hooks/useAudioRecording';
import { niksApi } from '../../services/niksApi';
import WorkspaceHeader from './WorkspaceHeader';
import WorkspaceSidebar from './WorkspaceSidebar';
import TranscriptPanel from './TranscriptPanel';
import AnswerPanel from './AnswerPanel';
import WaveformBar from './WaveformBar';
import './MeetingWorkspace.css';

// Auto-start runs once per page load. React StrictMode mounts effects twice in
// development, and a second start would open a second session and a second mic.
let autoStartUsed = false;

export default function MeetingWorkspace({ initialNav = 'live', autoStart = true, onBackToUpload }) {
  const {
    sessionId,
    meetingTitle,
    isRecording,
    isPaused,
    tabAudioActive,
    audioLevel: sessionAudioLevel,
    summary,
    discussionPoints,
    actionItems,
    notes,
    updateMeetingState,
    startRecording,
    stopRecording,
    stopRecordingSilently,
    setTranscriptionComplete,
    setSummaryComplete,
    connectSessionEvents,
    disconnectSessionEvents,
  } = useMeetingSession();
  const { publish } = useCrossTab();
  const {
    startRecording: startAudioRecording,
    stopRecording: stopAudioRecording,
    audioLevel,
  } = useAudioRecording();

  const [activeNav, setActiveNav] = useState(initialNav);
  const [isAnswerOpen, setIsAnswerOpen] = useState(true);
  const [mobileTab, setMobileTab] = useState('transcript');
  const [documents, setDocuments] = useState([]);
  const [actionError, setActionError] = useState('');
  const [consentDismissed, setConsentDismissed] = useState(false);
  const livekitRoomRef = useRef(null);
  const micPubRef = useRef(null);
  const hasAutoStartedRef = useRef(false);

  // Leaving the workspace must release the microphone, end the backend session
  // and close the event socket. Otherwise the mic light stays on and the agent
  // keeps a room open for a meeting the user already left.
  const cleanupRef = useRef({});
  cleanupRef.current = { stopAudioRecording, stopRecordingSilently, sessionId, disconnectSessionEvents };

  useEffect(() => {
    return () => {
      const c = cleanupRef.current || {};
      if (livekitRoomRef.current) {
        try { livekitRoomRef.current.disconnect(); } catch {}
        livekitRoomRef.current = null;
      }
      try { c.stopAudioRecording?.(); } catch {}
      try { c.stopRecordingSilently?.(); } catch {}
      if (c.sessionId && typeof niksApi.endSession === 'function') {
        niksApi.endSession(c.sessionId).catch(() => {});
      }
      try { c.disconnectSessionEvents?.(); } catch {}
    };
  }, []);

  const fetchDocuments = useCallback(async () => {
    try {
      const data = await niksApi.listDocuments();
      if (data && Array.isArray(data.documents)) {
        setDocuments(data.documents);
      }
    } catch {
      // Backend may be offline in unit tests
    }
  }, []);

  const updateMeetingRef = useRef(updateMeetingState);
  useEffect(() => {
    updateMeetingRef.current = updateMeetingState;
  });

  useEffect(() => {
    if (isRecording) {
      updateMeetingRef.current({ audioLevel });
    }
  }, [audioLevel, isRecording]);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  // Attach to an existing session if ?session_id= is in the URL,
  // otherwise auto-start live mic transcription in real browsers (Zoom-style: meeting on = transcription on)
  useEffect(() => {
    let autoStartTimer = null;
    try {
      const params = new URLSearchParams(window.location.search);
      const urlSessionId = params.get('session_id');
      if (urlSessionId) {
        updateMeetingState({
          sessionId: urlSessionId,
          isMeetingActive: true,
          niksStatus: 'ONLINE',
        });
        connectSessionEvents(urlSessionId);
      } else if (
        autoStart &&
        !autoStartUsed &&
        !hasAutoStartedRef.current &&
        typeof navigator !== 'undefined' &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === 'function' &&
        !sessionId
      ) {
        autoStartTimer = setTimeout(() => {
          if (!hasAutoStartedRef.current && !autoStartUsed) {
            hasAutoStartedRef.current = true;
            autoStartUsed = true;
            handleStart();
          }
        }, 0);
      }
    } catch {
      // Ignore URL parse errors
    }
    return () => {
      if (autoStartTimer) clearTimeout(autoStartTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStart = useCallback(async () => {
    setActionError('');
    try {
      const stream = await startAudioRecording({ skipRecorder: true });
      startRecording();
      updateMeetingState({ micAudioActive: true });
      publish('MEETING_STATE_UPDATE', {
        isRecording: true,
        niksStatus: 'RECORDING',
      });

      try {
        const session = await niksApi.createSession(meetingTitle, {
          tabAudioEnabled: false,
          micAudioEnabled: true,
        });
        if (session && session.session_id) {
          const token = session.session_token || null;
          updateMeetingState({ sessionId: session.session_id, sessionToken: token });
          connectSessionEvents(session.session_id, token);

          // Connect to LiveKit and publish microphone_audio for real-time Sarvam STT
          try {
            const lk = await niksApi.getLiveKitToken(session.session_id, 'microphone_audio', token);
            const livekitUrl = lk?.url || lk?.livekit_url;
            if (lk && livekitUrl && lk.token) {
              const room = new Room();
              room.on('disconnected', () => {
                updateMeetingState({ livekitStatus: 'disconnected' });
              });
              await room.connect(livekitUrl, lk.token);
              livekitRoomRef.current = room;
              updateMeetingState({ livekitStatus: 'connected' });

              const micTrack = stream?.getAudioTracks?.()[0];
              if (micTrack) {
                const localTrack = new LocalAudioTrack(micTrack, undefined, false);
                micPubRef.current = await room.localParticipant.publishTrack(localTrack, {
                  name: 'microphone_audio',
                });
              }
            }
          } catch (lkErr) {
            setActionError(`LiveKit real-time stream unavailable: ${lkErr.message || 'connection failed'}`);
          }
        }
      } catch (sessionErr) {
        setActionError(`Session error: ${sessionErr?.message || 'Backend unavailable'}`);
      }
    } catch (err) {
      setActionError(err.message || 'Microphone access error');
      updateMeetingState({ niksStatus: 'ERROR' });
    }
  }, [
    startAudioRecording,
    startRecording,
    publish,
    meetingTitle,
    updateMeetingState,
    connectSessionEvents,
  ]);

  const handleTogglePause = useCallback(async () => {
    if (!sessionId) return;
    setActionError('');
    try {
      if (isPaused) {
        if (micPubRef.current?.unmute) {
          await micPubRef.current.unmute();
        }
        await niksApi.resumeSession(sessionId);
      } else {
        if (micPubRef.current?.mute) {
          await micPubRef.current.mute();
        }
        await niksApi.pauseSession(sessionId);
      }
    } catch (err) {
      setActionError(err.message || 'Failed to update session pause state');
    }
  }, [sessionId, isPaused]);

  const handleStop = useCallback(async () => {
    setActionError('');
    const room = livekitRoomRef.current;
    const wasLiveKitConnected = Boolean(room);
    livekitRoomRef.current = null;
    micPubRef.current = null;

    // Stop the timer and the live state before any network call. A slow or
    // unreachable LiveKit server must never make the Stop button look dead.
    stopRecording();
    updateMeetingState({ micAudioActive: false, isMeetingActive: false });
    const audioPromise = Promise.resolve()
      .then(() => stopAudioRecording())
      .catch(() => null);

    if (room) {
      Promise.resolve()
        .then(() => room.disconnect())
        .catch(() => {})
        .finally(() => updateMeetingState({ livekitStatus: 'disconnected' }));
    } else {
      updateMeetingState({ livekitStatus: 'disconnected' });
    }

    publish('MEETING_STATE_UPDATE', {
      isRecording: false,
      isTranscribing: !wasLiveKitConnected,
      niksStatus: wasLiveKitConnected ? 'READY' : 'TRANSCRIBING',
    });

    if (sessionId) {
      niksApi.endSession(sessionId).catch(() => {});
    }

    // The session is over: close the event socket so the UI stops showing the
    // live indicator and does not try to reconnect to a finished session.
    try { disconnectSessionEvents(); } catch {}

    if (wasLiveKitConnected) {
      updateMeetingState({
        isMeetingActive: false,
        isTranscribing: false,
        isGeneratingSummary: false,
        niksStatus: 'READY',
      });
      return;
    }

    try {
      const audioBlob = await audioPromise;
      if (!audioBlob) {
        updateMeetingState({ isTranscribing: false, niksStatus: 'READY' });
        return;
      }
      const file = new File([audioBlob], `meeting_${Date.now()}.webm`, {
        type: 'audio/webm',
      });
      const transcribeResponse = await niksApi.transcribeAudio(file, {
        speaker_labels: true,
        language_detection: true,
      });
      setTranscriptionComplete(transcribeResponse);

      if (!transcribeResponse?.text || !transcribeResponse.text.trim()) {
        setSummaryComplete({
          summary: 'No speech detected in the recording.',
          discussion_points: [],
          action_items: [],
        });
        return;
      }

      const summaryResponse = await niksApi.getSummaryFromTranscript(
        transcribeResponse.transcript_id
      );
      setSummaryComplete(summaryResponse);
    } catch (err) {
      setActionError(err.message || 'Failed to process audio');
      updateMeetingState({ isTranscribing: false, isGeneratingSummary: false, niksStatus: 'ERROR' });
    }
  }, [
    stopAudioRecording,
    stopRecording,
    publish,
    sessionId,
    setTranscriptionComplete,
    setSummaryComplete,
    updateMeetingState,
    disconnectSessionEvents,
  ]);

  return (
    <div className="niks-workspace" data-testid="niks-meeting-workspace">
      <WorkspaceHeader
        onToggleRecord={handleStart}
        onTogglePause={handleTogglePause}
        onStop={handleStop}
        isAnswerOpen={isAnswerOpen}
        onToggleAnswer={() => setIsAnswerOpen((v) => !v)}
        onBackToHome={onBackToUpload}
      />

      {actionError && (
        <div
          className="px-4 py-2 text-xs flex items-center justify-between gap-2"
          style={{
            background: 'rgba(229, 72, 77, 0.10)',
            borderBottom: '1px solid rgba(229, 72, 77, 0.30)',
            color: 'var(--danger, #D6363B)',
          }}
          role="alert"
        >
          <span>{actionError}</span>
          <button
            type="button"
            className="niks-btn"
            style={{ padding: '2px 8px', fontSize: '11px' }}
            onClick={() => setActionError('')}
          >
            Dismiss
          </button>
        </div>
      )}

      {(isRecording || tabAudioActive) && !consentDismissed && (
        <div
          className="px-4 py-1.5 text-xs bg-[rgba(191,143,79,0.12)] border-b border-[rgba(191,143,79,0.3)] flex items-center justify-between gap-2"
          style={{ color: 'var(--text, #14183A)' }}
          role="status"
          data-testid="recording-consent-banner"
        >
          <span className="min-w-0 flex-1">
            Recording &amp; live transcription active — microphone and participant audio are being captured. Ensure participants have consented.
          </span>
          <button
            type="button"
            className="text-[11px] niks-mono text-[#bf8f4f] hover:underline flex-shrink-0"
            onClick={() => setConsentDismissed(true)}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Mobile tabs */}
      <div className="niks-mobile-tabs">
        <button
          type="button"
          className={`niks-btn ${mobileTab === 'transcript' ? 'niks-btn--primary' : ''}`}
          onClick={() => setMobileTab('transcript')}
        >
          Transcript
        </button>
        <button
          type="button"
          className={`niks-btn ${mobileTab === 'answer' ? 'niks-btn--primary' : ''}`}
          onClick={() => setMobileTab('answer')}
        >
          Answer
        </button>
      </div>

      <main
        id="main-content"
        className={`niks-ws-grid ${isAnswerOpen ? 'is-answer-open' : ''}`}
      >
        <WorkspaceSidebar
          activeNav={activeNav}
          onSelectNav={setActiveNav}
          documents={documents}
          onDocumentsRefresh={fetchDocuments}
          className="niks-hide-mobile"
        />

        {activeNav === 'notes' ? (
          <section
            className={`niks-panel ${mobileTab === 'answer' ? 'niks-hide-mobile' : ''}`}
            aria-label="Meeting Notes"
          >
            <div className="niks-panel__head">
              <h2 className="niks-panel__title">Notes &amp; Summary</h2>
            </div>
            <div className="niks-panel__body text-sm text-[#f2efe8]">
              {summary ? (
                <div className="space-y-3">
                  <p className="m-0 leading-relaxed">{summary}</p>
                  {discussionPoints.length > 0 && (
                    <div>
                      <h3 className="text-xs uppercase text-[#8a8fa3] niks-mono mb-1">
                        Discussion Points
                      </h3>
                      <ul className="list-disc pl-5 space-y-1 text-[#f2efe8]">
                        {discussionPoints.map((pt, i) => (
                          <li key={i}>{typeof pt === 'string' ? pt : JSON.stringify(pt)}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {actionItems.length > 0 && (
                    <div>
                      <h3 className="text-xs uppercase text-[#8a8fa3] niks-mono mb-1">
                        Action Items
                      </h3>
                      <ul className="list-disc pl-5 space-y-1 text-[#f2efe8]">
                        {actionItems.map((it, i) => (
                          <li key={i}>{typeof it === 'string' ? it : it.task || JSON.stringify(it)}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : notes.length > 0 ? (
                <ul className="space-y-2">
                  {notes.map((n) => (
                    <li key={n.id} className="p-2.5 rounded-lg bg-[#171510] border border-[rgba(138,143,163,0.2)]">
                      {n.text}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[#8a8fa3]">No summary or notes generated yet.</p>
              )}
            </div>
          </section>
        ) : activeNav === 'kb' ? (
          <section
            className={`niks-panel ${mobileTab === 'answer' ? 'niks-hide-mobile' : ''}`}
            aria-label="Knowledge Base"
          >
            <div className="niks-panel__head">
              <h2 className="niks-panel__title">Knowledge Base</h2>
            </div>
            <div className="niks-panel__body text-sm">
              {documents.length === 0 ? (
                <p className="text-[#8a8fa3]">
                  No documents indexed. Use &ldquo;Add document&rdquo; in the sidebar to upload a PDF.
                </p>
              ) : (
                <ul className="space-y-2">
                  {documents.map((doc, idx) => (
                    <li
                      key={doc.document_id || `${doc.filename}-${idx}`}
                      className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#171510] border border-[rgba(138,143,163,0.2)]"
                    >
                      <span className="text-[#f2efe8]">{doc.filename}</span>
                      <span className="text-xs niks-mono text-[#8a8fa3]">
                        {Math.round((doc.size || 0) / 1024)} KB
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        ) : (
          <TranscriptPanel
            className={mobileTab === 'answer' ? 'niks-hide-mobile' : ''}
          />
        )}

        {(isAnswerOpen || mobileTab === 'answer') && (
          <AnswerPanel
            className={mobileTab !== 'answer' ? 'niks-hide-mobile' : ''}
          />
        )}
      </main>

      <WaveformBar
        audioLevel={audioLevel || sessionAudioLevel || 0}
        isRecording={isRecording}
        isPaused={isPaused}
      />
    </div>
  );
}
