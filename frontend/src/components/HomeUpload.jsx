import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  Home,
  AudioLines,
  FileText,
  BookOpen,
  Sun,
  Moon,
  UploadCloud,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { niksApi as api } from '../services/niksApi';
import './HomeUpload.css';

function getGreeting() {
  const hr = new Date().getHours();
  if (hr < 12) return 'Good morning';
  if (hr < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function HomeUpload({ onLaunch }) {
  const [status, setStatus] = useState('idle'); // idle, uploading, processing, completed, error
  const [file, setFile] = useState(null);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [documents, setDocuments] = useState([]);
  const [backendOnline, setBackendOnline] = useState(null);
  const [isDark, setIsDark] = useState(() => {
    const saved = window.localStorage?.getItem('niks-theme');
    if (saved === 'dark' || saved === 'light') return saved === 'dark';
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr) return attr === 'dark';
    return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    try {
      window.localStorage?.setItem('niks-theme', isDark ? 'dark' : 'light');
    } catch {
      // Storage can be blocked; the theme still applies for this session.
    }
  }, [isDark]);

  const pollRef = useRef(null);
  const fileInputRef = useRef(null);

  const fetchDocuments = useCallback(async () => {
    try {
      const res = await api.listDocuments();
      if (Array.isArray(res?.documents)) {
        setDocuments(res.documents);
      } else if (Array.isArray(res)) {
        setDocuments(res);
      }
    } catch {
      // Backend may be offline in unit tests or initial load; keep current list
    }
  }, []);

  useEffect(() => {
    let alive = true;
    Promise.resolve()
      .then(() => api.checkHealth())
      .then((ok) => {
        if (alive) setBackendOnline(Boolean(ok));
      })
      .catch(() => {
        if (alive) setBackendOnline(false);
      });
    fetchDocuments();
    return () => {
      alive = false;
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [fetchDocuments]);

  const toggleTheme = useCallback(() => {
    setIsDark((prev) => !prev);
  }, []);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const startPolling = useCallback(
    (currentTaskId) => {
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
            setProgress(100);
            setStatus('completed');
            fetchDocuments();
          } else if (taskData.status === 'error' || taskData.status === 'failed') {
            stopPolling();
            setError(taskData.error || 'Processing failed');
            setStatus('error');
          }
        } catch {
          stopPolling();
          setError('Failed to check processing progress');
          setStatus('error');
        }
      }, 1000);
    },
    [stopPolling, fetchDocuments]
  );

  const processFile = useCallback(
    async (selectedFile) => {
      if (!selectedFile) return;
      if (
        !selectedFile.name.toLowerCase().endsWith('.pdf') &&
        selectedFile.type !== 'application/pdf'
      ) {
        setError('Only PDF files are supported');
        setStatus('error');
        return;
      }
      setFile(selectedFile);
      setError(null);
      setProgress(15);
      setStage('Uploading PDF...');
      setMessage('');
      setStatus('uploading');

      try {
        const processResponse = await api.processDocument(selectedFile);
        if (processResponse?.task_id) {
          setProgress(35);
          setStage('Indexing document...');
          setStatus('processing');
          startPolling(processResponse.task_id);
        } else {
          throw new Error('Failed to start processing');
        }
      } catch (err) {
        setError(`Failed to process document: ${err.message || 'Unknown error'}`);
        setStatus('error');
      }
    },
    [startPolling]
  );

  const handleFileSelect = useCallback(
    (e) => {
      e.preventDefault();
      const files = e.target.files || e.dataTransfer?.files;
      if (!files || !files[0]) return;
      processFile(files[0]);
      if (e.target.value) e.target.value = '';
    },
    [processFile]
  );

  const handleResetUpload = useCallback(
    (e) => {
      e.stopPropagation();
      stopPolling();
      setFile(null);
      setError(null);
      setProgress(0);
      setStage('');
      setMessage('');
      setStatus('idle');
    },
    [stopPolling]
  );

  const handleLaunchNiks = useCallback(
    (nav = 'live') => {
      if (onLaunch) onLaunch(nav);
    },
    [onLaunch]
  );

  return (
    <div className="niks-dash">
      {/* Left Navigation Sidebar */}
      <nav className="niks-dash-side" aria-label="Main">
        <div className="niks-dash-brand">
          <i className="niks-logo" aria-hidden="true" />
          <span>NIKS</span>
        </div>

        <button type="button" className="niks-dash-nv on">
          <Home size={18} />
          <span>Home</span>
        </button>

        <button type="button" className="niks-dash-nv" onClick={() => handleLaunchNiks('live')}>
          <AudioLines size={18} />
          <span>Live session</span>
          <span className="niks-dash-badge">Idle</span>
        </button>

        <button type="button" className="niks-dash-nv" onClick={() => handleLaunchNiks('notes')}>
          <FileText size={18} />
          <span>Notes</span>
        </button>

        <button type="button" className="niks-dash-nv" onClick={() => handleLaunchNiks('kb')}>
          <BookOpen size={18} />
          <span>Knowledge</span>
        </button>

        <div className="niks-dash-status">
          <span>
            <i aria-hidden="true" />
            {backendOnline === null ? 'Checking backend…' : backendOnline ? 'Backend online' : 'Backend offline'}
          </span>
          <span>
            <i aria-hidden="true" />
            {backendOnline ? 'Live transcription ready' : 'Start backend to go live'}
          </span>
        </div>
      </nav>

      {/* Main Dashboard Area */}
      <div className="niks-dash-main">
        <header className="niks-dash-top">
          <h2>Home</h2>
          <span className="flex-1" />
          <span className="niks-dash-pill">Idle</span>
          <button
            type="button"
            className="niks-dash-btn-pri"
            onClick={() => handleLaunchNiks('live')}
          >
            Start session
          </button>
          <button
            type="button"
            className="niks-dash-ib"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            title="Toggle theme"
          >
            {isDark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </header>

        <div className="niks-dash-body">
          {/* Hero 2-column grid */}
          <div className="niks-dash-hero">
            <div className="niks-dash-card niks-dash-card-big">
              <span style={{ color: 'var(--mute)' }}>{getGreeting()}</span>
              <h1>Walk in with every answer ready.</h1>
              <p>
                Start a live session. NIKS hears the question, searches your documents, and drafts the answer while the other person is still talking.
              </p>
              <button
                type="button"
                className="niks-dash-btn-pri"
                onClick={() => handleLaunchNiks('live')}
              >
                Start live session
              </button>
            </div>

            <label
              htmlFor="niks-home-pdf-input"
              className={`niks-dash-card niks-dash-drop ${isDraggingOver ? 'ov' : ''}`}
              onDragEnter={(e) => {
                e.preventDefault();
                setIsDraggingOver(true);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingOver(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setIsDraggingOver(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingOver(false);
                handleFileSelect(e);
              }}
            >
              <input
                ref={fileInputRef}
                id="niks-home-pdf-input"
                type="file"
                accept="application/pdf,.pdf"
                onChange={handleFileSelect}
                hidden
              />

              {status === 'idle' && (
                <>
                  <UploadCloud size={30} style={{ color: 'var(--you)' }} />
                  <b>Drop a PDF to teach NIKS</b>
                  <small>Resume, notes or any document. Click to browse.</small>
                </>
              )}

              {(status === 'uploading' || status === 'processing') && (
                <>
                  <UploadCloud size={28} style={{ color: 'var(--you)' }} />
                  <b>{file?.name || 'Processing PDF...'}</b>
                  <small>{stage || message || 'Extracting & indexing chunks...'}</small>
                  <div className="niks-dash-prog">
                    <i style={{ width: `${Math.max(10, progress)}%` }} />
                  </div>
                </>
              )}

              {status === 'completed' && (
                <>
                  <CheckCircle2 size={30} style={{ color: 'var(--ok)' }} />
                  <b>{file?.name || 'Document ready'}</b>
                  <small>Added to your knowledge base for live RAG answers.</small>
                  <button
                    type="button"
                    onClick={handleResetUpload}
                    className="mt-1 px-3 py-1 rounded-lg text-xs font-semibold"
                    style={{ background: 'var(--panel2)', color: 'var(--text)' }}
                  >
                    Upload another PDF
                  </button>
                </>
              )}

              {status === 'error' && (
                <>
                  <AlertCircle size={30} style={{ color: '#D6363B' }} />
                  <b>Upload failed</b>
                  <small style={{ color: '#D6363B' }}>{error}</small>
                  <button
                    type="button"
                    onClick={handleResetUpload}
                    className="mt-1 px-3 py-1 rounded-lg text-xs font-semibold"
                    style={{ background: 'var(--panel2)', color: 'var(--text)' }}
                  >
                    Try again
                  </button>
                </>
              )}
            </label>
          </div>

          {/* 3-column Stats */}
          <div className="niks-dash-stats">
            <div className="niks-dash-card niks-dash-stat">
              <b>{documents.length}</b>
              <span>Indexed PDF documents</span>
            </div>
            <div className="niks-dash-card niks-dash-stat">
              <b>2</b>
              <span>Audio inputs ready (Mic + Tab)</span>
            </div>
            <div className="niks-dash-card niks-dash-stat">
              <b>&lt; 1s</b>
              <span>Target live caption latency</span>
            </div>
          </div>

          {/* Indexed Context / Knowledge List */}
          <div className="niks-dash-card">
            <h3
              className="mb-2 font-bold"
              style={{
                fontFamily: '"Bricolage Grotesque", "Instrument Sans", system-ui, sans-serif',
                fontSize: '16px',
              }}
            >
              Knowledge Base Documents
            </h3>
            {documents.length === 0 ? (
              <p className="text-sm py-3" style={{ color: 'var(--mute)' }}>
                No documents indexed yet. Drop a PDF above to teach NIKS before your meeting.
              </p>
            ) : (
              <div>
                {documents.map((doc, idx) => {
                  const name = typeof doc === 'string' ? doc : doc.filename || doc.name || `Document ${idx + 1}`;
                  const chunkCount = typeof doc === 'object' ? Number(doc.chunks_count) || 0 : 0;
                  const chunks = chunkCount > 0
                    ? `${chunkCount} chunk${chunkCount === 1 ? '' : 's'}`
                    : 'Indexed';
                  return (
                    <div key={`${name}-${idx}`} className="niks-dash-row">
                      <div className="niks-dash-av">PDF</div>
                      <div>
                        <b className="block text-sm">{name}</b>
                        <span className="text-xs" style={{ color: 'var(--mute)' }}>
                          Ready for real-time retrieval
                        </span>
                      </div>
                      <em className="ml-auto text-xs not-italic" style={{ color: 'var(--mute)' }}>
                        {chunks}
                      </em>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
