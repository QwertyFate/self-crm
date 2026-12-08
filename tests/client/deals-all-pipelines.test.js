// CLIENT (static + sandboxed) tests for DEALS_BOARD_CHANGES Part 1 (2026-12-08): "All pipelines" on the Deals BOARD.
//
// Pipelines have different stages, so the board does not merge anything: with "All pipelines" chosen it draws one
// board per pipeline, under each other — a lane each (the pipeline's name, its number of deals, their value, then
// its own stages as columns). A card moves only among the columns of its own pipeline: the columns of the other
// pipelines do not take it, their lanes step back while it is dragged, and a stage of another pipeline is never
// asked of the server (which refuses it too: tests/routes/deals-stage-pipeline.test.js).
//
// Part 2 (2026-12-08): a lane can be folded away. The pipeline's name is the button; a folded lane keeps its head
// (name, number of deals, value) and draws no columns; which pipelines are folded is remembered in the browser.
//
// The real functions of public/js/deals.js in a sandbox with a stand-in page. Not a browser (repo rule): the
// stand-in board reads the lanes back out of the HTML it is given, so what the functions do to "the lanes on the
// page" is what they would do to real ones. With one pipeline chosen the board draws byte for byte what it drew
// before (shown once against the earlier file; the log names the harness) — here its shape is pinned.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceFn, loadFns } = require('../helpers/client-fn');

const deals = read('public/js/deals.js');
const css   = read('public/style.css');
const core  = read('public/js/core.js');

// Sales (5): New, Offer, Won · Rental (6): Enquiry, Signed · Empty (7): no stages · a name that is HTML (8): one stage
const PIPELINES = [
  { id: 5, name: 'Sales', stages: [{ id: 50, name: 'New', color: '#111' }, { id: 51, name: 'Offer', color: '#222' }, { id: 52, name: 'Won', color: '#333' }] },
  { id: 6, name: 'Rental', stages: [{ id: 60, name: 'Enquiry', color: '#444' }, { id: 61, name: 'Signed', color: '#555' }] },
  { id: 7, name: 'Empty', stages: [] },
  { id: 8, name: '<Buy & "Sell">', stages: [{ id: 80, name: 'Only', color: '#666' }] },
];
const deal = (id, pipeline_id, stage_id, value, o = {}) => ({ id, pipeline_id, stage_id, title: `Deal ${id}`, value, urgency: 0, contact_name: null, contact_company: null, assigned_to: null, assigned_to_name: null,
  created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-02T10:00:00Z', custom_data: {}, ...o });
const DEALS = [
  deal(1, 5, 50, 4000), deal(2, 5, 50, null), deal(3, 5, 51, 6000), deal(4, 5, null, 500),   // Sales: 10.5k in all, one deal without a stage
  deal(5, 6, 60, 2000), deal(6, 6, 61, 0),                                                    // Rental: 2k
  deal(7, 8, 80, 900, { title: 'Needle' }),
];
const UI = patch => ({ q: '', owner: null, urgency: null, stage: null, cf: {}, sort: { key: 'created_at', dir: -1 }, sel: [], summary: true, boardAll: true, ...patch });

// The stand-in page. The board keeps what it is given and reads its lanes back out of that HTML: a lane per
// <section class="lane" data-pipeline="…">, with a row of columns when the lane's HTML has one.
const PAGE = `
  const DEAL_URGENCY = [{ value: 0, label: 'No urgency', tone: 'neutral' }, { value: 1, label: 'Low', tone: 'neutral' }, { value: 2, label: 'Medium', tone: 'info' }, { value: 3, label: 'High', tone: 'warning' }, { value: 4, label: 'Very urgent', tone: 'danger' }];
  const currentLang = 'en';
  const t = k => '[' + k + ']';
  const tf = (k, o) => '[' + k + ' ' + JSON.stringify(o) + ']';
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const icon = n => '<svg i="' + n + '"></svg>';
  const avatar = () => '';
  const classList = el => ({ add: c => el.classes.add(c), remove: c => el.classes.delete(c), contains: c => el.classes.has(c), toggle: (c, on) => { if (on) el.classes.add(c); else el.classes.delete(c); } });
  const focused = [];
  const mkLane = (pid, hasRow, folded) => { const row = hasRow ? { scrollLeft: 0 } : null, fold = { focus: () => { focused.push(Number(pid)); } };
    const l = { dataset: { pipeline: String(pid) }, classes: new Set(folded ? ['folded'] : []), row, querySelector: sel => sel === '.lane-cols' ? row : sel === '.lane-fold' ? fold : null }; l.classList = classList(l); return l; };
  const board = { classes: new Set(['board']), html: '', lanes: [],
    get innerHTML() { return this.html; },
    set innerHTML(v) { this.html = v; this.lanes = v.split('<section class="lane').slice(1).map(part => mkLane(/^(?: folded)?" data-pipeline="(\\d+)"/.exec(part)[1], part.includes('<div class="lane-cols">'), part.startsWith(' folded"'))); },
    querySelectorAll(sel) { if (sel !== '.lane') throw new Error('the board is asked for: ' + sel); return this.lanes; } };
  board.classList = classList(board);
  const document = { getElementById: id => id === 'deals-board' ? board : null,
    querySelectorAll: sel => sel === '#deals-board .lane' ? board.lanes : sel === '#deals-board .col-board.drop' ? [] : (() => { throw new Error('the page is asked for: ' + sel); })() };
  function __board() { return { html: board.html, stacked: board.classes.has('stacked'), lanes: board.lanes.map(l => ({ pipeline: l.dataset.pipeline, locked: l.classes.has('locked'), x: l.row ? l.row.scrollLeft : null })) }; }
  function __focused() { return focused.splice(0); }
  function __scrollLane(pid, x) { board.lanes.find(l => l.dataset.pipeline === String(pid)).row.scrollLeft = x; }
`;
const RENDER = ['renderDealsBoard', 'dealBoardColumns', 'dealCard', 'visibleDeals', 'currentPipeline', 'stagesOf', 'sumValue', 'fmtEUR', 'fmtEURShort', 'fmtDateShort', 'agoDays', 'urgencyMeta', 'urgencyLabel', 'urgencyBadge'];
const page = (state = {}, names = RENDER, more = '', expose = []) => loadFns('public/js/deals.js', names,
  { state: { pipelines: PIPELINES, deals: DEALS, currentPipelineId: null, dealViewMode: 'kanban', dragDealId: null, dealsUI: UI(), ...state }, extra: PAGE + more, expose: ['__board', '__scrollLane', '__focused', ...expose] });

// What a drawn board holds: per lane its pipeline, the head's texts, and per column the stage, the count shown, the
// bar's share and the cards in it.
const HEAD = /<h2 class="lane-name"><button class="lane-fold" type="button" aria-expanded="(true|false)" onclick="toggleDealLane\((\d+)\)"><svg i="(chevron-down|chevron-right)"><\/svg><span>([^<]*)<\/span><\/button><\/h2>/;
const lanesOf = html => html.split('<section class="lane').slice(1).map(part => ({
  pipeline: Number(/^(?: folded)?" data-pipeline="(\d+)"/.exec(part)[1]),
  folded: part.startsWith(' folded"'),
  label: /aria-label="([^"]*)"/.exec(part)[1],
  name: HEAD.exec(part)[4],
  button: HEAD.exec(part).slice(1, 4),
  meta: [...part.matchAll(/<span class="lane-meta">([^<]*)<\/span>/g)].map(m => m[1]),
  none: /<div class="lane-none muted">([^<]*)<\/div>/.exec(part)?.[1] ?? null,
  columns: columnsOf(part),
}));
const columnsOf = html => html.split('<section class="col-board"').slice(1).map(part => ({
  stage: Number(/^ data-stage="(\d+)"/.exec(part)[1]),
  drop: /ondrop="([^"]*)"/.exec(part)[1],
  add: /onclick="(addDealInStage\(\d+\))"/.exec(part)[1],
  count: Number(/<span class="cnt">(\d+)<\/span>/.exec(part)[1]),
  share: /<div class="col-bar"><i style="width:(\d+)%/.exec(part)[1] + '%',
  cards: [...part.matchAll(/<div class="dcard" draggable="true" tabindex="0" role="button" data-id="(\d+)"/g)].map(m => Number(m[1])),
}));

describe('the board on "All pipelines": one board per pipeline, under each other', () => {
  test('a lane per pipeline in the pipelines\' order, each with its own stages as columns in their order, each card in its own column', () => {
    const F = page(); F.renderDealsBoard();
    const { html, stacked } = F.__board();
    assert.equal(stacked, true, 'the board is marked as a stack of boards');
    const lanes = lanesOf(html);
    assert.deepEqual(lanes.map(l => l.pipeline), [5, 6, 7, 8]);
    assert.deepEqual(lanes.map(l => l.columns.map(c => [c.stage, c.cards])), [
      [[50, [1, 2]], [51, [3]], [52, []]],
      [[60, [5]], [61, [6]]],
      [],
      [[80, [7]]],
    ]);
    assert.equal(html.split('<section class="col-board"').length - 1, 6, 'six columns in all: nothing merged, nothing left out');
    assert.equal(html.split('class="dcard"').length - 1, 6, 'every deal that has a stage is on the board once (deal 4 has none)');
  });
  test('the head of a lane: the pipeline\'s name, how many of the shown deals are its, and their value', () => {
    const F = page(); F.renderDealsBoard();
    const lanes = lanesOf(F.__board().html);
    assert.deepEqual(lanes.map(l => [l.name, ...l.meta]), [
      ['Sales', '[n_deals {&quot;n&quot;:4}]', '10.5k €'],     // the deal without a stage is still the pipeline's
      ['Rental', '[n_deals {&quot;n&quot;:2}]', '2k €'],
      ['Empty', '[n_deals {&quot;n&quot;:0}]', '0\u00a0€'],                 // below a thousand: the amount in full, as on a card
      ['&lt;Buy &amp; &quot;Sell&quot;&gt;', '[n_deals {&quot;n&quot;:1}]', '900\u00a0€'],
    ]);
    assert.deepEqual(lanes.map(l => l.label), ['Sales', 'Rental', 'Empty', '&lt;Buy &amp; &quot;Sell&quot;&gt;'], 'named for a screen reader too, a pipeline\'s name never as HTML');
    assert.equal(F.__board().html.includes('<Buy'), false);
  });
  test('a pipeline without stages is a lane that says so, with no row of columns', () => {
    const F = page(); F.renderDealsBoard();
    const lanes = lanesOf(F.__board().html);
    assert.deepEqual(lanes.map(l => l.none), [null, null, '[intg_no_stages_in_pipeline]', null]);
    assert.deepEqual(F.__board().lanes.map(l => l.x === null), [false, false, true, false]);
  });
  test('a column works as it does with one pipeline: its + and its drop name its own stage, its bar is its share of ITS pipeline\'s value', () => {
    const F = page(); F.renderDealsBoard();
    const cols = lanesOf(F.__board().html).flatMap(l => l.columns);
    assert.deepEqual(cols.map(c => [c.stage, c.add, c.drop, c.count, c.share]), [
      [50, 'addDealInStage(50)', 'dealDrop(event,50)', 2, '38%'],   // 4k of Sales' 10.5k
      [51, 'addDealInStage(51)', 'dealDrop(event,51)', 1, '57%'],   // 6k of 10.5k
      [52, 'addDealInStage(52)', 'dealDrop(event,52)', 0, '0%'],
      [60, 'addDealInStage(60)', 'dealDrop(event,60)', 1, '100%'],  // 2k of Rental's 2k — not of everything on the board
      [61, 'addDealInStage(61)', 'dealDrop(event,61)', 1, '0%'],
      [80, 'addDealInStage(80)', 'dealDrop(event,80)', 1, '100%'],
    ]);
  });
  test('the filters work across all of them: every lane stays, with the deals that match', () => {
    const F = page({ dealsUI: UI({ q: 'needle' }) }); F.renderDealsBoard();
    const lanes = lanesOf(F.__board().html);
    assert.deepEqual(lanes.map(l => [l.pipeline, l.meta[0], l.columns.flatMap(c => c.cards)]), [
      [5, '[n_deals {&quot;n&quot;:0}]', []], [6, '[n_deals {&quot;n&quot;:0}]', []], [7, '[n_deals {&quot;n&quot;:0}]', []], [8, '[n_deals {&quot;n&quot;:1}]', [7]]]);
    assert.deepEqual(lanes[0].columns.map(c => c.share), ['0%', '0%', '0%'], 'a bar is the share of the pipeline\'s whole value, as with one pipeline');
    const G = page({ dealsUI: UI({ stage: 60 }) }); G.renderDealsBoard();
    assert.deepEqual(lanesOf(G.__board().html).map(l => l.columns.flatMap(c => c.cards)), [[], [5], [], []], 'the stage chip');
    const H = page({ dealsUI: UI({ q: 'deal 1' }) }); H.renderDealsBoard();
    const sales = lanesOf(H.__board().html)[0];
    assert.deepEqual([sales.meta, sales.columns.map(c => [c.cards, c.share])], [['[n_deals {&quot;n&quot;:1}]', '4k €'], [[[1], '38%'], [[], '0%'], [[], '0%']]],
      'the one deal left is still 38% of Sales\' whole value — the bar does not jump to 100% because the others are filtered away');
  });
  test('a deal whose stage is another pipeline\'s (old data) is not drawn in that pipeline\'s column: a lane holds its own deals only', () => {
    const F = page({ deals: [...DEALS, deal(9, 5, 60, 100)] }); F.renderDealsBoard();
    const lanes = lanesOf(F.__board().html);
    assert.deepEqual(lanes[1].columns.map(c => c.cards), [[5], [6]], 'not in Rental\'s "Enquiry"');
    assert.deepEqual(lanes[0].meta[0], '[n_deals {&quot;n&quot;:5}]', 'it is counted where it belongs, like a deal without a stage');
  });
  test('how far each lane was scrolled sideways is kept when the board is drawn again', () => {
    const F = page(); F.renderDealsBoard();
    F.__scrollLane(5, 300); F.__scrollLane(8, 120);
    F.renderDealsBoard();
    assert.deepEqual(F.__board().lanes.map(l => [l.pipeline, l.x]), [['5', 300], ['6', 0], ['7', null], ['8', 120]]);
    F.__set('pipelines', [PIPELINES[1], PIPELINES[0]]); F.renderDealsBoard();
    assert.deepEqual(F.__board().lanes.map(l => [l.pipeline, l.x]), [['6', 0], ['5', 300]], 'by pipeline, not by position');
  });
});

describe('the board with one pipeline chosen, or with none to show', () => {
  test('one pipeline: its columns straight on the board as before — no lane, not marked as a stack', () => {
    const F = page({ currentPipelineId: 6, deals: DEALS.filter(d => d.pipeline_id === 6) }); F.renderDealsBoard();
    const { html, stacked, lanes } = F.__board();
    assert.deepEqual([stacked, lanes.length, html.includes('lane')], [false, 0, false]);
    assert.ok(html.startsWith('<section class="col-board" data-stage="60"'), html.slice(0, 60));
    assert.deepEqual(columnsOf(html).map(c => [c.stage, c.cards, c.share]), [[60, [5], '100%'], [61, [6], '0%']]);
  });
  test('one pipeline, filtered: a column\'s bar stays its share of the pipeline\'s whole value, as before', () => {
    const F = page({ currentPipelineId: 5, deals: DEALS.filter(d => d.pipeline_id === 5), dealsUI: UI({ q: 'deal 1' }) }); F.renderDealsBoard();
    assert.deepEqual(columnsOf(F.__board().html).map(c => [c.stage, c.cards, c.share]), [[50, [1], '38%'], [51, [], '0%'], [52, [], '0%']]);
  });
  test('going from all pipelines to one and back: the mark follows', () => {
    const F = page(); F.renderDealsBoard();
    assert.equal(F.__board().stacked, true);
    F.__set('currentPipelineId', 5); F.renderDealsBoard();
    assert.equal(F.__board().stacked, false);
    F.__set('currentPipelineId', null); F.renderDealsBoard();
    assert.equal(F.__board().stacked, true);
  });
  test('no pipeline at all: the same empty note as before, and no stack', () => {
    const F = page({ pipelines: [], deals: [] }); F.renderDealsBoard();
    assert.deepEqual([F.__board().stacked, F.__board().html], [false, '<div class="empty" style="flex:1"><svg i="deals"></svg><b>[no_pipelines]</b></div>']);
    F.__set('pipelines', PIPELINES); F.renderDealsBoard(); F.__set('pipelines', []); F.renderDealsBoard();
    assert.equal(F.__board().stacked, false, 'also after it was a stack');
  });
  test('the old dead end is gone: a board without a chosen pipeline draws every pipeline, it never asks to "select a pipeline"', () => {
    assert.equal(sliceFn(deals, 'renderDealsBoard', 'deals.js').includes('no_pipeline_selected'), false);
  });
});

describe('a card moves only among the columns of its own pipeline', () => {
  const DRAG = ['dealFits', 'stagesOf', 'dealDragStart', 'dealDragEnd', 'dealDragOver', 'dealDrop', 'dealLockLanes', 'moveDealToStage', 'applyStage', ...RENDER.filter(n => n !== 'stagesOf')];
  const more = `
    const log = [];
    const timers = []; const setTimeout = fn => { timers.push(fn); };
    function dealAutoScrollStart() { log.push('scroll on'); } function dealAutoScrollStop() { log.push('scroll off'); }
    async function patchStage(id, stageId) { log.push('PATCH ' + id + ' → ' + stageId); return { success: true }; }
    function renderDeals() { log.push('draw'); renderDealsBoard(); }
    const ui = { toast: (msg, o) => { log.push('toast ' + msg); } };
    function __log() { return log.splice(0); }
    function __later() { timers.splice(0).forEach(fn => fn()); }
    function __dragged() { return dragDealId; }
    function __stage(id) { return deals.find(d => d.id === id).stage_id; }
    function __over(stage) {
      const col = { dataset: { stage: String(stage) }, classes: new Set() }; col.classList = classList(col);
      let prevented = 0; const e = { currentTarget: { closest: sel => sel === '.col-board' ? col : null, classList: classList(col) }, preventDefault: () => { prevented++; } };
      dealDragOver(e);
      return { takes: prevented === 1, marked: col.classes.has('drop') };
    }`;
  const drag = (state = {}) => { const F = page({ deals: DEALS.map(d => ({ ...d })), ...state }, DRAG, more, ['__log', '__later', '__dragged', '__stage', '__over']); F.renderDealsBoard(); return F; };
  const card = () => { const el = { classes: new Set() }; el.classList = { add: c => el.classes.add(c), remove: c => el.classes.delete(c) }; return el; };
  const start = (F, id) => { const target = card(), e = { target, dataTransfer: {} }; F.dealDragStart(e, id); return e; };

  test('dealFits: a stage of the deal\'s pipeline, and nothing else', () => {
    const F = drag(), d = id => DEALS.find(x => x.id === id);
    assert.deepEqual([50, 51, 52].map(s => F.dealFits(d(1), s)), [true, true, true]);
    assert.deepEqual([60, 61, 80, 999, null, undefined, '50'].map(s => F.dealFits(d(1), s)), [false, false, false, false, false, false, false]);
    assert.deepEqual([F.dealFits(d(5), 60), F.dealFits(d(5), 50), F.dealFits(d(4), 51)], [true, false, true], 'a deal without a stage still has a pipeline');
    assert.deepEqual([F.dealFits(null, 50), F.dealFits(undefined, 50), F.dealFits({ id: 99, pipeline_id: 404 }, 50)], [false, false, false], 'no deal, or a pipeline that is gone');
  });
  test('picking a card up: the other pipelines\' lanes step back — a moment later, never inside dragstart itself', () => {
    const F = drag(), e = start(F, 1);
    assert.deepEqual([F.__dragged(), e.dataTransfer.effectAllowed, F.__log()], [1, 'move', ['scroll on']]);
    assert.deepEqual([[...e.target.classes], F.__board().lanes.map(l => l.locked)], [[], [false, false, false, false]], 'nothing on the page changes inside dragstart');
    F.__later();
    assert.deepEqual([...e.target.classes], ['dragging']);
    assert.deepEqual(F.__board().lanes.map(l => [l.pipeline, l.locked]), [['5', false], ['6', true], ['7', true], ['8', true]]);
    const G = drag(), g = start(G, 5); G.__later();
    assert.deepEqual(G.__board().lanes.map(l => l.locked), [true, false, true, true], 'a Rental card: Rental stays');
    assert.equal(g.target.classes.has('dragging'), true);
  });
  test('letting it go anywhere: every lane comes forward again', () => {
    const F = drag(), e = start(F, 1); F.__later(); F.__log();
    F.dealDragEnd(e);
    assert.deepEqual([F.__board().lanes.map(l => l.locked), [...e.target.classes], F.__log()], [[false, false, false, false], [], ['scroll off']]);
  });
  test('dealLockLanes: all but one pipeline, or none', () => {
    const F = drag();
    F.dealLockLanes(8); assert.deepEqual(F.__board().lanes.map(l => l.locked), [true, true, true, false]);
    F.dealLockLanes(404); assert.deepEqual(F.__board().lanes.map(l => l.locked), [true, true, true, true], 'a pipeline that is not on the board: nothing is its own');
    F.dealLockLanes(null); assert.deepEqual(F.__board().lanes.map(l => l.locked), [false, false, false, false]);
    F.dealLockLanes(undefined); assert.deepEqual(F.__board().lanes.map(l => l.locked), [false, false, false, false]);
  });
  test('over a column of its own pipeline: the column takes the card and shows it', () => {
    const F = drag(); start(F, 1);
    for (const stage of [50, 51, 52]) assert.deepEqual(F.__over(stage), { takes: true, marked: true }, String(stage));
  });
  test('over a column of another pipeline: the event is left alone (the browser shows "not here", no drop arrives) and the column is not marked', () => {
    const F = drag(); start(F, 1);
    for (const stage of [60, 61, 80, 999]) assert.deepEqual(F.__over(stage), { takes: false, marked: false }, String(stage));
    const G = drag(); start(G, 5);
    assert.deepEqual([G.__over(61), G.__over(51)], [{ takes: true, marked: true }, { takes: false, marked: false }]);
  });
  test('…and nothing is taken while no card of this board is being dragged', () => {
    const F = drag();
    assert.deepEqual(F.__over(50), { takes: false, marked: false }, 'no drag');
    start(F, 404);
    assert.deepEqual(F.__over(50), { takes: false, marked: false }, 'a card the board does not know');
  });
  test('a drop on its own pipeline\'s column moves the deal: drawn at once, one PATCH, a toast with Undo', async () => {
    const F = drag(); start(F, 1); F.__log();
    await F.dealDrop({ preventDefault() {}, currentTarget: { classList: { remove() {} } } }, 52);
    assert.deepEqual([F.__stage(1), F.__dragged()], [52, null]);
    assert.deepEqual(F.__log(), ['scroll off', 'draw', 'PATCH 1 → 52', 'toast [moved_to {"s":"Won"}]']);
    assert.deepEqual(lanesOf(F.__board().html)[0].columns.map(c => c.cards), [[2], [3], [1]], 'and it sits in "Won" of Sales');
  });
  test('a move into another pipeline\'s stage is no move: nothing is drawn, nothing is asked of the server, the deal stays', async () => {
    for (const [id, stage] of [[1, 60], [1, 80], [5, 50], [7, 61], [1, 999]]) {
      const F = drag(); F.__log();
      await F.moveDealToStage(id, stage);
      assert.deepEqual([F.__stage(id), F.__log()], [DEALS.find(d => d.id === id).stage_id, []], `${id} → ${stage}`);
    }
    const F = drag(); start(F, 1); F.__log();
    await F.dealDrop({ preventDefault() {}, currentTarget: { classList: { remove() {} } } }, 60);   // a drop that got through all the same
    assert.deepEqual([F.__stage(1), F.__log()], [50, ['scroll off']]);
  });
  test('the same stage again is still no move, and a move within the pipeline still is — from the card\'s menu too', async () => {
    const F = drag(); F.__log();
    await F.moveDealToStage(1, 50);
    assert.deepEqual(F.__log(), []);
    await F.moveDealToStage(4, 51);   // a deal without a stage, into one of its pipeline's
    assert.deepEqual([F.__stage(4), F.__log().slice(0, 2)], [51, ['draw', 'PATCH 4 → 51']]);
    assert.match(sliceFn(deals, 'openDealKebab', 'deals.js'), /const stages = stagesOf\(d\);[\s\S]*stages\.map\(s => \(\{ label: s\.name, checked: s\.id === d\.stage_id, onSelect: \(\) => moveDealToStage\(id, s\.id\) \}\)\)/, 'the menu offers the deal\'s own pipeline\'s stages');
  });
  test('with one pipeline on the board nothing about dragging changes: every column is the card\'s own', async () => {
    const F = drag({ currentPipelineId: 5, deals: DEALS.filter(d => d.pipeline_id === 5).map(d => ({ ...d })) });
    const e = start(F, 1); F.__later();
    assert.deepEqual([F.__board().lanes, [...e.target.classes]], [[], ['dragging']], 'no lanes to lock');
    for (const stage of [50, 51, 52]) assert.deepEqual(F.__over(stage), { takes: true, marked: true });
    await F.dealDrop({ preventDefault() {}, currentTarget: { classList: { remove() {} } } }, 51);
    assert.equal(F.__stage(1), 51);
  });
});

describe('the + of a column, and a new deal, on a board of every pipeline', () => {
  const more = `const opened = []; async function openDealForm(o) { opened.push(o); } function __opened() { return opened.splice(0); }`;
  test('+ opens the deal window on the column\'s OWN pipeline and stage — there is no single chosen pipeline', async () => {
    const F = page({}, ['addDealInStage'], more, ['__opened']);
    await F.addDealInStage(60); await F.addDealInStage(80); await F.addDealInStage(52);
    assert.deepEqual(F.__opened(), [{ pipelineId: 6, stageId: 60 }, { pipelineId: 8, stageId: 80 }, { pipelineId: 5, stageId: 52 }]);
  });
  test('…with one pipeline chosen it is that pipeline, as before; a stage nobody knows falls back to the chosen one', async () => {
    const F = page({ currentPipelineId: 5 }, ['addDealInStage'], more, ['__opened']);
    await F.addDealInStage(51); await F.addDealInStage(999);
    assert.deepEqual(F.__opened(), [{ pipelineId: 5, stageId: 51 }, { pipelineId: 5, stageId: 999 }]);
  });
  test('a new deal keeps the board on "All pipelines" (it appears in its own lane); otherwise its pipeline becomes the board\'s, as before', () => {
    assert.match(read('public/js/detail-views.js'), /if \(!editing && !\(typeof dealsBoardShowsAll === 'function' && dealsBoardShowsAll\(\)\)\) currentPipelineId = payload\.pipeline_id;/);
    const F = page({}, ['dealsBoardShowsAll']);
    const shows = (dealViewMode, currentPipelineId, boardAll) => { F.__set('dealViewMode', dealViewMode); F.__set('currentPipelineId', currentPipelineId); F.__set('dealsUI', UI({ boardAll })); return F.dealsBoardShowsAll(); };
    assert.deepEqual([shows('kanban', null, true), shows('kanban', null, false), shows('kanban', 5, true), shows('list', null, true), shows('list', null, false), shows('kanban', null, undefined)],
      [true, false, false, false, false, false], 'only the board, only without a chosen pipeline, only when "All pipelines" was chosen on the board');
  });
});

describe('choosing "All pipelines": on the board it is remembered, the list\'s choice is its own', () => {
  const more = `
    const sel = { value: '' }; const stored = {}; const fetched = [];
    const document = { getElementById: id => id === 'deals-pipeline-select' ? sel : null };
    const localStorage = { setItem: (k, v) => { stored[k] = v; }, getItem: k => stored[k] ?? null };
    const api = { get: async url => { fetched.push(url); return [{ id: 1 }]; } };
    let drawn = 0; function renderDeals() { drawn++; }
    function __choose(v) { sel.value = v; return onPipelineChange(); }
    function __now() { return { picked: currentPipelineId, boardAll: dealsUI.boardAll, stored: { ...stored }, fetched: fetched.splice(0), drawn, stage: dealsUI.stage, sel: dealsUI.sel.size }; }`;
  const load = state => loadFns('public/js/deals.js', ['onPipelineChange'], { state: { currentPipelineId: 5, dealViewMode: 'kanban', deals: [], dealsUI: null, ...state },
    extra: more.replace('const document', 'dealsUI = { boardAll: false, stage: 50, sel: new Set([1, 2]) };\n    const document'), expose: ['__choose', '__now'] });
  test('on the board: "All pipelines" is remembered, every deal is fetched, the stage filter and the selection are cleared', async () => {
    const F = load({}); await F.__choose('');
    assert.deepEqual(F.__now(), { picked: null, boardAll: true, stored: { dealsBoardAll: '1' }, fetched: ['/api/deals'], drawn: 1, stage: null, sel: 0 });
  });
  test('on the board: a pipeline again, and it is forgotten', async () => {
    const F = load({ currentPipelineId: null }); await F.__choose(''); F.__now();
    await F.__choose('6');
    assert.deepEqual(F.__now(), { picked: 6, boardAll: false, stored: { dealsBoardAll: '0' }, fetched: ['/api/deals?pipeline_id=6'], drawn: 2, stage: null, sel: 0 });
  });
  test('in the list: neither choice touches what the board remembers', async () => {
    const F = load({ dealViewMode: 'list' });
    await F.__choose('');
    assert.deepEqual([F.__now().boardAll, F.__now().stored, F.__now().picked], [false, {}, null]);
    await F.__choose('6');
    assert.deepEqual([F.__now().boardAll, F.__now().stored, F.__now().picked], [false, {}, 6]);
  });
  test('it is read back when the page loads, off unless it was chosen', () => {
    assert.match(deals, /^let dealsUI = \{ q: '', .*summary: localStorage\.getItem\('dealsSummary'\) !== '0', boardAll: localStorage\.getItem\('dealsBoardAll'\) === '1', folded: dealFoldedLanes\(\) \};$/m);
  });
});

describe('Part 2 — a lane folded away: its head stays, its columns are not drawn', () => {
  const FOLD = [...RENDER, 'dealFoldedLanes', 'setDealLaneFolded', 'toggleDealLane', 'jumpToStage', 'dealLockLanes'];
  const more = `
    const stored = {};
    const localStorage = { getItem: k => (k in stored ? stored[k] : null), setItem: (k, v) => { stored[k] = String(v); } };
    const into = []; let drawn = 0;
    document.querySelector = sel => { const m = /^#deals-board \\.col-board\\[data-stage="(\\d+)"\\]$/.exec(sel); if (!m) throw new Error('the page is asked for: ' + sel);
      return board.html.includes('<section class="col-board" data-stage="' + m[1] + '"') ? { scrollIntoView: () => { into.push(Number(m[1])); } } : null; };
    function renderDeals() { drawn++; renderDealsBoard(); }
    function __store(v) { if (v === undefined) delete stored.dealsFoldedLanes; else stored.dealsFoldedLanes = v; }
    function __now() { return { folded: dealsUI.folded, stored: { ...stored }, into: into.splice(0), stage: dealsUI.stage, drawn }; }`;
  const fold = (state = {}) => { const F = page(state, FOLD, more, ['__store', '__now']); F.renderDealsBoard(); return F; };
  const flags = F => lanesOf(F.__board().html).map(l => l.folded);

  test('a folded lane: the name, the number of deals and the value — no columns, no card, no "no stages" note', () => {
    const F = fold({ dealsUI: UI({ folded: [6, 7] }) });
    const lanes = lanesOf(F.__board().html);
    assert.deepEqual(lanes.map(l => [l.pipeline, l.folded, l.columns.length, l.none]), [[5, false, 3, null], [6, true, 0, null], [7, true, 0, null], [8, false, 1, null]]);
    assert.deepEqual(lanes[1].meta, ['[n_deals {&quot;n&quot;:2}]', '2k €'], 'what is in the pipeline is still told');
    assert.equal(/data-id="(5|6)"/.test(F.__board().html), false, 'Rental\'s two cards are not on the page');
    assert.deepEqual(F.__board().lanes.map(l => l.x === null), [false, true, true, false], 'a folded lane has no row of columns');
    assert.equal(F.__board().stacked, true);
  });
  test('the pipeline\'s name is the button: it says whether the lane is open, and points the way', () => {
    const F = fold({ dealsUI: UI({ folded: [6] }) });
    assert.deepEqual(lanesOf(F.__board().html).map(l => l.button), [['true', '5', 'chevron-down'], ['false', '6', 'chevron-right'], ['true', '7', 'chevron-down'], ['true', '8', 'chevron-down']]);
    assert.deepEqual(lanesOf(F.__board().html).map(l => l.name), ['Sales', 'Rental', 'Empty', '&lt;Buy &amp; &quot;Sell&quot;&gt;'], 'the name is still text, inside the heading');
  });
  test('pressing it folds the lane away, remembers it, and leaves the keyboard on the button', () => {
    const F = fold();
    F.toggleDealLane(6);
    assert.deepEqual([flags(F), F.__now().folded, F.__now().stored, F.__focused()], [[false, true, false, false], [6], { dealsFoldedLanes: '[6]' }, [6]]);
    F.toggleDealLane(8);
    assert.deepEqual([flags(F), F.__now().stored, F.__focused()], [[false, true, false, true], { dealsFoldedLanes: '[6,8]' }, [8]]);
  });
  test('pressing it again opens the lane with its columns and cards as they were', () => {
    const F = fold({ dealsUI: UI({ folded: [6, 8] }) });
    F.toggleDealLane(6);
    assert.deepEqual([flags(F), F.__now().folded, F.__now().stored, F.__focused()], [[false, false, false, true], [8], { dealsFoldedLanes: '[8]' }, [6]]);
    assert.deepEqual(lanesOf(F.__board().html)[1].columns.map(c => [c.stage, c.cards]), [[60, [5]], [61, [6]]]);
    F.toggleDealLane(8);
    assert.deepEqual([flags(F), F.__now().stored], [[false, false, false, false], { dealsFoldedLanes: '[]' }]);
  });
  test('setDealLaneFolded: folding what is folded, or opening what is open, changes nothing — and never moves the keyboard', () => {
    const F = fold();
    F.setDealLaneFolded(6, true); F.setDealLaneFolded(6, true); F.setDealLaneFolded(5, false);
    assert.deepEqual([F.__now().folded, F.__now().stored, flags(F), F.__focused()], [[6], { dealsFoldedLanes: '[6]' }, [false, true, false, false], []]);
    const G = page({ dealsUI: UI({ folded: undefined }) }, FOLD, more, ['__store', '__now']); G.renderDealsBoard();
    G.setDealLaneFolded(5, true);
    assert.deepEqual(G.__now().folded, [5], 'a page that never folded anything');
  });
  test('what the browser remembers is read back when the page loads — anything else in its place is no fold', () => {
    const F = fold();
    const read = v => { F.__store(v); return F.dealFoldedLanes(); };
    assert.deepEqual([read(undefined), read('[]'), read('[6]'), read('[5,6,8]')], [[], [], [6], [5, 6, 8]]);
    for (const junk of ['', 'not json', '{"6":true}', '6', 'null', 'true', '"[6]"', '[6', '{}'])
      assert.deepEqual(read(junk), [], JSON.stringify(junk));
    assert.deepEqual(read('[5,"6",null,7.5,{"id":8},[9],true,8]'), [5, 8], 'only whole numbers are pipeline ids');
    assert.match(deals, /folded: dealFoldedLanes\(\) \};$/m, 'read once, when the page loads');
  });
  test('a pipeline that is remembered but not on this board (another workspace\'s, a deleted one) folds nothing', () => {
    const F = fold({ dealsUI: UI({ folded: [404, 6, 999] }) });
    assert.deepEqual(flags(F), [false, true, false, false]);
    F.toggleDealLane(6);
    assert.deepEqual(F.__now().folded, [404, 999], 'and it is not forgotten for the board it belongs to');
  });
  test('the lanes that stay open keep how far they were scrolled sideways', () => {
    const F = fold();
    F.__scrollLane(5, 300);
    F.toggleDealLane(6);
    assert.deepEqual(F.__board().lanes.map(l => [l.pipeline, l.x]), [['5', 300], ['6', null], ['7', null], ['8', 0]]);
    F.toggleDealLane(6);
    assert.deepEqual(F.__board().lanes.map(l => [l.pipeline, l.x]), [['5', 300], ['6', 0], ['7', null], ['8', 0]]);
  });
  test('the filters still count inside a folded lane\'s head', () => {
    const F = fold({ dealsUI: UI({ folded: [6], q: 'deal 5' }) });
    const lanes = lanesOf(F.__board().html);
    assert.deepEqual(lanes.map(l => [l.folded, l.meta[0], l.columns.flatMap(c => c.cards)]), [[false, '[n_deals {&quot;n&quot;:0}]', []], [true, '[n_deals {&quot;n&quot;:1}]', []], [false, '[n_deals {&quot;n&quot;:0}]', []], [false, '[n_deals {&quot;n&quot;:0}]', []]]);
  });
  test('while a card is dragged a folded lane steps back like the others, and comes forward again', () => {
    const F = fold({ dealsUI: UI({ folded: [6] }) });
    F.dealLockLanes(5);
    assert.deepEqual(F.__board().lanes.map(l => l.locked), [false, true, true, true]);
    F.dealLockLanes(null);
    assert.deepEqual(F.__board().lanes.map(l => l.locked), [false, false, false, false]);
  });
  test('a click on the summary strip opens a folded pipeline first, then finds its column — without moving the keyboard', () => {
    const F = fold({ dealsUI: UI({ folded: [6, 8] }) });
    F.jumpToStage(61);
    let now = F.__now();
    assert.deepEqual([now.folded, now.stored, now.into, flags(F), F.__focused()], [[8], { dealsFoldedLanes: '[8]' }, [61], [false, false, false, true], []]);
    F.jumpToStage(50); now = F.__now();
    assert.deepEqual([now.folded, now.into], [[8], [50]], 'a column of an open lane: nothing is folded or opened');
    F.jumpToStage(999); now = F.__now();
    assert.deepEqual([now.folded, now.into], [[8], []], 'a stage nobody knows: nothing happens');
  });
  test('with one pipeline chosen the folds are not touched: its board has no lanes, and the strip only scrolls', () => {
    const F = fold({ currentPipelineId: 6, deals: DEALS.filter(d => d.pipeline_id === 6), dealsUI: UI({ folded: [6] }) });
    assert.deepEqual([F.__board().stacked, columnsOf(F.__board().html).map(c => c.stage)], [false, [60, 61]], 'a pipeline folded on the other board is drawn in full here');
    F.jumpToStage(61);
    const now = F.__now();
    assert.deepEqual([now.folded, now.stored, now.into], [[6], {}, [61]]);
  });
  test('in the list the strip still sets the stage filter, and the folds are not touched', () => {
    const F = fold({ dealViewMode: 'list', dealsUI: UI({ folded: [6] }) });
    F.jumpToStage(61);
    const now = F.__now();
    assert.deepEqual([now.stage, now.folded, now.stored, now.into, now.drawn], [61, [6], {}, [], 1]);
  });
  test('the look of the button: the name as it was, a quiet highlight under the pointer, a ring for the keyboard', () => {
    const rule = sel => new RegExp('^' + sel.replace(/[.*+?^${}()|[\]\\#]/g, '\\$&') + ' \\{ ([^}]*) \\}$', 'm').exec(css)?.[1];
    assert.equal(rule('.lane-fold'), 'display: inline-flex; align-items: center; gap: 6px; margin: -3px 0 -3px -6px; padding: 3px 8px 3px 6px; border-radius: var(--r-md); text-align: left;');
    assert.equal(rule('.lane-fold:hover'), 'background: var(--hover);');
    assert.equal(rule('.lane-fold:focus-visible'), 'outline: none; box-shadow: var(--focus-ring);');
    assert.equal(rule('.lane-fold .ic'), 'color: var(--text-3);');
    assert.match(css, /^button, input, select, textarea \{ font: inherit; color: inherit; font-variant-numeric: inherit; \}$/m, 'a button takes the heading\'s type, so the name looks as it did');
    assert.match(css, /^button \{ background: none; border: none; cursor: pointer; \}$/m);
    for (const icon of ['chevron-down', 'chevron-right']) assert.ok(read('public/index.html').includes(`id="i-${icon}"`), `${icon} is in the page's icons`);
  });
  test('no words of its own: the button\'s text is the pipeline\'s name', () => {
    const fns = ['dealFoldedLanes', 'setDealLaneFolded', 'toggleDealLane'].map(f => sliceFn(deals, f, 'deals.js')).join('\n');
    assert.equal(/\bt[f]?\(/.test(fns), false);
    assert.equal(/aria-label|title=/.test(sliceFn(deals, 'renderDealsBoard', 'deals.js').split('lane-head')[1]), false, 'nothing in the head needs a label of its own');
  });
});

describe('the look: lanes under each other, each scrolling sideways by itself', () => {
  const rule = sel => { const m = new RegExp('^' + sel.replace(/[.*+?^${}()|[\]\\#]/g, '\\$&') + ' \\{ ([^}]*) \\}$', 'm').exec(css); assert.ok(m, 'no rule: ' + sel); return m[1]; };
  test('the stacked board runs downwards and scrolls up and down; a lane keeps its height and may be narrower than its columns', () => {
    assert.equal(rule('#deals-board.stacked'), 'flex-direction: column; gap: 22px; overflow-x: hidden; overflow-y: auto;');
    assert.equal(rule('#deals-board .lane'), 'flex: none; min-width: 0; display: flex; flex-direction: column; gap: 10px; transition: opacity var(--dur) var(--ease);');
    assert.equal(rule('.lane-cols'), 'display: flex; gap: 14px; overflow-x: auto; align-items: stretch; padding-bottom: 4px;');
  });
  test('a column in a lane is never taller than the cap (its cards scroll inside it); the lanes of the other pipelines step back while a card is dragged', () => {
    assert.equal(rule('.lane-cols .col-board'), 'max-height: min(480px, 62vh);');
    assert.equal(rule('#deals-board .lane.locked'), 'opacity: .45;');
    assert.match(css, /^\.col-board \.col-cards \{[^}]*overflow-y: auto;[^}]*\}$/m, 'the cards\' own scrolling, as before');
  });
  test('the head: a real heading for the pipeline\'s name, the numbers beside it', () => {
    assert.equal(rule('.lane-head'), 'display: flex; align-items: baseline; gap: 10px; padding: 0 2px;');
    assert.equal(rule('.lane-name'), 'margin: 0; font-size: var(--fs-lg); font-weight: 650;');
    assert.equal(rule('.lane-meta'), 'color: var(--text-3); font-size: var(--fs-sm); font-variant-numeric: tabular-nums;');
    assert.match(sliceFn(deals, 'renderDealsBoard', 'deals.js'), /<h2 class="lane-name"><button class="lane-fold" type="button" aria-expanded="\$\{!folded\}" onclick="toggleDealLane\(\$\{p\.id\}\)">\$\{icon\(folded \? 'chevron-right' : 'chevron-down', 'ic-sm'\)\}<span>\$\{esc\(p\.name\)\}<\/span><\/button><\/h2>/);
  });
  test('nothing else in the stylesheet reaches into the board\'s direct children or names a lane: the rules above are the ones that apply', () => {
    assert.equal((css.match(/#deals-board\s*>\s*\*/g) || []).length, 0);
    assert.equal((css.match(/\.board\s*>\s*\*/g) || []).length, 0);
    assert.deepEqual([...css.matchAll(/^([^{}\n]*\.lane[^{}\n]*) \{/gm)].map(m => m[1]), ['#deals-board .lane', '#deals-board .lane.locked', '.lane-head', '.lane-name', '.lane-fold', '.lane-fold:hover', '.lane-fold:focus-visible', '.lane-fold .ic', '.lane-meta', '.lane-cols', '.lane-cols .col-board', '.lane-none']);
    assert.match(css, /^\.board \{ display: flex; gap: 14px; overflow: auto; padding-bottom: 4px; align-items: stretch; flex: 1 1 auto; min-height: 0; \}$/m, 'the board itself is what it was');
    assert.match(css, /^\.hidden \{ display: none !important; \}$/m, 'and the list view still hides it (no rule above sets display on the board)');
    assert.doesNotMatch(rule('#deals-board.stacked'), /display/);
  });
});

describe('the words: nothing new, everything in both languages', () => {
  const dict = new Function(require('../helpers/client-fn').sliceConst('public/js/core.js', 'TRANSLATIONS').replace(/^[^{]*/, 'return '))();
  test('the lane uses words the app already has, in English and German', () => {
    for (const key of ['opt_all_pipelines', 'n_deals', 'intg_no_stages_in_pipeline', 'no_deals', 'deals_all_pipelines', 'no_pipelines'])
      for (const lang of ['en', 'de']) assert.ok(typeof dict[lang][key] === 'string' && dict[lang][key].length > 0, `${lang}.${key}`);
    const drawn = sliceFn(deals, 'renderDealsBoard', 'deals.js') + sliceFn(deals, 'dealBoardColumns', 'deals.js');
    assert.deepEqual([...new Set([...drawn.matchAll(/\bt[f]?\('([a-z_0-9]+)'/g)].map(m => m[1]))].sort(), ['add_deal', 'intg_no_stages_in_pipeline', 'n_deals', 'no_deals', 'no_pipelines']);
  });
  test('no text of its own in the markup: every word on the board comes through t() / tf() or is the workspace\'s own data', () => {
    const drawn = sliceFn(deals, 'renderDealsBoard', 'deals.js');
    const texts = [...drawn.matchAll(/>([^<>$`]*[A-Za-zÄÖÜäöü]{2,}[^<>$`]*)</g)].map(m => m[1].trim()).filter(Boolean);
    assert.deepEqual(texts, []);
    assert.ok(core.includes("opt_all_pipelines:'All pipelines'") && core.includes("opt_all_pipelines:'Alle Pipelines'"));
  });
});
