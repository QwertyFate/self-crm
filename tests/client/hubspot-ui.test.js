// CLIENT: the HubSpot tab on the Integrations page (public/js/hubspot.js, HUBSPOT_CHANGES Parts 1, 1b, 2, 3, 4 and 5).
//
// The rail gets a HubSpot tab in a group of its own; the pane holds one card that lists the workspace's HubSpot
// accounts, each under the name it was given (Part 1b), and follows the server's `connections`, `can_manage` and
// `max`; every connection says which account its key is of, how much it sees and — line by line — what it can read; the key field is emptied after the request; every refusal code of the server has its sentence;
// every string goes through the dictionary in both languages. The real functions run against a stand-in page.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceFn, sliceConst, loadFns } = require('../helpers/client-fn');

const html = read('public/index.html');
const js   = read('public/js/hubspot.js');
const css  = read('public/style.css');
const dict = new Function(sliceConst('public/js/core.js', 'TRANSLATIONS').replace(/^[^{]*/, 'return '))();
const pane = html.slice(html.indexOf('<div id="intg-pane-hubspot"'), html.indexOf('<!-- ── Calendly: one account per workspace'));
const pageStart = html.indexOf('<section id="page-integrations"');
const rail = html.slice(pageStart, html.indexOf('<div class="settings-tab-body">', pageStart));
const count = (s, needle) => s.split(needle).length - 1;

const SALES = { id: 1, name: 'Sales <DE>', portal_id: 4711, account: 'Upgrads Demo', domain: 'app.hubspot.com', timezone: 'Europe/Berlin', currency: 'EUR',
  can: { deals: true, contacts: true, owners: true, pipelines: 'scope', notes: 'limit' }, missing_scopes: ['crm.pipelines.deals.read'], deals: 214, contacts: 190,
  connected_by: 1, connected_by_name: 'Olga', connected_at: '2026-12-11T10:00:00.000Z', checked_at: '2026-12-11T10:05:00.000Z', last_error: null };
const PARTNER = { ...SALES, id: 2, name: 'Partner', portal_id: 9000, account: 'Partner GmbH', can: { deals: true, contacts: true, owners: true, pipelines: true, notes: true }, missing_scopes: [], deals: 12, contacts: 9 };
const LIST = (connections, more = {}) => ({ connections, can_manage: true, max: 5, ...more });
// the CRM's own pipelines (the page's global `pipelines`), and what HubSpot names of an account
const CRM_PIPELINES = [{ id: 3, name: 'Sales <CRM>', stages: [{ id: 31, name: 'New' }, { id: 32, name: 'Won' }] }, { id: 4, name: 'Rentals', stages: [{ id: 41, name: 'Enquiry' }] }];
const OPTIONS = { owners: [{ id: '101', name: 'Lena Vogt', email: 'lena@example.de' }, { id: '102', name: 'Tom <Hahn>', email: 'tom@example.de' }],
  pipelines: [{ id: 'default', label: 'Sales Pipeline', stages: [{ id: 'appointmentscheduled', label: 'Angebot' }, { id: 'closedwon', label: 'Gewonnen <b>' }] }, { id: '77', label: 'Partner', stages: [{ id: 'p"1', label: 'Start' }] }] };
// Part 4: whose contacts and deals come over is ticked from OUR team (the page's global `members`), not from HubSpot's owners
const TEAM = [{ id: 5, name: 'Lena Vogt', email: 'lena@firma.de' }, { id: 6, name: 'Tom <Hahn>', email: 'tom@firma.de' }, { id: 7, name: 'Mara Kühn', email: 'mara@firma.de' }];
// Part 5: a HubSpot pipeline goes to one of OUR pipelines (pipeline_map), each with the switch for a deal not found there
const SET = { member_ids: [5], pipeline_map: { default: { pipeline_id: 3, create: true } }, stage_map: { closedwon: 32 }, sync_on: true };
const READY = { ...PARTNER, settings: SET, options: OPTIONS, sync: { last_at: '2026-12-11T10:30:00.000Z', last: { deals_made: 3, deals_linked: 1, deals_moved: 2, notes: 5, changes: 0, skipped: 0, errors: 0 }, linked: 4, running: false } };
const FRESH = { ...PARTNER, id: 3, name: 'Neu', settings: { member_ids: [], pipeline_map: {}, stage_map: {}, sync_on: false }, options: {}, sync: { last_at: null, last: null, linked: 0, running: false } };

function page({ lang = 'en', answers = {}, team = TEAM } = {}) {
  const extra = `
    function t(k) { return __dict[currentLang][k] ?? k; }
    function tf(key, vars = {}) { return t(key).replace(/\\{(\\w+)\\}/g, (m, k) => (k in vars ? String(vars[k]) : m)); }
    function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    const __els = {};
    function __el(id) {
      if (!__els[id]) { const cls = new Set(['hidden']); __els[id] = { id, textContent: '', innerHTML: '', value: '', disabled: false, focused: 0,
        get className() { return [...cls].join(' '); }, set className(v) { cls.clear(); String(v).split(/\\s+/).filter(Boolean).forEach(c => cls.add(c)); },
        classList: { toggle: (c, on) => { if (on) cls.add(c); else cls.delete(c); }, add: c => cls.add(c), contains: c => cls.has(c) }, focus() { this.focused++; } }; }
      return __els[id];
    }
    const document = { getElementById: id => (__gone.includes(id) ? null : __el(id)) };
    const api = { get: async u => { __log.push(['get', u]); return __answers['get ' + u]; }, post: async (u, b) => { __log.push(['post', u, b]); return __answers['post ' + u]; },
      put: async (u, b) => { __log.push(['put', u, b]); return __answers['put ' + u]; }, del: async u => { __log.push(['del', u]); return __answers['del ' + u]; } };
    const ui = { confirm: async o => { __log.push(['confirm', o]); return __confirm; } };
    function setTimeout() {}
    ${sliceConst('public/js/hubspot.js', 'HS_ERROR_KEYS')}
    const HS_ABILITIES = ['deals', 'contacts', 'owners', 'pipelines', 'notes'];
    ${sliceConst('public/js/hubspot.js', 'HS_CAN_KEYS')}
    ${sliceConst('public/js/hubspot.js', 'HS_RESULT_KEYS')}
    async function ensurePipelines() { __pipesAsked++; }
    function __pipes() { return __pipesAsked; }
    async function ensureMembers() { __teamAsked++; if (__teamFails) throw new Error('the team cannot be read'); }
    function __team() { return __teamAsked; }
    function __form() { return { open: hsOpen, form: hsForm, stale: hsStale, previews: hsPreviews }; }
    function __shown() { return Object.keys(__els).filter(id => !__els[id].classList.contains('hidden')).sort(); }
    function __renaming() { return hsRenaming; }`;
  const F = loadFns('public/js/hubspot.js', ['loadHubspot', 'hsErrorText', 'hsCanHtml', 'hsConnectionHtml', 'renderHubspot', 'showHsMsg', 'connectHubspot', 'checkHubspot', 'renameHubspot', 'cancelHubspotName', 'saveHubspotName', 'disconnectHubspot',
    'hsFind', 'hsSettingsOf', 'hsOptionsOf', 'hsFormOf', 'hsPipelinesInPlay', 'hsRunSentence', 'hsSummaryHtml', 'hsCrmStageOptions', 'hsStagesHtml', 'hsSettingsHtml', 'hsPreviewHtml', 'openHubspotSettings', 'cancelHubspotSettings',
    'hsTick', 'hsMapStage', 'hsSetSync', 'hsSettingsBody', 'saveHubspotSettings', 'previewHubspot', 'syncHubspot', 'hsTeam', 'hsEnsureTeam',
    'hsStagesKept', 'hsPipesHtml', 'hsConnectPipeline', 'hsSetCreate', 'hsEnsurePipelines', 'hsCrmPipeName'], {
    state: { hubspotData: null, hsRenaming: null, hsOpen: null, hsForm: null, hsStale: false, hsPreviews: {}, pipelines: CRM_PIPELINES, members: team, currentLang: lang, __dict: null, __log: null, __answers: null, __confirm: true, __gone: [], __teamAsked: 0, __teamFails: false, __pipesAsked: 0 },
    extra, expose: ['__el', '__shown', '__renaming', '__form', '__team', '__pipes'] });
  const log = [];
  F.__set('__dict', dict); F.__set('__log', log); F.__set('__answers', answers);
  return { F, log, el: F.__el, shown: F.__shown, answers };
}
const listed = p => [...p.el('hs-list').innerHTML.matchAll(/<div class="intg-section hs-conn" data-hs="(\d+)">\s*<div class="intg-section-head hs-conn-head"><h3>([^<]*)<\/h3>/g)].map(m => [Number(m[1]), m[2]]);

describe('the markup', () => {
  test('the rail: a HubSpot tab in a group of its own, after fonio, with an icon', () => {
    assert.match(rail, /data-tab="fonio"[^\n]*\n\s*<div class="settings-tab-sep" aria-hidden="true"><\/div>\n\s*<button class="settings-tab" data-tab="hubspot"\s+onclick="switchIntgTab\('hubspot'\)"\s+data-i18n="intg_tab_hubspot">HubSpot<\/button>\n\s*<\/nav>/);
    assert.equal(count(rail, 'data-tab="hubspot"'), 1);
    assert.match(css, /^\.settings-tab\[data-tab="hubspot"\]::before \{ --ico: url\("data:image\/svg\+xml;charset=utf-8,%3Csvg[^"]*stroke='black'[^"]*"\); \}$/m);
  });
  test('the pane: one card with the status badge, the member line, the list, and — to add an account — a name, the key field and Connect', () => {
    assert.match(pane, /^<div id="intg-pane-hubspot" class="settings-pane">/);
    assert.equal(count(html, 'id="intg-pane-hubspot"'), 1);
    assert.match(pane, /<div class="settings-card" id="hs-card">/); assert.equal(count(pane, 'class="settings-card"'), 1, 'one card');
    assert.match(pane, /<span id="hs-status" class="badge" data-i18n="cal_status_none">/);
    assert.match(pane, /<p class="settings-hint hidden" id="hs-readonly-hint" data-i18n="hs_readonly_hint">/);
    assert.match(pane, /<div id="hs-list"><\/div>\s*<div class="intg-section hidden" id="hs-connect-section">/, 'the accounts first, then the place to add one');
    assert.match(pane, /<label class="label" for="hs-name" data-i18n="hs_name_label">Name<\/label>\s*<input type="text" id="hs-name" class="form-control" maxlength="60" autocomplete="off" placeholder="[^"]+" data-i18n-ph="hs_name_ph" \/>/);
    assert.match(pane, /<input type="text" id="hs-key" class="intg-url-input intg-secret-input" autocomplete="off" spellcheck="false" placeholder="[^"]+" data-i18n-ph="hs_key_ph" \/>/, 'a masked text field, so the browser never offers to save the key as a password');
    for (const id of ['hs-none', 'hs-connect-section', 'hs-max', 'hs-connect-btn', 'hs-msg']) assert.match(pane, new RegExp(`id="${id}"[^>]*class="[^"]*hidden|class="[^"]*hidden[^"]*"[^>]*id="${id}"`), `${id} is hidden until the server has answered`);
    assert.match(pane, /<button class="btn btn-primary btn-sm hidden" id="hs-connect-btn" onclick="connectHubspot\(this\)" data-i18n="cal_btn_connect">/);
    for (const id of ['hs-card', 'hs-status', 'hs-list', 'hs-name', 'hs-key', 'hs-max', 'hs-actions']) assert.equal(count(html, `id="${id}"`), 1, id);
  });
  test('the script is loaded, and read when the Integrations page is', () => {
    assert.match(html, /<script src="js\/calendly\.js"><\/script>\n\s*<script src="js\/hubspot\.js"><\/script>/);
    assert.match(read('public/js/integrations.js'), /if \(typeof loadHubspot === 'function'\) loadHubspot\(\);/);
  });
  test('every text of the pane and the script is in the dictionary, in both languages; German without du / Sie', () => {
    const keys = new Set([...pane.matchAll(/data-i18n(?:-ph)?="([a-z0-9_]+)"/g)].map(m => m[1]));
    for (const m of js.matchAll(/\bt[f]?\('([a-z0-9_]+)'/g)) if (!m[1].endsWith('_')) keys.add(m[1]);   // 'hs_a_' + ability is spelled out below
    for (const k of [...Object.values(new Function(`${sliceConst('public/js/hubspot.js', 'HS_ERROR_KEYS')} return HS_ERROR_KEYS;`)()), 'hs_can_scope', 'hs_can_limit', 'hs_can_error', 'hs_a_deals', 'hs_a_contacts', 'hs_a_owners', 'hs_a_pipelines', 'hs_a_notes']) keys.add(k);
    assert.ok(keys.size >= 55, `${keys.size} keys`);
    for (const k of keys) for (const lang of ['en', 'de']) assert.equal(typeof dict[lang][k], 'string', `${lang}.${k}`);
    for (const k of Object.keys(dict.de).filter(k => /^(hs_|intg_(tab|pane)_hubspot)/.test(k))) assert.doesNotMatch(dict.de[k], /\b(du|dein|deine|Sie|Ihre?)\b/, k);
    // every piece of text in the pane stands in a tag that names its dictionary key
    for (const m of pane.replace(/<!--[\s\S]*?-->/g, '').matchAll(/(<[^<>]+>)([^<>]*[A-Za-z]{3,}[^<>]*)</g)) assert.match(m[1], /data-i18n="/, `"${m[2].trim().slice(0, 40)}" has no data-i18n`);
  });
  test('a connection\'s block has its look: the head in a row, the buttons in a row', () => {
    for (const rule of ['.hs-conn-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px; }', '.hs-conn-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }']) assert.ok(css.includes('\n' + rule + '\n'), rule);
  });
});

describe('the card follows the server', () => {
  test('nothing connected, an owner: the place to add an account; "Not connected"', async () => {
    const p = page({ answers: { 'get /api/integrations/hubspot': LIST([]) } });
    await p.F.loadHubspot();
    assert.deepEqual(p.shown(), ['hs-actions', 'hs-connect-btn', 'hs-connect-section', 'hs-status']);
    assert.equal(p.el('hs-status').textContent, 'Not connected'); assert.equal(p.el('hs-status').className, 'badge');
    assert.equal(p.el('hs-list').innerHTML, '');
  });
  test('nothing connected, a member: told so, and that only owners and admins connect', async () => {
    const p = page({ answers: { 'get /api/integrations/hubspot': LIST([], { can_manage: false }) } });
    await p.F.loadHubspot();
    assert.deepEqual(p.shown(), ['hs-none', 'hs-readonly-hint', 'hs-status']);
  });
  test('two accounts: both listed under their names, in the server\'s order; the badge counts them; one more can be added', async () => {
    const p = page({ answers: { 'get /api/integrations/hubspot': LIST([SALES, PARTNER]) } });
    await p.F.loadHubspot();
    assert.deepEqual(listed(p), [[1, 'Sales &lt;DE&gt;'], [2, 'Partner']], 'a name is text');
    assert.equal(p.el('hs-status').textContent, '2 connected'); assert.equal(p.el('hs-status').className, 'badge badge-success');
    assert.deepEqual(p.shown(), ['hs-actions', 'hs-connect-btn', 'hs-connect-section', 'hs-status']);
    const h = p.el('hs-list').innerHTML;
    assert.match(h, /<td class="strong">Account<\/td><td>Upgrads Demo, app\.hubspot\.com<\/td>/);
    assert.match(h, /<td class="strong">Account ID<\/td><td>4711<\/td>/); assert.match(h, /<td class="strong">Account ID<\/td><td>9000<\/td>/);
    assert.match(h, /<td class="strong">Sees<\/td><td>214 deals, 190 contacts<\/td>/); assert.match(h, /12 deals, 9 contacts/);
    assert.doesNotMatch(h, /pat-|v1\./);
  });
  test('each connection has its own buttons, with its own id; a member gets none', async () => {
    const p = page({ answers: { 'get /api/integrations/hubspot': LIST([SALES, PARTNER]) } });
    await p.F.loadHubspot();
    const h = p.el('hs-list').innerHTML;
    for (const id of [1, 2]) for (const call of [`checkHubspot(${id}, this)`, `renameHubspot(${id})`, `disconnectHubspot(${id})`]) assert.equal(count(h, `onclick="${call}"`), 1, call);
    const m = page({ answers: { 'get /api/integrations/hubspot': LIST([SALES, PARTNER], { can_manage: false }) } });
    await m.F.loadHubspot();
    assert.doesNotMatch(m.el('hs-list').innerHTML, /<button/);
    assert.deepEqual(m.shown(), ['hs-readonly-hint', 'hs-status']);
    assert.deepEqual(listed(m).map(x => x[1]), ['Sales &lt;DE&gt;', 'Partner'], 'a member still sees them');
  });
  test('a connection whose key cannot read everything, or whose last check failed, says "Needs attention"; a whole one does not', () => {
    const p = page();
    assert.match(p.F.hsConnectionHtml(SALES, true, false), /<h3>Sales &lt;DE&gt;<\/h3><span class="badge badge-danger">Needs attention<\/span>/);
    assert.doesNotMatch(p.F.hsConnectionHtml(PARTNER, true, false), /Needs attention/);
    assert.match(p.F.hsConnectionHtml({ ...PARTNER, last_error: 'The key was revoked' }, true, false), /Needs attention[\s\S]*Last checked<\/td><td>[^<]+ — the last check failed: The key was revoked<\/td>/);
  });
  test('five accounts: no more can be added — said, and the fields are put away', async () => {
    const five = [1, 2, 3, 4, 5].map(id => ({ ...PARTNER, id, name: 'Konto ' + id }));
    const p = page({ answers: { 'get /api/integrations/hubspot': LIST(five) } });
    await p.F.loadHubspot();
    assert.deepEqual(p.shown(), ['hs-actions', 'hs-max', 'hs-status']);
    assert.equal(p.el('hs-max').textContent, 'All 5 connections are in use. Disconnect one to add another.');
    assert.equal(listed(p).length, 5);
  });
  test('what the key reads: one line per ability, in order, each saying yes or why not; the scopes HubSpot named below', () => {
    const p = page();
    const h = p.F.hsCanHtml(SALES);
    assert.deepEqual([...h.matchAll(/<td class="strong">([^<]+)<\/td><td><span class="badge (badge-\w+)">([^<]+)<\/span>/g)].map(m => [m[1], m[2], m[3]]), [
      ['Deals', 'badge-success', 'can be read'], ['Contacts', 'badge-success', 'can be read'], ['Owners', 'badge-success', 'can be read'],
      ['Pipelines and stages', 'badge-danger', 'not allowed: the key lacks the scope'], ['Notes', 'badge-danger', 'not checked: HubSpot was asked too often']]);
    assert.match(h, /<p class="help">HubSpot names these scopes as missing: crm\.pipelines\.deals\.read<\/p>$/);
    const none = p.F.hsCanHtml({ can: {}, missing_scopes: [] });
    assert.equal(count(none, 'badge-danger'), 5, 'an ability the server did not answer for is not "can be read"');
    assert.match(p.F.hsCanHtml({ can: { deals: 'something new' }, missing_scopes: ['<b>x</b>'] }), /could not be read[\s\S]*&lt;b&gt;x&lt;\/b&gt;/);
    assert.doesNotThrow(() => p.F.hsCanHtml(null));
  });
  test('in German', async () => {
    const p = page({ lang: 'de', answers: { 'get /api/integrations/hubspot': LIST([SALES]) } });
    await p.F.loadHubspot();
    assert.equal(p.el('hs-status').textContent, '1 verbunden');
    assert.match(p.el('hs-list').innerHTML, /<td class="strong">Sieht<\/td><td>214 Deals, 190 Kontakte<\/td>/);
    assert.match(p.el('hs-list').innerHTML, />Erneut prüfen<\/button>\s*<button[^>]*>Umbenennen<\/button>\s*<button[^>]*>Trennen<\/button>/);
  });
  test('the server not answering, or the card not on the page: nothing is drawn, nothing breaks', async () => {
    const p = page({ answers: { 'get /api/integrations/hubspot': { error: 'x' } } });
    await p.F.loadHubspot();
    assert.deepEqual(p.shown(), []);
    const q = page({ answers: { 'get /api/integrations/hubspot': LIST([SALES]) } });
    q.F.__set('__gone', ['hs-card']);
    await assert.doesNotReject(q.F.loadHubspot());
  });
});

describe('adding, renaming, checking again, disconnecting', () => {
  test('the key and the name go to the server once, trimmed; both fields are emptied; the list shows the account', async () => {
    const p = page({ answers: { 'post /api/integrations/hubspot/connect': { ...LIST([SALES, PARTNER]), id: 2, renewed: false } } });
    p.el('hs-key').value = '  pat-na1-abc  '; p.el('hs-name').value = '  Partner ';
    const btn = { disabled: false };
    await p.F.connectHubspot(btn);
    assert.deepEqual(p.log, [['post', '/api/integrations/hubspot/connect', { key: 'pat-na1-abc', name: 'Partner' }]]);
    assert.equal(p.el('hs-key').value, ''); assert.equal(p.el('hs-name').value, ''); assert.equal(btn.disabled, false);
    assert.equal(p.el('hs-msg').textContent, 'HubSpot connected.'); assert.equal(p.el('hs-msg').className, 'workspace-name-msg success');
    assert.equal(listed(p).length, 2);
  });
  test('a key of an account that was connected already: said that its key was renewed, by its name', async () => {
    const p = page({ answers: { 'post /api/integrations/hubspot/connect': { ...LIST([SALES, PARTNER]), id: 2, renewed: true } } });
    p.el('hs-key').value = 'pat-na1-abc';
    await p.F.connectHubspot({});
    assert.equal(p.el('hs-msg').textContent, 'The key of "Partner" was renewed.');
  });
  test('no key typed: said, the field gets the focus, nothing is sent', async () => {
    const p = page();
    p.el('hs-name').value = 'Partner';
    await p.F.connectHubspot({});
    assert.deepEqual(p.log, []);
    assert.equal(p.el('hs-msg').textContent, 'Paste the service key first.'); assert.equal(p.el('hs-key').focused, 1);
  });
  test('refused: the reason in the page\'s words; the key is emptied all the same, the name is kept to try again', async () => {
    for (const [code, said] of [['key_shape', dict.en.hs_err_key_shape], ['rejected', dict.en.hs_err_rejected], ['unreachable', dict.en.hs_err_unreachable], ['limit', dict.en.hs_err_limit], ['max', dict.en.hs_err_max], ['name', dict.en.hs_err_name],
      ['name_taken', dict.en.hs_err_name_taken], ['hubspot_error', dict.en.cal_err_generic], ['duplicate', dict.en.cal_err_generic], ['something_new', dict.en.cal_err_generic]]) {
      const p = page({ answers: { 'post /api/integrations/hubspot/connect': { error: 'x', code } } });
      p.el('hs-key').value = 'pat-na1-abc'; p.el('hs-name').value = 'Partner';
      await p.F.connectHubspot({});
      assert.equal(p.el('hs-msg').textContent, said, code); assert.equal(p.el('hs-msg').className, 'workspace-name-msg error');
      assert.equal(p.el('hs-key').value, ''); assert.equal(p.el('hs-name').value, 'Partner');
    }
    assert.equal(page().F.hsErrorText({ code: 'reseal' }), dict.en.hs_err_reseal);
    assert.equal(page().F.hsErrorText({ code: 'not_found' }), dict.en.hs_err_not_found);
    assert.equal(page().F.hsErrorText(null), dict.en.cal_err_generic);
  });
  test('"Rename" turns that connection\'s name into a box holding it, with Save and Cancel — the other connections stay as they are', async () => {
    const p = page({ answers: { 'get /api/integrations/hubspot': LIST([SALES, PARTNER]) } });
    await p.F.loadHubspot();
    p.F.renameHubspot(2);
    const h = p.el('hs-list').innerHTML;
    assert.match(h, /<input type="text" class="form-control hs-conn-name" id="hs-rename-2" maxlength="60" value="Partner" aria-label="Name of this connection" autocomplete="off">\s*<button class="btn btn-primary btn-sm" type="button" onclick="saveHubspotName\(2, this\)">Save name<\/button>\s*<button class="btn btn-sm" type="button" onclick="cancelHubspotName\(\)">Cancel<\/button>/);
    assert.deepEqual(listed(p), [[1, 'Sales &lt;DE&gt;']], 'only the other one still shows a heading');
    assert.equal(count(h, 'onclick="disconnectHubspot(2)"'), 0, 'no other button of a connection that is being renamed');
    assert.equal(count(h, 'onclick="disconnectHubspot(1)"'), 1);
    assert.equal(p.el('hs-rename-2').focused, 1);
    p.F.cancelHubspotName();
    assert.equal(listed(p).length, 2);
  });
  test('a name with a quote or a tag is text in the box too', () => {
    const p = page();
    assert.match(p.F.hsConnectionHtml({ ...PARTNER, name: 'A "B" <c>' }, true, true), /value="A &quot;B&quot; &lt;c&gt;"/);
  });
  test('saving a name: sent for that connection; the list is drawn with it; an empty one is not sent', async () => {
    const p = page({ answers: { 'get /api/integrations/hubspot': LIST([SALES, PARTNER]), 'put /api/integrations/hubspot/2': { ...LIST([SALES, { ...PARTNER, name: 'Partner Nord' }]), id: 2 } } });
    await p.F.loadHubspot(); p.F.renameHubspot(2); p.log.length = 0;
    p.el('hs-rename-2').value = '   ';
    await p.F.saveHubspotName(2, {});
    assert.deepEqual(p.log, []); assert.equal(p.el('hs-msg').textContent, dict.en.hs_err_name);
    p.el('hs-rename-2').value = ' Partner Nord ';
    await p.F.saveHubspotName(2, {});
    assert.deepEqual(p.log, [['put', '/api/integrations/hubspot/2', { name: 'Partner Nord' }]]);
    assert.deepEqual(listed(p), [[1, 'Sales &lt;DE&gt;'], [2, 'Partner Nord']]); assert.equal(p.el('hs-msg').textContent, 'Renamed.');
    assert.equal(p.F.__renaming(), null);
  });
  test('a name another connection has: said, and the box stays open with what was typed', async () => {
    const p = page({ answers: { 'get /api/integrations/hubspot': LIST([SALES, PARTNER]), 'put /api/integrations/hubspot/2': { error: 'x', code: 'name_taken' } } });
    await p.F.loadHubspot(); p.F.renameHubspot(2);
    p.el('hs-rename-2').value = 'Sales <DE>';
    await p.F.saveHubspotName(2, {});
    assert.equal(p.el('hs-msg').textContent, dict.en.hs_err_name_taken);
    assert.equal(p.F.__renaming(), 2);
  });
  test('"Check again" asks for that connection, shows what the server answers; a failed check reads the list again (it says why)', async () => {
    const p = page({ answers: { 'post /api/integrations/hubspot/1/check': { ...LIST([{ ...SALES, deals: 230 }, PARTNER]), id: 1 } } });
    await p.F.checkHubspot(1, {});
    assert.deepEqual(p.log, [['post', '/api/integrations/hubspot/1/check', {}]]);
    assert.match(p.el('hs-list').innerHTML, /230 deals/); assert.equal(p.el('hs-msg').textContent, 'Checked.');
    const q = page({ answers: { 'post /api/integrations/hubspot/2/check': { error: 'x', code: 'rejected' }, 'get /api/integrations/hubspot': LIST([SALES, PARTNER]) } });
    await q.F.checkHubspot(2, {});
    assert.deepEqual(q.log.map(c => c.slice(0, 2)), [['post', '/api/integrations/hubspot/2/check'], ['get', '/api/integrations/hubspot']]);
    assert.equal(q.el('hs-msg').textContent, dict.en.hs_err_rejected);
  });
  test('disconnecting asks first — by the connection\'s name — and says that what is in the CRM stays', async () => {
    const p = page({ answers: { 'get /api/integrations/hubspot': LIST([SALES, PARTNER]), 'del /api/integrations/hubspot/2': { success: true, ...LIST([SALES]) } } });
    await p.F.loadHubspot(); p.log.length = 0;
    await p.F.disconnectHubspot(2);
    assert.deepEqual(p.log[0], ['confirm', { title: 'Disconnect "Partner"?', message: 'The key is forgotten. Deals, contacts and notes that are already in the CRM stay.', confirmLabel: 'Disconnect', danger: true }]);
    assert.deepEqual(p.log[1], ['del', '/api/integrations/hubspot/2']);
    assert.deepEqual(listed(p).map(x => x[0]), [1]); assert.equal(p.el('hs-msg').textContent, 'HubSpot disconnected.');
    const no = page({ answers: { 'get /api/integrations/hubspot': LIST([SALES]) } }); await no.F.loadHubspot(); no.log.length = 0; no.F.__set('__confirm', false);
    await no.F.disconnectHubspot(1);
    assert.equal(no.log.length, 1, 'not confirmed: nothing sent');
  });
  test('an id is a number wherever it becomes part of an address or of markup', () => {
    const p = page();
    assert.doesNotMatch(p.F.hsConnectionHtml({ ...PARTNER, id: '7); alert(1' }, true, false), /alert/);
    for (const fn of ['checkHubspot', 'saveHubspotName', 'disconnectHubspot']) assert.match(sliceFn(js, fn, 'hubspot.js'), /\/api\/integrations\/hubspot\/\$\{Number\(id\)\}/, fn);
  });
  test('the script talks to exactly these nine routes, and keeps no key', () => {
    assert.deepEqual([...js.matchAll(/api\.(get|post|put|del)\((?:'|`)([^'`]+)(?:'|`)/g)].map(m => `${m[1]} ${m[2]}`).sort(), ['del /api/integrations/hubspot/${Number(id)}', 'get /api/integrations/hubspot', 'post /api/integrations/hubspot/${Number(id)}/check',
      'post /api/integrations/hubspot/${id}/options', 'post /api/integrations/hubspot/${id}/preview', 'post /api/integrations/hubspot/${id}/sync', 'post /api/integrations/hubspot/connect', 'put /api/integrations/hubspot/${Number(id)}', 'put /api/integrations/hubspot/${id}/settings']);
    for (const fn of ['openHubspotSettings', 'saveHubspotSettings', 'previewHubspot', 'syncHubspot']) assert.match(sliceFn(js, fn, 'hubspot.js'), /\n  id = Number\(id\);\n/, `${fn}: the id is a number before it becomes part of an address`);
    assert.doesNotMatch(js, /localStorage|sessionStorage|console\./);
    assert.match(sliceFn(js, 'connectHubspot', 'hubspot.js'), /if \(input\) input\.value = '';/);
  });
});

// Parts 2 and 3: what each connection mirrors. Everyone sees a summary; owners and admins open the settings in place
// (one connection at a time), tick owners and pipelines, give each HubSpot stage a stage here or "only a note", choose
// where new deals go and switch the sync on; then Preview counts, Import now / Sync now runs.
const rowsOf = h => Object.fromEntries([...h.matchAll(/<tr><td class="strong">([^<]+)<\/td><td>([^<]*)<\/td><\/tr>/g)].map(m => [m[1], m[2]]));
const block = (p, id) => { const h = p.el('hs-list').innerHTML, at = h.indexOf(`data-hs="${id}"`); const next = h.indexOf('<div class="intg-section hs-conn" data-hs="', at + 1); return h.slice(at, next < 0 ? undefined : next); };
const loaded = async (list, more = {}) => { const p = page({ ...more, answers: { 'get /api/integrations/hubspot': LIST(list), ...(more.answers || {}) } }); await p.F.loadHubspot(); p.log.length = 0; return p; };
const tickBox = (kind, id, checked) => ({ dataset: { kind, id }, checked });

describe('what a connection mirrors: the summary, to everyone', () => {
  test('set up and run: whose contacts and deals (our team), which pipelines go where, how many stages are set, the sync, the last run, how many deals are linked', () => {
    const s = rowsOf(page().F.hsSummaryHtml(READY));
    assert.equal(s['Contacts and deals of'], 'Lena Vogt');
    assert.equal(s.Pipelines, 'Sales Pipeline → Sales &lt;CRM&gt;');
    assert.equal(s['Stages set'], '1 of 2', 'the stages of the pipelines in play: Angebot and Gewonnen, one of them set');
    assert.equal(s.Sync, 'on');
    assert.match(s['Last run'], /^[^—]+ — 3 deals new, 1 linked, 2 moved, 5 notes$/);
    assert.equal(s['Deals linked'], '4');
  });
  test('not set up yet: nobody, no pipeline connected, so nothing comes over; never run', () => {
    const s = rowsOf(page().F.hsSummaryHtml(FRESH));
    assert.deepEqual(s, { 'Contacts and deals of': 'Nobody yet: nothing comes over', Pipelines: 'None connected: nothing comes over', 'Stages set': '0', Sync: 'off', 'Last run': 'Not run yet', 'Deals linked': '0' });
    assert.deepEqual(rowsOf(page().F.hsSummaryHtml({ id: 9 })), s, 'a server that sends none of it: the same');
  });
  test('the names are our team\'s, as text; many people, or someone no longer in the team, are counted', () => {
    const p = page();
    assert.match(p.F.hsSummaryHtml({ ...READY, settings: { ...SET, member_ids: [5, 6] } }), /<td>Lena Vogt, Tom &lt;Hahn&gt;<\/td>/);
    assert.equal(rowsOf(p.F.hsSummaryHtml({ ...READY, settings: { ...SET, member_ids: [5, 999] } }))['Contacts and deals of'], '2 people');
    const six = page({ team: [1, 2, 3, 4, 5, 6].map(n => ({ id: n, name: 'P' + n, email: '' })) });
    assert.equal(rowsOf(six.F.hsSummaryHtml({ ...READY, settings: { ...SET, member_ids: [1, 2, 3, 4, 5] } }))['Contacts and deals of'], '5 people');
    // HubSpot's owners name nobody here: an id that is one of HubSpot's owners is not taken for one of ours
    assert.equal(rowsOf(p.F.hsSummaryHtml({ ...READY, settings: { ...SET, member_ids: [101] } }))['Contacts and deals of'], '1 people');
  });
  test('every connected pipeline is said with where it goes; one whose new deals are switched off says so; the stages of the connected ones count; what is gone is said to be gone', () => {
    const p = page(), both = { default: { pipeline_id: 3, create: true }, 77: { pipeline_id: 4, create: false } };
    const s = rowsOf(p.F.hsSummaryHtml({ ...READY, settings: { ...SET, pipeline_map: both, stage_map: { closedwon: 32, 'p"1': 41 } } }));
    assert.equal(s.Pipelines, 'Partner → Rentals (no new deals), Sales Pipeline → Sales &lt;CRM&gt;', 'in the order the server keeps them');
    assert.equal(s['Stages set'], '2 of 3', 'Angebot, Gewonnen and Start: two of them set');
    assert.equal(rowsOf(p.F.hsSummaryHtml({ ...READY, settings: { ...SET, pipeline_map: { gone: { pipeline_id: 3, create: true } } } })).Pipelines, 'a pipeline HubSpot no longer lists → Sales &lt;CRM&gt;');
    assert.equal(rowsOf(p.F.hsSummaryHtml({ ...READY, settings: { ...SET, pipeline_map: { default: { pipeline_id: 99, create: true } } } })).Pipelines, 'Sales Pipeline → a pipeline that no longer exists here');
    assert.equal(rowsOf(p.F.hsSummaryHtml({ ...READY, options: {}, settings: { ...SET } })).Pipelines, 'default → Sales &lt;CRM&gt;', 'HubSpot\'s lists never read: its id as it is');
    const none = page(); none.F.__set('pipelines', []);
    assert.equal(rowsOf(none.F.hsSummaryHtml(READY)).Pipelines, 'Sales Pipeline → 3', 'our pipelines not read: the id as it is');
  });
  test('a run under way, a run that failed, a run that found nothing', () => {
    const p = page();
    assert.equal(rowsOf(p.F.hsSummaryHtml({ ...READY, sync: { ...READY.sync, running: true } })).Sync, 'on (running now)');
    assert.match(rowsOf(p.F.hsSummaryHtml({ ...READY, sync: { ...READY.sync, last: { error: 'HubSpot <answered> 500' } } }))['Last run'], / — failed: HubSpot &lt;answered&gt; 500$/);
    // the codes the server writes for a run that ended are said in words (routes/hubspot.js, utils/hubspot-sync.js stopCode)
    assert.equal(p.F.hsRunSentence({ error: 'rejected' }), 'failed: ' + dict.en.hs_err_rejected);
    assert.equal(p.F.hsRunSentence({ error: 'no_owners' }), 'failed: ' + dict.en.hs_err_no_owners);
    assert.equal(p.F.hsRunSentence({ error: 'reseal' }), 'failed: ' + dict.en.hs_err_reseal);
    for (const code of ['error', 'hubspot_error', 'something_new']) assert.equal(p.F.hsRunSentence({ error: code }), 'failed: ' + dict.en.cal_err_generic, code);
    assert.equal(p.F.hsRunSentence({ error: 'constructor' }), 'failed: ' + dict.en.cal_err_generic, 'not a key of the map');
    assert.equal(p.F.hsRunSentence({ deals_made: 0, notes: 0, errors: 0 }), 'nothing new');
    assert.equal(p.F.hsRunSentence({ changes: 2, skipped: 140, errors: 3 }), '2 changes noted, 140 left alone, 3 could not be taken over');
    assert.equal(p.F.hsRunSentence({ deals_linked: 1, no_deal: 2, skipped: 3 }), '1 linked, 2 not created, 3 left alone', 'Part 5: what was not created where new deals are off');
    assert.equal(p.F.hsRunSentence({ error: 'no_pipelines' }), 'failed: ' + dict.en.hs_err_no_pipelines);
    assert.equal(p.F.hsRunSentence({ contacts_made: 4 }), 'nothing new', 'no contact is ever added: a count of them is no part of the sentence');
    for (const none of [null, undefined, 'x', 5]) assert.equal(p.F.hsRunSentence(none), '');
  });
  test('in German', () => {
    const s = rowsOf(page({ lang: 'de' }).F.hsSummaryHtml(READY));
    assert.equal(s['Kontakte und Deals von'], 'Lena Vogt'); assert.equal(s['Phasen gesetzt'], '1 von 2'); assert.equal(s.Synchronisierung, 'an');
    assert.equal(s.Pipelines, 'Sales Pipeline → Sales &lt;CRM&gt;');
    assert.equal(rowsOf(page({ lang: 'de' }).F.hsSummaryHtml(FRESH)).Pipelines, 'Keine verbunden: nichts kommt herüber');
    assert.match(s['Letzter Lauf'], / — 3 Deals neu, 1 verknüpft, 2 verschoben, 5 Notizen$/);
  });
  test('the block shows it under "What is mirrored"; a member sees it with no button', async () => {
    const p = await loaded([READY], {});
    assert.match(block(p, 2), /<div class="hs-conn-mirror"><div class="section-title">What is mirrored<\/div><table class="table compact hs-summary">/);
    const m = page({ answers: { 'get /api/integrations/hubspot': LIST([READY], { can_manage: false }) } });
    await m.F.loadHubspot();
    assert.match(block(m, 2), /<td class="strong">Contacts and deals of<\/td><td>Lena Vogt<\/td>/);
    assert.equal(m.F.__team(), 1, 'the team is read with the page, for a member too: the summary names them');
    assert.doesNotMatch(block(m, 2), /<button/);
  });
});

describe('what a connection mirrors: its buttons', () => {
  test('nobody ticked yet, or no pipeline connected yet: "Set up" is the thing to do — no Preview, no Import', async () => {
    for (const settings of [FRESH.settings, { ...FRESH.settings, member_ids: [5] }, { ...FRESH.settings, pipeline_map: { default: { pipeline_id: 3, create: true } } }]) {
      const p = await loaded([{ ...FRESH, settings }]);
      const b = block(p, 3);
      assert.match(b, /<button class="btn btn-sm btn-primary" type="button" onclick="openHubspotSettings\(3, this\)">Set up<\/button>/, JSON.stringify(settings));
      assert.doesNotMatch(b, /previewHubspot|syncHubspot/);
    }
  });
  test('set up and run before: Change, Preview, Sync now', async () => {
    const p = await loaded([READY]);
    const b = block(p, 2);
    assert.match(b, /onclick="openHubspotSettings\(2, this\)">Change<\/button>\s*<button class="btn btn-sm" type="button" onclick="previewHubspot\(2, this\)">Preview<\/button>\s*<button class="btn btn-sm btn-primary" type="button" onclick="syncHubspot\(2, this\)">Sync now<\/button>/);
  });
  test('set up but never run: "Import now"', async () => {
    const p = await loaded([{ ...READY, sync: { last_at: null, last: null, linked: 0, running: false } }]);
    assert.match(block(p, 2), /onclick="syncHubspot\(2, this\)">Import now<\/button>/);
  });
});

describe('what a connection mirrors: the settings, opened in place', () => {
  const opened = async (conn = READY, answer) => {
    const p = await loaded([SALES, conn], { answers: { [`post /api/integrations/hubspot/${conn.id}/options`]: answer === undefined ? { ...LIST([SALES, conn]), id: conn.id } : answer } });
    await p.F.openHubspotSettings(conn.id, {});
    return p;
  };
  test('opening reads the CRM\'s stages and HubSpot\'s owners and pipelines, then shows the settings in that block only', async () => {
    const p = await opened();
    assert.deepEqual(p.log, [['post', '/api/integrations/hubspot/2/options', {}]]);
    assert.equal(p.F.__team(), 2, 'the team is read with the page and again when the settings open');
    assert.equal(p.F.__pipes(), 2, 'our pipelines likewise: with the page (the summary names them) and when the settings open');
    assert.equal(p.F.__form().open, 2);
    assert.deepEqual(p.F.__form().form, SET);
    assert.match(block(p, 2), /<div class="hs-set" id="hs-set-2">/);
    assert.doesNotMatch(block(p, 2), /onclick="openHubspotSettings|onclick="disconnectHubspot/, 'the block\'s own buttons wait while it is open');
    assert.doesNotMatch(block(p, 1), /hs-set/, 'the other block is as it was');
  });
  test('whose: our team as a tick list — ticked as saved, names and emails as text', async () => {
    const b = block(await opened(), 2);
    assert.match(b, /<div class="label">Whose contacts and deals<\/div><p class="help">A HubSpot deal comes over when its contact is assigned here to someone ticked, or it belongs to a deal here that is theirs\. Nobody ticked: nothing comes over\.<\/p>/);
    assert.match(b, /<label class="jr-check"><input type="checkbox" data-kind="member" data-id="5" onchange="hsTick\(this\)" checked><span>Lena Vogt<\/span><span class="muted">lena@firma\.de<\/span><\/label>/);
    assert.match(b, /<input type="checkbox" data-kind="member" data-id="6" onchange="hsTick\(this\)"><span>Tom &lt;Hahn&gt;<\/span><span class="muted">tom@firma\.de<\/span>/);
    assert.match(b, /<input type="checkbox" data-kind="member" data-id="7" onchange="hsTick\(this\)"><span>Mara Kühn<\/span>/);
    assert.doesNotMatch(b, /data-kind="pipeline"/, 'Part 5: pipelines are no tick list any more');
  });
  test('pipelines: every HubSpot pipeline with the pipeline here it goes to — "Not synced" first — and, where it goes somewhere, the switch for a deal not found', async () => {
    const b = block(await opened(), 2);
    assert.match(b, /<div class="hs-set-part" id="hs-pipes-2"><div class="label">Pipelines<\/div><p class="help">Each HubSpot pipeline goes to one of the pipelines here, or is not synced\. A HubSpot deal is linked to its contact's deal in the connected pipeline here\.<\/p><table class="table compact hs-pipe-map"><thead><tr><th>Pipeline in HubSpot<\/th><th>Pipeline here<\/th><th>New deals<\/th><\/tr><\/thead>/);
    assert.match(b, /<tr><td>Sales Pipeline<\/td>\s*<td><select class="form-control" id="hs-pipe-2-0" data-hspipe="default" data-row="0" aria-label="Pipeline here for Sales Pipeline" onchange="hsConnectPipeline\(this\)"><option value="">Not synced<\/option><option value="3" selected>Sales &lt;CRM&gt;<\/option><option value="4">Rentals<\/option><\/select><\/td>\s*<td><label class="jr-check"><input type="checkbox" data-hspipe="default" aria-label="Create a new deal when none is found, for Sales Pipeline" onchange="hsSetCreate\(this\)" checked><span>Create a new deal when none is found<\/span><\/label><\/td><\/tr>/);
    assert.match(b, /<tr><td>Partner<\/td>\s*<td><select class="form-control" id="hs-pipe-2-1" data-hspipe="77" data-row="1" aria-label="Pipeline here for Partner" onchange="hsConnectPipeline\(this\)"><option value="" selected>Not synced<\/option><option value="3">Sales &lt;CRM&gt;<\/option><option value="4">Rentals<\/option><\/select><\/td>\s*<td><\/td><\/tr>/, 'not synced: no switch');
    assert.match(b, /<\/tbody><\/table><p class="help">Off: a HubSpot deal whose contact has no deal in that pipeline here is left alone/);
    assert.doesNotMatch(b, /New deals go to|hs-target-/, 'no "New deals go to" any more');
  });
  test('stages: only those of the connected pipelines, each offering only the stages of the pipeline it is connected to, "Only a note" first', async () => {
    const b = block(await opened(), 2);
    assert.match(b, /<div class="hs-stage-pipe">Sales Pipeline → Sales &lt;CRM&gt;<\/div>/); assert.doesNotMatch(b, /hs-stage-pipe">Partner/, 'a pipeline not synced brings no stages');
    assert.match(b, /<tr><td>Angebot<\/td><td><select class="form-control" data-stage="appointmentscheduled" aria-label="Stage here for Angebot" onchange="hsMapStage\(this\)"><option value="" selected>Only a note \(the deal does not move\)<\/option><option value="31">New<\/option><option value="32">Won<\/option><\/select><\/td><\/tr>/);
    assert.match(b, /<tr><td>Gewonnen &lt;b&gt;<\/td><td><select class="form-control" data-stage="closedwon"[^>]*><option value="">Only a note[^<]*<\/option><option value="31">New<\/option><option value="32" selected>Won<\/option><\/select>/);
    assert.doesNotMatch(b.slice(b.indexOf('hs-stages-2')), /Enquiry|<optgroup/, 'no stage of another pipeline');
  });
  test('the sync switch as saved; Save and Cancel', async () => {
    const b = block(await opened(), 2);
    assert.match(b, /<label class="switch-row"><input type="checkbox" class="switch" onchange="hsSetSync\(this\)" checked> <span>Keep in sync<\/span><\/label>/);
    assert.match(b, /<button class="btn btn-primary btn-sm" type="button" onclick="saveHubspotSettings\(2, this\)">Save<\/button>\s*<button class="btn btn-sm" type="button" onclick="cancelHubspotSettings\(\)">Cancel<\/button>/);
  });
  test('nothing set up yet: every HubSpot pipeline "Not synced", no stages to choose until one is connected, nothing ticked, the sync off', async () => {
    const b = block(await opened({ ...FRESH, options: OPTIONS }), 3);
    assert.equal((b.match(/<option value="" selected>Not synced<\/option>/g) || []).length, 2);
    assert.match(b, /<div class="hs-set-part" id="hs-stages-3"><div class="label">Stages<\/div><p class="help">[^<]+<\/p><p class="empty-inline">Connect a pipeline above to choose its stages\.<\/p><\/div>/);
    assert.doesNotMatch(b, / checked>/, 'no box ticked'); assert.doesNotMatch(b, /<option value="\d+" selected>/); assert.doesNotMatch(b, /hsSetCreate/);
  });
  test('someone ticked who is no longer in the team is shown, ticked, so that it can be unticked; a connected pipeline HubSpot no longer names is shown, so that it can be set to "Not synced"', async () => {
    const b = block(await opened({ ...READY, settings: { ...SET, member_ids: [5, 555], pipeline_map: { default: { pipeline_id: 3, create: true }, old: { pipeline_id: 4, create: false } } } }), 2);
    assert.match(b, /data-kind="member" data-id="555" onchange="hsTick\(this\)" checked><span>someone who is no longer in the team<\/span><\/label>/);
    assert.match(b, /<tr><td>a pipeline HubSpot no longer lists <span class="muted">old<\/span><\/td>\s*<td><select class="form-control" id="hs-pipe-2-2" data-hspipe="old" data-row="2"[^>]*><option value="">Not synced<\/option><option value="3">Sales &lt;CRM&gt;<\/option><option value="4" selected>Rentals<\/option><\/select><\/td>\s*<td><label class="jr-check"><input type="checkbox" data-hspipe="old"[^>]*onchange="hsSetCreate\(this\)"><span>/);
    assert.doesNotMatch(b, /hs-stage-pipe">a pipeline HubSpot/, 'its stages are not known: none to choose');
  });
  test('what no longer exists here is not kept as the choice: a stage, a pipeline (that HubSpot pipeline is then not synced), a stage of another pipeline than the connected one', async () => {
    const p = await opened({ ...READY, settings: { ...SET, pipeline_map: { default: { pipeline_id: 3, create: true }, 77: { pipeline_id: 99, create: true } }, stage_map: { closedwon: 99, appointmentscheduled: 41, 'p"1': 41 } } });
    assert.deepEqual(p.F.__form().form.pipeline_map, { default: { pipeline_id: 3, create: true } }, 'pipeline 99 does not exist here');
    assert.deepEqual(p.F.__form().form.stage_map, {}, 'closedwon → a stage that is gone; Angebot → a stage of Rentals, not of the connected Sales; Start → its pipeline is not synced any more');
    const kept = await opened({ ...READY, settings: { ...SET, stage_map: { closedwon: 32, appointmentscheduled: 31, unknown_stage: 41, unknown_gone: 99 } } });
    assert.deepEqual(kept.F.__form().form.stage_map, { closedwon: 32, appointmentscheduled: 31, unknown_stage: 41 }, 'a stage HubSpot does not list is kept as it is — unless the stage here is gone');
  });
  test('HubSpot cannot be asked just now: the lists of before, said to be so; never read before: not opened, the reason said', async () => {
    const p = await opened(READY, { error: 'x', code: 'unreachable' });
    assert.equal(p.F.__form().open, 2); assert.equal(p.F.__form().stale, true);
    assert.match(block(p, 2), /<p class="help hs-stale">HubSpot could not be asked just now; these are the lists as they were last read\.<\/p>/);
    assert.equal(p.el('hs-msg').textContent, dict.en.hs_err_unreachable);
    const q = await opened(FRESH, { error: 'x', code: 'rejected' });
    assert.equal(q.F.__form().open, null); assert.equal(q.el('hs-msg').textContent, dict.en.hs_err_rejected);
    const gone = await opened(READY, { error: 'x', code: 'not_found' });
    assert.equal(gone.F.__form().open, null); assert.deepEqual(gone.log.at(-1), ['get', '/api/integrations/hubspot'], 'the list is read again');
  });
  test('one thing open at a time: another connection\'s settings, or a rename, close these', async () => {
    const two = { ...READY, id: 4, name: 'Zwei' };
    const p = await loaded([READY, two], { answers: { 'post /api/integrations/hubspot/2/options': { ...LIST([READY, two]), id: 2 }, 'post /api/integrations/hubspot/4/options': { ...LIST([READY, two]), id: 4 } } });
    await p.F.openHubspotSettings(2, {}); await p.F.openHubspotSettings(4, {});
    assert.equal(p.F.__form().open, 4); assert.doesNotMatch(block(p, 2), /hs-set/); assert.match(block(p, 4), /hs-set-4/);
    p.F.renameHubspot(2);
    assert.equal(p.F.__form().open, null); assert.equal(p.F.__form().form, null); assert.doesNotMatch(p.el('hs-list').innerHTML, /hs-set/);
    await p.F.openHubspotSettings(4, {});
    assert.equal(p.F.__renaming(), null, 'opening settings ends a rename');
  });
  test('a member cannot open them: the server\'s list for a member draws no settings, even when they were open', async () => {
    const p = await opened();
    p.F.__set('hubspotData', LIST([SALES, READY], { can_manage: false })); p.F.renderHubspot();
    assert.equal(p.F.__form().open, null); assert.doesNotMatch(p.el('hs-list').innerHTML, /hs-set|<button/);
  });
});

describe('what a connection mirrors: ticking, choosing, saving', () => {
  const opened = async (conn = READY, answers = {}) => {
    const p = await loaded([conn], { answers: { [`post /api/integrations/hubspot/${conn.id}/options`]: { ...LIST([conn]), id: conn.id }, ...answers } });
    await p.F.openHubspotSettings(conn.id, {}); p.log.length = 0;
    return p;
  };
  test('ticking and unticking someone of the team: the form follows, as numbers; the same one twice is one', async () => {
    const p = await opened();
    p.F.hsTick(tickBox('member', '6', true)); p.F.hsTick(tickBox('member', '6', true));
    assert.deepEqual(p.F.__form().form.member_ids, [5, 6]);
    p.F.hsTick(tickBox('member', '5', false));
    assert.deepEqual(p.F.__form().form.member_ids, [6]);
    for (const odd of ['abc', '0', '-3', '5.5', '6 ', '', '12345678901']) p.F.hsTick(tickBox('member', odd, true));
    assert.deepEqual(p.F.__form().form.member_ids, [6], 'what is no id of ours is not ticked');
    p.F.hsTick(tickBox('owner', '101', true)); p.F.hsTick(tickBox('pipeline', '77', true));
    assert.deepEqual(p.F.__form().form.member_ids, [6], 'a HubSpot owner box is no part of the settings any more');
    assert.deepEqual(p.F.__form().form.pipeline_map, SET.pipeline_map, 'nor a pipeline tick box (Part 5)');
  });
  test('connecting a HubSpot pipeline: it goes to that pipeline here with new deals on; only the pipelines part and the stages part are drawn again; the select keeps the focus', async () => {
    const p = await opened();
    const before = p.el('hs-list').innerHTML;
    p.F.hsConnectPipeline({ dataset: { hspipe: '77', row: '1' }, value: '4' });
    assert.deepEqual(p.F.__form().form.pipeline_map, { default: { pipeline_id: 3, create: true }, 77: { pipeline_id: 4, create: true } });
    assert.equal(p.el('hs-list').innerHTML, before, 'the block is not drawn again');
    assert.match(p.el('hs-pipes-2').innerHTML, /data-hspipe="77" data-row="1"[^>]*><option value="">Not synced<\/option><option value="3">Sales &lt;CRM&gt;<\/option><option value="4" selected>Rentals<\/option>[\s\S]*<input type="checkbox" data-hspipe="77"[^>]*checked>/);
    assert.match(p.el('hs-stages-2').innerHTML, /hs-stage-pipe">Sales Pipeline → Sales &lt;CRM&gt;<[\s\S]*hs-stage-pipe">Partner → Rentals<\/div>[\s\S]*data-stage="p&quot;1"[^>]*><option value="" selected>Only a note[^<]*<\/option><option value="41">Enquiry<\/option><\/select>/);
    assert.equal(p.el('hs-pipe-2-1').focused, 1, 'the select that was changed has the focus again');
  });
  test('moved to another pipeline here: its switch stays as it was, a stage set for the pipeline before goes; "Not synced": it and its stages go', async () => {
    const p = await opened();
    p.F.hsSetCreate({ dataset: { hspipe: 'default' }, checked: false });
    p.F.hsMapStage({ dataset: { stage: 'appointmentscheduled' }, value: '31' });
    p.F.hsConnectPipeline({ dataset: { hspipe: 'default', row: '0' }, value: '4' });
    assert.deepEqual(p.F.__form().form.pipeline_map, { default: { pipeline_id: 4, create: false } });
    assert.deepEqual(p.F.__form().form.stage_map, {}, 'Won and New are stages of Sales, not of Rentals');
    p.F.hsMapStage({ dataset: { stage: 'closedwon' }, value: '41' });
    assert.deepEqual(p.F.__form().form.stage_map, { closedwon: 41 }, 'now Rentals\' stage can be chosen');
    p.F.hsConnectPipeline({ dataset: { hspipe: 'default', row: '0' }, value: '' });
    assert.deepEqual(p.F.__form().form.pipeline_map, {}); assert.deepEqual(p.F.__form().form.stage_map, {});
    assert.match(p.el('hs-stages-2').innerHTML, /Connect a pipeline above to choose its stages\./);
    p.F.hsConnectPipeline({ dataset: { hspipe: 'default', row: '0' }, value: '3' });
    assert.deepEqual(p.F.__form().form.pipeline_map, { default: { pipeline_id: 3, create: true } }, 'connected anew: new deals on again');
  });
  test('what is no pipeline of ours connects nothing; a HubSpot pipeline that is not named changes nothing', async () => {
    const p = await opened();
    const was = JSON.stringify(p.F.__form().form);
    for (const value of ['99', 'abc', '0', '-4', '3.5']) p.F.hsConnectPipeline({ dataset: { hspipe: '77', row: '1' }, value });
    p.F.hsConnectPipeline({ dataset: { hspipe: '', row: '0' }, value: '3' });
    p.F.hsConnectPipeline({ dataset: {}, value: '3' });
    assert.equal(JSON.stringify(p.F.__form().form), was);
    assert.equal(p.el('hs-pipe-2-1').focused, 0);
  });
  test('a HubSpot stage gets a stage of the pipeline it goes to, or "only a note" again — never a stage of another pipeline, nor one of a pipeline not synced; the switch; the sync', async () => {
    const p = await opened();
    p.F.hsMapStage({ dataset: { stage: 'appointmentscheduled' }, value: '31' });
    p.F.hsMapStage({ dataset: { stage: 'closedwon' }, value: '' });
    assert.deepEqual(p.F.__form().form.stage_map, { appointmentscheduled: 31 });
    p.F.hsMapStage({ dataset: { stage: 'appointmentscheduled' }, value: '41' });
    assert.deepEqual(p.F.__form().form.stage_map, { appointmentscheduled: 31 }, 'Enquiry is a stage of Rentals: not taken');
    p.F.hsMapStage({ dataset: { stage: 'p"1' }, value: '41' });
    assert.deepEqual(p.F.__form().form.stage_map, { appointmentscheduled: 31 }, 'Partner is not synced: its stage gets nothing');
    p.F.hsSetCreate({ dataset: { hspipe: 'default' }, checked: false }); assert.equal(p.F.__form().form.pipeline_map.default.create, false);
    p.F.hsSetCreate({ dataset: { hspipe: 'default' }, checked: true }); assert.equal(p.F.__form().form.pipeline_map.default.create, true);
    p.F.hsSetCreate({ dataset: { hspipe: '77' }, checked: true }); assert.equal(p.F.__form().form.pipeline_map['77'], undefined, 'a switch of a pipeline not synced does nothing');
    p.F.hsSetSync({ checked: false }); assert.equal(p.F.__form().form.sync_on, false);
  });
  test('what is no box of the settings changes nothing; with nothing open, nothing happens', async () => {
    const p = await opened();
    const was = JSON.stringify(p.F.__form().form);
    for (const el of [null, {}, tickBox('stage', '1', true), tickBox('member', '', true), tickBox('owner', '101', true), { dataset: { stage: '' }, value: '31' }]) { p.F.hsTick(el); p.F.hsMapStage(el); p.F.hsConnectPipeline(el); p.F.hsSetCreate(el); }
    p.F.hsMapStage({ dataset: { stage: 'x' }, value: 'abc' });
    assert.equal(JSON.stringify(p.F.__form().form), was);
    const q = page();
    assert.doesNotThrow(() => { q.F.hsTick(tickBox('member', '1', true)); q.F.hsMapStage({ dataset: { stage: 'x' }, value: '1' }); q.F.hsConnectPipeline({ dataset: { hspipe: 'x', row: '0' }, value: '3' }); q.F.hsSetCreate({ dataset: { hspipe: 'x' }, checked: true }); q.F.hsSetSync({ checked: true }); });
  });
  test('Save sends everything the settings show for that connection — our team as member_ids (numbers), the pipelines as pipeline_map, no owner_ids, pipeline_ids or target — closes them and shows the summary', async () => {
    const after = { ...READY, settings: { ...SET, member_ids: [5, 6] } };
    const p = await opened(READY, { 'put /api/integrations/hubspot/2/settings': { ...LIST([after]), id: 2 } });
    p.F.hsTick(tickBox('member', '6', true));
    p.F.hsConnectPipeline({ dataset: { hspipe: '77', row: '1' }, value: '4' }); p.F.hsSetCreate({ dataset: { hspipe: '77' }, checked: false });
    await p.F.saveHubspotSettings(2, {});
    assert.deepEqual(p.log, [['put', '/api/integrations/hubspot/2/settings', { member_ids: [5, 6], pipeline_map: { default: { pipeline_id: 3, create: true }, 77: { pipeline_id: 4, create: false } }, stage_map: { closedwon: 32 }, sync_on: true }]]);
    assert.equal(p.F.__form().open, null); assert.equal(p.el('hs-msg').textContent, 'Saved.');
    assert.match(block(p, 2), /<td class="strong">Contacts and deals of<\/td><td>Lena Vogt, Tom &lt;Hahn&gt;<\/td>/);
  });
  test('the body is built from the form, never from the markup; nothing it holds is shared with the form', () => {
    const p = page(), form = { member_ids: [1], pipeline_map: { x: { pipeline_id: '3', create: undefined } }, stage_map: { a: 3 }, sync_on: 0 };
    const body = p.F.hsSettingsBody(form);
    assert.deepEqual(body, { member_ids: [1], pipeline_map: { x: { pipeline_id: 3, create: true } }, stage_map: { a: 3 }, sync_on: false });
    body.member_ids.push(2); body.stage_map.b = 4; body.pipeline_map.x.create = false; body.pipeline_map.y = {};
    assert.deepEqual(form.member_ids, [1]); assert.deepEqual(form.stage_map, { a: 3 }); assert.deepEqual(form.pipeline_map, { x: { pipeline_id: '3', create: undefined } });
    assert.doesNotMatch(sliceFn(js, 'saveHubspotSettings', 'hubspot.js'), /getElementById|querySelector|\.value/);
  });
  test('refused: the reason said, the settings stay open with what was chosen; a connection that is gone closes them', async () => {
    for (const [code, said] of [['settings', dict.en.hs_err_settings], ['stage', dict.en.hs_err_stage], ['pipeline', dict.en.hs_err_pipeline], ['member', 'Someone ticked is not in the team (any more).'], ['something_new', dict.en.cal_err_generic]]) {
      const p = await opened(READY, { 'put /api/integrations/hubspot/2/settings': { error: 'x', code } });
      p.F.hsSetSync({ checked: false });
      await p.F.saveHubspotSettings(2, {});
      assert.equal(p.el('hs-msg').textContent, said, code);
      assert.equal(p.F.__form().open, 2); assert.equal(p.F.__form().form.sync_on, false);
    }
    const g = await opened(READY, { 'put /api/integrations/hubspot/2/settings': { error: 'x', code: 'not_found' } });
    await g.F.saveHubspotSettings(2, {});
    assert.equal(g.F.__form().open, null); assert.deepEqual(g.log.at(-1), ['get', '/api/integrations/hubspot']);
  });
  test('Cancel closes them, nothing sent; Save for a connection that is not the open one sends nothing', async () => {
    const p = await opened();
    p.F.hsTick(tickBox('member', '6', true));
    await p.F.saveHubspotSettings(9, {});
    p.F.cancelHubspotSettings();
    assert.deepEqual(p.log, []); assert.equal(p.F.__form().open, null); assert.equal(p.F.__form().form, null);
    assert.match(block(p, 2), /<td class="strong">Contacts and deals of<\/td><td>Lena Vogt<\/td>/, 'the summary as saved');
  });
});

describe('what a connection mirrors: Preview and the run', () => {
  const PREVIEW = { deals: 60, deals_linked: 5, deals_new: 55, no_deal: 4, skipped: 140, unmapped_stages: [{ id: 'neg', label: 'Verhandlung <x>', count: 3 }], capped: false };
  const NEVER = { ...READY, sync: { last_at: null, last: null, linked: 0, running: false } };
  test('Preview counts what would come over and shows it in the block — nothing is brought', async () => {
    const p = await loaded([READY], { answers: { 'post /api/integrations/hubspot/2/preview': { preview: PREVIEW } } });
    await p.F.previewHubspot(2, {});
    assert.deepEqual(p.log, [['post', '/api/integrations/hubspot/2/preview', {}]]);
    const rows = rowsOf(block(p, 2).slice(block(p, 2).indexOf('hs-preview')));
    assert.equal(rows.Deals, '60: 55 new, 5 linked to a deal that is here');
    assert.equal(rows['Not created'], '4: no deal of their contact in the connected pipeline here, and new deals are switched off there');
    assert.equal(rows['Left alone'], '140: their contact is not here or not assigned to anyone ticked, or their pipeline is not connected');
    assert.equal(rows.Contacts, undefined, 'no contact is ever added: no contacts line');
    assert.equal(rows['Stages without a stage here'], 'Verhandlung &lt;x&gt; (3)');
    assert.doesNotMatch(block(p, 2), /Only the first 500/);
  });
  test('capped: said that only the first 500 deals were looked at; no stage left without one: "none"', () => {
    const h = page().F.hsPreviewHtml({ ...PREVIEW, unmapped_stages: [], capped: true });
    assert.match(h, /<td class="strong">Stages without a stage here<\/td><td>none<\/td>/);
    assert.match(h, /<p class="help">Only the first 500 deals were looked at\.<\/p><\/div>$/);
    assert.equal(page().F.hsPreviewHtml(null), ''); assert.equal(page().F.hsPreviewHtml('x'), '');
    assert.match(page().F.hsPreviewHtml({}), /<td>0: 0 new, 0 linked to a deal that is here<\/td>/, 'odd answers count as nothing');
  });
  test('a preview refused: said; the connection gone: the list is read again', async () => {
    const p = await loaded([READY], { answers: { 'post /api/integrations/hubspot/2/preview': { error: 'x', code: 'no_owners' } } });
    await p.F.previewHubspot(2, {});
    assert.equal(p.el('hs-msg').textContent, 'Tick at least one person of the team first ("Set up").');
    assert.doesNotMatch(block(p, 2), /hs-preview/);
    const np = await loaded([READY], { answers: { 'post /api/integrations/hubspot/2/preview': { error: 'x', code: 'no_pipelines' } } });
    await np.F.previewHubspot(2, {});
    assert.equal(np.el('hs-msg').textContent, 'Connect at least one HubSpot pipeline first ("Set up").');
    const g = await loaded([READY], { answers: { 'post /api/integrations/hubspot/2/preview': { error: 'x', code: 'not_found' } } });
    await g.F.previewHubspot(2, {});
    assert.deepEqual(g.log.at(-1), ['get', '/api/integrations/hubspot']);
  });
  test('the first import asks first — with the preview\'s numbers when one was made — says no contact is added, and nothing here is changed but a stage', async () => {
    const res = { ...LIST([{ ...READY }]), id: 2, result: { deals_made: 55, deals_linked: 5, notes: 0, skipped: 140 } };
    const p = await loaded([NEVER], { answers: { 'post /api/integrations/hubspot/2/preview': { preview: PREVIEW }, 'post /api/integrations/hubspot/2/sync': res } });
    await p.F.previewHubspot(2, {}); p.log.length = 0;
    await p.F.syncHubspot(2, {});
    assert.deepEqual(p.log[0], ['confirm', { title: 'Import from "Partner"?', confirmLabel: 'Import now',
      message: '55 deals will be added and 5 linked to deals that are here. No contacts are added: only contacts that are already here. Nothing that is here is changed, except a deal\'s stage when it moves in HubSpot.' }]);
    assert.deepEqual(p.log[1], ['post', '/api/integrations/hubspot/2/sync', {}]);
    assert.equal(p.el('hs-msg').textContent, 'Done: 55 deals new, 5 linked, 140 left alone.');
    assert.equal(p.F.__form().previews[2], undefined, 'the preview counted before the run: gone');
    const q = await loaded([NEVER], { answers: { 'post /api/integrations/hubspot/2/sync': res } });
    await q.F.syncHubspot(2, {});
    assert.equal(q.log[0][1].message, dict.en.hs_import_msg, 'no preview: the general sentence');
    assert.match(dict.en.hs_import_msg, /No contacts are added: only contacts that are already here\./);
    assert.match(dict.de.hs_import_msg, /Es kommen keine Kontakte hinzu/); assert.match(dict.de.hs_import_msg_n, /Es kommen keine Kontakte hinzu/);
  });
  test('the first import not confirmed: nothing is sent', async () => {
    const p = await loaded([NEVER]); p.F.__set('__confirm', false);
    await p.F.syncHubspot(2, {});
    assert.deepEqual(p.log.map(c => c[0]), ['confirm']);
  });
  test('a later run: no question; what it did is said', async () => {
    const p = await loaded([READY], { answers: { 'post /api/integrations/hubspot/2/sync': { ...LIST([READY]), id: 2, result: { deals_moved: 1, notes: 2 } } } });
    await p.F.syncHubspot(2, {});
    assert.deepEqual(p.log, [['post', '/api/integrations/hubspot/2/sync', {}]]);
    assert.equal(p.el('hs-msg').textContent, 'Done: 1 moved, 2 notes.');
    const n = await loaded([READY], { answers: { 'post /api/integrations/hubspot/2/sync': { ...LIST([READY]), id: 2, result: {} } } });
    await n.F.syncHubspot(2, {});
    assert.equal(n.el('hs-msg').textContent, 'Done: nothing new.');
  });
  test('a run refused: busy is said and the list read again (it says the run under way); nobody ticked is only said', async () => {
    const p = await loaded([READY], { answers: { 'post /api/integrations/hubspot/2/sync': { error: 'x', code: 'busy' } } });
    await p.F.syncHubspot(2, {});
    assert.equal(p.el('hs-msg').textContent, 'A run of this connection is under way. Try again in a moment.');
    assert.deepEqual(p.log.at(-1), ['get', '/api/integrations/hubspot']);
    const n = await loaded([READY], { answers: { 'post /api/integrations/hubspot/2/sync': { error: 'x', code: 'no_owners' } } });
    await n.F.syncHubspot(2, {});
    assert.equal(n.log.length, 1);
    const np = await loaded([READY], { answers: { 'post /api/integrations/hubspot/2/sync': { error: 'x', code: 'no_pipelines' } } });
    await np.F.syncHubspot(2, {});
    assert.equal(np.log.length, 1, 'no pipeline connected: only said'); assert.equal(np.el('hs-msg').textContent, dict.en.hs_err_no_pipelines);
    const nothing = await loaded([READY]);
    await nothing.F.syncHubspot(2, {});
    assert.equal(nothing.el('hs-msg').textContent, dict.en.cal_err_generic, 'no answer at all');
  });
  test('a button is given back whatever happens; a connection that is not in the list is not run', async () => {
    const p = await loaded([READY], { answers: { 'post /api/integrations/hubspot/2/sync': { error: 'x', code: 'unreachable' } } });
    const btn = { disabled: false };
    await p.F.syncHubspot(2, btn); assert.equal(btn.disabled, false);
    await p.F.previewHubspot(2, btn); assert.equal(btn.disabled, false);
    p.log.length = 0;
    await p.F.syncHubspot(77, btn);
    assert.deepEqual(p.log, []);
  });
});

describe('what a connection mirrors: its look', () => {
  test('the settings stand in a column of parts; the tick lists scroll; a stage table keeps its select in reach', () => {
    for (const rule of ['.hs-set { display: flex; flex-direction: column; gap: 16px; }', '.hs-set .jr-checks { max-height: 200px; }', '.hs-stage-map select { width: 100%; max-width: 320px; }', '.hs-conn-mirror { margin-top: 12px; }',
      '.hs-pipe-map td { vertical-align: middle; }', '.hs-pipe-map select { width: 100%; max-width: 260px; }'])
      assert.ok(css.includes('\n' + rule + '\n'), rule);
    assert.match(css, /\n\.jr-checks \{ display: flex; flex-direction: column; gap: 6px; margin-top: 6px; max-height: 180px; overflow: auto; \}\n/, 'the tick list they borrow scrolls');
    assert.doesNotMatch(css, /\.hs-[a-z-]+[^{]*\{[^}]*!important/, 'no .hs-* rule outranks [hidden] or .hidden');
  });
});

// Part 4: "whose" is OUR team — a HubSpot deal comes over when its contact is assigned here to someone ticked, or it
// belongs to a deal here that is theirs. The tick list is the workspace's own team (members, read with ensureMembers);
// HubSpot's owners are still read (they name who wrote a note) but are never ticked.
describe('whose contacts and deals: our team', () => {
  const opened = async (conn = READY, more = {}) => {
    const p = await loaded([conn], { ...more, answers: { [`post /api/integrations/hubspot/${conn.id}/options`]: { ...LIST([conn]), id: conn.id }, ...(more.answers || {}) } });
    await p.F.openHubspotSettings(conn.id, {}); p.log.length = 0;
    return p;
  };
  const ticks = b => [...b.matchAll(/<input type="checkbox" data-kind="(\w+)" data-id="([^"]*)"/g)].map(m => [m[1], m[2]]);
  test('the list offered is exactly the workspace\'s team, in its order — no one else, and none of HubSpot\'s owners', async () => {
    const b = block(await opened(), 2);
    assert.deepEqual(ticks(b).filter(([k]) => k === 'member'), [['member', '5'], ['member', '6'], ['member', '7']]);
    assert.deepEqual(ticks(b).filter(([k]) => k !== 'member' && k !== 'pipeline'), [], 'no box of another kind');
    assert.doesNotMatch(b, /data-id="101"|data-id="102"|lena@example\.de/, 'HubSpot\'s owners (OPTIONS) are not offered');
    const other = page({ team: [{ id: 41, name: 'Andere Firma', email: 'x@andere.de' }] });
    other.F.__set('hubspotData', LIST([READY])); await other.F.openHubspotSettings(2, {});
    assert.deepEqual(ticks(other.el('hs-list').innerHTML).filter(([k]) => k === 'member').map(x => x[1]), ['41', '5'], 'only the page\'s own team (here a different one), plus the ticked one that is not in it, shown so it can be unticked');
  });
  test('the team as the page reads it: only entries with a whole-number id; a name, else the email, else the id', () => {
    const p = page({ team: [{ id: 5, name: 'Lena' }, { id: '8', email: 'acht@firma.de' }, { id: 0, name: 'Null' }, { name: 'ohne id' }, null, { id: 'x' }, { id: 9 }] });
    assert.deepEqual(p.F.hsTeam(), [{ id: 5, name: 'Lena', email: '' }, { id: 8, name: 'acht@firma.de', email: 'acht@firma.de' }, { id: 9, name: '9', email: '' }]);
    const none = page(); none.F.__set('members', { error: 'x' });
    assert.deepEqual(none.F.hsTeam(), [], 'a team that is no list: nobody');
  });
  test('the settings as the server answers them: member_ids as numbers, each once; anything else — and an owner_ids — left out', () => {
    const f = page().F.hsSettingsOf({ settings: { member_ids: ['5', 6, 6, 0, -1, 'x', 1.5, null, '7'], owner_ids: ['101'], pipeline_ids: ['default'], target_pipeline_id: 4 } });
    assert.deepEqual(f.member_ids, [5, 6, 7]);
    assert.equal('owner_ids' in f, false); assert.equal('pipeline_ids' in f, false); assert.equal('target_pipeline_id' in f, false);
    assert.deepEqual(page().F.hsSettingsOf({ settings: { member_ids: 'x' } }).member_ids, []);
  });
  test('the team is read before the list is drawn; a team that cannot be read leaves the connections drawn and says so where the list would be', async () => {
    const p = page({ team: [], answers: { 'get /api/integrations/hubspot': LIST([READY]), 'post /api/integrations/hubspot/2/options': { ...LIST([READY]), id: 2 } } });
    p.F.__set('__teamFails', true);
    await p.F.loadHubspot();
    assert.equal(listed(p).length, 1, 'drawn all the same');
    assert.equal(rowsOf(block(p, 2))['Contacts and deals of'], '1 people', 'the name not known: counted');
    await p.F.openHubspotSettings(2, {});
    assert.match(block(p, 2), /<div class="label">Whose contacts and deals<\/div><p class="help">[^<]+<\/p>\s*<div class="jr-checks"><label class="jr-check"><input type="checkbox" data-kind="member" data-id="5" onchange="hsTick\(this\)" checked><span>someone who is no longer in the team<\/span><\/label><\/div>/);
    const q = page({ team: [], answers: { 'get /api/integrations/hubspot': LIST([FRESH]), 'post /api/integrations/hubspot/3/options': { ...LIST([FRESH]), id: 3 } } });
    q.F.__set('__teamFails', true);
    await q.F.loadHubspot(); await q.F.openHubspotSettings(3, {});
    assert.match(block(q, 3), /<p class="empty-inline">The team could not be read just now\.<\/p>/);
  });
  test('nobody ticked: Preview and the run wait; ticking someone of the team and saving brings them', async () => {
    const after = { ...FRESH, settings: { ...FRESH.settings, member_ids: [7], pipeline_map: { default: { pipeline_id: 3, create: true } } } };
    const p = await opened({ ...FRESH, options: OPTIONS }, { answers: { 'put /api/integrations/hubspot/3/settings': { ...LIST([after]), id: 3 } } });
    p.F.hsTick(tickBox('member', '7', true));
    await p.F.saveHubspotSettings(3, {});
    assert.deepEqual(p.log[0][2].member_ids, [7]);
    assert.match(block(p, 3), /onclick="previewHubspot\(3, this\)">Preview<\/button>\s*<button class="btn btn-sm btn-primary" type="button" onclick="syncHubspot\(3, this\)">Import now<\/button>/);
    assert.equal(rowsOf(block(p, 3))['Contacts and deals of'], 'Mara Kühn');
  });
  test('a person refused by the server (not in the team any more): said, the settings stay open', async () => {
    const p = await opened(READY, { answers: { 'put /api/integrations/hubspot/2/settings': { error: 'x', code: 'member' } } });
    await p.F.saveHubspotSettings(2, {});
    assert.equal(p.el('hs-msg').textContent, 'Someone ticked is not in the team (any more).');
    assert.equal(p.F.__form().open, 2);
    assert.equal(page({ lang: 'de' }).F.hsErrorText({ code: 'member' }), 'Eine angekreuzte Person ist nicht (mehr) im Team.');
  });
  test('the preview\'s "left alone" and a run\'s, in both languages; no contact line, no contact count', () => {
    const en = page().F.hsPreviewHtml({ deals: 3, deals_new: 2, deals_linked: 1, skipped: 9, unmapped_stages: [], capped: false });
    assert.deepEqual(Object.keys(rowsOf(en)), ['Deals', 'Not created', 'Left alone', 'Stages without a stage here'], 'Part 5 adds what was not created');
    assert.match(page({ lang: 'de' }).F.hsPreviewHtml({ deals: 3, deals_new: 2, deals_linked: 1, skipped: 9 }), /<td class="strong">Ausgelassen<\/td><td>9: ihr Kontakt ist nicht hier oder keiner angekreuzten Person zugewiesen, oder ihre Pipeline ist nicht verbunden<\/td>/);
    assert.equal(page({ lang: 'de' }).F.hsRunSentence({ deals_made: 2, skipped: 9 }), '2 Deals neu, 9 ausgelassen');
  });
  test('in German: the list\'s heading and its help line', async () => {
    const p = page({ lang: 'de', answers: { 'get /api/integrations/hubspot': LIST([READY]), 'post /api/integrations/hubspot/2/options': { ...LIST([READY]), id: 2 } } });
    await p.F.loadHubspot(); await p.F.openHubspotSettings(2, {});
    assert.match(block(p, 2), /<div class="label">Wessen Kontakte und Deals<\/div><p class="help">Ein HubSpot-Deal kommt herüber, wenn sein Kontakt hier einer angekreuzten Person zugewiesen ist/);
  });
  test('no word of the old owner list is left, in the script or the dictionary', () => {
    for (const k of ['hs_set_owners_hint', 'hs_set_no_owners', 'hs_owner_gone', 'hs_sum_owners', 'hs_pv_contacts_v', 'hs_r_contacts']) {
      assert.equal(dict.en[k], undefined, k); assert.equal(dict.de[k], undefined, k); assert.doesNotMatch(js, new RegExp(`'${k}'`), k);
    }
    assert.doesNotMatch(js, /owner_ids|data-kind="owner"|contacts_new|contacts_made/);
  });
});

// Part 5: each HubSpot pipeline goes to one of OUR pipelines (or is not synced), with the switch "Create a new deal
// when none is found" (on unless switched off). A HubSpot deal is linked to its contact's deal in the connected
// pipeline here. This replaces the pipeline tick list and "New deals go to".
describe('pipelines connected', () => {
  test('the settings as the server answers them: pipeline_map entries with one of our pipelines; "create" on unless it is false; anything else left out', () => {
    const f = page().F.hsSettingsOf({ settings: { pipeline_map: { a: { pipeline_id: 3 }, b: { pipeline_id: '4', create: false }, c: { pipeline_id: 0, create: true }, d: { pipeline_id: 'x' }, e: 3, f: null, g: [], h: { pipeline_id: 5, create: 'no' } } } });
    assert.deepEqual(f.pipeline_map, { a: { pipeline_id: 3, create: true }, b: { pipeline_id: 4, create: false }, h: { pipeline_id: 5, create: true } });
    for (const odd of [undefined, null, 'x', [], [{ pipeline_id: 3 }]]) assert.deepEqual(page().F.hsSettingsOf({ settings: { pipeline_map: odd } }).pipeline_map, {}, JSON.stringify(odd));
  });
  test('which stage mappings fit the connections — a stage HubSpot does not list is kept; our pipelines not read: only "not synced" can be told', () => {
    const p = page(), o = p.F.hsOptionsOf({ options: OPTIONS });
    assert.deepEqual(p.F.hsStagesKept(o, { default: { pipeline_id: 3, create: true } }, { appointmentscheduled: 31, closedwon: 41, 'p"1': 41, other: 5 }), { appointmentscheduled: 31, other: 5 });
    assert.deepEqual(p.F.hsStagesKept(o, { 77: { pipeline_id: 4, create: true } }, { 'p"1': 41, closedwon: 32 }), { 'p"1': 41 });
    const none = page(); none.F.__set('pipelines', []);
    assert.deepEqual(none.F.hsStagesKept(o, { default: { pipeline_id: 3, create: true } }, { closedwon: 41, 'p"1': 41 }), { closedwon: 41 });
  });
  test('the pipelines that are in play are the connected ones HubSpot lists', () => {
    const p = page(), o = p.F.hsOptionsOf({ options: OPTIONS });
    assert.deepEqual(p.F.hsPipelinesInPlay(o, { 77: { pipeline_id: 4, create: true }, gone: { pipeline_id: 3, create: true } }).map(x => x.id), ['77']);
    assert.deepEqual(p.F.hsPipelinesInPlay(o, {}), []);
  });
  test('our pipeline\'s name, or that it is gone, or — not read — its id', () => {
    assert.equal(page().F.hsCrmPipeName(4), 'Rentals'); assert.equal(page().F.hsCrmPipeName('3'), 'Sales <CRM>');
    assert.equal(page().F.hsCrmPipeName(99), 'a pipeline that no longer exists here');
    const none = page(); none.F.__set('pipelines', []); assert.equal(none.F.hsCrmPipeName(99), '99');
  });
  test('ids and names from HubSpot are text where they enter markup', () => {
    const odd = { ...READY, options: { owners: [], pipelines: [{ id: 'q"1<', label: '<b>Neu</b>', stages: [{ id: 's"1', label: '<i>S</i>' }] }] }, settings: { ...SET, pipeline_map: { 'q"1<': { pipeline_id: 3, create: true } } } };
    const p = page(), h = p.F.hsPipesHtml(odd, p.F.hsSettingsOf(odd)) + p.F.hsStagesHtml(odd, p.F.hsSettingsOf(odd));
    assert.match(h, /<td>&lt;b&gt;Neu&lt;\/b&gt;<\/td>/); assert.match(h, /data-stage="s&quot;1"/);
    assert.match(h, /<select class="form-control" id="hs-pipe-2-0" data-hspipe="q&quot;1&lt;" data-row="0"/, 'the select\'s id of the HubSpot pipeline');
    assert.match(h, /<input type="checkbox" data-hspipe="q&quot;1&lt;" aria-label/, 'and the switch\'s');
    assert.doesNotMatch(h, /data-hspipe="q"/);
    assert.match(h, /hs-stage-pipe">&lt;b&gt;Neu&lt;\/b&gt; → Sales &lt;CRM&gt;</);
    assert.doesNotMatch(h, /<b>|<i>/);
  });
  test('HubSpot lists no pipeline for this key: said where the table would be', () => {
    const p = page();
    assert.match(p.F.hsPipesHtml({ id: 3, options: {} }, p.F.hsSettingsOf({})), /<p class="empty-inline">HubSpot lists no deal pipelines for this key\.<\/p>$/);
  });
  test('our pipelines not read: a HubSpot pipeline can only be "Not synced"', () => {
    const p = page(); p.F.__set('pipelines', []);
    const h = p.F.hsPipesHtml({ ...FRESH, options: OPTIONS }, p.F.hsSettingsOf(FRESH));
    assert.equal((h.match(/onchange="hsConnectPipeline\(this\)"><option value="" selected>Not synced<\/option><\/select>/g) || []).length, 2);
  });
  test('the summary says which go where — a member sees it too; the preview and the run say what was not created; in German', async () => {
    const m = page({ answers: { 'get /api/integrations/hubspot': LIST([{ ...READY, settings: { ...SET, pipeline_map: { default: { pipeline_id: 3, create: false } } } }], { can_manage: false }) } });
    await m.F.loadHubspot();
    assert.equal(rowsOf(block(m, 2)).Pipelines, 'Sales Pipeline → Sales &lt;CRM&gt; (no new deals)');
    assert.equal(m.F.__pipes(), 1, 'our pipelines are read with the page, for a member too: the summary names them');
    assert.match(page({ lang: 'de' }).F.hsPreviewHtml({ no_deal: 2 }), /<td class="strong">Nicht angelegt<\/td><td>2: kein Deal ihres Kontakts in der verbundenen Pipeline hier, und neue Deals sind dort ausgeschaltet<\/td>/);
    assert.equal(page({ lang: 'de' }).F.hsRunSentence({ no_deal: 2 }), '2 nicht angelegt');
    assert.equal(page({ lang: 'de' }).F.hsErrorText({ code: 'no_pipelines' }), 'Zuerst mindestens eine HubSpot-Pipeline verbinden („Einrichten“).');
  });
  test('in German: the table\'s heads, "Not synced" and the switch', async () => {
    const p = page({ lang: 'de', answers: { 'get /api/integrations/hubspot': LIST([READY]), 'post /api/integrations/hubspot/2/options': { ...LIST([READY]), id: 2 } } });
    await p.F.loadHubspot(); await p.F.openHubspotSettings(2, {});
    const b = block(p, 2);
    assert.match(b, /<th>Pipeline in HubSpot<\/th><th>Pipeline hier<\/th><th>Neue Deals<\/th>/);
    assert.match(b, /<option value="">Nicht synchronisiert<\/option>/);
    assert.match(b, /<span>Neuen Deal anlegen, wenn keiner gefunden wird<\/span>/);
  });
  test('no word or setting of the pipeline tick list and "New deals go to" is left', () => {
    for (const k of ['hs_set_target', 'hs_set_target_hint', 'hs_opt_target_first', 'hs_sum_all_pipelines']) {
      assert.equal(dict.en[k], undefined, k); assert.equal(dict.de[k], undefined, k); assert.doesNotMatch(js, new RegExp(`'${k}'`), k);
    }
    assert.doesNotMatch(js, /pipeline_ids|target_pipeline_id|hsSetTarget|data-kind="pipeline"/);
  });
});
