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

test('levenshtein', () => {
  assert.equal(levenshtein('kat', 'kat'), 0);
  assert.equal(levenshtein('kat', 'kar'), 1);
  assert.equal(levenshtein('', 'abc'), 3);
  assert.equal(levenshtein('olifant', 'olifnat'), 2);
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

test('maskWord en hints', () => {
  assert.equal(maskWord('ijs je'), '___ __');
  assert.equal(maskWord('kat', new Set([1])), '_a_');
  assert.equal(maxHints('kat'), 0);
  assert.equal(maxHints('olifant'), 2);
  const revealed = new Set([0, 1, 2]);
  assert.equal(pickRevealIndex('kat', revealed), -1);
  assert.equal(pickRevealIndex('a b', new Set([0])), 2);
});

test('punten: sneller en moeilijker levert meer op, gouden ronde verdubbelt', () => {
  const slow = guesserPoints({ fracLeft: 0.1, order: 1 });
  const fast = guesserPoints({ fracLeft: 0.9, order: 1 });
  assert.ok(fast > slow);
  assert.ok(guesserPoints({ fracLeft: 0.5, difficulty: 3, order: 1 }) > guesserPoints({ fracLeft: 0.5, difficulty: 1, order: 1 }));
  assert.equal(guesserPoints({ fracLeft: 0.5, order: 0, golden: true }), 2 * guesserPoints({ fracLeft: 0.5, order: 0 }));
  assert.equal(guesserPoints({ fracLeft: 5, order: 1 }), 500); // begrensd
  assert.equal(drawerPoints([], 3), 0);
  assert.ok(drawerPoints([300, 300, 300], 3) > drawerPoints([300], 3));
});

test('makeRoomCode vermijdt bestaande codes', () => {
  const taken = new Set();
  for (let i = 0; i < 200; i++) {
    const c = makeRoomCode((x) => taken.has(x));
    assert.match(c, /^[A-HJ-NP-Z]{4}$/);
    assert.ok(!taken.has(c));
    taken.add(c);
  }
});

test('cleanName en cleanColor', () => {
  assert.equal(cleanName('<b>Jan</b>'), 'bJan/b');
  assert.equal(cleanName('   '), 'Anoniem');
  assert.equal(cleanName('a'.repeat(40)).length, 16);
  assert.equal(cleanColor('#ABCDEF'), '#abcdef');
  assert.equal(cleanColor('red'), '#e63946');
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
  repo.finishGame(gameId, [
    { name: 'An', color: '#e63946', score: 900, correctGuesses: 2, drawings: 1 },
    { name: 'Bo', color: '#1d6fd8', score: 400, correctGuesses: 1, drawings: 1 },
  ]);
  repo.finishGame(repo.startGame('EFGH', 1), [
    { name: 'bo', color: '#1d6fd8', score: 1200, correctGuesses: 3, drawings: 1 },
    { name: 'An', color: '#e63946', score: 100, correctGuesses: 0, drawings: 1 },
  ]);
  const board = repo.leaderboard();
  assert.equal(board.length, 2);
  const bo = board.find((p) => p.name.toLowerCase() === 'bo');
  assert.equal(bo.games_played, 2);
  assert.equal(bo.wins, 1);
  assert.equal(bo.best_score, 1200);
  assert.equal(bo.total_score, 1600);
  const recent = repo.recentDrawings();
  assert.equal(recent[0].word, 'kat');
  assert.equal(recent[0].ops[0].k, 's');
  assert.equal(repo.stats().games, 2);
  repo.close();
});
