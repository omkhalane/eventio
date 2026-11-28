const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

// HackerRank's public listing displays a UTC month/day and time, without a year.
// Upcoming dates crossing New Year use next year; no fake start or end dates.
export function parseUpcomingDate(text: string, now = new Date()): string | null {
  const match = text.match(/Contest begins\s+([A-Za-z]+)\s+(\d{1,2})(?:,\s*(\d{4}))?,?\s+(\d{1,2}):(\d{2})\s*(AM|PM)\s+UTC/i);
  if (!match) return null;
  const month = MONTHS.indexOf(match[1].toLowerCase());
  const hour = Number(match[4]), minute = Number(match[5]), day = Number(match[2]);
  if (month < 0 || hour < 1 || hour > 12 || minute > 59 || day < 1 || day > 31) return null;
  const year = match[3] ? Number(match[3]) : now.getUTCFullYear();
  const utcHour = hour % 12 + (match[6].toUpperCase() === 'PM' ? 12 : 0);
  let date = new Date(Date.UTC(year, month, day, utcHour, minute));
  if (!match[3] && date.getTime() < now.getTime() - 2 * 86400000) date = new Date(Date.UTC(year + 1, month, day, utcHour, minute));
  return date.getUTCMonth() === month && date.getUTCDate() === day ? date.toISOString() : null;
}

