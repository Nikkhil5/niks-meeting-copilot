import React, { useEffect, useMemo, useState } from 'react';
import { useMeetingSession } from '../../context/MeetingSessionContext';

// Suggestion card pinned in the waveform bar. The floating mascot is drawn by
// NiksCompanion at the bottom-right corner, so this card shows only the latest
// answer/question and never draws a second bot.
export default function WorkspaceBot() {
  const {
    streamingResponses = [],
    candidateQuestion,
    confirmedQuestion,
    contextStatus,
    niksStatus,
    isPaused,
  } = useMeetingSession();

  const [dismissedKey, setDismissedKey] = useState(null);
  // In Electron the main process decides which bot is visible. Start hidden
  // until it confirms the dashboard is active, so the card never shows while
  // the desktop pet is floating outside.
  const isElectronDashboard =
    typeof window !== 'undefined' && Boolean(window.niksDesktop?.isElectron);
  const [dashboardActive, setDashboardActive] = useState(!isElectronDashboard);

  useEffect(() => {
    const desktop = typeof window !== 'undefined' ? window.niksDesktop : null;
    if (!desktop?.isElectron) return undefined;
    let mounted = true;
    desktop.getDashboardActive?.().then((active) => {
      if (mounted && typeof active === 'boolean') setDashboardActive(active);
    }).catch(() => {});
    const unsub = desktop.onDashboardActive?.((_event, active) => {
      const next = typeof _event === 'boolean' ? _event : active;
      if (mounted) setDashboardActive(Boolean(next));
    });
    const onBlur = () => { if (mounted) setDashboardActive(false); };
    window.addEventListener('blur', onBlur);
    return () => {
      mounted = false;
      window.removeEventListener('blur', onBlur);
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  const latest = streamingResponses.length
    ? streamingResponses[streamingResponses.length - 1]
    : null;

  const suggestion = useMemo(() => {
    if (niksStatus === 'ERROR' || latest?.status === 'error') {
      return {
        key: `err-${latest?.response_id || 'status'}`,
        tone: 'error',
        title: latest?.question || 'Something went wrong',
        text: latest?.text || 'NIKS hit an error. Check the backend.',
      };
    }
    if (latest?.status === 'streaming') {
      return {
        key: latest.response_id,
        tone: 'thinking',
        title: latest.question || 'Suggested answer',
        text: latest.text || 'Writing answer…',
      };
    }
    if (latest?.status === 'completed') {
      return {
        key: latest.response_id,
        tone: 'success',
        title: latest.question || 'Suggested answer',
        text: latest.text || '',
      };
    }
    if (contextStatus === 'preparing') {
      return {
        key: `prep-${confirmedQuestion || candidateQuestion || ''}`,
        tone: 'thinking',
        title: 'Preparing context',
        text: confirmedQuestion || candidateQuestion || 'Looking up meeting knowledge…',
      };
    }
    if (candidateQuestion) {
      return {
        key: `cand-${candidateQuestion}`,
        tone: 'info',
        title: 'Possible question',
        text: candidateQuestion,
      };
    }
    if (isPaused) {
      return { key: 'paused', tone: 'info', title: 'Paused', text: 'Recording is paused.' };
    }
    return null;
  }, [latest, contextStatus, confirmedQuestion, candidateQuestion, niksStatus, isPaused]);

  // Finished/error cards slide away on their own; streaming stays visible.
  useEffect(() => {
    if (!suggestion || suggestion.tone === 'thinking') return undefined;
    const id = setTimeout(
      () => setDismissedKey(suggestion.key),
      suggestion.tone === 'success' ? 9000 : 7000
    );
    return () => clearTimeout(id);
  }, [suggestion]);

  const showSuggestion = Boolean(suggestion && suggestion.key !== dismissedKey);

  if (isElectronDashboard && !dashboardActive) {
    return null;
  }
  if (!showSuggestion) {
    return null;
  }

  const icon =
    suggestion.tone === 'success' ? (
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.16" />
        <path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ) : suggestion.tone === 'error' ? (
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="currentColor" />
        <line x1="12" y1="7" x2="12" y2="13" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="12" cy="16.5" r="1.3" fill="#fff" />
      </svg>
    ) : suggestion.tone === 'thinking' ? (
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" className="niks-suggest__spin">
        <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="2.4" opacity="0.22" />
        <path d="M12 4a8 8 0 0 1 8 8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
    ) : (
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.16" />
        <path d="M9.5 9.5a2.6 2.6 0 1 1 3.7 2.3c-.8.4-1.2.9-1.2 1.7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        <circle cx="12" cy="16.6" r="1.2" fill="currentColor" />
      </svg>
    );

  if (typeof window !== 'undefined' && window.niksDesktop?.isElectron) {
    return null;
  }

  return (
    <div className="niks-wsbot" data-testid="niks-workspace-bot">
      <div
        key={suggestion.key}
        className={`niks-suggest niks-suggest--${suggestion.tone}`}
        role="status"
        aria-live="polite"
        data-testid="niks-suggestion"
      >
        <span className="niks-suggest__icon" aria-hidden="true">{icon}</span>
        <div className="niks-suggest__body">
          <div className="niks-suggest__title">{suggestion.title}</div>
          <div className="niks-suggest__text">{suggestion.text}</div>
        </div>
      </div>
    </div>
  );
}
