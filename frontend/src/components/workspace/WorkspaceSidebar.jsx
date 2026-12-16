import React, { useRef, useState } from 'react';
import {
  Radio,
  MessageSquareText,
  StickyNote,
  BookOpen,
  Plus,
} from 'lucide-react';
import { useMeetingSession } from '../../context/MeetingSessionContext';
import { niksApi } from '../../services/niksApi';

const NAV_ITEMS = [
  { id: 'live', label: 'Live Session', icon: Radio },
  { id: 'transcript', label: 'Transcript', icon: MessageSquareText },
  { id: 'notes', label: 'Notes', icon: StickyNote },
  { id: 'kb', label: 'Knowledge Base', icon: BookOpen },
];

export default function WorkspaceSidebar({
  activeNav,
  onSelectNav,
  documents,
  onDocumentsRefresh,
  className = '',
}) {
  const { micAudioActive, tabAudioActive } = useMeetingSession();
  const fileInputRef = useRef(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    setUploadError('');
    try {
      const started = await niksApi.processDocument(file);
      const taskId = started?.task_id;
      if (taskId) {
        // Processing runs in the background; wait for it so the list shows the
        // document with its real chunk count as soon as indexing finishes.
        for (let attempt = 0; attempt < 120; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 700));
          const task = await niksApi.getDocumentProgress(taskId);
          if (task?.status === 'completed') break;
          if (task?.status === 'error' || task?.status === 'failed') {
            throw new Error(task.error || task.message || 'Processing failed');
          }
        }
      }
      if (onDocumentsRefresh) await onDocumentsRefresh();
    } catch (err) {
      setUploadError(err.message || 'Upload failed');
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  return (
    <aside className={`niks-panel ${className}`} aria-label="Workspace navigation">
      <div className="niks-side-sec">
        <h4 className="niks-side-h4">Workspace</h4>
        <nav className="flex flex-col gap-0.5" aria-label="Primary">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onSelectNav(id)}
              className={`niks-nav-item ${activeNav === id ? 'on' : ''}`}
            >
              <Icon size={15} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="flex items-center justify-between mt-4 mb-2">
          <h4 className="niks-side-h4 m-0">Prepared context</h4>
          <button
            type="button"
            className="niks-btn"
            style={{ padding: '4px 8px', fontSize: '11px' }}
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
          >
            <Plus size={12} />
            {isUploading ? 'Indexing…' : 'Add'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf"
            className="hidden"
            onChange={handleFileChange}
          />
        </div>

        {uploadError && <p className="text-xs text-[#E5484D] mb-2">{uploadError}</p>}

        {documents.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--mute)' }}>
            No documents uploaded yet.
          </p>
        ) : (
          documents.map((doc, idx) => (
            <div key={doc.document_id || `${doc.filename}-${idx}`} className="niks-doc-chip">
              <span className="niks-doc-badge">PDF</span>
              <span className="truncate flex-1">
                {doc.filename}
                <br />
                <small style={{ color: 'var(--mute)' }}>
                  {Math.max(1, Math.round((doc.size || 0) / 1024))} KB
                </small>
              </span>
            </div>
          ))
        )}

        <h4 className="niks-side-h4">Inputs</h4>
        <div className="niks-meter-row">
          <span>Mic</span>
          <div className="niks-meter">
            <i style={{ width: micAudioActive ? '72%' : '4%' }} />
          </div>
          <span className="text-[11px]" style={{ color: micAudioActive ? 'var(--ok)' : 'var(--mute)' }}>
            {micAudioActive ? 'ACTIVE' : 'IDLE'}
          </span>
        </div>
        <div className="niks-meter-row">
          <span>Tab</span>
          <div className="niks-meter t">
            <i style={{ width: tabAudioActive ? '72%' : '4%' }} />
          </div>
          <span className="text-[11px]" style={{ color: tabAudioActive ? 'var(--ok)' : 'var(--mute)' }}>
            {tabAudioActive ? 'ACTIVE' : 'IDLE'}
          </span>
        </div>
      </div>
    </aside>
  );
}
