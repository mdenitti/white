// SQLite-opslag via de ingebouwde node:sqlite module (geen native build nodig).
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

    CREATE TABLE IF NOT EXISTS games (
      id INTEGER PRIMARY KEY,
      room_code TEXT NOT NULL,
      rounds INTEGER NOT NULL,
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT,
      winner_name TEXT
    );

    CREATE TABLE IF NOT EXISTS game_players (
      game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      player_name TEXT NOT NULL,
      score INTEGER NOT NULL,
      rank INTEGER NOT NULL,
      PRIMARY KEY (game_id, player_name)
    );

    CREATE TABLE IF NOT EXISTS drawings (
      id INTEGER PRIMARY KEY,
      game_id INTEGER REFERENCES games(id) ON DELETE SET NULL,
      word TEXT NOT NULL,
      drawer_name TEXT NOT NULL,
      ops TEXT NOT NULL,
      guessed_by INTEGER NOT NULL,
      total_guessers INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS drawings_recent ON drawings (created_at DESC);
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

function createRepo(db) {
  const stmt = {
    wordsByDifficulty: db.prepare('SELECT word, difficulty, category FROM words WHERE difficulty = ? ORDER BY RANDOM() LIMIT ?'),
    markDrawn: db.prepare('UPDATE words SET times_drawn = times_drawn + 1, times_guessed = times_guessed + ? WHERE word = ?'),
    insertGame: db.prepare('INSERT INTO games (room_code, rounds) VALUES (?, ?)'),
    finishGame: db.prepare("UPDATE games SET ended_at = datetime('now'), winner_name = ? WHERE id = ?"),
    insertGamePlayer: db.prepare('INSERT OR REPLACE INTO game_players (game_id, player_name, score, rank) VALUES (?, ?, ?, ?)'),
    upsertPlayer: db.prepare(`
      INSERT INTO players (name, color, games_played, wins, total_score, best_score, correct_guesses, drawings)
      VALUES (?, ?, 1, ?, ?, ?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET
        color = excluded.color,
        games_played = games_played + 1,
        wins = wins + excluded.wins,
        total_score = total_score + excluded.total_score,
        best_score = MAX(best_score, excluded.best_score),
        correct_guesses = correct_guesses + excluded.correct_guesses,
        drawings = drawings + excluded.drawings,
        last_seen = datetime('now')
    `),
    insertDrawing: db.prepare('INSERT INTO drawings (game_id, word, drawer_name, ops, guessed_by, total_guessers) VALUES (?, ?, ?, ?, ?, ?)'),
    leaderboard: db.prepare(`
      SELECT name, color, games_played, wins, total_score, best_score, correct_guesses
      FROM players ORDER BY wins DESC, total_score DESC LIMIT ?
    `),
    recentDrawings: db.prepare(`
      SELECT id, word, drawer_name, ops, guessed_by, total_guessers, created_at
      FROM drawings WHERE guessed_by > 0 ORDER BY id DESC LIMIT ?
    `),
    stats: db.prepare(`
      SELECT (SELECT COUNT(*) FROM games WHERE ended_at IS NOT NULL) AS games,
             (SELECT COUNT(*) FROM drawings) AS drawings,
             (SELECT COUNT(*) FROM players) AS players,
             (SELECT COUNT(*) FROM words) AS words
    `),
  };

  return {
    db,

    /**
     * Drie woordkeuzes voor de tekenaar. `mode`: 'mix' geeft makkelijk/gemiddeld/moeilijk,
     * 'makkelijk' of 'moeilijk' verschuift de verdeling.
     */
    pickWordChoices(exclude = new Set(), mode = 'mix') {
      const plan = mode === 'makkelijk' ? [1, 1, 2] : mode === 'moeilijk' ? [2, 3, 3] : [1, 2, 3];
      const chosen = [];
      for (const difficulty of plan) {
        const candidates = stmt.wordsByDifficulty.all(difficulty, 40);
        const pick = candidates.find((c) => !exclude.has(c.word) && !chosen.some((x) => x.word === c.word));
        if (pick) chosen.push({ word: pick.word, difficulty: pick.difficulty, category: pick.category });
      }
      return chosen;
    },

    startGame(roomCode, rounds) {
      return Number(stmt.insertGame.run(roomCode, rounds).lastInsertRowid);
    },

    saveDrawing({ gameId, word, drawerName, ops, guessedBy, totalGuessers }) {
      let json = JSON.stringify(ops);
      if (json.length > MAX_DRAWING_BYTES) json = '[]';
      stmt.insertDrawing.run(gameId ?? null, word, drawerName, json, guessedBy, totalGuessers);
      stmt.markDrawn.run(guessedBy, word);
    },

    /** standings: [{ name, color, score, correctGuesses, drawings }] gesorteerd op score. */
    finishGame(gameId, standings) {
      db.exec('BEGIN');
      try {
        const winner = standings[0]?.name ?? null;
        stmt.finishGame.run(winner, gameId);
        standings.forEach((p, i) => {
          stmt.insertGamePlayer.run(gameId, p.name, p.score, i + 1);
          stmt.upsertPlayer.run(p.name, p.color, i === 0 ? 1 : 0, p.score, p.score, p.correctGuesses, p.drawings);
        });
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    leaderboard(limit = 10) {
      return stmt.leaderboard.all(limit).map((r) => ({ ...r }));
    },

    recentDrawings(limit = 6) {
      return stmt.recentDrawings.all(limit).map((r) => ({ ...r, ops: JSON.parse(r.ops) }));
    },

    stats() {
      return { ...stmt.stats.get() };
    },

    close() {
      db.close();
    },
  };
}
