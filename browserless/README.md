# Browserless example

Minimal Playwright workflow that connects to a Browserless managed browser over CDP.

## Setup

1. Create a Browserless account and copy the API token from the dashboard: https://browserless.io/account/
2. Add the token to the project root `.env` (never commit it):

   ```bash
   BROWSERLESS_TOKEN=your_token_here
   ```

   `BROWSERLESS_TOKEN` is declared empty in `.env.example`.
3. Install dependencies and run:

   ```bash
   cd browserless
   npm install
   npm start
   ```

The example opens `https://example.com` in the remote browser and prints its title. Pass a URL to check another page:

```bash
npm start -- https://example.com
```

## Notes

- Default endpoint: `wss://production-sfo.browserless.io` (US West). Set `BROWSERLESS_ENDPOINT` in `.env` for another region.
- The script reads `BROWSERLESS_TOKEN` from the environment (root `.env` is loaded automatically).
- Uses `playwright-core` with `chromium.connectOverCDP()` as recommended in the Browserless quick start: https://docs.browserless.io/baas/quick-start
