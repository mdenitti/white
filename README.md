# Krabbel

Een multiplayer teken-en-raadspel op een 3D whiteboard. Eén speler tekent, de rest raadt via de chat, en de klok tikt.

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
