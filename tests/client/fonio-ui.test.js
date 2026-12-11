// CLIENT (static) tests for the fonio tab on the Integrations page (FONIO_CHANGES Parts 2 and 5). No browser: the
// markup is asserted as text and the pure functions are sliced out of public/js/integrations.js and run with the real
// English dictionary. Pinned: the rail tab and its icon; every element the code reads is in the pane; every text has
// its data-i18n; the tab talks to exactly its six routes and puts nothing unescaped into the page; every status,
// reason, trigger and day the server can send has its label in both languages; every refusal the server names has
// its own sentence; the form becomes the right PUT body (the key only when typed); a call's row escapes what people
// and fonio typed, and offers cancel only to owners/admins on a waiting call.
// Part 8: the result card (the link fonio posts to, the Body to paste, the last delivery) shows only when the
// server sent a link, which it does for owners/admins with a saved connection; the Body's names are ones the
// server reads; every delivery outcome the server records has its words in both languages.
// Part 14: the variables card. A pasted prompt's placeholders become rows (a name from their words, a CRM value
// where the words say so), the prompt comes back with the connected ones as {{name}}, only rows with a name and a
// value are saved, every source the server offers has its label, and what people typed cannot inject markup.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceFn, sliceConst, loadFns } = require('../helpers/client-fn');

const html = read('public/index.html');
const js   = read('public/js/integrations.js');
const css  = read('public/style.css');
const dict = new Function(sliceConst('public/js/core.js', 'TRANSLATIONS').replace(/^[^{]*/, 'return '))();
const pane = html.slice(html.indexOf('<div id="intg-pane-fonio"'), html.indexOf('<!-- ── Workspaces page ── -->'));
const pageStart = html.indexOf('<section id="page-integrations"');
const rail = html.slice(pageStart, html.indexOf('<div class="settings-tab-body">', pageStart));
const block = js.slice(js.indexOf('// ── fonio.ai'));
const server = read('utils/fonio-calls.js') + read('routes/fonio.js');
const both = k => k in dict.en && k in dict.de;

describe('markup', () => {
  test('the rail: a separator, then the fonio tab — the last one but for HubSpot\'s group (hubspot-ui.test.js); its icon is a phone', () => {
    assert.match(rail, /<div class="settings-tab-sep" aria-hidden="true"><\/div>\n\s*<button class="settings-tab" data-tab="fonio"\s+onclick="switchIntgTab\('fonio'\)"\s+data-i18n="intg_tab_fonio">fonio<\/button>\n\s*(?:<div class="settings-tab-sep" aria-hidden="true"><\/div>\n\s*<button class="settings-tab" data-tab="hubspot"[^\n]*\n\s*)?<\/nav>/);
    assert.match(css, /^\.settings-tab\[data-tab="fonio"\]::before \{ --ico: url\("data:image\/svg\+xml;[^"]*M22 16\.9v3[^"]*"\); \}$/m);
  });

  test('every element the code reads is in the pane', () => {
    const ids = ['fonio-card', 'fonio-status', 'fonio-readonly-hint', 'fonio-facts', 'fonio-key', 'fonio-from', 'fonio-active', 'fonio-on-manual',
      'fonio-on-webhook', 'fonio-delay', 'fonio-cc', 'fonio-prefixes', 'fonio-hours-on', 'fonio-days', 'fonio-hours-from', 'fonio-hours-to',
      'fonio-hours-tz', 'fonio-actions', 'fonio-save-btn', 'fonio-remove-btn', 'fonio-msg', 'fonio-detail', 'fonio-calls-card', 'fonio-calls',
      'fonio-book-meetings',
      'fonio-follow-on', 'fonio-follow-no-answer', 'fonio-follow-voicemail', 'fonio-follow-busy', 'fonio-follow-attempts',
      'fonio-callback-on', 'fonio-cb-date-desc', 'fonio-cb-time-desc', 'fonio-cb-prompt',
      'fonio-result-card', 'fonio-result-url', 'fonio-result-body', 'fonio-result-last', 'fonio-outcome-words',
      'fonio-vars-card', 'fonio-vars-prompt', 'fonio-vars-found', 'fonio-vars-rows', 'fonio-vars-out-wrap', 'fonio-vars-out', 'fonio-vars-msg'];
    for (const id of ids) assert.ok(pane.includes(`id="${id}"`), `missing #${id}`);
    for (const m of block.matchAll(/getElementById\('([a-z-]+)'\)|\$\('([a-z-]+)'\)/g)) {
      const id = m[1] || m[2];
      assert.ok(pane.includes(`id="${id}"`), `the code reads #${id}, which the pane does not have`);
    }
  });

  test('the key is a masked text field, so the browser never offers to save it as a password', () => {
    assert.match(pane, /<input type="text" id="fonio-key" class="intg-url-input intg-secret-input" autocomplete="off" spellcheck="false"/);
  });

  test('the actions start hidden (members never see them); the hours take times; the delay a number 0–10080', () => {
    assert.match(pane, /<div class="settings-card-actions hidden" id="fonio-actions">/);
    assert.match(pane, /<button class="btn btn-sm btn-danger hidden" id="fonio-remove-btn" onclick="removeFonio\(\)"/);
    assert.match(pane, /<input type="time" id="fonio-hours-from"/);
    assert.match(pane, /<input type="time" id="fonio-hours-to"/);
    assert.match(pane, /<input type="number" id="fonio-delay" class="form-control" min="0" max="10080" step="1" \/>/);
  });

  test('every text in the pane carries its data-i18n', () => {
    for (const m of pane.matchAll(/<(h2|h3|p|button|span|label)\b[^>]*>([^<]+)</g)) if (m[2].trim()) assert.match(m[0], /data-i18n=/, m[0].slice(0, 80));
  });
});

describe('code', () => {
  test('loadIntegrations loads the tab; the tab uses its six routes and nothing else; no raw fetch; nothing unescaped into innerHTML', () => {
    assert.match(sliceFn(js, 'loadIntegrations', 'integrations.js'), /loadNotetakerAi\(\);\s*loadFonio\(\);/);
    const routes = [...block.matchAll(/api\.(get|post|put|patch|del)\(([`'])([^`']+)\2/g)].map(m => `${m[1]} ${m[3]}`);
    assert.deepEqual([...new Set(routes)].sort(), [
      'del /api/integrations/fonio', 'get /api/integrations/fonio', 'get /api/integrations/fonio/calls', 'get /api/integrations/fonio/sources',
      'post /api/integrations/fonio/calls/${Number(id)}/cancel', 'put /api/integrations/fonio',
    ]);
    assert.doesNotMatch(block, /fetch\(|innerHTML = [^`]*\$\{(?!esc\()/);
    assert.doesNotMatch(sliceFn(js, 'renderFonio', 'integrations.js'), /api_key|sealed/, 'render never touches a key');
  });

  test('members get every input disabled; the day buttons only toggle for owners/admins', () => {
    const fn = sliceFn(js, 'renderFonio', 'integrations.js');
    assert.match(fn, /card\.querySelectorAll\('input'\)\.forEach\(el => \{ el\.disabled = !manage; \}\)/);
    assert.match(fn, /if \(b && manage\) toggleFonioDay/);
  });
});

describe('Active is the main switch (the triggers only count once it is on)', () => {
  test('markup: Active re-checks on every change; the paused line follows it, hidden at first', () => {
    assert.match(pane, /<input type="checkbox" id="fonio-active" class="switch" onchange="updateFonioActive\(\)">/);
    assert.match(pane, /id="fonio-active"[^\n]*\n\s*<p class="help hidden" id="fonio-paused-hint" data-i18n="fonio_paused_hint">/);
    assert.match(sliceFn(js, 'renderFonio', 'integrations.js'), /el\.disabled = !manage; \}\);\s*updateFonioActive\(\);/, 'after the member lock, so it has the last word on the triggers');
    assert.match(css, /^\.switch-row:has\(> input\.switch:disabled\) \{ color: var\(--text-3\); cursor: default; \}/m, 'the label greys out too');
  });

  const G = loadFns('public/js/integrations.js', ['updateFonioActive'], { state: { document: null, fonioData: null } });
  function page(active) {
    const hint = { hidden: true, classList: { toggle(_c, on) { hint.hidden = on; } } };
    const els = { 'fonio-active': { checked: active }, 'fonio-on-manual': { disabled: false }, 'fonio-on-webhook': { disabled: false }, 'fonio-paused-hint': hint };
    G.__set('document', { getElementById: id => els[id] || null });
    return els;
  }

  test('owner, Active off: both triggers greyed out, the paused line shown', () => {
    G.__set('fonioData', { can_manage: true });
    const els = page(false);
    G.updateFonioActive();
    assert.deepEqual([els['fonio-on-manual'].disabled, els['fonio-on-webhook'].disabled, els['fonio-paused-hint'].hidden], [true, true, false]);
  });
  test('owner, Active on: the triggers can be changed, no paused line', () => {
    G.__set('fonioData', { can_manage: true });
    const els = page(true);
    G.updateFonioActive();
    assert.deepEqual([els['fonio-on-manual'].disabled, els['fonio-on-webhook'].disabled, els['fonio-paused-hint'].hidden], [false, false, true]);
  });
  test('member: the triggers stay read-only even with Active on', () => {
    G.__set('fonioData', { can_manage: false });
    const els = page(true);
    G.updateFonioActive();
    assert.deepEqual([els['fonio-on-manual'].disabled, els['fonio-on-webhook'].disabled], [true, true]);
  });
});

describe('every label the server can ask for, in both languages', () => {
  test('the seven days', () => { for (let d = 1; d <= 7; d++) assert.ok(both(`fonio_day_${d}`), d); });
  test("every status in fonio_calls' CHECK", () => {
    const check = /status\s+TEXT NOT NULL DEFAULT 'scheduled' CHECK \(status IN \(([^)]+)\)\)/.exec(read('db.js'));
    const statuses = [...check[1].matchAll(/'([a-z]+)'/g)].map(m => m[1]);
    assert.equal(statuses.length, 6);
    for (const s of statuses) assert.ok(both(`fonio_call_status_${s}`), s);
  });
  test('both triggers, and the follow-up a call that reached nobody starts (Part 33)', () => {
    for (const tr of ['deal_manual', 'deal_webhook', 'follow_up', 'callback']) assert.ok(both(`fonio_trigger_${tr}`), tr);   // callback: Part 35
    const check = /trigger\s+TEXT NOT NULL CHECK \(trigger IN \(([^)]+)\)\)/.exec(read('db.js'));
    for (const m of check[1].matchAll(/'([a-z_]+)'/g)) assert.ok(both(`fonio_trigger_${m[1]}`), `every trigger the table allows has its label: ${m[1]}`);
    for (const k of ['fonio_trigger_follow_up_n', 'fonio_outcome_answered', 'fonio_outcome_no_answer', 'fonio_outcome_voicemail', 'fonio_outcome_busy']) assert.ok(both(k), k);
  });
  test('every reason the queue or the route writes', () => {
    // the queue writes a call's reason; the route only through cancelWaiting (its other reasons are the form's)
    const queue = read('utils/fonio-calls.js');
    const reasons = new Set([
      ...[...queue.matchAll(/reason(?::| =) '([a-z_]+)'/g)].map(m => m[1]),
      ...[...queue.matchAll(/skip\('([a-z_]+)'/g)].map(m => m[1]),
      ...[...server.matchAll(/cancelWaiting\([^)]*'([a-z_]+)'/g)].map(m => m[1]),
    ]);
    for (const r of ['no_contact', 'no_phone', 'bad_number', 'number_not_allowed', 'already_scheduled', 'no_hours', 'inactive', 'disconnected', 'by_user', 'interrupted', 'fonio', 'key', 'error']) {
      assert.ok(reasons.has(r), `${r} is no longer written by the server — drop it here`);
    }
    for (const r of reasons) {
      if (r === 'not_waiting') continue;   // the cancel route's 409, said by fonio_call_not_waiting
      assert.ok(both(`fonio_reason_${r}`), `fonio_reason_${r}`);
    }
  });
});

const F = loadFns('public/js/integrations.js', ['readFonioForm', 'fonioErrorText', 'fonioCallHtml'], {
  state: { currentLang: 'en' },
  extra: `${sliceConst('public/js/integrations.js', 'FONIO_CALL_BADGE')}
    const t = k => { const v = globalThis.__fonioDict.en[k]; if (v === undefined) throw new Error('no key ' + k); return v; };
    const tf = (k, o) => t(k).replace(/\\{(\\w+)\\}/g, (_, n) => o[n]);
    ${sliceFn(read('public/js/core.js'), 'esc', 'core.js')}`,
});
globalThis.__fonioDict = dict;

// ── Part 34: a meeting agreed in the call, and who books it ──────────────────
describe('who books a meeting agreed in the call (Part 34)', () => {
  test('markup: one switch in the fonio card, every word from the dictionary', () => {
    assert.match(pane, /<input type="checkbox" id="fonio-book-meetings" class="switch">/);
    // Part 41: the two explanations are folded behind "More" in the section's head, so the section is taken by its
    // bounds (its label to the next section) instead of a window of characters around the box.
    const start = pane.indexOf('data-i18n="fonio_meet_label"'), section = pane.slice(start - 100, pane.indexOf('id="fonio-rules"'));
    assert.ok(start > 0 && section.includes('id="fonio-book-meetings"'), 'the box is in the section its label opens');
    for (const k of ['fonio_meet_label', 'fonio_meet_hint', 'fonio_book_meetings', 'fonio_book_meetings_hint']) {
      assert.ok(section.includes(`data-i18n="${k}"`), `#fonio-book-meetings' section names ${k}`);
      assert.ok(both(k), k);
    }
  });
  test('renderFonio shows the saved choice; saveFonio reads the box', () => {
    assert.match(sliceFn(js, 'renderFonio', 'integrations.js'), /chk\('fonio-book-meetings', s\.book_meetings\);/);
    assert.match(sliceFn(js, 'saveFonio', 'integrations.js'), /bookMeetings: c\('fonio-book-meetings'\),/);
  });
});

describe('readFonioForm: the form as the PUT body', () => {
  const form = {
    key: '', from: ' +49 30 123456 ', active: true, onManual: true, onWebhook: false, delay: '15', cc: ' +49 ',
    prefixes: '+49 15, 0171;0160\n', hoursOn: true, days: [5, 1, 3], hoursFrom: '09:00', hoursTo: '18:00',
    bookMeetings: true,
    followOn: true, followNoAnswer: '30', followVoicemail: '720', followBusy: ' 15 ', followAttempts: '2',
  };
  test('trims, splits the number starts on commas, sorts the days; no key typed, no key sent', () => {
    assert.deepEqual(F.readFonioForm(form), {
      from_number: '+49 30 123456', active: true, on_deal_manual: true, on_deal_webhook: false, delay_minutes: 15,
      country_code: '+49', number_prefixes: ['+49 15', '0171', '0160'], hours_on: true, hours_days: [1, 3, 5],
      hours_from: '09:00', hours_to: '18:00', book_meetings: true,
      follow_up: { enabled: true, no_answer: 30, voicemail: 720, busy: 15, max_attempts: 2 },
    });
  });
  test('the callback switch (Part 36) is sent as the box stands; a page without the box sends nothing, so the server keeps what is saved', () => {
    assert.equal(F.readFonioForm({ ...form, callbackOn: true }).follow_up.callback, true);
    assert.equal(F.readFonioForm({ ...form, callbackOn: false }).follow_up.callback, false);
    assert.ok(!('callback' in F.readFonioForm(form).follow_up), 'not named: not touched');
    assert.match(sliceFn(js, 'saveFonio', 'integrations.js'), /callbackOn: document\.getElementById\('fonio-callback-on'\) \? c\('fonio-callback-on'\) : undefined,/);
  });
  test('the variables card says which free-time variables every call carries while a booking service is connected (Part 29)', () => {
    assert.match(pane, /<p class="settings-hint" data-i18n="fonio_vars_slots_hint">[^<]+<\/p>/);
    for (const lang of ['en', 'de']) for (const name of ['{{freie_termine}}', '{{freie_termine_json}}', '{{heute}}']) assert.ok(dict[lang].fonio_vars_slots_hint.includes(name), `${lang}: ${name}`);
    const names = require('../../utils/fonio-calls').SLOT_NAMES;
    assert.deepEqual(names, { text: ['freie_termine', 'free_times'], json: ['freie_termine_json', 'free_times_json'], today: ['heute', 'today'] });
  });
  test('a typed key is sent, trimmed', () => assert.equal(F.readFonioForm({ ...form, key: '  fonio_live_abc  ' }).api_key, 'fonio_live_abc'));
  test('book_meetings is sent as the switch stands (Part 34)', () => {
    assert.equal(F.readFonioForm({ ...form, bookMeetings: true }).book_meetings, true);
    assert.equal(F.readFonioForm({ ...form, bookMeetings: false }).book_meetings, false);
    assert.equal(F.readFonioForm({ ...form, bookMeetings: undefined }).book_meetings, false, 'an unticked box is false, never missing');
  });
  test('an empty delay is sent as not-a-number, so the server refuses it instead of reading 0', () => {
    assert.ok(Number.isNaN(F.readFonioForm({ ...form, delay: '' }).delay_minutes));
  });
});

// ── Part 33: trying again after a call that reached nobody ──────────────────
describe('trying again after a call that reached nobody (Part 33)', () => {
  test('markup: the switch gates the four fields; the four outcome words are shown to copy', () => {
    assert.match(pane, /<input type="checkbox" id="fonio-follow-on" class="switch" onchange="updateFonioFollow\(\)">/);
    for (const [id, max] of [['fonio-follow-no-answer', 10080], ['fonio-follow-voicemail', 10080], ['fonio-follow-busy', 10080], ['fonio-follow-attempts', 3]]) {
      assert.match(pane, new RegExp(`<input type="number" id="${id}" class="form-control" min="0" max="${max}" step="1" />`), id);
    }
    assert.match(pane, /<input type="text" id="fonio-outcome-words" readonly class="intg-url-input" value="answered \| no_answer \| voicemail \| busy" \/>/);
    assert.match(pane, /onclick="copyIntgText\(this, document\.getElementById\('fonio-outcome-words'\)\.value\)"/);
    for (const lang of ['en', 'de']) for (const word of ['call_outcome', 'no_answer', 'voicemail', 'busy']) assert.ok(dict[lang].fonio_outcome_hint.includes(word), `${lang}: ${word}`);
  });

  const G = loadFns('public/js/integrations.js', ['updateFonioFollow'], { state: { document: null, fonioData: null } });
  const IDS = ['fonio-follow-no-answer', 'fonio-follow-voicemail', 'fonio-follow-busy', 'fonio-follow-attempts'];
  function page(on) {
    const els = { 'fonio-follow-on': { checked: on } };
    for (const id of IDS) els[id] = { disabled: false };
    G.__set('document', { getElementById: id => els[id] || null });
    return els;
  }
  test('owner with the switch off: the delays are greyed out; on: they can be changed', () => {
    G.__set('fonioData', { can_manage: true });
    let els = page(false);
    G.updateFonioFollow();
    assert.deepEqual(IDS.map(id => els[id].disabled), [true, true, true, true]);
    els = page(true);
    G.updateFonioFollow();
    assert.deepEqual(IDS.map(id => els[id].disabled), [false, false, false, false]);
  });
  test('a member: the delays stay read-only even with the switch on', () => {
    G.__set('fonioData', { can_manage: false });
    const els = page(true);
    G.updateFonioFollow();
    assert.deepEqual(IDS.map(id => els[id].disabled), [true, true, true, true]);
  });
  test('render calls it after the member lock, so it has the last word on the delays', () => {
    assert.match(sliceFn(js, 'renderFonio', 'integrations.js'), /el\.disabled = !manage; \}\);\s*updateFonioActive\(\);\s*updateFonioFollow\(\);/);
  });
  test('an empty delay is sent as not-a-number, so the server refuses it instead of reading 0', () => {
    const body = F.readFonioForm({ key: '', from: '+4930', active: false, onManual: true, onWebhook: true, delay: '5', cc: '+49', prefixes: '',
      hoursOn: true, days: [1], hoursFrom: '09:00', hoursTo: '18:00', followOn: true, followNoAnswer: '', followVoicemail: '1440', followBusy: '120', followAttempts: '1' });
    assert.ok(Number.isNaN(body.follow_up.no_answer));
  });
});

// ── Part 36: a callback at the time the contact asked for — the tab ──────────
describe('a callback at the time asked for in the call (Part 36)', () => {
  const fr = require('../../utils/fonio-result');
  const calls = require('../../utils/fonio-calls');
  test('markup: a switch of its own in the settings card, after the retry section and not gated by its switch', () => {
    assert.match(pane, /<label class="switch-row"><input type="checkbox" id="fonio-callback-on" class="switch"> <span data-i18n="fonio_callback_on">/);
    assert.ok(pane.indexOf('id="fonio-callback-on"') > pane.indexOf('id="fonio-follow-attempts"') && pane.indexOf('id="fonio-callback-on"') < pane.indexOf('id="fonio-actions"'), 'saved by the same Save button');
    for (const k of ['fonio_callback_label', 'fonio_callback_hint', 'fonio_callback_on', 'fonio_callback_rules']) assert.ok(pane.includes(`data-i18n="${k}"`), k);
    assert.doesNotMatch(sliceFn(js, 'updateFonioFollow', 'integrations.js'), /fonio-callback-on/, 'the retry switch greys out its delays only');
  });
  test('render: ticked unless it was saved off; a member sees it read-only like every input of the card', () => {
    const r = sliceFn(js, 'renderFonio', 'integrations.js');
    assert.match(r, /chk\('fonio-callback-on', follow\.callback !== false\);/);
    assert.ok(r.indexOf("chk('fonio-callback-on'") < r.indexOf("card.querySelectorAll('input').forEach(el => { el.disabled = !manage; });"));
  });
  test('what the card says is what the server does: the hours of a part of the day, the night, the limit', () => {
    assert.deepEqual(fr.DAY_PARTS.map(p => p[1]), ['10:00', '12:00', '15:00', '18:00']);
    assert.deepEqual([calls.CALLBACK_NIGHT.from, calls.CALLBACK_NIGHT.to, calls.CALLBACK_MAX], ['22:00', '07:00', 3]);
    for (const lang of ['en', 'de']) for (const word of ['10:00', '12:00', '15:00', '18:00', '22', '3']) assert.ok(dict[lang].fonio_callback_rules.includes(word), `${lang}: ${word}`);
    assert.ok(dict.en.fonio_callback_rules.includes('07:00') && dict.de.fonio_callback_rules.includes('7 Uhr'));
    assert.ok(dict.en.fonio_callback_rules.includes(dict.en.fonio_cb_label) && dict.de.fonio_callback_rules.includes(dict.de.fonio_cb_label), 'it names the section that says what to add in fonio');
    assert.ok(dict.en.fonio_callback_rules.includes(dict.en.fonio_result_title) && dict.de.fonio_callback_rules.includes(dict.de.fonio_result_title));
  });
  test('the result card: both variables\' descriptions and the prompt\'s sentence, each in a block of its own with a Copy button', () => {
    const section = pane.slice(pane.indexOf('data-i18n="fonio_cb_label"') - 200, pane.indexOf('data-i18n="fonio_ls_label"') - 200);   // up to the next section (Part 40)
    assert.ok(pane.indexOf('data-i18n="fonio_cb_label"') > pane.indexOf('id="fonio-outcome-words"'), 'after "How the call ended", in the result card');
    for (const [id, key, head] of [['fonio-cb-date-desc', 'fonio_cb_date_desc', '<code>callback_date</code>'], ['fonio-cb-time-desc', 'fonio_cb_time_desc', '<code>callback_time</code>'], ['fonio-cb-prompt', 'fonio_cb_prompt', '<span data-i18n="fonio_cb_prompt_label">']]) {
      assert.match(section, new RegExp(`<div class="intg-json-block">\\s*<div class="intg-json-header">\\s*${head.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]{0,120}?<button class="btn btn-sm intg-copy-btn" onclick="copyIntgJson\\(this\\)" data-i18n="btn_copy">Copy</button>\\s*</div>\\s*<pre class="intg-code fonio-vars-out" id="${id}" data-i18n="${key}">`), id);
    }
    assert.equal(section.split('class="intg-json-block"').length - 1, 3);
    assert.match(read('public/style.css'), /^\.fonio-vars-out \{ white-space: pre-wrap; overflow-wrap: anywhere;/m, 'a long description wraps instead of scrolling sideways');
    assert.match(sliceFn(js, 'copyIntgJson', 'integrations.js'), /btn\.closest\('\.intg-json-block'\)\.querySelector\('pre'\)/, 'Copy takes the block\'s own text, in whatever language it shows');
  });
  test('the Body carries the two names, and the server reads what the descriptions tell the assistant to write', () => {
    const body = JSON.parse(new Function(`${/const FONIO_RESULT_BODY = JSON\.stringify\(\{[\s\S]*?\}, null, 2\);/.exec(js)[0]} return FONIO_RESULT_BODY;`)());
    assert.equal(body.callback_date, '{{callback_date}}'); assert.equal(body.callback_time, '{{callback_time}}');
    assert.equal(fr.readResult(body, '+4930123456').callback, null, 'left as fonio\'s unfilled placeholders: no callback');
    for (const lang of ['en', 'de']) for (const k of ['callback_date', 'callback_time']) {
      assert.ok(dict[lang].fonio_result_body_hint.includes(k), `${lang}: the Body's hint names ${k}`);
      assert.ok(dict[lang].fonio_cb_hint.includes(k), `${lang}: the section names ${k}`);
    }
    // every example word the two descriptions offer is one readCallback understands
    const day = w => fr.readCallback({ callback_date: w, callback_time: '15:00' });
    for (const w of ['today', 'tomorrow', 'heute', 'morgen']) assert.ok(Number.isInteger(day(w).day.offset), w);
    const time = w => fr.readCallback({ callback_date: 'heute', callback_time: w });
    for (const [w, want] of [['morning', '10:00'], ['midday', '12:00'], ['afternoon', '15:00'], ['evening', '18:00'], ['vormittags', '10:00'], ['mittags', '12:00'], ['nachmittags', '15:00'], ['abends', '18:00'], ['15:00', '15:00']]) {
      assert.equal(time(w).time, want, w);
      if (w !== '15:00') assert.ok(dict.en.fonio_cb_time_desc.includes(`"${w}"`) || dict.de.fonio_cb_time_desc.includes(`„${w}“`), `${w} is offered in a description`);
    }
    assert.equal(fr.readCallback({ callback_time: 'in two hours' }).minutes, 120); assert.equal(fr.readCallback({ callback_time: 'in zwei Stunden' }).minutes, 120);
    assert.ok(dict.en.fonio_cb_time_desc.includes('in two hours') && dict.de.fonio_cb_time_desc.includes('in zwei Stunden'));
    assert.ok(dict.en.fonio_cb_date_desc.includes('YYYY-MM-DD') && dict.de.fonio_cb_date_desc.includes('JJJJ-MM-TT'));
  });
  test('every new text in both languages, German impersonal towards the person at the screen, the page\'s defaults in English', () => {
    const keys = ['fonio_callback_label', 'fonio_callback_hint', 'fonio_callback_on', 'fonio_callback_rules', 'fonio_cb_label', 'fonio_cb_hint', 'fonio_cb_date_desc', 'fonio_cb_time_desc', 'fonio_cb_prompt_label', 'fonio_cb_prompt', 'fonio_trigger_callback'];
    for (const k of keys) {
      assert.ok(both(k), k); assert.notEqual(dict.en[k], dict.de[k], k);
      assert.doesNotMatch(dict.de[k], /\b(du|dich|dir|dein\w*|Sie|Ihnen|Ihr\w*)\b/, `${k}: ${dict.de[k]}`);
      if (k !== 'fonio_trigger_callback') assert.ok(pane.includes(`data-i18n="${k}">${dict.en[k].replace(/&/g, '&amp;')}<`), `the page's default text of ${k} is the English one`);
    }
  });
  test('the call list names such a call', () => {
    const html = F.fonioCallHtml({ id: 9, trigger: 'callback', status: 'scheduled', reason: null, due_at: '2026-11-12T14:00:00.000Z', contact_name: 'Erika Muster', deal_title: 'Wohnung 3', follow_up_no: 0 }, true);
    assert.match(html, /Callback at the time asked for/);
  });
});

describe('fonioErrorText: every refusal the server names has its own sentence', () => {
  test('each reason of routes/fonio.js and of the key check', () => {
    const reasons = new Set([...read('routes/fonio.js').matchAll(/reason: '([a-z_]+)'/g)].map(m => m[1]));
    for (const r of ['key', 'refused', 'unreachable']) reasons.add(r);   // utils/fonio.js testKey
    for (const r of ['active', 'on_deal_manual', 'on_deal_webhook', 'hours_on', 'not_waiting']) reasons.delete(r);   // switches the form always sends right; the cancel route's own
    reasons.delete('inbound');   // the result link's answer to fonio (Part 7), never shown on the page
    reasons.delete('contact');   // "Call this contact" without a contact named (Part 42): the calls page's own, said by fonio-log.js
    for (const r of reasons) assert.notEqual(F.fonioErrorText({ reason: r }), dict.en.fonio_err_generic, r);
    assert.equal(F.fonioErrorText({ reason: 'whatever' }), dict.en.fonio_err_generic);
    assert.equal(F.fonioErrorText(null), dict.en.fonio_err_generic);
  });
});

describe("fonioCallHtml: one call's row", () => {
  const call = (over = {}) => ({ id: 4, trigger: 'deal_webhook', status: 'sent', reason: null, raw_number: '0171 1234567', to_number: '+491711234567',
    message: 'Call initiated', due_at: '2026-11-06T09:05:00.000Z', sent_at: '2026-11-06T09:05:20.000Z', created_at: '2026-11-06T09:00:00.000Z',
    contact_name: 'Erika Muster', deal_title: 'Erika Muster', cancelled_by_name: null, ...over });

  test('status, number, trigger and fonio\'s words; the deal title only when it differs from the contact', () => {
    const out = F.fonioCallHtml(call(), true);
    assert.match(out, /intg-log-badge success">Called</);
    assert.match(out, /\+491711234567/);
    assert.match(out, /Deal from the webhook/);
    assert.match(out, /fonio says: Call initiated/);
    assert.doesNotMatch(out, /Erika Muster · Erika Muster/);
    assert.match(F.fonioCallHtml(call({ deal_title: 'Kitchen' }), true), /Erika Muster · Kitchen/);
  });

  test('a waiting call shows when it is due; cancel only for owners/admins, with the numeric id', () => {
    const waiting = call({ status: 'scheduled', sent_at: null, message: null });
    assert.match(F.fonioCallHtml(waiting, true), /Due /);
    assert.match(F.fonioCallHtml(waiting, true), /onclick="cancelFonioCall\(4, this\)">Cancel call</);
    assert.doesNotMatch(F.fonioCallHtml(waiting, false), /cancelFonioCall/);
    assert.doesNotMatch(F.fonioCallHtml(call(), true), /cancelFonioCall/, 'a call already made cannot be cancelled');
    assert.match(F.fonioCallHtml({ ...waiting, id: '4);alert(1);//' }, true), /cancelFonioCall\(NaN, this\)/);
  });

  test('the reason in words; "by_user" names who cancelled', () => {
    assert.match(F.fonioCallHtml(call({ status: 'skipped', reason: 'no_phone', message: null }), true), /The contact has no phone number/);
    assert.match(F.fonioCallHtml(call({ status: 'cancelled', reason: 'by_user', cancelled_by_name: 'Olaf' }), true), /Cancelled by Olaf/);
  });

  test('what people and fonio typed cannot inject markup', () => {
    const out = F.fonioCallHtml(call({ contact_name: '<img src=x onerror=alert(1)>', deal_title: '<script>x</script>', message: '<b>hi</b>', to_number: '"><svg>' }), true);
    for (const raw of ['<img', '<script>', '<b>', '<svg>']) assert.ok(!out.includes(raw), raw);
  });
});

describe('the result card (Part 8): the link, the Body for fonio, the last delivery', () => {
  const bodySrc = js.match(/const FONIO_RESULT_BODY = JSON\.stringify\(\{[\s\S]*?\}, null, 2\);/)[0];
  const R = loadFns('public/js/integrations.js', ['renderFonioResult', 'fonioDeliveryText'], {
    state: { currentLang: 'en', fonioData: null, document: null },
    extra: `${bodySrc}
      ${sliceConst('public/js/integrations.js', 'FONIO_DELIVERY_OUTCOMES')}
      const t = k => { const v = globalThis.__fonioDict.en[k]; if (v === undefined) throw new Error('no key ' + k); return v; };
      const tf = (k, o) => t(k).replace(/\\{(\\w+)\\}/g, (_, n) => o[n]);
      function __body() { return FONIO_RESULT_BODY; }`,
    expose: ['__body'],
  });
  function page() {
    const card = { hidden: true, classList: { toggle(_c, on) { card.hidden = on; } } };
    const els = { 'fonio-result-card': card, 'fonio-result-url': { value: '' }, 'fonio-result-body': { textContent: '' }, 'fonio-result-last': { textContent: '' } };
    R.__set('document', { getElementById: id => els[id] || null });
    return els;
  }
  const LINK = 'https://crm.example/api/integrations/fonio/receive/' + 'a'.repeat(64);

  test('markup: the card starts hidden, the link is read-only, both copy buttons copy', () => {
    assert.match(pane, /<div class="settings-card hidden" id="fonio-result-card">/);
    assert.match(pane, /<input type="text" id="fonio-result-url" readonly class="intg-url-input" \/>\s*<button class="btn btn-sm" onclick="copyIntgText\(this, document\.getElementById\('fonio-result-url'\)\.value\)" data-i18n="btn_copy">/);
    assert.match(pane, /<div class="intg-json-block">[\s\S]*?onclick="copyIntgJson\(this\)"[\s\S]*?<pre class="intg-code" id="fonio-result-body"><\/pre>/);
    assert.ok(pane.indexOf('id="fonio-result-card"') > pane.indexOf('id="fonio-card"') && pane.indexOf('id="fonio-result-card"') < pane.indexOf('id="fonio-calls-card"'), 'between the connection and the calls');
  });

  test('renderFonio draws it, also when nothing is connected (before the early return)', () => {
    const fn = sliceFn(js, 'renderFonio', 'integrations.js');
    assert.ok(fn.indexOf('renderFonioResult();') > 0 && fn.indexOf('renderFonioResult();') < fn.indexOf("if (!set) { facts.innerHTML = ''; return; }"));
  });

  test('owner with a connection: the link, the Body and the last delivery are filled in', () => {
    const els = page();
    R.__set('fonioData', { configured: true, can_manage: true, settings: { receive_url: LINK, last_delivery: null } });
    R.renderFonioResult();
    assert.equal(els['fonio-result-card'].hidden, false);
    assert.equal(els['fonio-result-url'].value, LINK);
    assert.equal(els['fonio-result-body'].textContent, R.__body());
    assert.equal(els['fonio-result-last'].textContent, 'Nothing has arrived from fonio yet.');
  });

  test('hidden for a member, without a connection, and without a link', () => {
    for (const data of [
      { configured: true, can_manage: false, settings: { receive_url: LINK } },
      { configured: false, can_manage: true, settings: { receive_url: LINK } },
      { configured: true, can_manage: true, settings: { receive_url: null } },
      null,
    ]) {
      const els = page();
      els['fonio-result-card'].hidden = false;
      R.__set('fonioData', data);
      R.renderFonioResult();
      assert.equal(els['fonio-result-card'].hidden, true, JSON.stringify(data));
      assert.equal(els['fonio-result-url'].value, '', 'no link written into a hidden card');
    }
  });

  test('the Body is JSON whose names the server reads; the person and agent numbers are found by shape', () => {
    const body = JSON.parse(R.__body());
    const fr = require('../../utils/fonio-result');
    const filled = Object.fromEntries(Object.keys(body).map(k => [k, 'x']));
    Object.assign(filled, { crm_call_id: '7', conversation_link: 'https://app.fonio.ai/c/1', person_number: '+491711234567', agent_number: '+4930123456' });
    assert.deepEqual(fr.readResult(filled, '+4930123456'), { crmCallId: 7, conversationId: 'x', link: 'https://app.fonio.ai/c/1', direction: 'x', inbound: false,
      duration: 'x', summary: 'x', transcript: 'x', numbers: ['+491711234567'], name: 'x', meeting: null, outcome: null, callback: { unreadable: true, said: 'x x' }, leadStatus: null });   // 'x' in callback_date/_time (Part 36) is a wish nobody can read
    assert.deepEqual(Object.keys(body), ['crm_call_id', 'conversation_id', 'conversation_link', 'direction', 'person_number', 'agent_number', 'caller_name', 'call_outcome', 'meeting_booked', 'meeting_date', 'meeting_time', 'meeting_email', 'callback_date', 'callback_time', 'lead_status', 'duration', 'summary', 'transcript']);
    // Part 33: the outcome is read from the same Body; a filled one says how the call ended
    assert.equal(fr.readResult({ ...filled, call_outcome: 'no_answer' }, '+4930123456').outcome, 'no_answer');
    assert.equal(body.call_outcome, '{{call_outcome}}');
    // Part 28: the three meeting names are read too; left as fonio's unfilled placeholders they are no meeting
    assert.deepEqual(fr.readResult({ ...filled, meeting_booked: 'yes', meeting_date: '2026-11-20', meeting_time: '14:00' }, '+4930123456').meeting, { date: '2026-11-20', time: '14:00', email: null, said: '2026-11-20 14:00' });
    assert.equal(fr.readResult(body, '+4930123456').meeting, null);
    for (const lang of ['en', 'de']) for (const k of ['meeting_booked', 'meeting_date', 'meeting_time', 'meeting_email']) assert.ok(dict[lang].fonio_result_body_hint.includes(k), `${lang}: the hint says what ${k} is`);
    for (const k of ['notif_meeting_failed']) { assert.ok(dict.en[k]); assert.ok(dict.de[k]); }
  });

  test('every outcome the server records has its words in both languages; the list here matches the server', () => {
    const recorded = new Set([...server.matchAll(/outcome: '([a-z_]+)'|remember\('([a-z_]+)'\)/g)].map(m => m[1] || m[2]));
    const listed = new Function(sliceConst('public/js/integrations.js', 'FONIO_DELIVERY_OUTCOMES').replace(/^[^[]*/, 'return '))();
    assert.deepEqual([...recorded].sort(), [...listed].sort());
    for (const o of [...listed, 'other']) assert.ok(both(`fonio_delivery_${o}`), o);
    for (const k of ['fonio_result_title', 'fonio_result_hint', 'fonio_result_link_label', 'fonio_result_link_hint', 'fonio_result_body_label',
      'fonio_result_body_name', 'fonio_result_body_hint', 'fonio_result_last_none', 'fonio_result_last', 'fonio_delivery_fields']) assert.ok(both(k), k);
  });

  test('the last delivery: when, what happened, the field names; an unknown outcome is just "received"', () => {
    const at = '2026-11-10T09:05:00.000Z', date = new Date(at).toLocaleString('en-GB');
    assert.equal(R.fonioDeliveryText({ at, outcome: 'noted', call_id: 4, fields: ['summary', 'transcript'] }), `Last delivery ${date}: note written. Fields: summary, transcript`);
    assert.equal(R.fonioDeliveryText({ at, outcome: 'bad_json', fields: [] }), `Last delivery ${date}: the Body was not valid JSON.`);
    assert.equal(R.fonioDeliveryText({ at, outcome: 'something_new' }), `Last delivery ${date}: received.`);
    assert.equal(R.fonioDeliveryText(null), 'Nothing has arrived from fonio yet.');
    assert.equal(R.fonioDeliveryText({}), 'Nothing has arrived from fonio yet.');
  });
});

describe('the variables card (Part 14): a prompt\'s placeholders connected to CRM values', () => {
  const fnNames = ['fonioVarKey', 'fonioFindPlaceholders', 'fonioSuggestSource', 'fonioRowsFromPrompt', 'fonioConvertPrompt', 'fonioVarsBody',
    'fonioVarOptions', 'fonioVarRowHtml', 'renderFonioVars', 'renderFonioVarsOut', 'resetFonioVars'];
  const V = loadFns('public/js/integrations.js', fnNames, {
    state: { fonioData: null, fonioVars: [], fonioVarSources: null, fonioVarsPrompt: '', document: null },
    extra: `${sliceConst('public/js/integrations.js', 'FONIO_VAR_HINTS')}
      ${sliceConst('public/js/integrations.js', 'FONIO_VAR_CALENDAR')}
      const FONIO_PLACEHOLDER = ${js.match(/const FONIO_PLACEHOLDER = (\/.*\/g);/)[1]};
      const t = k => { const v = globalThis.__fonioDict.en[k]; if (v === undefined) throw new Error('no key ' + k); return v; };
      ${sliceFn(read('public/js/core.js'), 'esc', 'core.js')}`,
  });
  const VALUES = require('../../utils/fonio-calls').VALUE_SOURCES;
  test('the calendar\'s free times and today are values a prompt\'s name can be connected to (Part 32): suggested for the usual names, in a group of their own', () => {
    for (const v of ['free_times', 'free_times_json', 'today']) assert.ok(VALUES.includes(v), v);
    const src = { values: VALUES, contact_fields: [], deal_fields: [] };
    for (const [key, want] of [['freie_termine', 'value:free_times'], ['freie_zeiten', 'value:free_times'], ['free_times', 'value:free_times'], ['freie_termine_json', 'value:free_times_json'], ['heute', 'value:today'], ['today', 'value:today'], ['heutiges_datum', 'value:today']]) assert.equal(V.fonioSuggestSource(key, src), want, key);
    const options = V.fonioVarOptions('value:free_times', src);
    assert.match(options, /<optgroup label="Calendar \(Cal\.com or Calendly\)"><option value="value:free_times" selected>Free times, as text<\/option><option value="value:free_times_json">Free times, as a list \(JSON\)<\/option><option value="value:today">Today's date<\/option><\/optgroup>$/);
    assert.doesNotMatch(options.slice(0, options.indexOf('Calendar (')), /value:free_times|value:today/, 'not among the contact\'s values');
    for (const k of ['fonio_var_group_calendar', 'fonio_var_src_free_times', 'fonio_var_src_free_times_json', 'fonio_var_src_today']) { assert.ok(dict.en[k], k); assert.ok(dict.de[k], k); }
  });
  const SRC = { values: VALUES, contact_fields: [{ key: 'eigenkapital', name: 'Eigenkapital' }, { key: 'cf_7', name: 'Warum in Immobilien investieren?' }],
    deal_fields: [{ key: 'budget', name: 'Budget' }] };
  const PROMPT = 'Spreche ich mit {Vorname Nachname}?\nAnfrage vom {Anfragedatum}. Adresse: {Adresse, Teil für Teil}.\nBeim Eigenkapital {Spanne}, {Eigenkapital}. Danke, {Vorname Nachname}. Schon da: {{email}}. Termin {freie Zeit 1}.';

  test('markup: the card starts hidden; find, add and save call their functions; the converted prompt starts hidden', () => {
    assert.match(pane, /<div class="settings-card hidden" id="fonio-vars-card">/);
    assert.match(pane, /<textarea id="fonio-vars-prompt"[^>]*data-i18n-ph="fonio_vars_prompt_ph"><\/textarea>/);
    for (const call of ['fonioVarsFromPrompt()', 'addFonioVar()', 'saveFonioVars(this)']) assert.ok(pane.includes(`onclick="${call}"`), call);
    assert.match(pane, /<div class="intg-section hidden" id="fonio-vars-out-wrap">/);
    assert.match(pane, /<pre class="intg-code fonio-vars-out" id="fonio-vars-out"><\/pre>/);
    assert.match(css, /^\.fonio-var-row \{ display: grid;/m);
  });

  test('fonioVarKey: words as a variable name', () => {
    assert.equal(V.fonioVarKey('Vorname Nachname'), 'vorname_nachname');
    assert.equal(V.fonioVarKey('Adresse, Teil für Teil'), 'adresse_teil_fuer_teil');
    assert.equal(V.fonioVarKey('E-Mail'), 'e_mail');
    assert.equal(V.fonioVarKey('1. Wahl'), 'v_1_wahl');
    assert.equal(V.fonioVarKey('crm_call_id'), 'v_crm_call_id');
    assert.equal(V.fonioVarKey('x'.repeat(80)).length, 60);
    assert.equal(V.fonioVarKey('???'), '');
  });

  test('the names it makes are names the server accepts', () => {
    const { checkVariables } = require('../../utils/fonio-calls');
    for (const words of ['Vorname Nachname', 'Adresse, Teil für Teil', '1. Wahl', 'crm_call_id', 'x'.repeat(80), 'Größe (m²)']) {
      assert.ok(checkVariables([{ name: V.fonioVarKey(words), source: 'value:name' }]).value, words);
    }
  });

  test('fonioFindPlaceholders: single and double braces, each once, in order; JSON-like text across lines is not one', () => {
    assert.deepEqual(V.fonioFindPlaceholders(PROMPT).map(p => p.text),
      ['{Vorname Nachname}', '{Anfragedatum}', '{Adresse, Teil für Teil}', '{Spanne}', '{Eigenkapital}', '{{email}}', '{freie Zeit 1}']);
    assert.deepEqual(V.fonioFindPlaceholders('{{ vorname }} {}  {\n"a": 1\n}'), [{ text: '{{ vorname }}', inner: 'vorname', double: true }]);
    assert.deepEqual(V.fonioFindPlaceholders('{ Name }'), [{ text: '{ Name }', inner: 'Name', double: false }]);
    assert.deepEqual(V.fonioFindPlaceholders(''), []);
  });

  test('fonioSuggestSource: a built-in by its own name or a usual word, a custom field by its name; nothing when the name does not say', () => {
    assert.equal(V.fonioSuggestSource('email', SRC), 'value:email');
    assert.equal(V.fonioSuggestSource('vorname_nachname', SRC), 'value:name');
    assert.equal(V.fonioSuggestSource('anfragedatum', SRC), 'value:request_date');
    assert.equal(V.fonioSuggestSource('e_mail', SRC), 'value:email');
    assert.equal(V.fonioSuggestSource('eigenkapital', SRC), 'contact_field:eigenkapital');
    assert.equal(V.fonioSuggestSource('warum_in_immobilien_investieren', SRC), 'contact_field:cf_7');
    assert.equal(V.fonioSuggestSource('budget', SRC), 'deal_field:budget');
    assert.equal(V.fonioSuggestSource('deal_budget', SRC), 'deal_field:budget');
    for (const k of ['spanne', 'freie_zeit_1', 'adresse_teil_fuer_teil', '']) assert.equal(V.fonioSuggestSource(k, SRC), '', k);
    assert.equal(V.fonioSuggestSource('email', null), '');
    for (const target of Object.values(new Function(sliceConst('public/js/integrations.js', 'FONIO_VAR_HINTS').replace(/^[^{]*/, 'return '))())) assert.ok(VALUES.includes(target), target);
  });

  test('fonioRowsFromPrompt: one row per placeholder, suggestions filled in, saved rows kept and tied to their {{name}}; twice adds nothing', () => {
    const saved = [{ name: 'email', source: 'value:email', from: '' }, { name: 'spanne', source: 'contact_field:eigenkapital', from: '' }];
    const first = V.fonioRowsFromPrompt(PROMPT, saved, SRC);
    assert.equal(first.added, 6);
    assert.deepEqual(first.rows, [
      { name: 'email', source: 'value:email', from: '{{email}}' },
      { name: 'spanne', source: 'contact_field:eigenkapital', from: '' },
      { name: 'vorname_nachname', source: 'value:name', from: '{Vorname Nachname}' },
      { name: 'anfragedatum', source: 'value:request_date', from: '{Anfragedatum}' },
      { name: 'adresse_teil_fuer_teil', source: '', from: '{Adresse, Teil für Teil}' },
      { name: 'spanne_2', source: '', from: '{Spanne}' },
      { name: 'eigenkapital', source: 'contact_field:eigenkapital', from: '{Eigenkapital}' },
      { name: 'freie_zeit_1', source: '', from: '{freie Zeit 1}' },
    ]);
    assert.deepEqual(saved[0], { name: 'email', source: 'value:email', from: '' }, 'the rows passed in are not changed');
    const again = V.fonioRowsFromPrompt(PROMPT, first.rows, SRC);
    assert.equal(again.added, 0);
    assert.deepEqual(again.rows, first.rows);
    // a single-brace placeholder is never tied to a saved row of the same words: it gets its own row
    assert.deepEqual(V.fonioRowsFromPrompt('{ email }', [{ name: 'email', source: 'value:email', from: '' }], SRC).rows.map(r => r.name), ['email', 'email_2']);
  });

  test('fonioConvertPrompt: connected placeholders become {{name}} everywhere; unconnected ones and {{…}} already there stay', () => {
    const rows = V.fonioRowsFromPrompt(PROMPT, [], SRC).rows;
    rows.find(r => r.from === '{Adresse, Teil für Teil}').source = 'value:email';
    rows.find(r => r.from === '{Adresse, Teil für Teil}').name = ' email_adresse ';
    assert.equal(V.fonioConvertPrompt(PROMPT, rows),
      'Spreche ich mit {{vorname_nachname}}?\nAnfrage vom {{anfragedatum}}. Adresse: {{email_adresse}}.\nBeim Eigenkapital {Spanne}, {{eigenkapital}}. Danke, {{vorname_nachname}}. Schon da: {{email}}. Termin {freie Zeit 1}.');
    assert.equal(V.fonioConvertPrompt('{name} and {{name}}', [{ name: 'kunde', source: 'value:name', from: '{name}' }]), '{{kunde}} and {{name}}');
    assert.equal(V.fonioConvertPrompt(PROMPT, []), PROMPT);
  });

  test('fonioVarsBody: only rows with a name and a CRM value, trimmed, without the placeholder', () => {
    assert.deepEqual(V.fonioVarsBody([{ name: ' a ', source: 'value:name', from: '{A}' }, { name: 'b', source: '', from: '{B}' }, { name: '  ', source: 'value:email', from: '' }]),
      [{ name: 'a', source: 'value:name' }]);
  });

  test('every source the server offers has its label in both languages; so do the groups and the card\'s texts', () => {
    for (const v of VALUES) assert.ok(both(`fonio_var_src_${v}`), v);
    for (const k of ['fonio_var_src_none', 'fonio_var_missing', 'fonio_var_group_contact', 'fonio_var_group_deal', 'fonio_var_group_contact_fields',
      'fonio_var_group_deal_fields', 'fonio_vars_found', 'fonio_vars_found_none', 'fonio_vars_none', 'fonio_vars_saved', 'fonio_var_name_label',
      'fonio_var_name_ph', 'fonio_var_source_label', 'fonio_var_remove', 'fonio_err_variables']) assert.ok(both(k), k);
  });

  test('a row: the placeholder, the name, the chosen value selected; a field that is gone says so; nothing typed injects markup', () => {
    const row = V.fonioVarRowHtml({ name: 'spanne', source: 'contact_field:eigenkapital', from: '{Spanne}' }, 2, SRC);
    assert.match(row, /<span class="fonio-var-from">\{Spanne\}<\/span>/);
    assert.match(row, /value="spanne"[^>]*oninput="setFonioVar\(2, 'name', this\.value\)"/);
    assert.match(row, /<option value="contact_field:eigenkapital" selected>Eigenkapital<\/option>/);
    assert.match(row, /<optgroup label="Custom deal fields"><option value="deal_field:budget">Budget<\/option><\/optgroup>/);
    assert.match(row, /<option value="value:first_name">First name<\/option>/);
    assert.equal((row.match(/ selected>/g) || []).length, 1);
    assert.match(V.fonioVarRowHtml({ name: 'x', source: 'deal_field:gone', from: '' }, 0, SRC), /<option value="deal_field:gone" selected>Field no longer exists<\/option>/);
    assert.match(V.fonioVarRowHtml({ name: 'x', source: '', from: '' }, 0, SRC), /<option value="" selected>Not from the CRM<\/option>/);
    const evil = '"><img src=x onerror=alert(1)>';
    const out = V.fonioVarRowHtml({ name: evil, source: evil, from: `{${evil}}` }, 0, { values: VALUES, contact_fields: [{ key: evil, name: evil }], deal_fields: [] });
    assert.doesNotMatch(out, /<img/);
  });

  test('renderFonioVars: shown to an owner with a connection, hidden otherwise; the converted prompt only once a prompt is pasted', () => {
    const el = () => { const e = { hidden: null, innerHTML: '', textContent: '', value: 'old', classList: { toggle(_c, on) { e.hidden = on; } } }; return e; };
    const els = { 'fonio-vars-card': el(), 'fonio-vars-rows': el(), 'fonio-vars-out-wrap': el(), 'fonio-vars-out': el(), 'fonio-vars-prompt': el() };
    V.__set('document', { getElementById: id => els[id] || null });
    V.__set('fonioVarSources', SRC);
    V.__set('fonioData', { configured: true, can_manage: true, settings: { variables: [{ name: 'vorname', source: 'value:first_name' }] } });
    V.resetFonioVars();
    assert.equal(els['fonio-vars-prompt'].value, '');
    V.renderFonioVars();
    assert.equal(els['fonio-vars-card'].hidden, false);
    assert.match(els['fonio-vars-rows'].innerHTML, /value="vorname"/);
    assert.equal(els['fonio-vars-out-wrap'].hidden, true);
    V.__set('fonioVarsPrompt', 'Hallo {{vorname}}');
    V.renderFonioVars();
    assert.deepEqual([els['fonio-vars-out-wrap'].hidden, els['fonio-vars-out'].textContent], [false, 'Hallo {{vorname}}']);
    V.__set('fonioVars', []);
    V.renderFonioVars();
    assert.match(els['fonio-vars-rows'].innerHTML, /No variables yet\./);
    for (const data of [{ configured: true, can_manage: false, settings: {} }, { configured: false, can_manage: true, settings: {} }, null]) {
      V.__set('fonioData', data);
      V.renderFonioVars();
      assert.equal(els['fonio-vars-card'].hidden, true, JSON.stringify(data));
    }
  });

  test('the wiring: loaded with the tab, redrawn by renderFonio, reset only on load and remove, saved as { variables } alone', () => {
    assert.match(sliceFn(js, 'loadFonio', 'integrations.js'), /resetFonioVars\(\);\s*renderFonio\(\);[\s\S]*if \(data\.can_manage\) \{[\s\S]*api\.get\('\/api\/integrations\/fonio\/sources'\)/);
    assert.match(sliceFn(js, 'renderFonio', 'integrations.js'), /renderFonioResult\(\);\s*renderFonioVars\(\);/);
    assert.match(sliceFn(js, 'removeFonio', 'integrations.js'), /resetFonioVars\(\);\s*renderFonio\(\);/);
    assert.doesNotMatch(sliceFn(js, 'saveFonio', 'integrations.js'), /resetFonioVars|variables/);
    assert.match(sliceFn(js, 'saveFonioVars', 'integrations.js'), /api\.put\('\/api\/integrations\/fonio', \{ variables: fonioVarsBody\(fonioVars\) \}\)/);
    assert.match(sliceFn(js, 'setFonioVar', 'integrations.js'), /renderFonioVarsOut\(\);/);
    assert.doesNotMatch(sliceFn(js, 'setFonioVar', 'integrations.js'), /renderFonioVars\(\)/, 'typing does not redraw the row');
  });
});

// ── Part 38: who gets the call — the two lists in the fonio tab ──────────────
// The server part (the columns, the settings route, the scheduling) is in tests/routes/fonio-who.test.js and
// fonio-settings.test.js. Here: each list is "All" (null) or "Only these" (the ids that are switched on); a lead
// webhook says where its leads land and why it is not called although it is on; the form sends the lists only once
// their choices have arrived, and never an id that was deleted since.
describe('who gets the call (Part 38)', () => {
  const W = loadFns('public/js/integrations.js', ['fonioWhoOf', 'fonioWhoChoices', 'fonioWhoHtml', 'fonioWhoBody', 'readFonioForm', 'fonioErrorText'], {
    extra: `${js.match(/^const FONIO_WHO = \{[\s\S]*?^\};$/m)[0]}
      const t = k => { const v = globalThis.__fonioDict.en[k]; if (v === undefined) throw new Error('no key ' + k); return v; };
      const tf = (k, o) => t(k).replace(/\\{(\\w+)\\}/g, (_, n) => o[n]);
      ${sliceFn(read('public/js/core.js'), 'esc', 'core.js')}`,
  });
  const pipelines = [{ id: 1, name: 'Sales' }, { id: 2, name: 'Partners' }];
  const webhooks = [
    { id: 5, name: 'Website form', create_deal: true, pipeline_id: 1 },
    { id: 6, name: 'Newsletter', create_deal: true, pipeline_id: 2 },
    { id: 7, name: 'Contacts only', create_deal: false, pipeline_id: null },
  ];
  const ALL = { only_pipelines: null, only_webhooks: null };

  test('markup: its own section with both lists, after "When fonio calls"; every word from the dictionary', () => {
    const sec = pane.slice(pane.indexOf('<div class="intg-section" id="fonio-who">'), pane.indexOf('data-i18n="fonio_numbers_label"'));
    assert.ok(sec.length > 0 && pane.indexOf('id="fonio-who"') > pane.indexOf('id="fonio-delay"'), 'after the triggers and the delay');
    assert.match(sec, /<h3 data-i18n="fonio_who_label">/);
    assert.match(sec, /<p class="intg-section-hint" data-i18n="fonio_who_hint">/);
    assert.match(sec, /<label id="fonio-who-pipelines-label" data-i18n="fonio_who_pipelines">[^<]*<\/label>\s*<div id="fonio-who-pipelines" class="fonio-who" role="group" aria-labelledby="fonio-who-pipelines-label"><\/div>/);
    assert.match(sec, /<label id="fonio-who-webhooks-label" data-i18n="fonio_who_webhooks">[^<]*<\/label>\s*<div id="fonio-who-webhooks" class="fonio-who" role="group" aria-labelledby="fonio-who-webhooks-label"><\/div>/);
    assert.ok(sec.indexOf('fonio-who-pipelines') < sec.indexOf('fonio-who-webhooks'), 'pipelines first: a webhook\'s note points "above"');
  });

  test('every sentence exists in both languages; the German ones address nobody', () => {
    const keys = ['fonio_who_label', 'fonio_who_hint', 'fonio_who_pipelines', 'fonio_who_webhooks', 'fonio_who_all', 'fonio_who_only', 'fonio_who_all_pipelines',
      'fonio_who_all_webhooks', 'fonio_who_only_hint', 'fonio_who_into', 'fonio_who_pipeline_off', 'fonio_who_no_deal', 'fonio_who_none_pipelines',
      'fonio_who_none_webhooks', 'fonio_err_only_pipelines', 'fonio_err_only_webhooks'];
    for (const k of keys) {
      assert.ok(both(k), k);
      assert.doesNotMatch(dict.de[k], /\b(du|dein|deine|deinen|Sie|Ihre?n?)\b/, `${k} is impersonal`);
      assert.ok(js.includes(`'${k}'`) || pane.includes(`"${k}"`), `${k} is used`);
    }
  });

  test('the saved lists as the form holds them: null stays "all", ids become numbers', () => {
    assert.deepEqual(W.fonioWhoOf({ only_pipelines: null, only_webhooks: ['5', 6] }), { only_pipelines: null, only_webhooks: [5, 6] });
    assert.deepEqual(W.fonioWhoOf({}), ALL, 'a server from before the lists');
    assert.deepEqual(W.fonioWhoOf(undefined), ALL);
  });

  test('"All": the two buttons and one sentence, no boxes', () => {
    const h = W.fonioWhoHtml('only_pipelines', ALL, W.fonioWhoChoices('only_pipelines', ALL, pipelines, webhooks), true);
    assert.match(h, /^<div class="seg"><button type="button" data-who-mode="all" aria-pressed="true">All<\/button><button type="button" data-who-mode="only" aria-pressed="false">Only these<\/button><\/div><p class="help">New deals in every pipeline are called, also in pipelines added later\.<\/p>$/);
    assert.match(W.fonioWhoHtml('only_webhooks', ALL, [], true), /Leads from every lead webhook are called, also from webhooks added later\./);
  });

  test('"Only these": one switch per pipeline, on for the ids in the list', () => {
    const who = { only_pipelines: [1], only_webhooks: null };
    const h = W.fonioWhoHtml('only_pipelines', who, W.fonioWhoChoices('only_pipelines', who, pipelines, webhooks), true);
    assert.match(h, /data-who-mode="only" aria-pressed="true"/);
    assert.match(h, /<label class="switch-row"><input type="checkbox" class="switch" data-who-id="1" checked> <span>Sales<\/span><\/label>/);
    assert.match(h, /<label class="switch-row"><input type="checkbox" class="switch" data-who-id="2"> <span>Partners<\/span><\/label>/);
    assert.match(h, /<p class="help">What is added later is not called until it is switched on here\.<\/p>$/);
  });

  test('a lead webhook says where its leads land; one that makes no deal says nobody is called', () => {
    const c = W.fonioWhoChoices('only_webhooks', ALL, pipelines, webhooks);
    assert.deepEqual(c, [
      { id: 5, name: 'Website form', note: 'Pipeline: Sales', warn: false },
      { id: 6, name: 'Newsletter', note: 'Pipeline: Partners', warn: false },
      { id: 7, name: 'Contacts only', note: 'Creates no deal, so nobody is called.', warn: true },
    ]);
  });

  test('a lead webhook whose pipeline is switched off says so, also while it is switched on itself', () => {
    const who = { only_pipelines: [1], only_webhooks: [5, 6] };
    const c = W.fonioWhoChoices('only_webhooks', who, pipelines, webhooks);
    assert.deepEqual(c[0], { id: 5, name: 'Website form', note: 'Pipeline: Sales', warn: false });
    assert.deepEqual(c[1], { id: 6, name: 'Newsletter', note: 'Not called: the pipeline "Partners" is switched off above.', warn: true });
    const h = W.fonioWhoHtml('only_webhooks', who, c, true);
    assert.match(h, /data-who-id="6" checked> <span>Newsletter <span class="fonio-who-note warn">Not called: the pipeline &quot;Partners&quot; is switched off above\.<\/span><\/span>/);
    assert.match(h, /data-who-id="5" checked> <span>Website form <span class="fonio-who-note">Pipeline: Sales<\/span><\/span>/);
  });

  test('a webhook whose pipeline was deleted counts as making no deal', () => {
    const c = W.fonioWhoChoices('only_webhooks', ALL, [{ id: 1, name: 'Sales' }], webhooks);
    assert.equal(c[1].note, 'Creates no deal, so nobody is called.');
  });

  test('nothing to switch on yet: a sentence instead of an empty list', () => {
    const who = { only_pipelines: [], only_webhooks: [] };
    assert.match(W.fonioWhoHtml('only_webhooks', who, [], true), /<div class="fonio-who-list"><p class="help">No lead webhooks yet\.<\/p><\/div>/);
    assert.match(W.fonioWhoHtml('only_pipelines', who, [], true), /No pipelines yet\./);
  });

  test('a member sees the lists and can change nothing', () => {
    const who = { only_pipelines: [1], only_webhooks: null };
    const h = W.fonioWhoHtml('only_pipelines', who, W.fonioWhoChoices('only_pipelines', who, pipelines, webhooks), false);
    assert.equal((h.match(/ disabled/g) || []).length, 4, 'both buttons and both switches');
    const wire = sliceFn(js, 'renderFonioWho', 'integrations.js');
    assert.match(wire, /if \(b && manage\) setFonioWhoMode\(key, b\.dataset\.whoMode\)/);
    assert.match(wire, /if \(c && manage\) toggleFonioWho\(key, Number\(c\.dataset\.whoId\), c\.checked\)/);
  });

  test('names typed by people cannot inject markup', () => {
    const evil = [{ id: 9, name: '<img src=x onerror=alert(1)>' }];
    const who = { only_pipelines: [9], only_webhooks: [3] };
    assert.doesNotMatch(W.fonioWhoHtml('only_pipelines', who, W.fonioWhoChoices('only_pipelines', who, evil, []), true), /<img/);
    const hooks = [{ id: 3, name: '<b>x</b>', create_deal: true, pipeline_id: 9 }];
    const h = W.fonioWhoHtml('only_webhooks', who, W.fonioWhoChoices('only_webhooks', who, evil, hooks), true);
    assert.doesNotMatch(h, /<img|<b>/);
    assert.match(h, /&lt;b&gt;x&lt;\/b&gt;/);
  });

  test('switching to "Only these" starts with everything on, so the switch of mode alone changes no call', () => {
    const s = sliceFn(js, 'setFonioWhoMode', 'integrations.js');
    assert.match(s, /if \(mode === 'all'\) fonioWho\[key\] = null;/);
    assert.match(s, /else if \(!Array\.isArray\(fonioWho\[key\]\)\) fonioWho\[key\] = fonioWhoChoices\(key, fonioWho, intgData\?\.pipelines, intgWebhooks\)\.map\(c => c\.id\);/);
  });

  test('the lists for the save: null for all, the ids that are on and still exist', () => {
    assert.deepEqual(W.fonioWhoBody(ALL, pipelines, webhooks), ALL);
    assert.deepEqual(W.fonioWhoBody({ only_pipelines: [1, 99], only_webhooks: [6, 5, 42] }, pipelines, webhooks), { only_pipelines: [1], only_webhooks: [6, 5] }, 'ids deleted since are dropped');
    assert.deepEqual(W.fonioWhoBody({ only_pipelines: [], only_webhooks: null }, pipelines, webhooks), { only_pipelines: [], only_webhooks: null }, 'nothing on is sent as it is: the server refuses it with its sentence');
  });

  test('while the choices have not arrived nothing is sent, so the server keeps what is saved', () => {
    assert.equal(W.fonioWhoBody({ only_pipelines: [1], only_webhooks: [5] }, undefined, null), undefined);
    assert.equal(W.fonioWhoBody(ALL, pipelines, null), undefined);
    assert.match(sliceFn(js, 'saveFonio', 'integrations.js'), /who: document\.getElementById\('fonio-who'\) \? fonioWhoBody\(fonioWho, intgData\?\.pipelines, intgData \? intgWebhooks : null\) : undefined,/);
  });

  test('readFonioForm: the lists go into the body only when the form has them', () => {
    const form = { key: '', from: '+4930123456', active: true, onManual: true, onWebhook: true, delay: '5', cc: '+49', prefixes: '', hoursOn: false, days: [], hoursFrom: '09:00', hoursTo: '18:00',
      bookMeetings: true, followOn: false, followNoAnswer: '120', followVoicemail: '1440', followBusy: '120', followAttempts: '1' };
    const without = W.readFonioForm(form);
    assert.ok(!('only_pipelines' in without) && !('only_webhooks' in without));
    const body = W.readFonioForm({ ...form, who: { only_pipelines: [1], only_webhooks: null } });
    assert.deepEqual([body.only_pipelines, body.only_webhooks], [[1], null]);
  });

  test('a refused list has its own sentence', () => {
    assert.equal(W.fonioErrorText({ reason: 'only_pipelines' }), 'Switch on at least one pipeline, or choose "All".');
    assert.equal(W.fonioErrorText({ reason: 'only_webhooks' }), 'Switch on at least one lead webhook, or choose "All".');
  });

  test('the lists follow the server: after loading, after a save, after removing; and the lead webhooks\' own reload renders them again', () => {
    assert.match(sliceFn(js, 'loadFonio', 'integrations.js'), /fonioWho = fonioWhoOf\(data\.settings\);/);
    assert.match(sliceFn(js, 'saveFonio', 'integrations.js'), /fonioWho = fonioWhoOf\(res\.settings\);\s*fonioRules = fonioRulesOf\(res\.settings\);\s*renderFonio\(\);/);
    assert.match(sliceFn(js, 'removeFonio', 'integrations.js'), /fonioWho = fonioWhoOf\(res\.settings\);/);
    assert.match(sliceFn(js, 'renderFonio', 'integrations.js'), /renderFonioWho\(\);\s*renderFonioRules\(\);\s*card\.querySelectorAll\('input'\)\.forEach\(el => \{ el\.disabled = !manage; \}\);/);
    assert.match(sliceFn(js, 'reloadIntgSettings', 'integrations.js'), /renderIntgPlatforms\(\);\s*renderFonioWho\(\);/);
  });

  test('the look: the notes are quiet, a warning has its colour', () => {
    assert.match(css, /^\.fonio-who-list \{ display: flex; flex-direction: column; gap: 8px; margin: 10px 0 2px; \}$/m);
    assert.match(css, /^\.fonio-who-note \{ margin-left: 6px; font-size: var\(--fs-sm\); color: var\(--text-3\); \}$/m);
    assert.match(css, /^\.fonio-who-note\.warn \{ color: var\(--warning-ink, var\(--danger\)\); \}$/m);
  });
});

// ── Part 40: the deal after the call — the table and the texts for fonio ─────
// The server part (the reader, the table's rules, the receiver, the worker) is in tests/routes/fonio-stage.test.js,
// fonio-receive.test.js and fonio-settings.test.js. Here: one table per pipeline with a stage and an urgency per
// result; what is sent is only what still exists; and the texts to copy into fonio name exactly the words the
// server reads.
describe('the deal after the call (Part 40)', () => {
  const fonioStage = require('../../utils/fonio-stage');
  const fr = require('../../utils/fonio-result');
  const EVENTS_SRC = js.match(/^const FONIO_EVENTS = \[[^\]]*\];$/m)[0];
  const load = (names, more = '') => loadFns('public/js/integrations.js', names, {
    extra: `${EVENTS_SRC}
      const t = k => { const v = globalThis.__fonioDict.en[k]; if (v === undefined) throw new Error('no key ' + k); return v; };
      const tf = (k, o) => t(k).replace(/\\{(\\w+)\\}/g, (_, n) => o[n]);
      ${sliceFn(read('public/js/core.js'), 'esc', 'core.js')}
      ${more}`,
  });
  const T = load(['fonioRulesOf', 'fonioRulesStages', 'fonioRulesHtml', 'fonioRulesBody', 'readFonioForm', 'fonioErrorText']);
  const pipelines = [{ id: 1, name: 'Sales' }, { id: 2, name: 'Partners' }];
  const stages = [{ id: 11, name: 'New', pipeline_name: 'Sales' }, { id: 12, name: 'Qualified', pipeline_name: 'Sales' }, { id: 14, name: 'Not reached', pipeline_name: 'Sales' }, { id: 21, name: 'Partner new', pipeline_name: 'Partners' }];
  const RULES = { 1: { interested: { stage_id: 12, urgency: 3 }, not_reached: { stage_id: 14, urgency: null }, wrong_person: { stage_id: null, urgency: 0 } } };

  test('markup: the section in the fonio card, before the buttons; a pipeline to choose and the table\'s place', () => {
    const sec = pane.slice(pane.indexOf('<div class="intg-section" id="fonio-rules">'), pane.indexOf('id="fonio-actions"'));
    assert.ok(sec.length > 0 && pane.indexOf('id="fonio-rules"') > pane.indexOf('id="fonio-callback-on"'), 'after the callback section');
    assert.match(sec, /<h3 data-i18n="fonio_rules_label">/);
    assert.match(sec, /<p class="intg-section-hint" data-i18n="fonio_rules_hint">/);
    assert.match(sec, /<label for="fonio-rules-pipeline" data-i18n="fonio_rules_pipeline">[^<]*<\/label>\s*<select id="fonio-rules-pipeline" class="form-control" onchange="setFonioRulesPipeline\(this\.value\)"><\/select>/);
    // Part 41: the note about a deal moved by hand is folded behind "More" with the section's explanation; the table's place stays
    assert.match(sec, /<div id="fonio-rules-table"><\/div>/);
    assert.match(sec, /<details class="fonio-more">\s*<summary data-i18n="fonio_more">[^<]*<\/summary>\s*<p class="intg-section-hint" data-i18n="fonio_rules_hint">[^<]*<\/p>\s*<p class="help" data-i18n="fonio_rules_note">/);
  });

  test('markup: in the result card, the variable\'s description and the prompt\'s sentence, each to copy', () => {
    const sec = pane.slice(pane.indexOf('data-i18n="fonio_ls_label"') - 200, pane.indexOf('id="fonio-result-last"'));
    assert.ok(pane.indexOf('data-i18n="fonio_ls_label"') > pane.indexOf('id="fonio-cb-prompt"'), 'after the callback texts');
    for (const [id, key, head] of [['fonio-ls-desc', 'fonio_ls_desc', '<code>lead_status</code>'], ['fonio-ls-prompt', 'fonio_ls_prompt', '<span data-i18n="fonio_ls_prompt_label">']]) {
      assert.match(sec, new RegExp(`<div class="intg-json-block">\\s*<div class="intg-json-header">\\s*${head.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]{0,120}?<button class="btn btn-sm intg-copy-btn" onclick="copyIntgJson\\(this\\)" data-i18n="btn_copy">Copy</button>\\s*</div>\\s*<pre class="intg-code fonio-vars-out" id="${id}" data-i18n="${key}">`), id);
    }
    assert.equal(sec.split('class="intg-json-block"').length - 1, 2);
    // Part 41: how to set it up is folded behind its own line under the label
    assert.match(sec, /<h3 data-i18n="fonio_ls_label">[^<]*<\/h3>\s*<details class="fonio-more">\s*<summary data-i18n="fonio_more_how">[^<]*<\/summary>\s*<p class="intg-section-hint" data-i18n="fonio_ls_hint">/);
  });

  test('the events are the server\'s, in its order, and each has its name in both languages', () => {
    const events = new Function(`${EVENTS_SRC} return FONIO_EVENTS;`)();
    assert.deepEqual(events, fonioStage.EVENTS);
    for (const e of events) assert.ok(both('fonio_ev_' + e), e);
  });

  test('every sentence exists in both languages and is used; the German ones address nobody', () => {
    const keys = ['fonio_rules_label', 'fonio_rules_hint', 'fonio_rules_pipeline', 'fonio_rules_col_event', 'fonio_rules_col_stage', 'fonio_rules_col_urgency', 'fonio_rules_keep',
      'fonio_rules_note', 'fonio_rules_none', 'fonio_rules_no_stages', 'fonio_ev_not_reached_hint', 'fonio_err_stage_rules', 'fonio_ls_label', 'fonio_ls_hint', 'fonio_ls_desc',
      'fonio_ls_prompt_label', 'fonio_ls_prompt'];
    for (const k of keys) {
      assert.ok(both(k), k);
      assert.doesNotMatch(dict.de[k], /\b(du|dein|deine|deinen|Sie|Ihre?n?)\b/, `${k} is impersonal`);
      assert.ok(js.includes(`'${k}'`) || pane.includes(`"${k}"`), `${k} is used`);
    }
    for (const lang of ['en', 'de']) {
      assert.ok(dict[lang].fonio_rules_hint.includes(dict[lang].fonio_ls_label) && dict[lang].fonio_rules_hint.includes(dict[lang].fonio_result_title), `${lang}: the table says where the texts for fonio are`);
      assert.ok(dict[lang].fonio_ls_hint.includes(dict[lang].fonio_rules_label), `${lang}: the texts say which table they feed`);
      assert.ok(dict[lang].fonio_err_stage_rules.includes(dict[lang].fonio_rules_label));
    }
  });

  test('the texts to copy name exactly the five words the server reads, in both languages — and the server reads each of them', () => {
    for (const lang of ['en', 'de']) for (const k of ['fonio_ls_desc', 'fonio_ls_prompt']) {
      const named = dict[lang][k].match(/\b[a-z]+_[a-z]+\b|\binterested\b|\bcallback\b/g).filter(w => w !== 'lead_status');
      assert.deepEqual([...new Set(named)], fonioStage.STATUSES, `${lang} ${k}`);
      assert.ok(dict[lang][k].includes('lead_status') || k === 'fonio_ls_desc', `${lang} ${k} names the variable`);
    }
    for (const w of fonioStage.STATUSES) assert.equal(fr.readLeadStatus({ lead_status: w }), w);
    assert.doesNotMatch(dict.en.fonio_ls_desc + dict.de.fonio_ls_desc, /not_reached/, 'not reached is the CRM\'s own: fonio is told to leave the field empty');
    assert.match(dict.en.fonio_ls_desc, /leave empty\.$/); assert.match(dict.de.fonio_ls_desc, /leer lassen\.$/);
  });

  test('the Body carries lead_status, its hint says what it is, and an unfilled one is no result', () => {
    const body = JSON.parse(new Function(`${/const FONIO_RESULT_BODY = JSON\.stringify\(\{[\s\S]*?\}, null, 2\);/.exec(js)[0]} return FONIO_RESULT_BODY;`)());
    assert.equal(body.lead_status, '{{lead_status}}');
    assert.equal(fr.readResult(body, '+4930123456').leadStatus, null);
    assert.equal(fr.readResult({ ...body, lead_status: 'interested' }, '+4930123456').leadStatus, 'interested');
    for (const lang of ['en', 'de']) {
      assert.ok(dict[lang].fonio_result_body_hint.includes('lead_status'), `${lang}: the Body's hint names it`);
      assert.ok(dict[lang].fonio_result_body_hint.includes(dict[lang].fonio_ls_label), `${lang}: and where its description is`);
      assert.ok(dict[lang].fonio_ls_hint.includes('lead_status'));
    }
  });

  test('the saved table as the form holds it: known events, whole numbers, no empty lines', () => {
    assert.deepEqual(T.fonioRulesOf({ stage_rules: RULES }), RULES);
    assert.deepEqual(T.fonioRulesOf({ stage_rules: { 1: { interested: { stage_id: null, urgency: null }, reached: { stage_id: 1 }, callback: { stage_id: '12' } } } }), {});
    assert.deepEqual(T.fonioRulesOf({}), {}); assert.deepEqual(T.fonioRulesOf(undefined), {}); assert.deepEqual(T.fonioRulesOf({ stage_rules: [] }), {});
    const copy = T.fonioRulesOf({ stage_rules: RULES }); copy[1].interested.stage_id = 99;
    assert.equal(RULES[1].interested.stage_id, 12, 'a copy: the form never changes what the server sent');
  });

  test('a pipeline\'s stages are the ones that name it', () => {
    assert.deepEqual(T.fonioRulesStages(1, pipelines, stages).map(s => s.id), [11, 12, 14]);
    assert.deepEqual(T.fonioRulesStages('2', pipelines, stages).map(s => s.id), [21]);
    assert.deepEqual(T.fonioRulesStages(9, pipelines, stages), []);
    assert.deepEqual(T.fonioRulesStages(1, undefined, undefined), []);
  });

  test('the table: six lines, each with a stage and an urgency to choose, "Leave as it is" first', () => {
    const h = T.fonioRulesHtml(1, RULES, T.fonioRulesStages(1, pipelines, stages), true);
    assert.equal((h.match(/<tr><td>/g) || []).length, 6);
    assert.match(h, /^<table class="table compact fonio-rules-table"><thead><tr><th>What came out of the call<\/th><th>Move the deal to<\/th><th>Urgency<\/th><\/tr><\/thead>/);
    assert.match(h, /<tr><td><strong>Interested<\/strong> <code>interested<\/code><\/td><td><select class="form-control" data-rule-event="interested" data-rule-field="stage_id" aria-label="Interested: Move the deal to"><option value="">Leave as it is<\/option><option value="11">New<\/option><option value="12" selected>Qualified<\/option><option value="14">Not reached<\/option><\/select><\/td>/);
    assert.match(h, /data-rule-event="interested" data-rule-field="urgency" aria-label="Interested: Urgency"><option value="">Leave as it is<\/option><option value="0">No urgency<\/option><option value="1">Low<\/option><option value="2">Medium<\/option><option value="3" selected>High<\/option><option value="4">Very urgent<\/option><\/select>/);
  });

  test('a line that is not set shows "Leave as it is" twice; urgency 0 is a choice of its own', () => {
    const h = T.fonioRulesHtml(1, RULES, T.fonioRulesStages(1, pipelines, stages), true);
    assert.match(h, /data-rule-event="callback" data-rule-field="stage_id"[^>]*><option value="" selected>Leave as it is<\/option>/);
    assert.match(h, /data-rule-event="callback" data-rule-field="urgency"[^>]*><option value="" selected>Leave as it is<\/option>/);
    assert.match(h, /data-rule-event="wrong_person" data-rule-field="urgency"[^>]*><option value="">Leave as it is<\/option><option value="0" selected>No urgency<\/option>/);
    assert.match(h, /data-rule-event="wrong_person" data-rule-field="stage_id"[^>]*><option value="" selected>/);
  });

  test('"Not reached" says that the CRM decides it; the five others show the word fonio sends', () => {
    const h = T.fonioRulesHtml(1, RULES, T.fonioRulesStages(1, pipelines, stages), true);
    assert.match(h, /<strong>Not reached after the last try<\/strong> <span class="help">Decided by the CRM: the call was not answered and no further try is planned\.<\/span>/);
    assert.doesNotMatch(h, /<code>not_reached<\/code>/);
    for (const w of fonioStage.STATUSES) assert.ok(h.includes(`<code>${w}</code>`), w);
  });

  test('another pipeline has its own table; one without stages says so', () => {
    const h = T.fonioRulesHtml(2, RULES, T.fonioRulesStages(2, pipelines, stages), true);
    assert.match(h, /data-rule-event="interested" data-rule-field="stage_id"[^>]*><option value="" selected>Leave as it is<\/option><option value="21">Partner new<\/option><\/select>/);
    assert.match(T.fonioRulesHtml(1, RULES, [], true), /<p class="help">This pipeline has no stages yet\.<\/p>$/);
  });

  test('a saved stage that was deleted since shows as "Leave as it is", and is not sent again', () => {
    const left = stages.filter(s => s.id !== 12);
    assert.match(T.fonioRulesHtml(1, RULES, T.fonioRulesStages(1, pipelines, left), true), /data-rule-event="interested" data-rule-field="stage_id"[^>]*><option value="" selected>/);
    assert.deepEqual(T.fonioRulesBody(RULES, pipelines, left)[1].interested, { stage_id: null, urgency: 3 }, 'its urgency is kept');
    assert.deepEqual(T.fonioRulesBody({ 1: { callback: { stage_id: 12, urgency: null } } }, pipelines, left), {}, 'a line with nothing left is dropped');
  });

  test('a member sees the table and can change nothing', () => {
    const h = T.fonioRulesHtml(1, RULES, T.fonioRulesStages(1, pipelines, stages), false);
    assert.equal((h.match(/<select [^>]* disabled>/g) || []).length, 12);
    assert.match(sliceFn(js, 'renderFonioRules', 'integrations.js'), /if \(el && manage\) setFonioRule\(el\.dataset\.ruleEvent, el\.dataset\.ruleField, el\.value\)/);
  });

  test('stage names typed by people cannot inject markup', () => {
    const h = T.fonioRulesHtml(1, {}, [{ id: 11, name: '<img src=x onerror=alert(1)>', pipeline_name: 'Sales' }], true);
    assert.doesNotMatch(h, /<img/); assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;/);
  });

  test('the table for the save: what still exists; undefined while the pipelines and stages have not arrived', () => {
    assert.deepEqual(T.fonioRulesBody(RULES, pipelines, stages), RULES);
    assert.deepEqual(T.fonioRulesBody({ ...RULES, 9: { interested: { stage_id: 1, urgency: 1 } } }, pipelines, stages), RULES, 'a pipeline deleted since is dropped');
    assert.deepEqual(T.fonioRulesBody({ 1: { interested: { stage_id: 21, urgency: null } } }, pipelines, stages), {}, 'a stage of another pipeline is not this pipeline\'s');
    assert.deepEqual(T.fonioRulesBody({}, pipelines, stages), {}, 'an empty table is sent as empty: that clears it');
    assert.equal(T.fonioRulesBody(RULES, undefined, undefined), undefined);
    assert.equal(T.fonioRulesBody(RULES, pipelines, undefined), undefined);
    assert.match(sliceFn(js, 'saveFonio', 'integrations.js'), /rules: document\.getElementById\('fonio-rules'\) \? fonioRulesBody\(fonioRules, intgData\?\.pipelines, intgData\?\.stages\) : undefined,/);
    assert.deepEqual(fonioStage.checkRules(T.fonioRulesBody(RULES, pipelines, stages)).value, RULES, 'and the server takes it as it is');
  });

  test('changing a select: the value is kept for the pipeline on show; "Leave as it is" twice removes the line', () => {
    const S = loadFns('public/js/integrations.js', ['setFonioRule'], {
      state: { fonioRules: {}, fonioRulesPipeline: 1, intgData: { pipelines } },
      extra: `${EVENTS_SRC} const __opt = { textContent: '' }; const document = { querySelector: () => __opt };
        function __rules() { return JSON.parse(JSON.stringify(fonioRules)); } function __label() { return __opt.textContent; }`,
      expose: ['__rules', '__label'],
    });
    S.setFonioRule('interested', 'stage_id', '12');
    assert.deepEqual(S.__rules(), { 1: { interested: { stage_id: 12, urgency: null } } });
    assert.equal(S.__label(), 'Sales (1)', 'the pipeline list counts its lines');
    S.setFonioRule('interested', 'urgency', '0');
    assert.deepEqual(S.__rules(), { 1: { interested: { stage_id: 12, urgency: 0 } } }, '0 is a value');
    S.setFonioRule('not_reached', 'urgency', '1');
    assert.equal(S.__label(), 'Sales (2)');
    S.setFonioRule('interested', 'stage_id', ''); S.setFonioRule('interested', 'urgency', '');
    assert.deepEqual(S.__rules(), { 1: { not_reached: { stage_id: null, urgency: 1 } } });
    S.setFonioRule('not_reached', 'urgency', '');
    assert.deepEqual(S.__rules(), {}, 'a pipeline without lines is dropped');
    assert.equal(S.__label(), 'Sales');
    S.setFonioRule('whatever', 'stage_id', '12'); S.setFonioRule('interested', 'title', 'x');
    assert.deepEqual(S.__rules(), {}, 'only known events and the two fields');
    S.__set('fonioRulesPipeline', 2); S.setFonioRule('callback', 'stage_id', '21');
    assert.deepEqual(S.__rules(), { 2: { callback: { stage_id: 21, urgency: null } } }, 'the other pipeline has its own');
  });

  test('readFonioForm: the table goes into the body only when the form has it; a refused one has its sentence', () => {
    const form = { key: '', from: '+4930123456', active: true, onManual: true, onWebhook: true, delay: '5', cc: '+49', prefixes: '', hoursOn: false, days: [], hoursFrom: '09:00', hoursTo: '18:00',
      bookMeetings: true, followOn: false, followNoAnswer: '120', followVoicemail: '1440', followBusy: '120', followAttempts: '1' };
    assert.ok(!('stage_rules' in T.readFonioForm(form)));
    assert.deepEqual(T.readFonioForm({ ...form, rules: RULES }).stage_rules, RULES);
    assert.deepEqual(T.readFonioForm({ ...form, rules: {} }).stage_rules, {}, 'an empty table is sent: it clears the saved one');
    assert.match(T.fonioErrorText({ reason: 'stage_rules' }), /^The table under "The deal after the call" could not be saved/);
  });

  test('the table follows the server and the pipelines: after loading, saving, removing, and when the lead webhooks\' data arrives', () => {
    assert.match(sliceFn(js, 'loadFonio', 'integrations.js'), /fonioRules = fonioRulesOf\(data\.settings\);/);
    assert.match(sliceFn(js, 'saveFonio', 'integrations.js'), /fonioRules = fonioRulesOf\(res\.settings\);/);
    assert.match(sliceFn(js, 'removeFonio', 'integrations.js'), /fonioRules = fonioRulesOf\(res\.settings\);/);
    assert.match(sliceFn(js, 'reloadIntgSettings', 'integrations.js'), /renderFonioWho\(\);[^\n]*\n\s*renderFonioRules\(\);/);
    const r = sliceFn(js, 'renderFonioRules', 'integrations.js');
    assert.match(r, /fonioRulesPipeline = \(list\.find\(p => fonioRules\[p\.id\]\) \|\| list\[0\] \|\| \{\}\)\.id \?\? null;/, 'it opens on a pipeline that has lines');
    assert.match(r, /sel\.disabled = !list\.length;/);
  });

  test('the look', () => {
    assert.match(css, /^\.fonio-rules-table td \{ vertical-align: middle; \}$/m);
    assert.match(css, /^\.fonio-rules-table select \{ min-width: 150px; \}$/m);
  });
});
