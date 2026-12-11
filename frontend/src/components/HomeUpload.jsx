import React, { useState, useCallback, useEffect, useRef } from 'react';
import { niksApi } from '../services/niksApi';

export default function HomeUpload({ onLaunch }) {
  const [status, setStatus] = useState('idle'); // idle, file_selected, uploading, processing, completed, error
  const [file, setFile] = useState(null);
  const [, setTaskId] = useState(null);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState(null);
  const pollRef = useRef(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const [roleCompany, setRoleCompany] = useState(() => {
    try { return JSON.parse(localStorage.getItem('niks_session_setup') || '{}').roleCompany || ''; } catch { return ''; }
  });
  const [jobDescription, setJobDescription] = useState(() => {
    try { return JSON.parse(localStorage.getItem('niks_session_setup') || '{}').jobDescription || ''; } catch { return ''; }
  });
  const [customInstructions, setCustomInstructions] = useState(() => {
    try { return JSON.parse(localStorage.getItem('niks_session_setup') || '{}').customInstructions || ''; } catch { return ''; }
  });
  const [autoAnswer, setAutoAnswer] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('niks_session_setup') || '{}');
      return saved.autoAnswer !== undefined ? saved.autoAnswer : true;
    } catch { return true; }
  });

  useEffect(() => {
    try {
      localStorage.setItem(
        'niks_session_setup',
        JSON.stringify({ roleCompany, jobDescription, customInstructions, autoAnswer })
      );
    } catch {}
  }, [roleCompany, jobDescription, customInstructions, autoAnswer]);

  // Clean up polling interval on unmount
  useEffect(() => {
    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, []);

  // Handle file selection via click or drag-and-drop
  const handleFileSelect = useCallback((e) => {
    e.preventDefault();
    const files = e.target.files || e.dataTransfer.files;
    if (!files || !files[0]) return;

    const selectedFile = files[0];
    // Validate file type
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

  const handleDragOver = useCallback((e) => {
    e.preventDefault();
    setIsDraggingOver(true);
  }, []);

  const handleDragLeave = useCallback((e) => {
    e.preventDefault();
    setIsDraggingOver(false);
  }, []);

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    setIsDraggingOver(false);
    handleFileSelect(e);
  }, [handleFileSelect]);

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
        const taskData = await niksApi.getDocumentProgress(currentTaskId);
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
      } catch (err) {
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
      // Process document (handles upload + processing internally)
      const processResponse = await niksApi.processDocument(file);

      if (processResponse.task_id) {
        const newTaskId = processResponse.task_id;
        console.log('[PROCESS] taskId:', newTaskId);
        setTaskId(newTaskId);
        setStatus('processing');
        startPolling(newTaskId);
      } else {
        throw new Error('Failed to start processing');
      }
    } catch (err) {
      console.error('[UPLOAD] error', err);
      setError('Failed to process document: ' + (err.message || 'Unknown error'));
      setStatus('error');
    }
  }, [file, startPolling]);

  const handleLaunchNiks = useCallback(() => {
    console.log('[LAUNCH] Launch NIKS button clicked');
    console.log('[LAUNCH] HomeUpload: Calling onLaunch callback');
    if (onLaunch) {
      onLaunch();
      console.log('[LAUNCH] HomeUpload: onLaunch callback executed');
    } else {
      console.error('[LAUNCH] HomeUpload: onLaunch callback is undefined!');
    }
  }, [onLaunch]);

  // Render functions for each state
  function renderIdleState() {
    return (
      <div className="home-upload min-h-screen flex flex-col items-center justify-center p-6 bg-[#161412] text-[#EDE8DF]">
        {/* Audio Waveform Visual Element */}
        <div className="waveform-container w-full max-w-[480px] mb-12">
          <div className="waveform">
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
          </div>
        </div>

        <div className="upload-card w-full max-w-[480px] space-y-6">
          <div className="text-center">
            <h1 className="text-3xl font-bold tracking-tighter font-['Space_Grotesk']">
              NIKS
            </h1>
            <p className="mt-2 text-lg font-['Inter']">
              Meeting Copilot
            </p>
            <p className="mt-4 text-sm">
              Your private AI meeting companion
            </p>
          </div>

          <div className={`border border-[#4A5568] rounded-xl p-8 drop-zone ${isDraggingOver ? 'border-[#C88A3D] bg-[rgba(200,138,61,0.05)]' : 'border-[#4A5568] bg-transparent'}`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <div className="space-y-4">
              <p className="text-sm font-['Inter']">
                Drop a PDF here, or choose a file
              </p>
              <label className="cursor-pointer flex items-center justify-center gap-3 px-4 py-2 border border-[#C88A3D] rounded-lg hover:bg-[rgba(200,138,61,0.1)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C88A3D]">
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={handleFileSelect}
                />
                Choose PDF
              </label>
              <p className="text-xs text-[#A0A0A0]">
                PDF • MAX 20 MB
              </p>
            </div>
          </div>

          <div className="mt-4">
            <button
              type="button"
              onClick={() => setShowSetup((v) => !v)}
              className="w-full flex items-center justify-between px-4 py-2.5 rounded-lg border border-[#2C2824] bg-[#1E1B18] text-sm text-[#EDE8DF] hover:border-[#C88A3D]/60 transition-colors"
            >
              <span>Interview / Meeting Setup (Role, JD & Auto-Answer)</span>
              <span className="text-xs text-[#C88A3D]">{showSetup ? 'Hide' : 'Configure'}</span>
            </button>

            {showSetup && (
              <div className="mt-3 p-4 rounded-lg border border-[#2C2824] bg-[#1A1815] space-y-3 text-left">
                <div>
                  <label className="block text-xs text-[#A0A0A0] mb-1">Role & Company</label>
                  <input
                    type="text"
                    value={roleCompany}
                    onChange={(e) => setRoleCompany(e.target.value)}
                    placeholder="e.g. Senior Backend Engineer @ Google"
                    className="w-full px-3 py-2 rounded bg-[#141210] border border-[#2C2824] text-sm text-[#EDE8DF] focus:outline-none focus:border-[#C88A3D]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A0A0A0] mb-1">Job Description / Meeting Agenda</label>
                  <textarea
                    rows={3}
                    value={jobDescription}
                    onChange={(e) => setJobDescription(e.target.value)}
                    placeholder="Paste job description or meeting context..."
                    className="w-full px-3 py-2 rounded bg-[#141210] border border-[#2C2824] text-sm text-[#EDE8DF] focus:outline-none focus:border-[#C88A3D]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A0A0A0] mb-1">Custom Instructions</label>
                  <input
                    type="text"
                    value={customInstructions}
                    onChange={(e) => setCustomInstructions(e.target.value)}
                    placeholder="e.g. Keep answers concise, STAR format, bullet points"
                    className="w-full px-3 py-2 rounded bg-[#141210] border border-[#2C2824] text-sm text-[#EDE8DF] focus:outline-none focus:border-[#C88A3D]"
                  />
                </div>
                <label className="flex items-center justify-between pt-1 cursor-pointer">
                  <span className="text-xs text-[#EDE8DF]">Auto-Answer when question is detected</span>
                  <input
                    type="checkbox"
                    checked={autoAnswer}
                    onChange={(e) => setAutoAnswer(e.target.checked)}
                    className="accent-[#C88A3D] h-4 w-4"
                  />
                </label>
              </div>
            )}
          </div>

          <div className="mt-4">
            <button
              onClick={handleLaunchNiks}
              className="w-full px-6 py-3 bg-[#C88A3D] text-[#161412] font-['Space_Grotesk'] font-semibold rounded-lg hover:bg-[#B07835] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B07835] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Launch NIKS
            </button>
          </div>
        </div>
      </div>
    );
  }

  function renderFileSelectedState() {
    return (
      <div className="home-upload min-h-screen flex flex-col items-center justify-center p-6 bg-[#161412] text-[#EDE8DF]">
        {/* Audio Waveform Visual Element */}
        <div className="waveform-container w-full max-w-[480px] mb-12">
          <div className="waveform">
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
          </div>
        </div>

        <div className="upload-card w-full max-w-[480px] space-y-6">
          <div className="text-center">
            <h1 className="text-3xl font-bold tracking-tighter font-['Space_Grotesk']">
              NIKS
            </h1>
            <p className="mt-2 text-lg font-['Inter']">
              Meeting Copilot
            </p>
            <p className="mt-4 text-sm">
              Your private AI meeting companion
            </p>
          </div>

          <div className={`border border-[#4A5568] rounded-xl p-8 drop-zone ${isDraggingOver ? 'border-[#C88A3D] bg-[rgba(200,138,61,0.05)]' : 'border-[#4A5568] bg-transparent'}`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <div className="flex items-center gap-4">
              <div className="flex-shrink-0 w-12 h-12 bg-[rgba(200,138,61,0.1)] rounded-lg flex items-center justify-center">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <path d="M7 8h10" />
                  <path d="M7 12h6" />
                  <path d="M7 16h10" />
                </svg>
              </div>
              <div className="flex-1">
                <p className="font-['Inter'] truncate max-w-[200px]">
                  {file.name}
                </p>
                <p className="text-xs text-[#A0A0A0]">
                  PDF Document • {Math.round(file.size / 1024)} KB
                </p>
              </div>
              <button
                onClick={handleRemoveFile}
                className="flex-shrink-0 w-8 h-8 bg-[rgba(200,138,61,0.2)] text-[#C88A3D] rounded-lg flex items-center justify-center hover:bg-[rgba(200,138,61,0.3)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C88A3D]"
                aria-label="Remove file"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <circle cx="12" cy="12" r="10" />
                  <path d="M9 9l6 6M15 9l-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </button>
            </div>

            <div className="mt-4">
              <button
                onClick={handleProcessDocument}
                className="w-full px-6 py-3 bg-[#C88A3D] text-[#161412] font-['Space_Grotesk'] font-semibold rounded-lg hover:bg-[#B07835] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B07835] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Initialize Knowledge Base
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  function renderUploadingState() {
    return (
      <div className="home-upload min-h-screen flex flex-col items-center justify-center p-6 bg-[#161412] text-[#EDE8DF]">
        {/* Audio Waveform Visual Element */}
        <div className="waveform-container w-full max-w-[480px] mb-12">
          <div className="waveform">
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
          </div>
        </div>

        <div className="upload-card w-full max-w-[480px] space-y-6">
          <div className="text-center">
            <h1 className="text-3xl font-bold tracking-tighter font-['Space_Grotesk']">
              NIKS
            </h1>
            <p className="mt-2 text-lg font-['Inter']">
              Meeting Copilot
            </p>
            <p className="mt-4 text-sm">
              Your private AI meeting companion
            </p>
          </div>

          <div className="border border-[#4A5568] rounded-xl p-8">
            <div className="space-y-4">
              <p className="font-['Inter'] text-sm">
                Uploading document...
              </p>
              <div className="w-full bg-[#4A5568] rounded-full h-2.5">
                <div
                  className="bg-[#C88A3D] h-full rounded-full transition-width duration-300"
                  style={{ width: '20%' }}
                ></div>
              </div>
              <p className="text-xs text-[#A0A0A0] mt-2">
                Preparing your document for processing...
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  function renderProcessingState() {
    return (
      <div className="home-upload min-h-screen flex flex-col items-center justify-center p-6 bg-[#161412] text-[#EDE8DF]">
        {/* Audio Waveform Visual Element */}
        <div className="waveform-container w-full max-w-[480px] mb-12">
          <div className="waveform">
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
          </div>
        </div>

        <div className="upload-card w-full max-w-[480px] space-y-6">
          <div className="text-center">
            <h1 className="text-3xl font-bold tracking-tighter font-['Space_Grotesk']">
              NIKS
            </h1>
            <p className="mt-2 text-lg font-['Inter']">
              Meeting Copilot
            </p>
            <p className="mt-4 text-sm">
              Your private AI meeting companion
            </p>
          </div>

          <div className="border border-[#4A5568] rounded-xl p-8">
            <div className="space-y-4">
              <div className="flex items-center justify-between mb-2">
                <p className="font-['Inter'] text-sm">
                  Processing document...
                </p>
                <p className="text-xs text-[#A0A0A0] font-['Inter']">
                  {progress}%
                </p>
              </div>
              <div className="w-full bg-[#4A5568] rounded-full h-2.5">
                <div
                  className="bg-[#C88A3D] h-full rounded-full transition-width duration-300"
                  style={{ width: `${progress}%` }}
                ></div>
              </div>
              {stage && (
                <p className="text-xs text-[#A0A0A0] font-['Inter'] mt-2">
                  {stage}
                </p>
              )}
              {message && (
                <p className="text-xs text-[#A0A0A0] font-['Inter'] mt-1">
                  {message}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  function renderCompletedState() {
    return (
      <div className="home-upload min-h-screen flex flex-col items-center justify-center p-6 bg-[#161412] text-[#EDE8DF]">
        {/* Audio Waveform Visual Element */}
        <div className="waveform-container w-full max-w-[480px] mb-12">
          <div className="waveform">
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
          </div>
        </div>

        <div className="upload-card w-full max-w-[480px] space-y-6">
          <div className="text-center">
            <h1 className="text-3xl font-bold tracking-tighter font-['Space_Grotesk']">
              NIKS
            </h1>
            <p className="mt-2 text-lg font-['Inter']">
              Meeting Copilot
            </p>
            <p className="mt-4 text-sm">
              Your private AI meeting companion
            </p>
          </div>

          <div className="border border-[#4A5568] rounded-xl p-8">
            <div className="space-y-6 text-center">
              <div className="flex items-center justify-center mb-4">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M9 12l2 2 4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              <h2 className="font-bold text-[#C88A3D] font-['Space_Grotesk'] mb-2">
                Knowledge Base Ready
              </h2>
              <p className="text-sm font-['Inter'] max-w-md">
                Your document has been indexed successfully.
              </p>
              <div className="mt-4 flex items-center gap-3 text-xs font-['Inter']">
                <span>Documents: 1</span>
                <span>Knowledge: READY</span>
              </div>
            </div>
          </div>

          <div className="mt-4">
            <button
              type="button"
              onClick={() => setShowSetup((v) => !v)}
              className="w-full flex items-center justify-between px-4 py-2.5 rounded-lg border border-[#2C2824] bg-[#1E1B18] text-sm text-[#EDE8DF] hover:border-[#C88A3D]/60 transition-colors"
            >
              <span>Interview / Meeting Setup (Role, JD & Auto-Answer)</span>
              <span className="text-xs text-[#C88A3D]">{showSetup ? 'Hide' : 'Configure'}</span>
            </button>

            {showSetup && (
              <div className="mt-3 p-4 rounded-lg border border-[#2C2824] bg-[#1A1815] space-y-3 text-left">
                <div>
                  <label className="block text-xs text-[#A0A0A0] mb-1">Role & Company</label>
                  <input
                    type="text"
                    value={roleCompany}
                    onChange={(e) => setRoleCompany(e.target.value)}
                    placeholder="e.g. Senior Backend Engineer @ Google"
                    className="w-full px-3 py-2 rounded bg-[#141210] border border-[#2C2824] text-sm text-[#EDE8DF] focus:outline-none focus:border-[#C88A3D]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A0A0A0] mb-1">Job Description / Meeting Agenda</label>
                  <textarea
                    rows={3}
                    value={jobDescription}
                    onChange={(e) => setJobDescription(e.target.value)}
                    placeholder="Paste job description or meeting context..."
                    className="w-full px-3 py-2 rounded bg-[#141210] border border-[#2C2824] text-sm text-[#EDE8DF] focus:outline-none focus:border-[#C88A3D]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A0A0A0] mb-1">Custom Instructions</label>
                  <input
                    type="text"
                    value={customInstructions}
                    onChange={(e) => setCustomInstructions(e.target.value)}
                    placeholder="e.g. Keep answers concise, STAR format, bullet points"
                    className="w-full px-3 py-2 rounded bg-[#141210] border border-[#2C2824] text-sm text-[#EDE8DF] focus:outline-none focus:border-[#C88A3D]"
                  />
                </div>
                <label className="flex items-center justify-between pt-1 cursor-pointer">
                  <span className="text-xs text-[#EDE8DF]">Auto-Answer when question is detected</span>
                  <input
                    type="checkbox"
                    checked={autoAnswer}
                    onChange={(e) => setAutoAnswer(e.target.checked)}
                    className="accent-[#C88A3D] h-4 w-4"
                  />
                </label>
              </div>
            )}
          </div>

          <div className="mt-4">
            <button
              onClick={handleLaunchNiks}
              className="w-full px-6 py-3 bg-[#C88A3D] text-[#161412] font-['Space_Grotesk'] font-semibold rounded-lg hover:bg-[#B07835] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B07835] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Launch NIKS
            </button>
          </div>
        </div>
      </div>
    );
  }

  function renderErrorState() {
    return (
      <div className="home-upload min-h-screen flex flex-col items-center justify-center p-6 bg-[#161412] text-[#EDE8DF]">
        {/* Audio Waveform Visual Element */}
        <div className="waveform-container w-full max-w-[480px] mb-12">
          <div className="waveform">
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
            <div className="wave"></div>
          </div>
        </div>

        <div className="upload-card w-full max-w-[480px] space-y-6">
          <div className="text-center">
            <h1 className="text-3xl font-bold tracking-tighter font-['Space_Grotesk']">
              NIKS
            </h1>
            <p className="mt-2 text-lg font-['Inter']">
              Meeting Copilot
            </p>
            <p className="mt-4 text-sm">
              Your private AI meeting companion
            </p>
          </div>

          <div className="border border-[#8B3A2F] rounded-xl p-8">
            <div className="space-y-6 text-center">
              <div className="flex items-center justify-center mb-3">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <circle cx="12" cy="12" r="10" />
                  <path d="M12 8v4" />
                  <path d="M12 16h.01" />
                </svg>
              </div>
              <p className="font-['Inter'] text-[#8B3A2F] mb-2">
                Initialization Failed
              </p>
              {error && (
                <p className="text-sm font-['Inter'] text-[#A0A0A0] mb-4">
                  {error}
                </p>
              )}
              <div className="space-y-3">
                <button
                  onClick={handleProcessDocument}
                  className="w-full px-6 py-3 bg-[#C88A3D] text-[#161412] font-['Space_Grotesk'] font-semibold rounded-lg hover:bg-[#B07835] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B07835] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Try Again
                </button>
                <button
                  onClick={handleRemoveFile}
                  className="w-full px-6 py-3 bg-[rgba(139,58,47,0.1)] text-[#8B3A2F] font-['Space_Grotesk'] font-semibold rounded-lg hover:bg-[rgba(139,58,47,0.2)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B3A2F]"
                >
                  Choose Another File
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Render based on status
  switch (status) {
    case 'idle':
      return renderIdleState();
    case 'file_selected':
      return renderFileSelectedState();
    case 'uploading':
      return renderUploadingState();
    case 'processing':
      return renderProcessingState();
    case 'completed':
      return renderCompletedState();
    case 'error':
      return renderErrorState();
    default:
      return renderIdleState();
  }
}
