/* ═══════════════════════════════════════════════════════════════════════════
   HUBSPOT — the "hubspot" tab on the Integrations page (HUBSPOT_CHANGES Parts
   1 and 1b).

   A workspace reads from several HubSpot accounts (the server says how many:
   `max`), each under a NAME the workspace gives it, so that nobody confuses
   them — the name is what a deal, a note or a workflow will say it came
   from. The CRM only reads from HubSpot. This part connects. The server says
   who may do what (can_manage: owners and admins connect, rename, check again
   and disconnect; members see the list). A service key is sent once
   (POST /hubspot/connect) and never comes back. The disabling here is
   cosmetic: the routes in routes/hubspot.js are the real gate.

   Every connection says which account its key is of, how many deals and
   contacts it sees, and — line by line — what the key can read: the sync
   needs deals, contacts, owners, pipelines and notes, and HubSpot's reference
   does not name a scope for every one of them, so the server asks HubSpot
   for each and the card shows what is missing instead of failing later.

   Every refusal of the server carries a `code`; hsErrorText() says it in the
   page's language. Texts shared with the Cal.com card keep their cal_ keys.

     loadHubspot, renderHubspot, hsErrorText, hsCanHtml, hsConnectionHtml,
     showHsMsg, connectHubspot, checkHubspot, renameHubspot, cancelHubspotName,
     saveHubspotName, disconnectHubspot

   Parts 2 and 3: WHAT IS MIRRORED, per connection. Every block says it in a
   few lines (whose deals, which pipelines, how many stages are set, whether
   the sync is on, what the last run did, how many deals are linked) — to
   everyone. Owners and admins open it in place ("Set up" / "Change", one
   connection at a time): the owners and pipelines are read from HubSpot
   (POST /:id/options), ticked, each HubSpot stage is given a stage here or
   "only a note", and the sync is switched on. What is ticked lives in hsForm
   until Save (PUT /:id/settings); the page's boxes only report into it
   (hsTick, hsConnectPipeline, hsSetCreate, hsMapStage, hsSetSync), so nothing is read back out
   of the markup. "Preview" (POST /:id/preview) counts what would come over
   without bringing it; "Import now" / "Sync now" (POST /:id/sync) runs once —
   the first run of a connection asks before it adds anything.

     hsFind, hsSettingsOf, hsOptionsOf, hsFormOf, hsPipelinesInPlay,
     hsRunSentence, hsSummaryHtml, hsCrmStageOptions, hsStagesHtml,
     hsSettingsHtml, hsPreviewHtml, openHubspotSettings, cancelHubspotSettings,
     hsTick, hsMapStage, hsSetSync, hsSettingsBody, saveHubspotSettings,
     previewHubspot, syncHubspot

   Part 4: WHOSE contacts and deals is our TEAM's, not HubSpot's owners'. The
   tick list is the CRM's own team (`members`, read with ensureMembers()); a
   HubSpot deal comes over when its contact is assigned HERE to someone ticked,
   or it belongs to a deal here that is theirs. Who owns it in HubSpot does not
   matter; no contact is ever added. The settings send `member_ids` (numbers).
   HubSpot's owners are still read (they name who wrote a note) — no longer
   ticked.

     hsTeam, hsEnsureTeam

   Part 5: PIPELINES ARE CONNECTED. Each HubSpot pipeline goes to one of OUR
   pipelines, or is "Not synced"; each connected one has the switch "Create a
   new deal when none is found" (on unless switched off). A HubSpot deal is
   linked to its contact's deal in the connected pipeline here (titles no
   longer decide, but among several). This replaces the pipeline tick list and
   "New deals go to". The stages of a connected HubSpot pipeline can only be
   given a stage of the pipeline it is connected to; when a connection changes,
   a stage set for another pipeline goes. The settings send `pipeline_map`
   ({ "<HubSpot pipeline>": { pipeline_id, create } }) beside member_ids,
   stage_map and sync_on. Preview and the run need someone ticked AND a
   pipeline connected; what was not created (switch off) is counted `no_deal`.

     hsStagesKept, hsPipesHtml, hsConnectPipeline, hsSetCreate, hsEnsurePipelines
   ═══════════════════════════════════════════════════════════════════════════ */

let hubspotData = null;
let hsRenaming = null;   // the id of the connection whose name is being typed, or null
let hsOpen = null;       // the id of the connection whose settings are open, or null
let hsForm = null;       // what is ticked and chosen there, until Save: { member_ids, pipeline_map, stage_map, sync_on }
let hsStale = false;     // the open lists are the ones last read: HubSpot could not be asked just now
let hsPreviews = {};     // connection id → the last preview the server counted (gone when its settings are saved or it ran)

// The CRM's team (auth.js ensureMembers): who can be ticked, and whose names the summary says. A team that cannot be
// read leaves the list empty; the connections are drawn all the same.
function hsEnsureTeam() { return typeof ensureMembers === 'function' ? Promise.resolve().then(ensureMembers).catch(() => {}) : Promise.resolve(); }
function hsTeam() {
  return (Array.isArray(members) ? members : []).filter(m => m && Number.isInteger(Number(m.id)) && Number(m.id) > 0)
    .map(m => ({ id: Number(m.id), name: String(m.name || m.email || m.id), email: String(m.email || '') }));
}

// The CRM's own pipelines (auth.js ensurePipelines): what a HubSpot pipeline can be connected to, and whose names the
// summary says. Pipelines that cannot be read leave the names out; the connections are drawn all the same.
function hsEnsurePipelines() { return typeof ensurePipelines === 'function' ? Promise.resolve().then(ensurePipelines).catch(() => {}) : Promise.resolve(); }

async function loadHubspot() {
  const [data] = await Promise.all([api.get('/api/integrations/hubspot'), hsEnsureTeam(), hsEnsurePipelines()]);
  if (!data || data.error) return;
  hubspotData = data;
  renderHubspot();
}

// The server's refusal, in the page's language. An unknown code falls back to the general line.
const HS_ERROR_KEYS = { key_shape: 'hs_err_key_shape', rejected: 'hs_err_rejected', unreachable: 'hs_err_unreachable', limit: 'hs_err_limit', reseal: 'hs_err_reseal',
  max: 'hs_err_max', name: 'hs_err_name', name_taken: 'hs_err_name_taken', not_found: 'hs_err_not_found',
  settings: 'hs_err_settings', stage: 'hs_err_stage', pipeline: 'hs_err_pipeline', no_owners: 'hs_err_no_owners', no_pipelines: 'hs_err_no_pipelines', busy: 'hs_err_busy', member: 'hs_err_member' };
function hsErrorText(res) {
  if (!res) return t('cal_err_generic');
  return t(HS_ERROR_KEYS[res.code] || 'cal_err_generic');
}

// What the key can read, one line per ability, in the server's order. `can[a]` is true, or why not.
const HS_ABILITIES = ['deals', 'contacts', 'owners', 'pipelines', 'notes'];
const HS_CAN_KEYS = { scope: 'hs_can_scope', limit: 'hs_can_limit', error: 'hs_can_error' };
function hsCanHtml(h) {
  const can = (h && h.can) || {}, missing = Array.isArray(h && h.missing_scopes) ? h.missing_scopes : [];
  const rows = HS_ABILITIES.map(a => {
    const ok = can[a] === true;
    return `<tr><td class="strong">${esc(t('hs_a_' + a))}</td><td><span class="badge ${ok ? 'badge-success' : 'badge-danger'}">${esc(ok ? t('hs_can_yes') : t(HS_CAN_KEYS[can[a]] || 'hs_can_error'))}</span></td></tr>`;
  }).join('');
  return `<table class="table compact"><tbody>${rows}</tbody></table>${missing.length ? `<p class="help">${esc(tf('hs_missing', { scopes: missing.join(', ') }))}</p>` : ''}`;
}

/* ---------- what is mirrored: the settings of one connection (Parts 2 and 3) ---------- */
function hsFind(id) { return ((hubspotData && hubspotData.connections) || []).find(x => Number(x.id) === Number(id)) || null; }
// A connection's settings as the server answers them, every one in the shape the page counts on. pipeline_map: a
// HubSpot pipeline → { pipeline_id (ours, a number), create (on unless it is false) }; anything else is left out.
function hsSettingsOf(h) {
  const s = (h && h.settings) || {}, obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const ids = a => (Array.isArray(a) ? [...new Set(a.map(Number).filter(n => Number.isInteger(n) && n > 0))] : []);   // our team's ids: whole numbers
  const whole = v => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const pipes = Object.entries(obj(s.pipeline_map)).filter(([k, v]) => k && v && typeof v === 'object' && whole(v.pipeline_id))
    .map(([k, v]) => [k, { pipeline_id: whole(v.pipeline_id), create: v.create !== false }]);
  return { member_ids: ids(s.member_ids), pipeline_map: Object.fromEntries(pipes),
    stage_map: Object.fromEntries(Object.entries(obj(s.stage_map)).filter(([, v]) => whole(v)).map(([k, v]) => [k, Number(v)])), sync_on: !!s.sync_on };
}
// The owners (who wrote a note) and pipelines of the account as HubSpot last named them.
function hsOptionsOf(h) {
  const o = (h && h.options) || {}, list = a => (Array.isArray(a) ? a.filter(x => x && typeof x === 'object' && x.id !== undefined && x.id !== null) : []);
  return { owners: list(o.owners).map(x => ({ id: String(x.id), name: String(x.name || x.email || x.id), email: String(x.email || '') })),
    pipelines: list(o.pipelines).map(p => ({ id: String(p.id), label: String(p.label || p.id), stages: list(p.stages).map(st => ({ id: String(st.id), label: String(st.label || st.id) })) })) };
}
// The stage mappings that fit the connections: a HubSpot stage whose pipeline is not synced has none, one whose
// pipeline is connected keeps only a stage of the pipeline it is connected to. A stage HubSpot does not list (lists
// never read, or gone) is kept as it is; without our pipelines read, what they hold cannot be checked.
function hsStagesKept(options, pipeMap, stageMap) {
  const pipeOf = new Map(options.pipelines.flatMap(p => p.stages.map(st => [st.id, p.id])));
  const stagesOf = id => ((pipelines.find(p => Number(p.id) === Number(id)) || {}).stages || []).map(st => Number(st.id));
  return Object.fromEntries(Object.entries(stageMap).filter(([hs, to]) => {
    if (!pipeOf.has(hs)) return true;
    const c = pipeMap[pipeOf.get(hs)];
    if (!c) return false;
    return !pipelines.length || stagesOf(c.pipeline_id).includes(Number(to));
  }));
}
// The settings as the open form starts with them. A pipeline or a stage here that no longer exists is not kept as a
// choice; a stage set for another pipeline than the connected one goes.
function hsFormOf(h) {
  const f = hsSettingsOf(h);
  if (pipelines.length) {
    for (const [k, c] of Object.entries(f.pipeline_map)) if (!pipelines.some(p => Number(p.id) === c.pipeline_id)) delete f.pipeline_map[k];
    const known = new Set(pipelines.flatMap(p => (p.stages || []).map(st => Number(st.id))));
    f.stage_map = Object.fromEntries(Object.entries(f.stage_map).filter(([, v]) => known.has(v)));
  }
  f.stage_map = hsStagesKept(hsOptionsOf(h), f.pipeline_map, f.stage_map);
  return f;
}
// The HubSpot pipelines a connection mirrors: those HubSpot lists that are connected to a pipeline here.
function hsPipelinesInPlay(options, pipeMap) { return options.pipelines.filter(p => Object.hasOwn(pipeMap, p.id)); }
// Our pipeline's name — or, when it no longer exists, that it does not (when our pipelines were read at all).
function hsCrmPipeName(id) {
  const p = pipelines.find(x => Number(x.id) === Number(id));
  return p ? String(p.name) : pipelines.length ? t('hs_crm_pipeline_gone') : String(id);
}

// What a run did, as one sentence: "3 deals new, 1 linked, 2 moved, 5 notes" — or why it failed.
const HS_RESULT_KEYS = { deals_made: 'hs_r_made', deals_linked: 'hs_r_linked', deals_moved: 'hs_r_moved', notes: 'hs_r_notes', changes: 'hs_r_changes', no_deal: 'hs_r_no_deal', skipped: 'hs_r_skipped', errors: 'hs_r_errors' };
function hsRunSentence(result) {
  if (!result || typeof result !== 'object') return '';
  // the server writes a run that ended as its code (no_owners, reseal, rejected, unreachable, limit, hubspot_error,
  // error): said in the page's words, like the same refusal of a button; anything else as it came
  if (result.error) return tf('hs_r_error', { error: Object.hasOwn(HS_ERROR_KEYS, result.error) ? hsErrorText({ code: result.error }) : /^[a-z_]+$/.test(String(result.error)) ? t('cal_err_generic') : String(result.error) });
  const parts = Object.keys(HS_RESULT_KEYS).filter(k => Number(result[k]) > 0).map(k => tf(HS_RESULT_KEYS[k], { n: Number(result[k]) }));
  return parts.length ? parts.join(', ') : t('hs_r_nothing');
}

// The few lines every block says about what it mirrors — to everyone.
function hsSummaryHtml(h) {
  const s = hsSettingsOf(h), o = hsOptionsOf(h), sync = (h && h.sync) || {}, team = hsTeam();
  const locale = currentLang === 'de' ? 'de-DE' : 'en-GB';
  const people = s.member_ids.map(id => (team.find(x => x.id === id) || {}).name || null);
  const who = !s.member_ids.length ? t('hs_sum_nobody') : people.every(Boolean) && people.length <= 4 ? people.join(', ') : tf('hs_sum_n_people', { n: s.member_ids.length });
  const play = hsPipelinesInPlay(o, s.pipeline_map), stages = play.flatMap(p => p.stages), set = stages.filter(st => s.stage_map[st.id]).length;
  const hsName = id => (o.pipelines.find(p => p.id === id) || {}).label || (o.pipelines.length ? t('hs_pipeline_gone') : id);
  const conns = Object.entries(s.pipeline_map);
  const which = !conns.length ? t('hs_sum_no_pipelines') : conns.map(([id, c]) => tf(c.create ? 'hs_sum_pipe' : 'hs_sum_pipe_nocreate', { hs: hsName(id), here: hsCrmPipeName(c.pipeline_id) })).join(', ');
  const ran = sync.last_at ? new Date(sync.last_at).toLocaleString(locale) + (sync.last ? ' — ' + hsRunSentence(sync.last) : '') : t('hs_never_run');
  const rows = [
    [t('hs_sum_whose'), who],
    [t('hs_set_pipelines'), which],
    [t('hs_sum_stages'), stages.length ? tf('hs_sum_stages_n', { a: set, b: stages.length }) : String(Object.keys(s.stage_map).length)],
    [t('hs_sum_sync'), t(s.sync_on ? 'hs_sync_on' : 'hs_sync_off') + (sync.running ? ' (' + t('hs_running') + ')' : '')],
    [t('hs_sum_last'), ran],
    [t('hs_sum_linked'), String(Number(sync.linked) || 0)],
  ];
  return `<table class="table compact hs-summary"><tbody>${rows.map(([k, v]) => `<tr><td class="strong">${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table>`;
}

// The stages a HubSpot stage can be given: none ("only a note"), or one of the pipeline its HubSpot pipeline is
// connected to — no other pipeline's.
function hsCrmStageOptions(chosen, pipelineId) {
  const p = pipelines.find(x => Number(x.id) === Number(pipelineId));
  return `<option value=""${chosen ? '' : ' selected'}>${esc(t('hs_opt_note_only'))}</option>` +
    ((p && p.stages) || []).map(st => `<option value="${Number(st.id)}"${Number(st.id) === Number(chosen) ? ' selected' : ''}>${esc(st.name)}</option>`).join('');
}
// For every connected HubSpot pipeline: its stages, each with the stage here it leads to.
function hsStagesHtml(h, form) {
  const play = hsPipelinesInPlay(hsOptionsOf(h), form.pipeline_map);
  const head = `<div class="label">${esc(t('hs_set_stages'))}</div><p class="help">${esc(t('hs_set_stages_hint'))}</p>`;
  if (!play.length) return head + `<p class="empty-inline">${esc(t('hs_set_stages_none'))}</p>`;
  return head + play.map(p => {
    const to = form.pipeline_map[p.id].pipeline_id;
    return `<div class="hs-stage-pipe">${esc(tf('hs_sum_pipe', { hs: p.label, here: hsCrmPipeName(to) }))}</div>
      <table class="table compact hs-stage-map"><thead><tr><th>${esc(t('hs_set_stage_hs'))}</th><th>${esc(t('hs_set_stage_here'))}</th></tr></thead><tbody>${p.stages.map(st =>
        `<tr><td>${esc(st.label)}</td><td><select class="form-control" data-stage="${esc(st.id)}" aria-label="${esc(tf('hs_set_stage_aria', { stage: st.label }))}" onchange="hsMapStage(this)">${hsCrmStageOptions(form.stage_map[st.id], to)}</select></td></tr>`).join('')}</tbody></table>`;
  }).join('');
}
// Every HubSpot pipeline, with the pipeline here it goes to ("Not synced" first) and — when it goes somewhere — the
// switch for a deal that is not found there. A pipeline connected once that HubSpot no longer lists is shown too, so
// that it can be set to "Not synced". Each select has an id by its row, to be given the focus again after a redraw.
function hsPipesHtml(h, form) {
  const id = Number(h.id), o = hsOptionsOf(h);
  const pipes = [...o.pipelines, ...Object.keys(form.pipeline_map).filter(k => !o.pipelines.some(p => p.id === k)).map(k => ({ id: k, label: t('hs_pipeline_gone'), gone: true }))];
  const head = `<div class="label">${esc(t('hs_set_pipelines'))}</div><p class="help">${esc(t('hs_set_pipelines_hint'))}</p>`;
  if (!pipes.length) return head + `<p class="empty-inline">${esc(t('hs_set_no_pipelines'))}</p>`;
  return head + `<table class="table compact hs-pipe-map"><thead><tr><th>${esc(t('hs_set_pipe_hs'))}</th><th>${esc(t('hs_set_pipe_here'))}</th><th>${esc(t('hs_set_pipe_new'))}</th></tr></thead><tbody>${pipes.map((p, i) => {
    const c = form.pipeline_map[p.id];
    return `<tr><td>${esc(p.label)}${p.gone ? ` <span class="muted">${esc(p.id)}</span>` : ''}</td>
      <td><select class="form-control" id="hs-pipe-${id}-${i}" data-hspipe="${esc(p.id)}" data-row="${i}" aria-label="${esc(tf('hs_set_pipe_aria', { pipeline: p.label }))}" onchange="hsConnectPipeline(this)"><option value=""${c ? '' : ' selected'}>${esc(t('hs_opt_not_synced'))}</option>${
        pipelines.map(x => `<option value="${Number(x.id)}"${c && c.pipeline_id === Number(x.id) ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></td>
      <td>${c ? `<label class="jr-check"><input type="checkbox" data-hspipe="${esc(p.id)}" aria-label="${esc(tf('hs_set_create_aria', { pipeline: p.label }))}" onchange="hsSetCreate(this)"${c.create ? ' checked' : ''}><span>${esc(t('hs_set_create'))}</span></label>` : ''}</td></tr>`;
  }).join('')}</tbody></table><p class="help">${esc(t('hs_set_create_hint'))}</p>`;
}
// The open settings of one connection. Every box reports into hsForm; nothing is read back out of this markup.
function hsSettingsHtml(h, form, stale) {
  const id = Number(h.id), team = hsTeam();
  const gone = form.member_ids.filter(x => !team.some(m => m.id === x)).map(x => ({ id: x, name: t('hs_member_gone'), email: '' }));   // ticked once, no longer in the team: shown so that it can be unticked
  const tick = (kind, x, on, more) => `<label class="jr-check"><input type="checkbox" data-kind="${kind}" data-id="${esc(x.id)}" onchange="hsTick(this)"${on ? ' checked' : ''}><span>${esc(x.name)}</span>${more ? `<span class="muted">${esc(more)}</span>` : ''}</label>`;
  const people = [...team, ...gone];
  return `<div class="hs-set" id="hs-set-${id}">
      ${stale ? `<p class="help hs-stale">${esc(t('hs_options_stale'))}</p>` : ''}
      <div class="hs-set-part"><div class="label">${esc(t('hs_set_whose'))}</div><p class="help">${esc(t('hs_set_whose_hint'))}</p>
        ${people.length ? `<div class="jr-checks">${people.map(x => tick('member', x, form.member_ids.includes(x.id), x.email)).join('')}</div>` : `<p class="empty-inline">${esc(t('hs_set_no_team'))}</p>`}</div>
      <div class="hs-set-part" id="hs-pipes-${id}">${hsPipesHtml(h, form)}</div>
      <div class="hs-set-part" id="hs-stages-${id}">${hsStagesHtml(h, form)}</div>
      <div class="hs-set-part"><label class="switch-row"><input type="checkbox" class="switch" onchange="hsSetSync(this)"${form.sync_on ? ' checked' : ''}> <span>${esc(t('hs_set_sync'))}</span></label>
        <p class="help">${esc(t('hs_set_sync_hint'))}</p></div>
      <div class="hs-conn-actions"><button class="btn btn-primary btn-sm" type="button" onclick="saveHubspotSettings(${id}, this)">${esc(t('btn_save'))}</button>
        <button class="btn btn-sm" type="button" onclick="cancelHubspotSettings()">${esc(t('btn_cancel'))}</button></div></div>`;
}
// What a preview counted: what would come over, without bringing it.
function hsPreviewHtml(p) {
  if (!p || typeof p !== 'object') return '';
  const n = k => Number(p[k]) || 0, odd = Array.isArray(p.unmapped_stages) ? p.unmapped_stages.filter(x => x && typeof x === 'object') : [];
  const rows = [
    [t('hs_a_deals'), tf('hs_pv_deals_v', { n: n('deals'), made: n('deals_new'), linked: n('deals_linked') })],
    [t('hs_pv_no_deal'), tf('hs_pv_no_deal_v', { n: n('no_deal') })],
    [t('hs_pv_skipped'), tf('hs_pv_skipped_v', { n: n('skipped') })],
    [t('hs_pv_unmapped'), odd.length ? odd.map(x => `${x.label || x.id} (${Number(x.count) || 0})`).join(', ') : t('hs_pv_none')],
  ];
  return `<div class="hs-preview"><div class="section-title">${esc(t('hs_btn_preview'))}</div><table class="table compact"><tbody>${rows.map(([k, v]) => `<tr><td class="strong">${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table>${
    p.capped ? `<p class="help">${esc(t('hs_pv_capped'))}</p>` : ''}</div>`;
}

// One connection: its name (or the box to type a new one), the account behind it, what its key reads, what it
// mirrors (or, opened, the settings for that), its buttons. more: { open, form, stale, preview }.
function hsConnectionHtml(h, manage, renaming, more = {}) {
  const locale = currentLang === 'de' ? 'de-DE' : 'en-GB';
  const at = v => (v ? new Date(v).toLocaleString(locale) : '');
  const id = Number(h.id);
  const whole = HS_ABILITIES.every(a => h.can && h.can[a] === true) && !h.last_error;
  const seen = h.deals === null || h.contacts === null || h.deals === undefined || h.contacts === undefined ? '' : tf('hs_seen', { deals: h.deals, contacts: h.contacts });
  const facts = [
    [t('hs_f_account'),          [h.account, h.domain].filter(Boolean).join(', ')],
    [t('hs_f_portal'),           h.portal_id === null || h.portal_id === undefined ? '' : String(h.portal_id)],
    [t('cal_fact_timezone'),     h.timezone || ''],
    [t('hs_f_seen'),             seen],
    [t('cal_fact_connected_by'), h.connected_by_name ? tf('cal_connected_by_on', { name: h.connected_by_name, date: at(h.connected_at) }) : at(h.connected_at)],
    [t('hs_f_checked'),          at(h.checked_at) + (h.last_error ? ' — ' + tf('hs_last_error', { error: h.last_error }) : '')],
  ].filter(([, v]) => v);
  const head = renaming
    ? `<input type="text" class="form-control hs-conn-name" id="hs-rename-${id}" maxlength="60" value="${esc(h.name)}" aria-label="${esc(t('hs_name_aria'))}" autocomplete="off">
       <button class="btn btn-primary btn-sm" type="button" onclick="saveHubspotName(${id}, this)">${esc(t('hs_btn_save_name'))}</button>
       <button class="btn btn-sm" type="button" onclick="cancelHubspotName()">${esc(t('btn_cancel'))}</button>`
    : `<h3>${esc(h.name)}</h3>${whole ? '' : `<span class="badge badge-danger">${esc(t('hs_attention'))}</span>`}`;
  const open = !!more.open && manage && !renaming && !!more.form;
  const set = hsSettingsOf(h), ran = !!(h.sync && (Number(h.sync.linked) > 0 || h.sync.last_at));
  const ticked = set.member_ids.length > 0 && Object.keys(set.pipeline_map).length > 0;
  // Preview and the run need somebody ticked and a pipeline connected: until then "Set up" is the one thing to do
  const buttons = manage && !renaming && !open ? `<div class="hs-conn-actions">
        <button class="btn btn-sm${ticked ? '' : ' btn-primary'}" type="button" onclick="openHubspotSettings(${id}, this)">${esc(t(ticked ? 'hs_btn_change' : 'hs_btn_setup'))}</button>${ticked ? `
        <button class="btn btn-sm" type="button" onclick="previewHubspot(${id}, this)">${esc(t('hs_btn_preview'))}</button>
        <button class="btn btn-sm btn-primary" type="button" onclick="syncHubspot(${id}, this)">${esc(t(ran ? 'hs_btn_sync' : 'hs_btn_import'))}</button>` : ''}
        <button class="btn btn-sm" type="button" onclick="checkHubspot(${id}, this)">${esc(t('hs_btn_check'))}</button>
        <button class="btn btn-sm" type="button" onclick="renameHubspot(${id})">${esc(t('hs_btn_rename'))}</button>
        <button class="btn btn-sm btn-danger" type="button" onclick="disconnectHubspot(${id})">${esc(t('cal_btn_disconnect'))}</button></div>` : '';
  const mirror = `<div class="hs-conn-mirror"><div class="section-title">${esc(t('hs_mirror_label'))}</div>${open ? hsSettingsHtml(h, more.form, !!more.stale) : hsSummaryHtml(h) + hsPreviewHtml(more.preview)}</div>`;
  return `<div class="intg-section hs-conn" data-hs="${id}">
      <div class="intg-section-head hs-conn-head">${head}</div>
      <table class="table compact"><tbody>${facts.map(([k, v]) => `<tr><td class="strong">${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table>
      <div class="hs-conn-can"><div class="section-title">${esc(t('hs_can_label'))}</div>${hsCanHtml(h)}</div>${mirror}${buttons}</div>`;
}

// Everything is decided by what the server answered: the connections, can_manage and max.
function renderHubspot() {
  const d = hubspotData;
  const card = document.getElementById('hs-card'); if (!d || !card) return;
  const list = Array.isArray(d.connections) ? d.connections : [], manage = !!d.can_manage, max = Number(d.max) || 0, room = list.length < max;
  const show = (id, on) => document.getElementById(id)?.classList.toggle('hidden', !on);
  const status = document.getElementById('hs-status');
  if (status) { status.textContent = list.length ? tf('hs_status_n', { n: list.length }) : t('cal_status_none'); status.className = 'badge' + (list.length ? ' badge-success' : ''); }
  if (hsRenaming !== null && !list.some(h => Number(h.id) === hsRenaming)) hsRenaming = null;
  if (hsOpen !== null && !(manage && list.some(h => Number(h.id) === hsOpen))) { hsOpen = null; hsForm = null; hsStale = false; }
  show('hs-readonly-hint', !manage);
  show('hs-none', !list.length && !manage);
  show('hs-connect-section', manage && room);
  show('hs-actions', manage);
  show('hs-connect-btn', manage && room);
  const full = document.getElementById('hs-max');
  if (full) { full.textContent = tf('hs_max', { n: max }); full.classList.toggle('hidden', !(manage && !room)); }
  const listEl = document.getElementById('hs-list');
  if (listEl) listEl.innerHTML = list.map(h => hsConnectionHtml(h, manage, manage && hsRenaming === Number(h.id),
    { open: hsOpen === Number(h.id), form: hsForm, stale: hsStale, preview: hsPreviews[Number(h.id)] })).join('');
}

function showHsMsg(text, ok) {
  const el = document.getElementById('hs-msg'); if (!el) return;
  el.textContent = text;
  el.className   = 'workspace-name-msg ' + (ok ? 'success' : 'error');
  setTimeout(() => el.classList.add('hidden'), ok ? 2500 : 8000);
}

// The key goes to the server once, with the name it is to go by; both fields are emptied when it worked, the key
// whatever the outcome of the request.
async function connectHubspot(btn) {
  const input = document.getElementById('hs-key'), nameEl = document.getElementById('hs-name');
  const key = input ? input.value.trim() : '', name = nameEl ? nameEl.value.trim() : '';
  if (!key) { showHsMsg(t('hs_key_required'), false); input?.focus(); return; }
  if (btn) btn.disabled = true;
  try {
    const res = await api.post('/api/integrations/hubspot/connect', { key, name });
    if (input) input.value = '';
    if (!res || res.error) { showHsMsg(hsErrorText(res), false); return; }
    if (nameEl) nameEl.value = '';
    hubspotData = res; renderHubspot();
    const made = (res.connections || []).find(h => h.id === res.id);
    showHsMsg(res.renewed && made ? tf('hs_renewed_msg', { name: made.name }) : t('hs_connected_msg'), true);
  } finally { if (btn) btn.disabled = false; }
}

// Asks HubSpot again with the saved key: after a scope was added to the key, or to see that it still works.
async function checkHubspot(id, btn) {
  if (btn) btn.disabled = true;
  try {
    const res = await api.post(`/api/integrations/hubspot/${Number(id)}/check`, {});
    if (!res || res.error) { showHsMsg(hsErrorText(res), false); if (res) loadHubspot(); return; }   // read again: the connection says why its last check failed, or is gone
    hubspotData = res; renderHubspot();
    showHsMsg(t('hs_checked_msg'), true);
  } finally { if (btn) btn.disabled = false; }
}

function renameHubspot(id) {
  hsOpen = null; hsForm = null; hsStale = false;   // one thing open at a time
  hsRenaming = Number(id); renderHubspot();
  const input = document.getElementById(`hs-rename-${Number(id)}`);
  if (input) { input.focus(); input.select?.(); }
}
function cancelHubspotName() { hsRenaming = null; renderHubspot(); }
async function saveHubspotName(id, btn) {
  const input = document.getElementById(`hs-rename-${Number(id)}`);
  const name = input ? input.value.trim() : '';
  if (!name) { showHsMsg(t('hs_err_name'), false); input?.focus(); return; }
  if (btn) btn.disabled = true;
  try {
    const res = await api.put(`/api/integrations/hubspot/${Number(id)}`, { name });
    if (!res || res.error) { showHsMsg(hsErrorText(res), false); if (res?.code === 'not_found') { hsRenaming = null; loadHubspot(); } return; }
    hsRenaming = null; hubspotData = res; renderHubspot();
    showHsMsg(t('hs_renamed_msg'), true);
  } finally { if (btn) btn.disabled = false; }
}

async function disconnectHubspot(id) {
  const h = (hubspotData?.connections || []).find(x => Number(x.id) === Number(id));
  const ok = await ui.confirm({ title: tf('hs_disconnect_q', { name: h ? h.name : 'HubSpot' }), message: t('hs_disconnect_msg'), confirmLabel: t('cal_btn_disconnect'), danger: true });
  if (!ok) return;
  const res = await api.del(`/api/integrations/hubspot/${Number(id)}`);
  if (!res || res.error) { showHsMsg(hsErrorText(res), false); if (res?.code === 'not_found') loadHubspot(); return; }
  hubspotData = res; renderHubspot();
  showHsMsg(t('hs_disconnected_msg'), true);
}

/* ---------- what is mirrored: opening, ticking, saving, previewing, running ---------- */
// Opens one connection's settings: the team is read here, the owners and pipelines from HubSpot now. When HubSpot
// cannot be asked but the lists were read before, the settings open with those, and say so.
async function openHubspotSettings(id, btn) {
  id = Number(id);
  if (btn) btn.disabled = true;
  try {
    await hsEnsurePipelines();                                              // the CRM's own pipelines and stages, to choose from
    await hsEnsureTeam();                                                   // the CRM's team, to tick
    const res = await api.post(`/api/integrations/hubspot/${id}/options`, {});
    let stale = false;
    if (!res || res.error) {
      const had = hsFind(id), known = hsOptionsOf(had);
      showHsMsg(hsErrorText(res), false);
      if (res?.code === 'not_found') { loadHubspot(); return; }
      if (!had || !(known.owners.length || known.pipelines.length)) return;
      stale = true;
    } else hubspotData = res;
    const h = hsFind(id);
    if (!h) { renderHubspot(); return; }
    hsRenaming = null; hsOpen = id; hsStale = stale; hsForm = hsFormOf(h);
    renderHubspot();
  } finally { if (btn) btn.disabled = false; }
}
function cancelHubspotSettings() { hsOpen = null; hsForm = null; hsStale = false; renderHubspot(); }

// A tick box of the open settings: someone of our team (their id, a number).
function hsTick(el) {
  if (!hsForm || !el || !el.dataset || el.dataset.kind !== 'member') return;
  const raw = String(el.dataset.id ?? ''), id = /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : null;
  if (!id) return;
  hsForm.member_ids = el.checked ? [...new Set([...hsForm.member_ids, id])] : hsForm.member_ids.filter(x => x !== id);
}
// A HubSpot pipeline (data-hspipe) goes to one of our pipelines, or is not synced (""). Newly connected, its switch is
// on; moved to another of ours, it keeps it. A stage set for another pipeline than the one it goes to now goes. The
// pipelines part and the stages part are drawn again, and the select that was changed gets the focus back.
function hsConnectPipeline(el) {
  if (!hsForm || !el || !el.dataset) return;
  const hs = String(el.dataset.hspipe ?? ''), raw = String(el.value ?? ''), to = Number(raw);
  if (!hs) return;
  if (raw === '') delete hsForm.pipeline_map[hs];
  else if (Number.isInteger(to) && to > 0 && pipelines.some(p => Number(p.id) === to)) hsForm.pipeline_map[hs] = { pipeline_id: to, create: hsForm.pipeline_map[hs] ? hsForm.pipeline_map[hs].create : true };
  else return;   // no pipeline of ours
  const h = hsFind(hsOpen); if (!h) return;
  hsForm.stage_map = hsStagesKept(hsOptionsOf(h), hsForm.pipeline_map, hsForm.stage_map);
  const id = Number(hsOpen), pipes = document.getElementById(`hs-pipes-${id}`), stages = document.getElementById(`hs-stages-${id}`);
  if (pipes) pipes.innerHTML = hsPipesHtml(h, hsForm);
  if (stages) stages.innerHTML = hsStagesHtml(h, hsForm);
  const row = Number(el.dataset.row);
  if (Number.isInteger(row) && row >= 0) document.getElementById(`hs-pipe-${id}-${row}`)?.focus?.();
}
// The switch of a connected HubSpot pipeline: a deal that is not found there is created, or left alone.
function hsSetCreate(el) {
  if (!hsForm || !el || !el.dataset) return;
  const c = hsForm.pipeline_map[String(el.dataset.hspipe ?? '')];
  if (c) c.create = !!el.checked;
}
// A HubSpot stage (data-stage) is given a stage of the pipeline its HubSpot pipeline goes to, or none ("only a note").
function hsMapStage(el) {
  if (!hsForm || !el || !el.dataset) return;
  const stage = String(el.dataset.stage ?? ''), to = Number(el.value);
  if (!stage) return;
  if (!(Number.isInteger(to) && to > 0)) { delete hsForm.stage_map[stage]; return; }
  const h = hsFind(hsOpen);
  if (!h || !Object.hasOwn(hsStagesKept(hsOptionsOf(h), hsForm.pipeline_map, { [stage]: to }), stage)) return;   // not a stage of the pipeline it goes to
  hsForm.stage_map[stage] = to;
}
function hsSetSync(el) { if (hsForm && el) hsForm.sync_on = !!el.checked; }
// What Save sends: everything the open settings show.
function hsSettingsBody(form) {
  return { member_ids: [...form.member_ids], pipeline_map: Object.fromEntries(Object.entries(form.pipeline_map).map(([k, c]) => [k, { pipeline_id: Number(c.pipeline_id), create: c.create !== false }])),
    stage_map: { ...form.stage_map }, sync_on: !!form.sync_on };
}
async function saveHubspotSettings(id, btn) {
  id = Number(id);
  if (!hsForm || hsOpen !== id) return;
  if (btn) btn.disabled = true;
  try {
    const res = await api.put(`/api/integrations/hubspot/${id}/settings`, hsSettingsBody(hsForm));
    if (!res || res.error) { showHsMsg(hsErrorText(res), false); if (res?.code === 'not_found') { hsOpen = null; hsForm = null; loadHubspot(); } return; }
    hsOpen = null; hsForm = null; hsStale = false; delete hsPreviews[id];   // a preview counted with the settings of before
    hubspotData = res; renderHubspot();
    showHsMsg(t('hs_saved_msg'), true);
  } finally { if (btn) btn.disabled = false; }
}

// Counts what would come over now — nothing is brought.
async function previewHubspot(id, btn) {
  id = Number(id);
  if (btn) btn.disabled = true;
  try {
    const res = await api.post(`/api/integrations/hubspot/${id}/preview`, {});
    if (!res || res.error || !res.preview) { showHsMsg(hsErrorText(res), false); if (res?.code === 'not_found') loadHubspot(); return; }
    hsPreviews[id] = res.preview; renderHubspot();
  } finally { if (btn) btn.disabled = false; }
}
// One run now. The first run of a connection adds deals (never contacts): it asks first, with the preview's numbers
// when one was made.
async function syncHubspot(id, btn) {
  id = Number(id);
  const h = hsFind(id); if (!h) return;
  const first = !(h.sync && (Number(h.sync.linked) > 0 || h.sync.last_at)), p = hsPreviews[id];
  if (first) {
    const ok = await ui.confirm({ title: tf('hs_import_q', { name: h.name }), confirmLabel: t('hs_btn_import'),
      message: p ? tf('hs_import_msg_n', { deals: Number(p.deals_new) || 0, linked: Number(p.deals_linked) || 0 }) : t('hs_import_msg') });
    if (!ok) return;
  }
  if (btn) btn.disabled = true;
  try {
    const res = await api.post(`/api/integrations/hubspot/${id}/sync`, {});
    if (!res || res.error) { showHsMsg(hsErrorText(res), false); if (res && res.code !== 'no_owners' && res.code !== 'no_pipelines') loadHubspot(); return; }   // read again: the block says what the run left behind
    delete hsPreviews[id];
    hubspotData = res; renderHubspot();
    showHsMsg(tf('hs_sync_done', { what: hsRunSentence(res.result) || t('hs_r_nothing') }), true);
  } finally { if (btn) btn.disabled = false; }
}
