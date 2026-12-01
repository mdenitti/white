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
  const rooms = new Map();
  const app = express();
  const server = createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 1e5 });

  app.disable('x-powered-by');
  app.use(express.static(join(root, 'public'), { extensions: ['html'] }));
  app.use('/vendor/three', express.static(join(root, 'node_modules', 'three', 'build')));
  app.use('/vendor/three/addons', express.static(join(root, 'node_modules', 'three', 'examples', 'jsm')));

  app.get('/healthz', (req, res) => res.json({ ok: true, rooms: rooms.size, uptime: Math.round(process.uptime()) }));
  app.get('/api/leaderboard', (req, res) => res.json(repo.leaderboard(10)));
  app.get('/api/stats', (req, res) => res.json({ ...repo.stats(), liveRooms: rooms.size }));
  app.get('/api/drawings/recent', (req, res) => res.json(repo.recentDrawings(6)));
  app.get('/api/rooms/:code', (req, res) => {
    const room = rooms.get(String(req.params.code).toUpperCase());
    if (!room) return res.status(404).json({ exists: false });
    res.json({ exists: true, phase: room.phase, players: room.players.size });
  });
  // Deelbare link: /K/ABCD laadt gewoon de app; de client leest de code uit de URL.
  app.get('/k/:code', (req, res) => res.sendFile(join(root, 'public', 'index.html')));

  const createRoom = () => {
    const code = makeRoomCode((c) => rooms.has(c));
    const room = new Room({ code, io, repo, timing, onEmpty: (c) => rooms.delete(c) });
    rooms.set(code, room);
    return room;
  };

  const ack = (cb) => (typeof cb === 'function' ? cb : () => {});

  io.on('connection', (socket) => {
    const current = () => {
      const room = rooms.get(socket.data.roomCode);
      return room && socket.data.playerId ? { room, pid: socket.data.playerId } : null;
    };

    const leaveCurrent = (explicit) => {
      const c = current();
      if (!c) return;
      socket.leave(c.room.code);
      c.room.leave(c.pid, { explicit });
      socket.data.roomCode = null;
      socket.data.playerId = null;
    };

    socket.on('room:create', (data = {}, cb) => {
      leaveCurrent(true);
      const room = createRoom();
      ack(cb)(room.join(socket, data));
    });

    socket.on('room:join', (data = {}, cb) => {
      const code = String(data.code ?? '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) return ack(cb)({ ok: false, error: `Kamer ${code || '?'} bestaat niet (meer).` });
      if (socket.data.roomCode && socket.data.roomCode !== code) leaveCurrent(true);
      ack(cb)(room.join(socket, data));
    });

    socket.on('room:leave', () => leaveCurrent(true));
    socket.on('room:settings', (s) => current()?.room.updateSettings(current().pid, s));
    socket.on('game:start', (_, cb) => {
      const c = current();
      ack(cb)(c ? c.room.start(c.pid) : { ok: false, error: 'Je zit niet in een kamer.' });
    });
    socket.on('game:restart', () => current()?.room.restart(current().pid));
    socket.on('word:pick', (index) => current()?.room.pickWord(current().pid, index));
    socket.on('chat', (text) => current()?.room.handleChat(current().pid, text));
    socket.on('react', (emoji) => current()?.room.react(current().pid, emoji));

    socket.on('draw:op', (op) => {
      const c = current();
      if (!c) return;
      const clean = c.room.applyDrawOp(c.pid, op);
      if (clean) socket.to(c.room.code).emit('draw:op', clean);
    });

    socket.on('draw:cursor', (pos) => {
      const c = current();
      if (!c || c.room.drawerId !== c.pid || c.room.phase !== 'drawing') return;
      const x = Number(pos?.x), y = Number(pos?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      socket.to(c.room.code).volatile.emit('draw:cursor', { x, y, down: !!pos.down });
    });

    socket.on('disconnect', () => {
      const c = current();
      if (c) c.room.leave(c.pid);
    });
  });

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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  const instance = createApp({ dbFile: process.env.DB_FILE });
  instance.listen(port).then((p) => {
    console.log(`\n  ✏️  Krabbel draait op http://localhost:${p}\n`);
  });

  // Render/Fly/Docker sturen SIGTERM bij een deploy of herstart: ruim netjes op
  // zodat SQLite niet met een halfgeschreven WAL-bestand achterblijft.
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
}
