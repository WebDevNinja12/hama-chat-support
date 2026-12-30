-- Hama chat schema for Postgres (Vercel Postgres / Neon / Supabase)
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'agent',
  email TEXT,
  sso_provider TEXT,
  sso_sub TEXT,
  online INTEGER DEFAULT 0,
  disabled INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  customer_name TEXT,
  customer_contact TEXT,
  contact_type TEXT,
  status TEXT DEFAULT 'bot',
  agent_id INTEGER REFERENCES users(id),
  agent_name TEXT,
  is_complaint INTEGER DEFAULT 0,
  complaint_preview TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats(id),
  sender_type TEXT NOT NULL,
  sender_name TEXT,
  content TEXT NOT NULL,
  is_internal INTEGER DEFAULT 0,
  source_label TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS knowledge_base (
  id SERIAL PRIMARY KEY,
  category TEXT NOT NULL,
  keywords TEXT NOT NULL,
  question TEXT,
  answer TEXT NOT NULL,
  priority INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS offline_requests (
  id SERIAL PRIMARY KEY,
  chat_id TEXT,
  customer_name TEXT,
  contact TEXT,
  message TEXT,
  notified INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS documents (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'file',
  filename TEXT,
  stored_path TEXT,
  text_content TEXT NOT NULL,
  char_count INTEGER DEFAULT 0,
  word_count INTEGER DEFAULT 0,
  created_by INTEGER,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS document_passages (
  id SERIAL PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  text TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS callbacks (
  id SERIAL PRIMARY KEY,
  chat_id TEXT,
  name TEXT,
  phone TEXT,
  best_time TEXT,
  message TEXT,
  status TEXT DEFAULT 'new',
  handled_by INTEGER,
  handled_by_name TEXT,
  last_messages TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS leads (
  id SERIAL PRIMARY KEY,
  chat_id TEXT,
  name TEXT,
  contact TEXT,
  service TEXT,
  property_type TEXT,
  location TEXT,
  size_info TEXT,
  preferred_date TEXT,
  notes TEXT,
  status TEXT DEFAULT 'new',
  owner_id INTEGER,
  owner_name TEXT,
  agent_notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ratings (
  id SERIAL PRIMARY KEY,
  chat_id TEXT,
  message_id INTEGER,
  score INTEGER NOT NULL,
  comment TEXT,
  kind TEXT DEFAULT 'chat',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS unanswered (
  id SERIAL PRIMARY KEY,
  question TEXT NOT NULL,
  normalized TEXT NOT NULL,
  count INTEGER DEFAULT 1,
  last_asked TIMESTAMPTZ DEFAULT NOW(),
  status TEXT DEFAULT 'open',
  sample_chat_id TEXT
);

CREATE TABLE IF NOT EXISTS canned_replies (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  owner_id INTEGER,
  is_shared INTEGER DEFAULT 1,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sso_oauth_states (
  state TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  exp_ms BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS sso_once_codes (
  code TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  user_json TEXT NOT NULL,
  exp_ms BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chats_status ON chats(status);
CREATE INDEX IF NOT EXISTS idx_chats_created ON chats(created_at);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id);
CREATE INDEX IF NOT EXISTS idx_callbacks_status ON callbacks(status);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
