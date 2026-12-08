// UNIT tests for utils/backup-files.js (AUTO_BACKUP_CHANGES Part 1, 2026-12-08): the folder the automatic backups
// are kept in — on this server's disk, one .tar.gz per backup.
//
// The real file module on a folder of its own in the system's temporary place, made for this run and taken away
// after it. Nothing of the app's own data/ folder is touched.
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { read: source } = require('../helpers/client-fn');
const { ROOT } = require('../helpers/load-route');
// the app's own modules, from the app the run points at (TEST_APP_ROOT: a mirror for a fault run)
const { readTar, collect } = require(path.join(ROOT, 'utils', 'tar.js'));
const files = require(path.join(ROOT, 'utils', 'backup-files.js'));

const saved = process.env.BACKUP_DIR;
let root, dir;
before(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-files-')); });
after(() => { fs.rmSync(root, { recursive: true, force: true }); if (saved === undefined) delete process.env.BACKUP_DIR; else process.env.BACKUP_DIR = saved; });
beforeEach(() => { dir = fs.mkdtempSync(path.join(root, 'run-')); process.env.BACKUP_DIR = path.join(dir, 'backups'); });

const NAME = (day, time = '0200') => `upgrads-crm-backup-2026-12-${String(day).padStart(2, '0')}-${time}.tar.gz`;
const ENTRIES = (text = 'hello') => { const a = Buffer.from('{"format":"upgrads-crm-backup"}'), b = Buffer.from(text + '\n');
  return [{ name: 'backup.json', size: a.length, body: a, mtime: 0 }, { name: 'tables/contacts.ndjson', size: b.length, body: b, mtime: 0 }]; };
const names = () => (fs.existsSync(files.dir()) ? fs.readdirSync(files.dir()).sort() : []);
const unpack = async file => { const out = []; for await (const e of readTar([zlib.gunzipSync(fs.readFileSync(file))])) out.push([e.name, (await collect(e.body)).toString('utf8')]); return out; };

describe('the folder', () => {
  test('data/backups in the app\'s folder, or what BACKUP_DIR names', () => {
    assert.equal(files.dir(), path.join(dir, 'backups'));
    for (const none of ['', '   ']) { process.env.BACKUP_DIR = none; assert.equal(files.dir(), path.join(ROOT, 'data', 'backups'), JSON.stringify(none)); }
    delete process.env.BACKUP_DIR;
    assert.equal(files.dir(), path.join(ROOT, 'data', 'backups'));
    process.env.BACKUP_DIR = 'somewhere/else';
    assert.equal(files.dir(), path.resolve('somewhere/else'), 'a folder named from where the server runs');
  });
  test('it is never committed, a file in it does not restart the server under "npm run dev", and .env.example names it', () => {
    assert.match(source('.gitignore'), /^data\/$/m);
    assert.deepEqual(JSON.parse(source('package.json')).nodemonConfig, { ignore: ['data/*'] });
    const env = source('.env.example');
    assert.match(env, /^# BACKUP_DIR=$/m);
    assert.match(env, /^# BACKUP_WORKER=$/m);
  });
});

describe('a backup is saved', () => {
  test('one gzipped tar under the backup\'s own name, holding the entries it was given', async () => {
    const r = await files.save(NAME(8), ENTRIES('row 1'));
    assert.deepEqual(names(), [NAME(8)]);
    assert.deepEqual(r, { name: NAME(8), bytes: fs.statSync(path.join(files.dir(), NAME(8))).size });
    assert.ok(r.bytes > 20);
    assert.deepEqual(await unpack(path.join(files.dir(), NAME(8))), [['backup.json', '{"format":"upgrads-crm-backup"}'], ['tables/contacts.ndjson', 'row 1\n']]);
  });
  test('the folder is made when it is first needed — for this user only, and so is the file', async () => {
    assert.equal(fs.existsSync(files.dir()), false);
    await files.save(NAME(8), ENTRIES());
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(files.dir()).mode & 0o777, 0o700);
      assert.equal(fs.statSync(path.join(files.dir(), NAME(8))).mode & 0o777, 0o600);
    }
  });
  test('saved again under the same name (two in one minute): the whole file is replaced, nothing is left beside it', async () => {
    await files.save(NAME(8), ENTRIES('first'));
    await files.save(NAME(8), ENTRIES('second'));
    assert.deepEqual(names(), [NAME(8)]);
    assert.deepEqual((await unpack(path.join(files.dir(), NAME(8))))[1], ['tables/contacts.ndjson', 'second\n']);
  });
  test('only a backup\'s own name is ever written: nothing else becomes a file, anywhere', async () => {
    for (const odd of ['', 'x.tar.gz', '../' + NAME(8), 'sub/' + NAME(8), NAME(8) + '.tmp', NAME(8).replace('.tar.gz', '.zip'), 'upgrads-crm-backup-2026-12-8-0200.tar.gz', ' ' + NAME(8), NAME(8) + '\n', null, undefined, 5, {}, [NAME(8)]]) {
      await assert.rejects(files.save(odd, ENTRIES()), files.BackupFileError, String(odd));
    }
    assert.deepEqual([names(), fs.readdirSync(dir)], [[], []]);
  });
  test('a folder that cannot be written: an error that says so, and no half file is left', async () => {
    await files.save(NAME(7), ENTRIES());
    fs.mkdirSync(path.join(files.dir(), NAME(8)));   // a folder where the file should go: the last step fails
    await assert.rejects(files.save(NAME(8), ENTRIES()), e => e instanceof files.BackupFileError && /^the backup could not be written to the folder \(\w+\)$/.test(e.message));
    assert.deepEqual(names(), [NAME(7), NAME(8)], 'the file written beside it is taken away again');
    process.env.BACKUP_DIR = path.join(files.dir(), NAME(7), 'under-a-file');
    await assert.rejects(files.save(NAME(9), ENTRIES()), files.BackupFileError, 'a folder that cannot be made');
  });
  test('entries that break while they are read: an error, no file', async () => {
    const broken = [{ name: 'backup.json', size: 5, get body() { throw new Error('cannot read'); }, mtime: 0 }];
    await assert.rejects(files.save(NAME(8), broken), files.BackupFileError);
    assert.deepEqual(names(), []);
  });
});

describe('what is in the folder', () => {
  test('no folder yet: nothing — not an error', async () => {
    assert.deepEqual(await files.list(), []);
    assert.deepEqual(await files.prune(3), []);
  });
  test('the backups, oldest first, with their size and when they were written — and nothing else that lies there', async () => {
    for (const d of [9, 7, 8]) await files.save(NAME(d), ENTRIES('x'.repeat(d * 50)));
    for (const other of ['notes.txt', 'upgrads-crm-backup-2026-12-08-0200.tar', 'backup.tar.gz', NAME(8) + '.1.2.3.tmp', 'upgrads-acme-30-2026-12-06.tar.gz']) fs.writeFileSync(path.join(files.dir(), other), 'x');
    fs.mkdirSync(path.join(files.dir(), NAME(6)));   // a folder with a backup's name is no backup
    const list = await files.list();
    assert.deepEqual(list.map(f => f.name), [NAME(7), NAME(8), NAME(9)]);
    for (const f of list) {
      assert.equal(f.bytes, fs.statSync(path.join(files.dir(), f.name)).size);
      assert.match(f.saved_at, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    }
    assert.deepEqual(Object.keys(list[0]), ['name', 'bytes', 'saved_at']);
  });
  test('two on the same day sort by their time', async () => {
    for (const t of ['2300', '0200', '1415']) await files.save(NAME(8, t), ENTRIES());
    assert.deepEqual((await files.list()).map(f => f.name), [NAME(8, '0200'), NAME(8, '1415'), NAME(8, '2300')]);
  });
  test('a folder that cannot be read is an error, not "no backups"', async () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'backups'), 'a file where the folder should be');
    await assert.rejects(files.list(), e => e instanceof files.BackupFileError && e.message === 'the folder of the backups could not be read (ENOTDIR)');
  });
});

describe('the oldest are deleted beyond the number kept', () => {
  test('keep 3 of 5: the two oldest go, their names come back', async () => {
    for (const d of [5, 6, 7, 8, 9]) await files.save(NAME(d), ENTRIES());
    assert.deepEqual(await files.prune(3), [NAME(5), NAME(6)]);
    assert.deepEqual(names(), [NAME(7), NAME(8), NAME(9)]);
  });
  test('as many as are kept, or fewer: nothing goes', async () => {
    for (const d of [7, 8, 9]) await files.save(NAME(d), ENTRIES());
    assert.deepEqual([await files.prune(3), await files.prune(4), await files.prune(365)], [[], [], []]);
    assert.equal(names().length, 3);
    assert.deepEqual(await files.prune(1), [NAME(7), NAME(8)]);
    assert.deepEqual(names(), [NAME(9)], 'keep 1: the newest stays');
  });
  test('nothing but backups is ever deleted, whatever else lies in the folder', async () => {
    for (const d of [7, 8, 9]) await files.save(NAME(d), ENTRIES());
    const others = ['notes.txt', 'upgrads-acme-30-2026-12-06.tar.gz', 'upgrads-crm-backup-2026-12-01-0200.zip', 'upgrads-crm-backup-old.tar.gz', '.keep'];
    for (const other of others) fs.writeFileSync(path.join(files.dir(), other), 'x');
    fs.mkdirSync(path.join(files.dir(), NAME(1)));
    assert.deepEqual(await files.prune(1), [NAME(7), NAME(8)]);
    assert.deepEqual(names(), [...others, NAME(1), NAME(9)].sort());
  });
  test('a file left half-written by a server that stopped: removed once it is an hour old, left alone before that', async () => {
    await files.save(NAME(9), ENTRIES());
    const old = path.join(files.dir(), NAME(8) + '.123.1700000000000.1.tmp'), fresh = path.join(files.dir(), NAME(8) + '.124.1700000000001.2.tmp');
    fs.writeFileSync(old, 'half'); fs.writeFileSync(fresh, 'half');
    const hourAgo = new Date(Date.now() - files.LEFT_OVER_MS - 1000);
    fs.utimesSync(old, hourAgo, hourAgo);
    assert.deepEqual(await files.prune(5), []);
    assert.deepEqual(names(), [NAME(8) + '.124.1700000000001.2.tmp', NAME(9)].sort());
    assert.deepEqual(await files.prune(5, { now: Date.now() + files.LEFT_OVER_MS + 1000 }), []);
    assert.deepEqual(names(), [NAME(9)]);
  });
  test('how many are kept must be a whole number above 0 — anything else deletes nothing', async () => {
    for (const d of [7, 8, 9]) await files.save(NAME(d), ENTRIES());
    for (const odd of [0, -1, 1.5, '2', null, undefined, NaN, Infinity, {}, [2]]) await assert.rejects(files.prune(odd), files.BackupFileError, String(odd));
    assert.equal(names().length, 3);
  });
});

describe('one backup by its name (Part 2: the console\'s Download and Delete)', () => {
  const text = async stream => { const parts = []; for await (const c of stream) parts.push(c); return Buffer.concat(parts); };
  const ODD = ['', 'x.tar.gz', 'notes.txt', '../' + NAME(8), '..', '.', '/etc/passwd', 'sub/' + NAME(8), NAME(8) + '/..', NAME(8) + '.tmp', NAME(8) + '\0', ' ' + NAME(8), NAME(8).toUpperCase(),
    'upgrads-acme-30-2026-12-06.tar.gz', 'upgrads-crm-backup-2026-12-08-0200.tar', '%2e%2e%2f' + NAME(8), null, undefined, 5, {}, [NAME(8)], { toString: () => NAME(8) }];

  test('open: the file as it lies on the disk — its name, its size, when it was written, and its bytes', async () => {
    await files.save(NAME(8), ENTRIES('row 1'));
    const onDisk = fs.readFileSync(path.join(files.dir(), NAME(8)));
    const got = await files.open(NAME(8));
    assert.deepEqual([got.name, got.bytes, Object.keys(got)], [NAME(8), onDisk.length, ['name', 'bytes', 'saved_at', 'stream']]);
    assert.match(got.saved_at, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    assert.ok((await text(got.stream)).equals(onDisk));
  });
  test('open: what is not there is "none" — not an error', async () => {
    assert.equal(await files.open(NAME(8)), null, 'no folder yet');
    await files.save(NAME(7), ENTRIES());
    assert.equal(await files.open(NAME(8)), null);
  });
  test('open and remove: only a backup\'s own name ever reaches the disk — everything else is "none", whatever lies there', async () => {
    await files.save(NAME(8), ENTRIES());
    fs.writeFileSync(path.join(files.dir(), 'notes.txt'), 'private');
    fs.writeFileSync(path.join(files.dir(), 'upgrads-acme-30-2026-12-06.tar.gz'), 'an export');
    fs.writeFileSync(path.join(dir, 'secret.env'), 'SESSION_SECRET=x');
    const before = fs.readdirSync(files.dir()).sort();
    for (const odd of ODD) {
      assert.equal(await files.open(odd), null, 'open ' + String(odd));
      assert.equal(await files.remove(odd), false, 'remove ' + String(odd));
    }
    assert.deepEqual([fs.readdirSync(files.dir()).sort(), fs.existsSync(path.join(dir, 'secret.env'))], [before, true], 'nothing was deleted');
  });
  test('a folder or a link that carries a backup\'s name is no backup: not opened, not deleted, not listed, not counted', async () => {
    await files.save(NAME(9), ENTRIES());
    fs.mkdirSync(path.join(files.dir(), NAME(6)));
    fs.writeFileSync(path.join(dir, 'secret.env'), 'SESSION_SECRET=x');
    if (process.platform !== 'win32') fs.symlinkSync(path.join(dir, 'secret.env'), path.join(files.dir(), NAME(7)));
    for (const name of [NAME(6), NAME(7)]) assert.deepEqual([await files.open(name), await files.remove(name)], [null, false], name);
    assert.deepEqual((await files.list()).map(f => f.name), [NAME(9)]);
    assert.deepEqual(await files.prune(1), [], 'and never deleted as "the oldest"');
    assert.equal(fs.readFileSync(path.join(dir, 'secret.env'), 'utf8'), 'SESSION_SECRET=x', 'what a link points at is untouched');
    assert.equal(fs.existsSync(path.join(files.dir(), NAME(6))), true);
  });
  test('remove: that one file is gone, the others stay; a second time it is "not there"', async () => {
    for (const d of [7, 8, 9]) await files.save(NAME(d), ENTRIES());
    fs.writeFileSync(path.join(files.dir(), 'notes.txt'), 'x');
    assert.equal(await files.remove(NAME(8)), true);
    assert.deepEqual(names(), [NAME(7), NAME(9), 'notes.txt'].sort());
    assert.equal(await files.remove(NAME(8)), false);
    assert.equal(await files.remove(NAME(5)), false);
  });
  test('a file that is deleted while it is being sent is still sent whole: the size and the bytes come from the same open file', async () => {
    await files.save(NAME(8), ENTRIES('x'.repeat(200000)));
    const onDisk = fs.readFileSync(path.join(files.dir(), NAME(8)));
    const got = await files.open(NAME(8));
    assert.equal(await files.remove(NAME(8)), true);
    const sent = await text(got.stream);
    assert.deepEqual([sent.length, sent.equals(onDisk), names()], [got.bytes, true, []]);
  });
  test('a file that may not be read is an error that says so, not "none"', async () => {
    if (process.platform === 'win32' || process.getuid() === 0) return;
    await files.save(NAME(8), ENTRIES());
    fs.chmodSync(path.join(files.dir(), NAME(8)), 0o000);
    try { await assert.rejects(files.open(NAME(8)), e => e instanceof files.BackupFileError && e.message === 'the backup could not be read (EACCES)'); }
    finally { fs.chmodSync(path.join(files.dir(), NAME(8)), 0o600); }
  });
});

describe('one backup whole, in memory (Part 4: a restore reads a saved backup)', () => {
  const fsp = require('fs/promises');
  const { Readable } = require('stream');
  const MAX = 1024 * 1024;
  const ODD = ['', 'x.tar.gz', 'notes.txt', '../' + NAME(8), '..', '/etc/passwd', 'sub/' + NAME(8), NAME(8) + '.tmp', NAME(8) + '\0', ' ' + NAME(8), NAME(8).toUpperCase(), null, undefined, 8, {}, [NAME(8)]];
  // every file the module opens during `work`, as it was handed out — `change` may alter one before the module sees it
  async function watching(work, change) {
    const handles = [], real = fsp.open;
    fsp.open = async (...args) => { const h = await real(...args); handles.push(h); if (change) change(h); return h; };
    try { return { value: await work().then(v => ({ ok: v }), e => ({ error: e })), handles }; } finally { fsp.open = real; }
  }
  const closed = async handles => { for (let i = 0; i < 50 && handles.some(h => h.fd !== -1); i++) await new Promise(r => setTimeout(r, 10)); return handles.map(h => h.fd === -1); };

  test('the bytes as they lie on the disk — all of them, a file of several pieces too — with the name and when it was saved; and the file stays', async () => {
    fs.mkdirSync(files.dir(), { recursive: true });
    fs.writeFileSync(path.join(files.dir(), NAME(8)), require('crypto').randomBytes(300000));   // more than the 64 KB a stream hands over at once
    const onDisk = fs.readFileSync(path.join(files.dir(), NAME(8)));
    const got = await files.read(NAME(8), MAX);
    assert.deepEqual(Object.keys(got), ['name', 'saved_at', 'bytes']);
    assert.deepEqual([got.name, got.saved_at, Buffer.isBuffer(got.bytes), got.bytes.length, got.bytes.equals(onDisk)], [NAME(8), fs.statSync(path.join(files.dir(), NAME(8))).mtime.toISOString(), true, 300000, true]);
    assert.deepEqual(names(), [NAME(8)]);
  });
  test('a file of exactly the limit is read; one byte more is refused as too big — before a byte of it is read, and the file is closed again', async () => {
    fs.mkdirSync(files.dir(), { recursive: true });
    fs.writeFileSync(path.join(files.dir(), NAME(7)), Buffer.alloc(4096, 1));
    fs.writeFileSync(path.join(files.dir(), NAME(8)), Buffer.alloc(4097, 1));
    assert.equal((await files.read(NAME(7), 4096)).bytes.length, 4096);
    let reads = 0;
    const { value, handles } = await watching(() => files.read(NAME(8), 4096), h => { const real = h.read.bind(h); h.read = (...a) => { reads++; return real(...a); }; });
    assert.ok(value.error instanceof files.BackupFileError);
    assert.deepEqual([value.error.code, value.error.message, reads, await closed(handles)], ['too_big', 'the backup is larger than a backup can be read here', 0, [true]]);
  });
  test('the limit holds for what is read, not for what the file said of itself: one that turns out larger is refused too', async () => {
    fs.mkdirSync(files.dir(), { recursive: true });
    fs.writeFileSync(path.join(files.dir(), NAME(8)), Buffer.alloc(200000, 1));
    const small = h => { const real = h.stat.bind(h); h.stat = async () => { const st = await real(); return { isFile: () => st.isFile(), size: 10, mtime: st.mtime }; }; };
    const { value, handles } = await watching(() => files.read(NAME(8), 4096), small);
    assert.deepEqual([value.error instanceof files.BackupFileError, value.error.code, await closed(handles)], [true, 'too_big', [true]]);
  });
  test('after a whole read the file is closed as well', async () => {
    await files.save(NAME(8), ENTRIES());
    const { value, handles } = await watching(() => files.read(NAME(8), MAX));
    assert.deepEqual([value.ok.name, handles.length, await closed(handles)], [NAME(8), 1, [true]]);
  });
  test('what is no backup lying in the folder is "none": another file, a name that leaves the folder, a folder, a link — and nothing of it is read', async () => {
    await files.save(NAME(8), ENTRIES());
    fs.writeFileSync(path.join(files.dir(), 'notes.txt'), 'private');
    fs.writeFileSync(path.join(dir, 'secret.env'), 'SESSION_SECRET=x');
    fs.mkdirSync(path.join(files.dir(), NAME(6)));
    if (process.platform !== 'win32') fs.symlinkSync(path.join(dir, 'secret.env'), path.join(files.dir(), NAME(7)));
    for (const odd of [...ODD, NAME(5), NAME(6), NAME(7)]) assert.equal(await files.read(odd, MAX), null, String(odd));
  });
  test('no folder yet: "none"', async () => {
    assert.equal(await files.read(NAME(8), MAX), null);
    assert.equal(fs.existsSync(files.dir()), false, 'and reading makes no folder');
  });
  test('how much may be read must be said, as a whole number above 0 — or nothing is opened', async () => {
    await files.save(NAME(8), ENTRIES());
    for (const max of [undefined, null, 0, -1, 1.5, '4096', Infinity, NaN]) {
      const { value, handles } = await watching(() => files.read(NAME(8), max));
      assert.deepEqual([value.error instanceof files.BackupFileError, value.error.code, handles.length], [true, undefined, 0], String(max));
    }
  });
  test('a file that may not be read, or that breaks in the middle, is an error that says so — never "none", never half a backup', async () => {
    await files.save(NAME(8), ENTRIES());
    const broken = h => { h.createReadStream = () => Readable.from((function* () { yield Buffer.from('half'); throw Object.assign(new Error('the disk'), { code: 'EIO' }); })()); };
    const { value } = await watching(() => files.read(NAME(8), MAX), broken);
    assert.deepEqual([value.error instanceof files.BackupFileError, value.error.message, value.error.code], [true, 'the backup could not be read (EIO)', undefined]);
    if (process.platform === 'win32' || process.getuid() === 0) return;
    fs.chmodSync(path.join(files.dir(), NAME(8)), 0o000);
    try { await assert.rejects(files.read(NAME(8), MAX), e => e instanceof files.BackupFileError && e.message === 'the backup could not be read (EACCES)'); }
    finally { fs.chmodSync(path.join(files.dir(), NAME(8)), 0o600); }
  });
});

describe('how it is built', () => {
  const code = source('utils/backup-files.js').replace(/\/\*[\s\S]*?\*\//, '');
  test('files only: no database, no log, nothing sent anywhere', () => {
    assert.deepEqual([...code.matchAll(/require\('([^']+)'\)/g)].map(m => m[1]), ['fs/promises', 'fs', 'path', 'zlib', 'stream/promises', './tar']);
    assert.doesNotMatch(code, /console\.|\.query\(|fetch\(|http/);
    assert.deepEqual(Object.keys(files).sort(), ['BackupFileError', 'LEFT_OVER_MS', 'NAME', 'dir', 'list', 'open', 'prune', 'read', 'remove', 'save']);
  });
  test('written beside itself and then put in its place; the name a backup gets is the name that counts', () => {
    assert.match(code, /await pipeline\(tarStream\(entries\), zlib\.createGzip\(\), createWriteStream\(beside, \{ mode: 0o600 \}\)\);\s+const \{ size \} = await fs\.stat\(beside\);\s+await fs\.rename\(beside, file\);/);
    const { backupFileName } = require(path.join(ROOT, 'utils', 'database-backup.js'));
    for (const at of ['2026-12-08T01:00:00.000Z', '2027-01-01T23:59:59.999Z']) assert.match(backupFileName({ manifest: { created_at: at } }), files.NAME, at);
  });
});
