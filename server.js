require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { v4: uuidv4 } = require('uuid');

const db = require('./db');
require('./utils/store_extra');
const { socketAuth } = require('./middleware/auth');
const bot = require('./utils/bot');
const privacy = require('./utils/privacy');
const spam = require('./utils/spam');
const alerts = require('./utils/alerts');
const store = require('./utils/store_extra');
const quoteFlow = require('./utils/quote_flow');
const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');
const documentRoutes = require('./routes/documents');
const opsRoutes = require('./routes/ops');
const enterpriseRoutes = require('./routes/enterprise');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;

if (process.env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16)) {
  console.error('FATAL: JWT_SECRET must be set (min 16 chars) in production');
  process.exit(1);
}

function allowedOrigins() {
  return String(process.env.CORS_ORIGINS || process.env.FRONTEND_URL || '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

const corsOptions = {
  origin(origin, cb) {
    if (!origin) return cb(null, true);
    const allowed = allowedOrigins();
    if (!allowed.length) {
      console.warn('[cors] CORS_ORIGINS/FRONTEND_URL empty — rejecting origin', origin);
      return cb(new Error('CORS not configured'));
    }
    if (allowed.includes('*')) {
      return cb(new Error('Wildcard CORS is not allowed'));
    }
    if (allowed.includes(origin)) return cb(null, true);
    return cb(new Error('Origin not allowed'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
};

const io = new Server(server, {
  cors: {
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      const allowed = allowedOrigins();
      if (allowed.length && allowed.includes(origin)) return cb(null, true);
      if (!allowed.length) return cb(null, false);
      return cb(null, false);
    },
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.use(cors(corsOptions));
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/api/', rateLimit({ windowMs: 60 * 1000, max: 120 }));
app.use(express.static(path.join(__dirname, 'public')));

app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/ops', opsRoutes);
app.use('/api/enterprise', enterpriseRoutes);
app.use('/api/admin/enterprise', enterpriseRoutes);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', company: 'Hama Enterprise Ng', time: new Date().toISOString() });
});

app.get('/', (req, res) => {
  const fe = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
  res.json({
    service: 'Hama Enterprise Ng Chat API',
    status: 'ok',
    frontend: fe || null,
    health: '/api/health',
  });
});

server.listen(PORT, () => {
  console.log(`Hama API on port ${PORT}`);
});
