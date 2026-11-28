import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { closeDb, db, eq, events, sql } from '@eventio/db';

import { scrapeAtcoder } from '../../../../packages/scraper-core/src/atcoder.js';
import { scrapeCodechef } from '../../../../packages/scraper-core/src/codechef.js';
import { scrapeDevpost } from '../../../../packages/scraper-core/src/devpost.js';
import { scrapeGeeksforgeeks } from '../../../../packages/scraper-core/src/geeksforgeeks.js';
import { scrapeHackerrank } from '../../../../packages/scraper-core/src/hackerrank.js';
import { scrapeMlh } from '../../../../packages/scraper-core/src/mlh.js';
import { NormalizedEventSchema } from '../../../../packages/scraper-core/src/schema.js';
import { scrapeUnstop } from '../../../../packages/scraper-core/src/unstop.js';
import { normalizeEvent } from './normalizer.js';

async function request(url: string, init?: RequestInit) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' from ' + new URL(url).hostname);
  return res.json();
}

const scrapers: Record<string, () => Promise<any[]>> = {
  atcoder: scrapeAtcoder,
  codechef: scrapeCodechef,
  devpost: scrapeDevpost,
  geeksforgeeks: scrapeGeeksforgeeks,
  mlh: scrapeMlh,
  hackerrank: scrapeHackerrank,
  unstop: scrapeUnstop,
  codeforces: async () => {
    const result = await request('https://codeforces.com/api/contest.list');
    if (result.status !== 'OK' || !Array.isArray(result.result)) throw new Error('Invalid Codeforces response');
    return result.result;
  },
  leetcode: async () => {
    const result = await request('https://leetcode.com/graphql', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'query { allContests { title titleSlug startTime duration } }' }),
    });
    if (result.errors || !Array.isArray(result.data?.allContests)) throw new Error('Invalid LeetCode response');
    return result.data.allContests;
  },
};

const date = (value?: string | null) => {
  if (!value) return null;
  const result = new Date(value);
  return Number.isFinite(result.getTime()) ? result : null;
};
const identity = (url: string) => {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return url; }
  parsed.hash = '';
  parsed.search = '';
  return parsed.href.replace(/\/$/, '');
};
const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 20);

async function archivedEvents() {
  try {
    const snapshot = JSON.parse(await readFile(new URL('../../../../DATA/calendar.json', import.meta.url), 'utf8'));
    return new Map<string, any>((snapshot.events || []).filter((event: any) => event.archived === true).map((event: any) => [event.platform + ':' + identity(event.url), event]));
  } catch (error: any) {
    if (error.code === 'ENOENT') return new Map<string, any>();
    throw error;
  }
}

async function run(platform: string, archived: Map<string, any>) {
  const rawEvents = await scrapers[platform]();
  if (!Array.isArray(rawEvents) || rawEvents.length === 0) throw new Error('No events returned; source may have changed');
  let saved = 0, invalid = 0, archivedSkipped = 0;
  const existing = await db.select({ slug: events.slug, platformEventId: events.platformEventId, sourceUrl: events.sourceUrl }).from(events).where(eq(events.platform, platform));
  const byUrl = new Map(existing.map(row => [identity(row.sourceUrl), row.slug]));
  const byId = new Map(existing.filter(row => row.platformEventId).map(row => [row.platformEventId, row.slug]));
  const seen = new Set<string>();
  for (const raw of rawEvents) {
    if (!raw || typeof raw !== 'object') { invalid++; continue; }
    const result = NormalizedEventSchema.safeParse(normalizeEvent(raw.rawPayload || raw, platform, raw.sourceUrl || raw.url || raw.canonicalUrl || ''));
    if (!result.success) { invalid++; continue; }
    const valid = result.data;
    const startDate = date(valid.startDate), endDate = date(valid.endDate);
    let url: string;
    try {
      const parsed = new URL(valid.sourceUrl);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.hostname === 'example.com' || parsed.username || parsed.password) throw new Error('Invalid URL');
      url = identity(parsed.href);
    } catch { invalid++; continue; }
    if (typeof valid.title !== 'string' || !valid.title.trim() || !startDate || (endDate && endDate < startDate)) { invalid++; continue; }
    const platformId = valid.platformEventId ? String(valid.platformEventId) : null;
    const key = platformId || url;
    if (seen.has(key)) continue;
    seen.add(key);
    const old = archived.get(platform + ':' + url);
    if (old && endDate && endDate.getTime() <= Date.now() && old.start_time === startDate.toISOString() && old.end_time === endDate.toISOString()) { archivedSkipped++; continue; }
    const slug = (platformId && byId.get(platformId)) || byUrl.get(url) || old?.slug || platform + '-' + hash(key);
    const values = {
      title: valid.title.trim(), shortDescription: valid.shortDescription, description: valid.description,
      platform, platformEventId: platformId, sourceUrl: url, bannerImage: valid.bannerImage,
      thumbnailImage: valid.thumbnailImage, mode: valid.mode, category: valid.category,
      subcategory: valid.subcategory, startDate, endDate, registrationDeadline: date(valid.registrationDeadline),
      timezone: valid.timezone || 'UTC', isFree: valid.isFree ?? true, price: valid.price,
      location: valid.location, city: valid.city, country: valid.country, organizerName: valid.organizerName,
      organizerLogo: valid.organizerLogo, organizerUrl: valid.organizerUrl,
      tags: Array.isArray(valid.tags) ? valid.tags.filter(t => typeof t === 'string') : [],
      skills: Array.isArray(valid.skills) ? valid.skills.filter(t => typeof t === 'string') : [],
      eligibility: valid.eligibility, prizes: valid.prizes, maxTeamSize: valid.maxTeamSize, minTeamSize: valid.minTeamSize,
      status: 'active', rawData: null, updatedAt: new Date(),
    };
    await db.insert(events).values({ slug, ...values }).onConflictDoUpdate({ target: events.slug, set: values });
    saved++;
  }
  console.warn(JSON.stringify({ platform, received: rawEvents.length, saved, archivedSkipped, invalid }));
  if (!saved && !archivedSkipped) throw new Error('No valid events; check source parsing');
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  await db.execute(sql`SELECT 1`);
  const requested = process.argv.slice(2);
  const platforms = requested.length ? requested : Object.keys(scrapers);
  const archive = await archivedEvents();
  let failed = false;
  for (const platform of platforms) {
    try {
      if (!Object.hasOwn(scrapers, platform)) throw new Error('Unsupported scraper: ' + platform);
      await run(platform, archive);
    } catch (error) {
      failed = true;
      console.error(platform, error);
    }
  }
  if (failed) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(closeDb);
