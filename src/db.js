import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Falta la variable DATABASE_URL.');
  process.exit(1);
}
// La URL interna de Render no usa TLS; la externa (…render.com) sí lo exige.
const external = new URL(url).hostname.endsWith('.render.com');
export const pool = new pg.Pool({
  connectionString: url, max: 8, connectionTimeoutMillis: 10_000, ssl: external ? true : undefined,
});
pool.on('error', (e) => console.error('Conexión inactiva perdida:', e.message));

export async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS rooms (
      code        text PRIMARY KEY,
      state       jsonb NOT NULL,
      version     integer NOT NULL DEFAULT 1,
      created_at  timestamptz NOT NULL DEFAULT now(),
      updated_at  timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS members (
      token_hash  text PRIMARY KEY,
      room_code   text NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
      player_id   text,
      is_admin    boolean NOT NULL DEFAULT false,
      created_at  timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS members_room ON members(room_code);
    CREATE TABLE IF NOT EXISTS hands (
      room_code   text NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
      hand_no     integer NOT NULL,
      result      jsonb NOT NULL,
      played_at   timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (room_code, hand_no)
    );`);
}

export async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
