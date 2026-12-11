import React, { useRef, useState } from 'react';
import {
  Radio,
  MessageSquareText,
  StickyNote,
  BookOpen,
  FileText,
  Plus,
  Mic,
  MonitorSpeaker,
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

  const handleAddDocClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    setUploadError('');
    try {
      await niksApi.processDocument(file);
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
      <div className="niks-panel__head">
        <h2 className="niks-panel__title">Workspace</h2>
      </div>

      <div className="niks-panel__body">
        <nav className="flex flex-col gap-1" aria-label="Primary">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeNav === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectNav(id)}
                className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors text-left"
                style={{
                  background: active ? 'rgba(167, 139, 250, 0.14)' : 'transparent',
                  color: active ? '#f2efe8' : '#8a8fa3',
                  border: active
                    ? '1px solid rgba(167, 139, 250, 0.35)'
                    : '1px solid transparent',
                }}
              >
                <Icon size={15} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="pt-3 border-t border-[rgba(138,143,163,0.2)] flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#8a8fa3] niks-mono">
              Prepared Context
            </span>
            <button
              type="button"
              className="niks-btn"
              style={{ padding: '3px 8px', fontSize: '0.72rem' }}
              onClick={handleAddDocClick}
              disabled={isUploading}
            >
              <Plus size={12} />
              {isUploading ? 'Adding…' : 'Add document'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              className="hidden"
              onChange={handleFileChange}
            />
          </div>

          {uploadError && (
            <p className="text-xs text-[#fca5a5]">{uploadError}</p>
          )}

          {documents.length === 0 ? (
            <p className="text-xs text-[#8a8fa3]">No documents uploaded yet.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {documents.map((doc) => (
                <li
                  key={doc.filename}
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs"
                  style={{
                    background: '#171510',
                    border: '1px solid rgba(138, 143, 163, 0.18)',
                  }}
                >
                  <FileText size={13} className="text-[#bf8f4f] flex-shrink-0" />
                  <span className="truncate flex-1 text-[#f2efe8]">{doc.filename}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="p-3 border-t border-[rgba(138,143,163,0.2)] bg-[#171510] flex flex-col gap-1.5 text-xs niks-mono">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[#8a8fa3]">
            <Mic size={13} />
            Microphone
          </span>
          <span style={{ color: micAudioActive ? '#22c55e' : '#8a8fa3' }}>
            {micAudioActive ? 'ACTIVE' : 'IDLE'}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[#8a8fa3]">
            <MonitorSpeaker size={13} />
            Tab Audio
          </span>
          <span style={{ color: tabAudioActive ? '#22c55e' : '#8a8fa3' }}>
            {tabAudioActive ? 'ACTIVE' : 'IDLE'}
          </span>
        </div>
      </div>
    </aside>
  );
}
