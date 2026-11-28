import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';

import { closeDb, db, events, sql } from '@eventio/db';

import { buildEventResponse } from '../../../api/src/lib/query.js';

const root = new URL('../../../../', import.meta.url);
const data = new URL('DATA/', root);
const snapshot = new URL('calendar.json', data);
const ledger = new URL('.eventio-prune.json', root);
const maxBytes = 40 * 1024 * 1024;
const retention = Number(process.env.EVENTIO_RETENTION_DAYS || 30);
const highWater = Number(process.env.EVENTIO_DB_HIGH_WATER_MB || 400);

async function read<T>(file: URL, fallback: T): Promise<T> {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error: any) { if (error.code === 'ENOENT') return fallback; throw error; }
}
async function save(file: URL, value: unknown) {
  const body = JSON.stringify(value) + '\n';
  if (Buffer.byteLength(body) > maxBytes) throw new Error('Snapshot exceeds 40 MiB: split archive before pruning');
  const temporary = new URL(file.href + '.tmp');
  await writeFile(temporary, body);
  await rename(temporary, file);
}
type Candidate = { id: string; version: string | null; slug: string; end: string };
type PublicEvent = ReturnType<typeof buildEventResponse> & { archived: boolean };
type Snapshot = { version: number; events: PublicEvent[] };

async function publish() {
  if (!Number.isFinite(retention) || retention < 0 || !Number.isFinite(highWater) || highWater <= 0) throw new Error('Invalid archive configuration');
  const [size] = await db.execute(sql`SELECT pg_database_size(current_database())::bigint AS bytes`);
  const cutoff = new Date(Date.now() - (Number(size.bytes) >= highWater * 1024 * 1024 ? 0 : retention) * 86400000);
  const prior = await read<Snapshot>(snapshot, { version: 1, events: [] });
  if (prior.version !== 1 || !Array.isArray(prior.events)) throw new Error('Invalid previous snapshot');
  const merged = new Map<string, PublicEvent>(prior.events.filter(row => row.archived).map(row => [row.slug, row]));
  const candidates: Candidate[] = [];
  // Only explicit end times qualify. Unknown dates are never deleted.
  const rows = await db.select({
    id: events.id, slug: events.slug, title: events.title, description: events.description, shortDescription: events.shortDescription,
    platform: events.platform, platformEventId: events.platformEventId, sourceUrl: events.sourceUrl,
    bannerImage: events.bannerImage, thumbnailImage: events.thumbnailImage, mode: events.mode, category: events.category,
    subcategory: events.subcategory, startDate: events.startDate, endDate: events.endDate, registrationDeadline: events.registrationDeadline, timezone: events.timezone,
    isFree: events.isFree, price: events.price, location: events.location, city: events.city, country: events.country,
    organizerName: events.organizerName, organizerLogo: events.organizerLogo, organizerUrl: events.organizerUrl,
    tags: events.tags, skills: events.skills, eligibility: events.eligibility, prizes: events.prizes,
    maxTeamSize: events.maxTeamSize, minTeamSize: events.minTeamSize, views: events.views, clicks: events.clicks,
    bookmarks: events.bookmarks, scrapedAt: events.scrapedAt, updatedAt: events.updatedAt,
    version: sql<string | null>` ${events.updatedAt}::text `,
  }).from(events);
  for (const row of rows) {
    if (!row.startDate) continue;
    const archived = !!row.endDate && row.endDate < cutoff && row.endDate >= row.startDate;
    const entry = { ...buildEventResponse(row), archived };
    merged.set(row.slug, entry);
    if (archived && row.endDate) candidates.push({ id: row.id, slug: row.slug, version: row.version, end: row.endDate.toISOString() });
  }
  await mkdir(data, { recursive: true });
  const all = [...merged.values()].sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)) || a.slug.localeCompare(b.slug));
  await save(snapshot, { version: 1, events: all });
  // Ledger is local to this runner and is never published or used before git push.
  await save(ledger, candidates);
  console.warn(JSON.stringify({ events: all.length, archiveCandidates: candidates.length, dbBytes: Number(size.bytes), cutoff }));
}

async function prune() {
  const candidates = await read<Candidate[]>(ledger, []);
  const published = await read<Snapshot>(snapshot, { version: 1, events: [] });
  const verified = new Map(published.events.filter(row => row.archived).map(row => [row.slug, row]));
  for (const candidate of candidates) {
    const row = verified.get(candidate.slug);
    if (!row || row.id !== candidate.id || row.end_time !== candidate.end) throw new Error('Archive verification failed');
  }
  let removed = 0;
  // Small transactions, exact row identity/version, never truncate or delete users.
  for (const candidate of candidates) {
    const result = await db.execute(sql`DELETE FROM events WHERE id = ${candidate.id}::uuid AND slug = ${candidate.slug} AND updated_at::text IS NOT DISTINCT FROM ${candidate.version} AND end_date = ${candidate.end}::timestamptz AND end_date < now() RETURNING id`);
    removed += result.length;
  }
  if (removed) {
    try { await db.execute(sql`VACUUM (ANALYZE) events`); }
    catch (error) { console.warn('Vacuum unavailable; PostgreSQL autovacuum can reclaim reusable space', error); }
  }
  console.warn(JSON.stringify({ removed, candidates: candidates.length }));
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  if (process.argv[2] === 'publish') await publish();
  else if (process.argv[2] === 'prune') await prune();
  else throw new Error('Expected publish or prune');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(closeDb);
