import React, { useState, useCallback, useEffect, useRef } from 'react';
import { niksApi as api } from '../services/niksApi';

export default function HomeUpload({ onLaunch }) {
  const [status, setStatus] = useState('idle'); // idle, file_selected, uploading, processing, completed, error
  const [file, setFile] = useState(null);
  const [, setTaskId] = useState(null);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const pollRef = useRef(null);
  const heroCanvasRef = useRef(null);

  useEffect(() => {
    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, []);

  // Animated 64-bar hero canvas waveform matching template
  useEffect(() => {
    const cv = heroCanvasRef.current;
    if (!cv) return undefined;
    const ctx = cv.getContext?.('2d');
    if (!ctx) return undefined;

    const n = 64;
    const gap = 5;
    const vals = new Array(n).fill(0);
    let t = 0;
    let rafId = null;

    const fit = () => {
      const r = cv.getBoundingClientRect();
      const d = window.devicePixelRatio || 1;
      cv.width = Math.max(1, r.width * d);
      cv.height = Math.max(1, r.height * d);
      ctx.setTransform(d, 0, 0, d, 0, 0);
    };
    fit();
    window.addEventListener('resize', fit);

    const frame = () => {
      const r = cv.getBoundingClientRect();
      if (r.width > 0) {
        t += 0.05;
        ctx.clearRect(0, 0, r.width, r.height);
        const w = (r.width - gap * (n - 1)) / n;
        const youColor =
          getComputedStyle(document.documentElement).getPropertyValue('--you').trim() || '#6554E8';
        ctx.fillStyle = youColor;
        for (let i = 0; i < n; i += 1) {
          const env = Math.sin((i / n) * Math.PI);
          const wob = 0.5 + 0.5 * Math.sin(t * 2 + i * 0.55) * Math.sin(t * 1.3 + i * 0.21);
          const l = 0.35 + 0.3 * Math.sin(t * 0.6);
          const tv = Math.max(0.04, l * env * (0.35 + 0.65 * wob));
          vals[i] += (tv - vals[i]) * 0.25;
          const h = Math.max(3, vals[i] * r.height);
          ctx.globalAlpha = 0.35 + 0.65 * env;
          const x = i * (w + gap);
          ctx.beginPath();
          if (ctx.roundRect) {
            ctx.roundRect(x, (r.height - h) / 2, w, h, w / 2);
          } else {
            ctx.rect(x, (r.height - h) / 2, w, h);
          }
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);

    return () => {
      window.removeEventListener('resize', fit);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  const handleFileSelect = useCallback((e) => {
    e.preventDefault();
    const files = e.target.files || e.dataTransfer?.files;
    if (!files || !files[0]) return;
    const selectedFile = files[0];
    if (!selectedFile.name.toLowerCase().endsWith('.pdf') && selectedFile.type !== 'application/pdf') {
      setError('Only PDF files are supported');
      return;
    }
    setFile(selectedFile);
    setError(null);
    setProgress(0);
    setStage('');
    setMessage('');
    setTaskId(null);
    setStatus('file_selected');
  }, []);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const startPolling = useCallback((currentTaskId) => {
    if (!currentTaskId) return;
    stopPolling();
    pollRef.current = setInterval(async () => {
      try {
        const taskData = await api.getDocumentProgress(currentTaskId);
        setProgress(taskData.progress || 0);
        setStage(taskData.stage || '');
        setMessage(taskData.message || '');
        if (taskData.status === 'completed') {
          stopPolling();
          setStatus('completed');
        } else if (taskData.status === 'error' || taskData.status === 'failed') {
          stopPolling();
          setError(taskData.error || 'Processing failed');
          setStatus('error');
        }
      } catch {
        stopPolling();
        setError('Failed to check progress');
        setStatus('error');
      }
    }, 1000);
  }, [stopPolling]);

  const handleRemoveFile = useCallback(() => {
    setFile(null);
    setError(null);
    setProgress(0);
    setStage('');
    setMessage('');
    setTaskId(null);
    setStatus('idle');
    stopPolling();
  }, [stopPolling]);

  const handleProcessDocument = useCallback(async () => {
    if (!file) return;
    setStatus('uploading');
    setError(null);
    try {
      const processResponse = await api.processDocument(file);
      if (processResponse.task_id) {
        setTaskId(processResponse.task_id);
        setStatus('processing');
        startPolling(processResponse.task_id);
      } else {
        throw new Error('Failed to start processing');
      }
    } catch (err) {
      setError(`Failed to process document: ${err.message || 'Unknown error'}`);
      setStatus('error');
    }
  }, [file, startPolling]);

  const handleLaunchNiks = useCallback(() => {
    if (onLaunch) onLaunch();
  }, [onLaunch]);

  return (
    <section
      id="launch"
      className="min-h-screen grid place-items-center p-6 text-center"
      style={{ background: 'var(--bg, #F3F4FB)', color: 'var(--text, #14183A)' }}
    >
      <div className="w-full max-w-[760px] mx-auto">
        <span className="niks-brand">
          <i className="niks-logo" aria-hidden="true" />
          NIKS
        </span>

        <h1
          className="mt-7 mb-4 font-extrabold tracking-tight leading-none"
          style={{
            fontFamily: '"Bricolage Grotesque", "Instrument Sans", system-ui, sans-serif',
            fontSize: 'clamp(36px, 6.5vw, 68px)',
            letterSpacing: '-0.035em',
          }}
        >
          Hear the question. Know the answer.
        </h1>

        <p
          className="mx-auto mb-7 max-w-[520px] text-[17px]"
          style={{ color: 'var(--mute, #5E6488)' }}
        >
          NIKS listens to your meeting, labels every voice, and drafts answers from your own documents while the question is still hanging in the air.
        </p>

        <canvas
          ref={heroCanvasRef}
          id="hero"
          className="w-full h-[140px] block mx-auto mb-7"
        />

        <div className="flex flex-col items-center gap-4">
          <button
            type="button"
            id="go"
            onClick={handleLaunchNiks}
            className="px-8 py-3.5 rounded-full font-semibold text-base transition-transform hover:-translate-y-0.5"
            style={{
              background: 'var(--text, #14183A)',
              color: 'var(--bg, #F3F4FB)',
              boxShadow: '0 10px 30px -10px var(--you, #6554E8)',
            }}
          >
            Launch NIKS
          </button>

          {/* Compact PDF upload card */}
          <div
            className="w-full max-w-[460px] rounded-2xl p-4 text-left transition-colors"
            style={{
              background: 'var(--panel, #FFFFFF)',
              border: `1px solid ${isDraggingOver ? 'var(--you, #6554E8)' : 'var(--line, #DADDF0)'}`,
            }}
            onDragOver={(e) => { e.preventDefault(); setIsDraggingOver(true); }}
            onDragLeave={(e) => { e.preventDefault(); setIsDraggingOver(false); }}
            onDrop={(e) => { e.preventDefault(); setIsDraggingOver(false); handleFileSelect(e); }}
          >
            {status === 'idle' && (
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs" style={{ color: 'var(--mute, #5E6488)' }}>
                  Optional: upload a PDF (resume, docs) for RAG answers
                </div>
                <label
                  className="cursor-pointer px-3 py-1.5 rounded-lg text-xs font-semibold flex-shrink-0"
                  style={{ background: 'var(--panel2, #ECEEF9)', color: 'var(--text, #14183A)' }}
                >
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    className="hidden"
                    onChange={handleFileSelect}
                  />
                  Choose PDF
                </label>
              </div>
            )}

            {status === 'file_selected' && file && (
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">{file.name}</div>
                  <div className="text-xs" style={{ color: 'var(--mute)' }}>
                    {Math.round(file.size / 1024)} KB
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRemoveFile}
                    className="px-2.5 py-1.5 rounded-lg text-xs"
                    style={{ background: 'var(--panel2)' }}
                  >
                    Remove
                  </button>
                  <button
                    type="button"
                    onClick={handleProcessDocument}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                    style={{ background: 'var(--you, #6554E8)', color: '#fff' }}
                  >
                    Initialize Knowledge Base
                  </button>
                </div>
              </div>
            )}

            {(status === 'uploading' || status === 'processing') && (
              <div className="space-y-2">
                <div className="flex justify-between text-xs">
                  <span>{status === 'uploading' ? 'Uploading…' : stage || 'Processing…'}</span>
                  <span>{progress}%</span>
                </div>
                <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--panel2)' }}>
                  <div
                    className="h-full transition-all"
                    style={{ width: `${status === 'uploading' ? 20 : progress}%`, background: 'var(--you)' }}
                  />
                </div>
                {message && <div className="text-xs" style={{ color: 'var(--mute)' }}>{message}</div>}
              </div>
            )}

            {status === 'completed' && (
              <div className="flex items-center justify-between text-xs">
                <span style={{ color: 'var(--ok, #0B8A74)', fontWeight: 600 }}>
                  Knowledge Base Ready ({file?.name})
                </span>
                <button
                  type="button"
                  onClick={handleRemoveFile}
                  className="underline"
                  style={{ color: 'var(--mute)' }}
                >
                  Upload another
                </button>
              </div>
            )}

            {status === 'error' && (
              <div className="flex items-center justify-between gap-2 text-xs text-[#E5484D]">
                <span className="truncate">{error || 'Upload failed'}</span>
                <button type="button" onClick={handleRemoveFile} className="underline flex-shrink-0">
                  Reset
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
