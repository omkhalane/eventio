import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import * as schema from './schema.js';

export { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.error('DATABASE_URL is missing in environment variables.');
}

const client = postgres(connectionString || '', { prepare: false });
export const db = drizzle(client, { schema });
export const closeDb = () => client.end({ timeout: 5 });

export * from './schema.js';
