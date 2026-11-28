import { CATEGORIES } from '../constants';
import type { CalendarEvent } from '../types';
import { buildApiUrl } from './api';

const SNAPSHOT_URL = 'https://raw.githubusercontent.com/omkhalane/eventio/main/DATA/calendar.json';
const CACHE_KEY = 'eventio-calendar-v1';
const TTL = 5 * 60 * 1000;
let memory: { events: CalendarEvent[]; savedAt: number } | undefined;
let inFlight: Promise<CalendarEvent[]> | undefined;

export function normalizeCalendarEvent(ev: any): CalendarEvent {
  const category = String(ev.category || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const platform = String(ev.platform || 'unknown').toLowerCase();
  const tags: string[] = Array.isArray(ev.tags) ? ev.tags.filter((t: unknown) => typeof t === 'string') : [];
  const known = (value: string) => CATEGORIES.some(c => c.id === value);
  const eventType = known(category) ? category : known(ev.event_type) ? ev.event_type :
    ['codeforces', 'leetcode', 'atcoder', 'codechef', 'hackerrank', 'geeksforgeeks'].includes(platform) ? 'competitive_programming' :
    ['mlh', 'devpost', 'unstop'].includes(platform) || tags.includes('hackathon') ? 'hackathon' : 'community_event';
  const start = ev.start_time || ev.startDate;
  const end = ev.end_time || ev.endDate;
  return { ...ev, start_time: start, end_time: end, platform, tags, event_type: eventType,
    status: new Date(start).getTime() > Date.now() ? 'upcoming' : end && new Date(end).getTime() >= Date.now() ? 'ongoing' : 'completed',
    extra: ev.extra || {} };
}

function normalizeList(rows: any[]): CalendarEvent[] {
  const bySlug = new Map<string, CalendarEvent>();
  for (const row of rows) {
    if (!row || typeof row.slug !== 'string' || typeof row.title !== 'string' || !row.slug) continue;
    const ev = normalizeCalendarEvent(row);
    if (!ev.start_time || !Number.isFinite(Date.parse(ev.start_time))) continue;
    bySlug.set(ev.slug, ev);
  }
  return [...bySlug.values()];
}

export function readCalendarCache(): CalendarEvent[] {
  if (!memory) {
    try {
      const saved = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (saved && Array.isArray(saved.events) && typeof saved.savedAt === 'number') memory = { savedAt: saved.savedAt, events: normalizeList(saved.events) };
    } catch { /* storage may be unavailable */ }
  }
  return memory?.events || [];
}

async function fetchDatabase(): Promise<any[]> {
  const all: any[] = [];
  for (let page = 1; ; page++) {
    const response = await fetch(buildApiUrl('/api/v1/events?limit=500&page=' + page), { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('Event API failed: ' + response.status);
    const result = await response.json();
    if (!Array.isArray(result.data)) throw new Error('Invalid event response');
    all.push(...result.data);
    if (!result.pagination?.hasNext) return all;
  }
}

export function loadCalendarEvents(): Promise<CalendarEvent[]> {
  readCalendarCache();
  if (inFlight) return inFlight;
  if (memory && Date.now() - memory.savedAt < TTL) return Promise.resolve(memory.events);
  inFlight = (async () => {
    let rows: any[];
    try {
      const response = await fetch(SNAPSHOT_URL, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Snapshot unavailable');
      const data = await response.json();
      if (data.version !== 1 || !Array.isArray(data.events)) throw new Error('Invalid snapshot');
      rows = data.events;
    } catch {
      // Preserve any previously downloaded history if GitHub is temporarily unavailable.
      rows = [...(memory?.events || []), ...await fetchDatabase()];
    }
    const events = normalizeList(rows);
    memory = { events, savedAt: Date.now() };
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(memory)); } catch { /* large datasets remain in memory */ }
    return events;
  })().finally(() => { inFlight = undefined; });
  return inFlight;
}
