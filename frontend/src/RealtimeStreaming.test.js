import React from 'react';
import { render, screen, act } from '@testing-library/react';
import '@testing-library/jest-dom';

import NiksCompanion from './components/NiksCompanion';
import { MeetingSessionProvider, useMeetingSession } from './context/MeetingSessionContext';
import { NiksProvider, useNiks } from './context/NiksContext';
import { CrossTabProvider } from './context/CrossTabContext';

jest.mock('./services/niksApi', () => ({
  niksApi: {
    checkHealth: jest.fn().mockResolvedValue(true),
  },
}));

function Harness() {
  const { handleSessionEvent } = useMeetingSession();
  const { updateNiksState } = useNiks();

  React.useEffect(() => {
    updateNiksState({ isActivated: true, isOpen: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          handleSessionEvent({
            type: 'question.candidate',
            payload: { text: 'What is FastAPI?' },
          });
          handleSessionEvent({
            type: 'context.preparing',
            payload: { text: 'What is FastAPI?' },
          });
          handleSessionEvent({
            type: 'assistant.answer.started',
            payload: { response_id: 'resp-1', question: 'What is FastAPI?' },
          });
          handleSessionEvent({
            type: 'assistant.answer.delta',
            payload: { response_id: 'resp-1', text: 'FastAPI is ' },
          });
          handleSessionEvent({
            type: 'assistant.answer.delta',
            payload: { response_id: 'resp-1', text: 'a Python web framework.' },
          });
          handleSessionEvent({
            type: 'assistant.answer.completed',
            payload: { response_id: 'resp-1', text: 'FastAPI is a Python web framework.' },
          });
        }}
      >
        Trigger Stream
      </button>
      <NiksCompanion />
    </div>
  );
}

test('renders streaming candidate, delta chunks, and completed response bubble', async () => {
  render(
    <MeetingSessionProvider>
      <NiksProvider>
        <CrossTabProvider>
          <Harness />
        </CrossTabProvider>
      </NiksProvider>
    </MeetingSessionProvider>
  );

  const btn = screen.getByRole('button', { name: /trigger stream/i });
  await act(async () => {
    btn.click();
  });

  const bubble = await screen.findByTestId('streaming-answer-resp-1');
  expect(bubble).toHaveTextContent('Answer completed');
  expect(bubble).toHaveTextContent('FastAPI is a Python web framework.');
});
