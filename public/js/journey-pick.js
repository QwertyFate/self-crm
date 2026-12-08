/* ═══════════════════════════════════════════════════════════════════════════
   WORKFLOWS — the list of workflows above the board (CUSTOMER_JOURNEY_CHANGES
   Part 28, 2026-11-27). Until now a plain <select>: every workflow one line
   of text, the running ones and the switched-off ones mixed, nothing to tell
   two apart but the name.

   NOW  a button that names the workflow on the board and opens a panel:
     · two groups under headings with their counts — the workspace's own
       workflows, then what the integrations do (journey-fixed.js);
     · the own ones sorted: running first, then by name;
     · each row: the name, under it what starts it and how many steps it has,
       at the right whether it runs, and a tick on the one that is shown;
     · from JOURNEY_PICK_SEARCH_FROM workflows on, a search field that narrows
       the list while typing (name, start and steps are searched; Enter takes
       the first one left).
   Choosing is what it always was: setJourneyFlow(value) in journey.js, with
   an id for one of the workspace's own and 'fx:<key>' for an integration's.

   The panel is ui.popover (core.js): it closes on Escape and on a click
   elsewhere, and the arrow keys walk its rows. A second click on the button
   closes it.

   FUNCTION MAP  journeyPickButtonHtml (journey.js journeyToolbarHtml),
                 openJourneyPick
                 pure: journeyPickSteps, journeyPickEntries,
                 journeyPickMatches, journeyPickItemHtml, journeyPickListHtml
   ═══════════════════════════════════════════════════════════════════════════ */

const JOURNEY_PICK_SEARCH_FROM = 8;   // with fewer workflows the whole list is seen at a glance
let journeyPickPop = null;            // the open panel, or null

function journeyPickSteps(n) { return n === 0 ? t('jp_steps_none') : n === 1 ? t('jp_steps_one') : tf('jp_steps_many', { n }); }

// The button above the board: the workflow that is shown, by name.
function journeyPickButtonHtml() {
  const fixed = typeof journeyFixedShown === 'function' ? journeyFixedShown() : null;
  const flow = fixed ? null : journeyFlow();
  const name = fixed ? journeyFixedName(fixed) : flow ? String(flow.name || '') : t('jp_choose');
  return `<button type="button" class="jr-pick" id="journey-pick" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(tf('jp_button_aria', { name }))}" onclick="openJourneyPick(this)">${
    icon(fixed ? 'plug' : 'journey')}<span class="jr-pick-name">${esc(name)}</span>${icon('chevrons-up-down', 'jr-pick-arrow')}</button>`;
}

// Every workflow the panel offers, in the order it shows them: the workspace's own (running first, then by name),
// then the integrations' in the order the server names them.
function journeyPickEntries() {
  const fixed = typeof journeyFixedShown === 'function' ? journeyFixedShown() : null;
  const own = journeyFlows.map(f => {
    const nodes = Array.isArray(f.nodes) ? f.nodes : [], start = nodes.find(n => n.kind === 'start');
    const begins = start && start.config && start.config.trigger && typeof journeyStartLines === 'function' ? journeyStartLines(start)[0] : t('jp_no_start');
    return { value: String(f.id), group: 'own', icon: 'journey', name: String(f.name || ''), active: !!f.active, current: !fixed && f.id === journeyFlowId,
      sub: `${begins} · ${journeyPickSteps(nodes.filter(n => n.kind !== 'start').length)}` };
  });
  own.sort((a, b) => (Number(b.active) - Number(a.active)) || a.name.localeCompare(b.name, currentLang, { numeric: true, sensitivity: 'base' }));
  const theirs = (typeof journeyFixed !== 'undefined' && Array.isArray(journeyFixed) ? journeyFixed : []).map(f => ({
    value: 'fx:' + f.key, group: 'fixed', icon: 'plug', name: journeyFixedName(f), active: !!f.active, current: !!fixed && fixed.key === f.key,
    sub: `${t('jx_fixed')} · ${journeyPickSteps((Array.isArray(f.steps) ? f.steps : []).filter(s => s && s.kind !== 'start').length)}` }));
  return [...own, ...theirs];
}

// What is left of the list for the words typed into the search field: everything a row shows is searched.
function journeyPickMatches(entries, query) {
  const q = String(query || '').trim().toLocaleLowerCase(currentLang);
  return q ? entries.filter(e => `${e.name} ${e.sub}`.toLocaleLowerCase(currentLang).includes(q)) : entries;
}

function journeyPickItemHtml(e) {
  return `<button type="button" class="menu-item jr-pick-item${e.current ? ' is-current' : ''}" role="option" aria-selected="${e.current ? 'true' : 'false'}" data-value="${esc(e.value)}">${icon(e.icon)
    }<span class="jr-pick-text"><span class="jr-pick-title">${esc(e.name)}</span><span class="jr-pick-sub">${esc(e.sub)}</span></span><span class="badge${e.active ? ' badge-success' : ''}">${esc(t(e.active ? 'jr_on' : 'jr_off'))
    }</span><span class="jr-pick-tick">${e.current ? icon('check') : ''}</span></button>`;
}
// The rows under their two headings, each heading with how many it has; a sentence when the search leaves none.
function journeyPickListHtml(entries) {
  if (!entries.length) return `<p class="jr-pick-none">${esc(t('jp_none'))}</p>`;
  const group = (key, heading) => {
    const rows = entries.filter(e => e.group === key);
    return rows.length ? `<div class="menu-label jr-pick-head"><span>${esc(t(heading))}</span><span class="jr-pick-n">${rows.length}</span></div>${rows.map(journeyPickItemHtml).join('')}` : '';
  };
  return group('own', 'jr_group_own') + group('fixed', 'jx_group');
}

// The button was pressed: the panel under it — or, when it is open, closed again.
function openJourneyPick(anchor) {
  if (journeyPickPop) { journeyPickPop.close(); return; }
  anchor.focus();   // not every browser gives a clicked button the focus; Escape hands it back to where it was
  const entries = journeyPickEntries();
  const search = entries.length >= JOURNEY_PICK_SEARCH_FROM
    ? `<div class="jr-pick-search">${icon('search')}<input type="search" class="input" id="journey-pick-q" autocomplete="off" placeholder="${esc(t('jp_search'))}" aria-label="${esc(t('jp_search'))}"></div>` : '';
  const pop = ui.popover(anchor, `${search}<div class="jr-pick-list" role="listbox" aria-label="${esc(t('jr_flow_aria'))}">${journeyPickListHtml(entries)}</div>`, {
    className: 'menu jr-pick-menu',
    onClose: () => { journeyPickPop = null; anchor.setAttribute('aria-expanded', 'false'); },
  });
  journeyPickPop = pop;
  anchor.setAttribute('aria-expanded', 'true');
  const list = pop.el.querySelector('.jr-pick-list'), input = pop.el.querySelector('#journey-pick-q');
  // the toolbar is drawn again by the choice: the focus goes to the button that is there afterwards
  const choose = value => { pop.close(); setJourneyFlow(value); const button = document.getElementById('journey-pick'); if (button) button.focus(); };
  pop.el.addEventListener('click', e => { const row = e.target.closest('.jr-pick-item'); if (row) choose(row.dataset.value); });
  if (!input) { const row = list.querySelector('.jr-pick-item.is-current') || list.querySelector('.jr-pick-item'); if (row) row.focus(); return; }
  input.addEventListener('input', () => { list.innerHTML = journeyPickListHtml(journeyPickMatches(entries, input.value)); });
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const first = list.querySelector('.jr-pick-item');
    if (first) choose(first.dataset.value);
  });
  input.focus();
}
