import type { VercelRequest, VercelResponse } from '@vercel/node';
import sharp from 'sharp';

import { buildEventResponse, getEventBySlug } from '../apps/api/src/lib/query.js';

const snapshotUrl = 'https://raw.githubusercontent.com/omkhalane/eventio/main/DATA/calendar.json';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).send('Method not allowed');
  }
  const slug = typeof req.query.slug === 'string' ? req.query.slug : '';
  if (!slug || slug.length > 250) return res.status(400).send('Missing or invalid slug');

  try {
    const row = await getEventBySlug(slug);
    let event = row ? buildEventResponse(row) : null;
    if (!event) {
      const snapshot = await fetch(snapshotUrl, { signal: AbortSignal.timeout(10000) });
      if (snapshot.ok) {
        const payload = await snapshot.json();
        if (payload.version === 1 && Array.isArray(payload.events)) {
          event = payload.events.find((item: any) => item.slug === slug) || null;
        }
      }
    }
    if (!event) return res.status(404).send('Event not found');

    const title = String(event.title || 'Event').slice(0, 120);
    const platform = String(event.platform || 'Eventio').slice(0, 40);
    const category = String(event.event_type || 'Event').replace(/_/g, ' ').slice(0, 40);
    const description = String(event.shortDescription || event.description || '').slice(0, 160);
    const date = event.start_time ? new Date(event.start_time) : null;
    const dateLabel = date && Number.isFinite(date.getTime())
      ? date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
      : 'Date to be announced';

    const escapeXml = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char] || char);
    const wrap = (value: string, width: number, maxLines: number) => {
      const words = value.trim().split(/\s+/).flatMap(word => word.length > width ? (word.match(new RegExp('.{1,' + width + '}', 'gu')) || []) : [word]);
      const lines: string[] = [];
      for (const word of words) {
        if (lines.length && lines[lines.length - 1].length + word.length + 1 <= width) lines[lines.length - 1] += ' ' + word;
        else lines.push(word);
      }
      const result = lines.slice(0, maxLines);
      if (lines.length > maxLines) result[maxLines - 1] = result[maxLines - 1].slice(0, width - 1) + '…';
      return result;
    };
    const titleLines = wrap(title, 30, 3);
    const descriptionLines = wrap(description, 68, 2);
    const textLines = (lines: string[], y: number, step: number, size: number, color: string, weight: number) =>
      lines.map((line, index) => '<text x="64" y="' + (y + index * step) + '" font-size="' + size + '" fill="' + color + '" font-weight="' + weight + '">' + escapeXml(line) + '</text>').join('');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="DejaVu Sans, Arial, sans-serif">' +
      '<rect width="1200" height="630" fill="#050505"/><circle cx="1040" cy="40" r="280" fill="#101010"/>' +
      '<text x="64" y="91" font-size="20" font-weight="700" fill="#aaa">' + escapeXml(platform.toUpperCase() + '  ·  ' + category.toUpperCase()) + '</text>' +
      textLines(titleLines, 180, 67, 58, '#ffffff', 700) +
      textLines(descriptionLines, 415, 36, 26, '#a3a3a3', 400) +
      '<path d="M64 500H1136" stroke="#333"/><text x="64" y="543" font-size="17" fill="#888">EVENT DATE</text>' +
      '<text x="64" y="580" font-size="26" font-weight="700" fill="white">' + escapeXml(dateLabel) + '</text>' +
      '<circle cx="935" cy="557" r="15" fill="none" stroke="white" stroke-width="7"/><text x="966" y="566" font-size="27" font-weight="700" fill="white">EVENTIO</text></svg>';
    const png = await sharp(Buffer.from(svg)).png().toBuffer();
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600');
    if (req.method === 'HEAD') return res.status(200).end();
    return res.status(200).send(png);
  } catch (error) {
    console.error('OG image generation failed:', error);
    return res.status(500).send('Failed to generate image');
  }
}
