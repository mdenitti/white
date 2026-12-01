![Krabbel banner](krabbel-banner.svg)

# Krabbel: een realtime multiplayer teken-en-raadspel bouwen

**Moeilijkheidsgraad: 4 op 5**

**Welkom!** In deze cursus lees je niet alleen hoe **Krabbel** werkt — je bouwt het stap voor stap na. Een multiplayer spel waar één speler tekent op een 3D-whiteboard en de rest raadt via de chat, tegen de klok. We gebruiken **Node 22**, **Express**, **Socket.IO 4**, **Three.js** en de ingebouwde **`node:sqlite`** module (geen native build nodig).

Je leert:
- Een **stateful WebSocket-server** met in-memory kamers, timers en autoritatieve spelregels
- **Socket.IO event-design**: rooms, acknowledgements, volatile cursors, insider-chat
- Een **2D tekenengine** op Canvas die als textuur op een **Three.js 3D-scène** ligt
- **Procedurale audio** met Web Audio API (geen geluidsbestanden)
- **SQLite** voor woorden, leaderboard, spelgeschiedenis — met WAL-mode en transacties
- **Testen** met echte Socket.IO-clients (integratietests die een volledig spel spelen)
- **Deployen** op Render (gratis) of Docker/Northflank/Oracle Always Free (permanent)

> **Voor wie is dit?** Fullstack-developers die **WebSockets**, **realtime state** en **Canvas/Three.js** willen oefenen in een écht, speelbaar project. Je kent al JavaScript/TypeScript, Node en basis-HTML/CSS.

---

## Inhoud

1. [Architectuur & dataflow](#architectuur--dataflow)
2. [Project opzetten](#project-opzetten)
3. [Server: Express + Socket.IO + SQLite](#server-express--socketio--sqlite)
4. [Spelstate: de `Room` class](#spelstate-de-room-class)
5. [Tekenengine: Canvas operaties](#tekenengine-canvas-operaties)
6. [3D-scène: Three.js whiteboard](#3d-scène-threejs-whiteboard)
7. [Procedurale audio: Web Audio API](#procedurale-audio-web-audio-api)
8. [Client: UI, netwerk & synchronisatie](#client-ui-netwerk--synchronisatie)
9. [Testen: unit + integratie](#testen-unit--integratie)
10. [Online zetten: Render, Docker, Oracle](#online-zetten-render-docker-oracle)
11. [Uitdagingen & volgende stappen](#uitdagingen--volgende-stappen)
12. [Projectstructuur & configuratie](#projectstructuur--configuratie)
13. [Netwerkprotocol: alle events op een rij](#netwerkprotocol-alle-events-op-een-rij)
14. [Security & production-hardening](#security--production-hardening)
15. [Bronnen & referentie](#bronnen--referentie)

---

## Architectuur & dataflow

```
┌──────────────┐     WebSocket (Socket.IO)      ┌──────────────┐
│  Browser A   │ ◄─────────────────────────────► │              │
│  (tekenaar)  │   draw:op, draw:cursor, chat    │              │
└──────────────┘                                 │              │
                                                 │  Node Server │
┌──────────────┐                                 │  (één proces)│
│  Browser B   │ ◄─────────────────────────────► │              │
│  (rader)     │   room:state, hint, guess:correct│             │
└──────────────┘                                 │  - rooms Map │
                                                 │  - timers    │
┌──────────────┐                                 │  - SQLite    │
│  Browser C   │ ◄─────────────────────────────► │              │
│  (rader)     │                                 └──────┬───────┘
└──────────────┘                                        │
                                                        ▼
                                               ┌──────────────┐
                                               │  SQLite DB   │
                                               │  (data/krabbel.db)│
                                               │  - words     │
                                               │  - players   │
                                               │  - games     │
                                               │  - drawings  │
                                               └──────────────┘
```

**Belangrijkste keuzes:**

| Keuze | Waarom |
|-------|--------|
| **Socket.IO** (geen raw `ws`) | Automatic reconnection, rooms, acknowledgements, HTTP long-polling fallback |
| **In-memory kamers** | Simpel, snel, autoritair. Schalen kan later met Redis-adapter |
| **`setTimeout` timers** | Geen externe scheduler nodig; voldoende voor 10 spelers/kamer |
| **`node:sqlite`** | In Node 22.5+, geen `node-gyp`, synchroon, WAL-mode |
| **Canvas → Three.js texture** | 2D tekenen is simpel; 3D geeft diepte, licht, confetti, podium |
| **Procedurale audio** | Geen assets, geen licenties, dynamisch aan spelspanning gekoppeld |

---

## Project opzetten

### Wat heb je nodig?

- **Node.js ≥ 22.13** (LTS aanbevolen) — `node:sqlite` werkt pas vanaf 22.5
- **npm** (bij Node meegeleverd)
- **VS Code** (aanbevolen) met extensies: *ESLint*, *Prettier*

### Repository clonen en starten

```bash
git clone https://github.com/mdenitti/white.git krabbel
cd krabbel
npm install
npm start          # http://localhost:3000
# Of op een andere poort:
PORT=4000 npm start
```

Open **twee tabbladen** op `http://localhost:3000`, maak een spel aan in tabblad 1, join in tabblad 2 met de link `/k/ABCD`. Typ een gok in de chat — je ziet de realtime werking.

### Scripts in `package.json`

```json
{
  "scripts": {
    "start": "node --disable-warning=ExperimentalWarning server/index.js",
    "dev": "node --watch --disable-warning=ExperimentalWarning server/index.js",
    "test": "node --disable-warning=ExperimentalWarning --test test/*.test.js",
    "bot": "node --disable-warning=ExperimentalWarning scripts/bot.js"
  }
}
```

> **`--disable-warning=ExperimentalWarning`** onderdrukt de waarschuwing over `node:sqlite` (experimenteel in Node 22, release candidate in 25).

### Micro-oefening 1: project verkennen

> 1. Open `server/index.js`. Hoeveel regels? Wat importeert het?
> 2. Zoek in `public/js/main.js` waar de Socket.IO-client geïnitialiseerd wordt. Wat is de `transports` optie?
> 3. Kijk in `data/`: welke bestanden staan er na de eerste start?

<details>
<summary>Klik voor antwoorden</summary>

1. 142 regels. Importeert: `express`, `node:http`, `socket.io`, `node:url`, `node:path`, `db.js`, `game.js`, `util.js`.
2. `const socket = io({ transports: ['websocket', 'polling'] });` — probeert WebSocket eerst, valt terug op polling.
3. `krabbel.db`, `krabbel.db-shm` en `krabbel.db-wal` (WAL-mode). In de database zitten 254 Nederlandse woorden, verdeeld over makkelijk/gemiddeld/moeilijk.

</details>

---

## Server: Express + Socket.IO + SQLite

### `server/index.js` — de entry point

```javascript
import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDb } from './db.js';
import { Room } from './game.js';
import { makeRoomCode } from './util.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export function createApp({ dbFile = join(root, 'data', 'krabbel.db'), timing } = {}) {
  const repo = openDb(dbFile);
  const rooms = new Map();           // code → Room instance
  const app = express();
  const server = createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 1e5 });

  app.disable('x-powered-by');
  app.use(express.static(join(root, 'public'), { extensions: ['html'] }));
  app.use('/vendor/three', express.static(join(root, 'node_modules', 'three', 'build')));
  app.use('/vendor/three/addons', express.static(join(root, 'node_modules', 'three', 'examples', 'jsm')));

  // REST endpoints voor leaderboard, stats, recente tekeningen
  app.get('/api/leaderboard', (req, res) => res.json(repo.leaderboard(10)));
  app.get('/api/stats', (req, res) => res.json({ ...repo.stats(), liveRooms: rooms.size }));
  app.get('/api/drawings/recent', (req, res) => res.json(repo.recentDrawings(6)));
  app.get('/api/rooms/:code', (req, res) => { /* ... */ });
  app.get('/k/:code', (req, res) => res.sendFile(join(root, 'public', 'index.html')));

  // Healthcheck voor Render/Docker
  app.get('/healthz', (req, res) => res.json({ ok: true, rooms: rooms.size, uptime: Math.round(process.uptime()) }));

  // Kamermanagement
  const createRoom = () => {
    const code = makeRoomCode((c) => rooms.has(c));
    const room = new Room({ code, io, repo, timing, onEmpty: (c) => rooms.delete(c) });
    rooms.set(code, room);
    return room;
  };

  // Socket.IO connection handler
  io.on('connection', (socket) => {
    const current = () => {
      const room = rooms.get(socket.data.roomCode);
      return room && socket.data.playerId ? { room, pid: socket.data.playerId } : null;
    };

    socket.on('room:create', (data = {}, cb) => {
      const room = createRoom();
      cb(room.join(socket, data));   // acknowledgement callback
    });

    socket.on('room:join', (data = {}, cb) => {
      const code = String(data.code ?? '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) return cb({ ok: false, error: `Kamer ${code || '?'} bestaat niet (meer).` });
      cb(room.join(socket, data));
    });

    socket.on('draw:op', (op) => {
      const c = current();
      if (!c) return;
      const clean = c.room.applyDrawOp(c.pid, op);
      if (clean) socket.to(c.room.code).emit('draw:op', clean);  // broadcast naar anderen
    });

    socket.on('draw:cursor', (pos) => {
      const c = current();
      if (!c || c.room.drawerId !== c.pid || c.room.phase !== 'drawing') return;
      const x = Number(pos?.x), y = Number(pos?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      socket.to(c.room.code).volatile.emit('draw:cursor', { x, y, down: !!pos.down }); // volatile = drop bij congestie
    });

    socket.on('disconnect', () => {
      const c = current();
      if (c) c.room.leave(c.pid);
    });
    // ... chat, game:start, word:pick, react, etc.
  });

  // Graceful shutdown (SIGTERM van Docker/Render)
  const instance = { app, server, io, repo, rooms };
  let closing = false;
  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    console.log(`\n  ${signal} ontvangen, Krabbel stopt…`);
    try {
      await instance.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  return {
    app, server, io, repo, rooms,
    listen(port) {
      return new Promise((resolve) => server.listen(port, () => resolve(server.address().port)));
    },
    async close() {
      for (const room of rooms.values()) room.destroy();
      io.close();
      await new Promise((r) => server.close(() => r()));
      repo.close();
    },
  };
}
```

### Belangrijke patronen

| Patron | Waar | Waarom |
|--------|------|--------|
| **Acknowledgements** (`cb`) | `room:create`, `room:join`, `game:start` | Client weet direct of het lukte, geen race condition |
| **`socket.data`** | `roomCode`, `playerId` | Geen globale Map nodig; zit in de socket zelf |
| **`volatile.emit`** | `draw:cursor` | Cursormessages zijn tijdelijk; bij congestie mogen ze vallen |
| **`socket.to(room).emit`** | `draw:op`, `chat` | Broadcast naar alle *andere* spelers in de kamer |
| **Graceful shutdown** | `SIGTERM`/`SIGINT` | SQLite WAL netjes sluiten, geen corruptie |

### Micro-oefening 2: een endpoint toevoegen

> Voeg een `GET /api/rooms` toe die een array retourneert met `{ code, phase, players }` voor alle live kamers. Test met `curl localhost:3000/api/rooms`.

<details>
<summary>Oplossing</summary>

```javascript
// In createApp, na de andere app.get calls:
app.get('/api/rooms', (req, res) => {
  const list = [];
  for (const [code, room] of rooms) {
    list.push({ code, phase: room.phase, players: room.players.size });
  }
  res.json(list);
});
```

</details>

---

### `server/db.js` — SQLite repository

```javascript
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SEED_WORDS } from './words.js';

const MAX_DRAWING_BYTES = 400_000;

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS words (
      id INTEGER PRIMARY KEY,
      word TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      difficulty INTEGER NOT NULL CHECK (difficulty BETWEEN 1 AND 3),
      times_drawn INTEGER NOT NULL DEFAULT 0,
      times_guessed INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      color TEXT NOT NULL DEFAULT '#e63946',
      games_played INTEGER NOT NULL DEFAULT 0,
      wins INTEGER NOT NULL DEFAULT 0,
      total_score INTEGER NOT NULL DEFAULT 0,
      best_score INTEGER NOT NULL DEFAULT 0,
      correct_guesses INTEGER NOT NULL DEFAULT 0,
      drawings INTEGER NOT NULL DEFAULT 0,
      last_seen TEXT NOT NULL DEFAULT (datetime('now'))
    );
    -- games, game_players, drawings tabellen...
  `);

  const { n } = db.prepare('SELECT COUNT(*) AS n FROM words').get();
  if (n === 0) {
    const insert = db.prepare('INSERT OR IGNORE INTO words (word, category, difficulty) VALUES (?, ?, ?)');
    db.exec('BEGIN');
    for (const w of SEED_WORDS) insert.run(w.word, w.category, w.difficulty);
    db.exec('COMMIT');
  }
  return createRepo(db);
}
```

**Waarom deze instellingen?**

| PRAGMA | Effect |
|--------|--------|
| `journal_mode = WAL` | Write-Ahead Logging: readers blokkeren writers niet, betere concurrentie |
| `foreign_keys = ON` | Referentiële integriteit afgedwongen |
| `MAX_DRAWING_BYTES = 400_000` | Te grote tekeningen (DoS) worden leeggesteld (`[]`) |

### Repository-functies (pure, testbaar)

```javascript
function createRepo(db) {
  const stmt = {
    wordsByDifficulty: db.prepare('SELECT word, difficulty, category FROM words WHERE difficulty = ? ORDER BY RANDOM() LIMIT ?'),
    markDrawn: db.prepare('UPDATE words SET times_drawn = times_drawn + 1, times_guessed = times_guessed + ? WHERE word = ?'),
    insertGame: db.prepare('INSERT INTO games (room_code, rounds) VALUES (?, ?)'),
    finishGame: db.prepare("UPDATE games SET ended_at = datetime('now'), winner_name = ? WHERE id = ?"),
    upsertPlayer: db.prepare(`INSERT INTO players (...) VALUES (...) ON CONFLICT(name) DO UPDATE SET ...`),
    insertDrawing: db.prepare('INSERT INTO drawings (...) VALUES (?, ?, ?, ?, ?, ?)'),
    leaderboard: db.prepare('SELECT ... FROM players ORDER BY wins DESC, total_score DESC LIMIT ?'),
    recentDrawings: db.prepare('SELECT ... FROM drawings WHERE guessed_by > 0 ORDER BY id DESC LIMIT ?'),
    stats: db.prepare('SELECT ...'),
  };

  return {
    pickWordChoices(exclude = new Set(), mode = 'mix') {
      const plan = mode === 'makkelijk' ? [1, 1, 2] : mode === 'moeilijk' ? [2, 3, 3] : [1, 2, 3];
      const chosen = [];
      for (const difficulty of plan) {
        const candidates = stmt.wordsByDifficulty.all(difficulty, 40);
        const pick = candidates.find((c) => !exclude.has(c.word) && !chosen.some((x) => x.word === c.word));
        if (pick) chosen.push({ word: pick.word, difficulty: pick.difficulty, category: pick.category });
      }
      return chosen;  // precies 3 woorden, makkelijk/gemiddeld/moeilijk (of verschoven per mode)
    },
    startGame(roomCode, rounds) { return Number(stmt.insertGame.run(roomCode, rounds).lastInsertRowid); },
    saveDrawing({ gameId, word, drawerName, ops, guessedBy, totalGuessers }) { /* ... */ },
    finishGame(gameId, standings) { /* transactie: game + game_players + players */ },
    leaderboard(limit = 10) { return stmt.leaderboard.all(limit); },
    recentDrawings(limit = 6) { return stmt.recentDrawings.all(limit).map(r => ({ ...r, ops: JSON.parse(r.ops) })); },
    stats() { return { ...stmt.stats.get() }; },
    close() { db.close(); },
  };
}
```

> **Let op:** `pickWordChoices` retourneert **3 woorden** (makkelijk ×1, gemiddeld ×1.5, moeilijk ×2). De `mode` parameter (`mix`/`makkelijk`/`moeilijk`) verschuift de verdeling.

---

## Spelstate: de `Room` class

`server/game.js` is de **hart van de server** — een toestandsmachine per kamer.

### Fases

```
lobby → intro → choosing → drawing → reveal → (choosing …) → gameover → lobby
```

| Fase | Wat gebeurt er | Duur (default) |
|------|----------------|----------------|
| `lobby` | Spelers joinen, host kiest instellingen | oneindig |
| `intro` | "Ronde X begint", gouden ronde aangekondigd | 3,2 s |
| `choosing` | Tekenaar kiest uit 3 woorden (auto-pick bij timeout) | 15 s |
| `drawing` | Tekenaar tekent, raders gokken, hints verschijnen | 80 s (instelbaar 30–150) |
| `reveal` | Woord getoond, punten uitgedeeld, confetti | 7,5 s |
| `gameover` | Standings, leaderboard update, herstart mogelijk | oneindig |

> **Gouden ronde:** de laatste ronde (`round === settings.rounds`, bij >1 ronde) telt **alle punten dubbel**. De `golden` vlag staat in `room:state`.

### Kernstructuur

```javascript
export class Room {
  constructor({ code, io, repo, timing = {}, onEmpty = () => {} }) {
    this.code = code;
    this.io = io;
    this.repo = repo;
    this.timing = { ...DEFAULT_TIMING, ...timing };
    this.onEmpty = onEmpty;

    this.players = new Map();    // id → player object
    this.hostId = null;
    this.phase = 'lobby';
    this.settings = { rounds: 3, drawTime: 80, difficulty: 'mix' };
    this.timers = new Set();     // alle actieve setTimeout IDs
    this.resetGame();
  }

  resetGame() {
    this.round = 0;
    this.queue = [];             // beurtevolge
    this.drawerId = null;
    this.word = null;
    this.ops = [];               // alle tekenoperaties van deze beurt
    this.revealed = new Set();   // hint-letter indices
    this.guessedOrder = [];      // wie raadde in welke volgorde
    this.turnPoints = new Map(); // playerId → punten deze beurt
  }
}
```

### Timer-management (centraal, geen leaks)

```javascript
later(ms, fn) {
  const t = setTimeout(() => {
    this.timers.delete(t);
    fn();
  }, ms);
  this.timers.add(t);
  return t;
}

clearTimers() {
  for (const t of this.timers) clearTimeout(t);
  this.timers.clear();
}
```

> **Waarom een `Set`?** Bij `endTurn` of speler-wegval roep je `clearTimers()` aan — alle pending timeouts worden opgeruimd. Geen "ghost timers" die later nog vuur.

### Speler joinen & reconnect (token-based)

```javascript
join(socket, { name, color, token }) {
  token = String(token || randomUUID()).slice(0, 64);
  let player = this.findByToken(token);
  if (player) {
    // Reconnect: zelfde token → zelfde speler
    player.socketId = socket.id;
    player.connected = true;
    player.name = cleanName(name) || player.name;
  } else {
    // Nieuwe speler
    if (this.players.size >= 10) return { ok: false, error: 'Deze kamer zit vol (max. 10 spelers).' };
    player = { id: randomUUID().slice(0, 8), token, socketId: socket.id, name: this.uniqueName(cleanName(name)), ... };
    this.players.set(player.id, player);
    if (this.phase !== 'lobby' && this.phase !== 'gameover') this.queue.push(player.id);
  }
  socket.join(this.code);
  socket.data.roomCode = this.code;
  socket.data.playerId = player.id;
  socket.emit('room:you', { playerId: player.id });
  this.broadcastState();
  this.syncPlayer(player);  // stuurt draw:sync, turn:choices/word afhankelijk van fase
  return { ok: true, code: this.code, playerId: player.id, token };
}
```

**Slimme details:**

- `token` zit in `sessionStorage` (client) → ververst tabblad = zelfde speler
- Nieuwe tabblad = nieuwe `token` = nieuwe speler
- `uniqueName` voegt ` 2`, ` 3` toe bij dubbele namen
- `syncPlayer` stuurt de **volledige tekengeschiedenis** (`draw:sync`) naar late joiners

### Tekenoperaties valideren & opslaan

```javascript
applyDrawOp(playerId, op) {
  if (this.phase !== 'drawing' || playerId !== this.drawerId || !op) return null;
  const n = (v) => Math.round(clamp(v, 0, 1) * 10000) / 10000;  // normaliseer 0–1 → 4 decimalen
  switch (op.k) {
    case 'b': { // begin stroke
      if (this.pointCount > MAX_POINTS_PER_TURN) return null;
      const clean = { k: 'b', c: cleanColor(op.c), w: Math.round(clamp(op.w, 1, 80)), e: !!op.e, x: n(op.x), y: n(op.y) };
      this.ops.push({ k: 's', c: clean.c, w: clean.w, e: clean.e, p: [clean.x, clean.y] });
      this.pointCount += 1;
      return clean;
    }
    case 'p': { // punten toevoegen aan laatste stroke
      const last = this.ops[this.ops.length - 1];
      if (!last || last.k !== 's' || !Array.isArray(op.p)) return null;
      const pts = op.p.slice(0, 400).map(n);
      if (pts.length % 2) pts.pop();
      if (this.pointCount + pts.length / 2 > MAX_POINTS_PER_TURN) return null;
      last.p.push(...pts);
      this.pointCount += pts.length / 2;
      return { k: 'p', p: pts };
    }
    case 'f': {
      const clean = { k: 'f', x: n(op.x), y: n(op.y), c: cleanColor(op.c) };
      this.ops.push(clean);
      return clean;
    }
    case 'u':
      if (!this.ops.length) return null;
      this.ops.pop();
      return { k: 'u' };
    case 'x':
      this.ops.push({ k: 'x' });
      return { k: 'x' };
    default:
      return null;
  }
}
```

**Beveiligingen:**

| Check | Waarom |
|-------|--------|
| `phase === 'drawing'` | Alleen tijdens tekenfase |
| `playerId === drawerId` | Alleen de tekenaar mag tekenen |
| `MAX_POINTS_PER_TURN = 80_000` | voorkomt DoS via oneindige lijnen |
| `clamp(x, 0, 1)` & 4 decimalen | Coördinaten genormaliseerd, compacte JSON |
| `cleanColor` | Alleen geldige hex-kleuren |

### Chat & gokken (insider-mechaniek)

```javascript
handleChat(playerId, rawText) {
  const player = this.players.get(playerId);
  if (!player) return;
  const now = Date.now();
  if (now - player.lastChatAt < 350) return;          // rate limit
  player.lastChatAt = now;
  const text = String(rawText ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80);
  if (!text) return;

  const msg = { type: 'msg', id: player.id, name: player.name, color: player.color, text, at: now };
  const canGuess = this.phase === 'drawing' && player.id !== this.drawerId && !player.guessed;

  if (!canGuess) {
    // Tekenaar & spelers die al geraden hebben: mag het woord NIET zeggen
    if (this.phase === 'drawing' && (player.id === this.drawerId || player.guessed)) {
      if (judgeGuess(text, this.word) !== 'miss') return; // stilletjes negeren
      const insiders = [...this.players.values()].filter(p => p.guessed || p.id === this.drawerId);
      for (const p of insiders) this.io.to(p.socketId).emit('chat', { ...msg, type: 'insider' });
      return;
    }
    this.io.to(this.code).emit('chat', msg);
    return;
  }

  const verdict = judgeGuess(text, this.word);
  if (verdict === 'exact') return this.correctGuess(player);
  this.io.to(this.code).emit('chat', msg);
  if (verdict === 'close') {
    this.io.to(player.socketId).emit('chat', { type: 'close', text: `'${text}' is heel dichtbij!`, at: now });
  }
}
```

> **`judgeGuess`** (uit `util.js`) normaliseert: lowercase, accents strippen, leestekens → spaties, dubbele spaties comprimeren. Resultaat: `'exact' | 'close' | 'miss'`.

### Punten & klok-krimpen

```javascript
correctGuess(player) {
  const order = this.guessedOrder.length;
  const fracLeft = (this.endsAt - Date.now()) / (this.settings.drawTime * 1000);
  const points = guesserPoints({ fracLeft, difficulty: this.difficulty, order, golden: this.isGolden() });
  player.guessed = true;
  player.score += points;
  player.correctGuesses += 1;
  this.guessedOrder.push(player.id);
  this.turnPoints.set(player.id, points);

  this.io.to(this.code).emit('guess:correct', { playerId: player.id, name: player.name, points, order });
  this.io.to(player.socketId).emit('turn:word', { word: this.word, difficulty: this.difficulty });
  this.system(`${player.name} heeft het geraden!`, 'correct');

  if (!this.checkAllGuessed()) this.maybeShrinkClock();
  this.broadcastState();
}
```

**Puntenformule** (`util.js#guesserPoints`):

| Factor | Effect |
|--------|--------|
| `fracLeft` (0–1) | basis `100 + 400 × fracLeft` → sneller raden = meer punten |
| `difficulty` (1/2/3) | ×1 / ×1,5 / ×2 |
| `order === 0` (eerste rader) | +50 bonus |
| `golden` | ×2 in de gouden ronde |

De **tekenaar** verdient `drawerPoints` = 80% van het gemiddelde van de raderpunten, gedeeld door het aantal raders.

**Klok krimpen** (`maybeShrinkClock`): als **≥ 50% van de raders** heeft geraden, springt de resterende tijd naar **20 seconden** (`timing.shrinkTo`). De resterende hints worden opnieuw ingeschaald over de kortere tijd, en de klok krijgt een `clock:shrink` event mee.

### Micro-oefening 3: een nieuwe fase toevoegen

> Voeg een fase `intermission` (5 s) toe **tussen** `reveal` en de volgende `choosing`. Toon een "Volgende tekenaar: Naam" bericht. Pas `DEFAULT_TIMING` en `endTurn` aan.

<details>
<summary>Oplossing (getest)</summary>

```javascript
// 1. In DEFAULT_TIMING:
intermission: 5000, // korte pauze tussen reveal en de volgende tekenaar

// 2. In endTurn, laatste regel (was: this.later(this.timing.reveal, () => this.nextTurn())):
this.later(this.timing.reveal, () => {
  const next = this.queue.find((id) => this.players.get(id)?.connected);
  const nextName = next ? this.players.get(next).name : null;
  this.setPhase('intermission', this.timing.intermission);
  this.io.to(this.code).emit('intermission', { nextDrawerName: nextName });
  this.broadcastState();
  this.later(this.timing.intermission, () => this.nextTurn());
});

// 3. Client: luister naar 'intermission' en toon nextDrawerName 5 s.
```

> **Let op:** de integratietest moet je `timing` object aanpassen met `intermission: 200`, anders duurt elke beurt 5 s langer en kan de test timeouten.

</details>

---

## Tekenengine: Canvas operaties

`public/js/board.js` — **client & server delen dezelfde operatie-formaat**.

### Operatie-types

| Code | Betekenis | Velden |
|------|-----------|--------|
| `b` | **Begin** stroke | `x, y` (0–1), `c` (kleur), `w` (breedte 1–80), `e` (eraser boolean) |
| `p` | **Points** toevoegen aan laatste stroke | `p: [x1, y1, x2, y2, ...]` (0–1, max 400 per msg) |
| `f` | **Flood fill** vanaf punt | `x, y, c` |
| `u` | **Undo** (laatste operatie verwijderen) | — |
| `x` | **Clear** heel bord | — |
| `s` | **Stored stroke** (intern, na `b`) | `c, w, e, p: [x1, y1, ...]` |

> Server `applyDrawOp` valideert en **schoont** de operatie → client ontvangt de schone versie via `draw:op` event. Zo zijn client en server altijd in sync.

### Lijnen tekenen: kwadratische krommen

```javascript
drawStroke(stroke, from) {
  const ctx = this.ctx;
  const p = stroke.p;
  const X = (i) => p[i * 2] * BOARD_W;
  const Y = (i) => p[i * 2 + 1] * BOARD_H;
  const n = p.length / 2;

  if (from === 0) {
    ctx.beginPath();
    ctx.arc(X(0), Y(0), stroke.w / 2, 0, Math.PI * 2);
    ctx.fill();  // startpunt
    from = 1;
  }
  for (let i = Math.max(1, from); i < n; i++) {
    ctx.beginPath();
    if (i === 1) {
      ctx.moveTo(X(0), Y(0));
      ctx.lineTo((X(0) + X(1)) / 2, (Y(0) + Y(1)) / 2);
    } else {
      const mx0 = (X(i - 2) + X(i - 1)) / 2, my0 = (Y(i - 2) + Y(i - 1)) / 2;
      const mx1 = (X(i - 1) + X(i)) / 2, my1 = (Y(i - 1) + Y(i)) / 2;
      ctx.moveTo(mx0, my0);
      ctx.quadraticCurveTo(X(i - 1), Y(i - 1), mx1, my1);
    }
    ctx.lineTo(X(i), Y(i));
    ctx.stroke();
  }
}
```

**Waarom quadratische krommen?** Recht door de punten trekken geeft hoekige lijnen. Door via de **middens** te gaan met `quadraticCurveTo` (control point = het echte punt) krijg je vloeiende, natuurlijke strokes — inclusief bij incrementeel tekenen (`from > 0`).

### Flood fill (scanline, met tolerantie)

```javascript
floodFill(nx, ny, hex) {
  const sx = Math.floor(nx * (BOARD_W - 1));
  const sy = Math.floor(ny * (BOARD_H - 1));
  const img = this.ctx.getImageData(0, 0, BOARD_W, BOARD_H);
  const d = img.data;
  const [fr, fg, fb] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const start = (sy * BOARD_W + sx) * 4;
  const [tr, tg, tb] = [d[start], d[start + 1], d[start + 2]];
  if (Math.abs(tr - fr) < 8 && Math.abs(tg - fg) < 8 && Math.abs(tb - fb) < 8) return; // al die kleur

  const TOL = 70;  // tolerantie voor anti-aliasing randen
  const match = (i) => Math.abs(d[i] - tr) <= TOL && Math.abs(d[i + 1] - tg) <= TOL && Math.abs(d[i + 2] - tb) <= TOL;
  const seen = new Uint8Array(BOARD_W * BOARD_H);
  const stack = [sx, sy];
  // ... scanline algoritme (zie broncode)
  this.ctx.putImageData(img, 0, 0);
}
```

> **TOL = 70** vangt anti-alias randen op. Zonder tolerantie vult flood fill niet tot aan de zwarte lijn.

### Replay (voor startscherm)

```javascript
replay(ops, { duration = 7000, onDone } = {}) {
  this.stopReplay();
  this.reset([]);
  // Elke lijn opknippen in kleine stukjes zodat de tekening 'groeit'.
  const steps = [];
  for (const op of ops) {
    if (op.k === 's') {
      steps.push({ k: 'b', c: op.c, w: op.w, e: op.e, x: op.p[0], y: op.p[1] });
      for (let i = 2; i < op.p.length; i += 8) steps.push({ k: 'p', p: op.p.slice(i, i + 8) });
    } else steps.push(op.k === 'f' ? { k: 'f', x: op.x, y: op.y, c: op.c } : { k: op.k });
  }
  if (!steps.length) return onDone?.();
  const startedAt = performance.now();
  let i = 0;
  const tick = () => {
    const target = Math.min(steps.length, Math.ceil(((performance.now() - startedAt) / duration) * steps.length));
    while (i < target) this.apply(steps[i++]);
    if (i < steps.length) this.replayRaf = requestAnimationFrame(tick);
    else { this.replayRaf = null; onDone?.(); }
  };
  this.replayRaf = requestAnimationFrame(tick);
}

stopReplay() {
  if (this.replayRaf) cancelAnimationFrame(this.replayRaf);
  this.replayRaf = null;
}
```

> **Waarom opknippen?** Een opgeslagen stroke heeft honderden punten. Door die in stukjes van 8 punten via `requestAnimationFrame` toe te passen, lijkt de tekening vloeiend te "groeien" in plaats van in één frame te verschijnen. De replay draait op het startscherm als achtergrond bij de laatste tekeningen.

---

## 3D-scène: Three.js whiteboard

`public/js/scene.js` — het 2D canvas wordt **textuur** op een 3D vlak.

### Opbouw

```javascript
export class Stage {
  constructor(container, board) {
    this.board = board;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    this.scene = new THREE.Scene();
    // ... lights, environment, board group, player blobs, pen, sparks, confetti, podium
  }

  buildBoard() {
    const tex = (this.boardTex = new THREE.CanvasTexture(this.board.canvas)); // 2D canvas → textuur
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const surfaceMat = new THREE.MeshPhysicalMaterial({
      map: tex,
      emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.16,
      roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.18,
    });
    this.surface = new THREE.Mesh(new THREE.PlaneGeometry(BW, BH), surfaceMat);
    this.surface.receiveShadow = true;
    this.boardGroup.add(this.surface);
    // + smudge-laag (vage vegen), marker-groeven, pen houder
  }

  // In de frame-loop (zie frame()):
  // if (this.board.dirty) { this.boardTex.needsUpdate = true; this.board.dirty = false; }
}
```

> **`CanvasTexture.needsUpdate = true`** vertelt Three.js dat de canvas-inhoud veranderd is en de GPU-textuur opnieuw geüpload moet worden. Zonder `board.dirty` check zou je dat iedere frame doen (duur); met de check alleen bij een tekenactie.

### Spelers als "klodder-blobs"

```javascript
makeBlob(player) {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshPhysicalMaterial({ color: player.color, roughness: 0.25, clearcoat: 1, transparent: true });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.58, 48, 32), bodyMat);
  body.castShadow = true;
  group.add(body);

  // Ogen die de pen volgen
  const eyes = [-0.21, 0.21].map((x) => { /* wit + pupil, zie broncode */ });
  // Stift-hoedje voor de tekenaar, kroontje voor de leider
  const hat = this.makeMarker(player.color); hat.visible = false; body.add(hat);
  const crown = /* ... */; crown.visible = false; body.add(crown);

  // Naamlabel als sprite (canvas → texture)
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthWrite: false }));
  label.position.y = 1.05;
  group.add(label);
  return { group, body, eyes, hat, crown, label, jump: 0, ... };
}

setPlayers(players, { drawerId = null } = {}) {
  // Bestaande blobs hergebruiken, nieuwe toevoegen, oude verwijderen
  // Zet hat.visible voor de tekenaar en crown.visible voor de leider
}
```

**Animaties per frame** (`frame()`):

- **Blobs** wippen, springen bij hun beurt (`playerJump`)
- **Pen** volgt de cursor van de tekenaar (raycast op bord)
- **Vonkjes** (`inkSpark`) bij elke tekenactie
- **Confetti** bij correcte gok en gameover
- **Podium** met 1-2-3 bij gameover
- **Spanning**: laatste 15 s → licht wordt rood, hartslag, camera schudt

### Raycasting voor input

```javascript
boardPoint(clientX, clientY, clampToBoard = false) {
  this.pointer.set((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
  this.raycaster.setFromCamera(this.pointer, this.camera);
  if (clampToBoard) {
    // Snijpunt met het bordvlak (z=0), ook buiten de rand: lijnen lopen netjes door tot de rand.
    const ray = this.raycaster.ray;
    if (Math.abs(ray.direction.z) < 1e-6) return null;
    const t = -ray.origin.z / ray.direction.z;
    const p = ray.origin.clone().addScaledVector(ray.direction, t);
    return { x: Math.min(1, Math.max(0, p.x / BW + 0.5)), y: Math.min(1, Math.max(0, 0.5 - p.y / BH)) };
  }
  const hit = this.raycaster.intersectObject(this.surface, false)[0];
  if (!hit) return null;
  return { x: hit.uv.x, y: 1 - hit.uv.y };
}
```

> **Twee modi:** zonder `clampToBoard` krijg je alleen een punt als de raycast het bord raakt (voor hover). Met `clampToBoard` snijdt de raycast het oneindige bordvlak op z=0, ook buiten de rand — zo lopen lijnen netjes door tot de rand in plaats van te stoppen.

---

## Procedurale audio: Web Audio API

`public/js/audio.js` — **geen geluidsbestanden**, alles gesynthetiseerd.

### Architectuur

```javascript
class AudioEngine {
  constructor() {
    this.ctx = null;              // wordt pas bij unlock() aangemaakt
    this.music = this.ctx?.createGain();
    this.sfx = this.ctx?.createGain();
    this.mode = 'off';   // 'off' | 'lobby' | 'game' | 'silent'
    this.tension = 0;    // 0–1, stijgt in laatste 15s
  }

  schedule() {
    // Lookahead-scheduler: plant 1/16 noten ~100 ms vooruit
    // Bass, pad, hat, kick patronen per mode (lobby = 84 BPM, game = 100+tension*34)
  }

  playStep(step, t, dur) {
    this.bassNote(freq, t, dur);
    this.pad(notes, t, len);
    this.hat(t, vol);
    this.kick(t, vol);
  }
}
```

> **`unlock()`** moet vanuit een gebruikersactie (klik/toets) aangeroepen worden — browsers blokkeren autoplay. In `main.js` gebeurt dat bij `pointerdown` en `keydown` (`{ once: true }`). Vóór `unlock()` is `this.ctx` nog `null` en doet `play()` niets.

### Geluidseffecten (synthetisch)

| Effect | Hoe gemaakt |
|--------|-------------|
| `click` | Driehoeks-golf 880 Hz, 60 ms |
| `pop` | Sinus 520 Hz + glide 2.2 octaven, 180 ms |
| `whoosh` | Bandpass noise 300→5000 Hz, 600 ms |
| `heartbeat` | Twee kicks korte opeenvolging, volume × `strength` |
| `correct` | Arpegio omhoog (major triad) |
| `shrink` | Pitch-up noise sweep |
| `reveal` | Major chord (goed) / tritone (mis) |
| `fanfare` | Snelle arpegio's, confetti-synced |

> Er zijn ook effecten voor `tick`, `drumroll`, `timeUp`, `yourTurn`, `round`, `undo`, `wipe`, `fill`, `leave`, `flip`, `close`, `myCorrect` en `react` — samen 21 stuks, allemaal synthetisch.

### Spanningsopbouw

```javascript
setTension(v) { this.tension = Math.max(0, Math.min(1, v)); }

schedule() {
  // ...
  const bpm = this.mode === 'game' ? 100 + this.tension * 34 : 84;
  // Pad-filter opent met tension: 1200 Hz → 6400 Hz
  // Hat-patroon verdubbelt bij hoge tension
  // Hartslag + tick in de laatste seconden (aangeroepen uit de tick-lus)
}
```

> Client roept `audio.setTension(fracLeft)` aan in de laatste 15 seconden → muziek reageert **live** op de klok. `setMode('silent')` wordt gebruikt tijdens `intro`/`choosing`/`reveal` zodat alleen de effecten klinken.

---

## Client: UI, netwerk & synchronisatie

`public/js/main.js` — de client is een **state-machine** die reageert op server-events.

### State & helpers

```javascript
const store = { get, set };      // localStorage wrapper
const session = { get, set };    // sessionStorage wrapper

const me = {
  token: session.get('krabbel:token') || (crypto.randomUUID?.() ?? String(Math.random()).slice(2) + Date.now()),
  name: store.get('krabbel:name', ''),
  color: store.get('krabbel:color', PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)]),
};

const socket = io({ transports: ['websocket', 'polling'] });
const serverNow = () => Date.now() + clockOffset;  // NTP-licht: offset bij room:state
```

### Schermen (state-driven)

```javascript
let screen = 'home';
function showScreen(name) {
  if (screen === name) return;
  screen = name;
  document.body.dataset.screen = name;  // CSS doet de rest: .screen.is-active
}
```

| Scherm | `data-screen` | Wat erin zit |
|--------|---------------|--------------|
| `home` | Startscherm, naam/kleur, Nieuw spel / Join code |
| `lobby` | Spelerslijst, instellingen (host), Start knop |
| `hud` | 3D canvas, chat, toolbar, klok, hints |

> De replay van recente tekeningen draait op de achtergrond van het startscherm; het is geen apart scherm.

### Socket listeners (kern)

```javascript
socket.on('connect', () => {
  // Na een disconnect: terug de kamer in met dezelfde token.
  if (state?.code) socket.emit('room:join', { code: state.code, name: me.name, color: me.color, token: me.token });
});
socket.on('disconnect', () => toast('Verbinding verbroken. Opnieuw verbinden…', true));

socket.on('room:state', (s) => {
  clockOffset = s.now - Date.now();  // server-tijd sync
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
    showScreen('hud');               // intro/choosing/drawing/reveal/gameover → HUD
    renderScoreboard();
    renderTray();
    if (phaseChanged || s.drawerId !== prevDrawer) onPhase(s.phase);  // muziek/overlay per fase
    renderHint();                    // gemaskeerd woord
    if (s.phase === 'choosing') renderChoose();
  }
  if (phaseChanged && s.phase === 'lobby') onPhase('lobby');
  prevPhase = s.phase;
});

socket.on('draw:sync', ({ ops }) => board.reset(ops));
socket.on('draw:op', (op) => board.apply(op));
socket.on('draw:cursor', ({ x, y, down }) => stage.setPen({ x, y, down, color: lastRemoteColor, visible: true }));

// Chat: 'msg' (gewone chat), 'system' (join/leave/turn), 'insider' (van wie het woord weet), 'close' (bijna goed)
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
    flash('#6be3a5', 0.45);      // groene flits als jij het raadt
  } else audio.play('correct');
});

socket.on('hint', () => audio.play('hint'));

socket.on('clock:shrink', () => {
  audio.play('shrink');
  const t = $('#timer');
  t.classList.remove('is-shrunk');   // animatie opnieuw afspelen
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
    s.style.animationDelay = `${0.5 + i * 0.07}s`;   // letters verschijnen na elkaar
    return s;
  }));
  const deltas = state.players
    .map((p) => ({ p, pts: r.deltas.find((d) => d.id === p.id)?.points ?? 0 }))
    .sort((a, b) => b.pts - a.pts);
  $('#reveal-deltas').replaceChildren(...deltas.map(({ p, pts }, i) => {
    const dot = h('span', { className: 'dot' });
    dot.style.background = p.color;
    const li = h('li', {}, dot,
      h('span', { textContent: p.name + (p.id === r.drawerId ? ' ✎' : '') }),
      h('span', { className: `pts ${pts ? '' : 'zero'}`, textContent: `+${pts}` }));
    li.style.animationDelay = `${1 + i * 0.08}s`;
    return li;
  }));
  if (r.reason === 'timeUp') audio.play('timeUp');
  else setTimeout(() => audio.play('reveal', r.guessedBy > 0), 700);
  stage.confettiBurst();
});

socket.on('game:over', ({ standings }) => { stage.showPodium(standings); audio.play('fanfare'); });
```

### Tekenen: muis/touch → socket

```javascript
canvas.addEventListener('pointerdown', (e) => {
  audio.unlock();
  if (!isDrawer()) return;
  const p = stage.boardPoint(e.clientX, e.clientY);   // null als de pointer naast het bord zit
  if (!p) return;
  e.preventDefault();
  const x = round4(p.x), y = round4(p.y);
  if (tool.mode === 'fill') {                 // vullen
    sendOp({ k: 'f', x, y, c: tool.color });
    audio.play('fill');
    return;
  }
  canvas.setPointerCapture(e.pointerId);      // blijf events krijgen ook buiten de canvas
  const op = { k: 'b', c: tool.color, w: tool.mode === 'eraser' ? tool.size * 2.2 : tool.size, e: tool.mode === 'eraser', x, y };
  sendOp(op);                                  // 'b' = begin stroke
  stroke = { pending: [], last: { x, y } };
  stage.setPen({ x, y, down: true, color: tool.mode === 'eraser' ? '#c8ccd6' : tool.color, visible: true });
});

canvas.addEventListener('pointermove', (e) => {
  if (!isDrawer()) return;
  const events = e.getCoalescedEvents?.() ?? [e];   // alle tussenpunten van deze frame
  for (const ev of events) {
    const p = stage.boardPoint(ev.clientX, ev.clientY, !!stroke);   // clamp=true tijdens een lijn
    if (!p) {
      stage.setPen({ ...stage.pen, visible: false });   // pointer naast het bord
      continue;
    }
    const x = round4(p.x), y = round4(p.y);
    stage.setPen({ x, y, down: !!stroke, color: tool.mode === 'eraser' ? '#c8ccd6' : tool.color, visible: true });
    if (stroke) {
      const dist = Math.hypot(x - stroke.last.x, y - stroke.last.y);
      if (dist < 0.0012) continue;                  // te kleine beweging overslaan
      stroke.last = { x, y };
      stroke.pending.push(x, y);
      board.apply({ k: 'p', p: [x, y] });           // lokaal meteen tekenen
      if (stroke.pending.length >= 200) flushStroke();
    }
  }
  const last = events[events.length - 1];
  const p = stage.boardPoint(last.clientX, last.clientY, true);
  if (p) sendCursor(p, !!stroke);
});

const endStroke = () => {
  if (!stroke) return;
  flushStroke();                            // laatste punten alsnog sturen
  stroke = null;
  sendCursor(stage.pen, false, true);
};
canvas.addEventListener('pointerup', endStroke);
canvas.addEventListener('pointercancel', endStroke);

// flushStroke() stuurt stroke.pending als één 'p' message; setInterval(flushStroke, 40)
```

> **Batch, niet per pixel:** punten worden verzameld (`stroke.pending`) en elke 40 ms in één `draw:op` bericht gestuurd. Zo gaat er één bericht per ~40 ms in plaats van honderden per seconde. `draw:cursor` wordt zelf al afgeremd tot 1 per 45 ms.

### Clock rendering (client-side, gesynct)

```javascript
function tick() {
  requestAnimationFrame(tick);
  audio.scribbleAt(scribble);          // 'kras'-geluid van de stift
  scribble *= 0.5;
  if (!state || screen !== 'hud') return;

  const remaining = state.endsAt ? Math.max(0, state.endsAt - serverNow()) : 0;
  const total = state.phase === 'drawing' ? state.settings.drawTime * 1000 : state.phaseDuration || 1;
  const sec = Math.ceil(remaining / 1000);
  $('#timer-num').textContent = state.endsAt ? sec : '--';
  $('#timer-ring').style.strokeDashoffset = state.endsAt ? RING * (1 - Math.min(1, remaining / total)) : 0;

  if (state.phase !== 'drawing') return;
  const tension = Math.max(0, Math.min(1, 1 - remaining / TENSION_WINDOW));  // laatste 15 s
  stage.setTension(tension, !isDrawer());
  audio.setTension(tension);
  $('#vignette').style.opacity = tension * (isDrawer() ? 0.5 : 0.85);
  $('#timer').classList.toggle('is-danger', remaining <= TENSION_WINDOW);

  if (sec !== lastSecond && remaining > 0) {
    lastSecond = sec;
    if (sec <= 10) audio.play('tick', sec <= 5);
    if (sec <= 15) {
      const strength = 0.6 + (1 - sec / 15) * 0.6;
      audio.play('heartbeat', strength);
      stage.pulse(strength);      // camera schudt zachtjes
    }
  }
}
```

> De klok is **client-side** maar gesynct met `clockOffset` (`s.now - Date.now()` bij elke `room:state`). Zo tikt hij vloeiend mee zonder server-roundtrip per seconde, en blijft hij correct bij netwerk-jitter. De ring animeren we met `strokeDashoffset` op `#timer-ring`.

---

## Testen: unit + integratie

### Unit tests (`test/util.test.js`)

```javascript
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeGuess, levenshtein, judgeGuess, maskWord, pickRevealIndex, maxHints,
  guesserPoints, drawerPoints, makeRoomCode, cleanName, cleanColor,
} from '../server/util.js';
import { openDb } from '../server/db.js';

test('normalizeGuess verwijdert accenten, hoofdletters en leestekens', () => {
  assert.equal(normalizeGuess('  Piñguïn!! '), 'pinguin');
  assert.equal(normalizeGuess('Lieve-heers  beestje'), 'lieve heers beestje');
});

test('judgeGuess herkent exact, bijna en mis', () => {
  assert.equal(judgeGuess('Olifant', 'olifant'), 'exact');
  assert.equal(judgeGuess('lieveheers beestje', 'lieveheersbeestje'), 'exact');
  assert.equal(judgeGuess('olifnt', 'olifant'), 'close');
  assert.equal(judgeGuess('stroopwafels', 'stroopwafel'), 'close');
  assert.equal(judgeGuess('kar', 'kat'), 'miss'); // te kort voor 'bijna'
  assert.equal(judgeGuess('hond', 'olifant'), 'miss');
  assert.equal(judgeGuess('', 'kat'), 'miss');
});

test('database: woorden, tekeningen en klassement', () => {
  const repo = openDb(':memory:');
  assert.ok(repo.stats().words > 150);
  const choices = repo.pickWordChoices(new Set(), 'mix');
  assert.deepEqual(choices.map((c) => c.difficulty), [1, 2, 3]);
  const easy = repo.pickWordChoices(new Set(), 'makkelijk');
  assert.deepEqual(easy.map((c) => c.difficulty), [1, 1, 2]);
  assert.notEqual(easy[0].word, easy[1].word);

  const gameId = repo.startGame('ABCD', 2);
  repo.saveDrawing({ gameId, word: 'kat', drawerName: 'An', ops: [{ k: 's', c: '#000000', w: 4, e: false, p: [0.1, 0.1, 0.2, 0.2] }], guessedBy: 1, totalGuessers: 1 });
  repo.finishGame(gameId, [{ name: 'An', color: '#e63946', score: 500, correctGuesses: 1, drawings: 1 }]);
  assert.ok(repo.leaderboard().some((p) => p.name === 'An'));
});
```

### Integratietest (`test/game.test.js`) — **echt Socket.IO-clients**

```javascript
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
  const code = created.code;

  await call(b, 'room:join', { code, name: 'Bram', color: '#1d6fd8', token: 'tok-b' });
  await call(c, 'room:join', { code, name: 'anna', color: '#14a05c', token: 'tok-c' }); // dubbele naam → 'anna 2'

  await waitFor(a, 'room:state', (s) => s.players.length === 3);
  a.emit('room:settings', { rounds: 1, drawTime: 30, difficulty: 'makkelijk' });
  await call(a, 'game:start');

  const { choices } = await waitFor(a, 'turn:choices');
  a.emit('word:pick', 0);
  const { word } = await waitFor(a, 'turn:word');

  // Tekenen: de server stuurt de schone operatie door naar de andere spelers.
  a.emit('draw:op', { k: 'b', c: '#000000', w: 6, e: false, x: 0.2, y: 0.3 });
  a.emit('draw:op', { k: 'p', p: [0.25, 0.35, 0.3, 0.4] });
  b.emit('draw:op', { k: 'x' });                    // rader mag niet tekenen → genegeerd
  const op1 = await waitFor(c, 'draw:op', (o) => o.k === 'b');
  assert.equal(op1.x, 0.2);
  const op2 = await waitFor(c, 'draw:op', (o) => o.k === 'p');
  assert.deepEqual(op2.p, [0.25, 0.35, 0.3, 0.4]);

  // Gokken: Bram raadt als eerste, de tekenaar mag het woord niet verklappen.
  b.emit('chat', word.toUpperCase());
  const correct = await waitFor(b, 'guess:correct');
  assert.equal(correct.name, 'Bram');
  assert.ok(correct.points > 100);
  a.emit('chat', word);                              // insider: mag niet naar raders lekken
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!c.events.some((e) => e.event === 'chat' && e.payload.text === word));

  // Laatste rader → beurt eindigt onmiddellijk met 'allGuessed'.
  c.emit('chat', word);
  const reveal = await waitFor(a, 'turn:reveal');
  assert.equal(reveal.reason, 'allGuessed');
  assert.equal(reveal.word, word);
  const drawerDelta = reveal.deltas.find((d) => d.id === created.playerId);
  assert.ok(drawerDelta.points > 0, 'tekenaar verdient mee');

  // Bram tekent nu; als hij vertrekt eindigt de beurt met 'drawerLeft'.
  await waitFor(b, 'turn:choices');
  b.emit('word:pick', 1);
  await waitFor(b, 'turn:word');
  b.emit('room:leave');
  const reveal2 = await waitFor(a, 'turn:reveal', (r) => r.reason === 'drawerLeft');

  // Derde beurt (anna 2): Bram is vertrokken, dus de wachtrij schuift door.
  // De keuze verloopt automatisch (geen woord gekozen binnen de choosing-tijd).
  c.events.length = 0;
  await waitFor(c, 'turn:choices');
  const auto = await waitFor(c, 'turn:word', () => true, 2000);
  assert.ok(auto.word);
  a.emit('chat', auto.word);
  await waitFor(c, 'turn:reveal');

  const over = await waitFor(a, 'game:over');
  assert.equal(over.standings[0].name, 'Anna');
  assert.ok(over.standings[0].score > 0);
  assert.ok(instance.repo.leaderboard().some((p) => p.name === 'Anna' && p.wins === 1));
  assert.equal(instance.repo.stats().drawings, 3);
});
```

**Draaien:**

```bash
npm test
# ✔ volledig spel: aanmaken, joinen, tekenen, raden, scoren en opslaan (1234ms)
# ✔ terugkeren met hetzelfde token behoudt de speler
# ✔ de klok krimpt als de helft geraden heeft
# ✔ normalizeGuess verwijdert accenten, hoofdletters en leestekens
# ✔ levenshtein
# ✔ judgeGuess herkent exact, bijna en mis
# ✔ maskWord en hints
# ✔ punten: sneller en moeilijker levert meer op, gouden ronde verdubbelt
# ✔ makeRoomCode vermijdt bestaande codes
# ✔ cleanName en cleanColor
# ✔ database: woorden, tekeningen en klassement
# ℹ tests 11  ℹ pass 11  ℹ fail 0
```

> De integratietest start een **echte server** op een willekeurige poort, maakt **3 Socket.IO-clients** en speelt een **volledig spel** door (3 beurten, versneld via het `timing` object: intro 50 ms, choosing 400 ms, reveal 80 ms). Dit vangt race conditions, event-ordering en state-sync bugs die unit tests missen.

---

## Online zetten: Render, Docker, Oracle

### 1. Render (gratis, snelste demo)

Bestanden staan klaar:

- `render.yaml` — Blueprint configuratie
- `.node-version` — pint op Node 22
- `Dockerfile` — voor Docker-deploys
- `server/index.js` — `/healthz`, `DB_FILE`, graceful shutdown

**Deploy-stappen:**

1. Ga naar [dashboard.render.com/blueprints](https://dashboard.render.com/blueprints) → **New Blueprint Instance**
2. Kies repo **`mdenitti/white`**, branch **`main`**
3. Render detecteert `render.yaml`: 1 web service, free, Frankfurt, healthcheck `/healthz`, Node 22
4. Klik **Apply** → build loopt ±2 min
5. Je krijgt `https://krabbel-xxxx.onrender.com`

**Let op gratis-tier grenzen:**

| Limiet | Impact |
|--------|--------|
| Slaapt na 15 min inactiviteit | Cold start van ~1 min bij het volgende bezoek |
| Geen persistent disk | `data/krabbel.db` reset bij elke deploy/herstart |
| 750 instance-uren/maand | Precies genoeg voor 1 altijd-aan service |

**Tip:** Zet een gratis uptime-check (UptimeRobot, cron-job.org) op `/healthz` elke 10 min → service blijft wakker.

### 2. Docker / Northflank / Eigen VPS (permanent, met data)

```bash
docker build -t krabbel .
docker run -p 3000:3000 -v krabbel-data:/app/data krabbel
```

- Volume `-v krabbel-data:/app/data` houdt SQLite **permanent**
- Op Northflank Sandbox: **always-on**, gratis, 2 services, 256–512 MB (kaart kan vereist zijn)
- Op Oracle Cloud Always Free: 2 ARM OCPU, 12 GB RAM, 200 GB schijf — **sterkste gratis optie**, maar zelf beheren (Node 22, Caddy/nginx, systemd)

### 3. Environment variables

| Var | Standaard | Doel |
|-----|-----------|------|
| `PORT` | `3000` | Poort (Render zet dit zelf) |
| `DB_FILE` | `data/krabbel.db` | Pad naar SQLite (bijv. `/data/krabbel.db` op volume) |
| `NODE_VERSION` | `22` | Via `.node-version` / `render.yaml` |

> `PORT` en `DB_FILE` worden in `server/index.js` gelezen: `Number(process.env.PORT) || 3000` en `createApp({ dbFile: process.env.DB_FILE })`.

---

## Uitdagingen & volgende stappen

### Uitdaging 1: Rate limiting op `room:create`

> Momenteel kan één client oneindig kamers aanmaken (elke kamer heeft timers → memory leak). Voeg een simpele rate limiter toe: max 5 kamers per IP per minuut.

<details>
<summary>Hint</summary>

```javascript
// In createApp, boven io.on('connection'):
const createLimiter = new Map(); // ip → { count, resetAt }
io.use((socket, next) => {
  const ip = socket.handshake.address;
  const now = Date.now();
  const rec = createLimiter.get(ip);
  if (rec && rec.resetAt > now) {
    if (rec.count >= 5) return next(new Error('Te veel kamers aangemaakt, probeer over een minuut.'));
    rec.count++;
  } else {
    createLimiter.set(ip, { count: 1, resetAt: now + 60_000 });
  }
  next();
});
```

> **Let op:** dit telt *iedere* verbinding, niet alleen `room:create`. Wil je het precies op kamers beperken, zet dan `rec.count++` in het `room:create` event in plaats van in `io.use`, en laat `io.use` alleen de verbinding toelaten.

</details>

### Uitdaging 2: Spectator-modus

> Laat toe dat spelers joinen **na** `game:start` als **kijker** (geen gokken, geen tekenen, wel chat & tekening zien). Pas `Room.join` en `handleChat` aan.

### Uitdaging 3: Persistent drawings op Render (gratis)

> Gebruik **Turso (libSQL)** of **Neon (Postgres)** gratis tier als externe DB. Vervang `node:sqlite` calls door `@libsql/client` of `pg`. De `repo` interface blijft hetzelfde.

### Uitdaging 4: Horizontaal schalen

> Voeg `@socket.io/redis-adapter` toe. Kamers verdelen over meerdere Node-processen. Deel `rooms` Map via Redis pub/sub. Let op: `setTimeout` timers moeten dan ook gecoördineerd worden (bijv. via Redis keys met TTL of een aparte scheduler service).

### Uitdaging 5: TypeScript migratie

> Zet `server/` en `public/js/` om naar TypeScript. Voeg `tsconfig.json` toe, type de Socket.IO events met `socket.io` types, type de `Room` state.

### Uitdaging 6: Bots slimmer maken

> In `scripts/bot.js` raden bots op basis van de hints (hoe meer letters, hoe groter de kans). Maak ze slimmer: laat ze bij een `close`-seintje een variant proberen, of bij het zien van een tekening een raden op basis van de getekende vorm.

---

## Projectstructuur & configuratie

```
krabbel/
├── Dockerfile              # node:22-alpine, non-root, healthcheck
├── .dockerignore           # node_modules, data, .git, test
├── .node-version           # 22 (Render/Docker picken dit op)
├── render.yaml             # Blueprint: free web service, healthcheck /healthz
├── package.json            # type: module, scripts start/dev/test/bot
├── README.md               # opstarten, spelregels, API, deployen
├── docs/
│   ├── krabbel-cursus.md   # deze cursus
│   ├── quickstart.md       # korte versie voor studenten
│   └── krabbel-banner.svg  # banner
├── server/
│   ├── index.js            # Express + Socket.IO server, kamers, REST, healthcheck
│   ├── game.js             # Room: toestandsmachine, timers, punten, hints
│   ├── db.js               # SQLite repository (words, players, games, drawings)
│   ├── util.js             # pure helpers: judgeGuess, maskWord, points, clean*
│   └── words.js            # 254 Nederlandse woorden (seed)
├── public/
│   ├── index.html          # importmap (three → /vendor/three), #ui, schermen
│   ├── css/style.css       # alle styling, scherm-overgangen
│   └── js/
│       ├── main.js         # UI, socket listeners, tekenen, clock
│       ├── board.js        # 2D canvas tekenengine (strokes, fill, replay)
│       ├── scene.js        # Three.js 3D-scène (bord, blobs, pen, confetti)
│       └── audio.js        # Web Audio: procedurele muziek + effecten
├── scripts/bot.js          # oefenbots (socket.io-client)
├── test/
│   ├── util.test.js        # unit tests (pure functions + db)
│   └── game.test.js        # integratietest (echte Socket.IO-clients)
└── data/krabbel.db         # SQLite (gitignored, bij eerste start aangemaakt)
```

### `package.json` — de motor

```json
{
  "name": "krabbel",
  "type": "module",
  "main": "server/index.js",
  "scripts": {
    "start": "node --disable-warning=ExperimentalWarning server/index.js",
    "dev": "node --watch --disable-warning=ExperimentalWarning server/index.js",
    "test": "node --disable-warning=ExperimentalWarning --test test/*.test.js",
    "bot": "node --disable-warning=ExperimentalWarning scripts/bot.js"
  },
  "engines": { "node": ">=22.13" },
  "dependencies": {
    "express": "^4.22.3",
    "socket.io": "^4.8.4",
    "three": "^0.170.0"
  },
  "devDependencies": {
    "socket.io-client": "^4.8.4"
  }
}
```

| Veld | Waarom |
|------|--------|
| `"type": "module"` | ESM imports (`import`/`export`) in server én client |
| `--disable-warning=ExperimentalWarning` | `node:sqlite` is experimenteel in Node 22 |
| `engines.node >= 22.13` | `node:sqlite` + stabiele API |
| `three` als gewone dependency | client serveert `node_modules/three` via `/vendor/three` |

### `.gitignore` — wat niet in git

```
node_modules/
data/
*.db
*.db-*
.DS_Store
```

> `data/` en `*.db*` worden genegeerd: de database is runtime-data, geen broncode. Bij een verse clone wordt hij automatisch aangemaakt en geseed.

---

## Netwerkprotocol: alle events op een rij

### Client → Server (met `cb` = acknowledgement)

| Event | Payload | Callback |
|-------|---------|----------|
| `room:create` | `{ name, color, token }` | `{ ok, code, playerId, token }` of `{ ok:false, error }` |
| `room:join` | `{ code, name, color, token }` | idem |
| `room:leave` | — | — |
| `room:settings` | `{ rounds, drawTime, difficulty }` | — (alleen host, lobby) |
| `game:start` | — | `{ ok }` of `{ ok:false, error }` |
| `game:restart` | — | — (alleen host, gameover) |
| `word:pick` | `index` (0–2) | — |
| `chat` | `text` (≤ 80 tekens) | — |
| `draw:op` | `{ k: 'b'\|'p'\|'f'\|'u'\|'x', ... }` | — |
| `draw:cursor` | `{ x, y, down }` (0–1) | — (volatile) |
| `react` | `emoji` | — |

### Server → Client

| Event | Payload | Naar wie |
|-------|---------|----------|
| `room:you` | `{ playerId }` | alleen jou |
| `room:state` | volledige publieke state (zie hieronder) | hele kamer |
| `turn:choices` | `{ choices[3], endsAt }` | alleen tekenaar |
| `turn:word` | `{ word, difficulty }` | tekenaar + wie al raadde |
| `draw:sync` | `{ ops[] }` | één speler (bij join/reconnect) |
| `draw:op` | schone operatie | hele kamer (behalve afzender) |
| `draw:cursor` | `{ x, y, down }` | hele kamer (volatile) |
| `chat` | `{ type: 'msg'\|'system'\|'insider'\|'close', ... }` | zie types hieronder |
| `guess:correct` | `{ playerId, name, points, order }` | hele kamer |
| `hint` | `{ index }` | hele kamer |
| `clock:shrink` | `{ endsAt }` | hele kamer |
| `turn:reveal` | `{ word, reason, drawerId, deltas[], guessedBy, totalGuessers }` | hele kamer |
| `game:over` | `{ standings[] }` | hele kamer |
| `react` | `{ id, e }` | hele kamer |

### `room:state` — de publieke state

```javascript
{
  code, phase, hostId, settings: { rounds, drawTime, difficulty },
  round, rounds, golden, drawerId,
  hint,          // gemaskeerd woord tijdens 'drawing', anders null
  word,          // alleen bij 'reveal'/'gameover'
  difficulty, endsAt, phaseDuration, now, shrunk,
  players: [{ id, name, color, score, guessed, connected, isHost }]
}
```

### Chat-types

| `type` | Wanneer | Weergave |
|--------|---------|----------|
| `msg` | gewone chat / foute gok | naam + tekst |
| `system` | join/leave/turn/correct/warn | gecentreerd systeembericht (`kind`) |
| `insider` | bericht van tekenaar of rader die al raadde | alleen zichtbaar voor insiders |
| `close` | gok die heel dichtbij is | alleen voor die speler (`'...' is heel dichtbij!`) |

> **`insider` is de kern van het anti-spoiler-mechanisme:** wie het woord al weet, ziet elkaars berichten, maar raders krijgen ze **niet**. Zo kan de tekenaar niet stiekem het woord typen.

---

## Security & production-hardening

De server vertrouwt nooit blind op de client. Wat er al zit:

| Risico | Miter |
|--------|-------|
| XSS via namen/chat | `cleanName` strippt `<>` en control-tekens; client rendert met `textContent`/`createElement` (geen `innerHTML`) |
| Kleur-injectie | `cleanColor` accepteert alleen `#rrggbb` |
| Overlading via tekenen | `MAX_POINTS_PER_TURN = 80_000`, max 400 punten per message, `maxHttpBufferSize: 1e5` |
| Overlading via chat | rate limit 350 ms per speler, max 80 tekens |
| Woord lekken | raders krijgen `word: null`; `turn:word` alleen voor tekenaar/insiders |
| Dubbele namen | `uniqueName` voegt ` 2`, ` 3` toe |
| SQLite corruptie bij herstart | WAL-mode + nette SIGTERM-shutdown |
| DoS via te grote tekeningen | `saveDrawing` zet > 400 KB ops op `[]` |

**Nog toevoegen voor publiek gebruik:**

1. **Rate limit op `room:create`** (zie Uitdaging 1) — anders kan één client onbeperkt kamers + timers aanmaken.
2. **HTTPS** — Render/Docker zet TLS automatisch om; lokaal achter Caddy/nginx.
3. **Secrets** — geen API-keys in de repo; `DB_FILE` en `PORT` zijn de enige env-vars.

> **Nog een verschil met de echte code:** `cleanName` vervangt `<` en `>` door niets (dus `<b>Jan</b>` wordt `bJan/b`), het strippt ze niet als blok. Veilig is dat wel: er blijft geen HTML-tag over.

---

## Bronnen & referentie

| Onderwerp | Link |
|-----------|------|
| Socket.IO 4 docs | https://socket.io/docs/v4/ |
| `node:sqlite` API | https://nodejs.org/api/sqlite.html |
| Three.js r170 | https://threejs.org/docs/ |
| Web Audio API | https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API |
| Render Node.js hosting | https://render.com/docs/node-version |
| Oracle Cloud Always Free | https://www.oracle.com/cloud/free/ |
| Northflank pricing | https://northflank.com/pricing |

---

## Proficiat!

Je kent nu:

- een **stateful WebSocket-server** bouwen met Socket.IO rooms, acknowledgements en volatile events
- een **autoritatieve toestandsmachine** (`Room`) met fases, timers en spelregels
- **Canvas tekenen** met strokes, flood fill en replay — als textuur op een **Three.js** bord
- **procedurele audio** met Web Audio API, gekoppeld aan de spelspanning
- **SQLite** met `node:sqlite`, WAL-mode en transacties
- **integratietests** die met echte Socket.IO-clients een volledig spel spelen
- **deployen** op Render (gratis) of Docker/Northflank/Oracle (permanent)

> *"Je leert het best door zelf te bouwen."*

### Spiekbriefje: commando's & endpoints

```bash
# Lokaal
npm start                    # http://localhost:3000
PORT=4000 npm start          # andere poort
npm run dev                  # --watch mode
npm test                     # 11 tests
npm run bot -- ABCD 2        # 2 bots in kamer ABCD
npm run bot -- ABCD 3 http://localhost:4000  # bots tegen andere poort/URL

# Docker
docker build -t krabbel .
docker run -p 3000:3000 -v krabbel-data:/app/data krabbel

# Render
# 1. Push naar GitHub
# 2. Dashboard → Blueprints → New → kies repo
```

```http
GET  /healthz                    # { ok, rooms, uptime }
GET  /api/leaderboard            # top 10 spelers
GET  /api/stats                  # { games, drawings, players, words, liveRooms }
GET  /api/drawings/recent        # laatste 6 geraden tekeningen (met ops)
GET  /api/rooms/:code            # { exists, phase, players }
GET  /k/:code                    # deeltbare link → laadt index.html
WS   /socket.io/                 # Socket.IO handshake + events
```

```javascript
// Client → Server events (met acknowledgement callback)
socket.emit('room:create', { name, color, token }, cb)
socket.emit('room:join',   { code, name, color, token }, cb)
socket.emit('game:start',  null, cb)
socket.emit('room:settings', { rounds, drawTime, difficulty })
socket.emit('word:pick', index)
socket.emit('chat', text)
socket.emit('draw:op', op)           // { k: 'b'|'p'|'f'|'u'|'x', ... }
socket.emit('draw:cursor', { x, y, down })
socket.emit('react', emoji)
socket.emit('room:leave')
socket.emit('game:restart')

// Server → Client events
socket.on('room:you', { playerId })
socket.on('room:state', { code, phase, hostId, settings, round, rounds, golden, drawerId, hint, word, difficulty, endsAt, phaseDuration, now, shrunk, players[] })
socket.on('turn:choices', { choices[], endsAt })
socket.on('turn:word', { word, difficulty })
socket.on('draw:sync', { ops[] })
socket.on('draw:op', op)
socket.on('draw:cursor', { x, y, down })
socket.on('chat', { type: 'msg'|'system'|'insider'|'close', id, name, color, text, at, kind? })
socket.on('guess:correct', { playerId, name, points, order })
socket.on('hint', { index })
socket.on('clock:shrink', { endsAt })
socket.on('turn:reveal', { word, reason, drawerId, deltas[{id,points}], guessedBy, totalGuessers })
socket.on('game:over', { standings[{id,name,color,score,correctGuesses,drawings}] })
socket.on('react', { id, e })
```

---

**Veel bouwplezier met Krabbel!** 🎨✏️

> Vragen? Open een issue op GitHub of vraag het in je team. De code is open (MIT), je mag alles hergebruiken en uitbreiden.

```javascript
(C) private SyntraPXL = (2026) => "De Nittis Massimo"
```