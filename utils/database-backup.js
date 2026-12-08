/* ═══════════════════════════════════════════════════════════════════════════
   DATABASE BACKUP — the WHOLE database as one file (DATABASE_BACKUP_CHANGES
   Part 1, 2026-11-26). The admin console's "Back up" button; the route is
   GET /api/admin/backup in routes/admin-transfer.js.

   NOT THE EXPORT. utils/workspace-export.js copies ONE workspace for the
   local CRM and leaves connections, logs and chat out on purpose. A backup is
   there to bring everything back after a loss, so it holds every table and
   every row of every workspace — password hashes and the integrations' sealed
   keys included. Without them a restored system would have no logins and no
   connections. The file is therefore as sensitive as the database itself.

   WHAT IS IN IT  every table of the database's own schema (current_schema(),
   "public" on every install), found in Postgres's catalog at the moment of
   the backup — NOT a list kept here. A table added to db.js tomorrow is in
   tomorrow's backup without anyone remembering to add it.

   WHAT IS NOT  (LEFT_OUT; each is named in the file with its reason and its
   row count, so the file says itself what it lacks)
     session    who is logged in right now (connect-pg-simple). After a
                restore everyone logs in again; a week-old cookie should not
                come back to life.
   And two things that are not in the database at all:
     · uploaded files — task attachments and contact documents live in the
       file storage (storage.js). The backup holds their records.
     · the server's .env — the sealed keys in the backup open only with the
       same SESSION_SECRET (and CALCOM_ENCRYPTION_KEY, when set).

   ONE MOMENT  everything is read on one client inside
   BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY: one snapshot, so a deal
   saved while the backup runs is in the file with its contact or not at all.
   READ ONLY also means this code cannot change a row even by mistake —
   Postgres refuses. (A sequence's value is not part of a snapshot: it may be
   a little AHEAD of the rows in the file, never behind, which is the safe
   side for a restore.)

   THE FILE  a .tar.gz, upgrads-crm-backup-<YYYY-MM-DD>-<HHMM>.tar.gz (UTC):
     backup.json            { format, version, created_at, database, postgres,
                              schema, rows, tables: [{ name, file, rows, bytes,
                              sha256, columns: [{ name, type, generated?,
                              identity? }], primary_key: [name] }],
                              sequences: [{ name, last_value, table, column }],
                              left_out: [{ name, why, rows }] }
     tables/<name>.ndjson   one row per line: a JSON object, column name →
                            the value in POSTGRES'S OWN TEXT FORM (what
                            `column::text` gives), or null for SQL NULL.
                            {"id": "7", "name": "Müller", "custom_data":
                            "{\"budget\": 1000}", "created_at": "2026-11-26
                            14:30:59.123456+00", "assigned_to": null}
                            The text form is the one Postgres promises to read
                            back unchanged for every type (pg_dump relies on
                            the same promise), so a restore writes
                            (line->>'name')::<the column's type from
                            backup.json> and gets the value it was — a bigint
                            past 2^53, a numeric with 39 digits, a jsonb that
                            holds JSON null (not the same as SQL NULL), an
                            array, bytes. Nothing is parsed or re-written
                            here, and jsonb text has no line break inside it.
                            Read under TIME ZONE UTC, DateStyle ISO,
                            IntervalStyle postgres, extra_float_digits 3,
                            bytea_output hex (SETTINGS) — forms that are read
                            back correctly whatever the reader's settings.
   The sha256 of every table's file is in backup.json: a restore can tell a
   damaged file from a whole one before it writes anything.

   EVERYTHING IS READ BEFORE ANYTHING IS SENT (the database is small): an
   error while reading is an error, never half a file that looks like a backup.

   Like every utility: no require of ../db — the pool is handed in.
   ═══════════════════════════════════════════════════════════════════════════ */

const crypto = require('crypto');

const FORMAT  = 'upgrads-crm-backup';
const VERSION = 1;

// Tables that stay out, with the reason the file gives for each.
const LEFT_OUT = {
  session: 'Who is logged in right now. After a restore everyone logs in again.',
};

const STATEMENT_TIMEOUT_MS = 120000;

// How values are written as text, whatever the server or the role is set to (SET LOCAL: gone with the snapshot).
const SETTINGS = [
  `SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`,
  `SET LOCAL TIME ZONE 'UTC'`,
  `SET LOCAL DateStyle = 'ISO, YMD'`,
  `SET LOCAL IntervalStyle = 'postgres'`,
  `SET LOCAL extra_float_digits = 3`,
  `SET LOCAL bytea_output = 'hex'`,
];

// A name from the catalog as an identifier in a statement.
const ident = name => `"${String(name).replace(/"/g, '""')}"`;

const TABLES_SQL = `SELECT c.oid::int AS oid, c.relname AS name
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = current_schema() AND c.relkind = 'r'
  ORDER BY c.relname`;

const COLUMNS_SQL = `SELECT a.attrelid::int AS oid, a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
         a.attgenerated AS generated, a.attidentity AS identity
  FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = current_schema() AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
  ORDER BY a.attrelid, a.attnum`;

const KEYS_SQL = `SELECT i.indrelid::int AS oid, a.attname AS name
  FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
  WHERE n.nspname = current_schema() AND i.indisprimary
  ORDER BY i.indrelid, array_position(i.indkey::int2[], a.attnum)`;

const SEQUENCES_SQL = `SELECT s.sequencename AS name, s.last_value::text AS last_value, t.relname AS "table", a.attname AS "column"
  FROM pg_sequences s
  JOIN pg_namespace n ON n.nspname = s.schemaname
  JOIN pg_class q ON q.relnamespace = n.oid AND q.relname = s.sequencename AND q.relkind = 'S'
  LEFT JOIN pg_depend d ON d.objid = q.oid AND d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass
                       AND d.refobjsubid > 0 AND d.deptype IN ('a', 'i')
  LEFT JOIN pg_class t ON t.oid = d.refobjid
  LEFT JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
  WHERE s.schemaname = current_schema()
  ORDER BY s.sequencename`;

const ABOUT_SQL = `SELECT current_database() AS database, current_schema() AS schema, current_setting('server_version') AS postgres`;

// One column of the catalog as the file names it: the two marks only when they are set.
function columnOf(row) {
  const column = { name: row.name, type: row.type };
  if (row.generated) column.generated = true;
  if (row.identity) column.identity = row.identity === 'a' ? 'always' : 'by default';
  return column;
}

// The whole database, read in one snapshot: { manifest, files: [{ name, body }] }.
async function readDatabase(pool, { now = new Date() } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const setting of SETTINGS) await client.query(setting);

    const about = (await client.query(ABOUT_SQL)).rows[0];
    const found = (await client.query(TABLES_SQL)).rows;
    const columns = new Map(), keys = new Map();
    for (const row of (await client.query(COLUMNS_SQL)).rows) columns.set(row.oid, [...(columns.get(row.oid) || []), columnOf(row)]);
    for (const row of (await client.query(KEYS_SQL)).rows) keys.set(row.oid, [...(keys.get(row.oid) || []), row.name]);

    const tables = [], files = [], leftOut = [];
    let total = 0;
    for (const { oid, name } of found) {
      if (Object.hasOwn(LEFT_OUT, name)) {
        const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${ident(name)}`);
        leftOut.push({ name, why: LEFT_OUT[name], rows: rows[0].n });
        continue;
      }
      const key = keys.get(oid) || [];
      // by the primary key, so that two backups of the same rows are the same bytes; a table without one by its whole row
      const order = key.length ? key.map(k => `t.${ident(k)}`).join(', ') : 't::text';
      // column name → the value's text form; the names travel as a parameter, the values are built by Postgres
      const cols = columns.get(oid) || [];
      const values = cols.map(c => `t.${ident(c.name)}::text`).join(', ');
      const { rows } = await client.query(
        `SELECT jsonb_object($1::text[], ARRAY[${values}]::text[])::text AS r FROM ${ident(name)} t ORDER BY ${order}`, [cols.map(c => c.name)]);
      const body = Buffer.from(rows.map(row => row.r + '\n').join(''), 'utf8');
      // a table is filed under its own name; one whose name could not be a file name under its number (backup.json says which)
      const file = `tables/${/^[A-Za-z0-9_]+$/.test(name) ? name : `table-${oid}`}.ndjson`;
      files.push({ name: file, body });
      tables.push({
        name, file, rows: rows.length, bytes: body.length,
        sha256: crypto.createHash('sha256').update(body).digest('hex'),
        columns: cols, primary_key: key,
      });
      total += rows.length;
    }
    const sequences = (await client.query(SEQUENCES_SQL)).rows
      .map(s => ({ name: s.name, last_value: s.last_value, table: s.table || null, column: s.column || null }));
    await client.query('COMMIT');

    return {
      manifest: {
        format: FORMAT, version: VERSION, created_at: now.toISOString(),
        database: about.database, postgres: about.postgres, schema: about.schema,
        rows: total, tables, sequences, left_out: leftOut,
      },
      files,
    };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// The tar entries of a backup (utils/tar.js tarEntries / tarStream): backup.json first, so a reader knows what follows.
function backupEntries(backup) {
  const mtime = Date.parse(backup.manifest.created_at);
  const json = Buffer.from(JSON.stringify(backup.manifest, null, 1), 'utf8');
  return [
    { name: 'backup.json', size: json.length, body: json, mtime },
    ...backup.files.map(f => ({ name: f.name, size: f.body.length, body: f.body, mtime })),
  ];
}

// upgrads-crm-backup-2026-11-26-1430.tar.gz — the moment in UTC, to the minute.
function backupFileName(backup) {
  const at = backup.manifest.created_at;
  return `upgrads-crm-backup-${at.slice(0, 10)}-${at.slice(11, 13)}${at.slice(14, 16)}.tar.gz`;
}

module.exports = { FORMAT, VERSION, LEFT_OUT, STATEMENT_TIMEOUT_MS, SETTINGS, ident, readDatabase, backupEntries, backupFileName };
