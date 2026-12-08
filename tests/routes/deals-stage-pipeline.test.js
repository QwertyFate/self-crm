// ROUTE tests for PATCH /api/deals/:id/stage (DEALS_BOARD_CHANGES Part 1, 2026-12-08): a deal's stage is one of its
// own pipeline's. The Deals board can now show the columns of every pipeline at once, so the rule cannot live in the
// screen alone: until now the route wrote whatever stage id it was sent.
//
// The real route on a throwaway server; the database is a stand-in that knows which stage is in which pipeline and
// records every statement, so the tests see what is asked, in which order, and what is NOT asked after a refusal.
// What the check's SQL selects on real rows is shown on a real Postgres (the log names the harness).
const { test, describe, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadRoute, serve, ROOT } = require('../helpers/load-route');
const { read } = require('../helpers/client-fn');

const READ  = 'SELECT stage_id, contact_id, title FROM deals WHERE id=$1 AND workspace_id=$2';
const CHECK = 'SELECT 1 FROM pipeline_stages ps JOIN deals d ON d.pipeline_id = ps.pipeline_id WHERE ps.id=$1 AND d.id=$2 AND d.workspace_id=$3';
const WRITE = 'UPDATE deals SET stage_id=$1, updated_at=NOW() WHERE id=$2 AND workspace_id=$3';
const RULE  = n => ` AND (deals.assigned_to = $${n} OR (deals.assigned_to IS NULL AND EXISTS (SELECT 1 FROM contacts vc WHERE vc.id = deals.contact_id AND vc.assigned_to = $${n})))`;

// Workspace 7: pipeline 3 (stages 30, 31, 32) and pipeline 4 (stages 40, 41). Workspace 8: pipeline 9 (stage 90).
const state = { deals: [], stages: [], engine: null, asked: [], notified: [] };
const seen = (d, t, p) => !/assigned_to = \$/.test(t) || d.assigned_to === p[p.length - 1];   // the member's rule, when the statement carries it
const pool = { query: async (sql, p) => {
  const t = String(sql).replace(/\s+/g, ' ').trim();
  state.asked.push([t, p]);
  const deal = (id, ws) => state.deals.find(d => d.id === Number(id) && d.workspace_id === ws && seen(d, t, p));
  if (t.startsWith(READ)) { const d = deal(p[0], p[1]); return { rows: d ? [{ stage_id: d.stage_id, contact_id: d.contact_id, title: d.title }] : [] }; }
  if (t === CHECK) {
    const stage = state.stages.find(s => s.id === Number(p[0])), d = state.deals.find(x => x.id === Number(p[1]) && x.workspace_id === p[2]);
    return { rows: stage && d && stage.pipeline_id === d.pipeline_id ? [{ '?column?': 1 }] : [] };
  }
  if (t.startsWith(WRITE)) { const d = deal(p[1], p[2]); if (!d) return { rows: [], rowCount: 0 }; d.stage_id = p[0] === null ? null : Number(p[0]); return { rows: [], rowCount: 1 }; }
  if (t.includes('FROM workspace_engine')) return { rows: state.engine ? [state.engine] : [] };
  if (t.includes('FROM pipeline_stages')) return { rows: [{ name: 'A stage' }] };   // the Engine's own look at the stage's name
  if (t.includes('INSERT INTO engine_deliveries')) return { rows: [{ id: 300 }] };
  return { rows: [], rowCount: 0 };
} };

const OWNER = { id: 1, workspaceId: 7, role: 'owner' };
const HELD  = { id: 12, workspaceId: 7, role: 'member', ownOnly: true };
let engine, fetched;
const move = async (id, body, user = OWNER) => {
  const server = await serve({ '/api/deals': loadRoute('deals.js', { pool, user, notify: (...a) => state.notified.push(a) }) });
  try { const r = await server.request('PATCH', `/api/deals/${id}/stage`, body); await engine.drain(); return r; } finally { await server.close(); }
};
const stageOf = id => state.deals.find(d => d.id === id).stage_id;
const asked = () => state.asked.map(a => a[0]);
const wrote = () => state.asked.filter(a => /^(INSERT|UPDATE|DELETE)/.test(a[0]));

before(() => { delete require.cache[path.join(ROOT, 'utils', 'engine.js')]; loadRoute('deals.js', { pool }); engine = require(path.join(ROOT, 'utils', 'engine.js')); });
beforeEach(() => {
  Object.assign(state, { asked: [], notified: [], engine: null,
    stages: [{ id: 30, pipeline_id: 3 }, { id: 31, pipeline_id: 3 }, { id: 32, pipeline_id: 3 }, { id: 40, pipeline_id: 4 }, { id: 41, pipeline_id: 4 }, { id: 90, pipeline_id: 9 }],
    deals: [{ id: 5, workspace_id: 7, pipeline_id: 3, stage_id: 30, contact_id: 2, title: 'Acme', assigned_to: 12 },
            { id: 6, workspace_id: 7, pipeline_id: 4, stage_id: 40, contact_id: null, title: 'Flat', assigned_to: 1 },
            { id: 8, workspace_id: 8, pipeline_id: 9, stage_id: 90, contact_id: null, title: 'Theirs', assigned_to: 3 }] });
  fetched = [];
  engine.configure({ timeoutMs: 50, fetch: async (url, init) => { fetched.push({ url, init }); return { status: 200, text: async () => '' }; } });
});
afterEach(() => engine.resetConfig());

describe('PATCH /api/deals/:id/stage: a stage of the deal\'s own pipeline', () => {
  test('moved — the deal is read, the stage is checked against the deal\'s pipeline, then written; in that order', async () => {
    const r = await move(5, { stage_id: 31 });
    assert.deepEqual([r.status, r.body, stageOf(5)], [200, { success: true }, 31]);
    assert.deepEqual(state.asked.slice(0, 3), [[READ, ['5', 7]], [CHECK, [31, '5', 7]], [WRITE, [31, '5', 7]]]);
    assert.equal(state.notified.length, 1, 'the workspace is told, as before');
  });
  test('the stage as its digits (what a form sends) is the same stage', async () => {
    const r = await move(5, { stage_id: '32' });
    assert.deepEqual([r.status, stageOf(5)], [200, 32]);
    assert.deepEqual(state.asked[1], [CHECK, ['32', '5', 7]]);
  });
  test('every stage of its pipeline, and the one it is already in', async () => {
    for (const stage_id of [30, 31, 32, 31, 30]) assert.deepEqual([(await move(5, { stage_id })).status, stageOf(5)], [200, stage_id]);
    for (const stage_id of [41, 40]) assert.deepEqual([(await move(6, { stage_id })).status, stageOf(6)], [200, stage_id]);
  });
  test('no stage at all stays allowed, and needs no question about a stage', async () => {
    for (const body of [{ stage_id: null }, {}, { stage_id: '' }, { stage_id: 0 }, { stage_id: false }]) {
      state.asked = []; state.deals[0].stage_id = 30;
      const r = await move(5, body);
      assert.deepEqual([r.status, stageOf(5)], [200, null], JSON.stringify(body));
      assert.deepEqual(state.asked.slice(0, 2), [[READ, ['5', 7]], [WRITE, [null, '5', 7]]], JSON.stringify(body));
      assert.equal(asked().includes(CHECK), false);
    }
  });
  test('into a stage the Engine waits for: its event is fired once, as before', async () => {
    state.engine = { workspace_id: 7, engine_url: 'https://engine.example/hook', active: true, trigger_stage_ids: [32], webhook_secret: 'd'.repeat(64) };
    assert.equal((await move(5, { stage_id: 32 })).status, 200);
    assert.equal(fetched.length, 1);
  });
});

describe('PATCH /api/deals/:id/stage: a stage that is not the deal\'s pipeline\'s is refused', () => {
  const REFUSED = { error: 'That stage belongs to another pipeline.', code: 'stage' };
  const untouched = (id, was) => {
    assert.equal(stageOf(id), was, 'the deal is where it was');
    assert.deepEqual(wrote(), [], 'nothing is written');
    assert.deepEqual([state.notified.length, fetched.length], [0, 0], 'nobody is told and nothing is fired');
  };
  test('a stage of another pipeline of the same workspace: 400, the deal stays, nothing is written', async () => {
    const r = await move(5, { stage_id: 40 });
    assert.deepEqual([r.status, r.body], [400, REFUSED]);
    assert.deepEqual(state.asked, [[READ, ['5', 7]], [CHECK, [40, '5', 7]]], 'the check is the last thing asked');
    untouched(5, 30);
    assert.deepEqual([(await move(6, { stage_id: 31 })).status, stageOf(6)], [400, 40], 'and the other way round');
  });
  test('…also when the Engine waits for that stage: no event leaves', async () => {
    state.engine = { workspace_id: 7, engine_url: 'https://engine.example/hook', active: true, trigger_stage_ids: [40], webhook_secret: 'd'.repeat(64) };
    assert.equal((await move(5, { stage_id: 40 })).status, 400);
    untouched(5, 30);
    assert.equal(asked().some(t => /engine/.test(t)), false, 'the Engine\'s settings are not even read');
  });
  test('a stage of another workspace: 400', async () => {
    const r = await move(5, { stage_id: 90 });
    assert.deepEqual([r.status, r.body], [400, REFUSED]);
    untouched(5, 30);
  });
  test('a stage that does not exist: 400', async () => {
    const r = await move(5, { stage_id: 31337 });
    assert.deepEqual([r.status, r.body], [400, REFUSED]);
    untouched(5, 30);
  });
  test('what is no stage id never reaches the database as one: 400, and only the deal was read', async () => {
    for (const stage_id of ['abc', '31; DROP TABLE deals', '31 OR 1=1', -31, '-31', 3.5, '3.5', '031', '0x1f', ' 31', '31 ', '1e2', '9999999999', 99999999999, [31], ['31'], { id: 31 }, true, 'null']) {
      state.asked = [];
      const r = await move(5, { stage_id });
      assert.deepEqual([r.status, r.body], [400, { error: 'That is not a stage.', code: 'stage' }], JSON.stringify(stage_id));
      assert.deepEqual(state.asked, [[READ, ['5', 7]]], JSON.stringify(stage_id));
      untouched(5, 30);
    }
  });
});

describe('PATCH /api/deals/:id/stage: whose deal it is comes first', () => {
  test('a deal that is not there, or is another workspace\'s: 404 — the stage is not even looked at', async () => {
    for (const [id, stage_id] of [[404, 31], [8, 90], [8, 31]]) {
      state.asked = [];
      const r = await move(id, { stage_id });
      assert.deepEqual([r.status, r.body], [404, { error: 'Not found' }], String(id));
      assert.deepEqual(state.asked, [[READ, [String(id), 7]]]);
    }
    assert.equal(stageOf(8), 90);
  });
  test('a member held to their own: somebody else\'s deal is a 404 whatever the stage, and only the ruled read was asked', async () => {
    for (const stage_id of [41, 31, 'abc']) {
      state.asked = [];
      const r = await move(6, { stage_id }, HELD);
      assert.deepEqual([r.status, r.body], [404, { error: 'Not found' }], String(stage_id));
      assert.deepEqual(state.asked, [[READ + RULE(3), ['6', 7, 12]]]);
    }
    assert.equal(stageOf(6), 40);
  });
  test('…their own deal: moved within its pipeline (read and write both ruled), refused into another', async () => {
    const r = await move(5, { stage_id: 31 }, HELD);
    assert.deepEqual([r.status, stageOf(5)], [200, 31]);
    assert.deepEqual(state.asked.slice(0, 3), [[READ + RULE(3), ['5', 7, 12]], [CHECK, [31, '5', 7]], [WRITE + RULE(4), [31, '5', 7, 12]]]);
    state.asked = [];
    assert.deepEqual([(await move(5, { stage_id: 40 }, HELD)).status, stageOf(5)], [400, 31]);
    assert.deepEqual(wrote(), []);
  });
});

describe('where the rule lives, and who calls the route', () => {
  const route = read('routes/deals.js');
  test('the check is asked in one place — PATCH /:id/stage, between the read and the write', () => {
    assert.equal(route.split(CHECK).length - 1, 1);
    const patch = route.slice(route.indexOf("router.patch('/:id/stage'"), route.indexOf("router.patch('/:id/urgency'"));
    const at = s => patch.indexOf(s);
    assert.ok(at('SELECT stage_id, contact_id, title FROM deals') > 0 && at('SELECT stage_id, contact_id, title FROM deals') < at(CHECK) && at(CHECK) < at('UPDATE deals SET stage_id=$1'));
    assert.match(patch, /const stageId = req\.body\.stage_id\|\|null;\s+if \(stageId !== null\) \{\s+if \(!isStageId\(stageId\)\) return res\.status\(400\)/);
    assert.match(patch, /const write = \[stageId, req\.params\.id, req\.workspaceId\];/, 'what was checked is what is written');
  });
  test('the stage id is a parameter of the check, never part of its text', () => {
    assert.ok(route.includes(`'${CHECK}',\n        [stageId, req.params.id, req.workspaceId]`), 'a fixed text in plain quotes, and the three values beside it');
  });
  test('the three screens that call it send a stage of the deal\'s own pipeline', () => {
    // the board, the card's menu and the list's bulk move: the stages of the deal's own pipeline, and nothing else is a move
    const deals = read('public/js/deals.js');
    assert.match(deals, /if \(!deal \|\| deal\.stage_id === stageId \|\| !dealFits\(deal, stageId\)\) return;/);
    assert.match(deals, /function dealFits\(deal, stageId\) \{ return !!deal && stagesOf\(deal\)\.some\(s => s\.id === stageId\); \}/);
    assert.match(deals, /const p = pipelines\.find\(x => x\.id === pid\); if \(!p\) return \[\];\s+const mine = selected\.filter\(d => d\.pipeline_id === pid\);/, 'the bulk move: each pipeline\'s stages for its own deals');
    // the deal window's stepper: a stage of the deal's pipeline
    assert.match(read('public/js/detail-views.js'), /const s = pipe\(\)\.stages\.find\(x => x\.id === stageId\); if \(!s \|\| S\.d\.stage_id === stageId\) return;/);
    // the Onboarding page: the first trigger stage of the deal's own pipeline
    assert.match(read('routes/engine.js'), /trigger_stage_id:\s+firstTriggerByPipeline\.get\(Number\(r\.pipeline_id\)\)\?\.id\s+\?\? null,/);
  });
});
