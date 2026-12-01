# Krabbel

Een multiplayer teken-en-raadspel op een 3D whiteboard. Eén speler tekent, de rest raadt via de chat, en de klok tikt.

> 📚 **Cursus nodig?** In [`docs/krabbel-cursus.md`](docs/krabbel-cursus.md) lees je hoe dit project werkt en bouw je het zelf na — van Socket.IO en spelstate tot Three.js, Web Audio, SQLite, testen en deployen. Voor wie het kort wil: [`docs/quickstart.md`](docs/quickstart.md).

## Starten

```bash
npm install
npm start            # http://localhost:3000  (andere poort: PORT=4000 npm start)
```

Vereist Node 22.13 of nieuwer (gebruikt de ingebouwde `node:sqlite`, dus geen native build).
De database komt in `data/krabbel.db` en wordt bij de eerste start aangemaakt met ruim 250 Nederlandse woorden.

Maak een spel aan, deel de link (`/k/ABCD`) en start zodra er minstens twee spelers zijn.
Elk browsertabblad is een aparte speler, dus lokaal testen kan met twee tabbladen.

### Oefenen met bots

```bash
npm run bot -- ABCD 2          # 2 bots in kamer ABCD (server op poort 3000)
PORT=4000 npm run bot -- ABCD 3
```

Bots tekenen krabbels en raden het woord aan de hand van de hints.

## Spelregels

- Elke ronde tekent iedereen één keer. De tekenaar kiest uit drie woorden (makkelijk ×1, gemiddeld ×1,5, moeilijk ×2).
- Raders typen hun gok. Sneller raden levert meer punten op, de eerste rader krijgt een bonus.
  Bijna goed? Dan krijg je (alleen jij) een seintje.
- De tekenaar verdient mee met elke speler die het woord raadt.
- Tijdens het tekenen verschijnen er letters als hint.
- Heeft de helft het woord geraden, dan krimpt de resterende tijd naar 20 seconden.
- De laatste ronde is de gouden ronde: alle punten tellen dubbel.
- Wie het woord al weet, kan het niet meer verklappen; die berichten ziet alleen wie het ook weet.

## Hoe het werkt

| Onderdeel | Bestand |
|---|---|
| HTTP + Socket.IO server | `server/index.js` |
| Spelverloop (toestanden, punten, hints, klok) | `server/game.js` |
| SQLite: woorden, spelers, spellen, tekeningen | `server/db.js` |
| 3D-studio (Three.js): bord, klodder-spelers, stift, confetti, podium | `public/js/scene.js` |
| Tekenengine (lijnen, vullen, ongedaan maken, replay) | `public/js/board.js` |
| Procedurele muziek en geluidseffecten (Web Audio) | `public/js/audio.js` |
| UI en netwerk | `public/js/main.js` |

De server is de baas over de spelstatus. Tekenacties gaan als kleine operaties (`begin`, `punten`, `vul`, `ongedaan`, `wis`)
naar de server, die ze controleert, bewaart en doorstuurt; zo zien laatkomers en spelers die opnieuw verbinden de volledige tekening.
Het 2D-canvas wordt als textuur op het 3D-bord gelegd, en invoer gebeurt via raycasting op dat bord.

Spanning: in de laatste 15 seconden kleurt het licht rood, klinkt er een hartslag die meegroeit met de muziek,
tikt de klok hoorbaar en schudt de camera bij raders. Alle audio wordt live gesynthetiseerd; er zijn geen geluidsbestanden.

## API

- `GET /api/leaderboard`: top 10 spelers aller tijden
- `GET /api/stats`: aantallen spellen, tekeningen, spelers en live kamers
- `GET /api/drawings/recent`: laatst geraden tekeningen (worden op het startscherm afgespeeld)
- `GET /api/rooms/:code`: bestaat een kamer en in welke fase zit ze

## Testen

```bash
npm test
```

Unit-tests voor de spelregels en de database, plus integratietests die met echte Socket.IO-clients een volledig spel spelen.

## Online zetten

Krabbel heeft één langlopend Node-proces met WebSockets nodig. De spelstatus, klok en tekeningen leven in het geheugen en Socket.IO stuurt ze realtime door. Serverless platforms (Vercel, Netlify, Cloudflare Pages) en statische hosting kunnen dat niet draaien. Draai dus altijd één instantie; horizontaal schalen kan pas met een Socket.IO-adapter (bijv. Redis) én gedeelde spelstate.

Instellingen: `PORT` (standaard 3000), `DB_FILE` (standaard `data/krabbel.db`, bijv. `/data/krabbel.db` op een volume).

`GET /healthz` geeft `{ ok: true }` en wordt door de meeste platforms als healthcheck gebruikt.

### Render (gratis)

`render.yaml` staat klaar: New → Blueprint → kies deze repo. Render zet Node 22 en `npm start` zelf goed.

Let op de grenzen van de gratis tier:

- De service slaapt na 15 minuten zonder verkeer (ook WebSocket-berichten tellen). Een lobby waarin niemand typt of tekent kan dus in slaap vallen; de volgende bezoeker wacht ~1 minuut.
- De schijf is tijdelijk. `data/krabbel.db` wordt bij elke herstart opnieuw aangemaakt met de 250 woorden. Het spel werkt daarna gewoon, maar leaderboard, statistieken en eerder getekende tekeningen zijn weg.
- Geen persistent disk op de gratis tier. Wil je die data houden, dan heb je een betaalde instance + disk nodig, of een externe database.

Tip: zet een gratis uptime-check (bijv. UptimeRobot of cron-job.org) op `/healthz` elke 10 minuten. Dan slaapt de service niet weg tijdens een stille lobby. Let op: 750 gratis instance-uren per maand is genoeg voor precies één altijd-aan service.

### Docker / Northflank / eigen VPS

```bash
docker build -t krabbel .
docker run -p 3000:3000 -v krabbel-data:/app/data krabbel
```

Met de volume-mount blijft SQLite wél bewaard. Op een altijd-aan host (Northflank Sandbox, Oracle Cloud Always Free, een VPS) verhoog je `DB_FILE` niet nodig: mount gewoon `/app/data`.

Voor een echte altijd-aan gratis optie is Oracle Cloud Always Free (2 ARM-OCPU's, 12 GB RAM, 200 GB schijf) de sterkste keuze: Node 22 installeren, repo clonen, `npm ci --omit=dev`, en draaien onder systemd achter Caddy/nginx voor HTTPS en WebSocket-proxying.

