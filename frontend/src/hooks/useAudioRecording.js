import { useState, useEffect, useRef } from 'react';
import { niksApi } from '../services/niksApi';

// Audio recording hook for capturing microphone input
export const useAudioRecording = () => {
  const [mediaRecorder, setMediaRecorder] = useState(null);
  const [isMicAvailable, setIsMicAvailable] = useState(true);
  const audioChunksRef = useRef([]);

  // Start microphone recording
  const startRecording = async () => {
    try {
      setIsMicAvailable(true);
      console.log('[AUDIO] startRecording called');

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      console.log('[AUDIO] Media stream obtained:', stream);

      const recorder = new MediaRecorder(stream);
      setMediaRecorder(recorder);
        audioChunksRef.current = [];
      console.log('[AUDIO] MediaRecorder created:', recorder);

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
          console.log('[AUDIO] Data available, chunk size:', event.data.size, 'total chunks:', audioChunksRef.current.length);
        }
      };

      recorder.onerror = (event) => {
        console.error('MediaRecorder error:', event.error);
        // Stop all tracks
        stream.getTracks().forEach(track => track.stop());
        // Update UI to show error
        setIsMicAvailable(false);
        // Throw an error to be caught by the calling function
        throw new Error(`MediaRecorder error: ${event.error.message || event.error.name || 'Unknown error'}`);
      };

      console.log('[AUDIO] Starting MediaRecorder');
      recorder.start();
      console.log('[AUDIO] MediaRecorder started, state:', recorder.state);

      // Verify that the recorder actually started
      // We don't throw an error here to prevent false positives that break recording flow
      // if there's a brief delay in state update
      if (recorder.state !== 'recording') {
        console.warn(`MediaRecorder state is not 'recording' immediately after start(): ${recorder.state}`);
      } else {
        console.log('[AUDIO] MediaRecorder correctly reporting recording state');
      }

    } catch (err) {
      console.error('Microphone access error:', err);
      setIsMicAvailable(false);
      throw err;
    }
  };

  // Stop microphone recording
  const stopRecording = () => {
    console.log('[AUDIO] stopRecording called, mediaRecorder:', mediaRecorder, 'state:', mediaRecorder ? mediaRecorder.state : 'null');
    return new Promise((resolve, reject) => {
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        console.log('[AUDIO] Stopping mediaRecorder');
        // Set up handlers to resolve the promise when recording stops
        const handleStop = () => {
          // Create blob from recorded chunks
          const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
          console.log('[AUDIO] Created blob from', audioChunksRef.current.length, 'chunks, size:', blob.size, 'bytes');
          // Clear the ref for next recording
          audioChunksRef.current = [];
          resolve(blob);
        };

        const handleError = (event) => {
          console.error('MediaRecorder error on stop:', event.error);
          reject(new Error(`MediaRecorder error: ${event.error.message || event.error.name || 'Unknown error'}`));
        };

        // Add one-time listeners for stop and error events
        mediaRecorder.addEventListener('stop', handleStop, { once: true });
        mediaRecorder.addEventListener('error', handleError, { once: true });

        // Actually stop the recording
        mediaRecorder.stop();
        setMediaRecorder(null);
        console.log('[AUDIO] MediaRecorder stop() called');
      } else {
        console.log('[AUDIO] Not recording, resolving with null blob');
        // Not recording, resolve with null blob
        resolve(null);
      }
    });
  };

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
      }
    };
  }, [mediaRecorder]);

  return {
    startRecording,
    stopRecording,
    isMicAvailable
  };
};
