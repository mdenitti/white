![Krabbel banner](krabbel-banner.svg)

# Krabbel — quickstart voor studenten

> Dit is de korte versie. De volledige uitleg met micro-oefeningen staat in [`krabbel-cursus.md`](krabbel-cursus.md).

**Moeilijkheidsgraad: 3 op 5** · **Tijd: 45–60 min** · **Node 22.13+**

---

## Wat ga je maken?

Een multiplayer teken-en-raadspel: één speler tekent op een 3D-whiteboard, de rest raadt via de chat, tegen de klok. Alles realtime via **WebSockets**.

| Je leert | Waar |
|----------|------|
| Stateful WebSocket-server | `server/index.js`, `server/game.js` |
| Socket.IO rooms + events | `server/index.js` |
| Canvas tekenen → 3D textuur | `public/js/board.js`, `scene.js` |
| Procedurele audio | `public/js/audio.js` |
| SQLite zonder build | `server/db.js` |
| Integratietests | `test/game.test.js` |

---

## Stap 1 — Opzetten (5 min)

```bash
git clone https://github.com/mdenitti/white.git krabbel
cd krabbel
npm install
npm start          # http://localhost:3000
```

Open **twee tabbladen**, maak een spel in tab 1, join via de link `/k/CODE` in tab 2. Teken een lijn → die verschijnt direct in het andere tabblad. Dat is WebSocket.

> Node 22.13 is verplicht (`node:sqlite`). Controleer met `node -v`.

---

## Stap 2 — De flow begrijpen (10 min)

```
lobby → intro → choosing → drawing → reveal → (herhaal) → gameover
```

| Fase | Wat gebeurt er |
|------|----------------|
| `lobby` | Spelers joinen, host kiest rondes/tijd/moeilijkheid |
| `intro` | "Ronde X begint" (gouden ronde = dubbele punten) |
| `choosing` | Tekenaar kiest 1 van 3 woorden (15 s, anders auto-pick) |
| `drawing` | Tekenaar tekent, raders gokken, hints verschijnen |
| `reveal` | Woord + punten, confetti |
| `gameover` | Standings, leaderboard, herstart |

**De server is de baas.** De client mag nooit het woord, de klok of de punten bepalen. Alles gaat via events:

```javascript
// Client → server
socket.emit('room:create', { name, color, token }, (res) => { /* res.ok, res.code */ });
socket.emit('draw:op', { k: 'b', c: '#000000', w: 6, e: false, x: 0.2, y: 0.3 });
socket.emit('chat', 'mijn gok');

// Server → client
socket.on('room:state', (s) => { /* s.phase, s.players, s.endsAt, ... */ });
socket.on('draw:op', (op) => board.apply(op));
socket.on('chat', (m) => { /* m.type: msg | system | insider | close */ });
```

---

## Stap 3 — Zelf iets aanpassen (20 min)

Kies er één (of meer) en test het in de browser:

### A. Andere tegentijd
In `server/game.js` → `DEFAULT_TIMING`: verander `shrinkTo: 20000` in `10000`. De klok krimpt nu naar 10 s als de helft heeft geraden.

### B. Nieuwe spelerkleur
In `server/util.js` → `PLAYER_COLORS`: voeg `'#00ffff'` toe. Start de server opnieuw en kies de kleur.

### C. Meer hints
In `server/util.js` → `maxHints`: verander `letters * 0.4` in `letters * 0.5`. Iets meer letters verschijnen als hint.

> **Let op:** `letters * 0.6` werkt ook, maar dan faalt de unit test `maskWord en hints` (die verwacht 2 hints voor 'olifant'). Dat is handig om zelf te ondervinden: de test bewaakt de spelregels. Draai `npm test` erna om het te zien.

### D. Streepjes-dikte begrenzen
In `server/game.js` → `applyDrawOp` case `'b'`: verander `clamp(op.w, 1, 80)` in `clamp(op.w, 1, 20)`. Dikke lijnen worden nu afgekapt op 20.

### E. Eigen woord toevoegen
In `server/words.js` → `RAW`: voeg onder `dieren` een woord toe aan de lijst met moeilijkheid 1, bv. `'kat, hond, draak, ...'`. Nieuwe database? Verwijder `data/krabbel.db` en start opnieuw — dan worden alle woorden opnieuw geseed.

> **Tip:** na elke wijziging `Ctrl+C` en `npm start` (of gebruik `npm run dev` voor auto-reload).

---

## Stap 4 — Testen (5 min)

```bash
npm test
```

Je ziet 11 tests, waaronder een integratietest die met 3 echte Socket.IO-clients een volledig spel speelt. Pas je iets aan in de spelregels, dan faalt die test — dat is precies de bedoeling.

> Verwacht je een test te laten falen na een bewuste wijziging? Dan is dat geen fout in je code, maar de test die de oude regel bewaakt. Pas de test aan als je de regel bewust wijzigde.

---

## Stap 5 — Online zetten (10 min)

Snelste gratis demo: **Render**.

1. Push je werk naar GitHub
2. [dashboard.render.com/blueprints](https://dashboard.render.com/blueprints) → **New Blueprint Instance**
3. Kies je repo → Render leest `render.yaml` (free, Node 22, healthcheck `/healthz`)
4. Wacht op de build → je krijgt `https://krabbel-xxxx.onrender.com`

**Let op:** de gratis tier slaapt na 15 min inactiviteit en de SQLite-data reset bij elke herstart. Voor permanent met data: Docker + volume, Northflank Sandbox of Oracle Cloud Always Free (zie de cursus, hoofdstuk 10).

---

## Klaar?

Je hebt nu een werkende realtime multiplayer-app. Verder oefenen?

- **Uitdaging 1:** voeg een rate limit toe op `room:create` (max 5 kamers per IP per minuut)
- **Uitdaging 2:** maak een spectator-modus (kijken zonder gokken)
- **Uitdaging 3:** vervang SQLite door Turso/Neon (gratis) zodat data bewaard blijft op Render
- **Uitdaging 4:** zet de server om naar TypeScript

De volledige uitleg en oplossingen: [`krabbel-cursus.md`](krabbel-cursus.md).

---

```javascript
(C) private SyntraPXL = (2026) => "De Nittis Massimo"
```