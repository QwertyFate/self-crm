// UNIT tests for utils/hubspot-sync.js (HUBSPOT_CHANGES Parts 2 to 5): a connected HubSpot account's deals, mirrored
// here — read only. Part 4: WHOSE a deal is, is decided by the CRM's own team (the contact's assignee here). Part 5:
// HubSpot pipelines are connected to pipelines here; a deal is matched by its contact within the connected pipeline,
// a switch says whether one is made when none is found, and the sync writes events for the workflows.
//
// The real run() / preview() / syncConnection() / tick() go against a fake api.hubapi.com (globalThis.fetch: it
// filters, sorts and pages a search as HubSpot's reference says) and an in-memory stand-in for the tables they
// touch, which answers exactly the statements the module sends (anything else fails the test) and keeps
// transactions (BEGIN takes a copy, ROLLBACK puts it back). That the statements do the same on Postgres is the
// real-database check's to show (the log names it).
const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path   = require('path');
const { ROOT } = require('../helpers/load-route');
const { read } = require('../helpers/client-fn');

const S = require(path.join(ROOT, 'utils', 'hubspot-sync'));
const hubspot = require(path.join(ROOT, 'utils', 'hubspot'));
// a made-up service key, written in parts so that secret scanners (GitHub push protection) do not take it for a real one
const KEY = ['pat', 'na1', '11111111-2222-3333-4444-555555555555'].join('-');
const quiet = { error: () => {} };
const noWait = async () => {};

// ── the fake HubSpot ─────────────────────────────────────────────────────────
const realFetch = globalThis.fetch;
let hs;
function freshHubspot() {
  hs = {
    calls: [], refuse: {},
    owners: [{ id: '111', email: 'Lena@Firma.de', firstName: 'Lena', lastName: 'Vogt' }, { id: '222', email: 'tom@firma.de', firstName: 'Tom', lastName: 'Hahn' }, { id: '333', email: 'fremd@firma.de', firstName: 'Fremd' }],
    pipelines: [{ id: 'default', label: 'Sales', displayOrder: 0, stages: [{ id: 'appt', label: 'Termin', displayOrder: 0 }, { id: 'offer', label: 'Angebot', displayOrder: 1 }, { id: 'won', label: 'Gewonnen', displayOrder: 2 }, { id: 'nego', label: 'Verhandlung', displayOrder: 3 }] },
      { id: 'p2', label: 'Partner', displayOrder: 1, stages: [{ id: 'p2new', label: 'Neu', displayOrder: 0 }, { id: 'p2done', label: 'Fertig', displayOrder: 1 }] },
      { id: 'svc', label: 'Service', displayOrder: 2, stages: [{ id: 'svcopen', label: 'Offen', displayOrder: 0 }] }],
    props: [{ name: 'objektart', label: 'Objektart' }, { name: 'hs_calc', label: 'x', calculated: true }, { name: 'dealname', label: 'Deal name', hubspotDefined: true }],
    deals: [], contacts: {}, notes: [],
  };
}
let clock = 1765000000000;
const deal = (id, props, contacts = []) => { const d = { id: String(id), properties: { hubspot_owner_id: '111', pipeline: 'default', dealstage: 'appt', hs_lastmodifieddate: String(clock += 1000), ...props }, contacts: contacts.map(String) }; hs.deals.push(d); return d; };
const touch = (d, props) => { Object.assign(d.properties, props, { hs_lastmodifieddate: String(clock += 1000) }); };
const note = (id, body, deals, more = {}) => { const n = { id: String(id), properties: { hs_note_body: body, hs_timestamp: '2026-11-03T09:30:00.000Z', hubspot_owner_id: '111', hs_lastmodifieddate: String(clock += 1000), ...more }, deals: deals.map(String) }; hs.notes.push(n); return n; };
function searchOf(list, body) {
  let rows = list;
  for (const f of body.filterGroups?.[0]?.filters || []) {
    rows = rows.filter(r => {
      const v = r.properties[f.propertyName];
      if (f.operator === 'IN') return f.values.includes(String(v));
      if (f.operator === 'GTE') return Number(v) >= Number(f.value);
      throw new Error('the fake knows no ' + f.operator);
    });
  }
  rows = [...rows].sort((a, b) => Number(a.properties.hs_lastmodifieddate) - Number(b.properties.hs_lastmodifieddate));
  const from = Number(body.after || 0), page = rows.slice(from, from + body.limit);
  const pick = r => ({ id: r.id, properties: Object.fromEntries(body.properties.map(p => [p, r.properties[p] ?? null])) });
  return { total: rows.length, results: page.map(pick), ...(from + body.limit < rows.length ? { paging: { next: { after: String(from + body.limit) } } } : {}) };
}
function fakeFetch() {
  globalThis.fetch = async (url, init = {}) => {
    const at = new URL(String(url)), key = `${init.method || 'GET'} ${at.pathname}`, body = init.body ? JSON.parse(init.body) : null;
    hs.calls.push({ key, body, auth: init.headers?.Authorization });
    const refused = hs.refuse[key];
    if (refused) return { ok: false, status: refused, json: async () => ({ message: 'refused ' + refused }) };
    const ok = b => ({ ok: true, status: 200, json: async () => b });
    if (key === 'GET /crm/owners/2026-09') return ok({ results: hs.owners });
    if (key === 'GET /crm/pipelines/2026-09/deals') return ok({ results: hs.pipelines });
    if (key === 'GET /crm/properties/2026-09/deals') return ok({ results: hs.props });
    if (key === 'POST /crm/objects/2026-09/deals/search') return ok(searchOf(hs.deals, body));
    if (key === 'POST /crm/objects/2026-09/notes/search') return ok(searchOf(hs.notes, body));
    if (key === 'POST /crm/associations/2026-09/deals/contacts/batch/read') return ok({ results: body.inputs.map(i => ({ from: { id: i.id }, to: (hs.deals.find(d => d.id === i.id)?.contacts || []).map(c => ({ toObjectId: Number(c) })) })) });
    if (key === 'POST /crm/associations/2026-09/notes/deals/batch/read') return ok({ results: body.inputs.map(i => ({ from: { id: i.id }, to: (hs.notes.find(n => n.id === i.id)?.deals || []).map(d => ({ toObjectId: Number(d) })) })) });
    if (key === 'POST /crm/objects/2026-09/contacts/batch/read') return ok({ results: body.inputs.filter(i => hs.contacts[i.id]).map(i => ({ id: i.id, properties: hs.contacts[i.id] })) });
    throw new Error('the fake HubSpot knows no ' + key);
  };
}

// ── the stand-in for the tables ──────────────────────────────────────────────
let db;
function freshDb() {
  db = {
    t: {
      pipelines: [{ id: 3, workspace_id: 7, position: 0 }, { id: 4, workspace_id: 7, position: 1 }, { id: 9, workspace_id: 8, position: 0 }],
      stages: [{ id: 31, workspace_id: 7, pipeline_id: 3, name: 'Neu', position: 0 }, { id: 32, workspace_id: 7, pipeline_id: 3, name: 'Gewonnen', position: 1 }, { id: 41, workspace_id: 7, pipeline_id: 4, name: 'Anfrage', position: 0 }, { id: 90, workspace_id: 8, pipeline_id: 9, name: 'Fremd', position: 0 }],
      // the team: Lena (1) and Tom (2) and Mara (3) of workspace 7; 5 is another workspace's
      users: [{ id: 1, workspace_id: 7, email: 'lena@firma.de' }, { id: 2, workspace_id: 7, email: 'tom@firma.de' }, { id: 3, workspace_id: 7, email: 'mara@firma.de' }, { id: 5, workspace_id: 8, email: 'fremd@firma.de' }],
      contacts: [], deals: [], links: [], hsnotes: [], activities: [], conns: [], events: [],
    },
    seq: { contacts: 100, deals: 500, links: 1, activities: 1000 },
    calls: [], failOn: null, locks: [],
  };
}
const clone = v => JSON.parse(JSON.stringify(v));
function makePool() {
  const run = (sql, p = []) => {
    const t = String(sql).replace(/\s+/g, ' ').trim(), T = db.t;
    db.calls.push({ sql: t, p });
    if (db.failOn && db.failOn(t, p)) throw Object.assign(new Error('the stand-in was told to fail here'), { code: 'XX000' });
    const ok = (rows = [], rowCount = rows.length) => ({ rows, rowCount });
    if (t.startsWith('SELECT s.id, s.name, s.pipeline_id FROM pipeline_stages s JOIN pipelines p')) {
      const pos = id => T.pipelines.find(x => x.id === id);
      return ok(T.stages.filter(s => s.workspace_id === p[0] && pos(s.pipeline_id)?.workspace_id === p[0]).sort((a, b) => pos(a.pipeline_id).position - pos(b.pipeline_id).position || a.pipeline_id - b.pipeline_id || a.position - b.position || a.id - b.id).map(s => ({ ...s })));
    }
    if (t === 'SELECT id FROM pipelines WHERE workspace_id = $1') return ok(T.pipelines.filter(x => x.workspace_id === p[0]).map(x => ({ id: x.id })));
    if (t === 'SELECT id FROM users WHERE workspace_id = $1 AND id = ANY($2::int[]) ORDER BY id') return ok(T.users.filter(u => u.workspace_id === p[0] && p[1].includes(u.id)).sort((a, b) => a.id - b.id).map(u => ({ id: u.id })));
    if (t === "SELECT id, assigned_to FROM contacts WHERE workspace_id = $1 AND LOWER(TRIM(email)) = $2 AND assigned_to = ANY($3::int[]) ORDER BY (contact_type = 'contact') DESC, id LIMIT 1") {
      const c = T.contacts.filter(x => x.workspace_id === p[0] && (x.email || '').trim().toLowerCase() === p[1] && p[2].includes(x.assigned_to)).sort((a, b) => (b.contact_type === 'contact') - (a.contact_type === 'contact') || a.id - b.id)[0];
      return ok(c ? [{ id: c.id, assigned_to: c.assigned_to }] : []);
    }
    if (t === 'SELECT pg_advisory_xact_lock($1::int, hashtext($2))') { db.locks.push(p); return ok([{}]); }
    if (t.startsWith('SELECT l.id, l.deal_id, l.seen, d.stage_id, d.contact_id, d.title, d.assigned_to, c.assigned_to AS contact_assigned_to FROM hubspot_deals l JOIN deals d')) {
      assert.match(t, /LEFT JOIN contacts c ON c\.id = d\.contact_id AND c\.workspace_id = d\.workspace_id WHERE l\.workspace_id = \$1 AND l\.connection_id = \$2 AND l\.hs_deal_id = \$3 FOR UPDATE OF l$/);
      const l = T.links.find(x => x.workspace_id === p[0] && x.connection_id === p[1] && x.hs_deal_id === p[2]);
      const d = l && T.deals.find(x => x.id === l.deal_id && x.workspace_id === l.workspace_id);
      const c = d && T.contacts.find(x => x.id === d.contact_id && x.workspace_id === d.workspace_id);
      return ok(l && d ? [{ id: l.id, deal_id: d.id, seen: clone(l.seen), stage_id: d.stage_id, contact_id: d.contact_id, title: d.title, assigned_to: d.assigned_to ?? null, contact_assigned_to: c ? c.assigned_to ?? null : null }] : []);
    }
    if (t === 'UPDATE deals SET stage_id = $3, pipeline_id = $4, updated_at = NOW() WHERE id = $1 AND workspace_id = $2') { const d = T.deals.find(x => x.id === p[0] && x.workspace_id === p[1]); if (d) Object.assign(d, { stage_id: p[2], pipeline_id: p[3] }); return ok([], d ? 1 : 0); }
    if (t.startsWith("INSERT INTO activities (workspace_id, contact_id, deal_id, type, content, created_by, source, created_at) VALUES ($1,$2,$3,'note',$4,NULL,'hubspot',COALESCE($5::timestamptz, NOW())) RETURNING id")) {
      const a = { id: db.seq.activities++, workspace_id: p[0], contact_id: p[1], deal_id: p[2], content: p[3], at: p[4] }; T.activities.push(a); return ok([{ id: a.id }]);
    }
    if (t === 'UPDATE hubspot_deals SET seen = $3::jsonb, updated_at = NOW() WHERE id = $1 AND workspace_id = $2') { const l = T.links.find(x => x.id === p[0] && x.workspace_id === p[1]); if (l) l.seen = JSON.parse(p[2]); return ok([], l ? 1 : 0); }
    if (t === 'SELECT d.id, d.title FROM deals d WHERE d.workspace_id = $1 AND d.contact_id = $2 AND d.pipeline_id = $3 AND NOT EXISTS (SELECT 1 FROM hubspot_deals l WHERE l.deal_id = d.id) ORDER BY d.id') {
      return ok(T.deals.filter(d => d.workspace_id === p[0] && d.contact_id === p[1] && d.pipeline_id === p[2] && !T.links.some(l => l.deal_id === d.id)).sort((a, b) => a.id - b.id).map(d => ({ id: d.id, title: d.title })));
    }
    if (t === 'INSERT INTO hubspot_events (workspace_id, connection_id, deal_id, kind, hs_pipeline) VALUES ($1,$2,$3,$4,$5)') {
      assert.ok(['stage', 'note'].includes(p[3]), 'a kind of this module\'s own'); T.events.push({ workspace_id: p[0], connection_id: p[1], deal_id: p[2], kind: p[3], hs_pipeline: p[4] }); return ok([], 1);
    }
    if (t === "INSERT INTO deals (workspace_id, contact_id, pipeline_id, stage_id, title, value, assigned_to, origin) VALUES ($1,$2,$3,$4,$5,$6,$7,'hubspot') RETURNING id") {
      const d = { id: db.seq.deals++, workspace_id: p[0], contact_id: p[1], pipeline_id: p[2], stage_id: p[3], title: p[4], value: p[5], assigned_to: p[6], origin: 'hubspot' }; T.deals.push(d); return ok([{ id: d.id }]);
    }
    if (t === 'INSERT INTO hubspot_deals (workspace_id, connection_id, deal_id, hs_deal_id, made, seen) VALUES ($1,$2,$3,$4,$5,$6::jsonb)') {
      if (T.links.some(l => l.connection_id === p[1] && l.hs_deal_id === p[3])) throw Object.assign(new Error('duplicate'), { code: '23505' });
      T.links.push({ id: db.seq.links++, workspace_id: p[0], connection_id: p[1], deal_id: p[2], hs_deal_id: p[3], made: p[4], seen: JSON.parse(p[5]) }); return ok([], 1);
    }
    if (t.startsWith("SELECT l.hs_deal_id, l.deal_id, d.contact_id, l.seen->>'pipeline' AS hs_pipeline FROM hubspot_deals l JOIN deals d")) {
      assert.match(t, /AND \(d\.assigned_to = ANY\(\$4::int\[\]\) OR c\.assigned_to = ANY\(\$4::int\[\]\)\)$/, 'notes only on deals that are followed');
      const ours = l => { const d = T.deals.find(x => x.id === l.deal_id); const c = d && T.contacts.find(x => x.id === d.contact_id); return !!d && (p[3].includes(d.assigned_to) || (!!c && p[3].includes(c.assigned_to))); };
      return ok(T.links.filter(l => l.workspace_id === p[0] && l.connection_id === p[1] && p[2].includes(l.hs_deal_id) && ours(l)).map(l => ({ hs_deal_id: l.hs_deal_id, deal_id: l.deal_id, contact_id: T.deals.find(d => d.id === l.deal_id)?.contact_id ?? null, hs_pipeline: l.seen?.pipeline ?? null })));
    }
    if (t.startsWith('SELECT l.hs_deal_id, d.assigned_to, c.assigned_to AS contact_assigned_to FROM hubspot_deals l JOIN deals d')) {
      return ok(T.links.filter(l => l.workspace_id === p[0] && l.connection_id === p[1] && p[2].includes(l.hs_deal_id)).map(l => { const d = T.deals.find(x => x.id === l.deal_id); const c = d && T.contacts.find(x => x.id === d.contact_id); return { hs_deal_id: l.hs_deal_id, assigned_to: d ? d.assigned_to ?? null : null, contact_assigned_to: c ? c.assigned_to ?? null : null }; }));
    }
    if (t === 'INSERT INTO hubspot_notes (connection_id, hs_note_id, workspace_id, body_hash) VALUES ($1,$2,$3,$4) ON CONFLICT (connection_id, hs_note_id) DO NOTHING RETURNING hs_note_id') {
      if (T.hsnotes.some(n => n.connection_id === p[0] && n.hs_note_id === p[1])) return ok([]);
      T.hsnotes.push({ connection_id: p[0], hs_note_id: p[1], workspace_id: p[2], activity_id: null, body_hash: p[3] }); return ok([{ hs_note_id: p[1] }]);
    }
    if (t === 'SELECT body_hash FROM hubspot_notes WHERE connection_id = $1 AND hs_note_id = $2 FOR UPDATE') return ok(T.hsnotes.filter(x => x.connection_id === p[0] && x.hs_note_id === p[1]).map(x => ({ body_hash: x.body_hash })));
    if (t === 'UPDATE hubspot_notes SET body_hash = $3 WHERE connection_id = $1 AND hs_note_id = $2') { const n = T.hsnotes.find(x => x.connection_id === p[0] && x.hs_note_id === p[1]); if (n) n.body_hash = p[2]; return ok([], n ? 1 : 0); }
    if (t === 'UPDATE hubspot_notes SET activity_id = $3 WHERE connection_id = $1 AND hs_note_id = $2') { const n = T.hsnotes.find(x => x.connection_id === p[0] && x.hs_note_id === p[1]); if (n) n.activity_id = p[2]; return ok([], n ? 1 : 0); }
    if (t === 'UPDATE workspace_hubspot SET sync_claim = $3 WHERE id = $1 AND workspace_id = $2 AND (sync_claim IS NULL OR sync_claim < $4) RETURNING *') {
      const c = T.conns.find(x => x.id === p[0] && x.workspace_id === p[1] && (!x.sync_claim || new Date(x.sync_claim) < p[3]));
      if (c) c.sync_claim = p[2];
      return ok(c ? [clone(c)] : []);
    }
    if (t === 'SELECT id FROM workspace_hubspot WHERE id = $1 AND workspace_id = $2') return ok(T.conns.filter(x => x.id === p[0] && x.workspace_id === p[1]).map(x => ({ id: x.id })));
    if (t === 'UPDATE workspace_hubspot SET sync_claim = NULL, last_sync_at = $3, last_sync = $4::jsonb, deals_cursor = $5, notes_cursor = $6, first_run_at = COALESCE(first_run_at, $7::timestamptz) WHERE id = $1 AND workspace_id = $2') {
      const c = T.conns.find(x => x.id === p[0] && x.workspace_id === p[1]); if (c) Object.assign(c, { sync_claim: null, last_sync_at: p[2], last_sync: JSON.parse(p[3]), deals_cursor: p[4], notes_cursor: p[5], first_run_at: c.first_run_at ?? p[6] }); return ok([], c ? 1 : 0);
    }
    if (t === 'UPDATE workspace_hubspot SET sync_claim = NULL, last_sync_at = $3, last_sync = $4::jsonb WHERE id = $1 AND workspace_id = $2') {
      const c = T.conns.find(x => x.id === p[0] && x.workspace_id === p[1]); if (c) Object.assign(c, { sync_claim: null, last_sync_at: p[2], last_sync: JSON.parse(p[3]) }); return ok([], c ? 1 : 0);
    }
    if (t === "SELECT id, workspace_id FROM workspace_hubspot WHERE sync_on AND jsonb_array_length(member_ids) > 0 AND pipeline_map <> '{}'::jsonb ORDER BY id") return ok(T.conns.filter(c => c.sync_on && (c.member_ids || []).length && Object.keys(c.pipeline_map || {}).length).sort((a, b) => a.id - b.id).map(c => ({ id: c.id, workspace_id: c.workspace_id })));
    throw new Error('the stand-in knows no statement: ' + t);
  };
  return {
    query: async (sql, p) => run(sql, p),
    connect: async () => {
      let saved = null;
      return {
        query: async (sql, p) => {
          const t = String(sql).trim();
          if (t === 'BEGIN') { saved = clone({ t: db.t, seq: db.seq }); db.calls.push({ sql: 'BEGIN' }); return { rows: [] }; }
          if (t === 'COMMIT') { saved = null; db.calls.push({ sql: 'COMMIT' }); return { rows: [] }; }
          if (t === 'ROLLBACK') { if (saved) { db.t = saved.t; db.seq = saved.seq; } saved = null; db.calls.push({ sql: 'ROLLBACK' }); return { rows: [] }; }
          return run(sql, p);
        },
        release() {},
      };
    },
  };
}

// a connection as workspace_hubspot holds it: Lena (1) and Tom (2) ticked; HubSpot "Sales" (default) connected to our
// pipeline 3 ("Vertrieb": stages 31 Neu, 32 Gewonnen) with the switch on; HubSpot's appt → 31, won → 32
const SALES = { default: { pipeline_id: 3, create: true } };
const CONN = (more = {}) => ({ id: 1, workspace_id: 7, name: 'Sales DE', portal_name: 'Upgrads Demo', key_sealed: 'sealed', member_ids: [1, 2], pipeline_map: SALES, stage_map: { appt: 31, won: 32 }, sync_on: true, deals_cursor: null, notes_cursor: null, first_run_at: null, options: {}, ...more });
// a contact here: of workspace 7 unless said, assigned to Lena unless said
let nextContact = 60;
const here = (email, assigned_to = 1, more = {}) => { const c = { id: nextContact++, workspace_id: 7, name: email || 'ohne', email, contact_type: 'contact', assigned_to, ...more }; db.t.contacts.push(c); return c; };
const told = [];
const tell = { engine: { stageNum: v => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null), dispatchContractSigned: async a => { told.push(a); } } };
let pool;
async function runOnce(row, opts = {}) {
  const out = await S.run(pool, row, KEY, { tell, wait: noWait, log: quiet, ...opts });
  row.deals_cursor = out.deals_cursor; row.notes_cursor = out.notes_cursor;
  return out.result;
}
const notesOf = dealId => db.t.activities.filter(a => a.deal_id === dealId).map(a => a.content);

beforeEach(() => { freshHubspot(); freshDb(); fakeFetch(); pool = makePool(); told.length = 0; nextContact = 60; });
afterEach(() => { globalThis.fetch = realFetch; });

describe('pure helpers', () => {
  test('a HubSpot note body becomes plain text: scripts and styles out with their content, block ends and <br> as line breaks, entities decoded', () => {
    assert.equal(S.noteText('<p>Hallo&nbsp;<b>Jonas</b>,</p><p>wie besprochen:</p><ul><li>Dach</li><li>Fassade &amp; Fenster</li></ul><script>alert(1)</script><style>p{}</style>Gruß<br>Lena'),
      'Hallo Jonas,\nwie besprochen:\n• Dach\n• Fassade & Fenster\nGruß\nLena');
    assert.equal(S.noteText('<img src=x onerror="alert(1)">Text &lt;b&gt; &#228;&#x00fc; &quot;x&quot; &#39;y&#39; &unknown;'), 'Text <b> äü "x" \'y\' &unknown;');
    assert.equal(S.noteText('ab<span'), 'ab', 'a tag cut off at the end');
    assert.equal(S.noteText('<p></p><p>\n\n\n</p>  '), '');
    assert.equal(S.noteText(null), ''); assert.equal(S.noteText(5), '');
    const long = S.noteText('x'.repeat(25000));
    assert.equal(long.length, 20002); assert.ok(long.endsWith(' …'));
    assert.equal(S.noteText('&#0;&#x110000;a'), 'a', 'no code point that is none');
  });
  test('what goes into an activity is escaped, its line breaks <br>, and begins with the connection\'s name', () => {
    assert.equal(S.safeHtml('<img src=x onerror=alert(1)>\n"a" & \'b\''), '&lt;img src=x onerror=alert(1)&gt;<br>&quot;a&quot; &amp; &#39;b&#39;');
    assert.equal(S.noteContent('Sales <DE>', 'Note by Lena — <b>x</b>'), 'HubSpot · Sales &lt;DE&gt;: Note by Lena — &lt;b&gt;x&lt;/b&gt;');
  });
  test('an email as the CRM compares it', () => {
    assert.equal(S.emailOf('  Jonas@Becker.DE '), 'jonas@becker.de');
    for (const no of ['', 'x', 'a b@c.de', null, 5, '@x', 'x@']) assert.equal(S.emailOf(no), null, String(no));
  });
  test('what changed: only what was seen before, compared as text; what is read for the first time is no change', () => {
    const before = { amount: '50000', dealname: 'Dach', closedate: '' };
    assert.deepEqual(S.changesOf(before, { amount: '62000', dealname: 'Dach', closedate: '', objektart: 'Haus' }), [{ prop: 'amount', from: '50000', to: '62000' }]);
    assert.deepEqual(S.changesOf(before, { amount: '50000 ', dealname: 'Dach' }), [], 'spaces around are no change');
    assert.deepEqual(S.changesOf(null, { amount: '1' }), []);
    assert.deepEqual(S.seenOf({ amount: 5, dealname: null }, ['amount', 'dealname', 'x']), { amount: '5', dealname: '', x: '' });
  });
  test('moments, amounts', () => {
    assert.equal(S.msOf('1765000000000'), 1765000000000); assert.equal(S.msOf('2026-12-01T10:00:00.000Z'), Date.parse('2026-12-01T10:00:00.000Z'));
    for (const no of [null, undefined, '', 'gestern']) assert.equal(S.msOf(no), null, String(no));
    assert.equal(S.amountOf('50000.456'), 50000.46); assert.equal(S.amountOf(' 12 '), 12);
    for (const no of ['', null, 'viel', '1e20']) assert.equal(S.amountOf(no), null, String(no));
  });
  test('which deal here a HubSpot deal is (Part 5, of the contact\'s free deals in the connected pipeline): the only one, whatever its title; of several, the only one with the same title; else none', () => {
    assert.equal(S.pickDeal([{ id: 4, title: 'x' }], 'y'), 4, 'the only one: its title does not matter');
    assert.equal(S.pickDeal([{ id: 4, title: 'Dach' }, { id: 5, title: 'Fassade' }], ' fassade '), 5);
    assert.equal(S.pickDeal([{ id: 4, title: 'Dach  Becker' }, { id: 5, title: 'Fassade' }], ' dach becker'), 4, 'capitals and spaces aside');
    assert.equal(S.pickDeal([{ id: 4, title: 'Dach' }, { id: 5, title: 'Fassade' }], 'Garten'), null, 'several, none with that title: none — not one of them');
    assert.equal(S.pickDeal([{ id: 4, title: 'Dach' }, { id: 5, title: 'dach' }], 'Dach'), null, 'two with that title: none');
    assert.equal(S.pickDeal([{ id: 4, title: 'A' }, { id: 5, title: 'B' }], ''), null);
    assert.equal(S.pickDeal([], 'A'), null); assert.equal(S.pickDeal(null, 'A'), null);
  });
  test('a deal this preview has given away already (mine) is not counted: the one left over is the only one', () => {
    assert.equal(S.pickDeal([{ id: 4, title: 'x', mine: true }], 'x'), null);
    assert.equal(S.pickDeal([{ id: 4, title: 'Dach', mine: true }, { id: 5, title: 'Fassade' }], 'Garten'), 5);
  });
  test('a change in words', () => {
    const ctx = { owner: id => ({ 111: 'Lena Vogt', 222: 'Tom Hahn' }[id] || `owner ${id}`), pipeline: id => ({ default: 'Vertrieb' }[id] || id), stage: id => ({ offer: 'Angebot', won: 'Gewonnen' }[id] || id), prop: n => ({ objektart: 'Objektart' }[n] || n) };
    assert.equal(S.wordChange({ prop: 'amount', from: '50000', to: '62000' }, ctx), 'Amount changed from 50000 to 62000');
    assert.equal(S.wordChange({ prop: 'amount', from: '', to: '62000' }, ctx), 'Amount changed from (empty) to 62000');
    assert.equal(S.wordChange({ prop: 'dealstage', from: 'offer', to: 'won' }, ctx), 'Stage changed from Angebot to Gewonnen');
    assert.equal(S.wordChange({ prop: 'hubspot_owner_id', from: '111', to: '999' }, ctx), 'Owner changed from Lena Vogt to owner 999');
    assert.equal(S.wordChange({ prop: 'pipeline', from: 'default', to: 'p2' }, ctx), 'Pipeline changed from Vertrieb to p2');
    assert.equal(S.wordChange({ prop: 'closedate', from: '2026-12-01T00:00:00.000Z', to: '' }, ctx), 'Close date changed from 2026-12-01 to (empty)');
    assert.equal(S.wordChange({ prop: 'dealname', from: 'A', to: 'B' }, ctx), 'Name changed from A to B');
    assert.equal(S.wordChange({ prop: 'objektart', from: 'Haus', to: 'x'.repeat(400) }, ctx), `Objektart changed from Haus to ${'x'.repeat(300)} …`);
  });
});

// Part 4 — the user's own example: Jonas Becker is Lena's here, Erika Muster is Mara's; Lena and Tom are ticked.
describe('whose: the CRM\'s own team decides, through the contact\'s assignee here', () => {
  test('the user\'s three rows: Lena\'s HubSpot user makes a deal for Jonas — it comes; someone else does — it comes; anyone makes one for Erika — left alone', async () => {
    const jonas = here('jonas@becker.de', 1), erika = here('erika@muster.de', 3);
    hs.contacts['901'] = { email: 'Jonas@Becker.de' }; hs.contacts['902'] = { email: 'erika@muster.de' };
    deal(1, { dealname: 'Dach', hubspot_owner_id: '111' }, [901]);
    deal(2, { dealname: 'Fassade', hubspot_owner_id: '333' }, [901]);
    deal(3, { dealname: 'Garten', hubspot_owner_id: '111' }, [902]);
    const r = await runOnce(CONN());
    assert.equal(r.looked, 3); assert.equal(r.skipped, 1); assert.equal(r.deals_made + r.deals_linked, 2); assert.equal(r.errors, 0);
    assert.deepEqual(db.t.links.map(l => l.hs_deal_id).sort(), ['1', '2']);
    assert.ok(db.t.deals.every(d => d.contact_id === jonas.id), 'nothing on Erika');
    assert.deepEqual(notesOf(undefined), []); assert.ok(!db.t.activities.some(a => a.contact_id === erika.id));
  });
  test('who owns it in HubSpot does not matter: the search names no owner; a new deal goes to the contact\'s assignee here', async () => {
    here('jonas@becker.de', 2);   // Tom's here
    hs.contacts['901'] = { email: 'jonas@becker.de' };
    deal(1, { dealname: 'Dach', hubspot_owner_id: '111', amount: '50000', dealstage: 'won' }, [901]);   // Lena's in HubSpot
    await runOnce(CONN());
    assert.deepEqual(db.t.deals.map(d => [d.title, d.assigned_to, d.value, d.stage_id, d.origin]), [['Dach', 2, 50000, 32, 'hubspot']]);
    const search = hs.calls.find(c => c.key === 'POST /crm/objects/2026-09/deals/search');
    assert.equal(search.body.filterGroups, undefined, 'no owner, no pipeline: every deal changed since the cursor');
    assert.ok(search.body.properties.includes('pipeline') && search.body.properties.includes('objektart') && !search.body.properties.includes('hs_calc') && !search.body.properties.includes('createdate'));
    for (const c of hs.calls) assert.equal(c.auth, 'Bearer ' + KEY);
  });
  test('a deal in a HubSpot pipeline that is not connected is left alone — the search names no pipeline', async () => {
    here('jonas@becker.de', 1);
    hs.contacts['901'] = { email: 'jonas@becker.de' };
    deal(1, {}, [901]); deal(2, { pipeline: 'svc', dealstage: 'svcopen' }, [901]);
    const r = await runOnce(CONN());
    assert.equal(r.skipped, 1); assert.deepEqual(db.t.links.map(l => l.hs_deal_id), ['1']);
    assert.equal(hs.calls.find(c => c.key.endsWith('/deals/search')).body.filterGroups, undefined);
  });
  test('left alone: a contact who is not here, one who is someone else\'s, one nobody is assigned to, a deal without a contact, a contact without an email — and no contact is ever made', async () => {
    here('mara@kunde.de', 3); here('frei@kunde.de', null); here(null, 1);
    hs.contacts['901'] = { email: 'neu@kunde.de' }; hs.contacts['902'] = { email: 'mara@kunde.de' }; hs.contacts['903'] = { email: 'frei@kunde.de' }; hs.contacts['904'] = { firstname: 'Ohne' };
    deal(1, {}, [901]); deal(2, {}, [902]); deal(3, {}, [903]); deal(4, {}); deal(5, {}, [904]);
    const row = CONN();
    const r = await runOnce(row);
    assert.equal(r.skipped, 5); assert.equal(r.deals_made, 0);
    assert.deepEqual(db.t.deals, []); assert.deepEqual(db.t.links, []); assert.deepEqual(db.t.activities, []);
    assert.equal(db.t.contacts.length, 3, 'no contact made');
    assert.equal(row.deals_cursor, Number(hs.deals[4].properties.hs_lastmodifieddate), 'the cursor goes past them');
    assert.ok(!db.calls.some(c => c.sql.startsWith('INSERT INTO contacts')));
  });
  test('two contacts here with that email: the one that is someone ticked\'s', async () => {
    here('j@b.de', 3); const lenas = here('j@b.de', 1);
    hs.contacts['901'] = { email: 'j@b.de' };
    deal(1, {}, [901]);
    await runOnce(CONN());
    assert.equal(db.t.deals[0].contact_id, lenas.id); assert.equal(db.t.deals[0].assigned_to, 1);
  });
  test('a contact of another workspace with that email is not this one\'s', async () => {
    here('j@b.de', 1, { workspace_id: 8 });
    hs.contacts['901'] = { email: 'j@b.de' };
    deal(1, {}, [901]);
    const r = await runOnce(CONN());
    assert.equal(r.skipped, 1); assert.deepEqual(db.t.deals, []);
  });
  test('no HubSpot pipeline connected (or only to pipelines here that are gone): the run says so — nothing is asked, nothing is written', async () => {
    for (const pipeline_map of [{}, { default: { pipeline_id: 77, create: true } }]) {
      db.calls.length = 0; hs.calls.length = 0;
      const out = await S.run(pool, CONN({ pipeline_map }), KEY, { wait: noWait, log: quiet });
      assert.equal(out.result.error, 'no_pipelines', JSON.stringify(pipeline_map)); assert.deepEqual(hs.calls, []);
      assert.ok(!db.calls.some(c => /^(INSERT|UPDATE)/.test(c.sql)));
    }
  });
  test('nobody ticked — or only people who are not of this workspace\'s team (any more): nothing is asked, nothing is written', async () => {
    for (const member_ids of [[], [5], [99]]) {
      db.calls.length = 0; hs.calls.length = 0;
      const out = await S.run(pool, CONN({ member_ids }), KEY, { wait: noWait, log: quiet });
      assert.equal(out.result.error, 'no_owners', JSON.stringify(member_ids)); assert.deepEqual(hs.calls, []);
      assert.ok(!db.calls.some(c => /^(INSERT|UPDATE)/.test(c.sql)));
    }
  });
  test('only Tom ticked: Lena\'s contacts are left alone', async () => {
    here('lena-kunde@x.de', 1); here('tom-kunde@x.de', 2);
    hs.contacts['901'] = { email: 'lena-kunde@x.de' }; hs.contacts['902'] = { email: 'tom-kunde@x.de' };
    deal(1, {}, [901]); deal(2, {}, [902]);
    const r = await runOnce(CONN({ member_ids: [2] }));
    assert.equal(r.skipped, 1); assert.deepEqual(db.t.links.map(l => l.hs_deal_id), ['2']);
  });
});

describe('a deal that is followed and not here yet', () => {
  test('a new deal goes into the connected pipeline: its HubSpot stage mapped there — that stage; not mapped — that pipeline\'s first stage', async () => {
    here('a@b.de', 1);
    hs.contacts['901'] = { email: 'a@b.de' };
    deal(1, { dealstage: 'won' }, [901]); deal(2, { dealstage: 'nego' }, [901]);
    await runOnce(CONN());
    assert.deepEqual(db.t.deals.map(d => [d.pipeline_id, d.stage_id]), [[3, 32], [3, 31]]);
  });
  test('a stage mapped into ANOTHER pipeline here, one that is gone, or another workspace\'s counts as not mapped: the connected pipeline\'s first stage', async () => {
    here('a@b.de', 1); hs.contacts['901'] = { email: 'a@b.de' };
    deal(1, { dealstage: 'appt' }, [901]); deal(2, { dealstage: 'won' }, [901]); deal(3, { dealstage: 'offer' }, [901]);
    await runOnce(CONN({ stage_map: { appt: 41, won: 999, offer: 90 } }));
    assert.deepEqual(db.t.deals.map(d => [d.pipeline_id, d.stage_id]), [[3, 31], [3, 31], [3, 31]]);
  });
  test('a connected pipeline here that was deleted counts as not connected; a connected pipeline without a stage cannot take a new deal', async () => {
    here('a@b.de', 1); hs.contacts['901'] = { email: 'a@b.de' };
    deal(1, {}, [901]); deal(2, { pipeline: 'p2', dealstage: 'p2new' }, [901]);
    db.t.pipelines.push({ id: 5, workspace_id: 7, position: 2 });   // a pipeline with no stage
    const r = await runOnce(CONN({ pipeline_map: { default: { pipeline_id: 77, create: true }, p2: { pipeline_id: 5, create: true } } }));
    assert.equal(r.skipped, 1, 'Sales: its pipeline here is gone'); assert.equal(r.errors, 1, 'Partner: no stage to put a new deal in');
    assert.deepEqual(r.failed, [{ deal: '2', error: 'no_stage' }]); assert.deepEqual(db.t.deals, []);
  });
  test('no name, no amount: a title of its own, no value; written down on the deal; the lead webhook\'s lock for the email; told to nobody', async () => {
    const c = here('a@b.de', 1); hs.contacts['901'] = { email: 'A@b.de ' };
    deal(1, { dealname: '', amount: '' }, [901]);
    await runOnce(CONN());
    assert.deepEqual([db.t.deals[0].title, db.t.deals[0].value, db.t.deals[0].contact_id], ['HubSpot deal 1', null, c.id]);
    assert.deepEqual(db.t.links.map(l => [l.connection_id, l.deal_id, l.hs_deal_id, l.made]), [[1, 500, '1', true]]);
    assert.deepEqual(db.t.links[0].seen, { dealname: '', amount: '', dealstage: 'appt', pipeline: 'default', hubspot_owner_id: '111', closedate: '', objektart: '' }, 'its HubSpot pipeline among what is seen');
    assert.deepEqual(notesOf(500), ['HubSpot · Sales DE: Deal taken over from HubSpot']);
    assert.deepEqual(db.locks, [[7, 'a@b.de']]);
    assert.deepEqual(told, []);
  });
  test('the contact\'s only deal in the connected pipeline: linked, whatever its title — neither the contact nor the deal is changed', async () => {
    const c = here('JONAS@becker.de', 1, { phone: 'alt' });
    db.t.deals.push({ id: 70, workspace_id: 7, contact_id: c.id, pipeline_id: 3, stage_id: 31, title: 'Irgendwas', value: 1, assigned_to: 2 });
    hs.contacts['901'] = { email: 'jonas@becker.de', firstname: 'Jonas', lastname: 'Neu', phone: 'neu' };
    deal(1, { dealname: 'Dachsanierung', amount: '50000', dealstage: 'won' }, [901]);
    const r = await runOnce(CONN());
    assert.equal(r.deals_linked, 1); assert.equal(r.deals_made, 0);
    assert.deepEqual(db.t.contacts[0], { id: c.id, workspace_id: 7, name: 'JONAS@becker.de', email: 'JONAS@becker.de', contact_type: 'contact', assigned_to: 1, phone: 'alt' });
    assert.deepEqual(db.t.deals, [{ id: 70, workspace_id: 7, contact_id: c.id, pipeline_id: 3, stage_id: 31, title: 'Irgendwas', value: 1, assigned_to: 2 }], 'linking changes nothing of the deal');
    assert.deepEqual(notesOf(70), ['HubSpot · Sales DE: Linked to the HubSpot deal &quot;Dachsanierung&quot;']);
  });
  test('several deals in the connected pipeline: the one with the same title is linked; no title like it: a new deal — not one of them', async () => {
    const c = here('j@b.de', 1);
    db.t.deals.push({ id: 70, workspace_id: 7, contact_id: c.id, pipeline_id: 3, title: 'Dach', stage_id: 31 }, { id: 71, workspace_id: 7, contact_id: c.id, pipeline_id: 3, title: 'Fassade', stage_id: 31 }, { id: 72, workspace_id: 7, contact_id: c.id, pipeline_id: 3, title: 'Keller', stage_id: 31 });
    hs.contacts['901'] = { email: 'j@b.de' };
    deal(1, { dealname: 'fassade' }, [901]); deal(2, { dealname: 'Garten' }, [901]);
    await runOnce(CONN());
    assert.deepEqual(db.t.links.map(l => [l.hs_deal_id, l.deal_id, l.made]), [['1', 71, false], ['2', 500, true]]);
  });
  test('…and when one free deal is left after others were linked, it is the contact\'s only one: linked, whatever its title (the rule the user chose: one open deal per contact per pipeline)', async () => {
    const c = here('j@b.de', 1);
    db.t.deals.push({ id: 70, workspace_id: 7, contact_id: c.id, pipeline_id: 3, title: 'Dach', stage_id: 31 }, { id: 71, workspace_id: 7, contact_id: c.id, pipeline_id: 3, title: 'Fassade', stage_id: 31 });
    hs.contacts['901'] = { email: 'j@b.de' };
    deal(1, { dealname: 'fassade' }, [901]); deal(2, { dealname: 'Garten' }, [901]);
    await runOnce(CONN());
    assert.deepEqual(db.t.links.map(l => [l.hs_deal_id, l.deal_id, l.made]), [['1', 71, false], ['2', 70, false]]);
  });
  test('two HubSpot deals of one contact with no deal here: the second is new, not linked to the first', async () => {
    here('j@b.de', 1); hs.contacts['901'] = { email: 'j@b.de' };
    deal(1, { dealname: 'A' }, [901]); deal(2, { dealname: 'B' }, [901]);
    const r = await runOnce(CONN());
    assert.equal(r.deals_made, 2); assert.equal(db.t.contacts.length, 1);
  });
  test('a deal here that ANY HubSpot deal is linked to — of this account or of another — is no candidate', async () => {
    const c = here('j@b.de', 1);
    db.t.deals.push({ id: 70, workspace_id: 7, contact_id: c.id, pipeline_id: 3, title: 'Dach', stage_id: 31 });
    db.t.links.push({ id: 900, workspace_id: 7, connection_id: 2, deal_id: 70, hs_deal_id: 'other', made: true, seen: {} });
    hs.contacts['901'] = { email: 'j@b.de' };
    deal(1, { dealname: 'Dach' }, [901]);
    await runOnce(CONN());
    assert.deepEqual(db.t.links.filter(l => l.connection_id === 1).map(l => [l.hs_deal_id, l.deal_id, l.made]), [['1', 500, true]]);
  });
});

// Part 5 — the user's example: HubSpot "Sales" is connected to "Vertrieb" (pipeline 3 here); Jonas has
// "Dachsanierung" in Vertrieb.
describe('matching by the connected pipeline and the contact', () => {
  function jonas(pipeline_id = 3) {
    const c = here('jonas@becker.de', 1);
    db.t.deals.push({ id: 70, workspace_id: 7, contact_id: c.id, pipeline_id, stage_id: pipeline_id === 3 ? 31 : 41, title: 'Dachsanierung', assigned_to: 1 });
    hs.contacts['901'] = { email: 'jonas@becker.de' };
    return c;
  }
  test('"Dach Becker" in Sales: linked to "Dachsanierung" (another title does not matter); then "Fassade" in Sales: "Dachsanierung" is taken — a new deal in Vertrieb', async () => {
    const c = jonas();
    const row = CONN();
    deal(1, { dealname: 'Dach Becker' }, [901]);
    assert.equal((await runOnce(row)).deals_linked, 1);
    deal(2, { dealname: 'Fassade' }, [901]);
    const r = await runOnce(row);
    assert.equal(r.deals_made, 1);
    assert.deepEqual(db.t.links.map(l => [l.hs_deal_id, l.deal_id, l.made]), [['1', 70, false], ['2', 500, true]]);
    assert.deepEqual(db.t.deals.map(d => [d.id, d.title, d.pipeline_id, d.contact_id]), [[70, 'Dachsanierung', 3, c.id], [500, 'Fassade', 3, c.id]]);
  });
  test('a deal for Jonas in HubSpot "Service" (not connected): left alone', async () => {
    jonas();
    deal(1, { pipeline: 'svc', dealstage: 'svcopen' }, [901]);
    const r = await runOnce(CONN());
    assert.equal(r.skipped, 1); assert.deepEqual(db.t.links, []); assert.deepEqual(notesOf(70), []);
  });
  test('Jonas\'s only deal here is in another pipeline: not a candidate — a new deal in Vertrieb', async () => {
    jonas(4);
    deal(1, { dealname: 'Dach' }, [901]);
    const r = await runOnce(CONN());
    assert.equal(r.deals_made, 1); assert.deepEqual(db.t.deals.map(d => [d.id, d.pipeline_id]), [[70, 4], [500, 3]]);
  });
  test('two HubSpot pipelines connected to two pipelines here: each deal is matched within its own', async () => {
    const c = jonas();
    db.t.deals.push({ id: 71, workspace_id: 7, contact_id: c.id, pipeline_id: 4, stage_id: 41, title: 'Partnerauftrag', assigned_to: 1 });
    deal(1, { dealname: 'X' }, [901]); deal(2, { pipeline: 'p2', dealstage: 'p2new', dealname: 'Y' }, [901]);
    await runOnce(CONN({ pipeline_map: { ...SALES, p2: { pipeline_id: 4, create: true } } }));
    assert.deepEqual(db.t.links.map(l => [l.hs_deal_id, l.deal_id]), [['1', 70], ['2', 71]]);
  });
  test('the switch OFF and none found: nothing written, counted as no_deal — linked on its next change after a deal is made here by hand', async () => {
    const c = here('erika@muster.de', 1); hs.contacts['902'] = { email: 'erika@muster.de' }; hs.contacts['903'] = { email: 'fremd@kunde.de' };
    const d = deal(1, { dealname: 'Anbau' }, [902]);
    const later = deal(2, {}, [903]);   // a deal changed after it (left alone): the cursor stands there, past Erika's
    const row = CONN({ pipeline_map: { default: { pipeline_id: 3, create: false } } });
    const r = await runOnce(row);
    assert.equal(r.no_deal, 1); assert.equal(r.deals_made, 0); assert.equal(r.skipped, 1);
    assert.deepEqual(db.t.deals, []); assert.deepEqual(db.t.links, []); assert.deepEqual(db.t.activities, []);
    assert.equal(row.deals_cursor, Number(later.properties.hs_lastmodifieddate), 'the cursor goes past it');
    db.t.deals.push({ id: 80, workspace_id: 7, contact_id: c.id, pipeline_id: 3, stage_id: 31, title: 'Anbau Muster', assigned_to: 1 });
    assert.equal((await runOnce(row)).deals_linked, 0, 'not before its next change in HubSpot');
    touch(d, { amount: '1' });
    assert.equal((await runOnce(row)).deals_linked, 1);
    assert.deepEqual(db.t.links.map(l => [l.deal_id, l.made]), [[80, false]]);
  });
  test('the switch OFF: a deal that is found is still linked', async () => {
    jonas();
    deal(1, { dealname: 'Dach' }, [901]);
    const r = await runOnce(CONN({ pipeline_map: { default: { pipeline_id: 3, create: false } } }));
    assert.equal(r.deals_linked, 1); assert.equal(r.no_deal, 0);
  });
  test('the first-import rule of Part 4 is gone: a HubSpot deal made long after the first run is linked to the only deal all the same', async () => {
    jonas();
    deal(1, { dealname: 'Fassade', createdate: '2027-01-01T00:00:00.000Z' }, [901]);
    assert.equal((await runOnce(CONN({ first_run_at: '2026-12-01T10:00:00.000Z' }))).deals_linked, 1);
  });
  test('the preview applies the same rules', async () => {
    jonas();
    here('erika@muster.de', 1); hs.contacts['902'] = { email: 'erika@muster.de' };
    deal(1, { dealname: 'Dach' }, [901]); deal(2, { dealname: 'Fassade' }, [901]); deal(3, { pipeline: 'svc' }, [901]); deal(4, {}, [902]);
    assert.deepEqual(await S.preview(pool, CONN(), KEY, { wait: noWait }), { deals: 3, deals_linked: 1, deals_new: 2, no_deal: 0, skipped: 1, unmapped_stages: [], capped: false });
    assert.deepEqual(await S.preview(pool, CONN({ pipeline_map: { default: { pipeline_id: 3, create: false } } }), KEY, { wait: noWait }), { deals: 1, deals_linked: 1, deals_new: 0, no_deal: 2, skipped: 1, unmapped_stages: [], capped: false });
  });
});

describe('a deal that is linked', () => {
  async function linked(more = {}) {
    const c = here('j@b.de', 1);
    hs.contacts['901'] = { email: 'j@b.de' };
    const d = deal(1, { dealname: 'Dach', amount: '50000', dealstage: 'appt' }, [901]);
    const row = CONN(more);
    await runOnce(row);
    db.t.activities.length = 0; told.length = 0; db.t.events.length = 0;
    return { d, row, here: db.t.deals[0], contact: c };
  }
  test('seen again, unchanged: nothing is written', async () => {
    const { row } = await linked();
    const before = db.calls.length;
    const r = await runOnce(row);
    assert.equal(r.changes, 0); assert.equal(r.looked, 1, 'the last deal is looked at again (the cursor is ≥)');
    assert.deepEqual(db.t.activities, []);
    assert.ok(!db.calls.slice(before).some(c => /^(INSERT|UPDATE deals)/.test(c.sql)), 'no row made, no deal changed');
  });
  test('its HubSpot stage moved to a mapped stage: the deal here moves there, a note says so, the Engine hears of it — and an event for the workflows', async () => {
    const { d, row, here: h, contact } = await linked();
    touch(d, { dealstage: 'won' });
    const r = await runOnce(row);
    assert.equal(r.deals_moved, 1); assert.equal(r.changes, 1);
    assert.deepEqual([h.stage_id, h.pipeline_id], [32, 3]);
    assert.deepEqual(notesOf(h.id), ['HubSpot · Sales DE: Stage changed from Termin to Gewonnen — moved to &quot;Gewonnen&quot;']);
    assert.deepEqual(told, [{ workspaceId: 7, dealId: h.id, contactId: contact.id, title: 'Dach', stageId: 32 }]);
    assert.deepEqual(db.t.events, [{ workspace_id: 7, connection_id: 1, deal_id: h.id, kind: 'stage', hs_pipeline: 'default' }]);
  });
  test('moved by HubSpot into ANOTHER connected pipeline: moved here into the pipeline that one is connected to, with the note and the event', async () => {
    const { d, row, here: h } = await linked({ pipeline_map: { ...SALES, p2: { pipeline_id: 4, create: true } }, stage_map: { appt: 31, won: 32, p2new: 41 } });
    touch(d, { pipeline: 'p2', dealstage: 'p2new' });
    const r = await runOnce(row);
    assert.equal(r.deals_moved, 1);
    assert.deepEqual([h.stage_id, h.pipeline_id], [41, 4]);
    assert.deepEqual(notesOf(h.id).sort(), ['HubSpot · Sales DE: Pipeline changed from Sales to Partner', 'HubSpot · Sales DE: Stage changed from Termin to Neu — moved to &quot;Anfrage&quot;']);
    assert.deepEqual(db.t.events.map(e => [e.kind, e.hs_pipeline]), [['stage', 'p2']]);
  });
  test('moved by HubSpot into a pipeline that is not connected: only the notes — the deal stays; still an event', async () => {
    const { d, row, here: h } = await linked({ stage_map: { appt: 31, won: 32, svcopen: 41 } });
    touch(d, { pipeline: 'svc', dealstage: 'svcopen' });
    const r = await runOnce(row);
    assert.equal(r.deals_moved, 0); assert.deepEqual([h.stage_id, h.pipeline_id], [31, 3]);
    assert.ok(notesOf(h.id).includes('HubSpot · Sales DE: Stage changed from Termin to Offen (no stage here is set for it)'));
    assert.deepEqual(db.t.events.map(e => [e.kind, e.hs_pipeline]), [['stage', 'svc']]);
  });
  test('a stage mapped to a stage of ANOTHER pipeline here than the connected one: only the note', async () => {
    const { d, row, here: h } = await linked({ stage_map: { appt: 31, won: 41 } });
    touch(d, { dealstage: 'won' });
    await runOnce(row);
    assert.equal(h.stage_id, 31); assert.deepEqual(notesOf(h.id), ['HubSpot · Sales DE: Stage changed from Termin to Gewonnen (no stage here is set for it)']);
  });
  test('moved to an unmapped stage: only the note; the deal stays; the event all the same', async () => {
    const { d, row, here: h } = await linked();
    touch(d, { dealstage: 'nego' });
    const r = await runOnce(row);
    assert.equal(r.deals_moved, 0); assert.equal(h.stage_id, 31);
    assert.deepEqual(notesOf(h.id), ['HubSpot · Sales DE: Stage changed from Termin to Verhandlung (no stage here is set for it)']);
    assert.deepEqual(told, []);
    assert.equal(db.t.events.length, 1);
  });
  test('other changes are no event; a deal that is not followed gets none', async () => {
    const { d, row, here: h, contact } = await linked();
    touch(d, { amount: '62000', dealname: 'X' });
    await runOnce(row);
    assert.deepEqual(db.t.events, []);
    h.assigned_to = 3; contact.assigned_to = 3;
    touch(d, { dealstage: 'won' });
    await runOnce(row);
    assert.deepEqual(db.t.events, []);
  });
  test('a stage change whose note fails leaves no event either (one transaction)', async () => {
    const { d, row } = await linked();
    db.failOn = t => t.startsWith('INSERT INTO hubspot_events');
    touch(d, { dealstage: 'won' });
    const r = await runOnce(row);
    assert.equal(r.errors, 1); assert.deepEqual(db.t.events, []); assert.deepEqual(db.t.activities, []);
    assert.equal(db.t.deals[0].stage_id, 31, 'the move is taken back too');
  });
  test('moved to a stage mapped to the one the deal is in already: said, nothing moves, nobody is told', async () => {
    const { d, row, here: h } = await linked();
    h.stage_id = 32;
    touch(d, { dealstage: 'won' });
    await runOnce(row);
    assert.deepEqual(notesOf(h.id), ['HubSpot · Sales DE: Stage changed from Termin to Gewonnen — already in &quot;Gewonnen&quot;']);
    assert.deepEqual(told, []);
  });
  test('the amount, the name, the HubSpot owner changed: a note each — the deal\'s value, title and assignee here stay', async () => {
    const { d, row, here: h } = await linked();
    touch(d, { amount: '62000', dealname: 'Dach & Fassade', hubspot_owner_id: '333' });
    const r = await runOnce(row);
    assert.equal(r.changes, 3);
    assert.deepEqual(notesOf(h.id).sort(), ['HubSpot · Sales DE: Amount changed from 50000 to 62000', 'HubSpot · Sales DE: Name changed from Dach to Dach &amp; Fassade', 'HubSpot · Sales DE: Owner changed from Lena Vogt to Fremd']);
    assert.deepEqual([h.value, h.title, h.assigned_to], [50000, 'Dach', 1]);
  });
  test('handed here to someone not ticked, deal and contact: no longer updated; handed back: what it missed is said', async () => {
    const { d, row, here: h, contact } = await linked();
    h.assigned_to = 3; contact.assigned_to = 3;
    touch(d, { amount: '62000' });
    const r = await runOnce(row);
    assert.equal(r.skipped, 1); assert.equal(r.changes, 0); assert.deepEqual(db.t.activities, []);
    assert.equal(db.t.links[0].seen.amount, '50000', 'what it missed is not taken as seen');
    contact.assigned_to = 1;
    touch(d, { dealname: 'Dach 2' });
    const back = await runOnce(row);
    assert.equal(back.changes, 2);
    assert.deepEqual(notesOf(h.id).sort(), ['HubSpot · Sales DE: Amount changed from 50000 to 62000', 'HubSpot · Sales DE: Name changed from Dach to Dach 2']);
  });
  test('still followed when only one of the two is someone ticked\'s: the deal here, or its contact here', async () => {
    const { d, row, here: h, contact } = await linked();
    contact.assigned_to = 3;                          // the contact handed to Mara, the deal still Lena's
    touch(d, { amount: '1' });
    assert.equal((await runOnce(row)).changes, 1);
    h.assigned_to = 3; contact.assigned_to = 1;       // the other way round
    touch(d, { amount: '2' });
    assert.equal((await runOnce(row)).changes, 1);
  });
  test('the account\'s own properties could not be read once: no "changed from (empty)" when they can again', async () => {
    hs.refuse['GET /crm/properties/2026-09/deals'] = 403;
    here('j@b.de', 1); hs.contacts['901'] = { email: 'j@b.de' };
    const d = deal(1, { objektart: 'Haus' }, [901]);
    const row = CONN();
    const first = await runOnce(row);
    assert.deepEqual(first.unavailable, ['properties']);
    assert.equal(Object.hasOwn(db.t.links[0].seen, 'objektart'), false);
    delete hs.refuse['GET /crm/properties/2026-09/deals'];
    db.t.activities.length = 0;
    touch(d, {});
    await runOnce(row);
    assert.deepEqual(db.t.activities, [], 'read for the first time: remembered, no note');
    touch(d, { objektart: 'Wohnung' });
    await runOnce(row);
    assert.deepEqual(notesOf(db.t.deals[0].id), ['HubSpot · Sales DE: Objektart changed from Haus to Wohnung']);
    hs.refuse['GET /crm/properties/2026-09/deals'] = 403;
    touch(d, { amount: '1' });
    await runOnce(row);
    assert.equal(db.t.links[0].seen.objektart, 'Wohnung', 'what could not be read this time is kept as it was');
  });
  test('a linked deal stays followed whatever its pipeline: one connected no more still gets its notes', async () => {
    const { d, row, here: h } = await linked();
    row.pipeline_map = { p2: { pipeline_id: 4, create: true } };   // Sales no longer connected
    touch(d, { amount: '1' });
    assert.equal((await runOnce(row)).changes, 1);
    assert.deepEqual(notesOf(h.id), ['HubSpot · Sales DE: Amount changed from 50000 to 1']);
  });
  test('the deal here was deleted: its link went with it — the next change in HubSpot brings it again', async () => {
    const { d, row } = await linked();
    db.t.deals = []; db.t.links = [];   // ON DELETE CASCADE
    touch(d, { amount: '1' });
    assert.equal((await runOnce(row)).deals_made, 1);
  });
});

describe('notes from HubSpot', () => {
  async function linked() {
    const c = here('j@b.de', 1);
    hs.contacts['901'] = { email: 'j@b.de' };
    deal(1, { dealname: 'Dach' }, [901]);
    const row = CONN();
    await runOnce(row);
    db.t.activities.length = 0; db.t.events.length = 0;
    return { row, here: db.t.deals[0], contact: c };
  }
  test('a note on a linked deal becomes a note here, once: as text, by its author, at its time', async () => {
    const { row, here: h, contact } = await linked();
    note(71, '<p>Rückruf &amp; Angebot</p><script>alert(1)</script><img src=x onerror="alert(2)">morgen', [1]);
    const r = await runOnce(row);
    assert.equal(r.notes, 1);
    assert.deepEqual(db.t.activities.map(a => [a.deal_id, a.contact_id, a.content, a.at]), [[h.id, contact.id, 'HubSpot · Sales DE: Note by Lena Vogt — Rückruf &amp; Angebot<br>morgen', '2026-11-03T09:30:00.000Z']]);
    assert.doesNotMatch(db.t.activities[0].content, /<(script|img)/i);
    assert.deepEqual(db.t.hsnotes.map(n => [n.connection_id, n.hs_note_id, n.activity_id]), [[1, '71', db.t.activities[0].id]]);
    assert.deepEqual(db.t.events, [{ workspace_id: 7, connection_id: 1, deal_id: h.id, kind: 'note', hs_pipeline: 'default' }], 'an event for the workflows, with the deal\'s HubSpot pipeline as last seen');
    assert.equal((await runOnce(row)).notes, 0); assert.equal(db.t.activities.length, 1); assert.equal(db.t.events.length, 1);
  });
  test('an "updated" note is an event too; a note that writes nothing is none; a note whose event fails is not written', async () => {
    const { row } = await linked();
    const n = note(71, 'Rückruf', [1]);
    await runOnce(row);
    n.properties.hs_note_body = 'Rückruf morgen'; n.properties.hs_lastmodifieddate = String(Number(n.properties.hs_lastmodifieddate) + 60000);
    await runOnce(row);
    assert.deepEqual(db.t.events.map(e => e.kind), ['note', 'note']);
    n.properties.hs_lastmodifieddate = String(Number(n.properties.hs_lastmodifieddate) + 60000);
    await runOnce(row);
    assert.equal(db.t.events.length, 2, 'the same text again: no event');
    db.failOn = t => t.startsWith('INSERT INTO hubspot_events');
    note(72, 'Neu', [1], { hs_lastmodifieddate: String(Number(n.properties.hs_lastmodifieddate) + 60000) });
    const r = await runOnce(row);
    assert.equal(r.errors, 1); assert.equal(db.t.activities.filter(a => /Neu/.test(a.content)).length, 0); assert.ok(!db.t.hsnotes.some(x => x.hs_note_id === '72'));
  });
  test('a note on a deal that is not mirrored here is left alone; an empty one is remembered, not written', async () => {
    const { row } = await linked();
    note(72, 'woanders', [999]); note(73, '<p> </p>', [1]); note(74, 'ohne Autor', [1], { hubspot_owner_id: '' });
    const r = await runOnce(row);
    assert.equal(r.notes, 1);
    assert.deepEqual(db.t.activities.map(a => a.content), ['HubSpot · Sales DE: Note — ohne Autor']);
    assert.deepEqual(db.t.hsnotes.map(n => n.hs_note_id).sort(), ['73', '74']);
    assert.ok(row.notes_cursor >= Number(hs.notes[2].properties.hs_lastmodifieddate), 'the cursor goes past all three');
  });
  test('a note on a linked deal that is no longer followed (deal and contact handed to someone not ticked): left alone', async () => {
    const { row, here: h, contact } = await linked();
    h.assigned_to = 3; contact.assigned_to = 3;
    note(71, 'Rückruf', [1]);
    const r = await runOnce(row);
    assert.equal(r.notes, 0); assert.deepEqual(db.t.activities, []); assert.deepEqual(db.t.hsnotes, []);
  });
  // HUBSPOT_CHANGES Part 3: an edit over there is one more note here, "updated", at the time of the edit
  test('a note edited in HubSpot afterwards: one more note here, "updated", with the text as it is now, at the time of the edit — the first stays', async () => {
    const { row, here: h, contact } = await linked();
    note(71, '<p>Rückruf morgen</p>', [1]);
    await runOnce(row);
    const first = db.t.activities[0].content;
    const n = hs.notes[0];
    n.properties.hs_note_body = '<p>Rückruf <b>übermorgen</b> &amp; Angebot</p>';
    n.properties.hs_lastmodifieddate = String(Date.parse('2026-11-05T14:00:00.000Z'));
    const r = await runOnce(row);
    assert.equal(r.notes, 1);
    assert.deepEqual(db.t.activities.map(a => [a.deal_id, a.contact_id, a.content, a.at]), [
      [h.id, contact.id, first, '2026-11-03T09:30:00.000Z'],
      [h.id, contact.id, 'HubSpot · Sales DE: Note by Lena Vogt updated — Rückruf übermorgen &amp; Angebot', '2026-11-05T14:00:00.000Z']]);
    assert.equal(db.t.hsnotes[0].activity_id, db.t.activities[1].id, 'it remembers the latest note it became');
    assert.equal(db.t.hsnotes[0].body_hash, S.hashOf('Rückruf übermorgen & Angebot'));
    n.properties.hs_lastmodifieddate = String(Date.parse('2026-11-05T15:00:00.000Z'));
    assert.equal((await runOnce(row)).notes, 0, 'seen again with the same text: nothing');
    n.properties.hs_note_body = '<p>Rückruf übermorgen &amp; Angebot, 10 Uhr</p>';
    n.properties.hs_lastmodifieddate = String(Date.parse('2026-11-06T08:00:00.000Z'));
    assert.equal((await runOnce(row)).notes, 1, 'a second edit: a second update');
    assert.equal(db.t.activities.length, 3);
  });
  test('what does not change the text writes nothing: the same text in other markup, a note hung on another deal as well', async () => {
    const { row } = await linked();
    note(71, '<p>Rückruf morgen</p>', [1]);
    await runOnce(row);
    const n = hs.notes[0];
    n.properties.hs_note_body = '<div>Rückruf  morgen</div>';
    n.deals.push('999');
    n.properties.hs_lastmodifieddate = String(Number(n.properties.hs_lastmodifieddate) + 60000);
    assert.equal((await runOnce(row)).notes, 0);
    assert.equal(db.t.activities.length, 1);
  });
  test('emptied over there: nothing written; written again with text: an update', async () => {
    const { row } = await linked();
    note(71, 'Rückruf', [1]);
    await runOnce(row);
    const n = hs.notes[0], at = () => { n.properties.hs_lastmodifieddate = String(Number(n.properties.hs_lastmodifieddate) + 60000); };
    n.properties.hs_note_body = '<p> </p>'; at();
    assert.equal((await runOnce(row)).notes, 0); assert.equal(db.t.activities.length, 1);
    assert.equal(db.t.hsnotes[0].body_hash, S.hashOf('Rückruf'), 'what was written stays what an edit is compared with');
    n.properties.hs_note_body = 'Rückruf'; at();
    assert.equal((await runOnce(row)).notes, 0, 'the old text back: nothing new');
    n.properties.hs_note_body = 'Doch kein Rückruf'; at();
    assert.equal((await runOnce(row)).notes, 1);
    assert.equal(db.t.activities[1].content, 'HubSpot · Sales DE: Note by Lena Vogt updated — Doch kein Rückruf');
  });
  test('a note that was empty when first seen and gets text later: its first writing, not an "update"', async () => {
    const { row } = await linked();
    note(73, '<p></p>', [1]);
    await runOnce(row);
    assert.equal(db.t.activities.length, 0);
    const n = hs.notes[0];
    n.properties.hs_note_body = 'Jetzt mit Text';
    n.properties.hs_lastmodifieddate = String(Number(n.properties.hs_lastmodifieddate) + 60000);
    assert.equal((await runOnce(row)).notes, 1);
    assert.deepEqual(db.t.activities.map(a => [a.content, a.at]), [['HubSpot · Sales DE: Note by Lena Vogt — Jetzt mit Text', '2026-11-03T09:30:00.000Z']]);
  });
  test('a note remembered before its text was (no hash): its next sighting only takes the hash; an edit after that is an update', async () => {
    const { row } = await linked();
    note(71, 'Alt', [1]);
    await runOnce(row);
    db.t.hsnotes[0].body_hash = null;
    const n = hs.notes[0], at = () => { n.properties.hs_lastmodifieddate = String(Number(n.properties.hs_lastmodifieddate) + 60000); };
    n.properties.hs_note_body = 'Neu'; at();
    assert.equal((await runOnce(row)).notes, 0, 'it cannot tell what was written: nothing');
    assert.equal(db.t.hsnotes[0].body_hash, S.hashOf('Neu'));
    n.properties.hs_note_body = 'Neuer'; at();
    assert.equal((await runOnce(row)).notes, 1);
    assert.match(db.t.activities.at(-1).content, /Note by Lena Vogt updated — Neuer$/);
  });
  test('notes the key may not read (or not as the reference\'s pattern says): said, the deals go on', async () => {
    hs.refuse['POST /crm/objects/2026-09/notes/search'] = 403;
    here('j@b.de', 1); hs.contacts['901'] = { email: 'j@b.de' };
    deal(1, {}, [901]);
    const row = CONN();
    const r = await runOnce(row);
    assert.equal(r.deals_made, 1); assert.deepEqual(r.unavailable, ['notes']); assert.equal(r.error, undefined);
    assert.equal(row.notes_cursor, null);
    hs.refuse = { 'POST /crm/associations/2026-09/notes/deals/batch/read': 404 };
    note(71, 'x', [1]);
    assert.deepEqual((await runOnce(row)).unavailable, ['notes']);
  });
});

describe('how far: cursors, caps, failures', () => {
  test('the first run of many deals looks at DEAL_CAP, says there is more, reads no notes yet; the next goes on from there', async () => {
    here('j@b.de', 1); hs.contacts['901'] = { email: 'j@b.de' };
    for (let i = 1; i <= 520; i++) deal(i, { dealname: 'D' + i }, [901]);
    note(1, 'x', [1]);
    const row = CONN();
    const first = await runOnce(row);
    assert.equal(first.looked, S.DEAL_CAP); assert.equal(first.more, true); assert.equal(first.deals_made, 500);
    assert.ok(!hs.calls.some(c => c.key.includes('notes')), 'no notes before the deals are caught up');
    assert.equal(row.deals_cursor, Number(hs.deals[499].properties.hs_lastmodifieddate));
    assert.ok(hs.calls.filter(c => c.key.endsWith('/deals/search')).every(c => c.body.limit <= 200), 'pages of at most 200');
    const second = await runOnce(row);
    assert.equal(second.deals_made, 20); assert.equal(second.more, false); assert.equal(second.notes, 1);
    assert.equal(db.t.links.length, 520);
  });
  test('a deal that fails leaves nothing of itself; the cursor stays at it; the next run takes it', async () => {
    here('a@b.de', 1); here('c@d.de', 2);
    hs.contacts['901'] = { email: 'a@b.de' }; hs.contacts['902'] = { email: 'c@d.de' };
    deal(1, { dealname: 'gut' }, [901]); deal(2, { dealname: 'kaputt' }, [902]); deal(3, { dealname: 'auch gut' }, [901]);
    db.failOn = (t, p) => t.startsWith('INSERT INTO hubspot_deals') && p[3] === '2';
    const row = CONN();
    const r = await runOnce(row);
    assert.equal(r.errors, 1); assert.equal(r.deals_made, 2);
    assert.deepEqual(r.failed, [{ deal: '2', error: 'XX000' }]);
    assert.deepEqual(db.t.deals.map(d => d.title), ['gut', 'auch gut'], 'no deal of the failed one');
    assert.deepEqual(db.t.activities.map(a => a.deal_id), db.t.deals.map(d => d.id), 'nor its note');
    assert.equal(row.deals_cursor, Number(hs.deals[1].properties.hs_lastmodifieddate));
    db.failOn = null;
    const again = await runOnce(row);
    assert.equal(again.deals_made, 1); assert.equal(again.errors, 0);
    assert.deepEqual(db.t.deals.map(d => d.title).sort(), ['auch gut', 'gut', 'kaputt']);
  });
  test('HubSpot ends the run: said with the route\'s code; what was handled before stays and the cursor keeps it', async () => {
    for (const [status, code] of [[429, 'limit'], [401, 'rejected'], [500, 'hubspot_error']]) {
      freshHubspot(); freshDb(); pool = makePool();
      hs.refuse['POST /crm/objects/2026-09/deals/search'] = status;
      const out = await S.run(pool, CONN({ deals_cursor: 5 }), KEY, { wait: noWait, log: quiet });
      assert.equal(out.result.error, code, code); assert.equal(out.deals_cursor, 5);
    }
    freshHubspot(); freshDb(); pool = makePool();
    globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
    assert.equal((await S.run(pool, CONN(), KEY, { wait: noWait, log: quiet })).result.error, 'unreachable');
  });
  test('searches are paced: at least a quarter second apart', async () => {
    for (let i = 1; i <= 450; i++) deal(i, {});
    const waits = [];
    await S.run(pool, CONN(), KEY, { wait: async ms => { waits.push(ms); }, log: quiet });
    assert.equal(hs.calls.filter(c => c.key.endsWith('/search')).length, 4);
    assert.ok(waits.length >= 1 && waits.every(ms => ms > 0 && ms <= 250), JSON.stringify(waits));
  });
});

describe('the preview: what an import would do, nothing written', () => {
  test('counts the deals that would be linked or made, what would find none, what is left alone, and the stages without a stage here', async () => {
    const j = here('j@b.de', 1); here('mara@b.de', 3);
    db.t.deals.push({ id: 70, workspace_id: 7, contact_id: j.id, pipeline_id: 3, title: 'Dach', stage_id: 31 }, { id: 71, workspace_id: 7, contact_id: j.id, pipeline_id: 3, title: 'Fassade', stage_id: 31 });
    hs.contacts['901'] = { email: 'J@b.de' }; hs.contacts['902'] = { email: 'mara@b.de' }; hs.contacts['903'] = { email: 'neu@b.de' };
    deal(1, { dealname: 'Dach', dealstage: 'nego' }, [901]); deal(2, { dealname: 'Garten', dealstage: 'nego' }, [901]); deal(3, { dealstage: 'offer' }, [901]);
    deal(4, {}, [902]); deal(5, {}, [903]); deal(6, { dealstage: 'nego' }); deal(7, { pipeline: 'svc' }, [901]);
    const p = await S.preview(pool, CONN(), KEY, { wait: noWait });
    // 1 "Dach" → 70 by its title; 2 "Garten" → 71, the only one left free; 3 → new (its stage, offer, is set for no stage
    // here); 4 Mara's, 5 nobody's here, 6 no contact, 7 Service (not connected): left alone
    assert.deepEqual(p, { deals: 3, deals_linked: 2, deals_new: 1, no_deal: 0, skipped: 4,
      unmapped_stages: [{ id: 'offer', label: 'Angebot', count: 1 }], capped: false });
    assert.ok(!db.calls.some(c => /^(INSERT|UPDATE|DELETE|BEGIN)/.test(c.sql)), 'nothing written');
  });
  test('linked already: linked when followed, left alone when not; at most PREVIEW_CAP are looked at', async () => {
    const j = here('j@b.de', 1); hs.contacts['901'] = { email: 'j@b.de' };
    for (let i = 1; i <= 510; i++) deal(i, {}, [901]);
    db.t.deals.push({ id: 1, workspace_id: 7, contact_id: j.id, pipeline_id: 3, title: 'x', assigned_to: 1 }, { id: 2, workspace_id: 7, contact_id: 99, pipeline_id: 3, title: 'y', assigned_to: 3 });
    db.t.links.push({ id: 1, workspace_id: 7, connection_id: 1, deal_id: 1, hs_deal_id: '7', made: true, seen: {} });
    const p = await S.preview(pool, CONN(), KEY, { wait: noWait });
    assert.equal(p.capped, true); assert.equal(p.deals + p.skipped, 500);
    assert.equal(p.deals_linked, 1); assert.equal(p.deals_new, 499);
  });
  test('nobody ticked, or no HubSpot pipeline connected (or only to pipelines here that are gone): refused before HubSpot is asked', async () => {
    await assert.rejects(S.preview(pool, CONN({ member_ids: [] }), KEY, { wait: noWait }), e => e instanceof S.SyncError && e.code === 'no_owners');
    for (const pipeline_map of [{}, null, { default: { pipeline_id: 77, create: true } }]) {
      await assert.rejects(S.preview(pool, CONN({ pipeline_map }), KEY, { wait: noWait }), e => e instanceof S.SyncError && e.code === 'no_pipelines', JSON.stringify(pipeline_map));
    }
    assert.deepEqual(hs.calls, []);
  });
});

describe('a run of a connection, and the worker', () => {
  const opts = { tell, wait: noWait, log: quiet, openKey: s => (s === 'sealed' ? KEY : (() => { throw new Error('no'); })()) };
  test('claimed, the key opened, run, its result and cursors written down, the claim given back — and the first import written down, once', async () => {
    db.t.conns.push(CONN());
    here('j@b.de', 1); hs.contacts['901'] = { email: 'j@b.de' };
    deal(1, {}, [901]);
    const at = new Date('2026-12-11T12:00:00Z');
    const r = await S.syncConnection(pool, 7, 1, { ...opts, now: at });
    assert.equal(r.deals_made, 1);
    const c = db.t.conns[0];
    assert.equal(c.sync_claim, null); assert.equal(c.last_sync_at, at); assert.equal(c.last_sync.deals_made, 1);
    assert.equal(c.deals_cursor, Number(hs.deals[0].properties.hs_lastmodifieddate));
    assert.equal(c.first_run_at, at, 'the first import: this run\'s start');
    await S.syncConnection(pool, 7, 1, { ...opts, now: new Date('2026-12-12T12:00:00Z') });
    assert.equal(c.first_run_at, at, 'never moved');
  });
  test('a first run that HubSpot ends is no first import', async () => {
    db.t.conns.push(CONN());
    hs.refuse['POST /crm/objects/2026-09/deals/search'] = 429;
    await S.syncConnection(pool, 7, 1, { ...opts, now: new Date('2026-12-11T12:00:00Z') });
    assert.equal(db.t.conns[0].first_run_at, null);
    assert.equal(db.t.conns[0].last_sync.error, 'limit');
  });
  test('one at a time: a connection claimed less than ten minutes ago is busy; a claim older than that is taken over', async () => {
    const now = new Date('2026-12-11T12:00:00Z');
    db.t.conns.push(CONN({ sync_claim: new Date(now - 60000) }));
    await assert.rejects(S.syncConnection(pool, 7, 1, { ...opts, now }), e => e.code === 'busy');
    db.t.conns[0].sync_claim = new Date(now - S.CLAIM_MS - 1000);
    await S.syncConnection(pool, 7, 1, { ...opts, now });
    assert.equal(db.t.conns[0].sync_claim, null);
  });
  test('another workspace\'s connection is not found; nobody ticked or a key that cannot be opened is said and written down', async () => {
    db.t.conns.push(CONN());
    await assert.rejects(S.syncConnection(pool, 8, 1, opts), e => e.code === 'not_found');
    db.t.conns[0].member_ids = [];
    await assert.rejects(S.syncConnection(pool, 7, 1, opts), e => e.code === 'no_owners');
    assert.deepEqual(db.t.conns[0].last_sync, { error: 'no_owners' }); assert.equal(db.t.conns[0].sync_claim, null);
    db.t.conns[0].member_ids = [1]; db.t.conns[0].pipeline_map = {};
    await assert.rejects(S.syncConnection(pool, 7, 1, opts), e => e.code === 'no_pipelines');
    assert.deepEqual(db.t.conns[0].last_sync, { error: 'no_pipelines' }); assert.equal(db.t.conns[0].sync_claim, null);
    db.t.conns[0].pipeline_map = SALES; db.t.conns[0].key_sealed = 'other';
    await assert.rejects(S.syncConnection(pool, 7, 1, opts), e => e.code === 'reseal');
    assert.deepEqual(db.t.conns[0].last_sync, { error: 'reseal' }); assert.equal(db.t.conns[0].sync_claim, null);
    assert.deepEqual(hs.calls, []);
  });
  test('the worker runs every connection that is on, has somebody ticked and a HubSpot pipeline connected — one failing does not stop the others', async () => {
    db.t.conns.push(CONN({ id: 1 }), CONN({ id: 2, sync_on: false }), CONN({ id: 3, member_ids: [] }), CONN({ id: 4, workspace_id: 8, key_sealed: 'other' }), CONN({ id: 5, member_ids: [2] }), CONN({ id: 6, pipeline_map: {} }));
    here('l@x.de', 1); here('t@x.de', 2); hs.contacts['901'] = { email: 'l@x.de' }; hs.contacts['902'] = { email: 't@x.de' };
    deal(1, {}, [901]); deal(2, {}, [902]);
    const done = await S.tick(pool, opts);
    // 5 (Tom ticked) finds Tom's HubSpot deal mirrored by 1 already: the deal 1 made is linked to a HubSpot deal — no
    // candidate (Part 5) — so 5 makes its own
    assert.deepEqual(done.map(d => [d.id, d.error || [d.result.deals_made, d.result.deals_linked]]), [[1, [2, 0]], [4, 'reseal'], [5, [1, 0]]]);
  });
  test('the worker never throws', async () => {
    const broken = { query: async () => { throw new Error('database away'); } };
    assert.deepEqual(await S.tick(broken, opts), []);
  });
  test('how often (Part 6): every minute by default; HUBSPOT_SYNC_MINUTES names 1 to 60 whole minutes, anything else is the default', () => {
    assert.equal(S.EVERY_MINUTES, 1);
    const min = 60 * 1000;
    for (const [v, ms] of [[undefined, min], [null, min], ['', min], ['  ', min], ['1', min], ['2', 2 * min], [' 5 ', 5 * min],
      ['60', 60 * min], [15, 15 * min], ['0', min], ['61', min], ['90', min], ['1.5', min], ['-3', min], ['5m', min], ['abc', min], ['007', min]]) {
      assert.equal(S.everyMs(v), ms, `HUBSPOT_SYNC_MINUTES=${JSON.stringify(v)}`);
    }
    const src = read('utils/hubspot-sync.js');
    assert.match(src, /function startWorker\(pool, \{ intervalMs = everyMs\(process\.env\.HUBSPOT_SYNC_MINUTES\), tell = \{\}, log = console \} = \{\}\)/);
    assert.match(src, /setInterval\(\(\) => \{ go\(\); \}, intervalMs\)/);
    assert.match(read('.env.example'), /\n# HUBSPOT_SYNC_MINUTES=\n/, 'named in .env.example');
  });
  test('the worker\'s interval is the one it is started with', () => {
    const real = globalThis.setInterval; let seen = null;
    globalThis.setInterval = (fn, ms) => { seen = ms; return { unref() {} }; };
    const old = process.env.HUBSPOT_SYNC_MINUTES;
    try {
      process.env.HUBSPOT_SYNC_MINUTES = '3';
      const w = S.startWorker({ query: async () => ({ rows: [] }) }, { log: quiet });
      assert.equal(seen, 3 * 60 * 1000, 'read from the environment when the worker starts');
      w.stop();
      delete process.env.HUBSPOT_SYNC_MINUTES;
      const w2 = S.startWorker({ query: async () => ({ rows: [] }) }, { log: quiet });
      assert.equal(seen, 60 * 1000, 'unset: every minute');
      w2.stop();
    } finally {
      globalThis.setInterval = real;
      if (old === undefined) delete process.env.HUBSPOT_SYNC_MINUTES; else process.env.HUBSPOT_SYNC_MINUTES = old;
    }
  });
});

describe('what the module is', () => {
  const src = read('utils/hubspot-sync.js');
  test('it opens no database and no notification module of its own; it never writes to HubSpot', () => {
    assert.doesNotMatch(src, /require\('\.\.\/(db|notifications)'\)/);
    assert.doesNotMatch(src, /hsFetch|method:/, 'every HubSpot call goes through the read-only client');
  });
  test('it never makes a contact (Part 4): no statement of it inserts one', () => {
    assert.doesNotMatch(src, /INSERT INTO contacts/);
    assert.doesNotMatch(src, /owner_ids/, 'Part 2\'s HubSpot owners are no longer read');
    assert.doesNotMatch(src, /pipeline_ids|target_pipeline_id|madeAfterFirst|createdate/, 'Parts 2–4\'s ticked pipelines, "New deals go to" and the first-import rule are no longer read');
  });
  test('an event\'s kind is one of the module\'s own two words; the events table is the workflows\'', () => {
    assert.match(src, /\[row\.workspace_id, Number\(row\.id\), dealId, kind === 'note' \? 'note' : 'stage', textOf\(hsPipeline\) \|\| null\]/);
    assert.match(read('db.js'), /CREATE TABLE IF NOT EXISTS hubspot_events \(\s+id\s+SERIAL PRIMARY KEY,\s+workspace_id\s+INTEGER NOT NULL REFERENCES workspaces\(id\) ON DELETE CASCADE,\s+connection_id INTEGER NOT NULL REFERENCES workspace_hubspot\(id\) ON DELETE CASCADE,\s+deal_id\s+INTEGER NOT NULL REFERENCES deals\(id\) ON DELETE CASCADE,\s+kind\s+TEXT NOT NULL CHECK \(kind IN \('stage','note'\)\),/);
    assert.match(read('db.js'), /ALTER TABLE workspace_hubspot ADD COLUMN IF NOT EXISTS pipeline_map JSONB NOT NULL DEFAULT '\{\}'/);
  });
  test('one transaction per HubSpot deal and per note; the lead webhook\'s lock for an email', () => {
    assert.match(src, /await inTransaction\(pool, db => takeDeal\(db, row, deal, hsContact, s\)\)/);
    assert.match(src, /await inTransaction\(pool, db => takeNote\(db, row, note, linked, names\)\)/);
    assert.match(src, /SELECT pg_advisory_xact_lock\(\$1::int, hashtext\(\$2\)\)', \[wid, email\]/);
    assert.match(read('routes/integrations.js'), /SELECT pg_advisory_xact_lock\(\$1::int, hashtext\(\$2\)\)', \[wid, email\]/, 'the same key as the lead webhook\'s');
  });
  test('the activities may come from HubSpot', () => {
    assert.match(read('db.js'), /CHECK\(source IN \('user','engine','calcom','notetaker','fonio','calendly','journey','hubspot'\)\)/);
  });
});
