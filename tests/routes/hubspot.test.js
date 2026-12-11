// HubSpot, the connections (HUBSPOT_CHANGES Parts 1 and 1b): utils/hubspot.js (the client) and /api/integrations/hubspot.
//
// WHY. The workspace's deals in HubSpot are to be mirrored here, read only. This first part takes a HubSpot service
// key, asks HubSpot which account it is of and what it may read, and keeps the key sealed. Pinned here, over a fake
// pool and a fake api.hubapi.com (globalThis.fetch): a workspace has several connections, each under a name of its
// own (Part 1b); the client only ever READS (no request of it could change
// anything over there); the key is sealed before it is bound to the INSERT and is in no answer; a key that lacks a
// scope still connects and the answer says what it cannot read; every refusal names its reason in `code`; members
// read the status and change nothing.
//
// Nothing here was tried against the real HubSpot: the paths and answers are the ones HubSpot's reference gives
// (2026-09), and the log says so.
const { test, describe, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path   = require('path');
const { loadRoute, serve, inject, ROOT } = require('../helpers/load-route');
const { read } = require('../helpers/client-fn');

const hubspot = require(path.join(ROOT, 'utils', 'hubspot'));
// The routes of Parts 2 and 3 hand the work to utils/hubspot-sync.js (its own tests: tests/unit/hubspot-sync.test.js
// and the real-database check the log names). Here a stand-in takes its place, so that what is pinned is what the
// ROUTES do: who may, which connection, what is handed over, how each answer is said.
const realSync = require(path.join(ROOT, 'utils', 'hubspot-sync'));
const syncCalls = [];
const syncStub = { SyncError: realSync.SyncError, CLAIM_MS: realSync.CLAIM_MS, next: null,
  preview: async (pool, row, key) => { syncCalls.push(['preview', row, key]); return syncStub.next(); },
  syncConnection: async (pool, wid, id, opts) => { syncCalls.push(['sync', wid, id, opts]); return syncStub.next(); } };
inject('utils/hubspot-sync.js', syncStub);
inject('utils/engine.js', { stageNum: v => v, dispatchContractSigned: async () => {} });
const calcom  = require(path.join(ROOT, 'utils', 'calcom'));
// made-up service keys, written in parts so that secret scanners (GitHub push protection) do not take them for real ones
const KEY  = ['pat', 'na1', '11111111-2222-3333-4444-555555555555'].join('-');
const KEY2 = ['pat', 'na1', '99999999-8888-7777-6666-555555555555'].join('-');
const ACCOUNT = { portalId: 4711, portalName: 'Upgrads Demo', uiDomain: 'app.hubspot.com', timeZone: 'Europe/Berlin', companyCurrency: 'EUR', dataHostingLocation: 'na1', accountType: 'STANDARD', additionalCurrencies: [], utcOffset: '+01:00', utcOffsetMilliseconds: 3600000 };

// a fake api.hubapi.com: what each path answers, and every request it got
const realFetch = globalThis.fetch;
const hs = { calls: [], answers: {} };
const ALL_OK = {
  'GET /account-info/2026-09/details': [200, ACCOUNT],
  'POST /crm/objects/2026-09/deals/search': [200, { total: 214, results: [{ id: '1' }] }],
  'POST /crm/objects/2026-09/contacts/search': [200, { total: 190, results: [] }],
  'GET /crm/owners/2026-09': [200, { results: [] }],
  'GET /crm/pipelines/2026-09/deals': [200, { results: [] }],
  'GET /crm/objects/2026-09/notes': [200, { results: [] }],
};
const FORBIDDEN = scopes => [403, { status: 'error', message: 'This app hasn\'t been granted all required scopes', category: 'MISSING_SCOPES', errors: [{ message: 'x', context: { missingScopes: scopes } }] }];
function fakeHubspot(answers = ALL_OK) {
  hs.calls.length = 0; hs.answers = { ...answers };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1')) return realFetch(url, init);   // the test client itself
    const at = new URL(u), key = `${init.method || 'GET'} ${at.pathname}`;
    hs.calls.push({ key, host: at.host, query: Object.fromEntries(at.searchParams), headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : undefined });
    const a = hs.answers[key];
    if (a === 'down') throw new TypeError('fetch failed');
    if (a === 'slow') { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
    const [status, body] = a || [404, { status: 'error', message: 'no such path' }];
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
}

const state = { rows: [], calls: [], nextId: 1, linked: {}, stages: {}, pipelines: {}, team: { 7: [1, 2, 3], 8: [9] } };
const NOW = '2026-12-11T10:00:00.000Z';
const pool = {
  query: async (sql, params) => {
    const text = String(sql).replace(/\s+/g, ' ').trim();
    state.calls.push({ sql: text, params });
    const mine = (id, wid) => state.rows.find(r => r.id === id && r.workspace_id === wid);
    if (text === 'SELECT h.*, u.name AS connected_by_name, (SELECT COUNT(*) FROM hubspot_deals l WHERE l.connection_id = h.id AND l.workspace_id = h.workspace_id)::int AS linked FROM workspace_hubspot h LEFT JOIN users u ON u.id = h.connected_by WHERE h.workspace_id=$1 ORDER BY h.id') {
      return { rows: state.rows.filter(r => r.workspace_id === params[0]).sort((x, y) => x.id - y.id).map(r => ({ ...r, id: String(r.id), connected_by_name: 'Olga Owner', linked: state.linked[r.id] || 0 })) };
    }
    if (text.startsWith('INSERT INTO workspace_hubspot')) {
      assert.match(text, /RETURNING id$/);
      const [workspace_id, key_sealed, name, portal_id, portal_name, ui_domain, hs_timezone, hs_currency, can, missing, deals_seen, contacts_seen, connected_by] = params;
      if (state.rows.some(r => r.workspace_id === workspace_id && r.name.toLowerCase() === name.toLowerCase())) { const e = new Error('duplicate key'); e.code = '23505'; e.constraint = 'workspace_hubspot_name_idx'; throw e; }
      const row = { id: state.nextId++, workspace_id, key_sealed, name, portal_id: String(portal_id), portal_name, ui_domain, hs_timezone, hs_currency, can: JSON.parse(can), missing_scopes: JSON.parse(missing), deals_seen, contacts_seen, connected_by, connected_at: NOW, checked_at: NOW, last_error: null };
      state.rows.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (text.startsWith('UPDATE workspace_hubspot SET key_sealed=$3, name=$4')) {
      const r = mine(params[0], params[1]); assert.match(text, /WHERE id=\$1 AND workspace_id=\$2$/);
      if (r) Object.assign(r, { key_sealed: params[2], name: params[3], portal_id: String(params[4]), portal_name: params[5], can: JSON.parse(params[9]), missing_scopes: JSON.parse(params[10]), deals_seen: params[11], contacts_seen: params[12], connected_by: params[13], last_error: null });
      return { rows: [], rowCount: r ? 1 : 0 };
    }
    if (text === 'UPDATE workspace_hubspot SET name=$3, updated_at=NOW() WHERE id=$1 AND workspace_id=$2') { const r = mine(params[0], params[1]); if (r) r.name = params[2]; return { rows: [], rowCount: r ? 1 : 0 }; }
    if (text === 'UPDATE workspace_hubspot SET last_error=$3, checked_at=NOW(), updated_at=NOW() WHERE id=$1 AND workspace_id=$2') { const r = mine(params[0], params[1]); if (r) r.last_error = params[2]; return { rows: [], rowCount: r ? 1 : 0 }; }
    if (text.startsWith('UPDATE workspace_hubspot SET portal_name=$3')) {
      const r = mine(params[0], params[1]); assert.match(text, /WHERE id=\$1 AND workspace_id=\$2$/);
      if (r) Object.assign(r, { portal_name: params[2], can: JSON.parse(params[6]), missing_scopes: JSON.parse(params[7]), deals_seen: params[8], contacts_seen: params[9], last_error: null, checked_at: '2026-12-11T11:00:00.000Z' });
      return { rows: [], rowCount: r ? 1 : 0 };
    }
    if (text === 'SELECT id FROM pipeline_stages WHERE workspace_id = $1 AND id = ANY($2::int[])') return { rows: params[1].filter(id => (state.stages[params[0]] || []).includes(id)).map(id => ({ id })) };
    if (text === 'SELECT id FROM users WHERE workspace_id = $1 AND id = ANY($2::int[])') return { rows: params[1].filter(id => (state.team[params[0]] || []).includes(id)).map(id => ({ id })) };
    if (text === 'SELECT id FROM pipelines WHERE workspace_id = $1 AND id = ANY($2::int[])') return { rows: params[1].filter(id => (state.pipelines[params[0]] || []).includes(id)).map(id => ({ id })) };
    if (text === 'UPDATE workspace_hubspot SET options = $3::jsonb, updated_at = NOW() WHERE id = $1 AND workspace_id = $2') { const r = mine(params[0], params[1]); if (r) r.options = JSON.parse(params[2]); return { rows: [], rowCount: r ? 1 : 0 }; }
    const set = text.match(/^UPDATE workspace_hubspot SET (.+), updated_at = NOW\(\) WHERE id = \$1 AND workspace_id = \$2$/);
    if (set) {
      const r = mine(params[0], params[1]);
      for (const part of set[1].split(', ')) {
        const m = part.match(/^(\w+) = (?:\$(\d+)(::jsonb)?|NULL)$/); assert.ok(m, part);
        assert.ok(['member_ids', 'pipeline_map', 'stage_map', 'sync_on', 'deals_cursor', 'notes_cursor'].includes(m[1]), 'a column of the settings: ' + m[1]);
        if (r) r[m[1]] = m[2] ? (m[3] ? JSON.parse(params[Number(m[2]) - 1]) : params[Number(m[2]) - 1]) : null;
      }
      return { rows: [], rowCount: r ? 1 : 0 };
    }
    if (text === 'DELETE FROM workspace_hubspot WHERE id=$1 AND workspace_id=$2') { const n = state.rows.length; state.rows = state.rows.filter(r => !(r.id === params[0] && r.workspace_id === params[1])); return { rows: [], rowCount: n - state.rows.length }; }
    throw new Error('the fake pool does not know: ' + text);
  },
};

let owner, member, other;
const envSaved = {};
before(async () => {
  for (const k of ['SESSION_SECRET', 'CALCOM_ENCRYPTION_KEY', 'HUBSPOT_API_URL']) { envSaved[k] = process.env[k]; delete process.env[k]; }
  process.env.SESSION_SECRET = 'route-test-secret';
  owner  = await serve({ '/api/integrations/hubspot': loadRoute('hubspot.js', { pool, user: { id: 1, workspaceId: 7, role: 'owner' } }) });
  member = await serve({ '/api/integrations/hubspot': loadRoute('hubspot.js', { pool, user: { id: 2, workspaceId: 7, role: 'member' } }) });
  other  = await serve({ '/api/integrations/hubspot': loadRoute('hubspot.js', { pool, user: { id: 9, workspaceId: 8, role: 'owner' } }) });
});
after(async () => {
  await owner.close(); await member.close(); await other.close();
  globalThis.fetch = realFetch;
  for (const k of Object.keys(envSaved)) { if (envSaved[k] === undefined) delete process.env[k]; else process.env[k] = envSaved[k]; }
});
beforeEach(() => { state.rows = []; state.nextId = 1; state.linked = {}; state.stages = { 7: [31, 32, 41], 8: [80] }; state.pipelines = { 7: [3, 4], 8: [8] }; syncCalls.length = 0; syncStub.next = null; state.calls.length = 0; fakeHubspot(); process.env.SESSION_SECRET = 'route-test-secret'; });
afterEach(() => { globalThis.fetch = realFetch; });
const P = '/api/integrations/hubspot';
const written = () => state.calls.filter(c => /^(INSERT|UPDATE|DELETE)/.test(c.sql));
// connects one more account: HubSpot answers as account `portal`, called `label` over there
const account = (portal, label) => fakeHubspot({ ...ALL_OK, 'GET /account-info/2026-09/details': [200, { ...ACCOUNT, portalId: portal, portalName: label }] });
const names = res => res.body.connections.map(c => c.name);

describe('the client: it reads, with the key as a Bearer token, from HubSpot\'s dated API', () => {
  test('every request goes to api.hubapi.com over https with the key, and asks for JSON', async () => {
    await hubspot.account(KEY); await hubspot.probe(KEY);
    assert.equal(hs.calls.length, 6);
    for (const c of hs.calls) {
      assert.equal(c.host, 'api.hubapi.com');
      assert.equal(c.headers.Authorization, 'Bearer ' + KEY);
      assert.equal(c.headers.Accept, 'application/json');
    }
    assert.deepEqual(hs.calls.map(c => c.key), ['GET /account-info/2026-09/details', 'POST /crm/objects/2026-09/deals/search', 'POST /crm/objects/2026-09/contacts/search', 'GET /crm/owners/2026-09', 'GET /crm/pipelines/2026-09/deals', 'GET /crm/objects/2026-09/notes']);
  });
  test('nothing it can send could change anything in HubSpot: only GET, and POST to a search or a batch READ', () => {
    const src = read('utils/hubspot.js');
    const methods = [...src.matchAll(/method(?: =|:) '([A-Z]+)'/g)].map(m => m[1]);
    assert.equal(methods[0], 'GET', 'the default of a request');
    assert.deepEqual([...new Set(methods)], ['GET', 'POST']);
    assert.doesNotMatch(src, /'(PUT|PATCH|DELETE)'/);
    // every POST goes to a path that ends in /search or /batch/read
    for (const m of src.matchAll(/hsFetch\(key, `([^`]+)`, \{ method: 'POST'/g)) assert.match(m[1], /\/search$|\/batch\/read$/, m[1]);
    for (const c of hs.calls.filter(x => x.key.startsWith('POST'))) assert.match(c.key, /\/search$/);
    assert.match(src, /hsFetch\(key, `\/crm\/objects\/\$\{VERSION\}\/\$\{object\}\/search`, \{ method: 'POST', body: \{ limit: 1, properties: \['hs_object_id'\] \}/);
    assert.doesNotMatch(src, /require\('\.\.\/db'\)|console\.(log|error|warn)/, 'it opens no database and logs nothing — a key could end up in a log');
  });
  test('the account: its id, name and what the card shows of it', async () => {
    assert.deepEqual(await hubspot.account(KEY), { portalId: 4711, name: 'Upgrads Demo', domain: 'app.hubspot.com', timezone: 'Europe/Berlin', currency: 'EUR', location: 'na1', type: 'STANDARD' });
    fakeHubspot({ ...ALL_OK, 'GET /account-info/2026-09/details': [200, { portalName: 'x' }] });
    await assert.rejects(hubspot.account(KEY), e => e instanceof hubspot.HubspotError && e.status === 0, 'an answer without an account is no account');
  });
  test('how many: one row is asked for, the total is the answer', async () => {
    assert.equal(await hubspot.count(KEY, 'deals'), 214);
    assert.deepEqual(hs.calls[0].body, { limit: 1, properties: ['hs_object_id'] });
    fakeHubspot({ ...ALL_OK, 'POST /crm/objects/2026-09/deals/search': [200, { results: [] }] });
    assert.equal(await hubspot.count(KEY, 'deals'), null, 'no total: not known, not zero');
  });
  test('what the key may read is asked once each; a missing scope is that ability\'s answer, with the scopes HubSpot names', async () => {
    assert.deepEqual(await hubspot.probe(KEY), { can: { deals: true, contacts: true, owners: true, pipelines: true, notes: true }, counts: { deals: 214, contacts: 190 }, missing: [] });
    fakeHubspot({ ...ALL_OK, 'GET /crm/objects/2026-09/notes': FORBIDDEN(['crm.objects.notes.read']), 'GET /crm/pipelines/2026-09/deals': [403, { message: 'no' }], 'POST /crm/objects/2026-09/contacts/search': [429, { errorType: 'RATE_LIMIT', policyName: 'TEN_SECONDLY_ROLLING' }], 'GET /crm/owners/2026-09': [500, {}] });
    assert.deepEqual(await hubspot.probe(KEY), { can: { deals: true, contacts: 'limit', owners: 'error', pipelines: 'scope', notes: 'scope' }, counts: { deals: 214, contacts: null }, missing: ['crm.objects.notes.read'] });
  });
  test('a key HubSpot does not know, or no HubSpot at all, is not one ability\'s matter: it is thrown', async () => {
    fakeHubspot({ ...ALL_OK, 'POST /crm/objects/2026-09/deals/search': [401, { message: 'Authentication credentials not found' }] });
    await assert.rejects(hubspot.probe(KEY), e => e.status === 401 && /credentials/.test(e.message));
    fakeHubspot({ ...ALL_OK, 'GET /crm/owners/2026-09': 'down' });
    await assert.rejects(hubspot.probe(KEY), e => e.status === 0 && e.message === 'HubSpot could not be reached');
    fakeHubspot({ ...ALL_OK, 'GET /account-info/2026-09/details': 'slow' });
    await assert.rejects(hubspot.account(KEY), e => e.status === 0 && e.message === 'HubSpot did not answer in time');
  });
  test('what is no key is not sent anywhere', async () => {
    for (const bad of ['', 'short', 'pat-na1 with a space in it and long enough', null, undefined, 42, 'x'.repeat(401)]) {
      assert.equal(hubspot.isKeyShaped(bad), false, String(bad).slice(0, 20));
      await assert.rejects(hubspot.hsFetch(bad, '/account-info/2026-09/details'), e => e.status === 0);
    }
    assert.equal(hs.calls.length, 0);
    assert.equal(hubspot.isKeyShaped('  ' + KEY + '\n'), true);
  });
  test('the scopes HubSpot names are taken as words only', () => {
    const e = new hubspot.HubspotError(403, 'x', { context: { missingScopes: ['crm.objects.deals.read', '<img src=x>', 5, 'crm.objects.deals.read'] }, errors: [{ context: { missingScopes: ['crm.schemas.deals.read'] } }, null] });
    assert.deepEqual(e.scopes, ['crm.objects.deals.read', 'crm.schemas.deals.read']);
    assert.deepEqual(new hubspot.HubspotError(403, 'x', null).scopes, []);
  });
});

describe('connecting an account', () => {
  test('the key is asked about, sealed and saved under its name; the answer is the list — never the key', async () => {
    const res = await owner.request('POST', P + '/connect', { key: '  ' + KEY + ' ', name: '  HubSpot   Sales DE ' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { can_manage: true, max: 5, id: 1, renewed: false, connections: [{ id: 1, name: 'HubSpot Sales DE', portal_id: 4711, account: 'Upgrads Demo', domain: 'app.hubspot.com', timezone: 'Europe/Berlin', currency: 'EUR',
      can: { deals: true, contacts: true, owners: true, pipelines: true, notes: true }, missing_scopes: [], deals: 214, contacts: 190,
      connected_by: 1, connected_by_name: 'Olga Owner', connected_at: NOW, checked_at: NOW, last_error: null, first_run_at: null,
      settings: { member_ids: [], pipeline_map: {}, stage_map: {}, sync_on: false }, options: { owners: [], pipelines: [] }, sync: { last_at: null, last: null, linked: 0, running: false } }] });
    const ins = state.calls.find(c => c.sql.startsWith('INSERT INTO workspace_hubspot'));
    assert.equal(ins.params[0], 7); assert.equal(ins.params[2], 'HubSpot Sales DE'); assert.equal(ins.params[12], 1);
    assert.match(ins.params[1], /^v1\./, 'sealed'); assert.ok(!ins.params[1].includes(KEY)); assert.equal(calcom.openKey(ins.params[1]), KEY, 'and it opens to the key');
    assert.ok(!JSON.stringify(res.body).includes(KEY.slice(8)), 'no part of the key in the answer');
    assert.ok(!JSON.stringify(state.calls.map(c => c.params).flat().filter(p => typeof p === 'string' && !p.startsWith('v1.'))).includes(KEY), 'the plain key is bound to no statement');
  });
  test('no name typed: the account\'s own name in HubSpot — with a number when that is taken', async () => {
    assert.deepEqual(names(await owner.request('POST', P + '/connect', { key: KEY })), ['Upgrads Demo']);
    account(9000, 'Upgrads Demo');
    assert.deepEqual(names(await owner.request('POST', P + '/connect', { key: KEY2, name: '' })), ['Upgrads Demo', 'Upgrads Demo 2']);
    account(9001, null);
    assert.deepEqual(names(await owner.request('POST', P + '/connect', { key: KEY2 })), ['Upgrads Demo', 'Upgrads Demo 2', 'HubSpot'], 'an account HubSpot names nothing');
  });
  test('several accounts, each its own row; the list is in the order they were connected', async () => {
    await owner.request('POST', P + '/connect', { key: KEY, name: 'Sales DE' });
    account(9000, 'Partner GmbH');
    const res = await owner.request('POST', P + '/connect', { key: KEY2, name: 'Partner' });
    assert.equal(res.body.id, 2); assert.equal(res.body.renewed, false);
    assert.deepEqual(res.body.connections.map(c => [c.id, c.name, c.portal_id, c.account]), [[1, 'Sales DE', 4711, 'Upgrads Demo'], [2, 'Partner', 9000, 'Partner GmbH']]);
    assert.equal(calcom.openKey(state.rows[0].key_sealed), KEY); assert.equal(calcom.openKey(state.rows[1].key_sealed), KEY2);
  });
  test('a key of an account that is connected already renews that connection: no second row; its name stays unless one is typed', async () => {
    await owner.request('POST', P + '/connect', { key: KEY, name: 'Sales DE' });
    const again = await owner.request('POST', P + '/connect', { key: KEY2 });
    assert.equal(again.body.renewed, true); assert.equal(again.body.id, 1);
    assert.deepEqual(names(again), ['Sales DE']); assert.equal(state.rows.length, 1);
    assert.equal(calcom.openKey(state.rows[0].key_sealed), KEY2, 'the new key');
    assert.deepEqual(names(await owner.request('POST', P + '/connect', { key: KEY, name: 'Vertrieb' })), ['Vertrieb']);
  });
  test('a name another connection has is refused, whatever the capitals — its own name is not "taken"', async () => {
    await owner.request('POST', P + '/connect', { key: KEY, name: 'Sales DE' });
    account(9000, 'Partner GmbH');
    const res = await owner.request('POST', P + '/connect', { key: KEY2, name: 'sales de' });
    assert.equal(res.status, 409); assert.equal(res.body.code, 'name_taken'); assert.equal(state.rows.length, 1);
    account(4711, 'Upgrads Demo');
    assert.equal((await owner.request('POST', P + '/connect', { key: KEY2, name: 'SALES DE' })).status, 200, 'renewing under its own name, written differently');
    assert.equal(state.rows[0].name, 'SALES DE');
  });
  test('a name that is none: too long, or not text', async () => {
    for (const name of ['x'.repeat(61), 5, ['a'], { a: 1 }]) {
      const res = await owner.request('POST', P + '/connect', { key: KEY, name });
      assert.equal(res.status, 400); assert.equal(res.body.code, 'name');
    }
    assert.equal(hs.calls.length, 0, 'HubSpot is not asked for that'); assert.equal(state.rows.length, 0);
    assert.equal((await owner.request('POST', P + '/connect', { key: KEY, name: 'x'.repeat(60) })).status, 200);
  });
  test('five accounts are the most; the sixth is refused — renewing one of the five still works', async () => {
    for (let i = 0; i < 5; i++) { account(100 + i, 'Konto ' + i); assert.equal((await owner.request('POST', P + '/connect', { key: KEY })).status, 200); }
    account(200, 'Zu viel');
    const res = await owner.request('POST', P + '/connect', { key: KEY });
    assert.equal(res.status, 409); assert.equal(res.body.code, 'max'); assert.equal(state.rows.length, 5);
    account(102, 'Konto 2');
    assert.equal((await owner.request('POST', P + '/connect', { key: KEY2 })).body.renewed, true);
    assert.equal((await owner.request('GET', P)).body.max, 5);
  });
  test('a key that lacks scopes still connects: the answer says what it cannot read', async () => {
    fakeHubspot({ ...ALL_OK, 'GET /crm/objects/2026-09/notes': FORBIDDEN(['crm.objects.notes.read']), 'GET /crm/pipelines/2026-09/deals': FORBIDDEN(['crm.pipelines.deals.read']) });
    const res = await owner.request('POST', P + '/connect', { key: KEY });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.connections[0].can, { deals: true, contacts: true, owners: true, pipelines: 'scope', notes: 'scope' });
    assert.deepEqual(res.body.connections[0].missing_scopes, ['crm.pipelines.deals.read', 'crm.objects.notes.read']);
  });
  test('refused, with its reason, and nothing saved: no key, a key HubSpot rejects, HubSpot not reached, asked too often, any other answer', async () => {
    for (const body of [{}, { key: '' }, { key: 'short' }, { key: 5 }, { key: ['x'] }, undefined]) {
      const res = await owner.request('POST', P + '/connect', body);
      assert.equal(res.status, 400); assert.equal(res.body.code, 'key_shape');
    }
    assert.equal(hs.calls.length, 0, 'HubSpot is not asked about what is no key');
    for (const [answer, status, code] of [[[401, { message: 'The token is expired' }], 400, 'rejected'], ['down', 502, 'unreachable'], ['slow', 502, 'unreachable'], [[429, { message: 'limit' }], 502, 'limit'], [[500, { message: 'oops' }], 502, 'hubspot_error']]) {
      fakeHubspot({ ...ALL_OK, 'GET /account-info/2026-09/details': answer });
      const res = await owner.request('POST', P + '/connect', { key: KEY });
      assert.equal(res.status, status, code); assert.equal(res.body.code, code);
      assert.ok(!JSON.stringify(res.body).includes(KEY));
    }
    assert.deepEqual(written(), []); assert.equal(state.rows.length, 0);
  });
});

describe('the list, renaming, checking again, disconnecting', () => {
  const two = async () => { await owner.request('POST', P + '/connect', { key: KEY, name: 'Sales DE' }); account(9000, 'Partner GmbH'); await owner.request('POST', P + '/connect', { key: KEY2, name: 'Partner' }); fakeHubspot(); state.calls.length = 0; hs.calls.length = 0; };
  test('nothing connected: an empty list, to everyone', async () => {
    assert.deepEqual((await owner.request('GET', P)).body, { connections: [], can_manage: true, max: 5 });
    assert.deepEqual((await member.request('GET', P)).body, { connections: [], can_manage: false, max: 5 });
  });
  test('a member sees the connections and changes nothing', async () => {
    await two();
    const seen = await member.request('GET', P);
    assert.deepEqual(names(seen), ['Sales DE', 'Partner']); assert.equal(seen.body.can_manage, false);
    assert.ok(!JSON.stringify(seen.body).includes('v1.'), 'not the sealed keys either');
    state.calls.length = 0;
    for (const [method, url, body] of [['POST', P + '/connect', { key: KEY2 }], ['PUT', P + '/1', { name: 'X' }], ['POST', P + '/1/check', {}], ['DELETE', P + '/1', undefined]]) {
      assert.equal((await member.request(method, url, body)).status, 403, `${method} ${url}`);
    }
    assert.deepEqual(state.calls, []); assert.equal(hs.calls.length, 0);
    assert.deepEqual(state.rows.map(r => r.name), ['Sales DE', 'Partner']);
  });
  test('another workspace sees none of them and reaches none of them by its id', async () => {
    await two();
    assert.deepEqual((await other.request('GET', P)).body.connections, []);
    for (const [method, url, body] of [['PUT', P + '/1', { name: 'Meins' }], ['POST', P + '/1/check', {}], ['DELETE', P + '/1', undefined]]) {
      const res = await other.request(method, url, body);
      assert.equal(res.status, 404, `${method} ${url}`); assert.equal(res.body.code, 'not_found');
    }
    assert.deepEqual(state.rows.map(r => r.name), ['Sales DE', 'Partner']); assert.equal(hs.calls.length, 0);
    // and it may use the same name and the same HubSpot account for itself
    assert.deepEqual(names(await other.request('POST', P + '/connect', { key: KEY, name: 'Sales DE' })), ['Sales DE']);
  });
  test('renaming: the new name, trimmed; refused when empty, too long, or another connection\'s', async () => {
    await two();
    const res = await owner.request('PUT', P + '/2', { name: '  Partner  Nord ' });
    assert.equal(res.status, 200); assert.deepEqual(names(res), ['Sales DE', 'Partner Nord']); assert.equal(res.body.id, 2);
    for (const [name, status, code] of [['', 400, 'name'], ['   ', 400, 'name'], ['x'.repeat(61), 400, 'name'], [7, 400, 'name'], [undefined, 400, 'name'], ['SALES de', 409, 'name_taken']]) {
      const no = await owner.request('PUT', P + '/2', { name });
      assert.equal(no.status, status, String(name)); assert.equal(no.body.code, code);
    }
    assert.equal((await owner.request('PUT', P + '/2', { name: 'partner nord' })).status, 200, 'its own name in other capitals is not taken');
    for (const id of ['99', 'abc', '0', '1e3', '-1']) assert.equal((await owner.request('PUT', `${P}/${id}`, { name: 'X' })).status, 404, id);
    assert.equal(calcom.openKey(state.rows[1].key_sealed), KEY2, 'a rename leaves the key alone');
  });
  test('"Check again" asks HubSpot with THAT connection\'s key and writes down what it may read now', async () => {
    fakeHubspot({ ...ALL_OK, 'GET /crm/objects/2026-09/notes': FORBIDDEN(['crm.objects.notes.read']) });
    await owner.request('POST', P + '/connect', { key: KEY, name: 'Sales DE' });
    account(9000, 'Partner GmbH'); await owner.request('POST', P + '/connect', { key: KEY2, name: 'Partner' });
    fakeHubspot({ ...ALL_OK, 'POST /crm/objects/2026-09/deals/search': [200, { total: 230 }] });   // the scope was added in HubSpot
    const res = await owner.request('POST', P + '/1/check', {});
    assert.equal(res.status, 200);
    assert.equal(res.body.connections[0].can.notes, true); assert.deepEqual(res.body.connections[0].missing_scopes, []); assert.equal(res.body.connections[0].deals, 230);
    for (const c of hs.calls) assert.equal(c.headers.Authorization, 'Bearer ' + KEY, 'the first connection\'s key, opened');
    assert.equal(res.body.connections[1].deals, 214, 'the other connection is not touched');
    assert.equal(res.body.connections[0].name, 'Sales DE', 'nor is its name');
  });
  test('a check that fails keeps the connection and says why on it', async () => {
    await two();
    fakeHubspot({ ...ALL_OK, 'GET /account-info/2026-09/details': [401, { message: 'The key was revoked' }] });
    const res = await owner.request('POST', P + '/2/check', {});
    assert.equal(res.status, 400); assert.equal(res.body.code, 'rejected');
    assert.deepEqual((await owner.request('GET', P)).body.connections.map(c => c.last_error), [null, 'The key was revoked']);
    account(9000, 'Partner GmbH');
    assert.equal((await owner.request('POST', P + '/2/check', {})).body.connections[1].last_error, null, 'a check that works clears it');
  });
  test('a key that now answers for another account is not taken for this connection', async () => {
    await two();
    const res = await owner.request('POST', P + '/2/check', {});   // HubSpot answers as account 4711, the connection is of 9000
    assert.equal(res.status, 409);
    assert.equal(state.rows[1].portal_id, '9000'); assert.match(state.rows[1].last_error, /another HubSpot account/);
  });
  test('a key sealed under another secret cannot be opened: said so, HubSpot not asked', async () => {
    await two();
    process.env.SESSION_SECRET = 'rotated';
    const res = await owner.request('POST', P + '/1/check', {});
    assert.equal(res.status, 409); assert.equal(res.body.code, 'reseal'); assert.equal(hs.calls.length, 0);
  });
  test('disconnecting forgets that one connection — the other stays, HubSpot is not told, nothing else is deleted', async () => {
    await two();
    const res = await owner.request('DELETE', P + '/1');
    assert.equal(res.status, 200); assert.equal(res.body.success, true); assert.deepEqual(names(res), ['Partner']);
    assert.deepEqual(written().map(c => [c.sql, c.params]), [['DELETE FROM workspace_hubspot WHERE id=$1 AND workspace_id=$2', [1, 7]]]);
    assert.equal(hs.calls.length, 0);
    assert.equal((await owner.request('DELETE', P + '/1')).status, 404, 'it is gone');
    assert.equal((await owner.request('POST', P + '/1/check', {})).body.code, 'not_found');
  });
  test('every statement names the workspace of who asks', async () => {
    await two(); await owner.request('PUT', P + '/1', { name: 'A' }); await owner.request('POST', P + '/1/check', {}); await owner.request('GET', P); await owner.request('DELETE', P + '/2');
    for (const c of state.calls) assert.ok(c.params.includes(7) && /workspace_id/.test(c.sql), c.sql.slice(0, 70));
  });
});

describe('the table and where the route hangs', () => {
  const db = read('db.js');
  test('several connections per workspace, gone with the workspace; the key only sealed', () => {
    const table = db.match(/CREATE TABLE IF NOT EXISTS workspace_hubspot \([\s\S]*?\n    \)/)[0];
    assert.match(table, /id\s+SERIAL NOT NULL,\s+workspace_id\s+INTEGER NOT NULL REFERENCES workspaces\(id\) ON DELETE CASCADE,\s+name\s+TEXT NOT NULL DEFAULT '',\s+key_sealed\s+TEXT NOT NULL,/);
    assert.doesNotMatch(table, /PRIMARY KEY/, 'no key named workspace_hubspot_pkey: the line below drops the first day\'s on every start');
    assert.doesNotMatch(table, /\b(key|token|secret)\s+TEXT/i, 'no column for a plain key');
  });
  test('a table of the first day (one per workspace) is brought along; an id, an account and a name are each one of a kind', () => {
    for (const line of ['ALTER TABLE workspace_hubspot DROP CONSTRAINT IF EXISTS workspace_hubspot_pkey', 'ALTER TABLE workspace_hubspot ADD COLUMN IF NOT EXISTS id SERIAL', "ALTER TABLE workspace_hubspot ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT ''",
      'CREATE UNIQUE INDEX IF NOT EXISTS workspace_hubspot_id_idx      ON workspace_hubspot (id)', 'CREATE UNIQUE INDEX IF NOT EXISTS workspace_hubspot_account_idx ON workspace_hubspot (workspace_id, portal_id)',
      'CREATE UNIQUE INDEX IF NOT EXISTS workspace_hubspot_name_idx    ON workspace_hubspot (workspace_id, LOWER(name))']) assert.ok(db.includes('await pool.query(`' + line + '`);'), line);
  });
  test('a connection of the first day has no name of its own yet: it goes by the account\'s', async () => {
    state.rows.push({ id: 1, workspace_id: 7, name: '', key_sealed: calcom.sealKey(KEY), portal_id: '4711', portal_name: 'Upgrads Demo', can: {}, missing_scopes: [], deals_seen: 214, contacts_seen: 190, connected_by: 1, connected_at: NOW, checked_at: NOW, last_error: null });
    state.nextId = 2;
    assert.deepEqual(names(await owner.request('GET', P)), ['Upgrads Demo']);
    account(9000, 'Upgrads Demo');
    assert.deepEqual(names(await owner.request('POST', P + '/connect', { key: KEY2 })), ['Upgrads Demo', 'Upgrads Demo 2'], 'and that name counts as taken');
  });
  test('the export leaves it out and the assistant may not read it: it holds a key', () => {
    assert.match(read('utils/workspace-export.js'), /facebook_pages: 'secret', workspace_hubspot: 'secret',/);
    assert.match(read('utils/assistant-data.js'), /workspace_hubspot: 'a connection: a HubSpot service key \(sealed\) and what it may read',/);
  });
  test('the route is mounted behind the login, with the other integrations', () => {
    assert.match(read('server.js'), /app\.use\('\/api\/integrations\/hubspot', require\('\.\/routes\/hubspot'\)\);/);
    const route = read('routes/hubspot.js');
    for (const line of ["router.get('/', requireAuth,", "router.post('/connect', requireAuth, requireManage,", "router.put('/:id', requireAuth, requireManage,", "router.post('/:id/check', requireAuth, requireManage,", "router.delete('/:id', requireAuth, requireManage,"]) assert.ok(route.includes(line), line);
    for (const line of ["router.post('/:id/options', requireAuth, requireManage,", "router.put('/:id/settings', requireAuth, requireManage,", "router.post('/:id/preview', requireAuth, requireManage,", "router.post('/:id/sync', requireAuth, requireManage,"]) assert.ok(route.includes(line), line);
    assert.equal((route.match(/^router\.(get|post|put|patch|delete)\(/gm) || []).length, 9, 'nine routes, each named above');
  });
});


// ── Parts 2 and 3: what is mirrored, the preview, a run ─────────────────────────────────────────────────────────
describe('what is mirrored: the settings of a connection', () => {
  const one = async () => { await owner.request('POST', P + '/connect', { key: KEY, name: 'Sales DE' }); state.rows[0].deals_cursor = 1700000000000; state.rows[0].notes_cursor = 1700000000500; state.calls.length = 0; hs.calls.length = 0; };
  test('a new connection mirrors nothing: nobody ticked, no pipeline connected, no stage set, the sync off', async () => {
    await one();
    assert.deepEqual((await owner.request('GET', P)).body.connections[0].settings, { member_ids: [], pipeline_map: {}, stage_map: {}, sync_on: false });
    assert.deepEqual((await member.request('GET', P)).body.connections[0].settings.member_ids, [], 'a member sees them too');
    assert.equal((await owner.request('GET', P)).body.connections[0].first_run_at, null, 'no first import yet');
    state.rows[0].first_run_at = '2026-12-01T10:00:00.000Z';
    assert.equal((await owner.request('GET', P)).body.connections[0].first_run_at, '2026-12-01T10:00:00.000Z');
  });
  test('saved as sent — the team\'s people as numbers, each once; HubSpot pipelines connected to ours, each with its switch; "only a note" leaves a stage out of the map', async () => {
    await one();
    const res = await owner.request('PUT', P + '/1/settings', { member_ids: [2, 1, 2], pipeline_map: { default: { pipeline_id: 3, create: true }, 7788: { pipeline_id: 4, create: false } }, stage_map: { appointmentscheduled: 31, closedwon: '32', qualifiedtobuy: null, presentationscheduled: '' }, sync_on: true });
    assert.equal(res.status, 200); assert.equal(res.body.id, 1);
    assert.deepEqual(res.body.connections[0].settings, { member_ids: [2, 1], pipeline_map: { 7788: { pipeline_id: 4, create: false }, default: { pipeline_id: 3, create: true } }, stage_map: { appointmentscheduled: 31, closedwon: 32 }, sync_on: true });
    const pipes = state.calls.find(c => c.sql === 'SELECT id FROM pipelines WHERE workspace_id = $1 AND id = ANY($2::int[])');
    assert.deepEqual([pipes.params[0], [...pipes.params[1]].sort()], [7, [3, 4]], 'our pipelines, each once, looked up in the workspace of who asks');
    assert.equal(hs.calls.length, 0, 'HubSpot is not asked');
    const look = state.calls.find(c => c.sql === 'SELECT id FROM users WHERE workspace_id = $1 AND id = ANY($2::int[])');
    assert.deepEqual(look.params, [7, [2, 1]], 'looked up among the team of who asks');
  });
  // Part 4: "whose" is the CRM's own team — someone ticked must be of this workspace's team
  test('someone ticked who is not of this workspace\'s team: refused as "member", nothing written', async () => {
    await one();
    for (const member_ids of [[9], [1, 9], [999]]) {
      const res = await owner.request('PUT', P + '/1/settings', { member_ids, sync_on: true });
      assert.equal(res.status, 400, JSON.stringify(member_ids)); assert.equal(res.body.code, 'member');
    }
    assert.equal(state.calls.filter(c => c.sql.startsWith('UPDATE')).length, 0);
    assert.deepEqual((await owner.request('PUT', P + '/1/settings', { member_ids: [] })).body.connections[0].settings.member_ids, [], 'nobody: allowed (nothing is followed)');
  });
  test('Part 2\'s HubSpot owners are no longer taken: sent, they are passed over', async () => {
    await one();
    const res = await owner.request('PUT', P + '/1/settings', { owner_ids: ['111'], sync_on: true });
    assert.equal(res.status, 200);
    assert.ok(!state.calls.some(c => /owner_ids/.test(c.sql)), 'no statement names them');
    assert.equal(Object.hasOwn(res.body.connections[0].settings, 'owner_ids'), false);
  });
  test('what is not sent stays as it was', async () => {
    await one();
    await owner.request('PUT', P + '/1/settings', { member_ids: [1], pipeline_map: { default: { pipeline_id: 3, create: true } }, stage_map: { closedwon: 32 }, sync_on: true });
    const res = await owner.request('PUT', P + '/1/settings', { sync_on: false });
    assert.deepEqual(res.body.connections[0].settings, { member_ids: [1], pipeline_map: { default: { pipeline_id: 3, create: true } }, stage_map: { closedwon: 32 }, sync_on: false });
    assert.deepEqual((await owner.request('PUT', P + '/1/settings', { pipeline_map: {} })).body.connections[0].settings.pipeline_map, {}, 'none connected: allowed (nothing is followed)');
    assert.equal((await owner.request('PUT', P + '/1/settings', {})).status, 200, 'nothing sent: nothing changes');
  });
  // Part 5: the HubSpot pipeline tick list and "New deals go to" are replaced by pipeline_map
  test('Parts 2–4\'s pipeline_ids and target_pipeline_id are no longer taken: sent, they are passed over', async () => {
    await one();
    const res = await owner.request('PUT', P + '/1/settings', { pipeline_ids: ['default'], target_pipeline_id: 99, sync_on: true });
    assert.equal(res.status, 200);
    assert.ok(!state.calls.some(c => /pipeline_ids|target_pipeline_id/.test(c.sql)), 'no statement names them');
    assert.deepEqual(Object.keys(res.body.connections[0].settings).sort(), ['member_ids', 'pipeline_map', 'stage_map', 'sync_on']);
  });
  test('a pipeline map as the database may hold it from before: a value without a pipeline is left out; a switch that is not false is on', async () => {
    await one();
    state.rows[0].pipeline_map = { a: { pipeline_id: 3 }, b: { pipeline_id: 4, create: false }, c: null, d: { pipeline_id: 'x' }, e: { create: true } };
    assert.deepEqual((await owner.request('GET', P)).body.connections[0].settings.pipeline_map, { a: { pipeline_id: 3, create: true }, b: { pipeline_id: 4, create: false } });
  });
  test('who or which pipelines changed: both cursors go back, so what is newly followed comes from the beginning — the same ones in another order do not', async () => {
    await one();
    await owner.request('PUT', P + '/1/settings', { member_ids: [1, 2] });
    assert.deepEqual([state.rows[0].deals_cursor, state.rows[0].notes_cursor], [null, null]);
    state.rows[0].deals_cursor = 5; state.rows[0].notes_cursor = 6;
    await owner.request('PUT', P + '/1/settings', { member_ids: [2, 1], sync_on: true, stage_map: { a: 31 } });
    assert.deepEqual([state.rows[0].deals_cursor, state.rows[0].notes_cursor], [5, 6], 'the same people, a stage, the switch: the cursors stay');
    await owner.request('PUT', P + '/1/settings', { member_ids: [2] });
    assert.deepEqual([state.rows[0].deals_cursor, state.rows[0].notes_cursor], [null, null], 'someone unticked: read again too');
    state.rows[0].deals_cursor = 5; state.rows[0].notes_cursor = 6;
    await owner.request('PUT', P + '/1/settings', { pipeline_map: { default: { pipeline_id: 3, create: true } } });
    assert.deepEqual([state.rows[0].deals_cursor, state.rows[0].notes_cursor], [null, null], 'a pipeline connected: read again');
    state.rows[0].deals_cursor = 5; state.rows[0].notes_cursor = 6;
    await owner.request('PUT', P + '/1/settings', { pipeline_map: { default: { pipeline_id: 3, create: true } } });
    assert.deepEqual([state.rows[0].deals_cursor, state.rows[0].notes_cursor], [5, 6], 'the same map again: the cursors stay');
    for (const map of [{ default: { pipeline_id: 4, create: true } }, { default: { pipeline_id: 4, create: false } }, { default: { pipeline_id: 4, create: false }, p2: { pipeline_id: 3, create: true } }, {}]) {
      state.rows[0].deals_cursor = 5; state.rows[0].notes_cursor = 6;
      await owner.request('PUT', P + '/1/settings', { pipeline_map: map });
      assert.deepEqual([state.rows[0].deals_cursor, state.rows[0].notes_cursor], [null, null], JSON.stringify(map));
    }
  });
  test('a stage or a pipeline of another workspace is refused; nothing is written', async () => {
    await one();
    for (const [body, code] of [[{ stage_map: { a: 80 } }, 'stage'], [{ stage_map: { a: 31, b: 999 } }, 'stage'], [{ pipeline_map: { default: { pipeline_id: 8, create: true } } }, 'pipeline'],
      [{ pipeline_map: { default: { pipeline_id: 3, create: true }, p2: { pipeline_id: 77, create: false } } }, 'pipeline']]) {
      const res = await owner.request('PUT', P + '/1/settings', body);
      assert.equal(res.status, 400, JSON.stringify(body)); assert.equal(res.body.code, code);
    }
    assert.equal(state.calls.filter(c => c.sql.startsWith('UPDATE')).length, 0);
  });
  test('a setting of the wrong shape is refused: people that are no whole numbers, a pipeline or stage id with odd characters, a stage that is no whole number, a switch that is no true/false', async () => {
    await one();
    const bad = [{ member_ids: 'x' }, { member_ids: ['1'] }, { member_ids: [1.5] }, { member_ids: [0] }, { member_ids: [-1] }, { member_ids: [null] }, { member_ids: [true] }, { member_ids: [2 ** 31] }, { member_ids: Array.from({ length: 201 }, (_, i) => i + 1) },
      { pipeline_map: [] }, { pipeline_map: 'x' }, { pipeline_map: null }, { pipeline_map: { 'a b': { pipeline_id: 3, create: true } } }, { pipeline_map: { a: 3 } }, { pipeline_map: { a: [3] } },
      { pipeline_map: { a: { pipeline_id: '3', create: true } } }, { pipeline_map: { a: { pipeline_id: 3.5, create: true } } }, { pipeline_map: { a: { pipeline_id: 0, create: true } } },
      { pipeline_map: { a: { pipeline_id: 3 } } }, { pipeline_map: { a: { pipeline_id: 3, create: 'yes' } } }, { pipeline_map: Object.fromEntries(Array.from({ length: 51 }, (_, i) => ['p' + i, { pipeline_id: 3, create: true }])) },
      { stage_map: [] }, { stage_map: 'x' }, { stage_map: { 'a;b': 31 } }, { stage_map: { a: 1.5 } }, { stage_map: { a: -3 } }, { stage_map: { a: '31x' } }, { stage_map: { a: true } },
      { sync_on: 'yes' }, { sync_on: 1 }, [1]];   // (a body that is no JSON object at all is refused by the JSON parser before the route)
    for (const body of bad) {
      const res = await owner.request('PUT', P + '/1/settings', body);
      assert.equal(res.status, 400, JSON.stringify(body)); assert.equal(res.body.code, 'settings', JSON.stringify(body));
    }
    assert.equal(state.calls.filter(c => c.sql.startsWith('UPDATE')).length, 0);
  });
  test('a member changes nothing; another workspace reaches nothing', async () => {
    await one();
    assert.equal((await member.request('PUT', P + '/1/settings', { sync_on: true })).status, 403);
    for (const url of ['/1/settings', '/99/settings', '/x/settings']) assert.equal((await other.request('PUT', P + url, { sync_on: true })).status, 404, url);
    assert.equal(state.rows[0].sync_on, undefined, 'untouched');
  });
  test('the statement sets only the columns of the settings — a key sent beside them is not one', async () => {
    await one();
    await owner.request('PUT', P + '/1/settings', { sync_on: true, key_sealed: 'x', workspace_id: 8, 'name = $1; --': 1 });
    const up = state.calls.find(c => c.sql.startsWith('UPDATE workspace_hubspot SET sync_on'));
    assert.equal(up.sql, 'UPDATE workspace_hubspot SET sync_on = $3, updated_at = NOW() WHERE id = $1 AND workspace_id = $2');
    assert.deepEqual(up.params, [1, 7, true]);
  });
});

describe('what is mirrored: HubSpot\'s owners and pipelines', () => {
  const OWNERS = { results: [{ id: '111', email: 'lena@firma.de', firstName: 'Lena', lastName: 'Vogt' }, { id: '222', email: 'tom@firma.de', firstName: 'Tom', lastName: '' }, { id: '333', email: 'alt@firma.de', archived: true }] };
  const PIPES = { results: [{ id: 'p2', label: 'Partner', displayOrder: 2, stages: [{ id: 's3', label: 'Neu', displayOrder: 0 }] }, { id: 'default', label: 'Vertrieb', displayOrder: 1, stages: [{ id: 'closedwon', label: 'Gewonnen', displayOrder: 2 }, { id: 'appointmentscheduled', label: 'Termin', displayOrder: 1 }] }] };
  test('read from HubSpot with the connection\'s key, saved, answered with the list', async () => {
    await owner.request('POST', P + '/connect', { key: KEY, name: 'Sales DE' });
    fakeHubspot({ ...ALL_OK, 'GET /crm/owners/2026-09': [200, OWNERS], 'GET /crm/pipelines/2026-09/deals': [200, PIPES] });
    const res = await owner.request('POST', P + '/1/options', {});
    assert.equal(res.status, 200); assert.deepEqual(res.body.unavailable, []);
    assert.deepEqual(res.body.connections[0].options, {
      owners: [{ id: '111', name: 'Lena Vogt', email: 'lena@firma.de' }, { id: '222', name: 'Tom', email: 'tom@firma.de' }],
      pipelines: [{ id: 'default', label: 'Vertrieb', stages: [{ id: 'appointmentscheduled', label: 'Termin' }, { id: 'closedwon', label: 'Gewonnen' }] }, { id: 'p2', label: 'Partner', stages: [{ id: 's3', label: 'Neu' }] }] });
    for (const c of hs.calls) assert.equal(c.headers.Authorization, 'Bearer ' + KEY);
    assert.deepEqual(hs.calls.map(c => c.key), ['GET /crm/owners/2026-09', 'GET /crm/pipelines/2026-09/deals']);
  });
  test('a list the key may not read keeps what was read before and is named; a key HubSpot rejects writes nothing', async () => {
    await owner.request('POST', P + '/connect', { key: KEY });
    state.rows[0].options = { owners: [], pipelines: [{ id: 'old', label: 'Alt', stages: [] }] };
    fakeHubspot({ ...ALL_OK, 'GET /crm/owners/2026-09': [200, OWNERS], 'GET /crm/pipelines/2026-09/deals': FORBIDDEN(['crm.pipelines.deals.read']) });
    const res = await owner.request('POST', P + '/1/options', {});
    assert.deepEqual(res.body.unavailable, ['pipelines']);
    assert.deepEqual(res.body.connections[0].options.pipelines, [{ id: 'old', label: 'Alt', stages: [] }]);
    assert.equal(res.body.connections[0].options.owners.length, 2);
    fakeHubspot({ ...ALL_OK, 'GET /crm/owners/2026-09': [401, { message: 'revoked' }] });
    state.calls.length = 0;
    const no = await owner.request('POST', P + '/1/options', {});
    assert.equal(no.status, 400); assert.equal(no.body.code, 'rejected');
    assert.equal(state.calls.filter(c => c.sql.startsWith('UPDATE')).length, 0);
  });
  test('a member, another workspace, a key that cannot be opened', async () => {
    await owner.request('POST', P + '/connect', { key: KEY }); hs.calls.length = 0;
    assert.equal((await member.request('POST', P + '/1/options', {})).status, 403);
    assert.equal((await other.request('POST', P + '/1/options', {})).body.code, 'not_found');
    process.env.SESSION_SECRET = 'rotated';
    assert.equal((await owner.request('POST', P + '/1/options', {})).body.code, 'reseal');
    assert.equal(hs.calls.length, 0);
  });
});

describe('the preview and a run', () => {
  const one = async () => { await owner.request('POST', P + '/connect', { key: KEY, name: 'Sales DE' }); await owner.request('PUT', P + '/1/settings', { member_ids: [1] }); syncCalls.length = 0; };
  test('the preview is handed the connection and its opened key; its answer is passed on', async () => {
    await one();
    const want = { deals: 60, deals_linked: 5, deals_new: 55, no_deal: 4, skipped: 140, unmapped_stages: [{ id: 'x', label: 'Verhandlung', count: 3 }], capped: false };
    syncStub.next = async () => want;
    const res = await owner.request('POST', P + '/1/preview', {});
    assert.equal(res.status, 200); assert.deepEqual(res.body, { preview: want, id: 1 });
    assert.equal(syncCalls[0][0], 'preview'); assert.equal(Number(syncCalls[0][1].id), 1); assert.equal(syncCalls[0][2], KEY);
    assert.deepEqual(syncCalls[0][1].member_ids, [1]);
  });
  test('the preview refused: nobody ticked, HubSpot\'s answers', async () => {
    await one();
    for (const [err, status, code] of [[new realSync.SyncError('no_owners'), 409, 'no_owners'], [new realSync.SyncError('no_pipelines'), 409, 'no_pipelines'], [new hubspot.HubspotError(401, 'x'), 400, 'rejected'], [new hubspot.HubspotError(0, 'x'), 502, 'unreachable'], [new hubspot.HubspotError(429, 'x'), 502, 'limit'], [new hubspot.HubspotError(500, 'x'), 502, 'hubspot_error']]) {
      syncStub.next = async () => { throw err; };
      const res = await owner.request('POST', P + '/1/preview', {});
      assert.equal(res.status, status, code); assert.equal(res.body.code, code);
    }
  });
  test('a run is handed the workspace of who asks and the connection\'s id; its result is answered with the list', async () => {
    await one();
    const result = { deals_made: 3, deals_linked: 1, deals_moved: 2, notes: 5, changes: 4, skipped: 140, no_deal: 2, errors: 0, looked: 146, more: false, unavailable: [] };
    syncStub.next = async () => result;
    const res = await owner.request('POST', P + '/1/sync', {});
    assert.equal(res.status, 200); assert.deepEqual(res.body.result, result); assert.equal(res.body.id, 1); assert.equal(res.body.connections.length, 1);
    assert.deepEqual(syncCalls[0].slice(0, 3), ['sync', 7, 1]);
    assert.equal(typeof syncCalls[0][3].tell.engine.dispatchContractSigned, 'function', 'the Engine is handed over to hear of a stage move');
  });
  test('a run refused: busy, nobody ticked, gone, a key that cannot be opened', async () => {
    await one();
    for (const [code, status] of [['busy', 409], ['no_owners', 409], ['no_pipelines', 409], ['not_found', 404], ['reseal', 409]]) {
      syncStub.next = async () => { throw new realSync.SyncError(code); };
      const res = await owner.request('POST', P + '/1/sync', {});
      assert.equal(res.status, status, code); assert.equal(res.body.code, code);
    }
    // found by the run itself (the ticked people left the team, the connected pipelines were deleted): the same refusal, with the list
    for (const code of ['no_owners', 'no_pipelines']) {
      syncStub.next = async () => ({ deals_made: 0, error: code });
      const res = await owner.request('POST', P + '/1/sync', {});
      assert.equal(res.status, 409, code); assert.equal(res.body.code, code); assert.ok(Array.isArray(res.body.connections)); assert.equal(res.body.result.error, code);
    }
    assert.equal((await owner.request('POST', P + '/abc/sync', {})).status, 404);
  });
  test('HubSpot ended the run: said as a refusal — with what the run did before it', async () => {
    await one();
    syncStub.next = async () => ({ deals_made: 2, errors: 0, error: 'limit', message: 'too many' });
    const res = await owner.request('POST', P + '/1/sync', {});
    assert.equal(res.status, 502); assert.equal(res.body.code, 'limit'); assert.equal(res.body.result.deals_made, 2); assert.ok(Array.isArray(res.body.connections));
    syncStub.next = async () => ({ error: 'rejected', message: 'revoked' });
    assert.equal((await owner.request('POST', P + '/1/sync', {})).status, 400);
  });
  test('a member may not preview or run', async () => {
    await one();
    assert.equal((await member.request('POST', P + '/1/preview', {})).status, 403);
    assert.equal((await member.request('POST', P + '/1/sync', {})).status, 403);
    assert.deepEqual(syncCalls, []);
  });
  test('the list says how a connection\'s sync stands: the last run, how many deals are linked, whether one is under way now', async () => {
    await one();
    Object.assign(state.rows[0], { last_sync_at: '2026-12-11T12:00:00.000Z', last_sync: { deals_made: 3 }, sync_claim: new Date().toISOString() });
    state.linked[1] = 12;
    assert.deepEqual((await member.request('GET', P)).body.connections[0].sync, { last_at: '2026-12-11T12:00:00.000Z', last: { deals_made: 3 }, linked: 12, running: true });
    state.rows[0].sync_claim = new Date(Date.now() - realSync.CLAIM_MS - 1000).toISOString();
    assert.equal((await owner.request('GET', P)).body.connections[0].sync.running, false, 'a claim older than ten minutes is a run that died');
  });
  test('the worker is started with the others, and can be switched off', () => {
    const server = read('server.js');
    assert.match(server, /if \(process\.env\.HUBSPOT_WORKER !== '0'\) require\('\.\/utils\/hubspot-sync'\)\.startWorker\(pool, \{ tell: \{ engine: require\('\.\/utils\/engine'\) \} \}\);/);
    assert.match(read('.env.example'), /^# HUBSPOT_WORKER=$/m);
  });
});
