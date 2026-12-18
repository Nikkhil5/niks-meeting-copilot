import {
  TIMINGS,
  createInitialBotState,
  deriveMood,
  botReducer,
  buildBubble,
  stripMarkdown,
} from './botLogic';

describe('deriveMood priority', () => {
  test('orders error > noticed > speaking > thinking > happy > hearing > listening > idle > sleepy', () => {
    expect(
      deriveMood({
        status: 'ERROR',
        noticed: true,
        streaming: true,
        preparing: true,
        justCompleted: true,
        hearing: true,
        recording: true,
        sleepy: true,
      })
    ).toBe('error');

    expect(
      deriveMood({
        status: 'RECORDING',
        noticed: true,
        streaming: true,
        preparing: true,
        justCompleted: true,
        hearing: true,
        recording: true,
      })
    ).toBe('noticed');

    expect(deriveMood({ streaming: true, preparing: true, recording: true })).toBe('speaking');
    expect(deriveMood({ preparing: true, justCompleted: true, recording: true })).toBe('thinking');
    expect(deriveMood({ justCompleted: true, hearing: true, recording: true })).toBe('happy');
    expect(deriveMood({ hearing: true, recording: true })).toBe('hearing');
    expect(deriveMood({ recording: true })).toBe('listening');
    expect(deriveMood({ sleepy: false })).toBe('idle');
    expect(deriveMood({ sleepy: true })).toBe('sleepy');
  });
});

describe('botReducer timing, hysteresis, dwell, and sleepy', () => {
  test('hearing hysteresis requires 150ms above 0.12 and stays on for 900ms silence', () => {
    let s = createInitialBotState(0);
    const session = { recording: true, status: 'RECORDING' };

    // Bypass initial dwell by advancing past 700ms
    s = botReducer(s, { type: 'SESSION', session }, 800);
    expect(s.mood).toBe('listening');

    // Brief spike < 150ms does not trigger hearing
    s = botReducer(s, { type: 'LEVEL', level: 0.3, session }, 900);
    s = botReducer(s, { type: 'LEVEL', level: 0.3, session }, 1000);
    expect(s.mood).toBe('listening');

    // Sustained >= 150ms triggers hearing once 700ms dwell from t=800 elapses
    s = botReducer(s, { type: 'LEVEL', level: 0.3, session }, 1550);
    expect(s.mood).toBe('hearing');

    // Silence < 900ms keeps hearing
    s = botReducer(s, { type: 'LEVEL', level: 0.01, session }, 2300);
    expect(s.mood).toBe('hearing');

    // Silence >= 900ms returns to listening
    s = botReducer(s, { type: 'LEVEL', level: 0.01, session }, 2500);
    expect(s.mood).toBe('listening');
  });

  test('minimum dwell of 700ms prevents flicker, except error and noticed', () => {
    let s = createInitialBotState(0);
    s = botReducer(s, { type: 'SESSION', session: { recording: true } }, 100);
    expect(s.mood).toBe('idle'); // < 700ms dwell

    s = botReducer(s, { type: 'SESSION', session: { recording: true } }, 750);
    expect(s.mood).toBe('listening');

    // noticed bypasses 700ms dwell immediately
    s = botReducer(s, { type: 'QUESTION', key: 'What is RAG?', session: { recording: true } }, 800);
    expect(s.mood).toBe('noticed');

    // error bypasses dwell immediately
    s = botReducer(s, { type: 'SESSION', session: { status: 'ERROR' } }, 850);
    expect(s.mood).toBe('error');
  });

  test('sleepy after 45s idle and wakes up via 200ms idle transition', () => {
    let s = createInitialBotState(0);
    s = botReducer(s, { type: 'SESSION', session: {} }, TIMINGS.SLEEPY_IDLE_MS + 10);
    expect(s.mood).toBe('sleepy');

    // Waking up goes to idle for 200ms before entering listening
    s = botReducer(s, { type: 'SESSION', session: { recording: true } }, 50000);
    expect(s.mood).toBe('idle');

    s = botReducer(s, { type: 'SESSION', session: { recording: true } }, 50750);
    expect(s.mood).toBe('listening');
  });
});

describe('buildBubble', () => {
  test('strips markdown, caps display text at 600 chars, and preserves fullText up to 4000', () => {
    const longBody = '**Answer:** ' + 'word '.repeat(200);
    const bubble = buildBubble({
      niksStatus: 'READY',
      confirmedQuestion: 'How does **NIKS** work?',
      streamingResponses: [
        { response_id: 'r1', status: 'completed', question: 'How does **NIKS** work?', text: longBody },
      ],
    });
    expect(bubble.kind).toBe('answer');
    expect(bubble.title).toBe('How does NIKS work?');
    expect(bubble.text.length).toBeLessThanOrEqual(600);
    expect(bubble.fullText.length).toBeGreaterThan(600);
    expect(bubble.fullText.length).toBeLessThanOrEqual(4000);
  });

  test('returns null when idle with no question or response', () => {
    expect(buildBubble({ niksStatus: 'ONLINE', streamingResponses: [] })).toBeNull();
  });
});
