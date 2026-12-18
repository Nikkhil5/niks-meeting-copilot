import { useEffect, useRef, useState } from 'react';
import { useMeetingSession } from '../context/MeetingSessionContext';
import { botReducer, buildBubble, createInitialBotState } from './botLogic';

const LEVEL_INTERVAL_MS = 80;
const BUBBLE_THROTTLE_MS = 100; // ~10 Hz
const TICK_MS = 150;

export default function BotBridge() {
  const {
    niksStatus,
    streamingResponses = [],
    candidateQuestion,
    confirmedQuestion,
    contextStatus,
    partialTranscript,
    isRecording,
    audioLevel = 0,
  } = useMeetingSession();

  const desktop = typeof window !== 'undefined' ? window.niksDesktop : null;
  const stateRef = useRef(createInitialBotState(Date.now()));
  const [mood, setMood] = useState('idle');

  const latest = streamingResponses.length
    ? streamingResponses[streamingResponses.length - 1]
    : null;
  const sessionSignals = {
    status: niksStatus,
    streaming: streamingResponses.some((r) => r.status === 'streaming'),
    preparing: contextStatus === 'preparing',
    recording: Boolean(isRecording),
  };

  const sessionRef = useRef(sessionSignals);
  sessionRef.current = sessionSignals;
  const levelRef = useRef(0);
  levelRef.current = audioLevel;

  const dispatch = (event) => {
    const next = botReducer(stateRef.current, { ...event, session: sessionRef.current }, Date.now());
    stateRef.current = next;
    setMood((prev) => (prev === next.mood ? prev : next.mood));
  };

  useEffect(() => {
    dispatch({ type: 'SESSION' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [niksStatus, contextStatus, isRecording, sessionSignals.streaming]);

  useEffect(() => {
    if (partialTranscript) dispatch({ type: 'PARTIAL', text: partialTranscript });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partialTranscript]);

  useEffect(() => {
    const q = confirmedQuestion || candidateQuestion;
    if (q) dispatch({ type: 'QUESTION', key: q });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmedQuestion, candidateQuestion]);

  useEffect(() => {
    const key = latest?.status === 'completed' ? latest.response_id : niksStatus === 'READY' ? 'summary' : null;
    if (key) dispatch({ type: 'COMPLETED', key });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest?.status, latest?.response_id, niksStatus]);

  useEffect(() => {
    if (!desktop) return undefined;
    const id = setInterval(() => {
      dispatch({ type: 'LEVEL', level: levelRef.current });
    }, TICK_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop]);

  useEffect(() => {
    desktop?.setBotState({ mood });
  }, [desktop, mood]);

  useEffect(() => {
    if (!desktop) return undefined;
    let last = -1;
    const id = setInterval(() => {
      const q = Math.round(Math.max(0, Math.min(1, levelRef.current)) * 10) / 10;
      if (q !== last) {
        last = q;
        desktop.setBotLevel(q);
      }
    }, LEVEL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [desktop]);

  // Throttled (~10 Hz) & deduped suggestion bubble publisher
  const lastBubbleSigRef = useRef('');
  const lastBubbleSentAtRef = useRef(0);
  useEffect(() => {
    if (!desktop?.setBotBubble) return;
    const bubble = buildBubble({
      niksStatus,
      candidateQuestion,
      confirmedQuestion,
      contextStatus,
      streamingResponses,
    });
    const sig = bubble ? `${bubble.id}|${bubble.kind}|${bubble.status}|${bubble.text}` : 'null';
    if (sig === lastBubbleSigRef.current) return;

    const now = Date.now();
    const isStreaming = bubble?.kind === 'streaming';
    if (isStreaming && now - lastBubbleSentAtRef.current < BUBBLE_THROTTLE_MS) {
      return;
    }
    lastBubbleSigRef.current = sig;
    lastBubbleSentAtRef.current = now;
    desktop.setBotBubble(bubble);
  }, [desktop, niksStatus, candidateQuestion, confirmedQuestion, contextStatus, streamingResponses]);

  return null;
}
