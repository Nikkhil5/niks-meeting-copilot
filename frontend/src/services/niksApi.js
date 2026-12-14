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
  }
};

export default niksApi;