import { io } from '/socket.io/socket.io.esm.min.js';
import { Board } from './board.js';
import { Stage } from './scene.js';
import { audio } from './audio.js';

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const h = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  for (const c of children) el.append(c);
  return el;
};

const PLAYER_COLORS = ['#e63946', '#1d6fd8', '#14a05c', '#f4a10b', '#8e44d6', '#ef5da8', '#16b3b9', '#7a5230', '#2f3542', '#ff7a1a'];
const PALETTE = ['#1e1e24', '#ffffff', '#8a8f9c', '#e63946', '#ff7a1a', '#ffd23f', '#14a05c', '#16b3b9', '#1d6fd8', '#8e44d6', '#ef5da8', '#7a5230'];
const SIZES = [4, 9, 18, 36];
const REACTIONS = ['🔥', '😂', '😱', '👏', '🤔', '💀'];
const DIFF_LABEL = { 1: 'makkelijk ×1', 2: 'gemiddeld ×1,5', 3: 'moeilijk ×2' };
const TENSION_WINDOW = 15000;
const RING = 276.46;

// ───────────────────────── toestand ─────────────────────────

const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const session = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch {} },
};

// Token per tabblad: verversen houdt je plek, een tweede tabblad is een nieuwe speler.
const me = {
  token: session.get('krabbel:token') || (crypto.randomUUID?.() ?? String(Math.random()).slice(2) + Date.now()),
  name: store.get('krabbel:name', ''),
  color: store.get('krabbel:color', PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)]),
};
session.set('krabbel:token', me.token);
store.set('krabbel:color', me.color);

let state = null;
let myId = null;
let myWord = null;
let myChoices = null;
let clockOffset = 0;
let lastSecond = null;
let shownScores = new Map();
let revealedSlots = new Set();
let lastRemoteColor = '#1e1e24';
let replayTimer = null;
const tool = { mode: 'pen', color: PALETTE[0], size: SIZES[1] };

const board = new Board();
const stage = new Stage($('#scene'), board);
board.onInk = (x, y, c) => stage.inkSpark(x, y, c);

const socket = io({ transports: ['websocket', 'polling'] });

const serverNow = () => Date.now() + clockOffset;
const isDrawer = () => state?.phase === 'drawing' && state.drawerId === myId;
const playerById = (id) => state?.players.find((p) => p.id === id);

// ───────────────────────── schermen ─────────────────────────

let screen = 'home';
function showScreen(name) {
  if (screen === name) return;
  screen = name;
  document.body.dataset.screen = name;
  for (const s of $$('.screen')) s.classList.toggle('is-active', s.id === name);
  stage.setMode(name === 'home' ? 'home' : state?.phase === 'gameover' ? 'podium' : 'game');
  if (name === 'home') startHomeReplay();
  else stopHomeReplay();
  requestAnimationFrame(updateStageRect);
}

function updateStageRect() {
  const el = $(`#${screen} .stage`);
  if (el) stage.setStageRect(el.getBoundingClientRect());
}
const ro = new ResizeObserver(() => updateStageRect());
for (const el of $$('.stage')) ro.observe(el);
window.addEventListener('resize', updateStageRect);

function toast(text, isError = false) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.toggle('is-error', isError);
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 3200);
}

function flash(color = '#ffffff', opacity = 0.5) {
  const f = $('#flash');
  f.style.background = color;
  f.style.setProperty('--flash-o', opacity);
  f.classList.remove('go');
  void f.offsetWidth;
  f.classList.add('go');
}

function floatEmoji(emoji, x, y) {
  const el = h('span', { className: 'floater', textContent: emoji });
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.setProperty('--dx', `${(Math.random() - 0.5) * 120}px`);
  $('#floaters').append(el);
  setTimeout(() => el.remove(), 2300);
}

// ───────────────────────── startscherm ─────────────────────────

function capButton(color, group, checked) {
  const b = h('button', { type: 'button', className: 'cap' });
  b.style.setProperty('--c', color);
  b.setAttribute('role', 'radio');
  b.setAttribute('aria-checked', String(checked));
  b.setAttribute('aria-label', color);
  b.dataset.color = color;
  b.dataset.group = group;
  return b;
}

function initHome() {
  const colors = $('#colors');
  for (const c of PLAYER_COLORS) colors.append(capButton(c, 'me', c === me.color));
  colors.addEventListener('click', (e) => {
    const b = e.target.closest('.cap');
    if (!b) return;
    me.color = b.dataset.color;
    store.set('krabbel:color', me.color);
    for (const x of $$('.cap', colors)) x.setAttribute('aria-checked', String(x === b));
    audio.unlock();
    audio.play('click');
  });

  $('#name').value = me.name;
  const urlCode = location.pathname.match(/^\/k\/([A-Za-z]{4})/)?.[1];
  if (urlCode) {
    $('#code').value = urlCode.toUpperCase();
    $('#join').classList.add('btn-primary');
    $('#create').classList.remove('btn-primary');
  }

  $('#home-form').addEventListener('submit', (e) => {
    e.preventDefault();
    audio.unlock();
    const name = $('#name').value.trim();
    if (!name) {
      $('#name').focus();
      return toast('Vul eerst je naam in.', true);
    }
    me.name = name;
    store.set('krabbel:name', name);
    const action = e.submitter?.value || (urlCode ? 'join' : 'create');
    if (action === 'join') {
      const code = $('#code').value.trim().toUpperCase();
      if (code.length !== 4) {
        $('#code').focus();
        return toast('Een kamercode heeft 4 letters.', true);
      }
      joinRoom(code);
    } else createRoom();
  });

  loadHall();
}

async function loadHall() {
  try {
    const [lb, stats] = await Promise.all([fetch('/api/leaderboard').then((r) => r.json()), fetch('/api/stats').then((r) => r.json())]);
    const list = $('#leaderboard');
    if (lb.length) {
      list.replaceChildren(...lb.map((p) => {
        const dot = h('span', { className: 'dot' });
        dot.style.background = p.color;
        return h('li', {}, dot, h('span', { textContent: p.name }),
          h('span', { className: 'meta', textContent: `${p.wins} ${p.wins === 1 ? 'zege' : 'zeges'}, ${p.best_score} top` }));
      }));
    }
    if (stats.drawings) $('#stats').textContent = `${stats.drawings} tekeningen in ${stats.games} spellen. ${stats.liveRooms} ${stats.liveRooms === 1 ? 'kamer' : 'kamers'} nu live.`;
  } catch {}
}

let recentDrawings = null;
async function startHomeReplay() {
  stopHomeReplay();
  if (!recentDrawings) {
    try { recentDrawings = await fetch('/api/drawings/recent').then((r) => r.json()); } catch { recentDrawings = []; }
  }
  if (screen !== 'home') return;
  if (!recentDrawings.length) {
    await document.fonts?.ready;
    board.writeTitle('Krabbel', 'Teken snel. Raad sneller.');
    $('#replay-caption').textContent = '';
    return;
  }
  let i = 0;
  const next = () => {
    if (screen !== 'home') return;
    const d = recentDrawings[i++ % recentDrawings.length];
    $('#replay-caption').textContent = `‘${d.word}’, getekend door ${d.drawer_name}`;
    board.replay(d.ops, { duration: 6000, onDone: () => { replayTimer = setTimeout(next, 2500); } });
  };
  next();
}
function stopHomeReplay() {
  clearTimeout(replayTimer);
  board.stopReplay();
}

// ───────────────────────── kamers ─────────────────────────

function afterJoin(res) {
  if (!res?.ok) {
    session.set('krabbel:room', null);
    toast(res?.error || 'Meedoen lukte niet.', true);
    if (screen !== 'home') showScreen('home');
    return;
  }
  myId = res.playerId;
  session.set('krabbel:room', res.code);
  history.replaceState(null, '', `/k/${res.code}`);
}

function createRoom() {
  socket.emit('room:create', { name: me.name, color: me.color, token: me.token }, afterJoin);
}
function joinRoom(code) {
  socket.emit('room:join', { code, name: me.name, color: me.color, token: me.token }, afterJoin);
}

socket.on('connect', () => {
  // Na een verbroken verbinding of paginaverversing automatisch terug de kamer in.
  const code = session.get('krabbel:room');
  if (code && me.name) joinRoom(code);
});
socket.on('disconnect', () => toast('Verbinding verbroken. Opnieuw verbinden…', true));

function leaveRoom() {
  socket.emit('room:leave');
  session.set('krabbel:room', null);
  state = null;
  myId = null;
  history.replaceState(null, '', '/');
  stage.setPlayers([]);
  stage.setTension(0);
  audio.setTension(0);
  audio.setMode('lobby');
  setOverlay(null);
  showScreen('home');
  loadHall();
}

// ───────────────────────── lobby ─────────────────────────

function initLobby() {
  $('#copy-link').addEventListener('click', async () => {
    const url = `${location.origin}/k/${state?.code}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('Link gekopieerd. Stuur hem naar je vrienden.');
    } catch {
      toast(url);
    }
  });
  $('#leave').addEventListener('click', leaveRoom);
  $('#start').addEventListener('click', () => {
    audio.unlock();
    socket.emit('game:start', null, (res) => res?.ok || toast(res?.error || 'Starten lukte niet.', true));
  });
  $$('#settings .stepper .btn').forEach((b) => b.addEventListener('click', () => {
    const rounds = (state?.settings.rounds ?? 3) + Number(b.dataset.step);
    socket.emit('room:settings', { ...state.settings, rounds });
    audio.play('click');
  }));
  for (const [id, key, cast] of [['#set-time', 'drawTime', Number], ['#set-diff', 'difficulty', String]]) {
    $(id).addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      socket.emit('room:settings', { ...state.settings, [key]: cast(b.dataset.value) });
      audio.play('click');
    });
  }
}

function renderLobby() {
  const s = state;
  const amHost = s.hostId === myId;
  $('#room-code').replaceChildren(...[...s.code].map((ch) => h('span', { textContent: ch })));
  const connected = s.players.filter((p) => p.connected);
  $('#player-count').textContent = `(${connected.length}/10)`;
  $('#lobby-players').replaceChildren(...s.players.map((p) => {
    const dot = h('span', { className: 'dot' });
    dot.style.background = p.color;
    const li = h('li', { className: p.connected ? '' : 'is-off' }, dot, h('span', { textContent: p.name + (p.id === myId ? ' (jij)' : '') }));
    if (p.isHost) li.append(h('span', { className: 'tag tag-host', textContent: 'host' }));
    else if (!p.connected) li.append(h('span', { className: 'tag', textContent: 'weg' }));
    return li;
  }));
  $('#settings').classList.toggle('is-readonly', !amHost);
  $('#set-rounds').textContent = s.settings.rounds;
  for (const b of $$('#set-time button')) b.setAttribute('aria-checked', String(Number(b.dataset.value) === s.settings.drawTime));
  for (const b of $$('#set-diff button')) b.setAttribute('aria-checked', String(b.dataset.value === s.settings.difficulty));
  for (const b of $$('.segmented button')) b.setAttribute('role', 'radio');

  const start = $('#start');
  start.hidden = !amHost;
  start.disabled = connected.length < 2;
  const host = playerById(s.hostId);
  $('#lobby-hint').textContent = amHost
    ? connected.length < 2 ? 'Wacht tot er minstens één vriend meedoet. Deel de link!' : 'Iedereen klaar? Dan begint het spel.'
    : `Wachten tot ${host?.name ?? 'de host'} het spel start.`;
}

// ───────────────────────── HUD ─────────────────────────

function initHud() {
  const palette = $('#palette');
  for (const c of PALETTE) palette.append(capButton(c, 'tool', c === tool.color));
  palette.addEventListener('click', (e) => {
    const b = e.target.closest('.cap');
    if (!b) return;
    tool.color = b.dataset.color;
    if (tool.mode === 'eraser') setTool('pen');
    for (const x of $$('.cap', palette)) x.setAttribute('aria-checked', String(x === b));
    audio.play('click');
  });

  const sizes = $('#sizes');
  for (const s of SIZES) {
    const b = h('button', { type: 'button', className: 'size' }, h('i'));
    b.firstChild.style.width = b.firstChild.style.height = `${Math.max(4, Math.min(26, s * 0.7))}px`;
    b.dataset.size = s;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', `Dikte ${s}`);
    b.setAttribute('aria-checked', String(s === tool.size));
    sizes.append(b);
  }
  sizes.addEventListener('click', (e) => {
    const b = e.target.closest('.size');
    if (!b) return;
    tool.size = Number(b.dataset.size);
    for (const x of $$('.size', sizes)) x.setAttribute('aria-checked', String(x === b));
    audio.play('click');
  });

  $$('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $('#undo').addEventListener('click', () => sendOp({ k: 'u' }));
  $('#clear').addEventListener('click', () => sendOp({ k: 'x' }));

  const reactions = $('#reactions');
  for (const e of REACTIONS) {
    const b = h('button', { type: 'button', textContent: e });
    b.setAttribute('aria-label', `Reageer met ${e}`);
    b.addEventListener('click', () => socket.emit('react', e));
    reactions.append(b);
  }

  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#chat-input');
    const text = input.value.trim();
    if (!text) return;
    socket.emit('chat', text);
    input.value = '';
  });

  $('#again').addEventListener('click', () => socket.emit('game:restart'));
  $('#home-btn').addEventListener('click', leaveRoom);

  window.addEventListener('keydown', (e) => {
    if (!isDrawer() || e.target.matches('input, textarea')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      sendOp({ k: 'u' });
    } else if (e.key === 'b') setTool('pen');
    else if (e.key === 'e') setTool('eraser');
    else if (e.key === 'f') setTool('fill');
  });
}

function setTool(mode) {
  tool.mode = mode;
  for (const b of $$('[data-tool]')) b.classList.toggle('is-on', b.dataset.tool === mode);
  audio.play('click');
}

function renderScoreboard() {
  const list = $('#scoreboard');
  const sorted = [...state.players].sort((a, b) => b.score - a.score);
  list.replaceChildren(...sorted.map((p, i) => {
    const li = h('li', {});
    li.style.setProperty('--c', p.color);
    li.classList.toggle('is-drawer', p.id === state.drawerId && ['choosing', 'drawing'].includes(state.phase));
    li.classList.toggle('has-guessed', p.guessed);
    li.classList.toggle('is-off', !p.connected);
    li.classList.toggle('is-me', p.id === myId);
    const status = !p.connected ? 'weggevallen'
      : p.id === state.drawerId && state.phase === 'drawing' ? 'tekent'
      : p.id === state.drawerId && state.phase === 'choosing' ? 'kiest een woord'
      : p.guessed ? 'geraden!' : state.phase === 'drawing' ? 'denkt na…' : '';
    const score = h('span', { className: 'pscore' });
    score.dataset.id = p.id;
    const before = shownScores.get(p.id) ?? p.score;
    score.textContent = before;
    if (before !== p.score) {
      li.classList.add('bump');
      countUp(score, before, p.score);
    }
    shownScores.set(p.id, p.score);
    li.append(h('span', { className: 'rank', textContent: i + 1 }), h('span', { className: 'pname', textContent: p.name }), score, h('span', { className: 'pstatus', textContent: status }));
    return li;
  }));
  $('#round-label').textContent = `Ronde ${Math.max(1, state.round)}/${state.rounds}`;
  $('#golden-badge').hidden = !state.golden;
}

function countUp(el, from, to) {
  const start = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - start) / 900);
    el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function renderHint() {
  const hint = $('#hint');
  const label = $('#hint-label');
  hint.classList.remove('is-known', 'is-solved');
  const me_ = playerById(myId);
  let text = null;
  if (state.phase === 'drawing' && myWord && state.drawerId === myId) {
    label.textContent = 'Jij tekent';
    text = myWord;
    hint.classList.add('is-known');
  } else if (state.phase === 'drawing' && myWord && me_?.guessed) {
    label.textContent = 'Geraden!';
    text = myWord;
    hint.classList.add('is-solved');
  } else if (state.phase === 'drawing' && state.hint) {
    label.textContent = 'Raad het woord';
    const slots = [...state.hint].map((ch, i) => {
      if (ch === ' ' || ch === '-') return h('span', { className: 'gap', textContent: ch === '-' ? '-' : '' });
      const s = h('span', { className: 'slot', textContent: ch === '_' ? '' : ch });
      if (ch !== '_' && !revealedSlots.has(i)) {
        s.classList.add('pop');
        revealedSlots.add(i);
      }
      return s;
    });
    const words = state.hint.split(' ').map((w) => w.length).join(', ');
    hint.replaceChildren(...slots, h('span', { className: 'len', textContent: `(${words})` }));
    return;
  } else if (state.phase === 'choosing') {
    label.textContent = state.drawerId === myId ? 'Kies je woord' : 'Even geduld';
    hint.replaceChildren(h('span', { textContent: '…' }));
    return;
  } else {
    label.textContent = state.phase === 'reveal' ? 'Het woord was' : 'Klaar?';
    text = state.word || '';
  }
  hint.replaceChildren(h('span', { textContent: text }));
}

function renderTray() {
  const drawing = isDrawer();
  document.body.classList.toggle('is-drawer', drawing);
  const myTurn = state.drawerId === myId && ['choosing', 'drawing'].includes(state.phase);
  document.body.classList.toggle('can-react', !myTurn && ['choosing', 'drawing', 'reveal'].includes(state.phase));
  stage.localDrawing = drawing;
  const input = $('#chat-input');
  const me_ = playerById(myId);
  input.placeholder = drawing ? 'Chatten mag, verklappen niet' : state.phase === 'drawing' && me_?.guessed ? 'Je hebt het! Chat met de andere raders' : state.phase === 'drawing' ? 'Typ je gok…' : 'Zeg iets…';
}

function setOverlay(name) {
  for (const id of ['intro', 'choose', 'reveal', 'over']) $(`#ov-${id}`).hidden = id !== name;
}

function renderChoose() {
  const mine = state.drawerId === myId && myChoices;
  $('#choose-mine').hidden = !mine;
  $('#choose-wait').hidden = !!mine;
  $('#chooser-name').textContent = playerById(state.drawerId)?.name ?? 'Iemand';
  if (mine && !$('#choices').childElementCount) {
    $('#choices').replaceChildren(...myChoices.map((c, i) => {
      const b = h('button', { type: 'button', className: 'choice' }, h('span', { className: 'w', textContent: c.word }), h('span', { className: 'd', textContent: DIFF_LABEL[c.difficulty] }));
      b.addEventListener('click', () => {
        socket.emit('word:pick', i);
        audio.play('flip');
        $('#choices').replaceChildren();
      });
      b.addEventListener('pointerenter', () => audio.play('click'));
      return b;
    }));
  }
}

function renderOver(standings) {
  const winner = standings[0];
  $('#winner').textContent = winner ? (winner.id === myId ? 'Jij wint!' : `${winner.name} wint!`) : 'Einde';
  $('#final-list').replaceChildren(...standings.map((p, i) => {
    const dot = h('span', { className: 'dot' });
    dot.style.background = p.color;
    return h('li', {}, h('span', { textContent: `${i + 1}.` }), dot, h('span', { textContent: p.name }), h('span', { className: 'sc', textContent: p.score }));
  }));
  const amHost = state?.hostId === myId;
  $('#again').hidden = !amHost;
  $('#over-hint').textContent = amHost ? '' : 'De host kan een nieuw spel starten.';
}

// ───────────────────────── serverberichten ─────────────────────────

let prevPhase = null;
socket.on('room:you', ({ playerId }) => { myId = playerId; });
socket.on('room:state', (s) => {
  clockOffset = s.now - Date.now();
  const phaseChanged = s.phase !== prevPhase;
  const prevDrawer = state?.drawerId;
  const prevPlayers = state?.players.length ?? 0;
  state = s;
  document.body.dataset.phase = s.phase;

  stage.setPlayers(s.players, { drawerId: ['choosing', 'drawing'].includes(s.phase) ? s.drawerId : null });
  if (s.players.length > prevPlayers && prevPlayers > 0) audio.play('pop');

  if (s.phase === 'lobby') {
    showScreen('lobby');
    renderLobby();
    setOverlay(null);
  } else {
    showScreen('hud');
    renderScoreboard();
    renderTray();
    if (phaseChanged || s.drawerId !== prevDrawer) onPhase(s.phase);
    renderHint();
    if (s.phase === 'choosing') renderChoose();
  }
  if (phaseChanged && s.phase === 'lobby') onPhase('lobby');
  prevPhase = s.phase;
});

function onPhase(phase) {
  stage.setTension(0);
  audio.setTension(0);
  $('#vignette').style.opacity = 0;
  $('#timer').classList.remove('is-danger');
  lastSecond = null;

  switch (phase) {
    case 'lobby':
      myWord = null;
      shownScores = new Map();
      stage.setMode('game');
      audio.setMode('lobby');
      writeLobbyBoard();
      break;
    case 'intro':
      stage.setMode('game');
      setOverlay('intro');
      $('#intro-round').textContent = `Ronde ${state.round}`;
      $('#intro-sub').textContent = state.golden ? 'Gouden ronde: alle punten dubbel!' : `van ${state.rounds}`;
      $('#intro-sub').classList.toggle('is-golden', state.golden);
      audio.setMode('silent');
      audio.play('round', state.golden);
      if (state.golden) flash('#ffd23f', 0.35);
      break;
    case 'choosing':
      myWord = null;
      revealedSlots = new Set();
      setOverlay('choose');
      $('#choices').replaceChildren();
      audio.setMode('silent');
      if (state.drawerId === myId) audio.play('yourTurn');
      else audio.play('drumroll', 2.4);
      break;
    case 'drawing':
      setOverlay(null);
      myChoices = null;
      audio.setMode('game');
      audio.play('whoosh');
      break;
    case 'reveal':
      setOverlay('reveal');
      audio.setMode('silent');
      break;
    case 'gameover':
      setOverlay('over');
      audio.setMode('lobby');
      break;
  }
}

socket.on('turn:choices', ({ choices }) => {
  myChoices = choices;
  if (state?.phase === 'choosing') {
    $('#choices').replaceChildren();
    renderChoose();
  }
});

socket.on('turn:word', ({ word }) => {
  myWord = word;
  if (state) renderHint();
});

socket.on('draw:sync', ({ ops }) => {
  if (screen === 'home') return;
  board.stopReplay();
  if (state?.phase === 'lobby' && !ops.length) writeLobbyBoard();
  else board.reset(ops);
});

function writeLobbyBoard() {
  if (state?.code) board.writeTitle(state.code, 'Deel deze code met je vrienden');
}

socket.on('draw:op', (op) => {
  if (op.k === 'b') lastRemoteColor = op.e ? '#c8ccd6' : op.c;
  if (op.k === 'p') {
    for (let i = 2; i < op.p.length; i += 2) scribble += Math.hypot(op.p[i] - op.p[i - 2], op.p[i + 1] - op.p[i - 1]) * 0.6;
  }
  if (op.k === 'u') audio.play('undo');
  if (op.k === 'x') audio.play('wipe');
  if (op.k === 'f') audio.play('fill');
  board.apply(op);
});

socket.on('draw:cursor', ({ x, y, down }) => {
  stage.setPen({ x, y, down, color: lastRemoteColor, visible: true });
});

socket.on('chat', (m) => {
  const log = $('#chat-log');
  let li;
  if (m.type === 'system') {
    li = h('li', { className: `sys sys-${m.kind}`, textContent: m.text });
    if (m.kind === 'leave') audio.play('leave');
  } else if (m.type === 'close') {
    li = h('li', { className: 'close', textContent: m.text });
    audio.play('close');
  } else {
    const name = h('b', { textContent: `${m.name}: ` });
    name.style.color = m.color;
    li = h('li', { className: m.type === 'insider' ? 'insider' : '' }, name, m.text);
  }
  log.append(li);
  while (log.childElementCount > 150) log.firstChild.remove();
  log.scrollTop = log.scrollHeight;
});

socket.on('guess:correct', ({ playerId, points, order }) => {
  stage.playerJump(playerId, order === 0 ? 1.3 : 1);
  stage.scorePop(playerId, `+${points}`, '#6be3a5');
  stage.confettiBurst(playerId, order === 0 ? 70 : 40);
  if (playerId === myId) {
    audio.play('myCorrect');
    flash('#6be3a5', 0.45);
  } else audio.play('correct');
});

socket.on('hint', () => audio.play('hint'));

socket.on('clock:shrink', () => {
  audio.play('shrink');
  const t = $('#timer');
  t.classList.remove('is-shrunk');
  void t.offsetWidth;
  t.classList.add('is-shrunk');
  toast('De helft heeft het! De klok versnelt…');
});

socket.on('turn:reveal', (r) => {
  const reasons = {
    allGuessed: 'Iedereen had het!',
    timeUp: r.guessedBy ? 'Tijd op!' : 'Tijd op! Niemand had het…',
    drawerLeft: 'De tekenaar is vertrokken',
  };
  $('#reveal-reason').textContent = reasons[r.reason] || '';
  $('#reveal-word').replaceChildren(...[...r.word].map((ch, i) => {
    const s = h('span', { textContent: ch === ' ' ? '' : ch, className: ch === ' ' ? 'sp' : '' });
    s.style.animationDelay = `${0.5 + i * 0.07}s`;
    return s;
  }));
  const deltas = state.players
    .map((p) => ({ p, pts: r.deltas.find((d) => d.id === p.id)?.points ?? 0 }))
    .sort((a, b) => b.pts - a.pts);
  $('#reveal-deltas').replaceChildren(...deltas.map(({ p, pts }, i) => {
    const dot = h('span', { className: 'dot' });
    dot.style.background = p.color;
    const li = h('li', {}, dot, h('span', { textContent: p.name + (p.id === r.drawerId ? ' ✎' : '') }), h('span', { className: `pts ${pts ? '' : 'zero'}`, textContent: `+${pts}` }));
    li.style.animationDelay = `${1 + i * 0.08}s`;
    return li;
  }));
  if (r.reason === 'timeUp') {
    audio.play('timeUp');
    flash('#ff2a2a', 0.4);
    setTimeout(() => audio.play('reveal', r.guessedBy > 0), 700);
  } else audio.play('reveal', true);
  if (r.reason === 'allGuessed') stage.confettiBurst('board', 120);
  const drawerDelta = r.deltas.find((d) => d.id === r.drawerId);
  if (drawerDelta) setTimeout(() => stage.scorePop(r.drawerId, `+${drawerDelta.points}`, '#ffd23f'), 900);
  stage.setPen({ x: 0.5, y: 0.5, down: false, visible: false });
});

socket.on('game:over', ({ standings }) => {
  renderOver(standings);
  setOverlay('over');
  stage.showPodium(standings);
  audio.play('fanfare');
  flash('#ffd23f', 0.4);
  setTimeout(() => standings.slice(0, 3).forEach((s, i) => setTimeout(() => stage.playerJump(s.id, 1.2), i * 250)), 1400);
});

socket.on('react', ({ id, e }) => {
  const pos = stage.blobScreenPos(id) || { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  floatEmoji(e, pos.x, pos.y - 30);
  stage.playerJump(id, 0.5);
  audio.play('react');
});

// ───────────────────────── tekenen ─────────────────────────

const round4 = (v) => Math.round(v * 10000) / 10000;
let stroke = null; // { pending: [], last: {x,y} }
let scribble = 0;
let lastCursorSent = 0;

function sendOp(op) {
  if (!isDrawer()) return;
  board.apply(op);
  socket.emit('draw:op', op);
  if (op.k === 'u') audio.play('undo');
  if (op.k === 'x') audio.play('wipe');
}

function flushStroke() {
  if (stroke?.pending.length) {
    socket.emit('draw:op', { k: 'p', p: stroke.pending });
    stroke.pending = [];
  }
}
setInterval(flushStroke, 40);

function sendCursor(p, down, force = false) {
  const now = performance.now();
  if (!force && now - lastCursorSent < 45) return;
  lastCursorSent = now;
  socket.emit('draw:cursor', { x: round4(p.x), y: round4(p.y), down });
}

const canvas = stage.canvas;
canvas.addEventListener('pointerdown', (e) => {
  audio.unlock();
  if (!isDrawer()) return;
  const p = stage.boardPoint(e.clientX, e.clientY);
  if (!p) return;
  e.preventDefault();
  const x = round4(p.x), y = round4(p.y);
  if (tool.mode === 'fill') {
    sendOp({ k: 'f', x, y, c: tool.color });
    audio.play('fill');
    return;
  }
  canvas.setPointerCapture(e.pointerId);
  const op = { k: 'b', c: tool.color, w: tool.mode === 'eraser' ? tool.size * 2.2 : tool.size, e: tool.mode === 'eraser', x, y };
  board.apply(op);
  socket.emit('draw:op', op);
  stroke = { pending: [], last: { x, y } };
  stage.setPen({ x, y, down: true, color: tool.mode === 'eraser' ? '#c8ccd6' : tool.color, visible: true });
  sendCursor(p, true, true);
});

canvas.addEventListener('pointermove', (e) => {
  if (!isDrawer()) return;
  const events = e.getCoalescedEvents?.() ?? [e];
  for (const ev of events) {
    const p = stage.boardPoint(ev.clientX, ev.clientY, !!stroke);
    if (!p) {
      stage.setPen({ ...stage.pen, visible: false });
      continue;
    }
    const x = round4(p.x), y = round4(p.y);
    stage.setPen({ x, y, down: !!stroke, color: tool.mode === 'eraser' ? '#c8ccd6' : tool.color, visible: true });
    if (stroke) {
      const dist = Math.hypot(x - stroke.last.x, y - stroke.last.y);
      if (dist < 0.0012) continue;
      scribble += dist;
      stroke.last = { x, y };
      stroke.pending.push(x, y);
      board.apply({ k: 'p', p: [x, y] });
      if (stroke.pending.length >= 200) flushStroke();
    }
  }
  const last = events[events.length - 1];
  const p = stage.boardPoint(last.clientX, last.clientY, true);
  if (p) sendCursor(p, !!stroke);
});

const endStroke = () => {
  if (!stroke) return;
  flushStroke();
  stroke = null;
  sendCursor(stage.pen, false, true);
};
canvas.addEventListener('pointerup', endStroke);
canvas.addEventListener('pointercancel', endStroke);

// ───────────────────────── klok & spanning ─────────────────────────

function tick() {
  requestAnimationFrame(tick);
  audio.scribbleAt(scribble);
  scribble *= 0.5;
  if (scribble < 0.0005) scribble = 0;

  if (!state || screen !== 'hud') return;
  const timerEl = $('#timer');
  const remaining = state.endsAt ? Math.max(0, state.endsAt - serverNow()) : 0;
  const total = state.phase === 'drawing' ? state.settings.drawTime * 1000 : state.phaseDuration || 1;
  const sec = Math.ceil(remaining / 1000);
  $('#timer-num').textContent = state.endsAt ? sec : '--';
  $('#timer-ring').style.strokeDashoffset = state.endsAt ? RING * (1 - Math.min(1, remaining / total)) : 0;

  if (state.phase === 'choosing') {
    const fill = $('#choose-fill');
    if (fill) fill.style.transform = `scaleX(${remaining / (state.phaseDuration || 1)})`;
  }

  if (state.phase !== 'drawing') return;
  const tension = Math.max(0, Math.min(1, 1 - remaining / TENSION_WINDOW));
  stage.setTension(tension, !isDrawer());
  audio.setTension(tension);
  $('#vignette').style.opacity = tension * (isDrawer() ? 0.5 : 0.85);
  timerEl.classList.toggle('is-danger', remaining <= TENSION_WINDOW);

  if (sec !== lastSecond && remaining > 0) {
    lastSecond = sec;
    if (sec <= 10) audio.play('tick', sec <= 5);
    if (sec <= 15) {
      const strength = 0.6 + (1 - sec / 15) * 0.6;
      audio.play('heartbeat', strength);
      stage.pulse(strength);
    }
  }
}

// ───────────────────────── geluid ─────────────────────────

const soundBtn = $('#sound');
const syncSoundBtn = () => {
  soundBtn.setAttribute('aria-pressed', String(!audio.muted));
  soundBtn.setAttribute('aria-label', audio.muted ? 'Geluid aan' : 'Geluid uit');
};
soundBtn.addEventListener('click', () => {
  audio.unlock();
  audio.setMuted(!audio.muted);
  syncSoundBtn();
});
syncSoundBtn();
window.addEventListener('pointerdown', () => audio.unlock(), { once: true });
window.addEventListener('keydown', () => audio.unlock(), { once: true });

// ───────────────────────── start ─────────────────────────

initHome();
initLobby();
initHud();
audio.setMode('lobby');
stage.setMode('home');
startHomeReplay();
requestAnimationFrame(updateStageRect);
tick();

// Handig om te debuggen in de console.
window.krabbel = { stage, board, audio, socket, get state() { return state; } };
