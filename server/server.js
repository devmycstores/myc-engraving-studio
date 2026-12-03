'use strict';
// MYC STORES – Engraving Portal web server (Render).  node server/server.js
//   /            customer page (?order=1452 pre-fills the order number)
//   /admin       admin panel
//   POST /api/x  server functions (see api.js)
//   /files/…     customer artwork uploads
//   /healthz     health check for Render
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const createApi = require('./api');
const { pgStore, memoryStore } = require('./store');

const ROOT = path.join(__dirname, '..');
const MAX_BODY = 12 * 1024 * 1024;          // 8 MB upload as base64 + room
const SMALL_BODY = 3 * 1024 * 1024;         // every other call

// The page: App.html with the product pictures (Assets.html) put in, built once at start.
function buildPage() {
  const app = fs.readFileSync(path.join(ROOT, 'App.html'), 'utf8');
  const assets = fs.readFileSync(path.join(ROOT, 'Assets.html'), 'utf8');
  const tag = '<!-- ASSETS -->';
  if (app.split(tag).length !== 2) throw new Error('App.html must contain ' + tag + ' once');
  return app.replace(tag, () => '<script>window.MYC_SERVER=true</script>\n' + assets);
}

const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-cache',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self' data: blob: https://fonts.googleapis.com https://fonts.gstatic.com",
    "frame-ancestors 'self'", "base-uri 'none'", "form-action 'self'", "object-src 'none'"
  ].join('; ')
};
const COMMON = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Strict-Transport-Security': 'max-age=31536000'
};

function originOf(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (req.socket.encrypted ? 'https' : 'http');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return /^[A-Za-z0-9.\-:\[\]]+$/.test(host) ? proto + '://' + host : '';
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, code, headers, body) {
  res.writeHead(code, Object.assign({}, COMMON, headers));
  res.end(body);
}
const json = (res, code, obj) => send(res, code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(obj));

function createServer({ store, env = process.env, fetch, log = console } = {}) {
  const { api, UserError, logError } = createApi({ store, env, fetch, log });
  const page = buildPage();
  const statics = {
    '/favicon.png': ['image/png', fs.readFileSync(path.join(ROOT, 'public', 'favicon.png'))]
  };

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    try {
      if (req.method === 'POST' && p.startsWith('/api/')) {
        const fn = p.slice(5);
        if (!Object.prototype.hasOwnProperty.call(api, fn)) return json(res, 404, { error: 'Unknown call.' });
        // JSON only: a plain HTML form on another site cannot send this, so no cross-site posts.
        if (!/^application\/json\b/.test(String(req.headers['content-type'] || ''))) return json(res, 415, { error: 'Send JSON.' });
        let args;
        try {
          args = JSON.parse(await readBody(req, fn === 'uploadArt' ? MAX_BODY : SMALL_BODY) || '[]');
        } catch (e) {
          return json(res, e.code === 413 ? 413 : 400, { error: e.code === 413 ? 'That is too large to send.' : 'Bad request.' });
        }
        if (!Array.isArray(args)) return json(res, 400, { error: 'Bad request.' });
        try {
          const result = await api[fn]({ origin: originOf(req) }, ...args);
          return json(res, 200, { result: result === undefined ? null : result });
        } catch (e) {
          if (e instanceof UserError) return json(res, 400, { error: e.message });
          logError('api ' + fn, e);
          return json(res, 500, { error: 'Something went wrong on our side. Please try again in a moment.' });
        }
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { 'Content-Type': 'text/plain' }, 'Method not allowed');
      if (p === '/' || p === '/index.html' || /^\/admin\/?$/i.test(p)) return send(res, 200, PAGE_HEADERS, page);
      if (p === '/healthz') {
        try { await store.ping(); return send(res, 200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }, 'ok'); }
        catch (e) { logError('healthz', e); return send(res, 503, { 'Content-Type': 'text/plain' }, 'database unavailable'); }
      }
      if (statics[p]) return send(res, 200, { 'Content-Type': statics[p][0], 'Cache-Control': 'public, max-age=86400' }, statics[p][1]);
      const m = /^\/files\/([a-f0-9]{32})\//.exec(p);
      if (m) {
        const f = await store.getFile(m[1]);
        if (!f) return send(res, 404, { 'Content-Type': 'text/plain' }, 'Not found');
        return send(res, 200, {
          'Content-Type': f.mime, 'Cache-Control': 'private, max-age=3600',
          'Content-Disposition': 'inline; filename="' + String(f.name).replace(/[^\w .\-()]/g, '_') + '"'
        }, f.bytes);
      }
      return send(res, 404, { 'Content-Type': 'text/plain' }, 'Not found');
    } catch (e) {
      logError('request ' + p, e);
      if (!res.headersSent) send(res, 500, { 'Content-Type': 'text/plain' }, 'Server error');
    }
  });
}

module.exports = { createServer, buildPage };

if (require.main === module) {
  (async () => {
    const env = process.env;
    let store;
    if (env.DATABASE_URL) store = pgStore(env.DATABASE_URL);
    else if (env.NODE_ENV !== 'production') { store = memoryStore(); console.warn('No DATABASE_URL: keeping orders in memory only (they are lost on restart).'); }
    else { console.error('DATABASE_URL is not set.'); process.exit(1); }
    await store.init();
    if (!env.ADMIN_KEY) console.warn('ADMIN_KEY is not set: the admin panel stays closed until you set it.');
    if (!env.RESEND_API_KEY || !env.MAIL_FROM) console.warn('RESEND_API_KEY / MAIL_FROM not set: no emails will be sent.');
    const server = createServer({ store, env });
    const port = +env.PORT || 3000;
    server.listen(port, '0.0.0.0', () => console.log('Engraving Studio on port ' + port + ' (' + store.kind + ')'));
    const stop = () => server.close(() => store.close().then(() => process.exit(0)));
    process.on('SIGTERM', stop); process.on('SIGINT', stop);
  })().catch(e => { console.error(e); process.exit(1); });
}
