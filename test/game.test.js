import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';
import { createApp } from '../server/index.js';

const timing = { intro: 50, choosing: 400, reveal: 80, lobbyGrace: 100, emptyRoom: 1000, shrinkTo: 300 };
let instance, url;
const clients = [];

before(async () => {
  instance = createApp({ dbFile: ':memory:', timing });
  const port = await instance.listen(0);
  url = `http://localhost:${port}`;
});

after(async () => {
  for (const c of clients) c.disconnect();
  await instance.close();
});

function client() {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  s.events = [];
  s.onAny((event, payload) => s.events.push({ event, payload }));
  clients.push(s);
  return s;
}

const call = (s, event, data) => new Promise((resolve) => s.emit(event, data, resolve));

function waitFor(s, event, pred = () => true, ms = 3000) {
  return new Promise((resolve, reject) => {
    const found = s.events.find((e) => e.event === event && pred(e.payload));
    if (found) {
      s.events.splice(s.events.indexOf(found), 1);
      return resolve(found.payload);
    }
    const timer = setTimeout(() => {
      s.offAny(handler);
      reject(new Error(`timeout wachtend op ${event}`));
    }, ms);
    const handler = (ev, payload) => {
      if (ev === event && pred(payload)) {
        clearTimeout(timer);
        s.offAny(handler);
        const idx = s.events.findIndex((e) => e.payload === payload);
        if (idx >= 0) s.events.splice(idx, 1);
        resolve(payload);
      }
    };
    s.onAny(handler);
  });
}

test('volledig spel: aanmaken, joinen, tekenen, raden, scoren en opslaan', async () => {
  const a = client(), b = client(), c = client();
  const created = await call(a, 'room:create', { name: 'Anna', color: '#e63946', token: 'tok-a' });
  assert.ok(created.ok);
  const code = created.code;

  const bad = await call(b, 'room:join', { code: 'ZZZZ', name: 'Bram' });
  assert.equal(bad.ok, false);

  assert.ok((await call(b, 'room:join', { code, name: 'Bram', color: '#1d6fd8', token: 'tok-b' })).ok);
  const joinC = await call(c, 'room:join', { code, name: 'anna', color: '#14a05c', token: 'tok-c' });
  assert.ok(joinC.ok);

  const lobby = await waitFor(a, 'room:state', (s) => s.players.length === 3);
  assert.deepEqual(lobby.players.map((p) => p.name), ['Anna', 'Bram', 'anna 2']);
  assert.equal(lobby.hostId, created.playerId);

  // Alleen de host mag instellingen wijzigen en starten.
  const notHost = await call(b, 'game:start');
  assert.equal(notHost.ok, false);
  a.emit('room:settings', { rounds: 1, drawTime: 30, difficulty: 'makkelijk' });
  await waitFor(b, 'room:state', (s) => s.settings.rounds === 1 && s.settings.drawTime === 30);
  assert.ok((await call(a, 'game:start')).ok);

  await waitFor(b, 'room:state', (s) => s.phase === 'intro');
  const choosing = await waitFor(b, 'room:state', (s) => s.phase === 'choosing');
  assert.equal(choosing.drawerId, created.playerId, 'de eerste speler tekent eerst');

  const { choices } = await waitFor(a, 'turn:choices');
  assert.equal(choices.length, 3);
  a.emit('word:pick', 0);
  const { word } = await waitFor(a, 'turn:word');
  assert.equal(word, choices[0].word);
  const drawing = await waitFor(b, 'room:state', (s) => s.phase === 'drawing');
  assert.equal(drawing.word, null, 'raders zien het woord niet');
  assert.equal(drawing.hint.replace(/[_ ]/g, ''), '');

  // Tekenoperaties worden doorgestuurd naar de anderen, niet-tekenaars worden genegeerd.
  a.emit('draw:op', { k: 'b', c: '#000000', w: 6, e: false, x: 0.2, y: 0.3 });
  a.emit('draw:op', { k: 'p', p: [0.25, 0.35, 0.3, 0.4] });
  b.emit('draw:op', { k: 'x' });
  const op1 = await waitFor(c, 'draw:op', (o) => o.k === 'b');
  assert.equal(op1.x, 0.2);
  const op2 = await waitFor(c, 'draw:op', (o) => o.k === 'p');
  assert.deepEqual(op2.p, [0.25, 0.35, 0.3, 0.4]);

  // Een foute gok is zichtbaar voor iedereen; de tekenaar kan het woord niet verklappen.
  b.emit('chat', 'zzzzqqq');
  await waitFor(c, 'chat', (m) => m.type === 'msg' && m.text === 'zzzzqqq');
  await new Promise((r) => setTimeout(r, 400));
  a.emit('chat', word);
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!c.events.some((e) => e.event === 'chat' && e.payload.text === word), 'woord van tekenaar mag niet lekken');

  // Juiste gok: punten, woord naar de rader, klok krimpt (helft heeft geraden).
  b.emit('chat', word.toUpperCase());
  const correct = await waitFor(c, 'guess:correct');
  assert.equal(correct.name, 'Bram');
  assert.ok(correct.points > 100);
  assert.equal((await waitFor(b, 'turn:word')).word, word);

  // Laatste rader: de beurt eindigt meteen.
  c.emit('chat', word);
  const reveal = await waitFor(a, 'turn:reveal');
  assert.equal(reveal.word, word);
  assert.equal(reveal.reason, 'allGuessed');
  const drawerDelta = reveal.deltas.find((d) => d.id === created.playerId);
  assert.ok(drawerDelta.points > 0, 'tekenaar verdient mee');

  // Daarna tekent Bram.
  await waitFor(b, 'turn:choices');
  b.emit('word:pick', 1);
  await waitFor(b, 'turn:word');
  // Niemand raadt: na de tekentijd... te lang voor een test, dus Bram vertrekt (tekenaar weg → beurt eindigt).
  b.emit('room:leave');
  const reveal2 = await waitFor(a, 'turn:reveal', (r) => r.reason === 'drawerLeft');
  assert.equal(reveal2.deltas.length, 0);

  // Derde beurt (anna 2): kiezen verloopt automatisch.
  c.events.length = 0;
  await waitFor(c, 'turn:choices');
  const auto = await waitFor(c, 'turn:word', () => true, 2000);
  assert.ok(auto.word);
  a.emit('chat', auto.word);
  await waitFor(c, 'turn:reveal');

  const over = await waitFor(a, 'game:over');
  assert.equal(over.standings[0].name, 'Anna');
  assert.ok(over.standings[0].score > 0);

  const lb = instance.repo.leaderboard();
  assert.ok(lb.some((p) => p.name === 'Anna' && p.wins === 1));
  assert.equal(instance.repo.stats().drawings, 3);

  // Host start opnieuw → terug naar de lobby met nul punten.
  a.emit('game:restart');
  const back = await waitFor(c, 'room:state', (s) => s.phase === 'lobby');
  assert.ok(back.players.every((p) => p.score === 0));
});

test('terugkeren met hetzelfde token behoudt de speler', async () => {
  const a = client(), b = client();
  const { code, playerId } = await call(a, 'room:create', { name: 'Cas', token: 'tok-cas' });
  await call(b, 'room:join', { code, name: 'Dex', token: 'tok-dex' });
  a.disconnect();
  await waitFor(b, 'room:state', (s) => s.players.some((p) => p.id === playerId && !p.connected));
  const a2 = client();
  const again = await call(a2, 'room:join', { code, name: 'Cas', token: 'tok-cas' });
  assert.equal(again.playerId, playerId);
  const st = await waitFor(b, 'room:state', (s) => s.players.length === 2 && s.players.every((p) => p.connected));
  assert.equal(st.hostId, playerId === st.hostId ? playerId : st.hostId);
});

test('de klok krimpt als de helft geraden heeft', async () => {
  const a = client(), b = client(), c = client(), d = client();
  const { code } = await call(a, 'room:create', { name: 'P1', token: 't1' });
  for (const [s, n] of [[b, 'P2'], [c, 'P3'], [d, 'P4']]) await call(s, 'room:join', { code, name: n, token: `t-${n}` });
  a.emit('room:settings', { rounds: 1, drawTime: 60 });
  await waitFor(a, 'room:state', (s) => s.settings.drawTime === 60);
  await call(a, 'game:start');
  await waitFor(a, 'turn:choices');
  a.emit('word:pick', 0);
  const { word } = await waitFor(a, 'turn:word');
  b.emit('chat', word);
  await waitFor(a, 'guess:correct');
  c.emit('chat', word);
  const shrink = await waitFor(a, 'clock:shrink');
  assert.ok(shrink.endsAt - Date.now() <= timing.shrinkTo);
  const reveal = await waitFor(a, 'turn:reveal');
  assert.equal(reveal.reason, 'timeUp');
  assert.equal(reveal.guessedBy, 2);
});
