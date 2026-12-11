import { useMeetingSession } from '../context/MeetingSessionContext';
import { useNiks } from '../context/NiksContext';
import { useCrossTab } from '../context/CrossTabContext';

// Base API URL
const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:8000';

export const niksApi = {
  // Check backend health (boolean for legacy callers)
  checkHealth: async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/health`);
      return response.ok;
    } catch (error) {
      console.error('Health check failed:', error);
      return false;
    }
  },

  // Detailed health check returning per-service states
  getHealthDetails: async () => {
    const response = await fetch(`${API_BASE_URL}/health`);
    if (!response.ok) throw new Error('Health check failed');
    return response.json();
  },

  // Get active meeting session if one exists
  getActiveSession: async () => {
    const response = await fetch(`${API_BASE_URL}/api/v1/sessions/active`);
    if (!response.ok) return { active_session: null };
    return response.json();
  },

  // Get persisted transcript segments for a session
  getSessionTranscripts: async (sessionId) => {
    const response = await fetch(`${API_BASE_URL}/api/v1/sessions/${sessionId}/transcripts`);
    if (!response.ok) return { segments: [] };
    return response.json();
  },

  // Upload audio file
  uploadAudio: async (file) => {
    const formData = new FormData();
    formData.append('file', file);

    const response = await fetch(`${API_BASE_URL}/api/transcription/upload`, {
      method: 'POST',
      body: formData
    });

    if (!response.ok) {
      throw new Error('Failed to upload audio');
    }

    return response.json();
  },

  // Transcribe audio file
  transcribeAudio: async (file, options = {}) => {
    const formData = new FormData();
    formData.append('file', file);

    // Add options as form data
    Object.keys(options).forEach(key => {
      formData.append(key, options[key]);
    });

    const response = await fetch(`${API_BASE_URL}/api/transcription/transcribe`, {
      method: 'POST',
      body: formData
    });

    if (!response.ok) {
      throw new Error('Failed to transcribe audio');
    }

    return response.json();
  },

  // Upload document
  uploadDocument: async (file) => {
    const formData = new FormData();
    formData.append('file', file);

    const response = await fetch(`${API_BASE_URL}/api/v1/documents/upload`, {
      method: 'POST',
      body: formData
    });

    if (!response.ok) {
      throw new Error('Failed to upload document');
    }

    return response.json();
  },

  // Process document (upload + process)
  processDocument: async (file, documentId = null) => {
    const formData = new FormData();
    formData.append('file', file);
    if (documentId) {
      formData.append('document_id', documentId);
    }

    const response = await fetch(`${API_BASE_URL}/api/v1/documents/process`, {
      method: 'POST',
      body: formData
    });

    if (!response.ok) {
      throw new Error('Failed to process document');
    }

    return response.json();
  },

  // List uploaded documents
  listDocuments: async () => {
    const response = await fetch(`${API_BASE_URL}/api/v1/documents/`);
    if (!response.ok) {
      throw new Error('Failed to list documents');
    }
    return response.json();
  },

  // Get document processing progress
  getDocumentProgress: async (taskId) => {
    const response = await fetch(`${API_BASE_URL}/api/v1/documents/progress/${taskId}`);
    if (!response.ok) {
      throw new Error('Failed to get document processing progress');
    }
    return response.json();
  },

  // Ask question (Q&A)
  askQuestion: async (question, context = {}) => {
    const response = await fetch(`${API_BASE_URL}/api/qa/ask-question`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        question,
        ...context
      })
    });

    if (!response.ok) {
      throw new Error('Failed to get answer');
    }

    return response.json();
  },

  // Get meeting summary from transcript
  getSummaryFromTranscript: async (transcriptId) => {
    const response = await fetch(`${API_BASE_URL}/api/summary/generate-from-transcript/${transcriptId}`, {
      method: 'POST'
    });

    if (!response.ok) {
      throw new Error('Failed to generate meeting summary');
    }

    return response.json();
  },

  // Get meeting summary from text
  getSummaryFromText: async (transcriptText) => {
    const response = await fetch(`${API_BASE_URL}/api/summary/generate-from-text`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        transcript_text: transcriptText
      })
    });

    if (!response.ok) {
      throw new Error('Failed to generate meeting summary from text');
    }

    return response.json();
  },

  // Process transcript for Q&A
  processTranscriptForQA: async (transcriptId, options = {}) => {
    const response = await fetch(`${API_BASE_URL}/api/qa/process-transcript/${transcriptId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(options)
    });

    if (!response.ok) {
      throw new Error('Failed to process transcript for Q&A');
    }

    return response.json();
  },

  // Create backend v1 meeting session
  createSession: async (title = 'Live Meeting Session', options = {}) => {
    const response = await fetch(`${API_BASE_URL}/api/v1/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        tab_audio_enabled: options.tabAudioEnabled ?? true,
        mic_audio_enabled: options.micAudioEnabled ?? false
      })
    });
    if (!response.ok) throw new Error('Failed to create meeting session');
    return response.json();
  },

  // Pause backend v1 meeting session
  pauseSession: async (sessionId) => {
    const response = await fetch(`${API_BASE_URL}/api/v1/sessions/${sessionId}/pause`, {
      method: 'POST'
    });
    if (!response.ok) throw new Error('Failed to pause meeting session');
    return response.json();
  },

  // Resume backend v1 meeting session
  resumeSession: async (sessionId) => {
    const response = await fetch(`${API_BASE_URL}/api/v1/sessions/${sessionId}/resume`, {
      method: 'POST'
    });
    if (!response.ok) throw new Error('Failed to resume meeting session');
    return response.json();
  },

  // End backend v1 meeting session
  endSession: async (sessionId) => {
    const response = await fetch(`${API_BASE_URL}/api/v1/sessions/${sessionId}/end`, {
      method: 'POST'
    });
    if (!response.ok) throw new Error('Failed to end meeting session');
    return response.json();
  },

  // Get LiveKit room token for v1 session
  getLiveKitToken: async (sessionId, sourceType = 'observer', sessionToken = null) => {
    const headers = { 'Content-Type': 'application/json' };
    if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
    const response = await fetch(`${API_BASE_URL}/api/v1/livekit/token`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ session_id: sessionId, source_type: sourceType })
    });
    if (!response.ok) throw new Error('Failed to get LiveKit token');
    return response.json();
  },

  // Issue one-time pairing code for Chrome extension
  createPairingCode: async (sessionId, sessionToken = null) => {
    const headers = {};
    if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
    const response = await fetch(`${API_BASE_URL}/api/v1/sessions/${sessionId}/pairing-code`, {
      method: 'POST',
      headers
    });
    if (!response.ok) throw new Error('Failed to issue pairing code');
    return response.json();
  },

  // Meeting-aware Q&A (v1)
  askMeetingQuestion: async (sessionId, question, maxContextChunks = 5) => {
    const response = await fetch(`${API_BASE_URL}/api/v1/qa/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        question,
        max_context_chunks: maxContextChunks,
        include_meeting_context: true
      })
    });
    if (!response.ok) throw new Error('Failed to get meeting-aware answer');
    return response.json();
  },

  // Save note to session
  saveSessionNote: async (sessionId, { question = '', content }, sessionToken = null) => {
    const headers = { 'Content-Type': 'application/json' };
    if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
    const response = await fetch(`${API_BASE_URL}/api/v1/sessions/${sessionId}/notes`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ question, content })
    });
    if (!response.ok) throw new Error('Failed to save note');
    return response.json();
  },

  // Start meeting
  startMeeting: async (title = 'Live Meeting Session') => {
    return niksApi.createSession(title);
  },

  // Stop meeting
  stopMeeting: async (sessionId) => {
    if (sessionId) return niksApi.endSession(sessionId);
    return { success: true };
  }
};

// Custom hooks for easy API access in components
export const useNiksApi = () => {
  useMeetingSession();
  useNiks();
  useCrossTab();

  return {
    ...niksApi,
  };
};

export default niksApi;