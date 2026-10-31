// Spelkamer: server-autoritaire toestandsmachine voor één spel.
// lobby → intro → choosing → drawing → reveal → (choosing … ) → gameover → lobby
import { randomUUID } from 'node:crypto';
import {
  judgeGuess, maskWord, pickRevealIndex, maxHints, guesserPoints, drawerPoints,
  clamp, cleanName, cleanColor,
} from './util.js';

export const DEFAULT_TIMING = {
  intro: 3200,
  choosing: 15000,
  reveal: 7500,
  lobbyGrace: 15000, // hoe lang een losgekoppelde speler in de lobby blijft (pagina verversen)
  emptyRoom: 60000,
  shrinkTo: 20000, // als de helft geraden heeft, krimpt de klok hiernaar
};

const REACTIONS = ['🔥', '😂', '😱', '👏', '🤔', '💀'];
const MAX_POINTS_PER_TURN = 80_000;

export class Room {
  constructor({ code, io, repo, timing = {}, onEmpty = () => {} }) {
    this.code = code;
    this.io = io;
    this.repo = repo;
    this.timing = { ...DEFAULT_TIMING, ...timing };
    this.onEmpty = onEmpty;

    this.players = new Map(); // id → speler
    this.hostId = null;
    this.phase = 'lobby';
    this.settings = { rounds: 3, drawTime: 80, difficulty: 'mix' };
    this.timers = new Set();
    this.emptyTimer = null;
    this.resetGame();
  }

  resetGame() {
    this.round = 0;
    this.queue = [];
    this.drawerId = null;
    this.choices = [];
    this.word = null;
    this.difficulty = 1;
    this.revealed = new Set();
    this.guessedOrder = [];
    this.turnPoints = new Map();
    this.ops = [];
    this.pointCount = 0;
    this.usedWords = new Set();
    this.endsAt = 0;
    this.phaseDuration = 0;
    this.shrunk = false;
    this.gameId = null;
    this.lastReveal = null;
    for (const p of this.players.values()) {
      p.score = 0;
      p.guessed = false;
      p.correctGuesses = 0;
      p.drawings = 0;
    }
  }

  // ───────────────────────── timers ─────────────────────────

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

  setPhase(phase, duration = 0) {
    this.phase = phase;
    this.phaseDuration = duration;
    this.endsAt = duration ? Date.now() + duration : 0;
  }

  destroy() {
    this.clearTimers();
    clearTimeout(this.emptyTimer);
  }

  // ───────────────────────── spelers ─────────────────────────

  get connectedPlayers() {
    return [...this.players.values()].filter((p) => p.connected);
  }

  findByToken(token) {
    return [...this.players.values()].find((p) => p.token === token);
  }

  /** Voegt een speler toe of koppelt een terugkerende speler opnieuw (zelfde token). */
  join(socket, { name, color, token }) {
    token = String(token || randomUUID()).slice(0, 64);
    let player = this.findByToken(token);
    if (player) {
      player.socketId = socket.id;
      player.connected = true;
      player.name = cleanName(name) || player.name;
      player.color = cleanColor(color);
    } else {
      if (this.players.size >= 10) return { ok: false, error: 'Deze kamer zit vol (max. 10 spelers).' };
      player = {
        id: randomUUID().slice(0, 8),
        token,
        socketId: socket.id,
        name: this.uniqueName(cleanName(name)),
        color: cleanColor(color),
        score: 0,
        guessed: false,
        connected: true,
        correctGuesses: 0,
        drawings: 0,
        lastChatAt: 0,
        lastReactAt: 0,
        joinedAt: Date.now(),
      };
      this.players.set(player.id, player);
      // Spelers die midden in een ronde binnenkomen, tekenen deze ronde nog mee.
      if (this.phase !== 'lobby' && this.phase !== 'gameover') this.queue.push(player.id);
      this.system(`${player.name} doet mee`, 'join');
    }
    clearTimeout(this.emptyTimer);
    if (!this.hostId || !this.players.get(this.hostId)?.connected) this.hostId = player.id;

    socket.join(this.code);
    socket.data.roomCode = this.code;
    socket.data.playerId = player.id;

    socket.emit('room:you', { playerId: player.id });
    this.broadcastState();
    this.syncPlayer(player);
    return { ok: true, code: this.code, playerId: player.id, token };
  }

  uniqueName(name) {
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let i = 2; ; i++) {
      const candidate = `${name.slice(0, 13)} ${i}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  }

  /** Stuurt een (terugkerende) speler alles wat nodig is om het lopende spel te tonen. */
  syncPlayer(player) {
    const to = this.io.to(player.socketId);
    to.emit('draw:sync', { ops: this.ops });
    if (player.id === this.drawerId) {
      if (this.phase === 'choosing') to.emit('turn:choices', { choices: this.choices, endsAt: this.endsAt });
      if (this.phase === 'drawing') to.emit('turn:word', { word: this.word, difficulty: this.difficulty });
    } else if (this.phase === 'drawing' && player.guessed) {
      to.emit('turn:word', { word: this.word, difficulty: this.difficulty });
    }
  }

  leave(playerId, { explicit = false } = {}) {
    const player = this.players.get(playerId);
    if (!player) return;
    player.connected = false;

    if (this.phase === 'lobby' || this.phase === 'gameover' || explicit) {
      // In de lobby verdwijnt een speler pas na een korte wachttijd: zo overleeft een paginaverversing.
      const remove = () => {
        if (player.connected) return;
        this.players.delete(playerId);
        this.queue = this.queue.filter((id) => id !== playerId);
        this.system(`${player.name} is vertrokken`, 'leave');
        this.ensureHost();
        this.broadcastState();
        this.checkEmpty();
      };
      if (explicit) remove();
      else this.later(this.timing.lobbyGrace, remove);
    } else {
      this.system(`${player.name} is weggevallen`, 'leave');
    }

    this.ensureHost();
    this.afterPlayerLoss(playerId);
    this.broadcastState();
    this.checkEmpty();
  }

  ensureHost() {
    if (this.players.get(this.hostId)?.connected) return;
    const next = this.connectedPlayers.sort((a, b) => a.joinedAt - b.joinedAt)[0];
    this.hostId = next?.id ?? null;
  }

  afterPlayerLoss(playerId) {
    if (this.phase === 'lobby' || this.phase === 'gameover') return;
    if (this.connectedPlayers.length < 2) {
      this.system('Te weinig spelers over: het spel stopt.', 'warn');
      this.gameOver();
      return;
    }
    if (playerId === this.drawerId && (this.phase === 'choosing' || this.phase === 'drawing')) {
      if (this.phase === 'choosing') {
        this.clearTimers();
        this.nextTurn();
      } else {
        this.endTurn('drawerLeft');
      }
      return;
    }
    if (this.phase === 'drawing') this.checkAllGuessed();
  }

  checkEmpty() {
    if (this.connectedPlayers.length > 0) return;
    clearTimeout(this.emptyTimer);
    this.emptyTimer = setTimeout(() => {
      if (this.connectedPlayers.length === 0) {
        this.destroy();
        this.onEmpty(this.code);
      }
    }, this.timing.emptyRoom);
  }

  // ───────────────────────── berichten ─────────────────────────

  publicState() {
    const revealWord = this.phase === 'reveal' || this.phase === 'gameover';
    return {
      code: this.code,
      phase: this.phase,
      hostId: this.hostId,
      settings: this.settings,
      round: this.round,
      rounds: this.settings.rounds,
      golden: this.isGolden(),
      drawerId: this.drawerId,
      hint: this.word && this.phase === 'drawing' ? maskWord(this.word, this.revealed) : null,
      word: revealWord ? this.word : null,
      difficulty: this.phase === 'drawing' || revealWord ? this.difficulty : null,
      endsAt: this.endsAt,
      phaseDuration: this.phaseDuration,
      now: Date.now(),
      shrunk: this.shrunk,
      players: [...this.players.values()]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        .map((p) => ({
          id: p.id, name: p.name, color: p.color, score: p.score,
          guessed: p.guessed, connected: p.connected, isHost: p.id === this.hostId,
        })),
    };
  }

  broadcastState() {
    this.io.to(this.code).emit('room:state', this.publicState());
  }

  system(text, kind = 'info') {
    this.io.to(this.code).emit('chat', { type: 'system', kind, text, at: Date.now() });
  }

  isGolden() {
    return this.settings.rounds > 1 && this.round === this.settings.rounds;
  }

  // ───────────────────────── host-acties ─────────────────────────

  updateSettings(playerId, s = {}) {
    if (playerId !== this.hostId || this.phase !== 'lobby') return;
    this.settings = {
      rounds: Math.round(clamp(s.rounds ?? this.settings.rounds, 1, 6)),
      drawTime: Math.round(clamp(s.drawTime ?? this.settings.drawTime, 30, 150) / 10) * 10,
      difficulty: ['mix', 'makkelijk', 'moeilijk'].includes(s.difficulty) ? s.difficulty : this.settings.difficulty,
    };
    this.broadcastState();
  }

  start(playerId) {
    if (playerId !== this.hostId) return { ok: false, error: 'Alleen de host kan starten.' };
    if (this.phase !== 'lobby') return { ok: false, error: 'Het spel is al bezig.' };
    if (this.connectedPlayers.length < 2) return { ok: false, error: 'Je hebt minstens 2 spelers nodig.' };
    // Wie niet meer verbonden is, valt af bij de start.
    for (const p of [...this.players.values()]) if (!p.connected) this.players.delete(p.id);
    this.resetGame();
    try {
      this.gameId = this.repo.startGame(this.code, this.settings.rounds);
    } catch (err) {
      console.error('[db] startGame', err);
    }
    this.nextRound();
    return { ok: true };
  }

  restart(playerId) {
    if (playerId !== this.hostId || this.phase !== 'gameover') return;
    this.clearTimers();
    for (const p of [...this.players.values()]) if (!p.connected) this.players.delete(p.id);
    this.resetGame();
    this.setPhase('lobby');
    this.io.to(this.code).emit('draw:sync', { ops: [] });
    this.broadcastState();
  }

  // ───────────────────────── rondes & beurten ─────────────────────────

  nextRound() {
    this.round += 1;
    if (this.round > this.settings.rounds) return this.gameOver();
    this.queue = this.connectedPlayers.sort((a, b) => a.joinedAt - b.joinedAt).map((p) => p.id);
    this.drawerId = null;
    this.word = null;
    this.setPhase('intro', this.timing.intro);
    this.broadcastState();
    this.later(this.timing.intro, () => this.nextTurn());
  }

  nextTurn() {
    let next = null;
    while (this.queue.length && !next) {
      const id = this.queue.shift();
      if (this.players.get(id)?.connected) next = id;
    }
    if (!next) return this.nextRound();

    this.drawerId = next;
    this.word = null;
    this.ops = [];
    this.pointCount = 0;
    this.revealed = new Set();
    this.guessedOrder = [];
    this.turnPoints = new Map();
    this.shrunk = false;
    for (const p of this.players.values()) p.guessed = false;

    this.choices = this.repo.pickWordChoices(this.usedWords, this.settings.difficulty);
    this.setPhase('choosing', this.timing.choosing);
    this.io.to(this.code).emit('draw:sync', { ops: [] });
    this.broadcastState();
    const drawer = this.players.get(next);
    this.io.to(drawer.socketId).emit('turn:choices', { choices: this.choices, endsAt: this.endsAt });
    this.later(this.timing.choosing, () => this.pickWord(next, Math.floor(Math.random() * this.choices.length)));
  }

  pickWord(playerId, index) {
    if (this.phase !== 'choosing' || playerId !== this.drawerId) return;
    const choice = this.choices[clamp(Math.floor(index), 0, this.choices.length - 1)];
    if (!choice) return;
    this.clearTimers();
    this.word = choice.word;
    this.difficulty = choice.difficulty;
    this.usedWords.add(choice.word);

    const duration = this.settings.drawTime * 1000;
    this.setPhase('drawing', duration);
    this.scheduleHints(duration);
    this.later(duration, () => this.endTurn('timeUp'));

    const drawer = this.players.get(playerId);
    drawer.drawings += 1;
    this.io.to(drawer.socketId).emit('turn:word', { word: this.word, difficulty: this.difficulty });
    this.system(`${drawer.name} tekent nu!`, 'turn');
    this.broadcastState();
  }

  scheduleHints(duration) {
    const n = maxHints(this.word);
    for (let k = 0; k < n; k++) {
      const frac = n === 1 ? 0.55 : 0.35 + (0.55 * k) / (n - 1);
      this.later(duration * frac, () => {
        if (this.phase !== 'drawing') return;
        const idx = pickRevealIndex(this.word, this.revealed);
        if (idx < 0) return;
        this.revealed.add(idx);
        this.io.to(this.code).emit('hint', { index: idx });
        this.broadcastState();
      });
    }
  }

  guessers() {
    return this.connectedPlayers.filter((p) => p.id !== this.drawerId);
  }

  handleChat(playerId, rawText) {
    const player = this.players.get(playerId);
    if (!player) return;
    const now = Date.now();
    if (now - player.lastChatAt < 350) return;
    player.lastChatAt = now;
    const text = String(rawText ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80);
    if (!text) return;

    const msg = { type: 'msg', id: player.id, name: player.name, color: player.color, text, at: now };
    const canGuess = this.phase === 'drawing' && player.id !== this.drawerId && !player.guessed;

    if (!canGuess) {
      // Tekenaar en spelers die al geraden hebben, mogen het woord niet verklappen.
      if (this.phase === 'drawing' && (player.id === this.drawerId || player.guessed)) {
        if (judgeGuess(text, this.word) !== 'miss') return; // stilletjes negeren
        const insiders = [...this.players.values()].filter((p) => p.guessed || p.id === this.drawerId);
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

  /** Als de helft van de raders het heeft, krimpt de resterende tijd: de druk stijgt. */
  maybeShrinkClock() {
    if (this.shrunk) return;
    const total = this.guessers().length;
    if (this.guessedOrder.length < Math.ceil(total / 2)) return;
    const remaining = this.endsAt - Date.now();
    if (remaining <= this.timing.shrinkTo + 1000) return;
    this.shrunk = true;
    this.clearTimers();
    this.endsAt = Date.now() + this.timing.shrinkTo;
    // Resterende hints opnieuw inplannen binnen de kortere tijd.
    const n = maxHints(this.word) - this.revealed.size;
    for (let k = 0; k < n; k++) {
      this.later((this.timing.shrinkTo * (k + 1)) / (n + 1), () => {
        if (this.phase !== 'drawing') return;
        const idx = pickRevealIndex(this.word, this.revealed);
        if (idx < 0) return;
        this.revealed.add(idx);
        this.io.to(this.code).emit('hint', { index: idx });
        this.broadcastState();
      });
    }
    this.later(this.timing.shrinkTo, () => this.endTurn('timeUp'));
    this.io.to(this.code).emit('clock:shrink', { endsAt: this.endsAt });
    this.system('De klok versnelt!', 'warn');
  }

  checkAllGuessed() {
    if (this.phase !== 'drawing') return false;
    const gs = this.guessers();
    if (gs.length > 0 && gs.every((p) => p.guessed)) {
      this.endTurn('allGuessed');
      return true;
    }
    return false;
  }

  endTurn(reason) {
    if (this.phase !== 'drawing') return;
    this.clearTimers();
    const drawer = this.players.get(this.drawerId);
    const totalGuessers = Math.max(this.guessers().length, this.guessedOrder.length);
    const dPts = reason === 'drawerLeft' ? 0 : drawerPoints([...this.turnPoints.values()], totalGuessers);
    if (drawer && dPts) {
      drawer.score += dPts;
      this.turnPoints.set(drawer.id, dPts);
    }

    try {
      this.repo.saveDrawing({
        gameId: this.gameId,
        word: this.word,
        drawerName: drawer?.name ?? '?',
        ops: this.ops,
        guessedBy: this.guessedOrder.length,
        totalGuessers,
      });
    } catch (err) {
      console.error('[db] saveDrawing', err);
    }

    this.lastReveal = {
      word: this.word,
      reason,
      drawerId: this.drawerId,
      deltas: [...this.turnPoints.entries()].map(([id, points]) => ({ id, points })),
      guessedBy: this.guessedOrder.length,
      totalGuessers,
    };
    this.setPhase('reveal', this.timing.reveal);
    this.io.to(this.code).emit('turn:reveal', this.lastReveal);
    this.broadcastState();
    this.later(this.timing.reveal, () => this.nextTurn());
  }

  gameOver() {
    this.clearTimers();
    this.drawerId = null;
    const standings = [...this.players.values()]
      .sort((a, b) => b.score - a.score)
      .map((p) => ({ id: p.id, name: p.name, color: p.color, score: p.score, correctGuesses: p.correctGuesses, drawings: p.drawings }));
    this.setPhase('gameover');
    if (this.gameId && standings.length) {
      try {
        this.repo.finishGame(this.gameId, standings);
      } catch (err) {
        console.error('[db] finishGame', err);
      }
    }
    this.io.to(this.code).emit('game:over', { standings });
    this.broadcastState();
  }

  // ───────────────────────── tekenen ─────────────────────────

  /** Valideert en bewaart een tekenoperatie van de tekenaar; geeft de opgeschoonde versie terug of null. */
  applyDrawOp(playerId, op) {
    if (this.phase !== 'drawing' || playerId !== this.drawerId || !op || typeof op !== 'object') return null;
    const n = (v) => Math.round(clamp(v, 0, 1) * 10000) / 10000;
    switch (op.k) {
      case 'b': {
        if (this.pointCount > MAX_POINTS_PER_TURN) return null;
        const clean = { k: 'b', c: cleanColor(op.c), w: Math.round(clamp(op.w, 1, 80)), e: !!op.e, x: n(op.x), y: n(op.y) };
        this.ops.push({ k: 's', c: clean.c, w: clean.w, e: clean.e, p: [clean.x, clean.y] });
        this.pointCount += 1;
        return clean;
      }
      case 'p': {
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

  react(playerId, emoji) {
    const player = this.players.get(playerId);
    if (!player || !REACTIONS.includes(emoji)) return;
    const now = Date.now();
    if (now - player.lastReactAt < 700) return;
    player.lastReactAt = now;
    this.io.to(this.code).emit('react', { id: player.id, e: emoji });
  }
}
