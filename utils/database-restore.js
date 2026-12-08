/* ═══════════════════════════════════════════════════════════════════════════
   DATABASE RESTORE — a whole backup back into an EMPTY database
   (AUTO_BACKUP_CHANGES Part 3, 2026-12-08). The admin console's "Restore a
   backup"; the routes are POST /api/admin/restore/check and
   POST /api/admin/restore in routes/admin-backups.js. The file is the one
   utils/database-backup.js makes ("Back up", and the automatic backups).

   ONLY INTO AN EMPTY DATABASE. A restore never replaces, changes or deletes
   anything of a CRM that is in use: it refuses unless EVERY table of this
   database has no row — except
     session             who is logged in right now; not in a backup and never
                         touched, so the admin who restores stays logged in
     platform_invites    the one invite code a fresh install prints at its
     platform_settings   first start, and what the console itself has saved
                         since (FRESH). These rows are the fresh install's own;
                         they are deleted and the backup's take their place.
   So "empty" means: no workspace, no user, nothing of anybody's work.

   THE CHECK FIRST (plan). It reads the file and this database's own
   description of its tables, and writes nothing:
     · the file is whole: every table it names is in it, with as many lines
       and exactly the bytes (sha256) backup.json says
     · the database is empty (above)
     · every table and column of the file exists here — a backup made by a
       NEWER version of the CRM than the one that restores is refused; one
       made by an older version is fine (new tables stay empty, new columns
       get their default)
   restore() decides it all again inside its own transaction and writes only
   when there is no blocker.

   HOW THE ROWS GO IN. Nothing of the file ever becomes part of a statement's
   text: table names, column names and column types are taken from THIS
   database's catalog (the file's names only choose among them); the lines
   travel as one parameter and Postgres itself reads each column back from
   its text form:
     INSERT INTO "t" ("a", "b") SELECT (j->>'a')::integer, (j->>'b')::jsonb
       FROM unnest($1::text[]) AS l(line), LATERAL (SELECT l.line::jsonb AS j) x
   A JSON null in a line is SQL NULL; a jsonb that holds JSON null comes back
   as that (its text form is the four letters null).

   PARENTS FIRST. The tables are filled in the order of their foreign keys
   (read from the catalog), so every row finds what it points at and Postgres
   checks every reference as it always does — no check is switched off, no
   constraint is dropped, and no special right is needed (a hosted database's
   ordinary user can do it). A table that points at itself (a task's parent
   task) goes in as ONE statement: its references are checked when the
   statement ends. Tables that point at each other in a circle cannot be
   ordered: a blocker, said by the check. (There is none today; the harness
   named in the log watches for it.)

   ALL OR NOTHING. One transaction: a line that cannot be read, a reference
   that points nowhere, a value that does not fit — and the database is as
   empty as it was. It begins by locking `workspaces` and `users` against
   writers: nobody signs up while it decides that the database is empty, and
   of two restores started at once the second waits, then finds it full. The sequences are set last: to the highest id that came
   in or the value the backup remembers, whichever is higher, so the next new
   row never takes an id that was used before.

   NOT RESTORED, because it is not in a backup: uploaded files, the server's
   .env (the sealed keys open only with the same SESSION_SECRET), sessions.

     readBackup(bytes)          → { manifest, files: Map<name, Buffer> }
                                  RestoreError: file · not_gzip · too_big ·
                                  not_backup · format · version · shape · damaged
     schemaOf(db)               → this database's tables, columns, foreign
                                  keys, sequences and row counts
     plan(backup, schema)       → { file, tables, replaced, notes, blockers,
                                    can_restore }   (pure)
     restore(pool, backup, { finish })
                                → { ok: true, tables, rows } |
                                  { ok: false, blockers }
                                  finish(db): the caller's last step, inside
                                  the same transaction, right before it is
                                  committed (Part 4: the route takes the
                                  backup's own claim away there). When it
                                  throws, nothing of the restore stays.

   Like every utility: no require of ../db — the pool is handed in.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const zlib = require('zlib');
const crypto = require('crypto');
const { readTar, collect } = require('./tar');
const { FORMAT, VERSION, LEFT_OUT, ident } = require('./database-backup');

const MAX_BYTES = 1024 * 1024 * 1024;   // what a backup may be once it is unpacked
const FRESH = Object.freeze(['platform_invites', 'platform_settings']);
const UNTOUCHED = Object.freeze(Object.keys(LEFT_OUT));   // session
const BATCH = 500;
const SHA = /^[0-9a-f]{64}$/;

// How the values were written as text, and so how they are read back (utils/database-backup.js SETTINGS).
const READ_AS = [
  `SET LOCAL lock_timeout = '15s'`,
  `SET LOCAL statement_timeout = '15min'`,
  `SET LOCAL TIME ZONE 'UTC'`,
  `SET LOCAL DateStyle = 'ISO, YMD'`,
  `SET LOCAL IntervalStyle = 'postgres'`,
];

class RestoreError extends Error {
  constructor(code, message) { super(message); this.name = 'RestoreError'; this.code = code; }
}
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const lit = s => `'${String(s).replace(/'/g, "''")}'`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/* ---------- the file ---------- */
// The lines of a table's file. A file is its lines, each ended by a line break — or nothing at all.
function linesOf(body) {
  const text = body.toString('utf8');
  if (text === '') return [];
  if (!text.endsWith('\n')) return null;
  return text.slice(0, -1).split('\n');
}

async function readBackup(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw new RestoreError('file', 'Choose the backup file (.tar.gz).');
  let tar;
  try { tar = zlib.gunzipSync(bytes, { maxOutputLength: MAX_BYTES }); }
  catch (err) {
    throw err && err.code === 'ERR_BUFFER_TOO_LARGE'
      ? new RestoreError('too_big', 'Unpacked, the file is larger than a backup can be read here.')
      : new RestoreError('not_gzip', 'The file is not a .tar.gz as the "Back up" button and the automatic backups make it.');
  }
  const files = new Map();
  try { for await (const entry of readTar([tar])) files.set(entry.name, await collect(entry.body)); }
  catch { throw new RestoreError('not_backup', 'The file cannot be read as a backup.'); }
  if (!files.has('backup.json')) {
    throw new RestoreError('not_backup', files.has('workspace.json')
      ? 'This is the export of one workspace, not a backup of the database. It goes in through "Import into a workspace".'
      : 'There is no backup.json in the file: it is not a backup of this CRM.');
  }
  let manifest;
  try { manifest = JSON.parse(files.get('backup.json').toString('utf8')); }
  catch { throw new RestoreError('not_backup', 'backup.json is not JSON.'); }
  if (!isObject(manifest) || manifest.format !== FORMAT) throw new RestoreError('format', 'The file is not a database backup of this CRM.');
  if (!Number.isInteger(manifest.version) || manifest.version < 1 || manifest.version > VERSION) {
    throw new RestoreError('version', `The backup is of version ${String(manifest.version).slice(0, 10)}; this install reads up to version ${VERSION}.`);
  }
  const tables = manifest.tables;
  const okTable = t => isObject(t) && typeof t.name === 'string' && typeof t.file === 'string' && Number.isInteger(t.rows) && t.rows >= 0
    && typeof t.sha256 === 'string' && SHA.test(t.sha256) && Array.isArray(t.columns) && t.columns.every(c => isObject(c) && typeof c.name === 'string');
  if (!Array.isArray(tables) || !tables.every(okTable) || new Set(tables.map(t => t.name)).size !== tables.length) {
    throw new RestoreError('shape', 'backup.json does not describe its tables the way a backup does.');
  }
  if (manifest.sequences !== undefined && (!Array.isArray(manifest.sequences) || !manifest.sequences.every(isObject))) {
    throw new RestoreError('shape', 'backup.json does not describe its sequences the way a backup does.');
  }
  for (const t of tables) {
    const body = files.get(t.file);
    if (!body) throw new RestoreError('damaged', `The file is not whole: the rows of "${t.name}" are missing.`);
    if (crypto.createHash('sha256').update(body).digest('hex') !== t.sha256) throw new RestoreError('damaged', `The file is damaged: the rows of "${t.name}" are not the bytes the backup wrote.`);
    const lines = linesOf(body);
    if (!lines || lines.length !== t.rows) throw new RestoreError('damaged', `The file is damaged: "${t.name}" should have ${t.rows} rows and has ${lines ? lines.length : 'a broken last line'}.`);
    for (const line of lines) {
      let row = null;
      try { row = JSON.parse(line); } catch { /* said below */ }
      if (!isObject(row)) throw new RestoreError('damaged', `The file is damaged: a row of "${t.name}" cannot be read.`);
    }
  }
  return { manifest, files };
}

/* ---------- this database ---------- */
const COLUMNS_SQL = `SELECT c.relname AS "table", a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
         a.attgenerated <> '' AS generated, a.attidentity AS identity, a.attnotnull AS not_null, a.atthasdef AS has_default
  FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = current_schema() AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
  ORDER BY c.relname, a.attnum`;

const REFERENCES_SQL = `SELECT DISTINCT c.relname AS "from", r.relname AS "to"
  FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_class r ON r.oid = con.confrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE con.contype = 'f' AND n.nspname = current_schema()
  ORDER BY 1, 2`;

const SEQUENCES_SQL = `SELECT q.relname AS name, t.relname AS "table", a.attname AS "column"
  FROM pg_class q JOIN pg_namespace n ON n.oid = q.relnamespace
  JOIN pg_depend d ON d.objid = q.oid AND d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass
                  AND d.refobjsubid > 0 AND d.deptype IN ('a', 'i')
  JOIN pg_class t ON t.oid = d.refobjid
  JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
  WHERE q.relkind = 'S' AND n.nspname = current_schema()
  ORDER BY q.relname`;

// { tables: { <name>: { columns: [{ name, type, generated, identity, not_null, has_default }], rows } },
//   references: [{ from, to }], sequences: [{ name, table, column }] } — read, never changed.
async function schemaOf(db) {
  const tables = Object.create(null);   // a table's name is only ever a key here, never something an object brings along
  for (const c of (await db.query(COLUMNS_SQL)).rows) {
    (tables[c.table] = tables[c.table] || { columns: [], rows: 0 }).columns.push(
      { name: c.name, type: c.type, generated: c.generated === true, identity: c.identity || '', not_null: c.not_null === true, has_default: c.has_default === true });
  }
  for (const name of Object.keys(tables)) tables[name].rows = (await db.query(`SELECT count(*)::int AS n FROM ${ident(name)}`)).rows[0].n;
  return { tables, references: (await db.query(REFERENCES_SQL)).rows, sequences: (await db.query(SEQUENCES_SQL)).rows };
}

// The tables in an order in which each comes after every table it points at — or the ones caught in a circle.
function parentsFirst(names, references) {
  const left = new Set(names), order = [];
  const needs = name => references.filter(r => r.from === name && r.to !== name && left.has(r.to));
  for (;;) {
    const ready = [...left].filter(name => needs(name).length === 0).sort();
    if (!ready.length) break;
    for (const name of ready) { order.push(name); left.delete(name); }
  }
  return { order, circle: [...left].sort() };
}

/* ---------- the check ---------- */
// What a restore of this backup into this database would do, and what stands in its way. Pure: it decides from
// what readBackup() and schemaOf() read, and both the check and the restore itself go by it.
function plan(backup, schema) {
  const { manifest } = backup, blockers = [], notes = [];
  const here = Object.assign(Object.create(null), schema.tables);   // "constructor" is no table unless the database has one

  // 1 — the database must be empty
  const full = Object.keys(here).filter(name => !FRESH.includes(name) && !UNTOUCHED.includes(name) && here[name].rows > 0).sort();
  if (full.length) {
    const shown = full.slice(0, 6).map(name => `${name} (${plural(here[name].rows, 'row', 'rows')})`).join(', ');
    blockers.push(`This database is not empty: ${shown}${full.length > 6 ? ` and ${full.length - 6} more tables` : ''}. A backup is only restored into an empty database — nothing is ever replaced.`);
  }

  // 2 — everything the file has must exist here
  const tables = [];
  for (const t of manifest.tables) {
    if (UNTOUCHED.includes(t.name)) continue;
    const target = here[t.name];   // a key of the map above, or nothing: a name that is no table's here chooses nothing
    if (!target) { blockers.push(`The backup has a table this version of the CRM does not know: "${t.name.slice(0, 80)}". It was made by a newer version; restore it with that version.`); continue; }
    const fileColumns = t.columns.map(c => c.name);
    const unknown = fileColumns.filter(name => !target.columns.some(c => c.name === name));
    if (unknown.length) { blockers.push(`The backup has columns this version of the CRM does not know: "${t.name}" ${unknown.slice(0, 5).map(n => `"${String(n).slice(0, 60)}"`).join(', ')}. It was made by a newer version; restore it with that version.`); continue; }
    const columns = target.columns.filter(c => fileColumns.includes(c.name) && !c.generated);
    const added = target.columns.filter(c => !fileColumns.includes(c.name) && !c.generated);
    const required = added.filter(c => c.not_null && !c.has_default && !c.identity);
    if (required.length && t.rows > 0) blockers.push(`"${t.name}" needs a value here that the backup does not have: ${required.map(c => `"${c.name}"`).join(', ')}.`);
    if (!columns.length && t.rows > 0) blockers.push(`The backup has ${plural(t.rows, 'row', 'rows')} of "${t.name}" and does not say which columns they have.`);
    tables.push({ name: t.name, file: t.file, rows: t.rows, columns, added: added.map(c => c.name) });
  }

  // 3 — an order in which every row finds what it points at
  const { order, circle } = parentsFirst(tables.map(t => t.name), schema.references);
  if (circle.length) blockers.push(`These tables point at each other in a circle and cannot be filled one after the other: ${circle.join(', ')}.`);
  const itself = new Set(schema.references.filter(r => r.from === r.to).map(r => r.from));

  // what a fresh install wrote itself goes, the backup's comes — said only where a restore can happen at all
  const replaced = FRESH.filter(name => here[name] && here[name].rows > 0 && tables.some(t => t.name === name)).map(name => ({ name, rows: here[name].rows }));
  if (replaced.length && !blockers.length) notes.push(`What this fresh install has written itself is replaced by the backup's: ${replaced.map(r => `${r.name} (${plural(r.rows, 'row', 'rows')})`).join(', ')}.`);
  const newer = Object.keys(here).filter(name => !UNTOUCHED.includes(name) && !manifest.tables.some(t => t.name === name)).sort();
  if (newer.length) notes.push(`${plural(newer.length, 'table is', 'tables are')} newer than the backup and ${newer.length === 1 ? 'stays' : 'stay'} empty: ${newer.join(', ')}.`);
  const fresh = tables.filter(t => t.added.length);
  if (fresh.length) notes.push(`Columns that are newer than the backup get their default: ${fresh.map(t => `${t.name} (${t.added.join(', ')})`).join('; ')}.`);
  notes.push('Who was logged in is not part of a backup: after the restore everyone logs in again, with the password they had.');

  const rows = tables.reduce((n, t) => n + t.rows, 0);
  return {
    file: {
      created_at: typeof manifest.created_at === 'string' ? manifest.created_at : null,
      database: typeof manifest.database === 'string' ? manifest.database : null,
      postgres: typeof manifest.postgres === 'string' ? manifest.postgres : null,
      tables: tables.length, rows,
    },
    tables: order.map(name => { const t = tables.find(x => x.name === name); return { name, rows: t.rows, file: t.file, columns: t.columns, at_once: itself.has(name) }; }),
    replaced, notes, blockers, can_restore: blockers.length === 0,
  };
}

/* ---------- the restore ---------- */
async function fill(db, table, lines) {
  const names = table.columns.map(c => ident(c.name)).join(', ');
  const values = table.columns.map(c => `(j->>${lit(c.name)})::${c.type}`).join(', ');
  const always = table.columns.some(c => c.identity === 'a') ? ' OVERRIDING SYSTEM VALUE' : '';
  const sql = `INSERT INTO ${ident(table.name)} (${names})${always} SELECT ${values} FROM unnest($1::text[]) AS l(line), LATERAL (SELECT l.line::jsonb AS j) x`;
  // a table that points at itself goes in as one statement; the others in handfuls
  const size = table.at_once ? lines.length : BATCH;
  for (let i = 0; i < lines.length; i += size) await db.query(sql, [lines.slice(i, i + size)]);
}

async function restore(pool, backup, { finish = null } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const setting of READ_AS) await client.query(setting);
    // Nobody makes a workspace or a user while this decides that there is none — and a second restore that
    // starts meanwhile waits here, then finds the database full and is refused.
    const there = (await client.query(`SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relkind = 'r' AND c.relname = ANY($1::text[])`, [['workspaces', 'users']])).rows.map(r => r.name);
    if (there.length) await client.query(`LOCK TABLE ${there.map(ident).join(', ')} IN EXCLUSIVE MODE`);

    const schema = await schemaOf(client);
    const todo = plan(backup, schema);
    if (!todo.can_restore) { await client.query('ROLLBACK'); return { ok: false, blockers: todo.blockers }; }

    for (const { name } of todo.replaced) await client.query(`DELETE FROM ${ident(name)}`);
    for (const table of todo.tables) await fill(client, table, linesOf(backup.files.get(table.file)));

    // the sequences: the next new row never takes an id that was used before
    const remembered = new Map((backup.manifest.sequences || []).map(s => [`${s.table}.${s.column}`, s.last_value]));
    for (const seq of schema.sequences) {
      if (!todo.tables.some(t => t.name === seq.table)) continue;
      const highest = (await client.query(`SELECT max(${ident(seq.column)})::text AS n FROM ${ident(seq.table)}`)).rows[0].n;
      const last = remembered.get(`${seq.table}.${seq.column}`);
      const want = [highest, last].filter(v => typeof v === 'string' && /^\d{1,18}$/.test(v)).map(BigInt).reduce((a, b) => (a > b ? a : b), 0n);
      if (want >= 1n) await client.query('SELECT setval($1::regclass, $2::bigint, true)', [ident(seq.name), want.toString()]);
    }
    if (finish) await finish(client);
    await client.query('COMMIT');
    return { ok: true, tables: todo.tables.length, rows: todo.file.rows, created_at: todo.file.created_at };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { MAX_BYTES, FRESH, UNTOUCHED, BATCH, RestoreError, readBackup, linesOf, schemaOf, parentsFirst, plan, restore };
