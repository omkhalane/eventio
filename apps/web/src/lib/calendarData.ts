import { CATEGORIES } from '../constants';
import type { CalendarEvent } from '../types';
import { buildApiUrl } from './api';

const SNAPSHOT_URL = 'https://raw.githubusercontent.com/omkhalane/eventio/main/DATA/calendar.json';
const CACHE_KEY = 'eventio-calendar-v1';
const listeners = new Set<(events: CalendarEvent[]) => void>();
export function subscribeCalendar(listener: (events: CalendarEvent[]) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function publish(rows: any[], complete: boolean) {
  const events = normalizeList(rows);
  memory = { events, savedAt: complete ? Date.now() : 0 };
  for (const listener of listeners) listener(events);
  if (complete) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(memory)); } catch { /* IndexedDB handles large calendars */ }
    void writeDiskCache(memory);
  }
  return events;
}
async function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('eventio-calendar', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('cache');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function writeDiskCache(value: unknown) {
  try {
    const db = await openCache();
    const tx = db.transaction('cache', 'readwrite');
    tx.objectStore('cache').put(value, CACHE_KEY);
    tx.oncomplete = tx.onerror = tx.onabort = () => db.close();
  } catch { /* storage unavailable */ }
}
async function restoreDiskCache() {
  if (memory?.events.length) return;
  try {
    const db = await openCache();
    const value = await new Promise<any>((resolve, reject) => {
      const request = db.transaction('cache', 'readonly').objectStore('cache').get(CACHE_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    if (!memory?.events.length && Array.isArray(value?.events) && value.events.length) {
      memory = { events: normalizeList(value.events), savedAt: Number(value.savedAt) || 0 };
      for (const listener of listeners) listener(memory.events);
    }
  } catch { /* storage unavailable */ }
}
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

const PAGE_SIZE = 500;
async function fetchPage(page: number, order = 'desc') {
  const path = '/api/v1/events?limit=' + PAGE_SIZE + '&page=' + page + '&sort=start_date&order=' + order;
  // Vercel serves the API alongside the frontend; never send preview traffic to a different deployment.
  const url = typeof window !== 'undefined' && !['localhost', '127.0.0.1', '::1'].includes(window.location.hostname)
    ? path : buildApiUrl(path);
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error('Event API failed: ' + response.status);
  const result = await response.json();
  if (!Array.isArray(result.data) || !result.pagination || typeof result.pagination.hasNext !== 'boolean') throw new Error('Invalid event response');
  return result;
}

async function fetchDatabase(onBatch: (rows: any[]) => void): Promise<any[]> {
  const first = await fetchPage(1);
  const all: any[] = [...first.data];
  onBatch(all);
  const total = Number(first.pagination.total);
  if (!Number.isFinite(total) || total < 0) throw new Error('Invalid event count');
  const pages = Math.ceil(total / PAGE_SIZE);
  // A bounded parallel batch avoids the old nine sequential network round trips.
  for (let page = 2; page <= pages; page += 3) {
    const batch = await Promise.all(Array.from({ length: Math.min(3, pages - page + 1) }, (_, index) => fetchPage(page + index)));
    for (const result of batch) all.push(...result.data);
    onBatch(all);
  }
  return all;
}

async function fetchArchive(): Promise<any[] | null> {
  try {
    const response = await fetch(SNAPSHOT_URL, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return null;
    const data = await response.json();
    return data.version === 1 && Array.isArray(data.events) ? data.events : null;
  } catch { return null; }
}

export function loadCalendarEvents(force = false): Promise<CalendarEvent[]> {
  readCalendarCache();
  if (inFlight) return inFlight;
  if (!force && memory?.events.length && Date.now() - memory.savedAt < TTL) return Promise.resolve(memory.events);
  inFlight = (async () => {
    // Disk recovery is non-blocking; the current API and archive start together.
    void restoreDiskCache();
    let dbRows: any[] = [];
    let archiveRows: any[] = [];
    let archiveAvailable = false;
    const merge = () => [...(memory?.events || []), ...archiveRows, ...dbRows];
    const archive = fetchArchive().then(rows => {
      if (rows) { archiveAvailable = true; archiveRows = rows; publish(merge(), false); }
    });
    const database = fetchDatabase(rows => { dbRows = rows; publish(merge(), false); });
    const results = await Promise.allSettled([database, archive]);
    if (results[0].status === 'rejected') {
      if (archiveAvailable || memory?.events.length) publish(merge(), false);
      throw results[0].reason;
    }
    // Keep historical records during an archive outage, but remove stale live rows when the archive is available.
    return publish([...(archiveAvailable ? [] : (memory?.events || [])), ...archiveRows, ...dbRows], true);
  })().finally(() => { inFlight = undefined; });
  return inFlight;
}
