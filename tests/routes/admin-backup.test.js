// ROUTE tests for GET /api/admin/backup — the whole database as one download (DATABASE_BACKUP_CHANGES Part 1,
// 2026-11-26; routes/admin-transfer.js, utils/database-backup.js).
//
// The real route over a stand-in catalog (tests/helpers/fake-catalog.js). The download is unpacked with the same
// utils/tar.js reader a restore will use. Pinned: the gate, that no cache may keep the file, that the file is whole
// or not sent at all, one backup at a time, and that an import does not take a backup for an export.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const crypto = require('crypto');
const express = require('express');
const { loadRoute, serve } = require('../helpers/load-route');
const { readTar, collect } = require('../../utils/tar');
const { catalogPool, SMALL } = require('../helpers/fake-catalog');
const { LEFT_OUT } = require('../../utils/database-backup');
const { read } = require('../helpers/client-fn');
const http = require('http');

// A database too large for the socket's buffers and one gzip cannot shrink away: the sending takes as long as the
// reader lets it. (4 MB of random text in 40 rows.)
const LARGE = () => {
  const spec = SMALL();
  spec.tables.push({ oid: 900, name: 'big_notes', key: ['id'], columns: [{ name: 'id', type: 'integer' }, { name: 'body', type: 'text' }],
    rows: Array.from({ length: 40 }, (_, i) => JSON.stringify({ id: String(i), body: crypto.randomBytes(75000).toString('base64') })) });
  return spec;
};
// A request whose answer is in the caller's hands: read it, hold it, or hang up.
const open = s => new Promise((resolve, reject) => { const req = http.get(`${s.base}/api/admin/backup`, res => resolve({ req, res })); req.on('error', reject); });
const until = async (ok, ms = 3000) => { const end = Date.now() + ms; while (!(await ok())) { if (Date.now() > end) throw new Error('waited too long'); await new Promise(r => setTimeout(r, 10)); } };

function server(pool, { isAdmin = true } = {}) {
  const session = (req, _res, next) => { req.session = { isAdmin }; next(); };
  return serve({ '/': session, '/api/admin': loadRoute('admin-transfer.js', { pool }) });
}
async function download(s, headers = {}) {
  const res = await fetch(`${s.base}/api/admin/backup`, { headers });
  return { res, bytes: Buffer.from(await res.arrayBuffer()) };
}
async function unpack(gz) {
  const entries = [];
  for await (const e of readTar([zlib.gunzipSync(gz)])) entries.push({ name: e.name, data: await collect(e.body) });
  return entries;
}
// console.log is the only record a backup leaves: kept for the test, and silent meanwhile
async function quiet(work) {
  const lines = [], was = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  try { return { value: await work(), lines }; } finally { console.log = was; }
}

describe('the gate', () => {
  test('no admin session and no secret → 401, nothing read', async () => {
    const pool = catalogPool(SMALL());
    const s = await server(pool, { isAdmin: false });
    try {
      const { res, bytes } = await download(s);
      assert.equal(res.status, 401);
      assert.equal(pool.log.length, 0);
      assert.doesNotMatch(bytes.toString('utf8'), /password_hash|\$2b\$/);
    } finally { await s.close(); }
  });
  test('a CRM login is not the console: a session of a workspace owner without isAdmin is refused', async () => {
    const pool = catalogPool(SMALL());
    const session = (req, _res, next) => { req.session = { userId: 5, workspaceId: 1, role: 'owner' }; next(); };
    const s = await serve({ '/': session, '/api/admin': loadRoute('admin-transfer.js', { pool }) });
    try {
      assert.equal((await download(s)).res.status, 401);
      assert.equal(pool.log.length, 0);
    } finally { await s.close(); }
  });
  test('X-Admin-Secret works without a session, as for every admin route — for a script that backs up every night', async () => {
    const saved = process.env.ADMIN_SECRET; process.env.ADMIN_SECRET = 'top-secret';
    const s = await server(catalogPool(SMALL()), { isAdmin: false });
    try {
      const { value } = await quiet(async () => [(await download(s, { 'x-admin-secret': 'top-secret' })).res.status, (await download(s, { 'x-admin-secret': 'wrong' })).res.status]);
      assert.deepEqual(value, [200, 401]);
    } finally { await s.close(); if (saved === undefined) delete process.env.ADMIN_SECRET; else process.env.ADMIN_SECRET = saved; }
  });
  test('the route is a GET behind requireAdmin and nothing else answers at that address', () => {
    const src = read('routes/admin-transfer.js');
    assert.match(src, /router\.get\('\/backup', requireAdmin, async \(req, res, next\) => \{/);
    assert.equal(src.split("'/backup'").length, 2, 'once');
  });
});

describe('the download', () => {
  test('a .tar.gz that no cache may keep, named by the moment', async () => {
    const s = await server(catalogPool(SMALL()));
    try {
      const { value: { res } } = await quiet(() => download(s));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'application/gzip');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.match(res.headers.get('content-disposition'), /^attachment; filename="upgrads-crm-backup-\d{4}-\d{2}-\d{2}-\d{4}\.tar\.gz"$/);
    } finally { await s.close(); }
  });
  test('backup.json first, then a file per table; every file is what backup.json says of it', async () => {
    const s = await server(catalogPool(SMALL()));
    try {
      const { value: { bytes } } = await quiet(() => download(s));
      const entries = await unpack(bytes);
      const manifest = JSON.parse(entries[0].data);
      assert.equal(entries[0].name, 'backup.json');
      assert.deepEqual(entries.slice(1).map(e => e.name), manifest.tables.map(t => t.file));
      assert.deepEqual(manifest.tables.map(t => t.name), ['api_keys', 'contacts', 'journey_watch', 'user_workspaces', 'users', 'we"ird name']);
      for (const t of manifest.tables) {
        const data = entries.find(e => e.name === t.file).data;
        assert.equal(data.length, t.bytes, t.name);
        assert.equal(crypto.createHash('sha256').update(data).digest('hex'), t.sha256, t.name);
      }
      assert.equal(entries.find(e => e.name === 'tables/contacts.ndjson').data.toString('utf8'), SMALL().tables[0].rows.map(r => r + '\n').join(''));
      assert.deepEqual(manifest.left_out, [{ name: 'session', why: LEFT_OUT.session, rows: 2 }]);
      assert.doesNotMatch(zlib.gunzipSync(bytes).toString('latin1'), /SESSION-COOKIE/);
    } finally { await s.close(); }
  });
  test('it only reads, in one snapshot, and gives its client back', async () => {
    const pool = catalogPool(SMALL());
    const s = await server(pool);
    try {
      await quiet(() => download(s));
      assert.equal(pool.log[0][0], 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      assert.equal(pool.log.at(-1)[0], 'COMMIT');
      assert.equal(pool.released, 1);
      assert.deepEqual(pool.direct, []);
    } finally { await s.close(); }
  });
  test('the one record it leaves is a line in the server\'s log: how much, never what', async () => {
    const s = await server(catalogPool(SMALL()));
    try {
      const { lines } = await quiet(() => download(s));
      assert.deepEqual(lines, ['[backup] the database was backed up: 6 tables, 8 rows']);
    } finally { await s.close(); }
  });
});

describe('whole or not at all', () => {
  test('a table that cannot be read → a JSON 500, not a file; nothing is logged as backed up', async () => {
    const pool = catalogPool({ ...SMALL(), failOn: /FROM "users"/ });
    const s = await server(pool);
    try {
      const { value: { res, bytes }, lines } = await quiet(() => download(s));
      assert.equal(res.status, 500);
      assert.match(res.headers.get('content-type'), /application\/json/);
      assert.equal(res.headers.get('content-disposition'), null);
      assert.equal(JSON.parse(bytes).error, 'Internal server error');
      assert.deepEqual(lines, []);
      assert.equal(pool.log.at(-1)[0], 'ROLLBACK');
    } finally { await s.close(); }
  });
  test('after a failure the next backup is made: the turn was given back', async () => {
    // the SAME router for both requests (the turn is the router's), over a pool that is swapped in between
    let pool = catalogPool({ ...SMALL(), failOn: /FROM "users"/ });
    const s = await server({ connect: () => pool.connect() });
    try {
      assert.equal((await download(s)).res.status, 500);
      pool = catalogPool(SMALL());
      assert.equal((await quiet(() => download(s))).value.res.status, 200);
    } finally { await s.close(); }
  });
});

describe('one at a time', () => {
  test('while one is being read a second gets 409 "busy" and reads nothing; afterwards the next one is made', async () => {
    let open; const hold = new Promise(resolve => { open = resolve; });
    const pool = catalogPool({ ...SMALL(), hold });
    const s = await server(pool);
    try {
      const { value } = await quiet(async () => {
        const first = download(s);
        while (!pool.log.length) await new Promise(r => setTimeout(r, 5));   // the first is inside its snapshot
        const second = await download(s);
        const readBySecond = pool.log.length;
        open();
        return { first: await first, second, readBySecond, third: await download(s) };
      });
      assert.equal(value.second.res.status, 409);
      assert.deepEqual(JSON.parse(value.second.bytes), { error: 'A backup is already being made. Try again in a moment.', code: 'busy' });
      assert.equal(value.readBySecond, 1, 'the refused one asked the database nothing');
      assert.equal(value.first.res.status, 200);
      assert.equal(value.third.res.status, 200);
      assert.equal((await unpack(value.first.bytes))[0].name, 'backup.json');
    } finally { await s.close(); }
  });
  test('a refused or unauthorised request does not take the turn', async () => {
    const pool = catalogPool(SMALL());
    const session = (req, _res, next) => { req.session = { isAdmin: req.headers['x-in'] === '1' }; next(); };
    const s = await serve({ '/': session, '/api/admin': loadRoute('admin-transfer.js', { pool }) });
    try {
      assert.equal((await download(s)).res.status, 401);
      assert.equal((await quiet(() => download(s, { 'x-in': '1' }))).value.res.status, 200);
    } finally { await s.close(); }
  });
});

describe('while the file is going out', () => {
  test('the turn is kept until the whole file has gone out, not only until the database was read', async () => {
    const pool = catalogPool(LARGE());
    const s = await server(pool);
    try {
      const { value } = await quiet(async () => {
        const first = await open(s);
        first.res.pause();                                                    // a slow reader: the headers came, the body waits
        await until(() => pool.log.some(([sql]) => sql === 'COMMIT'));         // the reading is over
        await new Promise(r => setTimeout(r, 150));
        const second = await download(s);
        const chunks = []; first.res.on('data', c => chunks.push(c));
        await new Promise(r => { first.res.on('end', r); first.res.resume(); });
        let third; await until(async () => (third = await download(s)).res.status !== 409);
        return { second: second.res.status, whole: (await unpack(Buffer.concat(chunks))).length, third: third.res.status };
      });
      assert.deepEqual(value, { second: 409, whole: 1 + 7, third: 200 });
    } finally { await s.close(); }
  });
  test('a reader that hangs up half-way: the server carries on, nothing is logged as backed up, and the next backup is made', async () => {
    const pool = catalogPool(LARGE());
    const s = await server(pool);
    const unhandled = []; const onUnhandled = e => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      const { value, lines } = await quiet(async () => {
        const first = await open(s);
        await new Promise(r => first.res.once('data', r));
        first.req.destroy();                                                  // gone after the first bytes
        let next; await until(async () => (next = await download(s)).res.status !== 409);
        await new Promise(r => setTimeout(r, 50));
        return { next: next.res.status, whole: (await unpack(next.bytes)).length };
      });
      assert.deepEqual(value, { next: 200, whole: 1 + 7 });
      assert.deepEqual(lines, ['[backup] the database was backed up: 7 tables, 48 rows'], 'one line, for the one that arrived');
      assert.deepEqual(unhandled, [], 'the broken download is nobody\'s unhandled error');
    } finally { process.off('unhandledRejection', onUnhandled); await s.close(); }
  });
  test('the line in the log is written after the sending, never before', () => {
    const src = read('routes/admin-transfer.js');
    const route = src.slice(src.indexOf("router.get('/backup'"), src.indexOf("router.get('/workspaces/:id/export'"));
    assert.ok(route.indexOf('await pipeline(') > 0 && route.indexOf('await pipeline(') < route.indexOf('console.log(`[backup]'));
    assert.match(route, /\} catch \(e\) \{\s*return res\.destroy\(e\);/, 'a broken sending ends the answer and skips the line');
  });
});

describe('a backup is not an export', () => {
  test('the import\'s check refuses a backup file: there is no workspace.json in it', async () => {
    const pool = catalogPool(SMALL());
    const app = express();
    app.use((req, _res, next) => { req.session = { isAdmin: true }; next(); });
    app.use(/^\/api\/admin\/workspaces\/\d+\/import(?=\/|$)/, express.raw({ type: '*/*', limit: '100mb' }));
    app.use('/api/admin', loadRoute('admin-transfer.js', { pool }));
    const srv = await new Promise(resolve => { const x = app.listen(0, '127.0.0.1', () => resolve(x)); });
    const base = `http://127.0.0.1:${srv.address().port}`;
    try {
      const { value: file } = await quiet(async () => Buffer.from(await (await fetch(`${base}/api/admin/backup`)).arrayBuffer()));
      const asked = pool.log.length;
      const res = await fetch(`${base}/api/admin/workspaces/1/import/check`, { method: 'POST', headers: { 'Content-Type': 'application/gzip' }, body: file });
      assert.equal(res.status, 400);
      assert.equal((await res.json()).code, 'not_bundle');
      assert.equal(pool.log.length, asked, 'refused before the database was asked anything');
    } finally { await new Promise(r => srv.close(r)); }
  });
});
