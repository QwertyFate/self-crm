// A stand-in pool that answers like a small Postgres CATALOG, for the database backup's tests
// (utils/database-backup.js): the tables of the schema with their columns, primary keys and rows as the text Postgres would hand back,
// the sequences, and a count for a table that is left out. Every statement is recorded.
//
//   const pool = catalogPool({ tables: [{ oid: 1, name: 'contacts', columns: [...], key: ['id'], rows: ['{"id":1}'] }] });
//   pool.log            every [sql, params] in order      pool.released   how often the one client was given back
//   pool.direct         statements sent to the pool itself, past the client (must stay empty)
//   failOn: /regex/     the first statement matching throws      hold: promise   the first statement waits for it
function catalogPool({ tables = [], sequences = [], failOn = null, hold = null } = {}) {
  const log = [], direct = [];
  let released = 0, held = false;
  const unquote = s => s.slice(1, -1).replace(/""/g, '"');
  async function query(sql, params) {
    log.push([sql, params]);
    if (hold && !held) { held = true; await hold; }
    if (failOn && failOn.test(sql)) throw Object.assign(new Error('boom at ' + sql.slice(0, 30)), { code: '57014' });
    if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL)/.test(sql)) return { rows: [] };
    if (/current_database\(\)/.test(sql)) return { rows: [{ database: 'crm', schema: 'public', postgres: '16.4' }] };
    if (/FROM pg_sequences/.test(sql)) return { rows: sequences };
    if (/FROM pg_index/.test(sql)) return { rows: tables.flatMap(t => (t.key || []).map(name => ({ oid: t.oid, name }))) };
    if (/FROM pg_attribute/.test(sql)) return { rows: tables.flatMap(t => (t.columns || []).map(c => ({ oid: t.oid, generated: '', identity: '', ...c }))) };
    if (/FROM pg_class c JOIN pg_namespace/.test(sql)) return { rows: tables.map(t => ({ oid: t.oid, name: t.name })).sort((a, b) => (a.name < b.name ? -1 : 1)) };
    let m = /^SELECT count\(\*\)::int AS n FROM ("(?:[^"]|"")+")$/.exec(sql);
    if (m) return { rows: [{ n: tables.find(t => t.name === unquote(m[1])).rows.length }] };
    m = /^SELECT jsonb_object\(\$1::text\[\], ARRAY\[.*\]::text\[\]\)::text AS r FROM ("(?:[^"]|"")+") t ORDER BY /.exec(sql);
    if (m) return { rows: tables.find(t => t.name === unquote(m[1])).rows.map(r => ({ r })) };
    throw new Error('the stand-in has no answer for: ' + sql);
  }
  const client = { query, release: () => { released++; } };
  return { log, direct, connect: async () => client, query: async (sql, params) => { direct.push([sql, params]); return { rows: [] }; }, get released() { return released; } };
}

// A small database: a table with a composite key, one without a key, one with a name that cannot be a file name,
// the sessions (left out), an empty table, and numbers JavaScript could not hold.
const SMALL = () => ({
  tables: [
    { oid: 101, name: 'contacts', key: ['id'],
      columns: [{ name: 'id', type: 'integer' }, { name: 'name', type: 'text' }, { name: 'budget', type: 'numeric(20,4)' }, { name: 'big', type: 'bigint' }],
      rows: ['{"id": "1", "big": "9007199254740993", "name": "Müller\\nSöhne", "budget": "1234567890123456.7800"}', '{"id": "2", "big": null, "name": "B", "budget": null}'] },
    { oid: 102, name: 'user_workspaces', key: ['workspace_id', 'user_id'],
      columns: [{ name: 'user_id', type: 'integer' }, { name: 'workspace_id', type: 'integer' }, { name: 'role', type: 'character varying(20)' }],
      rows: ['{"role": "owner", "user_id": "5", "workspace_id": "1"}'] },
    { oid: 103, name: 'journey_watch', key: [], columns: [{ name: 'seen', type: 'jsonb' }], rows: ['{"seen": "{\\"a\\": [1, 2]}"}', '{"seen": "null"}', '{"seen": null}'] },
    { oid: 104, name: 'we"ird name', key: ['id'], columns: [{ name: 'id', type: 'integer', identity: 'a' }, { name: 'twice', type: 'integer', generated: 's' }], rows: ['{"id": "1", "twice": "2"}'] },
    { oid: 105, name: 'session', key: ['sid'], columns: [{ name: 'sid', type: 'character varying' }, { name: 'sess', type: 'json' }], rows: ['{"sid": "SESSION-COOKIE"}', '{"sid": "ANOTHER-COOKIE"}'] },
    { oid: 106, name: 'api_keys', key: ['id'], columns: [{ name: 'id', type: 'integer', identity: 'd' }, { name: 'key_hash', type: 'text' }], rows: [] },
    { oid: 107, name: 'users', key: ['id'], columns: [{ name: 'id', type: 'integer' }, { name: 'password_hash', type: 'text' }], rows: ['{"id": "5", "password_hash": "$2b$10$abc"}'] },
  ],
  sequences: [
    { name: 'contacts_id_seq', last_value: '2', table: 'contacts', column: 'id' },
    { name: 'never_used_seq', last_value: null, table: null, column: null },
  ],
});

module.exports = { catalogPool, SMALL };
