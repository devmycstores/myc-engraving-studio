/**
 * MYC STORES – Engraving Portal (Google Apps Script backend)
 *
 * Storage : the "Sessions" and "Templates" sheets of the spreadsheet this script is bound to.
 * Files   : Drive folders "MYC Engraving Uploads", "MYC Engraving Laser Files", "MYC Engraving Mockups".
 * Settings: Project Settings → Script properties
 *   ADMIN_KEY            admin code (required; can be changed later in Admin → Settings)
 *   SHOPIFY_STORE        optional, e.g. mycstores.myshopify.com   } turn on order checking
 *   SHOPIFY_TOKEN        optional, Admin API token with read_orders } against Shopify
 *   SHOPIFY_API_VERSION  optional, default below
 *   PUBLIC_URL           optional, your own address in front of the portal (e.g. Render), used in links
 *   (SETTINGS and PREFS are written by the admin panel)
 */

var SHEET = 'Sessions';
var HEAD = ['Order', 'Name', 'Phone', 'Email', 'Status', 'Summary', 'Data',
            'Admin notes', 'Created', 'Updated', 'Submitted'];
var STATUSES = ['Draft', 'Submitted', 'Changes requested', 'Approved', 'Engraving', 'Ready', 'Completed'];
var LOCKED = ['Approved', 'Engraving', 'Ready', 'Completed'];
var UPLOAD_FOLDER = 'MYC Engraving Uploads';
var LASER_FOLDER = 'MYC Engraving Laser Files';
var MOCKUP_FOLDER = 'MYC Engraving Mockups';
var TPL_SHEET = 'Templates';
var TPL_HEAD = ['Id', 'Name', 'Label', 'Fields', 'Products', 'Offered', 'Image', 'Created'];
var SHOP_NAME = 'MYC STORES';
var DEFAULT_NOTIFY = 'engravings@mycstores.com';
var SHOPIFY_API_VERSION = '2026-10';

// Limits
var MAX_ITEMS = 10;
var MAX_CELL = 45000;              // Google Sheets allows 50,000 characters per cell
var MAX_UPLOAD = 8 * 1024 * 1024;
var CUSTOMER_TRIES = 6;            // wrong phone numbers per order …
var CUSTOMER_LOCK_S = 30 * 60;     // … before that order is locked for 30 minutes
var ADMIN_TRIES = 10;              // wrong admin codes …
var ADMIN_LOCK_S = 15 * 60;        // … before admin sign-in pauses for 15 minutes
var NEW_ORDERS_PER_HOUR = 120;     // stops someone flooding the sheet with fake orders
var UPLOADS_PER_ORDER_HOUR = 20;

// What a customer may type for engraving: Latin letters (with accents), digits, spaces, common punctuation.
var ENGRAVABLE = /^[A-Za-z0-9À-ɏ\s.,'’&\-!?#\/()":+@♥]*$/;
var ITEM_TEXT = { initials: 6, line1: 40, notes: 500 };
var PRODUCTS = ['passport', 'toiletry'];

/* ================= web app ================= */
function doGet() {
  return HtmlService.createTemplateFromFile('App').evaluate()
    .setTitle('MYC STORES · Engraving Studio')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
// Used by App.html to pull in Assets.html (product photos, template art)
function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/* ================= helpers ================= */
function props_() { return PropertiesService.getScriptProperties(); }
function sheet_() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(SHEET);
  if (!sh) {
    sh = ss.insertSheet(SHEET);
    sh.appendRow(HEAD);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, HEAD.length).setFontWeight('bold');
  }
  return sh;
}
function normOrder_(o) { return String(o || '').replace(/[#\s]/g, '').toUpperCase().replace(/[^A-Z0-9\-]/g, '').slice(0, 20); }
function digits_(p) { return String(p || '').replace(/\D/g, ''); }
function last4_(p) { return digits_(p).slice(-4); }
// 868 555 0123 / 555 0123 / 1-868-555-0123 -> +18685550123
function fmtPhone_(p) {
  var d = digits_(p);
  if (d.length === 7) d = '1868' + d;
  else if (d.length === 10 && d.indexOf('868') === 0) d = '1' + d;
  return d.length >= 10 ? '+' + d : String(p || '').trim().slice(0, 30);
}
// Phones match on the local number (last 7 digits). Older sessions may hold fewer digits.
function phoneMatch_(stored, given) {
  var a = digits_(stored), b = digits_(given);
  if (b.length < 7 || !a) return false;
  var n = Math.min(7, a.length);
  return a.slice(-n) === b.slice(-n);
}
function str_(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max); }
// Stops text that starts with = + - @ from running as a spreadsheet formula
function cell_(v) { v = String(v == null ? '' : v); return /^[=+\-@\t\r]/.test(v) ? "'" + v : v; }
function validEmail_(e) { return /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[A-Za-z]{2,}$/.test(String(e || '')); }
function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function iso_(d) { try { return d ? new Date(d).toISOString() : ''; } catch (e) { return ''; } }
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('The portal is busy. Please try again in a moment.');
  try { return fn(); } finally { lock.releaseLock(); }
}
// Address customers use. PUBLIC_URL (e.g. https://engrave.mycstores.com) when the portal is shown through Render.
function webUrl_() {
  var pub = String(props_().getProperty('PUBLIC_URL') || '').trim().replace(/\/+$/, '');
  if (/^https:\/\/[^\s"'<>]+$/.test(pub)) return pub;
  try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
}
function logError_(where, err) { try { console.error(where + ': ' + (err && err.stack || err)); } catch (e) {} }

/* ---------- attempt counters (CacheService) ---------- */
function cache_() { return CacheService.getScriptCache(); }
function count_(key) { return +(cache_().get(key) || 0); }
function bump_(key, ttl) { var n = count_(key) + 1; cache_().put(key, String(n), ttl); return n; }
function clear_(key) { cache_().remove(key); }

/* ---------- rows ---------- */
function find_(order) {
  var sh = sheet_(), last = sh.getLastRow();
  if (last < 2) return null;
  var col = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < col.length; i++) {
    if (normOrder_(col[i][0]) === order) {
      return { row: i + 2, v: sh.getRange(i + 2, 1, 1, HEAD.length).getValues()[0] };
    }
  }
  return null;
}
function data_(v) { try { return JSON.parse(v[6] || '{}') || {}; } catch (e) { return {}; } }
function toObj_(v, withAdmin) {
  var data = data_(v);
  var o = {
    order: String(v[0]).replace(/^'/, ''), name: String(v[1] || '').replace(/^'/, ''), phone: String(v[2] || '').replace(/^'/, ''),
    email: String(v[3] || '').replace(/^'/, ''), status: v[4] || 'Draft',
    items: data.items || [], notes: data.notes || '',
    adminNotes: String(v[7] || '').replace(/^'/, ''),
    created: iso_(v[8]), updated: iso_(v[9]), submitted: iso_(v[10])
  };
  if (withAdmin) { o.history = data.history || []; o.shopify = data.shopify || null; }
  // Customers only see admin notes when we ask them for changes
  if (!withAdmin && o.status !== 'Changes requested') o.adminNotes = '';
  return o;
}
function summary_(items) {
  return (items || []).map(function (it, i) {
    return (i + 1) + ') ' + [it.productName, it.colour, it.templateName, it.positionName,
      it.text != null ? it.text : [it.line1, it.initials].filter(String).join(' / ')].filter(String).join(' · ');
  }).join('\n');
}
function addHistory_(data, what, by) {
  data.history = (data.history || []).concat([{ at: new Date().toISOString(), what: str_(what, 200), by: by || 'customer' }]).slice(-50);
}
// Keeps the Data cell under the Sheets limit: drops artwork previews first (the files are in Drive)
function packData_(data) {
  var json = JSON.stringify(data);
  if (json.length <= MAX_CELL) return json;
  (data.items || []).forEach(function (it) { if (it.artPreview) it.artPreview = ''; });
  json = JSON.stringify(data);
  if (json.length <= MAX_CELL) return json;
  data.history = (data.history || []).slice(-10);
  json = JSON.stringify(data);
  if (json.length > MAX_CELL) throw new Error('This design is too large to save. Please shorten the notes or remove an item.');
  return json;
}

/* ---------- item validation ---------- */
function cleanItem_(it) {
  it = it || {};
  var o = {
    id: str_(it.id, 20), product: PRODUCTS.indexOf(it.product) > -1 ? it.product : 'passport',
    colour: str_(it.colour, 30), kind: it.kind === 'complex' ? 'complex' : 'simple',
    template: str_(it.template, 40), position: str_(it.position, 30),
    initials: str_(it.initials, ITEM_TEXT.initials).toUpperCase(), line1: str_(it.line1, ITEM_TEXT.line1),
    notes: str_(it.notes, ITEM_TEXT.notes),
    art: it.art && typeof it.art === 'object' ? { name: str_(it.art.name, 120), url: /^https:\/\//.test(it.art.url || '') ? str_(it.art.url, 300) : '' } : null,
    artPreview: /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/.test(it.artPreview || '') && it.artPreview.length < 30000 ? it.artPreview : '',
    productName: str_(it.productName, 60), templateName: str_(it.templateName, 60), positionName: str_(it.positionName, 60),
    kindName: str_(it.kindName, 60), text: str_(it.text, 120)
  };
  ['initials', 'line1'].forEach(function (f) {
    if (!ENGRAVABLE.test(o[f])) throw new Error('"' + o[f] + '" has characters we cannot engrave. Please use letters, numbers and simple punctuation (no emoji).');
  });
  return o;
}

/* ================= customer API ================= */
function getConfig() {
  return { url: webUrl_(), settings: settings_(), custom: customTemplates_() };
}

function openSession(order, phone, name) {
  order = normOrder_(order);
  if (!order) throw new Error('Please enter your order number.');
  if (digits_(phone).length < 7) throw new Error('Please enter the full phone number used on your order.');
  var lockKey = 'tries:' + order;
  if (count_(lockKey) >= CUSTOMER_TRIES) {
    throw new Error('Too many attempts for this order. Please wait 30 minutes or message us on WhatsApp.');
  }
  return withLock_(function () {
    var f = find_(order);
    if (f) {
      if (!phoneMatch_(f.v[2], phone)) {
        bump_(lockKey, CUSTOMER_LOCK_S);
        throw new Error('That phone number does not match this order. Use the number on your order, or message us on WhatsApp.');
      }
      clear_(lockKey);
      return toObj_(f.v, false);
    }
    // New order: optional check against Shopify, then a flood limit
    var shop = null;
    try { shop = shopifyOrder_(order); } catch (e) { logError_('shopify', e); shop = { error: String(e.message || e) }; }
    if (shop && shop.found === false) {
      bump_(lockKey, CUSTOMER_LOCK_S);
      throw new Error('We could not find order #' + order + '. Check the number on your confirmation, or message us on WhatsApp.');
    }
    if (shop && shop.found) {
      if (shop.cancelled) throw new Error('Order #' + order + ' was cancelled. Message us on WhatsApp if this is a mistake.');
      if (shop.phones.length && !shop.phones.some(function (p) { return phoneMatch_(p, phone); })) {
        bump_(lockKey, CUSTOMER_LOCK_S);
        throw new Error('That phone number does not match order #' + order + '. Use the phone number on your order, or message us on WhatsApp.');
      }
    }
    if (bump_('new-orders', 3600) > NEW_ORDERS_PER_HOUR) {
      throw new Error('We are receiving a lot of orders right now. Please try again in a few minutes.');
    }
    var now = new Date();
    var data = { items: [], notes: '', history: [] };
    if (shop && shop.found) data.shopify = { name: shop.name, created: shop.created, lines: shop.lines, email: shop.email, verified: true };
    else if (shop && shop.error) data.shopify = { verified: false, error: shop.error.slice(0, 200) };
    addHistory_(data, 'Session started', 'customer');
    var nm = str_(name, 80) || (shop && shop.found ? shop.customer : '');
    var row = [cell_(order), cell_(nm), "'" + fmtPhone_(phone), cell_(shop && shop.found && validEmail_(shop.email) ? shop.email : ''),
      'Draft', '', packData_(data), '', now, now, ''];
    sheet_().appendRow(row);
    clear_(lockKey);
    return toObj_(row, false);
  });
}

function saveSession(order, phone, payload, submit) {
  order = normOrder_(order);
  payload = payload || {};
  var items = (payload.items || []).slice(0, MAX_ITEMS).map(cleanItem_);
  var email = str_(payload.email, 120);
  if (email && !validEmail_(email)) throw new Error('Please check your email address.');
  if (submit) {
    if (!items.length) throw new Error('Please add at least one item.');
    if (!str_(payload.name, 80)) throw new Error('Please add your name.');
  }
  var res = withLock_(function () {
    var f = find_(order);
    if (!f) throw new Error('Session not found. Please start again.');
    if (!phoneMatch_(f.v[2], phone)) throw new Error('Phone number does not match this order.');
    if (LOCKED.indexOf(f.v[4]) > -1) {
      throw new Error('This order is already ' + String(f.v[4]).toLowerCase() + ' and can no longer be edited. Please message us on WhatsApp.');
    }
    var data = data_(f.v);
    var now = new Date();
    var status = submit ? 'Submitted' : (f.v[4] || 'Draft');
    data.items = items;
    data.notes = str_(payload.notes, 1000);
    if (submit) addHistory_(data, f.v[4] === 'Submitted' ? 'Design re-submitted' : 'Design submitted', 'customer');
    var sh = sheet_();
    sh.getRange(f.row, 2, 1, 10).setValues([[
      cell_(str_(payload.name, 80) || f.v[1]),
      "'" + fmtPhone_(f.v[2]),
      cell_(email),
      status,
      cell_(summary_(items)),
      packData_(data),
      f.v[7],
      f.v[8] || now,
      now,
      submit ? now : f.v[10]
    ]]);
    return toObj_(sh.getRange(f.row, 1, 1, HEAD.length).getValues()[0], false);
  });
  if (submit) notifySubmitted_(res);
  return res;
}

function uploadArt(order, phone, fileName, dataUrl) {
  order = normOrder_(order);
  var f = find_(order);
  if (!f || !phoneMatch_(f.v[2], phone)) throw new Error('Session not found.');
  if (LOCKED.indexOf(f.v[4]) > -1) throw new Error('This order can no longer be edited.');
  if (bump_('up:' + order, 3600) > UPLOADS_PER_ORDER_HOUR) throw new Error('Too many uploads. Please try again later.');
  var m = /^data:(image\/(png|jpeg|webp)|application\/pdf);base64,(.+)$/.exec(dataUrl || '');
  if (!m) throw new Error('Please upload a PNG, JPG, WEBP or PDF file.');
  var bytes = Utilities.base64Decode(m[3]);
  if (bytes.length > MAX_UPLOAD) throw new Error('File is larger than 8 MB.');
  var safeName = str_(fileName, 80).replace(/[\\\/:*?"<>|]/g, '-') || 'artwork';
  var file = folder_(UPLOAD_FOLDER).createFile(Utilities.newBlob(bytes, m[1], order + ' - ' + safeName));
  return { url: file.getUrl(), name: file.getName() };
}

/* ================= admin API ================= */
function checkAdmin_(key) {
  var real = props_().getProperty('ADMIN_KEY');
  if (!real) throw new Error('Set ADMIN_KEY in Script properties first.');
  if (count_('admin-tries') >= ADMIN_TRIES) throw new Error('Too many wrong codes. Admin sign-in is paused for 15 minutes.');
  if (String(key) !== real) {
    bump_('admin-tries', ADMIN_LOCK_S);
    throw new Error('Wrong admin passcode.');
  }
}

function adminList(key) {
  checkAdmin_(key);
  clear_('admin-tries');
  var vals = sheet_().getDataRange().getValues();
  var out = [];
  for (var i = 1; i < vals.length; i++) if (vals[i][0] !== '') out.push(toObj_(vals[i], true));
  out.sort(function (a, b) { return (b.updated || '').localeCompare(a.updated || ''); });
  return out;
}

// patch: { status?, adminNotes?, notify? }  notify = email the customer about this change
function adminUpdate(key, order, patch) {
  checkAdmin_(key);
  order = normOrder_(order);
  patch = patch || {};
  if (patch.status != null && STATUSES.indexOf(String(patch.status)) < 0) throw new Error('Unknown status.');
  var before;
  var res = withLock_(function () {
    var f = find_(order);
    if (!f) throw new Error('Order not found.');
    before = f.v[4];
    var data = data_(f.v);
    var sh = sheet_();
    if (patch.status != null && patch.status !== f.v[4]) {
      sh.getRange(f.row, 5).setValue(String(patch.status));
      addHistory_(data, 'Status: ' + f.v[4] + ' → ' + patch.status, 'admin');
    }
    if (patch.adminNotes != null && String(patch.adminNotes) !== String(f.v[7] || '')) {
      sh.getRange(f.row, 8).setValue(cell_(str_(patch.adminNotes, 2000)));
      addHistory_(data, 'Admin notes updated', 'admin');
    }
    sh.getRange(f.row, 7).setValue(packData_(data));
    sh.getRange(f.row, 10).setValue(new Date());
    return toObj_(sh.getRange(f.row, 1, 1, HEAD.length).getValues()[0], true);
  });
  if (patch.notify && patch.status && patch.status !== before) res.emailed = notifyStatus_(res);
  return res;
}

function adminSaveSettings(key, s) {
  checkAdmin_(key);
  s = s || {};
  var json = JSON.stringify({ tpl: s.tpl || {}, pos: s.pos || {} });
  if (json.length > 8500) throw new Error('Settings too large.');
  props_().setProperty('SETTINGS', json);
  return settings_();
}

/* ---------- notification preferences ---------- */
function prefs_() {
  var p = {};
  try { p = JSON.parse(props_().getProperty('PREFS') || '{}') || {}; } catch (e) {}
  return { notifyEmail: p.notifyEmail != null ? p.notifyEmail : DEFAULT_NOTIFY, emailCustomers: p.emailCustomers !== false };
}
function adminGetPrefs(key) {
  checkAdmin_(key);
  var p = prefs_();
  p.shopify = !!(props_().getProperty('SHOPIFY_STORE') && props_().getProperty('SHOPIFY_TOKEN'));
  try { p.mailQuota = MailApp.getRemainingDailyQuota(); } catch (e) { p.mailQuota = null; }
  return p;
}
function adminSavePrefs(key, p) {
  checkAdmin_(key);
  p = p || {};
  var list = String(p.notifyEmail || '').split(/[,;\s]+/).filter(String);
  list.forEach(function (e) { if (!validEmail_(e)) throw new Error('"' + e + '" is not a valid email address.'); });
  props_().setProperty('PREFS', JSON.stringify({ notifyEmail: list.join(','), emailCustomers: p.emailCustomers !== false }));
  return adminGetPrefs(key);
}

function adminSaveTemplate(key, t) {
  checkAdmin_(key);
  if (!t || !t.name) throw new Error('Give the template a name.');
  if (!/^data:image\/(png|jpeg|webp);base64,/.test(t.img || '')) throw new Error('Add the template picture.');
  if (t.img.length > 48000) throw new Error('Picture too large; use a smaller image.');
  return withLock_(function () {
    var sh = tplSheet_();
    var id = t.id ? str_(t.id, 30) : ('c' + new Date().getTime().toString(36));
    var row = [id, cell_(str_(t.name, 60)), cell_(str_(t.tag, 60)),
      JSON.stringify(t.fields || []), JSON.stringify(t.products || []), t.on !== false, t.img, new Date()];
    var vals = sh.getDataRange().getValues();
    for (var i = 1; i < vals.length; i++) {
      if (String(vals[i][0]) === id) { sh.getRange(i + 1, 1, 1, row.length).setValues([row]); return customTemplates_(); }
    }
    sh.appendRow(row);
    return customTemplates_();
  });
}

function adminDeleteTemplate(key, id) {
  checkAdmin_(key);
  return withLock_(function () {
    var sh = tplSheet_(), vals = sh.getDataRange().getValues();
    for (var i = vals.length - 1; i >= 1; i--) if (String(vals[i][0]) === String(id)) sh.deleteRow(i + 1);
    return customTemplates_();
  });
}

// Saves a laser-ready SVG to Drive and returns its link
function adminSaveFile(key, name, content) {
  checkAdmin_(key);
  content = String(content || '');
  if (content.length > 5 * 1024 * 1024) throw new Error('File too large.');
  var file = folder_(LASER_FOLDER).createFile(str_(name, 100).replace(/[\\\/:*?"<>|]/g, '-'), content, 'image/svg+xml');
  return { url: file.getUrl(), name: file.getName() };
}

// Saves the 1000x1000 mockup PNG to Drive and returns its link
function adminSaveImage(key, name, dataUrl) {
  checkAdmin_(key);
  var m = /^data:image\/png;base64,(.+)$/.exec(dataUrl || '');
  if (!m) throw new Error('Unsupported picture.');
  var bytes = Utilities.base64Decode(m[1]);
  if (bytes.length > 15 * 1024 * 1024) throw new Error('Picture too large.');
  var file = folder_(MOCKUP_FOLDER).createFile(Utilities.newBlob(bytes, 'image/png', str_(name, 120).replace(/[\\\/:*?"<>|]/g, '-')));
  return { url: file.getUrl(), name: file.getName() };
}

// Changes the admin code. The current code must be given again; the new one replaces ADMIN_KEY.
function adminChangeKey(key, newKey) {
  checkAdmin_(key);
  newKey = String(newKey || '').trim();
  if (newKey.length < 8) throw new Error('The new code needs at least 8 characters.');
  if (newKey === String(key)) throw new Error('The new code is the same as the current one.');
  props_().setProperty('ADMIN_KEY', newKey);
  return true;
}

function adminDelete(key, order) {
  checkAdmin_(key);
  order = normOrder_(order);
  return withLock_(function () {
    var f = find_(order);
    if (f) sheet_().deleteRow(f.row);
    return true;
  });
}

/* ================= templates & settings storage ================= */
function settings_() {
  var raw = props_().getProperty('SETTINGS');
  try { return raw ? JSON.parse(raw) : {}; } catch (e) { return {}; }
}
function tplSheet_() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(TPL_SHEET);
  if (!sh) {
    sh = ss.insertSheet(TPL_SHEET);
    sh.appendRow(TPL_HEAD);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, TPL_HEAD.length).setFontWeight('bold');
  }
  return sh;
}
function customTemplates_() {
  var vals = tplSheet_().getDataRange().getValues(), out = [];
  for (var i = 1; i < vals.length; i++) {
    var v = vals[i];
    if (!v[0]) continue;
    var f = [], p = [];
    try { f = JSON.parse(v[3] || '[]'); } catch (e) {}
    try { p = JSON.parse(v[4] || '[]'); } catch (e) {}
    out.push({ id: String(v[0]), name: String(v[1]).replace(/^'/, ''), tag: String(v[2]).replace(/^'/, ''), fields: f, products: p, on: v[5] !== false, img: v[6] });
  }
  return out;
}
function folder_(name) {
  var it = DriveApp.getFoldersByName(name);
  return it.hasNext() ? it.next() : DriveApp.createFolder(name);
}

/* ================= email ================= */
function itemsHtml_(s) {
  return '<table cellpadding="6" style="border-collapse:collapse;font:14px Arial,sans-serif">' +
    (s.items || []).map(function (it, i) {
      return '<tr><td valign="top"><b>Item ' + (i + 1) + '</b></td><td>' +
        esc_([it.productName, it.colour].filter(String).join(' · ')) + '<br>' +
        esc_([it.templateName, it.positionName].filter(String).join(' · ')) + '<br>' +
        '<b>' + esc_(it.text || '') + '</b>' + (it.notes ? '<br><i>' + esc_(it.notes) + '</i>' : '') + '</td></tr>';
    }).join('') + '</table>';
}
function link_(order, admin) {
  var u = webUrl_();
  if (!u) return '';
  // Your own address (Render) has a short /admin page; the Google address uses ?page=admin.
  if (admin) return u + (u.indexOf('script.google.com') > -1 ? '?page=admin' : '/admin');
  return u + '?order=' + encodeURIComponent(order);
}
function send_(to, subject, html, replyTo) {
  try {
    if (MailApp.getRemainingDailyQuota() < 1) { logError_('mail', 'daily quota used up'); return false; }
    var o = { to: to, subject: subject, htmlBody: html, name: SHOP_NAME };
    if (replyTo) o.replyTo = replyTo;
    MailApp.sendEmail(o);
    return true;
  } catch (e) { logError_('mail', e); return false; }
}
function notifySubmitted_(s) {
  var p = prefs_();
  if (p.notifyEmail) {
    send_(p.notifyEmail, 'New engraving design · Order #' + s.order + (s.name ? ' · ' + s.name : ''),
      '<div style="font:14px Arial,sans-serif"><p><b>' + esc_(s.name || 'A customer') + '</b> submitted the engraving design for order <b>#' + esc_(s.order) + '</b>.</p>' +
      '<p>Phone: ' + esc_(s.phone) + (s.email ? '<br>Email: ' + esc_(s.email) : '') + '</p>' + itemsHtml_(s) +
      (s.notes ? '<p>Notes: ' + esc_(s.notes) + '</p>' : '') +
      (link_(s.order, true) ? '<p><a href="' + link_(s.order, true) + '">Open the admin panel</a></p>' : '') + '</div>',
      validEmail_(s.email) ? s.email : '');
  }
  if (p.emailCustomers && validEmail_(s.email)) {
    send_(s.email, 'We received your engraving design · Order #' + s.order,
      '<div style="font:14px Arial,sans-serif"><p>Hi ' + esc_(s.name || '') + ',</p>' +
      '<p>Thank you! We received the engraving design for your MYC STORES order <b>#' + esc_(s.order) + '</b>. We will check it and confirm before we start engraving.</p>' +
      itemsHtml_(s) +
      (link_(s.order) ? '<p>You can still change your design until we approve it: <a href="' + link_(s.order) + '">open your design</a>.</p>' : '') +
      '<p>Questions? WhatsApp us at +1 (868) 266-9037 or reply to this email.</p><p>MYC STORES</p></div>',
      p.notifyEmail ? String(p.notifyEmail).split(',')[0] : DEFAULT_NOTIFY);
  }
}
var STATUS_MAIL = {
  'Changes requested': ['Please update your engraving design', 'We need a small change to your engraving design before we can start.'],
  'Approved': ['Your engraving design is approved', 'Your engraving design is approved and will go to the laser soon.'],
  'Ready': ['Your engraved item is ready', 'Your engraved item is ready. We will be in touch about delivery or pickup.'],
  'Completed': ['Thank you for your order', 'Your engraving order is complete. Thank you for shopping with MYC STORES!']
};
function notifyStatus_(s) {
  var p = prefs_(), m = STATUS_MAIL[s.status];
  if (!m || !p.emailCustomers || !validEmail_(s.email)) return false;
  return send_(s.email, m[0] + ' · Order #' + s.order,
    '<div style="font:14px Arial,sans-serif"><p>Hi ' + esc_(s.name || '') + ',</p><p>' + m[1] + '</p>' +
    (s.status === 'Changes requested' && s.adminNotes ? '<p style="background:#fff7ed;padding:10px;border-radius:6px"><b>Our note:</b> ' + esc_(s.adminNotes) + '</p>' : '') +
    (s.status === 'Changes requested' && link_(s.order) ? '<p><a href="' + link_(s.order) + '">Update your design</a> (sign in with the phone number on your order).</p>' : '') +
    itemsHtml_(s) + '<p>Questions? WhatsApp us at +1 (868) 266-9037.</p><p>MYC STORES</p></div>',
    p.notifyEmail ? String(p.notifyEmail).split(',')[0] : DEFAULT_NOTIFY);
}

/* ================= Shopify (optional) ================= */
// Returns null when Shopify is not set up, {found:false} when the order does not exist,
// or {found:true, name, phones[], email, customer, cancelled, created, lines[]}.
function shopifyOrder_(order) {
  var p = props_();
  var store = String(p.getProperty('SHOPIFY_STORE') || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  var token = p.getProperty('SHOPIFY_TOKEN');
  if (!store || !token) return null;
  var ver = p.getProperty('SHOPIFY_API_VERSION') || SHOPIFY_API_VERSION;
  var q = 'query($q:String!){orders(first:5,query:$q){nodes{name createdAt cancelledAt email phone ' +
    'customer{firstName lastName defaultPhoneNumber{phoneNumber} defaultEmailAddress{emailAddress}} ' +
    'shippingAddress{phone name} billingAddress{phone} lineItems(first:30){nodes{title variantTitle quantity}}}}}';
  var res = UrlFetchApp.fetch('https://' + store + '/admin/api/' + ver + '/graphql.json', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'X-Shopify-Access-Token': token },
    payload: JSON.stringify({ query: q, variables: { q: 'name:' + order } })
  });
  var code = res.getResponseCode();
  if (code !== 200) throw new Error('Shopify HTTP ' + code);
  var j = JSON.parse(res.getContentText());
  if (j.errors) throw new Error('Shopify: ' + JSON.stringify(j.errors).slice(0, 200));
  var nodes = (j.data && j.data.orders && j.data.orders.nodes) || [];
  var n = nodes.filter(function (x) { return normOrder_(x.name) === order; })[0];
  if (!n) return { found: false };
  var c = n.customer || {};
  var phones = [n.phone, c.defaultPhoneNumber && c.defaultPhoneNumber.phoneNumber,
    n.shippingAddress && n.shippingAddress.phone, n.billingAddress && n.billingAddress.phone].filter(function (x) { return digits_(x).length >= 7; });
  return {
    found: true, name: n.name, phones: phones, cancelled: !!n.cancelledAt, created: n.createdAt,
    email: n.email || (c.defaultEmailAddress && c.defaultEmailAddress.emailAddress) || '',
    customer: [c.firstName, c.lastName].filter(String).join(' ') || (n.shippingAddress && n.shippingAddress.name) || '',
    lines: ((n.lineItems && n.lineItems.nodes) || []).map(function (l) {
      return l.quantity + ' × ' + l.title + (l.variantTitle ? ' (' + l.variantTitle + ')' : '');
    }).slice(0, 30)
  };
}
