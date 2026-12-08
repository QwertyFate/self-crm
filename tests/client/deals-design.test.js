// CLIENT (static + sandboxed) tests for the Deals tab ported from
// reference/pro/src/screens/deals.js: page header with pipeline picker and
// Board/List segment, summary card with KPIs and stage strip, chip toolbar,
// a board of .col-board columns with .dcard cards, a sortable list with
// selection, bulk bar and footer. The deal modal is untouched (next step).
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFileSync } = require('child_process');
const { read, sliceFn, loadFns } = require('../helpers/client-fn');
const { ROOT } = require('../helpers/load-route');

const css   = read('public/style.css');
const html  = read('public/index.html');
const deals = read('public/js/deals.js');
const core  = read('public/js/core.js');
const count = (src, needle) => src.split(needle).length - 1;
const section = html.slice(html.indexOf('<section id="page-deals"'), html.indexOf('<!-- ── Contacts ── -->'));

describe("deals.js: filter chips gain custom dropdown fields and Unassigned (Part 18, parity with Contacts)", () => {
  test('the toolbar renders a chip per custom deal dropdown field, after the fixed three', () => {
    const r = sliceFn(deals, 'renderDealsToolbar', 'deals.js');
    assert.match(r, /dealFilterFields\(\)\.map\(f => dealsChip\('cf:' \+ f\.field_key, f\.name\)\)\.join\(''\)/);
    assert.match(sliceFn(deals, 'dealFilterFields', 'deals.js'), /dealFields\.filter\(f => f\.type === 'dropdown' && f\.options\?\.length\)/);
  });
  test('owner and stage chips offer Unassigned / Not set, and a custom-field chip lists that field\'s options', () => {
    const o = sliceFn(deals, 'openDealsChip', 'deals.js');
    assert.match(o, /value: '', label: t\('detail_unassigned'\)/);
    assert.match(o, /key\.startsWith\('cf:'\)/);
    assert.match(o, /ui\.select\(anchor, \[\{ value: null, label: t\('filter_all'\) \}, \.\.\.opts\], cur/);
  });
  test('visibleDeals (sandbox): owner/stage Unassigned and custom dropdown filters', () => {
    const extra2 = `
      const t = k => ({ or_higher: 'or higher', no_contact: 'No contact' })[k] || k;
      const esc = s => String(s ?? '');
      const localStorage = { getItem: () => null, setItem() {} };
      const currentLang = 'en';
    `;
    const F = loadFns('public/js/deals.js', ['visibleDeals'], {
      state: { deals: [], dealsUI: { q: '', owner: null, urgency: null, stage: null, cf: {}, sort: { key: 'created_at', dir: -1 }, sel: [], summary: true } },
      extra: extra2,
    });
    F.__set('deals', [
      { id: 1, title: 'A', assigned_to: 1, stage_id: 10, urgency: 0, custom_data: { source: 'Referral' } },
      { id: 2, title: 'B', assigned_to: null, stage_id: null, urgency: 0, custom_data: {} },
      { id: 3, title: 'C', assigned_to: 2, stage_id: 10, urgency: 0, custom_data: { source: 'Website' } },
    ]);
    const ui = patch => F.__set('dealsUI', { q: '', owner: null, urgency: null, stage: null, cf: {}, sort: { key: 'created_at', dir: -1 }, sel: [], summary: true, ...patch });
    ui({}); assert.deepEqual(F.visibleDeals().map(d => d.id), [1, 2, 3]);
    ui({ owner: '' }); assert.deepEqual(F.visibleDeals().map(d => d.id), [2], 'empty string = Unassigned');
    ui({ stage: '' }); assert.deepEqual(F.visibleDeals().map(d => d.id), [2]);
    ui({ cf: { source: 'Website' } }); assert.deepEqual(F.visibleDeals().map(d => d.id), [3]);
  });
  test('clearDealsFilters resets the custom-field map too', () => {
    assert.match(sliceFn(deals, 'clearDealsFilters', 'deals.js'), /dealsUI\.cf = \{\}/);
  });
});
// Until DEALS_BOARD_CHANGES Part 1 (2026-12-08) the select dropped "All pipelines" in board mode, because the board
// could only draw one pipeline's stages. The board now draws one board per pipeline there, so the option is offered
// in both views; the board still STARTS on the first pipeline and is on "All pipelines" only once that was chosen on
// the board (dealsUI.boardAll). What the board then draws: tests/client/deals-all-pipelines.test.js.
describe('deals.js: the pipeline select offers "All pipelines" in both views; the board starts on the first pipeline', () => {
  test('populatePipelineSelect always writes the all-pipelines option, and auto-picks only on a board that was not put on "All pipelines"', () => {
    const fn = sliceFn(deals, 'populatePipelineSelect', 'deals.js');
    assert.match(fn, /sel\.innerHTML = `<option value="">\$\{esc\(t\('opt_all_pipelines'\)\)\}<\/option>` \+/);
    assert.doesNotMatch(fn, /dealViewMode === 'kanban' \? ''/, 'the option no longer depends on the view');
    assert.match(fn, /if \(dealViewMode === 'kanban' && !currentPipelineId && !dealsUI\.boardAll && pipelines\.length\)\s+currentPipelineId = pipelines\[0\]\.id;/);
  });
  test('setDealView re-populates the select and refetches only if the pipeline selection actually changed', () => {
    const fn = sliceFn(deals, 'setDealView', 'deals.js');
    assert.match(fn, /populatePipelineSelect\(\);/);
    assert.match(fn, /if \(currentPipelineId !== prevPipelineId\)/);
  });
  test('loadDeals delegates to the shared populatePipelineSelect instead of its own inline copy', () => {
    const fn = sliceFn(deals, 'loadDeals', 'deals.js');
    assert.match(fn, /populatePipelineSelect\(\);/);
    assert.doesNotMatch(fn, /opt_all_pipelines/);
  });
  const load = state => loadFns('public/js/deals.js', ['populatePipelineSelect'], {
    state: { pipelines: [{ id: 5, name: 'Sales' }, { id: 6, name: 'Rentals <b>' }], currentPipelineId: null, dealViewMode: 'kanban', dealsUI: { boardAll: false }, ...state },
    extra: `
      const t = k => ({ opt_all_pipelines: 'All pipelines' })[k];
      const esc = s => String(s ?? '').replace(/</g, '&lt;');
      const fakeSel = { innerHTML: '', _value: '', set value(v) { this._value = String(v); }, get value() { return this._value; } };
      const document = { getElementById: id => id === 'deals-pipeline-select' ? fakeSel : null };
      function __picked() { return currentPipelineId; }
    `,
    expose: ['fakeSel', '__picked'],
  });
  const OPTIONS = '<option value="">All pipelines</option><option value="5">Sales</option><option value="6">Rentals &lt;b></option>';
  test('behaviorally: the board offers "All pipelines" too, and — not put on it — still opens on the first pipeline', () => {
    const F = load({});
    F.populatePipelineSelect();
    assert.equal(F.fakeSel.innerHTML, OPTIONS, 'the same options as the list, a pipeline\'s name escaped');
    assert.deepEqual([F.fakeSel.value, F.__picked()], ['5', 5], 'auto-picks the first real pipeline when none was selected');
  });
  test('behaviorally: a board that was put on "All pipelines" stays on it', () => {
    const F = load({ dealsUI: { boardAll: true } });
    F.populatePipelineSelect();
    assert.equal(F.fakeSel.innerHTML, OPTIONS);
    assert.deepEqual([F.fakeSel.value, F.__picked()], ['', null], 'no pipeline is forced on it');
    F.__set('currentPipelineId', 6); F.populatePipelineSelect();
    assert.deepEqual([F.fakeSel.value, F.__picked()], ['6', 6], 'and a chosen pipeline is kept, whatever was chosen before');
  });
  test('behaviorally: the list starts on "All pipelines" and never forces a pipeline, whatever the board\'s choice', () => {
    for (const boardAll of [false, true]) {
      const F = load({ dealViewMode: 'list', dealsUI: { boardAll } });
      F.populatePipelineSelect();
      assert.equal(F.fakeSel.innerHTML, OPTIONS);
      assert.deepEqual([F.fakeSel.value, F.__picked()], ['', null], `boardAll ${boardAll}`);
    }
  });
  test('behaviorally: a chosen pipeline that is gone is forgotten — the board falls back to the first one, the list and an all-pipelines board to all', () => {
    let F = load({ currentPipelineId: 99 });
    F.populatePipelineSelect();
    assert.deepEqual([F.fakeSel.value, F.__picked()], ['5', 5], 'the board: the first pipeline, not an empty board');
    F = load({ currentPipelineId: 99, dealsUI: { boardAll: true } });
    F.populatePipelineSelect();
    assert.deepEqual([F.fakeSel.value, F.__picked()], ['', null]);
    F = load({ currentPipelineId: 99, dealViewMode: 'list' });
    F.populatePipelineSelect();
    assert.deepEqual([F.fakeSel.value, F.__picked()], ['', null]);
  });
  test('behaviorally: without any pipeline nothing is picked, in either view', () => {
    for (const dealViewMode of ['kanban', 'list']) {
      const F = load({ pipelines: [], dealViewMode });
      F.populatePipelineSelect();
      assert.deepEqual([F.fakeSel.innerHTML, F.fakeSel.value, F.__picked()], ['<option value="">All pipelines</option>', '', null], dealViewMode);
    }
  });
});
describe('deals.js: pure helpers in a sandbox', () => {
  const extra = `
    const t = k => ({ or_higher: 'or higher', no_contact: 'No contact' })[k] || k;
    const esc = s => String(s ?? '');
    const localStorage = { getItem: () => null, setItem() {} };
    const currentLang = 'en';
  `;
  const F = loadFns('public/js/deals.js', ['fmtEUR', 'fmtEURShort', 'sumValue', 'visibleDeals', 'dealsKpis', 'urgencyBadge', 'urgencyMeta', 'urgencyLabel', 'agoDays'], {
    state: { deals: [], members: [], dealsUI: { q: '', owner: null, urgency: null, stage: null, sort: { key: 'created_at', dir: -1 }, sel: [], summary: true } },
    extra: extra + `\nconst DEAL_URGENCY = ${deals.slice(deals.indexOf('const DEAL_URGENCY = ') + 'const DEAL_URGENCY = '.length, deals.indexOf('];', deals.indexOf('const DEAL_URGENCY = ')) + 2)}`,
  });
  const seed = [
    { id: 1, title: 'Mehrfamilienhaus Köln', contact_name: 'Anna Berg', contact_company: 'Berg GmbH', value: '485000', urgency: 2, assigned_to: 1, stage_id: 10, created_at: '2026-09-01' },
    { id: 2, title: 'Portfolio Düsseldorf', contact_name: 'Jonas Kahl', contact_company: null, value: '1250000', urgency: 4, assigned_to: 2, stage_id: 11, created_at: '2026-09-10' },
    { id: 3, title: 'Büro Hamburg', contact_name: null, contact_company: null, value: null, urgency: 0, assigned_to: null, stage_id: 10, created_at: '2026-09-20' },
  ];
  test('money formats: full value stays de-DE (no cents); the short form uses k/M, not Tsd./Mio.', () => {
    assert.equal(F.fmtEUR(485000).replace(/ /g, ' '), '485.000 €');
    assert.equal(F.fmtEURShort(1250000), '1.25M €');
    assert.equal(F.fmtEURShort(48000), '48k €');
    assert.equal(F.fmtEURShort(1234), '1.23k €', 'keeps up to 2 decimals for a non-round thousand');
    assert.equal(F.fmtEURShort(950).replace(/ /g, ' '), '950 €');
    assert.equal(F.fmtEUR(null).replace(/ /g, ' '), '0 €');
  });
  test('visibleDeals applies search, owner, urgency (at least) and stage', () => {
    F.__set('deals', seed);
    const ui = (patch) => F.__set('dealsUI', { q: '', owner: null, urgency: null, stage: null, sort: { key: 'created_at', dir: -1 }, sel: [], summary: true, ...patch });
    ui({}); assert.deepEqual(F.visibleDeals().map(d => d.id), [1, 2, 3]);
    ui({ q: 'berg' }); assert.deepEqual(F.visibleDeals().map(d => d.id), [1], 'matches the company');
    ui({ q: 'hamburg' }); assert.deepEqual(F.visibleDeals().map(d => d.id), [3]);
    ui({ owner: 2 }); assert.deepEqual(F.visibleDeals().map(d => d.id), [2]);
    ui({ urgency: 2 }); assert.deepEqual(F.visibleDeals().map(d => d.id), [1, 2]);
    ui({ stage: 10 }); assert.deepEqual(F.visibleDeals().map(d => d.id), [1, 3]);
  });
  test('KPIs: pipeline value, count, average over valued deals, urgent count', () => {
    assert.deepEqual(F.dealsKpis(seed), { value: 1735000, count: 3, avg: 867500, urgent: 1 });
    assert.deepEqual(F.dealsKpis([]), { value: 0, count: 0, avg: 0, urgent: 0 });
  });
  test('urgency badges use the reference tones', () => {
    assert.match(F.urgencyBadge(4), /class="badge badge-danger"/);
    assert.match(F.urgencyBadge(3), /class="badge badge-warning"/);
    assert.match(F.urgencyBadge(2), /class="badge badge-info"/);
    assert.match(F.urgencyBadge(1), /class="badge badge-neutral"/);
    assert.equal(F.urgencyBadge(0), '');
    assert.equal(F.urgencyMeta(3).tone, 'warning');
  });
  test('agoDays reads a timestamp', () => {
    const d = new Date(); d.setDate(d.getDate() - 2);
    assert.equal(F.agoDays(d.toISOString()), '2 days ago');
    assert.equal(F.agoDays(new Date().toISOString()), 'Today');
    assert.equal(F.agoDays(null), '');
  });
});
describe('core.js: shared avatar helper and the new strings', () => {
  test('avatar() with hashed colours and initials', () => {
    assert.match(core, /^const AV_COLORS = \[/m);
    assert.match(core, /^function initialsOf\(/m); assert.match(core, /^function hashColor\(/m); assert.match(core, /^function avatar\(/m);
    const F = loadFns('public/js/core.js', ['initialsOf', 'hashColor', 'avatar'], { extra: `const esc = s => String(s ?? ''); const AV_COLORS = ${core.slice(core.indexOf('const AV_COLORS = ') + 'const AV_COLORS = '.length, core.indexOf('];', core.indexOf('const AV_COLORS = ')) + 2)}` });
    assert.equal(F.initialsOf('Anna Maria Berg'), 'AM');
    assert.match(F.avatar('Anna Berg', 'sm'), /^<span class="avatar avatar-sm" style="background:#[0-9A-Fa-f]{6}" title="Anna Berg">AB<\/span>$/);
    assert.equal(F.hashColor('x'), F.hashColor('x'));
    assert.equal(F.avatar(null), '');
  });
  test('every Deals string exists in both languages', () => {
    const en = core.slice(core.indexOf('  en: {'), core.indexOf('  de: {')), de = core.slice(core.indexOf('  de: {'), core.indexOf('function t(key)'));
    for (const k of ['deals_in_pipeline', 'deals_all_pipelines', 'kpi_pipeline_value', 'kpi_deals', 'kpi_avg_deal', 'kpi_urgent', 'kpi_urgent_foot', 'chip_owner', 'chip_urgency', 'chip_stage', 'filter_all', 'or_higher', 'clear_filters', 'btn_columns', 'show_summary', 'hide_summary', 'view_board', 'view_list', 'no_deals_match', 'try_removing_filter', 'n_selected', 'move_to_stage', 'set_urgency', 'open_deal', 'delete_deal', 'delete_deal_q', 'delete_deals_q', 'delete_deal_msg', 'deal_deleted', 'deals_deleted', 'moved_to', 'undo', 'export_csv', 'manage_pipelines', 'no_contact', 'not_set', 'created_lbl', 'updated_lbl', 'of_deals', 'total_lbl', 'col_urgency', 'col_owner', 'col_title', 'col_pipeline', 'search_deals', 'add_deal']) {
      assert.match(en, new RegExp(`(^|[ ,{])${k}:`, 'm'), `en ${k}`); assert.match(de, new RegExp(`(^|[ ,{])${k}:`, 'm'), `de ${k}`);
    }
    assert.match(en, /add_deal:'Add deal'/); assert.match(de, /add_deal:'Deal hinzufügen'/);
  });
});
describe('deals.js: the summary strip is the same in board and list (Part 34)', () => {
  // The strip used to come from currentStages(), which is empty whenever the pipeline select sits
  // on "All pipelines" — the state the list view starts in. summaryStages() falls back to every
  // pipeline's stages there, so the bar graph is on the card from the first render in either view.
  const summaryEnv = (state) => loadFns('public/js/deals.js',
    ['renderDealsSummary', 'summaryStages', 'currentPipeline', 'dealsKpis', 'sumValue', 'fmtEUR', 'fmtEURShort'], {
    state: { deals: [], pipelines: [], currentPipelineId: null, dealViewMode: 'kanban',
             dealsUI: { q: '', owner: null, urgency: null, stage: null, cf: {}, sort: { key: 'created_at', dir: -1 }, sel: [], summary: true },
             ...state },
    extra: `
      const t = k => ({ opt_all_pipelines: 'All pipelines', strip_label: 'Value by stage' })[k] || k;
      const tf = (k, p) => k + ':' + JSON.stringify(p);
      const esc = s => String(s ?? '');
      const currentLang = 'en';
      const el = { innerHTML: '', classList: { hidden: false, toggle(c, on) { this.hidden = on; } } };
      const document = { getElementById: id => id === 'deals-summary' ? el : null };
    `,
    expose: ['el'],
  });
  const PIPELINES = [
    { id: 5, name: 'Sales',   stages: [{ id: 10, name: 'Lead', color: '#111' }, { id: 11, name: 'Won', color: '#222' }] },
    { id: 6, name: 'Rentals', stages: [{ id: 20, name: 'Won', color: '#333' }] },
  ];
  const DEALS = [
    { id: 1, value: '100000', urgency: 0, stage_id: 10, pipeline_id: 5 },
    { id: 2, value: '50000',  urgency: 4, stage_id: 11, pipeline_id: 5 },
    { id: 3, value: '25000',  urgency: 0, stage_id: 20, pipeline_id: 6 },
  ];

  test('with a pipeline selected the strip charts its stages, as before', () => {
    const F = summaryEnv({ deals: DEALS.slice(0, 2), pipelines: PIPELINES, currentPipelineId: 5 });
    F.renderDealsSummary();
    assert.match(F.el.innerHTML, /class="stack"/);
    assert.equal(count(F.el.innerHTML, 'onclick="jumpToStage('), 4, 'two stages: a strip segment and a legend entry each');
    assert.match(F.el.innerHTML, /aria-label="Lead"/);
    assert.doesNotMatch(F.el.innerHTML, /Sales ·/, 'one pipeline needs no prefix');
  });

  test('on "All pipelines" (the list view default) the strip still renders, over every pipeline\'s stages', () => {
    const F = summaryEnv({ deals: DEALS, pipelines: PIPELINES, currentPipelineId: null, dealViewMode: 'list' });
    F.renderDealsSummary();
    assert.match(F.el.innerHTML, /class="stack"/, 'the bar graph must not be board-only');
    assert.match(F.el.innerHTML, /class="stack-legend"/);
    assert.equal(count(F.el.innerHTML, 'onclick="jumpToStage('), 6, 'three stages across the two pipelines');
    assert.match(F.el.innerHTML, /aria-label="Sales · Won"/);
    assert.match(F.el.innerHTML, /aria-label="Rentals · Won"/, 'same-named stages of different pipelines stay apart');
    assert.match(F.el.innerHTML, /data-jump="20"/, 'entries keep their own stage id, so the filter still works');
  });

  test('no stages anywhere: the KPIs render and the strip is simply left out', () => {
    const F = summaryEnv({ deals: [], pipelines: [], currentPipelineId: null });
    F.renderDealsSummary();
    assert.match(F.el.innerHTML, /class="kpis"/);
    assert.doesNotMatch(F.el.innerHTML, /class="stack"/);
  });

  test('the stage chip is no longer board-only, and lists every pipeline\'s stages', () => {
    assert.match(sliceFn(deals, 'renderDealsToolbar', 'deals.js'), /\$\{dealsChip\('owner'\)\}\$\{dealsChip\('urgency'\)\}\$\{dealsChip\('stage'\)\}/,
      'with the strip visible on "All pipelines" the chip that clears a stage must be reachable there too');
    assert.match(sliceFn(deals, 'openDealsChip', 'deals.js'), /summaryStages\(\)\.map\(st => \(\{ value: st\.id, label: st\.label \}\)\)/);
    assert.match(sliceFn(deals, 'dealsChip', 'deals.js'), /summaryStages\(\)\.find\(s => s\.id === v\)\?\.label/);
  });

  test('clicking a stage scrolls the board column, but filters the list instead of switching view', () => {
    const j = sliceFn(deals, 'jumpToStage', 'deals.js');
    assert.match(j, /dealViewMode === 'list'/);
    assert.match(j, /dealsUI\.stage = dealsUI\.stage === stageId \? null : stageId/, 'a second click clears the filter');
    assert.doesNotMatch(j, /setDealView\(/, 'the list no longer yanks the user over to the board');
    assert.match(j, /scrollIntoView/);
  });

  test('a stage filter survives a reload as long as the stage still exists in some pipeline', () => {
    const l = sliceFn(deals, 'loadDeals', 'deals.js');
    assert.match(l, /dealsUI\.stage !== null && dealsUI\.stage !== '' && !summaryStages\(\)\.some\(s => s\.id === dealsUI\.stage\)/);
  });
});
// 2026-10-07: while a stage move saves, the board blurs and ignores input so the user
// sees it is loading and cannot start a second move on stale columns.
describe('deals.js: the board is busy (blurred, unclickable) while a stage PATCH is in flight', () => {
  test('every stage PATCH goes through patchStage, which brackets it with setBoardBusy', () => {
    const ps = sliceFn(deals, 'patchStage', 'deals.js');
    assert.match(ps, /setBoardBusy\(true\);\s*try \{ return await api\.patch\(`\/api\/deals\/\$\{id\}\/stage`, \{ stage_id: stageId \}\); \}\s*finally \{ setBoardBusy\(false\); \}/);
    assert.equal((deals.match(/api\.patch\(`\/api\/deals\/\$\{[^}]+\}\/stage`/g) || []).length, 1, 'no stage PATCH outside patchStage');
    const mv = sliceFn(deals, 'moveDealToStage', 'deals.js');
    assert.match(mv, /const res = await patchStage\(id, stageId\);/, 'the move');
    assert.match(mv, /await patchStage\(id, prev\.stage_id\);/, 'the undo');
    assert.match(deals, /applyStage\(d, s\.id\); await patchStage\(d\.id, s\.id\);/, 'the bulk move');
  });
  test('setBoardBusy counts overlapping moves and toggles aria-busy on #deals-board', () => {
    const sb = sliceFn(deals, 'setBoardBusy', 'deals.js');
    assert.match(sb, /boardBusyCount = Math\.max\(0, boardBusyCount \+ \(on \? 1 : -1\)\);/);
    assert.match(sb, /getElementById\('deals-board'\)/);
    assert.match(sb, /if \(boardBusyCount > 0\) board\.setAttribute\('aria-busy', 'true'\); else board\.removeAttribute\('aria-busy'\);/);
  });
  test('the stylesheet blurs the busy board, blocks pointer events, and transitions both ways', () => {
    assert.match(css, /^#deals-board \{ transition: filter var\(--dur\) var\(--ease\), opacity var\(--dur\) var\(--ease\); \}$/m);
    assert.match(css, /^#deals-board\[aria-busy="true"\] \{ pointer-events: none; user-select: none; cursor: progress; filter: blur\(2px\); opacity: \.7; \}$/m);
  });
});
