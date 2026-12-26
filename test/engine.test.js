import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../src/engine.js';

function table(chips, { sb = 5, bb = 10 } = {}) {
  const st = G.createRoom({ code: 'TEST', name: 'Mesa', maxPlayers: 12, startingChips: 1000, sb, bb });
  chips.forEach((c, i) => {
    G.addPlayer(st, { id: 'abcdefghijkl'[i], name: `J${i}`, claimed: true });
    st.players[i].chips = c;
  });
  return st;
}
const sum = (st) => st.players.reduce((a, p) => a + p.chips, 0) + (st.hand && st.hand.phase !== 'done' ? st.hand.order.reduce((a, id) => a + st.hand.seats[id].total, 0) : 0);
const chips = (st) => st.players.map((p) => p.chips);

test('ciegas, turnos y ronda completa', () => {
  const st = table([1000, 1000, 1000, 1000]);
  G.startHand(st);
  assert.equal(st.hand.dealerId, 'a');
  assert.deepEqual([st.hand.sbId, st.hand.bbId, st.hand.turnId], ['b', 'c', 'd']);
  G.act(st, { move: 'call' }); G.act(st, { move: 'call' }); G.act(st, { move: 'call' });
  assert.equal(st.hand.turnId, 'c', 'la ciega grande conserva su opción');
  assert.equal(G.legal(st).canRaise, true);
  G.act(st, { move: 'call' });
  assert.equal(st.hand.phase, 'flop');
  assert.equal(st.hand.turnId, 'b');
});

test('mano a mano: el repartidor pone la pequeña y abre', () => {
  const st = table([1000, 1000]);
  G.startHand(st);
  assert.deepEqual([st.hand.sbId, st.hand.bbId, st.hand.turnId], ['a', 'b', 'a']);
  G.act(st, { move: 'call' }); G.act(st, { move: 'call' });
  assert.equal(st.hand.turnId, 'b');
});

test('todos se retiran: gana el último y recupera lo no igualado', () => {
  const st = table([1000, 1000, 1000]);
  G.startHand(st);
  G.act(st, { move: 'raise', to: 300 }); G.act(st, { move: 'fold' }); G.act(st, { move: 'fold' });
  assert.equal(st.hand.phase, 'showdown');
  assert.deepEqual(st.hand.pots, [{ amount: 25, eligible: ['a'] }]);
  G.award(st, [['a']]);
  assert.deepEqual(chips(st), [1015, 995, 990]);
});

test('botes secundarios con tres "todo" distintos', () => {
  const st = table([100, 300, 500]);
  G.startHand(st);
  G.act(st, { move: 'raise', to: 100 }); G.act(st, { move: 'raise', to: 300 }); G.act(st, { move: 'call' });
  assert.equal(st.hand.phase, 'showdown');
  assert.deepEqual(st.hand.pots, [{ amount: 300, eligible: ['a', 'b', 'c'] }, { amount: 400, eligible: ['b', 'c'] }]);
  G.award(st, [['a'], ['c']]);
  assert.deepEqual(chips(st), [300, 0, 600]);
});

test('empate con ficha impar', () => {
  const st = table([1000, 1000, 1000], { sb: 1, bb: 5 });
  G.startHand(st);
  G.act(st, { move: 'call' }); G.act(st, { move: 'fold' }); G.closeBetting(st);
  assert.equal(st.hand.pots.reduce((a, p) => a + p.amount, 0), 11);
  G.award(st, [['a', 'c']]);
  assert.deepEqual(chips(st), [1000, 999, 1001]);
});

test('un "todo" corto no reabre las subidas', () => {
  const st = table([1000, 1000, 130]);
  G.startHand(st);
  G.act(st, { move: 'raise', to: 100 }); G.act(st, { move: 'call' }); G.act(st, { move: 'raise', to: 130 });
  assert.equal(st.hand.turnId, 'a');
  assert.equal(G.legal(st).canRaise, false);
  assert.equal(G.legal(st).toCall, 30);
});

test('subida mínima y validaciones', () => {
  const st = table([1000, 1000, 1000]);
  G.startHand(st);
  assert.throws(() => G.act(st, { move: 'raise', to: 15 }), G.GameError);
  assert.throws(() => G.act(st, { move: 'raise', to: 1001 }), G.GameError);
  assert.throws(() => G.act(st, { move: 'raise', to: 40.5 }), G.GameError);
  assert.throws(() => G.award(st, [['a']]), G.GameError);
  assert.throws(() => G.setChips(st, 'a', 5), G.GameError);
  G.act(st, { move: 'raise', to: 50 });
  assert.equal(G.legal(st).minTo, 90);
});

test('deshacer regresa exactamente al estado anterior', () => {
  const st = table([1000, 1000, 1000]);
  G.startHand(st);
  const before = JSON.stringify(G.view(st).hand) + chips(st);
  G.act(st, { move: 'raise', to: 60 });
  G.undo(st);
  assert.equal(JSON.stringify(G.view(st).hand) + chips(st), before);
});

test('el botón rota y salta a quien no tiene fichas', () => {
  const st = table([1000, 0, 1000, 1000]);
  const seen = [];
  for (let i = 0; i < 4; i++) {
    G.startHand(st); seen.push(st.hand.dealerId);
    while (st.hand.turnId) G.act(st, { move: 'fold' });
    G.award(st, st.hand.pots.map((p) => [p.eligible[0]]));
  }
  assert.deepEqual(seen, ['a', 'c', 'd', 'a']);
});

test('20.000 manos al azar: nunca se crean ni se pierden fichas', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor((seed / 0x7fffffff) * n) % n; };
  for (let g = 0; g < 2000; g++) {
    const blinds = [{ sb: 5, bb: 10 }, { sb: 0, bb: 0 }, { sb: 0, bb: 7 }][rnd(3)];
    const st = table(Array.from({ length: 2 + rnd(9) }, () => 1 + rnd(400)), blinds);
    const total = sum(st);
    for (let k = 0; k < 10 && st.players.filter((p) => p.chips > 0).length > 1; k++) {
      G.startHand(st);
      let steps = 0;
      while (st.hand.turnId) {
        assert.ok(++steps < 500, 'la mano debe terminar');
        const l = G.legal(st);
        const r = rnd(10);
        if (r < 2) G.act(st, { move: 'fold' });
        else if (r < 7 || !l.canRaise) G.act(st, { move: 'call' });
        else G.act(st, { move: 'raise', to: l.minTo + rnd(l.maxTo - l.minTo + 1) });
        assert.equal(sum(st), total);
      }
      assert.equal(st.hand.phase, 'showdown');
      assert.ok(st.hand.pots.length && st.hand.pots.every((p) => p.eligible.length > 0 && p.amount >= 0));
      G.award(st, st.hand.pots.map((p) => p.eligible.filter((_, i) => i === 0 || rnd(3) === 0)));
      assert.equal(sum(st), total);
      assert.ok(st.players.every((p) => p.chips >= 0 && Number.isInteger(p.chips)));
    }
  }
});
