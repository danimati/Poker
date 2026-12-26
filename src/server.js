import { createHash, randomBytes, randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import { pool, migrate, tx } from './db.js';
import * as G from './engine.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
  });
  next();
});
app.use(express.json({ limit: '10kb' }));

const root = (p) => fileURLToPath(new URL(p, import.meta.url));
app.use('/fonts', express.static(root('../node_modules/@fontsource-variable/bricolage-grotesque/files'), { maxAge: '30d' }));
app.use(express.static(root('../public'), { index: false }));

// ---------- ayudas ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const hash = (t) => createHash('sha256').update(t).digest('hex');
const newId = () => randomBytes(6).toString('hex');
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
const readCode = (req) => {
  const code = String(req.params.code).toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) throw new HttpError(404, 'No existe una sala con ese código.');
  return code;
};

// Límite sencillo por IP para crear salas y entrar.
const hits = new Map();
setInterval(() => hits.clear(), 60_000).unref();
const limit = (max) => (req, res, next) => {
  const k = `${req.route.path}|${req.ip}`;
  const n = (hits.get(k) ?? 0) + 1;
  hits.set(k, n);
  next(n > max ? new HttpError(429, 'Demasiados intentos seguidos. Espera un minuto.') : undefined);
};

const payload = (row) => ({ ...G.view(row.state), version: row.version });

async function loadRoom(code, db = pool, lock = '') {
  const { rows } = await db.query(`SELECT state, version FROM rooms WHERE code = $1 ${lock}`, [code]);
  if (!rows[0]) throw new HttpError(404, 'No existe una sala con ese código.');
  return rows[0];
}
async function save(db, code, state) {
  const { rows } = await db.query(
    'UPDATE rooms SET state = $2, version = version + 1, updated_at = now() WHERE code = $1 RETURNING state, version', [code, state]);
  return payload(rows[0]);
}
async function member(req, code, db = pool) {
  const token = /^Bearer ([\w-]{20,100})$/.exec(req.get('authorization') ?? '')?.[1];
  if (!token) return null;
  const { rows } = await db.query('SELECT player_id, is_admin FROM members WHERE token_hash = $1 AND room_code = $2', [hash(token), code]);
  return rows[0] ? { playerId: rows[0].player_id, admin: rows[0].is_admin } : null;
}
async function addMember(db, code, playerId, admin) {
  const token = randomBytes(24).toString('base64url');
  await db.query('INSERT INTO members (token_hash, room_code, player_id, is_admin) VALUES ($1,$2,$3,$4)', [hash(token), code, playerId, admin]);
  return token;
}

// ---------- tiempo real ----------
const streams = new Map();
function broadcast(code, data) {
  for (const res of streams.get(code) ?? []) res.write(`data: ${JSON.stringify(data)}\n\n`);
}
setInterval(() => { for (const set of streams.values()) for (const res of set) res.write(': ok\n\n'); }, 25_000).unref();

app.get('/api/rooms/:code/events', async (req, res) => {
  const code = readCode(req);
  await loadRoom(code);
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  res.write('retry: 2000\n\n');
  if (!streams.has(code)) streams.set(code, new Set());
  const set = streams.get(code);
  set.add(res);
  req.on('close', () => { set.delete(res); if (!set.size && streams.get(code) === set) streams.delete(code); });
  // Se lee después de suscribirse para no perder un cambio que ocurra en medio.
  res.write(`data: ${JSON.stringify(payload(await loadRoom(code)))}\n\n`);
});

// ---------- API ----------
app.get('/healthz', async (req, res) => { await pool.query('SELECT 1'); res.send('ok'); });

app.post('/api/rooms', limit(10), async (req, res) => {
  const b = req.body ?? {};
  const out = await tx(async (db) => {
    let state;
    for (let i = 0; ; i++) {
      state = G.createRoom({ code: newCode(), name: b.name, maxPlayers: b.maxPlayers, startingChips: b.startingChips, sb: b.sb, bb: b.bb });
      const r = await db.query('INSERT INTO rooms (code, state) VALUES ($1, $2) ON CONFLICT DO NOTHING', [state.code, state]);
      if (r.rowCount) break;
      if (i > 5) throw new Error('No se pudo generar un código libre.');
    }
    let playerId = null;
    if (b.adminPlays !== false) {
      playerId = newId();
      G.addPlayer(state, { id: playerId, name: b.adminName, claimed: true });
    }
    const token = await addMember(db, state.code, playerId, true);
    return { token, me: { playerId, admin: true }, room: await save(db, state.code, state) };
  });
  res.status(201).json(out);
});

app.get('/api/rooms/:code', async (req, res) => {
  const code = readCode(req);
  const [row, me] = await Promise.all([loadRoom(code), member(req, code)]);
  res.json({ room: payload(row), me });
});

app.get('/api/rooms/:code/hands', async (req, res) => {
  const { rows } = await pool.query('SELECT hand_no AS no, result FROM hands WHERE room_code = $1 ORDER BY hand_no DESC LIMIT 50', [readCode(req)]);
  res.json(rows);
});

app.get('/api/rooms/:code/qr.svg', async (req, res) => {
  const svg = await QRCode.toString(`${req.protocol}://${req.get('host')}/${readCode(req)}`, { type: 'svg', margin: 1, color: { dark: '#2a0b15', light: '#f6ecda' } });
  res.type('svg').send(svg);
});

app.post('/api/rooms/:code/join', limit(30), async (req, res) => {
  const code = readCode(req);
  const { name, playerId: seat } = req.body ?? {};
  const out = await tx(async (db) => {
    const { state } = await loadRoom(code, db, 'FOR UPDATE');
    let playerId = seat;
    if (seat) {
      const p = state.players.find((x) => x.id === seat);
      if (!p || p.claimed) throw new HttpError(409, 'Ese puesto ya está ocupado.');
      p.claimed = true;
    } else {
      playerId = newId();
      G.addPlayer(state, { id: playerId, name, claimed: true });
    }
    const token = await addMember(db, code, playerId, false);
    return { token, me: { playerId, admin: false }, room: await save(db, code, state) };
  });
  broadcast(code, out.room);
  res.status(201).json(out);
});

const ADMIN = {
  start: (st) => G.startHand(st),
  close: (st) => G.closeBetting(st),
  award: (st, b) => G.award(st, b.winners),
  undo: (st) => G.undo(st),
  order: (st, b) => G.setOrder(st, b.ids),
  config: (st, b) => G.setConfig(st, b.config ?? {}),
  chips: (st, b) => G.setChips(st, b.playerId, b.chips),
  away: (st, b) => G.setAway(st, b.playerId, b.away),
  add: (st, b) => G.addPlayer(st, { id: newId(), name: b.name, claimed: false }),
};

const SEQUENCED = ['act', 'start', 'close', 'award', 'undo'];

app.post('/api/rooms/:code/do', async (req, res) => {
  const code = readCode(req);
  const b = req.body ?? {};
  const room = await tx(async (db) => {
    const { state } = await loadRoom(code, db, 'FOR UPDATE');
    const me = await member(req, code, db);
    if (!me) throw new HttpError(401, 'Vuelve a entrar a la sala.');
    // Evita que un doble toque, o dos personas a la vez, jueguen el turno siguiente por error.
    if (SEQUENCED.includes(b.type) && b.seq !== state.seq) {
      throw new HttpError(409, 'La mesa acaba de cambiar. Revisa e inténtalo otra vez.');
    }
    if (b.type === 'act') {
      if (!me.admin && (!state.hand?.turnId || state.hand.turnId !== me.playerId)) throw new HttpError(403, 'Todavía no es tu turno.');
      G.act(state, b);
    } else {
      if (!me.admin) throw new HttpError(403, 'Solo el administrador puede hacer eso.');
      if (b.type === 'remove' || b.type === 'release') {
        const p = state.players.find((x) => x.id === b.playerId);
        if (!p) throw new HttpError(404, 'Ese jugador ya no está en la sala.');
        if (p.id === me.playerId) throw new HttpError(400, 'No puedes quitar tu propio puesto.');
        if (b.type === 'remove') G.removePlayer(state, p.id); else p.claimed = false;
        await db.query('DELETE FROM members WHERE room_code = $1 AND player_id = $2', [code, p.id]);
      } else {
        const run = Object.hasOwn(ADMIN, b.type) && ADMIN[b.type];
        if (!run) throw new HttpError(400, 'Acción desconocida.');
        run(state, b);
        if (b.type === 'award') {
          await db.query('INSERT INTO hands (room_code, hand_no, result) VALUES ($1,$2,$3) ON CONFLICT (room_code, hand_no) DO UPDATE SET result = $3, played_at = now()',
            [code, state.hand.no, state.hand.result]);
        }
        if (b.type === 'undo') {
          const done = state.hand?.phase === 'done' ? state.hand.no : state.handNo - (state.hand ? 1 : 0);
          await db.query('DELETE FROM hands WHERE room_code = $1 AND hand_no > $2', [code, done]);
        }
      }
    }
    // Solo lo que cambia la mano mueve la secuencia: entrar a la sala no interrumpe a quien está apostando.
    if (SEQUENCED.includes(b.type)) state.seq += 1;
    return save(db, code, state);
  });
  broadcast(code, room);
  res.json({ room });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta desconocida.' }));
app.get('/{:code}', (req, res) => res.sendFile(root('../public/index.html')));
app.use((req, res) => res.redirect('/'));

app.use((err, req, res, next) => {
  const status = err instanceof G.GameError ? 400 : err.status ?? 500;
  if (status >= 500) console.error(err);
  if (res.headersSent) return res.end();
  res.status(status).json({ error: status >= 500 ? 'Algo falló en el servidor. Inténtalo de nuevo.' : err.message });
});

// La base puede tardar en aceptar conexiones cuando el servicio arranca en frío.
for (let i = 1; ; i++) {
  try { await migrate(); break; } catch (e) {
    console.error(`Base de datos no disponible (intento ${i}): ${e.message}`);
    if (i >= 8) process.exit(1);
    await new Promise((r) => setTimeout(r, 2000));
  }
}
const server = app.listen(process.env.PORT || 10000, '0.0.0.0', () => console.log(`Fichas escuchando en ${server.address().port}`));
process.on('SIGTERM', () => {
  for (const set of streams.values()) for (const r of set) r.end();
  server.close(() => pool.end().then(() => process.exit(0)));
});
