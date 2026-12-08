// UNIT tests for utils/database-backup.js — the WHOLE database as one file (DATABASE_BACKUP_CHANGES Part 1,
// 2026-11-26).
//
// The pool is a stand-in that answers like a small catalog (tests/helpers/fake-catalog.js) and records every
// statement. Pinned here: what is read and how (one read-only snapshot, one client, nothing but reads), that every
// table the catalog names is in the file except the ones named as left out, and that a row's text reaches the file
// untouched. A stand-in cannot show that the statements are right for a real Postgres — the scratch harness does
// that (see the log).
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const backup = require('../../utils/database-backup');
const { catalogPool, SMALL } = require('../helpers/fake-catalog');
const { read } = require('../helpers/client-fn');

const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const NOW = new Date('2026-11-26T14:30:59.123Z');
const take = async (spec = SMALL()) => { const pool = catalogPool(spec); return { pool, out: await backup.readDatabase(pool, { now: NOW }) }; };
const file = (out, name) => out.files.find(f => f.name === name).body.toString('utf8');

describe('how it reads', () => {
  test('one client, one read-only snapshot opened first and closed last, the client given back once', async () => {
    const { pool } = await take();
    const sqls = pool.log.map(([sql]) => sql);
    assert.deepEqual(sqls.slice(0, 7), ['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', 'SET LOCAL statement_timeout = 120000', `SET LOCAL TIME ZONE 'UTC'`,
      `SET LOCAL DateStyle = 'ISO, YMD'`, `SET LOCAL IntervalStyle = 'postgres'`, 'SET LOCAL extra_float_digits = 3', `SET LOCAL bytea_output = 'hex'`]);
    assert.deepEqual(sqls.slice(1, 7), backup.SETTINGS, 'how a value is written does not depend on what the server or the role is set to');
    assert.ok(backup.SETTINGS.every(x => x.startsWith('SET LOCAL ')), 'LOCAL: gone with the snapshot, the pooled client is handed back as it was');
    assert.equal(sqls.at(-1), 'COMMIT');
    assert.equal(sqls.filter(s => /^(BEGIN|COMMIT|ROLLBACK)/.test(s)).length, 2, 'one snapshot: one BEGIN, one COMMIT');
    assert.equal(pool.released, 1);
    assert.deepEqual(pool.direct, [], 'nothing is sent past the snapshot\'s client');
  });
  test('nothing but reads: every statement is BEGIN, SET LOCAL, SELECT or COMMIT; the only parameter ever sent is a table\'s column names', async () => {
    const { pool } = await take();
    for (const [sql, params] of pool.log) {
      assert.match(sql, /^(BEGIN ISOLATION|SET LOCAL|SELECT|COMMIT$)/, sql);
      assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT|COPY|setval|nextval)\b/i, sql);
      if (sql.startsWith('SELECT jsonb_object')) assert.ok(Array.isArray(params) && params.length === 1 && Array.isArray(params[0]) && params[0].every(n => typeof n === 'string'), sql);
      else assert.equal(params, undefined, sql);
    }
  });
  test('the tables are the catalog\'s, of the database\'s own schema: no list of names is kept in the file', async () => {
    const { pool } = await take();
    const catalog = pool.log.map(([sql]) => sql).filter(s => /pg_class|pg_sequences/.test(s));
    assert.equal(catalog.length, 4, 'tables, columns, primary keys, sequences');
    for (const sql of catalog) assert.match(sql, /= current_schema\(\)/, sql);
    assert.match(catalog[0], /c\.relkind = 'r'/, 'tables only: no view, no index, no sequence');
    const src = read('utils/database-backup.js');
    for (const name of ['contacts', 'deals', 'users', 'workspaces', 'activities']) assert.doesNotMatch(src.slice(src.indexOf('const crypto')), new RegExp(`['"\`]${name}['"\`]`), name);
  });
  test('each table is read whole — every column as its text form, under its name — by its primary key; a composite key in the key\'s own order, no key by the whole row', async () => {
    const { pool } = await take();
    const reads = pool.log.filter(([sql]) => sql.startsWith('SELECT jsonb_object'));
    const row = (values, table, order) => `SELECT jsonb_object($1::text[], ARRAY[${values}]::text[])::text AS r FROM ${table} t ORDER BY ${order}`;
    assert.deepEqual(reads, [
      [row('t."id"::text, t."key_hash"::text', '"api_keys"', 't."id"'), [['id', 'key_hash']]],
      [row('t."id"::text, t."name"::text, t."budget"::text, t."big"::text', '"contacts"', 't."id"'), [['id', 'name', 'budget', 'big']]],
      [row('t."seen"::text', '"journey_watch"', 't::text'), [['seen']]],
      [row('t."user_id"::text, t."workspace_id"::text, t."role"::text', '"user_workspaces"', 't."workspace_id", t."user_id"'), [['user_id', 'workspace_id', 'role']]],
      [row('t."id"::text, t."password_hash"::text', '"users"', 't."id"'), [['id', 'password_hash']]],
      [row('t."id"::text, t."twice"::text', '"we""ird name"', 't."id"'), [['id', 'twice']]],
    ]);
  });
  test('a column\'s name reaches the statement only as a quoted identifier or inside the parameter — never as bare text', async () => {
    const spec = SMALL();
    spec.tables.push({ oid: 400, name: 'odd', key: ['a"b'], columns: [{ name: 'a"b', type: 'integer' }, { name: "it's", type: 'text' }, { name: 'x::text) FROM users --', type: 'text' }], rows: [] });
    const { pool } = await take(spec);
    const [sql, params] = pool.log.find(([s]) => / FROM "odd" t /.test(s));
    assert.equal(sql, 'SELECT jsonb_object($1::text[], ARRAY[t."a""b"::text, t."it\'s"::text, t."x::text) FROM users --"::text]::text[])::text AS r FROM "odd" t ORDER BY t."a""b"');
    assert.deepEqual(params, [['a"b', "it's", 'x::text) FROM users --']]);
  });
  test('a table without any column is still a statement Postgres accepts: an empty list, typed', async () => {
    const spec = SMALL();
    spec.tables.push({ oid: 401, name: 'bare', key: [], columns: [], rows: ['{}', '{}'] });
    const { pool, out } = await take(spec);
    assert.deepEqual(pool.log.find(([s]) => / FROM "bare" t /.test(s)), ['SELECT jsonb_object($1::text[], ARRAY[]::text[])::text AS r FROM "bare" t ORDER BY t::text', [[]]]);
    assert.deepEqual([out.manifest.tables.find(t => t.name === 'bare').rows, file(out, 'tables/bare.ndjson')], [2, '{}\n{}\n']);
  });
  test('a name becomes an identifier: quoted, a quote inside it doubled', () => {
    assert.equal(backup.ident('contacts'), '"contacts"');
    assert.equal(backup.ident('a"; DROP TABLE users; --'), '"a""; DROP TABLE users; --"');
    assert.equal(backup.ident('a"b"c'), '"a""b""c"', 'every quote, not the first');
  });
});

describe('what is in the file', () => {
  test('every table of the catalog except the ones named as left out — users and the keys\' table included', async () => {
    const { out } = await take();
    assert.deepEqual(out.manifest.tables.map(t => t.name), ['api_keys', 'contacts', 'journey_watch', 'user_workspaces', 'users', 'we"ird name']);
    assert.deepEqual(out.files.map(f => f.name), out.manifest.tables.map(t => t.file));
    assert.match(file(out, 'tables/users.ndjson'), /"password_hash": "\$2b\$10\$abc"/, 'a backup without the logins brings nothing back');
  });
  test('a row is the text Postgres wrote, one per line, untouched: a bigint and a long numeric keep every digit; JSON null inside a jsonb is not SQL NULL', async () => {
    const { out } = await take();
    assert.equal(file(out, 'tables/contacts.ndjson'), SMALL().tables[0].rows.map(r => r + '\n').join(''));
    assert.match(file(out, 'tables/contacts.ndjson'), /9007199254740993/);
    assert.match(file(out, 'tables/contacts.ndjson'), /1234567890123456\.7800/);
    assert.notEqual(String(JSON.parse('9007199254740993')), '9007199254740993', 'a JavaScript number would have lost it');
    assert.equal(file(out, 'tables/journey_watch.ndjson'), '{"seen": "{\\"a\\": [1, 2]}"}\n{"seen": "null"}\n{"seen": null}\n');
    assert.doesNotMatch(read('utils/database-backup.js').slice(read('utils/database-backup.js').indexOf('const crypto')), /JSON\.parse|to_jsonb|row_to_json/, 'never parsed here; never the form that cannot tell the two nulls apart');
  });
  test('backup.json says of each table: its file, rows, bytes, sha256, columns with their types and marks, primary key', async () => {
    const { out } = await take();
    const by = Object.fromEntries(out.manifest.tables.map(t => [t.name, t]));
    for (const t of out.manifest.tables) {
      const body = out.files.find(f => f.name === t.file).body;
      assert.equal(t.bytes, body.length, t.name);
      assert.equal(t.sha256, sha(body), t.name);
      assert.equal(t.rows, body.toString('utf8').split('\n').length - 1, t.name);
    }
    assert.deepEqual(by.contacts.columns, [{ name: 'id', type: 'integer' }, { name: 'name', type: 'text' }, { name: 'budget', type: 'numeric(20,4)' }, { name: 'big', type: 'bigint' }]);
    assert.deepEqual(by.user_workspaces.primary_key, ['workspace_id', 'user_id']);
    assert.deepEqual(by.journey_watch.primary_key, []);
    assert.deepEqual(by['we"ird name'].columns, [{ name: 'id', type: 'integer', identity: 'always' }, { name: 'twice', type: 'integer', generated: true }]);
    assert.deepEqual(by.api_keys.columns[0], { name: 'id', type: 'integer', identity: 'by default' });
    assert.equal(out.manifest.rows, 2 + 1 + 3 + 1 + 0 + 1);
  });
  test('an empty table is in it too: an empty file, 0 rows', async () => {
    const { out } = await take();
    const t = out.manifest.tables.find(x => x.name === 'api_keys');
    assert.deepEqual([t.rows, t.bytes, t.sha256], [0, 0, sha(Buffer.alloc(0))]);
    assert.equal(file(out, 'tables/api_keys.ndjson'), '');
  });
  test('a table whose name could not be a file name is filed under its number; backup.json keeps the real name', async () => {
    const { out } = await take();
    const t = out.manifest.tables.find(x => x.name === 'we"ird name');
    assert.equal(t.file, 'tables/table-104.ndjson');
    for (const f of out.files) assert.match(f.name, /^tables\/[A-Za-z0-9_-]+\.ndjson$/);
    const spec = SMALL(); spec.tables.push({ oid: 200, name: '../../etc/passwd', key: [], columns: [], rows: [] });
    assert.equal((await take(spec)).out.manifest.tables.find(x => x.name === '../../etc/passwd').file, 'tables/table-200.ndjson');
  });
  test('the head: format, version, the moment, the database, its Postgres and schema', async () => {
    const { out } = await take();
    const { format, version, created_at, database, postgres, schema } = out.manifest;
    assert.deepEqual({ format, version, created_at, database, postgres, schema },
      { format: 'upgrads-crm-backup', version: 1, created_at: '2026-11-26T14:30:59.123Z', database: 'crm', postgres: '16.4', schema: 'public' });
    assert.deepEqual(Object.keys(out.manifest), ['format', 'version', 'created_at', 'database', 'postgres', 'schema', 'rows', 'tables', 'sequences', 'left_out']);
  });
  test('the sequences with their value as text and the column each belongs to; one never used has no value', async () => {
    const { out } = await take();
    assert.deepEqual(out.manifest.sequences, [
      { name: 'contacts_id_seq', last_value: '2', table: 'contacts', column: 'id' },
      { name: 'never_used_seq', last_value: null, table: null, column: null },
    ]);
  });
  test('without a clock handed in the moment is now', async () => {
    const before = Date.now();
    const out = await backup.readDatabase(catalogPool(SMALL()));
    assert.ok(Date.parse(out.manifest.created_at) >= before && Date.parse(out.manifest.created_at) <= Date.now());
  });
});

describe('what is left out', () => {
  test('only the sessions, and the file says so with the reason and how many', async () => {
    assert.deepEqual(backup.LEFT_OUT, { session: 'Who is logged in right now. After a restore everyone logs in again.' });
    const { out, pool } = await take();
    assert.deepEqual(out.manifest.left_out, [{ name: 'session', why: backup.LEFT_OUT.session, rows: 2 }]);
    assert.ok(pool.log.some(([sql]) => sql === 'SELECT count(*)::int AS n FROM "session"'), 'counted');
    assert.ok(!pool.log.some(([sql]) => /jsonb_object.*"session"/.test(sql)), 'never read');
    assert.equal(pool.log.filter(([sql]) => /"session"/.test(sql)).length, 1, 'the count is the only statement that names it');
    assert.doesNotMatch(JSON.stringify(out.manifest) + out.files.map(f => f.body.toString('utf8')).join(''), /SESSION-COOKIE|ANOTHER-COOKIE/);
    assert.ok(!out.files.some(f => /session/.test(f.name)));
  });
  test('a database without a sessions table has nothing left out', async () => {
    const spec = SMALL(); spec.tables = spec.tables.filter(t => t.name !== 'session');
    assert.deepEqual((await take(spec)).out.manifest.left_out, []);
  });
  test('a table called "constructor" or "toString" is a table like any other', async () => {
    const spec = SMALL();
    spec.tables.push({ oid: 300, name: 'constructor', key: [], columns: [], rows: ['{"a": 1}'] }, { oid: 301, name: 'toString', key: [], columns: [], rows: [] });
    const { out } = await take(spec);
    assert.ok(out.manifest.tables.some(t => t.name === 'constructor') && out.manifest.tables.some(t => t.name === 'toString'));
    assert.equal(out.manifest.left_out.length, 1);
  });
});

describe('when reading fails', () => {
  for (const [what, failOn] of [['a table', /FROM "users"/], ['the catalog', /FROM pg_attribute/], ['the sequences', /FROM pg_sequences/], ['the count of a left-out table', /count\(\*\)/]]) {
    test(`${what} cannot be read: the snapshot is rolled back, the client given back, the error is the caller's — no half backup`, async () => {
      const pool = catalogPool({ ...SMALL(), failOn });
      await assert.rejects(backup.readDatabase(pool), /boom/);
      assert.equal(pool.log.at(-1)[0], 'ROLLBACK');
      assert.ok(!pool.log.some(([sql]) => sql === 'COMMIT'));
      assert.equal(pool.released, 1);
    });
  }
  test('a rollback that fails too does not hide the first error, and the client is still given back', async () => {
    const pool = catalogPool({ ...SMALL(), failOn: /FROM "users"|ROLLBACK/ });
    await assert.rejects(backup.readDatabase(pool), /^Error: boom at SELECT jsonb_object/, 'the table\'s error, not the rollback\'s');
    assert.equal(pool.log.at(-1)[0], 'ROLLBACK', 'it was tried');
    assert.equal(pool.released, 1);
  });
});

describe('the file itself', () => {
  test('backup.json first, then one entry per table with its size, all stamped with the backup\'s moment', async () => {
    const { out } = await take();
    const entries = backup.backupEntries(out);
    assert.deepEqual(entries.map(e => e.name), ['backup.json', ...out.files.map(f => f.name)]);
    for (const e of entries) { assert.equal(e.size, e.body.length, e.name); assert.equal(e.mtime, NOW.getTime(), e.name); }
    assert.deepEqual(JSON.parse(entries[0].body.toString('utf8')), out.manifest);
  });
  test('sizes are bytes, not characters: a table called "größe" does not shift the archive', async () => {
    const spec = SMALL(); spec.tables.push({ oid: 500, name: 'größe', key: [], columns: [{ name: 'maß', type: 'text' }], rows: ['{"maß": "€"}'] });
    const entries = backup.backupEntries((await take(spec)).out);
    const json = entries[0].body.toString('utf8');
    assert.ok(json.includes('größe') && json.length < entries[0].size, 'the head holds letters of more than one byte');
    assert.equal(entries[0].size, Buffer.byteLength(json));
    assert.equal(entries.find(e => e.name === 'tables/table-500.ndjson').size, Buffer.byteLength('{"maß": "€"}\n'), 'filed under its number: the name is not ASCII');
  });
  test('named by the moment in UTC, to the minute', async () => {
    const { out } = await take();
    assert.equal(backup.backupFileName(out), 'upgrads-crm-backup-2026-11-26-1430.tar.gz');
    assert.equal(backup.backupFileName({ manifest: { created_at: '2027-01-02T03:04:05.000Z' } }), 'upgrads-crm-backup-2027-01-02-0304.tar.gz');
  });
  test('the utility takes the pool it is handed: no require of ../db or anything of the app', () => {
    const src = read('utils/database-backup.js');
    assert.deepEqual([...src.matchAll(/require\('([^']+)'\)/g)].map(m => m[1]), ['crypto']);
  });
});
