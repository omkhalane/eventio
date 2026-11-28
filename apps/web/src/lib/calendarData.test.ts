import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseUpcomingDate } from '../../../../packages/scraper-core/src/hackerrankDate';
import { normalizeCalendarEvent } from './calendarData';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('calendar event normalization', () => {
  it('maps database categories and ignores non-string tags', () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const event = normalizeCalendarEvent({ slug: 'old', title: 'Contest', platform: 'Codeforces', category: 'Competitive Programming', tags: ['online', 123], startDate: '2025-12-01T00:00:00Z', endDate: '2025-12-01T02:00:00Z' });
    expect(event.event_type).toBe('competitive_programming');
    expect(event.platform).toBe('codeforces');
    expect(event.tags).toEqual(['online']);
    expect(event.status).toBe('completed');
  });
  it('maps hackathon sources even with legacy event type', () => {
    expect(normalizeCalendarEvent({ platform: 'devpost', event_type: 'online' }).event_type).toBe('hackathon');
  });
});

describe('HackerRank listing date', () => {
  it('handles UTC year rollover and AM/PM', () => {
    expect(parseUpcomingDate('Contest begins January 5, 12:30 AM UTC', new Date('2026-12-30T00:00:00Z'))).toBe('2027-01-05T00:30:00.000Z');
    expect(parseUpcomingDate('Contest begins December 5, 4:30 PM UTC', new Date('2026-11-28T00:00:00Z'))).toBe('2026-12-05T16:30:00.000Z');
    expect(parseUpcomingDate('No scheduled start')).toBeNull();
  });
});

describe('calendar loading', () => {
  const row = (slug: string) => ({ slug, id: slug, title: slug, platform: 'codeforces', startDate: '2026-11-07T08:30:00Z' });

  it('loads the same-origin database when the archive is absent and preserves all pages', async () => {
    vi.resetModules();
    vi.stubGlobal('window', { location: { hostname: 'preview.vercel.app', origin: 'https://preview.vercel.app' }, __EVENTIO_CONFIG__: { apiBaseUrl: 'https://old.example.com' } });
    const request = vi.fn(async (url: string) => {
      if (url.startsWith('https://raw.githubusercontent.com')) return new Response('', { status: 404 });
      const page = Number(new URL(url, 'https://preview.vercel.app').searchParams.get('page'));
      return Response.json({ data: [row('event-' + page)], pagination: { total: 1001, hasNext: page < 3 } });
    });
    vi.stubGlobal('fetch', request);
    const { loadCalendarEvents, subscribeCalendar } = await import('./calendarData');
    const observed: number[] = [];
    const unsubscribe = subscribeCalendar(events => observed.push(events.length));
    const events = await loadCalendarEvents(true);
    unsubscribe();
    expect(events.map(e => e.slug)).toEqual(['event-1', 'event-2', 'event-3']);
    expect(observed).toContain(1);
    expect(request.mock.calls.filter(([url]) => url.startsWith('/api/v1/events?'))).toHaveLength(3);
    expect(request.mock.calls.some(([url]) => url.includes('old.example.com'))).toBe(false);
  });

  it('merges archives with live events and retains usable data when a later page fails', async () => {
    vi.resetModules();
    vi.stubGlobal('window', { location: { hostname: 'preview.vercel.app', origin: 'https://preview.vercel.app' } });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.startsWith('https://raw.githubusercontent.com')) return Response.json({ version: 1, events: [row('historic')] });
      if (url.includes('page=1&')) return Response.json({ data: [row('live')], pagination: { total: 501, hasNext: true } });
      return new Response('', { status: 503 });
    }));
    const { loadCalendarEvents, readCalendarCache } = await import('./calendarData');
    await expect(loadCalendarEvents(true)).rejects.toThrow('503');
    expect(readCalendarCache().map(e => e.slug).sort()).toEqual(['historic', 'live']);
  });
});
