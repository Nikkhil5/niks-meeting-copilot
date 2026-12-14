# NIKS Desktop (Electron)

The NIKS desktop app has one dashboard window and one independent floating bot.

## Bot behaviour

- **Dashboard active** (visible and focused): the robot is drawn **inside** the
  dashboard window. No second robot.
- **Dashboard minimized, hidden, closed, or another app in front**: the robot
  floats above every application.
- The bot window has no parent. The dashboard can never hide, minimize or close it.
- macOS: the bot is a `panel` window at the `floating` level and is visible on
  all Spaces, including full-screen Spaces.
- Position is kept inside the visible work area of the nearest display.
- `Alt+N` or the tray menu shows/hides the bot. This is the only way to hide it.

## Prerequisites

- Backend on `http://127.0.0.1:8000`.
- LiveKit agent running. Without it there is no live transcript:
  ```bash
  cd backend && ../venv/bin/python -m agents.entrypoint
  ```
- Node.js 18+.

## Run in development

From `frontend/`:
```bash
npm run electron:dev
```

This starts the React dev server and the Electron app together.

## Build for Windows

From `frontend/`:
```bash
npm run electron:build
```

Output is written to `desktop/dist/`.
