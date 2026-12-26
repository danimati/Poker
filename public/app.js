const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');

// ---------- estado local ----------
let room = null;
let me = null;
let code = null;
let es = null;
let offline = false;
let busy = false;
let raise = null;          // { seq, to } mientras se arma una apuesta
let playFor = null;        // seq del turno que el administrador está jugando por otro
let picks = { seq: null, w: [] };
let sheet = null;          // { name, id }
let buzzed = null;
const form = { maxPlayers: 6, adminPlays: true };

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* modo privado */ } },
};
const token = () => store.get(`fichas:${code}`);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (x) => Number(x).toLocaleString('es-CO');
const short = (x) => (x >= 1e6 ? `${n(+(x / 1e6).toFixed(1))}M` : x >= 1e4 ? `${n(+(x / 1e3).toFixed(1))}k` : n(x));
const P = (id) => room.players.find((p) => p.id === id);
const chip = (p, extra = '') => `<span class="chip c${p.color}" ${extra} aria-hidden="true">${esc([...p.name][0].toUpperCase())}</span>`;
const plural = (k, one, many) => `${n(k)} ${k === 1 ? one : many}`;
const ICON = {
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 14l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 10l6 6 6-6"/></svg>',
  undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
};

function toast(msg) {
  $toast.textContent = msg;
  $toast.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => $toast.classList.remove('on'), 3200);
}

async function api(path, body) {
  const t = code && token();
  let res;
  try {
    res = await fetch(`/api/rooms${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...(t && { Authorization: `Bearer ${t}` }) },
      body: body && JSON.stringify(body),
    });
  } catch { throw new Error('Sin conexión. Revisa tu internet e inténtalo de nuevo.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Algo falló. Inténtalo de nuevo.'), { status: res.status });
  return data;
}

async function send(type, extra = {}) {
  if (busy) return false;
  busy = true;
  try {
    const { room: r } = await api(`/${code}/do`, { type, seq: room.seq, ...extra });
    busy = false;
    accept(r);
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  } finally { busy = false; }
}

function accept(r) {
  if (!r || r.code !== code || (room && r.version < room.version)) return;
  room = r;
  if (me?.playerId && !P(me.playerId) && !me.admin) {
    store.set(`fichas:${code}`, null);
    me = null;
    closeSheet();
    toast('El administrador te quitó de la sala.');
  }
  render();
}

function listen() {
  es?.close();
  es = new EventSource(`/api/rooms/${code}/events`);
  es.onmessage = (e) => { offline = false; accept(JSON.parse(e.data)); };
  es.onerror = () => {
    if (!offline) { offline = true; render(); }
    if (es.readyState === EventSource.CLOSED) setTimeout(listen, 3000);
  };
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !code || !room) return;
  if (offline) listen();
  api(`/${code}`).then((d) => { me = d.me; accept(d.room); }).catch(() => {});
});

async function open(c, push) {
  code = c.toUpperCase();
  room = null;
  if (push) history.pushState(null, '', `/${code}`);
  $app.innerHTML = '<div class="wrap home"><p class="soft">Abriendo la sala…</p></div>';
  try {
    const d = await api(`/${code}`);
    me = d.me;
    accept(d.room);
    listen();
  } catch (e) {
    code = null;
    history.replaceState(null, '', '/');
    home(e.message);
  }
}
function route() {
  es?.close();
  closeSheet();
  const c = location.pathname.slice(1);
  if (c) open(c, false); else { code = room = me = null; home(); }
}
addEventListener('popstate', route);

// ---------- pantallas ----------
function home(error = '') {
  const tower = (c, k) => `<span class="tower c${c}">${'<i></i>'.repeat(k)}</span>`;
  $app.innerHTML = `<div class="wrap home">
    <div class="pile" aria-hidden="true">${tower(0, 7)}${tower(1, 4)}${tower(2, 5)}${tower(4, 2)}</div>
    <div class="stack"><h1>Fichas</h1>
    <p class="lead">Tú pones las cartas. Aquí se llevan las fichas, los turnos y el bote.</p></div>
    <div class="stack">
      <button class="btn main full" data-a="new">Crear una sala</button>
      <form class="join" data-f="find">
        <input name="code" aria-label="Código de la sala" placeholder="Código de sala" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false" required>
        <button class="btn paper">Entrar</button>
      </form>
      <p class="err" role="alert">${esc(error)}</p>
    </div></div>`;
}

const stepper = (name, val, min, max) => `<div class="step"><button type="button" data-a="step" data-n="${name}" data-d="-1" data-min="${min}" data-max="${max}" aria-label="Menos">−</button><output>${val}</output><button type="button" data-a="step" data-n="${name}" data-d="1" data-min="${min}" data-max="${max}" aria-label="Más">+</button></div>`;
const numIn = (name, val, label) => `<label class="f">${label}<input name="${name}" inputmode="numeric" pattern="[0-9]*" maxlength="10" value="${val}" required autocomplete="off"></label>`;

function create() {
  $app.innerHTML = `<form class="wrap stack" data-f="create" style="gap:20px">
    <div class="head"><h2>Nueva sala</h2><button type="button" class="pill" data-a="home">Volver</button></div>
    <label class="f">Nombre de la sala<input name="name" maxlength="18" value="Noche de póker" required autocomplete="off"></label>
    <label class="f">Tu nombre<input name="adminName" maxlength="18" value="${esc(store.get('fichas:name') ?? '')}" required autocomplete="given-name"></label>
    <label class="check"><input type="checkbox" name="adminPlays" checked>Yo también juego</label>
    <div class="f stack" style="gap:6px"><b style="font-weight:600;font-size:.95rem">Jugadores</b>${stepper('maxPlayers', form.maxPlayers, 2, 12)}</div>
    ${numIn('startingChips', 1000, 'Fichas para cada jugador')}
    <div class="pills">${[500, 1000, 5000, 10000].map((v) => `<button type="button" class="pill num" data-a="preset" data-v="${v}">${n(v)}</button>`).join('')}</div>
    <div class="two">${numIn('sb', 5, 'Ciega pequeña')}${numIn('bb', 10, 'Ciega grande')}</div>
    <p class="soft" style="margin-top:-10px">Pon 0 en ambas si juegan sin ciegas.</p>
    <p class="err" role="alert"></p>
    <button class="btn main full">Crear sala</button></form>`;
}

function render() {
  if (!room) return;
  document.title = `${room.name} · Fichas`;
  const y = scrollY;
  const typing = $app.contains(document.activeElement) && document.activeElement.matches('input:not([type=range])');
  if (!me) { if (!typing) joinView(); }
  else if (room.status === 'lobby') lobby();
  else game();
  scrollTo(0, y);
  if (sheet && !($sheet.contains(document.activeElement) && document.activeElement.matches('input'))) drawSheet();
  const myTurn = me?.playerId && room.hand?.turnId === me.playerId;
  if (myTurn && buzzed !== room.seq) { buzzed = room.seq; try { navigator.vibrate?.(120); } catch { /* sin permiso */ } }
}
const offBar = () => (offline ? '<div class="off" role="status">Reconectando…</div>' : '');

function joinView() {
  const free = room.players.filter((p) => !p.claimed);
  const full = room.players.length >= room.config.maxPlayers;
  $app.innerHTML = `<div class="wrap stack" style="gap:22px;padding-top:36px">
    <div class="stack" style="gap:6px"><p class="soft">Te invitaron a</p><h1 style="font-size:2.6rem">${esc(room.name)}</h1>
    <p class="soft">${plural(room.players.length, 'jugador', 'jugadores')} de ${room.config.maxPlayers}, con ${plural(room.config.startingChips, 'ficha', 'fichas')} cada uno.</p></div>
    ${free.length ? `<div class="stack"><b>¿Ya tienes puesto?</b><div class="pick">${free.map((p) => `<button data-a="claim" data-id="${p.id}">${chip(p)}${esc(p.name)}</button>`).join('')}</div></div>` : ''}
    ${full ? (free.length ? '' : '<p>La sala está completa. Pídele al administrador que abra otro puesto.</p>') : `<form class="stack" data-f="join">
      <label class="f">Tu nombre<input name="name" maxlength="18" value="${esc(store.get('fichas:name') ?? '')}" required autocomplete="given-name"></label>
      <button class="btn main full">Sentarme</button></form>`}
    <p class="err" role="alert"></p></div>`;
}

function seatList(admin) {
  const last = room.players.length - 1;
  return `<ol class="seats">${room.players.map((p, i) => {
    const notes = [p.id === me.playerId && 'Tú', !p.claimed && 'Sin celular', p.away && 'En pausa'].filter(Boolean).join(', ');
    return `<li><span class="pos num">${i + 1}</span>${chip(p, 'style="--s:40px"')}
      <span class="grow"><span class="nm" style="display:block">${esc(p.name)}</span><span class="sub num">${n(p.chips)}${notes ? ` · ${notes}` : ''}</span></span>
      ${admin ? `<button class="icon" data-a="move" data-id="${p.id}" data-d="-1" ${i ? '' : 'disabled style="opacity:.25"'} aria-label="Subir a ${esc(p.name)}">${ICON.up}</button><button class="icon" data-a="move" data-id="${p.id}" data-d="1" ${i < last ? '' : 'disabled style="opacity:.25"'} aria-label="Bajar a ${esc(p.name)}">${ICON.down}</button><button class="icon" data-a="player" data-id="${p.id}" aria-label="Editar a ${esc(p.name)}">${ICON.edit}</button>` : ''}</li>`;
  }).join('')}</ol>`;
}
const codeCard = () => `<div class="code"><img src="/api/rooms/${code}/qr.svg" alt="Código QR para entrar a la sala"><div class="grow"><span>Código de sala</span><strong>${code}</strong><button class="pill" data-a="share">Compartir enlace</button></div></div>`;
const blinds = () => (room.config.bb ? `ciegas ${n(room.config.sb)} / ${n(room.config.bb)}` : 'sin ciegas');

function lobby() {
  const { players, config } = room;
  const left = config.maxPlayers - players.length;
  $app.innerHTML = `${offBar()}<div class="wrap stack" style="gap:20px">
    <div><h2 style="font-size:2rem">${esc(room.name)}</h2><p class="soft num">${plural(config.startingChips, 'ficha', 'fichas')} por jugador, ${blinds()}</p></div>
    ${codeCard()}
    <div><div class="head"><h2>Orden de la mesa</h2><span class="soft num">${players.length} de ${config.maxPlayers}</span></div>
    <p class="soft" style="margin-top:4px">${me.admin ? 'Ordénalos como están sentados, hacia la izquierda. El primero reparte.' : 'El primero reparte y el turno sigue en este orden.'}</p>
    ${players.length ? seatList(me.admin) : ''}</div>
    ${me.admin ? `<div class="pills">
      ${left > 0 ? '<button class="pill" data-a="sheet" data-s="add">Agregar sin celular</button>' : ''}
      ${players.length > 1 ? '<button class="pill" data-a="shuffle">Sortear orden</button>' : ''}
      <button class="pill" data-a="sheet" data-s="config">Configurar</button></div>
      <button class="btn main full" data-a="start" ${players.length < 2 ? 'disabled' : ''}>${players.length < 2 ? 'Faltan jugadores' : 'Repartir la primera mano'}</button>`
    : '<p class="btn quiet full" style="display:grid;place-items:center">Esperando a que el administrador empiece</p>'}
  </div>`;
}

// ---------- mesa ----------
const STREET = { preflop: ['Antes del flop', 0], flop: ['Flop', 3], turn: ['Turn', 4], river: ['River', 5] };

function game() {
  const h = room.hand;
  const ids = room.players.map((p) => p.id);
  const mine = Math.max(0, ids.indexOf(me.playerId));
  const N = ids.length;
  const H = N <= 4 ? 400 : N <= 7 ? 440 : N <= 9 ? 490 : 540;
  const place = (k, rx, ry) => {
    const t = Math.PI / 2 + (2 * Math.PI * k) / N;
    const pw = (v) => Math.sign(v) * Math.abs(v) ** 0.8;
    return [50 + rx * pw(Math.cos(t)), 47 + ry * pw(Math.sin(t))];
  };
  const wins = Object.fromEntries((h?.phase === 'done' ? h.result.winners : []).map((w) => [w.id, w.amount]));
  const seats = room.players.map((p, i) => {
    const s = h?.seats[p.id];
    const k = (i - mine + N) % N;
    const [x, y] = place(k, 40, 41);
    const [bx, by] = place(k, N > 8 ? 25 : 23, 25);
    const out = !s || s.folded;
    const cls = ['seat', h?.turnId === p.id && 'turn', out && !wins[p.id] && 'out', wins[p.id] && 'won'].filter(Boolean).join(' ');
    const amount = wins[p.id] ? `+${short(wins[p.id])}` : s && !p.chips && !s.folded && h.phase !== 'done' ? 'Todo' : short(p.chips);
    return `<div class="${cls}" style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%">${chip(p)}
      ${room.dealerId === p.id ? '<span class="d" title="Repartidor">D</span>' : ''}
      <div class="who"><span>${p.id === me.playerId ? 'Tú' : esc(p.name)}</span><b class="num">${amount}</b></div></div>
      ${s?.bet && h.turnId ? `<div class="bet num" style="left:${bx.toFixed(1)}%;top:${by.toFixed(1)}%"><span class="chip c${p.color}"></span>${short(s.bet)}</div>` : ''}`;
  }).join('');

  const done = h?.phase === 'done';
  const [label, cards] = STREET[h?.phase] ?? STREET[h?.phaseEnded] ?? ['', 0];
  const mid = h ? `<div class="mid">${`<div class="cards" aria-label="${cards} cartas en la mesa">${[0, 1, 2, 3, 4].map((i) => `<i class="${i < cards ? 'on' : ''}"></i>`).join('')}</div>`}
    <div class="potn num">${n(done ? h.result.pot : room.pot)}</div><div class="lbl">${done ? 'bote repartido' : h.phase === 'showdown' ? 'en el bote' : esc(label)}</div></div>` : '';

  $app.innerHTML = `<div class="game">${offBar()}
    <header class="bar"><div class="grow"><b>${esc(room.name)}</b><span class="num">Mano ${room.handNo}, ${blinds()}</span></div>
      ${me.admin ? `<button class="icon" data-a="undo" aria-label="Deshacer lo último" ${room.canUndo ? '' : 'disabled style="opacity:.3"'}>${ICON.undo}</button>` : ''}
      <button class="icon" data-a="sheet" data-s="menu" aria-label="Menú">${ICON.menu}</button></header>
    <div class="zone"><div class="table" style="--h:${H}px"><div class="felt"></div>${mid}${seats}</div></div>
    <section class="dock"><div>${dock()}</div></section></div>`;
}

function dock() {
  const h = room.hand;
  const l = room.legal;
  if (l) {
    const own = l.playerId === me.playerId;
    const who = P(l.playerId);
    if (own || (me.admin && playFor === room.seq)) return moves(l, own, who);
    const last = h.last ? `<p class="soft">${esc(P(h.last.playerId)?.name ?? '')}: ${h.last.text.toLowerCase()}${h.last.amount ? ` (${n(h.last.amount)})` : ''}</p>` : '';
    return `<p class="say">Turno de ${esc(who.name)}</p>${last}
      ${me.admin ? `<div class="row"><button class="btn ${who.claimed ? 'quiet' : 'main'} grow" data-a="playfor">Jugar por ${esc(who.name)}</button><button class="btn quiet" data-a="close">Cerrar apuestas</button></div>` : ''}`;
  }
  if (h?.phase === 'showdown') return showdown(h);
  if (h?.phase === 'done') {
    const w = h.result.winners;
    const rich = room.players.filter((p) => p.chips > 0);
    const text = w.map((x) => `${esc(x.id === me.playerId ? 'Tú' : x.name)} +${n(x.amount)}`).join(', ');
    const champion = rich.length === 1 ? `<p class="soft">${esc(rich[0].name)} se quedó con todas las fichas.${me.admin ? ' Para seguir, dale fichas a alguien desde el menú.' : ''}</p>` : '';
    return `<p class="say num">${w.length > 1 ? 'Ganaron' : 'Ganó'}: ${text}</p>${champion}
      ${me.admin ? (champion ? '<button class="btn main full" data-a="sheet" data-s="seats">Dar fichas</button>' : '<button class="btn main full" data-a="start">Repartir la siguiente mano</button>') : '<p class="soft">El administrador reparte la siguiente mano.</p>'}`;
  }
  return me.admin ? '<button class="btn main full" data-a="start">Repartir</button>' : '<p class="soft">Esperando la siguiente mano.</p>';
}

function moves(l, own, who) {
  const title = own ? 'Te toca' : `Juegas por ${esc(who.name)}`;
  if (raise?.seq === room.seq && l.canRaise) {
    const chips = rack(l);
    const pot = room.pot;
    const h = room.hand;
    const clamp = (v) => Math.max(l.minTo, Math.min(l.maxTo, Math.round(v)));
    const quick = [['Mínimo', l.minTo], ['½ bote', clamp(h.currentBet + (pot + l.toCall) / 2)], ['Bote', clamp(h.currentBet + pot + l.toCall)], ['Todo', l.maxTo]];
    return `<div class="amount"><span class="say">${h.currentBet ? 'Subir a' : 'Apostar'}</span><output class="num" id="to">${n(raise.to)}</output></div>
      <div class="rack">${chips.map(([v, c]) => `<button class="chip c${c} num" data-a="toss" data-v="${v}" ${raise.to >= l.maxTo ? 'disabled' : ''} aria-label="Agregar ${n(v)}">${short(v)}</button>`).join('')}</div>
      <input type="range" min="${l.minTo}" max="${l.maxTo}" value="${raise.to}" aria-label="Monto de la apuesta" data-r="to">
      <div class="pills" style="justify-content:space-between">${quick.map(([t, v]) => `<button class="pill" data-a="set" data-v="${v}">${t}</button>`).join('')}</div>
      <div class="moves n2"><button class="btn quiet" data-a="noraise">Volver</button><button class="btn main" data-a="raise" id="go">${raiseLabel(l)}</button></div>`;
  }
  const allIn = l.toCall > 0 && l.toCall + l.bet === l.maxTo;
  return `<div class="head"><p class="say">${title}</p><span class="soft num">${plural(who.chips, 'ficha', 'fichas')}</span></div>
    <div class="moves ${l.canRaise ? '' : 'n2'}">
      <button class="btn quiet bad" data-a="fold">Retirarse</button>
      <button class="btn ${l.canRaise ? 'paper' : 'main'}" data-a="call">${l.toCall ? `${allIn ? 'Ir con todo' : 'Igualar'}<small class="num">${n(l.toCall)}</small>` : 'Pasar'}</button>
      ${l.canRaise ? `<button class="btn main" data-a="openraise">${room.hand.currentBet ? 'Subir' : 'Apostar'}<small class="num">desde ${n(l.minTo)}</small></button>` : ''}</div>`;
}
const raiseLabel = (l) => (raise.to >= l.maxTo ? `Ir con todo, ${n(raise.to)}` : `${room.hand.currentBet ? 'Subir a' : 'Apostar'} ${n(raise.to)}`);

// Cinco fichas con valores útiles para el tamaño de las ciegas y de las fichas en juego.
function rack(l) {
  const all = [1, 5, 10, 25, 50, 100, 500, 1000, 5000, 10000, 50000, 100000, 500000, 1000000];
  const base = room.config.sb || Math.max(1, room.config.startingChips / 200);
  let i = all.findLastIndex((v) => v <= base);
  i = Math.max(0, Math.min(i, all.length - 5));
  const color = [7, 0, 1, 2, 3];
  return all.slice(i, i + 5).map((v, k) => [v, color[k]]);
}

function showdown(h) {
  if (picks.seq !== room.seq) picks = { seq: room.seq, w: h.pots.map((p) => (p.eligible.length === 1 ? [...p.eligible] : [])) };
  if (!me.admin) return `<p class="say">Se cierran las apuestas</p><p class="soft">El administrador define quién gana ${h.pots.length > 1 ? 'cada bote' : 'el bote'}.</p>`;
  const multi = h.pots.length > 1;
  const more = h.phaseEnded !== 'river' && h.pots.some((p) => p.eligible.length > 1);
  const ready = picks.w.every((w) => w.length);
  return `<p class="say">${h.pots.every((p) => p.eligible.length === 1) ? 'Todos los demás se retiraron' : '¿Quién ganó?'}</p>${more ? '<p class="soft">Destapen las cartas que faltan y elige al ganador.</p>' : ''}
    ${h.pots.map((p, i) => `<div class="potbox">${multi ? `<b class="num">${i ? `Bote secundario${h.pots.length > 2 ? ` ${i}` : ''}` : 'Bote principal'}: ${n(p.amount)}</b>` : ''}
      <div class="pick">${p.eligible.map((id) => `<button data-a="pick" data-i="${i}" data-id="${id}" aria-pressed="${picks.w[i].includes(id)}">${chip(P(id))}${esc(P(id).name)}</button>`).join('')}</div></div>`).join('')}
    ${h.pots.some((p) => p.eligible.length > 1) ? '<p class="soft">Si hay empate, elige a varios y se divide.</p>' : ''}
    <button class="btn main full num" data-a="award" ${ready ? '' : 'disabled'}>${multi ? 'Entregar los botes' : `Entregar ${n(h.pots[0].amount)}`}</button>`;
}

// ---------- hojas ----------
function openSheet(name, id) { sheet = { name, id }; drawSheet(); if (!$sheet.open) $sheet.showModal(); }
function closeSheet() { sheet = null; if ($sheet.open) $sheet.close(); }
$sheet.addEventListener('close', () => { sheet = null; });
$sheet.addEventListener('click', (e) => { if (e.target === $sheet) closeSheet(); });

function drawSheet() {
  const live = room.hand && room.hand.phase !== 'done';
  const top = (t) => `<div class="head"><h2>${t}</h2><button class="pill" type="button" data-a="closesheet">Cerrar</button></div>`;
  const wait = live ? '<p class="soft">Podrás cambiar esto cuando termine la mano.</p>' : '';
  let html = '';
  if (sheet.name === 'menu') {
    html = `${top(esc(room.name))}${codeCard()}
      <button class="btn full" data-a="sheet" data-s="seats">${me.admin ? 'Jugadores, orden y fichas' : 'Jugadores y fichas'}</button>
      ${me.admin ? '<button class="btn full" data-a="sheet" data-s="config">Ciegas y configuración</button>' : ''}
      <button class="btn full" data-a="sheet" data-s="hands">Manos jugadas</button>
      <button class="btn quiet full" data-a="home">Salir al inicio</button>`;
  } else if (sheet.name === 'seats') {
    const edit = me.admin && !live;
    html = `${top('Jugadores')}${me.admin ? wait : ''}${seatList(edit)}
      ${me.admin && room.players.length < room.config.maxPlayers ? '<button class="btn full" data-a="sheet" data-s="add">Agregar sin celular</button>' : ''}`;
  } else if (sheet.name === 'add') {
    html = `${top('Agregar jugador')}<p class="soft">Tú juegas sus turnos. Si después consigue celular, entra con el código y toma su puesto.</p>
      <form class="stack" data-f="add"><label class="f">Nombre<input name="name" maxlength="18" required autocomplete="off"></label><button class="btn main full">Agregar</button></form>`;
  } else if (sheet.name === 'player') {
    const p = P(sheet.id);
    if (!p) return closeSheet();
    html = `${top(esc(p.name))}${wait}
      <form class="stack" data-f="chips"><label class="f">Fichas<input name="chips" inputmode="numeric" pattern="[0-9]*" maxlength="10" value="${p.chips}" ${live ? 'disabled' : ''} required autocomplete="off"></label>
      <div class="pills"><button type="button" class="pill num" data-a="rebuy" ${live ? 'disabled' : ''}>+ ${n(room.config.startingChips)}</button></div>
      <button class="btn main full" ${live ? 'disabled' : ''}>Guardar fichas</button></form>
      <button class="btn full" data-a="away" ${live ? 'disabled' : ''}>${p.away ? 'Volver a repartirle' : 'Pausar, no repartirle'}</button>
      ${p.id === me.playerId ? '' : `${p.claimed ? '<button class="btn full" data-a="release">Liberar puesto<small>Para entrar desde otro celular</small></button>' : ''}
      <button class="btn quiet bad full" data-a="remove" ${live ? 'disabled' : ''}>Quitar de la sala</button>`}`;
  } else if (sheet.name === 'config') {
    const c = room.config;
    form.cfgPlayers = c.maxPlayers;
    html = `${top('Configurar')}${wait}<form class="stack" data-f="config">
      <div class="stack" style="gap:6px"><b style="font-weight:600;font-size:.95rem">Jugadores</b>${stepper('cfgPlayers', c.maxPlayers, Math.max(2, room.players.length), 12)}</div>
      ${numIn('startingChips', c.startingChips, room.status === 'lobby' ? 'Fichas para cada jugador' : 'Fichas para quien entre')}
      <div class="two">${numIn('sb', c.sb, 'Ciega pequeña')}${numIn('bb', c.bb, 'Ciega grande')}</div>
      <p class="err" role="alert"></p><button class="btn main full" ${live ? 'disabled' : ''}>Guardar</button></form>`;
  } else if (sheet.name === 'hands') {
    const list = sheet.data;
    if (!list) api(`/${code}/hands`).then((d) => { if (sheet?.name === 'hands') { sheet.data = d; drawSheet(); } }).catch((e) => toast(e.message));
    html = `${top('Manos jugadas')}${!list ? '<p class="soft">Cargando…</p>' : !list.length ? '<p class="soft">Todavía no termina la primera mano.</p>' : `<ol class="seats">${list.map((x) => `<li><span class="pos num">${x.no}</span><span class="grow nm">${x.result.winners.map((w) => esc(w.name)).join(', ')}</span><b class="num">${n(x.result.pot)}</b></li>`).join('')}</ol>`}`;
  }
  $sheet.innerHTML = `<div class="stack">${html}</div>`;
}

// ---------- eventos ----------
const actions = {
  new: () => { create(); scrollTo(0, 0); },
  home: () => { closeSheet(); history.pushState(null, '', '/'); route(); },
  step: (b) => {
    const { n: k, d, min, max } = b.dataset;
    form[k] = Math.max(+min, Math.min(+max, form[k] + +d));
    b.parentElement.querySelector('output').textContent = form[k];
  },
  preset: (b) => {
    const f = b.closest('form');
    const v = +b.dataset.v;
    f.startingChips.value = v; f.sb.value = v / 200 < 5 ? Math.ceil(v / 200) : v / 200; f.bb.value = f.sb.value * 2;
  },
  claim: (b) => enter({ playerId: b.dataset.id }),
  share: async () => {
    const url = `${location.origin}/${code}`;
    if (navigator.share) { try { await navigator.share({ title: room.name, text: `Entra a ${room.name}`, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(url); toast('Enlace copiado.'); } catch { toast(url); }
  },
  sheet: (b) => openSheet(b.dataset.s),
  closesheet: closeSheet,
  player: (b) => openSheet('player', b.dataset.id),
  move: (b) => {
    const ids = room.players.map((p) => p.id);
    const i = ids.indexOf(b.dataset.id);
    const j = i + +b.dataset.d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    send('order', { ids });
  },
  shuffle: () => {
    const ids = room.players.map((p) => p.id);
    for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    send('order', { ids });
  },
  start: () => send('start'),
  undo: () => send('undo'),
  close: () => { if (confirm('¿Cerrar las apuestas ya y pasar a definir al ganador?')) send('close'); },
  playfor: () => { playFor = room.seq; render(); },
  fold: () => send('act', { move: 'fold' }),
  call: () => send('act', { move: 'call' }),
  openraise: () => { raise = { seq: room.seq, to: room.legal.minTo }; render(); },
  noraise: () => { raise = null; render(); },
  toss: (b) => {
    const l = room.legal;
    // El primer toque sobre el mínimo parte desde ahí; los demás se suman.
    raise.to = Math.min(l.maxTo, raise.to + +b.dataset.v);
    render();
  },
  set: (b) => { raise.to = +b.dataset.v; render(); },
  raise: () => send('act', { move: 'raise', to: raise.to }),
  pick: (b) => {
    const w = picks.w[+b.dataset.i];
    const at = w.indexOf(b.dataset.id);
    if (at < 0) w.push(b.dataset.id); else w.splice(at, 1);
    render();
  },
  award: () => send('award', { winners: picks.w }),
  rebuy: (b) => { const f = b.closest('form'); f.chips.value = (+f.chips.value || 0) + room.config.startingChips; },
  away: async () => { if (await send('away', { playerId: sheet.id, away: !P(sheet.id).away })) closeSheet(); },
  release: async () => { if (await send('release', { playerId: sheet.id })) { closeSheet(); toast('Puesto libre. Ya se puede tomar con el código.'); } },
  remove: async () => {
    const p = P(sheet.id);
    if (confirm(`¿Quitar a ${p.name} de la sala? Se pierden sus fichas.`) && await send('remove', { playerId: p.id })) closeSheet();
  },
};

async function enter(body) {
  try {
    const d = await api(`/${code}/join`, body);
    store.set(`fichas:${code}`, d.token);
    me = d.me;
    document.activeElement?.blur();
    accept(d.room);
  } catch (e) { ($app.querySelector('.err') ?? $toast).textContent = e.message; }
}

const forms = {
  find: (d) => open(d.code.trim(), true),
  create: async (d, f) => {
    try {
      const adminPlays = f.adminPlays.checked;
      const out = await api('', { name: d.name, adminName: d.adminName, adminPlays, maxPlayers: form.maxPlayers, startingChips: d.startingChips, sb: d.sb, bb: d.bb });
      store.set('fichas:name', d.adminName);
      code = out.room.code;
      store.set(`fichas:${code}`, out.token);
      me = out.me;
      room = null;
      history.pushState(null, '', `/${code}`);
      accept(out.room);
      scrollTo(0, 0);
      listen();
    } catch (e) { f.querySelector('.err').textContent = e.message; }
  },
  join: async (d) => { store.set('fichas:name', d.name); await enter({ name: d.name }); },
  add: async (d) => { if (await send('add', { name: d.name })) closeSheet(); },
  chips: async (d) => { if (await send('chips', { playerId: sheet.id, chips: d.chips })) closeSheet(); },
  config: async (d) => {
    if (await send('config', { config: { maxPlayers: form.cfgPlayers, startingChips: d.startingChips, sb: d.sb, bb: d.bb } })) closeSheet();
  },
};

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]');
  if (b && !b.disabled) actions[b.dataset.a]?.(b);
});
document.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-f]');
  if (!f) return;
  e.preventDefault();
  const btn = f.querySelector('button:not([type=button])');
  btn.disabled = true;
  await forms[f.dataset.f](Object.fromEntries(new FormData(f)), f);
  btn.disabled = false;
});
document.addEventListener('input', (e) => {
  if (e.target.dataset.r !== 'to' || !raise) return;
  raise.to = +e.target.value;
  document.getElementById('to').textContent = n(raise.to);
  document.getElementById('go').textContent = raiseLabel(room.legal);
});

route();
