// CLIENT: what the HubSpot sync writes is a type of its own where activities are listed (HUBSPOT_CHANGES Part 7).
//
// WHY. The sync writes its stage moves, changes and HubSpot's notes as notes (source 'hubspot', text
// "HubSpot · <account>: …"), so they stood among the team's notes as "Note". The user asked for a type of their own.
// The row stays a note in the database — the Engine, the workflows and the server read it as one — and the PAGE shows
// it as "HubSpot": its own icon (the HubSpot tab's arrows) and colour, the account as a tag, the text without its
// prefix; a filter offers "HubSpot" while one is listed, and "Note" no longer holds them. Nobody logs one by hand.
//
// Here the real helpers of detail-views.js run on what the real sync writes (utils/hubspot-sync.js noteContent),
// and the deal window, the contact window and the Activities page are pinned to use them. The Activities page's
// rendering itself is tested in activities-port.test.js ("HubSpot entries").
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { read, sliceConst, sliceFn, loadFns } = require('../helpers/client-fn');
const { ROOT } = require('../helpers/load-route');

const dv = read('public/js/detail-views.js');
const objects = read('public/js/objects.js');
const css = read('public/style.css');
const html = read('public/index.html');
const dict = new Function(sliceConst('public/js/core.js', 'TRANSLATIONS').replace(/^[^{]*/, 'return '))();
const { noteContent } = require(path.join(ROOT, 'utils', 'hubspot-sync'));

const TYPE_OF = dv.match(/^const dvTypeOf = id => DV_SHOWN_TYPES\.find\(x => x\.id === id\) \|\| DV_ACT_TYPES\[0\];$/m);
const PREVIEW = dv.match(/^const DV_NOTE_PREVIEW_LINES = \d+, DV_NOTE_PREVIEW_CHARS = \d+;$/m);
function load(lang = 'en') {
  return loadFns('public/js/detail-views.js', ['dvKindOf', 'dvFilterTypes', 'dvHubspotParts', 'dvHubspotTagHtml', 'dvListPreviewHtml', 'dvActText', 'dvActHtml', 'dvActPreviewHtml', 'dvNotePreview', 'dvLinkify'], {
    extra: `
      function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
      function t(k) { return __dict[${JSON.stringify(lang)}][k] ?? k; }
      const __dict = ${JSON.stringify(dict)};
      ${sliceConst('public/js/detail-views.js', 'DV_ACT_TYPES')}
      ${sliceConst('public/js/detail-views.js', 'DV_HUBSPOT_TYPE')}
      ${sliceConst('public/js/detail-views.js', 'DV_SHOWN_TYPES')}
      ${TYPE_OF[0]}
      ${PREVIEW[0]}`,
    expose: ['DV_ACT_TYPES', 'DV_SHOWN_TYPES', 'dvTypeOf'] });
}
// an entry as the activity routes hand it to the page, its text as the sync writes it
const fromHubspot = (account, text, extra = {}) => ({ id: 9, type: 'note', source: 'hubspot', content: noteContent(account, text), ...extra });

describe('what an entry is', () => {
  const F = load();
  test('source hubspot → "hubspot"; every other entry its stored type', () => {
    assert.equal(F.dvKindOf(fromHubspot('Sales', 'x')), 'hubspot');
    assert.equal(F.dvKindOf({ type: 'note', source: 'user' }), 'note');
    assert.equal(F.dvKindOf({ type: 'note', source: 'notetaker' }), 'note');
    assert.equal(F.dvKindOf({ type: 'meeting', source: 'calcom' }), 'meeting');
    assert.equal(F.dvKindOf({ type: 'call' }), 'call', 'a row without a source (an older answer) is its type');
    assert.equal(F.dvKindOf(undefined), undefined);
  });
  test('"HubSpot": its own label and the HubSpot tab\'s arrows; never one of the types that can be logged', () => {
    assert.deepEqual(F.dvTypeOf('hubspot'), { id: 'hubspot', label: 'act_hubspot', icon: 'refresh' });
    assert.deepEqual(F.DV_ACT_TYPES.map(x => x.id), ['note', 'call', 'email', 'whatsapp', 'meeting'], 'the compose buttons are these');
    assert.deepEqual(F.DV_SHOWN_TYPES.map(x => x.id), ['note', 'call', 'email', 'whatsapp', 'meeting', 'hubspot']);
    assert.equal(F.dvTypeOf('nonsense').id, 'note', 'an unknown type is drawn as a note, as before');
  });
  test('a filter offers "HubSpot" only while a listed entry is one, or it is the filter chosen', () => {
    const ids = list => list.map(x => x.id);
    assert.deepEqual(ids(F.dvFilterTypes([], null)), ['note', 'call', 'email', 'whatsapp', 'meeting']);
    assert.deepEqual(ids(F.dvFilterTypes([{ type: 'note', source: 'user' }], null)), ['note', 'call', 'email', 'whatsapp', 'meeting']);
    assert.deepEqual(ids(F.dvFilterTypes([{ type: 'call' }, fromHubspot('Sales', 'x')], null)), ['note', 'call', 'email', 'whatsapp', 'meeting', 'hubspot']);
    assert.deepEqual(ids(F.dvFilterTypes([], 'hubspot')), ['note', 'call', 'email', 'whatsapp', 'meeting', 'hubspot'], 'chosen and nothing left: still offered');
    assert.deepEqual(ids(F.dvFilterTypes(undefined, null)), ['note', 'call', 'email', 'whatsapp', 'meeting']);
  });
});

describe('the account and the text, from what the sync writes', () => {
  const F = load();
  test('a stage move: the account as the tag, the text without "HubSpot · Sales: "', () => {
    const a = fromHubspot('Sales', 'Stage: Qualified → Proposal — moved to "Angebot"');
    assert.equal(F.dvHubspotParts(a).account, 'Sales');
    assert.equal(F.dvListPreviewHtml(a), 'Stage: Qualified → Proposal — moved to &quot;Angebot&quot;');
    assert.equal(F.dvHubspotTagHtml(a), '<span class="badge badge-outline" title="HubSpot account">Sales</span>');
    assert.equal(F.dvHubspotTagHtml(a, 'margin-left:6px'), '<span class="badge badge-outline" title="HubSpot account" style="margin-left:6px">Sales</span>');
  });
  test('a HubSpot note over several lines keeps its lines; a link in it stays a link', () => {
    const a = fromHubspot('HubSpot Vertrieb', 'Note by Anna Weiß — Rückruf morgen\nAngebot: https://x.de/a.');
    assert.equal(F.dvHubspotParts(a).account, 'HubSpot Vertrieb');
    assert.equal(F.dvListPreviewHtml(a), 'Note by Anna Weiß — Rückruf morgen<br>Angebot: <a href="https://x.de/a" target="_blank" rel="noopener">https://x.de/a</a>.');
  });
  test('an account name with & < > " \' is a tag as text, never markup', () => {
    const a = fromHubspot('Müller & <Söhne> "Nord" \'B\'', 'Amount: 1 → 2');
    assert.equal(F.dvHubspotParts(a).account, 'Müller & <Söhne> "Nord" \'B\'');
    assert.equal(F.dvHubspotTagHtml(a), '<span class="badge badge-outline" title="HubSpot account">Müller &amp; &lt;Söhne&gt; &quot;Nord&quot; &#39;B&#39;</span>');
    assert.equal(F.dvListPreviewHtml(a), 'Amount: 1 → 2');
  });
  test('the longest name an account may have (60 characters, each one escaped as long as it gets)', () => {
    const name = '&'.repeat(60);
    const a = fromHubspot(name, 'x');
    assert.equal(F.dvHubspotParts(a).account, name);
    assert.equal(F.dvListPreviewHtml(a), 'x');
  });
  test('text that is markup in HubSpot\'s note stays text', () => {
    const a = fromHubspot('Sales', 'Note — <img src=x onerror=alert(1)>');
    assert.equal(F.dvListPreviewHtml(a), 'Note — &lt;img src=x onerror=alert(1)&gt;');
  });
  test('German: the tag\'s title', () => {
    assert.equal(load('de').dvHubspotTagHtml(fromHubspot('Sales', 'x')), '<span class="badge badge-outline" title="HubSpot-Konto">Sales</span>');
  });
  test('an entry that does not begin so (edited by hand) keeps its text whole and has no tag', () => {
    const a = { id: 9, type: 'note', source: 'hubspot', content: 'Rewritten by hand' };
    assert.deepEqual(F.dvHubspotParts(a), { account: '', content: 'Rewritten by hand' });
    assert.equal(F.dvHubspotTagHtml(a), '');
    assert.equal(F.dvListPreviewHtml(a), 'Rewritten by hand');
  });
  test('an entry of the team is never cut, even when it begins like one of HubSpot\'s', () => {
    const a = { id: 9, type: 'note', source: 'user', content: noteContent('Sales', 'x') };
    assert.equal(F.dvHubspotParts(a).content, a.content);
    assert.equal(F.dvHubspotTagHtml(a), '');
    assert.equal(F.dvListPreviewHtml(a), 'HubSpot · Sales: x');
  });
  test('an account name holding ": " is cut at its first one (known; such a name is unusual)', () => {
    const a = fromHubspot('Sales: Nord', 'x');
    assert.equal(F.dvHubspotParts(a).account, 'Sales');
    assert.equal(F.dvListPreviewHtml(a), 'Nord: x');
  });
});

describe('where entries are listed', () => {
  const deal = sliceFn(dv, 'openDealDetail', 'detail-views.js');
  const contact = sliceFn(dv, 'openContactDetail', 'detail-views.js');
  test('no list draws an entry by its stored type any more', () => {
    assert.doesNotMatch(dv, /tl-ic \$\{a\.type\}/);
    assert.doesNotMatch(objects, /tl-ic \$\{a\.type\}/);
    assert.doesNotMatch(dv, /dvTypeOf\(a\.type\)/);
  });
  test('the deal window: Activity tab and "Latest activity" — kind, icon class, tag, text without the prefix; the filter by kind, offering HubSpot when there is one', () => {
    assert.match(deal, /const kind = dvKindOf\(a\), ty = dvTypeOf\(kind\), editing = S\.editAct === a\.id;\n    return `<div class="tl-item" data-aid="\$\{a\.id\}"><span class="tl-ic \$\{kind\}">\$\{icon\(ty\.icon\)\}<\/span><div class="dd-tl-main">\n      <div class="tl-head"><b>\$\{esc\(t\(ty\.label\)\)\}<\/b>\$\{dvHubspotTagHtml\(a, 'margin-right:6px'\)\}/);
    assert.match(deal, /const kind = dvKindOf\(a\), ty = dvTypeOf\(kind\); return `<div class="dd-mini-row"><span class="tl-ic \$\{kind\}">\$\{icon\(ty\.icon\)\}<\/span>.*<b>\$\{esc\(t\(ty\.label\)\)\}\$\{dvHubspotTagHtml\(a, 'margin-left:6px'\)\}<\/b>.*<div class="dd-clamp">\$\{dvActHtml\(dvHubspotParts\(a\)\.content\)\}<\/div>/);
    assert.match(deal, /list = S\.filter \? all\.filter\(a => dvKindOf\(a\) === S\.filter\) : all/);
    assert.match(deal, /tlfilter: el => ui\.select\(el, \[\{ value: null, label: t\('dv_all_types'\) \}, \.\.\.dvFilterTypes\(S\.acts, S\.filter\)\.map\(x => \(\{ value: x\.id, label: t\(x\.label\), icon: x\.icon \}\)\)\]/);
    assert.match(deal, /\$\{S\.filter \? ': ' \+ esc\(t\(dvTypeOf\(S\.filter\)\.label\)\) : ''\}/, 'the chip names the filter (HubSpot included)');
    assert.match(deal, /\$\{DV_ACT_TYPES\.map\(x => `<button type="button" data-act="ctype"/, 'the compose buttons: the five types only');
  });
  test('the contact window: kind, icon class, tag; the filter by kind, offering HubSpot when there is one; the compose buttons the five', () => {
    assert.match(contact, /const kind = dvKindOf\(a\), ty = dvTypeOf\(kind\), editing = S\.editAct === a\.id;\n    return `<div class="tl-item" data-aid="\$\{a\.id\}"><span class="tl-ic \$\{kind\}">\$\{icon\(ty\.icon\)\}<\/span><div class="dd-tl-main"><div class="tl-head"><b>\$\{esc\(t\(ty\.label\)\)\}<\/b>\$\{dvHubspotTagHtml\(a, 'margin-left:6px'\)\}/);
    assert.match(contact, /list = d\.filter === 'all' \? all : all\.filter\(a => dvKindOf\(a\) === d\.filter\)/);
    assert.match(contact, /\.\.\.dvFilterTypes\(all, d\.filter\)\.map\(x => \[x\.id, t\('dv_filter_' \+ x\.id\)\]\)/);
    assert.match(contact, /\$\{DV_ACT_TYPES\.map\(x => `<button type="button" data-atype=/);
  });
  test('both timelines show the text through dvListPreviewHtml, which goes through dvActPreviewHtml (its safety, its cut of a long note)', () => {
    assert.equal((dv.match(/title="\$\{esc\(t\('click_to_edit'\)\)\}">\$\{dvListPreviewHtml\(a\)\}<\/div>\$\{dvNoteMoreHtml\(a\)\}/g) || []).length, 2);
    assert.match(dv, /^function dvListPreviewHtml\(a\) \{ return dvActPreviewHtml\(dvHubspotParts\(a\)\.content\); \}$/m);
    assert.match(dv, /ui\.modal\(\{ title: `\$\{t\(dvTypeOf\(dvKindOf\(a\)\)\.label\)\} · \$\{dvWhen\(a\.created_at\)\}`/, 'the window of a long entry names it HubSpot too');
  });
  test('the Activities page: the row, the filter, the search, the rail and the CSV by kind; the compose box the five', () => {
    const feed = sliceFn(objects, 'renderActivitiesFeed', 'objects.js');
    assert.match(feed, /const kind = dvKindOf\(a\), label = t\('act_' \+ kind\);/);
    assert.match(feed, /<span class="tl-ic \$\{kind\}" title="\$\{esc\(label\)\}">\$\{icon\(actIcon\(kind\)\)\}<\/span>/);
    assert.match(feed, /<b>\$\{esc\(label\)\}<\/b>\$\{dvHubspotTagHtml\(a\)\}/);
    assert.match(feed, /<div class="tl-text ac-text">\$\{dvListPreviewHtml\(a\)\}<\/div>/);
    const vis = sliceFn(objects, 'visibleActivities', 'objects.js');
    assert.match(vis, /activitiesUI\.type && dvKindOf\(a\) !== activitiesUI\.type\) return false;/);
    assert.match(vis, /\$\{t\('act_' \+ dvKindOf\(a\)\)\}/);
    assert.match(sliceFn(objects, 'renderActivitiesRail', 'objects.js'), /actShownTypes\(\)\.map\(ty => \(\{ ty, n: visibleActivities\('type'\)\.filter\(a => dvKindOf\(a\) === ty\)\.length \}\)\)/);
    assert.match(sliceFn(objects, 'openActivitiesChip', 'objects.js'), /actShownTypes\(\)\.map\(v => \(\{ value: v, label: t\('act_' \+ v\), icon: actIcon\(v\) \}\)\)/);
    assert.match(sliceFn(objects, 'exportActivitiesCsv', 'objects.js'), /\[t\('act_' \+ dvKindOf\(a\)\),/);
    assert.match(sliceFn(objects, 'renderActivityCompose', 'objects.js'), /\$\{ACT_TYPES\.map\(x => `<button type="button" data-ctype=/);
  });
});

describe('the server is untouched: a HubSpot entry is still stored as a note', () => {
  test('the sync writes type note, source hubspot, the text with its prefix', () => {
    const sync = read('utils/hubspot-sync.js');
    assert.match(sync, /VALUES \(\$1,\$2,\$3,'note',\$4,NULL,'hubspot',COALESCE\(\$5::timestamptz, NOW\(\)\)\) RETURNING id/);
    assert.match(sync, /^const noteContent = \(connName, text\) => safeHtml\(`HubSpot · \$\{connName\}: \$\{text\}`\);$/m);
    assert.match(read('db.js'), /CHECK\(type IN \('note','call','email','whatsapp','meeting'\)\)/, 'no new type in the database');
  });
});

describe('words, colour, icon', () => {
  test('every word in English and German', () => {
    for (const k of ['act_hubspot', 'act_hubspot_account', 'dv_filter_hubspot']) {
      assert.ok(dict.en[k], `en ${k}`); assert.ok(dict.de[k], `de ${k}`);
    }
    assert.equal(dict.en.act_hubspot, 'HubSpot'); assert.equal(dict.de.act_hubspot, 'HubSpot');
    assert.equal(dict.en.act_hubspot_account, 'HubSpot account'); assert.equal(dict.de.act_hubspot_account, 'HubSpot-Konto');
  });
  test('its own colour from the theme\'s accent tokens (light and dark); the arrows are in the sprite', () => {
    assert.match(css, /^\.tl-ic\.hubspot \{ background: var\(--accent-subtle\); color: var\(--accent-strong\); border-color: var\(--accent-line\); \}$/m);
    assert.ok((css.match(/--accent-subtle:/g) || []).length >= 2, 'the token has a light and a dark value');
    assert.match(html, /<symbol id="i-refresh"/);
  });
});
