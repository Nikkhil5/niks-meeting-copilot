import React, { useState, useEffect } from 'react';
import { Copy, BookmarkPlus, RefreshCw } from 'lucide-react';
import { useMeetingSession } from '../../context/MeetingSessionContext';
import { niksApi } from '../../services/niksApi';

export default function AnswerPanel({ className = '' }) {
  const {
    sessionId,
    sessionToken,
    confirmedQuestion,
    candidateQuestion,
    contextStatus,
    streamingResponses,
    niksStatus,
    handleSessionEvent,
    addNote,
  } = useMeetingSession();

  const [highlightQuestion, setHighlightQuestion] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savedNote, setSavedNote] = useState(false);
  const [isSavingNote, setIsSavingNote] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [regenError, setRegenError] = useState('');

  useEffect(() => {
    if (!confirmedQuestion) return undefined;
    setHighlightQuestion(true);
    const id = setTimeout(() => setHighlightQuestion(false), 200);
    return () => clearTimeout(id);
  }, [confirmedQuestion]);

  const latestAnswer =
    streamingResponses && streamingResponses.length > 0
      ? streamingResponses[streamingResponses.length - 1]
      : null;

  const activeQuestion =
    confirmedQuestion || latestAnswer?.question || candidateQuestion || '';

  const stagePrepDone = contextStatus === 'ready' || Boolean(latestAnswer);
  const stageReadyDone =
    contextStatus === 'ready' ||
    (latestAnswer && ['streaming', 'completed'].includes(latestAnswer.status));
  const stageGenDone = latestAnswer?.status === 'completed';
  const stageGenActive = latestAnswer?.status === 'streaming';

  const statusText = latestAnswer
    ? latestAnswer.status === 'streaming'
      ? 'Writing answer…'
      : latestAnswer.status === 'cancelled'
      ? 'Cancelled'
      : latestAnswer.status === 'error'
      ? 'Error generating answer'
      : 'Answer ready'
    : contextStatus === 'preparing'
    ? 'Preparing context…'
    : contextStatus === 'ready'
    ? 'Context found'
    : 'Listening for questions';

  const handleCopy = async () => {
    const text = latestAnswer?.text;
    if (!text) return;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      // Clipboard API is blocked in some desktop contexts; fall back to a
      // hidden textarea so Copy always works.
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } else {
      setRegenError('Could not copy the answer');
    }
  };

  const handleSaveToNotes = async () => {
    if (!latestAnswer?.text || !sessionId || isSavingNote) return;
    setIsSavingNote(true);
    setRegenError('');
    try {
      await niksApi.saveSessionNote(
        sessionId,
        { question: activeQuestion, content: latestAnswer.text },
        sessionToken
      );
      if (addNote) addNote(latestAnswer.text);
      setSavedNote(true);
      setTimeout(() => setSavedNote(false), 1800);
    } catch (err) {
      setRegenError(err.message || 'Failed to save note');
    } finally {
      setIsSavingNote(false);
    }
  };

  const handleRegenerate = async () => {
    if (!activeQuestion || !sessionId || isRegenerating) return;
    setIsRegenerating(true);
    setRegenError('');
    try {
      const resp = await niksApi.askMeetingQuestion(sessionId, activeQuestion);
      if (resp && resp.answer) {
        handleSessionEvent({
          type: 'assistant.response',
          payload: {
            response_id: `regen-${Date.now()}`,
            question: activeQuestion,
            answer: resp.answer,
          },
        });
      }
    } catch (err) {
      setRegenError(err.message || 'Failed to regenerate');
    } finally {
      setIsRegenerating(false);
    }
  };

  return (
    <aside
      className={`niks-panel ${className}`}
      aria-label="Suggested Answer"
      data-testid="ai-answers-panel"
    >
      <div className="niks-panel__head">
        <div>
          <h2 className="niks-panel__title">Suggested answer</h2>
          <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--mute)' }}>
            {statusText}
          </p>
        </div>
      </div>

      <div className="niks-panel__body">
        <div className="niks-stages">
          <div className={`niks-stage ${stagePrepDone ? 'done' : contextStatus === 'preparing' ? 'act' : ''}`}>
            Preparing context
          </div>
          <div className={`niks-stage ${stageReadyDone ? 'done' : contextStatus === 'ready' && !latestAnswer ? 'act' : ''}`}>
            Context ready
          </div>
          <div className={`niks-stage ${stageGenDone ? 'done' : stageGenActive ? 'act' : ''}`}>
            Generating answer
          </div>
        </div>

        <div className={`niks-question-box ${highlightQuestion ? 'niks-question-box--highlight' : ''}`}>
          {activeQuestion || 'Waiting for a question…'}
        </div>

        {!latestAnswer ? (
          <div className="flex-1 flex items-center justify-center text-center text-sm py-6" style={{ color: 'var(--mute)' }}>
            Answers appear here when someone asks you a question.
          </div>
        ) : (
          <div
            data-testid={`workspace-answer-${latestAnswer.response_id}`}
            className="text-[15px] leading-relaxed"
            style={{ color: latestAnswer.status === 'error' ? 'var(--danger)' : 'var(--text)' }}
          >
            <span>{latestAnswer.text}</span>
            {latestAnswer.status === 'streaming' && (
              <span className="niks-caret" aria-hidden="true" />
            )}
          </div>
        )}

        {regenError && <p className="text-xs text-[#E5484D] m-0">{regenError}</p>}
      </div>

      <div
        className="p-3 flex items-center gap-2 flex-wrap"
        style={{ borderTop: '1px solid var(--line)', background: 'var(--panel)' }}
      >
        <button
          type="button"
          className="niks-btn"
          onClick={handleCopy}
          disabled={!latestAnswer?.text}
        >
          <Copy size={13} />
          {copied ? 'Copied' : 'Copy'}
        </button>

        <button
          type="button"
          className="niks-btn"
          onClick={handleSaveToNotes}
          disabled={!latestAnswer?.text || !sessionId || isSavingNote || niksStatus === 'OFFLINE'}
        >
          <BookmarkPlus size={13} />
          {savedNote ? 'Saved' : isSavingNote ? 'Saving…' : 'Save to Notes'}
        </button>

        <button
          type="button"
          className="niks-btn"
          onClick={handleRegenerate}
          disabled={!activeQuestion || !sessionId || isRegenerating || niksStatus === 'OFFLINE'}
        >
          <RefreshCw size={13} />
          {isRegenerating ? 'Regenerating…' : 'Regenerate'}
        </button>
      </div>
    </aside>
  );
}
