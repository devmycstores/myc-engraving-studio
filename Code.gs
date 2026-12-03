/**
 * MYC STORES – Engraving Portal (Google Apps Script backend)
 * Storage: the "Sessions" sheet in the spreadsheet this script is bound to.
 * Admin passcode: Project Settings → Script properties → ADMIN_KEY
 */

var SHEET = 'Sessions';
var HEAD = ['Order', 'Name', 'Phone', 'Email', 'Status', 'Summary', 'Data',
            'Admin notes', 'Created', 'Updated', 'Submitted'];
var LOCKED = ['Approved', 'Engraving', 'Ready', 'Completed'];
var UPLOAD_FOLDER = 'MYC Engraving Uploads';
var LASER_FOLDER = 'MYC Engraving Laser Files';
var MOCKUP_FOLDER = 'MYC Engraving Mockups';
var TPL_SHEET = 'Templates';
var TPL_HEAD = ['Id', 'Name', 'Label', 'Fields', 'Products', 'Offered', 'Image', 'Created'];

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

/* ---------- helpers ---------- */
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
function normOrder_(o) { return String(o || '').replace(/[#\s]/g, '').toUpperCase().slice(0, 20); }
function digits_(p) { return String(p || '').replace(/\D/g, ''); }
function last4_(p) { return digits_(p).slice(-4); }
// 868 555 0123 / 555 0123 / 1-868-555-0123 -> +18685550123
function fmtPhone_(p) {
  var d = digits_(p);
  if (d.length === 7) d = '1868' + d;
  else if (d.length === 10 && d.indexOf('868') === 0) d = '1' + d;
  return d.length >= 10 ? '+' + d : String(p || '').trim();
}

function find_(order) {
  var sh = sheet_();
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (normOrder_(vals[i][0]) === order) return { row: i + 1, v: vals[i] };
  }
  return null;
}
function toObj_(v, withAdmin) {
  var data = {};
  try { data = JSON.parse(v[6] || '{}'); } catch (e) {}
  var o = {
    order: String(v[0]), name: v[1], phone: String(v[2]), email: v[3], status: v[4],
    items: data.items || [], notes: data.notes || '',
    adminNotes: v[7] || '',
    created: v[8] ? new Date(v[8]).toISOString() : '',
    updated: v[9] ? new Date(v[9]).toISOString() : '',
    submitted: v[10] ? new Date(v[10]).toISOString() : ''
  };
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
function checkAdmin_(key) {
  var real = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!real) throw new Error('Set ADMIN_KEY in Script properties first.');
  if (String(key) !== real) throw new Error('Wrong admin passcode.');
}
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ---------- customer API ---------- */
function getConfig() {
  return { url: ScriptApp.getService().getUrl(), settings: settings_(), custom: customTemplates_() };
}

/* ---------- template & position settings ---------- */
function settings_() {
  var raw = PropertiesService.getScriptProperties().getProperty('SETTINGS');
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
    out.push({ id: String(v[0]), name: v[1], tag: v[2], fields: f, products: p, on: v[5] !== false, img: v[6] });
  }
  return out;
}

function openSession(order, phone, name) {
  order = normOrder_(order);
  if (!order) throw new Error('Please enter your order number.');
  if (last4_(phone).length < 4) throw new Error('Please enter the phone number used on your order.');
  return withLock_(function () {
    var f = find_(order);
    if (f) {
      if (last4_(f.v[2]) !== last4_(phone)) {
        throw new Error('That phone number does not match this order. Message us on WhatsApp if you need help.');
      }
      return toObj_(f.v, false);
    }
    var now = new Date();
    var row = [order, name || '', "'" + fmtPhone_(phone), '', 'Draft', '', JSON.stringify({ items: [], notes: '' }), '', now, now, ''];
    sheet_().appendRow(row);
    return toObj_(row, false);
  });
}

function saveSession(order, phone, payload, submit) {
  order = normOrder_(order);
  return withLock_(function () {
    var f = find_(order);
    if (!f) throw new Error('Session not found. Please start again.');
    if (last4_(f.v[2]) !== last4_(phone)) throw new Error('Phone number does not match this order.');
    if (LOCKED.indexOf(f.v[4]) > -1) {
      throw new Error('This order is already ' + f.v[4].toLowerCase() + ' and can no longer be edited. Please message us on WhatsApp.');
    }
    var items = (payload.items || []).slice(0, 10);
    var now = new Date();
    var status = submit ? 'Submitted' : (f.v[4] === 'Draft' ? 'Draft' : f.v[4]);
    var sh = sheet_();
    sh.getRange(f.row, 2, 1, 10).setValues([[
      String(payload.name || f.v[1]).slice(0, 80),
      "'" + fmtPhone_(payload.phone || f.v[2]).slice(0, 30),
      String(payload.email || '').slice(0, 120),
      status,
      summary_(items),
      JSON.stringify({ items: items, notes: String(payload.notes || '').slice(0, 1000) }),
      f.v[7],
      f.v[8] || now,
      now,
      submit ? now : f.v[10]
    ]]);
    return toObj_(sh.getRange(f.row, 1, 1, HEAD.length).getValues()[0], false);
  });
}

function uploadArt(order, phone, fileName, dataUrl) {
  order = normOrder_(order);
  var f = find_(order);
  if (!f || last4_(f.v[2]) !== last4_(phone)) throw new Error('Session not found.');
  var m = /^data:([\w\/+.-]+);base64,(.+)$/.exec(dataUrl || '');
  if (!m) throw new Error('Unsupported file.');
  var bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > 8 * 1024 * 1024) throw new Error('File is larger than 8 MB.');
  var folders = DriveApp.getFoldersByName(UPLOAD_FOLDER);
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(UPLOAD_FOLDER);
  var file = folder.createFile(Utilities.newBlob(bytes, m[1], order + ' - ' + String(fileName).slice(0, 80)));
  return { url: file.getUrl(), name: file.getName() };
}

/* ---------- admin API ---------- */
function adminList(key) {
  checkAdmin_(key);
  var vals = sheet_().getDataRange().getValues();
  var out = [];
  for (var i = 1; i < vals.length; i++) if (vals[i][0] !== '') out.push(toObj_(vals[i], true));
  out.sort(function (a, b) { return (b.updated || '').localeCompare(a.updated || ''); });
  return out;
}

function adminUpdate(key, order, patch) {
  checkAdmin_(key);
  order = normOrder_(order);
  return withLock_(function () {
    var f = find_(order);
    if (!f) throw new Error('Order not found.');
    var sh = sheet_();
    if (patch.status != null) sh.getRange(f.row, 5).setValue(String(patch.status));
    if (patch.adminNotes != null) sh.getRange(f.row, 8).setValue(String(patch.adminNotes).slice(0, 2000));
    sh.getRange(f.row, 10).setValue(new Date());
    return toObj_(sh.getRange(f.row, 1, 1, HEAD.length).getValues()[0], true);
  });
}

function adminSaveSettings(key, s) {
  checkAdmin_(key);
  var json = JSON.stringify({ tpl: s.tpl || {}, pos: s.pos || {} });
  if (json.length > 8500) throw new Error('Settings too large.');
  PropertiesService.getScriptProperties().setProperty('SETTINGS', json);
  return settings_();
}

function adminSaveTemplate(key, t) {
  checkAdmin_(key);
  if (!t || !t.name) throw new Error('Give the template a name.');
  if (!/^data:image\/(png|jpeg|webp);base64,/.test(t.img || '')) throw new Error('Add the template picture.');
  if (t.img.length > 48000) throw new Error('Picture too large; use a smaller image.');
  return withLock_(function () {
    var sh = tplSheet_();
    var id = t.id || ('c' + new Date().getTime().toString(36));
    var row = [id, String(t.name).slice(0, 60), String(t.tag || '').slice(0, 60),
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
  var folders = DriveApp.getFoldersByName(LASER_FOLDER);
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(LASER_FOLDER);
  var file = folder.createFile(String(name).slice(0, 100), String(content), 'image/svg+xml');
  return { url: file.getUrl(), name: file.getName() };
}

// Saves the 1000x1000 mockup PNG to Drive (folder "MYC Engraving Mockups") and returns its link
function adminSaveImage(key, name, dataUrl) {
  checkAdmin_(key);
  var m = /^data:image\/png;base64,(.+)$/.exec(dataUrl || '');
  if (!m) throw new Error('Unsupported picture.');
  var folders = DriveApp.getFoldersByName(MOCKUP_FOLDER);
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(MOCKUP_FOLDER);
  var file = folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[1]), 'image/png', String(name).slice(0, 120)));
  return { url: file.getUrl(), name: file.getName() };
}

// Changes the admin code. The current code must be given again; the new one replaces ADMIN_KEY.
function adminChangeKey(key, newKey) {
  checkAdmin_(key);
  newKey = String(newKey || '').trim();
  if (newKey.length < 8) throw new Error('The new code needs at least 8 characters.');
  if (newKey === String(key)) throw new Error('The new code is the same as the current one.');
  PropertiesService.getScriptProperties().setProperty('ADMIN_KEY', newKey);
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
