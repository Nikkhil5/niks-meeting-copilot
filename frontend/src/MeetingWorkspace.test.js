import React from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

import App from './App';
import MeetingWorkspace from './components/workspace/MeetingWorkspace';
import { MeetingSessionProvider, useMeetingSession } from './context/MeetingSessionContext';
import { NiksProvider } from './context/NiksContext';
import { CrossTabProvider } from './context/CrossTabContext';

jest.mock('./services/niksApi', () => ({
  niksApi: {
    checkHealth: jest.fn().mockResolvedValue(true),
    getHealthDetails: jest.fn().mockResolvedValue({
      status: 'healthy',
      services: {
        llm_gateway: { state: 'ready', model: 'gemini-3.5-flash-lite' },
        livekit: { state: 'configured' },
        sarvam: { state: 'configured' },
      },
    }),
    getActiveSession: jest.fn().mockResolvedValue({ active_session: null }),
    listDocuments: jest.fn().mockResolvedValue({ documents: [{ document_id: 'd1', filename: 'resume.pdf' }] }),
    askMeetingQuestion: jest.fn().mockResolvedValue({ answer: 'RAG answer' }),
  },
}));

test('Launch NIKS opens Dashboard and Start live session opens 3-column Meeting Workspace', async () => {
  render(
    <MeetingSessionProvider>
      <NiksProvider>
        <CrossTabProvider>
          <App />
        </CrossTabProvider>
      </NiksProvider>
    </MeetingSessionProvider>
  );

  const launchBtn = await screen.findByRole('button', { name: /launch niks/i });
  fireEvent.click(launchBtn);

  const startSessionBtn = await screen.findByRole('button', { name: /start live session/i });
  fireEvent.click(startSessionBtn);

  const workspace = await screen.findByTestId('niks-meeting-workspace');
  expect(workspace).toBeInTheDocument();
  expect(screen.getByTestId('conversation-timeline')).toBeInTheDocument();
  expect(screen.getByTestId('ai-answers-panel')).toBeInTheDocument();
});

function LiveEventHarness() {
  const { handleSessionEvent } = useMeetingSession();
  return (
    <>
      <button
        type="button"
        onClick={() => {
          handleSessionEvent({ type: 'audio.frames_received', payload: { frames: 12 } });
          handleSessionEvent({ type: 'sarvam.status', payload: { status: 'connected' } });
          handleSessionEvent({
            type: 'transcription.final',
            payload: { event_id: 'e1', source_type: 'tab_audio', text: 'How did you design your RAG pipeline?' },
          });
          handleSessionEvent({
            type: 'question.detected',
            payload: { text: 'How did you design your RAG pipeline?' },
          });
          handleSessionEvent({
            type: 'assistant.answer.started',
            payload: { response_id: 'r1', question: 'How did you design your RAG pipeline?' },
          });
          handleSessionEvent({
            type: 'assistant.answer.delta',
            payload: { response_id: 'r1', text: 'I used ChromaDB with Sentence Transformers.' },
          });
          handleSessionEvent({
            type: 'assistant.answer.completed',
            payload: { response_id: 'r1', text: 'I used ChromaDB with Sentence Transformers.' },
          });
        }}
      >
        Simulate Live Events
      </button>
      <MeetingWorkspace />
    </>
  );
}

test('MeetingWorkspace renders live conversation timeline and streaming AI answer', async () => {
  render(
    <MeetingSessionProvider>
      <NiksProvider>
        <CrossTabProvider>
          <LiveEventHarness />
        </CrossTabProvider>
      </NiksProvider>
    </MeetingSessionProvider>
  );

  await act(async () => {
    screen.getByRole('button', { name: /simulate live events/i }).click();
  });

  await waitFor(() => {
    expect(screen.getByTestId('conversation-timeline')).toHaveTextContent('How did you design your RAG pipeline?');
    expect(screen.getByTestId('workspace-answer-r1')).toHaveTextContent('I used ChromaDB with Sentence Transformers.');
  });
});
