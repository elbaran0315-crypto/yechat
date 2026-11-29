import { Pool, type PoolClient } from 'pg';

function createPool(): Pool {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  // An idle connection dropped by the server (DB restart, network blip) is emitted here.
  // Without a listener Node treats it as an unhandled 'error' event and exits; with one,
  // the pool just discards that connection and opens a new one on the next query.
  pool.on('error', (error) => {
    console.error(`idle database connection lost: ${error.message}`);
  });
  return pool;
}

// `next dev` re-evaluates this module on every hot reload; keeping the pool on globalThis
// stops each reload from leaving another set of open connections behind.
const globalForDb = globalThis as typeof globalThis & { budgetPool?: Pool };
const pool = globalForDb.budgetPool ?? createPool();
if (process.env.NODE_ENV !== 'production') globalForDb.budgetPool = pool;

export default pool;

// Runs `run` inside one transaction: commits when it resolves, rolls back when it throws.
export async function withTransaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
