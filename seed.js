/**
 * Seed script for Hama Enterprise Ng Chat Support
 * Creates admin account (only if ADMIN_PASSWORD is set, min 10 chars) and sample Q&A.
 * Run: npm run seed
 *
 * Never uses a hardcoded production default password.
 */
const bcrypt = require('bcryptjs');
const db = require('./db');

console.log('Seeding database for Hama Enterprise Ng...\n');

const adminPassword = process.env.ADMIN_PASSWORD;
if (!adminPassword || String(adminPassword).length < 10) {
  console.log(
    '⚠️  Skipping admin user: set ADMIN_PASSWORD (min 10 characters) to create or reset admin.'
  );
  console.log('   Example: ADMIN_PASSWORD="your-long-secret" npm run seed\n');
} else {
  const hash = bcrypt.hashSync(adminPassword, 12);
  const username = (process.env.ADMIN_USERNAME || 'admin').trim();
  const existingAdmin = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (!existingAdmin) {
    try {
      db.prepare(
        'INSERT INTO users (username, password_hash, name, role, disabled) VALUES (?, ?, ?, ?, 0)'
      ).run(username, hash, 'System Admin', 'admin');
    } catch (_) {
      db.prepare(
        'INSERT INTO users (username, password_hash, name, role) VALUES (?, ?, ?, ?)'
      ).run(username, hash, 'System Admin', 'admin');
    }
    console.log('✅ Admin user created');
    console.log('   Username:', username);
    console.log('   Password: (from ADMIN_PASSWORD env — not printed)\n');
  } else if (process.env.FORCE_ADMIN_PASSWORD === '1') {
    db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(hash, username);
    console.log('✅ Admin password reset from ADMIN_PASSWORD\n');
  } else {
    console.log('ℹ️  Admin already exists (set FORCE_ADMIN_PASSWORD=1 to apply ADMIN_PASSWORD)\n');
  }
}

const kbEntries = [
  {
    category: 'services',
    keywords: 'services,painting,what do you do,offer,paint,interior,exterior,design',
    question: 'What services do you offer?',
    answer:
      'Hama Enterprise Ng (RC 8827959) offers professional painting, interior design, and exterior design services for residential, commercial, and industrial clients across Nigeria.',
    priority: 10,
  },
  {
    category: 'services',
    keywords: 'painting,paint,house paint,wall,ceiling',
    question: 'Do you do painting?',
    answer:
      'Yes! We specialize in high-quality interior and exterior painting for homes, offices, factories and commercial buildings.',
    priority: 9,
  },
  {
    category: 'areas',
    keywords: 'location,area,serve,where,city,lagos,abuja,port harcourt,nigeria',
    question: 'Which areas do you serve?',
    answer:
      'We primarily serve Lagos, Abuja, Port Harcourt and surrounding areas. Contact us for projects outside these locations.',
    priority: 10,
  },
  {
    category: 'quote',
    keywords: 'quote,price,cost,estimate,how much,pricing,quotation',
    question: 'How can I get a quote?',
    answer:
      'To request a free quote, please share: 1) Type of project, 2) Approximate size, 3) Location, 4) Preferred contact. An agent will follow up shortly. We do not quote prices in chat.',
    priority: 10,
  },
  {
    category: 'hours',
    keywords: 'hours,working hours,open,time,when,schedule',
    question: 'What are your working hours?',
    answer: 'We are available Monday to Saturday, 8:00 AM – 6:00 PM WAT.',
    priority: 8,
  },
];

const insertKb = db.prepare(
  `INSERT INTO knowledge_base (category, keywords, question, answer, priority) VALUES (?, ?, ?, ?, ?)`
);
const existingKb = db.prepare('SELECT COUNT(*) as c FROM knowledge_base').get();
if (existingKb.c === 0) {
  for (const entry of kbEntries) {
    insertKb.run(entry.category, entry.keywords, entry.question, entry.answer, entry.priority);
  }
  console.log(`✅ Inserted ${kbEntries.length} knowledge base entries\n`);
} else {
  console.log(`ℹ️  Knowledge base already has ${existingKb.c} entries\n`);
}

console.log('Seed complete!');
