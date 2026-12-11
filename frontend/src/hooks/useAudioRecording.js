import { useState, useEffect, useRef, useCallback } from 'react';

// Audio recording hook for capturing microphone input + real-time RMS audio level
export const useAudioRecording = () => {
  const [mediaRecorder, setMediaRecorder] = useState(null);
  const [isMicAvailable, setIsMicAvailable] = useState(true);
  const [audioLevel, setAudioLevel] = useState(0);
  const audioChunksRef = useRef([]);
  const audioCtxRef = useRef(null);
  const analyserRef = useRef(null);
  const sourceRef = useRef(null);
  const rafRef = useRef(null);
  const streamRef = useRef(null);

  const stopAnalyser = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (sourceRef.current) {
      try { sourceRef.current.disconnect(); } catch {}
      sourceRef.current = null;
    }
    if (analyserRef.current) {
      try { analyserRef.current.disconnect(); } catch {}
      analyserRef.current = null;
    }
    if (audioCtxRef.current) {
      try { audioCtxRef.current.close(); } catch {}
      audioCtxRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const startAnalyser = useCallback((stream) => {
    stopAnalyser();
    const AudioCtx =
      typeof window !== 'undefined'
        ? window.AudioContext || window.webkitAudioContext
        : null;
    if (!AudioCtx || !stream) return;

    try {
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      audioCtxRef.current = ctx;
      sourceRef.current = source;
      analyserRef.current = analyser;

      const dataArray = new Float32Array(analyser.fftSize);
      const sampleLoop = () => {
        if (!analyserRef.current) return;
        if (typeof analyserRef.current.getFloatTimeDomainData === 'function') {
          analyserRef.current.getFloatTimeDomainData(dataArray);
          let sumSq = 0;
          for (let i = 0; i < dataArray.length; i += 1) {
            sumSq += dataArray[i] * dataArray[i];
          }
          const rms = Math.sqrt(sumSq / dataArray.length);
          const normalized = Math.min(1, rms * 3.2);
          setAudioLevel(normalized);
        }
        rafRef.current = requestAnimationFrame(sampleLoop);
      };
      rafRef.current = requestAnimationFrame(sampleLoop);
    } catch {
      // Gracefully degrade when Web Audio API is unavailable
    }
  }, [stopAnalyser]);

  // Start microphone recording (pass { skipRecorder: true } when streaming live via LiveKit)
  const startRecording = async (options = {}) => {
    const { skipRecorder = false } = options || {};
    try {
      setIsMicAvailable(true);
      console.log('[AUDIO] startRecording called');

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;
      console.log('[AUDIO] Media stream obtained:', stream);

      startAnalyser(stream);

      if (skipRecorder) {
        setMediaRecorder(null);
        return stream;
      }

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

      return stream;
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
        stopAnalyser();
        mediaRecorder.stop();
        setMediaRecorder(null);
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        console.log('[AUDIO] MediaRecorder stop() called');
      } else {
        stopAnalyser();
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        console.log('[AUDIO] Not recording, resolving with null blob');
        // Not recording, resolve with null blob
        resolve(null);
      }
    });
  };

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopAnalyser();
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
      }
    };
  }, [mediaRecorder, stopAnalyser]);

  return {
    startRecording,
    stopRecording,
    isMicAvailable,
    audioLevel
  };
};
