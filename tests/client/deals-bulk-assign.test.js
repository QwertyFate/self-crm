// CLIENT (static + sandboxed) tests for BULK_EDIT_CHANGES Part 2 (2026-12-08): "Assign" in the bar over the Deals
// LIST. With deals ticked the bar shows "3 selected · Move to stage · Assign · Delete · Clear selection"; Assign
// opens the team as a menu ("Unassigned" first); one choice gives every ticked deal to that person, or to nobody,
// in ONE request (POST /api/deals/bulk/assign; tests/routes/deals-bulk-assign.test.js). The board has no tick
// boxes, so this is the list's.
//
// The real functions of public/js/deals.js in a sandbox, with the app's real words in both languages. The server,
// the menu and the toast are stand-ins that record what they are given. Not a browser (repo rule).
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceFn, sliceConst, loadFns } = require('../helpers/client-fn');

const deals = read('public/js/deals.js');
const core = read('public/js/core.js');
const WORDS = sliceConst('public/js/core.js', 'TRANSLATIONS');
const dict = new Function(WORDS.replace(/^[^{]*/, 'return '))();

const MEMBERS = [{ id: 1, name: 'Olga Owner' }, { id: 12, name: 'Anna <b>Bold</b>' }, { id: 13, name: 'Ben' }];
const row = (id, assigned_to, o = {}) => ({ id, pipeline_id: 5, stage_id: 50, stage_name: 'New', stage_color: '#111', title: `Deal ${id}`, value: 1000, urgency: 0, contact_name: null, contact_company: null,
  assigned_to, assigned_to_name: MEMBERS.find(m => m.id === assigned_to)?.name || null, created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-02T10:00:00Z', custom_data: {}, ...o });
const ROWS = [row(5, 13), row(6, null), row(8, 1)];
const NAMES = ['bulkDeals', 'bulkAssignDeals', 'renderDealsList', 'effectiveDealColumns', 'sortDeals', 'visibleDeals', 'stagesOf', 'dealsFilterActive', 'sumValue', 'fmtEUR', 'fmtDateShort', 'urgencyMeta', 'urgencyLabel', 'urgencyBadge'];
const page = (state = {}) => loadFns('public/js/deals.js', NAMES, {
  state: { deals: ROWS, members: MEMBERS, currentUser: { id: 13 }, currentPipelineId: 5, currentLang: 'en', dealViewMode: 'list', dealFields: [], dealColumns: [],
    pipelines: [{ id: 5, name: 'Sales', stages: [{ id: 50, name: 'New', color: '#111' }, { id: 51, name: 'Won', color: '#222' }] }], ticked: [5, 6, 8],
    answer: { updated: 3, assigned_to: 12, assigned_to_name: 'Anna <b>Bold</b>' }, list: [row(5, 12)], ...state },
  extra: `
    ${WORDS}
    ${['t', 'tf', 'esc'].map(f => sliceFn(core, f, 'core.js')).join('\n')}
    const DEAL_URGENCY = [{ value: 0, label: 'No urgency', tone: 'neutral' }, { value: 1, label: 'Low', tone: 'neutral' }, { value: 2, label: 'Medium', tone: 'info' }, { value: 3, label: 'High', tone: 'warning' }, { value: 4, label: 'Very urgent', tone: 'danger' }];
    const icon = () => '', avatar = () => '';
    let dealsUI = { q: '', owner: null, urgency: null, stage: null, cf: {}, sort: { key: 'created_at', dir: -1 }, sel: new Set(ticked), summary: true };
    const els = { 'deals-thead': { innerHTML: '' }, 'deals-tbody': { innerHTML: '' }, 'deals-list-foot': { innerHTML: '' }, 'deals-bulkbar': { innerHTML: 'untouched' } };
    const document = { getElementById: id => els[id] || null };
    const log = [], menus = [], toasts = [];
    const ui = { menu: (anchor, items, opts) => { menus.push({ anchor, items, opts }); }, toast: msg => { toasts.push(msg); } };
    const api = {
      post: async (url, body) => { log.push(['POST', url, JSON.parse(JSON.stringify(body))]); return answer; },
      get: async url => { log.push(['GET', url]); return list; },
    };
    function renderDeals() { log.push(['draw', deals.map(d => d.id), [...dealsUI.sel]]); }
    async function deleteDeals(ids) { log.push(['delete', ids]); }
    function __bar() { return els['deals-bulkbar'].innerHTML; }
    function __menu() { return menus[menus.length - 1]; }
    function __now() { return { log: log.splice(0), toasts: toasts.splice(0), ticked: [...dealsUI.sel], deals: deals.map(d => [d.id, d.assigned_to]), filters: [dealsUI.q, dealsUI.stage, dealsUI.sort.key] }; }
    function __set2(patch) { Object.assign(dealsUI, patch); }`,
  expose: ['__bar', '__menu', '__now', '__set2'],
});
const BEFORE = [[5, 13], [6, null], [8, 1]];
const buttons = bar => [...bar.matchAll(/<button class="btn btn-sm" type="button"(?: style="[^"]*")? onclick="([^"]*)"(?: aria-haspopup="menu")?>([^<]*)<\/button>/g)].map(m => [m[1], m[2]]);

describe('the bar over the deals list', () => {
  test('with deals ticked: how many, then Move to stage, Assign, Delete, Clear selection — in that order', () => {
    const F = page(); F.renderDealsList();
    const bar = F.__bar();
    assert.match(bar, /^<div class="bulkbar" role="toolbar"><b>3 selected<\/b>/);
    assert.deepEqual(buttons(bar), [["bulkDeals('stage',this)", 'Move to stage'], ["bulkDeals('assign',this)", 'Assign'], ["bulkDeals('delete',this)", 'Delete'], ["bulkDeals('clear',this)", 'Clear selection']]);
    assert.match(bar, /<button class="btn btn-sm" type="button" onclick="bulkDeals\('assign',this\)" aria-haspopup="menu">Assign<\/button>/, 'it opens a menu, and says so');
  });
  test('in German', () => {
    const F = page({ currentLang: 'de' }); F.renderDealsList();
    assert.deepEqual(buttons(F.__bar()).map(b => b[1]), ['In Phase verschieben', 'Zuweisen', 'Löschen', 'Auswahl aufheben']);
  });
  test('with nothing ticked there is no bar', () => {
    const F = page({ ticked: [] }); F.renderDealsList();
    assert.equal(F.__bar(), '');
  });
  test('the board has no such bar: the list alone draws it', () => {
    assert.equal(deals.split("bulkDeals('assign',this)").length - 1, 1);
    assert.ok(sliceFn(deals, 'renderDealsList', 'deals.js').includes("bulkDeals('assign',this)"));
  });
});

describe('Assign: the team as a menu', () => {
  test('"Unassigned" first, a line, then every member by name in the team\'s order — the one who is logged in marked', () => {
    const F = page(); F.bulkDeals('assign', 'the button');
    const { anchor, items } = F.__menu();
    assert.equal(anchor, 'the button');
    assert.deepEqual(items.map(i => (i.sep ? '—' : i.label)), ['Unassigned', '—', 'Olga Owner', 'Anna <b>Bold</b>', 'Ben (you)']);
    assert.deepEqual(F.__now().log, [], 'opening the menu asks the server nothing');
  });
  test('in German, and for somebody who is not in the list (no mark)', () => {
    const F = page({ currentLang: 'de', currentUser: null }); F.bulkDeals('assign', {});
    assert.deepEqual(F.__menu().items.map(i => (i.sep ? '—' : i.label)), ['Nicht zugewiesen', '—', 'Olga Owner', 'Anna <b>Bold</b>', 'Ben']);
  });
  test('the other actions of the bar are what they were', async () => {
    const F = page();
    F.bulkDeals('stage', 'b');
    assert.deepEqual(F.__menu().items.map(i => i.label), ['New', 'Won'], 'Move to stage: the stages of the ticked deals\' pipeline');
    F.bulkDeals('delete', 'b');
    assert.deepEqual(F.__now().log, [['delete', [5, 6, 8]]]);
    F.bulkDeals('clear', 'b');
    assert.equal(F.__bar(), '', 'Clear selection: the bar is gone');
  });
});

describe('choosing somebody: one request for all of them', () => {
  test('a member: the ticked ids and the member in one POST; then the deals are read again and drawn; the toast says who got how many', async () => {
    const F = page(); F.bulkDeals('assign', {});
    await F.__menu().items[3].onSelect();
    const now = F.__now();
    assert.deepEqual(now.log, [
      ['POST', '/api/deals/bulk/assign', { dealIds: [5, 6, 8], assigned_to: 12 }],
      ['GET', '/api/deals?pipeline_id=5'],
      ['draw', [5], []],
    ]);
    assert.deepEqual([now.toasts, now.ticked, now.deals], [['3 assigned to Anna <b>Bold</b>'], [], [[5, 12]]]);
  });
  test('"Unassigned": null is sent, and the toast says so', async () => {
    const F = page({ answer: { updated: 3, assigned_to: null, assigned_to_name: null } }); F.bulkDeals('assign', {});
    await F.__menu().items[0].onSelect();
    const now = F.__now();
    assert.deepEqual(now.log[0], ['POST', '/api/deals/bulk/assign', { dealIds: [5, 6, 8], assigned_to: null }]);
    assert.deepEqual(now.toasts, ['3 set to "Unassigned"']);
  });
  test('in German', async () => {
    const F = page({ currentLang: 'de' });
    await F.bulkAssignDeals(13, 'Ben'); F.__set2({ sel: new Set([5]) }); await F.bulkAssignDeals(null, null);
    assert.deepEqual(F.__now().toasts, ['3 zugewiesen an Ben', '3 auf „Nicht zugewiesen“ gesetzt']);
  });
  test('the toast says what the server changed, not what was ticked', async () => {
    const F = page({ answer: { updated: 2, assigned_to: 12, assigned_to_name: 'Anna' } });
    await F.bulkAssignDeals(12, 'Anna');
    assert.deepEqual(F.__now().toasts, ['2 assigned to Anna']);
  });
  test('on "All pipelines" every pipeline\'s deals are read again', async () => {
    const F = page({ currentPipelineId: null });
    await F.bulkAssignDeals(12, 'Anna');
    assert.deepEqual(F.__now().log[1], ['GET', '/api/deals']);
  });
  test('the pipeline, the filters and the sort stay as they were', async () => {
    const F = page(); F.__set2({ q: 'deal', stage: 50, sort: { key: 'value', dir: 1 } });
    await F.bulkAssignDeals(12, 'Anna');
    assert.deepEqual(F.__now().filters, ['deal', 50, 'value']);
    const fn = sliceFn(deals, 'bulkAssignDeals', 'deals.js');
    assert.equal(/loadDeals\(|currentPipelineId\s*=[^=]|dealsUI\.(q|stage|owner|urgency|cf|sort)\s*=/.test(fn), false);
  });
});

describe('when it does not go through', () => {
  test('a refusal: the reason is shown, nothing is read again or drawn, the list and the selection stay as they were', async () => {
    const F = page({ answer: { error: 'That person is not a member of this workspace.', code: 'assignee' } });
    await F.bulkAssignDeals(12, 'Anna');
    const now = F.__now();
    assert.deepEqual([now.log.map(l => l[0]), now.toasts, now.ticked, now.deals], [['POST'], ['That person is not a member of this workspace.'], [5, 6, 8], BEFORE]);
  });
  test('no answer at all: "Network error"', async () => {
    const F = page({ answer: null });
    await F.bulkAssignDeals(12, 'Anna');
    const now = F.__now();
    assert.deepEqual([now.log.length, now.toasts, now.ticked], [1, ['Network error'], [5, 6, 8]]);
  });
  test('nothing ticked: nothing is asked', async () => {
    const F = page({ ticked: [] });
    await F.bulkAssignDeals(12, 'Anna');
    const now = F.__now();
    assert.deepEqual([now.log, now.toasts, now.deals], [[], [], BEFORE]);
  });
  test('the change went through but the deals could not be read again: the list on screen is kept, drawn anew, and the toast still tells', async () => {
    const F = page({ list: { error: 'Server error 502' } });
    await F.bulkAssignDeals(12, 'Anna');
    const now = F.__now();
    assert.deepEqual([now.log.map(l => l[0]), now.deals, now.toasts, now.ticked], [['POST', 'GET', 'draw'], BEFORE, ['3 assigned to Anna'], []]);
  });
});

describe('the words', () => {
  test('nothing new: every word of it was there, in English and German', () => {
    const fns = sliceFn(deals, 'bulkAssignDeals', 'deals.js') + sliceFn(deals, 'bulkDeals', 'deals.js');
    const keys = [...new Set([...fns.matchAll(/\bt[f]?\('([a-z_0-9]+)'/g)].map(m => m[1]))].sort();
    assert.deepEqual(keys, ['bulk_set_unassigned', 'core_network_error', 'deals_moved_to', 'detail_unassigned', 'tk_assigned_to', 'you_marker']);
    for (const key of [...keys, 'tk_bulk_assign', 'move_to_stage', 'n_selected', 'clear_selection', 'btn_delete']) for (const lang of ['en', 'de']) assert.ok(dict[lang][key], `${lang}.${key}`);
    assert.equal(/alert\(|confirm\(/.test(fns), false);
  });
  test('the same words as on the Contacts page', () => {
    const contacts = read('public/js/contacts.js');
    for (const key of ['tk_bulk_assign', 'detail_unassigned', 'you_marker', 'bulk_set_unassigned', 'tk_assigned_to']) assert.ok(contacts.includes(`'${key}'`) && deals.includes(`'${key}'`), key);
  });
});
