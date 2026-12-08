// ROUTE tests for POST /api/integrations/calendly/cancel and GET /api/integrations/calendly/reschedule-link
// (CALENDLY_CHANGES Part 5): a Calendly meeting cancelled from the CRM, and Calendly's own page for moving it.
// The real route file over a recording stand-in pool and a fake api.calendly.com (globalThis.fetch) — never the
// real Calendly. Pinned: any member may; the entry is read (and, for a member held to their own, ruled) BEFORE
// Calendly is asked anything; Calendly cancels the whole event, so an event with more than one person on it is
// refused with Calendly's page for the one person; "already cancelled" and "unknown" at Calendly count as done,
// "in the past" and "not allowed" do not; the entry is marked, never removed, and the assignee is told once; the
// reschedule page's address is asked from Calendly at that moment and nothing is written; every refusal names its
// reason in `code`; the token never leaves the server.
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path   = require('path');
const { loadRoute, serve, ROOT } = require('../helpers/load-route');
const v = require(path.join(ROOT, 'utils', 'visibility.js'));

const TOKEN = 'eyJraWQiOiIxY2UxZTEzNjE3ZGNmNzY2YjNjZWJjY2Y4ZGM1YmFmYThhNjVlNjg0MDIzZjdjMzJiZTgzNDliMjM4MDEzNWI0In0';
const WID = 7;
const EV = 'https://api.calendly.com/scheduled_events/EV1', INV = EV + '/invitees/INV1';
const EV_PATH = '/scheduled_events/EV1', INV_PATH = EV_PATH + '/invitees/INV1', CANCEL_PATH = EV_PATH + '/cancellation';
const ENTRY = "SELECT id, contact_id, deal_id, content, calendly_uri, calendly_event_uri, cancelled_at, event_date, event_time, event_tz FROM activities WHERE id=$1 AND workspace_id=$2 AND source='calendly'";
const RULE  = ` AND ${v.rules.linked({ deal: 'activities.deal_id', contact: 'activities.contact_id' }, 3)}`;
const MARK  = 'UPDATE activities SET cancelled_at=NOW() WHERE id=$1 AND workspace_id=$2 AND cancelled_at IS NULL RETURNING cancelled_at';

const state = {};
function reset() {
  Object.assign(state, {
    calls: [], logs: [], told: [], row: null, seen: true, webhookFirst: false,
    deals: [{ id: 12, workspace_id: WID, assigned_to: 4 }],
    contacts: [{ id: 5, workspace_id: WID, assigned_to: 4 }],
    users: [{ id: 2, workspace_id: WID, timezone: 'Europe/Berlin' }, { id: 4, workspace_id: WID, timezone: 'Asia/Manila' }],
    activities: [
      { id: 40, workspace_id: WID, source: 'calendly', contact_id: 5, deal_id: 12, content: 'Erstgespräch: Jana Weber\nhttps://meet.google.com/abc-defg-hij', calendly_uri: INV, calendly_event_uri: EV, cancelled_at: null, event_date: '2099-03-02', event_time: '09:00', event_tz: 'Europe/Berlin' },
      { id: 41, workspace_id: WID, source: 'calendly', contact_id: 5, deal_id: null, content: 'Kurz: Jana Weber', calendly_uri: 'https://api.calendly.com/scheduled_events/EV2/invitees/INV2', calendly_event_uri: null, cancelled_at: null, event_date: '2099-03-03', event_time: '10:00', event_tz: 'Europe/Berlin' },
      { id: 42, workspace_id: WID, source: 'calendly', contact_id: 5, deal_id: 12, content: 'Abgesagt', calendly_uri: 'https://api.calendly.com/scheduled_events/EV3/invitees/INV3', calendly_event_uri: null, cancelled_at: '2099-01-01T00:00:00.000Z', event_date: '2099-03-04', event_time: '10:00', event_tz: 'Europe/Berlin' },
      { id: 43, workspace_id: WID, source: 'calcom', contact_id: 5, deal_id: 12, content: 'Cal.com', calendly_uri: null, calcom_uid: 'uid-1', cancelled_at: null },
      { id: 44, workspace_id: 99, source: 'calendly', contact_id: 9, deal_id: null, content: 'Fremd', calendly_uri: 'https://api.calendly.com/scheduled_events/EV9/invitees/INV9', cancelled_at: null },
      { id: 45, workspace_id: WID, source: 'calendly', contact_id: 5, deal_id: 12, content: 'Ohne Namen', calendly_uri: null, cancelled_at: null },
    ],
  });
}
const pool = {
  query: async (sql, params = []) => {
    const q = String(sql).replace(/\s+/g, ' ').trim();
    state.calls.push({ sql: q, params });
    if (/FROM workspace_calendly c LEFT JOIN users u/.test(q)) return { rows: state.row && params[0] === WID ? [state.row] : [] };
    if (q === ENTRY || q === ENTRY + RULE) {
      if (q !== ENTRY && !state.seen) return { rows: [] };   // a stand-in cannot run the rule: the test says what it would find
      return { rows: state.activities.filter(a => a.id === params[0] && a.workspace_id === params[1] && a.source === 'calendly').map(a => ({ ...a })) };
    }
    if (q === MARK) {
      const a = state.activities.find(x => x.id === params[0] && x.workspace_id === params[1] && !x.cancelled_at);
      if (!a || state.webhookFirst) return { rows: [] };
      a.cancelled_at = '2099-02-02T02:02:02.000Z';
      return { rows: [{ cancelled_at: a.cancelled_at }] };
    }
    if (q === 'SELECT assigned_to FROM deals WHERE id=$1 AND workspace_id=$2') return { rows: state.deals.filter(d => d.id === params[0] && d.workspace_id === params[1]).map(d => ({ assigned_to: d.assigned_to })) };
    if (q === 'SELECT assigned_to FROM contacts WHERE id=$1 AND workspace_id=$2') return { rows: state.contacts.filter(c => c.id === params[0] && c.workspace_id === params[1]).map(c => ({ assigned_to: c.assigned_to })) };
    if (q === 'SELECT id, timezone FROM users WHERE id=$1 AND workspace_id=$2') return { rows: state.users.filter(u => u.id === params[0] && u.workspace_id === params[1]) };
    if (q.startsWith("INSERT INTO webhook_logs (workspace_id, source, status, payload, captured, contact_id, deal_id, error) VALUES ($1,'calendly',$2,$3,$4,$5,$6,$7)")) {
      state.logs.push({ workspace_id: params[0], status: params[1], payload: params[2] == null ? null : JSON.parse(params[2]), captured: JSON.parse(params[3]), contact_id: params[4], deal_id: params[5], error: params[6] });
      return { rows: [], rowCount: 1 };
    }
    throw new Error('unexpected SQL: ' + q);
  },
};
const notifications = { notify: () => {}, notifyUser: async (wid, actorId, userId, n) => { state.told.push({ wid, actorId, userId, ...n }); return true; } };

// A fake api.calendly.com: `plan` maps "METHOD path" (or just a path) to a reply or a function; every call is recorded.
let fetchCalls = [];
const realFetch = globalThis.fetch;
function fakeCalendly(plan) {
  fetchCalls = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    if (u.hostname === '127.0.0.1') return realFetch(url, init);   // the test client itself
    const method = init?.method || 'GET', body = init?.body ? JSON.parse(init.body) : undefined;
    fetchCalls.push({ path: u.pathname, method, headers: init?.headers, body });
    let r = plan[`${method} ${u.pathname}`] ?? plan[u.pathname] ?? { status: 404, body: { title: 'Resource Not Found', message: 'no such route' } };
    if (typeof r === 'function') r = r(u, body);
    if (r.throw) throw Object.assign(new TypeError('fetch failed'), { name: 'TypeError' });
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  };
}
const event   = (more = {}) => ({ status: 200, body: { resource: { uri: EV, status: 'active', start_time: '2099-03-02T08:00:00.000000Z', invitees_counter: { total: 1, active: 1, limit: 1 }, ...more } } });
const invitee = (more = {}) => ({ status: 200, body: { resource: { uri: INV, event: EV, status: 'active', rescheduled: false, new_invitee: null, cancel_url: 'https://calendly.com/cancellations/INV1', reschedule_url: 'https://calendly.com/reschedulings/INV1', ...more } } });
const DONE    = { status: 201, body: { resource: { canceled_by: 'Mara Kühn', reason: null, canceler_type: 'host', created_at: '2099-02-02T02:02:02.000000Z' } } };
const denied  = message => ({ status: 403, body: { title: 'Permission Denied', message } });
const OK = { [`GET ${EV_PATH}`]: event(), [`POST ${CANCEL_PATH}`]: DONE, [`GET ${INV_PATH}`]: invitee() };
const BASE = '/api/integrations/calendly';

let berlin, manila, held, owner;
const envSaved = {};
before(async () => {
  for (const k of ['SESSION_SECRET', 'CALCOM_ENCRYPTION_KEY', 'CALENDLY_API_URL']) { envSaved[k] = process.env[k]; delete process.env[k]; }
  process.env.SESSION_SECRET = 'route-test-secret';
  const as = user => serve({ [BASE]: loadRoute('calendly.js', { pool, notifications, user }) });
  // plain members: cancelling and moving are not an owner's or admin's matter. User 4 is the deal's assignee.
  berlin = await as({ id: 2, workspaceId: WID, role: 'member', timezone: 'Europe/Berlin' });
  manila = await as({ id: 4, workspaceId: WID, role: 'member', timezone: 'Asia/Manila' });
  held   = await as({ id: 2, workspaceId: WID, role: 'member', timezone: 'Europe/Berlin', ownOnly: true });
  owner  = await as({ id: 1, workspaceId: WID, role: 'owner', timezone: 'Europe/Berlin' });
});
after(async () => {
  for (const s of [berlin, manila, held, owner]) await s.close();
  globalThis.fetch = realFetch;
  for (const k of Object.keys(envSaved)) { if (envSaved[k] === undefined) delete process.env[k]; else process.env[k] = envSaved[k]; }
});
beforeEach(() => {
  reset();
  const calcom = require(path.join(ROOT, 'utils', 'calcom.js'));
  state.row = { id: 1, workspace_id: WID, token_sealed: calcom.sealKey(TOKEN), user_uri: 'https://api.calendly.com/users/A', cly_name: 'Mara Kühn', cly_email: 'mara@example.de', cly_timezone: 'Europe/Berlin', event_types: [], event_type_uri: null, connected_by: 1 };
  fakeCalendly(OK);
});

const SECRET_WORDS = /token_sealed|eyJraWQ|"v1\./;
const sqlOf  = re => state.calls.filter(c => re.test(c.sql));
const wrote  = () => state.calls.filter(c => /^(INSERT|UPDATE|DELETE)/.test(c.sql));
const asked  = () => fetchCalls.map(c => `${c.method} ${c.path}`);
const cancel = (server, body) => server.request('POST', BASE + '/cancel', body);
const link   = (server, id) => server.request('GET', BASE + '/reschedule-link' + (id === undefined ? '' : `?activity_id=${id}`));
const entry  = id => state.activities.find(a => a.id === id);

describe('POST /cancel: a Calendly meeting cancelled from the CRM', () => {
  test('one person on it: Calendly is asked how the event stands, cancels it with the reason, the entry is marked, the assignee told, the delivery logged', async () => {
    const r = await cancel(berlin, { activity_id: 40, reason: '  Kunde ist krank  ' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { success: true, activity: { id: 40, cancelled_at: '2099-02-02T02:02:02.000Z', calendly_uri: INV }, gone: false, told: 4 });
    assert.deepEqual(asked(), [`GET ${EV_PATH}`, `POST ${CANCEL_PATH}`]);
    assert.deepEqual(fetchCalls[1].body, { reason: 'Kunde ist krank' });
    assert.equal(fetchCalls[0].headers.Authorization, 'Bearer ' + TOKEN);
    assert.equal(entry(40).cancelled_at, '2099-02-02T02:02:02.000Z', 'marked, not removed');
    assert.equal(state.activities.length, 6);
    assert.deepEqual(state.told.map(t => [t.actorId, t.userId]), [[2, 4]], 'the deal\'s assignee, told by who cancelled');
    assert.equal(state.logs.length, 1);
    assert.deepEqual(state.logs[0].captured, { trigger: 'CANCELLED_FROM_CRM', uid: INV, title: entry(40).content, reason: 'Kunde ist krank', gone: false, cancelled_by: 2, contact_id: 5, deal_id: 12, told: 4 });
    assert.deepEqual([state.logs[0].status, state.logs[0].contact_id, state.logs[0].deal_id], ['success', 5, 12]);
    assert.deepEqual(state.logs[0].payload, { cancel: { event: EV, gone: false }, request: { activity_id: 40, reason: 'Kunde ist krank' } }, 'the event the entry kept is the one named');
    assert.doesNotMatch(JSON.stringify(r.body) + JSON.stringify(state.logs), SECRET_WORDS);
  });
  test('the entry is read before Calendly is asked anything, with the caller\'s workspace', async () => {
    await cancel(berlin, { activity_id: 40 });
    const read = state.calls.findIndex(c => c.sql === ENTRY), mark = state.calls.findIndex(c => c.sql === MARK);
    assert.ok(read > 0 && mark > read);
    assert.deepEqual(state.calls[read].params, [40, WID]);
    assert.deepEqual(state.calls[mark].params, [40, WID]);
    assert.deepEqual(fetchCalls[1].body, {}, 'no reason: an empty body');
  });
  test('an entry that kept no event URI: the booking\'s own URI names the event', async () => {
    fakeCalendly({ 'GET /scheduled_events/EV2': event({ uri: 'https://api.calendly.com/scheduled_events/EV2' }), 'POST /scheduled_events/EV2/cancellation': DONE });
    const r = await cancel(berlin, { activity_id: 41 });
    assert.equal(r.status, 200);
    assert.deepEqual(asked(), ['GET /scheduled_events/EV2', 'POST /scheduled_events/EV2/cancellation']);
    assert.equal(state.logs[0].payload.cancel.event, 'https://api.calendly.com/scheduled_events/EV2/invitees/INV2');
  });
  test('whoever cancels their own deal\'s meeting is not told about it', async () => {
    const r = await cancel(manila, { activity_id: 40 });
    assert.equal(r.status, 200); assert.equal(r.body.told, null);
    assert.deepEqual(state.told, []);
  });
  test('already cancelled or unknown at Calendly counts as done: the entry is marked, gone is true', async () => {
    const cases = [
      [{ [`GET ${EV_PATH}`]: event({ status: 'canceled' }) }, [`GET ${EV_PATH}`], 'the event is cancelled there: no cancellation is sent'],
      [{ [`GET ${EV_PATH}`]: event({ status: 'canceled', invitees_counter: { total: 3, active: 2, limit: 5 } }) }, [`GET ${EV_PATH}`], 'a cancelled event is done, however many people Calendly still counts on it'],
      [{ [`GET ${EV_PATH}`]: { status: 404, body: { title: 'Resource Not Found', message: 'x' } } }, [`GET ${EV_PATH}`], 'Calendly no longer knows the event'],
      [{ [`GET ${EV_PATH}`]: event(), [`POST ${CANCEL_PATH}`]: denied('Event is already canceled') }, [`GET ${EV_PATH}`, `POST ${CANCEL_PATH}`], 'cancelled between the two calls'],
      [{ [`GET ${EV_PATH}`]: event(), [`POST ${CANCEL_PATH}`]: { status: 404, body: { message: 'x' } } }, [`GET ${EV_PATH}`, `POST ${CANCEL_PATH}`], 'gone between the two calls'],
    ];
    for (const [plan, calls, why] of cases) {
      reset(); state.row = rowNow; fakeCalendly(plan);
      const r = await cancel(berlin, { activity_id: 40 });
      assert.deepEqual([r.status, r.body.gone, r.body.success], [200, true, true], why);
      assert.deepEqual(asked(), calls, why);
      assert.ok(entry(40).cancelled_at, why);
      assert.equal(state.logs[0].captured.gone, true);
    }
  });
  test('Calendly\'s own noes: a meeting that is over, and one this account may not cancel — nothing is marked, nobody told', async () => {
    fakeCalendly({ [`GET ${EV_PATH}`]: event(), [`POST ${CANCEL_PATH}`]: denied('Event in the past') });
    let r = await cancel(berlin, { activity_id: 40 });
    assert.deepEqual([r.status, r.body.code], [409, 'past']);
    fakeCalendly({ [`GET ${EV_PATH}`]: event(), [`POST ${CANCEL_PATH}`]: denied('You are not allowed to cancel this event') });
    r = await cancel(berlin, { activity_id: 40 });
    assert.deepEqual([r.status, r.body.code, r.body.detail], [409, 'cancel_refused', 'You are not allowed to cancel this event']);
    fakeCalendly({ [`GET ${EV_PATH}`]: { status: 403, body: { title: 'Permission Denied', message: 'You are not allowed to view this event' } } });
    r = await cancel(berlin, { activity_id: 40 });
    assert.deepEqual([r.status, r.body.code], [409, 'cancel_refused']);
    assert.deepEqual(asked(), [`GET ${EV_PATH}`], 'an event this account may not even see is not cancelled blind');
    assert.equal(entry(40).cancelled_at, null);
    assert.deepEqual([wrote(), state.told, state.logs], [[], [], []]);
  });
  test('more than one person on the event: NOT cancelled (it would be for all of them); the answer carries Calendly\'s page for this one booking', async () => {
    fakeCalendly({ ...OK, [`GET ${EV_PATH}`]: event({ invitees_counter: { total: 4, active: 3, limit: 10 } }) });
    let r = await cancel(berlin, { activity_id: 40, reason: 'x' });
    assert.deepEqual([r.status, r.body.code, r.body.invitees, r.body.cancel_url], [409, 'group', 3, 'https://calendly.com/cancellations/INV1']);
    assert.deepEqual(asked(), [`GET ${EV_PATH}`, `GET ${INV_PATH}`], 'no cancellation was sent');
    assert.equal(entry(40).cancelled_at, null);
    assert.deepEqual([wrote(), state.told, state.logs], [[], [], []]);
    // the page could not be read: the refusal stands, without an address
    fakeCalendly({ [`GET ${EV_PATH}`]: event({ invitees_counter: { total: 2, active: 2, limit: 2 } }), [`GET ${INV_PATH}`]: { status: 500, body: { message: 'boom' } } });
    r = await cancel(berlin, { activity_id: 40 });
    assert.deepEqual([r.status, r.body.code, r.body.cancel_url], [409, 'group', null]);
    // one active person among several that cancelled is a meeting of one
    fakeCalendly({ ...OK, [`GET ${EV_PATH}`]: event({ invitees_counter: { total: 5, active: 1, limit: 10 } }) });
    assert.equal((await cancel(berlin, { activity_id: 40 })).status, 200);
  });
  test('the connection\'s own failures are said as everywhere on this card, and nothing is marked', async () => {
    const cases = [
      [{ [`GET ${EV_PATH}`]: { throw: true } }, 502, 'unreachable'],
      [{ [`GET ${EV_PATH}`]: { status: 401, body: { title: 'Unauthenticated', message: 'The access token is invalid' } } }, 400, 'rejected'],
      [{ [`GET ${EV_PATH}`]: { status: 403, body: { title: 'Permission Denied', message: 'Insufficient scope', required_scopes: ['scheduled_events:read'] } } }, 400, 'scope'],
      [{ [`GET ${EV_PATH}`]: event(), [`POST ${CANCEL_PATH}`]: { status: 403, body: { title: 'Permission Denied', message: 'Insufficient scope', required_scopes: ['scheduled_events:write'] } } }, 400, 'scope'],
      [{ [`GET ${EV_PATH}`]: event(), [`POST ${CANCEL_PATH}`]: { status: 500, body: { title: 'Unknown', message: 'boom' } } }, 502, 'calendly_error'],
      [{ [`GET ${EV_PATH}`]: event(), [`POST ${CANCEL_PATH}`]: { throw: true } }, 502, 'unreachable'],
    ];
    for (const [plan, status, code] of cases) {
      fakeCalendly(plan);
      const r = await cancel(berlin, { activity_id: 40 });
      assert.deepEqual([r.status, r.body.code], [status, code]);
      assert.doesNotMatch(JSON.stringify(r.body), SECRET_WORDS);
    }
    assert.equal(entry(40).cancelled_at, null);
    assert.deepEqual([wrote(), state.told], [[], []]);
  });
  test('refused before Calendly is asked: no id, no such entry, another workspace\'s, not Calendly\'s, already cancelled', async () => {
    for (const [body, status, code] of [
      [{}, 400, 'activity'], [{ activity_id: 'abc' }, 400, 'activity'],
      [{ activity_id: 999 }, 404, 'not_found'], [{ activity_id: 44 }, 404, 'not_found'], [{ activity_id: 43 }, 404, 'not_found'], [{ activity_id: 45 }, 404, 'not_found'],
      [{ activity_id: 42 }, 409, 'cancelled'],
    ]) {
      const r = await cancel(berlin, body);
      assert.deepEqual([r.status, r.body.code], [status, code], JSON.stringify(body));
    }
    assert.deepEqual(fetchCalls, [], 'Calendly was never asked');
    assert.deepEqual(wrote(), []);
  });
  test('no connection, or a token that cannot be opened any more: said, and neither the entry nor Calendly is asked', async () => {
    state.row = null;
    let r = await cancel(berlin, { activity_id: 40 });
    assert.deepEqual([r.status, r.body.code], [404, 'not_connected']);
    state.row = { ...rowNow, token_sealed: 'v1.broken.broken.broken' };
    r = await cancel(berlin, { activity_id: 40 });
    assert.deepEqual([r.status, r.body.code], [409, 'reseal']);
    assert.deepEqual(sqlOf(/FROM activities/), []);
    assert.deepEqual(fetchCalls, []);
  });
  test('Calendly\'s webhook was faster than the mark: the cancellation still answers done, and the assignee is not told a second time', async () => {
    state.webhookFirst = true;
    const r = await cancel(berlin, { activity_id: 40 });
    assert.equal(r.status, 200); assert.equal(r.body.told, null);
    assert.ok(r.body.activity.cancelled_at);
    assert.deepEqual(state.told, []);
    assert.equal(state.logs.length, 1);
  });
});

describe('GET /reschedule-link: Calendly\'s own page for moving the booking', () => {
  test('asked from Calendly now, for the booking the entry is named by; nothing is written', async () => {
    const r = await link(berlin, 40);
    assert.deepEqual([r.status, r.body], [200, { url: 'https://calendly.com/reschedulings/INV1', activity_id: 40 }]);
    assert.deepEqual(asked(), [`GET ${INV_PATH}`]);
    assert.equal(fetchCalls[0].headers.Authorization, 'Bearer ' + TOKEN);
    assert.deepEqual(wrote(), []);
    assert.deepEqual(state.told, []);
    assert.doesNotMatch(JSON.stringify(r.body), SECRET_WORDS);
  });
  test('a booking that no longer stands at Calendly, or one Calendly names no page for: said, no address', async () => {
    for (const [reply, code] of [
      [invitee({ status: 'canceled' }), 'inactive'],
      [{ status: 404, body: { title: 'Resource Not Found', message: 'x' } }, 'inactive'],
      [{ status: 403, body: { title: 'Permission Denied', message: 'no' } }, 'inactive'],
      [invitee({ reschedule_url: undefined }), 'no_link'],
      [invitee({ reschedule_url: 'javascript:alert(1)' }), 'no_link'],
      [invitee({ reschedule_url: 'http://calendly.com/reschedulings/INV1' }), 'no_link'],
    ]) {
      fakeCalendly({ [`GET ${INV_PATH}`]: reply });
      const r = await link(berlin, 40);
      assert.deepEqual([r.status, r.body.code, r.body.url], [409, code, undefined], code);
    }
    assert.deepEqual(wrote(), []);
  });
  test('the connection\'s own failures', async () => {
    for (const [reply, status, code] of [
      [{ throw: true }, 502, 'unreachable'],
      [{ status: 401, body: { message: 'bad token' } }, 400, 'rejected'],
      [{ status: 403, body: { message: 'Insufficient scope', required_scopes: ['scheduled_events:read'] } }, 400, 'scope'],
      [{ status: 500, body: { message: 'boom' } }, 502, 'calendly_error'],
    ]) {
      fakeCalendly({ [`GET ${INV_PATH}`]: reply });
      const r = await link(berlin, 40);
      assert.deepEqual([r.status, r.body.code], [status, code]);
    }
  });
  test('refused before Calendly is asked: no id, no such entry, another workspace\'s, not Calendly\'s, already cancelled; no connection', async () => {
    for (const [id, status, code] of [[undefined, 400, 'activity'], ['x', 400, 'activity'], [999, 404, 'not_found'], [44, 404, 'not_found'], [43, 404, 'not_found'], [42, 409, 'cancelled']]) {
      const r = await link(berlin, id);
      assert.deepEqual([r.status, r.body.code], [status, code], String(id));
    }
    state.row = null;
    const r = await link(berlin, 40);
    assert.deepEqual([r.status, r.body.code], [404, 'not_connected']);
    assert.deepEqual(fetchCalls, []);
  });
});

describe('who may: everyone — and a member held to their own only for a meeting they see', () => {
  test('owner, and a member of a workspace without the switch: the entry is read by exactly this statement, no rule, no extra value', async () => {
    for (const server of [owner, berlin]) {
      state.calls = [];
      await link(server, 40);
      const read = sqlOf(/FROM activities/);
      assert.deepEqual(read.map(c => [c.sql, c.params]), [[ENTRY, [40, WID]]]);
    }
  });
  test('a held member: the read carries the rule (the meeting follows its deal, else its contact) with the member last', async () => {
    assert.equal((await link(held, 40)).status, 200);
    assert.equal((await cancel(held, { activity_id: 40 })).status, 200);
    assert.deepEqual(sqlOf(/FROM activities/).map(c => [c.sql, c.params]), [[ENTRY + RULE, [40, WID, 2]], [ENTRY + RULE, [40, WID, 2]]]);
    assert.match(RULE, /^ AND \(CASE WHEN activities\.deal_id IS NOT NULL THEN EXISTS .* WHEN activities\.contact_id IS NOT NULL THEN EXISTS .* ELSE true END\)$/);
  });
  test('somebody else\'s meeting is answered like one that is not there, and Calendly is never asked', async () => {
    state.seen = false;
    const a = await cancel(held, { activity_id: 40, reason: 'x' });
    const b = await link(held, 40);
    assert.deepEqual([a.status, a.body.code, b.status, b.body.code], [404, 'not_found', 404, 'not_found']);
    assert.deepEqual(a.body, (await cancel(berlin, { activity_id: 999 })).body, 'word for word the answer for an id that does not exist');
    assert.deepEqual(fetchCalls, []);
    assert.deepEqual(wrote(), []);
    assert.equal(entry(40).cancelled_at, null);
  });
});

// the connection row as beforeEach builds it, for the tests that reset inside a loop
let rowNow;
beforeEach(() => { rowNow = state.row; });
