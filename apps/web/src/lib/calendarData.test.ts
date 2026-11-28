import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseUpcomingDate } from '../../../../packages/scraper-core/src/hackerrankDate';
import { normalizeCalendarEvent } from './calendarData';

afterEach(() => { vi.useRealTimers(); });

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
