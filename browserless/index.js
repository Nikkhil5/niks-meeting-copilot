import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { chromium } from "playwright-core";

// Load project root .env (existing env vars take precedence).
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../.env"), quiet: true });

const token = process.env.BROWSERLESS_TOKEN;
if (!token) {
  console.error("BROWSERLESS_TOKEN is not set. Add it to the project .env file.");
  process.exit(1);
}

// Browserless endpoint (US West by default). Override with BROWSERLESS_ENDPOINT for other regions.
const endpoint = process.env.BROWSERLESS_ENDPOINT || "wss://production-sfo.browserless.io";
const targetUrl = process.argv[2] || "https://example.com";

async function getPageTitle() {
  // Connect to Browserless using CDP (recommended method).
  const browser = await chromium.connectOverCDP(`${endpoint}?token=${encodeURIComponent(token)}`);
  try {
    // Use the default context. newContext() doesn't inherit launch settings.
    const context = browser.contexts()[0];
    const page = await context.newPage();
    await page.goto(targetUrl, { waitUntil: "domcontentloaded" });
    const title = await page.title();
    console.log(`The page's title is: ${title}`);
  } finally {
    await browser.close();
  }
}

getPageTitle().catch((error) => {
  console.error("Browserless run failed:", error.message);
  process.exit(1);
});
