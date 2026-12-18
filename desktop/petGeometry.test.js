'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  WINDOW_SIZE,
  BOT_SIZE,
  clampBotPosition,
  computeAnchor,
  computeWindowBounds,
} = require('./petGeometry');

const PRIMARY = { x: 0, y: 0, width: 1440, height: 900 };
const SECOND = { x: 1440, y: 0, width: 1920, height: 1080 };

test('bottom-right default anchors right/bottom and keeps bot at exact position', () => {
  const bot = { x: 1320, y: 770 };
  const b = computeWindowBounds(bot, PRIMARY);
  assert.deepEqual(b.anchor, { h: 'right', v: 'bottom' });
  assert.equal(b.x + (WINDOW_SIZE.width - BOT_SIZE.width), bot.x);
  assert.equal(b.y + (WINDOW_SIZE.height - BOT_SIZE.height), bot.y);
});

test('near top-left edge flips anchor to left/top without moving bot on screen', () => {
  const bot = { x: 40, y: 30 };
  const b = computeWindowBounds(bot, PRIMARY);
  assert.deepEqual(b.anchor, { h: 'left', v: 'top' });
  assert.equal(b.x, bot.x);
  assert.equal(b.y, bot.y);
});

test('bot on-screen position is invariant across anchor flip', () => {
  const beforeFlip = { x: 245, y: 200 };
  const afterFlip = { x: 235, y: 200 };
  const b1 = computeWindowBounds(beforeFlip, PRIMARY);
  const b2 = computeWindowBounds(afterFlip, PRIMARY);
  assert.equal(b1.anchor.h, 'right');
  assert.equal(b2.anchor.h, 'left');
  const botScreenX1 = b1.x + (b1.anchor.h === 'right' ? WINDOW_SIZE.width - BOT_SIZE.width : 0);
  const botScreenX2 = b2.x + (b2.anchor.h === 'right' ? WINDOW_SIZE.width - BOT_SIZE.width : 0);
  assert.equal(botScreenX1, beforeFlip.x);
  assert.equal(botScreenX2, afterFlip.x);
});

test('clamps and anchors correctly on a second display', () => {
  const clamped = clampBotPosition(1450, 10, SECOND);
  assert.equal(clamped.x, 1450);
  assert.equal(clamped.y, 10);
  const anchor = computeAnchor(clamped, SECOND);
  assert.deepEqual(anchor, { h: 'left', v: 'top' });
});
