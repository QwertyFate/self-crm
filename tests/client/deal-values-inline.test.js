// CLIENT: the deal window's own values (title, value, the Details box) are edited one after the other.
//
// WHY (DEAL_CONTACT_CHANGES Part 2). Every value of the deal that was typed or chosen drew the WHOLE window
// again — once when its box closed, once more when the server answered. So the click on the next value hit a
// button that had just been replaced (a second click was needed), and a value opened meanwhile was drawn away
// when the answer came — its text lost or, in Chrome, saved half-typed. Now the top, the head and the side are
// drawn with dvMorph: a node that did not change stays the node it is, a box that is being typed in is left
// alone, and a node whose MEANING changed (tag, id, href, data-*) is replaced so that a click begun on the old
// one cannot land on the new one. The main part shows none of the deal's values and is no longer drawn for one.
//
// The real dvMorphSame / dvMorphKids run here on a small stand-in for the page's nodes (no browser, no jsdom in
// this suite), also against a few hundred generated trees; the deal window's commit and startEdit are sliced
// out of the source and run with stand-ins for what they reach.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceFn, loadFns } = require('../helpers/client-fn');

const dv = read('public/js/detail-views.js');
const dealDetail = sliceFn(dv, 'openDealDetail', 'detail-views.js');

/* ---------- a stand-in for the page's nodes: just what dvMorph touches, and a count of every write ---------- */
const writes = { n: 0 };
class N {
  constructor(nodeType, tagName, value) { this.nodeType = nodeType; this.tagName = tagName; this._v = value; this.kids = []; this.parent = null; this.attrs = []; }
  get nodeValue() { return this._v; } set nodeValue(v) { writes.n++; this._v = v; }
  get id() { return this.getAttribute('id') || ''; }
  get attributes() { return this.attrs.map(a => ({ name: a.name, value: a.value })); }
  getAttribute(n) { const a = this.attrs.find(x => x.name === n); return a ? a.value : null; }
  hasAttribute(n) { return this.attrs.some(x => x.name === n); }
  setAttribute(n, v) { writes.n++; const a = this.attrs.find(x => x.name === n); if (a) a.value = String(v); else this.attrs.push({ name: n, value: String(v) }); }
  removeAttribute(n) { writes.n++; this.attrs = this.attrs.filter(x => x.name !== n); }
  get classList() { return { contains: c => (this.getAttribute('class') || '').split(/\s+/).includes(c) }; }
  get firstChild() { return this.kids[0] || null; }
  get nextSibling() { if (!this.parent) return null; return this.parent.kids[this.parent.kids.indexOf(this) + 1] || null; }
  _out() { if (this.parent) { this.parent.kids.splice(this.parent.kids.indexOf(this), 1); this.parent = null; } }
  appendChild(n) { writes.n++; n._out(); n.parent = this; this.kids.push(n); return n; }
  removeChild(n) { writes.n++; assert.equal(n.parent, this, 'removeChild: not a child'); n._out(); return n; }
  replaceChild(n, old) { writes.n++; assert.equal(old.parent, this, 'replaceChild: not a child'); n._out(); this.kids[this.kids.indexOf(old)] = n; n.parent = this; old.parent = null; return old; }
  get outerHTML() {
    if (this.nodeType !== 1) return String(this._v);
    const at = [...this.attrs].sort((a, b) => (a.name < b.name ? -1 : 1)).map(a => ` ${a.name}="${a.value}"`).join('');
    return `<${this.tagName}${at}>${this.innerHTML}</${this.tagName}>`;
  }
  get innerHTML() { return this.kids.map(k => k.outerHTML).join(''); }
}
// a spec is plain data: 'text' | [tag, { attrs }, ...kids]
function build(spec) {
  if (typeof spec === 'string') return new N(3, undefined, spec);
  const [tag, attrs, ...kids] = spec, el = new N(1, tag.toUpperCase());
  for (const [k, v] of Object.entries(attrs || {})) el.attrs.push({ name: k, value: String(v) });
  for (const k of kids) { const c = build(k); c.parent = el; el.kids.push(c); }
  return el;
}
const host = (...kids) => build(['div', {}, ...kids]);
const F = loadFns('public/js/detail-views.js', ['dvMorphSame', 'dvMorphKids']);
const morph = (live, fresh) => { writes.n = 0; F.dvMorphKids(live, fresh); return writes.n; };

const BTN = (key, label, extra = {}) => ['button', { class: 'dd-ie', 'data-ie': key, ...extra }, ['span', { class: 'dd-ie-v' }, label]];
const BOX = (extra = {}) => ['span', { class: 'dd-ie-edit', ...extra }, ['input', { class: 'input' }]];

describe('dvMorph: what did not change stays the node it is', () => {
  test('nothing changed: every node is the one it was, and nothing at all is written', () => {
    const spec = [['dl', { class: 'kv' }, ['dt', {}, 'Budget'], ['dd', {}, BTN('cf:budget', '50000')], ['dt', {}, 'Quelle'], ['dd', {}, BTN('cf:quelle', 'Web')]]];
    const live = host(...spec), before = [live.kids[0], live.kids[0].kids[1], live.kids[0].kids[1].kids[0], live.kids[0].kids[3].kids[0]];
    assert.equal(morph(live, host(...spec)), 0);
    assert.deepEqual([live.kids[0], live.kids[0].kids[1], live.kids[0].kids[1].kids[0], live.kids[0].kids[3].kids[0]], before);
  });
  test('a value changed: its button is the same node, the text in it is brought up to date — the other line is not touched', () => {
    const live = host(['dd', {}, BTN('cf:budget', '50000')], ['dd', {}, BTN('cf:quelle', 'Web')]);
    const a = live.kids[0].kids[0], b = live.kids[1].kids[0], text = a.kids[0].kids[0];
    const n = morph(live, host(['dd', {}, BTN('cf:budget', '60000')], ['dd', {}, BTN('cf:quelle', 'Web')]));
    assert.equal(live.kids[0].kids[0], a); assert.equal(live.kids[1].kids[0], b);
    assert.equal(a.kids[0].kids[0], text, 'even the text node stays');
    assert.equal(text.nodeValue, '60000');
    assert.equal(n, 1, 'one write: the text');
  });
  test('other attributes are brought up to date in place: changed, added, taken away', () => {
    const live = host(['button', { class: 'step', 'data-act': 'stage', 'data-stage': '2', title: 'Angebot', 'aria-current': 'step' }, 'Angebot']);
    const node = live.kids[0];
    morph(live, host(['button', { class: 'step done', 'data-act': 'stage', 'data-stage': '2', title: 'Angebot', disabled: '' }, 'Angebot']));
    assert.equal(live.kids[0], node);
    assert.equal(node.getAttribute('class'), 'step done');
    assert.equal(node.hasAttribute('aria-current'), false);
    assert.equal(node.getAttribute('disabled'), '');
    assert.equal(node.getAttribute('data-stage'), '2');
  });
  test('nodes that are gone are taken out, new ones are put in, in their order', () => {
    const live = host(['p', {}, 'a'], ['p', {}, 'b'], ['p', {}, 'c']);
    const first = live.kids[0];
    morph(live, host(['p', {}, 'a']));
    assert.equal(live.innerHTML, '<P>a</P>'); assert.equal(live.kids[0], first);
    morph(live, host(['p', {}, 'a'], ['i', {}, 'x'], ['b', {}, 'y']));
    assert.equal(live.innerHTML, '<P>a</P><I>x</I><B>y</B>'); assert.equal(live.kids[0], first);
    morph(live, host());
    assert.equal(live.innerHTML, '');
  });
});

describe('dvMorph: a node whose meaning changed is replaced — a click begun on the old one cannot land on the new one', () => {
  const swapped = (a, b) => { const live = host(a), old = live.kids[0]; morph(live, host(b)); return live.kids[0] !== old; };
  test('another data-* value, one more or one fewer: a new node', () => {
    assert.equal(swapped(['button', { 'data-act': 'stage', 'data-stage': '1' }, 'A'], ['button', { 'data-act': 'stage', 'data-stage': '7' }, 'X']), true);
    assert.equal(swapped(['button', { 'data-act': 'qa' }, 'A'], ['button', { 'data-act': 'qa', 'data-type': 'call' }, 'A']), true);
    assert.equal(swapped(['button', { 'data-act': 'qa', 'data-type': 'call' }, 'A'], ['button', { 'data-act': 'qa' }, 'A']), true);
    assert.equal(swapped(['section', { class: 'card dd-ct', 'data-contact': '10' }], ['section', { class: 'card dd-ct', 'data-contact': '11' }]), true);
  });
  test('another tag, id or link: a new node', () => {
    assert.equal(swapped(['span', {}, 'x'], ['button', {}, 'x']), true);
    assert.equal(swapped(['div', { id: 'a' }], ['div', { id: 'b' }]), true);
    assert.equal(swapped(['a', { href: 'mailto:alt@x.de' }, 'x'], ['a', { href: 'mailto:neu@x.de' }, 'x']), true);
    assert.equal(swapped(['use', { href: '#i-chevron-up' }], ['use', { href: '#i-chevron-down' }]), true);
    assert.equal(swapped('text', ['b', {}, 'text']), true);
  });
  test('the same meaning — also with the data-* in another order, another class, label or text: the same node', () => {
    assert.equal(swapped(['button', { 'data-act': 'qa', 'data-type': 'call' }, 'A'], ['button', { 'data-type': 'call', 'data-act': 'qa' }, 'B']), false);
    assert.equal(swapped(['button', { class: 'a', 'aria-label': 'x', title: 'y' }, 'A'], ['button', { class: 'b', 'aria-label': 'z' }, 'B']), false);
    assert.equal(swapped(['a', { href: '#', 'data-act': 'open-contact', 'data-id': '10' }, 'Jonas'], ['a', { href: '#', 'data-act': 'open-contact', 'data-id': '10' }, 'Jonas B.']), false);
  });
  test('a stepper of another pipeline: no step button is reused for another stage', () => {
    const steps = ids => ids.map(i => ['button', { class: 'step', 'data-act': 'stage', 'data-stage': String(i) }, 'S' + i]);
    const live = host(['div', { class: 'stepper' }, ...steps([1, 2, 3])]), old = [...live.kids[0].kids];
    morph(live, host(['div', { class: 'stepper' }, ...steps([7, 8])]));
    assert.equal(live.kids[0].innerHTML, host(...steps([7, 8])).innerHTML);
    for (const k of live.kids[0].kids) assert.equal(old.includes(k), false);
    // the same pipeline again, one step further: every button stays, only the classes move
    const again = host(['div', { class: 'stepper' }, ...steps([7, 8])]), kept = [...again.kids[0].kids];
    morph(again, host(['div', { class: 'stepper' }, ['button', { class: 'step done', 'data-act': 'stage', 'data-stage': '7' }, 'S7'], ['button', { class: 'step current', 'data-act': 'stage', 'data-stage': '8' }, 'S8']]));
    assert.deepEqual([...again.kids[0].kids], kept);
  });
});

describe('dvMorph: a box a value is being typed into is left alone', () => {
  test('the html says a button stands there — the open box stays, with everything in it; what stands after it is still drawn', () => {
    const live = host(['dd', {}, BOX(), ['a', { class: 'ct-ext', href: 'mailto:alt@x.de' }, 'm']], ['dd', {}, BTN('ct:phone', '030')]);
    const box = live.kids[0].kids[0], input = box.kids[0];
    morph(live, host(['dd', {}, BTN('ct:email', 'neu@x.de'), ['a', { class: 'ct-ext', href: 'mailto:neu@x.de' }, 'm']], ['dd', {}, BTN('ct:phone', '040')]));
    assert.equal(live.kids[0].kids[0], box); assert.equal(box.kids[0], input);
    assert.equal(live.kids[0].kids.length, 2, 'the button the html wanted there is not put in beside it');
    assert.equal(live.kids[0].kids[1].getAttribute('href'), 'mailto:neu@x.de');
    assert.match(live.kids[1].innerHTML, /040/);
  });
  test('nothing in the box is written: not its class, not its input, not an error it shows', () => {
    const live = host(['dd', {}, ['span', { class: 'dd-ie-edit dd-w-title' }, ['input', { class: 'input', 'aria-invalid': 'true' }], ['span', { class: 'error-text' }, 'Enter a name.']]]);
    assert.equal(morph(live, host(['dd', {}, BTN('title', 'Deal')])), 0);
    assert.match(live.innerHTML, /Enter a name\./);
  });
  test('the html has nothing at that place any more: the open box still stays', () => {
    const live = host(['p', {}, 'a'], BOX());
    const box = live.kids[1];
    morph(live, host(['p', {}, 'a']));
    assert.equal(live.kids[1], box);
  });
  test('a box that is closed (data-done) is drawn away: the button stands there again', () => {
    const live = host(['dd', {}, BOX({ 'data-done': '' })]);
    morph(live, host(['dd', {}, BTN('cf:budget', '60000')]));
    assert.equal(live.innerHTML, host(['dd', {}, BTN('cf:budget', '60000')]).innerHTML);
  });
  test('an open box deep inside is kept through every box around it — unless that box itself became another (another contact)', () => {
    const card = (contact, inner) => ['section', { class: 'card dd-ct', 'data-contact': contact }, ['div', { id: 'dd-ct-all' }, ['dl', { class: 'kv' }, ['dt', {}, 'Company'], ['dd', { 'data-ct-row': 'company' }, inner]]]];
    const live = host(['section', { class: 'card' }, 'Details alt'], card('10', BOX()));
    const box = live.kids[1].kids[0].kids[0].kids[1].kids[0], section = live.kids[1];
    morph(live, host(['section', { class: 'card' }, 'Details neu'], card('10', BTN('ct:company', 'Becker Bau'))));
    assert.equal(live.kids[1], section);
    assert.equal(live.kids[1].kids[0].kids[0].kids[1].kids[0], box);
    assert.equal(live.kids[0].innerHTML, 'Details neu', 'the box beside it was drawn');
    morph(live, host(['section', { class: 'card' }, 'Details neu'], card('11', BTN('ct:company', 'Andere GmbH'))));
    assert.notEqual(live.kids[1], section);
    assert.match(live.kids[1].innerHTML, /Andere GmbH/);
    assert.doesNotMatch(live.innerHTML, /dd-ie-edit/);
  });
});

/* ---------- against a few hundred generated trees: the result is what the html says, node for node ---------- */
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const pick = (r, a) => a[Math.floor(r() * a.length)];
// a page as it stands: a few boxes deep, with texts, links, buttons that mean something — and now and then a box
// a value is being typed into (open) or one that was just closed (data-done)
function node(r, depth) {
  const x = r();
  if (x < 0.22 || depth >= 4) return pick(r, ['a', 'b', 'Web', '50000', 'Becker Bau']);
  if (x < 0.30) return ['span', { class: 'dd-ie-edit', ...(r() < 0.4 ? { 'data-done': '' } : {}) }, ['input', { class: 'input' }]];
  const attrs = {};
  if (r() < 0.4) attrs.class = pick(r, ['x', 'y', 'x y']);
  if (r() < 0.3) attrs['data-act'] = pick(r, ['stage', 'owner']);
  if (r() < 0.3) attrs['data-id'] = pick(r, ['1', '2']);
  if (r() < 0.15) attrs.id = pick(r, ['p', 'q']);
  if (r() < 0.15) attrs.href = pick(r, ['#', 'mailto:a@b.de']);
  if (r() < 0.2) attrs.title = pick(r, ['t', 'u']);
  return [pick(r, ['div', 'button', 'dd', 'a']), attrs, ...Array.from({ length: 1 + Math.floor(r() * 3) }, () => node(r, depth + 1))];
}
function tree(r) { return Array.from({ length: 2 + Math.floor(r() * 3) }, () => node(r, 1)); }
// the same page a moment later, as the html would say it: most of it as it was, here and there a text, a class, a
// meaning, a node more or fewer; where a box stood, the html has the value's button again
function later(r, spec) {
  if (typeof spec === 'string') return r() < 0.2 ? spec + '!' : spec;
  if ((spec[1].class || '').split(' ').includes('dd-ie-edit')) return ['button', { class: 'dd-ie', 'data-ie': 'v' }, 'value'];
  const attrs = { ...spec[1] };
  if (r() < 0.15) attrs.class = pick(r, ['x', 'y', 'z']);
  if (r() < 0.08) attrs['data-id'] = pick(r, ['1', '2', '3']);
  if (r() < 0.05) delete attrs['data-act'];
  if (r() < 0.05) attrs.href = 'tel:030';
  if (r() < 0.05) attrs.id = 'r';
  if (r() < 0.08) delete attrs.title;
  let kids = spec.slice(2).map(k => later(r, k));
  if (r() < 0.1) kids.splice(Math.floor(r() * kids.length), 1);
  if (r() < 0.1) kids.splice(Math.floor(r() * (kids.length + 1)), 0, node(r, 3));
  return [r() < 0.05 ? 'section' : spec[0], attrs, ...kids];
}
function page(r) { const now = tree(r); let next = now.map(k => later(r, k)); if (r() < 0.15) next.pop(); if (r() < 0.15) next.push(node(r, 2)); return [now, next]; }
// the rule, said once more on plain data — what the page must hold afterwards
const isOpenBox = s => Array.isArray(s) && (s[1].class || '').split(' ').includes('dd-ie-edit') && !('data-done' in s[1]);
const means = s => (typeof s === 'string' ? '#text' : JSON.stringify([s[0], s[1].id || '', s[1].href ?? null, Object.entries(s[1]).filter(([k]) => k.startsWith('data-')).sort()]));
function wanted(as, bs) {
  const out = [];
  for (let i = 0; i < Math.max(as.length, bs.length); i++) {
    const a = as[i], b = bs[i];
    if (a !== undefined && isOpenBox(a)) out.push(a);
    else if (b === undefined) continue;
    else if (a === undefined || means(a) !== means(b) || typeof b === 'string') out.push(b);
    else out.push([b[0], b[1], ...wanted(a.slice(2), b.slice(2))]);
  }
  return out;
}
// which nodes must still be the very objects they were: the same meaning at the same place, all the way down
function mustStay(liveKids, as, bs, found = []) {
  for (let i = 0; i < Math.min(as.length, bs.length); i++) {
    const a = as[i], b = bs[i];
    if (isOpenBox(a)) { found.push(liveKids[i]); continue; }
    if (means(a) !== means(b)) continue;
    found.push(liveKids[i]);
    if (typeof a !== 'string') mustStay(liveKids[i].kids, a.slice(2), b.slice(2), found);
  }
  for (let i = bs.length; i < as.length; i++) if (isOpenBox(as[i])) found.push(liveKids[i]);
  return found;
}
const flat = (n, out = []) => { out.push(n); n.kids.forEach(k => flat(k, out)); return out; };

describe('dvMorph on generated trees', () => {
  test('600 pairs: afterwards the page holds what the html says (an open box kept), and every node that could stay did', () => {
    let kept = 0, boxes = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const [A, B] = page(rng(seed));
      const live = host(...A), stay = mustStay(live.kids, A, B);
      F.dvMorphKids(live, host(...B));
      assert.equal(live.innerHTML, host(...wanted(A, B)).innerHTML, `seed ${seed}`);
      const now = new Set(flat(live));
      for (const n of stay) assert.ok(now.has(n), `seed ${seed}: a node that did not change was replaced`);
      const open = specs => specs.reduce((n, s) => n + (typeof s === 'string' ? 0 : isOpenBox(s) ? 1 : open(s.slice(2))), 0);
      kept += stay.length; boxes += open(wanted(A, B));
      for (const n of flat(live)) for (const k of n.kids) assert.equal(k.parent, n, `seed ${seed}: the tree is whole`);
    }
    assert.ok(kept > 3000, `the pages do share nodes (${kept})`);
    assert.ok(boxes > 100, `and many hold an open box (${boxes})`);
  });
  test('200 pages drawn a second time with the same html: not one write (an open box aside, which is never written)', () => {
    const closed = s => (typeof s === 'string' ? s : isOpenBox(s) ? 'x' : [s[0], s[1], ...s.slice(2).map(closed)]);
    for (let seed = 1; seed <= 200; seed++) {
      const B = tree(rng(seed * 7919)).map(closed);
      const live = host(...B);
      assert.equal(morph(live, host(...B)), 0, `seed ${seed}`);
    }
  });
});

describe('the box a value is typed into says when it is closed', () => {
  const edit = sliceFn(dv, 'dvInlineEdit', 'detail-views.js');
  test('closing marks it (data-done) — before the caller is told, on every way out', () => {
    assert.match(edit, /const end = \(\) => \{ done = true; wrap\.setAttribute\('data-done', ''\); \};/);
    assert.match(edit, /if \(r\.error\) \{ if \(viaBlur\) \{ end\(\); return onSave\(null, r\.error\); \} err\.textContent = r\.error; input\.setAttribute\('aria-invalid', 'true'\); input\.focus\(\); return; \} end\(\); return onSave\(r\.v\); \}\s*end\(\); onSave\(null\);/);
    assert.equal((edit.match(/done = true/g) || []).length, 1, 'only through end()');
  });
  test('dvMorph reads exactly that mark, and parses the html as a page would', () => {
    assert.match(sliceFn(dv, 'dvMorphKids', 'detail-views.js'), /if \(a && a\.nodeType === 1 && a\.classList\.contains\('dd-ie-edit'\) && !a\.hasAttribute\('data-done'\)\) \{/);
    assert.match(sliceFn(dv, 'dvMorph', 'detail-views.js'), /const fresh = document\.createElement\('template'\); fresh\.innerHTML = html; dvMorphKids\(host, fresh\.content\);/);
  });
});

/* ---------- the deal window: commit and startEdit, sliced out and run with stand-ins ---------- */
function win({ hold = false, answer = { success: true } } = {}) {
  const src = `
    const VALUES = 'top head side';
    const payload = patch => ({ title: S.d.title, value: S.d.value, custom_data: S.d.custom_data || {}, ...patch });
    const render = parts => { W.log.push('render:' + (parts === undefined ? 'ALL' : parts)); };
    const dvRefreshDeals = () => { W.log.push('board'); };
    const t = k => k, tf = (k, v) => k + ':' + JSON.stringify(v);
    const ui = { toast: (m, o) => { W.log.push('toast:' + m); W.toast = o; }, select: (anchor, options, current, cb) => { W.menus.push({ anchor, options, current, cb }); } };
    const api = { put: (url, body) => { W.log.push('PUT ' + url); W.sent.push(JSON.parse(JSON.stringify(body))); return W.wait(); }, patch: (url, body) => { W.log.push('PATCH ' + url); W.sent.push(body); return W.wait(); } };
    const contactOf = () => null, lineOf = () => null, dvContactEdit = () => { throw new Error('not a contact value'); }, commitContact = () => {};
    const DEAL_URGENCY = [{ value: 0 }, { value: 2 }], urgencyLabel = u => 'U' + u.value;
    const FIELDS = { title: { label: 'Title', size: 'title', get: () => S.d.title, parse: v => ({ v: v.trim() }), patch: v => ({ title: v }), msg: 'title updated' } };
    const dvInlineEdit = (btn, o) => { W.editors.push({ btn, ...o }); };
    const $$ = (sel, within) => { W.asked.push([sel, within]); return W.buttons; };
    ${sliceFn(dealDetail, 'commit', 'openDealDetail')}
    ${sliceFn(dealDetail, 'startEdit', 'openDealDetail')}
    return { commit, startEdit };`;
  const W = { log: [], sent: [], menus: [], editors: [], asked: [], buttons: [], answers: [] };
  W.wait = () => (hold ? new Promise(res => W.answers.push(res)) : Promise.resolve(typeof answer === 'function' ? answer() : answer));
  const S = { d: { id: 1, title: 'Dachsanierung', value: 100, urgency: 0, pipeline_id: 1, stage_id: 5, custom_data: { budget: '50000' } } };
  const deals = [{ id: 1, title: 'Dachsanierung', value: 100 }, { id: 2, title: 'Andere' }];
  const doc = { activeElement: null };
  const pipelines = [{ id: 1, name: 'Vertrieb', stages: [{ id: 5, name: 'Neu' }] }, { id: 2, name: 'Bestand', stages: [{ id: 9, name: 'Start', color: '#111' }] }];
  const dealFields = [{ field_key: 'budget', name: 'Budget', type: 'number' }, { field_key: 'quelle', name: 'Quelle', type: 'dropdown', options: ['Web', 'Messe'] }];
  const root = { the: 'window' };
  const fns = new Function('S', 'W', 'deals', 'document', 'pipelines', 'dealFields', 'root', src)(S, W, deals, doc, pipelines, dealFields, root);
  // a value's button as the page holds it
  const side = { the: 'side' };
  const button = (key, { connected = true, menu = false } = {}) => { const b = { dataset: { ie: key }, isConnected: connected, classList: { contains: c => menu && c === 'dd-ie-menu' }, closest: () => side, focus() { doc.activeElement = b; W.log.push('focus:' + key); } }; return b; };
  return { ...fns, W, S, deals, doc, button, side, root };
}
const tick = () => new Promise(r => setImmediate(r));

describe('a value of the deal is saved: drawn at once, without the main part', () => {
  test('the value stands in the window before the server has answered; the main part is not drawn for it', async () => {
    const x = win({ hold: true });
    const done = x.commit({ value: 250 }, 'value updated');
    assert.deepEqual(x.W.log, ['render:top head side', 'PUT /api/deals/1']);
    assert.equal(x.S.d.value, 250);
    assert.equal(x.deals[0].value, 100, 'the board behind follows only what is saved');
    x.W.answers[0]({ success: true }); assert.equal(await done, true);
    assert.deepEqual(x.W.log, ['render:top head side', 'PUT /api/deals/1', 'board', 'render:top head side', 'toast:value updated']);
    assert.equal(x.deals[0].value, 250);
    assert.equal(x.W.sent[0].value, 250);
  });
  test('refused: the old value is back in the window, the reason is said, the board is left alone', async () => {
    const x = win({ answer: { error: 'Serverfehler (500)' } });
    assert.equal(await x.commit({ value: 250 }, 'value updated'), false);
    assert.deepEqual(x.W.log, ['render:top head side', 'PUT /api/deals/1', 'toast:Serverfehler (500)', 'render:top head side']);
    assert.equal(x.S.d.value, 100); assert.equal(x.deals[0].value, 100);
  });
  test('another contact is the one change that draws the main part too (its hints name the contact)', async () => {
    const x = win();
    await x.commit({ contact_id: 11 }, null, { contact_name: 'Andere' });
    assert.deepEqual(x.W.log, ['render:ALL', 'PUT /api/deals/1', 'board', 'render:ALL']);
    assert.equal(x.deals[0].contact_name, 'Andere', 'what only the board shows goes to the board\'s row');
    const s = win(); await s.commit({ supplier_id: 20 }, null);
    assert.equal(s.W.log[0], 'render:top head side', 'a supplier stands in the side only');
  });
  test('"Undo" puts the old value back the same way, without a second "Undo"', async () => {
    const x = win();
    await x.commit({ title: 'Neu' }, 'title updated');
    assert.equal(x.W.toast.action.label, 'undo');
    x.W.log.length = 0;
    await x.W.toast.action.onClick();
    assert.equal(x.S.d.title, 'Dachsanierung');
    assert.deepEqual(x.W.log, ['render:top head side', 'PUT /api/deals/1', 'board', 'render:top head side']);
  });
  test('the stage and the urgency draw the same three parts (the main part shows neither)', () => {
    const move = sliceFn(dealDetail, 'move', 'openDealDetail');
    assert.match(move, /Object\.assign\(S\.d, \{ stage_id: s\.id, stage_name: s\.name, stage_color: s\.color \}\); render\(VALUES\);/);
    assert.match(move, /if \(res\?\.error\) \{ Object\.assign\(S\.d, prev\); ui\.toast\(res\.error\); render\(VALUES\); return; \}/);
    assert.doesNotMatch(move, /render\(\)/);
    assert.doesNotMatch(sliceFn(dealDetail, 'commit', 'openDealDetail'), /render\(\)/);
    assert.doesNotMatch(sliceFn(dealDetail, 'startEdit', 'openDealDetail'), /render\(\)/);
    assert.match(dealDetail, /\n  const VALUES = 'top head side';\n/);
  });
  test('nothing in the main part shows a value of the deal — that is why it need not be drawn', () => {
    for (const name of ['tabsHtml', 'miniTasks', 'miniActs', 'overviewHtml', 'hintHtml', 'tlItem', 'activityHtml', 'taskRow', 'taskFormHtml', 'tasksHtml', 'mainHtml']) {
      const used = [...sliceFn(dealDetail, name, 'openDealDetail').matchAll(/S\.d\.(\w+)/g)].map(m => m[1]);
      assert.deepEqual(used.filter(k => k !== 'id'), [], `${name} reads S.d.${used.join(', S.d.')}`);
    }
    assert.match(sliceFn(dealDetail, 'mainHtml', 'openDealDetail'), /activityHtml\(\) : S\.tab === 'tasks' \? tasksHtml\(\) : overviewHtml\(\)/);
  });
});

describe('a value of the deal is typed or chosen: what is drawn, and where the focus goes', () => {
  test('a field of the deal left unchanged, or with Esc: the three parts are drawn (the box closes), nothing is sent', () => {
    for (const v of [null, '50000']) {
      const x = win(), btn = x.button('cf:budget');
      x.startEdit(btn);
      assert.equal(x.W.editors[0].type, 'number'); assert.equal(x.W.editors[0].value, '50000');
      x.W.editors[0].onSave(v);
      assert.deepEqual(x.W.log, ['render:top head side']);
    }
  });
  test('a field of the deal changed: saved with the other fields\' values', async () => {
    const x = win();
    x.S.d.custom_data.quelle = 'Web';
    x.startEdit(x.button('cf:budget'));
    x.W.editors[0].onSave('60000'); await tick();
    assert.deepEqual(x.W.sent[0].custom_data, { budget: '60000', quelle: 'Web' });
    assert.equal(x.W.log[0], 'render:top head side');
  });
  test('the title: unchanged draws, changed saves', async () => {
    const x = win();
    x.startEdit(x.button('title'));
    x.W.editors[0].onSave('Dachsanierung');
    assert.deepEqual(x.W.log, ['render:top head side']);
    x.W.editors[0].onSave('Dach und Fassade'); await tick();
    assert.equal(x.W.sent[0].title, 'Dach und Fassade');
  });
  test('closed with the keyboard (the focus was in the box that just closed): the focus goes to that value again', () => {
    const x = win(), again = x.button('cf:budget');
    x.W.buttons = [x.button('title'), again];
    x.startEdit(x.button('cf:budget'));
    x.doc.activeElement = { closest: sel => (sel === '.dd-ie-edit[data-done]' ? {} : null) };
    x.W.editors[0].onSave(null);
    assert.deepEqual(x.W.log, ['render:top head side', 'focus:cf:budget']);
    assert.equal(x.doc.activeElement, again);
    assert.deepEqual(x.W.asked, [['[data-ie]', x.side]], 'looked for in the part the value stands in');
  });
  test('saved with Enter: the focus goes back as well — after the value was drawn', () => {
    const x = win({ hold: true }), again = x.button('cf:budget');
    x.W.buttons = [again];
    x.startEdit(x.button('cf:budget'));
    x.doc.activeElement = { closest: sel => (sel === '.dd-ie-edit[data-done]' ? {} : null) };
    x.W.editors[0].onSave('60000');
    assert.deepEqual(x.W.log, ['render:top head side', 'PUT /api/deals/1', 'focus:cf:budget']);
  });
  test('left by a click elsewhere — also into ANOTHER box that is open: the focus stays where the person put it', () => {
    for (const where of [null, { closest: () => null }, { closest: sel => (sel === '.dd-ie-edit' ? {} : null) }]) {
      const x = win();
      x.W.buttons = [x.button('cf:budget')];
      x.startEdit(x.button('cf:budget'));
      x.doc.activeElement = where;
      x.W.editors[0].onSave(null);
      assert.deepEqual(x.W.log, ['render:top head side']);
      assert.equal(x.doc.activeElement, where);
    }
  });
  test('the urgency is chosen: drawn at once, the focus back on the value, one request; refused → the old one again', async () => {
    const x = win(), btn = x.button('urgency', { menu: true });
    x.startEdit(btn);
    assert.equal(x.W.menus[0].anchor, btn); assert.equal(x.W.menus[0].current, 0);
    await x.W.menus[0].cb(2);
    assert.deepEqual(x.W.log, ['render:top head side', 'focus:urgency', 'PATCH /api/deals/1/urgency', 'board', 'toast:dv_urgency_updated']);
    assert.equal(x.S.d.urgency, 2); assert.equal(x.deals[0].urgency, 2);
    const no = win({ answer: { error: 'nein' } });
    no.startEdit(no.button('urgency', { menu: true }));
    await no.W.menus[0].cb(2);
    assert.deepEqual(no.W.log, ['render:top head side', 'focus:urgency', 'PATCH /api/deals/1/urgency', 'render:top head side', 'toast:nein']);
    assert.equal(no.S.d.urgency, 0);
  });
  test('another pipeline is chosen: saved with its first stage, the focus back; the present one again only gives the focus back', async () => {
    const x = win(), btn = x.button('pipeline', { menu: true });
    x.startEdit(btn);
    x.W.menus[0].cb(1);
    assert.deepEqual(x.W.log, ['focus:pipeline']);
    x.W.log.length = 0;
    x.W.menus[0].cb(2); await tick();
    assert.deepEqual(x.W.log.slice(0, 3), ['render:top head side', 'PUT /api/deals/1', 'focus:pipeline']);
    assert.equal(x.W.sent[0].pipeline_id, 2); assert.equal(x.W.sent[0].stage_id, 9);
    assert.equal(x.deals[0].stage_name, 'Start');
  });
  test('a dropdown field of the deal: chosen → saved, the focus back on the value', async () => {
    const x = win(), btn = x.button('cf:quelle', { menu: true });
    x.startEdit(btn);
    assert.deepEqual(x.W.menus[0].options, [{ value: '', label: 'not_set' }, { value: 'Web', label: 'Web' }, { value: 'Messe', label: 'Messe' }]);
    x.W.menus[0].cb('Messe'); await tick();
    assert.deepEqual(x.W.log.slice(0, 3), ['render:top head side', 'PUT /api/deals/1', 'focus:cf:quelle']);
    assert.equal(x.W.sent[0].custom_data.quelle, 'Messe');
  });
  test('a button that is no longer on the page is not given the focus', async () => {
    const x = win(), btn = x.button('urgency', { menu: true, connected: false });
    x.startEdit(btn);
    await x.W.menus[0].cb(2);
    assert.equal(x.W.log.includes('focus:urgency'), false);
  });
  test('the stage menu and the owner menu give the focus back to the value they were opened from', () => {
    assert.match(dealDetail, /'stage-menu': el => ui\.select\(el, pipe\(\)\.stages\.map\(s => \(\{ value: s\.id, label: s\.name \}\)\), S\.d\.stage_id, v => \{ move\(v\); if \(el\.isConnected\) el\.focus\(\); \}\),/);
    assert.match(dealDetail, /S\.d\.assigned_to, v => \{ if \(v !== S\.d\.assigned_to\) commit\(\{ assigned_to: v \}, t\('dv_owner_updated'\), \{ assigned_to_name: members\.find\(x => x\.id === v\)\?\.name \|\| null \}\); if \(el\.isConnected\) el\.focus\(\); \}\),/);
  });
});

describe('the deal window draws its three value parts in place', () => {
  const render = sliceFn(dealDetail, 'render', 'openDealDetail');
  test('top, head and side with dvMorph; the main part (the forms) written as before', () => {
    assert.match(render, /if \(parts\.includes\('top'\)\) dvMorph\(R\('#dd-top'\), topHtml\(\)\);\s*if \(parts\.includes\('head'\)\) dvMorph\(R\('#dd-head'\), headHtml\(\)\);\s*if \(parts\.includes\('main'\)\) R\('#dd-main'\)\.innerHTML = mainHtml\(\);\s*if \(parts\.includes\('side'\)\) dvMorph\(R\('#dd-side'\), sideHtml\(\)\);/);
    assert.doesNotMatch(dealDetail, /R\('#dd-(top|head|side)'\)\.innerHTML\s*=/);
  });
  test('every value that is edited in place stands in one of those three parts', () => {
    for (const [name, key] of [['topHtml', 'data-ie="title"'], ['headHtml', "ie('value'"], ['detailsCard', "ie('cf:' + f.field_key"], ['detailsCard', "ie('pipeline'"]]) assert.ok(sliceFn(dealDetail, name, 'openDealDetail').includes(key), `${name}: ${key}`);
    assert.doesNotMatch(sliceFn(dealDetail, 'mainHtml', 'openDealDetail') + sliceFn(dealDetail, 'activityHtml', 'openDealDetail') + sliceFn(dealDetail, 'tasksHtml', 'openDealDetail'), /data-ie=|\bie\(/);
  });
});
