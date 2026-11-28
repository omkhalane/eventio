import { createBrowser, createPage } from './browser.js';
import type { ScrapedEventRecord } from './types.js';

import { parseUpcomingDate } from './hackerrankDate.js';

export async function scrapeHackerrank(): Promise<ScrapedEventRecord[]> {
  const browser = await createBrowser();
  try {
    const page = await createPage(browser);
    await page.goto('https://www.hackerrank.com/contests', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.getByRole('heading', { name: /upcoming contests/i }).waitFor({ timeout: 20000 });
    const headings = page.locator('h3');
    const events: ScrapedEventRecord[] = [];
    for (let i = 0; i < await headings.count(); i++) {
      const heading = headings.nth(i);
      const title = (await heading.innerText()).trim();
      let card = heading.locator('..');
      for (let depth = 0; depth < 6; depth++) {
        const text = await card.innerText();
        if (await card.locator('h3').count() > 1) break;
        const startTime = parseUpcomingDate(text);
        const link = card.getByRole('link', { name: /register now|learn more/i }).first();
        if (startTime && await link.count()) {
          const href = await link.getAttribute('href');
          if (href && title) {
            const sourceUrl = new URL(href, page.url()).href;
            events.push({ sourcePlatformId: 'hackerrank', sourceUrl, rawPayload: { title, startTime, description: text.slice(0, 1000), canonicalUrl: sourceUrl } });
          }
          break;
        }
        card = card.locator('..');
      }
    }
    return events;
  } finally { await browser.close(); }
}
