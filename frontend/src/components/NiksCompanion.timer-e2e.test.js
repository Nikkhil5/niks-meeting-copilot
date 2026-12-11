/**
 * End-to-end test for NiksCompanion recording timer.
 * Tests the actual user flow: click Launch NIKS → open HUD → click Start Recording → timer increments → click Stop Recording
 */

import React from 'react';
import { render, screen, act, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';

import App from '../App';
import { MeetingSessionProvider } from '../context/MeetingSessionContext';
import { NiksProvider } from '../context/NiksContext';
import { CrossTabProvider } from '../context/CrossTabContext';

// Mock the niksApi
jest.mock('../services/niksApi', () => ({
  niksApi: {
    uploadAudio: jest.fn().mockResolvedValue({ success: true }),
    transcribeAudio: jest.fn().mockResolvedValue({ text: 'test transcript', transcript_id: 'test123' }),
    getSummaryFromTranscript: jest.fn().mockResolvedValue({
      summary: 'test summary',
      discussion_points: ['Point 1'],
      action_items: ['Action 1']
    }),
    checkHealth: jest.fn().mockResolvedValue(true), // Mock backend as healthy
  }
}));

const { niksApi } = require('../services/niksApi');

describe('NiksCompanion - Recording Timer E2E Test', () => {
  let mediaRecorderMock;
  let mediaStreamMock;
  let audioChunks;
  let blobMock;

  beforeEach(() => {
    jest.clearAllMocks();
    audioChunks = [];

    // Mock Blob
    blobMock = {
      size: 1024,
      type: 'audio/webm',
      slice: jest.fn(),
    };
    global.Blob = jest.fn().mockImplementation(() => blobMock);

    // Mock MediaStream
    mediaStreamMock = {
      getTracks: jest.fn().mockReturnValue([{ stop: jest.fn() }]),
    };

    // Mock MediaRecorder with proper state transitions for testing
    mediaRecorderMock = {
      start: jest.fn(function() {
        this.state = 'recording';
      }),
      stop: jest.fn(function() {
        this.state = 'inactive';
      }),
      state: 'inactive',
      onddataavailable: null,
      onstop: null,
      onerror: null,
      addEventListener: jest.fn((event, callback) => {
        if (event === 'stop') {
          mediaRecorderMock.onstop = callback;
        } else if (event === 'error') {
          mediaRecorderMock.onerror = callback;
        } else if (event === 'dataavailable') {
          mediaRecorderMock.onddataavailable = callback;
        }
      }),
      // Simulate the actual MediaRecorder behavior with async event triggering
      dispatchEvent: jest.fn((event) => {
        if (event.type === 'stop' && mediaRecorderMock.onstop) {
          // Mark that stop was called, but don't trigger events yet
          // Events will be triggered asynchronously to simulate real MediaRecorder behavior
          mediaRecorderMock._stopCalled = true;
          return true;
        } else if (event.type === 'dataavailable' && mediaRecorderMock.onddataavailable) {
          mediaRecorderMock.onddataavailable(event);
          return true;
        } else if (event.type === 'error' && mediaRecorderMock.onerror) {
          mediaRecorderMock.onerror(event);
          return true;
        }
        return false;
      }),
    };

    // Mock MediaRecorder constructor
    global.MediaRecorder = jest.fn().mockImplementation(() => {
      // Reset for each instance
      mediaRecorderMock.state = 'inactive';
      mediaRecorderMock._stopCalled = false;
      mediaRecorderMock.onddataavailable = null;
      mediaRecorderMock.onstop = null;
      mediaRecorderMock.onerror = null;
      audioChunks = []; // Reset chunks for each new recorder
      return mediaRecorderMock;
    });

    // Mock getUserMedia
    navigator.mediaDevices = {
      getUserMedia: jest.fn().mockResolvedValue(mediaStreamMock),
    };
  });

  // Helper to flush MediaRecorder events
  const flushMediaRecorderEvents = async () => {
    if (mediaRecorderMock._stopCalled) {
      // Simulate the final dataavailable event with some audio data
      if (mediaRecorderMock.onddataavailable) {
        const fakeBlob = new Blob(['fake audio data'], { type: 'audio/webm' });
        mediaRecorderMock.onddataavailable({ data: fakeBlob });
      }

      // Simulate the onstop event
      if (mediaRecorderMock.onstop) {
        mediaRecorderMock.onstop();
      }

      mediaRecorderMock.state = 'inactive';
      mediaRecorderMock._stopCalled = false;
    }
  };

  test('recording timer updates UI from 00:00 → 00:01 → 00:03 when user follows full flow', async () => {
    // Use fake timers for precise time control
    jest.useFakeTimers();

    // Render the full app with all providers
    render(
      <MeetingSessionProvider>
        <NiksProvider>
          <CrossTabProvider>
            <App />
          </CrossTabProvider>
        </NiksProvider>
      </MeetingSessionProvider>
    );

    // Initially, should see the Launch NIKS button (app starts in initializing state, then goes to idle)
    // Wait for the initializing spinner to disappear and the Launch NIKS button to appear
    const launchButton = await screen.findByRole('button', { name: /launch niks/i });
    expect(launchButton).toBeInTheDocument();

    // Click Launch NIKS to activate the companion
    act(() => {
      fireEvent.click(launchButton);
    });

    // Wait for the avatar to appear (indicating NIKS is activated)
    // The avatar is an img element - find it by role since it may not have an accessible name
    const avatar = await screen.findByRole('img');
    expect(avatar).toBeInTheDocument();

    // Click the avatar to open the HUD
    act(() => {
      fireEvent.click(avatar);
    });

    // Wait for the HUD to open and backend to be recognized as healthy
    // Look for any indication that we're online (footer shows "Core online" when isMeetingActive is true)
    await waitFor(() => {
      const footerText = screen.getByText(/core online/i);
      expect(footerText).toBeInTheDocument();
    }, { timeout: 5000 });

    // Initially, timer should NOT be visible (not recording yet)
    expect(screen.queryByText(/recording:/i)).not.toBeInTheDocument();

    // Find and click the Start Recording button
    const startButton = screen.getByRole('button', { name: /start recording/i });
    expect(startButton).toBeInTheDocument();

    act(() => {
      fireEvent.click(startButton);
    });

    // Wait for recording to start (Stop button should appear)
    const stopButton = await waitFor(() => screen.getByRole('button', { name: /stop recording/i }), { timeout: 5000 });
    expect(stopButton).toBeInTheDocument();
    expect(screen.queryByText(/start recording/i)).not.toBeInTheDocument();

    // Timer should now be visible and showing 00:00
    expect(screen.getByText(/recording:/i)).toBeInTheDocument();
    const timerValue = screen.getByText(/recording:/i).parentElement.querySelector('.niks-timer__value');
    expect(timerValue).toHaveTextContent('00:00');

    // Verify MediaRecorder was started
    expect(MediaRecorder).toHaveBeenCalled();
    expect(mediaRecorderMock.start).toHaveBeenCalled();

    // Advance time by 1 second (1000ms)
    act(() => {
      jest.advanceTimersByTime(1000);
    });

    // Timer should now show 00:01
    expect(timerValue).toHaveTextContent('00:01');

    // Advance time by another 2 seconds (total 3 seconds)
    act(() => {
      jest.advanceTimersByTime(2000);
    });

    // Timer should now show 00:03
    expect(timerValue).toHaveTextContent('00:03');

    // Click Stop Recording - switch back to real timers so async state updates & waitFor resolve
    jest.useRealTimers();
    await act(async () => {
      fireEvent.click(stopButton);
      if (mediaRecorderMock.ondataavailable) {
        const fakeBlob = new Blob(['fake audio data'], { type: 'audio/webm' });
        mediaRecorderMock.ondataavailable({ data: fakeBlob });
      }
      if (mediaRecorderMock.onstop) {
        mediaRecorderMock.onstop(new Event('stop'));
      }
      mediaRecorderMock.state = 'inactive';
    });

    // Should show Start Recording button again
    await waitFor(() => {
      return screen.getByRole('button', { name: /start recording/i });
    }, { timeout: 5000 });
    expect(screen.queryByText(/stop recording/i)).not.toBeInTheDocument();

    // Timer should no longer be visible (isRecording should be false)
    expect(screen.queryByText(/recording:/i)).not.toBeInTheDocument();

    // Verify MediaRecorder was stopped
    expect(mediaRecorderMock.stop).toHaveBeenCalled();
  });
});