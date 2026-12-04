// Server tests: the API against an in-memory store with fake email/Shopify, then the HTTP server itself.
// npm test   (Node 20+).  With TEST_DATABASE_URL set, the same API tests also run against that Postgres.
const test = require('node:test');
const assert = require('node:assert/strict');
const createApi = require('../server/api');
const { memoryStore, pgStore } = require('../server/store');
const { createServer } = require('../server/server');

const KEY = 'secret-admin-1';
const ITEM = { id: 'a1', product: 'toiletry', colour: 'Brown', kind: 'simple', template: 't1', position: 'lid',
  initials: 'AK', line1: 'Ariana Khan', productName: 'Toiletry bag', templateName: 'Split monogram', positionName: 'Top Lid', text: 'AK / Ariana Khan' };
const CTX = { origin: 'https://myc-engraving-studio.onrender.com' };

function makeEnv(opts = {}, store = memoryStore()) {
  const mail = [], fetches = [];
  const env = Object.assign({ ADMIN_KEY: KEY, RESEND_API_KEY: 're_test', MAIL_FROM: 'MYC STORES <engravings@mycstores.com>' }, opts.env || {});
  const fetch = async (url, o) => {
    fetches.push({ url, o });
    if (url === 'https://api.resend.com/emails') { mail.push(JSON.parse(o.body)); return { ok: true, status: 200, text: async () => '' }; }
    return opts.shopify(url, o);
  };
  const { api } = createApi({ store, env, fetch, log: { error() {} } });
  // call('openSession', …) -> api.openSession(CTX, …)
  const call = (fn, ...a) => api[fn](CTX, ...a);
  return { api, call, store, mail, fetches, env };
}

function suite(name, newStore) {
  test(name + ': new session, matching phone, wrong phone and lockout', async () => {
    const { call } = makeEnv({}, await newStore());
    const s = await call('openSession', '#1452', '868 555 0123', 'Jordan');
    assert.equal(s.order, '1452');
    assert.equal(s.phone, '+18685550123');
    assert.equal(s.status, 'Draft');
    assert.equal((await call('openSession', '1452', '+1 868-555-0123')).order, '1452');
    assert.equal((await call('openSession', '1452', '5550123')).order, '1452', 'local 7 digits match');
    await assert.rejects(call('openSession', '1452', '868 555 9999'), /does not match/);
    await assert.rejects(call('openSession', '1452', '0123'), /full phone number/);
    for (let i = 0; i < 5; i++) await call('openSession', '1452', '868 000 0000').catch(() => {});
    await assert.rejects(call('openSession', '1452', '868 555 0123'), /Too many attempts/);
  });

  test(name + ': save, submit, emails', async () => {
    const { call, mail, store } = makeEnv({}, await newStore());
    await call('openSession', '2001', '8685550123', '<b>Jo</b>');
    const r = await call('saveSession', '2001', '8685550123', { name: '=Jo', email: 'jo@example.com', notes: 'hi', items: [ITEM] }, true);
    assert.equal(r.status, 'Submitted');
    assert.equal(r.name, '=Jo');
    assert.equal((await store.getSession('2001')).summary, '1) Toiletry bag · Brown · Split monogram · Top Lid · AK / Ariana Khan');
    assert.equal(mail.length, 2, 'shop + customer emails');
    assert.deepEqual(mail[0].to, ['engravings@mycstores.com']);
    assert.match(mail[0].subject, /Order #2001/);
    assert.equal(mail[0].reply_to, 'jo@example.com');
    assert.match(mail[0].html, /https:\/\/myc-engraving-studio\.onrender\.com\/admin/);
    assert.deepEqual(mail[1].to, ['jo@example.com']);
    assert.match(mail[1].html, /onrender\.com\/\?order=2001/);
    assert.ok(!/<script/i.test(mail[0].html));
  });

  test(name + ': rejects emoji, bad email, too many items', async () => {
    const { call } = makeEnv({}, await newStore());
    await call('openSession', '3003', '8685550123');
    await assert.rejects(call('saveSession', '3003', '8685550123', { items: [{ ...ITEM, line1: 'Love 😍' }] }, false), /cannot engrave/);
    await assert.rejects(call('saveSession', '3003', '8685550123', { email: 'nope', items: [ITEM] }, false), /email/);
    const r = await call('saveSession', '3003', '8685550123', { items: Array(15).fill(ITEM) }, false);
    assert.equal(r.items.length, 10);
    await assert.rejects(call('saveSession', '3003', '8685550123', { items: [] }, true), /at least one item/);
  });

  test(name + ': locked orders; admin status change, history and customer email', async () => {
    const { call, mail } = makeEnv({}, await newStore());
    await call('openSession', '4004', '8685550123');
    await call('saveSession', '4004', '8685550123', { name: 'Ann', email: 'ann@example.com', items: [ITEM] }, true);
    mail.length = 0;
    await assert.rejects(call('adminUpdate', KEY, '4004', { status: 'Bogus' }), /Unknown status/);
    const u = await call('adminUpdate', KEY, '4004', { status: 'Changes requested', adminNotes: 'Please shorten the name', notify: true });
    assert.equal(u.emailed, true);
    assert.equal(mail.length, 1);
    assert.match(mail[0].html, /Please shorten the name/);
    assert.ok(u.history.some(h => /Changes requested/.test(h.what)));
    assert.equal((await call('openSession', '4004', '8685550123')).adminNotes, 'Please shorten the name', 'customer sees note');
    await call('adminUpdate', KEY, '4004', { status: 'Approved', notify: false });
    assert.equal(mail.length, 1, 'no email when notify is off');
    await assert.rejects(call('saveSession', '4004', '8685550123', { items: [ITEM] }, false), /can no longer be edited/);
    assert.equal((await call('openSession', '4004', '8685550123')).adminNotes, '', 'note hidden once approved');
    const list = await call('adminList', KEY);
    assert.equal(list[0].status, 'Approved');
    assert.ok(list[0].history.length >= 3);
  });

  test(name + ': admin code lockout and change (stored hashed)', async () => {
    const { call, store } = makeEnv({}, await newStore());
    await assert.rejects(call('adminList', 'nope'), /Wrong admin/);
    assert.ok(Array.isArray(await call('adminList', KEY)));
    await assert.rejects(call('adminChangeKey', KEY, 'short'), /8 characters/);
    await call('adminChangeKey', KEY, 'new-admin-code');
    assert.match(await store.getSetting('ADMIN_KEY_HASH'), /^scrypt:/);
    assert.ok(!(await store.getSetting('ADMIN_KEY_HASH')).includes('new-admin-code'));
    await assert.rejects(call('adminList', KEY), /Wrong admin/, 'old code stops working');
    assert.ok(Array.isArray(await call('adminList', 'new-admin-code')));
    for (let i = 0; i < 10; i++) await call('adminList', 'x').catch(() => {});
    await assert.rejects(call('adminList', 'new-admin-code'), /paused/);
  });

  test(name + ': notification preferences, settings and templates', async () => {
    const { call, mail } = makeEnv({}, await newStore());
    await assert.rejects(call('adminSavePrefs', KEY, { notifyEmail: 'bad@' }), /not a valid email/);
    const p = await call('adminSavePrefs', KEY, { notifyEmail: 'a@shop.com, b@shop.com', emailCustomers: false });
    assert.equal(p.notifyEmail, 'a@shop.com,b@shop.com');
    assert.equal(p.mail, true);
    await call('openSession', '5005', '8685550123');
    await call('saveSession', '5005', '8685550123', { name: 'Bo', email: 'bo@example.com', items: [ITEM] }, true);
    assert.deepEqual(mail.map(m => m.to), [['a@shop.com', 'b@shop.com']], 'customer email turned off');
    await call('adminSaveSettings', KEY, { tpl: { t3: { on: false } }, pos: {} });
    const img = 'data:image/png;base64,' + Buffer.from('png').toString('base64');
    let t = await call('adminSaveTemplate', KEY, { name: 'Anchor', fields: ['line1'], products: ['passport', 'evil'], img });
    assert.equal(t.length, 1);
    assert.deepEqual(t[0].products, ['passport']);
    const cfg = await call('getConfig');
    assert.equal(cfg.settings.tpl.t3.on, false);
    assert.equal(cfg.custom[0].name, 'Anchor');
    t = await call('adminDeleteTemplate', KEY, t[0].id);
    assert.equal(t.length, 0);
  });

  test(name + ': uploads: type, size, links, delete', async () => {
    const { call, store } = makeEnv({}, await newStore());
    await call('openSession', '6006', '8685550123');
    await assert.rejects(call('uploadArt', '6006', '8685550123', 'x.exe', 'data:application/x-msdownload;base64,AAAA'), /PNG, JPG/);
    const big = 'data:image/png;base64,' + Buffer.alloc(8 * 1024 * 1024 + 10).toString('base64');
    await assert.rejects(call('uploadArt', '6006', '8685550123', 'big.png', big), /8 MB/);
    const r = await call('uploadArt', '6006', '8685550123', 'lo/go.png', 'data:image/png;base64,' + Buffer.from('png').toString('base64'));
    assert.match(r.url, /^https:\/\/myc-engraving-studio\.onrender\.com\/files\/[a-f0-9]{32}\/6006%20-%20lo-go\.png$/);
    const id = /files\/([a-f0-9]{32})/.exec(r.url)[1];
    assert.equal(String((await store.getFile(id)).bytes), 'png');
    await assert.rejects(call('uploadArt', '6006', '8680000000', 'a.png', 'data:image/png;base64,AA=='), /not found/);
    // Only links to our own uploads are kept on items
    const s = await call('saveSession', '6006', '8685550123', { items: [{ ...ITEM, art: { name: 'a', url: r.url } }, { ...ITEM, art: { name: 'b', url: 'https://evil.example/x' } }] }, false);
    assert.equal(s.items[0].art.url, r.url);
    assert.equal(s.items[1].art.url, '');
    await call('adminDelete', KEY, '6006');
    assert.equal(await store.getFile(id), null, 'files go with the order');
    assert.equal(await store.getSession('6006'), null);
  });

  test(name + ': Shopify verification and outage', async () => {
    const order = (over = {}) => ({ name: '#7007', createdAt: '2026-12-01T10:00:00Z', cancelledAt: null, email: 'kim@example.com', phone: null,
      customer: { firstName: 'Kim', lastName: 'Lee', defaultPhoneNumber: { phoneNumber: '+18687771234' }, defaultEmailAddress: null },
      shippingAddress: { phone: null, name: 'Kim Lee' }, billingAddress: null,
      lineItems: { nodes: [{ title: 'Leather Passport Holder', variantTitle: 'Navy', quantity: 1 }, { title: 'Laser engraving', variantTitle: null, quantity: 1 }] }, ...over });
    let next = order(), status = 200;
    const { call, fetches } = makeEnv({ env: { SHOPIFY_STORE: 'https://mycstores.myshopify.com/', SHOPIFY_TOKEN: 'shpat_test' },
      shopify: async () => ({ status, json: async () => ({ data: { orders: { nodes: next ? [next] : [] } } }) }) }, await newStore());
    await assert.rejects(call('openSession', '7007', '868 555 0000'), /does not match order/);
    const s = await call('openSession', '7007', '868 777 1234');
    assert.equal(s.name, 'Kim Lee');
    assert.equal(s.email, 'kim@example.com');
    assert.match(fetches[0].url, /^https:\/\/mycstores\.myshopify\.com\/admin\/api\/\d{4}-\d{2}\/graphql\.json$/);
    assert.equal(fetches[0].o.headers['X-Shopify-Access-Token'], 'shpat_test');
    const adm = (await call('adminList', KEY)).find(x => x.order === '7007');
    assert.equal(adm.shopify.verified, true);
    assert.equal(adm.shopify.lines.length, 2);
    next = null;
    await assert.rejects(call('openSession', '7999', '868 777 1234'), /could not find order/);
    next = order({ name: '#7100', cancelledAt: '2026-12-02T00:00:00Z' });
    await assert.rejects(call('openSession', '7100', '868 777 1234'), /cancelled/);
    status = 503;
    const o = await call('openSession', '8008', '8685550123', 'Lee');
    assert.equal(o.status, 'Draft', 'Shopify outage does not block customers');
    assert.equal((await call('adminList', KEY)).find(x => x.order === '8008').shopify.verified, false);
  });

  test(name + ': Shopify Dev Dashboard app (client ID + secret)', async () => {
    let tokenCalls = 0, reject = 0;
    const node = { name: '#7300', createdAt: '2026-12-01T10:00:00Z', cancelledAt: null, email: '', phone: '+18687771234',
      customer: null, shippingAddress: null, billingAddress: null, lineItems: { nodes: [] } };
    const { call, fetches } = makeEnv({ env: { SHOPIFY_STORE: 'mycstores', SHOPIFY_CLIENT_ID: 'cid', SHOPIFY_CLIENT_SECRET: 'csecret' },
      shopify: async (url, o) => {
        if (url.endsWith('/admin/oauth/access_token')) {
          tokenCalls++;
          const b = new URLSearchParams(o.body);
          assert.equal(b.get('grant_type'), 'client_credentials');
          assert.equal(b.get('client_id'), 'cid');
          assert.equal(b.get('client_secret'), 'csecret');
          return { status: 200, json: async () => ({ access_token: 'tok' + tokenCalls, expires_in: 86399, scope: 'read_orders' }) };
        }
        if (reject && o.headers['X-Shopify-Access-Token'] === 'tok1') { reject--; return { status: 401, json: async () => ({}) }; }
        return { status: 200, json: async () => ({ data: { orders: { nodes: [{ ...node, name: '#' + JSON.parse(o.body).variables.q.slice(5) }] } } }) };
      } }, await newStore());
    assert.equal((await call('adminGetPrefs', KEY)).shopify, true);
    await call('openSession', '7300', '868 777 1234');
    await call('openSession', '7301', '868 777 1234');
    assert.equal(tokenCalls, 1, 'token is kept, not fetched for every order');
    assert.equal(fetches.find(f => f.url.endsWith('/access_token')).url, 'https://mycstores.myshopify.com/admin/oauth/access_token');
    assert.equal(fetches.filter(f => f.url.endsWith('graphql.json')).pop().o.headers['X-Shopify-Access-Token'], 'tok1');
    reject = 1;
    assert.equal((await call('openSession', '7302', '868 777 1234')).status, 'Draft');
    assert.equal(tokenCalls, 2, 'a rejected token is renewed once');
    assert.equal((await call('adminList', KEY)).find(x => x.order === '7302').shopify.verified, true);
  });

  test(name + ': two saves at once do not lose an order', async () => {
    const { call } = makeEnv({}, await newStore());
    const r = await Promise.all([call('openSession', '9100', '8685550123', 'A'), call('openSession', '9100', '8685550123', 'B')]);
    assert.equal(r[0].order, '9100');
    assert.equal(r[1].order, '9100');
    assert.equal((await call('adminList', KEY)).filter(x => x.order === '9100').length, 1);
  });
}

suite('memory', async () => memoryStore());

if (process.env.TEST_DATABASE_URL) {
  const stores = [];
  suite('postgres', async () => {
    const s = pgStore(process.env.TEST_DATABASE_URL);
    stores.push(s);
    await s.init();
    const { Client } = require('pg');
    const c = new Client({ connectionString: process.env.TEST_DATABASE_URL });
    await c.connect(); await c.query('TRUNCATE sessions, templates, settings, files'); await c.end();
    return s;
  });
  test.after(() => Promise.all(stores.map(s => s.close())));
}

test('PUBLIC_URL is used for links; bad values are ignored', async () => {
  const { call, mail } = makeEnv({ env: { PUBLIC_URL: 'https://engrave.mycstores.com/' } });
  assert.equal((await call('getConfig')).url, 'https://engrave.mycstores.com');
  await call('openSession', '9009', '8685550123');
  await call('saveSession', '9009', '8685550123', { name: 'Al', email: 'al@example.com', items: [ITEM] }, true);
  assert.match(mail[0].html, /https:\/\/engrave\.mycstores\.com\/admin/);
  assert.match(mail[1].html, /https:\/\/engrave\.mycstores\.com\/\?order=9009/);
  const bad = makeEnv({ env: { PUBLIC_URL: 'javascript:alert(1)' } });
  assert.equal((await bad.call('getConfig')).url, CTX.origin);
});

test('no Resend key: nothing is sent, nothing breaks', async () => {
  const { call, mail } = makeEnv({ env: { RESEND_API_KEY: '' } });
  await call('openSession', '9200', '8685550123');
  const r = await call('saveSession', '9200', '8685550123', { name: 'Al', email: 'al@example.com', items: [ITEM] }, true);
  assert.equal(r.status, 'Submitted');
  assert.equal(mail.length, 0);
  assert.equal((await call('adminGetPrefs', KEY)).mail, false);
});

test('HTTP server: pages, API, errors, files, headers', async () => {
  const store = memoryStore();
  const server = createServer({ store, env: { ADMIN_KEY: KEY }, log: { error() {} } });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (fn, args, type = 'application/json') => fetch(base + '/api/' + fn, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(args) });
  try {
    for (const p of ['/', '/admin', '/admin/', '/?order=1452']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 200, p);
      const html = await r.text();
      assert.match(html, /window\.MYC_SERVER=true/);
      assert.ok(!html.includes('<!-- ASSETS -->'));
      assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'self'/);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    }
    assert.equal((await fetch(base + '/healthz')).status, 200);
    assert.equal((await fetch(base + '/favicon.png')).headers.get('content-type'), 'image/png');
    assert.equal((await fetch(base + '/nope')).status, 404);

    let r = await post('openSession', ['1452', '868 555 0123', 'Jo']);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).result.phone, '+18685550123');
    r = await post('openSession', ['1452', '868 555 9999']);
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /does not match/);
    assert.equal((await post('openSession', ['1'], 'text/plain')).status, 415, 'form posts from other sites are refused');
    assert.equal((await post('constructor', [])).status, 404);
    assert.equal((await post('toString', [])).status, 404);

    r = await post('uploadArt', ['1452', '8685550123', 'logo.png', 'data:image/png;base64,' + Buffer.from('PNGDATA').toString('base64')]);
    const { url } = (await r.json()).result;
    assert.ok(url.startsWith(base + '/files/'));
    r = await fetch(url);
    assert.equal(r.headers.get('content-type'), 'image/png');
    assert.equal(await r.text(), 'PNGDATA');
    assert.equal((await fetch(base + '/files/' + 'a'.repeat(32) + '/x.png')).status, 404);

    // A crash inside the database is not shown to the customer
    store.getSession = async () => { throw new Error('connection refused to 10.0.0.1'); };
    r = await post('openSession', ['2000', '8685550123']);
    assert.equal(r.status, 500);
    assert.doesNotMatch((await r.json()).error, /10\.0\.0\.1/);
  } finally {
    server.close();
  }
});
