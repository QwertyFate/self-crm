// CLIENT: the deal window's Contact box lists every detail of the contact, is filled in right there, and folds.
//
// WHY (DEAL_CONTACT_CHANGES). The box showed name, company, email, phone and assignee, nothing of the contact's
// own fields, and nothing in it could be changed — filling in a contact meant leaving the deal. Now every detail
// stands in the box (empty ones as "Not set"), a click on a value opens it, and an arrow folds the box to the
// short preview. What is typed is saved on the CONTACT.
//
// The real functions run here against stand-ins: the top-level ones (dvContact…) and, sliced out of the deal
// window, the two that decide what is drawn again after a save (lineOf, commitContact). The rule they keep: ONE
// line is drawn again, never the whole side — the next value may already be open and typed in.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceConst, sliceFn, loadFns } = require('../helpers/client-fn');

const dv = read('public/js/detail-views.js');
const css = read('public/style.css');
const html = read('public/index.html');
const dict = new Function(sliceConst('public/js/core.js', 'TRANSLATIONS').replace(/^[^{]*/, 'return '))();
const dealDetail = sliceFn(dv, 'openDealDetail', 'detail-views.js');

// the deal window's own way to draw a value (a closure constant): taken from the source as it is
const IE = dealDetail.match(/\n  const ie = \(key, inner, label, menu\) => `[^\n]*`;\n/);
assert.ok(IE, 'the deal window still draws a value with ie(key, inner, label, menu)');

const FIELDS = [
  { field_key: 'quelle', name: 'Quelle', type: 'dropdown', options: ['Web', 'Messe', 'Empfehlung'] },
  { field_key: 'budget', name: 'Budget', type: 'number' },
  { field_key: 'geburtsdatum', name: 'Geburtsdatum', type: 'date' },
  { field_key: 'notiz', name: 'Notiz', type: 'text' },
];
const MEMBERS = [{ id: 3, name: 'Lena Vogt' }, { id: 7, name: 'Tom Hahn' }];
const jonas = () => ({ id: 10, name: 'Jonas Becker', company: 'Becker Bau', email: 'jonas@becker.de', phone: '+49 151 2345678', assigned_to: 3, assigned_to_name: 'Lena Vogt', contact_type: 'contact', custom_data: { quelle: 'Web' } });

function box({ lang = 'en', answer = { success: true }, storage } = {}) {
  const extra = `
    function t(k) { return __dict[__lang][k] ?? k; }
    function tf(key, vars = {}) { return t(key).replace(/\\{(\\w+)\\}/g, (m, k) => (k in vars ? String(vars[k]) : m)); }
    function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    function icon(name, cls = '') { return '<svg data-icon="' + name + '"></svg>'; }
    const dvNotSet = () => '<span class="muted">' + esc(t('not_set')) + '</span>';
    const ui = { toast: m => __log.toasts.push(m), select: (anchor, options, current, cb) => { __log.menus.push({ anchor, options, current, cb }); } };
    const api = { put: async (url, body) => { __log.sent.push({ url, body: JSON.parse(JSON.stringify(body)), seen: __log.peek ? __log.peek() : null }); return typeof __answer === 'function' ? __answer() : __answer; } };
    function dvInlineEdit(btn, o) { __log.editors.push({ btn, ...o }); }
    ${IE[0]}`;
  const F = loadFns('public/js/detail-views.js', ['dvDigits', 'dvContactFolded', 'dvContactFoldKeep', 'dvContactValueHtml', 'dvContactAllHtml', 'dvContactEdit', 'dvContactSave'], {
    state: { fields: null, members: null, contacts: null, deals: null, localStorage: null, __log: null, __answer: null, __dict: null, __lang: null }, extra, expose: ['ie'] });
  const log = { toasts: [], menus: [], sent: [], editors: [], saves: [], dones: 0 };
  const kept = new Map(Object.entries(storage || {}));
  const store = { getItem: k => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); } };
  const state = { fields: FIELDS.map(f => ({ ...f })), members: MEMBERS, contacts: [], deals: [], localStorage: store, __log: log, __answer: answer, __dict: dict, __lang: lang };
  for (const [k, v] of Object.entries(state)) F.__set(k, v);
  return { F, log, kept, state };
}
const labels = h => [...h.matchAll(/<dt>([^<]*)<\/dt>/g)].map(m => m[1]);
const rows = h => [...h.matchAll(/<dd data-ct-row="([^"]*)">/g)].map(m => m[1]);
const lineOfKey = (h, key) => h.split(/<dt>/).find(p => p.includes(`data-ct-row="${key}"`));

describe('the fold is remembered in this browser', () => {
  test('nothing remembered: the box is open', () => {
    const { F } = box();
    assert.equal(F.dvContactFolded(), false);
  });
  test('"1" means folded; anything else does not', () => {
    assert.equal(box({ storage: { dealContactFolded: '1' } }).F.dvContactFolded(), true);
    assert.equal(box({ storage: { dealContactFolded: '0' } }).F.dvContactFolded(), false);
    assert.equal(box({ storage: { dealContactFolded: 'true' } }).F.dvContactFolded(), false);
  });
  test('folding writes "1", unfolding takes the key away again', () => {
    const { F, kept } = box();
    F.dvContactFoldKeep(true);
    assert.equal(kept.get('dealContactFolded'), '1');
    assert.equal(F.dvContactFolded(), true);
    F.dvContactFoldKeep(false);
    assert.equal(kept.has('dealContactFolded'), false);
    assert.equal(F.dvContactFolded(), false);
  });
  test('a browser that refuses storage: the box is open and nothing breaks', () => {
    const { F } = box();
    const closed = () => { throw new Error('SecurityError'); };
    F.__set('localStorage', { getItem: closed, setItem: closed, removeItem: closed });
    assert.equal(F.dvContactFolded(), false);
    assert.doesNotThrow(() => { F.dvContactFoldKeep(true); F.dvContactFoldKeep(false); });
  });
});

describe('the unfolded box: every detail of the contact, one line each', () => {
  test('name, company, email, phone, assignee — then every contact field, in the fields\' own order', () => {
    const { F } = box();
    const h = F.dvContactAllHtml(jonas(), F.ie);
    assert.deepEqual(labels(h), ['Name', 'Company', 'Email', 'Phone', 'Assignee', 'Quelle', 'Budget', 'Geburtsdatum', 'Notiz']);
    assert.deepEqual(rows(h), ['name', 'company', 'email', 'phone', 'owner', 'cf:quelle', 'cf:budget', 'cf:geburtsdatum', 'cf:notiz']);
    assert.match(h, /^<dl class="kv" style="margin:0">/);
    assert.match(h, /<div class="help dd-ct-help">Click a value to edit, Enter saves, Esc cancels<\/div>$/);
  });
  test('in German', () => {
    const { F } = box({ lang: 'de' });
    const h = F.dvContactAllHtml(jonas(), F.ie);
    assert.deepEqual(labels(h).slice(0, 5), ['Name', 'Unternehmen', 'E-Mail', 'Telefon', 'Zuständig']);
    assert.equal((h.match(/<span class="muted">Nicht gesetzt<\/span>/g) || []).length, 3, 'budget, date and note are empty');
  });
  test('a value is a button to click; what it holds shows, an empty one reads "Not set"', () => {
    const { F } = box();
    const h = F.dvContactAllHtml(jonas(), F.ie);
    assert.match(lineOfKey(h, 'name'), /<button class="dd-ie " data-ie="ct:name"  aria-label="Edit Name"><span class="dd-ie-v">Jonas Becker<\/span><svg data-icon="pencil"><\/svg><\/button>/);
    assert.match(lineOfKey(h, 'company'), /data-ie="ct:company"[^>]*><span class="dd-ie-v">Becker Bau<\/span>/);
    assert.match(lineOfKey(h, 'cf:budget'), /data-ie="ct:cf:budget"  aria-label="Edit Budget"><span class="dd-ie-v"><span class="muted">Not set<\/span><\/span><svg data-icon="pencil">/);
    assert.match(lineOfKey(h, 'cf:notiz'), /<span class="muted">Not set<\/span>/);
  });
  test('a dropdown field is drawn as a menu, with its value', () => {
    const { F } = box();
    const line = lineOfKey(F.dvContactAllHtml(jonas(), F.ie), 'cf:quelle');
    assert.match(line, /<button class="dd-ie dd-ie-menu" data-ie="ct:cf:quelle" aria-haspopup="menu" aria-label="Edit Quelle"><span class="dd-ie-v">Web<\/span><svg data-icon="chevron-down">/);
  });
  test('email and phone carry a link to write / call; without a value, or with a number too short to dial, there is none', () => {
    const { F } = box();
    const h = F.dvContactAllHtml(jonas(), F.ie);
    assert.match(lineOfKey(h, 'email'), /<\/button><a class="ct-ext" href="mailto:jonas@becker\.de" aria-label="[^"]*Jonas Becker[^"]*" title="[^"]+"><svg data-icon="mail">/);
    assert.match(lineOfKey(h, 'phone'), /<\/button><a class="ct-ext" href="tel:\+491512345678" aria-label="[^"]*Jonas Becker[^"]*" title="[^"]+"><svg data-icon="phone">/);
    const bare = F.dvContactAllHtml({ ...jonas(), email: null, phone: '12 34' }, F.ie);
    assert.doesNotMatch(bare, /class="ct-ext"/);
    assert.match(lineOfKey(bare, 'email'), /<span class="muted">Not set<\/span>/);
    assert.match(lineOfKey(bare, 'phone'), /<span class="dd-ie-v">12 34<\/span>/);
    assert.doesNotMatch(F.dvContactValueHtml({ ...jonas(), email: null }, 'email', F.ie), /class="ct-ext"|tel:/, 'an empty email line does not borrow the phone\'s link');
    assert.doesNotMatch(F.dvContactValueHtml({ ...jonas(), phone: null }, 'phone', F.ie), /class="ct-ext"|mailto:/, 'nor the other way round');
  });
  test('the assignee is a menu of its own: the name, or "Unassigned"', () => {
    const { F } = box();
    const on = F.dvContactValueHtml(jonas(), 'owner', F.ie);
    assert.equal(on, '<button class="dd-ie dd-ie-menu" data-act="contact-owner" aria-haspopup="menu" aria-label="Edit Assignee"><span class="dd-ie-v">Lena Vogt</span><svg data-icon="chevron-down"></svg></button>');
    assert.doesNotMatch(on, /data-ie=/);
    assert.match(F.dvContactValueHtml({ ...jonas(), assigned_to: null, assigned_to_name: null }, 'owner', F.ie), /<span class="dd-ie-v"><span class="muted">Unassigned<\/span><\/span>/);
  });
  test('0 is a value, not "Not set"; null, undefined and "" are empty', () => {
    const { F } = box();
    const c = { ...jonas(), custom_data: { budget: 0, notiz: '', geburtsdatum: null } };
    assert.match(F.dvContactValueHtml(c, 'cf:budget', F.ie), /<span class="dd-ie-v">0<\/span>/);
    assert.match(F.dvContactValueHtml(c, 'cf:notiz', F.ie), /Not set/);
    assert.match(F.dvContactValueHtml(c, 'cf:geburtsdatum', F.ie), /Not set/);
    assert.match(F.dvContactValueHtml({ ...jonas(), custom_data: null }, 'cf:quelle', F.ie), /Not set/, 'a contact without any field values');
  });
  test('what people typed is text on the page: a name, a value, a field\'s name and a field\'s key', () => {
    const { F, state } = box();
    state.fields.push({ field_key: 'a"b<c', name: 'Größe "L" <x>', type: 'text' });
    const c = { ...jonas(), name: '<img src=x onerror=1>', company: 'A & "B"', custom_data: { 'a"b<c': '<b>fett</b>' } };
    const h = F.dvContactAllHtml(c, F.ie);
    assert.doesNotMatch(h, /<img|<b>fett|"L" <x>|a"b<c/);
    assert.match(h, /&lt;img src=x onerror=1&gt;/);
    assert.match(h, /A &amp; &quot;B&quot;/);
    assert.match(h, /<dt>Größe &quot;L&quot; &lt;x&gt;<\/dt><dd data-ct-row="cf:a&quot;b&lt;c"><button class="dd-ie " data-ie="ct:cf:a&quot;b&lt;c"/);
    assert.match(h, /&lt;b&gt;fett&lt;\/b&gt;/);
  });
  test('a key that is no line of the list, or a field that is gone: nothing is drawn', () => {
    const { F } = box();
    assert.equal(F.dvContactValueHtml(jonas(), 'cf:weg', F.ie), '');
    assert.equal(F.dvContactValueHtml(jonas(), 'id', F.ie), '');
    assert.equal(F.dvContactValueHtml(jonas(), 'custom_data', F.ie), '');
  });
  test('a workspace without contact fields: the five built-in lines', () => {
    const { F, state } = box();
    state.fields.length = 0;
    assert.deepEqual(rows(F.dvContactAllHtml(jonas(), F.ie)), ['name', 'company', 'email', 'phone', 'owner']);
  });
});

describe('a click on a value: what opens, and what it lets through', () => {
  const start = (key, c = jonas(), opts) => {
    const b = box(opts), btn = { id: 'btn' };
    b.F.dvContactEdit(btn, key, c, (patch, msg) => b.log.saves.push({ patch, msg }), () => { b.log.dones++; });
    return { ...b, btn, c, ed: b.log.editors[0], menu: b.log.menus[0] };
  };
  test('name, company, email, phone: a box to type in, of the right kind, holding the present value', () => {
    for (const [key, type, label, value] of [['name', 'text', 'Name', 'Jonas Becker'], ['company', 'text', 'Company', 'Becker Bau'], ['email', 'email', 'Email', 'jonas@becker.de'], ['phone', 'tel', 'Phone', '+49 151 2345678']]) {
      const { ed, btn, log } = start(key);
      assert.equal(log.editors.length, 1); assert.equal(log.menus.length, 0);
      assert.equal(ed.btn, btn); assert.equal(ed.type, type); assert.equal(ed.label, label); assert.equal(ed.value, value);
    }
    assert.equal(start('company', { ...jonas(), company: null }).ed.value, '', 'an empty one opens empty');
  });
  test('a contact field: the kind of box follows the field\'s type', () => {
    const kinds = { number: 'number', date: 'date', url: 'url', email: 'email', phone: 'tel', text: 'text', sonstwas: 'text' };
    for (const [type, input] of Object.entries(kinds)) {
      const b = box(); b.state.fields.push({ field_key: 'f', name: 'Feld', type });
      b.F.dvContactEdit({}, 'cf:f', { ...jonas(), custom_data: { f: 'x' } }, () => {}, () => {});
      assert.equal(b.log.editors[0].type, input, type);
      assert.equal(b.log.editors[0].label, 'Feld');
      assert.equal(b.log.editors[0].value, 'x');
    }
  });
  test('the name may not be emptied; an email must be one — or empty; everything else is taken as typed, trimmed', () => {
    assert.deepEqual(start('name').ed.parse('   '), { error: 'Enter a name.' });
    assert.deepEqual(start('name').ed.parse('  Erika Muster '), { v: 'Erika Muster' });
    assert.deepEqual(start('email').ed.parse('abc'), { error: 'Enter a valid email address.' });
    assert.deepEqual(start('email').ed.parse('a@b'), { error: 'Enter a valid email address.' });
    assert.deepEqual(start('email').ed.parse(' erika@muster.de '), { v: 'erika@muster.de' });
    assert.deepEqual(start('email').ed.parse(''), { v: '' }, 'an address can be taken out');
    assert.deepEqual(start('company').ed.parse(''), { v: '' });
    assert.deepEqual(start('phone').ed.parse(' 030 1234 '), { v: '030 1234' });
    assert.deepEqual(start('cf:notiz').ed.parse(' abc '), { v: 'abc' });
    assert.deepEqual(start('name', jonas(), { lang: 'de' }).ed.parse(''), { error: dict.de.dv_err_name });
  });
  test('a changed value is handed on as the one thing that changed, with the message for it', () => {
    const a = start('company'); a.ed.onSave('Becker AG');
    assert.deepEqual(a.log.saves, [{ patch: { company: 'Becker AG' }, msg: 'Company updated' }]);
    assert.equal(a.log.dones, 0);
    const b = start('email'); b.ed.onSave('');
    assert.deepEqual(b.log.saves, [{ patch: { email: '' }, msg: 'Email updated' }]);
    const d = start('name', jonas(), { lang: 'de' }); d.ed.onSave('Erika');
    assert.equal(d.log.saves[0].msg, 'Name aktualisiert');
  });
  test('a contact field: the other fields\' values travel with it, and the contact\'s own record is not written here', () => {
    const c = { ...jonas(), custom_data: { quelle: 'Web', notiz: 'alt' } }, before = c.custom_data;
    const a = start('cf:budget', c); a.ed.onSave('50000');
    assert.deepEqual(a.log.saves, [{ patch: { custom_data: { quelle: 'Web', notiz: 'alt', budget: '50000' } }, msg: 'Budget updated' }]);
    assert.equal(c.custom_data, before); assert.deepEqual(before, { quelle: 'Web', notiz: 'alt' });
    const n = start('cf:notiz', { ...jonas(), custom_data: null }); n.ed.onSave('neu');
    assert.deepEqual(n.log.saves[0].patch, { custom_data: { notiz: 'neu' } });
  });
  test('nothing changed: the line is put back, nothing is saved (a number kept as a number counts as the same)', () => {
    const a = start('company'); a.ed.onSave('Becker Bau');
    assert.deepEqual(a.log.saves, []); assert.equal(a.log.dones, 1);
    const b = start('cf:budget', { ...jonas(), custom_data: { budget: 5 } }); b.ed.onSave('5');
    assert.deepEqual(b.log.saves, []); assert.equal(b.log.dones, 1);
    const e = start('company', { ...jonas(), company: null }); e.ed.onSave('');
    assert.deepEqual(e.log.saves, []); assert.equal(e.log.dones, 1);
  });
  test('Esc: the line is put back, nothing is said', () => {
    const a = start('email'); a.ed.onSave(null);
    assert.deepEqual(a.log.saves, []); assert.equal(a.log.dones, 1); assert.deepEqual(a.log.toasts, []);
  });
  test('left with an address that is none: not saved — and said, not dropped silently; an emptied name is put back quietly', () => {
    const a = start('email'); a.ed.onSave(null, 'Enter a valid email address.');
    assert.deepEqual(a.log.saves, []); assert.equal(a.log.dones, 1);
    assert.deepEqual(a.log.toasts, ['Not saved. Enter a valid email address.']);
    const n = start('name'); n.ed.onSave(null, 'Enter a name.');
    assert.equal(n.log.dones, 1); assert.deepEqual(n.log.toasts, []);
  });
  test('a dropdown field opens a menu: "Not set" first, then its choices, the present one marked', () => {
    const { menu, btn, log } = start('cf:quelle');
    assert.equal(log.editors.length, 0);
    assert.equal(menu.anchor, btn);
    assert.deepEqual(menu.options, [{ value: '', label: 'Not set' }, { value: 'Web', label: 'Web' }, { value: 'Messe', label: 'Messe' }, { value: 'Empfehlung', label: 'Empfehlung' }]);
    assert.equal(menu.current, 'Web');
    menu.cb('Messe');
    assert.deepEqual(log.saves, [{ patch: { custom_data: { quelle: 'Messe' } }, msg: 'Quelle updated' }]);
    menu.cb('Web');
    assert.equal(log.saves.length, 1, 'the present choice again saves nothing'); assert.equal(log.dones, 1);
    const empty = start('cf:quelle', { ...jonas(), custom_data: {} });
    assert.equal(empty.menu.current, '');
    empty.menu.cb('');
    assert.deepEqual(empty.log.saves, []);
    const cleared = start('cf:quelle'); cleared.menu.cb('');
    assert.deepEqual(cleared.log.saves[0].patch, { custom_data: { quelle: '' } });
  });
  test('a dropdown field without a list of choices still opens, with "Not set" alone', () => {
    const b = box(); b.state.fields.push({ field_key: 'leer', name: 'Leer', type: 'dropdown', options: null });
    b.F.dvContactEdit({}, 'cf:leer', jonas(), () => {}, () => {});
    assert.deepEqual(b.log.menus[0].options, [{ value: '', label: 'Not set' }]);
  });
  test('what is no value of the list opens nothing: a field that is gone, the assignee (its own menu), any other key', () => {
    for (const key of ['cf:weg', 'owner', 'id', 'assigned_to', 'custom_data', 'contact_type', '']) {
      const a = start(key);
      assert.equal(a.log.editors.length + a.log.menus.length, 0, key);
      assert.equal(a.log.dones, 0); assert.deepEqual(a.log.saves, []);
    }
  });
});

describe('the save goes to the CONTACT, and to what else on the page shows that contact', () => {
  test('one request with the whole record; the new value already stands in the contact while it travels', async () => {
    const { F, log } = box();
    const c = jonas();
    log.peek = () => c.company;
    const ok = await F.dvContactSave(c, { company: 'Becker AG' });
    assert.equal(ok, true);
    assert.equal(log.sent.length, 1);
    assert.equal(log.sent[0].url, '/api/contacts/10');
    assert.deepEqual(log.sent[0].body, { name: 'Jonas Becker', company: 'Becker AG', email: 'jonas@becker.de', phone: '+49 151 2345678', assigned_to: 3, custom_data: { quelle: 'Web' }, contact_type: 'contact' });
    assert.equal(log.sent[0].seen, 'Becker AG');
    assert.equal(c.company, 'Becker AG');
    assert.deepEqual(log.toasts, [], 'the message for a save is the window\'s to give');
  });
  test('a contact without field values sends an empty set, not nothing', async () => {
    const { F, log } = box();
    await F.dvContactSave({ ...jonas(), custom_data: null }, { phone: '030' });
    assert.deepEqual(log.sent[0].body.custom_data, {});
  });
  test('the Contacts list\'s row and the deals of that contact follow a name or company', async () => {
    const { F, state } = box();
    const c = jonas(), row = { ...jonas(), last_activity_at: 'x' };
    state.contacts.push({ id: 11, name: 'Andere' }, row);
    state.deals.push({ id: 1, contact_id: 10, contact_name: 'Jonas Becker', contact_company: 'Becker Bau' }, { id: 2, contact_id: 10, contact_name: 'Jonas Becker', contact_company: 'Becker Bau' }, { id: 3, contact_id: 11, contact_name: 'Andere', contact_company: null }, { id: 4, contact_id: null, contact_name: null });
    await F.dvContactSave(c, { name: 'Jonas Bäcker' });
    assert.equal(row.name, 'Jonas Bäcker'); assert.equal(row.last_activity_at, 'x');
    assert.deepEqual(state.deals.map(d => d.contact_name), ['Jonas Bäcker', 'Jonas Bäcker', 'Andere', null]);
    await F.dvContactSave(c, { company: '' });
    assert.equal(row.company, '');
    assert.deepEqual(state.deals.map(d => d.contact_company), [null, null, null, undefined]);
    assert.equal(state.contacts[0].name, 'Andere');
  });
  test('a field or the phone does not touch the deals', async () => {
    const { F, state } = box();
    const d = { id: 1, contact_id: 10, contact_name: 'alt', contact_company: 'alt' };
    state.deals.push(d);
    await F.dvContactSave(jonas(), { custom_data: { quelle: 'Messe' } });
    await F.dvContactSave(jonas(), { phone: '030' });
    assert.deepEqual(d, { id: 1, contact_id: 10, contact_name: 'alt', contact_company: 'alt' });
  });
  test('the assignee: the name is looked up in the team, for the contact and for the list\'s row; nobody is nobody', async () => {
    const { F, state, log } = box();
    const c = jonas(), row = jonas();
    state.contacts.push(row);
    log.peek = () => c.assigned_to_name;
    await F.dvContactSave(c, { assigned_to: 7 });
    assert.equal(log.sent[0].seen, 'Tom Hahn', 'the name stands beside the id at once: the line is drawn before the answer');
    assert.deepEqual(Object.keys(log.sent[0].body).sort(), ['assigned_to', 'company', 'contact_type', 'custom_data', 'email', 'name', 'phone'], 'the name is for the page, it is not sent');
    assert.equal(log.sent[0].body.assigned_to, 7);
    assert.equal(c.assigned_to_name, 'Tom Hahn'); assert.equal(row.assigned_to, 7); assert.equal(row.assigned_to_name, 'Tom Hahn');
    await F.dvContactSave(c, { assigned_to: null });
    assert.equal(log.sent[1].body.assigned_to, null);
    assert.equal(c.assigned_to_name, null); assert.equal(row.assigned_to_name, null);
  });
  test('the list holding the very same record is fine too', async () => {
    const { F, state } = box();
    const c = jonas(); state.contacts.push(c);
    assert.equal(await F.dvContactSave(c, { company: 'X' }), true);
    assert.equal(c.company, 'X');
  });
  test('the server refuses: the old value is back, the reason is said, nothing else on the page changed', async () => {
    for (const [answer, key] of [[{ error: 'Contact with this email already exists in this workspace', code: 'email_taken' }, 'cf_err_email_taken'], [{ error: 'Serverfehler (500)' }, 'cf_err_save'], [null, 'cf_err_save']]) {   // null: no answer at all
      const { F, state, log } = box({ answer });
      const c = jonas(), row = jonas(), d = { id: 1, contact_id: 10, contact_name: 'Jonas Becker', contact_company: 'Becker Bau' };
      state.contacts.push(row); state.deals.push(d);
      const ok = await F.dvContactSave(c, { name: 'Neu', email: 'erika@muster.de' });
      assert.equal(ok, false);
      assert.equal(log.sent.length, 1, 'it was sent');
      assert.equal(c.name, 'Jonas Becker'); assert.equal(c.email, 'jonas@becker.de');
      assert.deepEqual(row, jonas()); assert.equal(d.contact_name, 'Jonas Becker');
      assert.deepEqual(log.toasts, [dict.en[key]]);
    }
  });
  test('a refused assignee keeps the name that is really saved', async () => {
    const { F } = box({ answer: { error: 'Not found' } });
    const c = jonas();
    assert.equal(await F.dvContactSave(c, { assigned_to: 7 }), false);
    assert.equal(c.assigned_to, 3); assert.equal(c.assigned_to_name, 'Lena Vogt');
  });
});

// lineOf + commitContact live inside the deal window. They are sliced out of the source and run with stand-ins
// for what they reach in there (S, R, contactOf, ie, personHtml, render, the two page refreshes).
function wired({ answer = true, hold = false } = {}) {
  const extra = `
    const R = sel => __w.nodes[sel] || null;
    const root = { the: 'window' };
    const $$ = (sel, within) => { __w.asked.push([sel, within === root]); return __w.lines; };
    const contactOf = () => __w.contact;
    const ie = () => '';
    const personHtml = c => 'PERSON:' + c.name + '/' + (c.company || '');
    const render = parts => { __w.log.push('render:' + parts); };
    const dvRefreshDeals = () => { __w.log.push('deals'); };
    const dvRefreshContacts = () => { __w.log.push('contacts'); };
    const ui = { toast: m => { __w.log.push('toast:' + m); } };
    function dvContactValueHtml(c, key) { return 'VALUE:' + key + '=' + (key === 'owner' ? c.assigned_to : key.startsWith('cf:') ? c.custom_data[key.slice(3)] : c[key]); }
    function dvContactSave(c, patch) { Object.assign(c, patch); __w.log.push('save'); return new Promise(res => { __w.answer = ok => { if (!ok) Object.assign(c, __w.old); res(ok); }; if (!__w.hold) Promise.resolve().then(() => __w.answer(__w.ok)); }); }`;   // the answer never comes in the same breath
  const F = loadFns('public/js/detail-views.js', ['lineOf', 'commitContact'], { state: { S: null, document: null, __w: null }, extra });
  const c = jonas();
  const doc = { activeElement: null };
  const button = { tag: 'button', focus() { doc.activeElement = button; w.log.push('focus'); } };
  // a line of the list as the page holds it: found by its key, written through innerHTML, with a button in it
  const line = (key, btn = button) => { const dd = { dataset: { ctRow: key }, written: [], contains: el => !!el && (el === btn || el === dd.input),
    set innerHTML(v) { dd.written.push(v); w.log.push('line'); if (doc.activeElement === dd.input || doc.activeElement === btn) doc.activeElement = null; dd.input = null; }, get innerHTML() { return dd.written[dd.written.length - 1]; },
    querySelector: sel => (sel === 'button' ? btn : null) }; return dd; };
  const dd = line('company');
  const el = { closest: sel => (sel === 'dd' ? dd : null) };
  const person = { innerHTML: 'PERSON:alt' };
  const w = { nodes: { '#dd-ct-person': person }, contact: c, log: [], asked: [], lines: [line('name', {}), dd, line('email', {})], ok: answer, hold, old: { ...c } };
  const S = { d: { id: 1, contact_id: 10, contact_name: 'Jonas Becker', contact_company: 'Becker Bau' }, gone: false, ctOpen: true };
  F.__set('S', S); F.__set('document', doc); F.__set('__w', w);
  return { F, c, S, w, dd, doc, button, el, person, line };
}

describe('after a value was typed: its own line is drawn again — never the whole side', () => {
  test('a line belongs to a value by the <dd> it stands in; something outside the list has none', () => {
    const { F, el } = wired();
    assert.equal(typeof F.lineOf(el), 'function');
    assert.equal(F.lineOf({ closest: () => null }), null);
    assert.equal(F.lineOf({ closest: () => ({ dataset: {} }) }), null, 'a <dd> of another box');
  });
  test('the line is written with what the contact holds now — that line and no other', () => {
    const { F, el, dd, c, w } = wired();
    c.company = 'Becker AG';
    F.lineOf(el)();
    assert.deepEqual(dd.written, ['VALUE:company=Becker AG']);
    assert.deepEqual(w.lines.map(l => l.written.length), [0, 1, 0]);
    assert.deepEqual(w.asked, [['#dd-ct-all [data-ct-row]', true]], 'looked for among the list\'s lines, inside this window');
  });
  test('the line is found anew each time: after the box was drawn again, the new line of that value is written', () => {
    const { F, el, dd, w, line } = wired();
    const redraw = F.lineOf(el);
    const again = line('company');
    w.lines = [line('name', {}), again];   // the box was drawn again: other nodes, the same values
    redraw();
    assert.deepEqual(dd.written, [], 'the old node is left alone');
    assert.deepEqual(again.written, ['VALUE:company=Becker Bau']);
  });
  test('the deal has no contact any more: nothing is written', () => {
    const { F, el, dd, w } = wired();
    const redraw = F.lineOf(el);
    w.contact = null;
    assert.doesNotThrow(() => redraw(true));
    assert.deepEqual(dd.written, []);
  });
  test('the focus: kept when it was in the line (Enter, Esc), given when asked for (a menu), otherwise left where it is', () => {
    const a = wired(); a.dd.input = { tag: 'input' }; a.doc.activeElement = a.dd.input;
    a.F.lineOf(a.el)();
    assert.equal(a.doc.activeElement, a.button, 'it was in the line');
    const b = wired(); const other = { tag: 'textarea' }; b.doc.activeElement = other;
    b.F.lineOf(b.el)();
    assert.equal(b.doc.activeElement, other, 'the person is elsewhere: not taken away');
    const m = wired(); m.doc.activeElement = other;
    m.F.lineOf(m.el)(true);
    assert.equal(m.doc.activeElement, m.button, 'after a choice from a menu');
  });
  test('a line that is no longer on the page (the box is folded, or shows no such value) is not written', () => {
    const { F, el, dd, w, line } = wired();
    const redraw = F.lineOf(el);
    w.lines = [];
    assert.doesNotThrow(() => redraw(true));
    assert.deepEqual(dd.written, []);
    w.lines = [line('name', {})];
    redraw(true);
    assert.deepEqual(w.lines[0].written, [], 'another value\'s line is not written instead');
  });
  test('saved: the line at once (before the answer), then the page behind — and no render of the side', async () => {
    const x = wired({ hold: true });
    const done = x.F.commitContact(x.c, { company: 'Becker AG' }, 'Company updated', x.F.lineOf(x.el), false);
    assert.deepEqual(x.w.log, ['save', 'line'], 'the line shows the new value while the request is under way');
    assert.deepEqual(x.dd.written, ['VALUE:company=Becker AG']);
    x.w.answer(true); await done;
    assert.deepEqual(x.w.log, ['save', 'line', 'deals', 'contacts', 'toast:Company updated']);
    assert.equal(x.person.innerHTML, 'PERSON:Jonas Becker/Becker AG', 'the person on top of the box follows');
    assert.deepEqual(x.S.d, { id: 1, contact_id: 10, contact_name: 'Jonas Becker', contact_company: 'Becker AG' });
    assert.equal(x.dd.written.length, 1, 'the line is not written a second time');
  });
  test('what the main part shows of the contact (name, email, phone) draws the main part again — never the side', async () => {
    for (const [patch, main] of [[{ name: 'Neu' }, true], [{ email: 'a@b.de' }, true], [{ phone: '030' }, true], [{ company: 'X' }, false], [{ custom_data: { quelle: 'Messe' } }, false], [{ assigned_to: 7 }, false]]) {
      const x = wired();
      await x.F.commitContact(x.c, patch, 'm', x.F.lineOf(x.el), false);
      const renders = x.w.log.filter(l => l.startsWith('render:'));
      // a new name also stands in the write / call links of the box: for it the side is drawn too (in place, Part 2)
      assert.deepEqual(renders, 'name' in patch ? ['render:main side'] : main ? ['render:main'] : [], JSON.stringify(patch));
      assert.equal(x.w.log.includes('deals'), 'name' in patch || 'company' in patch, 'the board behind only for what its cards show');
      assert.ok(x.w.log.includes('contacts'));
    }
    const src = sliceFn(dv, 'commitContact', 'detail-views.js');
    const folded = "if (!ok) { redraw(false); if (!S.ctOpen) render('side'); return; }";
    assert.ok(src.includes(folded), 'the one place the side is asked for: a refusal while the box is folded');
    assert.doesNotMatch(src.replace(folded, ''), /render\(\)|render\('[^']*side[^']*'\)|render\('[^']*(top|head)/, 'nowhere else is the side drawn from here');
  });
  test('refused while the box is folded: there is no line to put back, so the short lines are drawn again', async () => {
    const x = wired({ hold: true, answer: false });
    const done = x.F.commitContact(x.c, { email: 'neu@becker.de' }, 'm', x.F.lineOf(x.el), false);
    x.S.ctOpen = false; x.w.lines = [];   // folded while the request was under way
    x.w.answer(false); await done;
    assert.deepEqual(x.w.log, ['save', 'line', 'render:side']);
    const open = wired({ answer: false });
    await open.F.commitContact(open.c, { email: 'neu@becker.de' }, 'm', open.F.lineOf(open.el), false);
    assert.equal(open.w.log.includes('render:side'), false, 'unfolded, the line is enough');
  });
  test('a choice from a menu: the line takes the focus when it is drawn — a refusal that arrives later does not take it back', async () => {
    const x = wired({ hold: true, answer: false });
    const other = { tag: 'input' };
    const done = x.F.commitContact(x.c, { assigned_to: 7 }, 'm', x.F.lineOf(x.el), true);
    assert.equal(x.doc.activeElement, x.button);
    x.doc.activeElement = other;   // the person went on to the next value and types
    x.w.answer(false); await done;
    assert.equal(x.doc.activeElement, other, 'still there');
    assert.equal(x.dd.written.length, 2, 'the line is drawn once more, with the old value');
    assert.equal(x.c.assigned_to, 3);
  });
  test('refused: the line shows the old value again; nothing behind the window is refreshed, no success is said', async () => {
    const x = wired({ answer: false });
    await x.F.commitContact(x.c, { company: 'Becker AG' }, 'Company updated', x.F.lineOf(x.el), false);
    assert.deepEqual(x.w.log, ['save', 'line', 'line']);
    assert.deepEqual(x.dd.written, ['VALUE:company=Becker AG', 'VALUE:company=Becker Bau']);
    assert.equal(x.person.innerHTML, 'PERSON:alt');
    assert.equal(x.S.d.contact_company, 'Becker Bau');
  });
  test('the deal got another contact meanwhile: that one\'s box is not written with this one\'s name', async () => {
    const x = wired({ hold: true });
    const done = x.F.commitContact(x.c, { name: 'Jonas Bäcker' }, 'm', x.F.lineOf(x.el), false);
    x.w.contact = { id: 11, name: 'Andere' }; x.S.d.contact_id = 11; x.S.d.contact_name = 'Andere';
    x.w.answer(true); await done;
    assert.equal(x.person.innerHTML, 'PERSON:alt');
    assert.equal(x.S.d.contact_name, 'Andere');
  });
  test('the deal was deleted meanwhile: nothing more is drawn or said', async () => {
    const x = wired({ hold: true });
    const done = x.F.commitContact(x.c, { name: 'Neu' }, 'm', x.F.lineOf(x.el), false);
    x.S.gone = true;
    x.w.answer(true); await done;
    assert.deepEqual(x.w.log, ['save', 'line']);
  });
});

describe('the deal window: the box, the arrow, the clicks', () => {
  const card = sliceFn(dv, 'personCard', 'detail-views.js');
  const edit = sliceFn(dealDetail, 'startEdit', 'openDealDetail');
  test('the contact fields are loaded with the window; the box starts as remembered', () => {
    assert.match(dealDetail, /await Promise\.all\(\[ensureMembers\(\), ensureFields\(\), pipelines\.length \?/);
    assert.match(dealDetail, /gone: false, ctOpen: !dvContactFolded\(\) \};/);
  });
  test('only the contact\'s box with a contact in it lists and folds; the supplier\'s and the empty one stay as they were', () => {
    assert.match(card, /const all = kind === 'contact' && !!c, open = all && S\.ctOpen;/);
    assert.match(card, /const fold = all \? `<button class="iconbtn" style="width:28px;height:28px" id="dd-ct-fold" data-act="contact-fold" aria-expanded="\$\{open\}" aria-controls="dd-ct-all" aria-label="\$\{esc\(t\(open \? 'dv_ct_show_less' : 'dv_ct_show_all'\)\)\}" title="\$\{esc\(t\(open \? 'dv_ct_show_less' : 'dv_ct_show_all'\)\)\}">\$\{icon\(open \? 'chevron-up' : 'chevron-down'\)\}<\/button>` : '';/);
    assert.match(card, /<h2 class="card-title">\$\{esc\(title\)\}<\/h2>\$\{all \? `<span class="row" style="gap:2px">\$\{fold\}\$\{menu\}<\/span>` : menu\}<\/div>`;/);
    assert.match(card, /if \(!c\) return `<section class="card" aria-label="\$\{esc\(title\)\}">\$\{head\}\$\{dvEmpty\(/);
    assert.match(card, /<section class="card\$\{all \? ' dd-ct' : ''\}"\$\{all \? ` data-contact="\$\{c\.id\}"` : ''\} aria-label=/, 'the box says whose it is');
    assert.match(card, /\$\{all \? `<div id="dd-ct-all">\$\{open \? dvContactAllHtml\(c, ie\) : lines\}<\/div>` : lines\}<\/div>/);
    assert.match(card, /<div class="dd-person"\$\{all \? ' id="dd-ct-person"' : ''\}>\$\{personHtml\(c\)\}<\/div>/);
  });
  test('folded, the box is the short preview it always was: email, phone and assignee as lines', () => {
    assert.match(card, /const lines = `<div class="dd-lines">\$\{c\.email \? `<div>\$\{icon\('mail'\)\}<a href="mailto:\$\{esc\(c\.email\)\}">\$\{esc\(c\.email\)\}<\/a><\/div>` : ''\}\$\{c\.phone \? `<div>\$\{icon\('phone'\)\}<a href="tel:\$\{esc\(dvDigits\(c\.phone\)\)\}">\$\{esc\(c\.phone\)\}<\/a><\/div>` : ''\}\s*\$\{c\.assigned_to_name \? `<div>\$\{icon\('users'\)\}<span>\$\{esc\(c\.assigned_to_name\)\}<\/span><\/div>` : ''\}<\/div>`;/);
  });
  test('the arrow folds and unfolds, remembers it, and draws the side (the arrow keeps the focus by its id)', () => {
    assert.match(dealDetail, /'contact-fold': \(\) => \{ S\.ctOpen = !S\.ctOpen; dvContactFoldKeep\(!S\.ctOpen\); render\('side'\); \},/);
    assert.match(dealDetail, /const a = document\.activeElement, id = a && a\.id && root\.contains\(a\) \? a\.id : null;/);
  });
  test('a click on a value of the box goes to dvContactEdit with the contact and that value\'s line', () => {
    assert.match(edit, /const key = btn\.dataset\.ie;\s*if \(key\.startsWith\('ct:'\)\) \{\s*const c = contactOf\(\), redraw = lineOf\(btn\); if \(!c \|\| !redraw\) return;\s*const menu = btn\.classList\.contains\('dd-ie-menu'\);\s*return dvContactEdit\(btn, key\.slice\(3\), c, \(patch, msg\) => commitContact\(c, patch, msg, redraw, menu\), \(\) => redraw\(menu\)\);\s*\}/);
    assert.ok(edit.indexOf("key.startsWith('ct:')") < edit.indexOf("key.startsWith('cf:')"), 'before the deal\'s own fields');
  });
  test('the assignee\'s menu: "Unassigned", then the team; the present one again saves nothing', () => {
    assert.match(dealDetail, /'contact-owner': el => \{ const c = contactOf\(\), redraw = lineOf\(el\); if \(!c \|\| !redraw\) return; ui\.select\(el, \[\{ value: null, label: t\('unassigned'\) \}, \.\.\.members\.map\(x => \(\{ value: x\.id, label: x\.name \}\)\)\], c\.assigned_to \?\? null, v => \{ if \(v === \(c\.assigned_to \?\? null\)\) return redraw\(true\); commitContact\(c, \{ assigned_to: v \}, t\('dv_assignee_updated'\), redraw, true\); \}\); \},/);
  });
  // Part 1 kept the Contact box in place with a function of its own (drawSide). Since Part 2 the whole side is
  // drawn with dvMorph, which does that for every box (tests/client/deal-values-inline.test.js runs it).
  test('the side is never written whole: it is drawn with dvMorph, and the Contact box says whose it is', () => {
    const render = sliceFn(dealDetail, 'render', 'openDealDetail');
    assert.match(render, /if \(parts\.includes\('side'\)\) dvMorph\(R\('#dd-side'\), sideHtml\(\)\);/);
    assert.doesNotMatch(dealDetail, /R\('#dd-side'\)\.innerHTML\s*=/, 'nothing writes the side');
    assert.doesNotMatch(dv, /function drawSide\(/);
    // another contact: the box is another box (data-* is part of what a node means), so a value open for the old one is not kept
    assert.match(sliceFn(dv, 'dvMorphSame', 'detail-views.js'), /x\.name\.startsWith\('data-'\)/);
  });
  test('Esc in a box to type in belongs to that box — the window around it stays open', () => {
    assert.match(sliceFn(dv, 'dvInlineEdit', 'detail-views.js'), /input\.setAttribute\('data-esc', ''\);/);
    assert.match(read('public/js/core.js'), /if \(e\.key === 'Escape' && !openPopover && e\.target\.closest && e\.target\.closest\('\[data-esc\]'\)\) return;\s*if \(e\.key === 'Escape' && !openPopover\) \{ e\.stopPropagation\(\); askClose\(\); \}/);
    // the contact's own window: the same hint ("Esc cancels") stands under its values
    assert.match(sliceFn(dv, 'openContactDetail', 'detail-views.js'), /<div class="ct-fedit"><input class="input input-sm" type="\$\{type\}" value="\$\{esc\(cur\)\}" aria-label="\$\{esc\(lbl\)\}" autocomplete="off" data-esc>/);
  });
  test('a box to type in that is left with something it cannot save tells its caller why', () => {
    assert.match(sliceFn(dv, 'dvInlineEdit', 'detail-views.js'), /if \(r\.error\) \{ if \(viaBlur\) \{ end\(\); return onSave\(null, r\.error\); \}/);
  });
  test('"Not set" is drawn the one way the windows draw it', () => {
    assert.match(dv, /\nconst dvNotSet = \(\) => `<span class="muted">\$\{esc\(t\('not_set'\)\)\}<\/span>`;\n/);
  });
});

describe('the words, the icons and the look', () => {
  test('the two labels of the arrow, in both languages (German without du / Sie)', () => {
    assert.equal(dict.en.dv_ct_show_all, 'Show all details'); assert.equal(dict.en.dv_ct_show_less, 'Show fewer details');
    assert.equal(dict.de.dv_ct_show_all, 'Alle Angaben anzeigen'); assert.equal(dict.de.dv_ct_show_less, 'Weniger Angaben anzeigen');
    for (const k of ['dv_ct_show_all', 'dv_ct_show_less']) assert.doesNotMatch(dict.de[k], /\b(du|dein|deine|Sie|Ihre?)\b/);
  });
  test('every word the box uses is in both languages', () => {
    for (const k of ['lbl_name', 'lbl_company', 'lbl_email', 'lbl_phone', 'lbl_assignee', 'not_set', 'unassigned', 'dv_edit_aria', 'dv_click_value_hint', 'dv_email_x_aria', 'dv_send_email', 'dv_call_x_aria', 'act_call',
      'dv_x_updated', 'dv_assignee_updated', 'dv_err_name', 'dv_err_email', 'dv_err_email_not_saved', 'cf_err_email_taken', 'cf_err_save', 'dv_ct_show_all', 'dv_ct_show_less'])
      for (const lang of ['en', 'de']) assert.equal(typeof dict[lang][k], 'string', `${lang}.${k}`);
  });
  test('the icons are in the page\'s set', () => {
    for (const name of ['chevron-up', 'chevron-down', 'pencil', 'mail', 'phone', 'ellipsis']) assert.ok(html.includes(`id="i-${name}"`), name);
  });
  test('the look: the pencil keeps its room, the box to type in takes the line, write / call stand at the end', () => {
    assert.match(css, /\n\.dd-ct \.kv dd > \.dd-ie \{ margin-right: 22px; \}/);
    assert.match(css, /\n\.dd-ct \.kv dd > \.dd-ie-edit \{ flex: 1 1 auto; \}/);
    assert.match(css, /\n\.dd-ct \.kv dd > \.ct-ext \{ margin-left: auto; \}/);
    assert.match(css, /\n\.dd-ct-help \{ margin-top: 12px; \}/);
  });
  test('those rules really win: they stand after, and weigh more than, the general ones they adjust', () => {
    const at = s => { const i = css.indexOf(s); assert.ok(i >= 0, s); return i; };
    assert.ok(at('\n.dd-ie { position: relative;') < at('\n.dd-ct .kv dd > .dd-ie {'), '.dd-ie sets margin: -2px -8px');
    assert.match(css, /\n\.dd-side \.kv dd \{ min-height: 28px; display: flex; align-items: center; \}|\.dd-side \.kv dd \{ min-height: 28px; display: flex; align-items: center; \}/, 'the line is a flex row: "auto" and "1 1 auto" mean something');
    assert.match(css, /\n\.ct-ext \{[^}]*margin-left: -6px; \}/);
    // nothing with !important or a universal child rule on these lines
    assert.doesNotMatch(css, /\.kv dd > \* \{|\.dd-side \.card-body > \* \{/);
    assert.doesNotMatch(css.match(/\n\.dd-ie \{[^}]*\}/)[0], /!important/);
    assert.doesNotMatch(css.match(/\n\.ct-ext \{[^}]*\}/)[0], /!important/);
  });
});
