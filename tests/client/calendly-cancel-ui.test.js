// CLIENT tests for cancelling and moving a Calendly meeting from the CRM (CALENDLY_CHANGES Part 5,
// public/js/detail-views.js, calendar.js, objects.js). The real functions run against stand-ins for the page and
// the server; where they are drawn is read from the source. Pinned: a live Calendly meeting gets the two buttons
// wherever a Cal.com one does, its move button says "at Calendly"; cancelling goes to Calendly's own route and
// says Calendly's refusals in the page's language; a meeting several people are booked on is not cancelled — the
// window then offers Calendly's page for the one booking; moving asks the server for Calendly's reschedule page
// and offers it as a link the user clicks; no join button and nothing else new for Calendly. Not a browser.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceConst, loadFns } = require('../helpers/client-fn');

const dv = read('public/js/detail-views.js'), cal = read('public/js/calendar.js'), objects = read('public/js/objects.js'), cly = read('public/js/calendly.js');
const dict = new Function(sliceConst('public/js/core.js', 'TRANSLATIONS').replace(/^[^{]*/, 'return '))();
const line = name => { const m = new RegExp(`^const ${name} = .*$`, 'm').exec(dv); assert.ok(m, name); return m[0]; };

const STUBS = `
  const t = k => k; const tf = (k, v) => k + ':' + Object.values(v).join('/');
  const esc = s => String(s); const icon = n => '<i-' + n + '>';
  const sent = [], toasts = [], modals = [], handlers = []; let reply = null, field = { value: '' }, go = null;
  const api = { get: async u => { sent.push(['get', u]); return reply; }, post: async (u, b) => { sent.push(['post', u, b]); return reply; } };
  const clyErrorText = res => 'cly:' + (res && res.code || 'generic');
  const ui = { toast: m => toasts.push(m), modal: o => { const m = { opts: o, closed: false, close() { this.closed = true; },
    el: { querySelector: s => (s === '#cal-cancel-go' ? go : s === '#cal-cancel-reason' ? field : null) } }; modals.push(m); return m; } };
  const on = (el, type, sel, fn) => handlers.push([sel, fn]);
  ${['dvIsLiveMeeting', 'dvIsLiveCalendly', 'dvIsLiveBooking', 'dvMoveLabel', 'dvMeetingLink'].map(line).join('\n  ')}
  const DV_MEETING_APPS = []; function dvMeetingApp() { return null; }
  function setReply(r) { reply = r; } function setReason(v) { field = { value: v }; }
  function newGo() { const l = {}; go = { disabled: false, textContent: '', addEventListener: (ty, fn) => { l[ty] = fn; }, click: () => l.click() }; return go; }
  function probe() { return { sent, toasts, modals, handlers, go }; }`;
const FNS = ['dvCalendlyPage', 'openCalendlyReschedule', 'cancelCalcomMeeting', 'dvDeleteActivityGuarded', 'dvMeetingButtons', 'dvJoinButton'];
const load = () => loadFns('public/js/detail-views.js', FNS, { extra: STUBS, expose: ['probe', 'setReply', 'setReason', 'newGo', 'dvIsLiveCalendly', 'dvIsLiveBooking', 'dvMoveLabel'] });

const CLY = { id: 40, source: 'calendly', cancelled_at: null, content: 'Erstgespräch: Jana\nhttps://meet.google.com/abc-defg-hij', contact_id: 5 };
const CAL = { id: 41, source: 'calcom', calcom_uid: 'uid-1', cancelled_at: null, content: 'Cal' };
const NOTE = { id: 42, source: 'user', cancelled_at: null, content: 'a note' };

describe('which entry is a live Calendly meeting', () => {
  const F = load();
  test('an entry Calendly\'s booking made that is not cancelled — the server checks the booking itself', () => {
    assert.equal(F.dvIsLiveCalendly(CLY), true);
    for (const a of [{ ...CLY, cancelled_at: '2026-01-01' }, CAL, NOTE, null, undefined, {}]) assert.equal(F.dvIsLiveCalendly(a), false);
  });
  test('either service\'s live meeting gets the buttons; a cancelled one and a note do not', () => {
    assert.deepEqual([CLY, CAL, NOTE, { ...CAL, cancelled_at: 'x' }, { ...CAL, calcom_uid: null }].map(F.dvIsLiveBooking), [true, true, false, false, false]);
  });
  test('the move button says where it leads: "at Calendly" for Calendly\'s, the plain word for Cal.com\'s', () => {
    assert.deepEqual([F.dvMoveLabel(CLY), F.dvMoveLabel(CAL)], ['cly_resched_btn', 'cal_resched_btn']);
    const html = F.dvMeetingButtons(CLY);
    assert.match(html, /data-act="act-resched" data-id="40" aria-label="cly_resched_btn" title="cly_resched_btn"><i-refresh>/);
    assert.match(html, /data-act="act-meeting-cancel" data-id="40" aria-label="cal_cancel_btn"/);
    assert.match(F.dvMeetingButtons(CAL), /aria-label="cal_resched_btn" title="cal_resched_btn"/);
    assert.equal(F.dvMeetingButtons(NOTE), ''); assert.equal(F.dvMeetingButtons({ ...CLY, cancelled_at: 'x' }), '');
  });
  test('no join button for a Calendly meeting (not built): that stays Cal.com\'s', () => {
    assert.equal(F.dvJoinButton(CLY), '');
    assert.match(line('dvIsLiveMeeting'), /a\.source === 'calcom' && a\.calcom_uid && !a\.cancelled_at/, 'Cal.com\'s own test is unchanged');
  });
});

describe('moving a Calendly meeting: Calendly\'s own page', () => {
  test('the server is asked for the booking\'s reschedule page, and it is offered as a link the user clicks', async () => {
    const F = load(); F.setReply({ url: 'https://calendly.com/reschedulings/INV1', activity_id: 40 });
    await F.openCalendlyReschedule(CLY);
    const p = F.probe();
    assert.deepEqual(p.sent, [['get', '/api/integrations/calendly/reschedule-link?activity_id=40']]);
    assert.equal(p.modals.length, 1);
    const o = p.modals[0].opts;
    assert.equal(o.title, 'cly_resched_btn'); assert.equal(o.body, '<p class="sub">cly_resched_msg</p>');
    assert.equal(o.footer, '<button class="btn btn-secondary" data-close>btn_close</button><a class="btn btn-primary" href="https://calendly.com/reschedulings/INV1" target="_blank" rel="noopener" data-cly-go><i-external>cly_open_btn</a>');
    p.handlers.find(h => h[0] === '[data-cly-go]')[1]();
    assert.equal(p.modals[0].closed, true, 'the window closes once the link is taken');
    assert.deepEqual(p.toasts, []);
  });
  test('a refusal is said in the page\'s language and no window opens', async () => {
    for (const reply of [{ error: 'x', code: 'inactive' }, { error: 'x', code: 'no_link' }, null, {}]) {
      const F = load(); F.setReply(reply);
      await F.openCalendlyReschedule(CLY);
      assert.deepEqual([F.probe().modals.length, F.probe().toasts], [0, ['cly:' + (reply && reply.code || 'generic')]]);
    }
  });
  test('only for a live Calendly meeting: nothing is asked for anything else', async () => {
    const F = load(); F.setReply({ url: 'https://calendly.com/x' });
    for (const a of [CAL, NOTE, { ...CLY, cancelled_at: 'x' }, null]) await F.openCalendlyReschedule(a);
    assert.deepEqual(F.probe().sent, []);
  });
  test('the link is only ever an https address', () => {
    const F = load();
    for (const url of ['javascript:alert(1)', 'http://calendly.com/x', '', null, undefined]) F.dvCalendlyPage({ title: 'T', message: 'M', url });
    for (const m of F.probe().modals) assert.equal(m.opts.footer, '<button class="btn btn-secondary" data-close>btn_close</button>');
  });
  test('every "move" click reaches it: the booking dialog hands a Calendly meeting over before anything else', () => {
    assert.match(dv, /async function openCalcomBooking\(\{ dealId = null, contact, onBooked, reschedule = null \} = \{\}\) \{\n  if \(dvIsLiveCalendly\(reschedule\)\) return openCalendlyReschedule\(reschedule\);[^\n]*\n  const status = await dvCalcomStatus\(\);/);
  });
});

describe('cancelling a Calendly meeting', () => {
  const open = async (activity, reply, reason = '') => {
    const F = load(); F.setReply(reply); F.setReason(reason); const go = F.newGo();
    const done = [];
    await F.cancelCalcomMeeting(activity, 'Jana Weber', async res => done.push(res));
    return { F, go, done, p: F.probe() };
  };
  test('the question says Calendly; the yes goes to Calendly\'s route with the reason; then the view reloads', async () => {
    const { go, done, p } = await open(CLY, { success: true, gone: false }, 'krank');
    assert.equal(p.modals[0].opts.title, 'cal_cancel_q');
    assert.match(p.modals[0].opts.body, /<p class="sub">cly_cancel_msg:Jana Weber<\/p>/);
    await go.click();
    assert.deepEqual(p.sent, [['post', '/api/integrations/calendly/cancel', { activity_id: 40, reason: 'krank' }]]);
    assert.equal(p.modals[0].closed, true);
    assert.deepEqual(p.toasts, ['cal_cancel_done']);
    assert.deepEqual(done, [{ success: true, gone: false }]);
  });
  test('a Cal.com meeting still goes to Cal.com\'s route with Cal.com\'s words, and its refusal is said as before', async () => {
    const ok = await open(CAL, { success: true });
    assert.match(ok.p.modals[0].opts.body, /cal_cancel_msg:Jana Weber/);
    await ok.go.click();
    assert.deepEqual(ok.p.sent, [['post', '/api/integrations/calcom/cancel', { activity_id: 41, reason: '' }]]);
    const no = await open(CAL, { error: 'Cal.com did not accept the cancellation: x' });
    await no.go.click();
    assert.deepEqual(no.p.toasts, ['Cal.com did not accept the cancellation: x']);
    assert.deepEqual([no.go.disabled, no.go.textContent, no.p.modals[0].closed, no.done], [false, 'cal_cancel_btn', false, []]);
  });
  test('Calendly\'s refusal: the button comes back, the sentence is the page\'s own, nothing reloads', async () => {
    for (const code of ['past', 'cancel_refused', 'not_found', 'unreachable']) {
      const { go, done, p } = await open(CLY, { error: 'x', code });
      await go.click();
      assert.deepEqual([p.toasts, go.disabled, go.textContent, p.modals[0].closed, done], [['cly:' + code], false, 'cal_cancel_btn', false, []], code);
    }
    const none = await open(CLY, null);
    await none.go.click();
    assert.deepEqual(none.p.toasts, ['cly:generic']);
  });
  test('several people on the meeting: nothing was cancelled; a second window explains and offers Calendly\'s page for this one booking', async () => {
    const { go, done, p } = await open(CLY, { error: 'x', code: 'group', invitees: 3, cancel_url: 'https://calendly.com/cancellations/INV1' });
    await go.click();
    assert.equal(p.modals[0].closed, true);
    assert.equal(p.modals.length, 2);
    assert.equal(p.modals[1].opts.body, '<p class="sub">cly_group_msg</p>');
    assert.match(p.modals[1].opts.footer, /href="https:\/\/calendly\.com\/cancellations\/INV1" target="_blank" rel="noopener" data-cly-go><i-external>cly_open_btn<\/a>$/);
    assert.deepEqual([p.toasts, done], [[], []], 'not reported as cancelled, and the view is not reloaded');
    // Calendly named no page: the explanation alone
    const bare = await open(CLY, { error: 'x', code: 'group', cancel_url: null });
    await bare.go.click();
    assert.equal(bare.p.modals[1].opts.footer, '<button class="btn btn-secondary" data-close>btn_close</button>');
  });
  test('deleting a live Calendly entry warns that the booking stays at Calendly, with the same two ways out', async () => {
    const F = load(); let plain = 0;
    await F.dvDeleteActivityGuarded(CLY, 'Jana', { plain: () => { plain++; }, deleteOnly: () => {}, afterCancel: () => {} });
    assert.equal(F.probe().modals[0].opts.body, '<p class="sub">cly_del_msg</p>');
    assert.match(F.probe().modals[0].opts.footer, /data-del-only>cal_del_only<\/button><button class="btn btn-danger" data-cancel-meeting>cal_cancel_btn<\/button>/);
    await F.dvDeleteActivityGuarded(CAL, 'Jana', { plain: () => { plain++; }, deleteOnly: () => {}, afterCancel: () => {} });
    assert.equal(F.probe().modals[1].opts.body, '<p class="sub">cal_del_msg</p>');
    await F.dvDeleteActivityGuarded(NOTE, 'Jana', { plain: () => { plain++; }, deleteOnly: () => {}, afterCancel: () => {} });
    await F.dvDeleteActivityGuarded({ ...CLY, cancelled_at: 'x' }, 'Jana', { plain: () => { plain++; }, deleteOnly: () => {}, afterCancel: () => {} });
    assert.deepEqual([plain, F.probe().modals.length], [2, 2], 'a note and a cancelled meeting delete as before');
  });
});

describe('where the buttons are drawn, and the words', () => {
  test('both timelines, the Activities page\'s row menu and the calendar\'s window use the either-service test', () => {
    assert.equal((dv.match(/<span class="dd-tl-actions">\$\{dvMeetingButtons\(a\)\}/g) || []).length, 2);
    assert.match(objects, /if \(dvIsLiveBooking\(a\)\) \{[^\n]*\n\s*items\.push\(\{ label: dvMoveLabel\(a\), icon: 'refresh', onSelect: \(\) => openCalcomBooking\(\{ reschedule: a,/);
    assert.match(objects, /items\.push\(\{ label: t\('cal_cancel_btn'\), icon: 'x', danger: true, onSelect: \(\) => cancelCalcomMeeting\(a, a\.contact_name, \(\) => loadActivities\(\)\) \}\);/);
    assert.match(cal, /\$\{dvIsLiveBooking\(e\) \? `<button class="btn btn-secondary" data-cal-resched>\$\{icon\('refresh'\)\}\$\{esc\(dvMoveLabel\(e\)\)\}<\/button><button class="btn btn-danger-ghost" data-cal-cancel>/);
    assert.match(cal, /if \(dvIsLiveBooking\(e\)\) \{\s*const entry = \{ id: e\.id, source: e\.source,[^\n]*cancelled_at: e\.cancelled_at,/, 'the calendar hands the window the entry\'s source and cancellation');
    for (const src of [objects, cal]) assert.doesNotMatch(src, /dvIsLiveMeeting\(/, 'no screen still asks for Cal.com alone');
  });
  test('the views get what the test reads: every list of entries carries source and cancelled_at', () => {
    for (const route of ['routes/activities.js', 'routes/contacts.js']) assert.match(read(route), /a\.completed, a\.source, a\.cancelled_at,/, route);
    assert.equal((read('routes/calendar.js').match(/a\.cancelled_at AS cancelled_at, a\.source AS source,/g) || []).length, 2);
  });
  test('Calendly\'s log on the card names a cancellation made from the CRM', () => {
    assert.match(cly, /CANCELLED_FROM_CRM: 'cal_log_CANCELLED_FROM_CRM'/);
  });
  test('every new word is in English and in German, the German without du / Sie', () => {
    const keys = ['cly_cancel_msg', 'cly_del_msg', 'cly_resched_btn', 'cly_open_btn', 'cly_resched_msg', 'cly_group_msg', 'cly_err_meeting', 'cly_err_cancelled', 'cly_err_past', 'cly_err_cancel_refused', 'cly_err_inactive', 'cly_err_no_link'];
    for (const k of keys) {
      assert.ok(dict.en[k] && dict.de[k], k);
      assert.notEqual(dict.en[k], dict.de[k], k);
      assert.doesNotMatch(dict.de[k], /\b(du|dir|dich|dein\w*|Sie|Ihnen|Ihr\w*)\b/, k);
    }
    assert.equal(dict.en.cly_resched_btn, 'Reschedule at Calendly'); assert.equal(dict.de.cly_resched_btn, 'Bei Calendly verschieben');
    assert.match(dict.en.cly_cancel_msg, /\{name\}/); assert.match(dict.de.cly_cancel_msg, /\{name\}/);
    assert.match(dict.en.cly_err_cancel_refused, /\{detail\}/); assert.match(dict.de.cly_err_cancel_refused, /\{detail\}/);
    assert.match(dict.de.cly_del_msg, /Termin/); assert.match(dict.de.cly_cancel_msg, /abgesagt/);
  });
});
