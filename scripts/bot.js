// Oefenbots: `npm run bot -- ABCD 2` zet 2 bots in kamer ABCD.
// Ze tekenen krabbels en raden met de hints: hoe meer letters zichtbaar, hoe groter de kans.
import { io } from 'socket.io-client';
import { SEED_WORDS } from '../server/words.js';

const [code, countArg = '1', urlArg] = process.argv.slice(2);
if (!code) {
  console.log('Gebruik: npm run bot -- <KAMERCODE> [aantal] [url]');
  process.exit(1);
}
const url = urlArg || process.env.KRABBEL_URL || `http://localhost:${process.env.PORT || 3000}`;
const NAMES = ['Robo Rik', 'Bot Bea', 'Pixel Piet', 'Krabbot', 'Tekentje'];
const COLORS = ['#16b3b9', '#8e44d6', '#ff7a1a', '#7a5230', '#ef5da8'];
const WORDS = SEED_WORDS.map((w) => w.word);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startBot(i) {
  const name = NAMES[i % NAMES.length];
  const socket = io(url, { transports: ['websocket'] });
  let state = null;
  let myId = null;
  let drawing = false;
  const tried = new Set();

  socket.on('connect', () => {
    socket.emit('room:join', { code: code.toUpperCase(), name, color: COLORS[i % COLORS.length], token: `bot-${code}-${i}` }, (res) => {
      if (!res.ok) {
        console.error(`[${name}] ${res.error}`);
        process.exit(1);
      }
      console.log(`[${name}] zit in kamer ${res.code}`);
    });
  });
  socket.on('room:you', ({ playerId }) => { myId = playerId; });
  socket.on('room:state', (s) => {
    if (s.phase !== state?.phase) tried.clear();
    state = s;
  });
  socket.on('turn:choices', async ({ choices }) => {
    await sleep(1500 + Math.random() * 2500);
    socket.emit('word:pick', Math.floor(Math.random() * choices.length));
  });
  socket.on('turn:word', async () => {
    if (state?.drawerId !== myId || drawing) return;
    drawing = true;
    await sleep(400); // turn:word komt net vóór de room:state met fase 'drawing'
    await doodle(socket, () => state?.phase === 'drawing' && state.drawerId === myId);
    drawing = false;
  });
  socket.on('react', () => {});

  // Raden: kandidaten die op het hintpatroon passen, met een kans die groeit met de tijd.
  setInterval(() => {
    if (!state || state.phase !== 'drawing' || state.drawerId === myId) return;
    const me = state.players.find((p) => p.id === myId);
    if (!me || me.guessed || !state.hint) return;
    const shown = [...state.hint].filter((c) => c !== '_' && c !== ' ').length;
    const left = (state.endsAt - Date.now()) / (state.settings.drawTime * 1000);
    if (Math.random() > 0.12 + shown * 0.1 + (1 - left) * 0.2) return;
    const pattern = new RegExp(`^${state.hint.replace(/_/g, '.')}$`, 'i');
    const options = WORDS.filter((w) => pattern.test(w) && !tried.has(w));
    if (!options.length) return;
    const guess = options[Math.floor(Math.random() * options.length)];
    tried.add(guess);
    socket.emit('chat', guess);
    if (Math.random() < 0.08) socket.emit('react', ['🔥', '😂', '🤔'][Math.floor(Math.random() * 3)]);
  }, 1800 + i * 300);
}

async function doodle(socket, still) {
  const colors = ['#1e1e24', '#e63946', '#1d6fd8', '#14a05c', '#f4a10b'];
  for (let s = 0; s < 7 && still(); s++) {
    const cx = 0.2 + Math.random() * 0.6, cy = 0.2 + Math.random() * 0.6;
    const r = 0.04 + Math.random() * 0.12;
    const c = colors[s % colors.length];
    const pts = [];
    const turns = 0.8 + Math.random();
    for (let a = 0; a <= Math.PI * 2 * turns; a += 0.12) {
      const wob = 1 + Math.sin(a * 3) * 0.12;
      pts.push(cx + Math.cos(a) * r * wob * 0.62, cy + Math.sin(a) * r * wob);
    }
    socket.emit('draw:op', { k: 'b', c, w: 6 + Math.round(Math.random() * 10), e: false, x: pts[0], y: pts[1] });
    for (let k = 2; k < pts.length && still(); k += 6) {
      const chunk = pts.slice(k, k + 6);
      socket.emit('draw:op', { k: 'p', p: chunk });
      socket.emit('draw:cursor', { x: chunk[chunk.length - 2], y: chunk[chunk.length - 1], down: true });
      await sleep(45);
    }
    socket.emit('draw:cursor', { x: cx, y: cy, down: false });
    await sleep(600 + Math.random() * 900);
  }
}

for (let i = 0; i < Number(countArg); i++) startBot(i);
