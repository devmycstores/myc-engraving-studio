'use strict';
// Storage. Postgres in production (DATABASE_URL); an in-memory copy for tests and quick local runs.

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  order_no    text PRIMARY KEY,
  name        text NOT NULL DEFAULT '',
  phone       text NOT NULL DEFAULT '',
  email       text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'Draft',
  summary     text NOT NULL DEFAULT '',
  data        jsonb NOT NULL DEFAULT '{}',
  admin_notes text NOT NULL DEFAULT '',
  created     timestamptz NOT NULL DEFAULT now(),
  updated     timestamptz NOT NULL DEFAULT now(),
  submitted   timestamptz
);
CREATE INDEX IF NOT EXISTS sessions_updated ON sessions (updated DESC);
CREATE TABLE IF NOT EXISTS templates (
  id       text PRIMARY KEY,
  name     text NOT NULL,
  tag      text NOT NULL DEFAULT '',
  fields   jsonb NOT NULL DEFAULT '[]',
  products jsonb NOT NULL DEFAULT '[]',
  offered  boolean NOT NULL DEFAULT true,
  img      text NOT NULL,
  created  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS settings (
  key   text PRIMARY KEY,
  value text NOT NULL
);
CREATE TABLE IF NOT EXISTS files (
  id       text PRIMARY KEY,
  name     text NOT NULL,
  mime     text NOT NULL,
  bytes    bytea NOT NULL,
  order_no text,
  created  timestamptz NOT NULL DEFAULT now()
);
`;

const SESSION_COLS = { name: 'name', phone: 'phone', email: 'email', status: 'status', summary: 'summary', data: 'data',
  adminNotes: 'admin_notes', created: 'created', updated: 'updated', submitted: 'submitted' };

function rowToSession(r) {
  return {
    order: r.order_no, name: r.name, phone: r.phone, email: r.email, status: r.status, summary: r.summary,
    data: r.data || {}, adminNotes: r.admin_notes, created: r.created, updated: r.updated, submitted: r.submitted
  };
}
function rowToTemplate(r) {
  return { id: r.id, name: r.name, tag: r.tag, fields: r.fields || [], products: r.products || [], on: r.offered, img: r.img };
}

function pgStore(url) {
  const { Pool } = require('pg');
  // Render's internal address needs no TLS; the external one (…render.com) does.
  const ssl = /\.render\.com|sslmode=require/.test(url) ? { rejectUnauthorized: false } : false;
  const pool = new Pool({ connectionString: url, ssl, max: 5 });
  pool.on('error', e => console.error('db pool:', e.message));
  const q = (sql, params) => pool.query(sql, params);
  return {
    kind: 'postgres',
    async init() { await q(SCHEMA); },
    async close() { await pool.end(); },
    async ping() { await q('SELECT 1'); },
    async getSession(order) {
      const r = await q('SELECT * FROM sessions WHERE order_no = $1', [order]);
      return r.rows[0] ? rowToSession(r.rows[0]) : null;
    },
    async insertSession(s) {
      const r = await q(`INSERT INTO sessions (order_no, name, phone, email, status, summary, data, admin_notes, created, updated, submitted)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (order_no) DO NOTHING`,
        [s.order, s.name, s.phone, s.email, s.status, s.summary, JSON.stringify(s.data), s.adminNotes, s.created, s.updated, s.submitted || null]);
      return r.rowCount === 1;
    },
    async updateSession(order, fields) {
      const keys = Object.keys(fields).filter(k => SESSION_COLS[k]);
      if (!keys.length) return;
      const sets = keys.map((k, i) => SESSION_COLS[k] + ' = $' + (i + 2));
      const vals = keys.map(k => k === 'data' ? JSON.stringify(fields[k]) : fields[k]);
      await q('UPDATE sessions SET ' + sets.join(', ') + ' WHERE order_no = $1', [order, ...vals]);
    },
    async listSessions() {
      const r = await q('SELECT * FROM sessions ORDER BY updated DESC');
      return r.rows.map(rowToSession);
    },
    async deleteSession(order) { await q('DELETE FROM sessions WHERE order_no = $1', [order]); },
    async getSetting(key) {
      const r = await q('SELECT value FROM settings WHERE key = $1', [key]);
      return r.rows[0] ? r.rows[0].value : null;
    },
    async setSetting(key, value) {
      await q('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, String(value)]);
    },
    async listTemplates() {
      const r = await q('SELECT * FROM templates ORDER BY created');
      return r.rows.map(rowToTemplate);
    },
    async saveTemplate(t) {
      await q(`INSERT INTO templates (id, name, tag, fields, products, offered, img) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, tag = EXCLUDED.tag, fields = EXCLUDED.fields,
        products = EXCLUDED.products, offered = EXCLUDED.offered, img = EXCLUDED.img`,
        [t.id, t.name, t.tag, JSON.stringify(t.fields), JSON.stringify(t.products), t.on, t.img]);
    },
    async deleteTemplate(id) { await q('DELETE FROM templates WHERE id = $1', [id]); },
    async putFile(f) {
      await q('INSERT INTO files (id, name, mime, bytes, order_no) VALUES ($1,$2,$3,$4,$5)', [f.id, f.name, f.mime, f.bytes, f.order || null]);
    },
    async getFile(id) {
      const r = await q('SELECT name, mime, bytes FROM files WHERE id = $1', [id]);
      return r.rows[0] || null;
    },
    async deleteFilesFor(order) { await q('DELETE FROM files WHERE order_no = $1', [order]); }
  };
}

function memoryStore() {
  const sessions = new Map(), templates = new Map(), settings = new Map(), files = new Map();
  const copy = o => o && JSON.parse(JSON.stringify(o));
  return {
    kind: 'memory',
    async init() {}, async close() {}, async ping() {},
    async getSession(order) { return copy(sessions.get(order)) || null; },
    async insertSession(s) { if (sessions.has(s.order)) return false; sessions.set(s.order, copy(s)); return true; },
    async updateSession(order, fields) { const s = sessions.get(order); if (s) Object.assign(s, copy(fields)); },
    async listSessions() { return [...sessions.values()].map(copy).sort((a, b) => String(b.updated).localeCompare(String(a.updated))); },
    async deleteSession(order) { sessions.delete(order); },
    async getSetting(key) { return settings.has(key) ? settings.get(key) : null; },
    async setSetting(key, value) { settings.set(key, String(value)); },
    async listTemplates() { return [...templates.values()].map(copy); },
    async saveTemplate(t) { templates.set(t.id, copy(t)); },
    async deleteTemplate(id) { templates.delete(id); },
    async putFile(f) { files.set(f.id, f); },
    async getFile(id) { return files.get(id) || null; },
    async deleteFilesFor(order) { for (const [k, f] of files) if (f.order === order) files.delete(k); },
    _files: files, _settings: settings
  };
}

module.exports = { pgStore, memoryStore };
