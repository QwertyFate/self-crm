// ROUTE tests for POST /api/contacts/bulk/assign (BULK_EDIT_CHANGES Part 1, 2026-12-08): the contacts ticked on the
// Contacts page go to one member of the team, or to nobody, in one statement.
//
// The real route on a throwaway server. The database is a stand-in that knows the workspace's members and contacts,
// records every statement and REFUSES any statement it does not know — so the tests also show what is NOT asked:
// no Engine event, no notification, nothing but the member's lookup and the one UPDATE. What the UPDATE selects on
// real rows (the list of ids as one parameter, the member's rule) is shown on a real Postgres (the log names the
// harness).
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { loadRoute, serve } = require('../helpers/load-route');
const { read } = require('../helpers/client-fn');

const MEMBER = 'SELECT id, name FROM users WHERE id=$1 AND workspace_id=$2';
const UPDATE = 'UPDATE contacts SET assigned_to=$1, updated_at=NOW() WHERE workspace_id=$2 AND id = ANY($3::int[])';
const RULE = n => ` AND (contacts.assigned_to = $${n} OR contacts.contact_type = 'supplier' OR EXISTS (SELECT 1 FROM deals vd WHERE vd.contact_id = contacts.id AND vd.assigned_to = $${n}))`;

// Workspace 7: Anna (12, member), Ben (13, member), Olga (1, owner). Workspace 8: Zed (30).
const state = { users: [], contacts: [], deals: [], asked: [], notified: [], broken: null };
const pool = { query: async (sql, p) => {
  const t = String(sql).replace(/\s+/g, ' ').trim();
  state.asked.push([t, p]);
  if (state.broken && state.broken(t)) throw new Error('the database is away');
  if (t === MEMBER) return { rows: state.users.filter(u => u.id === p[0] && u.workspace_id === p[1]).map(u => ({ id: u.id, name: u.name })) };
  if (t === UPDATE || t === UPDATE + RULE(4)) {
    const sees = c => t === UPDATE || c.assigned_to === p[3] || c.contact_type === 'supplier' || state.deals.some(d => d.contact_id === c.id && d.assigned_to === p[3]);
    const hit = state.contacts.filter(c => c.workspace_id === p[1] && p[2].includes(c.id) && sees(c));
    hit.forEach(c => { c.assigned_to = p[0]; c.touched++; });
    return { rows: [], rowCount: hit.length };
  }
  throw new Error(`a statement nobody expected: ${t}`);
} };

const OWNER = { id: 1, workspaceId: 7, role: 'owner' }, ADMIN = { id: 2, workspaceId: 7, role: 'admin' }, FREE = { id: 13, workspaceId: 7, role: 'member' };
const HELD = { id: 13, workspaceId: 7, role: 'member', ownOnly: true };
const assign = async (body, user = OWNER) => {
  const server = await serve({ '/api/contacts': loadRoute('contacts.js', { pool, user, notify: (...a) => state.notified.push(a) }) });
  try { return await server.request('POST', '/api/contacts/bulk/assign', body); } finally { await server.close(); }
};
const who = () => Object.fromEntries(state.contacts.map(c => [c.id, c.assigned_to]));
const touched = () => state.contacts.filter(c => c.touched).map(c => c.id);

beforeEach(() => Object.assign(state, { asked: [], notified: [], broken: null,
  users: [{ id: 1, workspace_id: 7, name: 'Olga' }, { id: 12, workspace_id: 7, name: 'Anna <b>' }, { id: 13, workspace_id: 7, name: 'Ben' }, { id: 30, workspace_id: 8, name: 'Zed' }],
  contacts: [{ id: 5, workspace_id: 7, assigned_to: 13, contact_type: 'contact', touched: 0 }, { id: 6, workspace_id: 7, assigned_to: null, contact_type: 'contact', touched: 0 },
             { id: 8, workspace_id: 7, assigned_to: 1, contact_type: 'contact', touched: 0 }, { id: 9, workspace_id: 7, assigned_to: 1, contact_type: 'supplier', touched: 0 },
             { id: 10, workspace_id: 7, assigned_to: 12, contact_type: 'contact', touched: 0 }, { id: 90, workspace_id: 8, assigned_to: 30, contact_type: 'contact', touched: 0 }],
  deals: [{ id: 1, contact_id: 8, assigned_to: 13 }] }));

describe('POST /api/contacts/bulk/assign: the ticked contacts go to one member', () => {
  test('all of them, in one statement: the member is looked up, then one UPDATE with the ids as one value', async () => {
    const r = await assign({ contactIds: [5, 6, 8], assigned_to: 12 });
    assert.deepEqual([r.status, r.body], [200, { updated: 3, assigned_to: 12, assigned_to_name: 'Anna <b>' }]);
    assert.deepEqual(who(), { 5: 12, 6: 12, 8: 12, 9: 1, 10: 12, 90: 30 }, 'the three, and no other');
    assert.deepEqual(state.asked, [[MEMBER, [12, 7]], [UPDATE, [12, 7, [5, 6, 8]]]]);
  });
  test('to nobody: null — no member to look up, one UPDATE', async () => {
    const r = await assign({ contactIds: [5, 8, 10], assigned_to: null });
    assert.deepEqual([r.status, r.body], [200, { updated: 3, assigned_to: null, assigned_to_name: null }]);
    assert.deepEqual(who(), { 5: null, 6: null, 8: null, 9: 1, 10: null, 90: 30 });
    assert.deepEqual(state.asked, [[UPDATE, [null, 7, [5, 8, 10]]]]);
  });
  test('ids and the member as their digits (what a form sends) are the same; an id named twice counts once', async () => {
    const r = await assign({ contactIds: ['5', 6, '6', 5, '8'], assigned_to: '13' });
    assert.deepEqual([r.status, r.body.updated, r.body.assigned_to], [200, 3, 13]);
    assert.deepEqual(state.asked, [[MEMBER, [13, 7]], [UPDATE, [13, 7, [5, 6, 8]]]]);
  });
  test('one contact, and a supplier (the same table): the same', async () => {
    assert.deepEqual((await assign({ contactIds: [9], assigned_to: 12 })).body, { updated: 1, assigned_to: 12, assigned_to_name: 'Anna <b>' });
    assert.equal(who()[9], 12);
  });
  test('a contact that is gone or is another workspace\'s is not among the changed ones, and the answer says how many were', async () => {
    const r = await assign({ contactIds: [5, 90, 404], assigned_to: 12 });
    assert.deepEqual([r.status, r.body.updated], [200, 1]);
    assert.deepEqual([who()[5], who()[90]], [12, 30], 'the other workspace\'s contact keeps its assignee');
    assert.deepEqual(state.asked[1], [UPDATE, [12, 7, [5, 90, 404]]], 'the workspace of who asks is part of the statement');
    assert.deepEqual((await assign({ contactIds: [90, 404], assigned_to: 12 })).body.updated, 0);
  });
  test('nothing else happens: nobody is notified, and the database is asked nothing else (the Engine is not told)', async () => {
    await assign({ contactIds: [5, 6], assigned_to: 12 });
    assert.deepEqual([state.notified, state.asked.length], [[], 2]);
  });
});

describe('POST /api/contacts/bulk/assign: who they go to must be a member of this workspace', () => {
  test('a member of another workspace, or nobody with that id: 400, nothing is written', async () => {
    for (const assigned_to of [30, 404]) {
      state.asked = [];
      const r = await assign({ contactIds: [5, 6], assigned_to });
      assert.deepEqual([r.status, r.body], [400, { error: 'That person is not a member of this workspace.', code: 'assignee' }], String(assigned_to));
      assert.deepEqual(state.asked, [[MEMBER, [assigned_to, 7]]], 'only the lookup');
    }
    assert.deepEqual(touched(), []);
  });
  test('it must be SAID: a request without it, or with something that is no id, changes nothing and asks the database nothing', async () => {
    const bodies = [{ contactIds: [5, 6] }, ...[undefined, '', 0, '0', 'abc', '12abc', '12 OR 1=1', -12, 1.5, '1.5', '012', [12], { id: 12 }, true, false, 'null', '99999999999'].map(assigned_to => ({ contactIds: [5, 6], assigned_to }))];
    for (const body of bodies) {
      const r = await assign(body);
      assert.deepEqual([r.status, r.body], [400, { error: 'assigned_to must be a member of this workspace, or null for nobody', code: 'assignee' }], JSON.stringify(body));
    }
    assert.deepEqual([state.asked, touched()], [[], []]);
  });
});

describe('POST /api/contacts/bulk/assign: what is no list of contact ids', () => {
  test('refused whole — one bad entry is enough — and nothing reaches the database', async () => {
    const lists = [undefined, null, 'x', 5, {}, { 0: 5 }, [], [5, 'abc'], [5, -1], [5, 0], [5, 1.5], [5, null], [[5]], [5, {}], [5, true], ['5 OR 1=1'], ['5; DROP TABLE contacts'], [5, '06'], [5, 99999999999]];
    for (const contactIds of lists) {
      const r = await assign({ contactIds, assigned_to: 12 });
      assert.deepEqual([r.status, r.body], [400, { error: 'contactIds must be a list of contact ids', code: 'ids' }], JSON.stringify(contactIds));
    }
    assert.deepEqual([state.asked, touched()], [[], []]);
  });
  test('a request with no body at all: the same refusal', async () => {
    const r = await assign(undefined);
    assert.deepEqual([r.status, r.body.code, state.asked], [400, 'ids', []]);
  });
});

describe('POST /api/contacts/bulk/assign: who may', () => {
  for (const user of [OWNER, ADMIN, FREE]) test(`${user.role}: every contact of the workspace, the statement without a rule`, async () => {
    const r = await assign({ contactIds: [5, 6, 8, 9, 10], assigned_to: 12 }, user);
    assert.deepEqual([r.status, r.body.updated], [200, 5]);
    assert.deepEqual(state.asked[1], [UPDATE, [12, 7, [5, 6, 8, 9, 10]]]);
  });
  test('a member held to their own: the statement carries the rule with their id — only what they see changes', async () => {
    const r = await assign({ contactIds: [5, 6, 8, 9, 10], assigned_to: 12 }, HELD);
    assert.deepEqual([r.status, r.body.updated], [200, 3]);
    assert.deepEqual(state.asked[1], [UPDATE + RULE(4), [12, 7, [5, 6, 8, 9, 10], 13]]);
    assert.deepEqual(who(), { 5: 12, 6: null, 8: 12, 9: 12, 10: 12, 90: 30 }, 'their own (5), one they see through their deal (8), a supplier (9) — not the unassigned one (6); 10 was Anna\'s already and is not theirs');
    assert.deepEqual(touched(), [5, 8, 9]);
  });
  test('…and to nobody too: the rule is the fourth value there as well', async () => {
    const r = await assign({ contactIds: [5, 6], assigned_to: null }, HELD);
    assert.deepEqual([r.body.updated, state.asked], [1, [[UPDATE + RULE(4), [null, 7, [5, 6], 13]]]]);
  });
});

describe('POST /api/contacts/bulk/assign: when the database fails', () => {
  test('the answer is an error and no contact was changed', async () => {
    state.broken = t => t.startsWith('UPDATE');
    const r = await assign({ contactIds: [5, 6], assigned_to: 12 });
    assert.deepEqual([r.status, touched()], [500, []]);
  });
});

describe('how the route is written', () => {
  const route = read('routes/contacts.js');
  const body = route.slice(route.indexOf("router.post('/bulk/assign'"), route.indexOf('module.exports = router;'));
  test('one UPDATE; the ids are one parameter and nothing a caller sent is part of the text', () => {
    assert.equal(body.split('pool.query(').length - 1, 2, 'the member\'s lookup and the UPDATE');
    assert.ok(body.includes('`' + UPDATE + "${visibility.contacts(req, params, 'contacts')}`"), 'the only thing put into the text is the route\'s own rule');
    assert.ok(body.includes('const params = [member ? member.id : null, req.workspaceId, ids];'));
    assert.equal((body.match(/\$\{/g) || []).length, 1);
  });
  test('it touches the assignee and the time of the change, nothing else — not what the Engine counts', () => {
    assert.equal(/akte_version|fireContact|notify\(/.test(body), false);
    assert.match(UPDATE, /^UPDATE contacts SET assigned_to=\$1, updated_at=NOW\(\) WHERE/);
  });
  test('the member is checked before anything is written', () => {
    assert.ok(body.indexOf(MEMBER) > 0 && body.indexOf(MEMBER) < body.indexOf('UPDATE contacts'));
    assert.ok(body.indexOf("code: 'ids'") < body.indexOf(MEMBER) && body.indexOf("code: 'assignee'") < body.indexOf(MEMBER));
  });
  test('no other route can take the request: there is no POST /:id above it', () => {
    assert.equal(/router\.post\('\/:id'/.test(route), false);
    assert.match(route, /POST {3}\/bulk\/assign {19}\{ contactIds: \[\.\.\.\], assigned_to: id \| null \}/, 'named in the file\'s list of endpoints');
  });
});
