import React, { createContext, useContext, useState, useRef, useEffect } from 'react';

const MeetingSessionContext = createContext();

export const useMeetingSession = () => {
  const context = useContext(MeetingSessionContext);
  if (!context) {
    throw new Error('useMeetingSession must be used within a MeetingSessionProvider');
  }
  return context;
};

export const MeetingSessionProvider = ({ children }) => {
  const [state, setState] = useState({
    sessionId: Math.random().toString(36).substr(2, 9),
    isMeetingActive: false,
    isRecording: false,
    isTranscribing: false,
    isGeneratingSummary: false,
    recordingStartTime: null,
    recordingElapsedTime: 0,
    latestTranscript: '',
    transcriptId: '',
    summary: '',
    discussionPoints: [],
    actionItems: [],
    niksStatus: 'OFFLINE' // OFFLINE, ONLINE/IDLE, RECORDING, TRANSCRIBING, GENERATING_SUMMARY, READY, ERROR
  });

  // Use ref for timer interval to avoid stale closure issues
  const timerRef = useRef(null);
  const recordingStartTimeRef = useRef(null);
  const isRecordingRef = useRef(false);

  const updateMeetingState = (updates) => {
    console.log('[STATE] updateMeetingState called with:', updates, 'current state:', state);
    const newState = { ...state, ...updates };
    console.log('[STATE] New state:', newState);
    setState(newState);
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
      isMeetingActive: false,
      isRecording: false,
      isTranscribing: false,
      isGeneratingSummary: false,
      recordingStartTime: null,
      recordingElapsedTime: 0,
      latestTranscript: '',
      transcriptId: '',
      summary: '',
      discussionPoints: [],
      actionItems: [],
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
      // Check if we're still recording (using ref for start time and isRecording)
      if (isRecordingRef.current && recordingStartTimeRef.current !== null) {
        const elapsed = Date.now() - recordingStartTimeRef.current;
        console.log('[TIMER] Interval fired, recordingStartTimeRef:', recordingStartTimeRef.current, 'isRecordingRef:', isRecordingRef.current, 'elapsed:', elapsed);
        console.log('[TIMER] About to updateMeetingState with recordingElapsedTime:', elapsed);
        try {
          updateMeetingState({
            recordingElapsedTime: elapsed
          });
          console.log('[TIMER] Finished updateMeetingState call');
        } catch (updateError) {
          console.error('[TIMER] Error in updateMeetingState:', updateError);
        }
      } else {
        console.log('[TIMER] Interval fired but conditions not met: isRecordingRef:', isRecordingRef.current, 'recordingStartTimeRef:', recordingStartTimeRef.current);
        // Additional debugging: log the actual values
        console.log('[TIMER] Debug values - isRecordingRef.current:', isRecordingRef.current, 'recordingStartTimeRef.current:', recordingStartTimeRef.current);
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

  // Mark transcription as complete
  const setTranscriptionComplete = (transcriptData) => {
    updateMeetingState({
      isTranscribing: false,
      isGeneratingSummary: true,
      latestTranscript: transcriptData.text,
      transcriptId: transcriptData.transcript_id,
      niksStatus: 'GENERATING_SUMMARY'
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
    updateMeetingState({
      isMeetingActive: false,
      recordingStartTime: null,
      recordingElapsedTime: 0,
      niksStatus: 'ONLINE'
    });
  };

  return (
    <MeetingSessionContext.Provider value={{
      ...state,
      updateMeetingState,
      resetMeetingState,
      startRecording,
      stopRecording,
      setTranscriptionComplete,
      setSummaryComplete,
      setIdle
    }}>
      {children}
    </MeetingSessionContext.Provider>
  );
};

export { MeetingSessionContext };