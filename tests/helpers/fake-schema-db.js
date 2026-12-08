// A stand-in DATABASE for the restore's tests (utils/database-restore.js): tables with their columns and how many
// rows they hold, the references between them, their sequences. It answers the statements a restore asks, records
// every one, and keeps what is written — inside a transaction that a ROLLBACK really takes back.
//
//   (a table may bring rows that are there already: { columns, rows: 2, lines: ['{"id":"1"}', '{"id":"2"}'] })
//   const db = schemaDb({ tables: { contacts: { columns: [{ name: 'id', type: 'integer' }], rows: 0 } },
//                         references: [{ from: 'deals', to: 'contacts' }], sequences: [{ name: 'contacts_id_seq', table: 'contacts', column: 'id' }] });
//   db.log            every [sql, params] in order            db.released   how often a client was given back
//   db.rows(name)     how many rows the table holds now       db.lines(name) the lines that were inserted into it
//   db.setvals        [[sequence, value]]                     db.state      'idle' | 'open' (a transaction is open)
//   fail: (sql, params) => Error | null   the statement throws that error instead of being answered
//   platform_settings by key (what utils/backup-schedule.js asks and saves) is read from and written to that
//   table's own lines — so what a restore brought is what is found there, and a ROLLBACK takes a save back too.
//
// And the other half: a backup FILE as the "Back up" button makes it, from a description of tables and their rows —
// backupBytes() runs the real utils/database-backup.js over tests/helpers/fake-catalog.js and packs it like the route.
const path = require('path');
const zlib = require('zlib');
const { ROOT } = require('./load-route');
const { catalogPool } = require('./fake-catalog');

function schemaDb({ tables = {}, references = [], sequences = [], fail = null } = {}) {
  const log = [], setvals = [];
  let released = 0, state = 'idle', snapshot = null;
  const data = {};   // name → { columns, rows, lines: [] }
  for (const [name, t] of Object.entries(tables)) data[name] = { columns: t.columns.map(c => ({ generated: false, identity: '', not_null: false, has_default: false, ...c })), rows: t.rows || 0, lines: [...(t.lines || [])] };
  const copy = () => JSON.parse(JSON.stringify({ data, setvals }));
  const unquote = s => s.replace(/""/g, '"');

  async function query(sql, params) {
    log.push([sql, params]);
    const broken = fail && fail(sql, params);
    if (broken) throw broken;
    if (sql === 'BEGIN') { state = 'open'; snapshot = copy(); return { rows: [] }; }
    if (sql === 'COMMIT') { state = 'idle'; snapshot = null; return { rows: [] }; }
    if (sql === 'ROLLBACK') {
      if (snapshot) { for (const k of Object.keys(data)) delete data[k]; Object.assign(data, snapshot.data); setvals.length = 0; setvals.push(...snapshot.setvals); }
      state = 'idle'; snapshot = null; return { rows: [] };
    }
    if (/^SET LOCAL /.test(sql) || sql === 'SELECT pg_advisory_xact_lock($1)' || /^LOCK TABLE ("[^"]+")(, "[^"]+")* IN EXCLUSIVE MODE$/.test(sql)) return { rows: [] };
    if (/c\.relname = ANY\(\$1::text\[\]\)/.test(sql)) return { rows: params[0].filter(n => data[n]).map(name => ({ name })) };
    if (/FROM pg_attribute a JOIN pg_class c/.test(sql)) return { rows: Object.keys(data).sort().flatMap(table => data[table].columns.map(c => ({ table, ...c }))) };
    if (/FROM pg_constraint con/.test(sql)) return { rows: references };
    if (/WHERE q\.relkind = 'S'/.test(sql)) return { rows: sequences };
    let m = /^SELECT count\(\*\)::int AS n FROM "((?:[^"]|"")+)"$/.exec(sql);
    if (m) return { rows: [{ n: data[unquote(m[1])].rows }] };
    m = /^DELETE FROM "((?:[^"]|"")+)"$/.exec(sql);
    if (m) { const t = data[unquote(m[1])]; const n = t.rows; t.rows = 0; t.lines = []; return { rows: [], rowCount: n }; }
    m = /^INSERT INTO "((?:[^"]|"")+)" \((.*?)\)( OVERRIDING SYSTEM VALUE)? SELECT (.*) FROM unnest\(\$1::text\[\]\) AS l\(line\), LATERAL \(SELECT l\.line::jsonb AS j\) x$/.exec(sql);
    if (m) {
      const t = data[unquote(m[1])];
      if (!Array.isArray(params) || params.length !== 1 || !Array.isArray(params[0]) || !params[0].every(l => typeof l === 'string')) throw new Error('an INSERT without its lines as one list of text');
      t.rows += params[0].length; t.lines.push(...params[0]);
      return { rows: [], rowCount: params[0].length };
    }
    m = /^SELECT max\("((?:[^"]|"")+)"\)::text AS n FROM "((?:[^"]|"")+)"$/.exec(sql);
    if (m) {
      const col = unquote(m[1]), ids = data[unquote(m[2])].lines.map(l => JSON.parse(l)[col]).filter(v => v !== null && v !== undefined).map(BigInt);
      return { rows: [{ n: ids.length ? ids.reduce((a, b) => (a > b ? a : b)).toString() : null }] };
    }
    if (sql === 'SELECT setval($1::regclass, $2::bigint, true)') { setvals.push([params[0], params[1]]); return { rows: [] }; }
    const kv = data.platform_settings;
    if (sql === 'SELECT value FROM platform_settings WHERE key=$1') {
      const line = kv && kv.lines.map(l => JSON.parse(l)).find(l => l.key === params[0]);
      return { rows: line ? [{ value: JSON.parse(line.value) }] : [] };
    }
    if (sql === 'INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, NOW()) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=NOW()') {
      const at = kv.lines.findIndex(l => JSON.parse(l).key === params[0]);
      if (at < 0) { kv.lines.push(JSON.stringify({ key: params[0], value: params[1] })); kv.rows++; }
      else kv.lines[at] = JSON.stringify({ ...JSON.parse(kv.lines[at]), value: params[1] });
      return { rows: [], rowCount: 1 };
    }
    throw new Error('the stand-in has no answer for: ' + sql);
  }
  return {
    log, setvals, query, connect: async () => ({ query, release: () => { released++; } }),
    rows: name => data[name].rows, lines: name => data[name].lines, get released() { return released; }, get state() { return state; },
    written: () => log.filter(([sql]) => /^(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|CREATE)/i.test(sql)),
  };
}

// tables: [{ name, key: ['id'], columns: [{ name, type }], rows: [ {col: text|null} ] }] → the .tar.gz a backup is
async function backupBytes(tables, { sequences = [], now = new Date('2026-12-08T01:00:00.000Z') } = {}) {
  const backup = require(path.join(ROOT, 'utils', 'database-backup.js'));
  const { tarStream } = require(path.join(ROOT, 'utils', 'tar.js'));
  const spec = { tables: tables.map((t, i) => ({ oid: 100 + i, name: t.name, key: t.key || ['id'], columns: t.columns, rows: (t.rows || []).map(r => JSON.stringify(r)) })), sequences };
  const read = await backup.readDatabase(catalogPool(spec), { now });
  const chunks = []; for await (const c of tarStream(backup.backupEntries(read)).pipe(zlib.createGzip())) chunks.push(c);
  return Buffer.concat(chunks);
}

// A .tar.gz of any entries: [[name, text | Buffer]] — for files that are not what a backup should be.
async function tarBytes(entries) {
  const { tarStream } = require(path.join(ROOT, 'utils', 'tar.js'));
  const list = entries.map(([name, body]) => { const b = Buffer.isBuffer(body) ? body : Buffer.from(String(body)); return { name, size: b.length, body: b, mtime: 0 }; });
  const chunks = []; for await (const c of tarStream(list).pipe(zlib.createGzip())) chunks.push(c);
  return Buffer.concat(chunks);
}

module.exports = { schemaDb, backupBytes, tarBytes };
