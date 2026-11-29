import pg from 'pg';
import { config } from './config.js';

pg.types.setTypeParser(1700, (v) => Number(v)); // numeric -> number
pg.types.setTypeParser(20, (v) => Number(v)); // bigint -> number

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

export type Q = { query: pg.PoolClient['query'] };

export async function q<T = any>(sql: string, params: unknown[] = [], c: Q = pool): Promise<T[]> {
  const r = await c.query(sql, params as any[]);
  return r.rows as T[];
}

export async function one<T = any>(sql: string, params: unknown[] = [], c: Q = pool): Promise<T | undefined> {
  return (await q<T>(sql, params, c))[0];
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}
