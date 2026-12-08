// UNIT tests for utils/database-restore.js (AUTO_BACKUP_CHANGES Part 3, 2026-12-08): a whole backup back into an
// EMPTY database — the file is read and checked, the plan is made from this database's own description of its
// tables, and the rows go in parents first, in one transaction.
//
// The real module. A backup FILE is made by the real utils/database-backup.js (tests/helpers/fake-schema-db.js
// backupBytes); the database is a stand-in that knows tables, references and sequences, records every statement
// and takes a ROLLBACK seriously. What the statements do to real rows — every table of a filled CRM row for row,
// as an ordinary database user — is shown on a real Postgres (the log names the harness).
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { read: source } = require('../helpers/client-fn');
const { ROOT } = require('../helpers/load-route');
const { schemaDb, backupBytes, tarBytes } = require('../helpers/fake-schema-db');
const restorer = require(path.join(ROOT, 'utils', 'database-restore.js'));
const { readTar, collect } = require(path.join(ROOT, 'utils', 'tar.js'));

const col = (name, type = 'integer', more = {}) => ({ name, type, ...more });
// A small CRM: workspaces ← users, tasks (which also point at themselves), and the two tables a fresh install writes.
const FILE = () => [
  { name: 'workspaces', columns: [col('id'), col('name', 'text')], rows: [{ id: '1', name: 'Acme' }, { id: '2', name: 'Müller & "Söhne"\nzwei' }] },
  { name: 'users', columns: [col('id'), col('workspace_id'), col('name', 'text')], rows: [{ id: '7', workspace_id: '1', name: 'Anna' }, { id: '9', workspace_id: '2', name: null }] },
  { name: 'tasks', columns: [col('id'), col('workspace_id'), col('parent_id'), col('title', 'text')], rows: [{ id: '1', workspace_id: '1', parent_id: '2', title: 'child' }, { id: '2', workspace_id: '1', parent_id: null, title: 'parent' }] },
  { name: 'platform_invites', columns: [col('id'), col('code', 'text')], rows: [{ id: '1', code: 'OLD-CODE' }] },
  { name: 'platform_settings', columns: [col('id'), col('key', 'text'), col('value', 'jsonb')], rows: [{ id: '1', key: 'backup', value: '{"on": true}' }, { id: '2', key: 'nothing', value: 'null' }] },
  { name: 'notes', columns: [col('id'), col('body', 'text')], rows: [] },
];
const REFS = [{ from: 'users', to: 'workspaces' }, { from: 'tasks', to: 'workspaces' }, { from: 'tasks', to: 'tasks' }];
const SEQS = ['workspaces', 'users', 'tasks', 'platform_invites', 'platform_settings', 'notes'].map(t => ({ name: `${t}_id_seq`, table: t, column: 'id' }));
const REMEMBERED = [{ name: 'workspaces_id_seq', last_value: '2', table: 'workspaces', column: 'id' }, { name: 'users_id_seq', last_value: '40', table: 'users', column: 'id' },
  { name: 'tasks_id_seq', last_value: '2', table: 'tasks', column: 'id' }, { name: 'notes_id_seq', last_value: null, table: 'notes', column: 'id' }];
// the database a fresh install is: the same tables, empty — but for its own invite code — and the logins
const TARGET = (patch = {}) => ({ ...Object.fromEntries(FILE().map(t => [t.name, { columns: t.columns, rows: t.name === 'platform_invites' ? 1 : 0 }])), session: { columns: [col('sid', 'character varying')], rows: 1 }, ...patch });
const db = (patch, more = {}) => schemaDb({ tables: TARGET(patch), references: REFS, sequences: SEQS, ...more });
const backup = async (tables = FILE(), opts = { sequences: REMEMBERED }) => restorer.readBackup(await backupBytes(tables, opts));
const schema = (patch = {}) => ({ tables: Object.fromEntries(Object.entries(TARGET(patch)).map(([n, t]) => [n, { columns: t.columns.map(c => ({ generated: false, identity: '', not_null: false, has_default: false, ...c })), rows: t.rows }])), references: REFS, sequences: SEQS });

// a backup file re-made with one thing changed; fix: false leaves the checksums as they were
async function remade(change, { fix = true } = {}) {
  const files = new Map(); for await (const e of readTar([zlib.gunzipSync(await backupBytes(FILE(), { sequences: REMEMBERED }))])) files.set(e.name, await collect(e.body));
  const manifest = JSON.parse(files.get('backup.json').toString('utf8'));
  change(manifest, files);
  if (fix && Array.isArray(manifest.tables)) for (const t of manifest.tables) { const b = files.get(t.file); if (b && typeof t.sha256 === 'string') { t.sha256 = crypto.createHash('sha256').update(b).digest('hex'); } }
  files.set('backup.json', Buffer.from(JSON.stringify(manifest)));
  return tarBytes([...files]);
}
const refused = async (bytes, code, message) => assert.rejects(restorer.readBackup(bytes), e => { assert.ok(e instanceof restorer.RestoreError, String(e)); assert.equal(e.code, code, e.message); if (message) assert.match(e.message, message); return true; });

describe('the file is read', () => {
  test('a backup as "Back up" makes it: its description, and every table\'s lines by the name the description gives', async () => {
    const b = await backup();
    assert.deepEqual([b.manifest.format, b.manifest.version, b.manifest.created_at, b.manifest.tables.map(t => [t.name, t.rows])],
      ['upgrads-crm-backup', 1, '2026-12-08T01:00:00.000Z', [['notes', 0], ['platform_invites', 1], ['platform_settings', 2], ['tasks', 2], ['users', 2], ['workspaces', 2]]]);
    assert.ok(b.files instanceof Map);
    assert.equal(b.files.get('tables/workspaces.ndjson').toString('utf8'), '{"id":"1","name":"Acme"}\n{"id":"2","name":"Müller & \\"Söhne\\"\\nzwei"}\n');
    assert.equal(b.files.get('tables/notes.ndjson').length, 0, 'an empty table is an empty file');
  });
  test('nothing, or what is no file at all: "choose the backup file"', async () => {
    for (const none of [null, undefined, Buffer.alloc(0), 'text', {}, [1, 2]]) await refused(none, 'file', /^Choose the backup file/);
  });
  test('what is no .tar.gz, or a .tar.gz that is no backup', async () => {
    await refused(Buffer.from('hello'), 'not_gzip');
    await refused(zlib.gzipSync('hello'), 'not_backup', /cannot be read as a backup/);
    await refused(await tarBytes([['readme.txt', 'x']]), 'not_backup', /no backup\.json/);
    await refused(await tarBytes([['backup.json', 'not json']]), 'not_backup', /is not JSON/);
    await refused(await tarBytes([['workspace.json', '{}']]), 'not_backup', /export of one workspace, not a backup of the database.*Import into a workspace/);
  });
  test('a file of another kind or of a version this install does not read', async () => {
    for (const format of ['upgrads-workspace-bundle', '', null, 5]) await refused(await remade(m => { m.format = format; }), 'format');
    for (const whole of ['[]', 'null', '5', '"x"']) await refused(await tarBytes([['backup.json', whole]]), 'format');
    for (const version of [0, 2, 99, '1', 1.5, null, undefined]) await refused(await remade(m => { m.version = version; }), 'version', /this install reads up to version 1/);
  });
  test('a description that is not what a backup\'s is', async () => {
    const bad = [m => { delete m.tables; }, m => { m.tables = {}; }, m => { m.tables = [5]; }, m => { delete m.tables[0].name; }, m => { m.tables[0].name = 5; }, m => { delete m.tables[0].file; },
      m => { m.tables[0].rows = '2'; }, m => { m.tables[0].rows = -1; }, m => { m.tables[0].rows = 1.5; }, m => { delete m.tables[0].sha256; }, m => { m.tables[0].sha256 = 'abc'; }, m => { m.tables[0].sha256 = 'G'.repeat(64); },
      m => { delete m.tables[0].columns; }, m => { m.tables[0].columns = ['id']; }, m => { m.tables[0].columns = [{ name: 5 }]; }, m => { m.tables[1].name = m.tables[0].name; }, m => { m.sequences = {}; }, m => { m.sequences = ['x']; }];
    for (const change of bad) await refused(await remade(change, { fix: false }), 'shape');
    assert.ok(await restorer.readBackup(await remade(m => { delete m.sequences; })), 'a backup without a word on sequences is still one');
  });
  test('a file that is not whole or not what the backup wrote: "damaged", with the table it is about', async () => {
    await refused(await remade((m, files) => { files.delete('tables/users.ndjson'); }), 'damaged', /the rows of "users" are missing/);
    await refused(await remade((m, files) => { files.set('tables/users.ndjson', Buffer.from(files.get('tables/users.ndjson').toString().replace('Anna', 'Anne'))); }, { fix: false }), 'damaged', /the rows of "users" are not the bytes the backup wrote/);
    await refused(await remade(m => { m.tables.find(t => t.name === 'users').rows = 3; }), 'damaged', /"users" should have 3 rows and has 2/);
    await refused(await remade((m, files) => { files.set('tables/users.ndjson', Buffer.from('{"id":"7"}\n{"id":"9"}')); }), 'damaged', /"users" should have 2 rows and has a broken last line/);
    for (const line of ['5', '[1]', 'null', '"x"', 'not json', '{"id": ']) await refused(await remade((m, files) => { files.set('tables/users.ndjson', Buffer.from(`{"id":"7"}\n${line}\n`)); }), 'damaged', /a row of "users" cannot be read/);
  });
  test('linesOf: a file is its lines, each ended by a line break — or nothing at all', () => {
    assert.deepEqual([restorer.linesOf(Buffer.from('')), restorer.linesOf(Buffer.from('a\nb\n')), restorer.linesOf(Buffer.from('{"n":"ü 🙂"}\n')), restorer.linesOf(Buffer.from('a\nb')), restorer.linesOf(Buffer.from('\n'))],
      [[], ['a', 'b'], ['{"n":"ü 🙂"}'], null, ['']]);
  });
});

describe('parents first', () => {
  const order = (names, refs) => restorer.parentsFirst(names, refs);
  test('every table after every table it points at; among equals by name; a table that points at itself is not held up by that', () => {
    assert.deepEqual(order(['tasks', 'users', 'workspaces', 'notes'], REFS), { order: ['notes', 'workspaces', 'tasks', 'users'], circle: [] });
    assert.deepEqual(order(['c', 'b', 'a'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }]).order, ['c', 'b', 'a']);
    assert.deepEqual(order(['a'], [{ from: 'a', to: 'a' }]), { order: ['a'], circle: [] });
  });
  test('a reference to a table that is not among them does not hold a table up', () => {
    assert.deepEqual(order(['users'], REFS), { order: ['users'], circle: [] });
  });
  test('tables that point at each other in a circle are named, and so is what hangs on them; the rest is ordered', () => {
    const refs = [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'c', to: 'a' }, { from: 'e', to: 'd' }];
    assert.deepEqual(order(['a', 'b', 'c', 'd', 'e'], refs), { order: ['d', 'e'], circle: ['a', 'b', 'c'] });
  });
  test('nothing to order', () => assert.deepEqual(order([], REFS), { order: [], circle: [] }));
});

describe('the check: what a restore would do, and what stands in its way', () => {
  test('a fresh install: nothing in the way; the tables parents first; what the file is; the invite code that goes', async () => {
    const p = restorer.plan(await backup(), schema());
    assert.deepEqual([p.can_restore, p.blockers], [true, []]);
    assert.deepEqual(p.file, { created_at: '2026-12-08T01:00:00.000Z', database: 'crm', postgres: '16.4', tables: 6, rows: 9 });
    assert.deepEqual(p.tables.map(t => [t.name, t.rows, t.at_once]), [['notes', 0, false], ['platform_invites', 1, false], ['platform_settings', 2, false], ['workspaces', 2, false], ['tasks', 2, true], ['users', 2, false]]);
    assert.deepEqual(p.replaced, [{ name: 'platform_invites', rows: 1 }]);
    assert.deepEqual(p.notes, ['What this fresh install has written itself is replaced by the backup\'s: platform_invites (1 row).',
      'Who was logged in is not part of a backup: after the restore everyone logs in again, with the password they had.']);
  });
  test('"empty" lets three things be: the logins, and the two tables a fresh install and its console write themselves', async () => {
    const p = restorer.plan(await backup(), schema({ session: { columns: [col('sid', 'text')], rows: 12 }, platform_settings: { columns: FILE()[4].columns, rows: 3 } }));
    assert.deepEqual([p.can_restore, p.replaced], [true, [{ name: 'platform_invites', rows: 1 }, { name: 'platform_settings', rows: 3 }]]);
    assert.match(p.notes[0], /platform_invites \(1 row\), platform_settings \(3 rows\)\.$/);
  });
  test('any row in any other table: not empty — said with the tables and how much they hold', async () => {
    for (const [name, rows, said] of [['workspaces', 1, 'workspaces (1 row)'], ['users', 3, 'users (3 rows)'], ['notes', 1, 'notes (1 row)']]) {
      const t = FILE().find(x => x.name === name);
      const p = restorer.plan(await backup(), schema({ [name]: { columns: t.columns, rows } }));
      assert.deepEqual([p.can_restore, p.blockers], [false, [`This database is not empty: ${said}. A backup is only restored into an empty database — nothing is ever replaced.`]]);
      assert.equal(p.notes.some(n => /is replaced by the backup's/.test(n)), false, 'a restore that is refused replaces nothing, and does not say it would');
    }
  });
  test('…also a table the backup does not even have; and more than six are counted, not all listed', async () => {
    const extra = Object.fromEntries('abcdefgh'.split('').map(n => [`t_${n}`, { columns: [col('id')], rows: 2 }]));
    const p = restorer.plan(await backup(), schema(extra));
    assert.equal(p.blockers[0], 'This database is not empty: t_a (2 rows), t_b (2 rows), t_c (2 rows), t_d (2 rows), t_e (2 rows), t_f (2 rows) and 2 more tables. A backup is only restored into an empty database — nothing is ever replaced.');
  });
  test('a table or a column the file has and this database does not know: made by a newer version, refused', async () => {
    const newer = [...FILE(), { name: 'from_the_future', columns: [col('id')], rows: [{ id: '1' }] }];
    let p = restorer.plan(await backup(newer), schema());
    assert.deepEqual([p.can_restore, p.blockers], [false, ['The backup has a table this version of the CRM does not know: "from_the_future". It was made by a newer version; restore it with that version.']]);
    const wider = FILE(); wider[1].columns.push(col('nickname', 'text'), col('age')); wider[1].rows.forEach(r => { r.nickname = null; r.age = null; });
    p = restorer.plan(await backup(wider), schema());
    assert.deepEqual(p.blockers, ['The backup has columns this version of the CRM does not know: "users" "nickname", "age". It was made by a newer version; restore it with that version.']);
    assert.equal(p.tables.some(t => t.name === 'users'), false, 'a table that is refused is not in the plan');
  });
  test('a name in the file that is no table\'s name here is "unknown" — whatever it is: a statement, a word every object knows', async () => {
    for (const name of ['workspaces"; DROP TABLE users; --', 'constructor', '__proto__', 'toString', 'hasOwnProperty', 'Workspaces', ' workspaces', 'work spaces', '']) {
      const b = await restorer.readBackup(await remade(m => { m.tables.find(t => t.name === 'notes').name = name; }));
      const p = restorer.plan(b, schema());
      assert.equal(p.can_restore, false, name);
      assert.match(p.blockers[0], /^The backup has a table this version of the CRM does not know: /, name);
    }
    const b = await restorer.readBackup(await remade(m => { m.tables.find(t => t.name === 'users').columns[2].name = 'name") FROM x; --'; }));
    assert.match(restorer.plan(b, schema()).blockers[0], /^The backup has columns this version of the CRM does not know: "users" /);
  });
  test('this database is NEWER than the backup: its new tables stay empty, its new columns get their default — allowed, and said', async () => {
    const users = [...FILE()[1].columns, col('timezone', 'text', { has_default: true, not_null: true }), col('nickname', 'text')];
    const p = restorer.plan(await backup(), schema({ users: { columns: users, rows: 0 }, made_later: { columns: [col('id')], rows: 0 }, also_new: { columns: [col('id')], rows: 0 } }));
    assert.deepEqual([p.can_restore, p.notes.slice(1, 3)], [true, ['2 tables are newer than the backup and stay empty: also_new, made_later.', 'Columns that are newer than the backup get their default: users (timezone, nickname).']]);
    assert.deepEqual(p.tables.find(t => t.name === 'users').columns.map(c => c.name), ['id', 'workspace_id', 'name'], 'only what the file has is written');
  });
  test('…but a new column that must have a value and has no default cannot be filled: a blocker — unless the table comes empty', async () => {
    const must = cols => [...cols, col('must_have', 'text', { not_null: true })];
    let p = restorer.plan(await backup(), schema({ users: { columns: must(FILE()[1].columns), rows: 0 } }));
    assert.deepEqual(p.blockers, ['"users" needs a value here that the backup does not have: "must_have".']);
    p = restorer.plan(await backup(), schema({ notes: { columns: must(FILE()[5].columns), rows: 0 } }));
    assert.equal(p.can_restore, true, 'no row, no missing value');
    p = restorer.plan(await backup(), schema({ users: { columns: [...FILE()[1].columns, col('serial_no', 'integer', { not_null: true, identity: 'd' })], rows: 0 } }));
    assert.equal(p.can_restore, true, 'a column that numbers itself needs no value');
  });
  test('a column the database works out by itself is never written, and a table of logins in a file is passed over', async () => {
    const tasks = FILE()[2].columns.map(c => (c.name === 'title' ? { ...c, generated: true } : c));
    const p = restorer.plan(await backup(), schema({ tasks: { columns: tasks, rows: 0 } }));
    assert.deepEqual(p.tables.find(t => t.name === 'tasks').columns.map(c => c.name), ['id', 'workspace_id', 'parent_id']);
    const withLogins = await restorer.readBackup(await remade((m, files) => { files.set('tables/session.ndjson', Buffer.from('{"sid":"planted"}\n')); m.tables.push({ name: 'session', file: 'tables/session.ndjson', rows: 1, sha256: '0'.repeat(64), columns: [{ name: 'sid' }] }); }));
    const q = restorer.plan(withLogins, schema());
    assert.deepEqual([q.can_restore, q.tables.some(t => t.name === 'session'), q.file.tables, q.file.rows], [true, false, 6, 9]);
    assert.deepEqual(restorer.UNTOUCHED, ['session']);
  });
  test('rows without a word on their columns are not passed over in silence: a blocker', async () => {
    const b = await restorer.readBackup(await remade(m => { m.tables.find(t => t.name === 'users').columns = []; }));
    assert.deepEqual(restorer.plan(b, schema()).blockers, ['The backup has 2 rows of "users" and does not say which columns they have.']);
    const empty = await restorer.readBackup(await remade(m => { m.tables.find(t => t.name === 'notes').columns = []; }));
    assert.equal(restorer.plan(empty, schema()).can_restore, true, 'a table that comes empty needs none');
  });
  test('tables that point at each other in a circle: a blocker that names them', async () => {
    const s = schema(); s.references = [...REFS, { from: 'workspaces', to: 'users' }];
    const p = restorer.plan(await backup(), s);
    assert.deepEqual(p.blockers, ['These tables point at each other in a circle and cannot be filled one after the other: tasks, users, workspaces.'], 'the two in the circle, and tasks, which hangs on one of them');
  });
  test('the fresh install\'s rows only go where the backup brings its own', async () => {
    const without = FILE().filter(t => t.name !== 'platform_invites');
    const p = restorer.plan(await backup(without, { sequences: [] }), schema());
    assert.deepEqual([p.replaced, p.can_restore], [[], true], 'an old backup without that table: the invite code stays');
  });
  test('it is pure: the same answer twice, and what it was given is as it was', async () => {
    const b = await backup(), s = schema(), before = JSON.stringify([b.manifest, s]);
    assert.deepEqual(restorer.plan(b, s), restorer.plan(b, s));
    assert.equal(JSON.stringify([b.manifest, s]), before);
  });
});

describe('the restore', () => {
  const INSERT = (table, cols) => `INSERT INTO "${table}" (${cols.map(c => `"${c[0]}"`).join(', ')}) SELECT ${cols.map(c => `(j->>'${c[0]}')::${c[1]}`).join(', ')} FROM unnest($1::text[]) AS l(line), LATERAL (SELECT l.line::jsonb AS j) x`;
  const kinds = d => d.log.map(([sql]) => sql.split(' ').slice(0, 3).join(' '));

  test('into a fresh install: everything in, in one transaction — and the answer says how much', async () => {
    const d = db();
    const out = await restorer.restore(d, await backup());
    assert.deepEqual(out, { ok: true, tables: 6, rows: 9, created_at: '2026-12-08T01:00:00.000Z' });
    assert.deepEqual(['workspaces', 'users', 'tasks', 'platform_invites', 'platform_settings', 'notes', 'session'].map(t => d.rows(t)), [2, 2, 2, 1, 2, 0, 1]);
    assert.deepEqual([d.log[0][0], d.log.at(-1)[0], d.state, d.released], ['BEGIN', 'COMMIT', 'idle', 1]);
  });
  test('the lines are the file\'s own, as one list of text per statement — Postgres reads them, nothing here re-writes a value', async () => {
    const d = db(), b = await backup();
    await restorer.restore(d, b);
    for (const t of ['workspaces', 'users', 'tasks', 'platform_settings']) assert.deepEqual(d.lines(t), restorer.linesOf(b.files.get(`tables/${t}.ndjson`)), t);
    assert.equal(d.lines('workspaces')[1], '{"id":"2","name":"Müller & \\"Söhne\\"\\nzwei"}');
    assert.equal(d.lines('users')[1], '{"id":"9","workspace_id":"2","name":null}', 'a JSON null stays one: SQL NULL');
  });
  test('the statements, in order: it locks, looks, takes the fresh install\'s own rows away, fills parents first, sets the sequences', async () => {
    const d = db();
    await restorer.restore(d, await backup());
    const sql = d.log.map(l => l[0]);
    assert.deepEqual(sql.slice(0, 8), ['BEGIN', `SET LOCAL lock_timeout = '15s'`, `SET LOCAL statement_timeout = '15min'`, `SET LOCAL TIME ZONE 'UTC'`, `SET LOCAL DateStyle = 'ISO, YMD'`, `SET LOCAL IntervalStyle = 'postgres'`,
      sql[6], 'LOCK TABLE "workspaces", "users" IN EXCLUSIVE MODE']);
    assert.match(sql[6], /c\.relname = ANY\(\$1::text\[\]\)/);
    assert.deepEqual(d.log[6][1], [['workspaces', 'users']]);
    const writes = d.written().map(l => l[0]);
    assert.deepEqual(writes, [
      'DELETE FROM "platform_invites"',
      INSERT('platform_invites', [['id', 'integer'], ['code', 'text']]),
      INSERT('platform_settings', [['id', 'integer'], ['key', 'text'], ['value', 'jsonb']]),
      INSERT('workspaces', [['id', 'integer'], ['name', 'text']]),
      INSERT('tasks', [['id', 'integer'], ['workspace_id', 'integer'], ['parent_id', 'integer'], ['title', 'text']]),
      INSERT('users', [['id', 'integer'], ['workspace_id', 'integer'], ['name', 'text']]),
    ]);
    assert.ok(sql.indexOf('LOCK TABLE "workspaces", "users" IN EXCLUSIVE MODE') < sql.findIndex(s => /^SELECT count/.test(s)), 'locked before it counts');
    assert.ok(sql.lastIndexOf(writes.at(-1)) < sql.findIndex(s => /^SELECT setval/.test(s)), 'the sequences last');
  });
  test('the sequences: the highest id that came in or what the backup remembers, whichever is higher; an unused one is left alone', async () => {
    const d = db();
    await restorer.restore(d, await backup());
    assert.deepEqual(d.setvals, [['"workspaces_id_seq"', '2'], ['"users_id_seq"', '40'], ['"tasks_id_seq"', '2'], ['"platform_invites_id_seq"', '1'], ['"platform_settings_id_seq"', '2']],
      'users: 40 is remembered although the highest id is 9 — rows were deleted before the backup; notes: nothing came and nothing is remembered');
    const high = FILE(); high[0].rows.push({ id: '9007199254740993', name: 'past what a JavaScript number holds' });
    const e = db();
    await restorer.restore(e, await backup(high, { sequences: [{ name: 'workspaces_id_seq', last_value: '5', table: 'workspaces', column: 'id' }, { name: 'users_id_seq', last_value: 'not a number', table: 'users', column: 'id' }] }));
    assert.deepEqual(e.setvals.filter(s => /workspaces|users/.test(s[0])), [['"workspaces_id_seq"', '9007199254740993'], ['"users_id_seq"', '9']]);
  });
  test('a table the backup does not bring is left alone, its sequence too — also when it holds the fresh install\'s own rows', async () => {
    const settings = FILE()[4];
    const d = db({ platform_settings: { columns: settings.columns, rows: 2, lines: ['{"id":"3","key":"a","value":"1"}', '{"id":"4","key":"b","value":"2"}'] } });   // ids 1 and 2 were used and are gone
    const out = await restorer.restore(d, await backup(FILE().filter(t => t.name !== 'platform_settings'), { sequences: REMEMBERED }));
    assert.deepEqual([out.ok, d.rows('platform_settings'), d.setvals.some(s => s[0] === '"platform_settings_id_seq"'), d.written().some(l => /platform_settings/.test(l[0]))], [true, 2, false, false]);
  });
  test('a table that points at itself goes in as ONE statement however many rows it has; the others in handfuls of 500', async () => {
    const many = FILE();
    many[2].rows = Array.from({ length: 1201 }, (_, i) => ({ id: String(i + 1), workspace_id: '1', parent_id: i ? String(1202 - i) : null, title: `t${i}` }));   // each one's parent comes later in the file
    many[1].rows = Array.from({ length: 1201 }, (_, i) => ({ id: String(i + 1), workspace_id: '1', name: `u${i}` }));
    const d = db();
    await restorer.restore(d, await backup(many, { sequences: [] }));
    const sizes = t => d.log.filter(([sql]) => sql.startsWith(`INSERT INTO "${t}"`)).map(l => l[1][0].length);
    assert.deepEqual([sizes('tasks'), sizes('users'), d.rows('tasks'), d.rows('users'), restorer.BATCH], [[1201], [500, 500, 201], 1201, 1201, 500]);
  });
  test('names and types come from THIS database: its own column order, its own types, only what both have', async () => {
    const d = db({ users: { columns: [col('name', 'character varying(80)'), col('new_here', 'text'), col('id', 'bigint'), col('workspace_id', 'bigint')], rows: 0 } });
    await restorer.restore(d, await backup());
    assert.ok(d.written().some(l => l[0] === INSERT('users', [['name', 'character varying(80)'], ['id', 'bigint'], ['workspace_id', 'bigint']])));
  });
  test('a name with a quote in it — as only this database could have it — is written as a name and as a word, never as a statement', async () => {
    const odd = 'we"ird\'col';
    const f = FILE(); f[5].columns.push(col(odd, 'text')); f[5].rows = [{ id: '1', body: 'b', [odd]: 'v' }];
    const d = db({ notes: { columns: f[5].columns, rows: 0 } });
    await restorer.restore(d, await backup(f, { sequences: [] }));
    assert.ok(d.written().some(l => l[0] === `INSERT INTO "notes" ("id", "body", "we""ird'col") SELECT (j->>'id')::integer, (j->>'body')::text, (j->>'we"ird''col')::text FROM unnest($1::text[]) AS l(line), LATERAL (SELECT l.line::jsonb AS j) x`));
  });
  test('a column that always numbers itself takes the backup\'s numbers; one the database works out is left to it', async () => {
    const d = db({ workspaces: { columns: [col('id', 'integer', { identity: 'a' }), col('name', 'text')], rows: 0 }, tasks: { columns: FILE()[2].columns.map(c => (c.name === 'title' ? { ...c, generated: true } : c)), rows: 0 } });
    await restorer.restore(d, await backup());
    const writes = d.written().map(l => l[0]);
    assert.ok(writes.some(s => s.startsWith('INSERT INTO "workspaces" ("id", "name") OVERRIDING SYSTEM VALUE SELECT ')));
    assert.ok(writes.some(s => s.startsWith('INSERT INTO "tasks" ("id", "workspace_id", "parent_id") SELECT ')));
  });
  test('nothing but: the fresh install\'s two tables emptied, rows inserted, sequences set — no other kind of statement', async () => {
    const d = db({ platform_settings: { columns: FILE()[4].columns, rows: 4 } });
    await restorer.restore(d, await backup());
    assert.deepEqual([...new Set(d.written().map(l => l[0].split(' ').slice(0, 2).join(' ')))].sort(), ['DELETE FROM', 'INSERT INTO']);
    assert.deepEqual(d.written().filter(l => l[0].startsWith('DELETE')).map(l => l[0]), ['DELETE FROM "platform_invites"', 'DELETE FROM "platform_settings"']);
    assert.equal(d.log.some(([sql]) => /session/.test(sql) && !/count\(\*\)/.test(sql)), false, 'the logins are counted and never touched');
  });
  test('a database that is not empty: nothing is written — refused inside the same transaction that looked', async () => {
    for (const patch of [{ workspaces: { columns: FILE()[0].columns, rows: 1 } }, { users: { columns: FILE()[1].columns, rows: 1 } }, { notes: { columns: FILE()[5].columns, rows: 1 } }]) {
      const d = db(patch);
      const out = await restorer.restore(d, await backup());
      assert.deepEqual([out.ok, out.blockers.length, /^This database is not empty: /.test(out.blockers[0]), d.written(), d.log.at(-1)[0], d.released, d.state], [false, 1, true, [], 'ROLLBACK', 1, 'idle']);
    }
  });
  test('a backup of a newer version, or tables in a circle: refused the same way, nothing written', async () => {
    const d = db();
    const out = await restorer.restore(d, await backup([...FILE(), { name: 'from_the_future', columns: [col('id')], rows: [] }]));
    assert.deepEqual([out.ok, d.written(), d.log.at(-1)[0]], [false, [], 'ROLLBACK']);
    const c = schemaDb({ tables: TARGET(), references: [...REFS, { from: 'workspaces', to: 'users' }], sequences: SEQS });
    assert.deepEqual([(await restorer.restore(c, await backup())).ok, c.written()], [false, []]);
  });
  test('a row the database does not take (a reference that points nowhere): everything is taken back, the error goes to the caller', async () => {
    const boom = Object.assign(new Error('insert or update on table "users" violates foreign key constraint'), { code: '23503' });
    const d = db({}, { fail: sql => (sql.startsWith('INSERT INTO "users"') ? boom : null) });
    await assert.rejects(restorer.restore(d, await backup()), e => e === boom);
    assert.deepEqual([d.log.at(-1)[0], d.released, d.state, ['workspaces', 'users', 'tasks', 'platform_invites', 'platform_settings'].map(t => d.rows(t))], ['ROLLBACK', 1, 'idle', [0, 0, 0, 1, 0]],
      'what had gone in before is out again, and the fresh install\'s invite code is back');
  });
  test('a fault of this code in the middle (not the database\'s): taken back just the same — never committed half', async () => {
    const d = db(), b = await backup();
    b.files.delete('tables/users.ndjson');   // the plan says it is there; reading it fails in the middle of the filling
    await assert.rejects(restorer.restore(d, b), TypeError);
    assert.deepEqual([d.log.at(-1)[0], d.log.some(l => l[0] === 'COMMIT'), d.released, d.rows('workspaces'), d.rows('platform_invites')], ['ROLLBACK', false, 1, 0, 1]);
  });
  test('the database away at the very start: no transaction left open, the connection given back', async () => {
    const d = db({}, { fail: sql => (sql === 'BEGIN' ? new Error('away') : null) });
    await assert.rejects(restorer.restore(d, await backup()), /away/);
    assert.deepEqual([d.released, d.written()], [1, []]);
  });
  test('tables that do not exist here are not locked: a database without "users" locks "workspaces" alone, one without both locks nothing', async () => {
    const { users, ...noUsers } = TARGET();
    const d = schemaDb({ tables: noUsers, references: [], sequences: [] });
    await restorer.restore(d, await backup(FILE().filter(t => t.name !== 'users'), { sequences: [] }));
    assert.ok(d.log.some(l => l[0] === 'LOCK TABLE "workspaces" IN EXCLUSIVE MODE'));
    const bare = schemaDb({ tables: { notes: { columns: FILE()[5].columns, rows: 0 } }, references: [], sequences: [] });
    await restorer.restore(bare, await backup([FILE()[5]], { sequences: [] }));
    assert.equal(bare.log.some(l => /^LOCK TABLE/.test(l[0])), false);
  });
  test('finish (Part 4): the caller\'s last step runs once, on the transaction\'s own connection — when everything is in and the sequences are set, right before the commit', async () => {
    const d = db(), seen = [], handed = [], connect = d.connect;
    let own = null;
    d.connect = async () => (own = await connect());   // the connection the restore's transaction runs on
    const out = await restorer.restore(d, await backup(), { finish: async client => {
      handed.push(client);
      seen.push([d.state, d.rows('workspaces'), d.rows('users'), d.setvals.length, d.log.some(l => l[0] === 'COMMIT')]);
      await client.query('SELECT value FROM platform_settings WHERE key=$1', ['backup']);
    } });
    assert.equal(out.ok, true);
    assert.deepEqual([handed.length, handed[0] === own, handed[0] === d], [1, true, false], 'the transaction\'s connection — not the pool, where it would be another transaction');
    assert.deepEqual(seen, [['open', 2, 2, d.setvals.length, false]]);
    assert.ok(d.setvals.length >= 3);
    assert.deepEqual(d.log.slice(-2).map(l => l[0]), ['SELECT value FROM platform_settings WHERE key=$1', 'COMMIT']);
    assert.equal(d.released, 1, 'no second connection');
  });
  test('…when it throws, nothing of the restore stays — and the error is the caller\'s', async () => {
    const d = db();
    await assert.rejects(restorer.restore(d, await backup(), { finish: async () => { throw new Error('the last step failed'); } }), /the last step failed/);
    assert.deepEqual([d.log.at(-1)[0], d.log.some(l => l[0] === 'COMMIT'), ['workspaces', 'users', 'platform_invites'].map(t => d.rows(t)), d.setvals, d.released], ['ROLLBACK', false, [0, 0, 1], [], 1]);
  });
  test('…it is not called when the restore is refused, and a restore without one is what it always was', async () => {
    const full = db({ workspaces: { columns: FILE()[0].columns, rows: 1 } }); let called = 0;
    const out = await restorer.restore(full, await backup(), { finish: async () => { called++; } });
    assert.deepEqual([out.ok, called], [false, 0]);
    const a = db(), b = db();
    await restorer.restore(a, await backup());
    await restorer.restore(b, await backup(), {});
    assert.deepEqual(a.log, b.log);
  });
  test('an empty table in the file asks for no INSERT, and a second restore finds the database full', async () => {
    const d = db();
    await restorer.restore(d, await backup());
    assert.equal(d.log.some(l => l[0].startsWith('INSERT INTO "notes"')), false);
    const again = await restorer.restore(d, await backup());
    assert.deepEqual([again.ok, /tasks \(2 rows\), users \(2 rows\), workspaces \(2 rows\)/.test(again.blockers[0])], [false, true]);
    assert.deepEqual(kinds(d).filter(k => k === 'COMMIT').length, 1);
  });
});

describe('what this database looks like', () => {
  test('schemaOf: every table with its columns and how many rows it holds, the references, the sequences — read, never changed', async () => {
    const d = db({ users: { columns: [col('id', 'integer', { not_null: true, has_default: true }), col('title', 'text', { generated: true }), col('n', 'bigint', { identity: 'a' })], rows: 4 } });
    const s = await restorer.schemaOf(d);
    assert.deepEqual(s.tables.users, { columns: [{ name: 'id', type: 'integer', generated: false, identity: '', not_null: true, has_default: true }, { name: 'title', type: 'text', generated: true, identity: '', not_null: false, has_default: false },
      { name: 'n', type: 'bigint', generated: false, identity: 'a', not_null: false, has_default: false }], rows: 4 });
    assert.deepEqual([Object.keys(s.tables).sort(), s.references, s.sequences, s.tables.platform_invites.rows], [Object.keys(TARGET()).sort(), REFS, SEQS, 1]);
    assert.deepEqual(d.written(), []);
    assert.equal(Object.getPrototypeOf(s.tables), null, 'a table\'s name is only ever a key');
  });
});

describe('how it is built', () => {
  const code = source('utils/database-restore.js').replace(/\/\*[\s\S]*?\*\//, '');
  test('the pool is handed in: no require of the database module', () => {
    assert.deepEqual([...code.matchAll(/require\('([^']+)'\)/g)].map(m => m[1]), ['zlib', 'crypto', './tar', './database-backup']);
    assert.deepEqual(Object.keys(restorer).sort(), ['BATCH', 'FRESH', 'MAX_BYTES', 'RestoreError', 'UNTOUCHED', 'linesOf', 'parentsFirst', 'plan', 'readBackup', 'restore', 'schemaOf']);
  });
  test('no check is switched off and nothing of the tables themselves is changed: no ALTER, DROP, TRUNCATE, no replica role', () => {
    assert.doesNotMatch(code, /ALTER |DROP |TRUNCATE|session_replication_role|DISABLE TRIGGER|DEFERRED/);
    assert.deepEqual([...new Set([...code.matchAll(/`(DELETE FROM|INSERT INTO|UPDATE) /g)].map(m => m[1]))].sort(), ['DELETE FROM', 'INSERT INTO']);
  });
  test('the two tables a fresh install writes itself are named once, and nothing else is ever emptied', () => {
    assert.deepEqual([restorer.FRESH, Object.isFrozen(restorer.FRESH)], [['platform_invites', 'platform_settings'], true]);
    assert.equal(code.split('DELETE FROM').length - 1, 1);
    assert.match(code, /for \(const \{ name \} of todo\.replaced\) await client\.query\(`DELETE FROM \$\{ident\(name\)\}`\);/);
  });
  test('db.js writes nothing at a fresh start but that invite code — if it ever does, "empty" must learn of it', () => {
    const db = source('db.js');
    const boot = db.slice(db.indexOf('async function initDb()'));
    const inserts = [...boot.matchAll(/INSERT INTO (\w+)/g)].map(m => m[1]);
    assert.deepEqual([...new Set(inserts)].sort(), ['pipeline_stages', 'pipelines', 'platform_invites', 'user_workspaces'], 'pipelines and stages are seeded for a NEW WORKSPACE, user_workspaces is filled from existing users: none at a fresh start');
  });
});
