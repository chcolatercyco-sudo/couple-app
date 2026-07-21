import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import { createServer } from 'http';
import pg from 'pg';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import multer from 'multer';
import path from 'path';
import fs from 'fs';

const app = express();
app.use(cors());
app.use(express.json());

// ---------- voice memo uploads ----------
const uploadDir = path.join(process.cwd(), 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });
app.use('/uploads', express.static(uploadDir));

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (req, file, cb) => cb(null, `${crypto.randomUUID()}${path.extname(file.originalname) || '.webm'}`)
  }),
  limits: { fileSize: 15 * 1024 * 1024 } // 15MB cap per voice memo
});

app.post('/api/upload-voice', authMiddleware, upload.single('audio'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'no file' });
  const pair = await getPairForUser(req.user.id);
  if (!pair) return res.status(400).json({ error: 'not paired' });
  const url = `/uploads/${req.file.filename}`;
  const { rows } = await pool.query(
    `INSERT INTO messages (pair_id, sender_id, kind, content) VALUES ($1,$2,'voice',$3) RETURNING *`,
    [pair.id, req.user.id, url]
  );
  broadcast(pair.id, { type: 'chat', message: rows[0] }, null);
  res.json(rows[0]);
});

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';

// ---------- auth helpers ----------
function sign(user) {
  return jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: '30d' });
}

function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.replace('Bearer ', '');
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'unauthorized' });
  }
}

// ---------- auth routes ----------
app.post('/api/signup', async (req, res) => {
  const { email, password, displayName } = req.body;
  if (!email || !password || !displayName) return res.status(400).json({ error: 'missing fields' });
  const hash = await bcrypt.hash(password, 10);
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, display_name) VALUES ($1,$2,$3) RETURNING id, email, display_name`,
      [email, hash, displayName]
    );
    const user = rows[0];
    res.json({ token: sign(user), user });
  } catch (e) {
    res.status(400).json({ error: 'email already in use' });
  }
});

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;
  const { rows } = await pool.query(`SELECT * FROM users WHERE email=$1`, [email]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: 'invalid credentials' });
  }
  res.json({ token: sign(user), user: { id: user.id, email: user.email, display_name: user.display_name } });
});

// ---------- pairing ----------
app.post('/api/pair/create-invite', authMiddleware, async (req, res) => {
  const code = crypto.randomBytes(4).toString('hex');
  const { rows } = await pool.query(
    `INSERT INTO pairs (user_a, invite_code) VALUES ($1, $2) RETURNING id, invite_code`,
    [req.user.id, code]
  );
  res.json(rows[0]);
});

app.post('/api/pair/accept-invite', authMiddleware, async (req, res) => {
  const { code } = req.body;
  const { rows } = await pool.query(`SELECT * FROM pairs WHERE invite_code=$1`, [code]);
  const pair = rows[0];
  if (!pair) return res.status(404).json({ error: 'invalid code' });
  await pool.query(`UPDATE pairs SET user_b=$1 WHERE id=$2`, [req.user.id, pair.id]);
  await pool.query(`INSERT INTO pet (pair_id) VALUES ($1) ON CONFLICT DO NOTHING`, [pair.id]);
  res.json({ paired: true, pairId: pair.id });
});

// helper: find the pair a user belongs to
async function getPairForUser(userId) {
  const { rows } = await pool.query(
    `SELECT * FROM pairs WHERE user_a=$1 OR user_b=$1`, [userId]
  );
  return rows[0] || null;
}

// ---------- pair status (so the app knows to skip straight to chat on reload) ----------
app.get('/api/pair/status', authMiddleware, async (req, res) => {
  const pair = await getPairForUser(req.user.id);
  res.json({ paired: !!pair, pairId: pair?.id || null });
});

// ---------- chat history ----------
app.get('/api/messages', authMiddleware, async (req, res) => {
  const pair = await getPairForUser(req.user.id);
  if (!pair) return res.json([]);
  const { rows } = await pool.query(
    `SELECT * FROM messages WHERE pair_id=$1 ORDER BY created_at ASC LIMIT 200`, [pair.id]
  );
  res.json(rows);
});

// ---------- location toggle ----------
app.post('/api/location', authMiddleware, async (req, res) => {
  const { lat, lng, shared } = req.body;
  await pool.query(
    `INSERT INTO presence (user_id, lat, lng, location_shared, location_updated_at)
     VALUES ($1,$2,$3,$4, now())
     ON CONFLICT (user_id) DO UPDATE SET lat=$2, lng=$3, location_shared=$4, location_updated_at=now()`,
    [req.user.id, lat, lng, shared]
  );
  res.json({ ok: true });
});

app.get('/api/partner-location', authMiddleware, async (req, res) => {
  const pair = await getPairForUser(req.user.id);
  if (!pair) return res.json(null);
  const partnerId = pair.user_a === req.user.id ? pair.user_b : pair.user_a;
  const { rows } = await pool.query(
    `SELECT lat, lng, location_shared, location_updated_at FROM presence WHERE user_id=$1`, [partnerId]
  );
  const row = rows[0];
  if (!row || !row.location_shared) return res.json(null); // respects partner's opt-in toggle
  res.json(row);
});

// ---------- pet ----------
app.get('/api/pet', authMiddleware, async (req, res) => {
  const pair = await getPairForUser(req.user.id);
  if (!pair) return res.json(null);
  const { rows } = await pool.query(`SELECT * FROM pet WHERE pair_id=$1`, [pair.id]);
  res.json(rows[0] || null);
});

app.post('/api/pet/feed', authMiddleware, async (req, res) => {
  const pair = await getPairForUser(req.user.id);
  if (!pair) return res.status(400).json({ error: 'not paired' });
  const col = pair.user_a === req.user.id ? 'last_fed_a' : 'last_fed_b';
  await pool.query(
    `UPDATE pet SET affection = affection + 1, ${col} = now(), updated_at = now() WHERE pair_id=$1`,
    [pair.id]
  );
  const { rows } = await pool.query(`SELECT * FROM pet WHERE pair_id=$1`, [pair.id]);
  res.json(rows[0]);
});

// ---------- websocket: chat + presence, one room per pair ----------
const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const pairRooms = new Map(); // pairId -> Set of ws connections

function broadcast(pairId, payload, exceptWs) {
  const room = pairRooms.get(pairId);
  if (!room) return;
  for (const client of room) {
    if (client !== exceptWs && client.readyState === 1) client.send(JSON.stringify(payload));
  }
}

wss.on('connection', async (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const token = url.searchParams.get('token');
  let user;
  try {
    user = jwt.verify(token, JWT_SECRET);
  } catch {
    ws.close();
    return;
  }

  const pair = await getPairForUser(user.id);
  if (!pair) { ws.close(); return; }

  if (!pairRooms.has(pair.id)) pairRooms.set(pair.id, new Set());
  pairRooms.get(pair.id).add(ws);

  await pool.query(
    `INSERT INTO presence (user_id, is_online, last_seen) VALUES ($1, true, now())
     ON CONFLICT (user_id) DO UPDATE SET is_online = true, last_seen = now()`,
    [user.id]
  );
  broadcast(pair.id, { type: 'presence', userId: user.id, online: true }, ws);

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'chat') {
      const { rows } = await pool.query(
        `INSERT INTO messages (pair_id, sender_id, kind, content) VALUES ($1,$2,$3,$4) RETURNING *`,
        [pair.id, user.id, msg.kind || 'text', msg.content]
      );
      broadcast(pair.id, { type: 'chat', message: rows[0] }, null); // send to both incl. sender for confirmation
    }

    if (msg.type === 'typing') {
      broadcast(pair.id, { type: 'typing', userId: user.id }, ws);
    }

    // WebRTC signaling relay for calls / screen share
    if (msg.type === 'rtc-signal') {
      broadcast(pair.id, { type: 'rtc-signal', from: user.id, data: msg.data }, ws);
    }
  });

  ws.on('close', async () => {
    pairRooms.get(pair.id)?.delete(ws);
    await pool.query(`UPDATE presence SET is_online=false, last_seen=now() WHERE user_id=$1`, [user.id]);
    broadcast(pair.id, { type: 'presence', userId: user.id, online: false }, null);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`couple-app backend listening on :${PORT}`));
