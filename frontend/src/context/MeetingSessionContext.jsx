import React, { createContext, useContext, useState, useRef, useEffect } from 'react';

const MeetingSessionContext = createContext();
const MeetingTimerContext = createContext(0);

export const useMeetingTimer = () => useContext(MeetingTimerContext);

export const useMeetingSession = () => {
  const context = useContext(MeetingSessionContext);
  if (!context) {
    throw new Error('useMeetingSession must be used within a MeetingSessionProvider');
  }
  return context;
};

export const MeetingSessionProvider = ({ children }) => {
  const [recordingElapsedTime, setRecordingElapsedTime] = useState(0);
  const [state, setState] = useState({
    sessionId: Math.random().toString(36).substr(2, 9),
    meetingTitle: 'Live Meeting Session',
    platform: 'Google Meet',
    isMeetingActive: false,
    isRecording: false,
    isPaused: false,
    isTranscribing: false,
    isGeneratingSummary: false,
    recordingStartTime: null,
    latestTranscript: '',
    partialTranscript: '',
    partialSpeaker: '',
    partialPitchHz: null,
    transcriptSegments: [], // [{ id, speaker, source_type, text, timestamp, is_final, pitchHz }]
    transcriptId: '',
    summary: '',
    discussionPoints: [],
    actionItems: [],
    notes: [],
    recordingState: 'IDLE', // IDLE | STARTING | RECORDING | AUDIO_RECEIVED | TRANSCRIBING | PAUSED | STOPPED | ERROR
    audioFramesReceived: 0,
    livekitStatus: 'disconnected',
    sarvamStatus: 'disconnected',
    wsStatus: 'disconnected',
    tabAudioActive: false,
    micAudioActive: false,
    candidateQuestion: '',
    confirmedQuestion: '',
    contextStatus: 'idle', // idle | preparing | ready
    streamingResponses: [], // [{ response_id, question, text, status, latencyMs }]
    niksStatus: 'OFFLINE' // OFFLINE, ONLINE/IDLE, RECORDING, TRANSCRIBING, GENERATING_SUMMARY, READY, ERROR
  });

  // Use ref for timer interval to avoid stale closure issues
  const timerRef = useRef(null);
  const recordingStartTimeRef = useRef(null);
  const isRecordingRef = useRef(false);
  const wsRef = useRef(null);
  const seenEventIdsRef = useRef(new Set());
  const deltaBufferRef = useRef({}); // response_id -> pending text
  const flushTimerRef = useRef(null);

  const flushDeltaBuffer = () => {
    flushTimerRef.current = null;
    const pending = deltaBufferRef.current;
    const ids = Object.keys(pending);
    if (ids.length === 0) return;
    deltaBufferRef.current = {};

    setState((prev) => ({
      ...prev,
      streamingResponses: prev.streamingResponses.map((item) =>
        pending[item.response_id]
          ? { ...item, text: item.text + pending[item.response_id] }
          : item
      ),
    }));
  };

  const updateMeetingState = (updates) => {
    setState((prev) => ({ ...prev, ...updates }));
  };

  const handleSessionEvent = (msg) => {
    if (!msg || !msg.type) return;
    const payload = msg.payload || {};
    if (payload.event_id) {
      if (seenEventIdsRef.current.has(payload.event_id)) return;
      if (seenEventIdsRef.current.size >= 5000) {
        seenEventIdsRef.current.clear();
      }
      seenEventIdsRef.current.add(payload.event_id);
    }

    if (msg.type === 'transcription.partial') {
      updateMeetingState({
        partialTranscript: payload.text || '',
        partialSpeaker: payload.speaker_label || '',
        partialPitchHz: payload.pitch_hz || null,
        recordingState: 'TRANSCRIBING',
      });
    } else if (msg.type === 'transcription.final' && payload.text) {
      const sourceType = payload.source_type || 'tab_audio';
      const defaultLabel = sourceType === 'microphone_audio' ? 'YOU' : 'INTERVIEWER';
      const speakerLabel = payload.speaker_label || defaultLabel;
      const timeStr = new Date(payload.created_at || Date.now()).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setState((prev) => ({
        ...prev,
        partialTranscript: '',
        partialSpeaker: '',
        partialPitchHz: null,
        transcriptSegments: [
          ...prev.transcriptSegments,
          {
            id: payload.event_id || payload.transcript_id || `${Date.now()}-${prev.transcriptSegments.length}`,
            speaker: speakerLabel,
            source_type: sourceType,
            text: payload.text,
            timestamp: timeStr,
            is_final: true,
            pitchHz: payload.pitch_hz || null,
          },
        ],
        latestTranscript: prev.latestTranscript
          ? `${prev.latestTranscript}\n[${sourceType}] ${payload.text}`
          : `[${sourceType}] ${payload.text}`,
      }));
    } else if (msg.type === 'audio.frames_received') {
      setState((prev) => ({
        ...prev,
        audioFramesReceived: payload.frames || prev.audioFramesReceived + 1,
        recordingState: prev.recordingState === 'TRANSCRIBING' ? 'TRANSCRIBING' : 'AUDIO_RECEIVED',
      }));
    } else if (msg.type === 'sarvam.status') {
      updateMeetingState({ sarvamStatus: payload.status || 'disconnected' });
    } else if (msg.type === 'session.connected') {
      updateMeetingState({
        livekitStatus: payload.livekit_room ? 'connected' : 'disconnected',
      });
    } else if (msg.type === 'session.disconnected') {
      updateMeetingState({
        recordingState: 'STOPPED',
        livekitStatus: 'disconnected',
        sarvamStatus: 'disconnected',
      });
    } else if (msg.type === 'question.candidate') {
      updateMeetingState({ candidateQuestion: payload.text || '' });
    } else if (msg.type === 'question.detected') {
      updateMeetingState({ confirmedQuestion: payload.text || '', candidateQuestion: '' });
    } else if (msg.type === 'context.preparing') {
      updateMeetingState({ contextStatus: 'preparing' });
    } else if (msg.type === 'context.ready') {
      updateMeetingState({ contextStatus: 'ready' });
    } else if (msg.type === 'assistant.answer.started' && payload.response_id) {
      setState((prev) => {
        if (prev.streamingResponses.some((r) => r.response_id === payload.response_id)) {
          return prev;
        }
        return {
          ...prev,
          streamingResponses: [
            ...prev.streamingResponses.slice(-19),
            {
              response_id: payload.response_id,
              question: payload.question || prev.confirmedQuestion || '',
              text: '',
              status: 'streaming',
              latencyMs: null,
            },
          ],
        };
      });
    } else if (msg.type === 'assistant.answer.delta' && payload.response_id) {
      deltaBufferRef.current[payload.response_id] =
        (deltaBufferRef.current[payload.response_id] || '') + (payload.text || '');
      if (!flushTimerRef.current) {
        flushTimerRef.current = setTimeout(flushDeltaBuffer, 35);
      }
    } else if (msg.type === 'assistant.answer.completed' && payload.response_id) {
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushDeltaBuffer();
      }
      setState((prev) => ({
        ...prev,
        contextStatus: 'idle',
        streamingResponses: prev.streamingResponses.map((item) =>
          item.response_id === payload.response_id
            ? {
                ...item,
                text: payload.text || item.text,
                status: 'completed',
                latencyMs: payload.latency_ms || null,
              }
            : item
        ),
      }));
    } else if (msg.type === 'assistant.answer.cancelled' && payload.response_id) {
      delete deltaBufferRef.current[payload.response_id];
      setState((prev) => ({
        ...prev,
        streamingResponses: prev.streamingResponses.map((item) =>
          item.response_id === payload.response_id ? { ...item, status: 'cancelled' } : item
        ),
      }));
    } else if (msg.type === 'assistant.error') {
      setState((prev) => ({
        ...prev,
        streamingResponses: payload.response_id
          ? prev.streamingResponses.map((item) =>
              item.response_id === payload.response_id
                ? { ...item, status: 'error', text: payload.text || 'Error generating answer' }
                : item
            )
          : prev.streamingResponses,
      }));
    } else if (msg.type === 'summary.updated') {
      updateMeetingState({
        summary: payload.summary || '',
        discussionPoints: payload.discussion_points || [],
        actionItems: payload.action_items || [],
      });
    } else if (msg.type === 'audio.track_added') {
      if (payload.source_type === 'tab_audio') updateMeetingState({ tabAudioActive: true });
      if (payload.source_type === 'microphone_audio') updateMeetingState({ micAudioActive: true });
    } else if (msg.type === 'audio.track_removed') {
      updateMeetingState({ tabAudioActive: false, micAudioActive: false });
    } else if (msg.type === 'assistant.response' && payload.answer) {
      const respId = payload.response_id || `qa-${Date.now()}`;
      setState((prev) => ({
        ...prev,
        contextStatus: 'idle',
        confirmedQuestion: payload.question || prev.confirmedQuestion,
        streamingResponses: [
          ...prev.streamingResponses.slice(-19),
          {
            response_id: respId,
            question: payload.question || prev.confirmedQuestion || '',
            text: payload.answer,
            status: 'completed',
            latencyMs: null,
          },
        ],
      }));
    } else if (msg.type === 'session.connected') {
      updateMeetingState({ wsStatus: 'connected' });
    } else if (msg.type === 'session.paused') {
      updateMeetingState({ isPaused: true, niksStatus: 'PAUSED' });
    } else if (msg.type === 'session.resumed') {
      setState((prev) => ({
        ...prev,
        isPaused: false,
        niksStatus: prev.isRecording ? 'RECORDING' : 'ONLINE',
      }));
    } else if (msg.type === 'session.disconnected') {
      updateMeetingState({
        isMeetingActive: false,
        isRecording: false,
        isPaused: false,
        niksStatus: 'READY',
      });
    } else if (msg.type === 'session.error') {
      updateMeetingState({ niksStatus: 'ERROR' });
    }
  };

  const connectSessionEvents = (sessionId, token = null) => {
    if (!sessionId || typeof WebSocket === 'undefined') return;
    if (wsRef.current) {
      try { wsRef.current.close(); } catch {}
      wsRef.current = null;
    }

    const apiBase = process.env.REACT_APP_API_URL || 'http://localhost:8000';
    const wsBase = apiBase.replace(/^http/, 'ws');
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    const ws = new WebSocket(`${wsBase}/api/v1/sessions/${sessionId}/events${qs}`);
    wsRef.current = ws;

    ws.onopen = () => updateMeetingState({ wsStatus: 'connected' });
    ws.onclose = () => updateMeetingState({ wsStatus: 'disconnected' });
    ws.onerror = () => updateMeetingState({ wsStatus: 'error' });
    ws.onmessage = (evt) => {
      try {
        handleSessionEvent(JSON.parse(evt.data));
      } catch {}
    };
  };

  // Reset meeting state to initial values
  const resetMeetingState = () => {
    // Clear any existing timer
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    // Update refs immediately for timer consistency
    isRecordingRef.current = false;
    recordingStartTimeRef.current = null;
    setState({
      sessionId: Math.random().toString(36).substr(2, 9),
      meetingTitle: 'Live Meeting Session',
      platform: 'Google Meet',
      isMeetingActive: false,
      isRecording: false,
      isPaused: false,
      isTranscribing: false,
      isGeneratingSummary: false,
      recordingStartTime: null,
      latestTranscript: '',
      messages: [],
      partialTranscript: '',
      transcriptId: '',
      summary: '',
      discussionPoints: [],
      actionItems: [],
      livekitStatus: 'disconnected',
      wsStatus: 'disconnected',
      tabAudioActive: false,
      micAudioActive: false,
      candidateQuestion: '',
      confirmedQuestion: '',
      contextStatus: 'idle',
      streamingResponses: [],
      niksStatus: 'OFFLINE'
    });
  };

  // Start recording
  const startRecording = () => {
    const now = Date.now();
    console.log('[TIMER] startRecording called at', now);
    recordingStartTimeRef.current = now;
    // Update ref immediately for timer consistency
    isRecordingRef.current = true;
    console.log('[TIMER] Set recordingStartTimeRef to', recordingStartTimeRef.current, 'isRecordingRef to', isRecordingRef.current);
    updateMeetingState({
      isMeetingActive: true,
      isRecording: true,
      isTranscribing: false,
      isGeneratingSummary: false,
      niksStatus: 'RECORDING'
    });

    // Start timer using ref to avoid stale closures
    if (timerRef.current) {
      console.log('[TIMER] Clearing existing timer:', timerRef.current);
      clearInterval(timerRef.current);
    }
    console.log('[TIMER] Setting up new interval timer');
    timerRef.current = setInterval(() => {
      if (isRecordingRef.current && recordingStartTimeRef.current !== null) {
        const elapsed = Date.now() - recordingStartTimeRef.current;
        setRecordingElapsedTime(elapsed);
      }
    }, 1000);
    console.log('[TIMER] Timer set up with ID:', timerRef.current);
  };

  // Stop recording
  const stopRecording = () => {
    console.log('[TIMER] stopRecording called');
    // Clear timer using ref
    if (timerRef.current) {
      console.log('[TIMER] Clearing timer:', timerRef.current);
      try {
        clearInterval(timerRef.current);
      } catch (clearError) {
        console.error('[TIMER] Error clearing timer:', clearError);
      }
      timerRef.current = null;
    }
    // Update ref immediately for timer consistency
    isRecordingRef.current = false;
    recordingStartTimeRef.current = null;
    console.log('[TIMER] Set isRecordingRef to false, recordingStartTimeRef to null');

    try {
      updateMeetingState({
        isRecording: false,
        isTranscribing: true,
        niksStatus: 'TRANSCRIBING'
      });
    } catch (updateError) {
      console.error('[TIMER] Error in updateMeetingState during stopRecording:', updateError);
    }
  };

  // Append a live transcript segment during active recording
  const appendLiveTranscriptSegment = (text, speaker = 'Live Audio', segmentId = null) => {
    const cleanText = (text || '').trim();
    if (!cleanText) return;
    const id = segmentId || `live-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setState((prev) => {
      if (prev.transcriptSegments.some((seg) => seg.segment_id === id)) {
        return prev;
      }
      return {
        ...prev,
        latestTranscript: prev.latestTranscript ? `${prev.latestTranscript} ${cleanText}` : cleanText,
        transcriptSegments: [
          ...prev.transcriptSegments,
          {
            segment_id: id,
            speaker,
            source_type: 'microphone_audio',
            text: cleanText,
            timestamp: new Date().toISOString(),
            is_final: true,
          },
        ],
      };
    });
  };

  // Mark transcription as complete
  const setTranscriptionComplete = (transcriptData) => {
    setState((prev) => {
      const text = (transcriptData?.text || '').trim();
      const segmentId = transcriptData?.transcript_id || `transcript-${Date.now()}`;
      const alreadyExists = prev.transcriptSegments.some((seg) => seg.segment_id === segmentId);
      const nextSegments =
        text && !alreadyExists
          ? [
              ...prev.transcriptSegments,
              {
                segment_id: segmentId,
                speaker: transcriptData?.speaker || 'Meeting Audio',
                source_type: 'microphone_audio',
                text,
                timestamp: new Date().toISOString(),
                is_final: true,
              },
            ]
          : prev.transcriptSegments;

      return {
        ...prev,
        isTranscribing: false,
        isGeneratingSummary: true,
        latestTranscript: transcriptData?.text || '',
        transcriptId: transcriptData?.transcript_id || null,
        niksStatus: 'GENERATING_SUMMARY',
        transcriptSegments: nextSegments,
      };
    });
  };

  // Mark summary generation as complete
  const setSummaryComplete = (summaryData) => {
    updateMeetingState({
      isGeneratingSummary: false,
      summary: summaryData.summary,
      discussionPoints: summaryData.discussion_points || [],
      actionItems: summaryData.action_items || [],
      niksStatus: 'READY'
    });
  };

  // Keep isRecordingRef in sync with isRecording state
  useEffect(() => {
    console.log('[TIMER] isRecording state changed to:', state.isRecording);
    console.log('[TIMER] Before sync: isRecordingRef.current =', isRecordingRef.current);
    try {
      isRecordingRef.current = state.isRecording;
      console.log('[TIMER] After sync: isRecordingRef.current =', isRecordingRef.current);
    } catch (syncError) {
      console.error('[TIMER] Error in isRecordingRef sync:', syncError);
    }
  }, [state.isRecording]);

  // Reset to idle state
  const setIdle = () => {
    // Clear any existing timer
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    recordingStartTimeRef.current = null;
    setRecordingElapsedTime(0);
    updateMeetingState({
      isMeetingActive: false,
      isPaused: false,
      recordingStartTime: null,
      niksStatus: 'ONLINE'
    });
  };

  const addNote = (noteText) => {
    if (!noteText || !noteText.trim()) return;
    setState((prev) => ({
      ...prev,
      notes: [
        ...prev.notes,
        {
          id: `${Date.now()}-${prev.notes.length}`,
          text: noteText.trim(),
          createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ],
    }));
  };

  const addLocalTranscriptSegment = (text, sourceType = 'microphone_audio') => {
    const cleaned = (text || '').trim();
    if (!cleaned) return;
    const speaker = sourceType === 'microphone_audio' ? 'YOU' : 'INTERVIEWER';
    const timestamp = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setState((prev) => ({
      ...prev,
      transcriptSegments: [
        ...prev.transcriptSegments,
        {
          id: `local-${Date.now()}-${prev.transcriptSegments.length}`,
          speaker,
          source_type: sourceType,
          text: cleaned,
          timestamp,
          is_final: true,
        },
      ],
      latestTranscript: prev.latestTranscript ? `${prev.latestTranscript}\n[${sourceType}] ${cleaned}` : `[${sourceType}] ${cleaned}`,
    }));
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (wsRef.current) {
        try { wsRef.current.close(); } catch {}
        wsRef.current = null;
      }
    };
  }, []);

  return (
    <MeetingSessionContext.Provider value={{
      ...state,
      messages: state.transcriptSegments,
      updateMeetingState,
      resetMeetingState,
      startRecording,
      stopRecording,
      appendLiveTranscriptSegment,
      setTranscriptionComplete,
      setSummaryComplete,
      setIdle,
      connectSessionEvents,
      handleSessionEvent,
      addNote,
      addLocalTranscriptSegment
    }}>
      <MeetingTimerContext.Provider value={recordingElapsedTime}>
        {children}
      </MeetingTimerContext.Provider>
    </MeetingSessionContext.Provider>
  );
};

export { MeetingSessionContext };