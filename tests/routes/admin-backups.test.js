// ROUTE tests for /api/admin/backups (AUTO_BACKUP_CHANGES Part 1, 2026-12-08; routes/admin-backups.js): the admin
// console reads and saves the schedule of the automatic backups.
//
// The real routes on a throwaway server behind the real platform gate. The database is a stand-in that keeps
// platform_settings and records every statement; the folder is a real, empty one in the system's temporary place.
// Pinned: the gate, that a refused schedule saves nothing, and that these routes never make a backup themselves —
// they read no table and write no file (the worker does: tests/unit/backup-schedule.test.js).
//
// Part 2 (2026-12-08): a saved backup is downloaded and deleted by its name. Pinned: the bytes are the file's; only a
// real backup file that lies in the folder is ever sent or deleted, whatever the address says; and neither route
// asks the database anything.
//
// Part 3 (2026-12-08): POST /restore/check and POST /restore — a backup back into an EMPTY database. The file is
// the request's body. Pinned here: the gate, every refusal with its code, that the check writes nothing, what a
// refused or failed restore leaves behind (nothing), and one file at a time. The stand-in database knows tables,
// references and sequences and takes a ROLLBACK seriously (tests/helpers/fake-schema-db.js).
//
// Part 4 (2026-12-08): the same check and the same restore of a backup that lies in the server's folder — POST
// /backups/files/:name/restore/check and POST /backups/files/:name/restore. The request names the file and carries
// nothing. Pinned: the answers are the upload's own, only a real backup lying in the folder is ever read, the file
// itself is never changed, and both ways in share the "one file at a time".
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const zlib = require('zlib');
const { loadRoute, serve } = require('../helpers/load-route');
const { read } = require('../helpers/client-fn');
const { schemaDb, backupBytes, tarBytes } = require('../helpers/fake-schema-db');

const GET = 'SELECT value FROM platform_settings WHERE key=$1';
const PUT = 'INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, NOW()) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=NOW()';
const DAILY = { on: true, every: 1, unit: 'days', at: '02:00', keep: 14 };

const state = { rows: new Map(), asked: [], broken: null };
const pool = { query: async (sql, params) => {
  state.asked.push([sql, params]);
  if (state.broken && state.broken(sql)) throw new Error('the database is away');
  if (sql === GET) return { rows: state.rows.has(params[0]) ? [{ value: JSON.parse(JSON.stringify(state.rows.get(params[0]))) }] : [] };
  if (sql === PUT) { state.rows.set(params[0], JSON.parse(params[1])); return { rows: [], rowCount: 1 }; }
  throw new Error(`a statement nobody expected: ${sql}`);
} };
const written = () => state.asked.filter(a => a[0] === PUT).map(a => [a[1][0], JSON.parse(a[1][1])]);

const saved = { dir: process.env.BACKUP_DIR, secret: process.env.ADMIN_SECRET, worker: process.env.BACKUP_WORKER };
let root;
before(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-backups-')); });
after(() => { fs.rmSync(root, { recursive: true, force: true }); for (const [k, v] of [['BACKUP_DIR', saved.dir], ['ADMIN_SECRET', saved.secret], ['BACKUP_WORKER', saved.worker]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
beforeEach(() => { Object.assign(state, { rows: new Map(), asked: [], broken: null }); process.env.BACKUP_DIR = path.join(fs.mkdtempSync(path.join(root, 'run-')), 'backups'); delete process.env.BACKUP_WORKER; process.env.ADMIN_SECRET = 'the-admin-secret'; });

async function call(method, url, body, { isAdmin = true, headers = {} } = {}) {
  const session = (req, _res, next) => { req.session = { isAdmin }; next(); };
  const s = await serve({ '/': session, '/api/admin': loadRoute('admin-backups.js', { pool }) });
  try { return await s.request(method, '/api/admin' + url, body, headers); } finally { await s.close(); }
}

describe('the gate', () => {
  test('no admin session and no secret: 401 on both routes, the database is asked nothing', async () => {
    for (const [method, url, body] of [['GET', '/backups'], ['PUT', '/backups/settings', DAILY]]) {
      const r = await call(method, url, body, { isAdmin: false });
      assert.deepEqual([r.status, r.body], [401, { error: 'Admin access required' }], url);
    }
    assert.deepEqual(state.asked, []);
  });
  test('a wrong secret is no way in; the right one is — in the header, or in the body of a save (and it is not saved with the schedule)', async () => {
    assert.equal((await call('GET', '/backups', undefined, { isAdmin: false, headers: { 'X-Admin-Secret': 'wrong' } })).status, 401);
    assert.equal((await call('GET', '/backups', undefined, { isAdmin: false, headers: { 'X-Admin-Secret': 'the-admin-secret' } })).status, 200);
    const r = await call('PUT', '/backups/settings', { ...DAILY, admin_secret: 'the-admin-secret' }, { isAdmin: false });
    assert.equal(r.status, 200);
    assert.deepEqual(written(), [['backup', DAILY]]);
    assert.equal(JSON.stringify([r.body, [...state.rows]]).includes('the-admin-secret'), false);
  });
});

describe('GET /api/admin/backups', () => {
  test('nothing saved yet: the defaults — off — and what the console needs to say so', async () => {
    const r = await call('GET', '/backups');
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body), ['settings', 'last', 'failed', 'prune_error', 'next', 'running', 'server', 'folder', 'worker']);
    assert.deepEqual([r.body.settings, r.body.last, r.body.failed, r.body.next, r.body.running, r.body.worker], [{ on: false, every: 1, unit: 'days', at: '02:00', keep: 14 }, null, null, null, false, true]);
    assert.deepEqual(r.body.folder, { path: process.env.BACKUP_DIR, kept: 0, bytes: 0, error: null, files: [] });
    assert.match(r.body.server.clock, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });
  test('it only reads: the two settings rows, nothing written, no file made', async () => {
    await call('GET', '/backups');
    assert.deepEqual(state.asked, [[GET, ['backup']], [GET, ['backup_state']]]);
    assert.equal(fs.existsSync(process.env.BACKUP_DIR), false);
  });
  test('what was saved and what happened come back', async () => {
    state.rows.set('backup', { ...DAILY, keep: 3 });
    state.rows.set('backup_state', { last_ok_at: '2026-12-08T01:00:00.000Z', last_file: 'upgrads-crm-backup-2026-12-08-0100.tar.gz', last_bytes: 3210, last_tables: 62, last_rows: 4812, host: 'server-a', last_error: 'the folder is full', last_try_at: '2026-12-09T01:00:00.000Z', retry_at: '2026-12-09T02:00:00.000Z' });
    const b = (await call('GET', '/backups')).body;
    assert.deepEqual([b.settings.keep, b.last.file, b.last.bytes, b.last.tables, b.last.rows, b.last.host, b.failed.error, typeof b.failed.retry_clock, typeof b.next.clock],
      [3, 'upgrads-crm-backup-2026-12-08-0100.tar.gz', 3210, 62, 4812, 'server-a', 'the folder is full', 'string', 'string']);
  });
  test('the database away: a server error, not an empty schedule', async () => {
    state.broken = () => true;
    assert.equal((await call('GET', '/backups')).status, 500);
  });
});

describe('PUT /api/admin/backups/settings', () => {
  test('a complete schedule is saved, and the answer is what GET would say now — the first backup due at once', async () => {
    const r = await call('PUT', '/backups/settings', DAILY);
    assert.equal(r.status, 200);
    assert.deepEqual(written(), [['backup', DAILY]]);
    assert.deepEqual([r.body.settings, r.body.next.overdue, r.body.last, r.headers.get('cache-control')], [DAILY, true, null, 'no-store']);
  });
  test('switching it off, weeks, the limits: saved as sent', async () => {
    for (const settings of [{ ...DAILY, on: false }, { on: true, every: 52, unit: 'weeks', at: '23:59', keep: 365 }, { on: true, every: 365, unit: 'days', at: '00:00', keep: 1 }]) {
      state.asked = [];
      const r = await call('PUT', '/backups/settings', settings);
      assert.deepEqual([r.status, r.body.settings, written()], [200, settings, [['backup', settings]]]);
    }
  });
  test('only the five values are kept, whatever else is sent', async () => {
    await call('PUT', '/backups/settings', { ...DAILY, folder: '/etc', last_ok_at: 'x', __proto__: { x: 1 }, extra: true });
    assert.deepEqual(written(), [['backup', DAILY]]);
  });
  test('a schedule that is not complete or not of the right kind: 400 with the field, and nothing is saved', async () => {
    const cases = [[{}, 'on'], [{ ...DAILY, on: 'true' }, 'on'], [{ ...DAILY, unit: 'months' }, 'unit'], [{ ...DAILY, every: 0 }, 'every'], [{ ...DAILY, every: '1' }, 'every'], [{ ...DAILY, every: 53, unit: 'weeks' }, 'every'],
      [{ ...DAILY, at: '24:00' }, 'at'], [{ ...DAILY, at: '2:00' }, 'at'], [{ ...DAILY, keep: 0 }, 'keep'], [{ ...DAILY, keep: 366 }, 'keep'], [{ ...DAILY, keep: 1.5 }, 'keep'], [[DAILY], 'on']];
    for (const [body, field] of cases) {
      const r = await call('PUT', '/backups/settings', body);
      assert.deepEqual([r.status, r.body.code, r.body.field, typeof r.body.error, Object.keys(r.body)], [400, 'settings', field, 'string', ['error', 'code', 'field']], JSON.stringify(body));
    }
    assert.equal((await call('PUT', '/backups/settings', undefined)).status, 400, 'no body at all');
    assert.deepEqual(state.asked, [], 'the database is not even asked');
  });
  test('a wait after a failure ends with a save, so a fixed cause is tried at the next tick', async () => {
    state.rows.set('backup', DAILY);
    state.rows.set('backup_state', { last_error: 'the folder is full', last_try_at: '2026-12-08T01:00:00.000Z', retry_at: '2099-01-01T00:00:00.000Z' });
    const r = await call('PUT', '/backups/settings', DAILY);
    assert.deepEqual([state.rows.get('backup_state').retry_at, r.body.failed.error, r.body.failed.retry_clock, r.body.next.overdue], [null, 'the folder is full', null, true]);
  });
  test('the database away: a server error', async () => {
    state.broken = sql => sql === PUT;
    assert.equal((await call('PUT', '/backups/settings', DAILY)).status, 500);
    assert.equal(state.rows.has('backup'), false);
  });
  test('saving makes no backup and touches no file: only the settings rows are asked for and written', async () => {
    await call('PUT', '/backups/settings', DAILY);
    assert.deepEqual([...new Set(state.asked.map(a => a[0]))].sort(), [PUT, GET].sort());
    assert.equal(fs.existsSync(process.env.BACKUP_DIR), false);
  });
});

describe('GET and DELETE /api/admin/backups/files/:name (Part 2)', () => {
  const NAME = d => `upgrads-crm-backup-2026-12-0${d}-0100.tar.gz`;
  const SECRET = 'SESSION_SECRET=do-not-leak';
  let dir, outside;
  // three backups, two other files that lie in the folder, and a secret one level above it
  beforeEach(() => {
    dir = process.env.BACKUP_DIR; outside = path.join(path.dirname(dir), 'secret.env');
    fs.mkdirSync(dir, { recursive: true });
    for (const d of [6, 7, 8]) fs.writeFileSync(path.join(dir, NAME(d)), Buffer.from(`backup ${d} `.repeat(4000)));
    fs.writeFileSync(path.join(dir, 'notes.txt'), SECRET);
    fs.writeFileSync(path.join(dir, 'upgrads-acme-30-2026-12-06.tar.gz'), SECRET);
    fs.writeFileSync(outside, SECRET);
  });
  const kept = () => fs.readdirSync(dir).sort();
  const ALL = () => [NAME(6), NAME(7), NAME(8), 'notes.txt', 'upgrads-acme-30-2026-12-06.tar.gz'].sort();
  async function raw(method, url, { isAdmin = true } = {}) {
    const session = (req, _res, next) => { req.session = { isAdmin }; next(); };
    const srv = await serve({ '/': session, '/api/admin': loadRoute('admin-backups.js', { pool }) });
    try { const res = await fetch(srv.base + '/api/admin/backups/files/' + url, { method }); return { res, bytes: Buffer.from(await res.arrayBuffer()) }; } finally { await srv.close(); }
  }
  const quiet = async work => { const lines = [], was = console.log; console.log = (...a) => lines.push(a.join(' ')); try { return { value: await work(), lines }; } finally { console.log = was; } };
  // what is no backup lying in the folder, as an address can spell it
  const NOT_BACKUPS = ['notes.txt', 'upgrads-acme-30-2026-12-06.tar.gz', NAME(5), '..%2Fsecret.env', '%2e%2e%2fsecret.env', '..%2F..%2F..%2Fetc%2Fpasswd', encodeURIComponent(outside),
    NAME(8) + '%00', NAME(8) + '%2F..%2Fnotes.txt', '%20' + NAME(8), NAME(8) + '.tmp', NAME(8).replace('.tar.gz', ''), 'UPGRADS-CRM-BACKUP-2026-12-08-0100.TAR.GZ', '*', '%2A.tar.gz'];

  test('the gate: without an admin session nothing is sent and nothing is deleted', async () => {
    for (const method of ['GET', 'DELETE']) {
      const { res, bytes } = await raw(method, NAME(8), { isAdmin: false });
      assert.deepEqual([res.status, JSON.parse(bytes.toString('utf8'))], [401, { error: 'Admin access required' }], method);
    }
    assert.deepEqual([kept(), state.asked], [ALL(), []]);
  });
  test('download: the file as it lies on the disk, under its own name, as a download no cache may keep', async () => {
    const { res, bytes } = await raw('GET', NAME(7));
    const onDisk = fs.readFileSync(path.join(dir, NAME(7)));
    assert.equal(res.status, 200);
    assert.ok(bytes.equals(onDisk), 'byte for byte');
    assert.deepEqual([res.headers.get('content-type'), res.headers.get('content-disposition'), res.headers.get('content-length'), res.headers.get('cache-control')],
      ['application/gzip', `attachment; filename="${NAME(7)}"`, String(onDisk.length), 'no-store']);
    assert.deepEqual([kept(), state.asked], [ALL(), []], 'the file stays, and the database is asked nothing');
  });
  test('download: a large backup arrives whole', async () => {
    const big = require('crypto').randomBytes(3 * 1024 * 1024);
    fs.writeFileSync(path.join(dir, NAME(9)), big);
    const { res, bytes } = await raw('GET', NAME(9));
    assert.deepEqual([res.status, bytes.length, bytes.equals(big)], [200, big.length, true]);
  });
  test('whatever is no backup lying in the folder is "no such backup" — for a download and for a delete — and nothing of it is sent or touched', async () => {
    for (const method of ['GET', 'DELETE']) for (const url of NOT_BACKUPS) {
      const { res, bytes } = await raw(method, url);
      const text = bytes.toString('utf8');
      assert.equal(res.status, 404, `${method} ${url}`);
      assert.equal(text.includes('do-not-leak'), false, `${method} ${url}`);
      if (/^\{/.test(text)) assert.deepEqual(JSON.parse(text), { error: 'There is no such backup in the folder.', code: 'gone' }, `${method} ${url}`);
    }
    assert.deepEqual([kept(), fs.readFileSync(outside, 'utf8'), state.asked], [ALL(), SECRET, []]);
  });
  test('a folder or a link that carries a backup\'s name is no backup either: not sent, not deleted, and what a link points at stays', async () => {
    fs.mkdirSync(path.join(dir, NAME(4)));
    if (process.platform !== 'win32') fs.symlinkSync(outside, path.join(dir, NAME(5)));
    for (const method of ['GET', 'DELETE']) for (const name of [NAME(4), NAME(5)]) {
      const { res, bytes } = await raw(method, name);
      assert.deepEqual([res.status, bytes.toString('utf8').includes('do-not-leak')], [404, false], `${method} ${name}`);
    }
    assert.deepEqual([fs.readFileSync(outside, 'utf8'), fs.existsSync(path.join(dir, NAME(4)))], [SECRET, true]);
  });
  test('delete: that one file is gone, every other file stays, and the server\'s log says what was deleted', async () => {
    const { value, lines } = await quiet(() => raw('DELETE', NAME(7)));
    assert.deepEqual([value.res.status, JSON.parse(value.bytes.toString('utf8'))], [200, { success: true, name: NAME(7) }]);
    assert.deepEqual(kept(), ALL().filter(n => n !== NAME(7)));
    assert.deepEqual(lines, [`[backup] a saved backup was deleted in the admin console: ${NAME(7)}`]);
    assert.deepEqual(state.asked, [], 'the database is asked nothing: a file can be deleted while the database is away');
  });
  test('…a second time it is "no such backup", and it can no longer be downloaded; the list in GET /backups is without it', async () => {
    await quiet(() => raw('DELETE', NAME(7)));
    const again = await quiet(() => raw('DELETE', NAME(7)));
    assert.deepEqual([again.value.res.status, again.lines, (await raw('GET', NAME(7))).res.status], [404, [], 404]);
    const list = (await call('GET', '/backups')).body.folder;
    assert.deepEqual([list.kept, list.files.map(f => f.name)], [2, [NAME(8), NAME(6)]], 'newest first, and only backups');
    assert.deepEqual(Object.keys(list.files[0]), ['name', 'bytes', 'saved_at', 'clock']);
  });
  test('the newest and the only one may be deleted too — it is the admin\'s folder', async () => {
    for (const d of [8, 7, 6]) assert.equal((await quiet(() => raw('DELETE', NAME(d)))).value.res.status, 200);
    assert.deepEqual(kept(), ['notes.txt', 'upgrads-acme-30-2026-12-06.tar.gz']);
  });
  test('no folder at all: "no such backup", not an error', async () => {
    fs.rmSync(dir, { recursive: true, force: true });
    assert.deepEqual([(await raw('GET', NAME(8))).res.status, (await raw('DELETE', NAME(8))).res.status], [404, 404]);
  });
});

describe('POST /api/admin/restore/check and POST /api/admin/restore (Part 3)', () => {
  const col = (name, type = 'integer') => ({ name, type });
  const FILE = () => [
    { name: 'workspaces', columns: [col('id'), col('name', 'text')], rows: [{ id: '1', name: 'Acme' }, { id: '2', name: 'Müller' }] },
    { name: 'users', columns: [col('id'), col('workspace_id'), col('password_hash', 'text')], rows: [{ id: '7', workspace_id: '1', password_hash: '$2b$10$secret-hash' }] },
    { name: 'platform_invites', columns: [col('id'), col('code', 'text')], rows: [{ id: '1', code: 'OLD' }] },
  ];
  const TARGET = (patch = {}) => ({ ...Object.fromEntries(FILE().map(t => [t.name, { columns: t.columns, rows: t.name === 'platform_invites' ? 1 : 0 }])), session: { columns: [col('sid', 'text')], rows: 1 }, ...patch });
  const fresh = (patch, more = {}) => schemaDb({ tables: TARGET(patch), references: [{ from: 'users', to: 'workspaces' }], sequences: [{ name: 'users_id_seq', table: 'users', column: 'id' }], ...more });
  const good = () => backupBytes(FILE(), { sequences: [{ name: 'users_id_seq', last_value: '7', table: 'users', column: 'id' }] });
  // one server as server.js builds it: the file's bytes are kept for these two paths, JSON is read everywhere else
  async function open(db, { isAdmin = true } = {}) {
    const session = (req, _res, next) => { req.session = { isAdmin }; next(); };
    const srv = await serve({ '/': session, '/api/admin/restore': express.raw({ type: '*/*', limit: '200mb' }), '/api/admin': loadRoute('admin-backups.js', { pool: db }) });
    const post = async (url, body, type = 'application/gzip') => { const res = await fetch(srv.base + '/api/admin' + url, { method: 'POST', headers: type ? { 'Content-Type': type } : {}, body });
      return { status: res.status, body: await res.json().catch(() => null), cache: res.headers.get('cache-control') }; };
    return { post, close: () => srv.close() };
  }
  const once = async (db, url, body, opts, type) => { const s = await open(db, opts); try { return await s.post(url, body, type); } finally { await s.close(); } };
  const quiet = async work => { const lines = [], was = console.log; console.log = (...a) => lines.push(a.join(' ')); try { return { value: await work(), lines }; } finally { console.log = was; } };

  test('the gate: without an admin session neither reads the file nor asks the database', async () => {
    for (const url of ['/restore/check', '/restore']) {
      const db = fresh();
      const r = await once(db, url, await good(), { isAdmin: false });
      assert.deepEqual([r.status, r.body, db.log], [401, { error: 'Admin access required' }, []], url);
    }
  });
  test('the check: what the file is, the tables in the order they would be filled, what is replaced, notes, no blockers — and nothing is written', async () => {
    const db = fresh();
    const r = await once(db, '/restore/check', await good());
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body), ['file', 'tables', 'replaced', 'notes', 'blockers', 'can_restore']);
    assert.deepEqual(r.body.file, { created_at: '2026-12-08T01:00:00.000Z', database: 'crm', postgres: '16.4', tables: 3, rows: 4 });
    assert.deepEqual(r.body.tables, [{ name: 'platform_invites', rows: 1 }, { name: 'workspaces', rows: 2 }, { name: 'users', rows: 1 }], 'by name and rows only — not their columns');
    assert.deepEqual([r.body.replaced, r.body.blockers, r.body.can_restore, r.cache], [[{ name: 'platform_invites', rows: 1 }], [], true, 'no-store']);
    assert.deepEqual([db.written(), db.log.some(l => l[0] === 'BEGIN'), ['workspaces', 'users', 'platform_invites'].map(t => db.rows(t))], [[], false, [0, 0, 1]]);
    assert.equal(JSON.stringify(r.body).includes('secret-hash'), false, 'nothing of the rows is in the answer');
  });
  test('the check on a database that is not empty: it says so, and still writes nothing', async () => {
    const db = fresh({ workspaces: { columns: FILE()[0].columns, rows: 3 } });
    const r = await once(db, '/restore/check', await good());
    assert.deepEqual([r.status, r.body.can_restore, r.body.blockers, db.written()], [200, false, ['This database is not empty: workspaces (3 rows). A backup is only restored into an empty database — nothing is ever replaced.'], []]);
  });
  test('what is no backup file is refused with its reason by both routes, and the database is not even asked', async () => {
    const wrongKind = await tarBytes([['workspace.json', '{}']]);
    const cases = [[Buffer.alloc(0), 'file'], [Buffer.from('hello'), 'not_gzip'], [zlib.gzipSync('hello'), 'not_backup'], [wrongKind, 'not_backup'],
      [await tarBytes([['backup.json', JSON.stringify({ format: 'something-else', version: 1, tables: [] })]]), 'format'],
      [await tarBytes([['backup.json', JSON.stringify({ format: 'upgrads-crm-backup', version: 2, tables: [] })]]), 'version'],
      [await tarBytes([['backup.json', JSON.stringify({ format: 'upgrads-crm-backup', version: 1 })]]), 'shape'],
      [await tarBytes([['backup.json', JSON.stringify({ format: 'upgrads-crm-backup', version: 1, tables: [{ name: 'users', file: 'tables/users.ndjson', rows: 1, sha256: 'a'.repeat(64), columns: [] }] })], ['tables/users.ndjson', '{"id":"1"}\n']]), 'damaged']];
    for (const url of ['/restore/check', '/restore']) for (const [body, code] of cases) {
      const db = fresh();
      const r = await once(db, url, body);
      assert.deepEqual([r.status, r.body.code, typeof r.body.error, db.log], [400, code, 'string', []], `${url} ${code}`);
    }
  });
  test('a request that is not the file itself (JSON, or no body): "choose the backup file"', async () => {
    for (const [body, type] of [[JSON.stringify({ file: 'x' }), 'application/json'], [undefined, null]]) {
      const db = fresh();
      const r = await once(db, '/restore', body, {}, type);
      assert.deepEqual([r.status, r.body, db.log], [400, { error: 'Choose the backup file (.tar.gz).', code: 'file' }, []]);
    }
  });
  test('a fault of the server itself while it reads the file is a server error — never told as "your file is wrong"', async () => {
    const restorer = require(require('path').join(require('../helpers/load-route').ROOT, 'utils', 'database-restore.js'));
    const real = restorer.readBackup;
    restorer.readBackup = async () => { throw new TypeError('a bug, not a bad file'); };
    try {
      for (const url of ['/restore/check', '/restore']) {
        const db = fresh();
        const r = await once(db, url, await good());
        assert.deepEqual([r.status, db.log], [500, []], url);
      }
    } finally { restorer.readBackup = real; }
    assert.equal((await once(fresh(), '/restore/check', await good())).status, 200, 'and the route is free again afterwards');
  });
  test('the restore into a fresh install: everything is in, the answer and the server\'s log say how much', async () => {
    const db = fresh();
    const { value: r, lines } = await quiet(async () => once(db, '/restore', await good()));
    assert.deepEqual([r.status, r.body, r.cache], [200, { restored: { tables: 3, rows: 4, created_at: '2026-12-08T01:00:00.000Z' } }, 'no-store']);
    assert.deepEqual([['workspaces', 'users', 'platform_invites', 'session'].map(t => db.rows(t)), db.setvals, db.state, db.released], [[2, 1, 1, 1], [['"users_id_seq"', '7']], 'idle', 1]);
    assert.deepEqual(lines, ['[restore] the database was restored from a backup of 2026-12-08T01:00:00.000Z: 3 tables, 4 rows']);
  });
  test('the restore into a database that is not empty: 409 with the reasons, nothing written, no line in the log', async () => {
    const db = fresh({ users: { columns: FILE()[1].columns, rows: 1 } });
    const { value: r, lines } = await quiet(async () => once(db, '/restore', await good()));
    assert.deepEqual([r.status, r.body.code, r.body.error, r.body.blockers.length, db.written(), lines, db.released],
      [409, 'blocked', 'This backup cannot be restored into this database as things are. Nothing was written.', 1, [], [], 1]);
  });
  test('a row that does not fit — a reference that points nowhere, a value the column cannot hold: 422 with Postgres\'s own words, and nothing is left', async () => {
    for (const [code, message, detail] of [['23503', 'insert or update on table "users" violates foreign key constraint "users_workspace_id_fkey"', 'Key (workspace_id)=(1) is not present in table "workspaces".'],
      ['22P02', 'invalid input syntax for type integer: "abc"', undefined], ['22007', 'invalid input syntax for type timestamp with time zone: "x"', undefined], ['23502', 'null value in column "name" violates not-null constraint', undefined]]) {
      const db = fresh({}, { fail: sql => (sql.startsWith('INSERT INTO "users"') ? Object.assign(new Error(message), { code, detail }) : null) });
      const { value: r, lines } = await quiet(async () => once(db, '/restore', await good()));
      assert.deepEqual([r.status, r.body], [422, { error: `The backup could not be restored, and nothing was written: ${message}${detail ? ` (${detail})` : ''}`, code: 'failed' }], code);
      assert.deepEqual([['workspaces', 'users', 'platform_invites'].map(t => db.rows(t)), db.log.at(-1)[0], lines], [[0, 0, 1], 'ROLLBACK', []], 'taken back, the fresh install\'s invite code included');
    }
  });
  test('the database away in the middle: a server error — and still nothing is left', async () => {
    for (const err of [Object.assign(new Error('connection terminated'), { code: '08006' }), new Error('something else')]) {
      const db = fresh({}, { fail: sql => (sql.startsWith('INSERT INTO "users"') ? err : null) });
      const r = await once(db, '/restore', await good());
      assert.deepEqual([r.status, ['workspaces', 'users'].map(t => db.rows(t))], [500, [0, 0]]);
    }
  });
  test('one file at a time: while one is being read a second request is told to wait — and afterwards the route is free again, also after a refusal', async () => {
    let let_go; const hold = new Promise(resolve => { let_go = resolve; });
    let first = true;
    const db = fresh();
    const real = db.query;
    db.query = async (sql, params) => { if (first && /FROM pg_attribute a JOIN pg_class c/.test(sql)) { first = false; await hold; } return real(sql, params); };
    const s = await open(db);
    try {
      const slow = s.post('/restore/check', await good());
      await new Promise(r => setTimeout(r, 60));
      for (const url of ['/restore/check', '/restore']) assert.deepEqual(await s.post(url, await good()).then(r => [r.status, r.body]), [409, { error: 'Another backup file is being read right now. Try again in a moment.', code: 'busy' }], url);
      let_go();
      assert.equal((await slow).status, 200);
      assert.equal((await s.post('/restore/check', Buffer.from('not a backup'))).status, 400);
      assert.equal((await s.post('/restore/check', await good())).status, 200, 'free again after a refusal');
      assert.equal(db.rows('workspaces'), 0, 'and all these checks wrote nothing');
    } finally { await s.close(); }
  });
  test('the server keeps the file\'s bytes for these two paths, before it reads JSON for everything else', () => {
    const server = read('server.js');
    const raw = server.indexOf("app.use('/api/admin/restore', express.raw({ type: '*/*', limit: '200mb' }));");
    assert.ok(raw > 0 && raw < server.indexOf('app.use(express.json());'));
  });
});

describe('POST /api/admin/backups/files/:name/restore/check and …/restore (Part 4): a backup that lies in the server\'s folder', () => {
  const NAME = d => `upgrads-crm-backup-2026-12-0${d}-0100.tar.gz`;
  const SECRET = 'SESSION_SECRET=do-not-leak';
  const col = (name, type = 'integer') => ({ name, type });
  const FILE = (who = 'Acme') => [
    { name: 'workspaces', columns: [col('id'), col('name', 'text')], rows: [{ id: '1', name: who }, { id: '2', name: 'Müller' }] },
    { name: 'users', columns: [col('id'), col('workspace_id'), col('password_hash', 'text')], rows: [{ id: '7', workspace_id: '1', password_hash: '$2b$10$secret-hash' }] },
    { name: 'platform_invites', columns: [col('id'), col('code', 'text')], rows: [{ id: '1', code: 'OLD' }] },
  ];
  const TARGET = (patch = {}) => ({ ...Object.fromEntries(FILE().map(t => [t.name, { columns: t.columns, rows: t.name === 'platform_invites' ? 1 : 0 }])), session: { columns: [col('sid', 'text')], rows: 1 }, ...patch });
  const fresh = (patch, more = {}) => schemaDb({ tables: TARGET(patch), references: [{ from: 'users', to: 'workspaces' }], sequences: [{ name: 'users_id_seq', table: 'users', column: 'id' }], ...more });
  const good = who => backupBytes(FILE(who), { sequences: [{ name: 'users_id_seq', last_value: '7', table: 'users', column: 'id' }] });
  let dir, outside, bytes;
  // one real backup in the folder, another file beside it, and a secret one level above
  beforeEach(async () => {
    dir = process.env.BACKUP_DIR; outside = path.join(path.dirname(dir), 'secret.env');
    fs.mkdirSync(dir, { recursive: true });
    bytes = await good();
    fs.writeFileSync(path.join(dir, NAME(8)), bytes);
    fs.writeFileSync(path.join(dir, 'notes.txt'), SECRET);
    fs.writeFileSync(outside, SECRET);
  });
  // one server as server.js builds it (the upload's bytes are kept for /restore only)
  async function open(db, { isAdmin = true } = {}) {
    const session = (req, _res, next) => { req.session = { isAdmin }; next(); };
    const srv = await serve({ '/': session, '/api/admin/restore': express.raw({ type: '*/*', limit: '200mb' }), '/api/admin': loadRoute('admin-backups.js', { pool: db }) });
    const post = async (url, body, type) => { const res = await fetch(srv.base + '/api/admin' + url, { method: 'POST', headers: type ? { 'Content-Type': type } : {}, body });
      const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: res.status, body: json, text, cache: res.headers.get('cache-control') }; };
    const get = async url => (await fetch(srv.base + '/api/admin' + url)).json();
    return { post, get, saved: (name, step) => post(`/backups/files/${name}/${step}`), close: () => srv.close() };
  }
  const once = async (db, name, step, opts) => { const s = await open(db, opts); try { return await s.saved(name, step); } finally { await s.close(); } };
  const quiet = async work => { const lines = [], was = console.log; console.log = (...a) => lines.push(a.join(' ')); try { return { value: await work(), lines }; } finally { console.log = was; } };
  const untouched = () => fs.readFileSync(path.join(dir, NAME(8))).equals(bytes);
  const STEPS = ['restore/check', 'restore'];

  test('the gate: without an admin session the file is not read and the database is not asked', async () => {
    for (const step of STEPS) {
      const db = fresh();
      const r = await once(db, NAME(8), step, { isAdmin: false });
      assert.deepEqual([r.status, r.body, db.log, untouched()], [401, { error: 'Admin access required' }, [], true], step);
    }
  });
  test('the check: exactly what the check of the same file sent from a computer answers — and nothing is written, the file stays as it is', async () => {
    const db = fresh(), s = await open(db);
    try {
      const sent = await s.post('/restore/check', bytes, 'application/gzip');
      const kept = await s.saved(NAME(8), 'restore/check');
      assert.equal(kept.status, 200);
      assert.deepEqual(kept.body, sent.body);
      assert.deepEqual([kept.body.file, kept.body.can_restore, kept.body.blockers, kept.cache], [{ created_at: '2026-12-08T01:00:00.000Z', database: 'crm', postgres: '16.4', tables: 3, rows: 4 }, true, [], 'no-store']);
      assert.deepEqual([db.written(), db.log.some(l => l[0] === 'BEGIN'), ['workspaces', 'users', 'platform_invites'].map(t => db.rows(t)), untouched()], [[], false, [0, 0, 1], true]);
      assert.equal(kept.text.includes('secret-hash'), false, 'nothing of the rows is in the answer');
    } finally { await s.close(); }
  });
  test('the restore: everything is in, the answer says how much, the server\'s log names the saved file — and the file is still in the folder, byte for byte', async () => {
    const db = fresh();
    const { value: r, lines } = await quiet(() => once(db, NAME(8), 'restore'));
    assert.deepEqual([r.status, r.body, r.cache], [200, { restored: { tables: 3, rows: 4, created_at: '2026-12-08T01:00:00.000Z' } }, 'no-store']);
    assert.deepEqual([['workspaces', 'users', 'platform_invites', 'session'].map(t => db.rows(t)), db.setvals, db.state, db.released], [[2, 1, 1, 1], [['"users_id_seq"', '7']], 'idle', 1]);
    assert.deepEqual(lines, [`[restore] the database was restored from the saved backup ${NAME(8)}, made 2026-12-08T01:00:00.000Z: 3 tables, 4 rows`]);
    assert.deepEqual([untouched(), fs.readdirSync(dir).sort()], [true, ['notes.txt', NAME(8)]]);
  });
  test('it is the file in the folder that is read, whatever the request carries', async () => {
    const db = fresh(), s = await open(db);
    try {
      const other = await good('Somebody else');
      const r = await quiet(() => s.post(`/backups/files/${NAME(8)}/restore`, other, 'application/gzip'));
      assert.equal(r.value.status, 200);
      assert.deepEqual(db.lines('workspaces').map(l => JSON.parse(l).name), ['Acme', 'Müller']);
    } finally { await s.close(); }
  });
  test('only into an empty database, exactly as with a file that is sent: the check says so, the restore answers 409, nothing is written', async () => {
    const db = fresh({ workspaces: { columns: FILE()[0].columns, rows: 3 } });
    const c = await once(db, NAME(8), 'restore/check');
    assert.deepEqual([c.status, c.body.can_restore, c.body.blockers], [200, false, ['This database is not empty: workspaces (3 rows). A backup is only restored into an empty database — nothing is ever replaced.']]);
    const { value: r, lines } = await quiet(() => once(db, NAME(8), 'restore'));
    assert.deepEqual([r.status, r.body.code, r.body.blockers.length, db.written(), lines, untouched()], [409, 'blocked', 1, [], [], true]);
  });
  test('…and a second restore of the same file finds the database full', async () => {
    const db = fresh(), s = await open(db);
    try {
      assert.equal((await quiet(() => s.saved(NAME(8), 'restore'))).value.status, 200);
      const again = await quiet(() => s.saved(NAME(8), 'restore'));
      assert.deepEqual([again.value.status, again.value.body.code, again.lines, db.rows('workspaces'), db.rows('users')], [409, 'blocked', [], 2, 1]);
    } finally { await s.close(); }
  });
  test('what is no backup lying in the folder is "no such backup" for both — another file, a name that leaves the folder, a folder, a link — and neither it nor the database is touched', async () => {
    fs.mkdirSync(path.join(dir, NAME(4)));
    if (process.platform !== 'win32') fs.symlinkSync(outside, path.join(dir, NAME(5)));
    const names = ['notes.txt', NAME(7), NAME(4), NAME(5), '..%2Fsecret.env', '%2e%2e%2fsecret.env', '..%2F..%2F..%2Fetc%2Fpasswd', encodeURIComponent(outside), NAME(8) + '%00', NAME(8) + '%2F..%2Fnotes.txt',
      '%20' + NAME(8), NAME(8) + '.tmp', NAME(8).replace('.tar.gz', ''), NAME(8).toUpperCase(), '*', '%2A.tar.gz'];
    for (const step of STEPS) for (const name of names) {
      const db = fresh();
      const r = await once(db, name, step);
      assert.equal(r.status, 404, `${step} ${name}`);
      assert.equal(r.text.includes('do-not-leak'), false, `${step} ${name}`);
      if (r.body) assert.deepEqual(r.body, { error: 'There is no such backup in the folder.', code: 'gone' }, `${step} ${name}`);
      assert.deepEqual(db.log, [], `${step} ${name}`);
    }
    assert.deepEqual([fs.readFileSync(outside, 'utf8'), untouched()], [SECRET, true]);
  });
  test('a file that carries a backup\'s name and is none is refused with its reason by both, and the database is not even asked', async () => {
    const flipped = Buffer.from(bytes); flipped[Math.floor(flipped.length / 2)] ^= 0xff;
    const cases = [[Buffer.from('hello'), 'not_gzip'], [zlib.gzipSync('hello'), 'not_backup'], [await tarBytes([['workspace.json', '{}']]), 'not_backup'],
      [await tarBytes([['backup.json', JSON.stringify({ format: 'upgrads-crm-backup', version: 2, tables: [] })]]), 'version'],
      [await tarBytes([['backup.json', JSON.stringify({ format: 'upgrads-crm-backup', version: 1, tables: [{ name: 'users', file: 'tables/users.ndjson', rows: 1, sha256: 'a'.repeat(64), columns: [] }] })], ['tables/users.ndjson', '{"id":"1"}\n']]), 'damaged']];
    for (const step of STEPS) for (const [body, code] of cases) {
      fs.writeFileSync(path.join(dir, NAME(6)), body);
      const db = fresh(), s = await open(db);
      try {
        const r = await s.saved(NAME(6), step), sent = await s.post('/' + step, body, 'application/gzip');
        assert.deepEqual([r.status, r.body.code, typeof r.body.error, db.log], [400, code, 'string', []], `${step} ${code}`);
        assert.deepEqual(r.body, sent.body, `${step} ${code}: the words are those for the same file when it is sent`);
      } finally { await s.close(); }
    }
    for (const step of STEPS) {
      fs.writeFileSync(path.join(dir, NAME(6)), flipped);
      const db = fresh();
      const r = await once(db, NAME(6), step);
      assert.deepEqual([r.status, ['not_gzip', 'not_backup', 'damaged'].includes(r.body.code), db.log], [400, true, []], `${step}: one byte changed in the middle`);
    }
  });
  test('an empty file under a backup\'s name: said as what it is — not "choose a file"', async () => {
    fs.writeFileSync(path.join(dir, NAME(6)), Buffer.alloc(0));
    for (const step of STEPS) {
      const db = fresh();
      const r = await once(db, NAME(6), step);
      assert.deepEqual([r.status, r.body, db.log], [400, { error: 'This saved backup is an empty file: there is nothing in it to restore.', code: 'file' }, []], step);
    }
  });
  test('a saved file above the size an uploaded one may have (200 MB) is refused before it is read', async () => {
    fs.writeFileSync(path.join(dir, NAME(6)), Buffer.from('x'));
    fs.truncateSync(path.join(dir, NAME(6)), 200 * 1024 * 1024 + 1);   // as large as that without writing it out
    for (const step of STEPS) {
      const db = fresh(), began = Date.now();
      const r = await once(db, NAME(6), step);
      assert.deepEqual([r.status, r.body, db.log], [400, { error: 'This saved backup is larger than a backup can be read here (200 MB).', code: 'too_big' }, []], step);
      assert.ok(Date.now() - began < 2000, 'not read first');
    }
    const route = read('routes/admin-backups.js');
    assert.match(route, /^const SAVED_MAX = 200 \* 1024 \* 1024;/m);
    assert.match(read('server.js'), /app\.use\('\/api\/admin\/restore', express\.raw\(\{ type: '\*\/\*', limit: '200mb' \}\)\);/, 'the same size as a file that is sent');
  });
  describe('a backup the schedule made carries the claim of the run that made it', () => {
    const PUT_STATE = 'INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, NOW()) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=NOW()';
    const made = () => new Date(Date.now() - 60000).toISOString();   // a minute ago: a claim that is still fresh
    const STATE = claim => ({ last_ok_at: '2026-12-07T01:00:00.000Z', last_file: NAME(7), last_bytes: 10, last_tables: 3, last_rows: 4, host: 'old-server', ...claim });
    const SETTINGS = state => ({ name: 'platform_settings', key: ['key'], columns: [col('key', 'text'), col('value', 'jsonb')], rows: [{ key: 'backup', value: JSON.stringify(DAILY) }, { key: 'backup_state', value: JSON.stringify(state) }] });
    const scheduled = state => backupBytes([...FILE(), SETTINGS(state)], { sequences: [{ name: 'users_id_seq', last_value: '7', table: 'users', column: 'id' }] });
    const target = () => fresh({ platform_settings: { columns: SETTINGS({}).columns, rows: 0 } });
    const stateIn = db => JSON.parse(db.lines('platform_settings').map(l => JSON.parse(l)).find(l => l.key === 'backup_state').value);

    test('restored — from the folder or sent — nothing is "being made": the claim is gone, everything else of the schedule is as the backup has it', async () => {
      const state = STATE({ claimed_at: made(), claimed_by: 'old-server' }), file = await scheduled(state);
      fs.writeFileSync(path.join(dir, NAME(6)), file);
      for (const way of ['saved', 'sent']) {
        const db = target(), s = await open(db);
        try {
          const r = await quiet(() => (way === 'saved' ? s.saved(NAME(6), 'restore') : s.post('/restore', file, 'application/gzip')));
          assert.equal(r.value.status, 200, way);
          const now = await s.get('/backups');
          assert.deepEqual([now.running, now.settings, now.last.file, now.last.host], [false, DAILY, NAME(7), 'old-server'], way);
          assert.deepEqual(stateIn(db), { ...state, claimed_at: null, claimed_by: null }, way);
        } finally { await s.close(); }
      }
    });
    test('…taken away inside the restore\'s own transaction: with the same commit that brings the rows, on the same connection', async () => {
      fs.writeFileSync(path.join(dir, NAME(6)), await scheduled(STATE({ claimed_at: made(), claimed_by: 'old-server' })));
      const db = target();
      await quiet(() => once(db, NAME(6), 'restore'));
      const sql = db.log.map(l => l[0]);
      assert.deepEqual([sql.filter(q => q === 'BEGIN').length, sql.filter(q => q === PUT_STATE).length, sql.at(-1), sql.at(-2), db.released], [1, 1, 'COMMIT', PUT_STATE, 1]);
    });
    test('…when that fails the whole restore is taken back: a server error, the database as empty as before', async () => {
      fs.writeFileSync(path.join(dir, NAME(6)), await scheduled(STATE({ claimed_at: made(), claimed_by: 'old-server' })));
      const db = fresh({ platform_settings: { columns: SETTINGS({}).columns, rows: 0 } }, { fail: sql => (sql === PUT_STATE ? new Error('the database is away') : null) });
      const { value: r, lines } = await quiet(() => once(db, NAME(6), 'restore'));
      assert.deepEqual([r.status, ['workspaces', 'users', 'platform_settings', 'platform_invites'].map(t => db.rows(t)), db.log.at(-1)[0], lines], [500, [0, 0, 0, 1], 'ROLLBACK', []]);
    });
    test('a backup without a claim (the "Back up" button\'s, or a state that has none) comes back as it is: its settings rows are not written again', async () => {
      for (const state of [STATE({}), STATE({ claimed_at: null, claimed_by: null })]) {
        fs.writeFileSync(path.join(dir, NAME(6)), await scheduled(state));
        const db = target();
        assert.equal((await quiet(() => once(db, NAME(6), 'restore'))).value.status, 200);
        assert.deepEqual([db.log.some(l => l[0] === PUT_STATE), stateIn(db)], [false, state]);
      }
    });
    test('the check never touches it', async () => {
      fs.writeFileSync(path.join(dir, NAME(6)), await scheduled(STATE({ claimed_at: made(), claimed_by: 'old-server' })));
      const db = target();
      assert.equal((await once(db, NAME(6), 'restore/check')).status, 200);
      assert.deepEqual([db.written(), db.log.some(l => /platform_settings WHERE key/.test(l[0]))], [[], false]);
    });
  });
  test('a row that does not fit: 422 with Postgres\'s own words, nothing is left, and the file stays', async () => {
    const message = 'insert or update on table "users" violates foreign key constraint "users_workspace_id_fkey"';
    const db = fresh({}, { fail: sql => (sql.startsWith('INSERT INTO "users"') ? Object.assign(new Error(message), { code: '23503' }) : null) });
    const { value: r, lines } = await quiet(() => once(db, NAME(8), 'restore'));
    assert.deepEqual([r.status, r.body, ['workspaces', 'users', 'platform_invites'].map(t => db.rows(t)), db.log.at(-1)[0], lines, untouched()],
      [422, { error: `The backup could not be restored, and nothing was written: ${message}`, code: 'failed' }, [0, 0, 1], 'ROLLBACK', [], true]);
  });
  test('a folder that cannot be read is a server error, not "no such backup"', async () => {
    if (process.platform === 'win32' || process.getuid() === 0) return;
    fs.chmodSync(path.join(dir, NAME(8)), 0o000);
    try {
      for (const step of STEPS) { const db = fresh(); assert.deepEqual([(await once(db, NAME(8), step)).status, db.log], [500, []], step); }
    } finally { fs.chmodSync(path.join(dir, NAME(8)), 0o600); }
    assert.equal((await once(fresh(), NAME(8), 'restore/check')).status, 200, 'and the route is free again afterwards');
  });
  test('one file at a time, whichever way it comes in: while a saved one is being read, a second — saved or sent — is told to wait; afterwards both are free again', async () => {
    let let_go; const hold = new Promise(resolve => { let_go = resolve; });
    let first = true;
    const db = fresh();
    const real = db.query;
    db.query = async (sql, params) => { if (first && /FROM pg_attribute a JOIN pg_class c/.test(sql)) { first = false; await hold; } return real(sql, params); };
    const s = await open(db);
    const BUSY = { error: 'Another backup file is being read right now. Try again in a moment.', code: 'busy' };
    try {
      const slow = s.saved(NAME(8), 'restore/check');
      await new Promise(r => setTimeout(r, 60));
      for (const step of STEPS) assert.deepEqual(await s.saved(NAME(8), step).then(r => [r.status, r.body]), [409, BUSY], `saved ${step}`);
      for (const url of ['/restore/check', '/restore']) assert.deepEqual(await s.post(url, bytes, 'application/gzip').then(r => [r.status, r.body]), [409, BUSY], `sent ${url}`);
      let_go();
      assert.equal((await slow).status, 200);
      assert.equal((await s.saved(NAME(7), 'restore/check')).status, 404);
      assert.equal((await s.saved(NAME(8), 'restore/check')).status, 200, 'free again after a refusal');
      assert.equal((await s.post('/restore/check', bytes, 'application/gzip')).status, 200);
      assert.equal(db.rows('workspaces'), 0, 'and all these checks wrote nothing');
    } finally { await s.close(); }
  });
});

describe('how the routes are written', () => {
  const route = read('routes/admin-backups.js');
  test('eight routes, all behind the platform gate', () => {
    assert.deepEqual([...route.matchAll(/^router\.(\w+)\('([^']+)', (\w+),/gm)].map(m => m.slice(1)),
      [['get', '/backups', 'requireAdmin'], ['put', '/backups/settings', 'requireAdmin'], ['get', '/backups/files/:name', 'requireAdmin'], ['delete', '/backups/files/:name', 'requireAdmin'],
        ['post', '/restore/check', 'requireAdmin'], ['post', '/restore', 'requireAdmin'],
        ['post', '/backups/files/:name/restore/check', 'requireAdmin'], ['post', '/backups/files/:name/restore', 'requireAdmin']]);
  });
  test('no route makes a backup, and a file is only ever reached through the folder\'s own module, by a name it has checked', () => {
    const code = route.replace(/\/\*[\s\S]*?\*\//, '');
    assert.equal(/readDatabase|database-backup|startWorker|\.run\(|\.claim\(|require\('fs|require\('path|path\.join|files\.(save|prune|dir|list)\(/.test(code), false);
    assert.deepEqual([...code.matchAll(/files\.(\w+)\(([^)]*)\)/g)].map(m => [m[1], m[2]]), [['open', 'req.params.name'], ['remove', 'req.params.name'], ['read', 'req.params.name, SAVED_MAX']]);
    assert.match(code, /out = await restorer\.restore\(pool, backup, \{ finish: db => schedule\.releaseClaim\(db\) \}\);/, 'the one thing a restore writes beyond the backup\'s rows: the backup\'s own claim goes');
    assert.match(code, /const \{ settings, error, field \} = schedule\.settingsOf\(req\.body\);\s+if \(error\) return res\.status\(400\)\.json\(\{ error, code: 'settings', field \}\);\s+await schedule\.saveSettings\(pool, settings\);/);
  });
  test('GET /backup (the download) is another route and still there', () => {
    assert.match(read('routes/admin-transfer.js'), /router\.get\('\/backup', requireAdmin,/);
    assert.equal(/router\.\w+\('\/backup'/.test(route), false);
  });
});
