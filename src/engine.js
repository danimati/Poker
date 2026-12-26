// Motor de la mesa: funciones puras sobre un objeto de estado (sin red ni base de datos).
// No reparte cartas: lleva fichas, turnos, apuestas y botes.

export class GameError extends Error {}
const fail = (msg) => { throw new GameError(msg); };

const PHASES = ['preflop', 'flop', 'turn', 'river'];
const MAX_CHIPS = 1_000_000_000;
const UNDO_LIMIT = 25;

export function int(value, min, max, label) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) {
    fail(`${label}: escribe un número entero entre ${min.toLocaleString('es-CO')} y ${max.toLocaleString('es-CO')}.`);
  }
  return n;
}

export function cleanName(value, label = 'El nombre') {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!s) fail(`${label} no puede quedar vacío.`);
  if ([...s].length > 18) fail(`${label} puede tener máximo 18 caracteres.`);
  return s;
}

function readConfig(c) {
  const maxPlayers = int(c.maxPlayers, 2, 12, 'Jugadores');
  const startingChips = int(c.startingChips, 1, MAX_CHIPS, 'Fichas iniciales');
  const sb = int(c.sb, 0, startingChips, 'Ciega pequeña');
  const bb = int(c.bb, 0, startingChips, 'Ciega grande');
  if (bb < sb) fail('La ciega grande no puede ser menor que la pequeña.');
  return { maxPlayers, startingChips, sb, bb };
}

export function createRoom({ code, name, ...config }) {
  return {
    code,
    name: cleanName(name, 'El nombre de la sala'),
    config: readConfig(config),
    status: 'lobby',
    players: [],
    dealerId: null,
    handNo: 0,
    hand: null,
    seq: 0,
    colorNo: 0,
    undo: [],
  };
}

// ---------- utilidades ----------
const player = (st, id) => st.players.find((p) => p.id === id) ?? fail('Ese jugador ya no está en la sala.');
const handLive = (st) => !!st.hand && st.hand.phase !== 'done';
const betweenHands = (st) => { if (handLive(st)) fail('Termina la mano actual antes de hacer ese cambio.'); };

function after(order, id) {
  const i = order.indexOf(id);
  return [...order.slice(i + 1), ...order.slice(0, i + 1)];
}

function snapshot(st) {
  st.undo.push(structuredClone({
    hand: st.hand, handNo: st.handNo, dealerId: st.dealerId, status: st.status,
    chips: Object.fromEntries(st.players.map((p) => [p.id, p.chips])),
  }));
  if (st.undo.length > UNDO_LIMIT) st.undo.shift();
}

// ---------- sala ----------
export function addPlayer(st, { id, name, claimed }) {
  const n = cleanName(name);
  if (st.players.length >= st.config.maxPlayers) fail('La sala ya está completa.');
  if (st.players.some((p) => p.name.toLocaleLowerCase() === n.toLocaleLowerCase())) {
    fail('Ya hay alguien con ese nombre. Prueba con otro.');
  }
  st.players.push({ id, name: n, chips: st.config.startingChips, claimed: !!claimed, away: false, color: st.colorNo++ % 12 });
}

export function removePlayer(st, id) {
  betweenHands(st);
  player(st, id);
  if (st.dealerId === id) {
    // El botón retrocede un puesto para que el siguiente reparto le toque a quien seguía.
    const order = st.players.map((p) => p.id);
    const prev = order[(order.indexOf(id) - 1 + order.length) % order.length];
    st.dealerId = prev === id ? null : prev;
  }
  st.players = st.players.filter((p) => p.id !== id);
  st.undo = [];
}

export function setOrder(st, ids) {
  betweenHands(st);
  if (!Array.isArray(ids) || ids.length !== st.players.length || new Set(ids).size !== ids.length) {
    fail('El orden cambió mientras lo editabas. Inténtalo otra vez.');
  }
  st.players = ids.map((id) => player(st, id));
}

export function setConfig(st, patch) {
  betweenHands(st);
  const next = readConfig({ ...st.config, ...patch });
  if (next.maxPlayers < st.players.length) fail(`Ya hay ${st.players.length} jugadores en la sala.`);
  if (st.status === 'lobby') {
    if (next.startingChips !== st.config.startingChips) st.players.forEach((p) => { p.chips = next.startingChips; });
  }
  st.config = next;
}

export function setChips(st, id, chips) {
  betweenHands(st);
  const p = player(st, id);
  const n = int(chips, 0, MAX_CHIPS, 'Fichas');
  snapshot(st);
  p.chips = n;
}

export function setAway(st, id, away) {
  betweenHands(st);
  player(st, id).away = !!away;
}

// ---------- mano ----------
const canAct = (st, id) => !st.hand.seats[id].folded && player(st, id).chips > 0;
const alive = (st) => st.hand.order.filter((id) => !st.hand.seats[id].folded);

function put(st, id, amount) {
  const p = player(st, id);
  const s = st.hand.seats[id];
  const n = Math.min(amount, p.chips);
  p.chips -= n;
  s.bet += n;
  s.total += n;
}

export function startHand(st) {
  betweenHands(st);
  const inPlay = st.players.filter((p) => p.chips > 0 && !p.away).map((p) => p.id);
  if (inPlay.length < 2) fail('Se necesitan al menos 2 jugadores con fichas.');
  snapshot(st);
  st.status = 'playing';

  const all = st.players.map((p) => p.id);
  const dealerId = st.dealerId && all.includes(st.dealerId)
    ? after(all, st.dealerId).find((id) => inPlay.includes(id))
    : inPlay[0];
  st.dealerId = dealerId;
  st.handNo += 1;

  const { sb, bb } = st.config;
  const next = after(inPlay, dealerId);
  const sbId = inPlay.length === 2 ? dealerId : next[0];
  const bbId = after(inPlay, sbId)[0];
  st.hand = {
    no: st.handNo, phase: 'preflop', dealerId, sbId: sb ? sbId : null, bbId: bb ? bbId : null,
    order: inPlay, currentBet: bb, minRaise: bb || 1, turnId: null, last: null, pots: null, result: null,
    seats: Object.fromEntries(inPlay.map((id) => [id, { bet: 0, total: 0, folded: false, acted: false, last: null }])),
  };
  if (sb) put(st, sbId, sb);
  if (bb) put(st, bbId, bb);
  advance(st, bb ? bbId : dealerId);
}

// Busca quién sigue después de `fromId`; si nadie debe actuar, cierra la ronda.
function advance(st, fromId) {
  const h = st.hand;
  if (alive(st).length === 1) return toShowdown(st);
  const able = h.order.filter((id) => canAct(st, id));
  const needs = (id) => {
    if (!canAct(st, id)) return false;
    const s = h.seats[id];
    if (able.length === 1) {
      const others = Math.max(...h.order.filter((o) => o !== id).map((o) => h.seats[o].bet));
      return s.bet < others;
    }
    return !s.acted || s.bet < h.currentBet;
  };
  const nextId = after(h.order, fromId).find(needs);
  if (nextId) { h.turnId = nextId; return; }

  if (able.length <= 1 || h.phase === 'river') return toShowdown(st);
  h.phase = PHASES[PHASES.indexOf(h.phase) + 1];
  h.currentBet = 0;
  h.minRaise = st.config.bb || 1;
  for (const id of h.order) Object.assign(h.seats[id], { bet: 0, acted: false, last: null });
  h.turnId = after(h.order, h.dealerId).find((id) => canAct(st, id));
}

export function legal(st) {
  const h = st.hand;
  if (!h?.turnId) return null;
  const p = player(st, h.turnId);
  const s = h.seats[h.turnId];
  const toCall = Math.min(Math.max(h.currentBet - s.bet, 0), p.chips);
  const maxTo = s.bet + p.chips;
  const rival = h.order.some((id) => id !== h.turnId && canAct(st, id));
  return {
    playerId: p.id, toCall, bet: s.bet, maxTo,
    canRaise: !s.acted && rival && maxTo > h.currentBet,
    minTo: Math.min(h.currentBet + h.minRaise, maxTo),
  };
}

export function act(st, { move, to }) {
  const l = legal(st) ?? fail('No hay un turno activo.');
  const h = st.hand;
  const id = l.playerId;
  const s = h.seats[id];
  const p = player(st, id);
  if (move === 'raise') {
    if (!l.canRaise) fail('En este turno solo se puede igualar o retirarse.');
    to = int(to, 1, MAX_CHIPS, 'Apuesta');
    if (to > l.maxTo) fail('Esa apuesta supera las fichas disponibles.');
    if (to < l.minTo) fail(`La apuesta mínima es ${l.minTo.toLocaleString('es-CO')}.`);
  } else if (!['fold', 'call'].includes(move)) fail('Jugada desconocida.');

  snapshot(st);
  if (move === 'fold') {
    s.folded = true;
    s.last = 'Se retira';
  } else if (move === 'call') {
    put(st, id, l.toCall);
    s.last = l.toCall === 0 ? 'Pasa' : p.chips === 0 ? 'Va con todo' : 'Iguala';
  } else {
    const opening = h.currentBet === 0;
    const size = to - h.currentBet;
    put(st, id, to - s.bet);
    // Un "todo" más corto que la subida mínima no reabre las subidas a quien ya actuó.
    if (size >= h.minRaise) {
      h.minRaise = size;
      for (const o of h.order) if (o !== id) h.seats[o].acted = false;
    }
    h.currentBet = to;
    s.last = p.chips === 0 ? 'Va con todo' : opening ? 'Apuesta' : 'Sube';
  }
  s.acted = true;
  h.last = { playerId: id, text: s.last, amount: move === 'fold' || (move === 'call' && !l.toCall) ? null : s.bet };
  advance(st, id);
}

export function closeBetting(st) {
  if (!st.hand?.turnId) fail('No hay apuestas abiertas.');
  snapshot(st);
  toShowdown(st);
}

function toShowdown(st) {
  const h = st.hand;
  h.turnId = null;
  // Devuelve la parte de la apuesta más alta que nadie igualó.
  const byTotal = [...h.order].sort((a, b) => h.seats[b].total - h.seats[a].total);
  const [top, second] = byTotal;
  const extra = h.seats[top].total - h.seats[second].total;
  if (extra > 0 && !h.seats[top].folded) {
    h.seats[top].total -= extra;
    h.seats[top].bet = Math.max(0, h.seats[top].bet - extra);
    player(st, top).chips += extra;
  }
  h.pots = buildPots(h);
  h.phaseEnded = h.phase;
  h.phase = 'showdown';
}

export function buildPots(h) {
  const live = h.order.filter((id) => !h.seats[id].folded);
  const levels = [...new Set(live.map((id) => h.seats[id].total))].filter((t) => t > 0).sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const level of levels) {
    const amount = h.order.reduce((sum, id) => sum + Math.min(h.seats[id].total, level) - Math.min(h.seats[id].total, prev), 0);
    pots.push({ amount, eligible: live.filter((id) => h.seats[id].total >= level) });
    prev = level;
  }
  const rest = h.order.reduce((sum, id) => sum + Math.max(0, h.seats[id].total - prev), 0);
  // Sin apuestas igualadas (por ejemplo, sin ciegas y todos pasan) queda un solo bote, quizá en cero.
  if (pots.length) pots.at(-1).amount += rest;
  else pots.push({ amount: rest, eligible: live });
  return pots;
}

export function award(st, winners) {
  const h = st.hand;
  if (h?.phase !== 'showdown') fail('Todavía no es momento de repartir el bote.');
  if (!Array.isArray(winners) || winners.length !== h.pots.length) fail('Elige un ganador para cada bote.');
  winners.forEach((w, i) => {
    if (!Array.isArray(w) || !w.length || new Set(w).size !== w.length || w.some((id) => !h.pots[i].eligible.includes(id))) {
      fail('Elige al menos un ganador válido para cada bote.');
    }
  });
  snapshot(st);
  const won = {};
  h.pots.forEach((pot, i) => {
    // Las fichas que no se pueden dividir van a los primeros a la izquierda del repartidor.
    const ids = after(h.order, h.dealerId).filter((id) => winners[i].includes(id));
    const share = Math.floor(pot.amount / ids.length);
    let odd = pot.amount % ids.length;
    for (const id of ids) {
      const n = share + (odd-- > 0 ? 1 : 0);
      won[id] = (won[id] ?? 0) + n;
      player(st, id).chips += n;
    }
  });
  h.phase = 'done';
  h.result = {
    pot: h.pots.reduce((a, p) => a + p.amount, 0),
    winners: Object.entries(won).map(([id, amount]) => ({ id, name: player(st, id).name, amount })).sort((a, b) => b.amount - a.amount),
  };
}

export function undo(st) {
  const prev = st.undo.pop() ?? fail('No hay nada que deshacer.');
  st.hand = prev.hand;
  st.handNo = prev.handNo;
  st.dealerId = prev.dealerId;
  st.status = prev.status;
  for (const p of st.players) if (p.id in prev.chips) p.chips = prev.chips[p.id];
}

// Lo que ven los celulares: sin el historial de deshacer y con los datos ya calculados.
export function view(st) {
  const { undo: u, colorNo, ...pub } = st;
  const h = st.hand;
  return {
    ...pub,
    canUndo: u.length > 0,
    legal: legal(st),
    pot: h && h.phase !== 'done' ? h.order.reduce((a, id) => a + h.seats[id].total, 0) : 0,
  };
}
