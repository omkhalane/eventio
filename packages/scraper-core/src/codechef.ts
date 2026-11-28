import type { ScrapedEventRecord } from './types.js';
import { collectAnchors, createBrowser, createPage } from './browser.js';
import { cleanText, uniqueBy } from './utils.js';
import { writeScraperOutput } from './output.js';

const CODECHEF_URL = 'https://www.codechef.com/contests';

const parseCodeChefDate = (value: string) => {
  const match = value.match(
    /([A-Za-z]+),\s+(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+),\s+(\d{4})\s+at\s+(\d{1,2}):(\d{2})\s+HRS\s+\(IST\)/i,
  );
  if (!match) {
    return null;
  }

  const monthLookup: Record<string, number> = {
    january: 0,
    february: 1,
    march: 2,
    april: 3,
    may: 4,
    june: 5,
    july: 6,
    august: 7,
    september: 8,
    october: 9,
    november: 10,
    december: 11,
  };

  const month = monthLookup[match[3].toLowerCase()];
  if (month === undefined) {
    return null;
  }

  const utc = Date.UTC(
    Number(match[4]),
    month,
    Number(match[2]),
    Number(match[5]),
    Number(match[6]),
  );
  return new Date(utc - 5.5 * 60 * 60 * 1000);
};

const getContestLinks = async () => {
  const browser = await createBrowser();
  const page = await createPage(browser);

  try {
    await page.goto(CODECHEF_URL, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    let previousHeight = 0;
    for (let iteration = 0; iteration < 60; iteration++) {
      await page.mouse.wheel(0, 20_000);
      await page.waitForTimeout(1000);
      const currentHeight = await page.evaluate(() => document.body.scrollHeight);
      if (currentHeight === previousHeight) {
        break; // No more content loaded
      }
      previousHeight = currentHeight;
    }

    const anchors = await collectAnchors(page);
    return uniqueBy(
      anchors.filter((anchor) => {
        try {
          const url = new URL(anchor.href);
          const isCodeChef = url.hostname === 'www.codechef.com' || url.hostname === 'codechef.com';
          const path = url.pathname;
          const looksLikeContest = /^\/[A-Za-z0-9][A-Za-z0-9_-]*$/.test(path);
          const isUtilityRoute =
            path.startsWith('/contest') ||
            path.startsWith('/practice') ||
            path.startsWith('/roadmap') ||
            path.startsWith('/skill-test') ||
            path.startsWith('/blogs') ||
            path.startsWith('/login') ||
            path.startsWith('/signup') ||
            path.startsWith('/compiler') ||
            path.startsWith('/ide');

          return isCodeChef && looksLikeContest && !isUtilityRoute;
        } catch {
          return false;
        }
      }),
      (anchor) => anchor.href,
    );
  } finally {
    await page.close();
    await browser.close();
  }
};

const fetchContestDetail = async (contestUrl: string, listingText: string) => {
  const browser = await createBrowser();
  const page = await createPage(browser);

  try {
    try {
      await page.goto(contestUrl, { waitUntil: 'domcontentloaded', timeout: 180_000 });
      await page.waitForTimeout(500);
    } catch {
      const fallbackTitle = cleanText(listingText || contestUrl);


      return {
        sourcePlatformId: 'codechef',
        sourceUrl: contestUrl,
        rawPayload: {
          platform: 'codechef',
          title: fallbackTitle,
          description: fallbackTitle,
          startTime: null,
          endTime: null,
          canonicalUrl: contestUrl,
          contestCode: new URL(contestUrl).pathname.replace(/^\//, ''),
        },
      };
    }

    const bodyText = cleanText(await page.locator('body').innerText());
    const h1Count = await page.locator('h1').count();
    const h1Text = h1Count > 0 ? await page.locator('h1').first().textContent() : null;
    const title = cleanText(
      h1Text || (await page.title().catch(() => '')) || listingText || contestUrl,
    );

    const startText = bodyText.match(/Start Date:\s*(.+?)\s+End Date:/i)?.[1] || '';
    const endText = bodyText.match(/End Date:\s*(.+?)\s+Check your timezone/i)?.[1] || '';


    const startTime =
      parseCodeChefDate(startText);
    const endTime = parseCodeChefDate(endText);

    return {
      sourcePlatformId: 'codechef',
      sourceUrl: contestUrl,
      rawPayload: {
        platform: 'codechef',
        title,
        description: cleanText(bodyText.slice(0, 4000)),
        startTime: startTime ? startTime.toISOString() : null,
        endTime: endTime ? endTime.toISOString() : null,
        canonicalUrl: contestUrl,
        contestCode: new URL(contestUrl).pathname.replace(/^\//, ''),
      },
    };
  } finally {
    await page.close();
    await browser.close();
  }
};

export async function scrapeCodechef(): Promise<ScrapedEventRecord[]> {
  const listingLinks = await getContestLinks();

  const results: ScrapedEventRecord[] = [];
  for (let i = 0; i < listingLinks.length; i += 4) {
    const batch = await Promise.all(listingLinks.slice(i, i + 4).map(anchor => fetchContestDetail(anchor.href, anchor.text)));
    results.push(...batch);
  }
  return results;
}
