import React, { useState, useEffect } from 'react';
import { Check, Copy, BookmarkPlus, RefreshCw } from 'lucide-react';
import { useMeetingSession } from '../../context/MeetingSessionContext';
import { niksApi } from '../../services/niksApi';

export default function AnswerPanel({ className = '' }) {
  const {
    sessionId,
    confirmedQuestion,
    candidateQuestion,
    contextStatus,
    streamingResponses,
    niksStatus,
    handleSessionEvent,
  } = useMeetingSession();

  const [highlightQuestion, setHighlightQuestion] = useState(false);
  const [copied, setCopied] = useState(false);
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
      ? 'Generating answer…'
      : latestAnswer.status === 'cancelled'
      ? 'Cancelled'
      : latestAnswer.status === 'error'
      ? 'Error generating answer'
      : 'Answer ready'
    : contextStatus === 'preparing'
    ? 'Preparing context…'
    : contextStatus === 'ready'
    ? 'Context ready'
    : 'Listening for questions';

  const handleCopy = async () => {
    if (!latestAnswer?.text) return;
    try {
      await navigator.clipboard?.writeText(latestAnswer.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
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
      className={`niks-panel niks-panel--hud-accent ${className}`}
      aria-label="Suggested Answer"
      data-testid="ai-answers-panel"
    >
      <div className="niks-panel__head">
        <div>
          <h2 className="niks-panel__title">Suggested Answer</h2>
          <p className="text-[11px] niks-mono text-[#8a8fa3] m-0 mt-0.5">{statusText}</p>
        </div>
      </div>

      <div className="niks-panel__body">
        {/* Detected Question */}
        <div
          className={`niks-question-box ${highlightQuestion ? 'niks-question-box--highlight' : ''}`}
        >
          <span className="text-[11px] niks-mono uppercase tracking-wider text-[#8a8fa3] block mb-1">
            Detected Question
          </span>
          <p className="text-sm font-medium text-[#f2efe8] m-0">
            {activeQuestion || 'No question detected yet.'}
          </p>
        </div>

        {/* Stage Indicator (real backend events only) */}
        <div className="flex flex-col gap-1.5 px-3 py-2.5 rounded-lg bg-[#171510] border border-[rgba(138,143,163,0.18)]">
          <StageRow
            label="Preparing context"
            done={stagePrepDone}
            active={contextStatus === 'preparing'}
          />
          <StageRow
            label="Context ready"
            done={stageReadyDone}
            active={contextStatus === 'ready' && !latestAnswer}
          />
          <StageRow
            label="Generating answer"
            done={stageGenDone}
            active={stageGenActive}
          />
        </div>

        {/* Streaming Answer Bubble */}
        {!latestAnswer ? (
          <div className="flex-1 flex items-center justify-center text-center text-sm text-[#8a8fa3] py-6">
            Suggested answers will stream here when a question is detected.
          </div>
        ) : (
          <div
            data-testid={`workspace-answer-${latestAnswer.response_id}`}
            className="p-3.5 rounded-xl text-sm leading-relaxed text-[#f2efe8]"
            style={{
              background: '#171510',
              border:
                latestAnswer.status === 'error'
                  ? '1px solid rgba(239, 68, 68, 0.5)'
                  : '1px solid rgba(167, 139, 250, 0.35)',
            }}
          >
            <span>{latestAnswer.text}</span>
            {latestAnswer.status === 'streaming' && (
              <span className="niks-caret" aria-hidden="true" />
            )}
          </div>
        )}

        {regenError && <p className="text-xs text-[#fca5a5] m-0">{regenError}</p>}
      </div>

      <div className="p-3 border-t border-[rgba(138,143,163,0.2)] bg-[#171510] flex items-center gap-2 flex-wrap">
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
          disabled
          title="Save to Notes is disabled: no backend notes endpoint exists"
        >
          <BookmarkPlus size={13} />
          Save to Notes
        </button>

        <button
          type="button"
          className="niks-btn"
          onClick={handleRegenerate}
          disabled={!activeQuestion || !sessionId || isRegenerating || niksStatus === 'OFFLINE'}
          title={
            !activeQuestion
              ? 'No question available to regenerate'
              : niksStatus === 'OFFLINE'
              ? 'Backend is offline'
              : 'Regenerate answer'
          }
        >
          <RefreshCw size={13} />
          {isRegenerating ? 'Regenerating…' : 'Regenerate'}
        </button>
      </div>
    </aside>
  );
}

function StageRow({ label, done, active }) {
  return (
    <div className="flex items-center justify-between text-xs">
      <span style={{ color: done || active ? '#f2efe8' : '#8a8fa3' }}>{label}</span>
      {done ? (
        <Check size={13} className="text-[#22c55e]" />
      ) : active ? (
        <span className="niks-stage-dot" />
      ) : (
        <span className="w-1.5 h-1.5 rounded-full bg-[rgba(138,143,163,0.35)]" />
      )}
    </div>
  );
}
