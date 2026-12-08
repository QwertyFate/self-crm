// CLIENT (static + sandboxed) tests for Part 45: the deals board scrolls itself while a
// card is dragged near an edge, so a stage column off the right of the screen can be
// reached. Native drag autoscroll of an overflow container is unreliable (Safari never
// does it), so deals.js drives it: a capturing dragover on the document records the
// pointer, a requestAnimationFrame loop scrolls #deals-board sideways and the card list
// under the pointer up/down. Verified statically and in a sandbox — repo rule, no browser.
//
// DEALS_BOARD_CHANGES Part 1 (2026-12-08): with "All pipelines" on the board (one board per pipeline, under
// each other) it is not the board that scrolls sideways but the row of columns of the dragged card's own
// pipeline — dealSideScroller() names what scrolls; the last describe is about that.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceFn, loadFns } = require('../helpers/client-fn');

const deals = read('public/js/deals.js');

describe('deals.js: the drag handlers arm and disarm the autoscroll loop', () => {
  test('dragstart starts it; dragend and drop stop it (drop first, before the stage PATCH)', () => {
    assert.match(sliceFn(deals, 'dealDragStart', 'deals.js'), /dealAutoScrollStart\(\)/);
    assert.match(sliceFn(deals, 'dealDragEnd', 'deals.js'), /dealAutoScrollStop\(\)/);
    const drop = sliceFn(deals, 'dealDrop', 'deals.js');
    assert.ok(drop.indexOf('dealAutoScrollStop()') < drop.indexOf('moveDealToStage'), 'stop before the move');
  });
  test('the pointer comes from a capturing dragover on the document; the board scrolls horizontally, the card list vertically', () => {
    const start = sliceFn(deals, 'dealAutoScrollStart', 'deals.js');
    assert.match(start, /document\.addEventListener\('dragover', dealAutoScrollMove, true\)/);
    assert.match(start, /getElementById\('deals-board'\)/);
    assert.match(start, /const side = dealSideScroller\(board, s\.y\);/);
    assert.match(start, /side\.scrollLeft \+= dx/);
    assert.match(sliceFn(deals, 'dealSideScroller', 'deals.js'), /if \(!board\.classList\.contains\('stacked'\)\) return board;/, 'one pipeline: the board itself');
    assert.match(start, /closest\('\.col-board \.col-cards'\)/);
    assert.match(start, /cards\.scrollTop \+= dy/);
    assert.match(sliceFn(deals, 'dealAutoScrollStop', 'deals.js'), /removeEventListener\('dragover', dealAutoScrollMove, true\)/);
    assert.match(deals, /const DEAL_AUTOSCROLL = \{ edge: 72, max: 24 \};/);
  });
  test('the board is the horizontal scroller the loop moves (CSS: .board overflow auto)', () => {
    assert.match(read('public/style.css'), /\.board \{[^}]*overflow: auto/);
    assert.match(read('public/index.html'), /<div id="deals-board" class="board">/);
  });
});

describe('deals.js: dealEdgeScrollDelta (sandbox)', () => {
  const f = loadFns('public/js/deals.js', ['dealEdgeScrollDelta'], { extra: 'const DEAL_AUTOSCROLL = { edge: 72, max: 24 };' }).dealEdgeScrollDelta;
  test('nothing in the middle, faster towards an edge, full speed at and beyond it', () => {
    assert.equal(f(500, 200, 1000), 0);
    assert.equal(f(1000 - 72, 200, 1000), 0, 'the zone starts just inside edge px');
    assert.equal(f(1000 - 36, 200, 1000), 12, 'half-way in → half speed');
    assert.equal(f(1000, 200, 1000), 24, 'at the edge → full speed');
    assert.equal(f(1400, 200, 1000), 24, 'past the board → still full speed, capped');
    assert.equal(f(200 + 36, 200, 1000), -12);
    assert.equal(f(200, 200, 1000), -24);
    assert.equal(f(100, 200, 1000), -24);
  });
  test('a span narrower than two edge zones never scrolls', () => {
    assert.equal(f(150, 100, 240), 0);
    assert.equal(f(101, 100, 240), 0);
  });
});

// The sandbox of the frame loop: a fake document, rAF and clock. The board holds two lanes when it is stacked:
// pipeline 5's row of columns sits at y 40–300, pipeline 6's at y 340–600; pipeline 7 has no stages (no row).
const DRAGGABLE = [{ id: 7, pipeline_id: 5 }, { id: 8, pipeline_id: 6 }, { id: 9, pipeline_id: 7 }, { id: 10, pipeline_id: 99 }];
const extra = `
    const DEAL_AUTOSCROLL = { edge: 72, max: 24 };
    let now = 1000; const Date = { now: () => now };
    const frames = []; const requestAnimationFrame = fn => { frames.push(fn); return frames.length; };
    let cancelled = 0; const cancelAnimationFrame = () => { cancelled++; };
    let stacked = false;   // "All pipelines": the board holds one lane per pipeline
    const row = pid => ({ pid, scrollLeft: 40, getBoundingClientRect: () => pid === 5 ? ({ left: 200, right: 1000, top: 40, bottom: 300 }) : ({ left: 200, right: 1000, top: 340, bottom: 600 }) });
    const rows = [row(5), row(6)];
    const lanes = [...rows.map(r => ({ dataset: { pipeline: String(r.pid) }, querySelector: sel => sel === '.lane-cols' ? r : null })), { dataset: { pipeline: '7' }, querySelector: () => null }];
    const board = { scrollLeft: 100, getBoundingClientRect: () => ({ left: 200, right: 1000, top: 0, bottom: 600 }),
      classList: { contains: c => stacked && c === 'stacked' }, querySelectorAll: sel => sel === '.lane' && stacked ? lanes : [] };
    const cards = { scrollTop: 50, getBoundingClientRect: () => ({ left: 220, right: 480, top: 120, bottom: 560 }) };
    let under = null;   // what elementFromPoint finds
    const listeners = {};
    const document = {
      addEventListener: (type, fn, cap) => { listeners[type] = { fn, cap }; }, removeEventListener: type => { delete listeners[type]; },
      getElementById: id => id === 'deals-board' ? board : null, elementFromPoint: () => under };
    function __tick() { const fn = frames.shift(); if (fn) fn(); }
    function __stack(on) { stacked = on; }
    function __rows() { return [board.scrollLeft, ...rows.map(r => r.scrollLeft)]; }
    function __probe() { return { left: board.scrollLeft, top: cards.scrollTop, listeners: Object.keys(listeners), capture: listeners.dragover?.cap, frames: frames.length, cancelled, running: dealAutoScroll !== null }; }
    function __advance(ms) { now += ms; }
    function __under(el) { under = el ? { closest: sel => sel === '.col-board .col-cards' ? cards : null } : null; }`;
const load = (dragged = 7) => loadFns('public/js/deals.js', ['dealEdgeScrollDelta', 'dealSideScroller', 'dealAutoScrollMove', 'dealAutoScrollStart', 'dealAutoScrollStop'],
  { state: { dragDealId: dragged, dealAutoScroll: null, deals: DRAGGABLE }, extra, expose: ['__tick', '__probe', '__advance', '__under', '__stack', '__rows'] });

describe('deals.js: the frame loop (sandbox with a fake document, rAF and clock)', () => {

  test('scrolls the board by the delta for the last pointer position, every frame, while the drag is on', () => {
    const F = load();
    F.dealAutoScrollStart();
    let p = F.__probe(); assert.deepEqual([p.listeners, p.capture, p.frames, p.running], [['dragover'], true, 1, true]);
    F.__tick(); assert.equal(F.__probe().left, 100, 'no pointer seen yet → nothing moves');
    F.dealAutoScrollMove({ clientX: 964, clientY: 300 }); F.__tick();   // 36 px into the right zone → +12
    assert.equal(F.__probe().left, 112);
    F.__tick(); assert.equal(F.__probe().left, 124, 'keeps scrolling while the pointer stays there');
    F.dealAutoScrollMove({ clientX: 1300, clientY: 300 }); F.__tick();  // far past the right edge → +24
    assert.equal(F.__probe().left, 148);
    F.dealAutoScrollMove({ clientX: 150, clientY: 300 }); F.__tick();   // left of the board → -24
    assert.equal(F.__probe().left, 124);
    F.dealAutoScrollMove({ clientX: 600, clientY: 300 }); F.__tick();   // the middle → nothing
    assert.equal(F.__probe().left, 124);
    assert.equal(F.__probe().frames, 1, 'the loop re-arms itself each frame');
    F.dealAutoScrollStart(); assert.equal(F.__probe().frames, 1, 'a second start while running is a no-op');
  });
  test('scrolls the card list under the pointer up or down near its top or bottom edge', () => {
    const F = load();
    F.dealAutoScrollStart(); F.__under(true);
    F.dealAutoScrollMove({ clientX: 300, clientY: 560 }); F.__tick();   // bottom edge of the list → +24
    assert.deepEqual([F.__probe().left, F.__probe().top], [100, 74]);
    F.dealAutoScrollMove({ clientX: 300, clientY: 120 }); F.__tick();   // top edge → -24
    assert.equal(F.__probe().top, 50);
    F.__under(false); F.dealAutoScrollMove({ clientX: 300, clientY: 120 }); F.__tick();
    assert.equal(F.__probe().top, 50, 'nothing under the pointer → the list is left alone');
  });
  test('stops on its own when no dragover arrived for a second, when the drag id is cleared, and on stop()', () => {
    const F = load();
    F.dealAutoScrollStart(); F.dealAutoScrollMove({ clientX: 964, clientY: 300 }); F.__tick();
    F.__advance(1500); F.__tick();   // the pointer left the window (or the card was re-rendered before dragend)
    let p = F.__probe(); assert.deepEqual([p.listeners, p.running, p.frames, p.cancelled], [[], false, 0, 1]);
    F.dealAutoScrollStop(); assert.equal(F.__probe().cancelled, 1, 'stop() on a stopped loop is a no-op');
    F.dealAutoScrollStart(); F.__set('dragDealId', null); F.__tick();   // drop handled, dragDealId cleared
    p = F.__probe(); assert.deepEqual([p.listeners, p.running], [[], false]);
    F.__set('dragDealId', 9); F.dealAutoScrollStart(); F.dealAutoScrollStop();
    p = F.__probe(); assert.deepEqual([p.listeners, p.running, p.cancelled], [[], false, 3]);
  });
});

describe('deals.js: with every pipeline on the board, the dragged card\'s own row of columns scrolls (sandbox)', () => {
  const at = (F, x, y) => { F.dealAutoScrollMove({ clientX: x, clientY: y }); F.__tick(); return F.__rows(); };

  test('the row of the card\'s pipeline scrolls sideways; the board and the other pipeline\'s row stay', () => {
    const F = load(7); F.__stack(true); F.dealAutoScrollStart();
    assert.deepEqual(at(F, 964, 150), [100, 52, 40], '36 px into the right zone of its own row → +12 there, nowhere else');
    assert.deepEqual(at(F, 1300, 150), [100, 76, 40], 'past the right edge → +24');
    assert.deepEqual(at(F, 150, 150), [100, 52, 40], 'left of it → -24');
    assert.deepEqual(at(F, 600, 150), [100, 52, 40], 'the middle → nothing');
  });
  test('only while the pointer is on that row: over another pipeline\'s row, or between the rows, nothing moves', () => {
    const F = load(7); F.__stack(true); F.dealAutoScrollStart();
    assert.deepEqual(at(F, 1300, 450), [100, 40, 40], 'the pointer is on pipeline 6\'s row: the card cannot go there, and that row does not move');
    assert.deepEqual(at(F, 1300, 320), [100, 40, 40], 'between the two rows');
    assert.deepEqual(at(F, 1300, 20), [100, 40, 40], 'above the first row');
    assert.deepEqual(at(F, 1300, 40), [100, 64, 40], 'on its top edge counts as on it');
    assert.deepEqual(at(F, 1300, 300), [100, 88, 40], 'and so does its bottom edge');
  });
  test('a card of the second pipeline moves the second row; a pipeline without columns, or one that is not on the board, moves nothing', () => {
    let F = load(8); F.__stack(true); F.dealAutoScrollStart();
    assert.deepEqual(at(F, 1300, 450), [100, 40, 64]);
    assert.deepEqual(at(F, 1300, 150), [100, 40, 64], 'not the first row');
    for (const dragged of [9, 10, 404]) {
      F = load(dragged); F.__stack(true); F.dealAutoScrollStart();
      assert.deepEqual([at(F, 1300, 150), at(F, 1300, 450)], [[100, 40, 40], [100, 40, 40]], String(dragged));
    }
  });
  test('with one pipeline chosen nothing is different: the board scrolls, whatever the height of the pointer', () => {
    const F = load(7); F.dealAutoScrollStart();
    assert.deepEqual(at(F, 1300, 150), [124, 40, 40]);
    assert.deepEqual(at(F, 1300, 5000), [148, 40, 40]);
    F.__stack(true);
    assert.deepEqual(at(F, 1300, 150), [148, 64, 40], 'and the moment the board is stacked, the row takes over');
  });
});
