// Kleine, pure hulpfuncties: zonder afhankelijkheden zodat ze makkelijk te testen zijn.

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // geen I/O om verwarring te vermijden

export function makeRoomCode(exists = () => false, length = 4) {
  for (let attempt = 0; attempt < 1000; attempt++) {
    let code = '';
    for (let i = 0; i < length; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    if (!exists(code)) return code;
  }
  throw new Error('Geen vrije kamercode gevonden');
}

/** Maakt een gok vergelijkbaar: kleine letters, zonder accenten, leestekens of dubbele spaties. */
export function normalizeGuess(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[-_'’.,!?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** 'exact' | 'close' | 'miss' */
export function judgeGuess(guess, word) {
  const g = normalizeGuess(guess);
  const w = normalizeGuess(word);
  if (!g) return 'miss';
  if (g === w || g.replace(/ /g, '') === w.replace(/ /g, '')) return 'exact';
  const limit = w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0;
  if (limit && levenshtein(g, w) <= limit) return 'close';
  if (w.length >= 5 && g.length >= 4 && (w.includes(g) || g.includes(w))) return 'close';
  return 'miss';
}

/** Hint-patroon: letters die nog niet onthuld zijn worden '_', spaties blijven staan. */
export function maskWord(word, revealed = new Set()) {
  return [...word].map((ch, i) => (ch === ' ' || ch === '-' ? ch : revealed.has(i) ? ch : '_')).join('');
}

/** Kiest een willekeurige nog verborgen letterpositie (geen spaties). */
export function pickRevealIndex(word, revealed, rand = Math.random) {
  const options = [...word].map((ch, i) => i).filter((i) => word[i] !== ' ' && word[i] !== '-' && !revealed.has(i));
  if (!options.length) return -1;
  return options[Math.floor(rand() * options.length)];
}

/** Hoeveel letters er maximaal als hint verschijnen. */
export function maxHints(word) {
  const letters = [...word].filter((c) => c !== ' ' && c !== '-').length;
  if (letters <= 3) return 0;
  return Math.min(Math.floor(letters * 0.4), letters - 2);
}

export const DIFFICULTY_MULT = { 1: 1, 2: 1.5, 3: 2 };

/**
 * Punten voor een rader. Sneller raden = meer, eerste rader krijgt een bonus,
 * moeilijke woorden en de gouden ronde vermenigvuldigen.
 */
export function guesserPoints({ fracLeft, difficulty = 1, order = 0, golden = false }) {
  const f = Math.max(0, Math.min(1, fracLeft));
  let pts = (100 + 400 * f) * (DIFFICULTY_MULT[difficulty] ?? 1);
  if (order === 0) pts += 50;
  if (golden) pts *= 2;
  return Math.round(pts);
}

/** De tekenaar verdient mee naarmate meer spelers het woord raden. */
export function drawerPoints(guesserPts, totalGuessers) {
  if (!guesserPts.length || totalGuessers <= 0) return 0;
  const sum = guesserPts.reduce((a, b) => a + b, 0);
  return Math.round((sum / totalGuessers) * 0.8);
}

export function clamp(n, min, max) {
  const v = Number(n);
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

export function cleanName(name) {
  const n = String(name ?? '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return n || 'Anoniem';
}

export const PLAYER_COLORS = ['#e63946', '#1d6fd8', '#14a05c', '#f4a10b', '#8e44d6', '#ef5da8', '#16b3b9', '#7a5230', '#2f3542', '#ff7a1a'];

export function cleanColor(color) {
  return /^#[0-9a-f]{6}$/i.test(String(color)) ? String(color).toLowerCase() : PLAYER_COLORS[0];
}
