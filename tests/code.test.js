// Runs Code.gs in Node with in-memory fakes of the Google Apps Script services.
// Usage: node --test tests/   (Node 18+)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');

function makeEnv(opts = {}) {
  const sheets = {};
  const props = Object.assign({ ADMIN_KEY: 'secret-admin-1' }, opts.props || {});
  const cache = {};
  const mail = [];
  const files = [];
  const fetches = [];
  class Range {
    constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
    getValues() { const out = []; for (let i = 0; i < this.nr; i++) { const row = this.sh.rows[this.r - 1 + i] || []; out.push(Array.from({ length: this.nc }, (_, j) => row[this.c - 1 + j] ?? '')); } return out; }
    setValues(v) { v.forEach((row, i) => { const R = this.sh.rows[this.r - 1 + i] || (this.sh.rows[this.r - 1 + i] = []); row.forEach((x, j) => { R[this.c - 1 + j] = x; }); }); return this; }
    setValue(x) { return this.setValues([[x]]); }
    setFontWeight() { return this; }
  }
  class Sheet {
    constructor(name) { this.name = name; this.rows = []; }
    appendRow(r) { this.rows.push(r.slice()); }
    setFrozenRows() {}
    getLastRow() { return this.rows.length; }
    getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); }
    getDataRange() { return new Range(this, 1, 1, this.rows.length, Math.max(0, ...this.rows.map(r => r.length))); }
    deleteRow(i) { this.rows.splice(i - 1, 1); }
  }
  const ctx = {
    console,
    JSON, Math, Date, String, Number, Object, Array, Error, RegExp,
    SpreadsheetApp: { getActive: () => ({ getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = new Sheet(n)) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = String(v); } }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' }) },
    MailApp: { getRemainingDailyQuota: () => 100, sendEmail: o => mail.push(o) },
    Utilities: { base64Decode: s => Buffer.from(s, 'base64'), newBlob: (b, t, n) => ({ b, t, n }) },
    DriveApp: {
      getFoldersByName: () => ({ hasNext: () => false }),
      createFolder: name => ({ createFile: (a, b, c) => { const f = { name: a.n || a, folder: name }; files.push(f); return { getUrl: () => 'https://drive.google.com/file/' + files.length, getName: () => f.name }; } })
    },
    UrlFetchApp: { fetch: (url, o) => { fetches.push({ url, o }); return opts.shopify(url, o); } },
    HtmlService: {}
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { ctx, sheets, props, cache, mail, files, fetches };
}

const ITEM = { id: 'a1', product: 'toiletry', colour: 'Brown', kind: 'simple', template: 't1', position: 'lid',
  initials: 'AK', line1: 'Ariana Khan', productName: 'Toiletry bag', templateName: 'Split monogram', positionName: 'Top Lid', text: 'AK / Ariana Khan' };

test('new session, matching phone, wrong phone and lockout', () => {
  const { ctx } = makeEnv();
  const s = ctx.openSession('#1452', '868 555 0123', 'Jordan');
  assert.equal(s.order, '1452');
  assert.equal(s.phone, '+18685550123');
  assert.equal(s.status, 'Draft');
  assert.equal(ctx.openSession('1452', '+1 868-555-0123').order, '1452');
  assert.equal(ctx.openSession('1452', '5550123').order, '1452', 'local 7 digits match');
  assert.throws(() => ctx.openSession('1452', '868 555 9999'), /does not match/);
  assert.throws(() => ctx.openSession('1452', '0123'), /full phone number/, 'last 4 digits no longer enough');
  for (let i = 0; i < 5; i++) { try { ctx.openSession('1452', '868 000 0000'); } catch (e) {} }
  assert.throws(() => ctx.openSession('1452', '868 555 0123'), /Too many attempts/);
});

test('save, submit, formula safety, email notifications', () => {
  const env = makeEnv();
  const { ctx, sheets, mail } = env;
  ctx.openSession('2001', '8685550123', '=HYPERLINK("http://x","click")');
  const row = sheets.Sessions.rows[1];
  assert.ok(String(row[1]).startsWith("'="), 'name stored as text, not a formula');
  const r = ctx.saveSession('2001', '8685550123', { name: '@evil', email: 'jo@example.com', notes: 'hi', items: [ITEM] }, true);
  assert.equal(r.status, 'Submitted');
  assert.equal(r.name, '@evil');
  assert.ok(String(sheets.Sessions.rows[1][1]).startsWith("'@"));
  assert.equal(mail.length, 2, 'shop + customer emails');
  assert.equal(mail[0].to, 'engravings@mycstores.com');
  assert.match(mail[0].subject, /Order #2001/);
  assert.equal(mail[1].to, 'jo@example.com');
  assert.ok(!/<script/i.test(mail[0].htmlBody));
});

test('rejects emoji, bad email, oversized data is trimmed', () => {
  const { ctx, sheets } = makeEnv();
  ctx.openSession('3003', '8685550123');
  assert.throws(() => ctx.saveSession('3003', '8685550123', { items: [{ ...ITEM, line1: 'Love 😍' }] }, false), /cannot engrave/);
  assert.throws(() => ctx.saveSession('3003', '8685550123', { email: 'nope', items: [ITEM] }, false), /email/);
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(25000);
  const items = Array.from({ length: 10 }, (_, i) => ({ ...ITEM, id: 'i' + i, artPreview: big }));
  ctx.saveSession('3003', '8685550123', { name: 'Big', items }, false);
  const cell = sheets.Sessions.rows[1][6];
  assert.ok(cell.length <= 45000, 'data cell under Sheets limit: ' + cell.length);
  assert.equal(JSON.parse(cell).items.length, 10);
  assert.ok(ctx.saveSession('3003', '8685550123', { items: Array(15).fill(ITEM) }, false).items.length <= 10);
});

test('locked orders cannot be edited; admin status change, history and customer email', () => {
  const { ctx, mail } = makeEnv();
  ctx.openSession('4004', '8685550123');
  ctx.saveSession('4004', '8685550123', { name: 'Ann', email: 'ann@example.com', items: [ITEM] }, true);
  mail.length = 0;
  assert.throws(() => ctx.adminUpdate('secret-admin-1', '4004', { status: 'Bogus' }), /Unknown status/);
  const u = ctx.adminUpdate('secret-admin-1', '4004', { status: 'Changes requested', adminNotes: 'Please shorten the name', notify: true });
  assert.equal(u.emailed, true);
  assert.equal(mail.length, 1);
  assert.match(mail[0].htmlBody, /Please shorten the name/);
  assert.ok(u.history.some(h => /Changes requested/.test(h.what)));
  assert.equal(ctx.openSession('4004', '8685550123').adminNotes, 'Please shorten the name', 'customer sees note');
  ctx.adminUpdate('secret-admin-1', '4004', { status: 'Approved', notify: false });
  assert.equal(mail.length, 1, 'no email when notify is off');
  assert.throws(() => ctx.saveSession('4004', '8685550123', { items: [ITEM] }, false), /can no longer be edited/);
  assert.equal(ctx.openSession('4004', '8685550123').adminNotes, '', 'note hidden once approved');
});

test('admin code: wrong code lockout, change code', () => {
  const { ctx, props } = makeEnv();
  assert.throws(() => ctx.adminList('nope'), /Wrong admin/);
  assert.ok(Array.isArray(ctx.adminList('secret-admin-1')));
  assert.throws(() => ctx.adminChangeKey('secret-admin-1', 'short'), /8 characters/);
  ctx.adminChangeKey('secret-admin-1', 'new-admin-code');
  assert.equal(props.ADMIN_KEY, 'new-admin-code');
  assert.throws(() => ctx.adminList('secret-admin-1'), /Wrong admin/);
  for (let i = 0; i < 9; i++) { try { ctx.adminList('x'); } catch (e) {} }
  assert.throws(() => ctx.adminList('new-admin-code'), /paused/);
});

test('notification preferences', () => {
  const { ctx, mail } = makeEnv();
  assert.throws(() => ctx.adminSavePrefs('secret-admin-1', { notifyEmail: 'bad@' }), /not a valid email/);
  const p = ctx.adminSavePrefs('secret-admin-1', { notifyEmail: 'a@shop.com, b@shop.com', emailCustomers: false });
  assert.equal(p.notifyEmail, 'a@shop.com,b@shop.com');
  ctx.openSession('5005', '8685550123');
  ctx.saveSession('5005', '8685550123', { name: 'Bo', email: 'bo@example.com', items: [ITEM] }, true);
  assert.deepEqual(mail.map(m => m.to), ['a@shop.com,b@shop.com'], 'customer email turned off');
});

test('uploads: type and size checks', () => {
  const { ctx, files } = makeEnv();
  ctx.openSession('6006', '8685550123');
  assert.throws(() => ctx.uploadArt('6006', '8685550123', 'x.exe', 'data:application/x-msdownload;base64,AAAA'), /PNG, JPG/);
  const r = ctx.uploadArt('6006', '8685550123', 'lo/go.png', 'data:image/png;base64,' + Buffer.from('png').toString('base64'));
  assert.match(r.url, /^https:\/\/drive/);
  assert.equal(files[0].name, '6006 - lo-go.png');
  assert.throws(() => ctx.uploadArt('6006', '8680000000', 'a.png', 'data:image/png;base64,AA=='), /not found/);
});

test('Shopify verification (optional)', () => {
  const order = (over = {}) => ({ name: '#7007', createdAt: '2026-12-01T10:00:00Z', cancelledAt: null, email: 'kim@example.com', phone: null,
    customer: { firstName: 'Kim', lastName: 'Lee', defaultPhoneNumber: { phoneNumber: '+18687771234' }, defaultEmailAddress: null },
    shippingAddress: { phone: null, name: 'Kim Lee' }, billingAddress: null,
    lineItems: { nodes: [{ title: 'Leather Passport Holder', variantTitle: 'Navy', quantity: 1 }, { title: 'Laser engraving', variantTitle: null, quantity: 1 }] }, ...over });
  let next = order();
  const env = makeEnv({ props: { SHOPIFY_STORE: 'https://mycstores.myshopify.com/', SHOPIFY_TOKEN: 'shpat_test' },
    shopify: () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ data: { orders: { nodes: next ? [next] : [] } } }) }) });
  const { ctx, fetches } = env;
  assert.throws(() => ctx.openSession('7007', '868 555 0000'), /does not match order/);
  const s = ctx.openSession('7007', '868 777 1234');
  assert.equal(s.name, 'Kim Lee', 'name taken from Shopify');
  assert.equal(s.email, 'kim@example.com');
  assert.match(fetches[0].url, /^https:\/\/mycstores\.myshopify\.com\/admin\/api\/\d{4}-\d{2}\/graphql\.json$/);
  assert.equal(fetches[0].o.headers['X-Shopify-Access-Token'], 'shpat_test');
  const adm = ctx.adminList('secret-admin-1').find(x => x.order === '7007');
  assert.equal(adm.shopify.verified, true);
  assert.equal(adm.shopify.lines.length, 2);
  next = null;
  assert.throws(() => ctx.openSession('7999', '868 777 1234'), /could not find order/);
  next = order({ name: '#7100', cancelledAt: '2026-12-02T00:00:00Z' });
  assert.throws(() => ctx.openSession('7100', '868 777 1234'), /cancelled/);
});

test('Shopify outage does not block customers', () => {
  const { ctx } = makeEnv({ props: { SHOPIFY_STORE: 'x.myshopify.com', SHOPIFY_TOKEN: 't' },
    shopify: () => ({ getResponseCode: () => 503, getContentText: () => '' }) });
  const s = ctx.openSession('8008', '8685550123', 'Lee');
  assert.equal(s.status, 'Draft');
  assert.equal(ctx.adminList('secret-admin-1')[0].shopify.verified, false);
});

test('PUBLIC_URL is used for customer and admin links', () => {
  const { ctx, mail } = makeEnv({ props: { PUBLIC_URL: 'https://engrave.mycstores.com/' } });
  assert.equal(ctx.getConfig().url, 'https://engrave.mycstores.com');
  ctx.openSession('9009', '8685550123');
  ctx.saveSession('9009', '8685550123', { name: 'Al', email: 'al@example.com', items: [ITEM] }, true);
  assert.match(mail[0].htmlBody, /https:\/\/engrave\.mycstores\.com\?page=admin/);
  assert.match(mail[1].htmlBody, /https:\/\/engrave\.mycstores\.com\?order=9009/);
  const bad = makeEnv({ props: { PUBLIC_URL: 'javascript:alert(1)' } });
  assert.match(bad.ctx.getConfig().url, /^https:\/\/script\.google\.com/);
});
