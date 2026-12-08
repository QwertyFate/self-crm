// UNIT tests for utils/backup-schedule.js (AUTO_BACKUP_CHANGES Part 1, 2026-12-08): the server makes a backup by
// itself — when one is due, which process makes it, what a failure does, what the console is told.
//
// The real module. The database is a stand-in that keeps platform_settings and answers the backup's own reading
// like a small Postgres catalog (tests/helpers/fake-catalog.js); the folder is a real one in the system's temporary
// place. Times are built on the machine's own clock, as the module does, so the tests hold in any time zone; the
// days the clock is put forward or back are run in a child process under Europe/Berlin. That the claim really lets
// only one of two processes through is shown on a real Postgres (the log names the harness).
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const { read: source } = require('../helpers/client-fn');
const { ROOT } = require('../helpers/load-route');
const { catalogPool, SMALL } = require('../helpers/fake-catalog');
// the app's own modules, from the app the run points at (TEST_APP_ROOT: a mirror for a fault run)
const { readTar, collect } = require(path.join(ROOT, 'utils', 'tar.js'));
const schedule = require(path.join(ROOT, 'utils', 'backup-schedule.js'));
const files = require(path.join(ROOT, 'utils', 'backup-files.js'));

const GET = 'SELECT value FROM platform_settings WHERE key=$1';
const PUT = 'INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, NOW()) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=NOW()';
const LOCKED = 'SELECT pg_advisory_xact_lock($1)';

// platform_settings as a map; every statement recorded with where it was asked ("pool" or "client N").
function makePool({ settings, state, catalog = SMALL(), fail = null } = {}) {
  const rows = new Map(); const asked = []; let clients = 0, released = 0;
  if (settings !== undefined) rows.set('backup', settings);
  if (state !== undefined) rows.set('backup_state', state);
  const cat = catalogPool(catalog);
  const answer = async (where, sql, params, inner) => {
    asked.push([where, sql, params]);
    if (fail && fail(sql, params, where)) throw new Error('the database is away');
    if (sql === GET) return { rows: rows.has(params[0]) ? [{ value: JSON.parse(JSON.stringify(rows.get(params[0]))) }] : [] };
    if (sql === PUT) { rows.set(params[0], JSON.parse(params[1])); return { rows: [], rowCount: 1 }; }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql === LOCKED) return { rows: [] };
    return inner(sql, params);   // the backup's own reading
  };
  return {
    rows, asked, get released() { return released; }, get clients() { return clients; },
    query: (sql, params) => answer('pool', sql, params, () => { throw new Error('the pool itself is asked: ' + sql); }),
    connect: async () => { const n = ++clients; const c = await cat.connect();
      return { query: (sql, params) => answer('client ' + n, sql, params, (s, p) => c.query(s, p)), release: () => { released++; } }; },
    get state() { return rows.get('backup_state'); }, get settings() { return rows.get('backup'); },
  };
}
const quiet = () => { const lines = []; return { lines, log: (...a) => lines.push(['log', a.join(' ')]), error: (...a) => lines.push(['error', a.join(' ')]) }; };
const DAILY = { on: true, every: 1, unit: 'days', at: '02:00', keep: 14 };
const at = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min, 0, 0);   // on this machine's clock
const iso = (...a) => at(...a).toISOString();

const savedDir = process.env.BACKUP_DIR, savedWorker = process.env.BACKUP_WORKER;
let root;
before(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-schedule-')); });
after(() => { fs.rmSync(root, { recursive: true, force: true }); for (const [k, v] of [['BACKUP_DIR', savedDir], ['BACKUP_WORKER', savedWorker]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
beforeEach(() => { process.env.BACKUP_DIR = path.join(fs.mkdtempSync(path.join(root, 'run-')), 'backups'); delete process.env.BACKUP_WORKER; });
const kept = () => (fs.existsSync(files.dir()) ? fs.readdirSync(files.dir()).sort() : []);

describe('the settings', () => {
  test('all five, each of its own kind: taken as they are', () => {
    assert.deepEqual(schedule.settingsOf(DAILY), { settings: DAILY });
    assert.deepEqual(schedule.settingsOf({ on: false, every: 52, unit: 'weeks', at: '23:59', keep: 365, more: 'ignored' }), { settings: { on: false, every: 52, unit: 'weeks', at: '23:59', keep: 365 } });
    assert.deepEqual(schedule.settingsOf({ ...DAILY, every: 365, at: '00:00', keep: 1 }).settings, { on: true, every: 365, unit: 'days', at: '00:00', keep: 1 });
  });
  test('anything missing or of another kind is refused, and the answer names the field', () => {
    const bad = (patch, field) => { const r = schedule.settingsOf({ ...DAILY, ...patch }); assert.deepEqual([r.settings, r.field, typeof r.error], [undefined, field, 'string'], JSON.stringify(patch)); return r.error; };
    for (const on of [undefined, null, 'true', 1, 0, 'on']) bad({ on }, 'on');
    for (const unit of [undefined, null, 'day', 'months', 'Days', '', 1, 'constructor', '__proto__', ['days']]) bad({ unit }, 'unit');
    for (const every of [undefined, null, 0, -1, 1.5, '1', 366, NaN, Infinity, true, [1]]) bad({ every }, 'every');
    assert.equal(bad({ every: 53, unit: 'weeks' }, 'every'), '"Every" must be a whole number from 1 to 52 weeks.');
    assert.equal(bad({ every: 366 }, 'every'), '"Every" must be a whole number from 1 to 365 days.');
    for (const time of [undefined, null, '', '2:00', '24:00', '02:60', '02:00:00', ' 02:00', '02.00', 200, '0200', 'noon', ['02:00'], { toString: () => '02:00' }]) bad({ at: time }, 'at');   // a list or an object that only READS like a time is none
    for (const keep of [undefined, null, 0, -1, 1.5, '14', 366, NaN, true]) bad({ keep }, 'keep');
    assert.equal(bad({ keep: 0 }, 'keep'), '"Keep the last" must be a whole number from 1 to 365.');
    for (const body of [undefined, null, 'x', 5, [], [DAILY]]) assert.equal(schedule.settingsOf(body).field, 'on', String(JSON.stringify(body)));
  });
  test('what is stored and is no complete schedule counts as the defaults: off', () => {
    assert.deepEqual(schedule.DEFAULTS, { on: false, every: 1, unit: 'days', at: '02:00', keep: 14 });
    for (const stored of [null, undefined, {}, 'x', [], { on: true }, { ...DAILY, keep: 0 }, { ...DAILY, at: '25:00' }]) assert.deepEqual(schedule.normal(stored), schedule.DEFAULTS, JSON.stringify(stored));
    assert.deepEqual(schedule.normal(DAILY), DAILY);
    assert.equal(Object.isFrozen(schedule.DEFAULTS), true, 'the defaults cannot be changed by a caller');
    assert.notEqual(schedule.normal(null), schedule.normal(null), 'each caller gets its own copy');
  });
});

describe('when a backup is due', () => {
  const due = (settings, state) => schedule.dueAt(settings, state);
  test('switched off: never', () => {
    for (const s of [{ ...DAILY, on: false }, null, undefined, {}, { ...DAILY, on: 'true' }]) assert.equal(due(s, { last_ok_at: iso(2026, 12, 1, 2) }), null);
  });
  test('no backup yet: now — switching it on makes the first one at the next tick', () => {
    for (const state of [{}, null, undefined, { last_ok_at: null }, { last_ok_at: 'not a date' }, { last_ok_at: 5 }]) assert.equal(due(DAILY, state).getTime(), 0, JSON.stringify(state));
  });
  test('every day at 02:00: the day after the last one, at 02:00 — whatever the time the last one was made', () => {
    for (const hour of [0, 2, 9, 23]) assert.deepEqual(due(DAILY, { last_ok_at: iso(2026, 12, 8, hour, 17) }), at(2026, 12, 9, 2, 0), `last at ${hour}:17`);
  });
  test('every N days, every N weeks, another time of day, across a month and a year', () => {
    assert.deepEqual(due({ ...DAILY, every: 3 }, { last_ok_at: iso(2026, 12, 8, 2) }), at(2026, 12, 11, 2, 0));
    assert.deepEqual(due({ ...DAILY, every: 1, unit: 'weeks', at: '23:30' }, { last_ok_at: iso(2026, 12, 8, 23, 30) }), at(2026, 12, 15, 23, 30));
    assert.deepEqual(due({ ...DAILY, every: 2, unit: 'weeks' }, { last_ok_at: iso(2026, 12, 25, 2) }), at(2027, 1, 8, 2, 0));
    assert.deepEqual(due({ ...DAILY, every: 365 }, { last_ok_at: iso(2026, 12, 8, 2) }), at(2027, 12, 8, 2, 0));
    assert.deepEqual(due({ ...DAILY, at: '00:00' }, { last_ok_at: iso(2026, 2, 28, 12) }), at(2026, 3, 1, 0, 0));
  });
  test('a server that was down makes it when it is up: the due moment stays in the past until one is made', () => {
    const d = due(DAILY, { last_ok_at: iso(2026, 12, 1, 2) });
    assert.deepEqual(d, at(2026, 12, 2, 2, 0));
    assert.ok(d < at(2026, 12, 8, 9, 0), 'due long ago: the next tick makes it');
    assert.deepEqual(due(DAILY, { last_ok_at: iso(2026, 12, 8, 9, 0) }), at(2026, 12, 9, 2, 0), 'and the one after that is back on the time of day');
  });
  test('after a failure: not before the hour is over — and no later than the schedule says when that is later', () => {
    assert.deepEqual(due(DAILY, { retry_at: iso(2026, 12, 8, 3, 0) }), at(2026, 12, 8, 3, 0), 'no backup yet, failed at 02:00');
    assert.deepEqual(due(DAILY, { last_ok_at: iso(2026, 12, 7, 2), retry_at: iso(2026, 12, 8, 3, 0) }), at(2026, 12, 8, 3, 0));
    assert.deepEqual(due(DAILY, { last_ok_at: iso(2026, 12, 8, 2), retry_at: iso(2026, 12, 8, 3, 0) }), at(2026, 12, 9, 2, 0), 'a wait that is over before the next one is due changes nothing');
    assert.deepEqual(due(DAILY, { last_ok_at: iso(2026, 12, 7, 2), retry_at: 'nonsense' }), at(2026, 12, 8, 2, 0));
  });
  test('the days the clock is put forward and back (run under Europe/Berlin)', () => {
    const script = `const s = require(${JSON.stringify(path.join(ROOT, 'utils', 'backup-schedule.js'))});
      const d = (at, last) => s.dueAt({ on: true, every: 1, unit: 'days', at, keep: 1 }, { last_ok_at: last }).toISOString();
      console.log(JSON.stringify([d('02:30', '2027-03-27T12:00:00Z'), d('02:30', '2026-10-24T12:00:00Z'), d('02:00', '2027-03-28T12:00:00Z'), d('03:00', '2027-03-27T12:00:00Z')]));`;
    const out = JSON.parse(execFileSync(process.execPath, ['-e', script], { env: { ...process.env, TZ: 'Europe/Berlin' }, encoding: 'utf8' }));
    assert.deepEqual(out, [
      '2027-03-28T01:30:00.000Z',   // 02:30 does not exist on 28 March 2027: it becomes 03:30 summer time
      '2026-10-25T00:30:00.000Z',   // 02:30 comes twice on 25 October 2026: the first of the two (still summer time)
      '2027-03-29T00:00:00.000Z',   // the day after: 02:00 summer time again
      '2027-03-28T01:00:00.000Z',   // 03:00 on the short day
    ]);
  });
});

describe('saving the settings', () => {
  test('written inside a transaction that holds the lock, on one connection that is given back', async () => {
    const pool = makePool({});
    assert.deepEqual(await schedule.saveSettings(pool, DAILY), DAILY);
    assert.deepEqual(pool.settings, DAILY);
    assert.deepEqual(pool.asked.map(a => [a[0], a[1]]), [['client 1', 'BEGIN'], ['client 1', LOCKED], ['client 1', GET], ['client 1', PUT], ['client 1', 'COMMIT']]);
    assert.deepEqual(pool.asked[1][2], [schedule.LOCK]);
    assert.deepEqual([pool.clients, pool.released, pool.state], [1, 1, undefined], 'what happened is not touched when there is nothing to clear');
  });
  test('a wait after a failure ends with it — nothing else of what happened is changed', async () => {
    const state = { last_ok_at: iso(2026, 12, 7, 2), last_error: 'the folder is full', retry_at: iso(2026, 12, 8, 3), last_file: 'x' };
    const pool = makePool({ settings: DAILY, state });
    await schedule.saveSettings(pool, { ...DAILY, keep: 3 });
    assert.deepEqual(pool.state, { ...state, retry_at: null });
    assert.equal(pool.settings.keep, 3);
  });
  test('the database away: rolled back, the connection given back, the error goes to the caller', async () => {
    const pool = makePool({ settings: DAILY, fail: sql => sql === PUT });
    await assert.rejects(schedule.saveSettings(pool, { ...DAILY, keep: 3 }), /the database is away/);
    assert.deepEqual([pool.asked.at(-1)[1], pool.released, pool.settings.keep], ['ROLLBACK', 1, 14]);
  });
});

describe('the claim: one backup per due moment, whoever asks', () => {
  const NOW = at(2026, 12, 8, 2, 0);
  test('due and unclaimed: the claim is written, and the job comes back with the settings', async () => {
    const pool = makePool({ settings: DAILY, state: { last_ok_at: iso(2026, 12, 7, 2) } });
    const job = await schedule.claim(pool, { now: NOW, host: 'server-a' });
    assert.deepEqual(job, { settings: DAILY, state: { last_ok_at: iso(2026, 12, 7, 2), claimed_at: NOW.toISOString(), claimed_by: 'server-a' } });
    assert.deepEqual(pool.state, job.state);
    assert.deepEqual(pool.asked.map(a => a[1]), ['BEGIN', LOCKED, GET, GET, PUT, 'COMMIT'], 'looked at and written under the lock');
    assert.equal(pool.released, 1);
  });
  test('the second one to ask finds the claim and makes nothing', async () => {
    const pool = makePool({ settings: DAILY, state: { last_ok_at: iso(2026, 12, 7, 2) } });
    assert.ok(await schedule.claim(pool, { now: NOW, host: 'server-a' }));
    assert.equal(await schedule.claim(pool, { now: new Date(NOW.getTime() + 60000), host: 'laptop' }), null);
    assert.equal(pool.state.claimed_by, 'server-a');
    assert.equal(pool.asked.filter(a => a[1] === PUT).length, 1);
  });
  test('a claim older than half an hour is a process that died: the next one takes over', async () => {
    const claimedAt = new Date(NOW.getTime() - schedule.CLAIM_MS);
    const pool = makePool({ settings: DAILY, state: { last_ok_at: iso(2026, 12, 7, 2), claimed_at: claimedAt.toISOString(), claimed_by: 'gone' } });
    assert.equal((await schedule.claim(pool, { now: NOW, host: 'server-a' })).state.claimed_by, 'server-a');
    const fresh = makePool({ settings: DAILY, state: { last_ok_at: iso(2026, 12, 7, 2), claimed_at: new Date(claimedAt.getTime() + 1000).toISOString(), claimed_by: 'busy' } });
    assert.equal(await schedule.claim(fresh, { now: NOW, host: 'server-a' }), null, 'a second younger than that: still its own');
  });
  test('not due yet, switched off, or nothing saved at all: nothing is claimed and nothing is written', async () => {
    for (const [settings, state, now] of [
      [DAILY, { last_ok_at: iso(2026, 12, 7, 2) }, at(2026, 12, 8, 1, 59)],
      [{ ...DAILY, on: false }, {}, NOW],
      [undefined, undefined, NOW],
      [DAILY, { last_ok_at: iso(2026, 12, 7, 2), retry_at: iso(2026, 12, 8, 3) }, at(2026, 12, 8, 2, 30)],
    ]) {
      const pool = makePool({ settings, state });
      assert.equal(await schedule.claim(pool, { now, host: 'server-a' }), null);
      assert.deepEqual([pool.asked.filter(a => a[1] === PUT).length, pool.asked.at(-1)[1], pool.released], [0, 'COMMIT', 1]);
    }
  });
  test('exactly at the due moment it is due; no backup yet is due at once', async () => {
    assert.ok(await schedule.claim(makePool({ settings: DAILY, state: { last_ok_at: iso(2026, 12, 7, 15) } }), { now: at(2026, 12, 8, 2, 0), host: 'a' }));
    assert.ok(await schedule.claim(makePool({ settings: DAILY }), { now: at(2026, 12, 8, 15, 42), host: 'a' }));
  });
});

describe('after a restore (Part 4): the claim that came with the backup is taken away', () => {
  const STATE = { last_ok_at: iso(2026, 12, 7, 2), last_file: 'upgrads-crm-backup-2026-12-07-0100.tar.gz', last_bytes: 10, last_tables: 3, last_rows: 4, host: 'old-server',
    claimed_at: iso(2026, 12, 8, 2), claimed_by: 'old-server' };
  test('claimed_at and claimed_by go; everything else of the state — and the schedule — stays as the backup has it', async () => {
    const pool = makePool({ settings: DAILY, state: STATE });
    assert.equal(await schedule.releaseClaim(pool), true);
    assert.deepEqual(pool.state, { ...STATE, claimed_at: null, claimed_by: null });
    assert.deepEqual(pool.settings, DAILY);
  });
  test('it asks through the handle it is given: no transaction of its own, no lock, no second connection — it is the restore\'s', async () => {
    const pool = makePool({ settings: DAILY, state: STATE });
    await schedule.releaseClaim(pool);
    assert.deepEqual(pool.asked.map(a => [a[0], a[1]]), [['pool', GET], ['pool', PUT]]);
    assert.deepEqual([pool.asked[0][2], pool.asked[1][2][0], pool.clients], [['backup_state'], 'backup_state', 0]);
  });
  test('a state without a claim — or no state at all — is not written: such a backup comes back as it is', async () => {
    for (const state of [undefined, null, {}, 'nonsense', { last_ok_at: iso(2026, 12, 7, 2) }, { ...STATE, claimed_at: null, claimed_by: null }]) {
      const pool = makePool({ settings: DAILY, state });
      assert.equal(await schedule.releaseClaim(pool), false, JSON.stringify(state));
      assert.deepEqual(pool.asked.map(a => a[1]), [GET], JSON.stringify(state));
    }
  });
  test('half a claim is one too: only the name of who claimed, or only the moment', async () => {
    for (const half of [{ claimed_by: 'old-server' }, { claimed_at: iso(2026, 12, 8, 2) }]) {
      const pool = makePool({ settings: DAILY, state: half });
      assert.equal(await schedule.releaseClaim(pool), true);
      assert.deepEqual(pool.state, { claimed_at: null, claimed_by: null });
    }
  });
  test('what it is for: a minute after the backup was made the console would say "being made" and the worker would wait — afterwards neither', async () => {
    const now = new Date(Date.parse(STATE.claimed_at) + 60000);
    const pool = makePool({ settings: DAILY, state: STATE });
    assert.equal((await schedule.status(pool, { now })).running, true, 'as the backup has it');
    assert.equal(await schedule.claim(pool, { now, host: 'new-server' }), null);
    await schedule.releaseClaim(pool);
    assert.equal((await schedule.status(pool, { now })).running, false);
    assert.equal((await schedule.claim(pool, { now, host: 'new-server' })).state.claimed_by, 'new-server', 'a backup that is due is this server\'s to make');
  });
  test('the database away: the error goes to the caller, so the restore it belongs to is taken back', async () => {
    await assert.rejects(schedule.releaseClaim(makePool({ settings: DAILY, state: STATE, fail: sql => sql === PUT })), /the database is away/);
    await assert.rejects(schedule.releaseClaim(makePool({ settings: DAILY, state: STATE, fail: sql => sql === GET })), /the database is away/);
  });
});

describe('one backup: read, written, the oldest deleted, recorded', () => {
  const NOW = new Date('2026-12-08T01:00:00.000Z');
  const job = (state = {}) => ({ settings: { ...DAILY, keep: 2 }, state: { ...state, claimed_at: NOW.toISOString(), claimed_by: 'server-a' }, now: NOW, host: 'server-a' });
  test('the file is in the folder under the backup\'s name, whole, and what happened is written down', async () => {
    const pool = makePool({ settings: DAILY }), out = quiet();
    const done = await schedule.run(pool, { ...job(), log: out });
    assert.deepEqual(kept(), ['upgrads-crm-backup-2026-12-08-0100.tar.gz']);
    const bytes = fs.statSync(path.join(files.dir(), kept()[0])).size;
    const tables = SMALL().tables.filter(t => t.name !== 'session');
    assert.deepEqual(done, { claimed_at: null, claimed_by: null, last_try_at: NOW.toISOString(), host: 'server-a', last_ok_at: NOW.toISOString(), last_file: kept()[0], last_bytes: bytes,
      last_tables: tables.length, last_rows: tables.reduce((n, t) => n + t.rows.length, 0), last_error: null, retry_at: null, prune_error: null, last_removed: 0 });
    assert.deepEqual(pool.state, done, 'the same is in the database');
    const entries = []; for await (const e of readTar([zlib.gunzipSync(fs.readFileSync(path.join(files.dir(), kept()[0])))])) entries.push([e.name, await collect(e.body)]);
    const manifest = JSON.parse(entries[0][1].toString('utf8'));
    assert.deepEqual([entries[0][0], manifest.format, manifest.created_at, manifest.tables.map(t => t.file)], ['backup.json', 'upgrads-crm-backup', NOW.toISOString(), entries.slice(1).map(e => e[0])]);
    assert.deepEqual(out.lines, [['log', `[backup] an automatic backup was saved: ${kept()[0]}, ${done.last_tables} tables, ${done.last_rows} rows`]]);
  });
  test('the database is only read: the backup\'s own snapshot, and one statement that records the result', async () => {
    const pool = makePool({ settings: DAILY });
    await schedule.run(pool, { ...job(), log: quiet() });
    assert.equal(pool.asked.find(a => a[0] === 'client 1')[1], 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    assert.deepEqual(pool.asked.filter(a => /^(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER)/i.test(a[1])).map(a => [a[0], a[1], a[2][0]]), [['pool', PUT, 'backup_state']]);
  });
  test('beyond the number kept the oldest go; what was there before and is no backup stays', async () => {
    fs.mkdirSync(files.dir(), { recursive: true });
    for (const name of ['upgrads-crm-backup-2026-12-05-0100.tar.gz', 'upgrads-crm-backup-2026-12-06-0100.tar.gz', 'upgrads-crm-backup-2026-12-07-0100.tar.gz', 'notes.txt']) fs.writeFileSync(path.join(files.dir(), name), 'x');
    const done = await schedule.run(makePool({ settings: DAILY }), { ...job(), log: quiet() });
    assert.deepEqual(kept(), ['notes.txt', 'upgrads-crm-backup-2026-12-07-0100.tar.gz', 'upgrads-crm-backup-2026-12-08-0100.tar.gz']);
    assert.equal(done.last_removed, 2);
  });
  test('the database cannot be read: no file, the failure is written down with when to try again, and the last good backup stays named', async () => {
    const before = { last_ok_at: '2026-12-07T01:00:00.000Z', last_file: 'upgrads-crm-backup-2026-12-07-0100.tar.gz', last_bytes: 9, last_tables: 3, last_rows: 5 };
    const pool = makePool({ settings: DAILY, fail: (sql, p, where) => where !== 'pool' && /FROM pg_class c JOIN pg_namespace/.test(sql) }), out = quiet();
    const done = await schedule.run(pool, { ...job(before), log: out });
    assert.deepEqual(kept(), []);
    assert.deepEqual(done, { ...before, claimed_at: null, claimed_by: null, last_try_at: NOW.toISOString(), host: 'server-a', last_error: 'the database is away', retry_at: new Date(NOW.getTime() + schedule.RETRY_MS).toISOString() });
    assert.deepEqual([pool.state, out.lines], [done, [['error', '[backup] the automatic backup failed: the database is away']]]);
    assert.equal(schedule.RETRY_MS, 3600000);
  });
  test('the folder cannot be written: the same — a failure, no claim left behind', async () => {
    fs.mkdirSync(path.dirname(files.dir()), { recursive: true });
    fs.writeFileSync(files.dir(), 'a file where the folder should be');
    const pool = makePool({ settings: DAILY });
    const done = await schedule.run(pool, { ...job(), log: quiet() });
    assert.match(done.last_error, /^the backup could not be written to the folder \(\w+\)$/);
    assert.deepEqual([done.last_ok_at, done.claimed_at, typeof done.retry_at], [undefined, null, 'string']);
  });
  test('the old ones cannot be deleted: the backup still counts, and the state says what did not work', async () => {
    const real = files.prune, out = quiet();
    files.prune = async () => { throw new Error('permission denied'); };
    try {
      const done = await schedule.run(makePool({ settings: DAILY }), { ...job(), log: out });
      assert.deepEqual([done.last_ok_at, done.last_error, done.retry_at, done.prune_error, kept().length], [NOW.toISOString(), null, null, 'permission denied', 1]);
      assert.deepEqual(out.lines.map(l => l[0]), ['error', 'log']);
    } finally { files.prune = real; }
  });
  test('a failure after a failure and a success after a failure: the error and the wait are replaced, then cleared', async () => {
    const failing = makePool({ settings: DAILY, fail: (sql, p, where) => where !== 'pool' && /FROM pg_class c JOIN pg_namespace/.test(sql) });
    const first = await schedule.run(failing, { ...job(), log: quiet() });
    const pool = makePool({ settings: DAILY });
    const second = await schedule.run(pool, { ...job(first), log: quiet() });
    assert.deepEqual([first.last_error, second.last_error, second.retry_at, second.last_ok_at], ['the database is away', null, null, NOW.toISOString()]);
  });
  test('a very long error is cut; an error without a text is still an error', async () => {
    const pool = makePool({ settings: DAILY, fail: (sql, p, where) => where !== 'pool' && /^BEGIN ISOLATION/.test(sql) });
    const real = Error.prototype.toString;
    const long = makePool({ settings: DAILY });
    long.connect = async () => { throw new Error('x'.repeat(1000)); };
    assert.equal((await schedule.run(long, { ...job(), log: quiet() })).last_error.length, 300);
    const none = makePool({ settings: DAILY });
    none.connect = async () => { throw undefined; };   // eslint-disable-line no-throw-literal
    assert.equal((await schedule.run(none, { ...job(), log: quiet() })).last_error, 'error');
    assert.equal(Error.prototype.toString, real);
    assert.equal((await schedule.run(pool, { ...job(), log: quiet() })).last_error, 'the database is away');
  });
});

describe('the worker', () => {
  const stopAll = () => { const w = schedule.startWorker({}, { intervalMs: 3600000 }); w.stop(); };
  beforeEach(stopAll);
  test('a tick claims and makes the backup that is due, and nothing when none is', async () => {
    const pool = makePool({ settings: DAILY }), out = quiet();
    const w = schedule.startWorker(pool, { intervalMs: 3600000, log: out, host: 'server-a' });
    try {
      const done = await w.tick(new Date('2026-12-08T01:00:00.000Z'));
      assert.deepEqual([done.last_file, done.host, kept()], ['upgrads-crm-backup-2026-12-08-0100.tar.gz', 'server-a', ['upgrads-crm-backup-2026-12-08-0100.tar.gz']]);
      assert.equal(await w.tick(new Date('2026-12-08T01:01:00.000Z')), null, 'a minute later nothing is due');
      assert.equal(kept().length, 1);
      const next = schedule.dueAt(DAILY, pool.state);
      assert.equal(await w.tick(new Date(next.getTime() - 1)), null);
      assert.ok(await w.tick(next), 'at the next due moment the next one is made');
      assert.equal(kept().length, 2);
    } finally { w.stop(); }
  });
  test('it never throws into the server: a database that is away is a line in the log, and the next tick tries again', async () => {
    let away = true;
    const pool = makePool({ settings: DAILY, fail: () => away }), out = quiet();
    const w = schedule.startWorker(pool, { intervalMs: 3600000, log: out, host: 'a' });
    try {
      assert.equal(await w.tick(new Date('2026-12-08T01:00:00.000Z')), null);
      assert.deepEqual(out.lines, [['error', 'backup worker: the database is away']]);
      away = false;
      assert.ok(await w.tick(new Date('2026-12-08T01:01:00.000Z')));
    } finally { w.stop(); }
  });
  test('one tick at a time: a second one while the first still works does nothing', async () => {
    let let_go; const hold = new Promise(r => { let_go = r; });
    const pool = makePool({ settings: DAILY, catalog: { ...SMALL(), hold } });
    const w = schedule.startWorker(pool, { intervalMs: 3600000, log: quiet(), host: 'a' });
    try {
      const first = w.tick(new Date('2026-12-08T01:00:00.000Z'));
      assert.equal(await w.tick(new Date('2026-12-08T01:00:30.000Z')), null);
      let_go();
      assert.ok(await first);
      assert.equal(kept().length, 1);
    } finally { w.stop(); }
  });
  test('started once: a second start hands back the same worker; stop lets it be started anew; the timer does not keep the process alive', () => {
    const a = schedule.startWorker(makePool({}), { intervalMs: 3600000 });
    assert.equal(schedule.startWorker(makePool({}), { intervalMs: 5 }), a);
    a.stop();
    const b = schedule.startWorker(makePool({}), { intervalMs: 3600000 });
    assert.notEqual(b, a);
    b.stop();
    const code = source('utils/backup-schedule.js');
    assert.match(code, /const timer = setInterval\(\(\) => \{ tick\(\); \}, intervalMs\);\s+if \(typeof timer\.unref === 'function'\) timer\.unref\(\);/);
    assert.match(code, /function startWorker\(pool, \{ intervalMs = 60000, log = console, host = os\.hostname\(\) \} = \{\}\)/, 'once a minute');
  });
  test('the server starts it at boot unless BACKUP_WORKER=0, after the database is ready', () => {
    const server = source('server.js');
    assert.match(server, /if \(process\.env\.BACKUP_WORKER !== '0'\) require\('\.\/utils\/backup-schedule'\)\.startWorker\(pool\);/);
    assert.ok(server.indexOf("require('./utils/backup-schedule').startWorker(pool)") > server.indexOf("require('./utils/journey-run').startWorker(pool"), 'beside the other workers');
    assert.match(server, /^app\.use\('\/api\/admin',\s+require\('\.\/routes\/admin-backups'\)\);/m, 'mounted — a line of code, not a comment');
    assert.match(server, /^    if \(process\.env\.BACKUP_WORKER !== '0'\) require\('\.\/utils\/backup-schedule'\)\.startWorker\(pool\);$/m);
  });
});

describe('what the console is told', () => {
  const NOW = at(2026, 12, 8, 14, 32);
  test('nothing saved yet: the defaults, off, no last, no next, an empty folder', async () => {
    const s = await schedule.status(makePool({}), { now: NOW, host: 'server-a' });
    assert.deepEqual(s, { settings: schedule.DEFAULTS, last: null, failed: null, prune_error: null, next: null, running: false,
      server: { clock: '2026-12-08 14:32', zone: s.server.zone, host: 'server-a' }, folder: { path: files.dir(), kept: 0, bytes: 0, error: null, files: [] }, worker: true });
    assert.match(s.server.zone, /^UTC[+-]\d\d:\d\d$/);
    const off = -NOW.getTimezoneOffset();
    assert.equal(s.server.zone, `UTC${off < 0 ? '-' : '+'}${String(Math.floor(Math.abs(off) / 60)).padStart(2, '0')}:${String(Math.abs(off) % 60).padStart(2, '0')}`);
  });
  test('after a backup: the last one on the server\'s clock, the next one, and what is in the folder', async () => {
    fs.mkdirSync(files.dir(), { recursive: true });
    fs.writeFileSync(path.join(files.dir(), 'upgrads-crm-backup-2026-12-07-1800.tar.gz'), 'x'.repeat(10));
    fs.writeFileSync(path.join(files.dir(), 'upgrads-crm-backup-2026-12-08-1800.tar.gz'), 'x'.repeat(32));
    fs.writeFileSync(path.join(files.dir(), 'something-else.txt'), 'x'.repeat(500));
    const state = { last_ok_at: iso(2026, 12, 8, 2, 0), last_file: 'upgrads-crm-backup-2026-12-08-1800.tar.gz', last_bytes: 32, last_tables: 62, last_rows: 4812, host: 'server-a' };
    const s = await schedule.status(makePool({ settings: DAILY, state }), { now: NOW, host: 'server-a' });
    assert.deepEqual(s.last, { at: state.last_ok_at, clock: '2026-12-08 02:00', file: state.last_file, bytes: 32, tables: 62, rows: 4812, host: 'server-a', here: true });
    assert.deepEqual(s.next, { at: at(2026, 12, 9, 2, 0).toISOString(), clock: '2026-12-09 02:00', overdue: false });
    assert.deepEqual([s.folder.kept, s.folder.bytes, s.failed, s.running], [2, 42, null, false]);
  });
  test('the kept files are told, newest first, each with its size and when it was written on the server\'s clock (Part 2)', async () => {
    fs.mkdirSync(files.dir(), { recursive: true });
    const made = [['upgrads-crm-backup-2026-12-06-1800.tar.gz', 5, at(2026, 12, 7, 2, 0)], ['upgrads-crm-backup-2026-12-08-1800.tar.gz', 7, at(2026, 12, 9, 2, 0)], ['upgrads-crm-backup-2026-12-07-1800.tar.gz', 6, at(2026, 12, 8, 2, 1)]];
    for (const [name, size, when] of made) { fs.writeFileSync(path.join(files.dir(), name), 'x'.repeat(size)); fs.utimesSync(path.join(files.dir(), name), when, when); }
    fs.writeFileSync(path.join(files.dir(), 'something-else.txt'), 'x');
    const s = await schedule.status(makePool({ settings: DAILY, state: { last_ok_at: iso(2026, 12, 9, 2), last_file: 'upgrads-crm-backup-2026-12-08-1800.tar.gz' } }), { now: NOW });
    assert.deepEqual(s.folder.files, [
      { name: 'upgrads-crm-backup-2026-12-08-1800.tar.gz', bytes: 7, saved_at: at(2026, 12, 9, 2, 0).toISOString(), clock: '2026-12-09 02:00' },
      { name: 'upgrads-crm-backup-2026-12-07-1800.tar.gz', bytes: 6, saved_at: at(2026, 12, 8, 2, 1).toISOString(), clock: '2026-12-08 02:01' },
      { name: 'upgrads-crm-backup-2026-12-06-1800.tar.gz', bytes: 5, saved_at: at(2026, 12, 7, 2, 0).toISOString(), clock: '2026-12-07 02:00' },
    ]);
    assert.deepEqual([s.folder.kept, s.folder.bytes, s.last.here], [3, 18, true]);
  });
  test('the last backup\'s file is said to be here only while it lies in this server\'s folder', async () => {
    fs.mkdirSync(files.dir(), { recursive: true });
    fs.writeFileSync(path.join(files.dir(), 'upgrads-crm-backup-2026-12-07-1800.tar.gz'), 'x');
    const state = { last_ok_at: iso(2026, 12, 9, 2), last_file: 'upgrads-crm-backup-2026-12-08-1800.tar.gz' };
    assert.equal((await schedule.status(makePool({ settings: DAILY, state }), { now: NOW })).last.here, false, 'deleted since, or saved on another machine');
    assert.equal((await schedule.status(makePool({ settings: DAILY, state: { ...state, last_file: 'upgrads-crm-backup-2026-12-07-1800.tar.gz' } }), { now: NOW })).last.here, true);
    assert.equal((await schedule.status(makePool({ settings: DAILY, state: { last_ok_at: iso(2026, 12, 9, 2) } }), { now: NOW })).last.here, false, 'a state that names no file');
  });
  test('switched on with no backup yet, or one that is overdue: next says so', async () => {
    const first = (await schedule.status(makePool({ settings: DAILY }), { now: NOW })).next;
    assert.deepEqual([first.at, first.overdue], [new Date(0).toISOString(), true], 'no backup yet: due at once');
    const late = await schedule.status(makePool({ settings: DAILY, state: { last_ok_at: iso(2026, 12, 1, 2) } }), { now: NOW });
    assert.deepEqual([late.next.clock, late.next.overdue], ['2026-12-02 02:00', true]);
    const exact = await schedule.status(makePool({ settings: DAILY, state: { last_ok_at: iso(2026, 12, 7, 2) } }), { now: at(2026, 12, 8, 2, 0) });
    assert.equal(exact.next.overdue, true, 'at the due moment itself it is due');
  });
  test('a failure: what went wrong, when, and when it is tried again — the last good backup still shown', async () => {
    const state = { last_ok_at: iso(2026, 12, 7, 2), last_file: 'f', last_try_at: iso(2026, 12, 8, 2), last_error: 'the folder is full', retry_at: iso(2026, 12, 8, 3), prune_error: 'cannot delete', host: 'laptop' };
    const s = await schedule.status(makePool({ settings: DAILY, state }), { now: NOW, host: 'server-a' });
    assert.deepEqual(s.failed, { at: state.last_try_at, clock: '2026-12-08 02:00', error: 'the folder is full', retry_clock: '2026-12-08 03:00', host: 'laptop' });
    assert.deepEqual([s.last.clock, s.last.host, s.prune_error, s.server.host], ['2026-12-07 02:00', 'laptop', 'cannot delete', 'server-a']);
  });
  test('being made right now: said while the claim is fresh, not once it is stale', async () => {
    const claimed = minutes => ({ last_ok_at: iso(2026, 12, 7, 2), claimed_at: new Date(NOW.getTime() - minutes * 60000).toISOString(), claimed_by: 'x' });
    assert.equal((await schedule.status(makePool({ settings: DAILY, state: claimed(1) }), { now: NOW })).running, true);
    assert.equal((await schedule.status(makePool({ settings: DAILY, state: claimed(30) }), { now: NOW })).running, false);
  });
  test('a folder that cannot be read is said, not hidden; a process that makes none says so', async () => {
    fs.mkdirSync(path.dirname(files.dir()), { recursive: true });
    fs.writeFileSync(files.dir(), 'a file where the folder should be');
    const s = await schedule.status(makePool({ settings: DAILY }), { now: NOW });
    assert.deepEqual(s.folder, { path: files.dir(), kept: 0, bytes: 0, error: 'the folder of the backups could not be read (ENOTDIR)', files: [] });
    process.env.BACKUP_WORKER = '0';
    assert.equal((await schedule.status(makePool({}), { now: NOW })).worker, false);
    process.env.BACKUP_WORKER = '1';
    assert.equal((await schedule.status(makePool({}), { now: NOW })).worker, true);
  });
  test('it only reads: two questions to the database, no claim, no file', async () => {
    const pool = makePool({ settings: DAILY });
    await schedule.status(pool, { now: NOW });
    assert.deepEqual(pool.asked, [['pool', GET, ['backup']], ['pool', GET, ['backup_state']]]);
    assert.deepEqual(kept(), []);
  });
});

describe('how it is built', () => {
  const code = source('utils/backup-schedule.js').replace(/\/\*[\s\S]*?\*\//, '');
  test('the pool is handed in: no require of the database module', () => {
    assert.deepEqual([...code.matchAll(/require\('([^']+)'\)/g)].map(m => m[1]), ['os', './database-backup', './backup-files']);
  });
  test('the two rows it keeps are platform settings — not part of a workspace\'s export, and in the backup like every table', () => {
    assert.deepEqual([schedule.KEY, schedule.STATE_KEY], ['backup', 'backup_state']);
    assert.match(source('utils/workspace-export.js'), /platform_settings: 'platform'/);
    assert.doesNotMatch(source('db.js'), /backup_state|backup_runs/, 'no new table');
  });
  test('the lock is one that holds behind a transaction pooler: taken inside the transaction, gone with it', () => {
    assert.match(code, /await client\.query\('BEGIN'\);\s+await client\.query\('SELECT pg_advisory_xact_lock\(\$1\)', \[LOCK\]\);/);
    assert.doesNotMatch(code, /pg_advisory_lock\(|pg_try_advisory_lock\(/);
  });
});
