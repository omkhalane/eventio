import type { VercelRequest, VercelResponse } from '@vercel/node';
import { ImageResponse } from '@vercel/og';
import React from 'react';

import { buildEventResponse, getEventBySlug } from '../apps/api/src/lib/query.js';

export default async function handler(req: VercelRequest, response: VercelResponse) {
  try {
    const slug = typeof req.query.slug === 'string' ? req.query.slug : '';
    if (!slug || slug.length > 250) return response.status(400).send('Missing or invalid slug');

    // Query the same data source directly; no self-fetch through deployment authentication.
    const row = await getEventBySlug(slug);
    let event = row ? buildEventResponse(row) : null;
    if (!event) {
      const snapshot = await fetch('https://raw.githubusercontent.com/omkhalane/eventio/main/DATA/calendar.json', { signal: AbortSignal.timeout(10000) });
      if (snapshot.ok) {
        const payload = await snapshot.json();
        if (payload.version === 1 && Array.isArray(payload.events)) event = payload.events.find((item: any) => item.slug === slug) || null;
      }
    }
    if (!event) return response.status(404).send('Event not found');

    const eventTitle = event.title || 'Event';
    const eventPlatform = event.platform || 'EventIO';
    const eventType = event.event_type || 'Event';
    const eventDesc = event.shortDescription || (event.description ? event.description.slice(0, 150) + '...' : '');
    const eventDate = event.start_time ? new Date(event.start_time) : new Date();

    let imageResponse;
    try {
      imageResponse = new ImageResponse(
        (
          <div
            style={{
              height: '100%',
              width: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              justifyContent: 'center',
              backgroundColor: '#050505',
              padding: '80px',
              fontFamily: 'sans-serif',
            }}
          >
            {/* Background Elements */}
            <div
              style={{
                position: 'absolute',
                top: '-10%',
                left: '20%',
                width: '800px',
                height: '800px',
                background: 'radial-gradient(circle, rgba(255,255,255,0.05) 0%, transparent 70%)',
                borderRadius: '50%',
              }}
            />

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '20px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  gap: '12px',
                }}
              >
                <div
                  style={{
                    backgroundColor: 'rgba(255,255,255,0.1)',
                    padding: '8px 16px',
                    borderRadius: '100px',
                    color: 'white',
                    fontSize: '20px',
                    fontWeight: 'bold',
                    textTransform: 'uppercase',
                    letterSpacing: '0.2em',
                    border: '1px solid rgba(255,255,255,0.2)',
                  }}
                >
                  {eventPlatform}
                </div>
                <div
                  style={{
                    backgroundColor: 'rgba(255,255,255,0.1)',
                    padding: '8px 16px',
                    borderRadius: '100px',
                    color: '#999',
                    fontSize: '20px',
                    fontWeight: 'bold',
                    textTransform: 'uppercase',
                    letterSpacing: '0.2em',
                    border: '1px solid rgba(255,255,255,0.1)',
                  }}
                >
                  {eventType}
                </div>
              </div>

              <h1
                style={{
                  fontSize: '80px',
                  fontWeight: 900,
                  color: 'white',
                  lineHeight: 1,
                  margin: '20px 0',
                  textTransform: 'uppercase',
                  letterSpacing: '-0.05em',
                  maxWidth: '900px',
                }}
              >
                {eventTitle}
              </h1>

              <p
                style={{
                  fontSize: '32px',
                  color: '#888',
                  lineHeight: 1.4,
                  maxWidth: '800px',
                }}
              >
                {eventDesc}
              </p>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                width: '100%',
                marginTop: 'auto',
                borderTop: '1px solid rgba(255,255,255,0.1)',
                paddingTop: '40px',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                 <span style={{ color: '#555', fontSize: '18px', fontWeight: 'bold', textTransform: 'uppercase', letterSpacing: '0.3em' }}>Event Date</span>
                 <span style={{ color: 'white', fontSize: '28px', fontWeight: 'bold' }}>{eventDate.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</span>
              </div>
              
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                 <div style={{ width: '40px', height: '40px', backgroundColor: 'white', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <div style={{ width: '20px', height: '20px', backgroundColor: 'black', borderRadius: '50%' }} />
                 </div>
                 <span style={{ color: 'white', fontSize: '24px', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.2em' }}>EventIO</span>
              </div>
            </div>
          </div>
        ) as any,
        {
          width: 1200,
          height: 630,
        }
      );
      const png = Buffer.from(await imageResponse.arrayBuffer());
      response.setHeader('Content-Type', 'image/png');
      response.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600');
      return response.status(200).send(png);
    } catch (renderError: any) {
      console.error('Error rendering ImageResponse:', renderError);
      return response.status(500).send('Failed to render OG image');
    }
  } catch (e: any) {
    console.error(`Global error in OG handler: ${e.message}`);
    return response.status(500).send('Failed to generate image');
  }
}
