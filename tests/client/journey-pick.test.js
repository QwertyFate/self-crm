// CLIENT tests for the list of workflows above the board (CUSTOMER_JOURNEY_CHANGES Part 28, 2026-11-27;
// public/js/journey-pick.js): a button that names the workflow on the board and opens a panel with the workspace's
// own workflows and the integrations' under two headings, each row saying what starts it and whether it runs.
//
// The file's own functions run against the real dictionary and stand-ins for the page (the panel is ui.popover's:
// here a stand-in that keeps what it was given). Not a browser: that the panel looks right is not shown here.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceFn, sliceConst, loadFns } = require('../helpers/client-fn');

const js   = read('public/js/journey-pick.js');
const core = read('public/js/core.js');
const html = read('public/index.html');
const css  = read('public/style.css');
const dict = new Function(sliceConst('public/js/core.js', 'TRANSLATIONS').replace(/^[^{]*/, 'return '))();
const count = (src, needle) => src.split(needle).length - 1;
const NAMES = ['journeyPickSteps', 'journeyPickButtonHtml', 'journeyPickEntries', 'journeyPickMatches', 'journeyPickItemHtml', 'journeyPickListHtml', 'openJourneyPick'];
const KEYS = ['jp_choose', 'jp_button_aria', 'jp_search', 'jp_none', 'jp_no_start', 'jp_steps_none', 'jp_steps_one', 'jp_steps_many'];

const BASE = [
  sliceFn(core, 'esc', 'core.js'), sliceConst('public/js/core.js', 'TRANSLATIONS'), sliceConst('public/js/core.js', 'ICON_ALIAS'),
  sliceFn(core, 't', 'core.js'), sliceFn(core, 'tf', 'core.js'), sliceFn(core, 'icon', 'core.js'),
  js.match(/^const JOURNEY_PICK_SEARCH_FROM = \d+;/m)[0],
  `function journeyFlow() { return journeyFlows.find(f => f.id === journeyFlowId) || null; }
   function journeyStartLines(node) { return ['Starts: ' + node.config.trigger, 'a second line']; }
   const __log = [], __focused = [];
   let __pops = [];
   const __row = (re, list) => { const m = re.exec(list.innerHTML); return m ? { dataset: { value: m[1] }, focus() { __focused.push('row ' + m[1]); } } : null; };
   const ui = { popover(anchor, content, opts) {
     const handlers = {}, inputHandlers = {};
     const list = { innerHTML: (/<div class="jr-pick-list"[^>]*>([\\s\\S]*)<\\/div>$/.exec(content) || [])[1] || '',
       querySelector(sel) { return sel.includes('is-current') ? __row(/class="menu-item jr-pick-item is-current"[^>]*data-value="([^"]*)"/, list) : __row(/class="menu-item jr-pick-item[^"]*"[^>]*data-value="([^"]*)"/, list); } };
     const input = content.includes('id="journey-pick-q"') ? { value: '', addEventListener(type, fn) { inputHandlers[type] = fn; }, focus() { __focused.push('search'); } } : null;
     const pop = { content, opts, anchor, list, input, handlers, inputHandlers, open: true,
       el: { querySelector: sel => (sel === '.jr-pick-list' ? list : sel === '#journey-pick-q' ? input : null), addEventListener(type, fn) { handlers[type] = fn; } },
       close() { if (!pop.open) return; pop.open = false; opts.onClose && opts.onClose(); } };
     __pops.push(pop);
     return pop;
   } };
   const __button = () => ({ attrs: { 'aria-expanded': 'false' }, setAttribute(k, v) { this.attrs[k] = v; }, focus() { __focused.push('button'); } });
   let __drawn = __button();
   const document = { getElementById: id => (id === 'journey-pick' ? __drawn : null) };
   function setJourneyFlow(value) { __log.push(value); __drawn = __button(); }
   function __page() { return { log: __log, focused: __focused, pops: __pops, drawn: __drawn, open: journeyPickPop }; }
   function __fresh() { __log.length = 0; __focused.length = 0; __pops = []; journeyPickPop = null; return __button(); }`,
].join('\n');
// With the integrations' part of the page (journey-fixed.js) …
const F = loadFns('public/js/journey-pick.js', NAMES, {
  state: { currentLang: 'en', journeyFlows: [], journeyFlowId: null, journeyFixed: [], journeyFixedKey: null, journeyPickPop: null },
  extra: BASE + `
   function journeyFixedShown() { return journeyFixed.find(f => f.key === journeyFixedKey) || (!journeyFlows.length && journeyFixed[0]) || null; }
   function journeyFixedName(f) { return 'Integration: ' + f.key; }`,
  expose: ['__page', '__fresh'],
});
// … and without it: the page must work all the same.
const ALONE = loadFns('public/js/journey-pick.js', NAMES.slice(0, 6), { state: { currentLang: 'en', journeyFlows: [], journeyFlowId: null, journeyPickPop: null }, extra: BASE });

const start = trigger => ({ id: 1, kind: 'start', config: { trigger } });
const step = (id, kind = 'email') => ({ id, kind, config: {} });
const flow = (id, name, { active = false, trigger = 'lead', steps = 1 } = {}) => ({ id, name, active, nodes: [start(trigger), ...Array.from({ length: steps }, (_, i) => step(100 + i))] });
const fixed = (key, { active = true, steps = 2 } = {}) => ({ key, source: 'fonio', active, switchable: true, steps: [{ kind: 'start' }, ...Array.from({ length: steps }, () => ({ kind: 'call' }))] });
function fill({ flows = [], shown = null, fx = [], key = null, lang = 'en' } = {}, f = F) {
  f.__set('journeyFlows', flows); f.__set('journeyFlowId', shown); f.__set('currentLang', lang);
  if (f === F) { f.__set('journeyFixed', fx); f.__set('journeyFixedKey', key); }
}
const MANY = () => Array.from({ length: 9 }, (_, i) => flow(i + 1, `Flow ${i + 1}`, { active: i % 2 === 0, trigger: i === 4 ? 'booking' : 'lead' }));

describe('wiring', () => {
  test('the script is loaded once, with the page\'s own', () => {
    assert.equal(count(html, '<script src="js/journey-pick.js"></script>'), 1);
    assert.ok(html.indexOf('<script src="js/journey.js">') < html.indexOf('<script src="js/journey-pick.js">'));
  });
  test('the toolbar begins with the button; the plain list and its options are gone from every file', () => {
    assert.match(sliceFn(read('public/js/journey.js'), 'journeyToolbarHtml', 'journey.js'), /const pick = journeyPickButtonHtml\(\);/);
    for (const file of ['public/js/journey.js', 'public/js/journey-fixed.js', 'public/js/journey-pick.js']) assert.doesNotMatch(read(file), /<select[^>]*jr-pick|optgroup label="\$\{esc\(t\('j[rx]_group|journeyFixedOptionsHtml/, file);
  });
  test('choosing is still setJourneyFlow with the same two kinds of value', () => {
    assert.match(sliceFn(js, 'openJourneyPick', 'journey-pick.js'), /setJourneyFlow\(value\)/);
    assert.match(sliceFn(js, 'journeyPickEntries', 'journey-pick.js'), /value: String\(f\.id\), group: 'own'/);
    assert.match(sliceFn(js, 'journeyPickEntries', 'journey-pick.js'), /value: 'fx:' \+ f\.key, group: 'fixed'/);
  });
  test('every text is the dictionary\'s, in English and German, each once; German speaks to nobody in particular', () => {
    for (const k of KEYS) { assert.equal(count(core, `${k}:'`), 2, k); assert.ok(dict.en[k] && dict.de[k], k); assert.ok(js.includes(`'${k}'`), `used: ${k}`); }
    assert.deepEqual(Object.keys(dict.en).filter(k => k.startsWith('jp_')).sort(), [...KEYS].sort(), 'none left unused');
    assert.deepEqual(Object.keys(dict.de).filter(k => k.startsWith('jp_')).sort(), [...KEYS].sort());
    for (const k of KEYS) { assert.doesNotMatch(dict.de[k], /\b(du|dein\w*|dir|dich|euch|euer\w*)\b/i, k); assert.doesNotMatch(dict.de[k], /\b(Sie|Ihr\w*|Ihnen)\b/, k); }
    for (const k of ['jr_group_own', 'jx_group', 'jx_fixed', 'jr_on', 'jr_off', 'jr_flow_aria']) assert.ok(dict.en[k] && dict.de[k] && js.includes(`'${k}'`), k);
    assert.doesNotMatch(js.slice(js.indexOf('const JOURNEY_PICK_SEARCH_FROM')).replace(/\/\/.*$/gm, ''), />[A-Z][a-z]+ [a-z]+</, 'no sentence written into the markup');
  });
  test('the look: the button, and a panel wider than a plain menu that keeps its search in place while the rows scroll', () => {
    assert.match(css, /^\.jr-pick \{ display: inline-flex; [^}]*min-width: 240px; max-width: min\(380px, 100%\);/m);
    assert.match(css, /^\.jr-pick:focus-visible, \.jr-pick\[aria-expanded="true"\] \{ outline: none; border-color: var\(--focus\); box-shadow: var\(--focus-ring\); \}/m);
    const menu = /^\.menu\.jr-pick-menu \{([^}]*)\}/m.exec(css)[1];
    assert.match(menu, /width: 400px; max-width: min\(400px, calc\(100vw - 16px\)\);/);
    assert.match(menu, /display: flex; flex-direction: column; overflow: hidden;/);
    assert.ok(css.indexOf('.menu.jr-pick-menu {') > css.indexOf('\n.menu { position: fixed;'), 'after the plain menu\'s rule, and two classes against its one: the wider limit holds');
    assert.match(css, /^\.jr-pick-list \{ flex: 1 1 auto; min-height: 0; overflow: auto;/m);
    assert.match(css, /^\.jr-pick-name \{[^}]*text-overflow: ellipsis; white-space: nowrap; \}/m, 'a long name is cut, not wrapped');
    assert.equal(count(css, '.jr-pick { width: auto;'), 0, 'the select\'s rule is gone');
  });
});

describe('the button', () => {
  test('names the workflow on the board and says what it is for', () => {
    fill({ flows: [flow(10, 'New lead'), flow(11, 'No-show')], shown: 11 });
    assert.equal(F.journeyPickButtonHtml(), '<button type="button" class="jr-pick" id="journey-pick" aria-haspopup="listbox" aria-expanded="false" aria-label="Choose a workflow – shown: No-show" onclick="openJourneyPick(this)">'
      + '<svg class="ic " aria-hidden="true"><use href="#i-journey"/></svg><span class="jr-pick-name">No-show</span><svg class="ic jr-pick-arrow" aria-hidden="true"><use href="#i-chevrons-up-down"/></svg></button>');
  });
  test('an integration\'s workflow is named with its own icon', () => {
    fill({ flows: [flow(10, 'New lead')], shown: 10, fx: [fixed('engine')], key: 'engine' });
    const out = F.journeyPickButtonHtml();
    assert.match(out, /<use href="#i-plug"\/><\/svg><span class="jr-pick-name">Integration: engine<\/span>/);
    assert.match(out, /aria-label="Choose a workflow – shown: Integration: engine"/);
  });
  test('workflows there but none on the board: it asks to choose; a name is text, in German too', () => {
    fill({ flows: [flow(10, 'New lead')], shown: 999 });
    assert.match(F.journeyPickButtonHtml(), /<span class="jr-pick-name">Choose a workflow<\/span>/);
    fill({ flows: [flow(10, '<b>"Müller" & Söhne</b>')], shown: 10, lang: 'de' });
    const out = F.journeyPickButtonHtml();
    assert.match(out, /aria-label="Workflow wählen – angezeigt: &lt;b&gt;&quot;Müller&quot; &amp; Söhne&lt;\/b&gt;"/);
    assert.match(out, /<span class="jr-pick-name">&lt;b&gt;&quot;Müller&quot; &amp; Söhne&lt;\/b&gt;<\/span>/);
    assert.doesNotMatch(out, /<b>/);
  });
  test('without the integrations\' file the button is the own workflow\'s', () => {
    fill({ flows: [flow(10, 'New lead')], shown: 10 }, ALONE);
    assert.match(ALONE.journeyPickButtonHtml(), /<use href="#i-journey"\/><\/svg><span class="jr-pick-name">New lead<\/span>/);
  });
});

describe('the rows', () => {
  test('own workflows: the running ones first, then by name — numbers as numbers, capitals and umlauts as letters', () => {
    fill({ flows: [flow(1, 'Zusage', { active: false }), flow(2, 'Flow 10', { active: true }), flow(3, 'anfrage', { active: false }), flow(4, 'Flow 2', { active: true }), flow(5, 'Ärger', { active: false })], shown: 3, lang: 'de' });
    assert.deepEqual(F.journeyPickEntries().map(e => [e.name, e.active]), [['Flow 2', true], ['Flow 10', true], ['anfrage', false], ['Ärger', false], ['Zusage', false]]);
  });
  test('each says what starts it and how many steps it has; the start box is not a step', () => {
    fill({ flows: [flow(1, 'A', { steps: 0 }), flow(2, 'B', { steps: 1 }), flow(3, 'C', { steps: 4, trigger: 'booking' }), { id: 4, name: 'D', active: false, nodes: [start(null)] }, { id: 5, name: 'E', active: false }], shown: 2 });
    assert.deepEqual(F.journeyPickEntries().map(e => [e.name, e.sub]), [['A', 'Starts: lead · no steps yet'], ['B', 'Starts: lead · 1 step'], ['C', 'Starts: booking · 4 steps'], ['D', 'No start yet · no steps yet'], ['E', 'No start yet · no steps yet']]);
    fill({ flows: [flow(1, 'A', { steps: 3 })], shown: 1, lang: 'de' });
    assert.equal(F.journeyPickEntries()[0].sub, 'Starts: lead · 3 Schritte');
    assert.deepEqual([F.journeyPickSteps(0), F.journeyPickSteps(1), F.journeyPickSteps(2)], ['noch keine Schritte', '1 Schritt', '2 Schritte']);
  });
  test('the integrations\' follow in the server\'s order, each "Fixed" with its steps; exactly the one on the board is current', () => {
    fill({ flows: [flow(10, 'Own', { active: true })], shown: 10, fx: [fixed('fonio-webhook', { steps: 6 }), fixed('engine', { active: false, steps: 1 })] });
    assert.deepEqual(F.journeyPickEntries(), [
      { value: '10', group: 'own', icon: 'journey', name: 'Own', active: true, current: true, sub: 'Starts: lead · 1 step' },
      { value: 'fx:fonio-webhook', group: 'fixed', icon: 'plug', name: 'Integration: fonio-webhook', active: true, current: false, sub: 'Fixed · 6 steps' },
      { value: 'fx:engine', group: 'fixed', icon: 'plug', name: 'Integration: engine', active: false, current: false, sub: 'Fixed · 1 step' },
    ]);
    fill({ flows: [flow(10, 'Own')], shown: 10, fx: [fixed('fonio-webhook'), fixed('engine')], key: 'engine' });
    assert.deepEqual(F.journeyPickEntries().filter(e => e.current).map(e => e.value), ['fx:engine']);
    fill({ fx: [fixed('fonio-webhook'), fixed('engine')] });
    assert.deepEqual(F.journeyPickEntries().filter(e => e.current).map(e => e.value), ['fx:fonio-webhook'], 'no workflow of its own: the first of the integrations\' is on the board');
  });
  test('without the integrations\' file: the own ones alone', () => {
    fill({ flows: [flow(10, 'Own'), flow(11, 'Other', { active: true })], shown: 10 }, ALONE);
    assert.deepEqual(ALONE.journeyPickEntries().map(e => [e.value, e.group, e.current]), [['11', 'own', false], ['10', 'own', true]]);
  });
});

describe('the panel\'s list', () => {
  test('two headings with their counts; a row: icon, name, start and steps, whether it runs, a tick on the one shown', () => {
    fill({ flows: [flow(10, 'Welcome', { active: true }), flow(11, 'No-show')], shown: 11, fx: [fixed('engine')] });
    const out = F.journeyPickListHtml(F.journeyPickEntries());
    assert.equal(out, '<div class="menu-label jr-pick-head"><span>Own workflows</span><span class="jr-pick-n">2</span></div>'
      + '<button type="button" class="menu-item jr-pick-item" role="option" aria-selected="false" data-value="10"><svg class="ic " aria-hidden="true"><use href="#i-journey"/></svg><span class="jr-pick-text"><span class="jr-pick-title">Welcome</span><span class="jr-pick-sub">Starts: lead · 1 step</span></span><span class="badge badge-success">Running</span><span class="jr-pick-tick"></span></button>'
      + '<button type="button" class="menu-item jr-pick-item is-current" role="option" aria-selected="true" data-value="11"><svg class="ic " aria-hidden="true"><use href="#i-journey"/></svg><span class="jr-pick-text"><span class="jr-pick-title">No-show</span><span class="jr-pick-sub">Starts: lead · 1 step</span></span><span class="badge">Off</span><span class="jr-pick-tick"><svg class="ic " aria-hidden="true"><use href="#i-check"/></svg></span></button>'
      + '<div class="menu-label jr-pick-head"><span>From integrations</span><span class="jr-pick-n">1</span></div>'
      + '<button type="button" class="menu-item jr-pick-item" role="option" aria-selected="false" data-value="fx:engine"><svg class="ic " aria-hidden="true"><use href="#i-plug"/></svg><span class="jr-pick-text"><span class="jr-pick-title">Integration: engine</span><span class="jr-pick-sub">Fixed · 2 steps</span></span><span class="badge badge-success">Running</span><span class="jr-pick-tick"></span></button>');
  });
  test('a group without rows has no heading; nothing at all is a sentence', () => {
    fill({ flows: [flow(10, 'Welcome')], shown: 10 });
    const own = F.journeyPickListHtml(F.journeyPickEntries());
    assert.equal(count(own, 'jr-pick-head'), 1); assert.doesNotMatch(own, /From integrations/);
    assert.equal(F.journeyPickListHtml([]), '<p class="jr-pick-none">No workflow matches the search</p>');
    fill({ lang: 'de' });
    assert.equal(F.journeyPickListHtml([]), '<p class="jr-pick-none">Kein Workflow passt zur Suche</p>');
  });
  test('every icon it uses is in the page\'s sprite (none was added)', () => {
    for (const name of ['journey', 'plug', 'check', 'search', 'chevrons-up-down']) assert.equal(count(html, `id="i-${name}"`), 1, name);
  });
  test('a name, a start and a value are text in a row', () => {
    const out = F.journeyPickItemHtml({ value: '"><script>', group: 'own', icon: 'journey', name: '<img src=x onerror=alert(1)>', active: false, current: false, sub: '<i>x</i> & "y"' });
    assert.doesNotMatch(out, /<img|<i>|<script>/);
    assert.match(out, /data-value="&quot;&gt;&lt;script&gt;"/);
    assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/); assert.match(out, /&lt;i&gt;x&lt;\/i&gt; &amp; &quot;y&quot;/);
  });
});

describe('the search', () => {
  const list = () => { fill({ flows: [flow(1, 'Welcome call', { trigger: 'lead' }), flow(2, 'No-show', { trigger: 'booking', steps: 3 })], shown: 1, fx: [fixed('engine')] }); return F.journeyPickEntries(); };
  test('nothing typed: the whole list, the same one', () => {
    const all = list();
    assert.equal(F.journeyPickMatches(all, ''), all); assert.equal(F.journeyPickMatches(all, '   '), all); assert.equal(F.journeyPickMatches(all, null), all);
  });
  test('the name, the start and the steps are searched, whatever the capitals; the order stays', () => {
    const all = list(), names = q => F.journeyPickMatches(all, q).map(e => e.name);
    assert.deepEqual(names('WELCOME'), ['Welcome call']);
    assert.deepEqual(names('  show '), ['No-show']);
    assert.deepEqual(names('booking'), ['No-show'], 'what starts it');
    assert.deepEqual(names('3 steps'), ['No-show']);
    assert.deepEqual(names('fixed'), ['Integration: engine']);
    assert.deepEqual(names('e'), ['No-show', 'Welcome call', 'Integration: engine']);
    assert.deepEqual(names('nothing like it'), []);
  });
});

describe('opening it', () => {
  test('a short list: the panel under the button, no search field, the row on the board focused; the button says it is open', () => {
    fill({ flows: [flow(10, 'Welcome'), flow(11, 'No-show')], shown: 10, fx: [fixed('engine')] });   // by name "No-show" is the first row: the one on the board is the second
    const button = F.__fresh();
    F.openJourneyPick(button);
    const p = F.__page(), pop = p.pops[0];
    assert.equal(p.pops.length, 1);
    assert.equal(pop.anchor, button);
    assert.equal(pop.opts.className, 'menu jr-pick-menu');
    assert.doesNotMatch(pop.content, /journey-pick-q/);
    assert.match(pop.content, /^<div class="jr-pick-list" role="listbox" aria-label="Workflow"><div class="menu-label jr-pick-head">/);
    assert.equal(button.attrs['aria-expanded'], 'true');
    assert.deepEqual(p.focused, ['button', 'row 10'], 'the button first — the panel hands the focus back to where it was — then the row on the board, not simply the first');
    assert.equal(p.open, pop);
  });
  test('a click on a row: the panel closes, that workflow is put on the board, and the focus is on the button drawn anew', () => {
    fill({ flows: [flow(10, 'Welcome'), flow(11, 'No-show')], shown: 11, fx: [fixed('engine')] });
    const button = F.__fresh();
    F.openJourneyPick(button);
    const pop = F.__page().pops[0];
    pop.handlers.click({ target: { closest: sel => (sel === '.jr-pick-item' ? { dataset: { value: 'fx:engine' } } : null) } });
    const p = F.__page();
    assert.deepEqual(p.log, ['fx:engine']);
    assert.equal(pop.open, false);
    assert.equal(button.attrs['aria-expanded'], 'false');
    assert.equal(p.open, null);
    assert.deepEqual(p.focused, ['button', 'row 11', 'button']);
    assert.notEqual(p.drawn, button, 'the toolbar was drawn again');
  });
  test('a click between the rows chooses nothing and leaves the panel open', () => {
    fill({ flows: [flow(10, 'Welcome')], shown: 10 });
    F.openJourneyPick(F.__fresh());
    const pop = F.__page().pops[0];
    pop.handlers.click({ target: { closest: () => null } });
    assert.deepEqual(F.__page().log, []);
    assert.equal(pop.open, true);
  });
  test('the button pressed while the panel is open closes it and opens no second one; pressed again it opens', () => {
    fill({ flows: [flow(10, 'Welcome')], shown: 10 });
    const button = F.__fresh();
    F.openJourneyPick(button); F.openJourneyPick(button);
    assert.equal(F.__page().pops.length, 1);
    assert.equal(F.__page().pops[0].open, false);
    assert.equal(button.attrs['aria-expanded'], 'false');
    F.openJourneyPick(button);
    assert.equal(F.__page().pops.length, 2);
    assert.equal(button.attrs['aria-expanded'], 'true');
  });
  test('closed from outside (Escape, a click elsewhere): the next press opens it again', () => {
    fill({ flows: [flow(10, 'Welcome')], shown: 10 });
    const button = F.__fresh();
    F.openJourneyPick(button);
    F.__page().pops[0].close();
    assert.equal(F.__page().open, null);
    F.openJourneyPick(button);
    assert.equal(F.__page().pops.length, 2);
    assert.equal(F.__page().pops[1].open, true);
  });
  test('the search field appears from eight workflows on, not before', () => {
    assert.match(js, /^const JOURNEY_PICK_SEARCH_FROM = 8;/m);
    fill({ flows: MANY().slice(0, 7), shown: 1 });
    F.openJourneyPick(F.__fresh());
    assert.equal(F.__page().pops[0].input, null);
    fill({ flows: MANY().slice(0, 6), shown: 1, fx: [fixed('engine'), fixed('calcom')] });
    F.openJourneyPick(F.__fresh());
    assert.ok(F.__page().pops[0].input, 'the integrations\' count too');
  });
  test('a long list: the search field first and focused; typing narrows the rows, Enter takes the first one left', () => {
    fill({ flows: MANY(), shown: 3 });
    const button = F.__fresh();
    F.openJourneyPick(button);
    const pop = F.__page().pops[0];
    assert.match(pop.content, /^<div class="jr-pick-search"><svg class="ic " aria-hidden="true"><use href="#i-search"\/><\/svg><input type="search" class="input" id="journey-pick-q" autocomplete="off" placeholder="Search workflows" aria-label="Search workflows"><\/div><div class="jr-pick-list"/);
    assert.deepEqual(F.__page().focused, ['button', 'search']);
    assert.equal(count(pop.list.innerHTML, 'jr-pick-item'), 9);
    pop.input.value = 'booking'; pop.inputHandlers.input();
    assert.equal(count(pop.list.innerHTML, 'class="menu-item jr-pick-item'), 1);
    assert.match(pop.list.innerHTML, /<span class="jr-pick-n">1<\/span>.*data-value="5"/, 'the heading counts what is left');
    let stopped = 0;
    pop.inputHandlers.keydown({ key: 'ArrowDown', preventDefault() { stopped++; } });
    assert.deepEqual([F.__page().log, stopped], [[], 0], 'other keys are the panel\'s own');
    pop.inputHandlers.keydown({ key: 'Enter', preventDefault() { stopped++; } });
    assert.deepEqual([F.__page().log, stopped, pop.open], [['5'], 1, false]);
  });
  test('nothing left: the sentence, and Enter chooses nothing', () => {
    fill({ flows: MANY(), shown: 3 });
    F.openJourneyPick(F.__fresh());
    const pop = F.__page().pops[0];
    pop.input.value = 'zzz'; pop.inputHandlers.input();
    assert.equal(pop.list.innerHTML, '<p class="jr-pick-none">No workflow matches the search</p>');
    pop.inputHandlers.keydown({ key: 'Enter', preventDefault() {} });
    assert.deepEqual(F.__page().log, []);
    assert.equal(pop.open, true);
    pop.input.value = ''; pop.inputHandlers.input();
    assert.equal(count(pop.list.innerHTML, 'class="menu-item jr-pick-item'), 9, 'emptied again: everything is back');
  });
});
