/* ═══════════════════════════════════════════════════════════════════════════
   DETAIL VIEWS — the reference's pop windows and side panels
   (reference/pro/src/screens/deal-detail.js, contacts.js detail + form,
   tasks.js drawer + form), rendered through the ui.modal / ui.drawer
   primitives from core.js and backed by the app's own API.

   Loaded last, so the openers below replace the older modal-based ones:
     openDealModal(id)          → openDealDetail(id)   | openDealForm()
     openDealModalForContact(c) → openDealForm({ contactId })
     openDetail(id)             → openContactDetail(id) (side panel or modal)
     openTaskModal(id, ctx)     → openTaskDrawer(id)   | openTaskForm(ctx)
     openTaskModalForContact(c), addTaskFromDeal(), openLinkedTaskObject()
   ═══════════════════════════════════════════════════════════════════════════ */
/* THE BIGGEST CLIENT FILE, and the last one loaded, because it uses helpers
   from every other file. It builds the record views at runtime instead of
   reading them from index.html: a deal form, a deal detail drawer, a contact
   detail panel, a task form and a task drawer.

   THE PUBLIC ENTRY POINTS (what other files call — keep these stable):
     openDealModal(id) / openDealForm({pipelineId, stageId, contactId})
     openDealDetail(id)            the deal drawer with timeline + linked records
     openDealModalForContact(id)
     openContactDetail(id)         the contact panel
     openDetail(id)                alias used by the Contacts table
     openTaskModal(id, ctx) / openTaskForm(...)
     openTaskDrawer(id)
     addTaskFromDeal(dealId), openLinkedTaskObject(kind, id)

   HOW A VIEW IS BUILT  each opener keeps a local state object `S` (the record,
   its activities, which inline editor is open) and a render() that rebuilds the
   drawer's innerHTML from S. Interactions are delegated through a map of
   data-attribute handlers rather than inline onclick, so re-rendering never
   loses listeners. dvInlineEdit() is the shared "click a field, edit in place,
   PUT the record" helper.

   FUNCTION MAP
     helpers      dvDigits, dvActText, dvActHtml, dvDue, dvAutoGrow, dvNoteSaver, dvEmpty,
                  dvInlineEdit, dvTypeOf, dvPlural, dvLower, dvNotSet, dvSupplierWord,
                  dvObjectWord, dvTaskStatuses, dvDoneKey, dvFirstKey,
                  dvAgoHours, dvWhen, dvIso, dvOpt, dvListOpts
     data         dvAllTasks, dvContacts, dvTaskLists, dvRefreshDeals,
                  dvRefreshTasks, dvRefreshContacts
     leaving      dvGuards, dvConfirmUnsaved, dvUsesPanel, dvPanelGuard, dvLeavePanel,
                  dvCloseSidePanel, dvPanelClosed, dvBeforeUnload   (unsaved note text)
     deals        openDealForm, openDealDetail, openDealModal,
                  openDealModalForContact
                  the deal window's Contact box: dvContactFolded, dvContactFoldKeep,
                  dvContactValueHtml, dvContactAllHtml, dvContactEdit, dvContactSave
     contacts     openContactDetail, openDetail
     tasks        openTaskForm, openTaskDrawer, openTaskModal,
                  openTaskModalForContact, addTaskFromDeal,
                  openLinkedTaskObject

   CAUTION: dvActHtml() renders an activity's stored content as RAW HTML when it looks
     like HTML. Nothing sanitises it on the way in or out — see §8 of
     readmedev.md before extending activity rendering. */

/* ---------- shared helpers ---------- */
// label / verb / ph are dictionary KEYS (act_*, act_verb_*, act_ph_*): resolve with t() where they are shown.
const DV_ACT_TYPES = [
  { id: 'note', label: 'act_note', icon: 'note', verb: 'act_verb_note', ph: 'act_ph_note' },
  { id: 'call', label: 'act_call', icon: 'phone', verb: 'act_verb_call', ph: 'act_ph_call' },
  { id: 'email', label: 'act_email', icon: 'mail', verb: 'act_verb_email', ph: 'act_ph_email' },
  { id: 'whatsapp', label: 'act_whatsapp', icon: 'message-circle', verb: 'act_verb_whatsapp', ph: 'act_ph_whatsapp' },
  { id: 'meeting', label: 'act_meeting', icon: 'calendar', verb: 'act_verb_meeting', ph: 'act_ph_meeting' },   // a Cal.com booking, or a meeting logged by hand
];
// What the HubSpot sync writes (HUBSPOT_CHANGES Part 7) is stored as a note with source 'hubspot' and the text
// "HubSpot · <account>: …". Where activities are listed it is a type of its own, "HubSpot" — shown and filtered, never
// one to log by hand (not in DV_ACT_TYPES, whose buttons log). The row itself stays a note: the Engine, the workflows
// and the server read it as one.
const DV_HUBSPOT_TYPE = { id: 'hubspot', label: 'act_hubspot', icon: 'refresh' };
const DV_SHOWN_TYPES = [...DV_ACT_TYPES, DV_HUBSPOT_TYPE];
function dvKindOf(a) { return a && a.source === 'hubspot' ? 'hubspot' : a ? a.type : undefined; }
const dvTypeOf = id => DV_SHOWN_TYPES.find(x => x.id === id) || DV_ACT_TYPES[0];
// The types a filter offers: every one that can be logged, and "HubSpot" only while a listed entry is one (or it is the
// filter chosen), so a workspace without HubSpot never sees it.
function dvFilterTypes(list, chosen) { return chosen === 'hubspot' || (list || []).some(a => dvKindOf(a) === 'hubspot') ? DV_SHOWN_TYPES : DV_ACT_TYPES; }
// A HubSpot entry's account, and its text without "HubSpot · <account>: " (in the stored, escaped shape). An entry whose
// text does not begin so (edited by hand, say) keeps it whole and names no account.
function dvHubspotParts(a) {
  const content = a ? a.content : '';
  if (dvKindOf(a) !== 'hubspot') return { account: '', content };
  const m = /^HubSpot · ([^<]{1,400}?): /.exec(String(content || ''));
  return m ? { account: dvActText(m[1]), content: String(content).slice(m[0].length) } : { account: '', content };
}
// The account's tag beside a HubSpot entry's type; '' for every other entry.
function dvHubspotTagHtml(a, style = '') {
  const { account } = dvHubspotParts(a);
  return account ? `<span class="badge badge-outline" title="${esc(t('act_hubspot_account'))}"${style ? ` style="${style}"` : ''}>${esc(account)}</span>` : '';
}
// An entry's text in a list: a preview (dvActPreviewHtml), a HubSpot entry's without its account prefix.
function dvListPreviewHtml(a) { return dvActPreviewHtml(dvHubspotParts(a).content); }
const dvPlural = (n, oneKey, manyKey) => n === 1 ? t(oneKey) : tf(manyKey, { n });   // dictionary keys: the singular carries its "1", the plural a {n}
const dvLower = w => currentLang === 'de' ? w : w.toLowerCase();   // a noun inside an English sentence is lower case; German keeps the capital
const dvNotSet = () => `<span class="muted">${esc(t('not_set'))}</span>`;
function dvDigits(s) { return String(s || '').replace(/[^\d+]/g, ''); }
const dvSupplierWord = () => currentWorkspace?.supplier_name ? currentWorkspace.supplier_name.replace(/s$/i, '') : t('dv_supplier_one');
const dvObjectWord = n => { const w = currentWorkspace?.object_name; if (!w) return t(n === 1 ? 'dv_object_one' : 'dv_objects_many'); return n === 1 ? w.replace(/s$/i, '') : w; };
const dvTaskStatuses = () => (Array.isArray(currentWorkspace?.task_statuses) && currentWorkspace.task_statuses.length) ? currentWorkspace.task_statuses : (typeof DEFAULT_TASK_STATUSES !== 'undefined' ? DEFAULT_TASK_STATUSES : []);
const dvDoneKey = () => dvTaskStatuses().at(-1)?.key || 'done';
const dvFirstKey = () => dvTaskStatuses()[0]?.key || 'todo';
const DV_PRIO = { urgent: ['prio_urgent', 'danger'], high: ['prio_high', 'warning'], medium: ['prio_medium', 'info'], low: ['prio_low', ''] };   // [dictionary key, badge tone]
// Timeline text: legacy entries are rich HTML, new ones are escaped text with line breaks.
// A stored note → safe HTML for display. Notes arrive in two shapes — escaped text with <br>
// (the timeline editors and, now, the modal) and raw text (older modal rows) — and the server
// stores whatever it was sent. So: reduce to plain text FIRST (dvActText: <br>/</p> → newline,
// tags stripped, entities decoded), THEN escape, THEN newline → <br>. Every legitimate note
// looks exactly as before, and no stored markup can ever reach the DOM — the old version trusted
// any string that contained a tag, which a raw "<img onerror=…>" would have satisfied.
// Activity text as HTML: escaped, every link clickable (a new tab), line breaks kept.
function dvActHtml(s) { return dvLinkify(esc(dvActText(s))).replace(/\n/g, '<br>'); }
// A long note (NOTETAKER_AI_CHANGES Part 9: a meeting's transcript, say) is a preview where notes are listed (the deal
// and contact timelines, the Activities page): its first 20 lines, then "…", and under it a button that opens the whole
// note in a window. Long is more than 20 lines, or more than 4,000 characters, so a long text with few line breaks is
// caught too (cut there, then "…"). A short note is shown whole, exactly as dvActHtml shows it.
const DV_NOTE_PREVIEW_LINES = 20, DV_NOTE_PREVIEW_CHARS = 4000;
function dvNotePreview(s) {
  const text = dvActText(s), lines = text.split('\n');
  if (lines.length <= DV_NOTE_PREVIEW_LINES && text.length <= DV_NOTE_PREVIEW_CHARS) return { long: false, text };
  const head = lines.slice(0, DV_NOTE_PREVIEW_LINES).join('\n');
  return { long: true, text: head.length > DV_NOTE_PREVIEW_CHARS ? head.slice(0, DV_NOTE_PREVIEW_CHARS).trimEnd() + ' …' : head.trimEnd() + '\n…' };
}
function dvActPreviewHtml(s) { return dvLinkify(esc(dvNotePreview(s).text)).replace(/\n/g, '<br>'); }
// The button under a long note's preview, outside the note itself, so a click on it never opens the note's editor; ''
// for a short note. The timelines catch [data-note-full] themselves; the Activities page names its own opener.
function dvNoteMoreHtml(a, opener = '') {
  if (!dvNotePreview(a.content).long) return '';
  const id = Number(a.id), call = /^\w+$/.test(opener) ? ` onclick="${opener}(${id})"` : '';
  return `<div class="note-more"><button type="button" class="btn btn-ghost btn-sm" data-note-full="${id}"${call}>${icon('file-text')}${esc(t('note_show_all'))}</button></div>`;
}
// The whole note in a window: its kind and when it was written as the title, the note scrolling inside.
function dvOpenNote(a) {
  if (!a) return;
  ui.modal({ title: `${t(dvTypeOf(dvKindOf(a)).label)} · ${dvWhen(a.created_at)}`, size: 'lg', body: `<div class="note-full">${dvActHtml(a.content)}</div>`,
    footer: `<button class="btn btn-secondary" data-close>${esc(t('btn_close'))}</button>` });
}
// Every http(s) address in ALREADY ESCAPED text becomes a link; closing punctuation stays outside it.
function dvLinkify(escaped) { return String(escaped || '').replace(/https?:\/\/[^\s<]*[^\s<.,;:!?)"']/g, m => `<a href="${m}" target="_blank" rel="noopener">${m}</a>`); }
function dvActText(s) {
  const t = String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
  return t.replace(/\n{3,}/g, '\n\n').trim();
}
const dvAgoHours = ts => { if (!ts) return ''; const h = Math.round((Date.now() - new Date(ts).getTime()) / 36e5); return h < 1 ? t('ago_now') : h < 24 ? tf('ago_h', { n: h }) : agoDays(ts); };
const dvWhen = ts => ts ? new Date(ts).toLocaleString(currentLang === 'de' ? 'de-DE' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '';
// What a freshly ticked "Set a due date" starts with: today on the VIEWER's clock, three
// hours from now, rounded UP to the next quarter hour (14:07 → 17:15). Crossing midnight rolls
// the date — Date arithmetic does that. `now` is a parameter so tests can pin it.
function dvDefaultDue(now = nowInTimezone(currentTimezone())) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 3, Math.ceil(now.getMinutes() / 15) * 15, 0, 0);
  const p = n => String(n).padStart(2, '0');
  return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` };
}
// A due date phrased against the VIEWER's today, after converting the stored wall-clock
// (typed in `tz`, or the default zone for a row with none) to the viewer's zone. Days are
// built from parts: new Date('YYYY-MM-DD') is UTC midnight and lands a day early west of
// UTC. `now` is a parameter so tests can pin the viewer's clock.
function dvDue(d, due_time, tz, now = nowInTimezone(currentTimezone())) {
  if (!d) return t('tk_due_none');
  const shown = toViewerClock(String(d).slice(0, 10), String(due_time || '').slice(0, 5) || null, tz);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(shown.date); if (!m) return t('tk_due_none');
  const day = new Date(+m[1], +m[2] - 1, +m[3]).getTime(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const off = Math.round((day - today) / 864e5), n = Math.abs(off), time = shown.time;
  if (off < 0) return off === -1 ? t('dv_overdue_one') : tf('dv_overdue_n', { n });
  if (off === 0) return time ? tf('dv_due_today_at', { time }) : t('dv_due_today');
  if (off === 1) return time ? tf('dv_due_tomorrow_at', { time }) : t('dv_due_tomorrow');
  return time ? tf('dv_due_in_days_at', { n, time }) : tf('dv_due_in_days', { n }); }
const dvIso = d => d ? String(d).slice(0, 10) : '';
// An edited note shows all of itself: the field takes the content's height rather than
// scrolling inside a fixed box. Reset to auto first so it shrinks again when text is deleted.
function dvAutoGrow(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 'px';
}
// A note saves itself while it is edited (NOTE_EDITOR_CHANGES Part 1). DV_AUTOSAVE_MS after the last key the text goes
// to the server, one request at a time; what is typed while a request is out goes with the next one. These saves carry
// `autosave`, so nobody mentioned in the note is told at every pause (routes/activities.js). done() ends the edit: it
// sends what is still open and, when the note changed, one save without the flag, which does tell them. back() puts
// the note back to the text it had when the editor opened (Esc, Cancel). stop() ends everything without a request.
// dirty: the field holds something the server does not (still waiting, a failed save, an empty note).
// The id is fixed when the editor opens and never read from shared state again (the "null" id of 2026-10-20).
// onState hears '' (nothing to say), 'saving', 'saved', 'failed' or 'empty'; an empty note is never sent.
const DV_AUTOSAVE_MS = 1500;
function dvNoteSaver(id, text, onState) {
  const orig = String(text || '').trim();
  let cur = orig, saved = orig, sent = false, timer = null, over = false, said = '', queue = Promise.resolve();
  const say = s => { if (over || s === said) return; said = s; onState(s); };
  const dirty = () => cur.trim() !== saved;
  const halt = () => { clearTimeout(timer); timer = null; };
  const next = step => (queue = queue.then(step, step));   // one request at a time: each step waits for the one before
  // silent: no loading bar over the field while somebody types, and a lost connection comes back as { error }
  // last: the browser tab is going — keepalive lets the request finish after the page is gone
  const put = async (v, quiet, last) => {
    const res = await apiFetchSilent(`/api/activities/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, ...(last ? { keepalive: true } : {}),
      body: JSON.stringify({ content: esc(v).replace(/\n/g, '<br>'), ...(quiet ? { autosave: true } : {}) }) }) || {};
    if (!res.error) { saved = v; sent = true; }
    return res;
  };
  function auto(last) {
    timer = null;
    return next(async () => {
      if (over) return;
      const v = cur.trim();
      if (v === saved) return say(sent ? 'saved' : '');
      if (!v) return say('empty');
      say('saving');
      const res = await put(v, true, last);
      say(res.error ? 'failed' : !dirty() ? 'saved' : cur.trim() ? 'saving' : 'empty');
    });
  }
  return {
    get dirty() { return !over && dirty(); },
    input(value) {
      if (over) return;
      cur = String(value ?? ''); halt();
      if (!dirty()) return say(sent ? 'saved' : '');
      say(cur.trim() ? 'saving' : 'empty');
      timer = setTimeout(() => auto(), DV_AUTOSAVE_MS);
    },
    // The browser tab is closing or reloading (Part 2): what is still waiting goes out now instead of after the wait.
    flush() { if (over || !dirty() || !cur.trim()) return; halt(); auto(true); },
    // Save, Ctrl+Enter: { empty: true } | { error } | { ok: true, sent, changed } — sent: the server heard from this
    // editor, so the list is out of date; changed: the note ends with another text than it began with.
    done() {
      halt();
      return next(async () => {
        if (over) return { ok: true, sent };   // already ended: a second call sends nothing
        const v = cur.trim();
        if (!v) { say('empty'); return { empty: true }; }
        if (v !== saved || v !== orig) {
          say('saving');
          const res = await put(v, v === orig);   // back at the text it began with: nobody to tell
          if (res.error) { say('failed'); return { error: res.error }; }
        }
        over = true;
        return { ok: true, sent, changed: v !== orig };
      });
    },
    // Esc, Cancel: { error } | { ok: true, sent }
    back() {
      halt();
      return next(async () => {
        if (over) return { ok: true, sent };
        if (saved !== orig) { const res = await put(orig, true); if (res.error) return { error: res.error }; }
        over = true;
        return { ok: true, sent };
      });
    },
    stop() { over = true; halt(); },
  };
}
// What the editor says about its auto-save, next to its buttons: nothing until something was typed.
const DV_SAVE_STATES = { saving: 'note_saving', saved: 'note_saved', failed: 'note_not_saved', empty: 'note_empty' };
const dvSaveStateText = state => (DV_SAVE_STATES[state] ? t(DV_SAVE_STATES[state]) : '');
function dvSaveStateHtml(id, state) { return `<span class="note-state" id="${id}" role="status" aria-live="polite" data-state="${esc(DV_SAVE_STATES[state] ? state : '')}">${esc(dvSaveStateText(state))}</span>`; }
function dvSaveStateShow(el, state) { if (!el) return; el.dataset.state = DV_SAVE_STATES[state] ? state : ''; el.textContent = dvSaveStateText(state); }
// Leaving with unsaved note text (NOTE_EDITOR_CHANGES Part 2). The deal window and the contact view each keep a guard
// here while they are open:
//   leave()  saves the open note, then asks only about what cannot be saved — a save that fails, an empty note, a new
//            note typed but not logged. true: go ahead. false: the person stays.
//   dirty()  something is unsaved right now
//   flush()  what is waiting goes out at once
// Asked before a window or the side panel is closed by hand, before another deal or contact takes its place, and before
// a jump from one record to another. close() and closeSidePanel() themselves never ask: they are also called after a
// delete, where there is nothing left to ask about.
const dvGuards = new Set();
function dvConfirmUnsaved() { return ui.confirm({ title: t('note_unsaved_title'), message: t('note_unsaved_msg'), confirmLabel: t('note_unsaved_leave'), cancelLabel: t('note_unsaved_stay'), danger: true }); }
// The contact view opens in the side panel on Contacts / Suppliers, in a pop window everywhere else (or when asked to).
function dvUsesPanel(opts = {}) {
  const page = document.querySelector('.sb-link[aria-current="page"]')?.dataset.page;
  return !opts.modal && (page === 'contacts' || page === 'suppliers') && !!document.getElementById('contact-side-panel');
}
// The view in the side panel, if one is open there. The panel is one element reused per contact, so the view in it is
// asked before the panel is closed or given to another contact.
function dvPanelGuard() { return document.getElementById('side-panel-body')?._ctGuard || null; }
async function dvLeavePanel() { const g = dvPanelGuard(); return !g || g.leave(); }
async function dvCloseSidePanel() { if (await dvLeavePanel()) closeSidePanel(); }   // the panel's X (index.html)
function dvPanelClosed() { const end = document.getElementById('side-panel-body')?._ctEnd; if (end) end(); }   // called by closeSidePanel() (modals.js)
// Closing or reloading the browser tab. Nothing can be awaited here: what is waiting is sent at once, and while
// something is unsaved the browser asks in its own words — a page cannot set or translate that sentence.
function dvBeforeUnload(e) {
  if (![...dvGuards].some(g => g.dirty())) return;
  dvGuards.forEach(g => g.flush());
  e.preventDefault(); e.returnValue = '';
}
window.addEventListener('beforeunload', dvBeforeUnload);
// Two more places hold a new note before it is logged (NOTE_EDITOR_CHANGES Part 3): the "Log activity" window of the
// Calendar (modals.js; it asks by itself before it is closed by hand) and the box on the Activities page, whose text
// objects.js keeps in activityCompose across pages. Only closing the browser tab can lose them, so they count there.
function dvDraftElsewhere() {
  const modal = document.getElementById('activity-modal');
  if (modal && !modal.classList.contains('hidden') && (document.getElementById('act-content')?.value || '').trim()) return true;
  return typeof activityCompose !== 'undefined' && !!String(activityCompose?.text || '').trim();
}
dvGuards.add({ leave: async () => true, dirty: dvDraftElsewhere, flush() {} });
// Documents on a contact (contracts, call recordings, other) — the types the server accepts.
const DV_DOC_TYPES = ['vertrag', 'aufnahme', 'sonstiges'];
function dvFileSize(n) {
  const b = Number(n) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10 * 1024 ? 1 : 0)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}
function dvEmpty(ic, title, text = '', action = '') { return `<div class="empty">${icon(ic)}<b>${esc(title)}</b>${text ? `<div>${esc(text)}</div>` : ''}${action ? `<div style="margin-top:14px">${action}</div>` : ''}</div>`; }
async function dvAllTasks() { const r = await api.get('/api/tasks'); return Array.isArray(r) ? r : []; }
async function dvContacts(type) { const r = await api.get(`/api/contacts?contact_type=${type}`); return Array.isArray(r) ? r : []; }
function dvRefreshDeals() { if (typeof renderDeals === 'function' && document.getElementById('page-deals')?.classList.contains('active')) renderDeals(); }
function dvRefreshTasks() { if (typeof renderTasksCurrent === 'function' && document.getElementById('page-tasks')?.classList.contains('active')) renderTasksCurrent(); }
function dvRefreshContacts() { if (typeof filterContacts === 'function' && document.getElementById('page-contacts')?.classList.contains('active')) filterContacts(); }
/* ---------- drawing a part of a window again without replacing what did not change ----------
   dvMorph(host, html) leaves `host` holding what `host.innerHTML = html` would — with two differences:
   - a node that is the same before and after STAYS the node it is: a click that is under way on it lands, and
     the focus stays where it is;
   - a box a value is being typed into (dvInlineEdit's, until it is closed) is left alone with everything in
     it, whatever the html says should stand there. Taking it out would end the typing — and Chrome sends
     "blur" to an element that is taken out, which saved what had been typed so far.
   A node is "the same" when what a click on it MEANS is the same: its tag, id, href and every data-* attribute.
   Its other attributes and its content are brought up to date in place. A node whose meaning changed is
   replaced: a click begun on the old one must not land on the new one. */
function dvMorphSame(a, b) {
  if (a.nodeType !== b.nodeType) return false;
  if (a.nodeType !== 1) return true;
  if (a.tagName !== b.tagName || a.id !== b.id || a.getAttribute('href') !== b.getAttribute('href')) return false;
  const data = el => [...el.attributes].filter(x => x.name.startsWith('data-')).map(x => x.name + '=' + x.value).sort().join('\n');
  return data(a) === data(b);
}
function dvMorphKids(live, fresh) {
  let a = live.firstChild, b = fresh.firstChild;
  while (a || b) {
    const an = a && a.nextSibling, bn = b && b.nextSibling;
    if (a && a.nodeType === 1 && a.classList.contains('dd-ie-edit') && !a.hasAttribute('data-done')) { /* a value is being typed here: it stays */ }
    else if (!b) live.removeChild(a);
    else if (!a) live.appendChild(b);
    else if (!dvMorphSame(a, b)) live.replaceChild(b, a);
    else if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; }
    else if (a.outerHTML !== b.outerHTML) {
      for (const x of [...a.attributes]) if (!b.hasAttribute(x.name)) a.removeAttribute(x.name);
      for (const x of [...b.attributes]) if (a.getAttribute(x.name) !== x.value) a.setAttribute(x.name, x.value);
      dvMorphKids(a, b);
    }
    a = an; b = bn;
  }
}
function dvMorph(host, html) { const fresh = document.createElement('template'); fresh.innerHTML = html; dvMorphKids(host, fresh.content); }

// Inline edit of a value (reference deal-detail startEdit): swaps the button for an input, Enter saves, Esc cancels, blur saves.
function dvInlineEdit(btn, { value, type = 'text', size = '', label = '', parse = v => ({ v: v.trim() }), onSave }) {
  const wrap = document.createElement('span'); wrap.className = 'dd-ie-edit' + (size ? ' dd-w-' + size : '');
  const input = document.createElement('input'); input.className = 'input'; input.type = type; input.value = value == null ? '' : value; input.setAttribute('aria-label', label); input.autocomplete = 'off';
  input.setAttribute('data-esc', '');   // Esc cancels this box; without the mark the window around it took the key and closed (core.js uiOverlay)
  if (type === 'number') { input.min = '0'; input.step = 'any'; input.inputMode = 'decimal'; }
  const err = document.createElement('span'); err.className = 'error-text'; err.setAttribute('role', 'alert');
  wrap.appendChild(input); wrap.appendChild(err); btn.replaceWith(wrap); input.focus(); if (type !== 'date') input.select();
  let done = false;
  const end = () => { done = true; wrap.setAttribute('data-done', ''); };   // closed: from here on a redraw may take the box away (dvMorph leaves an open one alone)
  const finish = (save, viaBlur) => {
    if (done) return;
    if (save) { const r = parse(input.value); if (r.error) { if (viaBlur) { end(); return onSave(null, r.error); } err.textContent = r.error; input.setAttribute('aria-invalid', 'true'); input.focus(); return; } end(); return onSave(r.v); }
    end(); onSave(null);
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } });
  input.addEventListener('blur', () => setTimeout(() => finish(true, true), 0));
  input.addEventListener('input', () => { err.textContent = ''; input.removeAttribute('aria-invalid'); });
}

/* ══════════════════════════════════════════════════════════════════════════
   DEAL FORM — reference Forms.deal (create, or "Edit all" on an existing deal)
   ══════════════════════════════════════════════════════════════════════════ */
/* ── Cal.com: booking a meeting from a deal or a contact (Step 3, 2026-10-13) ──────────
   The status (GET /api/integrations/calcom) is fetched at most once a minute; the button
   shows only while Cal.com is connected and an event type is chosen. Everyone may book:
   the host is always the connected account, the entry belongs to whoever booked. The
   dialog offers the event type, a month calendar (the days with free times enabled, Monday
   first, arrows by month) and then a time, in the viewer's zone; a picked time is checked against the
   CRM's own calendar (the booker's and the host's timed entries, which Cal.com cannot
   see) and a conflict is shown, with "Trotzdem buchen" still possible; "Buchen" posts it
   (POST /api/integrations/calcom/book), the server writes the entry at once and Cal.com
   sends the invitation. A contact without an email cannot be booked: the dialog says so
   and offers the contact form.
   CALENDLY (CALENDLY_CHANGES Part 4): a workspace books with Cal.com or with Calendly, never
   both. While Calendly is the connected one, the same button opens the same dialog and books
   there (GET /api/integrations/calendly/slots, POST …/calendly/book): its status rides along
   on Cal.com's (`status.calendly`) and is read into Cal.com's words by dvCalendlyAsCal, so the
   dialog has one way of reading a connection. What Calendly does not get here: a note for the
   invitation, the Notetaker, reschedule and cancel. */
let dvCalcomCache = { at: 0, data: null };
// fresh: ask the server to re-read the event types from Cal.com first (the dialog does, in the background)
async function dvCalcomStatus(fresh = false) {
  if (!fresh && Date.now() - dvCalcomCache.at < 60000) return dvCalcomCache.data;
  let data = null;
  try { data = await api.get('/api/integrations/calcom' + (fresh ? '?fresh=1' : '')); } catch { data = null; }
  data = data && !data.error ? data : null;
  // without Cal.com, Calendly may be the workspace's booking service: its status is asked for and rides along
  if (data && !data.connected) {
    let cly = null;
    try { cly = await api.get('/api/integrations/calendly'); } catch { cly = null; }
    if (cly && !cly.error && cly.connected && cly.calendly) data = { ...data, calendly: cly.calendly };
  }
  dvCalcomCache = { at: Date.now(), data };
  return dvCalcomCache.data;
}
function dvCalcomReady(status) { return !!(status && status.connected && status.calcom && status.calcom.event_type); }
function dvCalendlyReady(status) { return !!(status && status.calendly && status.calendly.event_type); }
function dvBookReady(status) { return dvCalcomReady(status) || dvCalendlyReady(status); }
// Calendly's connection in the words the dialog knows from Cal.com. An event type is named by its URI (`id`), its
// length is `duration`; its places become { type: 'calendly', kind, text, index }, `index` being what the server is
// told (the place's position in the type's list). A round-robin type has no place to choose: Calendly sets it.
function dvCalendlyAsCal(c) {
  const type = x => ({ id: x.uri, title: x.name, lengthInMinutes: x.duration || null,
    locations: x.poolingType === 'round_robin' ? [] : (Array.isArray(x.locations) ? x.locations : []).map((l, i) => ({ type: 'calendly', kind: l.kind, text: l.location || '', index: i })) });
  const types = (Array.isArray(c.event_types) ? c.event_types : []).map(type);
  return { service: 'calendly', event_type: types.find(x => x.id === c.event_type.uri) || type(c.event_type), event_types: types, cal_name: c.name, cal_email: c.email, host_user_id: c.host_user_id ?? null };
}
// The connected booking service as the dialog reads it; null when neither is ready.
function dvBookingCal(status) { return dvCalcomReady(status) ? status.calcom : dvCalendlyReady(status) ? dvCalendlyAsCal(status.calendly) : null; }
// A Calendly place by name: the video app, else what kind of place it is, else the host's own text for it.
const DV_CALENDLY_APPS = { google_conference: 'Google Meet', zoom_conference: 'Zoom', microsoft_teams_conference: 'Microsoft Teams', webex_conference: 'Webex', gotomeeting_conference: 'GoTo Meeting' };
function dvCalendlyPlace(l) {
  if (DV_CALENDLY_APPS[l.kind]) return DV_CALENDLY_APPS[l.kind];
  if (l.kind === 'physical') return l.text ? tf('cal_loc_address', { address: l.text }) : t('cal_loc_address_plain');
  if (l.kind === 'outbound_call') return t('cly_loc_outbound_call');
  if (l.kind === 'inbound_call') return t('cly_loc_inbound_call');
  if (l.kind === 'ask_invitee') return t('cly_loc_ask_invitee');
  return l.text || t('cly_loc_other');
}
function dvBookButton(status, disabledTitle) {
  if (!dvBookReady(status)) return '';
  return `<button class="btn btn-secondary" data-act="book" ${disabledTitle ? `disabled title="${esc(disabledTitle)}"` : ''}>${icon('calendar')}${esc(t('cal_book_btn'))}</button>`;
}
function dvIsoDateIn(zone) { return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
function dvAddDays(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
// An instant as the wall clock of a zone: { date: 'YYYY-MM-DD', time: 'HH:MM' }.
function dvZonedParts(iso, zone) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
  const g = k => p.find(x => x.type === k)?.value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour')}:${g('minute')}` };
}

// ── Cal.com: a booked meeting's own actions (Part 11) ─────────────────────────
// A live meeting is an entry from Cal.com with a booking id that is not cancelled. It can be
// moved (the booking dialog in reschedule mode) or cancelled (a confirmation with an optional
// reason, which Cal.com shows the customer); both ask first. Deleting such an entry warns that the
// booking stays in Cal.com and offers to cancel it instead; "delete here only" is the confirmation.
const dvIsLiveMeeting = a => !!(a && a.source === 'calcom' && a.calcom_uid && !a.cancelled_at);
// Calendly's (CALENDLY_CHANGES Part 5): an entry a Calendly booking made that is not cancelled. It is cancelled from
// here like a Cal.com one, through Calendly's own route. It is MOVED on Calendly's own page — Calendly's API cannot
// move a booking — and the entry follows when Calendly reports the new time. No join button, no Notetaker for it.
const dvIsLiveCalendly = a => !!(a && a.source === 'calendly' && !a.cancelled_at);
// Either service's live meeting: what gets the move and cancel buttons and the delete warning.
const dvIsLiveBooking = a => dvIsLiveMeeting(a) || dvIsLiveCalendly(a);
// The word on the move button: Calendly's says where it leads.
const dvMoveLabel = a => t(dvIsLiveCalendly(a) ? 'cly_resched_btn' : 'cal_resched_btn');

// A small window that sends the user to one of Calendly's own pages (to move a booking; to cancel one person of a
// meeting several are booked on). The way there is a link the user clicks: a tab opened by script after a request
// is what browsers block. Without an address there is only the explanation.
function dvCalendlyPage({ title, message, url }) {
  const link = /^https:\/\//i.test(String(url || ''))
    ? `<a class="btn btn-primary" href="${esc(url)}" target="_blank" rel="noopener" data-cly-go>${icon('external')}${esc(t('cly_open_btn'))}</a>` : '';
  const m = ui.modal({ title, size: 'sm', body: `<p class="sub">${esc(message)}</p>`,
    footer: `<button class="btn btn-secondary" data-close>${esc(t('btn_close'))}</button>${link}` });
  on(m.el, 'click', '[data-cly-go]', () => m.close());
  return m;
}
// Move a Calendly meeting: ask the server for Calendly's reschedule page of this booking, then offer it.
async function openCalendlyReschedule(activity) {
  if (!dvIsLiveCalendly(activity)) return;
  const res = await api.get(`/api/integrations/calendly/reschedule-link?activity_id=${encodeURIComponent(activity.id)}`);
  if (!res || res.error || !res.url) { ui.toast(clyErrorText(res)); return; }
  dvCalendlyPage({ title: t('cly_resched_btn'), message: t('cly_resched_msg'), url: res.url });
}

async function cancelCalcomMeeting(activity, contactName, onDone) {
  if (!dvIsLiveBooking(activity)) return;
  const cly = dvIsLiveCalendly(activity);   // Calendly's meeting: its own route and its own words
  const m = ui.modal({ title: t('cal_cancel_q'), size: 'sm',
    body: `<div class="cal-book"><p class="sub">${esc(tf(cly ? 'cly_cancel_msg' : 'cal_cancel_msg', { name: contactName || t('lbl_contact') }))}</p><div class="field"><label class="label" for="cal-cancel-reason">${esc(t('cal_cancel_reason'))}</label><textarea class="textarea" id="cal-cancel-reason" rows="2"></textarea></div></div>`,
    footer: `<button class="btn btn-secondary" data-close>${esc(t('btn_cancel'))}</button><button class="btn btn-danger" id="cal-cancel-go">${esc(t('cal_cancel_btn'))}</button>` });
  const go = m.el.querySelector('#cal-cancel-go');
  go.addEventListener('click', async () => {
    go.disabled = true; go.textContent = t('cal_cancel_busy');
    const reason = m.el.querySelector('#cal-cancel-reason')?.value || '';
    const res = await api.post(`/api/integrations/${cly ? 'calendly' : 'calcom'}/cancel`, { activity_id: activity.id, reason });
    // several people on one Calendly meeting: nothing was cancelled; Calendly's page cancels only this booking
    if (cly && res && res.code === 'group') { m.close(); dvCalendlyPage({ title: t('cal_cancel_q'), message: t('cly_group_msg'), url: res.cancel_url }); return; }
    if (!res || res.error) { go.disabled = false; go.textContent = t('cal_cancel_btn'); ui.toast(cly ? clyErrorText(res) : (res?.error || t('cal_err_generic'))); return; }
    m.close();
    ui.toast(t('cal_cancel_done'));
    if (onDone) await onDone(res);
  });
}

// Delete, guarded: a live meeting gets the warning with the two ways out; anything else runs `plain`
// (the view's own confirmation and delete).
async function dvDeleteActivityGuarded(activity, contactName, { plain, deleteOnly, afterCancel }) {
  if (!dvIsLiveBooking(activity)) return plain();
  const m = ui.modal({ title: t('cal_del_q'), size: 'sm', body: `<p class="sub">${esc(t(dvIsLiveCalendly(activity) ? 'cly_del_msg' : 'cal_del_msg'))}</p>`,
    footer: `<button class="btn btn-secondary" data-close>${esc(t('btn_cancel'))}</button><button class="btn btn-secondary" data-del-only>${esc(t('cal_del_only'))}</button><button class="btn btn-danger" data-cancel-meeting>${esc(t('cal_cancel_btn'))}</button>` });
  on(m.el, 'click', '[data-del-only]', async () => { m.close(); await deleteOnly(); });
  on(m.el, 'click', '[data-cancel-meeting]', () => { m.close(); cancelCalcomMeeting(activity, contactName, afterCancel); });
}

// The two icon buttons a live meeting gets in a timeline, before edit and delete.
function dvMeetingButtons(a) {
  if (!dvIsLiveBooking(a)) return '';
  return `<button class="iconbtn dd-ibtn" data-act="act-resched" data-id="${a.id}" aria-label="${esc(dvMoveLabel(a))}" title="${esc(dvMoveLabel(a))}">${icon('refresh')}</button><button class="iconbtn dd-ibtn" data-act="act-meeting-cancel" data-id="${a.id}" aria-label="${esc(t('cal_cancel_btn'))}" title="${esc(t('cal_cancel_btn'))}">${icon('x')}</button>`;
}
// ── the meeting link, one click away (Part 12) ─────────────────────────────
// The link of a meeting: the first address in the entry's text (Cal.com's title, then the link on
// its own line). Google Meet links arrive with the webhook a moment after the booking; until then
// there is none and no button.
const dvMeetingLink = a => { const m = /https?:\/\/[^\s<]+/.exec(String(a?.content || '')); return m ? m[0] : null; };
// The app behind a link, by its host; null when nobody knows the host (the button then says "open the link").
const DV_MEETING_APPS = [[/(^|\.)meet\.google\.com$/, 'Google Meet'], [/(^|\.)zoom\.(us|com)$/, 'Zoom'], [/teams\.(microsoft|live)\.com$/, 'Microsoft Teams'], [/(^|\.)cal\.com$/, 'Cal Video'], [/(^|\.)daily\.co$/, 'Cal Video'], [/(^|\.)whereby\.com$/, 'Whereby'], [/(^|\.)webex\.com$/, 'Webex'], [/jit\.si$|(^|\.)jitsi\./, 'Jitsi']];
function dvMeetingApp(url) {
  let host;
  try { host = new URL(String(url)).hostname.toLowerCase(); } catch { return null; }
  const hit = DV_MEETING_APPS.find(([re]) => re.test(host));
  return hit ? hit[1] : null;
}
// The one-click way into a live meeting: a small button that opens the link in a new tab, named
// after the app ("Google Meet beitreten"). Nothing for a cancelled meeting or one without a link.
function dvJoinButton(a, cls = 'btn btn-secondary btn-sm') {
  if (!dvIsLiveMeeting(a)) return '';
  const url = dvMeetingLink(a);
  if (!url) return '';
  const app = dvMeetingApp(url);
  return `<a class="${cls} dv-join" href="${esc(url)}" target="_blank" rel="noopener">${icon('external')}${esc(app ? tf('cal_join', { app }) : t('cal_join_link'))}</a>`;
}
// The button under an entry's text, in its own row; empty when there is no button.
function dvJoinRow(a) { const b = dvJoinButton(a); return b ? `<div class="dv-join-row">${b}</div>` : ''; }

// The Notetaker's box in the booking dialog and its health check (hidden 2026-10-26, shown again 2026-10-27). false hides
// both, so no booking asks for a recording; notes it already wrote stay on their deals.
const DV_NOTETAKER_SHOWN = true;
// The summary AI's name as the Notetaker tab shows it (NT_AI_NAMES in integrations.js: Claude, ChatGPT, Gemini, DeepSeek).
function dvAiName(p) { return (typeof NT_AI_NAMES === 'object' && NT_AI_NAMES && NT_AI_NAMES[p]) || String(p || ''); }
// reschedule: the live meeting entry to move (its booking keeps the type, the place and the attendee)
// What the Notetaker answered, as one line: booked for the start, joining now, given the new time, already booked,
// waiting for Cal.com's Meet link, or not booked and why (the server's reason).
function dvNotetakerToast(n) {
  if (!n || !n.status) return;
  const key = { scheduled: 'cal_rec_scheduled', queued: 'cal_rec_queued', updated: 'cal_rec_updated', duplicate: 'cal_rec_duplicate', waiting_link: 'cal_rec_waiting' }[n.status];
  ui.toast(key ? t(key) : tf('cal_rec_failed', { error: n.error || t('cal_err_generic') }));
}

async function openCalcomBooking({ dealId = null, contact, onBooked, reschedule = null } = {}) {
  if (dvIsLiveCalendly(reschedule)) return openCalendlyReschedule(reschedule);   // Calendly moves a booking on its own page
  const status = await dvCalcomStatus();
  // moving a meeting is Cal.com's (only its entries have the button); booking goes to whichever service is connected
  if (!(reschedule ? dvCalcomReady(status) : dvBookReady(status)) || !contact) { ui.toast(t('cal_status_none')); return; }
  if (!reschedule && !contact.email) {
    const m = ui.modal({ title: t('cal_book_btn'), size: 'sm', body: `<p class="sub">${esc(t('cal_book_no_email'))}</p>`,
      footer: `<button class="btn btn-secondary" data-close>${esc(t('btn_cancel'))}</button>${typeof openContactModal === 'function' ? `<button class="btn btn-primary" data-open-contact>${esc(t('cal_book_open_contact'))}</button>` : ''}` });
    on(m.el, 'click', '[data-open-contact]', () => { m.close(); currentContactType = contact.contact_type || 'contact'; openContactModal(contact.id); });
    return;
  }
  let cal = reschedule ? status.calcom : dvBookingCal(status);
  const cly = cal.service === 'calendly';   // Calendly: its own two routes, a type named by its URI, no note, no Notetaker
  const errText = r => (cly && typeof clyErrorText === 'function' ? clyErrorText(r) : r?.error || t('cal_err_generic'));
  let types = Array.isArray(cal.event_types) && cal.event_types.length ? cal.event_types : [cal.event_type];
  const zone = currentTimezone(), locale = currentLang === 'de' ? 'de-DE' : 'en-GB', todayIso = dvIsoDateIn(zone);
  // month: the month on the calendar ('YYYY-MM'); date: the chosen day; picked: the chosen slot's start (ISO);
  // conflicts: CRM entries at that time; loc: the chosen place among the type's locations
  const B = { month: todayIso.slice(0, 7), typeId: (reschedule && reschedule.calcom_event_type_id) || cal.event_type.id, slots: null, loading: true, date: '', picked: null, conflicts: [], checking: false, note: '', err: '', busy: false, loc: 0, record: false, nt: 'idle', ntWhy: '', summary: false, ai: null };
  const fmtTime = iso => new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone: zone });
  // the same instant on a 12-hour clock, "2:00 PM", so nobody has to convert; shown beside the 24-hour time
  const fmtAmPm = iso => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: zone });
  const ampmOf  = hhmm => { const d = new Date(Date.UTC(2000, 0, 1, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)))); return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }); };
  const fmtDay  = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });   // noon UTC: the same calendar day in every zone
  const fmtWhen = iso => new Date(iso).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: zone });
  // the month: its title, its days, where it starts in a Monday-first week, the weekday heads
  const monthTitle = ym => new Date(ym + '-01T12:00:00Z').toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  const daysInMonth = ym => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
  const addMonths = (ym, n) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
  const lead = ym => (new Date(ym + '-01T00:00:00Z').getUTCDay() + 6) % 7;   // blanks before the 1st, Monday first
  const dows = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(locale, { weekday: 'short', timeZone: 'UTC' }));   // 2024-01-01 is a Monday
  const typeOf  = () => types.find(x => x.id === B.typeId) || cal.event_type;
  const slotEnd = s => s.end || new Date(new Date(s.start).getTime() + (typeOf().lengthInMinutes || 30) * 60000).toISOString();
  const slotsOf = d => (B.slots && B.slots[d]) || [];
  const monthDays = () => Array.from({ length: daysInMonth(B.month) }, (_, i) => `${B.month}-${String(i + 1).padStart(2, '0')}`);
  const bookable = d => d >= todayIso && slotsOf(d).length > 0;
  // where it can happen: the type's locations a booker can choose (a video app, the host's address, link or phone)
  const placesOf = () => (Array.isArray(typeOf().locations) ? typeOf().locations : []).filter(l => l && (l.type === 'integration' ? !!l.integration : ['address', 'link', 'phone', 'calendly'].includes(l.type)));
  const APPS = { 'cal-video': 'Cal Video', 'google-meet': 'Google Meet', zoom: 'Zoom', 'office365-video': 'Microsoft Teams', jitsi: 'Jitsi', 'webex-video': 'Webex', 'whereby-video': 'Whereby' };
  const placeLabel = l => l.type === 'calendly' ? dvCalendlyPlace(l) : l.type === 'integration' ? (APPS[l.integration] || l.integration) : l.type === 'address' ? (l.address ? tf('cal_loc_address', { address: l.address }) : t('cal_loc_address_plain')) : l.type === 'link' ? t('cal_loc_link') : t('cal_loc_phone');
  const placeOf = () => placesOf()[B.loc] || null;
  // the Notetaker records Google Meet meetings: the box shows only for that place (utils/notetaker.js on the server)
  const isMeet = l => !!l && l.type === 'integration' && l.integration === 'google-meet';
  // ...and only once it said it is there (B.nt: idle → checking → ok | down); why not, by the server's reason
  const NT_DOWN = { unreachable: 'cal_rec_down_unreachable', token: 'cal_rec_down_token', error: 'cal_rec_down_error' };
  const m = ui.modal({ title: tf(reschedule ? 'cal_resched_title' : 'cal_book_title', { name: contact.name }), size: 'md', body: '<div id="cal-book" class="cal-book"></div>',
    footer: `<button class="btn btn-secondary" data-close>${esc(t('btn_cancel'))}</button><button class="btn btn-primary" id="cal-book-go" disabled>${esc(t(reschedule ? 'cal_resched_submit' : 'cal_book_submit'))}</button>` });
  const host = m.el.querySelector('#cal-book'), go = m.el.querySelector('#cal-book-go');
  function render() {
    const places = placesOf(), place = placeOf();
    const field = (id, labelKey, control) => `<div class="field"><label class="label" for="${id}">${esc(t(labelKey))}</label>${control}</div>`;
    const typeSel = field('cal-book-type', 'cal_book_type', `<select class="select" id="cal-book-type">${types.map(x => `<option value="${esc(x.id)}"${x.id === B.typeId ? ' selected' : ''}>${esc(x.title)}${x.lengthInMinutes ? ` (${esc(tf('cal_minutes', { n: x.lengthInMinutes }))})` : ''}</option>`).join('')}</select>`);
    const whereSel = places.length ? field('cal-book-where', 'cal_book_where', `<select class="select" id="cal-book-where">${places.map((l, i) => `<option value="${i}"${i === B.loc ? ' selected' : ''}>${esc(placeLabel(l))}</option>`).join('')}</select>`) : '';
    // what: the event type and, when the type offers a choice, where; a meeting being moved keeps both, so it shows its type and its current time instead
    const current = reschedule && reschedule.event_date ? toViewerClock(reschedule.event_date, reschedule.event_time || '00:00', reschedule.event_tz) : null;
    const what = reschedule
      ? `<div class="cal-book-sec"><div class="field-row">${field('cal-book-type', 'cal_book_type', `<input type="text" id="cal-book-type" class="input" readonly value="${esc(typeOf().title || '')}">`)}<div class="field"><span class="label">${esc(t('cal_resched_current'))}</span><input type="text" class="input" readonly value="${esc(current ? `${fmtDay(current.date)}, ${current.time} (${ampmOf(current.time)})` : '')}"></div></div></div>`
      : `<div class="cal-book-sec"><div class="field-row">${typeSel}${whereSel}</div></div>`;
    // the Notetaker: offered for a Google Meet booking only; a meeting being moved keeps its recording (the server tells the bot).
    // Greyed out until the Notetaker said it is there; if it is not, the line says why and offers Check again.
    // Coming soon (reason 'soon', NOTETAKER_AI_CHANGES Part 10): the line says so, with nothing to check again.
    const ntOk = B.nt === 'ok';
    const ntLine = ntOk ? esc(t('cal_book_record_help'))
      : B.nt === 'down' && B.ntWhy === 'soon' ? esc(t('cal_rec_soon'))
      : B.nt === 'down' ? `${esc(t(NT_DOWN[B.ntWhy] || NT_DOWN.error))} <button type="button" class="btn btn-ghost btn-sm" id="cal-book-recheck">${esc(t('cal_rec_recheck'))}</button>`
      : esc(t('cal_rec_checking'));
    // the summary (NOTETAKER_AI_CHANGES Part 6): offered under a ticked recording, and only when the workspace has a
    // summary AI saved (Integrations, Notetaker tab); unticked, the note on the deal is the transcript
    const sumOn = ntOk && B.record && !!B.ai;
    const sumBox = sumOn ? `<div class="cal-book-sub"><label class="check"><input type="checkbox" id="cal-book-summary"${B.summary ? ' checked' : ''}><span>${esc(tf('cal_book_summary', { ai: dvAiName(B.ai) }))}</span></label><p class="help">${esc(t('cal_book_summary_help'))}</p></div>` : '';
    const rec = DV_NOTETAKER_SHOWN && !reschedule && isMeet(place) ? `<div class="cal-book-sec"><label class="check"><input type="checkbox" id="cal-book-record"${ntOk && B.record ? ' checked' : ''}${ntOk ? '' : ' disabled'}><span>${esc(t('cal_book_record'))}</span></label><p class="help" aria-live="polite">${ntLine}</p>${sumBox}</div>` : '';
    // when: the month with its arrows, the days (the free ones enabled), then the time, then where the clock is
    const loading = B.loading || !B.slots;
    const head = `<div class="cal-book-nav"><span class="cal-book-range">${esc(monthTitle(B.month))}</span><span class="cal-book-navbtns"><button type="button" class="btn btn-secondary btn-sm btn-icon" data-mnav="-1" aria-label="${esc(t('cal_book_month_prev'))}"${B.month <= todayIso.slice(0, 7) ? ' disabled' : ''}>${icon('chevron-left')}</button><button type="button" class="btn btn-secondary btn-sm btn-icon" data-mnav="1" aria-label="${esc(t('cal_book_month_next'))}">${icon('chevron-right')}</button></span></div>`;
    const cells = Array.from({ length: lead(B.month) }, () => '<span class="cal-book-dayb is-blank" aria-hidden="true"></span>').concat(monthDays().map(d => {
      const n = slotsOf(d).length, ok = bookable(d), on = d === B.date;
      return `<button type="button" class="cal-book-dayb${ok ? ' is-free' : ''}${on ? ' is-on' : ''}${d === todayIso ? ' is-today' : ''}" data-day="${d}"${ok ? '' : ' disabled'} aria-pressed="${on}" aria-label="${esc(fmtDay(d))}${ok ? ', ' + esc(n === 1 ? t('cal_book_one_time') : tf('cal_book_n_times', { n })) : ''}">${Number(d.slice(8, 10))}</button>`;
    })).join('');
    const grid = loading ? `<p class="help">${esc(t('cal_book_loading'))}</p>`
      : `<div class="cal-book-month" role="group" aria-label="${esc(t('cal_book_date'))}"><div class="cal-book-dows">${dows.map(w => `<span>${esc(w)}</span>`).join('')}</div><div class="cal-book-grid">${cells}</div>${monthDays().some(bookable) ? '' : `<p class="help">${esc(t('cal_book_none_month'))}</p>`}</div>`;
    const timeSel = field('cal-book-time', 'cal_book_time', `<select class="select" id="cal-book-time"${B.date ? '' : ' disabled'}><option value="">${esc(t('cal_book_time_ph'))}</option>${slotsOf(B.date).map(s => `<option value="${esc(s.start)}"${B.picked === s.start ? ' selected' : ''}>${esc(tf('cal_book_slot', { from: fmtTime(s.start), to: fmtTime(slotEnd(s)), ampm: fmtAmPm(s.start) }))}</option>`).join('')}</select>`);
    const when = `<div class="cal-book-sec">${head}${grid}${timeSel}<p class="help">${esc(tf('cal_book_zone', { zone, host: cal.cal_name || cal.cal_email || '' }))}</p></div>`;
    // the check, the note, and the one accent: what will be booked
    const conflict = !B.picked ? '' : B.checking ? `<p class="help">${esc(t('cal_book_checking'))}</p>`
      : B.conflicts.length ? `<div class="cal-book-conflict" role="alert">${B.conflicts.map(c => `<p>${esc(tf('cal_book_conflict', { time: c.time, title: c.title, who: c.who }))}</p>`).join('')}<p>${esc(t(cly ? 'cly_book_conflict_hint' : 'cal_book_conflict_hint'))}</p></div>` : '';
    // Calendly takes no note with a booking made for someone: the field is left out there
    const note = cly ? '' : `<div class="cal-book-sec">${field('cal-book-note', reschedule ? 'cal_resched_reason' : 'cal_book_note', `<textarea class="textarea" id="cal-book-note" rows="2" placeholder="${esc(t(reschedule ? 'cal_resched_reason_ph' : 'cal_book_note_ph'))}">${esc(B.note)}</textarea>`)}</div>`;
    const slot = B.picked ? slotsOf(B.date).find(x => x.start === B.picked) || { start: B.picked } : null;
    const summary = slot ? `<div class="cal-book-summary">${icon('calendar')}<div><b>${esc(fmtDay(B.date))}, ${esc(tf('cal_book_slot', { from: fmtTime(slot.start), to: fmtTime(slotEnd(slot)), ampm: fmtAmPm(slot.start) }))}</b><span>${esc([place ? placeLabel(place) : '', !reschedule && B.record && B.nt === 'ok' && isMeet(place) ? t('cal_book_record_short') : '', !reschedule && sumOn && B.summary && isMeet(place) ? tf('cal_book_summary_short', { ai: dvAiName(B.ai) }) : '', tf('cal_book_with', { name: contact.name })].filter(Boolean).join(', '))}</span></div></div>` : '';
    host.innerHTML = `<p class="help">${esc(tf('cal_book_invite_to', { email: contact.email }))}</p>${what}${rec}${when}${conflict}${note}${summary}${B.err ? `<p class="cal-book-err" role="alert">${esc(B.err)}</p>` : ''}`;
    go.disabled = !B.picked || B.busy || B.checking;
    go.textContent = B.busy ? t(reschedule ? 'cal_resched_busy' : 'cal_book_booking') : B.conflicts.length ? t('cal_book_anyway') : t(reschedule ? 'cal_resched_submit' : 'cal_book_submit');
    // the first time Google Meet is the place, by whatever path (the dialog opening, a new type, a new place): ask
    if (DV_NOTETAKER_SHOWN && !reschedule && isMeet(place) && B.nt === 'idle') checkNotetaker(false);
  }
  // Is the Notetaker there? (GET /api/integrations/notetaker/health) Quietly: no loading bar, never a throw. The box
  // stays greyed out while it asks; a dialog closed meanwhile is left alone; a no unticks the box.
  async function checkNotetaker(fresh) {
    B.nt = 'checking'; render();
    const aiAsk = apiFetchSilent('/api/integrations/notetaker/ai');   // the saved summary AI, asked alongside (Part 6)
    const r = await apiFetchSilent('/api/integrations/notetaker/health' + (fresh ? '?fresh=1' : ''));
    const aiRes = await aiAsk;
    if (!host.isConnected) return;
    B.ai = aiRes && !aiRes.error && aiRes.configured && aiRes.ai ? aiRes.ai.provider : null;
    if (!B.ai) B.summary = false;
    B.nt = r && r.available === true ? 'ok' : 'down'; B.ntWhy = (r && r.reason) || 'error';
    if (B.nt !== 'ok') B.record = false;
    render();
  }
  // the whole month's free slots in one read; the first bookable day is preselected
  async function load() {
    B.loading = true; B.date = ''; B.picked = null; B.conflicts = []; render();
    const r = cly ? await api.get(`/api/integrations/calendly/slots?from=${B.month}-01&days=${daysInMonth(B.month)}&event_type=${encodeURIComponent(B.typeId)}`)
      : await api.get(`/api/integrations/calcom/slots?from=${B.month}-01&days=${daysInMonth(B.month)}&event_type_id=${B.typeId}${reschedule ? '&reschedule_uid=' + encodeURIComponent(reschedule.calcom_uid) : ''}`);
    B.loading = false;
    if (!r || r.error) { B.slots = {}; B.err = errText(r); }
    else { B.slots = r.slots || {}; B.err = ''; B.date = monthDays().find(bookable) || ''; }
    render();
  }
  // The CRM's own calendar at that time, which Cal.com cannot see: timed entries of the booker and
  // of the host (tasks, calls, meetings), compared on the viewer's clock; a CRM entry has no length,
  // so it counts as 30 minutes, like the calendar draws it. Done and cancelled things do not collide.
  async function checkConflicts() {
    const start = B.picked; if (!start) { B.conflicts = []; return; }
    B.checking = true; render();
    const slot = slotsOf(B.date).find(x => x.start === start) || { start };
    const sv = dvZonedParts(start, zone), ev = dvZonedParts(slotEnd(slot), zone);
    const mins = hhmm => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
    const s0 = mins(sv.time), s1 = ev.date === sv.date ? mins(ev.time) : 24 * 60;
    const people = new Set([currentUser?.id, cal.host_user_id].filter(Boolean));
    const rows = await api.get(`/api/calendar?start=${dvAddDays(sv.date, -1)}&end=${dvAddDays(sv.date, 1)}`);
    const found = [];
    for (const e of Array.isArray(rows) ? rows : []) {
      if (!e.event_time || e.cancelled_at || e.completed || e.status === 'done' || !people.has(e.created_by)) continue;
      if (reschedule && e.kind !== 'task' && e.id === reschedule.id) continue;   // the meeting being moved is not its own conflict
      const v = toViewerClock(e.event_date, e.event_time, e.event_tz);
      if (v.date !== sv.date) continue;
      const t0 = mins(v.time), t1 = t0 + 30;
      if (t0 < s1 && t1 > s0) found.push({ time: `${v.time} (${ampmOf(v.time)})`, title: e.title || t('act_' + e.type), who: e.created_by_name || '' });
    }
    if (B.picked !== start) return;   // the pick changed while the calendar was read
    B.conflicts = found; B.checking = false; render();
  }
  on(host, 'change', '#cal-book-type', (e, el) => { B.typeId = (types.find(x => String(x.id) === el.value) || typeOf()).id; B.loc = 0; load(); });   // Cal.com's ids are numbers, Calendly's are URIs
  on(host, 'change', '#cal-book-where', (e, el) => { B.loc = Number(el.value) || 0; render(); });
  on(host, 'change', '#cal-book-record', (e, el) => { B.record = el.checked; render(); });
  on(host, 'change', '#cal-book-summary', (e, el) => { B.summary = el.checked; render(); });
  on(host, 'click', '#cal-book-recheck', () => checkNotetaker(true));
  on(host, 'click', '[data-mnav]', (e, el) => { B.month = addMonths(B.month, Number(el.dataset.mnav)); if (B.month < todayIso.slice(0, 7)) B.month = todayIso.slice(0, 7); load(); });
  on(host, 'click', '[data-day]', (e, el) => { if (!bookable(el.dataset.day)) return; B.date = el.dataset.day; B.picked = null; B.conflicts = []; B.err = ''; render(); host.querySelector('#cal-book-time')?.focus(); });
  on(host, 'change', '#cal-book-time', (e, el) => { B.picked = el.value || null; B.conflicts = []; B.err = ''; if (B.picked) checkConflicts(); else render(); });
  on(host, 'input', '#cal-book-note', (e, el) => { B.note = el.value; });
  go.addEventListener('click', async () => {
    if (!B.picked) { B.err = t('cal_book_pick_first'); render(); return; }
    B.busy = true; B.err = ''; render();
    const place = placeOf();
    const res = reschedule
      ? await api.post('/api/integrations/calcom/reschedule', { activity_id: reschedule.id, start: B.picked, reason: B.note })
      : cly ? await api.post('/api/integrations/calendly/book', { deal_id: dealId, contact_id: contact.id, event_type: B.typeId, start: B.picked, location: place ? place.index : null })
      : await api.post('/api/integrations/calcom/book', { deal_id: dealId, contact_id: contact.id, event_type_id: B.typeId, start: B.picked, note: B.note, language: currentLang, location: place ? (place.type === 'integration' ? { type: 'integration', integration: place.integration } : { type: place.type }) : null, record: !!(B.record && B.nt === 'ok' && isMeet(place)), summary: !!(B.summary && B.ai && B.record && B.nt === 'ok' && isMeet(place)) });
    B.busy = false;
    if (!res || res.error) { B.err = errText(res); render(); return; }
    const when = `${fmtWhen(B.picked)} (${fmtAmPm(B.picked)})`;
    m.close();
    ui.toast(reschedule ? tf('cal_resched_done', { when, name: contact.name }) : tf(cly ? 'cly_book_done' : 'cal_book_done', { when }));
    if (res.notetaker) dvNotetakerToast(res.notetaker);
    if (onBooked) await onBooked(res);
  });
  render(); load();
  // meanwhile the event types are re-read from Cal.com, so a location added there shows without a Refresh
  dvCalcomStatus(true).then(fresh => {
    if (!dvCalcomReady(fresh) || !host.isConnected) return;
    cal = fresh.calcom; types = Array.isArray(cal.event_types) && cal.event_types.length ? cal.event_types : [cal.event_type];
    if (!types.some(x => x.id === B.typeId)) { B.typeId = cal.event_type.id; B.loc = 0; load(); return; }
    if (B.loc >= placesOf().length) B.loc = 0;
    render();
  });
}

async function openDealForm(opts = {}) {
  await Promise.all([ensureMembers(), pipelines.length ? null : api.get('/api/pipelines').then(r => { pipelines = r; }), dealFields.length ? null : api.get('/api/deal-fields').then(r => { dealFields = r; })]);
  const [allContacts, allSuppliers] = await Promise.all([dvContacts('contact'), dvContacts('supplier')]);
  const editing = opts.deal || null;
  const init = editing ? { ...editing } : { pipeline_id: opts.pipelineId || currentPipelineId || pipelines[0]?.id || null, stage_id: opts.stageId || null, title: '', contact_id: opts.contactId || null, supplier_id: null, value: '', urgency: 0, assigned_to: currentUser?.id || null, custom_data: {} };
  if (!pipelines.find(p => p.id === init.pipeline_id)) init.pipeline_id = pipelines[0]?.id || null;
  const stagesFor = pid => pipelines.find(p => p.id === pid)?.stages || [];
  if (!init.stage_id || !stagesFor(init.pipeline_id).some(s => s.id === init.stage_id)) init.stage_id = stagesFor(init.pipeline_id)[0]?.id || null;
  if (!editing && opts.contactId) { const c = allContacts.find(x => x.id === opts.contactId); if (c) { init.title = c.name; if (c.assigned_to) init.assigned_to = c.assigned_to; } }
  const fid = 'df-' + uid();
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${String(cur ?? '') === String(v) ? 'selected' : ''}>${esc(label)}</option>`;
  const fld = (id, label, control, { req, help } = {}) => `<div class="field"><label class="label" for="${id}">${label}${req ? ' <span class="req" aria-hidden="true">*</span>' : ''}</label>${control}${help ? `<div class="help">${help}</div>` : ''}<div class="error-text" id="${id}-err" role="alert"></div></div>`;
  const customField = f => {
    const id = `${fid}-cf-${f.field_key}`, v = init.custom_data?.[f.field_key] ?? '';
    if (f.type === 'dropdown') return fld(id, esc(f.name), `<select class="select" id="${id}" data-cf="${esc(f.field_key)}"><option value="">${esc(t('not_set'))}</option>${(f.options || []).map(o => opt(o, o, v)).join('')}</select>`);
    const typeMap = { text: 'text', email: 'email', phone: 'tel', number: 'number', date: 'date', url: 'url' };
    return fld(id, esc(f.name), `<input class="input" id="${id}" data-cf="${esc(f.field_key)}" type="${typeMap[f.type] || 'text'}" value="${esc(v)}" autocomplete="off">`);
  };
  const form = document.createElement('form'); form.className = 'dd-form'; form.id = fid; form.noValidate = true;
  form.innerHTML = `
    ${fld(`${fid}-title`, esc(t('lbl_deal_title')), `<input class="input" id="${fid}-title" name="title" maxlength="140" autocomplete="off" placeholder="${esc(t('dv_deal_title_ph'))}" value="${esc(init.title)}" autofocus aria-required="true">`, { req: true })}
    <div class="field-row">
      ${fld(`${fid}-contact`, esc(t('lbl_contact')), `<select class="select" id="${fid}-contact" name="contact"><option value="">${esc(t('no_contact'))}</option>${allContacts.map(c => opt(c.id, c.company ? `${c.name}, ${c.company}` : c.name, init.contact_id)).join('')}</select>`, { help: esc(t('dv_contact_help')) })}
      ${fld(`${fid}-supplier`, esc(dvSupplierWord()), `<select class="select" id="${fid}-supplier" name="supplier"><option value="">${esc(t('dv_none'))}</option>${allSuppliers.map(c => opt(c.id, c.company ? `${c.name}, ${c.company}` : c.name, init.supplier_id)).join('')}</select>`, { help: esc(t('dv_supplier_help')) })}</div>
    <div class="field-row">
      ${fld(`${fid}-pipeline`, esc(t('lbl_pipeline')), `<select class="select" id="${fid}-pipeline" name="pipeline">${pipelines.map(p => opt(p.id, p.name, init.pipeline_id)).join('')}</select>`)}
      ${fld(`${fid}-stage`, esc(t('lbl_stage')), `<select class="select" id="${fid}-stage" name="stage"></select>`)}</div>
    <div class="field-row">
      ${fld(`${fid}-value`, esc(t('lbl_deal_value')), `<div class="input-affix dd-affix"><input class="input" id="${fid}-value" name="value" type="number" min="0" step="any" inputmode="decimal" placeholder="0" value="${init.value == null || init.value === '' ? '' : esc(init.value)}"><span class="affix">EUR</span></div>`)}
      ${fld(`${fid}-urgency`, esc(t('chip_urgency')), `<select class="select" id="${fid}-urgency" name="urgency">${DEAL_URGENCY.map(u => opt(u.value, urgencyLabel(u), init.urgency)).join('')}</select>`)}</div>
    <div class="field-row">
      ${fld(`${fid}-owner`, esc(t('chip_owner')), `<select class="select" id="${fid}-owner" name="owner"><option value="">${esc(t('unassigned'))}</option>${members.map(m => opt(m.id, m.name + (m.id === currentUser?.id ? ' ' + t('you_marker') : ''), init.assigned_to)).join('')}</select>`)}
      <div></div></div>
    ${dealFields.length ? `<div class="field-row">${dealFields.map(customField).join('')}</div>` : ''}`;
  const q = sel => form.querySelector(sel);
  const fillStages = () => { const pid = parseInt(q(`#${fid}-pipeline`).value, 10), st = stagesFor(pid), cur = q(`#${fid}-stage`).value || init.stage_id; q(`#${fid}-stage`).innerHTML = st.map(s => opt(s.id, s.name, st.some(x => x.id === Number(cur)) ? cur : st[0]?.id)).join(''); };
  fillStages();
  q(`#${fid}-pipeline`).addEventListener('change', () => { q(`#${fid}-stage`).value = ''; fillStages(); });
  const setErr = (id, msg) => { const el = q('#' + id), er = q('#' + id + '-err'); if (!er) return; er.textContent = msg || ''; if (msg) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid'); };
  q(`#${fid}-title`).addEventListener('input', () => setErr(`${fid}-title`, ''));
  q(`#${fid}-value`).addEventListener('input', () => setErr(`${fid}-value`, ''));
  const m = ui.modal({ title: editing ? t('dv_edit_deal') : t('dv_new_deal'), size: 'md', body: form, onClose: opts.onClose,
    footer: `<button class="btn btn-secondary" type="button" data-close>${esc(t('btn_cancel'))}</button><button class="btn btn-primary" type="submit" form="${fid}">${esc(editing ? t('btn_save_changes') : t('dv_create_deal'))}</button>` });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const title = q(`#${fid}-title`).value.trim(), rawV = q(`#${fid}-value`).value.trim(), v = Number(rawV);
    const errs = {};
    if (!title) errs[`${fid}-title`] = t('dv_err_deal_title'); else if (title.length > 140) errs[`${fid}-title`] = t('dv_err_title_len');
    if (rawV !== '' && (!isFinite(v) || v < 0)) errs[`${fid}-value`] = t('dv_err_value');
    [`${fid}-title`, `${fid}-value`].forEach(id => setErr(id, errs[id]));
    const first = Object.keys(errs)[0]; if (first) { q('#' + first).focus(); return; }
    const toId = s => s === '' ? null : +s;
    const payload = { title, contact_id: toId(q(`#${fid}-contact`).value), supplier_id: toId(q(`#${fid}-supplier`).value), pipeline_id: +q(`#${fid}-pipeline`).value, stage_id: toId(q(`#${fid}-stage`).value),
      value: rawV === '' ? null : Math.round(v * 100) / 100, assigned_to: toId(q(`#${fid}-owner`).value), urgency: +q(`#${fid}-urgency`).value,
      custom_data: Object.fromEntries([...form.querySelectorAll('[data-cf]')].map(el => [el.dataset.cf, el.value])) };
    const res = editing ? await api.put(`/api/deals/${editing.id}`, payload) : await api.post('/api/deals', payload);
    if (res?.error) { ui.toast(res.error); return; }
    m.close();
    // a new deal makes its pipeline the board's — not while the board shows every pipeline: the deal appears in its own there
    if (!editing && !(typeof dealsBoardShowsAll === 'function' && dealsBoardShowsAll())) currentPipelineId = payload.pipeline_id;
    if (typeof loadDeals === 'function' && document.getElementById('page-deals')?.classList.contains('active')) await loadDeals();
    ui.toast(editing ? t('dv_deal_updated') : t('dv_deal_created'), editing ? {} : { action: { label: t('tk_open'), onClick: () => openDealDetail(res.id) } });
    opts.onSave && opts.onSave(res);
  });
  return m;
}

/* ══════════════════════════════════════════════════════════════════════════
   DEAL DETAIL — reference deal-detail.js, in a pop window
   ══════════════════════════════════════════════════════════════════════════ */
let dvDeal = null;   // the open deal detail instance (one at a time)

/* ---------- the deal window's Contact box (DEAL_CONTACT_CHANGES) ----------
   Every detail of the deal's contact — name, company, email, phone, assignee and every contact field — stands
   in the box and is filled in right there; the arrow in the box's head folds it to the short preview (the
   person, then email / phone / assignee as lines) and back. What is typed is saved on the CONTACT (PUT
   /api/contacts/:id with the whole record, as the contact's own window sends it), so it changes in the
   Contacts list and on every other deal of that contact too. The fold is remembered in this browser
   (localStorage.dealContactFolded = '1'); where nothing is remembered the box is open.

   One value at a time is drawn again, never the whole box: the next value may already be open and typed in
   while the one before it is still on its way to the server. */
function dvContactFolded() { try { return localStorage.getItem('dealContactFolded') === '1'; } catch (e) { return false; } }
function dvContactFoldKeep(folded) { try { if (folded) localStorage.setItem('dealContactFolded', '1'); else localStorage.removeItem('dealContactFolded'); } catch (e) { /* not remembered: the box opens unfolded */ } }

// What stands beside one label of the list: the value as a button to click (ie = the deal window's own way to
// draw one), for email and phone a link to write / call after it.
// key: name | company | email | phone | owner | cf:<field key>.
function dvContactValueHtml(c, key, ie) {
  const text = v => v != null && v !== '' ? esc(String(v)) : dvNotSet();
  if (key === 'owner') return `<button class="dd-ie dd-ie-menu" data-act="contact-owner" aria-haspopup="menu" aria-label="${esc(tf('dv_edit_aria', { what: t('lbl_assignee') }))}"><span class="dd-ie-v">${c.assigned_to_name ? esc(c.assigned_to_name) : `<span class="muted">${esc(t('unassigned'))}</span>`}</span>${icon('chevron-down', 'ic-sm')}</button>`;
  if (key.startsWith('cf:')) { const f = fields.find(x => x.field_key === key.slice(3)); return f ? ie(esc('ct:' + key), text(c.custom_data?.[f.field_key]), f.name, f.type === 'dropdown') : ''; }
  const label = ({ name: t('lbl_name'), company: t('lbl_company'), email: t('lbl_email'), phone: t('lbl_phone') })[key];
  if (!label) return '';
  const tel = key === 'phone' && dvDigits(c.phone).length >= 6 ? 'tel:' + dvDigits(c.phone) : '';
  const ext = key === 'email' && c.email ? `<a class="ct-ext" href="mailto:${esc(c.email)}" aria-label="${esc(tf('dv_email_x_aria', { name: c.name }))}" title="${esc(t('dv_send_email'))}">${icon('mail')}</a>`
    : tel ? `<a class="ct-ext" href="${esc(tel)}" aria-label="${esc(tf('dv_call_x_aria', { name: c.name }))}" title="${esc(t('act_call'))}">${icon('phone')}</a>` : '';
  return ie('ct:' + key, text(c[key]), label) + ext;
}
// The unfolded box: the list, one line per detail, empty ones as "Not set" so that what is missing shows.
function dvContactAllHtml(c, ie) {
  const row = (label, key) => `<dt>${esc(label)}</dt><dd data-ct-row="${esc(key)}">${dvContactValueHtml(c, key, ie)}</dd>`;
  return `<dl class="kv" style="margin:0">${row(t('lbl_name'), 'name')}${row(t('lbl_company'), 'company')}${row(t('lbl_email'), 'email')}${row(t('lbl_phone'), 'phone')}${row(t('lbl_assignee'), 'owner')}${fields.map(f => row(f.name, 'cf:' + f.field_key)).join('')}</dl>
      <div class="help dd-ct-help">${esc(t('dv_click_value_hint'))}</div>`;
}
// A click on one value of the list. key: name | company | email | phone | cf:<field key>. A dropdown field opens
// a menu, everything else a box to type in (Enter saves, Esc cancels, a click elsewhere saves). save(patch, msg)
// is called for a value that changed; done() when there is nothing to save (the line is drawn as it was).
function dvContactEdit(btn, key, c, save, done) {
  const isCf = key.startsWith('cf:'), fk = isCf ? key.slice(3) : null, f = isCf ? fields.find(x => x.field_key === fk) : null;
  const lbl = isCf ? (f && f.name) : ({ name: t('lbl_name'), company: t('lbl_company'), email: t('lbl_email'), phone: t('lbl_phone') })[key];
  if (isCf ? !f : !lbl) return;   // not a value of the list (a field that was deleted meanwhile)
  const cur = isCf ? (c.custom_data?.[fk] ?? '') : (c[key] ?? '');
  const out = (v, err) => {
    if (v === null) { if (err && key === 'email') ui.toast(t('dv_err_email_not_saved')); return done(); }   // left with an address that is none: said, not dropped silently
    if (v === String(cur)) return done();
    save(isCf ? { custom_data: { ...(c.custom_data || {}), [fk]: v } } : { [key]: v }, tf('dv_x_updated', { x: lbl }));
  };
  if (f && f.type === 'dropdown') return ui.select(btn, [{ value: '', label: t('not_set') }, ...(Array.isArray(f.options) ? f.options : []).map(o => ({ value: o, label: o }))], cur, out);
  const type = key === 'email' ? 'email' : key === 'phone' ? 'tel' : ({ email: 'email', phone: 'tel', number: 'number', date: 'date', url: 'url' })[f && f.type] || 'text';
  const parse = v => { v = v.trim(); return key === 'name' && !v ? { error: t('dv_err_name') } : key === 'email' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? { error: t('dv_err_email') } : { v }; };
  dvInlineEdit(btn, { value: cur, type, label: lbl, parse, onSave: out });
}
// Saves a change of the deal's contact ON THE CONTACT. The new value stands in `c` at once; a refusal puts the
// old one back and says why. Saved, it is carried to what else on the page shows that contact: the Contacts
// list's row, and the name / company the deals carry (the cards on the board). Resolves true when saved.
async function dvContactSave(c, patch) {
  // the assignee's name stands beside the id at once — the line is drawn before the answer — and is never sent
  const now = 'assigned_to' in patch ? { ...patch, assigned_to_name: (members.find(x => x.id === patch.assigned_to) || {}).name || null } : patch;
  const prev = {}; Object.keys(now).forEach(k => { prev[k] = c[k]; });
  Object.assign(c, now);
  const res = await api.put(`/api/contacts/${c.id}`, { name: c.name, company: c.company, email: c.email, phone: c.phone, assigned_to: c.assigned_to, custom_data: c.custom_data || {}, contact_type: c.contact_type });
  if (!res || res.error) { Object.assign(c, prev); ui.toast(t(res && res.code === 'email_taken' ? 'cf_err_email_taken' : 'cf_err_save')); return false; }
  const row = contacts.find(x => x.id === c.id); if (row && row !== c) Object.assign(row, now);
  if ('name' in patch || 'company' in patch) deals.forEach(d => { if (d.contact_id === c.id) { d.contact_name = c.name; d.contact_company = c.company || null; } });
  return true;
}

// opts.onClose: fired when the pop window closes by any path (button, scrim, Escape, close()) — the
// Activities page uses it to reload its feed, since entries can be logged or deleted in here.
async function openDealDetail(id, opts = {}) {
  // one deal window at a time: the open one saves its note first and may ask to stay (NOTE_EDITOR_CHANGES Part 2)
  if (dvDeal && !(await dvDeal.leave())) return;
  if (dvDeal) dvDeal.close();
  await Promise.all([ensureMembers(), ensureFields(), pipelines.length ? null : api.get('/api/pipelines').then(r => { pipelines = r; }), dealFields.length ? null : api.get('/api/deal-fields').then(r => { dealFields = r; })]);
  const [d, allContacts, allSuppliers, allTasks, objs, calStatus] = await Promise.all([api.get(`/api/deals/${id}`), dvContacts('contact'), dvContacts('supplier'), dvAllTasks(), api.get('/api/objects'), dvCalcomStatus()]);
  if (!d || d.error) { ui.toast(t('dv_deal_gone')); return; }
  objects = Array.isArray(objs) ? objs : objects;
  const S = { calcom: calStatus, d, contacts: allContacts, suppliers: allSuppliers, tasks: allTasks.filter(x => x.deal_id === d.id && !x.parent_id), acts: [], tab: 'activity', actsOnly: false, type: 'note', text: '', textErr: '', filter: null, editAct: null, editText: '', editSave: '', saver: null, editBusy: false, addTask: false, task: { title: '', due_on: false, due_date: '', due_time: '', priority: 'medium', assigned_to: currentUser?.id || '' }, taskErr: '', gone: false, ctOpen: !dvContactFolded() };
  const contactOf = () => S.contacts.find(c => c.id === S.d.contact_id) || null;
  const supplierOf = () => S.suppliers.find(c => c.id === S.d.supplier_id) || null;
  const pipe = () => pipelines.find(p => p.id === S.d.pipeline_id) || { name: '', stages: [] };
  const stage = () => pipe().stages.find(s => s.id === S.d.stage_id) || null;
  const owner = () => members.find(m => m.id === S.d.assigned_to) || null;
  // The activity tab shows the CONTACT's whole history by default — every note, whichever deal it
  // was logged on, each labelled with that deal. "This deal only" keeps this deal's notes PLUS the
  // contact's notes not tied to any deal; only the other deals' notes drop out (the server's
  // ?deal_id= rule). A deal with no contact can only have bound notes, so it always asks for those.
  const loadActs = async () => {
    const url = S.actsOnly || !S.d.contact_id ? `/api/activities?deal_id=${S.d.id}` : `/api/activities?contact_id=${S.d.contact_id}`;
    const rows = await api.get(url); S.acts = Array.isArray(rows) ? rows : [];
  };
  await loadActs();

  const payload = patch => ({ title: S.d.title, contact_id: S.d.contact_id, supplier_id: S.d.supplier_id, pipeline_id: S.d.pipeline_id, stage_id: S.d.stage_id, value: S.d.value, assigned_to: S.d.assigned_to, urgency: S.d.urgency, custom_data: S.d.custom_data || {}, ...patch });
  // The deal's own values stand in the top, the head and the side — the main part shows none of them. Those three
  // are drawn with dvMorph (see render): what did not change stays the node it is, so the next value can be
  // clicked at once and a value that is being typed is never drawn away (DEAL_CONTACT_CHANGES Part 2).
  const VALUES = 'top head side';
  async function commit(patch, msg, extra = {}) {
    const prev = {}; Object.keys(patch).forEach(k => prev[k] = S.d[k]);
    const parts = 'contact_id' in patch ? undefined : VALUES;   // another contact changes the main part too: its hints, whom a note is logged on
    Object.assign(S.d, patch);
    render(parts);   // at once: the value stands where it was typed while the request is under way
    const res = await api.put(`/api/deals/${S.d.id}`, payload(patch));
    if (res?.error) { Object.assign(S.d, prev); ui.toast(res.error); render(parts); return false; }
    const row = deals.find(x => x.id === S.d.id); if (row) { Object.assign(row, patch, extra); }
    dvRefreshDeals(); render(parts);
    if (msg) ui.toast(msg, { action: { label: t('undo'), onClick: () => commit(prev, null) } });
    return true;
  }
  async function move(stageId) {
    const s = pipe().stages.find(x => x.id === stageId); if (!s || S.d.stage_id === stageId) return;
    const prev = { stage_id: S.d.stage_id, stage_name: S.d.stage_name, stage_color: S.d.stage_color };
    Object.assign(S.d, { stage_id: s.id, stage_name: s.name, stage_color: s.color }); render(VALUES);
    const res = await api.patch(`/api/deals/${S.d.id}/stage`, { stage_id: s.id });
    if (res?.error) { Object.assign(S.d, prev); ui.toast(res.error); render(VALUES); return; }
    const row = deals.find(x => x.id === S.d.id); if (row) Object.assign(row, { stage_id: s.id, stage_name: s.name, stage_color: s.color });
    dvRefreshDeals();
    ui.toast(tf('moved_to', { s: s.name }), { action: { label: t('undo'), onClick: () => move(prev.stage_id) } });
  }

  /* ----- html: top, head ----- */
  const ie = (key, inner, label, menu) => `<button class="dd-ie ${menu ? 'dd-ie-menu' : ''}" data-ie="${key}" ${menu ? 'aria-haspopup="menu"' : ''} aria-label="${esc(tf('dv_edit_aria', { what: label }))}"><span class="dd-ie-v">${inner}</span>${icon(menu ? 'chevron-down' : 'pencil', 'ic-sm')}</button>`;
  function topHtml() {
    const d = S.d, c = contactOf(), st = stage();
    const dis = c ? '' : `disabled title="${esc(t('dv_no_contact_deal'))}"`;
    return `<div class="page-header">
      <div class="grow"><h1 class="page-title dd-h1"><button class="dd-ie dd-ie-title" data-ie="title" aria-label="${esc(tf('dv_edit_title_aria', { title: d.title }))}"><span class="dd-ie-v">${esc(d.title)}</span>${icon('pencil', 'ic-sm')}</button></h1>
        <div class="dd-meta">${st ? `<span class="stage-pill"><i style="background:${esc(st.color)}"></i>${esc(st.name)}</span>` : ''}${urgencyBadge(d.urgency)}<span class="dd-sep"></span><span>${esc(pipe().name)}</span><span class="dd-sep"></span><span>${esc(tf('dv_created_ago', { when: agoDays(d.created_at).toLowerCase() }))}</span></div></div>
      <div class="page-actions">
        <button class="btn btn-secondary" data-act="qa" data-type="call" ${dis}>${icon('phone')}${esc(t('act_call'))}</button>
        <button class="btn btn-secondary" data-act="qa" data-type="email" ${dis}>${icon('mail')}${esc(t('act_email'))}</button>
        <button class="btn btn-secondary" data-act="qa" data-type="whatsapp" ${dis}>${icon('message-circle')}WhatsApp</button>
        ${dvBookButton(S.calcom, c ? '' : t('dv_no_contact_deal'))}
        <button class="btn btn-secondary btn-icon" data-act="more" aria-label="${esc(t('dv_more_actions'))}" aria-haspopup="menu">${icon('ellipsis')}</button>
      </div></div>`;
  }
  function stepperHtml() {
    const st = pipe().stages, cur = st.findIndex(s => s.id === S.d.stage_id);
    return `<div class="stepper dd-stepper" role="group" aria-label="${esc(t('dv_deal_stage_aria'))}">${st.map((s, i) => `<button class="step ${i === cur ? 'current' : i < cur ? 'done' : ''}" data-act="stage" data-stage="${s.id}" ${i === cur ? 'aria-current="step"' : ''} title="${esc(s.name)}" aria-label="${esc(i === cur ? tf('dv_current_stage', { s: s.name }) : tf('dv_move_to_stage', { s: s.name }))}">${esc(s.name)}</button>`).join('')}</div>`;
  }
  function headHtml() {
    const d = S.d, st = stage(), o = owner(), stages = pipe().stages, pos = stages.findIndex(s => s.id === d.stage_id) + 1;
    const last = S.acts[0]?.created_at || d.updated_at;
    const k = (label, val, foot) => `<div class="dd-kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${val}</div><div class="kpi-foot">${foot}</div></div>`;
    return `<div class="dd-stepper-wrap">${stages.length ? stepperHtml() : `<span class="muted">${esc(t('intg_no_stages_in_pipeline'))}</span>`}</div>
      <div class="dd-kpis">
        ${k(esc(t('dv_deal_value')), ie('value', `<span class="tnum">${d.value != null ? fmtEUR(d.value) : dvNotSet()}</span>`, t('lbl_deal_value')), esc(pipe().name))}
        ${k(esc(t('lbl_stage')), `<button class="dd-ie dd-ie-menu" data-act="stage-menu" aria-haspopup="menu" aria-label="${esc(t('dv_change_stage'))}"><span class="dd-ie-v">${st ? esc(st.name) : esc(t('not_set'))}</span>${icon('chevron-down', 'ic-sm')}</button>`, st ? esc(tf('dv_stage_pos', { a: pos, b: stages.length })) : '')}
        ${k(esc(t('chip_urgency')), ie('urgency', d.urgency > 0 ? urgencyBadge(d.urgency) : dvNotSet(), t('chip_urgency'), true), esc(t('dv_shown_on_board')))}
        ${k(esc(t('chip_owner')), `<button class="dd-ie dd-ie-menu dd-owner" data-act="owner" aria-haspopup="menu" aria-label="${esc(t('dv_change_owner'))}">${o ? avatar(o.name, 'sm') : ''}<span class="dd-ie-v">${o ? esc(o.name) : esc(t('unassigned'))}</span>${icon('chevron-down', 'ic-sm')}</button>`, o ? esc(o.email || '') : '')}
        ${k(esc(t('dv_last_activity')), `<span>${esc(last ? agoDays(last) : t('dv_never'))}</span>`, esc(dvPlural(S.acts.length, 'dv_one_logged_activity', 'dv_n_logged_activities')))}
      </div>`;
  }

  /* ----- html: main ----- */
  function tabsHtml() {
    const openTasks = S.tasks.filter(x => x.status !== dvDoneKey()).length;
    const T = [['overview', t('dv_tab_overview'), null], ['activity', t('dv_tab_activity'), S.acts.length], ['tasks', t('tab_tasks'), openTasks]];
    return `<div class="tabs" role="tablist" aria-label="${esc(t('dv_deal_sections'))}">${T.map(([id, label, n]) => `<button class="tab" role="tab" data-act="tab" data-tab="${id}" aria-selected="${S.tab === id}" tabindex="${S.tab === id ? 0 : -1}">${esc(label)}${n ? `<span class="badge">${n}</span>` : ''}</button>`).join('')}</div>`;
  }
  function miniTasks() {
    const list = S.tasks.filter(x => x.status !== dvDoneKey()).sort((a, b) => (a.due_date || '9') < (b.due_date || '9') ? -1 : 1).slice(0, 3);
    return `<section class="dd-mini" aria-label="${esc(t('dv_next_tasks'))}"><div class="dd-mini-head"><span>${esc(t('dv_next_tasks'))}</span><button class="btn btn-ghost btn-sm" data-act="goto" data-tab="tasks">${esc(t('dv_view_all'))}</button></div>
      ${list.length ? list.map(x => `<div class="dd-mini-row"><div class="grow"><a class="dd-task-title" href="#" data-act="open-task" data-id="${x.id}">${esc(x.title)}</a><div class="dd-task-meta"><span class="${taskIsOverdue(x, false) ? 'dd-late' : ''}">${esc(dvDue(x.due_date, x.due_time, x.due_tz))}</span>${x.assigned_to_name ? avatar(x.assigned_to_name, 'sm') : ''}</div></div></div>`).join('')
        : `<div class="dd-mini-empty">${esc(t('dv_no_open_tasks'))} <button class="btn btn-ghost btn-sm" data-act="goto-task">${esc(t('tk_add_task'))}</button></div>`}</section>`;
  }
  function miniActs() {
    const list = S.acts.slice(0, 3);
    return `<section class="dd-mini" aria-label="${esc(t('dv_latest_activity'))}"><div class="dd-mini-head"><span>${esc(t('dv_latest_activity'))}</span><button class="btn btn-ghost btn-sm" data-act="goto" data-tab="activity">${esc(t('dv_view_all'))}</button></div>
      ${list.length ? list.map(a => { const kind = dvKindOf(a), ty = dvTypeOf(kind); return `<div class="dd-mini-row"><span class="tl-ic ${kind}">${icon(ty.icon)}</span><div class="grow" style="min-width:0"><div class="row-between"><b>${esc(t(ty.label))}${dvHubspotTagHtml(a, 'margin-left:6px')}</b><span class="muted" style="font-size:var(--fs-sm)" title="${esc(dvWhen(a.created_at))}">${esc(dvAgoHours(a.created_at))}</span></div><div class="dd-clamp">${dvActHtml(dvHubspotParts(a).content)}</div></div></div>`; }).join('')
        : `<div class="dd-mini-empty">${esc(t('dv_no_activity_yet_dot'))} <button class="btn btn-ghost btn-sm" data-act="goto" data-tab="activity">${esc(t('dv_log_activity'))}</button></div>`}</section>`;
  }
  function overviewHtml() {
    const c = contactOf();
    const hint = c ? '' : `<div class="dd-hint warn">${icon('info')}<span>${esc(t('dv_hint_no_contact_overview'))}</span></div>`;
    return `${hint}<div class="grid-2">${miniTasks()}${miniActs()}</div>`;
  }
  function hintHtml() {
    const c = contactOf();
    if (S.type === 'note') return '';
    if (!c) return `<div class="dd-hint warn">${icon('info')}<span>${esc(t('dv_hint_link_' + S.type))}</span></div>`;
    const who = `<b>${esc(c.name)}</b>`;
    if (S.type === 'call') return `<div class="dd-hint">${icon('phone')}<span class="grow">${who}${c.phone ? ', ' + esc(c.phone) : ''}</span>${c.phone ? `<a class="btn btn-secondary btn-sm" href="tel:${esc(dvDigits(c.phone))}">${esc(t('dv_open_dialer'))}</a>` : ''}</div>`;
    if (S.type === 'email') return `<div class="dd-hint">${icon('mail')}<span class="grow">${tf('dv_to_whom', { who })}${c.email ? ', ' + esc(c.email) : ''}</span>${c.email ? `<a class="btn btn-secondary btn-sm" href="mailto:${esc(c.email)}">${esc(t('dv_open_mail'))}</a>` : ''}</div>`;
    const wa = waLink(c.phone, c);
    return `<div class="dd-hint">${icon('message-circle')}<span class="grow">${who}${c.phone ? ', ' + esc(c.phone) : ''}</span>${wa ? `<a class="btn btn-secondary btn-sm" href="${esc(wa)}" target="_blank" rel="noopener">${esc(t('dv_open_whatsapp'))}</a>` : ''}</div>`;
  }
  function tlItem(a) {
    const kind = dvKindOf(a), ty = dvTypeOf(kind), editing = S.editAct === a.id;
    return `<div class="tl-item" data-aid="${a.id}"><span class="tl-ic ${kind}">${icon(ty.icon)}</span><div class="dd-tl-main">
      <div class="tl-head"><b>${esc(t(ty.label))}</b>${dvHubspotTagHtml(a, 'margin-right:6px')}${a.cancelled_at ? `<span class="badge badge-danger" style="margin-right:6px">${esc(t('act_cancelled'))}</span>` : ''}${a.bound_deal_id && a.bound_deal_id !== S.d.id ? `<span class="badge badge-outline" title="${esc(t('dv_logged_other_deal'))}" style="margin-right:6px">${esc(a.deal_title || t('dv_other_deal'))}</span>` : ''}${a.logged_by_name ? `<span class="muted">${esc(tf('dv_by_name', { name: a.logged_by_name }))}</span>` : ''}<span class="dd-tl-time muted" title="${esc(dvWhen(a.created_at))}">${esc(dvAgoHours(a.created_at))}</span>
        <span class="dd-tl-actions">${dvMeetingButtons(a)}<button class="iconbtn dd-ibtn" data-act="act-edit" data-id="${a.id}" aria-label="${esc(t('edit_entry'))}">${icon('pencil')}</button><button class="iconbtn dd-ibtn" data-act="act-del" data-id="${a.id}" aria-label="${esc(t('delete_entry'))}">${icon('trash')}</button></span></div>
      ${editing ? `<div class="dd-editor"><textarea class="textarea dv-grow" id="dd-act-edit" data-esc rows="3" aria-label="${esc(t('edit_entry'))}">${esc(S.editText)}</textarea>
          <div class="row-between">${ntplButtonHtml('dd-act-edit')}<span class="row">${dvSaveStateHtml('dd-act-state', S.editSave)}<button class="btn btn-secondary btn-sm" data-act="act-cancel">${esc(t('btn_cancel'))}</button><button class="btn btn-primary btn-sm" data-act="act-save" data-id="${a.id}">${esc(t('btn_save'))}</button></span></div></div>`
        : `<div class="tl-text dd-pre" data-note="${a.id}" title="${esc(t('click_to_edit'))}">${dvListPreviewHtml(a)}</div>${dvNoteMoreHtml(a)}${dvJoinRow(a)}`}</div></div>`;
  }
  function activityHtml() {
    const ty = dvTypeOf(S.type), all = S.acts, list = S.filter ? all.filter(a => dvKindOf(a) === S.filter) : all, c = contactOf();
    return `<form class="dd-compose" id="dd-compose" novalidate aria-label="${esc(t('dv_log_activity'))}">
        <div class="row-between"><div class="seg" role="group" aria-label="${esc(t('dv_activity_type'))}">${DV_ACT_TYPES.map(x => `<button type="button" data-act="ctype" data-type="${x.id}" aria-pressed="${S.type === x.id}">${icon(x.icon, 'ic-sm')}${esc(t(x.label))}</button>`).join('')}</div></div>
        ${hintHtml()}
        <div class="field"><label class="sr-only" for="dd-compose-text">${esc(tf('dv_compose_text_lbl', { type: t(ty.label) }))}</label>
          <textarea class="textarea" id="dd-compose-text" rows="3" placeholder="${esc(t(ty.ph))}" ${c ? '' : 'disabled'} ${S.textErr ? 'aria-invalid="true"' : ''}>${esc(S.text)}</textarea>
          <div class="error-text" id="dd-compose-err" role="alert">${esc(S.textErr)}</div></div>
        <div class="row-between"><span class="help">${esc(c ? tf('dv_logged_as_on', { user: currentUser?.name || '', contact: c.name }) : tf('dv_logged_as', { user: currentUser?.name || '' }))} ${esc(t('dv_ctrl_enter'))}</span><span class="row">${ntplButtonHtml('dd-compose-text', !c)}<button class="btn btn-primary btn-sm" type="submit" ${c ? '' : 'disabled'}>${esc(t(ty.verb))}</button></span></div></form>
      <div class="dd-bar"><button class="chip ${S.filter ? 'on' : ''}" data-act="tlfilter" aria-haspopup="menu">${esc(t('chip_type'))}${S.filter ? ': ' + esc(t(dvTypeOf(S.filter).label)) : ''}${icon('chevron-down', 'ic-sm')}</button><button class="chip ${S.actsOnly ? 'on' : ''}" data-act="tlonly" type="button" aria-pressed="${S.actsOnly}" title="${esc(S.actsOnly ? t('dv_tlonly_on_title') : t('dv_tlonly_off_title'))}">${esc(S.actsOnly ? t('dv_show_all_notes') : t('dv_this_deal_only'))}</button>
        <span class="muted" style="font-size:var(--fs-sm)">${esc(S.filter ? tf('tk_n_of_total', { n: list.length, total: all.length }) : dvPlural(all.length, 'dv_one_entry', 'dv_n_entries'))}</span></div>
      ${list.length ? `<div class="timeline">${list.map(tlItem).join('')}</div>`
        : dvEmpty('activity', all.length ? t('dv_no_entries_type') : t('dv_no_activity_yet'), all.length ? t('dv_choose_type_or_clear') : c ? t('dv_log_to_start_deal') : t('dv_link_contact_first'), all.length ? `<button class="btn btn-secondary btn-sm" data-act="tlclear">${esc(t('dv_clear_filter'))}</button>` : '')}`;
  }
  function taskRow(x) {
    const done = x.status === dvDoneKey(), pr = DV_PRIO[x.priority] || DV_PRIO.medium, st = dvTaskStatuses().find(s => s.key === x.status), late = taskIsOverdue(x, done);
    return `<li class="dd-task ${done ? 'done' : ''}" data-tid="${x.id}"><label class="check"><input type="checkbox" data-toggle="${x.id}" ${done ? 'checked' : ''} aria-label="${esc(done ? t('tk_reopen_task') : t('tk_complete'))}: ${esc(x.title)}"></label>
      <div class="grow"><a class="dd-task-title" href="#" data-act="open-task" data-id="${x.id}">${esc(x.title)}</a>
        <div class="dd-task-meta"><span class="badge ${pr[1] ? 'badge-' + pr[1] : ''}">${esc(t(pr[0]))}</span>${st ? `<span>${esc(st.label)}</span>` : ''}<span class="dd-sep"></span><span class="${late ? 'dd-late' : ''}">${esc(done ? t('tk_done') : dvDue(x.due_date, x.due_time, x.due_tz))}</span></div></div>${x.assigned_to_name ? avatar(x.assigned_to_name, 'sm') : ''}</li>`;
  }
  function taskFormHtml() {
    const x = S.task;
    return `<form class="dd-taskform" id="dd-taskform" novalidate aria-label="${esc(t('dv_new_task'))}">
      <div class="field"><label class="label" for="dd-task-title">${esc(t('tk_col_task'))} <span class="req">*</span></label><input class="input" id="dd-task-title" name="title" value="${esc(x.title)}" placeholder="${esc(t('dv_task_title_ph'))}" autocomplete="off" ${S.taskErr ? 'aria-invalid="true"' : ''}><div class="error-text" role="alert">${esc(S.taskErr)}</div></div>
      <div class="field-row-3"><div class="field"><span class="label">${esc(t('chip_due'))}</span><label class="check" style="margin-top:8px"><input type="checkbox" name="due_on" id="dd-task-dueon" ${x.due_on ? 'checked' : ''}><span>${esc(t('dv_set_due'))}</span></label></div>
        <div class="field"><label class="label" for="dd-task-prio">${esc(t('tk_priority'))}</label><select class="select" id="dd-task-prio" name="priority">${Object.keys(DV_PRIO).map(p => `<option value="${p}" ${x.priority === p ? 'selected' : ''}>${esc(t(DV_PRIO[p][0]))}</option>`).join('')}</select></div>
        <div class="field"><label class="label" for="dd-task-owner">${esc(t('lbl_assignee'))}</label><select class="select" id="dd-task-owner" name="assigned_to"><option value="">${esc(t('unassigned'))}</option>${members.map(m => `<option value="${m.id}" ${String(x.assigned_to) === String(m.id) ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div></div>
      <div class="field-row-3 ${x.due_on ? '' : 'hidden'}" id="dd-task-duew"><div class="field"><label class="label" for="dd-task-due">${esc(t('dv_due_date'))}</label><input class="input" type="date" id="dd-task-due" name="due_date" value="${esc(x.due_date)}"><input class="input" type="time" id="dd-task-time" name="due_time" value="${esc(x.due_time || '')}" aria-label="${esc(t('dv_time'))}" style="margin-top:6px"></div></div>
      <div class="row" style="justify-content:flex-end"><button type="button" class="btn btn-secondary btn-sm" data-act="task-cancel">${esc(t('btn_cancel'))}</button><button type="submit" class="btn btn-primary btn-sm">${esc(t('tk_add_task'))}</button></div></form>`;
  }
  function tasksHtml() {
    const all = S.tasks, open = all.filter(x => x.status !== dvDoneKey()), done = all.filter(x => x.status === dvDoneKey());
    return `<div class="dd-bar"><div><b>${esc(tf('dv_n_open', { n: open.length }))}</b><span class="muted">, ${esc(tf('dv_n_done', { n: done.length }))}</span></div>
        ${S.addTask ? '' : `<button class="btn btn-secondary btn-sm" data-act="task-add">${icon('plus')}${esc(t('tk_add_task'))}</button>`}</div>
      ${S.addTask ? taskFormHtml() : ''}
      ${all.length ? `<ul class="list dd-tasks" aria-label="${esc(t('dv_tasks_linked_deal'))}">${open.concat(done).map(taskRow).join('')}</ul>`
        : S.addTask ? '' : dvEmpty('check-square', t('dv_no_tasks_deal'), t('dv_no_tasks_deal_sub'))}`;
  }
  function mainHtml() {
    const body = S.tab === 'activity' ? activityHtml() : S.tab === 'tasks' ? tasksHtml() : overviewHtml();
    return `${tabsHtml()}<div class="dd-panel" role="tabpanel" tabindex="0">${body}</div>`;
  }

  /* ----- html: side ----- */
  function detailsCard() {
    const d = S.d, st = stage(), o = owner(), row = (label, inner) => `<dt>${label}</dt><dd>${inner}</dd>`;
    const custom = dealFields.map(f => { const v = d.custom_data?.[f.field_key]; return row(esc(f.name), f.type === 'dropdown' ? ie('cf:' + f.field_key, v ? esc(v) : dvNotSet(), f.name, true) : ie('cf:' + f.field_key, v ? esc(v) : dvNotSet(), f.name)); }).join('');
    return `<section class="card" aria-label="${esc(t('dv_details'))}"><div class="card-header"><h2 class="card-title">${esc(t('dv_details'))}</h2><button class="btn btn-ghost btn-sm" data-act="edit-full">${icon('pencil')}${esc(t('dv_edit_all'))}</button></div>
      <div class="card-body"><dl class="kv" style="margin:0">
        ${row(esc(t('lbl_pipeline')), ie('pipeline', esc(pipe().name), t('lbl_pipeline'), true))}
        ${row(esc(t('lbl_stage')), `<button class="dd-ie dd-ie-menu" data-act="stage-menu" aria-haspopup="menu" aria-label="${esc(t('dv_change_stage'))}"><span class="dd-ie-v">${st ? `<span class="stage-pill"><i style="background:${esc(st.color)}"></i>${esc(st.name)}</span>` : dvNotSet()}</span>${icon('chevron-down', 'ic-sm')}</button>`)}
        ${row(esc(t('chip_urgency')), ie('urgency', d.urgency > 0 ? urgencyBadge(d.urgency) : dvNotSet(), t('chip_urgency'), true))}
        ${row(esc(t('chip_owner')), `<button class="dd-ie dd-ie-menu" data-act="owner" aria-haspopup="menu" aria-label="${esc(t('dv_change_owner'))}"><span class="dd-ie-v">${o ? esc(o.name) : `<span class="muted">${esc(t('unassigned'))}</span>`}</span>${icon('chevron-down', 'ic-sm')}</button>`)}
        ${row(esc(t('created_lbl')), `<span>${esc(fmtDate(d.created_at))}</span>`)}
        ${row(esc(t('updated_lbl')), `<span>${esc(agoDays(d.updated_at || d.created_at))}</span>`)}
        ${custom}
      </dl></div></section>`;
  }
  // The contact's box lists every detail and folds to the short lines (S.ctOpen, DEAL_CONTACT_CHANGES); the
  // supplier's box is the short one, as it was.
  const personHtml = c => `${avatar(c.name, 'lg')}<div class="grow" style="min-width:0"><a class="dd-pname truncate" style="display:block" href="#" data-act="open-contact" data-id="${c.id}">${esc(c.name)}</a><div class="muted truncate">${esc(c.company || '')}</div></div>`;
  function personCard({ title, c, kind, emptyTitle, emptyText, addLabel }) {
    const all = kind === 'contact' && !!c, open = all && S.ctOpen;
    const menu = `<button class="iconbtn" style="width:28px;height:28px" data-act="${kind}-menu" aria-label="${esc(c ? tf('dv_change_x', { x: dvLower(title) }) : tf('dv_add_x', { x: dvLower(title) }))}" aria-haspopup="menu">${icon('ellipsis')}</button>`;
    const fold = all ? `<button class="iconbtn" style="width:28px;height:28px" id="dd-ct-fold" data-act="contact-fold" aria-expanded="${open}" aria-controls="dd-ct-all" aria-label="${esc(t(open ? 'dv_ct_show_less' : 'dv_ct_show_all'))}" title="${esc(t(open ? 'dv_ct_show_less' : 'dv_ct_show_all'))}">${icon(open ? 'chevron-up' : 'chevron-down')}</button>` : '';
    const head = `<div class="card-header"><h2 class="card-title">${esc(title)}</h2>${all ? `<span class="row" style="gap:2px">${fold}${menu}</span>` : menu}</div>`;
    if (!c) return `<section class="card" aria-label="${esc(title)}">${head}${dvEmpty(kind === 'contact' ? 'users' : 'truck', emptyTitle, emptyText, `<button class="btn btn-secondary btn-sm" data-act="${kind}-menu">${icon('plus')}${esc(addLabel)}</button>`)}</section>`;
    const lines = `<div class="dd-lines">${c.email ? `<div>${icon('mail')}<a href="mailto:${esc(c.email)}">${esc(c.email)}</a></div>` : ''}${c.phone ? `<div>${icon('phone')}<a href="tel:${esc(dvDigits(c.phone))}">${esc(c.phone)}</a></div>` : ''}
        ${c.assigned_to_name ? `<div>${icon('users')}<span>${esc(c.assigned_to_name)}</span></div>` : ''}</div>`;
    return `<section class="card${all ? ' dd-ct' : ''}"${all ? ` data-contact="${c.id}"` : ''} aria-label="${esc(title)}">${head}<div class="card-body">
      <div class="dd-person"${all ? ' id="dd-ct-person"' : ''}>${personHtml(c)}</div>
      ${all ? `<div id="dd-ct-all">${open ? dvContactAllHtml(c, ie) : lines}</div>` : lines}</div>
      <div class="card-footer"><button class="btn btn-secondary btn-sm" data-act="open-contact" data-id="${c.id}">${esc(kind === 'contact' ? t('open_contact') : tf('open_supplier', { name: dvLower(dvSupplierWord()) }))}${icon('chevron-right', 'ic-sm')}</button></div></section>`;
  }
  function listingCard() {
    const ls = S.d.objects || [], word = dvObjectWord(ls.length);
    const available = objects.filter(o => !ls.some(l => l.id === o.id));
    return `<section class="card" aria-label="${esc(word)}"><div class="card-header"><h2 class="card-title">${esc(dvObjectWord(2))}</h2><button class="btn btn-ghost btn-sm" data-act="object-add" aria-haspopup="menu" ${available.length ? '' : 'disabled'}>${icon('plus')}${esc(t('add_btn'))}</button></div>
      ${ls.length ? `<div class="card-body">${ls.map(l => { const rows = objectFields.filter(f => l.custom_data?.[f.field_key]).slice(0, 3); return `<div class="dd-lst"><div class="row-between" style="align-items:flex-start"><a class="dd-lst-name" href="#" data-act="open-object" data-id="${l.id}">${esc(l.name)}</a><button class="iconbtn dd-ibtn" data-act="object-rm" data-id="${l.id}" aria-label="${esc(tf('dv_unlink_x', { name: l.name }))}">${icon('x')}</button></div>
        ${rows.length ? `<div class="dd-stat">${rows.map(f => `<div>${esc(f.name)}<b>${esc(String(l.custom_data[f.field_key]))}</b></div>`).join('')}</div>` : ''}</div>`; }).join('')}</div>`
        : dvEmpty('building', tf('dv_no_xs_linked', { x: dvLower(dvObjectWord(2)) }), available.length ? tf('dv_link_object_sub', { one: dvLower(dvObjectWord(1)), many: dvObjectWord(2) }) : tf('dv_add_objects_first', { many: dvLower(dvObjectWord(2)), page: dvObjectWord(2) }))}</section>`;
  }
  function sideHtml() {
    return detailsCard()
      + personCard({ title: t('lbl_contact'), c: contactOf(), kind: 'contact', emptyTitle: t('dv_no_contact_linked'), emptyText: t('dv_link_contact_sub'), addLabel: t('dv_add_contact') })
      + personCard({ title: dvSupplierWord(), c: supplierOf(), kind: 'supplier', emptyTitle: tf('dv_no_x_linked', { x: dvLower(dvSupplierWord()) }), emptyText: t('dv_supplier_empty_sub'), addLabel: tf('dv_add_x', { x: dvLower(dvSupplierWord()) }) })
      + listingCard();
  }

  /* ----- rendering ----- */
  const m = ui.modal({ title: 'Deal', size: 'xl', body: `<div class="dd" id="dd-root"><div id="dd-top"></div><section class="card dd-head" id="dd-head" aria-label="${esc(t('dv_deal_summary'))}"></section>
      <div class="split split-2-1"><section class="card dd-main" id="dd-main"></section><div class="dd-side" id="dd-side"></div></div></div>`,
    beforeClose: () => leave(),
    // a close that did not ask (the deal was deleted, say) still sends a note that is open, as far as it can
    onClose: () => { dvGuards.delete(guard); if (S.saver) S.saver.done(); if (dvDeal === inst) dvDeal = null; opts.onClose && opts.onClose(); } });
  m.el.querySelector('.modal').classList.add('dd-modal');
  const root = m.el.querySelector('#dd-root'), R = sel => root.querySelector(sel);
  function keep(fn) {
    const a = document.activeElement, id = a && a.id && root.contains(a) ? a.id : null;
    const s = a && id && typeof a.selectionStart === 'number' ? [a.selectionStart, a.selectionEnd] : null;
    fn();
    if (id) { const n = document.getElementById(id); if (n) { n.focus(); if (s && n.setSelectionRange) try { n.setSelectionRange(s[0], s[1]); } catch (e) { /* not a text field */ } } }
  }
  // The top, the head and the side hold the values that are edited in place: they are drawn with dvMorph — a node
  // that did not change stays the node it is (a click under way on the next value lands), and a box a value is
  // being typed into is left alone (drawing it away would end the typing and, in Chrome, save what was typed so
  // far). The Contact box is replaced as a whole only when the deal has another contact (its data-contact).
  // The main part has the forms; it is written as before.
  function render(parts = 'top head main side') {
    if (S.gone) return;
    keep(() => {
      if (parts.includes('top')) dvMorph(R('#dd-top'), topHtml());
      if (parts.includes('head')) dvMorph(R('#dd-head'), headHtml());
      if (parts.includes('main')) R('#dd-main').innerHTML = mainHtml();
      if (parts.includes('side')) dvMorph(R('#dd-side'), sideHtml());
    });
    const title = m.el.querySelector('.modal-title'); if (title) title.textContent = S.d.title;
    dvAutoGrow(R('#dd-act-edit'));   // a re-render rebuilds the editor, so re-fit it
  }

  /* ----- inline editing ----- */
  const FIELDS = {
    title: { label: t('lbl_deal_title'), size: 'title', get: () => S.d.title, parse: v => { v = v.trim(); return !v ? { error: t('dv_err_deal_title') } : v.length > 140 ? { error: t('dv_err_title_len') } : { v }; }, patch: v => ({ title: v }), msg: t('dv_title_updated') },
    value: { label: t('lbl_deal_value'), type: 'number', size: 'kpi', get: () => S.d.value == null ? '' : S.d.value, parse: v => { if (String(v).trim() === '') return { v: null }; const n = Number(v); return !isFinite(n) || n < 0 ? { error: t('dv_err_value_min') } : { v: Math.round(n * 100) / 100 }; }, patch: v => ({ value: v }), msg: t('dv_value_updated') },
  };
  // A value of the Contact box (ct:…). Its line alone is drawn again — at once with what was typed, and once more
  // if the server refuses it — never the whole side: the next value may already be open. A line that had the
  // focus (Enter, Esc) keeps it, so the next value is a Tab away; after a choice from a menu it gets it.
  function lineOf(el) {
    const at = el.closest('dd'), key = at && at.dataset.ctRow;
    return key ? (focus = false) => {
      const dd = $$('#dd-ct-all [data-ct-row]', root).find(x => x.dataset.ctRow === key), c = contactOf();   // found anew each time: the box may have been drawn again meanwhile
      if (!dd || !c) return;
      const had = focus || dd.contains(document.activeElement);
      dd.innerHTML = dvContactValueHtml(c, key, ie);
      if (had) dd.querySelector('button')?.focus();
    } : null;
  }
  // Saved on the CONTACT (dvContactSave). Besides the line: the person on top of the box and the board behind for a
  // name or company, the main part for what its hints show (name, email, phone). `focus`: the line takes the focus
  // when it is first drawn again (a choice from a menu leaves it nowhere) — not when a refusal arrives later: by
  // then the person may be typing the next value.
  async function commitContact(c, patch, msg, redraw, focus) {
    const saving = dvContactSave(c, patch);   // the new value stands in `c` from here on
    redraw(focus);
    const ok = await saving;
    if (S.gone) return;
    if (!ok) { redraw(false); if (!S.ctOpen) render('side'); return; }   // folded, there is no line: the short lines are drawn again
    if ('name' in patch || 'company' in patch) {
      if (S.d.contact_id === c.id) Object.assign(S.d, { contact_name: c.name, contact_company: c.company || null });
      const person = R('#dd-ct-person'); if (person && contactOf() === c) person.innerHTML = personHtml(c);
      dvRefreshDeals();
    }
    dvRefreshContacts();
    // a new name also stands in the box's write / call links (what a screen reader says of them): the side is drawn — in place, so nothing that is open or under a click is touched
    if ('name' in patch || 'email' in patch || 'phone' in patch) render('name' in patch ? 'main side' : 'main');
    if (msg) ui.toast(msg);
  }
  function startEdit(btn) {
    const key = btn.dataset.ie;
    if (key.startsWith('ct:')) {
      const c = contactOf(), redraw = lineOf(btn); if (!c || !redraw) return;
      const menu = btn.classList.contains('dd-ie-menu');
      return dvContactEdit(btn, key.slice(3), c, (patch, msg) => commitContact(c, patch, msg, redraw, menu), () => redraw(menu));
    }
    // Where the focus goes when a value of the deal is done. A menu leaves it nowhere: it goes back to the value the
    // menu was opened from (`chosen`). A box closed with the keyboard (Enter, Esc) had it: it goes back to that
    // value, so the next one is a Tab away (`typed`); a box left by a click elsewhere leaves the focus where the
    // person put it. The just-closed box is known by its data-done — another box that is open is not it.
    const part = btn.closest('#dd-top, #dd-head, #dd-side') || root;
    const chosen = () => { if (btn.isConnected) btn.focus(); };
    const typed = fn => (v, err) => { const mine = !!document.activeElement?.closest?.('.dd-ie-edit[data-done]'); fn(v, err); if (mine) $$('[data-ie]', part).find(x => x.dataset.ie === key)?.focus(); };
    if (key === 'urgency') return ui.select(btn, DEAL_URGENCY.map(u => ({ value: u.value, label: urgencyLabel(u) })), parseInt(S.d.urgency, 10) || 0, async v => {
      const prev = S.d.urgency; S.d.urgency = v; render(VALUES); chosen();
      const res = await api.patch(`/api/deals/${S.d.id}/urgency`, { urgency: v }); if (res?.error) { S.d.urgency = prev; render(VALUES); return ui.toast(res.error); }
      const row = deals.find(x => x.id === S.d.id); if (row) row.urgency = v; dvRefreshDeals(); ui.toast(t('dv_urgency_updated'));
    });
    if (key === 'pipeline') return ui.select(btn, pipelines.map(p => ({ value: p.id, label: p.name })), S.d.pipeline_id, v => { if (v === S.d.pipeline_id) return chosen(); const p = pipelines.find(x => x.id === v), s0 = p?.stages?.[0]; commit({ pipeline_id: v, stage_id: s0?.id || null }, tf('dv_moved_pipeline', { p: p?.name, s: s0?.name || t('dv_none_stage') }), { stage_name: s0?.name || null, stage_color: s0?.color || null }); chosen(); });
    if (key.startsWith('cf:')) {
      const fk = key.slice(3), f = dealFields.find(x => x.field_key === fk), cur = S.d.custom_data?.[fk] ?? '';
      const save = v => { if (v === null || v === cur) return render(VALUES); commit({ custom_data: { ...(S.d.custom_data || {}), [fk]: v } }, tf('dv_x_updated', { x: f?.name || t('dv_field') })); };
      if (f?.type === 'dropdown') return ui.select(btn, [{ value: '', label: t('not_set') }, ...(f.options || []).map(o => ({ value: o, label: o }))], cur, v => { save(v); chosen(); });
      const typeMap = { email: 'email', phone: 'tel', number: 'number', date: 'date', url: 'url' };
      return dvInlineEdit(btn, { value: cur, type: typeMap[f?.type] || 'text', label: f?.name || t('dv_field'), onSave: typed(save) });
    }
    const f = FIELDS[key]; if (!f) return;
    dvInlineEdit(btn, { value: f.get(), type: f.type || 'text', size: f.size, label: f.label, parse: f.parse, onSave: typed(v => { if (v === null) return render(VALUES); const patch = f.patch(v); if (Object.keys(patch).every(k => patch[k] === S.d[k])) return render(VALUES); commit(patch, f.msg); }) });
  }

  /* ----- actions ----- */
  function setTab(tab) { S.tab = tab; render('main'); const b = R(`[data-tab="${tab}"]`); b && b.focus(); }
  function quick(type) { S.type = type; S.textErr = ''; setTab('activity'); const ta = R('#dd-compose-text'); if (ta) { ta.focus(); ta.scrollIntoView({ block: 'nearest' }); } }
  async function submitCompose() {
    const text = S.text.trim(), ty = dvTypeOf(S.type), c = contactOf();
    if (!c) return;
    if (!text) { S.textErr = t('act_err_text'); render('main'); const ta = R('#dd-compose-text'); ta && ta.focus(); return; }
    const res = await api.post('/api/activities', { contact_id: c.id, deal_id: S.d.id, type: S.type, content: esc(text).replace(/\n/g, '<br>') });   // composed on this deal → bound to it
    if (res?.error) return ui.toast(res.error);
    S.text = ''; S.textErr = ''; await loadActs(); render('head main');
    ui.toast(tf('act_logged', { type: t(ty.label) })); const ta = R('#dd-compose-text'); ta && ta.focus();
  }
  // A note edited in place saves itself (dvNoteSaver). Opening another note saves the open one first and leaves it
  // open if that fails; Esc and Cancel put the note back to the text it had when the editor opened.
  const noteState = s => { S.editSave = s; dvSaveStateShow(R('#dd-act-state'), s); };
  function noteEnd() { if (S.saver) S.saver.stop(); S.saver = null; S.editAct = null; S.editText = ''; S.editSave = ''; }
  async function noteOpen(aid) {
    if (S.editAct === aid) return R('#dd-act-edit')?.focus();
    if (S.editAct && !(await noteSave())) return;
    const a = S.acts.find(x => x.id === aid); if (!a) return;
    S.editAct = a.id; S.editText = dvActText(a.content); S.editSave = ''; S.saver = dvNoteSaver(a.id, S.editText, noteState);
    render('main'); const ta = R('#dd-act-edit'); if (ta) { dvAutoGrow(ta); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  }
  async function noteSave() {
    const saver = S.saver; if (!saver || S.editBusy) return false;
    S.editBusy = true; const res = await saver.done(); S.editBusy = false;
    if (res.empty) { const ta = R('#dd-act-edit'); if (ta) { ta.setAttribute('aria-invalid', 'true'); ta.focus(); } return false; }
    if (res.error) { ui.toast(res.error); return false; }
    noteEnd(); if (res.sent) await loadActs(); render('main'); if (res.changed) ui.toast(t('entry_updated'));
    return true;
  }
  async function noteBack() {
    const saver = S.saver; if (!saver || S.editBusy) return;
    S.editBusy = true; const res = await saver.back(); S.editBusy = false;
    if (res.error) return ui.toast(res.error);
    noteEnd(); if (res.sent) await loadActs(); render('main');
  }
  // Leaving this window (NOTE_EDITOR_CHANGES Part 2): the open note is saved like a press on Save. The question comes
  // only for what cannot be saved — that save failed, the note is empty, or a new note is typed but not logged.
  // "Close without saving" drops exactly that; staying shows the field in question.
  async function leave() {
    while (S.editBusy) await new Promise(r => setTimeout(r, 30));   // a Save or Cancel that is under way finishes first
    const noteOk = !S.saver || await noteSave(), draft = !!S.text.trim();
    if (noteOk && !draft) return true;
    if (await dvConfirmUnsaved()) { noteEnd(); S.text = ''; return true; }
    if (!noteOk) S.filter = null;   // a type filter must not hide the note that is open
    S.tab = 'activity'; render('main');
    (R(noteOk ? '#dd-compose-text' : '#dd-act-edit') || R('#dd-compose-text'))?.focus();
    return false;
  }
  const guard = { leave, dirty: () => !!(S.saver && S.saver.dirty) || !!S.text.trim(), flush: () => { if (S.saver) S.saver.flush(); } };
  async function delAct(aid) {
    const a = S.acts.find(x => x.id === aid), refresh = async () => { await loadActs(); render('head main'); };
    const remove = async () => { const res = await api.del(`/api/activities/${aid}`); if (res?.error) return ui.toast(res.error); if (S.editAct === aid) noteEnd(); await refresh(); ui.toast(t('dv_entry_deleted')); };
    await dvDeleteActivityGuarded(a, contactOf()?.name, {
      plain: async () => { const ok = await ui.confirm({ title: t('dv_delete_entry_q'), message: t('dv_delete_entry_deal_msg'), confirmLabel: t('btn_delete'), danger: true }); if (ok) await remove(); },
      deleteOnly: remove, afterCancel: refresh,
    });
  }
  function reschedAct(aid) { const a = S.acts.find(x => x.id === aid); if (!a) return; openCalcomBooking({ reschedule: a, contact: contactOf() || { id: a.contact_id, name: a.contact_name }, dealId: S.d.id, onBooked: async () => { await loadActs(); render('head main'); } }); }
  function cancelAct(aid) { const a = S.acts.find(x => x.id === aid); if (!a) return; cancelCalcomMeeting(a, contactOf()?.name, async () => { await loadActs(); render('head main'); }); }
  async function del() {
    const ok = await ui.confirm({ title: t('delete_deal_q'), message: t('dv_delete_deal_msg'), confirmLabel: t('delete_deal'), danger: true }); if (!ok) return;
    const res = await api.del(`/api/deals/${S.d.id}`); if (res?.error) return ui.toast(res.error);
    S.gone = true; deals = deals.filter(x => x.id !== S.d.id); dvRefreshDeals(); m.close(); ui.toast(t('deal_deleted'));
  }
  async function duplicate() {
    const res = await api.post('/api/deals', payload({ title: tf('dv_copy_suffix', { title: S.d.title }) })); if (res?.error) return ui.toast(res.error);
    if (typeof loadDeals === 'function' && document.getElementById('page-deals')?.classList.contains('active')) await loadDeals();
    ui.toast(t('dv_deal_duplicated'), { action: { label: t('tk_open'), onClick: () => openDealDetail(res.id) } });
  }
  function moreMenu(anchor) {
    ui.menu(anchor, [
      { label: t('dv_edit_deal'), icon: 'pencil', onSelect: () => openDealForm({ deal: S.d, onSave: () => reload() }) },
      { label: t('dv_duplicate'), icon: 'copy', onSelect: duplicate },
      // a deal a workflow did not take in by itself is put into one by hand (journey.js, CUSTOMER_JOURNEY_CHANGES Part 4)
      ...(typeof journeyIncludeDeal === 'function' ? [{ label: t('jr_include'), icon: 'journey', onSelect: () => journeyIncludeDeal(S.d.id, S.d.title) }] : []),
      // everything the workflows did with this deal (journey-history.js, CUSTOMER_JOURNEY_CHANGES Part 15)
      ...(typeof openJourneyDealHistory === 'function' ? [{ label: t('jh_deal_menu'), icon: 'list', onSelect: () => openJourneyDealHistory(S.d.id, S.d.title) }] : []), { sep: true },
      { label: t('delete_deal'), icon: 'trash', danger: true, onSelect: del }], { align: 'right' });
  }
  function linkMenu(anchor, kind) {
    const list = kind === 'contact' ? S.contacts : S.suppliers, field = kind === 'contact' ? 'contact_id' : 'supplier_id', cur = S.d[field];
    const noun = kind === 'contact' ? t('lbl_contact') : dvSupplierWord(), word = dvLower(noun);
    const set = async v => { const ok = await commit({ [field]: v }, null, kind === 'contact' ? { contact_name: list.find(c => c.id === v)?.name || null, contact_company: list.find(c => c.id === v)?.company || null } : {}); if (!ok) return; if (kind === 'contact') { await loadActs(); render(); } ui.toast(v ? tf('dv_x_set_to', { x: noun, name: list.find(c => c.id === v)?.name }) : tf('dv_x_removed', { x: noun })); };
    ui.menu(anchor, [{ heading: cur ? tf('dv_change_x', { x: word }) : tf('dv_add_x', { x: word }) }, ...list.map(c => ({ label: c.company ? `${c.name}, ${c.company}` : c.name, checked: c.id === cur, onSelect: () => set(c.id) })),
      ...(cur ? [{ sep: true }, { label: tf('dv_remove_x', { x: word }), icon: 'x', danger: true, onSelect: () => set(null) }] : [])], { align: 'right' });
  }
  async function reload() { const fresh = await api.get(`/api/deals/${S.d.id}`); if (fresh && !fresh.error) { S.d = fresh; await loadActs(); render(); } }
  async function submitTask() {
    const x = S.task, title = x.title.trim();
    if (!title) { S.taskErr = t('dv_err_task_title'); render('main'); R('#dd-task-title')?.focus(); return; }
    const res = await api.post('/api/tasks', { title, status: dvFirstKey(), priority: x.priority, due_date: x.due_on ? (x.due_date || null) : null, due_time: x.due_on ? (x.due_time || null) : null, assigned_to: x.assigned_to || null, deal_id: S.d.id, contact_id: S.d.contact_id || null });
    if (res?.error) return ui.toast(res.error);
    S.addTask = false; S.taskErr = ''; S.task = { title: '', due_on: false, due_date: '', due_time: '', priority: 'medium', assigned_to: currentUser?.id || '' };
    S.tasks = (await dvAllTasks()).filter(t2 => t2.deal_id === S.d.id && !t2.parent_id); dvRefreshTasks(); render('main'); ui.toast(t('dv_task_added'));
  }

  const A = {
    tab: el => setTab(el.dataset.tab), goto: el => setTab(el.dataset.tab), 'goto-task': () => { setTab('tasks'); S.addTask = true; render('main'); R('#dd-task-title')?.focus(); },
    stage: el => move(+el.dataset.stage),
    // a choice from a menu leaves the focus nowhere: it goes back to the value the menu was opened from
    'stage-menu': el => ui.select(el, pipe().stages.map(s => ({ value: s.id, label: s.name })), S.d.stage_id, v => { move(v); if (el.isConnected) el.focus(); }),
    owner: el => ui.select(el, [{ value: null, label: t('unassigned') }, ...members.map(x => ({ value: x.id, label: x.name }))], S.d.assigned_to, v => { if (v !== S.d.assigned_to) commit({ assigned_to: v }, t('dv_owner_updated'), { assigned_to_name: members.find(x => x.id === v)?.name || null }); if (el.isConnected) el.focus(); }),
    qa: el => quick(el.dataset.type), more: el => moreMenu(el),
    book: () => openCalcomBooking({ dealId: S.d.id, contact: contactOf(), onBooked: async () => { await loadActs(); render('head main'); } }),
    ctype: el => { S.type = el.dataset.type; S.textErr = ''; render('main'); R(`[data-act="ctype"][data-type="${S.type}"]`)?.focus(); },
    tlfilter: el => ui.select(el, [{ value: null, label: t('dv_all_types') }, ...dvFilterTypes(S.acts, S.filter).map(x => ({ value: x.id, label: t(x.label), icon: x.icon }))], S.filter, v => { S.filter = v; render('main'); }),
    tlclear: () => { S.filter = null; render('main'); },
    'act-edit': el => noteOpen(+el.dataset.id),
    'act-cancel': () => noteBack(),
    'act-save': () => noteSave(),
    'act-del': el => delAct(+el.dataset.id), 'act-resched': el => reschedAct(+el.dataset.id), 'act-meeting-cancel': el => cancelAct(+el.dataset.id),
    'task-add': () => { S.addTask = true; S.taskErr = ''; render('main'); R('#dd-task-title')?.focus(); },
    'task-cancel': () => { S.addTask = false; S.taskErr = ''; render('main'); },
    'open-task': el => openTaskDrawer(+el.dataset.id, { onChange: async () => { S.tasks = (await dvAllTasks()).filter(t2 => t2.deal_id === S.d.id && !t2.parent_id); render('main'); } }),
    'contact-menu': el => linkMenu(el, 'contact'), 'supplier-menu': el => linkMenu(el, 'supplier'),
    'contact-fold': () => { S.ctOpen = !S.ctOpen; dvContactFoldKeep(!S.ctOpen); render('side'); },
    'contact-owner': el => { const c = contactOf(), redraw = lineOf(el); if (!c || !redraw) return; ui.select(el, [{ value: null, label: t('unassigned') }, ...members.map(x => ({ value: x.id, label: x.name }))], c.assigned_to ?? null, v => { if (v === (c.assigned_to ?? null)) return redraw(true); commitContact(c, { assigned_to: v }, t('dv_assignee_updated'), redraw, true); }); },
    'open-contact': async el => { if (!(await leave())) return; m.close(); openContactDetail(+el.dataset.id); },
    'open-object': async el => { if (!(await leave())) return; m.close(); if (typeof openObjectDetail === 'function') openObjectDetail(+el.dataset.id); },
    'object-add': el => { const available = objects.filter(o => !(S.d.objects || []).some(l => l.id === o.id)); ui.select(el, available.map(o => ({ value: o.id, label: o.name })), null, async v => { const res = await api.post(`/api/deals/${S.d.id}/objects`, { object_id: v }); if (res?.error) return ui.toast(res.error); S.d.objects = await api.get(`/api/deals/${S.d.id}/objects`); render('side'); ui.toast(tf('dv_x_linked', { x: dvObjectWord(1) })); }); },
    'object-rm': async el => { const res = await api.del(`/api/deals/${S.d.id}/objects/${+el.dataset.id}`); if (res?.error) return ui.toast(res.error); S.d.objects = await api.get(`/api/deals/${S.d.id}/objects`); render('side'); ui.toast(tf('dv_x_unlinked', { x: dvObjectWord(1) })); },
    'edit-full': () => openDealForm({ deal: S.d, onSave: () => reload() }),
  };
  on(root, 'click', '[data-act]', (e, el) => { const fn = A[el.dataset.act]; if (fn) { if (el.tagName === 'A') e.preventDefault(); fn(el); } });
  on(root, 'click', '[data-ie]', (e, el) => startEdit(el));
  on(root, 'change', '[data-toggle]', async (e, el) => {
    const x = S.tasks.find(y => y.id === +el.dataset.toggle), prev = x.status, to = el.checked ? dvDoneKey() : dvFirstKey();
    x.status = to; render('main');
    const res = await api.patch(`/api/tasks/${x.id}/status`, { status: to }); if (res?.error) { x.status = prev; render('main'); return ui.toast(res.error); }
    const row = tasks.find(y => y.id === x.id); if (row) row.status = to; dvRefreshTasks();
    ui.toast(to === dvDoneKey() ? t('tk_completed') : t('tk_reopened'));
  });
  on(root, 'input', '#dd-compose-text', (e, el) => { S.text = el.value; if (S.textErr) { S.textErr = ''; el.removeAttribute('aria-invalid'); const er = R('#dd-compose-err'); er && (er.textContent = ''); } });
  on(root, 'input', '#dd-act-edit', (e, el) => { S.editText = el.value; el.removeAttribute('aria-invalid'); dvAutoGrow(el); S.saver && S.saver.input(el.value); });
  // Same gestures as the contact panel: a click opens the editor, a double-click too; a click
  // that merely ends a text selection is ignored so the selection is not thrown away.
  const noteEdit = el => A['act-edit']({ dataset: { id: el.dataset.note } });
  on(root, 'click', '[data-note]', (e, el) => { if (e.target.closest('a')) return; if (!String(window.getSelection() || '')) noteEdit(el); });   // a link in a note is followed, not edited
  on(root, 'dblclick', '[data-note]', (e, el) => { if (!e.target.closest('a')) noteEdit(el); });
  on(root, 'click', '[data-note-full]', (e, el) => dvOpenNote(S.acts.find(x => x.id === +el.dataset.noteFull)));   // a long note, whole (Part 9)
  on(root, 'keydown', '#dd-act-edit', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); noteBack(); }
    // Enter is a new line. Ctrl/Cmd+Enter saves by clicking Save, so the one-press lock (core.js) applies.
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); R('[data-act="act-save"]')?.click(); }
  });
  on(root, 'input', '#dd-taskform [name]', (e, el) => { S.task[el.name] = el.type === 'checkbox' ? el.checked : el.value; if (el.name === 'title' && S.taskErr) { S.taskErr = ''; el.removeAttribute('aria-invalid'); } });
  on(root, 'change', '#dd-taskform [name]', (e, el) => { S.task[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    // the due tick box: on → prefill today + 3h and show the fields; off → clear and hide
    if (el.name === 'due_on') { if (el.checked) { const dd = dvDefaultDue(); S.task.due_date = dd.date; S.task.due_time = dd.time; } else { S.task.due_date = ''; S.task.due_time = ''; } render('main'); R('#dd-task-due')?.focus(); } });
  on(root, 'submit', '#dd-compose', e => { e.preventDefault(); submitCompose(); });
  // "This deal only": the filter is applied by the server (?deal_id= vs ?contact_id=), so toggling reloads.
  on(root, 'click', '[data-act="tlonly"]', async () => { S.actsOnly = !S.actsOnly; await loadActs(); render('head main'); });
  on(root, 'submit', '#dd-taskform', e => { e.preventDefault(); submitTask(); });
  on(root, 'keydown', '#dd-compose-text', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submitCompose(); } });
  on(root, 'keydown', '[role="tab"]', (e, el) => { const ids = ['overview', 'activity', 'tasks'], i = ids.indexOf(el.dataset.tab); let n = -1; if (e.key === 'ArrowRight') n = (i + 1) % ids.length; else if (e.key === 'ArrowLeft') n = (i + ids.length - 1) % ids.length; if (n >= 0) { e.preventDefault(); setTab(ids[n]); } });
  const inst = { close: () => m.close(), reload, leave };
  dvDeal = inst; dvGuards.add(guard); render();
  return inst;
}

/* ══════════════════════════════════════════════════════════════════════════
   CONTACT DETAIL — reference contacts.js detail, in the side panel or a pop window
   ══════════════════════════════════════════════════════════════════════════ */
async function openContactDetail(id, opts = {}) {
  // the side panel is reused per contact: the view in it saves its note first and may ask to stay (NOTE_EDITOR_CHANGES Part 2)
  if (dvUsesPanel(opts) && !(await dvLeavePanel())) return;
  await Promise.all([ensureFields(), ensureMembers()]);
  const [c, contactDeals, allTasks, calStatus, contactDocs] = await Promise.all([api.get(`/api/contacts/${id}`), api.get(`/api/deals?contact_id=${id}`), dvAllTasks(), dvCalcomStatus(), api.get(`/api/contacts/${id}/documents`)]);
  if (!c || c.error) { ui.toast(t('dv_contact_gone')); return; }
  if (!pipelines.length) pipelines = await api.get('/api/pipelines');
  const sup = c.contact_type === 'supplier', noun = sup ? dvSupplierWord() : t('lbl_contact'), one = dvLower(noun);   // `one` sits inside sentences: lower case in English, capital in German
  const S = { calcom: calStatus, c, deals: Array.isArray(contactDeals) ? contactDeals : [], tasks: allTasks.filter(x => x.contact_id === id && !x.parent_id), docs: Array.isArray(contactDocs) ? contactDocs : [], tab: 'overview', draft: { type: 'note', text: '', err: false, filter: 'all' }, editAct: null, editText: '', editSave: '', saver: null, editBusy: false };
  const acts = () => S.c.activities || [];
  const stageOfDeal = d => (pipelines.find(p => p.id === d.pipeline_id)?.stages || []).find(s => s.id === d.stage_id);
  const sumVal = a => a.reduce((s, d) => s + (Number(d.value) || 0), 0);
  const tel = () => dvDigits(S.c.phone).length >= 6 ? 'tel:' + dvDigits(S.c.phone) : null;
  const wa = () => waLink(S.c.phone, S.c);
  const payload = patch => ({ name: S.c.name, company: S.c.company, email: S.c.email, phone: S.c.phone, assigned_to: S.c.assigned_to, custom_data: S.c.custom_data || {}, contact_type: S.c.contact_type, ...patch });
  async function commit(patch, msg) {
    const prev = {}; Object.keys(patch).forEach(k => prev[k] = S.c[k]); Object.assign(S.c, patch);
    const res = await api.put(`/api/contacts/${id}`, payload(patch)); if (res?.error) { Object.assign(S.c, prev); render(); return ui.toast(t(res.code === 'email_taken' ? 'cf_err_email_taken' : 'cf_err_save')); }
    if ('assigned_to' in patch) S.c.assigned_to_name = members.find(x => x.id === patch.assigned_to)?.name || null;
    const row = contacts.find(x => x.id === id); if (row) Object.assign(row, patch, { assigned_to_name: S.c.assigned_to_name });
    dvRefreshContacts(); render(); if (msg) ui.toast(msg);
  }

  /* ----- html ----- */
  const editable = (key, lbl) => {
    const v = key.startsWith('cf:') ? S.c.custom_data?.[key.slice(3)] : S.c[key], shown = v ? esc(String(v)) : dvNotSet();
    const ext = key === 'email' && v ? `<a class="ct-ext" href="mailto:${esc(v)}" aria-label="${esc(tf('dv_email_x_aria', { name: S.c.name }))}" title="${esc(t('dv_send_email'))}">${icon('mail')}</a>` : key === 'phone' && tel() ? `<a class="ct-ext" href="${esc(tel())}" aria-label="${esc(tf('dv_call_x_aria', { name: S.c.name }))}" title="${esc(t('act_call'))}">${icon('phone')}</a>` : '';
    return `<div class="ct-f"><dt>${esc(lbl)}</dt><dd><button class="ct-edit" data-edit="${esc(key)}" title="${esc(t('click_to_edit'))}"><span>${shown}</span>${icon('pencil', 'ic-sm')}</button>${ext}</dd></div>`;
  };
  const actItem = a => {
    const kind = dvKindOf(a), ty = dvTypeOf(kind), editing = S.editAct === a.id;
    return `<div class="tl-item" data-aid="${a.id}"><span class="tl-ic ${kind}">${icon(ty.icon)}</span><div class="dd-tl-main"><div class="tl-head"><b>${esc(t(ty.label))}</b>${dvHubspotTagHtml(a, 'margin-left:6px')}${a.cancelled_at ? `<span class="badge badge-danger" style="margin-left:6px">${esc(t('act_cancelled'))}</span>` : ''}${a.deal_title ? `<span class="badge badge-outline" title="${esc(t('dv_logged_on_deal'))}" style="margin-left:6px">${esc(a.deal_title)}</span>` : ''}<span class="muted" style="font-size:var(--fs-sm)">${a.logged_by_name ? esc(tf('dv_by_name', { name: a.logged_by_name })) : ''}</span><span class="muted" style="margin-left:auto;font-size:var(--fs-sm)" title="${esc(dvWhen(a.created_at))}">${esc(dvAgoHours(a.created_at))}</span>
      <span class="dd-tl-actions">${dvMeetingButtons(a)}<button class="iconbtn dd-ibtn" data-act="act-edit" data-id="${a.id}" aria-label="${esc(t('edit_entry'))}">${icon('pencil')}</button><button class="iconbtn dd-ibtn" data-act="act-del" data-id="${a.id}" aria-label="${esc(t('delete_entry'))}">${icon('trash')}</button></span></div>
      ${editing ? `<div class="dd-editor"><textarea class="textarea dv-grow" id="ct-aedit" data-esc rows="3" aria-label="${esc(t('edit_entry'))}">${esc(S.editText)}</textarea>
          <div class="row-between"><span class="row">${ntplButtonHtml('ct-aedit')}<span class="help">${esc(t('ctrl_enter_saves_esc_cancels'))}</span></span><span class="row">${dvSaveStateHtml('ct-astate', S.editSave)}<button class="btn btn-secondary btn-sm" type="button" data-act="act-cancel">${esc(t('btn_cancel'))}</button><button class="btn btn-primary btn-sm" type="button" data-act="act-save">${esc(t('btn_save'))}</button></span></div></div>`
        : `<div class="tl-text dd-pre" data-note="${a.id}" title="${esc(t('click_to_edit'))}">${dvListPreviewHtml(a)}</div>${dvNoteMoreHtml(a)}${dvJoinRow(a)}`}</div></div>`;
  };
  const taskRow = x => { const done = x.status === dvDoneKey(), pr = DV_PRIO[x.priority] || DV_PRIO.medium, late = taskIsOverdue(x, done);
    return `<li class="list-item"><label class="check round"><input type="checkbox" data-task-toggle="${x.id}" aria-label="${esc(done ? tf('dv_mark_not_done', { title: x.title }) : tf('dv_mark_done', { title: x.title }))}" ${done ? 'checked' : ''}></label>
      <div class="grow"><a class="ct-task-title ${done ? 'done' : ''}" href="#" data-act="open-task" data-id="${x.id}">${esc(x.title)}</a>${x.deal_title ? `<div class="muted truncate" style="font-size:var(--fs-sm)">${esc(x.deal_title)}</div>` : ''}</div>
      ${done ? `<span class="badge badge-success">${esc(t('tk_done'))}</span>` : late ? `<span class="badge badge-danger">${esc(dvDue(x.due_date, x.due_time, x.due_tz))}</span>` : `<span class="muted" style="font-size:var(--fs-sm);white-space:nowrap">${esc(dvDue(x.due_date, x.due_time, x.due_tz))}</span>`}
      <span class="badge ${pr[1] ? 'badge-' + pr[1] : ''}">${esc(t(pr[0]))}</span>${x.assigned_to_name ? avatar(x.assigned_to_name, 'sm') : ''}</li>`; };
  function overviewPanel() {
    const a = acts().slice(0, 3), open = S.tasks.filter(x => x.status !== dvDoneKey()).slice(0, 3);
    return `<div class="ct-sec"><div class="ct-sec-head"><div class="section-title">${esc(tf('dv_x_information', { x: noun }))}</div><span class="help">${esc(t('dv_click_value_hint'))}</span></div>
      <dl class="ct-fgrid">${editable('name', t('lbl_your_name'))}${editable('company', t('lbl_company'))}${editable('email', t('lbl_email'))}${editable('phone', t('lbl_phone'))}${fields.map(f => editable('cf:' + f.field_key, f.name)).join('')}
        <div class="ct-f"><dt>${esc(t('chip_owner'))}</dt><dd><button class="ct-edit" data-edit="owner" aria-haspopup="menu" title="${esc(t('dv_change_owner'))}"><span class="row" style="gap:8px">${S.c.assigned_to_name ? avatar(S.c.assigned_to_name, 'sm') + esc(S.c.assigned_to_name) : `<span class="muted">${esc(t('unassigned'))}</span>`}</span>${icon('chevron-down', 'ic-sm')}</button></dd></div></dl></div>
      <div class="ct-sec"><div class="ct-sec-head"><div class="section-title">${esc(t('dv_latest_activity'))}</div>${a.length ? `<button class="btn btn-ghost btn-sm" data-act="tab" data-tab="activity">${esc(t('dv_view_all'))}</button>` : ''}</div>
        ${a.length ? `<div class="timeline">${a.map(actItem).join('')}</div>` : `<div class="muted">${esc(t('dv_no_activity_logged'))} <button class="btn btn-ghost btn-sm" data-act="tab" data-tab="activity" style="height:auto;padding:0 2px;color:var(--link)">${esc(t('dv_log_first'))}</button></div>`}</div>
      <div class="ct-sec"><div class="ct-sec-head"><div class="section-title">${esc(t('tk_kpi_open'))}</div>${open.length ? `<button class="btn btn-ghost btn-sm" data-act="tab" data-tab="tasks">${esc(t('dv_view_all'))}</button>` : ''}</div>
        ${open.length ? `<ul class="list" style="margin:0 -18px">${open.map(taskRow).join('')}</ul>` : `<div class="muted">${esc(tf('dv_no_open_tasks_for', { noun: one }))}</div>`}</div>`;
  }
  function activityPanel() {
    const d = S.draft, all = acts(), list = d.filter === 'all' ? all : all.filter(a => dvKindOf(a) === d.filter);
    return `<form class="ct-compose" id="ct-compose" novalidate aria-label="${esc(t('dv_log_activity'))}">
        <div class="seg" role="group" aria-label="${esc(t('dv_activity_type'))}">${DV_ACT_TYPES.map(x => `<button type="button" data-atype="${x.id}" aria-pressed="${d.type === x.id}">${icon(x.icon, 'ic-sm')}${esc(t(x.label))}</button>`).join('')}</div>
        <div class="field"><textarea class="textarea" id="ct-atext" aria-label="${esc(t('dv_activity_details'))}" placeholder="${esc(d.type === 'note' ? tf('dv_ph_note_about', { name: S.c.name.split(' ')[0] }) : t('dv_ph_discussed'))}" ${d.err ? 'aria-invalid="true"' : ''}>${esc(d.text)}</textarea><div class="error-text" id="ct-aerr" ${d.err ? '' : 'hidden'}>${esc(t('act_err_text'))}</div></div>
        <div class="ct-compose-foot"><span class="help">${esc(t('dv_ctrl_enter'))}</span><span class="row">${ntplButtonHtml('ct-atext')}<button class="btn btn-primary btn-sm" type="submit">${esc(t(dvTypeOf(d.type).verb))}</button></span></div></form>
      <div class="ct-tl-head"><div class="section-title" style="margin:0">${esc(t('dv_activity_timeline'))}</div><select class="select select-sm" id="ct-afilter" aria-label="${esc(t('dv_filter_activity'))}">${[['all', t('dv_all_types')], ...dvFilterTypes(all, d.filter).map(x => [x.id, t('dv_filter_' + x.id)])].map(o => `<option value="${o[0]}" ${d.filter === o[0] ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></div>
      ${list.length ? `<div class="timeline">${list.map(actItem).join('')}</div>` : dvEmpty('activity', all.length ? t('dv_no_activity_type') : t('dv_no_activity_yet'), all.length ? t('dv_choose_type_above') : t('dv_log_to_start_contact'))}`;
  }
  function dealsPanel() {
    const ds = [...S.deals].sort((a, b) => (Number(b.value) || 0) - (Number(a.value) || 0));
    return `<div class="row-between" style="padding:14px 18px;border-bottom:1px solid var(--divider)"><span class="muted">${dvPlural(ds.length, 'dv_one_deal', 'n_deals')}</span><button class="btn btn-secondary btn-sm" data-act="add-deal">${icon('plus')}${esc(t('add_deal'))}</button></div>
      ${ds.length ? `<div style="overflow:auto"><table class="table"><thead><tr><th>${esc(t('lbl_deal'))}</th><th>${esc(t('lbl_stage'))}</th><th class="num-col">${esc(t('lbl_deal_value'))}</th><th>${esc(t('chip_owner'))}</th></tr></thead><tbody>
        ${ds.map(d => { const st = stageOfDeal(d); return `<tr class="clickable" data-act="open-deal" data-id="${d.id}"><td style="max-width:280px"><a class="ct-name truncate" style="display:block" href="#" data-act="open-deal" data-id="${d.id}">${esc(d.title)}</a></td><td>${st ? `<span class="stage-pill"><i style="background:${esc(st.color)}"></i>${esc(st.name)}</span>` : dvNotSet()}</td><td class="num-col tnum strong">${d.value != null ? fmtEUR(d.value) : '<span class="muted">—</span>'}</td><td>${d.assigned_to_name ? `<div class="row" style="gap:8px">${avatar(d.assigned_to_name, 'sm')}<span>${esc(d.assigned_to_name.split(' ')[0])}</span></div>` : '<span class="muted">—</span>'}</td></tr>`; }).join('')}</tbody></table></div>
        <div class="card-footer row-between"><span class="muted">${dvPlural(ds.length, 'dv_one_deal', 'n_deals')}</span><span class="tnum">${esc(t('dv_total_value'))} <b>${fmtEUR(sumVal(ds))}</b></span></div>`
      : dvEmpty('deals', t('no_deals_yet'), tf('dv_deals_linked_here', { noun: one }), `<button class="btn btn-secondary" data-act="add-deal">${icon('plus')}${esc(t('add_deal'))}</button>`)}`;
  }
  function tasksPanel() {
    const ts = S.tasks, open = ts.filter(x => x.status !== dvDoneKey()).length;
    return `<div class="row-between" style="padding:14px 18px;border-bottom:1px solid var(--divider)"><span class="muted">${esc(dvPlural(ts.length, 'one_task', 'n_tasks'))}, ${esc(tf('dv_n_open', { n: open }))}</span><button class="btn btn-secondary btn-sm" data-act="add-task">${icon('plus')}${esc(t('tk_add_task'))}</button></div>
      ${ts.length ? `<ul class="list">${ts.map(taskRow).join('')}</ul>` : dvEmpty('check-square', t('dv_no_tasks_yet'), tf('dv_tasks_linked_here', { noun: one }), `<button class="btn btn-secondary" data-act="add-task">${icon('plus')}${esc(t('tk_add_task'))}</button>`)}`;
  }
  // Documents: contracts and call recordings the Upgrads Engine evaluates (uploaded here, fetched by the Engine through its API).
  function documentsPanel() {
    const ds = S.docs, typeIcon = { vertrag: 'file-text', aufnahme: 'message-circle', sonstiges: 'paperclip' };
    const uploadBtn = cls => `<button class="btn btn-secondary ${cls}" data-act="doc-upload">${icon('upload')}${esc(t('dv_doc_upload'))}</button>`;
    return `<div class="row-between" style="padding:14px 18px;border-bottom:1px solid var(--divider)"><span class="muted">${esc(dvPlural(ds.length, 'dv_one_doc', 'n_docs'))}</span>
        <span class="row" style="gap:8px"><select class="select select-sm" id="ct-doctype" aria-label="${esc(t('dv_doc_type_aria'))}">${DV_DOC_TYPES.map(x => `<option value="${x}">${esc(t('dv_doc_type_' + x))}</option>`).join('')}</select>
        <input type="file" id="ct-docfile" class="hidden" aria-label="${esc(t('dv_doc_upload'))}">${uploadBtn('btn-sm')}</span></div>
      ${ds.length ? `<ul class="list">${ds.map(d => { const typ = DV_DOC_TYPES.includes(d.typ) ? d.typ : 'sonstiges';
        return `<li class="list-item"><span class="tl-ic">${icon(typeIcon[typ])}</span>
        <div class="grow"><a class="ct-name truncate" style="display:block" href="/api/contacts/${id}/documents/${Number(d.id)}/download" target="_blank" rel="noopener" title="${esc(t('dv_doc_download'))}">${esc(d.file_name)}</a>
          <div class="muted truncate" style="font-size:var(--fs-sm)">${esc(dvFileSize(d.file_size))} · ${esc(fmtDate(d.created_at))}${d.uploaded_by_name ? ` · ${esc(d.uploaded_by_name)}` : ''}</div></div>
        <span class="badge">${esc(t('dv_doc_type_' + typ))}</span>
        <button class="iconbtn dd-ibtn" data-act="doc-del" data-id="${Number(d.id)}" aria-label="${esc(t('btn_delete'))}">${icon('trash')}</button></li>`; }).join('')}</ul>`
      : dvEmpty('paperclip', t('dv_no_docs'), t('dv_docs_hint'), uploadBtn(''))}`;
  }
  async function uploadDocument(file) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) return ui.toast(t('dv_doc_too_large'));
    const fd = new FormData(); fd.append('file', file); fd.append('typ', host.querySelector('#ct-doctype')?.value || 'sonstiges');
    host.querySelectorAll('[data-act="doc-upload"]').forEach(b => { b.disabled = true; b.textContent = t('dv_doc_uploading'); });
    let res = null, status = 0;
    try { const r = await fetch(`/api/contacts/${id}/documents`, { method: 'POST', body: fd }); status = r.status; try { res = await r.json(); } catch {} }
    catch { res = { error: t('core_network_error') }; }
    if (!res || res.error || status >= 400) { render(); return ui.toast(res?.error || tf('core_server_error', { status })); }
    const fresh = await api.get(`/api/contacts/${id}/documents`); S.docs = Array.isArray(fresh) ? fresh : S.docs; render(); ui.toast(t('dv_doc_uploaded'));
  }
  function sideCards() {
    const ds = S.deals, last = acts()[0]?.created_at;
    return `<div class="ct-side">
      <section class="card" aria-label="${esc(t('dv_details'))}"><div class="card-header"><h2 class="card-title">${esc(t('dv_details'))}</h2></div><div class="card-body"><dl class="kv" style="margin:0">
        <dt>${esc(t('chip_owner'))}</dt><dd>${S.c.assigned_to_name ? `<div class="row" style="gap:8px">${avatar(S.c.assigned_to_name, 'sm')}<span>${esc(S.c.assigned_to_name)}</span></div>` : `<span class="muted">${esc(t('unassigned'))}</span>`}</dd>
        <dt>${esc(t('created_lbl'))}</dt><dd>${esc(fmtDate(S.c.created_at))}</dd><dt>${esc(t('chip_last'))}</dt><dd>${esc(last ? agoDays(last) : t('dv_never'))}</dd></dl></div></section>
      <section class="card" aria-label="${esc(t('tab_deals'))}"><div class="card-header"><h2 class="card-title">${esc(t('tab_deals'))}</h2>${ds.length ? `<button class="btn btn-ghost btn-sm" data-act="tab" data-tab="deals">${esc(t('dv_view_all'))}</button>` : ''}</div>
        <div class="card-body" style="padding-bottom:${ds.length ? 8 : 18}px"><div class="ct-big">${fmtEUR(sumVal(ds))}</div><div class="muted" style="margin:2px 0 ${ds.length ? 10 : 0}px">${esc(ds.length ? dvPlural(ds.length, 'dv_one_deal_total', 'dv_n_deals_total') : t('dv_no_deals'))}</div>
          ${ds.slice(0, 3).map(d => { const st = stageOfDeal(d); return `<div class="ct-mini clickable" data-act="open-deal" data-id="${d.id}"><div class="grow"><a class="ct-name truncate" style="display:block" href="#" data-act="open-deal" data-id="${d.id}">${esc(d.title)}</a>${st ? `<div style="margin-top:4px"><span class="stage-pill"><i style="background:${esc(st.color)}"></i>${esc(st.name)}</span></div>` : ''}</div><span class="tnum strong" style="font-weight:650">${d.value != null ? fmtEURShort(d.value) : ''}</span></div>`; }).join('')}
          ${ds.length > 3 ? `<div class="ct-mini"><button class="btn btn-ghost btn-sm" data-act="tab" data-tab="deals" style="margin-left:-10px">${esc(tf('dv_n_more', { n: ds.length - 3 }))}</button></div>` : ''}</div></section></div>`;
  }
  function detailHtml() {
    const counts = { activity: acts().length, deals: S.deals.length, tasks: S.tasks.filter(x => x.status !== dvDoneKey()).length, documents: S.docs.length }, tabLbl = { overview: t('dv_tab_overview'), activity: t('dv_tab_activity'), deals: t('tab_deals'), tasks: t('tab_tasks'), documents: t('dv_tab_documents') };
    const panel = { overview: overviewPanel, activity: activityPanel, deals: dealsPanel, tasks: tasksPanel, documents: documentsPanel }[S.tab]();
    const last = acts()[0]?.created_at, telHref = tel(), w = wa();   // not `t`: that is the global translator
    return `<div class="ct-detail">
      <div class="page-header ct-head"><div class="ct-id">${avatar(S.c.name, 'xl')}<div style="min-width:0"><h1 class="page-title">${esc(S.c.name)}</h1>
          <div class="ct-meta">${S.c.company ? `<span>${icon('building', 'ic-sm')}${esc(S.c.company)}</span>` : ''}<span>${icon('clock', 'ic-sm')}${esc(tf('dv_last_contact_when', { when: last ? agoDays(last).toLowerCase() : t('dv_never').toLowerCase() }))}</span></div></div></div>
        <div class="page-actions">${telHref ? `<a class="btn btn-secondary" href="${esc(telHref)}">${icon('phone')}${esc(t('act_call'))}</a>` : `<button class="btn btn-secondary" disabled title="${esc(t('dv_no_phone'))}">${icon('phone')}${esc(t('act_call'))}</button>`}
          ${S.c.email ? `<a class="btn btn-secondary" href="mailto:${esc(S.c.email)}">${icon('mail')}${esc(t('act_email'))}</a>` : `<button class="btn btn-secondary" disabled title="${esc(t('dv_no_email'))}">${icon('mail')}${esc(t('act_email'))}</button>`}
          ${w ? `<a class="btn btn-secondary" href="${esc(w)}" target="_blank" rel="noopener">${icon('message-circle')}WhatsApp</a>` : `<button class="btn btn-secondary" disabled title="${esc(t('dv_no_phone'))}">${icon('message-circle')}WhatsApp</button>`}
          ${dvBookButton(S.calcom, S.c.email ? '' : t('dv_no_email'))}
          <button class="btn btn-secondary" data-act="edit-all">${icon('pencil')}${esc(t('btn_edit'))}</button>
          <button class="btn btn-secondary btn-icon" data-act="more" aria-label="${esc(t('dv_more_actions'))}" aria-haspopup="menu">${icon('ellipsis')}</button></div></div>
      <div class="split split-2-1 ct-split"><section class="card" style="align-self:start"><div class="tabs" role="tablist" aria-label="${esc(S.c.name)}" style="padding:0 8px">
          ${Object.keys(tabLbl).map(k => `<button class="tab" role="tab" data-act="tab" data-tab="${k}" aria-selected="${S.tab === k}" tabindex="${S.tab === k ? 0 : -1}">${esc(tabLbl[k])}${counts[k] ? `<span class="badge">${counts[k]}</span>` : ''}</button>`).join('')}</div>
        <div role="tabpanel" class="${S.tab === 'deals' || S.tab === 'tasks' || S.tab === 'documents' ? '' : 'ct-panel'}">${panel}</div></section>${sideCards()}</div></div>`;
  }

  /* ----- host: side panel on the Contacts/Suppliers page, pop window elsewhere ----- */
  const usePanel = dvUsesPanel(opts);
  let host, modal = null;
  if (usePanel) {
    document.querySelectorAll('#contacts-body tr.side-panel-active').forEach(r => r.classList.remove('side-panel-active'));
    document.querySelector(`#contacts-body [onclick="openDetail(${id})"]`)?.closest('tr')?.classList.add('side-panel-active');
    document.getElementById('side-panel-name').textContent = noun;
    host = document.getElementById('side-panel-body'); host.innerHTML = ''; host.scrollTop = 0;
    document.getElementById('contact-side-panel').classList.remove('hidden');
  } else {
    // opts.onClose fires for the pop-window host only; the side panel (Contacts/Suppliers page) has no caller that needs it
    modal = ui.modal({ title: noun, size: 'xl', body: '<div></div>', beforeClose: () => leave(), onClose: () => { end(); opts.onClose && opts.onClose(); } });
    modal.el.querySelector('.modal').classList.add('ct-modal'); host = modal.body;
  }
  if (host._ctEnd) host._ctEnd();   // the view that had the side panel before this one is over
  if (host._ctOff) host._ctOff.forEach(f => f()); const offs = []; host._ctOff = offs;
  function render() {
    if (host._ctOff !== offs) return;   // a view that no longer owns the side panel must not paint over the next one
    const a = document.activeElement, fid = a && host.contains(a) ? a.id : null;
    host.innerHTML = detailHtml();
    if (fid) document.getElementById(fid)?.focus();
    dvAutoGrow(host.querySelector('#ct-aedit'));   // a re-render rebuilds the editor, so re-fit it
  }
  const close = () => { if (modal) modal.close(); else closeSidePanel(); };

  /* ----- leaving (NOTE_EDITOR_CHANGES Part 2) ----- */
  // The open note is saved like a press on Save. The question comes only for what cannot be saved — that save failed,
  // the note is empty, or a new note is typed but not logged. "Close without saving" drops exactly that; staying shows
  // the field in question.
  async function leave() {
    while (S.editBusy) await new Promise(r => setTimeout(r, 30));   // a Save or Cancel that is under way finishes first
    const noteOk = !S.saver || await saveNoteEdit(), draft = !!S.draft.text.trim();
    if (noteOk && !draft) return true;
    if (await dvConfirmUnsaved()) { endNoteEdit(); S.draft.text = ''; return true; }
    if (!noteOk) S.draft.filter = 'all';   // a type filter must not hide the note that is open
    S.tab = 'activity'; render();
    (host.querySelector(noteOk ? '#ct-atext' : '#ct-aedit') || host.querySelector('#ct-atext'))?.focus();
    return false;
  }
  const guard = { leave, dirty: () => !!(S.saver && S.saver.dirty) || !!S.draft.text.trim(), flush: () => { if (S.saver) S.saver.flush(); } };
  // This view is over: its window closed, the side panel closed, or the panel went to another contact. The paths that
  // may ask have asked before; a note still open here is sent as far as it can be.
  function end() {
    dvGuards.delete(guard);
    if (host._ctGuard === guard) { host._ctGuard = null; host._ctEnd = null; }
    if (S.saver) { S.saver.done(); S.saver = null; }
  }
  dvGuards.add(guard);
  if (!modal) { host._ctGuard = guard; host._ctEnd = end; }

  /* ----- editing ----- */
  function startEdit(btn, key) {
    const dd = btn.closest('dd');
    if (key === 'owner') return ui.select(btn, [{ value: null, label: t('unassigned') }, ...members.map(x => ({ value: x.id, label: x.name }))], S.c.assigned_to, v => { if (v !== S.c.assigned_to) commit({ assigned_to: v }, t('dv_owner_updated')); });
    const isCf = key.startsWith('cf:'), fk = isCf ? key.slice(3) : null, f = isCf ? fields.find(x => x.field_key === fk) : null, cur = isCf ? (S.c.custom_data?.[fk] ?? '') : (S.c[key] || '');
    const lbl = isCf ? f?.name : { name: t('lbl_name'), company: t('lbl_company'), email: t('lbl_email'), phone: t('lbl_phone') }[key];
    if (f?.type === 'dropdown') return ui.select(btn, [{ value: '', label: t('not_set') }, ...(f.options || []).map(o => ({ value: o, label: o }))], cur, v => { if (v !== cur) commit({ custom_data: { ...(S.c.custom_data || {}), [fk]: v } }, tf('dv_x_updated', { x: lbl })); });
    const type = key === 'email' ? 'email' : key === 'phone' ? 'tel' : ({ email: 'email', phone: 'tel', number: 'number', date: 'date', url: 'url' })[f?.type] || 'text';
    const orig = dd.innerHTML;
    dd.innerHTML = `<div class="ct-fedit"><input class="input input-sm" type="${type}" value="${esc(cur)}" aria-label="${esc(lbl)}" autocomplete="off" data-esc><div class="error-text" role="alert" hidden></div></div>`;
    const inp = dd.querySelector('input'), err = dd.querySelector('.error-text'); let done = false; inp.focus(); inp.select();
    const finish = (save, strict) => {
      if (done) return; const v = inp.value.trim();
      if (!save || v === String(cur)) { done = true; dd.innerHTML = orig; return; }
      if (key === 'name' && !v) { if (strict) { inp.setAttribute('aria-invalid', 'true'); err.textContent = t('dv_err_name'); err.hidden = false; return; } done = true; dd.innerHTML = orig; return; }
      if (key === 'email' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) { if (strict) { inp.setAttribute('aria-invalid', 'true'); err.textContent = t('dv_err_email'); err.hidden = false; return; } done = true; dd.innerHTML = orig; ui.toast(t('dv_err_email_not_saved')); return; }
      done = true; commit(isCf ? { custom_data: { ...(S.c.custom_data || {}), [fk]: v } } : { [key]: v }, tf('dv_x_updated', { x: lbl }));
    };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); finish(true, true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } });
    inp.addEventListener('input', () => { inp.removeAttribute('aria-invalid'); err.hidden = true; });
    inp.addEventListener('blur', () => finish(true, false));
  }
  async function logActivity() {
    const d = S.draft, text = d.text.trim();
    if (!text) { d.err = true; render(); host.querySelector('#ct-atext')?.focus(); return; }
    const res = await api.post('/api/activities', { contact_id: id, type: d.type, content: esc(text).replace(/\n/g, '<br>') }); if (res?.error) return ui.toast(res.error);
    d.text = ''; d.err = false; const fresh = await api.get(`/api/contacts/${id}`); if (fresh && !fresh.error) S.c = fresh; render(); host.querySelector('#ct-atext')?.focus(); ui.toast(tf('act_logged', { type: t(dvTypeOf(d.type).label) }));
  }
  const A = {
    tab: el => { S.tab = el.dataset.tab; render(); host.querySelector(`[data-tab="${S.tab}"]`)?.focus(); },
    'edit-all': () => { if (typeof openContactModal === 'function') { currentContactType = S.c.contact_type || 'contact'; openContactModal(id); } },
    more: el => ui.menu(el, [
      { label: t('dv_copy_email'), icon: 'copy', onSelect: () => S.c.email ? navigator.clipboard.writeText(S.c.email).then(() => ui.toast(t('dv_email_copied'))) : ui.toast(t('dv_no_email')) },
      { label: t('dv_copy_phone'), icon: 'copy', onSelect: () => S.c.phone ? navigator.clipboard.writeText(S.c.phone).then(() => ui.toast(t('dv_phone_copied'))) : ui.toast(t('dv_no_phone')) }, { sep: true },
      { label: tf('dv_delete_noun', { noun: one }), icon: 'trash', danger: true, onSelect: async () => { const ok = await ui.confirm({ title: tf('dv_delete_noun_q', { noun: one }), message: t('dv_delete_contact_msg'), confirmLabel: t('btn_delete'), danger: true }); if (!ok) return; const res = await api.del(`/api/contacts/${id}`); if (res?.error) return ui.toast(res.error); close(); invalidate(); if (typeof loadContacts === 'function' && document.getElementById('page-contacts')?.classList.contains('active')) loadContacts(); ui.toast(tf('dv_noun_deleted', { noun })); } }], { align: 'right' }),
    'add-deal': () => openDealForm({ contactId: id, onSave: async () => { S.deals = await api.get(`/api/deals?contact_id=${id}`) || []; render(); } }),
    book: () => openCalcomBooking({ contact: S.c, onBooked: async () => { const fresh = await api.get(`/api/contacts/${id}`); if (fresh && !fresh.error) S.c = fresh; render(); } }),
    'add-task': () => openTaskForm({ contactId: id, contactName: S.c.name, onSave: async () => { S.tasks = (await dvAllTasks()).filter(x => x.contact_id === id && !x.parent_id); render(); } }),
    'open-deal': async el => { if (!(await leave())) return; close(); openDealDetail(+el.dataset.id); },
    'open-task': el => openTaskDrawer(+el.dataset.id, { onChange: async () => { S.tasks = (await dvAllTasks()).filter(x => x.contact_id === id && !x.parent_id); render(); } }),
    'act-del': async el => { const aid = +el.dataset.id, a = acts().find(x => x.id === aid); const refresh = async () => { const fresh = await api.get(`/api/contacts/${id}`); if (fresh && !fresh.error) S.c = fresh; render(); };
      const remove = async () => { const res = await api.del(`/api/activities/${aid}`); if (res?.error) return ui.toast(res.error); if (S.editAct === aid) endNoteEdit(); const fresh = await api.get(`/api/contacts/${id}`); if (fresh && !fresh.error) S.c = fresh; render(); ui.toast(t('dv_entry_deleted'));  };
      await dvDeleteActivityGuarded(a, S.c.name, { plain: async () => { const ok = await ui.confirm({ title: t('dv_delete_entry_q'), message: t('dv_delete_entry_msg'), confirmLabel: t('btn_delete'), danger: true }); if (ok) await remove(); }, deleteOnly: remove, afterCancel: refresh }); },
    'act-resched': el => { const a = acts().find(x => x.id === +el.dataset.id); if (!a) return; openCalcomBooking({ reschedule: a, contact: S.c, dealId: a.deal_id || null, onBooked: async () => { const fresh = await api.get(`/api/contacts/${id}`); if (fresh && !fresh.error) S.c = fresh; render(); } }); },
    'act-meeting-cancel': el => { const a = acts().find(x => x.id === +el.dataset.id); if (!a) return; cancelCalcomMeeting(a, S.c.name, async () => { const fresh = await api.get(`/api/contacts/${id}`); if (fresh && !fresh.error) S.c = fresh; render(); }); },
    'act-edit': el => startNoteEdit(+el.dataset.id),
    'act-cancel': () => cancelNoteEdit(),
    'act-save': () => saveNoteEdit(),
    'doc-upload': () => host.querySelector('#ct-docfile')?.click(),
    'doc-del': async el => { const ok = await ui.confirm({ title: t('dv_doc_delete_q'), message: t('dv_doc_delete_msg'), confirmLabel: t('btn_delete'), danger: true }); if (!ok) return; const res = await api.del(`/api/contacts/${id}/documents/${+el.dataset.id}`); if (res?.error) return ui.toast(res.error); S.docs = S.docs.filter(d => d.id !== +el.dataset.id); render(); ui.toast(t('dv_doc_deleted')); },
  };
  offs.push(on(host, 'click', '[data-act]', (e, el) => { const fn = A[el.dataset.act]; if (fn) { if (el.tagName === 'A') e.preventDefault(); e.stopPropagation(); fn(el); } }));
  offs.push(on(host, 'change', '#ct-docfile', (e, el) => { const f = el.files && el.files[0]; el.value = ''; uploadDocument(f); }));
  offs.push(on(host, 'click', '[data-edit]', (e, el) => startEdit(el, el.dataset.edit)));
  offs.push(on(host, 'change', '[data-task-toggle]', async (e, el) => { const x = S.tasks.find(y => y.id === +el.dataset.taskToggle), prev = x.status, to = el.checked ? dvDoneKey() : dvFirstKey(); x.status = to; render(); const res = await api.patch(`/api/tasks/${x.id}/status`, { status: to }); if (res?.error) { x.status = prev; render(); return ui.toast(res.error); } const row = tasks.find(y => y.id === x.id); if (row) row.status = to; dvRefreshTasks(); ui.toast(el.checked ? t('tk_completed') : t('tk_reopened')); }));
  offs.push(on(host, 'click', '[data-atype]', (e, el) => { S.draft.type = el.dataset.atype; host.querySelectorAll('[data-atype]').forEach(b => b.setAttribute('aria-pressed', String(b === el))); const ta = host.querySelector('#ct-atext'), sb = host.querySelector('#ct-compose [type=submit]'); if (ta) { ta.placeholder = S.draft.type === 'note' ? tf('dv_ph_note_about', { name: S.c.name.split(' ')[0] }) : t('dv_ph_discussed'); ta.focus(); } if (sb) sb.textContent = t(dvTypeOf(S.draft.type).verb); }));
  offs.push(on(host, 'input', '#ct-atext', (e, el) => { S.draft.text = el.value; if (S.draft.err && el.value.trim()) { S.draft.err = false; el.removeAttribute('aria-invalid'); const er = host.querySelector('#ct-aerr'); if (er) er.hidden = true; } }));
  offs.push(on(host, 'change', '#ct-afilter', (e, el) => { S.draft.filter = el.value; render(); host.querySelector('#ct-afilter')?.focus(); }));
  offs.push(on(host, 'submit', '#ct-compose', e => { e.preventDefault(); logActivity(); }));
  offs.push(on(host, 'keydown', '#ct-atext', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); logActivity(); } }));
  // A note is edited where it sits: one click (or a double-click) on its text opens the editor. It saves itself while
  // it is edited (dvNoteSaver). Opening another note saves the open one first and leaves it open if that fails; Esc
  // and Cancel put the note back to the text it had when the editor opened.
  // The side panel is one element reused per contact: a view that no longer owns it must not write into it.
  const noteState = s => { if (host._ctOff !== offs) return; S.editSave = s; dvSaveStateShow(host.querySelector('#ct-astate'), s); };
  function endNoteEdit() { if (S.saver) S.saver.stop(); S.saver = null; S.editAct = null; S.editText = ''; S.editSave = ''; }
  async function startNoteEdit(aid) {
    if (S.editAct === aid) return host.querySelector('#ct-aedit')?.focus();
    if (S.editAct && !(await saveNoteEdit())) return;
    const a = acts().find(x => x.id === aid); if (!a) return;
    S.editAct = aid; S.editText = dvActText(a.content); S.editSave = ''; S.saver = dvNoteSaver(aid, S.editText, noteState); render();
    const ta = host.querySelector('#ct-aedit');
    if (ta) { dvAutoGrow(ta); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  }
  async function saveNoteEdit() {
    // The saver is taken once, before any wait, and it holds the note's id from the moment the editor opened. A
    // second save in the gap while the contact reloads used to send "null" as the id (2026-10-20).
    const saver = S.saver; if (!saver || S.editBusy) return false;
    S.editBusy = true; const res = await saver.done(); S.editBusy = false;
    if (res.empty) { const ta = host.querySelector('#ct-aedit'); if (ta) { ta.setAttribute('aria-invalid', 'true'); ta.focus(); } return false; }
    if (res.error) { ui.toast(res.error); return false; }
    endNoteEdit();
    if (res.sent) { const fresh = await api.get(`/api/contacts/${id}`); if (fresh && !fresh.error) S.c = fresh; }
    render(); if (res.changed) ui.toast(t('entry_updated'));
    return true;
  }
  async function cancelNoteEdit() {
    const saver = S.saver; if (!saver || S.editBusy) return;
    S.editBusy = true; const res = await saver.back(); S.editBusy = false;
    if (res.error) return ui.toast(res.error);
    endNoteEdit();
    if (res.sent) { const fresh = await api.get(`/api/contacts/${id}`); if (fresh && !fresh.error) S.c = fresh; }
    render();
  }
  // A click that ends a text selection should not swallow the selection by re-rendering.
  offs.push(on(host, 'click', '[data-note]', (e, el) => { if (e.target.closest('a')) return; if (!String(window.getSelection() || '')) startNoteEdit(+el.dataset.note); }));   // a link in a note is followed, not edited
  offs.push(on(host, 'dblclick', '[data-note]', (e, el) => { if (!e.target.closest('a')) startNoteEdit(+el.dataset.note); }));
  offs.push(on(host, 'click', '[data-note-full]', (e, el) => dvOpenNote(acts().find(x => x.id === +el.dataset.noteFull))));   // a long note, whole (Part 9)
  offs.push(on(host, 'input', '#ct-aedit', (e, el) => { S.editText = el.value; el.removeAttribute('aria-invalid'); dvAutoGrow(el); S.saver && S.saver.input(el.value); }));
  offs.push(on(host, 'keydown', '#ct-aedit', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelNoteEdit(); }
    // Enter is a new line. Ctrl/Cmd+Enter saves by clicking Save, so the one-press lock (core.js) applies.
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); host.querySelector('[data-act="act-save"]')?.click(); }
  }));
  render();
  return { close, render };
}

/* ══════════════════════════════════════════════════════════════════════════
   TASK FORM and TASK DRAWER — reference Forms.task and the tasks.js drawer
   ══════════════════════════════════════════════════════════════════════════ */
async function dvTaskLists() {
  const [dealList, contactList] = await Promise.all([api.get('/api/deals'), dvContacts('contact')]);
  if (!taskProjects.length) { try { taskProjects = await api.get('/api/task-projects'); } catch (e) { taskProjects = []; } }
  if (!taskFields.length) taskFields = await api.get('/api/task-fields');
  return { dealList: Array.isArray(dealList) ? dealList : [], contactList };
}
const dvOpt = (v, label, cur) => `<option value="${esc(v)}" ${String(cur ?? '') === String(v ?? '') ? 'selected' : ''}>${esc(label)}</option>`;
const dvListOpts = (pid, cur) => { const p = taskProjects.find(x => x.id === Number(pid)); return dvOpt('', t('not_set'), cur) + (p?.lists || []).map(l => dvOpt(l.id, l.name, cur)).join(''); };

async function openTaskForm(opts = {}) {
  await ensureMembers(); const { dealList, contactList } = await dvTaskLists();
  const fid = 'tkf-' + uid();
  const init = { project_id: opts.projectId !== undefined ? opts.projectId : (currentProjectId || taskProjects[0]?.id || ''), list_id: opts.listId !== undefined ? opts.listId : (currentListId || ''), status: opts.status || dvFirstKey(), priority: 'medium', assigned_to: currentUser?.id || '', deal_id: opts.dealId || '', contact_id: opts.contactId || '', due_date: '', due_time: '' };
  if (!init.list_id && init.project_id) init.list_id = (taskProjects.find(p => p.id === Number(init.project_id))?.lists || [])[0]?.id || '';
  if (init.deal_id && !init.contact_id) { const d = dealList.find(x => x.id === Number(init.deal_id)); if (d?.contact_id) init.contact_id = d.contact_id; }
  const cf = f => { const id = `${fid}-cf-${f.field_key}`; const typeMap = { text: 'text', email: 'email', phone: 'tel', number: 'number', date: 'date', url: 'url' };
    return `<div class="field"><label class="label" for="${id}">${esc(f.name)}</label>${f.type === 'dropdown' ? `<select class="select" id="${id}" data-cf="${esc(f.field_key)}"><option value="">${esc(t('not_set'))}</option>${(f.options || []).map(o => dvOpt(o, o, '')).join('')}</select>` : `<input class="input" id="${id}" data-cf="${esc(f.field_key)}" type="${typeMap[f.type] || 'text'}" autocomplete="off">`}</div>`; };
  const m = ui.modal({ title: t('dv_new_task'), size: 'md', onClose: opts.onClose,
    body: `<form id="${fid}" novalidate class="col" style="gap:14px;padding-top:4px">
      <div class="field"><label class="label" for="${fid}-t">${esc(t('lbl_deal_title'))} <span class="req">*</span></label><input class="input" id="${fid}-t" name="title" autofocus autocomplete="off" placeholder="${esc(t('dv_task_title_ph'))}"><div class="error-text" id="${fid}-te" hidden></div></div>
      <div class="field"><label class="label" for="${fid}-ds">${esc(t('dv_description'))}</label><textarea class="textarea" id="${fid}-ds" name="description" rows="2" placeholder="${esc(t('dv_optional_details'))}"></textarea></div>
      <div class="field-row"><div class="field"><label class="label" for="${fid}-pr">${esc(t('dv_project'))}</label><select class="select" id="${fid}-pr" name="project_id">${dvOpt('', t('not_set'), init.project_id) + taskProjects.map(p => dvOpt(p.id, p.name, init.project_id)).join('')}</select></div>
        <div class="field"><label class="label" for="${fid}-l">${esc(t('dv_list'))}</label><select class="select" id="${fid}-l" name="list_id">${dvListOpts(init.project_id, init.list_id)}</select></div></div>
      <div class="field-row"><div class="field"><label class="label" for="${fid}-s">${esc(t('chip_status'))}</label><select class="select" id="${fid}-s" name="status">${dvTaskStatuses().map(s => dvOpt(s.key, s.label, init.status)).join('')}</select></div>
        <div class="field"><label class="label" for="${fid}-p">${esc(t('tk_priority'))}</label><select class="select" id="${fid}-p" name="priority">${Object.keys(DV_PRIO).map(p => dvOpt(p, t(DV_PRIO[p][0]), init.priority)).join('')}</select></div></div>
      <div class="field-row"><div class="field"><label class="label" for="${fid}-o">${esc(t('lbl_assignee'))}</label><select class="select" id="${fid}-o" name="assigned_to"><option value="">${esc(t('unassigned'))}</option>${members.map(x => dvOpt(x.id, x.name, init.assigned_to)).join('')}</select></div>
        <div class="field"><span class="label">${esc(t('chip_due'))}</span><label class="check" style="margin-top:8px"><input type="checkbox" name="due_on" id="${fid}-don"><span>${esc(t('dv_set_due_time'))}</span></label><span class="hint">${esc(t('dv_due_hint'))}</span></div></div>
      <div class="field-row hidden" id="${fid}-dw"><div class="field"><label class="label" for="${fid}-d">${esc(t('dv_due_date'))}</label><input class="input" type="date" id="${fid}-d" name="due_date" value=""></div>
        <div class="field"><label class="label" for="${fid}-dt">${esc(t('dv_time'))}</label><input class="input" type="time" id="${fid}-dt" name="due_time" value=""><span class="hint">${esc(t('dv_time_hint'))}</span></div></div>
      <div class="field-row"><div class="field"><label class="label" for="${fid}-de">${esc(t('lbl_deal'))}</label><select class="select" id="${fid}-de" name="deal_id">${dvOpt('', t('tk_no_deal'), init.deal_id) + dealList.map(d => dvOpt(d.id, d.title, init.deal_id)).join('')}</select></div>
        <div class="field"><label class="label" for="${fid}-c">${esc(t('lbl_contact'))}</label><select class="select" id="${fid}-c" name="contact_id">${dvOpt('', t('no_contact'), init.contact_id) + contactList.map(c => dvOpt(c.id, c.name, init.contact_id)).join('')}</select></div></div>
      ${taskFields.length ? `<div class="field-row">${taskFields.map(cf).join('')}</div>` : ''}</form>`,
    footer: `<button class="btn btn-secondary" data-close>${esc(t('btn_cancel'))}</button><button class="btn btn-primary" type="submit" form="${fid}">${esc(t('dv_create_task'))}</button>` });
  const f = m.el.querySelector('form'), title = f.querySelector('[name=title]'), err = f.querySelector('#' + fid + '-te');
  title.addEventListener('input', () => { title.removeAttribute('aria-invalid'); err.hidden = true; });
  f.querySelector('[name=project_id]').addEventListener('change', e => { f.querySelector('[name=list_id]').innerHTML = dvListOpts(e.target.value, ''); });
  f.querySelector('[name=deal_id]').addEventListener('change', e => { const d = e.target.value ? dealList.find(x => x.id === +e.target.value) : null, c = f.querySelector('[name=contact_id]'); if (d?.contact_id && !c.value) c.value = d.contact_id; });
  // An EMPTY <input type="date"> is painted as today's date in Safari, so a form that looked
  // filled used to save "no due date". The tick box makes it explicit: off = no due date, on =
  // the fields are shown AND filled, so an untouched form still submits a real date and time.
  const dueOn = f.querySelector('[name=due_on]'), dueWrap = f.querySelector('#' + fid + '-dw'), dueD = f.querySelector('[name=due_date]'), dueT = f.querySelector('[name=due_time]');
  dueOn.addEventListener('change', () => {
    dueWrap.classList.toggle('hidden', !dueOn.checked);   // .hidden is !important; the [hidden] attribute lost to .field-row's display:grid
    if (dueOn.checked) { const dd = dvDefaultDue(); dueD.value = dd.date; dueT.value = dd.time; dueD.focus(); }
    else { dueD.value = ''; dueT.value = ''; }
  });
  f.addEventListener('submit', async e => {
    e.preventDefault(); const d = ui.formData(f), tt = d.title.trim();
    if (!tt) { title.setAttribute('aria-invalid', 'true'); err.textContent = t('dv_err_task_title'); err.hidden = false; title.focus(); return; }
    const payload = { title: tt, description: d.description.trim(), project_id: d.project_id || null, list_id: d.list_id || null, status: d.status, priority: d.priority, due_date: d.due_on ? (d.due_date || null) : null, due_time: d.due_on ? (d.due_time || null) : null, assigned_to: d.assigned_to || null, deal_id: d.deal_id || null, contact_id: d.contact_id || null,
      custom_data: Object.fromEntries([...f.querySelectorAll('[data-cf]')].map(el => [el.dataset.cf, el.value])) };
    const res = await api.post('/api/tasks', payload); if (res?.error) return ui.toast(res.error);
    m.close();
    // the Tasks page holds every task of the workspace now (Part 40): reload it all, then re-render
    if (typeof reloadTasksData === 'function' && document.getElementById('page-tasks')?.classList.contains('active')) { await reloadTasksData(); dvRefreshTasks(); }
    opts.onSave && opts.onSave(res);
    ui.toast(t('dv_task_created'), { action: { label: t('btn_view'), onClick: () => openTaskDrawer(res.id) } });
  });
  return m;
}

let dvDrawer = null;
async function openTaskDrawer(id, opts = {}) {
  if (dvDrawer) { const d = dvDrawer; dvDrawer = null; d.close(); }
  await ensureMembers(); const { dealList, contactList } = await dvTaskLists();
  let x = await api.get(`/api/tasks/${id}`);
  if (!x || x.error) { ui.toast(t('dv_task_gone')); return; }
  // Show, edit and save on the VIEWER's clock: convert the stored wall-clock once, remember
  // what was typed and where for the note, and stamp the viewer's zone — what the inputs
  // now hold is in that zone, and the server records it again on save.
  const typed = { time: String(x.due_time || '').slice(0, 5) || null, tz: x.due_tz || null };
  const shownDue = taskDueShown(x); x.due_date = shownDue.date || null; x.due_time = shownDue.time;
  x.due_tz = currentTimezone();
  const fid = 'tkd-' + uid(), fin = () => x.status === dvDoneKey();
  const cf = f => { const id2 = `${fid}-cf-${f.field_key}`, v = x.custom_data?.[f.field_key] ?? '', typeMap = { text: 'text', email: 'email', phone: 'tel', number: 'number', date: 'date', url: 'url' };
    return `<dt><label for="${id2}">${esc(f.name)}</label></dt><dd>${f.type === 'dropdown' ? `<select class="select select-sm" id="${id2}" data-f="cf:${esc(f.field_key)}"><option value="">${esc(t('not_set'))}</option>${(f.options || []).map(o => dvOpt(o, o, v)).join('')}</select>` : `<input class="input input-sm" id="${id2}" data-f="cf:${esc(f.field_key)}" type="${typeMap[f.type] || 'text'}" value="${esc(v)}">`}</dd>`; };
  const body = `<div class="tk-dr">
    <div><div class="tk-dr-head"><button class="tk-done big ${fin() ? 'on' : ''}" data-dtoggle aria-pressed="${fin()}" aria-label="${esc(fin() ? t('tk_reopen_task') : t('dv_complete_task'))}">${icon('check')}</button>
      <textarea class="tk-dr-title" id="${fid}-t" rows="1" aria-label="${esc(t('dv_task_title_aria'))}">${esc(x.title)}</textarea></div><div class="error-text" id="${fid}-te" hidden style="margin-left:38px"></div></div>
    <dl class="kv tk-props">
      <dt><label for="${fid}-s">${esc(t('chip_status'))}</label></dt><dd><select class="select select-sm" id="${fid}-s" data-f="status">${dvTaskStatuses().map(s => dvOpt(s.key, s.label, x.status)).join('')}</select></dd>
      <dt><label for="${fid}-p">${esc(t('tk_priority'))}</label></dt><dd><select class="select select-sm" id="${fid}-p" data-f="priority">${Object.keys(DV_PRIO).map(p => dvOpt(p, t(DV_PRIO[p][0]), x.priority)).join('')}</select></dd>
      <dt><label for="${fid}-o">${esc(t('lbl_assignee'))}</label></dt><dd><select class="select select-sm" id="${fid}-o" data-f="assigned_to"><option value="">${esc(t('unassigned'))}</option>${members.map(mm => dvOpt(mm.id, mm.name, x.assigned_to)).join('')}</select></dd>
      <dt><label for="${fid}-don">${esc(t('dv_due_date'))}</label></dt><dd><label class="check"><input type="checkbox" id="${fid}-don" data-due-on ${x.due_date ? 'checked' : ''}><span class="muted" style="font-size:var(--fs-sm)">${esc(t('dv_has_due'))}</span></label><span id="${fid}-dw" class="${x.due_date ? '' : 'hidden'}" style="display:contents"><input class="input input-sm" type="date" id="${fid}-d" data-f="due_date" value="${esc(dvIso(x.due_date))}"><input class="input input-sm" type="time" id="${fid}-dt" data-f="due_time" value="${esc(String(x.due_time || '').slice(0, 5))}" aria-label="${esc(t('dv_time'))}" style="max-width:104px"><span class="muted" id="${fid}-dl" style="white-space:nowrap;font-size:var(--fs-sm)"></span></span></dd>
      <dt><label for="${fid}-pr">${esc(t('dv_project'))}</label></dt><dd><select class="select select-sm" id="${fid}-pr" data-f="project_id">${dvOpt('', t('not_set'), x.project_id) + taskProjects.map(p => dvOpt(p.id, p.name, x.project_id)).join('')}</select><select class="select select-sm" id="${fid}-l" data-f="list_id" aria-label="${esc(t('dv_list'))}">${dvListOpts(x.project_id, x.list_id)}</select></dd>
      <dt><label for="${fid}-de">${esc(t('lbl_deal'))}</label></dt><dd><select class="select select-sm" id="${fid}-de" data-f="deal_id">${dvOpt('', t('tk_no_deal'), x.deal_id) + dealList.map(d => dvOpt(d.id, d.title, x.deal_id)).join('')}</select><button class="btn btn-ghost btn-sm btn-icon" id="${fid}-dea" data-open="deal" aria-label="${esc(t('tk_open_deal'))}" title="${esc(t('tk_open_deal'))}" ${x.deal_id ? '' : 'hidden'}>${icon('external')}</button></dd>
      <dt><label for="${fid}-c">${esc(t('lbl_contact'))}</label></dt><dd><select class="select select-sm" id="${fid}-c" data-f="contact_id">${dvOpt('', t('no_contact'), x.contact_id) + contactList.map(c => dvOpt(c.id, c.name, x.contact_id)).join('')}</select><button class="btn btn-ghost btn-sm btn-icon" id="${fid}-ca" data-open="contact" aria-label="${esc(t('tk_open_contact'))}" title="${esc(t('tk_open_contact'))}" ${x.contact_id ? '' : 'hidden'}>${icon('external')}</button></dd>
      ${taskFields.map(cf).join('')}
    </dl>
    <div class="field"><label class="label" for="${fid}-ds">${esc(t('dv_description'))}</label><textarea class="textarea" id="${fid}-ds" data-f="description" rows="3" placeholder="${esc(t('dv_add_description'))}">${esc(x.description || '')}</textarea></div>
    <section aria-label="${esc(t('tk_col_subtasks'))}" id="${fid}-subs"></section></div>`;
  const dr = ui.drawer({ title: t('dv_task_details'), width: 580, body,
    footer: `<button class="btn btn-danger-ghost" data-del style="margin-right:auto">${icon('trash')}${esc(t('tk_delete_task'))}</button><button class="btn btn-secondary" data-close>${esc(t('btn_close'))}</button>`,
    onClose: () => { if (dvDrawer === dr) dvDrawer = null; } });
  dvDrawer = dr; dr.el.querySelector('.drawer').classList.add('tk-drawer');
  const q = sel => dr.el.querySelector(sel);
  // The Tasks page groups by project / list and shows the links, so a move or relink in here must land in its row too (Part 40).
  const syncRow = () => { const row = tasks.find(y => y.id === id); if (row) Object.assign(row, { title: x.title, status: x.status, priority: x.priority, assigned_to: x.assigned_to, assigned_to_name: members.find(mm => mm.id === x.assigned_to)?.name || null, due_date: x.due_date, due_time: x.due_time, due_tz: x.due_tz, description: x.description, project_id: x.project_id, list_id: x.list_id, deal_id: x.deal_id || null, deal_title: x.deal_title || null, contact_id: x.contact_id || null, contact_name: x.contact_name || null }); dvRefreshTasks(); opts.onChange && opts.onChange(x); };
  const payload = () => ({ title: x.title, description: x.description, status: x.status, priority: x.priority, assigned_to: x.assigned_to || null, due_date: x.due_date ? dvIso(x.due_date) : null, due_time: x.due_time || null, project_id: x.project_id || null, list_id: x.list_id || null, deal_id: x.deal_id || null, contact_id: x.contact_id || null, custom_data: x.custom_data || {} });
  async function save(patch, msg) { const prev = {}; Object.keys(patch).forEach(k => prev[k] = x[k]); Object.assign(x, patch); const res = await api.put(`/api/tasks/${id}`, payload()); if (res?.error) { Object.assign(x, prev); return ui.toast(res.error); } syncRow(); if (msg) ui.toast(msg, { ms: 1800 }); }
  const titleEl = q(`#${fid}-t`), titleErr = q(`#${fid}-te`);
  const fit = () => { titleEl.style.height = 'auto'; titleEl.style.height = titleEl.scrollHeight + 2 + 'px'; };
  fit(); titleEl.addEventListener('input', () => { fit(); titleEl.removeAttribute('aria-invalid'); titleErr.hidden = true; });
  titleEl.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); titleEl.blur(); } if (e.key === 'Escape') { e.stopPropagation(); titleEl.value = x.title; fit(); titleEl.blur(); } });
  titleEl.addEventListener('blur', () => { const v = titleEl.value.trim(); if (!v) { titleEl.value = x.title; titleEl.setAttribute('aria-invalid', 'true'); titleErr.textContent = t('dv_err_title_empty'); titleErr.hidden = false; fit(); return; } if (v !== x.title) save({ title: v }, t('dv_title_saved')); });
  const dueNote = () => { q(`#${fid}-dl`).textContent = (x.due_date ? dvDue(x.due_date, x.due_time, x.due_tz) : '')
    + (x.due_time && typed.tz && typed.tz !== x.due_tz ? ' ' + tf('dv_entered_as', { time: typed.time, tz: typed.tz }) : ''); };
  const links = () => { q(`#${fid}-dea`).hidden = !x.deal_id; q(`#${fid}-ca`).hidden = !x.contact_id; };
  const syncDone = () => { const b = q('[data-dtoggle]'), f = fin(); b.classList.toggle('on', f); b.setAttribute('aria-pressed', f); b.setAttribute('aria-label', f ? t('tk_reopen_task') : t('dv_complete_task')); q(`#${fid}-s`).value = x.status; };
  // Box, wrapper, inputs and note all follow x — the saved task — so a failed save snaps them back.
  const syncDue = () => { const on = !!x.due_date; q(`#${fid}-don`).checked = on; q(`#${fid}-dw`).classList.toggle('hidden', !on); q(`#${fid}-d`).value = on ? dvIso(x.due_date) : ''; q(`#${fid}-dt`).value = x.due_time ? String(x.due_time).slice(0, 5) : ''; dueNote(); };
  dueNote(); links();
  on(dr.el, 'click', '[data-dtoggle]', async () => { const next = fin() ? dvFirstKey() : dvDoneKey(), prev = x.status; x.status = next; syncDone(); const res = await api.patch(`/api/tasks/${id}/status`, { status: next }); if (res?.error) { x.status = prev; syncDone(); return ui.toast(res.error); } syncRow(); ui.toast(next === dvDoneKey() ? t('tk_completed') : t('tk_reopened'), { ms: 1800 }); });
  // The same tick box as the create forms. The drawer saves on change, so ticking SAVES at once
  // (today + 3 h) — the inputs must never show a value that is not stored — and unticking saves
  // null for both date and time, which is how a due date put on the wrong task is removed.
  on(dr.el, 'change', '[data-due-on]', async (e, el) => {
    if (el.checked) { const dd = dvDefaultDue(); await save({ due_date: dd.date, due_time: dd.time }, tf('dv_due_set', { d: dvDue(dd.date, dd.time, x.due_tz) })); }
    else { await save({ due_date: null, due_time: null }, t('dv_due_removed')); }
    syncDue();
  });
  on(dr.el, 'change', '[data-f]', (e, el) => {
    const k = el.dataset.f, v = el.value, patch = {};
    if (k.startsWith('cf:')) patch.custom_data = { ...(x.custom_data || {}), [k.slice(3)]: v };
    else if (k === 'assigned_to' || k === 'deal_id' || k === 'contact_id' || k === 'project_id' || k === 'list_id') patch[k] = v ? +v : null;
    else if (k === 'description') patch.description = v.trim();
    else patch[k] = v || null;
    if (k === 'due_date' && !v) patch.due_time = null;   // a time without a date is useless
    if (k === 'project_id') { patch.list_id = (taskProjects.find(p => p.id === patch.project_id)?.lists || [])[0]?.id || null; q(`#${fid}-l`).innerHTML = dvListOpts(patch.project_id, patch.list_id); }
    if (k === 'deal_id' && patch.deal_id && !x.contact_id) { const d = dealList.find(y => y.id === patch.deal_id); if (d?.contact_id) { patch.contact_id = d.contact_id; q(`#${fid}-c`).value = d.contact_id; } }
    save(patch, t({ status: 'dv_status_updated', priority: 'dv_priority_updated', assigned_to: 'dv_assignee_updated', due_date: 'dv_due_updated', due_time: 'dv_time_updated', description: 'dv_description_saved', project_id: 'tk_project_updated', list_id: 'dv_list_updated', deal_id: 'dv_deal_link_updated', contact_id: 'dv_contact_updated' }[k] || 'msg_saved')).then(() => { if (k === 'status') syncDone(); if (k === 'due_date' || k === 'due_time') syncDue(); if (k === 'deal_id' || k === 'contact_id') links(); });
  });
  on(dr.el, 'click', '[data-open]', (e, el) => { const kind = el.dataset.open; dr.close(); if (kind === 'deal' && x.deal_id) openDealDetail(x.deal_id); if (kind === 'contact' && x.contact_id) openContactDetail(x.contact_id); });
  on(dr.el, 'click', '[data-del]', async () => { const ok = await ui.confirm({ title: t('tk_delete_task_q'), message: t('dv_delete_task_msg'), confirmLabel: t('tk_delete_task'), danger: true }); if (!ok) return; const res = await api.del(`/api/tasks/${id}`); if (res?.error) return ui.toast(res.error); tasks = tasks.filter(y => y.id !== id && y.parent_id !== id); dvRefreshTasks(); opts.onChange && opts.onChange(null); dr.close(); ui.toast(t('tk_deleted')); });

  /* subtasks */
  const subHost = q(`#${fid}-subs`);
  function paintSubs(focus) {
    const a = x.subtasks || [], done = a.filter(s => s.status === dvDoneKey()).length;
    subHost.innerHTML = `<div class="tk-secH"><b>${esc(t('tk_col_subtasks'))}</b><span class="muted tnum">${esc(tf('dv_n_of_done', { d: done, n: a.length }))}</span></div>
      ${a.length ? `<div class="progress" style="margin-bottom:8px"><i style="width:${Math.round(done / a.length * 100)}%"></i></div>` : ''}
      ${a.map(s => `<div class="tk-si"><label class="check"><input type="checkbox" data-sub="${s.id}" ${s.status === dvDoneKey() ? 'checked' : ''}><span class="truncate ${s.status === dvDoneKey() ? 'tk-strike' : ''}">${esc(s.title)}</span></label><button class="iconbtn tk-mini tk-x" data-subdel="${s.id}" aria-label="${esc(tf('dv_delete_subtask_aria', { title: s.title }))}">${icon('x')}</button></div>`).join('') || `<div class="muted" style="font-size:var(--fs-sm);padding:2px 0 8px">${esc(t('dv_no_subtasks'))}</div>`}
      <div class="row" style="margin-top:8px"><input class="input input-sm" id="${fid}-sin" placeholder="${esc(t('dv_add_subtask_ph'))}" aria-label="${esc(t('dv_new_subtask'))}" autocomplete="off"><button class="btn btn-secondary btn-sm" data-subadd>${esc(t('add_btn'))}</button></div>`;
    if (focus) { const el = focus === 'add' ? q(`#${fid}-sin`) : subHost.querySelector(`[data-sub="${focus}"]`); el && el.focus(); }
  }
  // The page's expandable subtask rows come from the shared `tasks` global, so the fresh subtasks replace the parent's there as well (Part 40).
  const reloadSubs = async () => { const fresh = await api.get(`/api/tasks/${id}`); if (fresh && !fresh.error) x.subtasks = fresh.subtasks || []; const row = tasks.find(y => y.id === id); if (row) { row.subtask_count = (x.subtasks || []).length; row.subtask_done = (x.subtasks || []).filter(s => s.status === dvDoneKey()).length; } tasks = tasks.filter(y => y.parent_id !== id).concat((x.subtasks || []).map(s => ({ ...s, parent_id: id }))); dvRefreshTasks(); };
  const addSub = async () => { const inp = q(`#${fid}-sin`), v = inp.value.trim(); if (!v) { inp.focus(); return; } const res = await api.post('/api/tasks', { title: v, parent_id: id, project_id: x.project_id || null, list_id: x.list_id || null, status: dvFirstKey(), priority: 'medium' }); if (res?.error) return ui.toast(res.error); await reloadSubs(); paintSubs('add'); };
  on(dr.el, 'click', '[data-subadd]', addSub);
  dr.el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === `${fid}-sin`) { e.preventDefault(); addSub(); } });
  on(dr.el, 'change', '[data-sub]', async (e, el) => { const res = await api.patch(`/api/tasks/${+el.dataset.sub}/status`, { status: el.checked ? dvDoneKey() : dvFirstKey() }); if (res?.error) return ui.toast(res.error); await reloadSubs(); paintSubs(+el.dataset.sub); });
  on(dr.el, 'click', '[data-subdel]', async (e, el) => { const res = await api.del(`/api/tasks/${+el.dataset.subdel}`); if (res?.error) return ui.toast(res.error); await reloadSubs(); paintSubs('add'); ui.toast(t('dv_subtask_deleted')); });
  paintSubs();
  return dr;
}

/* ══════════════════════════════════════════════════════════════════════════
   OPENERS — these replace the older modal-based functions (declared last, so they win)
   ══════════════════════════════════════════════════════════════════════════ */
async function openDealModal(id) { return id ? openDealDetail(id) : openDealForm(); }
async function openDealModalForContact(contactId) { return openDealForm({ contactId }); }
async function openDetail(id) { return openContactDetail(id); }
async function openTaskModal(id, ctx = null) { return id ? openTaskDrawer(id) : openTaskForm({ dealId: ctx?.dealId || null, contactId: ctx?.contactId || null }); }
async function openTaskModalForContact(contactId) { return openTaskForm({ contactId }); }
async function addTaskFromDeal(dealId) { return openTaskForm({ dealId }); }
function openLinkedTaskObject(kind, id) { if (dvDrawer) { const d = dvDrawer; dvDrawer = null; d.close(); } if (kind === 'deal') openDealDetail(id); else openContactDetail(id); }
