// Startwoordenlijst. Formaat per categorie: [moeilijkheid 1-3, 'woord, woord, ...'].
// Wordt bij de eerste start in SQLite geladen; nieuwe woorden kun je later in de tabel `words` toevoegen.

const RAW = {
  dieren: [
    [1, 'kat, hond, vis, koe, varken, paard, eend, muis, slang, olifant, giraf, leeuw, vogel, uil, kikker, schildpad, konijn, spin, bij, slak'],
    [2, 'pinguin, krokodil, kangoeroe, octopus, vlinder, egel, haai, papegaai, flamingo, zebra, kameel, inktvis, eekhoorn, vleermuis, walvis, lieveheersbeestje'],
    [3, 'kameleon, neushoorn, nijlpaard, zeepaardje, luiaard, wasbeer, pauw, mol, schorpioen'],
  ],
  eten: [
    [1, 'appel, banaan, pizza, ijsje, taart, brood, kaas, ei, peer, wortel, koekje, druif, aardbei, citroen, frietjes'],
    [2, 'hamburger, stroopwafel, pannenkoek, spaghetti, sushi, popcorn, croissant, hotdog, ananas, watermeloen, broccoli, champignon, donut, tosti, haring'],
    [3, 'oliebol, bitterbal, kroket, poffertjes, fondue, hagelslag, spruitjes, avocado'],
  ],
  dingen: [
    [1, 'huis, auto, boom, zon, maan, ster, bloem, bal, boek, fiets, stoel, tafel, bril, schoen, hoed, lamp, sleutel, deur, klok, paraplu'],
    [2, 'telefoon, computer, gitaar, schaar, kaars, ballon, vliegtuig, raket, kroon, rugzak, koffer, spiegel, tandenborstel, camera, anker, molen, vuurtoren, brievenbus, kompas, trampoline'],
    [3, 'verrekijker, microscoop, zandloper, magneet, stethoscoop, metronoom, waterpistool, rolschaats, parachute, wegwijzer'],
  ],
  natuur: [
    [1, 'regen, sneeuw, berg, zee, wolk, bliksem, vuur, regenboog, eiland, blad'],
    [2, 'vulkaan, waterval, tornado, woestijn, cactus, paddenstoel, grot, golf, ijsberg, oerwoud'],
    [3, 'aardbeving, zonsverduistering, noorderlicht, stalactiet, getijden, duinen'],
  ],
  acties: [
    [1, 'zwemmen, slapen, lachen, huilen, dansen, rennen, springen, eten, zingen, fietsen'],
    [2, 'schaatsen, vissen, klimmen, koken, tekenen, niezen, gapen, jongleren, duiken, skien'],
    [3, 'slaapwandelen, buikspreken, verstoppertje, touwtrekken, handstand, vliegeren, hinkelen'],
  ],
  plekken: [
    [1, 'school, kasteel, strand, bos, kerk, winkel, boerderij, tent'],
    [2, 'ziekenhuis, bibliotheek, kermis, dierentuin, supermarkt, stadion, piramide, iglo, boomhut, gevangenis'],
    [3, 'achtbaan, observatorium, labyrint, windmolenpark, sluis, pretpark'],
  ],
  mensen: [
    [1, 'baby, koning, piraat, clown, dokter, robot, heks, ridder'],
    [2, 'astronaut, brandweerman, zeemeermin, tovenaar, vampier, superheld, sneeuwpop, spook, ninja, kok'],
    [3, 'goochelaar, archeoloog, scheidsrechter, sinterklaas, vogelverschrikker, dirigent, duiker, mummie'],
  ],
  sport: [
    [1, 'voetbal, tennis, golf, boksen'],
    [2, 'basketbal, hockey, surfen, bowlen, darten, karate, skateboard, zwembad'],
    [3, 'curling, polsstokhoogspringen, hordenlopen, sumoworstelen, waterpolo, kunstschaatsen'],
  ],
};

export const SEED_WORDS = Object.entries(RAW).flatMap(([category, groups]) =>
  groups.flatMap(([difficulty, list]) =>
    list.split(',').map((w) => ({ word: w.trim(), category, difficulty })).filter((w) => w.word),
  ),
);
