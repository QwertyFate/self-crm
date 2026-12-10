// The workflow step "Assign the deal" (CUSTOMER_JOURNEY_CHANGES Part 30, 2026-12-10).
//
// WHY. The user's case: when a contact gets another assignee, every deal of that contact should get that assignee
// too. Part 29 made the start ("A contact's assignee changes", for every deal of the contact); this is the step
// that does it. It gives the deal to whoever the deal's contact is assigned to (also to nobody), or to one member.
//
// Here: what the route saves for such a box, and the real doAssign (sliced out of utils/journey-run.js) against a
// stand-in database. The whole chain on a real database is named in the log.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceFn, sliceConst } = require('../helpers/client-fn');
const { loadRoute } = require('../helpers/load-route');

const runSrc = read('utils/journey-run.js');
const routeSrc = read('routes/journey.js');
const pool = { query: async () => ({ rows: [], rowCount: 0 }) };
const boxes = loadRoute('journey.js', { pool }).boxes;

describe('what is saved for an "Assign the deal" box', () => {
  test('it is one of the kinds of step, between the move and the wait', () => {
    assert.deepEqual(boxes.ACTIONS, ['call', 'email', 'whatsapp', 'sms', 'task', 'move', 'assign', 'wait', 'branch', 'router']);
  });
  test('to the contact\'s assignee, or to one member — and it needs no title: it is named by whom the deal goes to', () => {
    assert.deepEqual(boxes.actionOf('assign', { config: { to: 'contact' } }, 'Europe/Berlin'), { title: '', body: '', wait: 0, config: { to: 'contact' } });
    assert.deepEqual(boxes.actionOf('assign', { config: { to: 'member', user_id: 7 }, wait_minutes: 30 }, 'Europe/Berlin'), { title: '', body: '', wait: 30, config: { to: 'member', user_id: 7 } });
    assert.deepEqual(boxes.actionOf('assign', { title: ' An Tom ', config: { to: 'member', user_id: 7 } }, null).title, 'An Tom');
  });
  test('only what belongs to it is kept: a person sent beside "contact" is left out, nothing else rides along', () => {
    assert.deepEqual(boxes.actionOf('assign', { config: { to: 'contact', user_id: 7, stage_id: 31, footer: true, tz: 'x' } }, 'Europe/Berlin').config, { to: 'contact' });
    assert.deepEqual(boxes.actionOf('assign', { config: { to: 'member', user_id: 7, stage_id: 31 } }, 'Europe/Berlin').config, { to: 'member', user_id: 7 });
  });
  test('anything else is refused: no "to", a member without a person, a person that is no id, a word nobody knows', () => {
    for (const config of [undefined, null, {}, { to: 'member' }, { to: 'member', user_id: '7' }, { to: 'member', user_id: 0 }, { to: 'member', user_id: -3 }, { to: 'member', user_id: 1.5 }, { to: 'nobody' }, { to: 'owner' }, { user_id: 7 }, 'contact']) {
      assert.deepEqual(boxes.actionOf('assign', { config }, 'Europe/Berlin'), { code: 'user' }, JSON.stringify(config));
    }
  });
  test('the member must be one of this workspace; the contact\'s assignee names nobody to look up', async () => {
    const own = new Set([7]);
    const db = { calls: [], query: async (sql, p) => { db.calls.push({ sql, p }); return { rows: p[1].filter(id => own.has(id)).map(id => ({ id })) }; } };
    assert.equal(await boxes.foreignRefs(db, 3, 'assign', { to: 'member', user_id: 7 }), null);
    assert.equal(await boxes.foreignRefs(db, 3, 'assign', { to: 'member', user_id: 99 }), 'user');
    assert.deepEqual(db.calls.map(c => [c.sql, c.p]), [['SELECT id FROM users WHERE workspace_id = $1 AND id = ANY($2::int[])', [3, [7]]], ['SELECT id FROM users WHERE workspace_id = $1 AND id = ANY($2::int[])', [3, [99]]]]);
    db.calls.length = 0;
    assert.equal(await boxes.foreignRefs(db, 3, 'assign', { to: 'contact' }), null);
    assert.deepEqual(db.calls, []);
    assert.equal(boxes.ERRORS.user[0], 400);
  });
  test('the other kinds are as they were: a move still needs its stage, a task its title', () => {
    assert.deepEqual(boxes.actionOf('move', { config: { stage_id: 31 } }, 'Europe/Berlin').config, { stage_id: 31 });
    assert.deepEqual(boxes.actionOf('move', { config: { to: 'contact' } }, 'Europe/Berlin'), { code: 'stage' });
    assert.deepEqual(boxes.actionOf('task', { config: { to: 'contact' } }, 'Europe/Berlin'), { code: 'title' });
  });
});

// The real doAssign with a database that answers what it is asked and remembers what was written.
function world({ users = [{ id: 3, name: 'Lena Vogt', workspace_id: 1 }, { id: 7, name: 'Tom Hahn', workspace_id: 1 }, { id: 50, name: 'Fremd', workspace_id: 2 }], noteFails = false } = {}) {
  const calls = [], told = [];
  const db = { query: async (sql, p) => {
    const t = String(sql).replace(/\s+/g, ' ').trim(); calls.push({ sql: t, p });
    if (t.startsWith('SELECT id, name FROM users')) return { rows: users.filter(u => u.id === p[0] && u.workspace_id === p[1]).map(u => ({ id: u.id, name: u.name })) };
    if (t.startsWith('INSERT INTO activities') && noteFails) throw new Error('no notes today');
    return { rows: [], rowCount: 1 };
  } };
  const doAssign = new Function('console', `${sliceFn(runSrc, 'doAssign', 'journey-run.js')}\nreturn doAssign;`)({ error: () => {} });
  const tell = { notifyUser: async (...a) => { told.push(a); } };
  const x = (more = {}) => ({ workspace_id: 1, deal_id: 60, deal_title: 'Dachsanierung', contact_id: 10, assigned_to: 3, contact_assigned_to: 7, flow_name: 'Zuständigkeit folgt', config: { to: 'contact' }, ...more });
  const writes = () => calls.filter(c => /^(UPDATE|INSERT|DELETE)/.test(c.sql));
  return { db, calls, told, doAssign, tell, x, writes };
}

describe('the step runs: the deal goes to whoever its contact is assigned to', () => {
  test('the contact has another assignee: the deal gets that person — one write, in this workspace, by the deal\'s id', async () => {
    const w = world();
    assert.deepEqual(await w.doAssign(w.db, w.x(), w.tell), { status: 'done', detail: 'Tom Hahn' });
    const up = w.writes()[0];
    assert.equal(up.sql, 'UPDATE deals SET assigned_to = $3, updated_at = NOW() WHERE id = $1 AND workspace_id = $2');
    assert.deepEqual(up.p, [60, 1, 7]);
    assert.equal(w.writes().filter(c => c.sql.startsWith('UPDATE')).length, 1);
  });
  test('it is written down on the deal, and the new person is told — like after an assignment by hand', async () => {
    const w = world();
    await w.doAssign(w.db, w.x(), w.tell);
    const note = w.writes().find(c => c.sql.startsWith('INSERT INTO activities'));
    assert.match(note.sql, /VALUES \(\$1,\$2,\$3,'note',\$4,NULL,'journey'\)/);
    assert.deepEqual(note.p, [1, 10, 60, 'Workflow · Deal zugewiesen an Tom Hahn\n\nWorkflow: Zuständigkeit folgt']);
    assert.equal(w.told.length, 1);
    const [wid, from, to, what] = w.told[0];
    assert.deepEqual([wid, from, to], [1, null, 7]);
    assert.deepEqual(what, { type: 'deal_updated', category: 'deals', title: 'Deal assigned to you: Dachsanierung', body: 'Workflow „Zuständigkeit folgt“', entityType: 'deal', entityId: 60 });
  });
  test('the contact is assigned to nobody: the deal becomes unassigned too, and nobody is told', async () => {
    const w = world();
    assert.deepEqual(await w.doAssign(w.db, w.x({ contact_assigned_to: null }), w.tell), { status: 'done', detail: 'deal_unassigned' });
    assert.deepEqual(w.writes()[0].p, [60, 1, null]);
    assert.equal(w.calls.some(c => c.sql.startsWith('SELECT id, name FROM users')), false, 'nobody to look up');
    assert.match(w.writes()[1].p[3], /^Workflow · Zuweisung des Deals entfernt\n\nWorkflow: /);
    assert.deepEqual(w.told, []);
  });
  test('the deal has that person already (or nobody, as the contact): nothing is written, nothing is said', async () => {
    for (const more of [{ assigned_to: 7 }, { assigned_to: '7', contact_assigned_to: 7 }, { assigned_to: null, contact_assigned_to: null }]) {
      const w = world();
      assert.deepEqual(await w.doAssign(w.db, w.x(more), w.tell), { status: 'skipped', detail: 'same_assignee' }, JSON.stringify(more));
      assert.deepEqual(w.writes(), []); assert.deepEqual(w.told, []);
    }
  });
  test('a deal without a contact has nobody to follow: skipped, untouched', async () => {
    const w = world();
    assert.deepEqual(await w.doAssign(w.db, w.x({ contact_id: null, contact_assigned_to: null }), w.tell), { status: 'skipped', detail: 'no_contact' });
    assert.deepEqual(w.calls, []);
  });
  test('the contact\'s assignee is no member of this workspace (any more): failed, the deal keeps who it has', async () => {
    const w = world();
    assert.deepEqual(await w.doAssign(w.db, w.x({ contact_assigned_to: 50 }), w.tell), { status: 'failed', detail: 'member_gone' });
    assert.deepEqual(w.writes(), []);
    assert.deepEqual(w.calls[0].p, [50, 1], 'looked up in the deal\'s workspace');
  });
});

describe('the step runs: the deal goes to one member', () => {
  test('whoever the contact is assigned to, the deal goes to that member', async () => {
    const w = world();
    assert.deepEqual(await w.doAssign(w.db, w.x({ assigned_to: null, contact_assigned_to: 3, config: { to: 'member', user_id: 7 } }), w.tell), { status: 'done', detail: 'Tom Hahn' });
    assert.deepEqual(w.writes()[0].p, [60, 1, 7]);
    assert.equal(w.told[0][2], 7);
  });
  test('also a deal without a contact', async () => {
    const w = world();
    assert.equal((await w.doAssign(w.db, w.x({ contact_id: null, contact_assigned_to: null, config: { to: 'member', user_id: 7 } }), w.tell)).status, 'done');
    assert.deepEqual(w.writes()[1].p.slice(0, 3), [1, null, 60]);
  });
  test('the member left, or was never of this workspace: failed, nothing written', async () => {
    for (const user_id of [99, 50]) {
      const w = world();
      assert.deepEqual(await w.doAssign(w.db, w.x({ config: { to: 'member', user_id } }), w.tell), { status: 'failed', detail: 'member_gone' });
      assert.deepEqual(w.writes(), []);
    }
  });
  test('the deal is theirs already: skipped', async () => {
    const w = world();
    assert.deepEqual(await w.doAssign(w.db, w.x({ assigned_to: 7, config: { to: 'member', user_id: 7 } }), w.tell), { status: 'skipped', detail: 'same_assignee' });
  });
  test('a box saved with settings nobody knows does nothing', async () => {
    for (const config of [{}, null, { to: 'nobody' }, { to: 'member' }]) {
      const w = world();
      const out = await w.doAssign(w.db, w.x({ config }), w.tell);
      assert.ok(out.status === 'skipped' || out.status === 'failed', JSON.stringify(config));
      assert.deepEqual(w.writes(), []);
    }
  });
});

describe('what must not stop it, and how it is wired', () => {
  test('the note or the telling failing does not undo the assignment', async () => {
    const w = world({ noteFails: true });
    const tell = { notifyUser: async () => { throw new Error('bell broken'); } };
    assert.deepEqual(await w.doAssign(w.db, w.x(), tell), { status: 'done', detail: 'Tom Hahn' });
    assert.deepEqual(w.writes()[0].p, [60, 1, 7]);
    assert.deepEqual(await world().doAssign(world().db, world().x(), {}), { status: 'done', detail: 'Tom Hahn' }, 'nobody to tell is fine too');
  });
  test('the engine runs it for a box of that kind, with the deal\'s and the contact\'s assignee at hand', () => {
    assert.match(runSrc, /x\.kind === 'move' \? await doMove\(pool, x, tell\) : x\.kind === 'assign' \? await doAssign\(pool, x, tell\) :/);
    assert.match(runSrc, /d\.title AS deal_title, d\.stage_id, d\.contact_id, d\.assigned_to,/);
    assert.match(runSrc, /c\.assigned_to AS contact_assigned_to/);
  });
  test('the page, the assistant and the plan view know the kind too', () => {
    const page = read('public/js/journey.js');
    assert.match(page, /^const JOURNEY_ACTIONS = \['call', 'email', 'whatsapp', 'sms', 'task', 'move', 'assign', 'wait', 'branch', 'router'\];/m);
    assert.deepEqual(require('../../utils/assistant-tools').KINDS, boxes.ACTIONS);
    assert.equal(require('../../utils/journey-create').LABELS.assign, 'Assign the deal');
    assert.match(read('utils/assistant-prompt.js'), /^- assign: the deal is given to somebody\. config is \{ "to": "contact" \}.* or \{ "to": "member", "user_id": … \}/m);
    assert.match(read('public/style.css'), /^\[data-kind="assign"\]\s+\{ --jr-c: var\(--violet\);/m);
  });
  test('every word the step says is in both languages; what it answers has its sentence', () => {
    const dict = new Function(sliceConst('public/js/core.js', 'TRANSLATIONS').replace(/^[^{]*/, 'return '))();
    for (const k of ['jr_kind_assign', 'jr_assign_to', 'jr_assign_contact', 'jr_f_who', 'jr_opt_who_contact', 'jr_who_hint', 'jr_person_gone', 'jr_err_who', 'jr_d_no_contact', 'jr_d_member_gone', 'jr_d_same_assignee', 'jr_d_deal_unassigned'])
      for (const lang of ['en', 'de']) assert.equal(typeof dict[lang][k], 'string', `${lang}.${k}`);
    const details = new Function(`${sliceConst('public/js/journey.js', 'JOURNEY_DETAILS')} return JOURNEY_DETAILS;`)();
    for (const d of ['no_contact', 'member_gone', 'same_assignee', 'deal_unassigned']) assert.ok(Object.hasOwn(details, d), d);
    for (const k of Object.keys(dict.de).filter(k => /^jr_(kind_assign|assign_|f_who|opt_who|who_hint|person_gone|err_who|d_member_gone|d_same_assignee|d_deal_unassigned)/.test(k))) assert.doesNotMatch(dict.de[k], /\b(du|dein|deine|Sie|Ihre?)\b/, k);
    assert.match(routeSrc, /if \(kind === 'assign'\) return config\.to === 'member' && \(await foreignIds\(db, 'users', wid, \[config\.user_id\]\)\)\.length \? 'user' : null;/);
  });
});
