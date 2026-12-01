import { useMeetingSession } from '../context/MeetingSessionContext';
import { useNiks } from '../context/NiksContext';
import { useCrossTab } from '../context/CrossTabContext';

// Base API URL
const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:8000';

export const niksApi = {
  // Check backend health
  checkHealth: async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/health`);
      return response.ok;
    } catch (error) {
      console.error('Health check failed:', error);
      return false;
    }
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

    const response = await fetch(`${API_BASE_URL}/api/documents/upload`, {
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

    const response = await fetch(`${API_BASE_URL}/api/documents/process`, {
      method: 'POST',
      body: formData
    });

    if (!response.ok) {
      throw new Error('Failed to process document');
    }

    return response.json();
  },

  // Get document processing progress
  getDocumentProgress: async (taskId) => {
    const response = await fetch(`${API_BASE_URL}/api/documents/progress/${taskId}`);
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

  // Start meeting (placeholder for future WebSocket implementation)
  startMeeting: async () => {
    // For now, we'll simulate by updating local state
    // In future, this would connect to WebSocket
    return { success: true };
  },

  // Stop meeting (placeholder for future WebSocket implementation)
  stopMeeting: async () => {
    // For now, we'll simulate by updating local state
    // In future, this would disconnect from WebSocket
    return { success: true };
  }
};

// Custom hooks for easy API access in components
export const useNiksApi = () => {
  const meetingSession = useMeetingSession();
  const niks = useNiks();
  const crossTab = useCrossTab();

  return {
    ...niksApi,
    // Add any context-specific API methods here
  };
};

export default niksApi;