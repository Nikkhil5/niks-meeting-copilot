'use strict';

const WINDOW_SIZE = { width: 340, height: 300 };
const BOT_SIZE = { width: 100, height: 110, margin: 20 };

function defaultBotPosition(workArea) {
  return {
    x: workArea.x + workArea.width - BOT_SIZE.width - BOT_SIZE.margin,
    y: workArea.y + workArea.height - BOT_SIZE.height - BOT_SIZE.margin,
  };
}

function clampBotPosition(x, y, workArea) {
  const fallback = defaultBotPosition(workArea);
  const fx = Number.isFinite(x) ? x : fallback.x;
  const fy = Number.isFinite(y) ? y : fallback.y;
  return {
    x: Math.max(workArea.x, Math.min(workArea.x + workArea.width - BOT_SIZE.width, Math.round(fx))),
    y: Math.max(workArea.y, Math.min(workArea.y + workArea.height - BOT_SIZE.height, Math.round(fy))),
  };
}

function computeAnchor(botPos, workArea) {
  const spaceLeft = botPos.x - workArea.x;
  const spaceAbove = botPos.y - workArea.y;
  return {
    h: spaceLeft < WINDOW_SIZE.width - BOT_SIZE.width ? 'left' : 'right',
    v: spaceAbove < WINDOW_SIZE.height - BOT_SIZE.height ? 'top' : 'bottom',
  };
}

function computeWindowBounds(botPos, workArea) {
  const anchor = computeAnchor(botPos, workArea);
  const x = anchor.h === 'right'
    ? botPos.x - (WINDOW_SIZE.width - BOT_SIZE.width)
    : botPos.x;
  const y = anchor.v === 'bottom'
    ? botPos.y - (WINDOW_SIZE.height - BOT_SIZE.height)
    : botPos.y;
  return {
    x,
    y,
    width: WINDOW_SIZE.width,
    height: WINDOW_SIZE.height,
    anchor,
  };
}

module.exports = {
  WINDOW_SIZE,
  BOT_SIZE,
  defaultBotPosition,
  clampBotPosition,
  computeAnchor,
  computeWindowBounds,
};
