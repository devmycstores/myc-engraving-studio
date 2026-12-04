'use strict';
/**
 * MYC STORES – Engraving Portal: the server functions the page calls (POST /api/<name>).
 *
 * Settings (Render → Environment):
 *   DATABASE_URL         Postgres connection (filled in by the Render blueprint)
 *   ADMIN_KEY            first admin code (can be changed later in Admin → Settings)
 *   RESEND_API_KEY       Resend key for emails (optional; no emails without it)
 *   MAIL_FROM            sender, e.g. "MYC STORES <engravings@mycstores.com>" (domain verified in Resend)
 *   PUBLIC_URL           optional, your address, e.g. https://engrave.mycstores.com (used in email links)
 *   SHOPIFY_STORE        optional, e.g. mycstores.myshopify.com  } turn on order checking against Shopify:
 *   SHOPIFY_CLIENT_ID    Dev Dashboard app (dev.shopify.com) with   } the server swaps the ID + secret for a
 *   SHOPIFY_CLIENT_SECRET  read_orders, installed on the store    } 24-hour token and renews it itself
 *   SHOPIFY_TOKEN        or instead: an older admin-made app's shpat_… token
 *   SHOPIFY_API_VERSION  optional, default below
 */
const crypto = require('node:crypto');

const STATUSES = ['Draft', 'Submitted', 'Changes requested', 'Approved', 'Engraving', 'Ready', 'Completed'];
const LOCKED = ['Approved', 'Engraving', 'Ready', 'Completed'];
const SHOP_NAME = 'MYC STORES';
const DEFAULT_NOTIFY = 'engravings@mycstores.com';
const SHOPIFY_API_VERSION = '2026-10';

// Limits
const MAX_ITEMS = 10;
const MAX_DATA = 2 * 1024 * 1024;        // one order's saved design (JSON)
const MAX_UPLOAD = 8 * 1024 * 1024;
const CUSTOMER_TRIES = 6;                // wrong phone numbers per order …
const CUSTOMER_LOCK_S = 30 * 60;         // … before that order is locked for 30 minutes
const ADMIN_TRIES = 10;                  // wrong admin codes …
const ADMIN_LOCK_S = 15 * 60;            // … before admin sign-in pauses for 15 minutes
const NEW_ORDERS_PER_HOUR = 120;         // stops someone flooding the database with fake orders
const UPLOADS_PER_ORDER_HOUR = 20;

// What a customer may type for engraving: Latin letters (with accents), digits, spaces, common punctuation.
const ENGRAVABLE = /^[A-Za-z0-9À-ɏ\s.,'’&\-!?#\/()":+@♥]*$/;
const ITEM_TEXT = { initials: 6, line1: 40, notes: 500 };
const PRODUCTS = ['passport', 'toiletry'];

// Errors with a message meant for the customer / admin. Anything else is logged and shown as a generic error.
class UserError extends Error {}
const fail = msg => { throw new UserError(msg); };

/* ================= helpers ================= */
const normOrder = o => String(o || '').replace(/[#\s]/g, '').toUpperCase().replace(/[^A-Z0-9\-]/g, '').slice(0, 20);
const digits = p => String(p || '').replace(/\D/g, '');
// 868 555 0123 / 555 0123 / 1-868-555-0123 -> +18685550123
function fmtPhone(p) {
  let d = digits(p);
  if (d.length === 7) d = '1868' + d;
  else if (d.length === 10 && d.startsWith('868')) d = '1' + d;
  return d.length >= 10 ? '+' + d : String(p || '').trim().slice(0, 30);
}
// Phones match on the local number (last 7 digits).
function phoneMatch(stored, given) {
  const a = digits(stored), b = digits(given);
  if (b.length < 7 || !a) return false;
  const n = Math.min(7, a.length);
  return a.slice(-n) === b.slice(-n);
}
const str = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
const validEmail = e => /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[A-Za-z]{2,}$/.test(String(e || ''));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const iso = d => { try { return d ? new Date(d).toISOString() : ''; } catch (e) { return ''; } };
const safeName = n => str(n, 100).replace(/[\\\/:*?"<>|\u0000-\u001F]/g, '-') || 'file';
function publicUrl(env) {
  const pub = String(env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\/[^\s"'<>\/]+$/.test(pub) ? pub : '';
}

/* ---------- attempt counters (memory; the portal runs as one server) ---------- */
function counters() {
  const m = new Map();
  const live = k => { const e = m.get(k); if (e && e.exp < Date.now()) { m.delete(k); return null; } return e; };
  return {
    count: k => (live(k) || { n: 0 }).n,
    bump: (k, ttl) => { const e = live(k); const n = (e ? e.n : 0) + 1; m.set(k, { n, exp: e ? e.exp : Date.now() + ttl * 1000 }); return n; },
    clear: k => m.delete(k)
  };
}
// One change at a time per order (and for templates), so two saves cannot overwrite each other.
function mutex() {
  const tails = new Map();
  return (key, fn) => {
    const prev = tails.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => {});
    tails.set(key, tail);
    tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
    return run;
  };
}

/* ---------- admin code (stored hashed once changed in the admin panel) ---------- */
function hashKey(key) {
  const salt = crypto.randomBytes(16);
  return 'scrypt:' + salt.toString('hex') + ':' + crypto.scryptSync(String(key), salt, 32).toString('hex');
}
function keyMatches(given, stored) {
  if (/^scrypt:/.test(stored)) {
    const [, salt, hash] = stored.split(':');
    const h = crypto.scryptSync(String(given), Buffer.from(salt, 'hex'), 32);
    return crypto.timingSafeEqual(h, Buffer.from(hash, 'hex'));
  }
  const a = Buffer.from(String(given)), b = Buffer.from(String(stored));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ---------- sessions ---------- */
function toPublic(s, withAdmin) {
  const data = s.data || {};
  const o = {
    order: s.order, name: s.name || '', phone: s.phone || '', email: s.email || '', status: s.status || 'Draft',
    items: data.items || [], notes: data.notes || '', adminNotes: s.adminNotes || '',
    created: iso(s.created), updated: iso(s.updated), submitted: iso(s.submitted)
  };
  if (withAdmin) { o.history = data.history || []; o.shopify = data.shopify || null; }
  // Customers only see admin notes when we ask them for changes
  if (!withAdmin && o.status !== 'Changes requested') o.adminNotes = '';
  return o;
}
function summary(items) {
  return (items || []).map((it, i) => (i + 1) + ') ' + [it.productName, it.colour, it.templateName, it.positionName,
    it.text != null ? it.text : [it.line1, it.initials].filter(String).join(' / ')].filter(String).join(' · ')).join('\n');
}
function addHistory(data, what, by) {
  data.history = (data.history || []).concat([{ at: new Date().toISOString(), what: str(what, 200), by: by || 'customer' }]).slice(-50);
}
function checkSize(data) {
  if (JSON.stringify(data).length > MAX_DATA) fail('This design is too large to save. Please shorten the notes or remove an item.');
  return data;
}

module.exports = function createApi({ store, env = process.env, fetch = globalThis.fetch, log = console } = {}) {
  const cnt = counters();
  const lock = mutex();
  const logError = (where, e) => { try { log.error(where + ': ' + (e && e.stack || e)); } catch (_) {} };

  // Where links point: PUBLIC_URL, else the address the request came in on.
  const base = ctx => publicUrl(env) || (ctx && ctx.origin) || '';
  const fileUrlRe = ctx => new RegExp('^' + base(ctx).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/files/[a-f0-9]{32}/');

  function cleanItem(it, ctx) {
    it = it || {};
    const art = it.art && typeof it.art === 'object' ? { name: str(it.art.name, 120), url: str(it.art.url, 400) } : null;
    if (art && !fileUrlRe(ctx).test(art.url)) art.url = '';
    const o = {
      id: str(it.id, 20), product: PRODUCTS.includes(it.product) ? it.product : 'passport',
      colour: str(it.colour, 30), kind: it.kind === 'complex' ? 'complex' : 'simple',
      template: str(it.template, 40), position: str(it.position, 30),
      initials: str(it.initials, ITEM_TEXT.initials).toUpperCase(), line1: str(it.line1, ITEM_TEXT.line1),
      notes: str(it.notes, ITEM_TEXT.notes), art,
      artPreview: /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/.test(it.artPreview || '') && it.artPreview.length < 30000 ? it.artPreview : '',
      productName: str(it.productName, 60), templateName: str(it.templateName, 60), positionName: str(it.positionName, 60),
      kindName: str(it.kindName, 60), text: str(it.text, 120)
    };
    for (const f of ['initials', 'line1']) {
      if (!ENGRAVABLE.test(o[f])) fail('"' + o[f] + '" has characters we cannot engrave. Please use letters, numbers and simple punctuation (no emoji).');
    }
    return o;
  }

  async function settings() {
    try { return JSON.parse(await store.getSetting('SETTINGS') || '{}') || {}; } catch (e) { return {}; }
  }
  async function prefs() {
    let p = {};
    try { p = JSON.parse(await store.getSetting('PREFS') || '{}') || {}; } catch (e) {}
    return { notifyEmail: p.notifyEmail != null ? p.notifyEmail : DEFAULT_NOTIFY, emailCustomers: p.emailCustomers !== false };
  }

  async function checkAdmin(key) {
    const stored = (await store.getSetting('ADMIN_KEY_HASH')) || env.ADMIN_KEY;
    if (!stored) fail('Set ADMIN_KEY in Render → Environment first.');
    if (cnt.count('admin-tries') >= ADMIN_TRIES) fail('Too many wrong codes. Admin sign-in is paused for 15 minutes.');
    if (!key || !keyMatches(key, stored)) {
      cnt.bump('admin-tries', ADMIN_LOCK_S);
      fail('Wrong admin passcode.');
    }
  }

  /* ================= email (Resend) ================= */
  const mailReady = () => !!(env.RESEND_API_KEY && env.MAIL_FROM);
  async function send(to, subject, html, replyTo) {
    if (!mailReady()) return false;
    try {
      const body = { from: env.MAIL_FROM, to: String(to).split(',').filter(String), subject, html };
      if (replyTo) body.reply_to = replyTo;
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
      });
      if (!r.ok) { logError('mail', 'Resend HTTP ' + r.status + ' ' + (await r.text()).slice(0, 300)); return false; }
      return true;
    } catch (e) { logError('mail', e); return false; }
  }
  const itemsHtml = s => '<table cellpadding="6" style="border-collapse:collapse;font:14px Arial,sans-serif">' +
    (s.items || []).map((it, i) => '<tr><td valign="top"><b>Item ' + (i + 1) + '</b></td><td>' +
      esc([it.productName, it.colour].filter(String).join(' · ')) + '<br>' +
      esc([it.templateName, it.positionName].filter(String).join(' · ')) + '<br>' +
      '<b>' + esc(it.text || '') + '</b>' + (it.notes ? '<br><i>' + esc(it.notes) + '</i>' : '') + '</td></tr>').join('') + '</table>';
  const link = (ctx, order, admin) => { const u = base(ctx); return u ? u + (admin ? '/admin' : '/?order=' + encodeURIComponent(order)) : ''; };

  async function notifySubmitted(s, ctx) {
    const p = await prefs();
    const jobs = [];
    if (p.notifyEmail) {
      jobs.push(send(p.notifyEmail, 'New engraving design · Order #' + s.order + (s.name ? ' · ' + s.name : ''),
        '<div style="font:14px Arial,sans-serif"><p><b>' + esc(s.name || 'A customer') + '</b> submitted the engraving design for order <b>#' + esc(s.order) + '</b>.</p>' +
        '<p>Phone: ' + esc(s.phone) + (s.email ? '<br>Email: ' + esc(s.email) : '') + '</p>' + itemsHtml(s) +
        (s.notes ? '<p>Notes: ' + esc(s.notes) + '</p>' : '') +
        (link(ctx, s.order, true) ? '<p><a href="' + esc(link(ctx, s.order, true)) + '">Open the admin panel</a></p>' : '') + '</div>',
        validEmail(s.email) ? s.email : ''));
    }
    if (p.emailCustomers && validEmail(s.email)) {
      jobs.push(send(s.email, 'We received your engraving design · Order #' + s.order,
        '<div style="font:14px Arial,sans-serif"><p>Hi ' + esc(s.name || '') + ',</p>' +
        '<p>Thank you! We received the engraving design for your MYC STORES order <b>#' + esc(s.order) + '</b>. We will check it and confirm before we start engraving.</p>' +
        itemsHtml(s) +
        (link(ctx, s.order) ? '<p>You can still change your design until we approve it: <a href="' + esc(link(ctx, s.order)) + '">open your design</a>.</p>' : '') +
        '<p>Questions? WhatsApp us at +1 (868) 266-9037 or reply to this email.</p><p>MYC STORES</p></div>',
        p.notifyEmail ? String(p.notifyEmail).split(',')[0] : DEFAULT_NOTIFY));
    }
    await Promise.all(jobs);
  }
  const STATUS_MAIL = {
    'Changes requested': ['Please update your engraving design', 'We need a small change to your engraving design before we can start.'],
    'Approved': ['Your engraving design is approved', 'Your engraving design is approved and will go to the laser soon.'],
    'Ready': ['Your engraved item is ready', 'Your engraved item is ready. We will be in touch about delivery or pickup.'],
    'Completed': ['Thank you for your order', 'Your engraving order is complete. Thank you for shopping with MYC STORES!']
  };
  async function notifyStatus(s, ctx) {
    const p = await prefs(), m = STATUS_MAIL[s.status];
    if (!m || !p.emailCustomers || !validEmail(s.email)) return false;
    return send(s.email, m[0] + ' · Order #' + s.order,
      '<div style="font:14px Arial,sans-serif"><p>Hi ' + esc(s.name || '') + ',</p><p>' + m[1] + '</p>' +
      (s.status === 'Changes requested' && s.adminNotes ? '<p style="background:#fff7ed;padding:10px;border-radius:6px"><b>Our note:</b> ' + esc(s.adminNotes) + '</p>' : '') +
      (s.status === 'Changes requested' && link(ctx, s.order) ? '<p><a href="' + esc(link(ctx, s.order)) + '">Update your design</a> (sign in with the phone number on your order).</p>' : '') +
      itemsHtml(s) + '<p>Questions? WhatsApp us at +1 (868) 266-9037.</p><p>MYC STORES</p></div>',
      p.notifyEmail ? String(p.notifyEmail).split(',')[0] : DEFAULT_NOTIFY);
  }

  /* ================= Shopify (optional) ================= */
  // null when Shopify is not set up, {found:false} when the order does not exist,
  // or {found:true, name, phones[], email, customer, cancelled, created, lines[]}.
  const shopDomain = () => {
    const d = String(env.SHOPIFY_STORE || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
    return !d ? '' : d.includes('.') ? d : d + '.myshopify.com';
  };
  const shopifyReady = () => !!(shopDomain() && (env.SHOPIFY_TOKEN || (env.SHOPIFY_CLIENT_ID && env.SHOPIFY_CLIENT_SECRET)));
  // Dev Dashboard apps: client credentials grant → token valid 24 h; kept and renewed 5 minutes early.
  let shopTok = null, shopTokP = null;
  async function shopifyToken(fresh) {
    if (env.SHOPIFY_TOKEN) return env.SHOPIFY_TOKEN;
    if (!fresh && shopTok && shopTok.until > Date.now()) return shopTok.value;
    if (!shopTokP) shopTokP = (async () => {
      const res = await fetch('https://' + shopDomain() + '/admin/oauth/access_token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env.SHOPIFY_CLIENT_ID, client_secret: env.SHOPIFY_CLIENT_SECRET }).toString(),
        signal: AbortSignal.timeout(10000)
      });
      let j = {}; try { j = await res.json(); } catch (e) { /* not JSON */ }
      if (res.status !== 200 || !j.access_token) throw new Error('Shopify token HTTP ' + res.status + (j.error ? ' ' + String(j.error).slice(0, 80) : ''));
      shopTok = { value: j.access_token, until: Date.now() + Math.max(60, (+j.expires_in || 86399) - 300) * 1000 };
      return shopTok.value;
    })().finally(() => { shopTokP = null; });
    return shopTokP;
  }

  async function shopifyOrder(order) {
    const store_ = shopDomain();
    if (!shopifyReady()) return null;
    const ver = env.SHOPIFY_API_VERSION || SHOPIFY_API_VERSION;
    const query = 'query($q:String!){orders(first:5,query:$q){nodes{name createdAt cancelledAt email phone ' +
      'customer{firstName lastName defaultPhoneNumber{phoneNumber} defaultEmailAddress{emailAddress}} ' +
      'shippingAddress{phone name} billingAddress{phone} lineItems(first:30){nodes{title variantTitle quantity}}}}}';
    const ask = async token => fetch('https://' + store_ + '/admin/api/' + ver + '/graphql.json', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables: { q: 'name:' + order } }), signal: AbortSignal.timeout(10000)
    });
    let res = await ask(await shopifyToken(false));
    if (res.status === 401 && !env.SHOPIFY_TOKEN) res = await ask(await shopifyToken(true));   // token ended early
    if (res.status !== 200) throw new Error('Shopify HTTP ' + res.status);
    const j = await res.json();
    if (j.errors) throw new Error('Shopify: ' + JSON.stringify(j.errors).slice(0, 200));
    const nodes = (j.data && j.data.orders && j.data.orders.nodes) || [];
    const n = nodes.filter(x => normOrder(x.name) === order)[0];
    if (!n) return { found: false };
    const c = n.customer || {};
    const phones = [n.phone, c.defaultPhoneNumber && c.defaultPhoneNumber.phoneNumber,
      n.shippingAddress && n.shippingAddress.phone, n.billingAddress && n.billingAddress.phone].filter(x => digits(x).length >= 7);
    return {
      found: true, name: n.name, phones, cancelled: !!n.cancelledAt, created: n.createdAt,
      email: n.email || (c.defaultEmailAddress && c.defaultEmailAddress.emailAddress) || '',
      customer: [c.firstName, c.lastName].filter(Boolean).join(' ') || (n.shippingAddress && n.shippingAddress.name) || '',
      lines: ((n.lineItems && n.lineItems.nodes) || []).map(l => l.quantity + ' × ' + l.title + (l.variantTitle ? ' (' + l.variantTitle + ')' : '')).slice(0, 30)
    };
  }

  /* ================= the API ================= */
  const api = {
    async getConfig(ctx) {
      return { url: base(ctx), settings: await settings(), custom: await store.listTemplates() };
    },

    async openSession(ctx, order, phone, name) {
      order = normOrder(order);
      if (!order) fail('Please enter your order number.');
      if (digits(phone).length < 7) fail('Please enter the full phone number used on your order.');
      const lockKey = 'tries:' + order;
      if (cnt.count(lockKey) >= CUSTOMER_TRIES) fail('Too many attempts for this order. Please wait 30 minutes or message us on WhatsApp.');
      return lock('o:' + order, async () => {
        const f = await store.getSession(order);
        if (f) {
          if (!phoneMatch(f.phone, phone)) {
            cnt.bump(lockKey, CUSTOMER_LOCK_S);
            fail('That phone number does not match this order. Use the number on your order, or message us on WhatsApp.');
          }
          cnt.clear(lockKey);
          return toPublic(f, false);
        }
        // New order: optional check against Shopify, then a flood limit
        let shop = null;
        try { shop = await shopifyOrder(order); } catch (e) { logError('shopify', e); shop = { error: String(e.message || e) }; }
        if (shop && shop.found === false) {
          cnt.bump(lockKey, CUSTOMER_LOCK_S);
          fail('We could not find order #' + order + '. Check the number on your confirmation, or message us on WhatsApp.');
        }
        if (shop && shop.found) {
          if (shop.cancelled) fail('Order #' + order + ' was cancelled. Message us on WhatsApp if this is a mistake.');
          if (shop.phones.length && !shop.phones.some(p => phoneMatch(p, phone))) {
            cnt.bump(lockKey, CUSTOMER_LOCK_S);
            fail('That phone number does not match order #' + order + '. Use the phone number on your order, or message us on WhatsApp.');
          }
        }
        if (cnt.bump('new-orders', 3600) > NEW_ORDERS_PER_HOUR) fail('We are receiving a lot of orders right now. Please try again in a few minutes.');
        const now = new Date();
        const data = { items: [], notes: '', history: [] };
        if (shop && shop.found) data.shopify = { name: shop.name, created: shop.created, lines: shop.lines, email: shop.email, verified: true };
        else if (shop && shop.error) data.shopify = { verified: false, error: shop.error.slice(0, 200) };
        addHistory(data, 'Session started', 'customer');
        const s = {
          order, name: str(name, 80) || (shop && shop.found ? shop.customer : ''), phone: fmtPhone(phone),
          email: shop && shop.found && validEmail(shop.email) ? shop.email : '', status: 'Draft', summary: '',
          data, adminNotes: '', created: now, updated: now, submitted: null
        };
        await store.insertSession(s);
        cnt.clear(lockKey);
        return toPublic(s, false);
      });
    },

    async saveSession(ctx, order, phone, payload, submit) {
      order = normOrder(order);
      payload = payload || {};
      const items = (Array.isArray(payload.items) ? payload.items : []).slice(0, MAX_ITEMS).map(it => cleanItem(it, ctx));
      const email = str(payload.email, 120);
      if (email && !validEmail(email)) fail('Please check your email address.');
      if (submit) {
        if (!items.length) fail('Please add at least one item.');
        if (!str(payload.name, 80)) fail('Please add your name.');
      }
      const res = await lock('o:' + order, async () => {
        const f = await store.getSession(order);
        if (!f) fail('Session not found. Please start again.');
        if (!phoneMatch(f.phone, phone)) fail('Phone number does not match this order.');
        if (LOCKED.includes(f.status)) fail('This order is already ' + String(f.status).toLowerCase() + ' and can no longer be edited. Please message us on WhatsApp.');
        const data = f.data || {};
        const now = new Date();
        data.items = items;
        data.notes = str(payload.notes, 1000);
        if (submit) addHistory(data, f.status === 'Submitted' ? 'Design re-submitted' : 'Design submitted', 'customer');
        const upd = {
          name: str(payload.name, 80) || f.name, email, status: submit ? 'Submitted' : (f.status || 'Draft'),
          summary: summary(items), data: checkSize(data), updated: now, submitted: submit ? now : f.submitted
        };
        await store.updateSession(order, upd);
        return toPublic(Object.assign(f, upd), false);
      });
      if (submit) await notifySubmitted(res, ctx);
      return res;
    },

    async uploadArt(ctx, order, phone, fileName, dataUrl) {
      order = normOrder(order);
      const f = await store.getSession(order);
      if (!f || !phoneMatch(f.phone, phone)) fail('Session not found.');
      if (LOCKED.includes(f.status)) fail('This order can no longer be edited.');
      if (cnt.bump('up:' + order, 3600) > UPLOADS_PER_ORDER_HOUR) fail('Too many uploads. Please try again later.');
      const m = /^data:(image\/(png|jpeg|webp)|application\/pdf);base64,(.+)$/.exec(dataUrl || '');
      if (!m) fail('Please upload a PNG, JPG, WEBP or PDF file.');
      const bytes = Buffer.from(m[3], 'base64');
      if (bytes.length > MAX_UPLOAD) fail('File is larger than 8 MB.');
      const name = order + ' - ' + safeName(fileName || 'artwork');
      const id = crypto.randomBytes(16).toString('hex');
      await store.putFile({ id, name, mime: m[1], bytes, order });
      return { url: base(ctx) + '/files/' + id + '/' + encodeURIComponent(name), name };
    },

    /* ---------- admin ---------- */
    async adminList(ctx, key) {
      await checkAdmin(key);
      cnt.clear('admin-tries');
      return (await store.listSessions()).map(s => toPublic(s, true));
    },

    // patch: { status?, adminNotes?, notify? }  notify = email the customer about this change
    async adminUpdate(ctx, key, order, patch) {
      await checkAdmin(key);
      order = normOrder(order);
      patch = patch || {};
      if (patch.status != null && !STATUSES.includes(String(patch.status))) fail('Unknown status.');
      let before;
      const res = await lock('o:' + order, async () => {
        const f = await store.getSession(order);
        if (!f) fail('Order not found.');
        before = f.status;
        const data = f.data || {};
        const upd = { updated: new Date() };
        if (patch.status != null && patch.status !== f.status) {
          upd.status = String(patch.status);
          addHistory(data, 'Status: ' + f.status + ' → ' + patch.status, 'admin');
        }
        if (patch.adminNotes != null && String(patch.adminNotes) !== String(f.adminNotes || '')) {
          upd.adminNotes = str(patch.adminNotes, 2000);
          addHistory(data, 'Admin notes updated', 'admin');
        }
        upd.data = data;
        await store.updateSession(order, upd);
        return toPublic(Object.assign(f, upd), true);
      });
      if (patch.notify && patch.status && patch.status !== before) res.emailed = await notifyStatus(res, ctx);
      return res;
    },

    async adminSaveSettings(ctx, key, s) {
      await checkAdmin(key);
      s = s || {};
      const json = JSON.stringify({ tpl: s.tpl || {}, pos: s.pos || {} });
      if (json.length > 20000) fail('Settings too large.');
      await store.setSetting('SETTINGS', json);
      return settings();
    },

    async adminGetPrefs(ctx, key) {
      await checkAdmin(key);
      const p = await prefs();
      p.shopify = shopifyReady();
      p.mail = mailReady();
      p.mailQuota = null;
      return p;
    },
    async adminSavePrefs(ctx, key, p) {
      await checkAdmin(key);
      p = p || {};
      const list = String(p.notifyEmail || '').split(/[,;\s]+/).filter(String);
      list.forEach(e => { if (!validEmail(e)) fail('"' + e + '" is not a valid email address.'); });
      await store.setSetting('PREFS', JSON.stringify({ notifyEmail: list.join(','), emailCustomers: p.emailCustomers !== false }));
      return api.adminGetPrefs(ctx, key);
    },

    async adminSaveTemplate(ctx, key, t) {
      await checkAdmin(key);
      if (!t || !t.name) fail('Give the template a name.');
      if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/.test(t.img || '')) fail('Add the template picture.');
      if (t.img.length > 200000) fail('Picture too large; use a smaller image.');
      return lock('templates', async () => {
        await store.saveTemplate({
          id: t.id ? str(t.id, 30) : 'c' + Date.now().toString(36), name: str(t.name, 60), tag: str(t.tag, 60),
          fields: (Array.isArray(t.fields) ? t.fields : []).map(x => str(x, 30)).slice(0, 10),
          products: (Array.isArray(t.products) ? t.products : []).filter(x => PRODUCTS.includes(x)),
          on: t.on !== false, img: t.img
        });
        return store.listTemplates();
      });
    },
    async adminDeleteTemplate(ctx, key, id) {
      await checkAdmin(key);
      return lock('templates', async () => { await store.deleteTemplate(String(id)); return store.listTemplates(); });
    },

    // Changes the admin code. The current code must be given again; the new one is stored hashed.
    async adminChangeKey(ctx, key, newKey) {
      await checkAdmin(key);
      newKey = String(newKey || '').trim();
      if (newKey.length < 8) fail('The new code needs at least 8 characters.');
      if (newKey === String(key)) fail('The new code is the same as the current one.');
      await store.setSetting('ADMIN_KEY_HASH', hashKey(newKey));
      return true;
    },

    async adminDelete(ctx, key, order) {
      await checkAdmin(key);
      order = normOrder(order);
      return lock('o:' + order, async () => {
        await store.deleteSession(order);
        await store.deleteFilesFor(order);
        return true;
      });
    }
  };

  return { api, UserError, logError };
};

module.exports.UserError = UserError;
module.exports.helpers = { normOrder, fmtPhone, phoneMatch, keyMatches, hashKey };
