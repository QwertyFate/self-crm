// CLIENT (static + pure-function) tests: the admin console's "Automatic backups" section (AUTO_BACKUP_CHANGES
// Part 1, 2026-12-08; public/admin.html, routes/admin-backups.js, utils/backup-schedule.js).
//
// Part 2 (2026-12-08): "Saved backups" under the lines — the files in the server's folder, newest first, each
// with Download and Delete.
//
// The page's own functions are sliced out of admin.html and run against a stand-in document and server.
// Not a browser: that the section sits and looks right is not shown here.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceFn, loadFns } = require('../helpers/client-fn');

const html   = read('public/admin.html');
const panel  = html.slice(html.indexOf('<div id="tab-provisioning"'), html.indexOf('<!-- /#tab-provisioning -->'));
const inline = html.slice(html.lastIndexOf('<script>'), html.lastIndexOf('</script>'));
const section = panel.slice(panel.indexOf('<div class="section" id="bak-section">'), panel.indexOf('<div class="section" id="imp-section">'));
const flat = section.replace(/\s+/g, ' ');

const DAILY = { on: true, every: 1, unit: 'days', at: '02:00', keep: 14 };
const INFO = (patch = {}) => ({ settings: DAILY, last: null, failed: null, prune_error: null, next: null, running: false,
  server: { clock: '2026-12-08 14:32', zone: 'UTC+01:00', host: 'server-a' }, folder: { path: '/srv/crm/data/backups', kept: 0, bytes: 0, error: null, files: [] }, worker: true, ...patch });
const FILE = (day, bytes = 3250586) => ({ name: `upgrads-crm-backup-2026-12-0${day}-0100.tar.gz`, bytes, saved_at: `2026-12-0${day}T01:00:00.000Z`, clock: `2026-12-0${day} 02:00` });
const KEPT = (...files) => ({ path: '/srv/crm/data/backups', kept: files.length, bytes: files.reduce((n, f) => n + f.bytes, 0), error: null, files });
const LAST = { at: '2026-12-08T01:00:00.000Z', clock: '2026-12-08 02:00', file: 'upgrads-crm-backup-2026-12-08-0100.tar.gz', bytes: 3250586, tables: 62, rows: 4812, host: 'server-a' };

describe('the section and what the page says about it', () => {
  test('in the Provisioning tab, between the workspace list (with its "Back up" button) and the import', () => {
    assert.ok(panel.indexOf('id="backup-btn"') < panel.indexOf('id="bak-section"') && panel.indexOf('id="bak-section"') < panel.indexOf('id="imp-section"'));
    assert.equal(html.split('id="bak-section"').length, 2, 'once in the page');
    assert.match(flat, /<h2 style="margin: 0;">Automatic backups<\/h2> <button class="prov-copy-btn" onclick="loadBackups\(\)">Refresh<\/button>/);
  });
  test('the form: on/off, every N days or weeks, the time of day, how many are kept, Save', () => {
    assert.match(flat, /<label class="prov-check" style="margin-bottom: 16px;"><input type="checkbox" id="bak-on" \/> Make backups automatically<\/label>/);
    assert.match(flat, /<label for="bak-every">Every<\/label> <div class="bak-every"> <input type="number" id="bak-every" min="1" max="365" step="1" inputmode="numeric" \/> <select id="bak-unit" aria-label="Days or weeks"><option value="days">days<\/option><option value="weeks">weeks<\/option><\/select>/);
    assert.match(flat, /<label for="bak-at">At \(the server's clock\)<\/label> <input type="time" id="bak-at" \/>/);
    assert.match(flat, /<label for="bak-keep">Keep the last<\/label> <input type="number" id="bak-keep" min="1" max="365" step="1" inputmode="numeric" \/>/);
    assert.match(flat, /<button class="btn btn-primary" id="bak-save" onclick="saveBackupSettings\(this\)">Save<\/button> <div id="bak-error" style="margin-top: 14px"><\/div> <div id="bak-status" style="margin-top: 14px"><p class="prov-hint">Loading…<\/p><\/div> <h3 style="margin: 22px 0 4px 0; font-size: 15px;">Saved backups<\/h3> <div id="bak-files"><\/div> <\/div>/);
    for (const id of ['bak-on', 'bak-every', 'bak-unit', 'bak-at', 'bak-keep', 'bak-save', 'bak-error', 'bak-status', 'bak-files']) assert.equal(html.split(`id="${id}"`).length, 2, id);
  });
  test('the page says what happens, where the files are, and that the folder is as sensitive as the database', () => {
    for (const said of [/The server makes the same file as <strong>Back up<\/strong> by itself, on the schedule set here, and keeps it in a folder on its own disk\./,
      /Beyond the number kept, the oldest file is deleted\./, /The first backup is made within a minute of switching this on\./, /Nothing in the database is changed\./,
      /The saved backups are listed below: <strong>Download<\/strong> puts a copy on this computer — the only copy that does not depend on the server's disk — <strong>Restore…<\/strong> checks one for "Restore a backup" below, which brings it back into an empty database only — and <strong>Delete<\/strong> removes one from the server\./,
      /<strong>The files hold every password hash and every connection of every workspace: the folder is as sensitive as the database\.<\/strong>/]) assert.match(flat, said);
  });
  test('it is loaded with its tab, beside the workspace list', () => {
    const tab = sliceFn(inline, 'showAdminTab', 'admin.html');
    assert.match(tab, /if \(name === 'provisioning'\) loadProvisionList\(\);\s+if \(name === 'provisioning'\) loadBackups\(\);/);
  });
  test('its own few styles, and nothing of the "Back up" button\'s was touched', () => {
    for (const rule of ['.bak-every { display: flex; gap: 8px; }', '.bak-every input { flex: 1 1 0; min-width: 0; }', '.bak-every select { flex: 0 0 auto; width: auto; }', '#bak-status p { margin: 0 0 6px 0; }', '.bak-bad { color: #b91c1c; font-weight: 600; }'])
      assert.ok(html.includes(rule), rule);
    assert.match(panel, /<button class="prov-copy-btn" id="backup-btn" onclick="backupDatabase\(this\)">Back up<\/button>/);
  });
});

// The page's functions over a stand-in document: the five inputs, the two boxes, the tab, a recorded server.
const ENV = `
  const API_BASE = '/api/admin';
  const el = id => (els[id] = els[id] || { id, value: '', checked: false, innerHTML: '', disabled: false, classList: { contains: c => c === 'hidden' && id === 'tab-provisioning' && tabHidden } });
  const els = {}; let tabHidden = false;
  const document = { getElementById: id => el(id) };
  const asked = [], said = [], timers = [], cleared = [], questions = [], savedFiles = [];
  let answer = null, yes = true;
  function confirm(text) { questions.push(text); return yes; }
  async function saveDownload(res, fallback) { savedFiles.push(fallback); return res.name || fallback; }
  const setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  const clearTimeout = id => { cleared.push(id); };
  function showMessage(text, type) { said.push([text, type]); }
  function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  async function fetch(url, init) {
    asked.push([url, init ? { ...init, body: init.body ? JSON.parse(init.body) : undefined } : null, el('bak-save').disabled]);
    const a = typeof answer === 'function' ? answer() : answer;
    if (a instanceof Error) throw a;
    return { ok: a.status === 200, status: a.status, name: a.name, json: async () => { if (a.body === undefined) throw new Error('no json'); return a.body; } };
  }
  function __yes(v) { yes = v; }
  function __btn(name, text) { return { dataset: { name }, textContent: text, disabled: false }; }
  function __answer(a) { answer = a; }
  function __hide(h) { tabHidden = h; }
  function __el(id) { return el(id); }
  function __form(v) { el('bak-on').checked = v.on; el('bak-every').value = v.every; el('bak-unit').value = v.unit; el('bak-at').value = v.at; el('bak-keep').value = v.keep; }
  function __now() { return { asked: asked.splice(0), said: said.splice(0), timers: timers.map(t => t.ms), cleared: cleared.splice(0), status: el('bak-status').innerHTML, error: el('bak-error').innerHTML,
    files: el('bak-files').innerHTML, questions: questions.splice(0), savedFiles: savedFiles.splice(0),
    form: { on: el('bak-on').checked, every: el('bak-every').value, unit: el('bak-unit').value, at: el('bak-at').value, keep: el('bak-keep').value } }; }
  async function __fire() { const t = timers.shift(); await t.fn(); }`;
const NAMES = ['loadBackups', 'showBackups', 'fillBackupForm', 'backupForm', 'backupSize', 'backupStatusHtml', 'saveBackupSettings', 'backupFilesHtml', 'downloadBackupFile', 'deleteBackupFile'];
const page = () => loadFns('public/admin.html', NAMES, { state: { backupWatch: null }, extra: ENV, expose: ['__answer', '__hide', '__el', '__form', '__now', '__fire', '__yes', '__btn'] });
const lines = html => [...html.matchAll(/<p class="prov-hint( bak-bad)?">(.*?)<\/p>/g)].map(m => (m[1] ? '! ' : '') + m[2]);

describe('the form', () => {
  test('filled from what the server has saved', () => {
    const F = page(); F.fillBackupForm({ on: true, every: 2, unit: 'weeks', at: '23:30', keep: 5 });
    assert.deepEqual(F.__now().form, { on: true, every: 2, unit: 'weeks', at: '23:30', keep: 5 });
    F.fillBackupForm({ on: false, every: 1, unit: 'days', at: '02:00', keep: 14 });
    assert.equal(F.__now().form.on, false);
    F.fillBackupForm({ on: 'yes', every: 1, unit: 'days', at: '02:00', keep: 14 });
    assert.equal(F.__now().form.on, false, 'only a real true ticks the box');
  });
  test('read back with every value of its own kind: numbers as numbers, the box as true or false', () => {
    const F = page(); F.__form({ on: true, every: '3', unit: 'weeks', at: '23:30', keep: '7' });
    assert.deepEqual(F.backupForm(), { on: true, every: 3, unit: 'weeks', at: '23:30', keep: 7 });
  });
  test('what is no whole number is sent as what it is, so the server can refuse it — nothing is rounded or guessed', () => {
    const F = page(); F.__form({ on: false, every: '', unit: 'days', at: '', keep: '1.5' });
    assert.deepEqual(F.backupForm(), { on: false, every: 0, unit: 'days', at: '', keep: 1.5 });
    F.__form({ on: true, every: 'abc', unit: 'days', at: '02:00:00', keep: '14' });
    const f = F.backupForm();
    assert.ok(Number.isNaN(f.every));
    assert.equal(f.at, '02:00', 'a time field that hands back seconds: the hour and minute');
  });
});

describe('the lines under the form', () => {
  const F = page();
  const said = patch => lines(F.backupStatusHtml(INFO(patch)));
  const CLOCK = 'Times are the server\'s clock: it is now 2026-12-08 14:32 there (UTC+01:00). A file\'s name carries its time in UTC.';
  const FOLDER = 'Kept on this server: 0 of 14 (0 B) in <code>/srv/crm/data/backups</code>.';
  test('switched off, nothing made yet', () => {
    assert.deepEqual(said({ settings: { ...DAILY, on: false } }), ['No automatic backup has been made yet.', 'Automatic backups are off.', FOLDER, CLOCK]);
  });
  test('just switched on: the first one comes within a minute', () => {
    assert.deepEqual(said({ next: { at: '1970-01-01T00:00:00.000Z', clock: '1970-01-01 01:00', overdue: true } }), ['No automatic backup has been made yet.', '<strong>Next backup:</strong> within a minute.', FOLDER, CLOCK]);
  });
  test('after a backup: when, the file, its size, what is in it; the next one; what is kept', () => {
    assert.deepEqual(said({ last: LAST, next: { at: 'x', clock: '2026-12-09 02:00', overdue: false }, folder: { path: '/srv/crm/data/backups', kept: 5, bytes: 16252930, error: null } }), [
      '<strong>Last backup:</strong> 2026-12-08 02:00 — upgrads-crm-backup-2026-12-08-0100.tar.gz, 3.1 MB, 62 tables, 4,812 rows.',
      '<strong>Next backup:</strong> 2026-12-09 02:00.',
      'Kept on this server: 5 of 14 (15.5 MB) in <code>/srv/crm/data/backups</code>.', CLOCK]);
  });
  test('being made right now', () => {
    assert.deepEqual(said({ last: LAST, running: true, next: { at: 'x', clock: '2026-12-08 02:00', overdue: true } })[1], '<strong>A backup is being made right now.</strong>');
  });
  test('a failed attempt stands first, in the warning colour, with when it is tried again', () => {
    const out = said({ last: LAST, failed: { at: 'x', clock: '2026-12-09 02:00', error: 'the backup could not be written to the folder (ENOSPC)', retry_clock: '2026-12-09 03:00', host: 'server-a' }, next: { at: 'x', clock: '2026-12-09 03:00', overdue: false } });
    assert.deepEqual(out.slice(0, 3), ['! The last attempt failed (2026-12-09 02:00): the backup could not be written to the folder (ENOSPC) It is tried again at 2026-12-09 03:00.',
      '<strong>Last backup:</strong> 2026-12-08 02:00 — upgrads-crm-backup-2026-12-08-0100.tar.gz, 3.1 MB, 62 tables, 4,812 rows.', '<strong>Next backup:</strong> 2026-12-09 03:00.']);
  });
  test('…without "tried again" when the schedule is off, when there is no wait, or when this server makes none', () => {
    const failed = { at: 'x', clock: '2026-12-09 02:00', error: 'boom', retry_clock: '2026-12-09 03:00', host: 'a' };
    assert.equal(said({ settings: { ...DAILY, on: false }, failed })[0], '! The last attempt failed (2026-12-09 02:00): boom');
    assert.equal(said({ failed: { ...failed, retry_clock: null } })[0], '! The last attempt failed (2026-12-09 02:00): boom');
    assert.equal(said({ failed: { ...failed, clock: null } })[0], '! The last attempt failed (time unknown): boom It is tried again at 2026-12-09 03:00.');
    assert.equal(said({ worker: false, failed })[1], '! The last attempt failed (2026-12-09 02:00): boom');
  });
  test('old backups that could not be deleted, and a folder that cannot be read, are said in the warning colour', () => {
    assert.ok(said({ last: LAST, prune_error: 'permission denied' }).includes('! The older backups could not be deleted: permission denied'));
    assert.ok(said({ folder: { path: '/srv/x', kept: 0, bytes: 0, error: 'the folder of the backups could not be read (EACCES)' } }).includes('! The folder could not be read: the folder of the backups could not be read (EACCES) (<code>/srv/x</code>)'));
  });
  test('a server that makes none says so first, and promises no next backup', () => {
    const out = said({ worker: false, next: { at: 'x', clock: '2026-12-09 02:00', overdue: false } });
    assert.equal(out[0], '! This server does not make automatic backups: BACKUP_WORKER=0 is set in its <code>.env</code>.');
    assert.equal(out.some(l => l.includes('Next backup')), false);
  });
  test('a backup saved on another machine that runs against this database: said, with that machine\'s name', () => {
    assert.equal(said({ last: { ...LAST, host: 'justins-macbook' } })[0],
      '<strong>Last backup:</strong> 2026-12-08 02:00 — upgrads-crm-backup-2026-12-08-0100.tar.gz, 3.1 MB, 62 tables, 4,812 rows — saved on another machine (justins-macbook) that runs against this database: the file is in that machine\'s folder.');
    assert.equal(said({ last: { ...LAST, host: null } })[0].includes('another machine'), false);
  });
  test('whatever the server sends goes into the page as text', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const out = F.backupStatusHtml(INFO({ last: { ...LAST, file: evil, host: evil, clock: evil }, failed: { clock: evil, error: evil, retry_clock: evil }, prune_error: evil,
      next: { clock: evil, overdue: false }, folder: { path: evil, kept: 1, bytes: 1, error: null }, server: { clock: evil, zone: evil, host: 'x' } }));
    assert.equal(out.includes('<img'), false);
    assert.equal(F.backupStatusHtml(INFO({ folder: { path: evil, kept: 0, bytes: 0, error: evil } })).includes('<img'), false);
  });
  test('sizes: bytes, KB, MB — and a dash for what is no size', () => {
    assert.deepEqual([0, 1, 1023, 1024, 1536, 1048575, 1048576, 3250586, 5368709120].map(F.backupSize), ['0 B', '1 B', '1023 B', '1.0 KB', '1.5 KB', '1024.0 KB', '1.0 MB', '3.1 MB', '5120.0 MB']);
    assert.deepEqual([null, undefined, 'x', -1, NaN].map(F.backupSize), ['0 B', '—', '—', '—', '—']);
  });
});

describe('loading', () => {
  test('one GET; the form is filled and the lines are shown', async () => {
    const F = page(); F.__answer({ status: 200, body: INFO({ settings: { on: true, every: 2, unit: 'weeks', at: '23:30', keep: 5 } }) });
    await F.loadBackups();
    const now = F.__now();
    assert.deepEqual(now.asked, [['/api/admin/backups', null, false]]);
    assert.deepEqual(now.form, { on: true, every: 2, unit: 'weeks', at: '23:30', keep: 5 });
    assert.match(now.status, /No automatic backup has been made yet\./);
  });
  test('it cannot be loaded: the reason stands where the lines would, in the warning colour; the form is left alone', async () => {
    const F = page(); F.__form({ on: true, every: '9', unit: 'days', at: '05:00', keep: '2' });
    for (const [answer, text] of [[{ status: 401, body: { error: 'Admin access required' } }, 'Admin access required'], [{ status: 500, body: undefined }, 'The automatic backups could not be loaded.'],
      [{ status: 200, body: {} }, 'The automatic backups could not be loaded.'], [new Error('Failed to fetch'), 'Failed to fetch']]) {
      F.__answer(answer);
      await F.loadBackups();
      const now = F.__now();
      assert.deepEqual([now.status, now.form.every], [`<p class="prov-hint bak-bad">${text}</p>`, '9']);
    }
  });
});

describe('what the server answers goes into the page as text, also when it is a refusal', () => {
  test('a reason that holds markup is shown as it is written, in the lines and under the form', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    const F = page();
    F.__answer({ status: 500, body: { error: evil } });
    await F.loadBackups();
    assert.equal(F.__now().status, '<p class="prov-hint bak-bad">&lt;img src=x onerror=alert(1)&gt;</p>');
    await F.saveBackupSettings(F.__el('bak-save'));
    assert.equal(F.__now().error, '<div class="message error">&lt;img src=x onerror=alert(1)&gt;</div>');
  });
});

describe('saving', () => {
  test('one PUT with the form as JSON; the button is locked meanwhile; then the answer is shown and a message says on or off', async () => {
    const F = page(); F.__form({ on: true, every: '1', unit: 'days', at: '02:00', keep: '14' });
    F.__answer({ status: 200, body: INFO({ next: { at: 'x', clock: 'x', overdue: true } }) });
    const btn = F.__el('bak-save');
    await F.saveBackupSettings(btn);
    const now = F.__now();
    assert.deepEqual(now.asked, [['/api/admin/backups/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: DAILY }, true]]);
    assert.deepEqual([btn.disabled, now.said, now.error], [false, [['Automatic backups are on.', 'success']], '']);
    assert.match(now.status, /<strong>Next backup:<\/strong> within a minute\./);
    F.__answer({ status: 200, body: INFO({ settings: { ...DAILY, on: false } }) });
    await F.saveBackupSettings(btn);
    assert.deepEqual(F.__now().said, [['Automatic backups are off.', 'success']]);
  });
  test('refused: the server\'s reason stands under the form, nothing else changes, the button works again', async () => {
    const F = page(); F.__form({ on: true, every: '0', unit: 'days', at: '02:00', keep: '14' });
    F.__el('bak-status').innerHTML = 'the lines as they were';
    F.__answer({ status: 400, body: { error: '"Every" must be a whole number from 1 to 365 days.', code: 'settings', field: 'every' } });
    const btn = F.__el('bak-save');
    await F.saveBackupSettings(btn);
    const now = F.__now();
    assert.deepEqual([now.error, now.status, now.said, btn.disabled, now.form.every], ['<div class="message error">&quot;Every&quot; must be a whole number from 1 to 365 days.</div>', 'the lines as they were', [], false, '0']);
  });
  test('a save after a refusal clears the old reason first; no answer at all is a reason too', async () => {
    const F = page(); const btn = F.__el('bak-save');
    F.__answer(new Error('Failed to fetch'));
    await F.saveBackupSettings(btn);
    assert.equal(F.__now().error, '<div class="message error">Failed to fetch</div>');
    F.__answer({ status: 500, body: undefined });
    await F.saveBackupSettings(btn);
    assert.equal(F.__now().error, '<div class="message error">The settings could not be saved.</div>');
    F.__answer({ status: 200, body: INFO() });
    await F.saveBackupSettings(btn);
    assert.equal(F.__now().error, '');
  });
});

describe('watching while a backup is due or being made', () => {
  const DUE = INFO({ next: { at: 'x', clock: 'x', overdue: true } });
  test('due (or being made) and this tab open: the lines are read again in 15 seconds — without touching the form', async () => {
    const F = page();
    F.showBackups(DUE, true);
    assert.deepEqual(F.__now().timers, [15000]);
    F.__form({ on: true, every: '9', unit: 'weeks', at: '05:00', keep: '3' });   // someone is typing meanwhile
    F.__answer({ status: 200, body: INFO({ last: LAST, next: { at: 'x', clock: '2026-12-09 02:00', overdue: false } }) });
    await F.__fire();
    const now = F.__now();
    assert.deepEqual([now.asked.map(a => a[0]), now.form.every, now.timers], [['/api/admin/backups'], '9', []]);
    assert.match(now.status, /<strong>Last backup:<\/strong> 2026-12-08 02:00/);
  });
  test('it goes on while it is still due, and stops by itself once the backup is there', async () => {
    const F = page();
    F.showBackups(INFO({ running: true }), true);
    F.__answer({ status: 200, body: DUE });
    await F.__fire();
    assert.deepEqual(F.__now().timers, [15000]);
    F.__answer({ status: 200, body: INFO({ last: LAST }) });
    await F.__fire();
    assert.deepEqual(F.__now().timers, []);
  });
  test('not when nothing is due, the schedule is off, this server makes none, or the tab is not open', () => {
    for (const info of [INFO({ next: { at: 'x', clock: 'x', overdue: false } }), INFO({ settings: { ...DAILY, on: false }, next: null }), INFO({ worker: false, next: { at: 'x', clock: 'x', overdue: true } }), INFO({ worker: false, running: true })]) {
      const F = page(); F.showBackups(info, true);
      assert.deepEqual(F.__now().timers, [], JSON.stringify(info.next));
    }
    const F = page(); F.__hide(true); F.showBackups(DUE, true);
    assert.deepEqual(F.__now().timers, []);
  });
  test('never two at once: showing again takes the old timer back first', () => {
    const F = page();
    F.showBackups(DUE, true); F.showBackups(DUE, false); F.showBackups(INFO(), false);
    const now = F.__now();
    assert.deepEqual([now.cleared.length, now.cleared.slice(1)], [3, [1, 2]]);
  });
});

describe('Part 2 — "Saved backups": the files in the server\'s folder', () => {
  const rows = html => [...html.matchAll(/<tr>\s*<td>(.*?)<\/td><td>(.*?)<\/td><td>(.*?)<\/td>\s*<td>(.*?)<\/td>\s*<\/tr>/gs)].map(m => m.slice(1));
  const BUTTONS = name => `<button class="prov-copy-btn" data-name="${name}" onclick="downloadBackupFile(this)">Download</button><button class="prov-copy-btn" data-name="${name}" onclick="checkSavedBackup(this)">Restore…</button><button class="prov-copy-btn" data-name="${name}" onclick="deleteBackupFile(this)">Delete</button>`;
  test('none yet: a line that says so, no table', () => {
    const F = page();
    assert.equal(F.backupFilesHtml(INFO()), '<p class="prov-hint">No backup is kept on this server yet.</p>');
    assert.equal(F.backupFilesHtml(INFO({ folder: { path: '/x', kept: 0, bytes: 0, error: null } })), '<p class="prov-hint">No backup is kept on this server yet.</p>', 'an answer without the list');
  });
  test('a row per file in the order the server gives (newest first): when, the name, the size, Download, Restore… (Part 4) and Delete', () => {
    const F = page(), out = F.backupFilesHtml(INFO({ folder: KEPT(FILE(8), FILE(7, 1536), FILE(6, 900)) }));
    assert.match(out, /^<div class="prov-table-wrap"><table class="prov-table">\s*<thead><tr><th>Saved \(the server's clock\)<\/th><th>File<\/th><th>Size<\/th><th><\/th><\/tr><\/thead>/);
    assert.deepEqual(rows(out), [
      ['2026-12-08 02:00', FILE(8).name, '3.1 MB', BUTTONS(FILE(8).name)],
      ['2026-12-07 02:00', FILE(7).name, '1.5 KB', BUTTONS(FILE(7).name)],
      ['2026-12-06 02:00', FILE(6).name, '900 B', BUTTONS(FILE(6).name)],
    ]);
  });
  test('a file\'s name travels in data-name and never inside a handler; whatever the server sends goes in as text', () => {
    const evil = '"><img src=x onerror=alert(1)>';
    const out = page().backupFilesHtml(INFO({ folder: KEPT({ name: evil, bytes: 1, saved_at: 'x', clock: evil }) }));
    assert.equal(out.includes('<img'), false);
    assert.equal(/onclick="[^"]*(upgrads|img)/.test(out), false);
    assert.deepEqual([...out.matchAll(/onclick="([^"]*)"/g)].map(m => m[1]), ['downloadBackupFile(this)', 'checkSavedBackup(this)', 'deleteBackupFile(this)']);
  });
  test('a folder that cannot be read: no list, and a line that says why there is none', () => {
    assert.equal(page().backupFilesHtml(INFO({ folder: { path: '/x', kept: 0, bytes: 0, error: 'EACCES', files: [] } })), '<p class="prov-hint">The list is not available while the folder cannot be read.</p>');
  });
  test('shown with the lines, each time they are shown', () => {
    const F = page(); F.showBackups(INFO({ folder: KEPT(FILE(8)) }), true);
    assert.deepEqual(rows(F.__now().files).map(r => r[1]), [FILE(8).name]);
    F.showBackups(INFO(), false);
    assert.equal(F.__now().files, '<p class="prov-hint">No backup is kept on this server yet.</p>');
  });
  test('the "last backup" line says when that file is no longer in the folder — unless it was saved on another machine', () => {
    const F = page(), first = patch => lines(F.backupStatusHtml(INFO({ last: { ...LAST, ...patch } })))[0];
    assert.match(first({ here: false }), /4,812 rows — that file is no longer in the folder\.$/);
    assert.match(first({ here: true }), /4,812 rows\.$/);
    assert.match(first({}), /4,812 rows\.$/, 'an answer that does not say: nothing is claimed');
    assert.match(first({ here: false, host: 'justins-macbook' }), /saved on another machine \(justins-macbook\) that runs against this database: the file is in that machine's folder\.$/);
  });

  describe('Download', () => {
    test('one GET for that file, the name encoded into the address; the button is locked and says so meanwhile; then a message names the file', async () => {
      const F = page(), btn = F.__btn(FILE(8).name, 'Download');
      let seen = null;
      F.__answer(() => { seen = [btn.disabled, btn.textContent]; return { status: 200, name: FILE(8).name }; });
      await F.downloadBackupFile(btn);
      const now = F.__now();
      assert.deepEqual(now.asked.map(a => a.slice(0, 2)), [[`/api/admin/backups/files/${FILE(8).name}`, null]]);
      assert.deepEqual([seen, btn.disabled, btn.textContent, now.savedFiles, now.said], [[true, 'Downloading…'], false, 'Download', [FILE(8).name], [[`The backup was downloaded: ${FILE(8).name}`, 'success']]]);
    });
    test('a name that needed encoding is encoded (the server would refuse it anyway)', async () => {
      const F = page(); F.__answer({ status: 404, body: { error: 'There is no such backup in the folder.', code: 'gone' } });
      await F.downloadBackupFile(F.__btn('../../.env', 'Download'));
      assert.equal(F.__now().asked[0][0], '/api/admin/backups/files/..%2F..%2F.env');
    });
    test('it is gone, or it cannot be had: the reason is said, nothing is saved, the button works again and the list is read anew', async () => {
      for (const [answer, text] of [[{ status: 404, body: { error: 'There is no such backup in the folder.', code: 'gone' } }, 'There is no such backup in the folder.'], [{ status: 500, body: undefined }, 'The backup could not be downloaded.'], [new Error('Failed to fetch'), 'Failed to fetch']]) {
        const F = page(), btn = F.__btn(FILE(8).name, 'Download');
        let n = 0;
        F.__answer(() => (n++ === 0 ? answer : { status: 200, body: INFO() }));
        await F.downloadBackupFile(btn);
        await new Promise(r => setImmediate(r));
        const now = F.__now();
        assert.deepEqual([now.said, now.savedFiles, btn.disabled, btn.textContent, now.asked.map(a => a[0])], [[[text, 'error']], [], false, 'Download', [`/api/admin/backups/files/${FILE(8).name}`, '/api/admin/backups']], text);
      }
    });
  });

  describe('Delete', () => {
    test('it asks first, naming the file and saying it cannot be brought back; "no" sends nothing', async () => {
      const F = page(), btn = F.__btn(FILE(7).name, 'Delete');
      F.__yes(false);
      await F.deleteBackupFile(btn);
      const now = F.__now();
      assert.deepEqual([now.asked, now.said, btn.disabled], [[], [], false]);
      assert.deepEqual(now.questions, [`Delete this backup from the server?\n\n${FILE(7).name}\n\nIt cannot be brought back. A copy that was downloaded before stays where it is.`]);
    });
    test('"yes": one DELETE for that file, a message names what was deleted, and the list is read anew — without it, the form untouched', async () => {
      const F = page(), btn = F.__btn(FILE(7).name, 'Delete');
      F.__form({ on: true, every: '9', unit: 'weeks', at: '05:00', keep: '3' });   // typed, not saved
      let n = 0;
      F.__answer(() => (n++ === 0 ? { status: 200, body: { success: true, name: FILE(7).name } } : { status: 200, body: INFO({ folder: KEPT(FILE(8)) }) }));
      await F.deleteBackupFile(btn);
      await new Promise(r => setImmediate(r));
      const now = F.__now();
      assert.deepEqual(now.asked.map(a => a.slice(0, 2)), [[`/api/admin/backups/files/${FILE(7).name}`, { method: 'DELETE', body: undefined }], ['/api/admin/backups', null]]);
      assert.deepEqual([rows(now.files).map(r => r[1]), now.form.every, now.said, btn.disabled], [[FILE(8).name], '9', [[`The backup was deleted: ${FILE(7).name}`, 'success']], true]);
      assert.match(now.status, /Kept on this server: 1 of 14/);
    });
    test('it was gone already, or it could not be deleted: the reason is said, the button works again, and the list is read anew', async () => {
      for (const [answer, text] of [[{ status: 404, body: { error: 'There is no such backup in the folder.', code: 'gone' } }, 'There is no such backup in the folder.'], [{ status: 500, body: undefined }, 'The backup could not be deleted.'],
        [{ status: 200, body: {} }, 'The backup could not be deleted.'], [new Error('Failed to fetch'), 'Failed to fetch']]) {
        const F = page(), btn = F.__btn(FILE(7).name, 'Delete');
        let n = 0;
        F.__answer(() => (n++ === 0 ? answer : { status: 200, body: INFO({ folder: KEPT(FILE(8)) }) }));
        await F.deleteBackupFile(btn);
        await new Promise(r => setImmediate(r));
        const now = F.__now();
        assert.deepEqual([now.said, btn.disabled, now.asked.map(a => a[0]), rows(now.files).map(r => r[1])], [[[text, 'error']], false, [`/api/admin/backups/files/${FILE(7).name}`, '/api/admin/backups'], [FILE(8).name]], text);
      }
    });
  });
});

describe('the page talks to the four routes and to nothing else', () => {
  test('GET /backups, PUT /backups/settings, and a saved file by its name — the name always encoded into the address', () => {
    const fns = NAMES.map(n => sliceFn(inline, n, 'admin.html')).join('\n');
    assert.deepEqual([...fns.matchAll(/fetch\(`\$\{API_BASE\}([^`]*)`/g)].map(m => m[1]), ['/backups', '/backups/settings', '/backups/files/${encodeURIComponent(name)}', '/backups/files/${encodeURIComponent(name)}']);
    assert.equal(/localStorage|sessionStorage|document\.cookie/.test(fns), false, 'nothing is kept in the browser');
  });
});
