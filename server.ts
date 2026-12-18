import express, { type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';

interface RelayPlayerSync {
  uid: string;
  role: 'arin' | 'mote';
  x: number;
  y: number;
  z: number;
  yaw: number;
  anim: string;
  crouching: boolean;
  lampActive: boolean;
  battery: number;
  health: number;
  online: boolean;
  updatedAtMs: number;
}

interface RelayEnemySync {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  state: string;
  awareness: number;
}

interface RelayRoom {
  roomId: string;
  hostUid: string;
  hostName: string;
  hostRole: 'arin' | 'mote';
  guestUid: string;
  guestName: string;
  guestRole: 'arin' | 'mote';
  status: 'lobby' | 'playing' | 'ended';
  chapterId: number;
  checkpointId: string;
  completedFlags: string[];
  keysCollected: string[];
  recordingsFound: string[];
  podsRescued: number;
  players: Record<'arin' | 'mote', RelayPlayerSync | null>;
  enemies: RelayEnemySync[];
  clients: Set<Response>;
  lastTouchMs: number;
}

const rooms = new Map<string, RelayRoom>();

function generateCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function broadcastRoom(room: RelayRoom): void {
  room.lastTouchMs = Date.now();
  const payload = JSON.stringify({
    roomId: room.roomId,
    hostUid: room.hostUid,
    hostName: room.hostName,
    hostRole: room.hostRole,
    guestUid: room.guestUid,
    guestName: room.guestName,
    guestRole: room.guestRole,
    status: room.status,
    chapterId: room.chapterId,
    checkpointId: room.checkpointId,
    completedFlags: room.completedFlags,
    keysCollected: room.keysCollected,
    recordingsFound: room.recordingsFound,
    podsRescued: room.podsRescued,
    players: room.players,
    enemies: room.enemies,
  });
  for (const res of room.clients) {
    try {
      res.write(`data: ${payload}\n\n`);
    } catch {
      room.clients.delete(res);
    }
  }
}

setInterval(() => {
  const cutoff = Date.now() - 1000 * 60 * 30;
  for (const [id, r] of rooms.entries()) {
    if (r.lastTouchMs < cutoff && r.clients.size === 0) {
      rooms.delete(id);
    }
  }
}, 60_000).unref();

async function startServer(): Promise<void> {
  const app = express();
  const corsOrigin = process.env.CORS_ORIGIN || '*';
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', corsOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  app.post('/api/coop/rooms', (req, res) => {
    const uid = String(req.body?.uid ?? '').trim().slice(0, 64);
    const name = String(req.body?.name ?? 'Operative').trim().slice(0, 48) || 'Operative';
    const hostRole: 'arin' | 'mote' = req.body?.role === 'mote' ? 'mote' : 'arin';
    const chapterId = Math.max(1, Math.min(7, Number(req.body?.chapterId ?? 1) || 1));

    if (!uid) {
      res.status(400).json({ error: 'Missing player UID.' });
      return;
    }

    let roomId = generateCode();
    while (rooms.has(roomId)) roomId = generateCode();

    const guestRole: 'arin' | 'mote' = hostRole === 'arin' ? 'mote' : 'arin';
    const room: RelayRoom = {
      roomId,
      hostUid: uid,
      hostName: name,
      hostRole,
      guestUid: '',
      guestName: '',
      guestRole,
      status: 'lobby',
      chapterId,
      checkpointId: `ch${chapterId}_cp1`,
      completedFlags: [],
      keysCollected: [],
      recordingsFound: [],
      podsRescued: 0,
      players: { arin: null, mote: null },
      enemies: [],
      clients: new Set(),
      lastTouchMs: Date.now(),
    };
    rooms.set(roomId, room);
    res.json({ roomId });
  });

  app.post('/api/coop/rooms/:roomId/join', (req, res) => {
    const code = String(req.params.roomId ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ error: 'Room code not found.' });
      return;
    }
    const uid = String(req.body?.uid ?? '').trim().slice(0, 64);
    const name = String(req.body?.name ?? 'Partner').trim().slice(0, 48) || 'Partner';
    if (!uid) {
      res.status(400).json({ error: 'Missing player UID.' });
      return;
    }
    if (room.hostUid !== uid && room.guestUid && room.guestUid !== uid) {
      res.status(409).json({ error: 'Room already has two players.' });
      return;
    }
    if (room.hostUid !== uid) {
      room.guestUid = uid;
      room.guestName = name;
    }
    broadcastRoom(room);
    res.json({ ok: true, roomId: room.roomId });
  });

  app.post('/api/coop/rooms/:roomId/swap', (req, res) => {
    const code = String(req.params.roomId ?? '').toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (req.body?.uid !== room.hostUid) {
      res.status(403).json({ error: 'Only host can swap roles.' });
      return;
    }
    const prev = room.hostRole;
    room.hostRole = room.guestRole;
    room.guestRole = prev;
    broadcastRoom(room);
    res.json({ ok: true });
  });

  app.post('/api/coop/rooms/:roomId/start', (req, res) => {
    const code = String(req.params.roomId ?? '').toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (req.body?.uid !== room.hostUid) {
      res.status(403).json({ error: 'Only host can launch co-op.' });
      return;
    }
    room.status = 'playing';
    room.chapterId = Math.max(1, Math.min(7, Number(req.body?.chapterId ?? room.chapterId) || 1));
    broadcastRoom(room);
    res.json({ ok: true });
  });

  app.post('/api/coop/rooms/:roomId/sync', (req, res) => {
    const code = String(req.params.roomId ?? '').toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    const uid = String(req.body?.uid ?? '');
    if (uid !== room.hostUid && uid !== room.guestUid) {
      res.status(403).json({ error: 'Not a room member.' });
      return;
    }

    if (req.body?.player) {
      const p = req.body.player as RelayPlayerSync;
      if (p.role === 'arin' || p.role === 'mote') {
        room.players[p.role] = {
          uid,
          role: p.role,
          x: Number(p.x) || 0,
          y: Number(p.y) || 0,
          z: Number(p.z) || 0,
          yaw: Number(p.yaw) || 0,
          anim: String(p.anim ?? 'idle').slice(0, 24),
          crouching: Boolean(p.crouching),
          lampActive: Boolean(p.lampActive),
          battery: Math.max(0, Math.min(100, Number(p.battery) || 0)),
          health: Math.max(0, Math.min(100, Number(p.health) || 100)),
          online: Boolean(p.online),
          updatedAtMs: Date.now(),
        };
      }
    }

    if (Array.isArray(req.body?.addFlags)) {
      for (const f of req.body.addFlags) {
        const s = String(f).slice(0, 48);
        if (s && !room.completedFlags.includes(s) && room.completedFlags.length < 40) {
          room.completedFlags.push(s);
        }
      }
    }
    if (Array.isArray(req.body?.addRecordings)) {
      for (const r of req.body.addRecordings) {
        const s = String(r).slice(0, 24);
        if (s && !room.recordingsFound.includes(s) && room.recordingsFound.length < 20) {
          room.recordingsFound.push(s);
        }
      }
    }

    if (uid === room.hostUid) {
      if (typeof req.body?.chapterId === 'number') {
        room.chapterId = Math.max(1, Math.min(7, req.body.chapterId));
      }
      if (typeof req.body?.checkpointId === 'string') {
        room.checkpointId = req.body.checkpointId.slice(0, 32);
      }
      if (Array.isArray(req.body?.keysCollected)) {
        room.keysCollected = req.body.keysCollected.slice(0, 10).map((k: unknown) => String(k));
      }
      if (typeof req.body?.podsRescued === 'number') {
        room.podsRescued = Math.max(0, Math.min(20, req.body.podsRescued));
      }
      if (Array.isArray(req.body?.enemies)) {
        room.enemies = req.body.enemies.slice(0, 12);
      }
      if (req.body?.status === 'ended') {
        room.status = 'ended';
      }
    }

    broadcastRoom(room);
    res.json({ ok: true });
  });

  app.post('/api/coop/rooms/:roomId/leave', (req, res) => {
    const code = String(req.params.roomId ?? '').toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      res.json({ ok: true });
      return;
    }
    const uid = String(req.body?.uid ?? '');
    if (uid === room.guestUid) {
      room.guestUid = '';
      room.guestName = '';
      room.players[room.guestRole] = null;
      broadcastRoom(room);
    } else if (uid === room.hostUid) {
      room.status = 'ended';
      broadcastRoom(room);
      rooms.delete(code);
    }
    res.json({ ok: true });
  });

  app.get('/api/coop/rooms/:roomId/events', (req, res) => {
    const code = String(req.params.roomId ?? '').toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      res.status(404).end();
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    room.clients.add(res);
    const snapshot = JSON.stringify({
      roomId: room.roomId,
      hostUid: room.hostUid,
      hostName: room.hostName,
      hostRole: room.hostRole,
      guestUid: room.guestUid,
      guestName: room.guestName,
      guestRole: room.guestRole,
      status: room.status,
      chapterId: room.chapterId,
      checkpointId: room.checkpointId,
      completedFlags: room.completedFlags,
      keysCollected: room.keysCollected,
      recordingsFound: room.recordingsFound,
      podsRescued: room.podsRescued,
      players: room.players,
      enemies: room.enemies,
    });
    res.write(`data: ${snapshot}\n\n`);

    req.on('close', () => {
      room.clients.delete(res);
    });
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`THE LAST SIGNAL server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
