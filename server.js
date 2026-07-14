require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const cors = require('cors');
const multer = require('multer');
const session = require('express-session');
const { v4: uuidv4 } = require('uuid');
const { Server } = require('socket.io');

const db = require('./db');
const { createBot } = require('./bot');

const PORT = process.env.PORT || 3000;
const ADMIN_PIN = process.env.ADMIN_PIN || '786110';
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev_secret_change_me';

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(
  session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 24 * 60 * 60 * 1000 },
  })
);

const upload = multer({ dest: 'uploads/' });

const bot = createBot(io);

// ---------- Auth middleware ----------
function requireUser(req, res, next) {
  if (req.session && req.session.userKey) return next();
  return res.status(401).json({ error: 'Not authenticated' });
}

function requireAdmin(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  return res.status(401).json({ error: 'Admin authentication required' });
}

// ---------- Public pages ----------
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public/index.html')));
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public/login.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public/admin.html')));
app.get('/dashboard', (req, res) => res.sendFile(path.join(__dirname, 'public/dashboard.html')));

// ---------- WhatsApp connection ----------
app.post('/api/connect', async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ error: 'Phone number required' });

    const code = await bot.requestPairingCode(phone);

    const users = db.users.all();
    users[phone] = {
      phone,
      pairCode: code,
      connected: false,
      added: users[phone]?.added || new Date().toISOString(),
      lastActive: new Date().toISOString(),
    };
    db.users.save(users);

    res.json({ success: true, pairCode: code });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/verify', (req, res) => {
  const status = bot.getStatus();
  res.json({ connected: status.connected });
});

app.get('/api/status', (req, res) => {
  const status = bot.getStatus();
  res.json({ connected: status.connected });
});

// ---------- Messaging ----------
app.post('/api/send', requireUser, async (req, res) => {
  try {
    const { number, message } = req.body;
    if (!number || !message) return res.status(400).json({ error: 'number and message required' });
    await bot.sendMessage(number, message);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/send-media', requireUser, upload.single('file'), async (req, res) => {
  try {
    const { number, caption } = req.body;
    if (!number || !req.file) return res.status(400).json({ error: 'number and file required' });
    await bot.sendMedia(number, req.file.path, caption || '');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/messages', requireUser, (req, res) => {
  res.json(db.messages.all());
});

// ---------- User login (access key) ----------
app.post('/api/login', (req, res) => {
  const { key } = req.body;
  const keys = db.keys.all();
  const record = keys[key];

  if (!record || !record.active) {
    return res.status(401).json({ error: 'Invalid or inactive access key' });
  }
  if (new Date(record.expiry) < new Date()) {
    return res.status(401).json({ error: 'Access key has expired' });
  }

  req.session.userKey = key;
  res.json({ success: true });
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => res.json({ success: true }));
});

// ---------- Admin ----------
app.post('/api/admin/login', (req, res) => {
  const { pin } = req.body;
  if (pin !== ADMIN_PIN) {
    return res.status(401).json({ error: 'Incorrect PIN' });
  }
  req.session.isAdmin = true;
  res.json({ success: true });
});

app.post('/api/admin/generate-key', requireAdmin, (req, res) => {
  const days = parseInt(req.body.days, 10) || 1;
  const key = uuidv4().replace(/-/g, '').slice(0, 16);
  const now = new Date();
  const expiry = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

  const keys = db.keys.all();
  keys[key] = {
    created: now.toISOString(),
    expiry: expiry.toISOString(),
    days,
    active: true,
  };
  db.keys.save(keys);

  res.json({ success: true, key, expiry: expiry.toISOString() });
});

app.post('/api/admin/delete-key/:key', requireAdmin, (req, res) => {
  const keys = db.keys.all();
  if (!keys[req.params.key]) return res.status(404).json({ error: 'Key not found' });
  delete keys[req.params.key];
  db.keys.save(keys);
  res.json({ success: true });
});

app.get('/api/admin/keys', requireAdmin, (req, res) => {
  res.json(db.keys.all());
});

app.get('/api/admin/users', requireAdmin, (req, res) => {
  res.json(db.users.all());
});

app.post('/api/admin/remove-user/:phone', requireAdmin, (req, res) => {
  const users = db.users.all();
  const phone = decodeURIComponent(req.params.phone);
  if (!users[phone]) return res.status(404).json({ error: 'User not found' });
  delete users[phone];
  db.users.save(users);
  res.json({ success: true });
});

// ---------- Socket.io ----------
io.on('connection', (socket) => {
  socket.emit('status', bot.getStatus());
});

server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
