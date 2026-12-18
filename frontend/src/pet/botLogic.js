/**
 * Pure state-machine & formatting helpers for the NIKS floating pet.
 * Zero React or context imports; all time-based logic uses an explicit `now` timestamp.
 */

export const MOOD_PRIORITY = [
  'error',
  'noticed',
  'speaking',
  'thinking',
  'happy',
  'hearing',
  'listening',
  'idle',
  'sleepy',
];

export const TIMINGS = {
  HEARING_ON_MS: 150,
  HEARING_OFF_MS: 900,
  PARTIAL_SPEECH_MS: 1200,
  NOTICED_MS: 1200,
  HAPPY_MS: 2500,
  MIN_DWELL_MS: 700,
  SLEEPY_IDLE_MS: 45000,
  WAKE_UP_MS: 200,
};

export const DISPLAY_TEXT_CAP = 600;
export const FULL_TEXT_CAP = 4000;

export function createInitialBotState(now = 0) {
  return {
    mood: 'idle',
    moodEnteredAt: now,
    lastActivityAt: now,
    speechAboveSince: null,
    lastSpeechAt: null,
    lastPartialAt: null,
    noticedUntil: 0,
    happyUntil: 0,
    wakeTargetMood: null,
    wakeUntil: 0,
    lastQuestionKey: null,
    lastCompletedKey: null,
  };
}

export function deriveMood({
  status,
  streaming,
  preparing,
  recording,
  hearing,
  noticed,
  justCompleted,
  sleepy,
}) {
  if (status === 'ERROR') return 'error';
  if (noticed) return 'noticed';
  if (streaming) return 'speaking';
  if (preparing || status === 'TRANSCRIBING' || status === 'GENERATING_SUMMARY') return 'thinking';
  if (justCompleted) return 'happy';
  if (hearing) return 'hearing';
  if (recording) return 'listening';
  if (sleepy) return 'sleepy';
  return 'idle';
}

export function botReducer(state, event, now) {
  let next = { ...state };

  if (event.type === 'LEVEL') {
    const level = Number(event.level) || 0;
    if (level > 0.12) {
      if (next.speechAboveSince === null) next.speechAboveSince = now;
      if (now - next.speechAboveSince >= TIMINGS.HEARING_ON_MS) {
        next.lastSpeechAt = now;
        next.lastActivityAt = now;
      }
    } else {
      next.speechAboveSince = null;
    }
  } else if (event.type === 'PARTIAL') {
    if (event.text) {
      next.lastPartialAt = now;
      next.lastActivityAt = now;
    }
  } else if (event.type === 'QUESTION') {
    const key = (event.key || '').trim();
    if (key && key !== next.lastQuestionKey) {
      next.lastQuestionKey = key;
      next.noticedUntil = now + TIMINGS.NOTICED_MS;
      next.lastActivityAt = now;
    }
  } else if (event.type === 'COMPLETED') {
    const key = event.key;
    if (key && key !== next.lastCompletedKey) {
      next.lastCompletedKey = key;
      next.happyUntil = now + TIMINGS.HAPPY_MS;
      next.lastActivityAt = now;
    }
  } else if (event.type === 'SESSION') {
    if (event.recording || event.streaming || event.preparing || event.status === 'ERROR') {
      next.lastActivityAt = now;
    }
  }

  const sessionSignals = event.session || {};
  const hearingFromLevel =
    next.lastSpeechAt !== null && now - next.lastSpeechAt < TIMINGS.HEARING_OFF_MS;
  const hearingFromPartial =
    next.lastPartialAt !== null && now - next.lastPartialAt < TIMINGS.PARTIAL_SPEECH_MS;
  const hearing = Boolean(sessionSignals.recording && (hearingFromLevel || hearingFromPartial));

  const noticed = now < next.noticedUntil;
  const justCompleted = now < next.happyUntil;
  const isActiveSession = Boolean(
    sessionSignals.recording ||
      sessionSignals.streaming ||
      sessionSignals.preparing ||
      sessionSignals.status === 'ERROR' ||
      noticed ||
      justCompleted
  );
  const sleepy = !isActiveSession && now - next.lastActivityAt >= TIMINGS.SLEEPY_IDLE_MS;

  const targetMood = deriveMood({
    status: sessionSignals.status,
    streaming: Boolean(sessionSignals.streaming),
    preparing: Boolean(sessionSignals.preparing),
    recording: Boolean(sessionSignals.recording),
    hearing,
    noticed,
    justCompleted,
    sleepy,
  });

  // 200ms wake-up transition from sleepy -> idle before entering targetMood
  if (next.mood === 'sleepy' && targetMood !== 'sleepy') {
    next.mood = 'idle';
    next.moodEnteredAt = now;
    next.wakeTargetMood = targetMood;
    next.wakeUntil = now + TIMINGS.WAKE_UP_MS;
    return next;
  }

  if (next.wakeTargetMood && now < next.wakeUntil && targetMood !== 'error' && targetMood !== 'noticed') {
    return next;
  }
  next.wakeTargetMood = null;

  if (targetMood !== next.mood) {
    const bypassDwell = targetMood === 'error' || targetMood === 'noticed';
    const dwelledEnough = now - next.moodEnteredAt >= TIMINGS.MIN_DWELL_MS;
    if (bypassDwell || dwelledEnough) {
      next.mood = targetMood;
      next.moodEnteredAt = now;
    }
  }

  return next;
}

export function stripMarkdown(input) {
  return String(input || '')
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-z]*\n?/gi, '').replace(/```/g, ''))
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function truncateText(text, maxLen) {
  if (!text || text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1).trimEnd()}…`;
}

export function buildBubble({
  niksStatus,
  candidateQuestion,
  confirmedQuestion,
  contextStatus,
  streamingResponses = [],
}) {
  const latest = streamingResponses.length
    ? streamingResponses[streamingResponses.length - 1]
    : null;

  if (niksStatus === 'ERROR' || latest?.status === 'error') {
    const fullText = stripMarkdown(latest?.text || 'NIKS encountered a backend or session error.');
    return {
      id: `err-${latest?.response_id || 'status'}`,
      kind: 'error',
      title: truncateText(stripMarkdown(latest?.question || 'Session error'), 90),
      text: truncateText(fullText, DISPLAY_TEXT_CAP),
      fullText: truncateText(fullText, FULL_TEXT_CAP),
      status: 'Error',
    };
  }

  if (latest?.status === 'streaming') {
    const fullText = stripMarkdown(latest.text || '');
    return {
      id: latest.response_id || 'streaming',
      kind: 'streaming',
      title: truncateText(stripMarkdown(latest.question || confirmedQuestion || 'Suggested answer'), 90),
      text: truncateText(fullText, DISPLAY_TEXT_CAP),
      fullText: truncateText(fullText, FULL_TEXT_CAP),
      status: 'Writing answer…',
    };
  }

  if (latest?.status === 'completed' && latest.text) {
    const fullText = stripMarkdown(latest.text);
    return {
      id: latest.response_id || 'answer',
      kind: 'answer',
      title: truncateText(stripMarkdown(latest.question || confirmedQuestion || 'Suggested answer'), 90),
      text: truncateText(fullText, DISPLAY_TEXT_CAP),
      fullText: truncateText(fullText, FULL_TEXT_CAP),
      status: 'Answer ready',
    };
  }

  if (contextStatus === 'preparing') {
    const q = stripMarkdown(confirmedQuestion || candidateQuestion || 'Preparing context…');
    return {
      id: `prep-${q}`,
      kind: 'preparing',
      title: truncateText(q, 90),
      text: '',
      fullText: '',
      status: 'Preparing context…',
    };
  }

  if (candidateQuestion || confirmedQuestion) {
    const q = stripMarkdown(confirmedQuestion || candidateQuestion);
    return {
      id: `q-${q}`,
      kind: 'question',
      title: truncateText(q, 90),
      text: '',
      fullText: '',
      status: 'Question detected',
    };
  }

  return null;
}
