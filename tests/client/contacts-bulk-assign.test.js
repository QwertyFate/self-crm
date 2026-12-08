// CLIENT (static + sandboxed) tests for BULK_EDIT_CHANGES Part 1 (2026-12-08): "Assign" in the bar over the
// Contacts table. With contacts ticked the bar shows "3 selected · Assign · Delete · Clear selection"; Assign opens
// the team as a menu ("Unassigned" first); one choice gives every ticked contact to that person, or to nobody, in
// ONE request (POST /api/contacts/bulk/assign; tests/routes/contacts-bulk-assign.test.js). The Suppliers page is
// the same table and the same bar.
//
// The real functions of public/js/contacts.js in a sandbox, with the app's real words in both languages. The
// server, the menu and the toast are stand-ins that record what they are given. Not a browser (repo rule).
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceFn, sliceConst, loadFns } = require('../helpers/client-fn');

const contacts = read('public/js/contacts.js');
const core = read('public/js/core.js');
const WORDS = sliceConst('public/js/core.js', 'TRANSLATIONS');
const dict = new Function(WORDS.replace(/^[^{]*/, 'return '))();

const MEMBERS = [{ id: 1, name: 'Olga Owner' }, { id: 12, name: 'Anna <b>Bold</b>' }, { id: 13, name: 'Ben' }];
const ROWS = [{ id: 5, name: 'A', assigned_to: 13 }, { id: 6, name: 'B', assigned_to: null }, { id: 8, name: 'C', assigned_to: 1 }];
const page = (state = {}) => loadFns('public/js/contacts.js', ['updateBulkDeleteButton', 'openBulkAssignMenu', 'bulkAssignContacts'], {
  state: { contacts: ROWS, members: MEMBERS, currentUser: { id: 13 }, currentContactType: 'contact', currentPage: 3, currentLang: 'en', ticked: [5, 6, 8],
    answer: { updated: 3, assigned_to: 12, assigned_to_name: 'Anna <b>Bold</b>' }, list: [{ id: 5, name: 'A', assigned_to: 12 }], ...state },
  extra: `
    ${WORDS}
    ${['t', 'tf', 'esc'].map(f => sliceFn(core, f, 'core.js')).join('\n')}
    const selectedContactIds = new Set(ticked);
    const bar = { innerHTML: 'untouched' };
    const document = { getElementById: id => id === 'contacts-bulkbar' ? bar : null };
    const log = [], menus = [], toasts = [];
    const ui = { menu: (anchor, items) => { menus.push({ anchor, items }); }, toast: msg => { toasts.push(msg); } };
    const api = {
      post: async (url, body) => { log.push(['POST', url, JSON.parse(JSON.stringify(body))]); return answer; },
      get: async url => { log.push(['GET', url]); return list; },
    };
    function filterContacts() { log.push(['draw', contacts.map(c => c.id), currentPage]); selectedContactIds.clear(); }   // as the real one: it clears the selection and draws
    function __bar() { return bar.innerHTML; }
    function __menu() { return menus[menus.length - 1]; }
    function __now() { return { log: log.splice(0), toasts: toasts.splice(0), ticked: [...selectedContactIds], contacts: contacts.map(c => [c.id, c.assigned_to]), page: currentPage }; }
    function __tick(ids) { selectedContactIds.clear(); ids.forEach(id => selectedContactIds.add(id)); }`,
  expose: ['__bar', '__menu', '__now', '__tick'],
});
const BEFORE = [[5, 13], [6, null], [8, 1]];

describe('the bar over the table', () => {
  test('with contacts ticked: how many, then Assign, Delete, Clear selection — in that order', () => {
    const F = page(); F.updateBulkDeleteButton();
    const bar = F.__bar();
    assert.match(bar, /^<div class="bulkbar" role="toolbar" aria-label="Bulk actions"><b>3 selected<\/b>/);
    assert.deepEqual([...bar.matchAll(/<button class="btn btn-sm" type="button"(?: style="[^"]*")? onclick="([^"]*)"(?: aria-haspopup="menu")?>([^<]*)<\/button>/g)].map(m => [m[1], m[2]]),
      [['openBulkAssignMenu(this)', 'Assign'], ['openBulkDeleteModal()', 'Delete'], ['clearContactSelection()', 'Clear selection']]);
    assert.match(bar, /<button class="btn btn-sm" type="button" onclick="openBulkAssignMenu\(this\)" aria-haspopup="menu">Assign<\/button>/, 'it opens a menu, and says so');
  });
  test('in German', () => {
    const F = page({ currentLang: 'de' }); F.updateBulkDeleteButton();
    assert.deepEqual([...F.__bar().matchAll(/>([^<>]+)<\/(?:b|button)>/g)].map(m => m[1]), ['3 ausgewählt', 'Zuweisen', 'Löschen', 'Auswahl aufheben']);
  });
  test('with nothing ticked there is no bar', () => {
    const F = page({ ticked: [] }); F.updateBulkDeleteButton();
    assert.equal(F.__bar(), '');
  });
});

describe('Assign: the team as a menu', () => {
  test('"Unassigned" first, a line, then every member by name in the team\'s order — the one who is logged in marked', () => {
    const F = page(); F.openBulkAssignMenu('the button');
    const { anchor, items } = F.__menu();
    assert.equal(anchor, 'the button');
    assert.deepEqual(items.map(i => (i.sep ? '—' : i.label)), ['Unassigned', '—', 'Olga Owner', 'Anna <b>Bold</b>', 'Ben (you)']);
    assert.deepEqual(items.map(i => typeof i.onSelect), ['function', 'undefined', 'function', 'function', 'function']);
  });
  test('in German, and for somebody who is not in the list (no mark)', () => {
    const F = page({ currentLang: 'de', currentUser: null }); F.openBulkAssignMenu({});
    assert.deepEqual(F.__menu().items.map(i => (i.sep ? '—' : i.label)), ['Nicht zugewiesen', '—', 'Olga Owner', 'Anna <b>Bold</b>', 'Ben']);
  });
  test('a name goes into the menu as text: the menu and the toast escape what they are given', () => {
    assert.match(core, /`<button class="menu-item \$\{it\.danger \? 'danger' : ''\}" role="menuitem" data-i="\$\{i\}">\$\{it\.icon \? icon\(it\.icon\) : ''\}<span>\$\{esc\(it\.label\)\}<\/span>/);
    assert.match(core, /el\.innerHTML = `<span>\$\{esc\(message\)\}<\/span>/);
  });
});

describe('choosing somebody: one request for all of them', () => {
  test('a member: the ticked ids and the member in one POST; then the list is read again and drawn; the toast says who got how many', async () => {
    const F = page(); F.openBulkAssignMenu({});
    await F.__menu().items[3].onSelect();
    const now = F.__now();
    assert.deepEqual(now.log, [
      ['POST', '/api/contacts/bulk/assign', { contactIds: [5, 6, 8], assigned_to: 12 }],
      ['GET', '/api/contacts?contact_type=contact'],
      ['draw', [5], 3],
    ]);
    assert.deepEqual([now.toasts, now.ticked, now.contacts], [['3 assigned to Anna <b>Bold</b>'], [], [[5, 12]]]);
  });
  test('"Unassigned": null is sent, and the toast says so', async () => {
    const F = page({ answer: { updated: 3, assigned_to: null, assigned_to_name: null } }); F.openBulkAssignMenu({});
    await F.__menu().items[0].onSelect();
    const now = F.__now();
    assert.deepEqual(now.log[0], ['POST', '/api/contacts/bulk/assign', { contactIds: [5, 6, 8], assigned_to: null }]);
    assert.deepEqual(now.toasts, ['3 set to "Unassigned"']);
  });
  test('in German', async () => {
    const F = page({ currentLang: 'de' });
    await F.bulkAssignContacts(13, 'Ben'); F.__tick([5]); await F.bulkAssignContacts(null, null);
    assert.deepEqual(F.__now().toasts, ['3 zugewiesen an Ben', '3 auf „Nicht zugewiesen“ gesetzt']);
  });
  test('the toast says what the server changed, not what was ticked', async () => {
    const F = page({ answer: { updated: 2, assigned_to: 12, assigned_to_name: 'Anna' } });
    await F.bulkAssignContacts(12, 'Anna');
    assert.deepEqual(F.__now().toasts, ['2 assigned to Anna']);
  });
  test('on the Suppliers page the suppliers are read again', async () => {
    const F = page({ currentContactType: 'supplier' });
    await F.bulkAssignContacts(12, 'Anna');
    assert.deepEqual(F.__now().log[1], ['GET', '/api/contacts?contact_type=supplier']);
  });
  test('the page and the filters stay: the list is drawn again where it was, not loaded from the start', async () => {
    const F = page();
    await F.bulkAssignContacts(12, 'Anna');
    assert.equal(F.__now().page, 3);
    const fn = sliceFn(contacts, 'bulkAssignContacts', 'contacts.js');
    assert.equal(/loadContacts\(|currentPage\s*=|activeFilters|invalidate\(/.test(fn), false);
    assert.match(sliceFn(contacts, 'renderContactsTable', 'contacts.js'), /if \(currentPage > totalPages\) currentPage = totalPages;/, 'a page that no longer exists falls back to the last one');
    const draw = sliceFn(contacts, 'filterContacts', 'contacts.js');
    assert.match(draw, /selectedContactIds\.clear\(\);[\s\S]*updateBulkDeleteButton\(\);[\s\S]*renderContactsTable\(filteredContacts\);/, 'drawing clears the selection and the bar');
  });
});

describe('when it does not go through', () => {
  test('a refusal: the reason is shown, nothing is read again or drawn, the list and the selection stay as they were', async () => {
    const F = page({ answer: { error: 'That person is not a member of this workspace.', code: 'assignee' } });
    await F.bulkAssignContacts(12, 'Anna');
    const now = F.__now();
    assert.deepEqual([now.log.map(l => l[0]), now.toasts, now.ticked, now.contacts], [['POST'], ['That person is not a member of this workspace.'], [5, 6, 8], BEFORE]);
  });
  test('no answer at all: "Network error"', async () => {
    const F = page({ answer: null });
    await F.bulkAssignContacts(12, 'Anna');
    const now = F.__now();
    assert.deepEqual([now.log.length, now.toasts, now.ticked], [1, ['Network error'], [5, 6, 8]]);
  });
  test('nothing ticked: nothing is asked', async () => {
    const F = page({ ticked: [] });
    await F.bulkAssignContacts(12, 'Anna');
    assert.deepEqual(F.__now(), { log: [], toasts: [], ticked: [], contacts: BEFORE, page: 3 });
  });
  test('the change went through but the list could not be read again: the list on screen is kept, drawn anew, and the toast still tells', async () => {
    const F = page({ list: { error: 'Server error 502' } });
    await F.bulkAssignContacts(12, 'Anna');
    const now = F.__now();
    assert.deepEqual([now.log.map(l => l[0]), now.contacts, now.toasts], [['POST', 'GET', 'draw'], BEFORE, ['3 assigned to Anna']]);
  });
});

describe('the words', () => {
  test('every word of it is in English and German; the one new text is impersonal', () => {
    for (const key of ['tk_bulk_assign', 'tk_assigned_to', 'bulk_set_unassigned', 'detail_unassigned', 'you_marker', 'core_network_error', 'n_selected', 'clear_selection', 'btn_delete', 'tk_bulk_aria'])
      for (const lang of ['en', 'de']) assert.ok(typeof dict[lang][key] === 'string' && dict[lang][key].length > 0, `${lang}.${key}`);
    assert.deepEqual([dict.en.bulk_set_unassigned, dict.de.bulk_set_unassigned], ['{n} set to "Unassigned"', '{n} auf „Nicht zugewiesen“ gesetzt']);
    assert.equal(/\b(du|dein|deine|Sie|Ihr|Ihre)\b/.test(dict.de.bulk_set_unassigned), false);
    assert.equal(core.split('bulk_set_unassigned:').length - 1, 2, 'defined once per language');
  });
  test('the two new functions take every word from the dictionary: the keys they name exist in both languages', () => {
    const fns = sliceFn(contacts, 'openBulkAssignMenu', 'contacts.js') + sliceFn(contacts, 'bulkAssignContacts', 'contacts.js');
    const keys = [...new Set([...fns.matchAll(/\bt[f]?\('([a-z_0-9]+)'/g)].map(m => m[1]))].sort();
    assert.deepEqual(keys, ['bulk_set_unassigned', 'core_network_error', 'detail_unassigned', 'tk_assigned_to', 'you_marker']);
    for (const key of keys) for (const lang of ['en', 'de']) assert.ok(dict[lang][key], `${lang}.${key}`);
    assert.equal(/alert\(|confirm\(/.test(fns), false, 'it speaks through the app\'s toast, not the browser\'s own boxes');
  });
});
