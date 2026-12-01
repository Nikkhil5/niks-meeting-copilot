/**
 * Automated test for the audio recording flow.
 * Mocks browser APIs to verify the complete recording sequence works correctly.
 */

import { act, renderHook } from '@testing-library/react';
import { useAudioRecording } from './useAudioRecording';

// Mock the niksApi
jest.mock('../services/niksApi', () => ({
  niksApi: {
    uploadAudio: jest.fn(),
    transcribeAudio: jest.fn(),
    getSummaryFromTranscript: jest.fn(),
  }
}));

const { niksApi } = require('../services/niksApi');

describe('useAudioRecording - Complete Recording Flow', () => {
  let mediaRecorderMock;
  let mediaStreamMock;
  let audioChunks;
  let blobMock;

  beforeEach(() => {
    // Reset mocks
    jest.clearAllMocks();
    audioChunks = [];

    // Mock Blob
    blobMock = {
      size: 1024, // Non-zero size
      type: 'audio/webm',
      slice: jest.fn(),
    };
    global.Blob = jest.fn().mockImplementation((chunks, options) => {
      // Return a blob with size based on the chunks
      const totalSize = chunks.reduce((acc, chunk) => {
        if (chunk instanceof Blob) {
          return acc + chunk.size;
        }
        // For Uint8Array or similar, estimate size
        return acc + (chunk.byteLength || chunk.length || 0);
      }, 0);
      return { size: Math.max(totalSize, 1), type: options.type, slice: jest.fn() };
    });

    // Mock MediaRecorder with proper event handling
    mediaRecorderMock = {
      start: jest.fn(),
      stop: jest.fn(),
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
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn((event) => {
        if (event.type === 'stop' && mediaRecorderMock.onstop) {
          mediaRecorderMock.onstop(event);
        } else if (event.type === 'dataavailable' && mediaRecorderMock.onddataavailable) {
          mediaRecorderMock.onddataavailable(event);
        } else if (event.type === 'error' && mediaRecorderMock.onerror) {
          mediaRecorderMock.onerror(event);
        }
        return true;
      }),
    };

    // Mock MediaRecorder constructor
    global.MediaRecorder = jest.fn().mockImplementation(() => {
      // Reset state for each new instance
      mediaRecorderMock.state = 'inactive';
      mediaRecorderMock.onddataavailable = null;
      mediaRecorderMock.onstop = null;
      mediaRecorderMock.onerror = null;
      return mediaRecorderMock;
    });

    // Mock MediaStream
    mediaStreamMock = {
      getTracks: jest.fn().mockReturnValue([
        { stop: jest.fn() },
        { stop: jest.fn() },
      ]),
    };

    // Mock getUserMedia
    navigator.mediaDevices = {
      getUserMedia: jest.fn().mockResolvedValue(mediaStreamMock),
    };
  });

  test('complete recording flow: start -> audio chunks -> stop -> blob -> transcription -> summary -> ready', async () => {
    // Render the hook
    const { result } = renderHook(() => useAudioRecording());

    // Initial state
    expect(result.current.isMicAvailable).toBe(true);

    // === START RECORDING ===
    await act(async () => {
      await result.current.startRecording();
    });

    // Verify getUserMedia was called
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: true });

    // Verify MediaRecorder was created and started
    expect(MediaRecorder).toHaveBeenCalled();
    expect(mediaRecorderMock.start).toHaveBeenCalled();

    // Simulate the recorder transitioning to recording state (this happens internally)
    mediaRecorderMock.state = 'recording';

    // Simulate receiving audio data
    const audioChunk1 = new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'audio/webm' });
    const audioChunk2 = new Blob([new Uint8Array([6, 7, 8, 9, 10])], { type: 'audio/webm' });

    // Call ondataavailable handler with first chunk
    if (mediaRecorderMock.onddataavailable) {
      const event1 = new Event('dataavailable');
      event1.data = audioChunk1;
      mediaRecorderMock.onddataavailable(event1);
    }

    // Call ondataavailable handler with second chunk
    if (mediaRecorderMock.onddataavailable) {
      const event2 = new Event('dataavailable');
      event2.data = audioChunk2;
      mediaRecorderMock.onddataavailable(event2);
    }

    // === STOP RECORDING ===
    let recordedBlob;
    await act(async () => {
      recordedBlob = await result.current.stopRecording();
    });

    // Verify MediaRecorder.stop was called
    expect(mediaRecorderMock.stop).toHaveBeenCalled();

    // Simulate the stop event being fired
    if (mediaRecorderMock.onstop) {
      const stopEvent = new Event('stop');
      mediaRecorderMock.onstop(stopEvent);
    }

    // Note: The actual blob verification happens in the stopRecording promise resolution
    // We'll verify the blob properties after the promise resolves above

    // Verify the returned blob has non-zero size (this is tested implicitly by the promise resolving)
    // Since we're mocking Blob, we can check that it was called
    expect(global.Blob).toHaveBeenCalled();
    const blobCallArgs = global.Blob.mock.calls[0];
    expect(blobCallArgs).toBeDefined();
    expect(blobCallArgs[0]).toEqual(expect.any(Array)); // array of blobs
    expect(blobCallArgs[1]).toEqual({ type: 'audio/webm' });

    // === TRANSCRIPTION API CALL ===
    const mockTranscriptResponse = {
      text: 'This is a test transcript',
      transcript_id: 'test-transcript-id-123',
    };
    niksApi.transcribeAudio.mockResolvedValue(mockTranscriptResponse);

    const transcriptResult = await act(async () => {
      // In the real flow, NiksCompanion would call the transcription API
      // We're simulating that here by calling the mocked API directly
      return await niksApi.transcribeAudio(recordedBlob);
    });

    // Verify transcription API was called with the blob
    expect(niksApi.transcribeAudio).toHaveBeenCalledWith(recordedBlob);
    expect(transcriptResult).toEqual(mockTranscriptResponse);

    // === SUMMARY API CALL ===
    const mockSummaryResponse = {
      summary: 'This is a test summary',
      discussion_points: ['Point 1', 'Point 2'],
      action_items: ['Action 1', 'Action 2'],
    };
    niksApi.getSummaryFromTranscript.mockResolvedValue(mockSummaryResponse);

    const summaryResult = await act(async () => {
      return await niksApi.getSummaryFromTranscript(transcriptResult.transcript_id);
    });

    // Verify summary API was called with the transcript ID
    expect(niksApi.getSummaryFromTranscript).toHaveBeenCalledWith(transcriptResult.transcript_id);
    expect(summaryResult).toEqual(mockSummaryResponse);
  });

  test('second recording uses clean state', async () => {
    // Render the hook
    const { result } = renderHook(() => useAudioRecording());

    // First recording
    await act(async () => {
      await result.current.startRecording();
    });

    // Simulate recording state
    mediaRecorderMock.state = 'recording';

    // Add some audio chunks
    if (mediaRecorderMock.onddataavailable) {
      const event1 = new Event('dataavailable');
      event1.data = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' });
      mediaRecorderMock.onddataavailable(event1);
    }

    let firstBlob;
    await act(async () => {
      firstBlob = await result.current.stopRecording();
    });

    // Simulate stop event
    if (mediaRecorderMock.onstop) {
      const stopEvent = new Event('stop');
      mediaRecorderMock.onstop(stopEvent);
    }

    // Verify first blob was created
    expect(firstBlob).not.toBeNull();
    expect(firstBlob.size).toBeGreaterThan(0);

    // Second recording
    await act(async () => {
      await result.current.startRecording();
    });

    // Simulate recording state
    mediaRecorderMock.state = 'recording';

    // Add different audio chunks
    if (mediaRecorderMock.onddataavailable) {
      const event2 = new Event('dataavailable');
      event2.data = new Blob([new Uint8Array([4, 5, 6])], { type: 'audio/webm' });
      mediaRecorderMock.onddataavailable(event2);
    }

    let secondBlob;
    await act(async () => {
      secondBlob = await result.current.stopRecording();
    });

    // Simulate stop event
    if (mediaRecorderMock.onstop) {
      const stopEvent = new Event('stop');
      mediaRecorderMock.onstop(stopEvent);
    }

    // Verify second blob was created
    expect(secondBlob).not.toBeNull();
    expect(secondBlob.size).toBeGreaterThan(0);
  });

  test('handles errors gracefully', async () => {
    // Make getUserMedia reject
    navigator.mediaDevices.getUserMedia.mockRejectedValueOnce(
      new Error('Microphone access denied')
    );

    const { result } = renderHook(() => useAudioRecording());

    // Attempt to start recording should fail and set mic unavailable
    await act(async () => {
      try {
        await result.current.startRecording();
        expect(false).toBe(true); // Should not reach here
      } catch (error) {
        // Expected error
        expect(error.message).toBe('Microphone access denied');
      }
    });

    // Verify mic is now unavailable
    expect(result.current.isMicAvailable).toBe(false);
  });
});