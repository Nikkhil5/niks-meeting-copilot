/**
 * Runtime verification of the "Launch NIKS" flow.
 *
 * This mounts the REAL app (same provider tree as index.js) in jsdom and
 * exercises the actual click flow — it is not a static/build check.
 *
 * What it verifies:
 *   1. Before launch, the NIKS avatar is NOT in the DOM.
 *   2. Clicking "Launch NIKS" makes the avatar appear.
 *   3. The avatar is positioned in the bottom-right (inline left/top in px).
 *   4. The HUD starts CLOSED (no is-open) even though the avatar is visible.
 *   5. Clicking the avatar OPENS the HUD.
 *   6. Clicking the avatar again CLOSES the HUD, and the avatar REMAINS visible.
 *
 * Note: jsdom has no layout/paint engine, so this proves DOM + state logic and
 * the inline positioning coordinates — not pixel-level painting.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';

import App from './App';
import { MeetingSessionProvider } from './context/MeetingSessionContext';
import { NiksProvider } from './context/NiksContext';
import { CrossTabProvider } from './context/CrossTabContext';

function renderApp() {
  return render(
    <MeetingSessionProvider>
      <NiksProvider>
        <CrossTabProvider>
          <App />
        </CrossTabProvider>
      </NiksProvider>
    </MeetingSessionProvider>
  );
}

test('Launch NIKS shows the avatar bottom-right; avatar toggles the HUD; closing HUD keeps avatar', async () => {
  const { container } = renderApp();

  // App gates behind an "initializing" spinner; wait for the idle screen.
  const launchBtn = await screen.findByRole('button', { name: /launch niks/i });

  // 1. Avatar absent before launch.
  expect(container.querySelector('.niks-avatar')).toBeNull();

  // 2. Click Launch NIKS.
  fireEvent.click(launchBtn);

  // Avatar now present.
  const avatar = await waitFor(() => {
    const el = container.querySelector('.niks-avatar');
    expect(el).not.toBeNull();
    return el;
  });

  // 3. Avatar positioned bottom-right via inline styles (jsdom viewport 1024x768).
  const left = parseInt(avatar.style.left, 10);
  const top = parseInt(avatar.style.top, 10);
  expect(Number.isNaN(left)).toBe(false);
  expect(Number.isNaN(top)).toBe(false);
  expect(left).toBeGreaterThanOrEqual(800); // right side of a 1024px-wide viewport
  expect(top).toBeGreaterThanOrEqual(600);  // bottom of a 768px-tall viewport

  // 4. HUD present but CLOSED initially.
  const hud = container.querySelector('.niks-hud');
  expect(hud).not.toBeNull();
  expect(hud).not.toHaveClass('is-open');

  // 5. Click avatar -> HUD opens.
  fireEvent.click(avatar);
  await waitFor(() => {
    expect(container.querySelector('.niks-hud')).toHaveClass('is-open');
  });

  // 6. Click avatar again -> HUD closes, avatar still present.
  fireEvent.click(avatar);
  await waitFor(() => {
    expect(container.querySelector('.niks-hud')).not.toHaveClass('is-open');
  });
  expect(container.querySelector('.niks-avatar')).not.toBeNull();
});

test('avatar visibility is gated on activation only, never on the HUD open state', async () => {
  const { container } = renderApp();
  const launchBtn = await screen.findByRole('button', { name: /launch niks/i });
  fireEvent.click(launchBtn);

  const avatar = await waitFor(() => {
    const el = container.querySelector('.niks-avatar');
    expect(el).not.toBeNull();
    return el;
  });

  // Open then close the HUD; the avatar must survive both transitions.
  fireEvent.click(avatar);
  await waitFor(() => expect(container.querySelector('.niks-hud')).toHaveClass('is-open'));
  expect(container.querySelector('.niks-avatar')).not.toBeNull();

  // Close via the panel's Close (Esc) control inside the open HUD.
  const openHud = container.querySelector('.niks-hud');
  const closeBtn = within(openHud).getByRole('button', { name: /close panel/i });
  fireEvent.click(closeBtn);
  await waitFor(() => expect(container.querySelector('.niks-hud')).not.toHaveClass('is-open'));

  // Avatar remains after the HUD is closed.
  expect(container.querySelector('.niks-avatar')).not.toBeNull();
});
