import { createRequire } from 'node:module';

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createElement as h } from 'react';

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

    const pill = (label: string, color: string) => h('div', {
      style: { display: 'flex', padding: '8px 16px', borderRadius: 100, color, fontSize: 20, fontWeight: 700, border: '1px solid #333', backgroundColor: '#171717', textTransform: 'uppercase' },
    }, label);
    const image = h('div', {
      style: { display: 'flex', flexDirection: 'column', width: '100%', height: '100%', backgroundColor: '#050505', color: 'white', padding: 64, fontFamily: 'sans-serif' },
    },
      h('div', { style: { display: 'flex', gap: 12 } }, pill(platform, '#fff'), pill(category, '#aaa')),
      h('div', { style: { display: 'flex', flexDirection: 'column', flexGrow: 1, justifyContent: 'center' } },
        h('div', { style: { display: 'flex', fontSize: title.length > 70 ? 48 : 64, fontWeight: 700, lineHeight: 1.1, maxWidth: 1050 } }, title),
        h('div', { style: { display: 'flex', fontSize: 26, color: '#999', marginTop: 24, maxWidth: 1000 } }, description),
      ),
      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 30, borderTop: '1px solid #333' } },
        h('div', { style: { display: 'flex', flexDirection: 'column' } },
          h('div', { style: { display: 'flex', color: '#888', fontSize: 17, textTransform: 'uppercase' } }, 'Event date'),
          h('div', { style: { display: 'flex', fontSize: 26, fontWeight: 700 } }, dateLabel),
        ),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, fontSize: 28, fontWeight: 700 } },
          h('div', { style: { display: 'flex', width: 34, height: 34, border: '8px solid white', borderRadius: 100 } }),
          'EVENTIO',
        ),
      ),
    );

    // Load the Node-compatible rendering export inside the handler, not during cold start.
    // The current OG Node bundle contains a CommonJS WASM dependency. Supply
    // Node's native require to its ESM interop shim before importing the bundle.
    const runtime = globalThis as typeof globalThis & { require?: NodeRequire };
    runtime.require ??= createRequire(process.cwd() + '/package.json');
    const { ImageResponse } = await import('@vercel/og');
    const png = Buffer.from(await new ImageResponse(image, { width: 1200, height: 630 }).arrayBuffer());
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600');
    if (req.method === 'HEAD') return res.status(200).end();
    return res.status(200).send(png);
  } catch (error) {
    console.error('OG image generation failed:', error);
    return res.status(500).send('Failed to generate image');
  }
}
