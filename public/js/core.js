/* ═══════════════════════════════════════════════════════════════════════════
   CORE — the foundation every other client file is built on. Loaded FIRST.

   There are no modules in the browser here: every public/js file shares one
   global scope and is loaded by a <script> tag in index.html. This file
   declares the shared state and the helpers, so nothing else can run without
   it. If you are new, read this file before any other client file.

   WHAT LIVES HERE
     1. Global state   — currentUser, currentWorkspace, and the per-page caches
                         (contacts, deals, pipelines, objects, …). Every other
                         file reads and writes these directly.
                         ⚠ Add a global here → also reset it in resetClientState()
                         (auth.js), or the next user to log in in the same tab
                         sees the previous user's data.
     2. i18n           — TRANSLATIONS.en / .de, t(key), tf(key, vars),
                         applyTranslations(), setLanguage(). A key must exist in
                         BOTH languages; tests/client assert that.
     3. Networking     — api.get/post/put/patch/del. Thin wrappers over fetch
                         that always parse JSON and never throw: a failed call
                         resolves to { error }. ALWAYS check `res.error`.
                         apiFetchSilent() is the same without the loading bar
                         (used by pollers so the bar does not flicker).
     4. Formatting     — esc() (HTML-escape — use it on EVERY interpolated
                         value), fmtDate, buildPageNumbers, initialsOf,
                         hashColor, avatar, icon.
     5. ui.*           — the design system in code: ui.popover, ui.menu,
                         ui.select, ui.modal, ui.drawer, ui.confirm, ui.toast.
                         Prefer these over hand-rolled markup and over the
                         browser's own dialogs.
     6. Shell          — setCrumbs, toggleRail, setSidebarWorkspace, the top-bar
                         New / help / user menus, the Ctrl-K command palette,
                         the theme toggle and the loading bar.

   FUNCTION MAP
     i18n        t, tf, roleLabel, applyTranslations, setLanguage
     format      esc, fmtDate, buildPageNumbers, icon, initialsOf, hashColor,
                 avatar, uid, waLink
     net         apiFetch, apiFetchSilent, api (get/post/put/patch/del), loader
     dom         $, $$, on (delegated listener), closeModal, toggleNoDate,
                 resetNoDate, toggleInlineNoDate, defaultNoDate
     theme       applyTheme, toggleDarkMode
     ui          ui.popover, ui.menu, ui.select, uiOverlay, ui.modal, ui.drawer,
                 ui.confirm, ui.toast, ui.formData, ui.closePopover
     shell       setCrumbs, toggleRail, applyRailState, setSidebarWorkspace,
                 openNewMenu, openHelpMenu, openUserMenu, openPalette, openBreak,
                 showShortcuts

   GOTCHA  esc() escapes & < > " — it does NOT escape single quotes. Never put
           an unescaped value inside a single-quoted HTML attribute.
   ═══════════════════════════════════════════════════════════════════════════ */

let currentUser      = null;
let currentWorkspace = null;
// The master CRM (MASTER_ACCESS_CHANGES Part 3): the session came from the admin console's "CRM access" tab, so the
// picker and the Workspaces page show every workspace, each opened as its owner, under the banner (auth.js)
let masterSession    = false;
let kanbanFields     = ['company', 'email'];

let contacts   = [];
let fields     = [];
let activities = [];
let members    = [];
let pipelines        = [];
let deals            = [];
let objects          = [];
let objectFields     = [];
let objectColumns    = [];
let objColDragIdx    = null;
let objCurrentPage   = 1;
let currentContactType = 'contact';
let dealFields       = [];
let dealKanbanFields = ['contact', 'value'];
let currentPipelineId = null;
let dealViewMode      = localStorage.getItem('dealViewMode') || 'kanban';
let dealColumns       = [];
let dealColDragIdx    = null;
let dragDealId        = null;
let dragContactId    = null;
let colDragIdx     = null;
let importData     = null;
let contactColumns = [];
let colWidths      = {};
let resizingCol    = null;
let currentPage    = 1;
const PAGE_SIZE    = 25;
let sortKey        = null;
let sortDir        = 'asc';
let activeFilters  = {};
let currentLang   = localStorage.getItem('lang') || 'de';   // the team is German; English stays one click away in Settings

const TRANSLATIONS = {
  en: {
    nav_deals:'Deals', nav_contacts:'Contacts', nav_activities:'Activities', nav_settings:'Settings', nav_board:'Board',
    // Shell (sidebar groups, top bar, menus, command palette)
    sb_workspace:'Workspace', sb_tools:'Tools', nav_tasks:'Tasks', nav_chat:'Team Chat', nav_calendar:'Calendar', nav_analytics:'Analytics', nav_integrations:'Integrations', nav_workspaces:'Workspaces',
    topbar_search:'Go to a page…', topbar_new:'New', new_deal:'Deal', new_contact:'Contact', new_task:'Task',
    kbd_shortcuts:'Keyboard shortcuts', start_tour:'Start the product tour', btn_close:'Close',
    sc_search:'Search and jump to a page', sc_close:'Close dialog or menu', sc_move:'Move in menus and search', palette_none:'No page matches', palette_group_pages:'Go to',
    // The break: the hidden falling-block game (js/break-game.js asks for these words; the landing page has the same)
    brk_title:'Quick break', brk_close:'Close', brk_field:'Playing field', brk_hold:'Hold', brk_next:'Next up',
    brk_score:'Score', brk_lines:'Lines', brk_level:'Level', brk_record:'High score',
    brk_pause:'Pause', brk_resume:'Resume', brk_board:'High scores', brk_back:'Back to the game', brk_again:'Play again',
    brk_over:'Game over. {n} points.', brk_place:'Place {n} on the board!', brk_name_label:'Name for the high scores', brk_name_default:'Guest', brk_save:'Save',
    brk_board_empty:'No entries yet. First place is open.', brk_scope_browser:'Kept in this browser.', brk_scope_team:'The whole team\u2019s high scores.',
    brk_help:'Arrow keys move and turn, space drops, C holds, P pauses.',
    brk_pad:'Controls', brk_key_left:'Left', brk_key_right:'Right', brk_key_rotate:'Turn', brk_key_down:'Down', brk_key_drop:'Drop', brk_key_hold:'Hold piece',
    kbd_to_move:'to move', kbd_to_open:'to open', kbd_to_close:'to close',
    set_miro:'Miro Board', hint_miro:'Paste the embed URL from Miro → Share → Embed.',
    add_deal:'Add deal', lbl_deal_title:'Title', lbl_deal_value:'Value',
    // Deals page (board, list, summary, toolbar, menus)
    deals_in_pipeline:'{n} deals in {p}', deals_all_pipelines:'{n} deals across all pipelines', search_deals:'Search deals',
    kpi_pipeline_value:'Pipeline value', kpi_deals:'Deals', kpi_avg_deal:'Average deal', kpi_urgent:'Urgent', kpi_urgent_foot:'High or very urgent', kpi_deals_foot:'in this view', kpi_avg_foot:'of deals with a value', strip_label:'Pipeline value by stage',
    chip_owner:'Owner', chip_urgency:'Urgency', chip_stage:'Stage', filter_all:'All', or_higher:'or higher', clear_filters:'Clear filters', btn_columns:'Columns', show_summary:'Show summary', hide_summary:'Hide summary',
    view_board:'Board', view_list:'List', no_deals_match:'No deals match your filters', try_removing_filter:'Try removing a filter.', n_selected:'{n} selected', clear_selection:'Clear selection', bulk_set_unassigned:'{n} set to "Unassigned"',
    move_to_stage:'Move to stage', set_urgency:'Set urgency', open_deal:'Open deal', delete_deal:'Delete deal', delete_deal_q:'Delete this deal?', delete_deals_q:'Delete {n} deals?', delete_deal_msg:'The deal and its activity history will be removed. This cannot be undone.',
    deal_deleted:'Deal deleted', deals_deleted:'{n} deals deleted', moved_to:'Moved to {s}', deals_moved_to:'{n} deals moved to {s}', undo:'Undo', import_csv:'Import from CSV', export_csv:'Export to CSV', manage_pipelines:'Manage pipelines', exported_n:'Exported {n} deals',
    no_contact:'No contact', not_set:'Not set', created_lbl:'Created', updated_lbl:'Updated', of_deals:'{a} of {b} deals', total_lbl:'Total', col_urgency:'Urgency', col_owner:'Owner', col_title:'Deal', col_pipeline:'Pipeline', no_pipeline_selected:'Select a pipeline to see the board, or switch to the list to see every deal.',
    n_deals:'{n} deals', no_deals_yet:'No deals yet', opt_all_pipelines:'All pipelines', urg_0:'No urgency', urg_1:'Low', urg_2:'Medium', urg_3:'High', urg_4:'Very urgent',
    // Activities page (toolbar, feed, export)
    search_activities:'Search activities', chip_type:'Type', chip_person:'Person', chip_deal:'Deal', activities_logged:'{n} logged, {m} in the last 7 days', no_activities_match:'No activities match your filters',
    delete_activity:'Delete activity', activity_deleted:'Activity deleted', export_activities_csv:'Exported {n} activities',
    // Activities page, full port (compose card, Period chip, day groups, rail, kebab)
    chip_period:'Period', period_all:'All time', period_today:'Today', period_7d:'Last 7 days', period_30d:'Last 30 days',
    act_verb_note:'Add note', act_verb_call:'Log call', act_verb_email:'Log email', act_verb_whatsapp:'Log message', act_verb_meeting:'Log meeting',
    act_ph_note:'Write a note', act_ph_call:'What was discussed on the call?', act_ph_email:'Summarise the email or paste its key points', act_ph_whatsapp:'Message text or summary of the chat', act_ph_meeting:'What was discussed in the meeting?',
    act_err_text:'Add a short description before saving.', act_err_link:'Link a deal or a contact so the entry can be found later.', act_err_save:'Could not save the entry. Try again.', act_logged:'{type} logged',
    act_compose_aria:'Log a new activity', opt_no_deal:'No deal', opt_no_contact:'No contact', one_activity:'1 activity', n_activities:'{n} activities',
    rail_aria:'Breakdown', rail_by_type:'By type', rail_by_person:'By person', rail_top_deals:'Most active deals', rail_no_deals:'No deal activity in this view',
    no_activities_sub:'Log a call, email or note to start the feed.', no_activities_match_sub:'Try a different search term or clear the filters.',
    delete_activity_q:'Delete this activity?', delete_activity_msg:'The entry is removed from the feed and from the history of the linked deal.', open_contact:'Open contact', open_supplier:'Open {name}',
    today:'Today', yesterday:'Yesterday', ago_now:'Just now', ago_h:'{n}h ago', ago_d:'{n} days ago',
    // Tasks page, reference screen port (sidebar views, summary, chips, grouped table, bulk bar, board)
    tk_views:'Views', tk_all:'All tasks', tk_mine:'My tasks', tk_projects:'Projects', tk_new_project:'New project', tk_edit_project:'Edit project', tk_add_list:'Add list', tk_new_list:'New list', tk_no_projects:'No projects yet.', tk_one_open:'1 open task', tk_open_n:'{n} open tasks', tk_overdue_n:'{n} overdue',
    tk_collapse:'Collapse', tk_expand:'Expand', tk_actions_for:'Actions for {name}', tk_rename_project:'Rename project', tk_delete_project:'Delete project', tk_rename_list:'Rename list', tk_delete_list:'Delete list',
    tk_view:'View', tk_list:'List', tk_board:'Board', tk_add_task:'Add task', tk_summary:'Task summary',
    tk_kpi_open:'Open tasks', tk_kpi_inprog:'{n} in progress', tk_kpi_overdue:'Overdue', tk_kpi_needs:'Needs attention', tk_kpi_none_overdue:'Nothing overdue', tk_kpi_week:'Due in 7 days', tk_kpi_incl_today:'Including today', tk_kpi_done:'Completed', tk_kpi_done_foot:'{p} % of {n}',
    tk_search:'Search tasks', chip_assignee:'Assignee', chip_priority:'Priority', chip_status:'Status', chip_due:'Due', tk_not_done:'Not done', tk_done:'Done', tk_due_overdue:'Overdue', tk_due_today:'Today', tk_due_week:'Next 7 days', tk_due_none:'No due date',
    tk_sort:'Sort', tk_sort_due:'Due date', tk_sort_priority:'Priority', tk_sort_title:'Title', tk_sort_owner:'Assignee',
    tk_col_task:'Task', tk_col_subtasks:'Subtasks', tk_col_priority:'Priority', tk_col_due:'Due', tk_col_assignee:'Assignee', tk_select_all:'Select all visible tasks', tk_select:'Select {name}', tk_complete:'Complete', tk_reopen:'Reopen', tk_subs_done:'{d} of {n} subtasks done',
    tk_open_deal:'Open deal', tk_open_contact:'Open contact', tk_no_deal:'No deal', tk_not_set:'Not set', tk_no_project:'No project', tk_add_placeholder:'Add task', tk_add_to:'Add task to {name}', tk_press_enter:'Press Enter to add',
    tk_n_of_total:'{n} of {total}', one_task:'1 task', n_tasks:'{n} tasks', one_list:'1 list', n_lists:'{n} lists', tk_foot_open:'{open} open, {late} overdue', tk_no_match:'No tasks match your filters', tk_no_match_sub:'Try removing a filter or changing the search.',
    tk_bulk_aria:'Bulk actions', tk_bulk_status:'Set status', tk_bulk_priority:'Set priority', tk_bulk_assign:'Assign', tk_bulk_due:'Set due date', tk_clear_sel:'Clear selection', tk_due_tomorrow:'Tomorrow', tk_due_in7:'In 7 days', tk_due_clear:'Clear due date',
    tk_moved_to:'{n} moved to {s}', tk_prio_set:'Priority of {n} set to {p}', tk_assigned_to:'{n} assigned to {m}', tk_due_cleared:'Due date cleared on {n}', tk_due_set:'Due date of {n} set to {d}',
    tk_open_task:'Open task', tk_mark_complete:'Mark complete', tk_reopen_task:'Reopen task', tk_move_to:'Move to status', tk_priority:'Priority', tk_delete_task:'Delete task', tk_delete_task_q:'Delete this task?', tk_delete_tasks_q:'Delete {n} tasks?', tk_delete_msg:'The tasks and their subtasks will be removed. This cannot be undone.',
    tk_deleted:'Task deleted', tk_deleted_n:'{n} tasks deleted', tk_completed:'Task completed', tk_reopened:'Task reopened', tk_moved:'Moved to {s}', tk_prio_single:'Priority set to {p}', tk_added_to:'Task added to {g}', tk_open:'Open', tk_err_add:'Could not add the task.',
    tk_col_nothing_overdue:'Nothing overdue', tk_col_overdue:'{n} overdue', tk_col_none:'No tasks', tk_drop_here:'Drop a task here',
    tk_delete_project_q:'Delete this project?', tk_delete_project_msg:'"{name}" with {lists} and {tasks} will be removed.', tk_delete_list_q:'Delete this list?', tk_delete_list_msg:'"{name}" and its {tasks} will be removed.', tk_project_deleted:'Project "{name}" deleted', tk_list_deleted:'List "{name}" deleted',
    tk_project_created:'Project "{name}" created', tk_project_updated:'Project updated', tk_list_created:'List "{name}" created', tk_list_renamed:'List renamed',
    prio_urgent:'Urgent', prio_high:'High', prio_medium:'Medium', prio_low:'Low',
    tab_deals:'Deals', set_pipelines:'Pipelines', hint_pipelines:'Each pipeline has its own stages. Deals belong to one pipeline.',
    set_deal_fields:'Deal fields', hint_deal_fields:'Extra properties on every deal.',
    no_pipelines:'No pipelines yet. Create one in Settings → Deals.',
    no_deals:'No deals in this stage.',
    dark_mode:'Dark mode', light_mode:'Light mode', logout:'Log out',
    page_pipeline:'Pipeline', page_contacts:'Contacts', page_activities:'Activities', page_settings:'Settings',
    add_contact:'+ Add Contact', log_activity:'+ Log Activity',
    col_name:'Name', col_company:'Company', col_email:'Email', col_phone:'Phone', col_stage:'Stage', col_assignee:'Assignee', col_created_at:'Date Added',
    search_ph:'Search name, company, email or phone', chip_last:'Last contact', last_today:'Today', last_week:'Last 7 days', last_month:'Last 30 days', last_older:'Older than 30 days', last_never:'Never contacted',
    add_filter:'Filter', remove_filter:'Remove filter', btn_select:'Select',
    filter_contains_ph:'Type to filter…', click_to_edit:'Click to edit', edit_entry:'Edit entry', delete_entry:'Delete entry', entry_updated:'Entry updated', ctrl_enter_saves_esc_cancels:'Ctrl+Enter saves · Esc cancels', ntpl_insert:'Insert template', ntpl_none:'No templates yet', ntpl_add:'Add template', ntpl_manage:'Manage templates', ntpl_title_manage:'Note templates', ntpl_title_add:'Add template', ntpl_title_edit:'Edit template', ntpl_name:'Name', ntpl_name_ph:'e.g. First call', ntpl_text:'Text', ntpl_text_ph:'The questions or headings the note should start with', ntpl_text_hint:'This text is put into the note when the template is picked. There it can still be changed before the note is saved.', ntpl_empty_hint:'A template is a text written once and put into a note with one click, for example the questions for a first call.', ntpl_saved:'Template saved', ntpl_deleted:'Template deleted', ntpl_delete_q:'Delete this template?', ntpl_delete_msg:'"{name}" is removed from the list. Notes already written with it stay as they are.', ntpl_edit_aria:'Edit template {name}', ntpl_delete_aria:'Delete template {name}', ntpl_err_name:'Give the template a name of up to 80 characters.', ntpl_err_content:'Write the text of the template (up to 20,000 characters).', ntpl_err_name_taken:'A template with this name exists already.', ntpl_err_limit:'There are 50 templates already. Delete one first.', ntpl_err_gone:'This template no longer exists.', ntpl_err_generic:'The template could not be saved.', ntpl_kind:'Kind of template', ntpl_kind_q:'Questionnaire', ntpl_questions:'Questions', ntpl_q_ph:'Question {n}', ntpl_q_add:'Add question', ntpl_q_remove:'Remove question {n}', ntpl_q_up:'Move question {n} up', ntpl_q_down:'Move question {n} down', ntpl_q_hint:'One question per row; Enter adds the next one. At most 40 questions. When the template is picked for a note, each question is shown with a box for its answer.', ntpl_q_one:'Questionnaire, 1 question', ntpl_q_many:'Questionnaire, {n} questions', ntpl_err_questions:'Add at least one question (up to 40, each up to 300 characters).', ntpl_a_hint:'Write the answers. A question left empty is not put into the note.', ntpl_a_ph:'Answer', ntpl_a_insert:'Insert into note', ntpl_a_err_none:'Answer at least one question.', ntpl_a_err_gone:'The note this window was opened from is no longer open. Copy the answers before closing this window.', note_saving:'Saving…', note_saved:'Saved', note_not_saved:'Not saved', note_empty:'Empty, not saved', note_unsaved_title:'Unsaved changes', note_unsaved_msg:'You have unsaved changes. Are you sure you want to close?', note_unsaved_leave:'Close without saving', note_unsaved_stay:'Keep editing', no_contacts_match:'No {noun} match your filters', no_contacts_yet:'No {noun} yet', n_items:'{n} {noun}', n_of_items:'{a} of {b} {noun}',
    no_activities:'No activities yet.', no_fields:'No custom fields yet.',
    drop_here:'Drop contacts here', unassigned:'Unassigned',
    act_note:'Note', act_call:'Call', act_email:'Email', act_whatsapp:'WhatsApp', act_meeting:'Meeting', act_hubspot:'HubSpot', act_hubspot_account:'HubSpot account', act_cancelled:'Cancelled', src_calcom:'Cal.com',
    app_update_ready:'A new version of the app is ready.', app_update_reload:'Reload',
    logged_by:'by',
    tab_general:'General', tab_pipeline:'Pipeline', tab_contacts:'Contacts', tab_team:'Team',
    set_stages:'Pipeline stages', set_fields:'Custom fields', set_kanban:'Kanban card fields',
    set_invites:'Invite codes', set_members:'Members', set_language:'Language', set_workspace:'Workspace name',
    set_contact_cols:'Table columns', hint_contact_cols:'Drag to reorder. Name is always first.',
    set_wa_template:'WhatsApp message template',
    hint_wa_template:'Written when you tap the WhatsApp button on a contact.',
    wa_vars:'Available variables:',
    hint_stages:'Drag to reorder. Contacts are unassigned when a stage is deleted.',
    hint_fields:'Extra properties on every contact.',
    hint_kanban:'Choose which fields appear on pipeline cards. Name is always shown.',
    hint_invites:'One-time codes to let people join this workspace.',
    set_visibility:'Who sees what', hint_visibility:'Owners and admins always see every deal and contact.', own_only_toggle:'Members only see the deals and contacts assigned to them',
    own_only_note:'A deal with nobody assigned is shown to the member its contact is assigned to. A lead that arrives with nobody assigned at all is seen only by owners and admins until it is assigned.',
    own_only_not_saved:'The setting could not be saved.',
    imp_skipped_one:'{n} row was left out: its email belongs to a contact assigned to someone else.', imp_skipped_many:'{n} rows were left out: their emails belong to contacts assigned to someone else.',
    hint_language:'The language of menus, labels and hints.',
    hint_workspace:'Shown in the sidebar and to everyone you invite.',
    add_btn:'Add', generate_btn:'Generate', save_btn:'Save',
    add_contact_title:'Add Contact', edit_contact_title:'Edit Contact',
    log_activity_title:'Log Activity',
    add_field_title:'Add Field', edit_field_title:'Edit Field',
    lbl_name:'Name', lbl_company:'Company', lbl_email:'Email', lbl_phone:'Phone',
    lbl_stage:'Stage', lbl_assignee:'Assignee', lbl_type:'Type', lbl_contact:'Contact', lbl_deal:'Deal',
    lbl_content:'Content', lbl_color:'Color', lbl_field_label:'Label', lbl_key:'Key',
    lbl_options:'Options (one per line)',
    btn_cancel:'Cancel', btn_save:'Save', btn_delete:'Delete', btn_view:'View', btn_log:'Log', btn_edit:'Edit',
    detail_stage:'Stage', detail_activities:'Activities',
    detail_log_ph:'Add note, call, or email…', detail_unassigned:'Unassigned',
    opt_none:'— None —', opt_no_deal_stage:'— No stage —', opt_unassigned:'— Unassigned —',
    lang_en:'English', lang_de:'German',
    role_owner:'Owner', role_admin:'Admin', role_member:'Member', lbl_invite_role:'Role',
    btn_copy:'Copy', btn_regenerate:'Regenerate', btn_refresh:'Refresh', btn_save_changes:'Save changes', copied:'Copied!',
    engine_title:'Upgrads Engine', engine_active:'Active',
    engine_hint:'When a deal moves into one of the trigger stages, a signed vertrag.unterschrieben event is sent to the Engine URL.',
    engine_readonly_hint:'Only owners and admins can change these settings.',
    engine_url_label:'Engine URL', engine_url_hint:'Where the event is sent. Must start with http:// or https:// and point to a public host.',
    engine_url_ph:'https://engine.example.com/webhooks/crm',
    engine_stages_label:'Trigger stages',
    engine_stages_hint:'Moving a deal into any of these stages sends the event. Preselected from your Won stages in Analytics.',
    engine_no_stages:'No pipeline stages yet.',
    engine_secret_label:'Webhook secret',
    engine_secret_hint:'Share this with the Engine team. Every request is signed with it (X-Upgrads-Signature).',
    engine_btn_test:'Send test event',
    engine_deliveries_title:'Sent events', engine_deliveries_hint:'Attempts and the last response from the Engine for each event.',
    engine_no_deliveries:'No events sent yet.',
    engine_saved:'Saved', engine_test_ok:'Test event delivered.', engine_test_failed:'Test event failed:',
    engine_confirm_regen_secret:'This will invalidate the current secret. The Engine must be updated with the new one. Continue?',
    engine_status_pending:'Pending', engine_status_success:'Delivered', engine_status_failed:'Failed',
    engine_attempt_one:'attempt', engine_attempts:'attempts', engine_view_payload:'View payload',
    engine_btn_retry:'Retry', engine_retry_ok:'Delivered.', engine_retry_failed:'Still failing: {error}', engine_next_attempt:'Next attempt {when}',
    // Documents tab on the contact detail (contracts / recordings for the Upgrads Engine) — detail-views.js
    dv_tab_documents:'Documents', dv_doc_upload:'Upload document', dv_doc_uploading:'Uploading…', dv_doc_download:'Download',
    dv_doc_type_aria:'Document type', dv_doc_type_vertrag:'Contract', dv_doc_type_aufnahme:'Recording', dv_doc_type_sonstiges:'Other',
    dv_no_docs:'No documents yet', dv_docs_hint:'Contracts and call recordings for the Upgrads Engine live here. The Engine fetches them through its API.',
    dv_one_doc:'1 document', n_docs:'{n} documents', dv_doc_uploaded:'Document uploaded', dv_doc_too_large:'File too large (max. 10 MB)',
    dv_doc_delete_q:'Delete document?', dv_doc_delete_msg:'The file is removed from storage. This cannot be undone.', dv_doc_deleted:'Document deleted',
    // API keys card (the Engine's credentials for /api/kunden)
    engine_keys_title:'API keys', engine_keys_hint:'The Engine reads and writes customer data through /api/kunden with one of these keys (Authorization: Bearer). A key is shown once, when it is created.',
    engine_keys_new_label:'New key', engine_keys_new_hint:'Name it after the system that will use it, for example "Engine production".', engine_keys_name_ph:'Engine production',
    engine_keys_create:'Create key', engine_keys_name_required:'Give the key a name first.',
    engine_keys_reveal_label:'Your new key', engine_keys_reveal_hint:'Copy it now and give it to the Engine team. It will not be shown again.', engine_keys_hide:'Done',
    engine_keys_list_label:'Issued keys', engine_keys_none:'No keys yet.', engine_keys_col_name:'Name', engine_keys_col_key:'Key', engine_keys_col_created:'Created', engine_keys_col_last_used:'Last used', engine_keys_never:'never',
    engine_keys_revoke:'Revoke', engine_keys_revoked:'Revoked', engine_keys_confirm_revoke:'Revoke the key "{name}"? The Engine stops working with it immediately.', engine_keys_revoked_toast:'Key revoked.',
    engine_keys_openapi:'Download the API description (OpenAPI 3.1) for the Engine team',
    // Onboarding monitor (Upgrads Engine) — public/js/onboarding.js
    // fonio calls page (public/js/fonio-log.js, FONIO_CHANGES Part 17)
    nav_calls:'fonio calls', fcl_sub:'{inbound} incoming, {outbound} outgoing',
    fcl_filter_aria:'Filter calls', fcl_filter_all:'All', fcl_filter_planned:'Upcoming', fcl_planned:'Planned', fcl_planned_waiting:'waiting for its time', fcl_planned_callback:'callback at the time asked for in the call', fcl_filter_inbound:'Incoming', fcl_filter_outbound:'Outgoing', fcl_filter_unknown:'Not in contacts',
    fcl_col_when:'When', fcl_col_direction:'Direction', fcl_col_number:'Number', fcl_col_contact:'Contact', fcl_col_deal:'Deal', fcl_col_result:'Summary', fcl_col_actions:'Action',
    fcl_dir_inbound:'Incoming', fcl_dir_outbound:'Outgoing', fcl_by_crm:'Started by the CRM', fcl_hidden_number:'Hidden number', fcl_unknown:'Not in contacts',
    fcl_btn_add:'Add contact', fcl_btn_connect:'Connect to a contact', fcl_duration:'Duration {d}', fcl_open_fonio:'Open in fonio',
    fcl_no_result:'No result from fonio yet', fcl_noted:'Written as a note', fcl_result_no_note:'Result received, no note', fcl_no_summary:'No summary',
    fcl_empty:'No calls yet', fcl_empty_filter:'No calls match this filter', fcl_empty_hint:'A call appears here as soon as it is planned, and stays once fonio has made it.',
    fcl_connected:'The call is now on the contact, with its note.', fcl_already:'This call already has a contact.', fcl_connect_failed:'The call could not be connected to the contact.',
    fcl_pick_title:'Connect to a contact', fcl_pick_hint:'The call\'s note is written on the contact you pick.', fcl_pick_ph:'Search name, company, phone',
    fcl_tech_title:'Technical details', fcl_tech_hint:'For developers: what the CRM keeps about this call. The API key is never part of it.',
    fcl_tech_request:'Sent to fonio (outbound_call)', fcl_tech_response:'fonio\'s answer', fcl_tech_result:'Body fonio sent after the call', fcl_tech_record:'The call\'s record in the CRM',
    fcl_tech_none:'Nothing kept. Calls from before this view was added have no record, and a result may not have arrived yet.', fcl_tech_failed:'The technical details could not be loaded.',
    fcl_pick_none:'No contact matches.', fcl_pick_more:'Showing the first {n}. Type to narrow it down.',
    // "Call this contact" in a row's three dots (FONIO_CHANGES Part 42)
    fcl_more:'More actions', fcl_call:'Call this contact', fcl_call_q:'Call with fonio?', fcl_call_btn:'Call now', fcl_call_ok:'fonio calls {name} now.',
    fcl_call_msg:'fonio calls {name} at {number} within a minute.',
    fcl_call_msg_outside:'fonio calls {name} at {number} within a minute. This is outside the calling hours set for fonio; the call goes out all the same.',
    fcl_planned_manual:'started by {name}', fcl_planned_manual_none:'started by hand',
    fcl_call_err_not_connected:'fonio is not connected.', fcl_call_err_inactive:'fonio is switched off in its settings.', fcl_call_err_no_contact:'This contact no longer exists.',
    fcl_call_err_no_phone:'The contact has no phone number.', fcl_call_err_bad_number:'The contact\'s phone number cannot be dialled as it is written.',
    fcl_call_err_number_not_allowed:'The contact\'s number is outside the numbers fonio may call (fonio settings).',
    fcl_call_err_already_scheduled:'A call to this contact is already waiting.', fcl_call_err_just_called:'fonio called this contact a moment ago.',
    // Customer Journey page: workflows (public/js/journey.js, CUSTOMER_JOURNEY_CHANGES Part 3)
    nav_journey:'Workflows', jr_sub:'Workflows say what happens to a lead, one step after the other. A workflow runs while it is switched on.',
    jr_flow_aria:'Workflow', jr_group_own:'Own workflows', jp_choose:'Choose a workflow', jp_button_aria:'Choose a workflow – shown: {name}', jp_search:'Search workflows', jp_none:'No workflow matches the search', jp_no_start:'No start yet', jp_steps_none:'no steps yet', jp_steps_one:'1 step', jp_steps_many:'{n} steps',
    jr_new:'New workflow', jr_rename:'Rename', jr_delete_flow:'Delete workflow', jr_name_title:'Rename workflow', jr_f_name:'Name', jr_f_name_ph:'e.g. New lead from the website',
    jr_flow_saved:'Workflow saved', jr_flow_deleted:'Workflow deleted', jr_flow_delete_q:'Delete this workflow?', jr_flow_delete_msg:'"{name}" and all its steps are deleted.',
    jr_empty_title:'No workflow yet', jr_empty_hint:'A workflow begins with what sets it off, such as a new lead, and goes on with calls, emails and tasks, one step each.', jr_empty_member:'An owner or admin can add one.',
    jr_kind_start:'Start', jr_kind_call:'Call (fonio)', jr_kind_email:'Email', jr_kind_whatsapp:'WhatsApp', jr_kind_sms:'SMS', jr_kind_task:'Task', jr_kind_move:'Move the deal', jr_kind_wait:'Wait',
    jr_add:'Add step', jr_out_aria:'Add a step, or drag onto another step to draw a line', jr_line_remove:'Remove this line',
    jr_board_hint:'Drag a step to move it. Drag the + under a step onto another step to connect the two.',
    jr_on:'Running', jr_off:'Off', jr_switch_aria:'The workflow runs', jr_switched_on:'The workflow runs now. Deals that arrive from now on are taken in.', jr_switched_off:'The workflow is off. Nothing more happens until it is switched on again.',
    jr_start_locked:'Switch the workflow off to change its start.',
    jr_activity:'Activity', jr_activity_title:'Activity: {name}', jr_act_counts:'{waiting} waiting, {done} finished, {stopped} stopped', jr_act_waiting:'Waiting for their next step', jr_act_none_waiting:'No deal is waiting.',
    jr_act_due:'due {when}',
    jr_d_no_sender:'no email address connected', jr_d_no_email:'the contact has no email address', jr_d_opted_out:'the contact wants no more emails', jr_d_fonio_off:'fonio is not connected or switched off',
    jr_d_gone:'Google no longer accepts the email connection', jr_d_unreachable:'Google could not be reached', jr_d_stage_gone:'the stage no longer exists', jr_d_already_there:'the deal was already there',
    jr_d_interrupted:'interrupted by a restart', jr_d_error:'an error', jr_d_scheduled:'call planned', jr_d_assigned:'task made', jr_d_unassigned:'task made, nobody assigned',
    jr_include:'Add to a workflow', jr_include_hint:'The deal starts at the first step of the workflow, whatever its start says.', jr_include_none:'No workflow is switched on.', jr_included:'"{deal}" is now in "{name}".',
    jr_footer:'Add the unsubscribe line at the end of the email', jr_footer_need:'Every email must offer a way to unsubscribe. The line can be switched off once the text itself contains {name}.', jr_footer_own:'The text has its own unsubscribe link ({name}), so the line can be switched off.',
    jr_preview:'Preview', jr_preview_hint:'With sample values. Mail programs remove scripts and ignore part of modern CSS, so inline styles are the safe choice.',
    jr_test:'Send a test email to me', jr_test_sending:'Sending…', jr_test_ok:'Test email sent to {to}.', jr_test_saved_hint:'The test sends the saved step. Save first to test a change.',
    jr_wait_now:'Right away', jr_wait_min:'after {n} min', jr_wait_hour:'after 1 hour', jr_wait_hours:'after {n} hours', jr_wait_day:'after 1 day', jr_wait_days:'after {n} days',
    jr_stage_gone:'a stage that no longer exists', jr_stage_of:'{stage} ({pipeline})',
    jr_move_to:'Move the deal to {stage}', jr_kind_assign:'Assign the deal', jr_assign_to:'Assign the deal to {who}', jr_assign_contact:'Give the deal to the contact\'s assignee', jr_f_who:'Who gets the deal', jr_opt_who_contact:'Whoever the contact is assigned to', jr_who_hint:'If the contact is assigned to nobody, the deal becomes unassigned too.', jr_person_gone:'a person who is no longer in the team', jr_err_who:'Choose who gets the deal.', jr_d_member_gone:'the person is no longer in the team', jr_d_same_assignee:'the deal was already assigned so', jr_d_deal_unassigned:'the deal is assigned to nobody now', jr_warn_fonio:'fonio is not connected', jr_warn_mail:'No email address is connected',
    jr_title_add:'New step', jr_title_edit:'Edit step', jr_title_view:'Step',
    jr_f_wait:'Happens after', jr_f_wait_hint:'Counted from the step before it. 0 means right away.', jr_unit_aria:'Unit', jr_unit_min:'minutes', jr_unit_hours:'hours', jr_unit_days:'days',
    jr_f_title:'Title', jr_f_subject:'Subject', jr_f_text:'Text or instructions', jr_f_text_email:'Text of the email (plain text or HTML)', jr_f_text_call:'Note for the team', jr_f_stage:'Stage',
    jr_hint_call:'fonio makes the call with the assistant and the settings under Integrations, fonio.', jr_call_default:'fonio calls the lead',
    jr_opt_choose:'— choose —',
    jr_dur_min:'{n} min', jr_dur_hour:'1 hour', jr_dur_hours:'{n} hours', jr_dur_day:'1 day', jr_dur_days:'{n} days',
    jr_pause_for:'Wait {time}', jr_pause_until:'Wait until {at}', jr_pause_for_until:'Wait {time}, then until {at}', jr_pause_days:'Only on: {days}',
    jr_f_wait_long:'How long nothing happens', jr_f_wait_long_hint:'Counted from the step before it. What comes after this box starts when the wait is over.',
    jr_f_wait_then:'Then', jr_opt_wait_now:'Go on right away', jr_opt_wait_until:'Hold on until a time of day', jr_f_wait_at:'Until what time', jr_pause_at_hint:'On the clock of whoever saves this step.',
    jr_f_wait_days:'Only on these days', jr_pause_days_hint:'None ticked: every day.',
    jr_err_wait_none:'Enter how long to wait, or choose a time of day to hold on until.', jr_err_until:'Enter a time, for example 09:00.', jr_d_waited:'waited',
    // a branch box (Part 11): its name in the list of steps, its two feet, and what the activity says about its answer
    jr_kind_branch:'If / else', jr_side_yes:'Yes', jr_side_no:'No',
    // A router: several routes out, each with its own question (public/js/journey-router.js, CUSTOMER_JOURNEY_CHANGES Part 24)
    jr_kind_router:'Router', jrt_one:'1 route', jrt_many:'{n} routes', jrt_always:'Every deal', jrt_else:'else', jrt_else_long:'Otherwise: when no route fits',
    jrt_route_aria:'Route {n}: add a step, or drag onto another step to draw the line', jrt_else_aria:'When no route fits: add a step, or drag onto another step to draw the line',
    jrt_hint:'A deal goes down every route whose question is answered with yes, side by side. When none fits, it takes the "else" line.',
    jrt_f_routes:'Routes', jrt_name_ph:'Name (optional)', jrt_name_aria:'Name of route {n}', jrt_cond_set:'Set a condition', jrt_cond_change:'Change', jrt_cond_clear:'No condition',
    jrt_add:'Add a route', jrt_up:'Move route {n} up', jrt_down:'Move route {n} down', jrt_remove:'Remove route {n}', jrt_cond_title:'Condition of route {n}',
    jrt_routes_hint:'Up to 6 routes. A route without a condition takes every deal. The number of a route is the number on its foot under the step; a route that is removed loses its line.',
    jr_out_yes_aria:'If yes: add a step, or drag onto another step to draw the line', jr_out_no_aria:'If no: add a step, or drag onto another step to draw the line',
    jr_err_branch:'This question could not be saved. Choose a question and what it needs.', jr_d_yes:'answer: yes', jr_d_no:'answer: no',
    jr_d_route:'went down route {list}', jr_d_routes:'went down routes {list}', jr_d_else:'no route fitted: on along "else"', jr_d_paths_limit:'at too many places of the workflow at once: a route was left out',
    // why a call step planned no call, a step of a kind this version does not know, and what Google said to a refused email
    jr_d_no_contact:'the deal has no contact', jr_d_no_phone:'the contact has no phone number', jr_d_bad_number:'the phone number cannot be called as it is written',
    jr_d_number_not_allowed:'this number is not among the numbers fonio may call', jr_d_already_scheduled:'a call to this number is already planned',
    jr_d_no_hours:'no calling hours are set in the fonio settings', jr_d_skipped:'no call was planned', jr_d_unknown_kind:'a kind of step this version does not know',
    jr_d_rejected:'Google refused the email: {detail}',
    // why an email waits at its step: a sending limit of the address, or a pause (journey-mail.js, Part 17)
    jr_d_limit_day:'the daily limit of the sending address is reached', jr_d_limit_hour:'the hourly limit of the sending address is reached',
    jr_d_limit_person:'the limit of emails per person per day is reached', jr_d_paused:'sending is paused',
    jr_saved:'Step saved', jr_deleted:'Step deleted', jr_delete_q:'Delete this step?', jr_delete_msg:'"{title}" is removed from the workflow.',
    jr_err_name:'A workflow needs a name of up to 80 characters.', jr_err_limit:'A workspace holds at most {max} workflows.', jr_err_nodes_limit:'A workflow holds at most {max} steps.',
    jr_err_after:'The step this one should follow no longer exists.', jr_err_kind:'Choose a type.', jr_err_title:'A step needs a title of up to 120 characters.', jr_err_body:'The text can have up to 20,000 characters.',
    jr_err_wait:'The wait is a whole number, from 0 up to 365 days.', jr_err_stage:'Choose a stage of this workspace.', jr_err_user:'Choose people of this workspace.', jr_err_router:'This router could not be saved. It needs 1 to 6 routes, each with a name of up to 60 characters.', jr_err_webhooks:'A chosen lead webhook no longer exists.',
    jr_err_field:'This field no longer exists, or it is not the kind this start needs.', jr_err_pipeline:'This pipeline no longer exists.', jr_err_flow:'The other workflow no longer exists.',
    jr_err_loop:'The other workflow starts when this one ends. The two would start each other for ever.',
    jr_err_start:'Choose what starts the workflow, with everything that start needs.', jr_err_start_fixed:'The start cannot be deleted.', jr_err_gone:'This no longer exists.',
    jr_err_inactive:'The workflow is not switched on.', jr_err_deal:'This deal no longer exists.', jr_err_place:'The place could not be saved.',
    jr_err_line:'A line leads to another step of the same workflow, never to the start and never round in a circle.',
    jr_err_forbidden:'Only owners and admins can change workflows.', jr_err_generic:'That did not work. Please try again.',
    // The journey's sending address (public/js/journey-mail.js, CUSTOMER_JOURNEY_CHANGES Part 2)
    jm_btn_off:'Connect email', jm_btn_on:'Email: {email}', jm_title:'Email connection',
    jm_intro:'The emails of the workflows are sent from one address of the workspace, a Gmail address.',
    jm_signin:'Sign in with Google', jm_signin_hint:'The sign-in happens on Google\'s own page. The CRM never sees the password. It may send from this address and cannot read the mailbox.',
    jm_none_member:'No address is connected yet. An owner or admin can connect one.',
    jm_not_configured:'Google sign-in is not set up on this server yet. It needs GOOGLE_MAIL_CLIENT_ID and GOOGLE_MAIL_CLIENT_SECRET.',
    jm_connected_by:'Connected by {name} on {date}.', jm_connected_on:'Connected on {date}.', jm_send_only:'The CRM may send from this address and cannot read the mailbox.',
    jm_test:'Send a test email to me', jm_test_sending:'Sending…', jm_test_ok:'Test email sent to {to}. It can take a moment to arrive.',
    jm_other:'Connect another address', jm_disconnect:'Disconnect', jm_disconnect_q:'Disconnect {email}?', jm_disconnect_msg:'Workflows can then send no emails until an address is connected again.', jm_disconnected:'Email address disconnected.',
    jm_ret_connected:'Email address connected.', jm_ret_denied:'Access was not allowed at Google.', jm_ret_expired:'That took too long or came from another session. Please sign in again.',
    jm_ret_scopes:'The permission to send emails is needed. Please sign in again and leave it ticked.', jm_ret_failed:'Google could not be reached or refused. Please try again.',
    jm_ret_not_configured:'Google sign-in is not set up on this server yet.', jm_ret_forbidden:'Only owners and admins can connect the email address.',
    jm_err_not_connected:'No address is connected.', jm_err_no_address:'The signed-in account has no valid email address for the test.', jm_err_gone:'Google no longer accepts this connection. Please sign in with Google again.',
    jm_err_rejected:'Google refused the email: {detail}', jm_err_unreachable:'Google could not be reached. Please try again.', jm_err_generic:'That did not work. Please try again.',
    // Sending limits and the pause: what keeps the connected address from being blocked (CUSTOMER_JOURNEY_CHANGES Part 17)
    jm_lim_title:'Sending limits', jm_lim_sent_day:'Sent in the last 24 hours', jm_lim_sent_hour:'In the last hour', jm_lim_of:'{sent} of {limit}',
    jm_lim_full:'Limit reached. Further emails wait until there is room again.',
    jm_lim_day:'Per day', jm_lim_hour:'Per hour', jm_lim_person:'Per person per day',
    jm_lim_google_personal:'Google allows {n} emails a day for a Gmail address. The CRM does not go above it.',
    jm_lim_google_workspace:'Google allows {n} emails a day for a Google Workspace address, and 500 while the account is a trial. The CRM does not go above it. For a trial account, set this limit below 500.',
    jm_lim_hour_hint:'Spreads the emails over the day instead of sending them all at once. At most the daily limit.',
    jm_lim_person_hint:'The most emails one person gets in a day, so that nobody is written to too often.',
    jm_lim_save:'Save limits', jm_lim_defaults:'Back to the recommended values', jm_lim_saved:'Limits saved.',
    jm_lim_wait:'An email that would go over a limit waits and goes out as soon as there is room again. It is not lost.',
    jm_lim_advice:'Only write to people who gave their address for it: reports as spam are what gets an address blocked. Every workflow email has an unsubscribe link and supports Gmail\'s own "Unsubscribe" button.',
    jm_pause_title:'Sending is paused until {when}', jm_pause_google:'Google answered: {detail}', jm_pause_google_plain:'Google reported that this address has reached its sending limit.',
    jm_pause_what:'Emails that are due wait and go out afterwards. Nothing is lost.',
    jm_resume:'Send again now', jm_resume_q:'Send again now?',
    jm_resume_msg:'The pause protects the address: Google has limited it. Sending on before Google allows it again can get the address blocked for longer.', jm_resumed:'Sending is on again.',
    jm_btn_paused:'Email paused: {email}',
    jm_err_limits:'The limits are whole numbers: per day from 1 to {day}, per hour from 1 up to the daily limit, per person per day from 1 to {person}.',
    jm_err_paused:'Sending is paused. A test email can go out when the pause is over.',
    jm_err_limit:'The daily limit of this address is reached. A test email can go out when there is room again.',
    // Variables in a step's texts: the list that puts one in, what each is, the preview's words (public/js/journey-vars.js, CUSTOMER_JOURNEY_CHANGES Part 14)
    jv_insert:'Insert variable', jv_unknown:'Not a variable: {names}', jv_preview_subject:'Subject: {subject}', jv_bare:'Show it for a contact about whom nothing is known',
    jv_help:'A variable stands for a value of the contact or the deal and is filled in when the step happens. {{first_name|there}} gives "there" when there is no first name. A name the CRM does not know stays as it was typed.',
    jv_g_contact:'Contact', jv_g_deal:'Deal', jv_g_owner:'Person in charge', jv_g_now:'Date and time, when the step happens', jv_g_other:'Other', jv_g_deal_fields:'Fields of the deal', jv_g_contact_fields:'Fields of the contact',
    jv_v_name:'Full name', jv_v_first_name:'First name', jv_v_last_name:'Last name', jv_v_email:'Email address', jv_v_phone:'Phone number', jv_v_company:'Company',
    jv_v_deal:'Title of the deal', jv_v_deal_value:'Value of the deal', jv_v_stage:'Stage the deal is in', jv_v_pipeline:'Pipeline of the deal',
    jv_v_owner:'Name of the person in charge', jv_v_owner_first_name:'First name of the person in charge', jv_v_owner_email:'Email address of the person in charge',
    jv_v_date:'Date', jv_v_time:'Time', jv_v_date_time:'Date and time', jv_v_weekday:'Weekday', jv_v_month:'Month', jv_v_year:'Year',
    jv_zone:'Date and time go by the time zone of whoever saves the step: {zone}.',
    jv_v_workspace:'Name of the workspace', jv_v_today:'Date of today', jv_v_meeting_date:'Date of the next meeting', jv_v_meeting_time:'Time of the next meeting', jv_v_unsubscribe:'Link: no more emails',
    // The record of what the workflows did: every step, every deal taken in or let go, every change (public/js/journey-history.js, CUSTOMER_JOURNEY_CHANGES Part 15)
    jh_button:'History', jh_title_all:'History of the workflows', jh_title_deal:'Workflow history: {deal}', jh_deal_menu:'Workflow history', jh_head:'Everything that happened',
    jh_hint:'Every step, every deal that was taken in or let go, and every change to a workflow is written down here. It stays when the workflow or the deal is deleted.',
    jh_filter_aria:'What to show', jh_g_all:'All', jh_g_steps:'Steps', jh_g_deals:'Deals entering and leaving', jh_g_flow:'Changes to the workflow',
    jh_search_ph:'Search for a deal, a step or a workflow', jh_more:'Load more', jh_loading:'Loading …', jh_empty:'Nothing has been recorded yet.', jh_empty_filter:'Nothing matches.',
    jh_err_query:'This search cannot be answered. Change it and try again.', jh_flow_gone:'{name} (deleted)', jh_flow_none:'a workflow', jh_deal_none:'A deal', jh_someone:'Someone', jh_quoted:'"{text}"',
    jh_s_done:'done', jh_s_skipped:'skipped', jh_s_failed:'failed',
    jh_l_retry:'will be tried again: {why}', jh_l_retry_plain:'will be tried again', jh_l_waits:'waits: {why}', jh_l_entered:'taken in (start: {start})', jh_l_entered_plain:'taken in',
    jh_l_manual_by:'put in by {name}', jh_l_manual:'put in by hand', jh_l_restart_by:'started again by {name}', jh_l_restart:'started again by hand',
    jh_l_finished:'finished', jh_l_ended:'ended: {why}', jh_l_ended_plain:'ended',
    jh_l_moved:'put on to the next step, because the step {step} was deleted', jh_l_moved_plain:'put on to the next step, because its step was deleted',
    jh_r_stop_stage:'the deal arrived in a stage that ends the workflow', jh_r_left_stages:'the deal is no longer in one of the stages the workflow is meant for',
    jh_r_meeting_booked:'a meeting was booked', jh_r_call_answered:'a fonio call reached the person', jh_r_opted_out:'the contact wants no more emails',
    jh_r_deal_assigned:'the deal is assigned to someone', jh_r_urgency_reached:'the deal reached the urgency that ends the workflow',
    jh_r_field_set:'a deal field has the value that ends the workflow', jh_r_contact_field_set:'a contact field has the value that ends the workflow',
    jh_r_document_added:'a document was added', jh_r_onboarding_done:'the onboarding is completed', jh_r_call_result:'a call had a result that ends the workflow',
    jh_r_call_inbound:'the contact called in', jh_r_meeting_cancelled:'a booked meeting was cancelled', jh_r_task_done:'a task of the deal was completed',
    jh_r_max_days:'the deal had been in the workflow for as many days as it may last', jh_r_other_flow:'the deal was taken into another workflow',
    jh_c_created:'created the workflow', jh_c_renamed:'renamed the workflow to {name}', jh_c_renamed_plain:'renamed the workflow', jh_c_switched_on:'switched the workflow on',
    jh_c_switched_off:'switched the workflow off', jh_c_deleted:'deleted the workflow', jh_c_step_added:'added the step {step}', jh_c_step_changed:'changed the step {step}',
    jh_c_step_deleted:'deleted the step {step}', jh_c_line_changed:'changed a line between two steps', jh_c_start_changed:'changed the start', jh_c_unknown:'changed the workflow',
    // A branch box of a workflow: one question, two lines out (public/js/journey-branch.js, CUSTOMER_JOURNEY_CHANGES Part 11)
    jb_f_wait:'Asked after', jb_f_wait_hint:'Counted from the step before it. 0 means right away. The answer is how the deal is at that moment.',
    jb_g_deal:'About the deal', jb_g_contact:'About the contact', jb_g_since:'Since the deal entered the workflow', jb_g_op_filled:'Filled in or not', jb_g_op_text:'Text', jb_g_op_size:'Numbers and dates',
    jb_f_test:'Question', jb_q_stage:'Is the deal in one of these stages?', jb_q_meeting:'Was a meeting booked since the deal entered the workflow?',
    jb_q_answered:'Did a fonio call reach the person since the deal entered the workflow?', jb_q_opt_out:'Did the contact press "no more emails"?',
    jb_q_has_email:'Does the contact have an email address?', jb_q_has_phone:'Does the contact have a phone number?', jb_q_assigned:'Is the deal assigned to someone?',
    jb_q_urgency:'Is the urgency of the deal at least a certain level?', jb_q_field:'Does a deal field hold a certain value?', jb_q_contact_field:'Does a contact field hold a certain value?',
    jb_q_deal_owner:'Who is the deal assigned to?', jb_q_contact_owner:'Who is the contact assigned to?', jb_q_deal_age:'When was the deal created?', jb_q_contact_age:'When was the contact created?',
    jb_f_who:'Assigned to', jb_who_is:'one of these people', jb_who_is_not:'none of these people', jb_who_nobody:'nobody', jb_f_people:'Which people', jb_people_none:'This workspace has no people to choose from.',
    jb_f_age:'Created', jb_age_older:'longer ago than', jb_age_newer:'within the last', jb_age_before:'before a day', jb_age_after:'on a day or later', jb_f_span:'How long', jb_unit_min:'minutes', jb_unit_hours:'hours', jb_unit_days:'days',
    jb_span_hint:'Counted back from the moment the deal reaches this step.', jb_f_day:'Which day', jb_day_hint:'The day counts on the clock of whoever saves this step.',
    jb_w_deal:'Deal', jb_w_contact:'Contact', jb_user_gone:'someone who is no longer here',
    jb_l_owner_is:'{what} assigned to {names}?', jb_l_owner_is_not:'{what} not assigned to {names}?', jb_l_owner_nobody:'{what} assigned to nobody?',
    jb_l_age_older:'{what} older than {time}?', jb_l_age_newer:'{what} newer than {time}?', jb_l_age_before:'{what} created before {day}?', jb_l_age_after:'{what} created on {day} or later?',
    jb_err_who:'Choose who it is assigned to.', jb_err_people:'Tick at least one person.', jb_err_people_many:'At most 20 people.', jb_err_age:'Choose how the creation date is compared.',
    jb_err_span:'The time is a whole number from 1, up to 10 years.', jb_err_day:'Choose a day.',
    jb_f_stages:'Which stages', jb_f_urgency:'At least', jb_f_field:'Which field', jb_field_hint:'Fields are added in Settings.',
    jb_f_cfield:'Which contact field', jb_cfield_hint:'Name, email, phone and company, or a field added in Settings. The question is asked about the contact of the deal; a deal without a contact gets the answer no.',
    jb_g_base:'Contact details', jb_g_own:'Own fields', jb_base_name:'Name', jb_base_email:'Email', jb_base_phone:'Phone', jb_base_company:'Company',
    jb_f_op:'Comparison', jb_op_any:'has any value', jb_op_empty:'is empty', jb_op_is:'is exactly', jb_op_is_not:'is not', jb_op_contains:'contains', jb_op_not_contains:'does not contain',
    jb_op_starts:'starts with', jb_op_gt:'is greater than, or later than', jb_op_gte:'is at least, or not earlier than', jb_op_lt:'is less than, or earlier than', jb_op_lte:'is at most, or not later than',
    jb_f_value:'Value', jb_f_value_hint:'Capital letters do not matter. Greater and less compare numbers (250000 or 300.000) and dates (31.12.2027).',
    jb_f_name:'Name on the step (optional)', jb_hint:'With yes the deal goes on along the left line, with no along the right one. A line that leads nowhere ends the workflow for that deal.',
    jb_l_stage:'Deal in: {stages}?', jb_l_meeting:'Meeting booked?', jb_l_answered:'Reached by a fonio call?', jb_l_opt_out:'No more emails wanted?', jb_l_has_email:'Email address known?',
    jb_l_has_phone:'Phone number known?', jb_l_assigned:'Deal assigned?', jb_l_urgency:'Urgency at least "{level}"?', jb_l_field_any:'"{name}" filled in?', jb_l_field_is:'"{name}" is "{value}"?',
    jb_l_field_empty:'"{name}" empty?', jb_l_field_is_not:'"{name}" is not "{value}"?', jb_l_field_contains:'"{name}" contains "{value}"?', jb_l_field_not_contains:'"{name}" does not contain "{value}"?',
    jb_l_field_starts:'"{name}" starts with "{value}"?', jb_l_field_gt:'"{name}" > {value}?', jb_l_field_gte:'"{name}" ≥ {value}?', jb_l_field_lt:'"{name}" < {value}?', jb_l_field_lte:'"{name}" ≤ {value}?',
    jb_l_contact:'Contact: {text}',
    jb_l_unknown:'A question this version does not know', jb_l_none:'No question chosen', jb_field_gone:'a field that no longer exists',
    jb_err_test:'Choose a question.', jb_err_stages:'Tick at least one stage.', jb_err_stages_many:'At most 20 stages.', jb_err_urgency:'Choose a level.', jb_err_field:'Choose a field.',
    jb_err_op:'Choose a comparison.', jb_err_value:'Type the value to compare with.', jb_err_size:'Greater and less need a number or a date, for example 250000 or 31.12.2027.',
    // The start of a workflow: what sets it off, chosen by category (public/js/journey-start.js, CUSTOMER_JOURNEY_CHANGES Part 9)
    jt_title:'Start of the workflow', jt_f_when:'Starts when', jt_cats_aria:'What the start is about', jt_trigs_aria:'The starts of this kind', jt_choose:'Choose above what starts the workflow.',
    jt_start_empty:'Choose what starts this workflow', jt_start_none:'No start chosen yet',
    jt_cat_deals:'Leads and deals', jt_cat_contacts:'Contacts', jt_cat_calls:'Calls (fonio)', jt_cat_meetings:'Meetings', jt_cat_tasks:'Tasks', jt_cat_time:'Time', jt_cat_other:'Other',
    jt_t_lead:'A lead arrives through a lead webhook', jt_h_lead:'The deal a lead webhook creates for the lead. Every lead webhook, or only chosen ones.',
    jt_t_deal_manual:'A deal is created by hand', jt_h_deal_manual:'Someone adds a deal in the CRM.',
    jt_t_deal_import:'A deal is created by an import', jt_h_deal_import:'Every deal a contact import creates. An import can start the workflow for many deals at once.',
    jt_t_deal_new:'Any new deal', jt_h_deal_new:'However it was made: a lead webhook, by hand, a booking or an import.',
    jt_t_stage:'A deal arrives in a stage', jt_h_stage:'Moved there by a person, by fonio or by another workflow.',
    jt_t_stage_left:'A deal leaves a stage', jt_h_stage_left:'Every time a deal that was in the stage is moved out of it.',
    jt_t_assigned:'A deal is assigned to someone', jt_h_assigned:'Also when it goes from one person to another.',
    jt_t_urgency:'A deal\'s urgency changes', jt_h_urgency:'Every change, or only when it rises to a level.',
    jt_t_deal_field:'A deal field changes', jt_h_deal_field:'Every change of one field, or only when it becomes a certain value.',
    jt_t_manual:'Only when a deal is added by hand', jt_h_manual:'Nothing starts it by itself. A deal is put in with "Add to a workflow" in the deal\'s menu.',
    jt_t_contact_field:'A contact field changes', jt_h_contact_field:'Every change of one field, or only a certain value. It counts for the contact\'s newest deal.',
    jt_t_contact_assigned:'A contact\'s assignee changes', jt_h_contact_assigned:'Also to nobody. It counts for every deal of that contact.', jt_t_hubspot_stage:'HubSpot changes a deal\'s stage', jt_h_hubspot_stage:'Every stage change in HubSpot of a deal the HubSpot sync follows, whether the deal moved here or only got a note.', jt_t_hubspot_note:'A note arrives from HubSpot', jt_h_hubspot_note:'A note written in HubSpot on a deal the HubSpot sync follows: new, or edited there.', jt_f_hspipe:'HubSpot pipeline', jt_opt_hspipe_any:'Any pipeline', jt_hspipe_hint:'The pipelines this HubSpot account has connected (Integrations → HubSpot → Set up), with the pipeline here they lead to.', jt_hspipe_pair:'{hs} → {ours}', jt_l_hspipe:'HubSpot pipeline: {name}', jt_l_hspipe_gone:'a HubSpot pipeline that is no longer connected', jt_l_hspipe_ours_gone:'a pipeline that no longer exists', jt_f_how:'Counts', jt_how_made:'Created here', jt_how_linked:'Linked to a deal here', jt_how_both:'Created or linked', jt_how_hint:'Created: the HubSpot sync made the deal here. Linked: it found a deal that was here and linked it.', jt_l_how:'Counts: {how}', jb_l_hubspot_pipe:'From HubSpot ({name}, {pipe})?', jt_t_hubspot_deal:'A deal arrives from HubSpot', jt_h_hubspot_deal:'A deal from HubSpot: created here by the HubSpot sync, linked to a deal that was here, or either. From any connected HubSpot account, or from one.', jt_f_hubspot:'HubSpot account', jt_opt_hubspot_any:'Any HubSpot account', jt_hubspot_hint:'The accounts connected under Integrations → HubSpot, by the names given there.', jt_hubspot_none:'No HubSpot account is connected yet (Integrations → HubSpot). The workflow starts once one is connected and brings deals.', jt_l_hubspot:'HubSpot account: {name}', jt_l_hubspot_gone:'a HubSpot account that no longer exists', jr_err_hubspot:'This HubSpot account is no longer connected.', jb_q_hubspot:'Did the deal come from HubSpot?', jb_f_hubspot:'From which HubSpot account', jb_hubspot_hint:'Yes for a deal the HubSpot sync created or linked.', jb_l_hubspot:'From HubSpot?', jb_l_hubspot_of:'From HubSpot ({name})?', jt_t_document:'A document is uploaded to a contact', jt_h_document:'For example a contract. It counts for the document\'s deal, else for the contact\'s newest.',
    jt_t_call_result:'A fonio call ends with a result', jt_h_call_result:'What came out of the call, as fonio\'s assistant reported it.',
    jt_t_call_inbound:'A contact calls in', jt_h_call_inbound:'A call fonio took from a number that belongs to a contact.',
    jt_t_meeting_booked:'A meeting is booked', jt_h_meeting_booked:'A booking through Cal.com or Calendly, from the CRM or from the booking page.',
    jt_t_meeting_moved:'A meeting is moved', jt_h_meeting_moved:'A booking gets another date or time.',
    jt_t_meeting_cancelled:'A meeting is cancelled', jt_h_meeting_cancelled:'A booking is cancelled, in the CRM or by the guest.',
    jt_t_meeting_before:'Some hours before a meeting', jt_h_meeting_before:'For a reminder. A meeting that is moved is reminded again.',
    jt_t_meeting_after:'Some hours after a meeting', jt_h_meeting_after:'Counted from the meeting\'s start, for a follow-up.',
    jt_t_notetaker:'The Notetaker\'s notes arrive', jt_h_notetaker:'After a recorded meeting, when its note is on the deal.',
    jt_t_task_done:'A task of the deal is completed', jt_h_task_done:'A task that belongs to a deal reaches its last status.',
    jt_t_task_overdue:'A task of the deal is overdue', jt_h_task_overdue:'Its date has passed and it is not completed.',
    jt_t_stage_days:'A deal has been in a stage for some days', jt_h_stage_days:'Counted from when the deal arrived there; for deals already there, from when the workflow is switched on.',
    jt_t_quiet_days:'Nothing has happened on a deal for some days', jt_h_quiet_days:'No note, call, email or change. Once per deal.',
    jt_t_date_field:'A date in a deal field is reached', jt_h_date_field:'On the day, or some days before or after, at a time of day.',
    jt_t_schedule:'On fixed weekdays', jt_h_schedule:'For every deal that is in a stage at that time.',
    jt_t_opt_out:'A contact presses "no more emails"', jt_h_opt_out:'The link at the end of a workflow\'s email.',
    jt_t_onboarding_done:'The onboarding is finished', jt_h_onboarding_done:'The Upgrads Engine reports that the customer\'s onboarding is complete.',
    jt_t_flow_done:'Another workflow ends', jt_h_flow_done:'A deal that has been through the other workflow goes on in this one.',
    jt_f_from:'Which lead webhooks', jt_opt_from_all:'Every lead webhook', jt_opt_from_some:'Only chosen ones', jt_no_webhooks:'There is no lead webhook yet.',
    jt_f_stage:'Which stage', jt_opt_choose:'— choose —', jt_f_urgency:'Which change', jt_opt_urgency_any:'Every change', jt_opt_urgency_min:'Only when it rises to "{level}" or higher',
    jt_f_field:'Which field', jt_field_hint:'Fields are added in Settings. A date start offers only fields that hold a date.',
    jt_f_value:'Only when it becomes (optional)', jt_f_value_ph:'e.g. yes', jt_f_value_hint:'Empty: every change of the field.',
    jt_f_doc:'Which kind of document', jt_opt_doc_any:'Any document', jt_doc_vertrag:'Contract', jt_doc_aufnahme:'Recording', jt_doc_sonstiges:'Other',
    jt_f_result:'Which result', jt_res_interested:'Interested', jt_res_meeting_booked:'A meeting was agreed', jt_res_callback:'Wants a callback', jt_res_not_interested:'Not interested',
    jt_res_wrong_person:'Wrong person', jt_res_not_reached:'Not reached after the last try',
    jt_f_hours:'How many hours', jt_f_days:'How many days', jt_f_date_when:'When', jt_opt_on_day:'On the day', jt_opt_days_before:'Days before', jt_opt_days_after:'Days after', jt_f_offset:'How many days',
    jt_f_at:'At what time', jt_at_hint:'On the clock of whoever saves this start.', jt_f_weekdays:'On which days', jt_f_flow:'Which workflow', jt_no_flows:'There is no other workflow yet.',
    jt_f_pipeline:'Only deals in the pipeline', jt_opt_pipeline_all:'Every pipeline',
    // where a workflow ends for a deal (Part 13): one list of rules under small headings; a ticked rule shows what it needs
    jt_f_stop:'Ends for a deal', jt_f_stop_any:'The workflow is over for a deal as soon as one of the rules that are switched on is true.',
    // the panel (Part 16): what is switched on as a list, every rule as a card with a switch behind the tab of what it is about
    jt_es_on:'Switched on', jt_es_none:'No rule is switched on. Every deal runs through to the last step.', jt_es_all:'All rules', jt_es_tabs_aria:'What the rules are about',
    jt_es_n:'{n} switched on', jt_es_missing:'still needs a setting', jt_es_off:'Switch off: {rule}', jt_es_goto:'Show this rule', jt_es_level:'at least "{level}"', jt_es_field_any:'{name}: any value',
    jt_et_arrive:'The deal arrives in a stage', jt_eh_arrive:'As soon as the deal is in one of the stages chosen here.',
    jt_et_leave:'The deal leaves its stages', jt_eh_leave:'The workflow runs only while the deal is in one of the stages chosen here. Moved anywhere else, it ends.',
    jt_et_assigned:'The deal is assigned to someone', jt_eh_assigned:'Goes by how the deal is when a step is due. A deal made by hand is always assigned to whoever made it, so its workflow would end at the first step.',
    jt_et_urgency:'The urgency reaches a level', jt_eh_urgency:'The deal is at this level or higher when a step is due.',
    jt_et_field:'A deal field has a value', jt_eh_field:'A field of the deal holds any value, or one certain value, when a step is due.',
    jt_et_contact_field:'A contact field has a value', jt_eh_contact_field:'A field of the contact holds any value, or one certain value, when a step is due.',
    jt_et_document:'A document is added', jt_eh_document:'A document added to the contact after the deal entered the workflow: any kind, or one kind.',
    jt_et_onboarding_done:'The onboarding is completed', jt_eh_onboarding_done:'The Upgrads Engine has reported the onboarding of the customer as complete.',
    jt_et_opt_out:'The contact wants no more emails', jt_eh_opt_out:'The contact pressed "no more emails". Without this rule only the emails stop; calls and tasks go on.',
    jt_et_answered:'A fonio call reaches the person', jt_eh_answered:'A call that was answered after the deal entered the workflow.',
    jt_et_call_result:'A fonio call ends with a result', jt_eh_call_result:'One of the results chosen here, as the assistant of fonio reported it.',
    jt_et_call_inbound:'The contact calls in', jt_eh_call_inbound:'A call fonio took from the number of the contact after the deal entered the workflow.',
    jt_et_meeting:'A meeting is booked', jt_eh_meeting:'A booking through Cal.com or Calendly after the deal entered the workflow.',
    jt_et_meeting_cancelled:'A booked meeting is cancelled', jt_eh_meeting_cancelled:'Cancelled in the CRM or by the guest, after the deal entered the workflow.',
    jt_et_task_done:'A task of the deal is completed', jt_eh_task_done:'A task that belongs to the deal reaches its last status after the deal entered the workflow.',
    jt_et_max_days:'After a number of days', jt_eh_max_days:'So many days after the deal entered, the workflow is over for it, however far it got.',
    jt_et_other_flow:'Another workflow takes the deal', jt_eh_other_flow:'For a hand-over: once the other workflow has taken the deal in, this one lets it go.',
    jt_ec_stages:'Stages', jt_ec_deal:'Deal', jt_ec_contact:'Contact',
    jt_on_arrive:'the deal arrives in one of these stages', jt_on_leave:'the deal is no longer in one of these stages',
    jt_on_assigned:'the deal is assigned to someone', jt_on_urgency:'the deal\'s urgency is at least …', jt_on_field:'a deal field has a value',
    jt_on_contact_field:'a contact field has a value', jt_on_document:'a document is added', jt_on_onboarding_done:'the onboarding is completed', jt_on_opt_out:'the contact presses "no more emails"',
    jt_on_answered:'a fonio call reaches the person', jt_on_call_result:'fonio\'s result of a call is one of …', jt_on_call_inbound:'the contact calls in',
    jt_on_meeting:'a meeting is booked for the contact', jt_on_meeting_cancelled:'a booked meeting is cancelled', jt_on_task_done:'a task of the deal is completed',
    jt_on_max_days:'the deal has been in the workflow for … days', jt_on_other_flow:'the deal is taken into another workflow',
    jt_e_level:'At least', jt_e_value:'Only when its value is (optional)', jt_e_value_hint:'Empty: any value ends it.', jt_e_field_hint:'Fields are added in Settings.', jt_e_results:'Which results',
    jt_f_stop_hint:'Looked at each time a step is due. A deal the workflow has ended for gets no further step.',
    jt_err_stop_stages:'Choose at least one stage.', jt_err_stop_many:'At most 20 stages.', jt_err_level:'Choose a level.', jt_err_results:'Choose at least one result.',
    jt_l_stays:'Runs only while the deal is in: {stages}', jt_l_stop_on:'Also ends when: {what}',
    jt_ol_urgency:'the deal\'s urgency is at least "{level}"', jt_ol_call_result:'fonio\'s result of a call is one of: {results}', jt_ol_max_days:'the deal has been in the workflow for {days}',
    jt_err_choose:'Choose what starts the workflow.', jt_err_pick_webhook:'Tick at least one lead webhook.', jt_err_stage:'Choose a stage.', jt_err_field:'Choose a field.', jt_err_result:'Choose a result.',
    jt_err_hours:'The hours are a whole number from 1 to 720.', jt_err_days:'The days are a whole number from 1 to 365.', jt_err_at:'Enter a time, for example 09:00.', jt_err_weekdays:'Tick at least one day.',
    jt_err_flow:'Choose a workflow.',
    jt_l_webhooks_all:'Every lead webhook', jt_l_webhooks:'Only: {names}', jt_l_webhooks_gone:'A lead webhook that no longer exists', jt_l_stage:'Stage: {stage}', jt_l_stage_gone:'a stage that no longer exists',
    jt_l_urgency:'From "{level}" up', jt_l_field:'Field: {name}', jt_l_field_gone:'a field that no longer exists', jt_l_value:'Becomes: {value}', jt_l_doc:'Only: {type}', jt_l_result:'Result: {result}',
    jt_l_hours_one:'1 hour', jt_l_hours:'{n} hours', jt_l_days_one:'1 day', jt_l_days:'{n} days', jt_l_date_on:'On the day, at {at}', jt_l_date_before:'{n} days before, at {at}', jt_l_date_after:'{n} days after, at {at}',
    jt_l_schedule:'{days}, at {at}', jt_l_flow:'After: {name}', jt_l_flow_gone:'a workflow that no longer exists', jt_l_pipeline:'Only the pipeline {name}', jt_l_stops:'Stops when the deal reaches: {stages}',
    // What the integrations do, as workflows nobody edits on the page (public/js/journey-fixed.js, CUSTOMER_JOURNEY_CHANGES Part 8)
    jx_group:'From integrations', jx_fixed:'Fixed', jx_open:'Open settings', jx_off:'Off',
    jx_hint:'Drawn from the integration\'s settings. It is changed there, not here.',
    jx_always:'Runs while {service} is connected', jx_blocked_fonio_off:'fonio is switched off in its settings.',
    jx_switched_on:'Switched on. The integration\'s settings show the same.', jx_switched_off:'Switched off. The integration\'s settings show the same.',
    jx_err_no_switch:'This workflow has no switch: it happens while the service is connected.', jx_err_fonio_off:'fonio is switched off. Switch fonio on in its settings first.',
    jx_err_gone:'This integration is no longer set up.',
    jx_name_fonio_webhook:'fonio: lead from a lead webhook', jx_name_fonio_manual:'fonio: deal created by hand', jx_name_webhook:'Lead webhook: {name}',
    jx_name_engine:'Upgrads Engine: hand-over', jx_name_calcom:'Cal.com: booking', jx_name_calendly:'Calendly: booking',
    jx_kind_call:'Call (fonio)', jx_kind_note:'Note', jx_kind_meeting:'Meeting', jx_kind_move:'Move the deal', jx_kind_contact:'Contact', jx_kind_deal:'Deal', jx_kind_engine:'Upgrads Engine',
    jx_kind_notify:'Notification', jx_kind_flow:'Workflow',
    jx_s_lead_webhook:'A lead webhook creates a deal', jx_from_all:'Through every lead webhook', jx_from_some:'Only through: {names}',
    jx_from_gone:'Only through lead webhooks that no longer exist: nobody is called',
    jx_only_pipelines:'Only deals in: {names}', jx_only_gone:'Only deals in pipelines that no longer exist: nobody is called',
    jx_s_deal_manual:'A deal is created by hand',
    jx_s_fonio_call:'fonio calls the deal\'s contact', jx_hours:'Only within the calling hours: {days}, {from} to {to}', jx_hours_any:'At any time of day', jx_at_once:'at once',
    jx_s_fonio_retry:'Nobody answers: fonio calls again',
    jx_retry_one:'One more call. No answer: {no_answer}; voicemail: {voicemail}; busy: {busy}', jx_retry_many:'Up to {n} more calls. No answer: {no_answer}; voicemail: {voicemail}; busy: {busy}',
    jx_s_fonio_callback:'The person names a later time: fonio calls back then',
    jx_s_fonio_note:'The conversation is noted on the deal and the contact', jx_fonio_note_line:'The summary and the transcript, as fonio sends them after the call',
    jx_s_fonio_meeting:'A meeting agreed in the call is booked at {service}', jx_s_fonio_meeting_any:'A meeting agreed in the call is booked',
    jx_fonio_meeting_off:'fonio books the meeting itself', jx_warn_no_booking:'Neither Cal.com nor Calendly is connected: nothing is booked',
    jx_s_fonio_stage:'The deal moves by what came out of the call', jx_stage_rule_one:'1 rule for stage and urgency', jx_stage_rules:'{n} rules for stage and urgency',
    jx_fonio_stage_off:'No rule is set: the deal stays where it is',
    jx_s_lead_arrives:'A lead arrives at this lead webhook',
    jx_s_lead_contact:'The contact is created', jx_lead_contact_line:'A known email address updates the contact that has it', jx_assigned:'Assigned to {name}',
    jx_s_lead_engine:'The Upgrads Engine is told of the new or changed customer',
    jx_s_lead_deal:'A deal is created', jx_in_stage:'In the stage {stage}', jx_in_stage_first:'In the first stage of its pipeline', jx_lead_deal_off:'Switched off: only the contact is created',
    jx_s_lead_fonio:'fonio calls the lead', jx_see:'Continues in the workflow "{name}"',
    jx_s_lead_flow:'The workflow "{name}" starts', jx_s_lead_flows:'These workflows start: {names}',
    jx_s_engine_stage:'A deal arrives in a stage that means: contract signed', jx_warn_no_stage:'No stage is chosen: nothing is handed over',
    jx_s_engine_handover:'The customer is handed over to the Upgrads Engine', jx_engine_line:'With the deal as the signed contract',
    jx_s_booking_arrives:'Someone books a meeting at {service}',
    jx_s_booking_contact:'The contact is found by the email address', jx_booking_new:'An unknown guest becomes a contact, with a deal in the stage {stage}',
    jx_booking_new_first:'An unknown guest becomes a contact, with a deal in the first stage of the first pipeline',
    jx_s_booking_known:'Only for people who are contacts already', jx_booking_known_line:'A booking from an unknown email address is only logged',
    jx_s_booking_entry:'The meeting is entered on the contact', jx_booking_entry_line:'A booking that is moved or cancelled changes the same entry',
    jx_s_booking_tell:'The person responsible is told', jx_booking_tell_line:'Whoever the deal is assigned to, else the contact',
    nav_onboarding:'Onboarding', onb_sub:'{running} in onboarding · {done} completed',
    onb_inactive_hint:'The Upgrads Engine integration is switched off. Deals are listed, but nothing is sent until it is activated on the Integrations page.',
    onb_filter_aria:'Filter deals', onb_filter_all:'All', onb_filter_not_started:'Not started', onb_filter_running:'In onboarding', onb_filter_done:'Completed',
    onb_col_deal:'Deal', onb_col_customer:'Customer', onb_col_stage:'Stage', onb_col_status:'Engine status', onb_col_since:'Since', onb_col_delivery:'Webhook', onb_col_drive:'Drive', onb_col_actions:'Action',
    onb_status_kein_onboarding:'No onboarding', onb_status_formular_versendet:'Form sent', onb_status_formular_ausgefuellt:'Form completed', onb_status_termin_gebucht:'Appointment booked',
    onb_status_call_erfolgt:'Call done', onb_status_briefing_fertig:'Briefing ready', onb_status_onboarding_abgeschlossen:'Completed',
    onb_stale:'{days}+ days unchanged', onb_delivery_none:'Not sent', onb_drive_link:'Open Drive folder',
    onb_btn_start:'Start onboarding', onb_no_contact:'Link a customer to this deal first', onb_no_trigger_stage:'No trigger stage is configured for this pipeline (Integrations → Upgrads Engine)',
    onb_confirm_title:'Start onboarding?', onb_confirm_body:'"{deal}" will be moved to the stage "{stage}". The deal then counts as won and the Upgrads Engine is notified.',
    onb_started_toast:'Onboarding started for "{deal}"', onb_empty:'No deals yet', onb_empty_filter:'No deals match this filter',
    onb_empty_hint:"Every deal of the workspace appears here with its customer's onboarding status.",
    // Settings (design ported from NewUIAI): rail tabs, section titles and one-line descriptions, cards
    tab_workspace:'Workspace', tab_preferences:'My preferences', tab_tasks:'Tasks', tab_integrations:'Integrations',
    hint_preferences:'These settings apply only to you, not to the whole workspace.',
    set_appearance:'Appearance', hint_appearance:'Light or dark theme for this browser.', set_danger:'Delete workspace',
    hint_members:'Everyone who has joined this workspace.',
    pane_workspace:'Workspace', hint_pane_workspace:'Name this workspace and what it calls suppliers and listings.',
    pane_preferences:'My preferences', pane_contacts:'Contacts', hint_pane_contacts:'Custom fields, table columns and the WhatsApp template.',
    pane_deals:'Deals', hint_pane_deals:'Pipelines and their stages, deal fields and list columns.',
    hint_pane_objects:'Fields and table columns.', pane_tasks:'Tasks', hint_pane_tasks:'Statuses and custom fields for tasks.',
    pane_team:'Team', hint_pane_team:'Who is in this workspace, and invite codes for new members.',
    pane_integrations:'Integrations', hint_pane_integrations:'The Miro board embedded on the Board page.',
    set_supplier_name:'Name for suppliers', hint_supplier_name:'What the second contact list is called in the sidebar, for example Suppliers or Partners.',
    set_object_name:'Name for listings', hint_object_name:'What the things you list are called throughout the app, for example Properties or Products.',
    hint_delete_workspace:'Deletes every contact, deal, task and file in this workspace. This cannot be undone.', btn_delete_workspace:'Delete workspace',
    set_timezone:'Time zone', hint_timezone:'Used by the sidebar clock, by the calendar for what counts as today, and for whether a task is overdue. Defaults to Berlin.',
    set_notifications:'Notifications', hint_notifications:'Choose which activity sends you a notification.',
    notif_contacts:'Contacts and suppliers', notif_deals:'Deals', notif_tasks:'Tasks', notif_objects:'Listings', notif_activities:'Activities',
    // E-Mail card under My preferences (public/js/mailbox.js, EMAIL_SYNC_CHANGES Part 1)
    set_mailbox:'Email', hint_mailbox:'Connect your own mailbox. The CRM keeps only emails with your contacts, and the whole team sees them on the contact and the deal.',
    mb_connect_google:'Connect with Google', mb_connected_since:'Connected on {date}', mb_disconnect:'Disconnect', mb_disconnected:'Mailbox disconnected.',
    mb_confirm_disconnect:'Disconnect {email}? The CRM stops reading this mailbox, and the emails it took from it are deleted from the CRM.',
    mb_last_error:'Last problem: {error}', mb_sync_pending:'Reading the emails is the next step and is not switched on yet.',
    mb_not_configured:'Google login is not set up on this server yet. It needs GOOGLE_MAIL_CLIENT_ID and GOOGLE_MAIL_CLIENT_SECRET.',
    mb_ret_connected:'Mailbox connected.', mb_ret_denied:'Access was not allowed at Google.',
    mb_ret_expired:'That took too long or came from another session. Please connect again.',
    mb_ret_scopes:'Both permissions are needed: reading and sending emails. Please connect again and leave both ticked.',
    mb_ret_taken:'Someone in this workspace has already connected this mailbox.', mb_ret_failed:'Google could not be reached or refused. Please try again.',
    mb_ret_not_configured:'Google login is not set up on this server yet.',
    set_deal_cols:'Deal list columns', hint_deal_cols:'Columns of the deal list view. Drag to reorder. Title is always first.',
    set_object_fields:'Fields', hint_object_fields:'Extra properties on every item in this list.', set_object_cols:'Table columns',
    set_task_statuses:'Task statuses', hint_task_statuses:'Drag to reorder. Statuses are the columns of the task board.',
    set_task_fields:'Custom fields', hint_task_fields:'Extra properties on every task.',
    add_stage_btn:'Add stage', copy_btn:'Copy', remove_btn:'Remove', you_marker:'(you)', used_by:'Used by',
    no_pipelines_yet:'No pipelines yet.', no_deal_fields_yet:'No deal fields yet.', no_invites_yet:'No invite codes yet.', no_task_fields_yet:'No fields yet.',
    // Integrations page (same shell as Settings): rail tabs, section titles and descriptions, cards
    page_integrations:'Integrations', hint_page_integrations:'Connect the tools that send you leads, and the Upgrads Engine that handles signed contracts.',
    intg_tab_webhook:'Lead webhook', intg_tab_platforms:'Platforms', intg_tab_activity:'Recent leads', intg_tab_engine:'Upgrads Engine', intg_tab_deliveries:'Deliveries',
    intg_pane_webhook:'Lead webhook', intg_pane_webhook_hint:'Other tools push new leads into this workspace through these URLs.',
    intg_pane_platforms:'Connect a platform', intg_pane_platforms_hint:'Setup steps and a sample payload for the tool you send leads from.',
    intg_pane_activity:'Recent leads', intg_pane_activity_hint:'What this webhook received and what was captured from each lead.',
    intg_pane_engine:'Upgrads Engine', intg_pane_engine_hint:'The Engine is told the moment a contract is signed.',
    intg_pane_deliveries:'Deliveries', intg_pane_deliveries_hint:'Every event sent to the Engine, with its outcome.',
    intg_webhook_title:'Webhook connections', intg_active:'Active',
    intg_webhook_hint:'Send leads from Zapier, Make.com, Facebook or any other tool to this URL. Each lead becomes a contact, and optionally a deal.',
    intg_url_label:'Your webhook URL', intg_url_hint:'Paste this URL into the tool that sends the leads.',
    intg_mapping_title:'Field mapping', intg_mapping_hint:'Which value of an incoming delivery fills which contact field. After a test delivery, choose each one from the list. Without one, type the key; use dots for nested keys, for example data.email.',
    intg_builtin_fields:'Built-in fields', intg_custom_fields:'Custom fields', intg_add_field_ph:'Add a custom field…', intg_edit_key:'Edit key', intg_custom_tag:'Custom',
    intg_autodeal_title:'Auto-create a deal', intg_autodeal_hint:'Start a deal in your pipeline for every lead that arrives.', intg_autodeal_toggle:'Create a deal for every incoming lead',
    intg_assignee_title:'Default assignee', intg_assignee_hint:'Who new contacts from this webhook are assigned to.', opt_assignee_self:'Nobody (left unassigned)',
    lbl_pipeline:'Pipeline', intg_no_stages_in_pipeline:'No stages in this pipeline', msg_saved:'Saved', intg_autosaved:'Auto-saved',
    intg_confirm_regen_url:'This replaces your webhook URL. Every tool that sends leads to the old URL must be updated. Continue?',
    intg_platforms_title:'Setup guides', intg_platforms_hint:'Pick the tool you send leads from to see the setup steps and a sample payload.',
    intg_pick_platform:'Select a platform on the left to see its setup guide.', intg_setup_guide:'Setup guide', intg_guide_url:'Your webhook URL',
    intg_activity_title:'Received leads', intg_activity_hint:'The last 50 leads these webhooks received and what was captured from each.',
    intg_no_activity:'No leads received yet. Send a test from your platform and it will show up here.',
    intg_fields_missing:'Not found in the payload:', intg_fields_missing_hint:'Check that the mapping keys match the incoming data.', intg_view_raw:'View raw payload',
    intg_log_success:'Lead received', intg_log_test:'Test delivery', intg_test_title:'Test delivery', intg_test_hint:'Send one delivery from the tool that will send the leads. The CRM keeps it as a sample for setting up the mapping and creates no contact from it.', intg_test_start:'Listen for a test delivery', intg_test_stop:'Stop listening', intg_test_listening:'Listening: send one delivery to the address above within {minutes} minutes. It will not become a contact.', intg_test_received:'Test delivery received.', intg_sample_when:'Sample received {date}', intg_sample_discard:'Discard sample', intg_sample_last:'Use the last delivery', intg_err_no_delivery:'No delivery has arrived at this webhook yet.', intg_map_first_name:'First name (when there is no full name)', intg_map_last_name:'Last name (when there is no full name)', intg_pick_none:'Do not fill', intg_pick_missing:'{key} (not in the sample)', intg_pick_type:'Type the key by hand', intg_pick_aria:'Value from the sample', intg_preview_title:'What the sample would become', intg_preview_new:'A new contact', intg_preview_update:'Updates the contact {name}', intg_preview_rejected:'Would be rejected', intg_preview_rejected_hint:'Neither a name nor an email is filled. Connect at least one of them.', intg_preview_skipped:'Not in the sample: {fields}', intg_preview_deal:'A deal is created in {pipeline}, stage {stage}.', intg_preview_name_from_email:'{email} (the email is used as the name)', intg_preview_empty:'not filled', intg_log_error:'Rejected',
    // Up to five named lead webhooks per workspace (LEAD_WEBHOOK_CHANGES Parts 1 and 6)
    intg_webhooks_title:'Your webhooks', intg_webhooks_hint:'Up to five, each with its own URL, field mapping and auto-deal settings. Pick one to edit it.',
    intg_webhook_default_hint:'Bookings from Cal.com or Calendly that create a new contact use the pipeline, stage and assignee of this first webhook.',
    intg_webhook_name_label:'Webhook name', intg_webhook_name_hint:'A label for the team — it shows on every lead this webhook receives, in Recent leads.',
    intg_webhook_name_ph:'e.g. Facebook leads', intg_webhook_untitled:'Untitled webhook',
    intg_btn_add_webhook:'Add webhook', intg_add_webhook_max:'All {n} webhooks are in use',
    intg_btn_delete_webhook:'Delete webhook', intg_confirm_delete_webhook:'Delete {name}? Leads sent to its URL will be rejected. This cannot be undone.',
    intg_msg_webhook_deleted:'Webhook deleted',
    intg_last_webhook_hint:'The last webhook cannot be deleted — switch it off instead.',
    intg_err_last_webhook:'The last webhook cannot be deleted. Switch it off instead.',
    intg_err_limit:'A workspace can have at most five lead webhooks.',
    intg_err_name_taken:'Another webhook already has this name.',
    intg_err_invalid_name:'Give the webhook a name of 1 to 60 characters.',
    intg_err_generic:'Something went wrong. Try again.',
    intg_log_filter_label:'Webhook', intg_log_all_webhooks:'All webhooks', intg_webhook_deleted:'Deleted webhook',
    // Login page (2026-10-06) — the door, in both languages
    au_headline:'From first lead to signed contract, on one board.',
    au_lede:'Upgrads CRM brings your pipeline, contacts, tasks and team chat into one workspace, so everyone on the team can see what matters next.',
    au_pt_pipe_t:'The pipeline at a glance', au_pt_pipe_d:'Drag deals through your stages, with value, urgency and forecast per stage.',
    au_pt_contacts_t:'Contacts with context', au_pt_contacts_d:'Notes, calls, emails and WhatsApp: a contact’s whole history in one place, filterable by deal.',
    au_pt_team_t:'One team, every time zone', au_pt_team_d:'Tasks, calendar and chat in the same workspace. Every date shows in each person’s local time.',
    au_switch_q_signup:'New to Upgrads?', tab_signup:'Create an account', au_switch_q_login:'Already have an account?', tab_login:'Log in',
    au_title_login:'Welcome back', au_sub_login:'Log in and pick up where you left off.',
    au_lbl_email:'Email address', lbl_password:'Password', auth_forgot:'Forgot your password?', auth_show:'Show password', auth_hide:'Hide password',
    btn_login:'Log in', auth_logging_in:'Logging in…',
    au_title_signup:'Create your account', au_sub_signup:'Start a new workspace, or join your team with an invite code.',
    auth_mode_create:'Create a new workspace', auth_mode_join:'Join an existing workspace',
    lbl_workspace_name:'Workspace name', ph_workspace_name:'e.g. Sales North',
    auth_platform_code:'Platform invite code', auth_platform_code_help:'Issued by the platform administrator; required for a new workspace.', ph_platform_code:'Paste the code',
    auth_ws_code:'Workspace invite code', ph_ws_code:'Paste the code',
    lbl_your_name:'Full name', auth_pw_min:'At least 6 characters.', btn_create_account:'Create account',
    au_title_forgot:'Reset your password', au_sub_forgot:'The reset link goes to the email address on the account.',
    auth_copy_link:'Reset link:', btn_send_reset:'Send reset link', auth_back_login:'Back to log in',
    au_title_reset:'Set a new password', au_sub_reset:'At least 6 characters.', auth_new_password:'New password', lbl_confirm_password:'Confirm password', btn_set_password:'Save password',
    au_title_picker:'Choose a workspace', au_sub_picker:'This account belongs to several workspaces. Which one should open?',
    // the master CRM (MASTER_ACCESS_CHANGES Parts 3–4)
    au_title_picker_master:'Platform access', au_sub_picker_master:'Every workspace opens as its owner. Each visit is logged.',
    au_back_console:'Back to the admin console',
    master_label:'Platform access:', master_as:'opened as', master_all:'All workspaces', master_end:'End',
    au_title_join:'Join a workspace', au_sub_join:'Enter the invite code from the workspace owner or admin.', btn_join_workspace:'Join', btn_back:'Back',
    auth_pw_updated:'Password updated. Log in with your new password.', auth_pw_mismatch:'The passwords do not match.', auth_code_required:'Please enter the invite code.',
    auth_err_invalid:'Email address or password is not correct.', auth_err_limit:'Too many failed attempts. Please try again in 15 minutes.',
    auth_retry_in:'Try again in %s s', auth_fails_hint:'Five failed attempts. A new password may help.', auth_fails_link:'Reset password',
    // Part 45 — German sweep: analytics
    an_show_chart:'Show chart', an_show_table:'Show data table', an_kpi_open_pipeline:'Open pipeline',
    an_kpi_won_value:'Won value', an_win_rate:'Win rate', an_kpi_new_deals:'New deals',
    an_kpi_avg_deal_size:'Avg deal size', an_kpi_total_contacts:'Total contacts', an_kpi_total_deals:'Total deals',
    an_period_label:'Last {n} months ({from} to {to})', an_prev_period:'previous period', an_no_prior_period:'No prior period',
    an_no_change_vs:'No change vs {vs}', an_vs:'vs {vs}', an_snapshot:'Current snapshot',
    an_one_open_deal:'1 open deal', an_n_open_deals:'{n} open deals', an_closed_won:'Closed won',
    an_won_lost:'{w} won, {l} lost', an_set_won_lost:'Set won and lost stages', an_not_configured:'Not configured',
    an_one_deal:'1 deal', an_in_workspace:'In this workspace', an_new_this_month:'+{n} this month',
    an_key_metrics_aria:'Key metrics', an_kpi_fill:'Changes compare the last {n} months with the {n} months before.', an_aria_nothing_decided:'nothing decided yet',
    an_aria_win_rate:'win rate {rate} %', an_rate_tip:'{rate} % won · {won} of {decided} decided · {created} created', an_rate_chart_aria:'Win rate per month, line chart',
    an_rate_empty_title:'Nothing decided yet', an_rate_empty_sub:'A month gets a win rate once its deals reach a won or lost stage. Pick which stages count as won or lost in Configure Metrics.', an_col_month:'Month',
    an_col_decided:'Decided', an_nothing_decided:'Nothing decided', an_rate_title:'Win rate per month',
    an_rate_sub:'Deals grouped by the month they were created · the share of the decided ones that were won · last {n} months', an_fn_row_title:'{name}: {reached} reached, {now} in this stage now, {value} in stage', an_fn_conv:'{pct} % move on to {next}',
    an_fn_lost_text:'{n} lost · {pct} % of all deals in this period', an_col_reached:'Reached', an_col_conversion:'Conversion',
    an_col_in_stage_now:'In stage now', an_value_in_stage:'Value in stage', an_funnel_title:'Pipeline funnel',
    an_funnel_sub:'deals created in the last {n} months, by stage reached', an_funnel_empty_title:'No pipeline to chart', an_funnel_empty_sub:'Add a pipeline with stages and its funnel appears here.',
    an_owner_row_title:'{name}: {deals} deals, {open} open, {won} won, {lost} lost', an_owner_empty_title:'No deals in this period', an_owner_empty_sub:'Deals created in the last {n} months are counted here, per owner.',
    an_open:'Open', an_won:'Won', an_lost:'Lost',
    an_owner_card_title:'Deals by owner', an_owner_card_sub:'Created in the last {n} months', an_open_deal_aria:'Open deal {title}',
    an_top_empty_title:'No open deals', an_top_empty_sub:'Deals still in play show up here, biggest first.', an_top_title:'Top open deals',
    an_top_sub:'Largest deals still in play', an_view_all_deals:'View all deals', an_showing_top:'Showing top {n} of {total} open deals',
    an_open_value:'Open value', an_wl_empty_title:'No deal outcomes yet', an_wl_empty_sub:'Pick which stages count as won and lost in Configure Metrics and this fills in.',
    an_col_outcome:'Outcome', an_col_share:'Share', an_by_pipeline:'By pipeline',
    an_wl_title:'Win and loss', an_wl_sub:'Every deal by outcome, as things stand now', an_trend_contacts:'New Contacts',
    an_trend_deals:'New Deals', an_trend_value:'Deal Value', an_drag_reorder:'Drag to reorder',
    an_view_line:'Line', an_view_bar:'Bar', an_view_detail:'Detail',
    an_opt_none_value:'None — hide value metrics', an_opt_deal_value_builtin:'Deal Value (built-in)', an_err_stage_both:'A stage cannot be both Won and Lost.',
    // Part 45 — German sweep: calendar-chat
    cal_all_day:'All day', cal_upcoming:'Upcoming', cal_next_7_days:'Today and the next 7 days',
    cal_nothing_scheduled:'Nothing scheduled', cal_nothing_matches:'Nothing in the next 7 days matches the filters.', cal_nothing_next_7:'Nothing scheduled in the next 7 days.',
    cal_add_event:'Add event', cal_prev_month:'Previous month', cal_next_month:'Next month',
    cal_prev_week:'Previous week', cal_next_week:'Next week', cal_legend:'Legend',
    cal_show_day:'Show the whole day', cal_add_on_day:'Add on this day', cal_add_on_date:'Add on {date}',
    cal_n_more:'+{n} more', cal_week_range:'{from} to {to} {year}', cal_events_in_one:'{n} event in {label}',
    cal_events_in_many:'{n} events in {label}', cal_events_week_one:'{n} event this week', cal_events_week_many:'{n} events this week',
    cal_gone:'That entry is no longer here.', cal_err_save:'That did not save. Try again.', cal_past:'Past',
    cal_when:'When', cal_added_by:'Added by', cal_unknown:'Unknown',
    cal_mark_done:'Mark as done', cal_no_details:'No details.', cal_entered_as:'(entered as {time} {tz})',
    cal_nothing_this_day:'Nothing scheduled for this day.', cal_not_done:'Not done yet', chat_no_one_online:'No one online',
    chat_online:'Online:', chat_err_load:'Could not load messages.', chat_empty:'No messages yet. Say hello to your team!',
    chat_err_loading:'Error loading messages.', chat_loading:'Loading…', chat_you:'You',
    chat_ago_m:'{n}m ago', notif_by:'By {name}', notif_caught_up:'You\'re all caught up!',
    notif_meeting_booked:'Meeting booked', notif_meeting_moved:'Meeting moved', notif_meeting_cancelled:'Meeting cancelled', notif_meeting_failed:'Meeting not booked',
    notif_notetaker_done:'Notetaker notes are in', notif_notetaker_failed:'Notetaker could not record',
    notif_appear_here:'Notifications will appear here.',
    // Part 45 — German sweep: core
    core_network_error:'Network error', core_server_error:'Server error ({status})', core_confirm:'Confirm',
    core_supplier:'Supplier', core_search:'Search', core_wa_default:'Hi {{name}}, ',
    lbl_date:'Date', lbl_time:'Time',
    // Part 45 — German sweep: detail-views
    dv_supplier_one:'Supplier', dv_object_one:'Listing', dv_objects_many:'Listings',
    dv_due_today:'Due today', dv_due_today_at:'Due today at {time}', dv_due_tomorrow:'Due tomorrow',
    dv_due_tomorrow_at:'Due tomorrow at {time}', dv_due_in_days:'In {n} days', dv_due_in_days_at:'In {n} days at {time}',
    dv_overdue_one:'1 day overdue', dv_overdue_n:'{n} days overdue', dv_deal_title_ph:'For example Mehrfamilienhaus Köln, Finanzierung',
    dv_contact_help:'Enables call, email and WhatsApp.', dv_none:'None', dv_supplier_help:'Notary, appraiser or partner.',
    dv_edit_deal:'Edit deal', dv_new_deal:'New deal', dv_create_deal:'Create deal',
    dv_err_deal_title:'Enter a deal title.', dv_err_title_len:'Use at most 140 characters.', dv_err_value:'Enter a number of 0 or more.',
    dv_err_value_min:'Use 0 or more.', dv_deal_updated:'Deal updated', dv_deal_created:'Deal created',
    dv_deal_gone:'That deal no longer exists.', dv_edit_aria:'Edit {what}', dv_no_contact_deal:'No contact linked to this deal',
    dv_edit_title_aria:'Edit title: {title}', dv_created_ago:'Created {when}', dv_more_actions:'More actions',
    dv_deal_stage_aria:'Deal stage', dv_current_stage:'Current stage: {s}', dv_move_to_stage:'Move to {s}',
    dv_deal_value:'Deal value', dv_change_stage:'Change stage', dv_stage_pos:'Stage {a} of {b}',
    dv_shown_on_board:'Shown on the board', dv_change_owner:'Change owner', dv_last_activity:'Last activity',
    dv_never:'Never', dv_one_logged_activity:'1 logged activity', dv_n_logged_activities:'{n} logged activities',
    dv_tab_overview:'Overview', dv_tab_activity:'Activity', dv_deal_sections:'Deal sections',
    dv_next_tasks:'Next tasks', dv_view_all:'View all', dv_no_open_tasks:'No open tasks.',
    dv_latest_activity:'Latest activity', dv_no_activity_yet_dot:'No activity yet.', dv_no_activity_yet:'No activity yet',
    dv_log_activity:'Log activity', dv_hint_no_contact_overview:'No contact is linked to this deal. Link one from the Contact card to log calls, emails and messages.', dv_hint_link_call:'No contact is linked to this deal. Link one to log a call.',
    dv_hint_link_email:'No contact is linked to this deal. Link one to log an email.', dv_hint_link_whatsapp:'No contact is linked to this deal. Link one to log a message.', dv_open_dialer:'Open dialer',
    dv_to_whom:'To {who}', dv_open_mail:'Open mail app', dv_open_whatsapp:'Open WhatsApp',
    dv_logged_other_deal:'Logged on another deal of this contact', dv_other_deal:'Other deal', dv_by_name:'by {name}',
    dv_activity_type:'Activity type', dv_compose_text_lbl:'{type} text', dv_logged_as:'Logged as {user}.',
    dv_logged_as_on:'Logged as {user}, on {contact}.', dv_ctrl_enter:'Press Ctrl+Enter to save.', dv_tlonly_on_title:'Showing notes on this deal and untied contact notes. Click to show every note on the contact.',
    dv_tlonly_off_title:'Notes logged on this deal, plus notes on the contact not tied to any deal', dv_show_all_notes:'Show all notes', dv_this_deal_only:'This deal only',
    dv_one_entry:'1 entry', dv_n_entries:'{n} entries', dv_no_entries_type:'No entries of this type',
    dv_choose_type_or_clear:'Choose another type or clear the filter.', dv_log_to_start_deal:'Log a call, email or note to start the history of this deal.', dv_link_contact_first:'Link a contact to this deal first.',
    dv_clear_filter:'Clear filter', dv_new_task:'New task', dv_task_title_ph:'What needs to be done?',
    dv_set_due:'Set a due date', dv_due_date:'Due date', dv_time:'Time',
    dv_n_open:'{n} open', dv_n_done:'{n} done', dv_tasks_linked_deal:'Tasks linked to this deal',
    dv_no_tasks_deal:'No tasks linked to this deal', dv_no_tasks_deal_sub:'Add a task to track the next step, for example a call-back or a document request.', dv_details:'Details',
    dv_edit_all:'Edit all', dv_change_x:'Change {x}', dv_add_x:'Add {x}',
    dv_remove_x:'Remove {x}', dv_x_set_to:'{x} set to {name}', dv_x_removed:'{x} removed',
    dv_unlink_x:'Unlink {name}', dv_no_x_linked:'No {x} linked', dv_no_xs_linked:'No {x} linked',
    dv_link_object_sub:'Link a {one} to keep it with this deal.', dv_add_objects_first:'Add {many} on the {page} page first.', dv_no_contact_linked:'No contact linked',
    dv_link_contact_sub:'Link a contact to call, email or message them from this deal.', dv_add_contact:'Add contact', dv_supplier_empty_sub:'Notary, appraiser or financing partner for this deal.',
    dv_deal_summary:'Deal summary', dv_title_updated:'Title updated', dv_value_updated:'Value updated',
    dv_urgency_updated:'Urgency updated', dv_moved_pipeline:'Moved to {p}, stage reset to {s}', dv_none_stage:'none',
    dv_x_updated:'{x} updated', dv_field:'Field', dv_delete_entry_q:'Delete this entry?',
    dv_delete_entry_deal_msg:'The entry is removed from the activity history of this deal.', dv_delete_entry_msg:'The entry is removed from the activity history.', dv_entry_deleted:'Entry deleted',
    dv_delete_deal_msg:'The deal will be removed from all pipelines. Linked activities and tasks stay in the workspace.', dv_copy_suffix:'{title} (copy)', dv_deal_duplicated:'Deal duplicated',
    dv_duplicate:'Duplicate', dv_err_task_title:'Enter a task title.', dv_task_added:'Task added',
    dv_owner_updated:'Owner updated', dv_all_types:'All types', dv_x_linked:'{x} linked',
    dv_x_unlinked:'{x} unlinked', dv_contact_gone:'That contact no longer exists.', dv_email_x_aria:'Email {name}',
    dv_send_email:'Send email', dv_call_x_aria:'Call {name}', dv_logged_on_deal:'Logged on this deal',
    dv_mark_done:'Mark {title} as done', dv_mark_not_done:'Mark {title} as not done', dv_x_information:'{x} information',
    dv_click_value_hint:'Click a value to edit, Enter saves, Esc cancels', dv_ct_show_all:'Show all details', dv_ct_show_less:'Show fewer details', dv_no_activity_logged:'No activity logged yet.', dv_log_first:'Log the first interaction',
    dv_no_open_tasks_for:'No open tasks for this {noun}.', dv_activity_details:'Activity details', dv_ph_note_about:'Write a note about {name}…',
    dv_ph_discussed:'What was discussed or agreed?', dv_activity_timeline:'Activity timeline', dv_filter_activity:'Filter activity',
    dv_filter_note:'Notes', dv_filter_call:'Calls', dv_filter_email:'Emails',
    dv_filter_whatsapp:'WhatsApp messages', dv_filter_meeting:'Meetings', dv_filter_hubspot:'HubSpot', dv_no_activity_type:'No activity of this type', dv_choose_type_above:'Choose another type above.',
    dv_log_to_start_contact:'Log a note, call or email to start the timeline.', dv_one_deal:'1 deal', dv_total_value:'Total value',
    dv_deals_linked_here:'Deals linked to this {noun} will show up here.', dv_no_tasks_yet:'No tasks yet', dv_tasks_linked_here:'Tasks linked to this {noun} will show up here.',
    dv_one_deal_total:'1 deal in total', dv_n_deals_total:'{n} deals in total', dv_no_deals:'No deals',
    dv_n_more:'+ {n} more', dv_last_contact_when:'Last contact: {when}', dv_no_phone:'No phone number on file',
    dv_no_email:'No email address on file', dv_err_name:'Enter a name.', dv_err_email:'Enter a valid email address.',
    dv_err_email_not_saved:'Not saved. Enter a valid email address.', dv_copy_email:'Copy email', dv_email_copied:'Email copied',
    dv_copy_phone:'Copy phone', dv_phone_copied:'Phone number copied', dv_delete_noun:'Delete {noun}',
    dv_delete_noun_q:'Delete this {noun}?', dv_delete_contact_msg:'Their activities are deleted with them. This cannot be undone.', dv_noun_deleted:'{noun} deleted',
    dv_description:'Description', dv_optional_details:'Optional details', dv_project:'Project',
    dv_list:'List', dv_set_due_time:'Set a due date and time', dv_due_hint:'Off means no due date. On starts at today, three hours from now.',
    dv_time_hint:'A time puts it on the calendar\'s hour grid.', dv_create_task:'Create task', dv_task_created:'Task created',
    dv_task_gone:'That task no longer exists.', dv_complete_task:'Complete task', dv_task_title_aria:'Task title',
    dv_has_due:'Has a due date', dv_add_description:'Add a description', dv_task_details:'Task details',
    dv_err_title_empty:'The title cannot be empty. The previous title was restored.', dv_title_saved:'Title saved', dv_entered_as:'(entered as {time} {tz})',
    dv_due_set:'Due date set: {d}', dv_due_removed:'Due date removed', dv_status_updated:'Status updated',
    dv_priority_updated:'Priority updated', dv_assignee_updated:'Assignee updated', dv_due_updated:'Due date updated',
    dv_time_updated:'Time updated', dv_description_saved:'Description saved', dv_list_updated:'List updated',
    dv_deal_link_updated:'Deal link updated', dv_contact_updated:'Contact updated', dv_delete_task_msg:'Its subtasks are deleted with it. This cannot be undone.',
    dv_n_of_done:'{d} of {n} done', dv_delete_subtask_aria:'Delete subtask {title}', dv_no_subtasks:'No subtasks yet.',
    dv_add_subtask_ph:'Add a subtask', dv_new_subtask:'New subtask', dv_subtask_deleted:'Subtask deleted',
    // Part 45 — German sweep: guide-import-auth
    gd_welcome_title:'Welcome to your CRM!', gd_welcome_body:'This quick tour walks you through the key features. Use the arrows to move between steps, or skip anytime. You can restart it with the <strong>?</strong> button in the sidebar.', gd_sidebar_title:'Sidebar Navigation',
    gd_sidebar_body:'The sidebar is how you move around. <strong>Workspace</strong> contains your core data — Deals, Contacts, Suppliers, and Tasks. <strong>Tools</strong> has Activities, Listings, Board, and Analytics.', gd_deals_title:'Deals', gd_deals_body:'This is your pipeline. Deals move through stages as they progress. You can view them as a Kanban board or a table.',
    gd_add_deal_title:'Creating a Deal', gd_add_deal_body:'Click <strong>+ Add Deal</strong> to create a new deal. Give it a title, assign it to a pipeline and stage, set a value, and assign it to a team member.', gd_contacts_title:'Contacts',
    gd_contacts_body:'Contacts are the people and companies you work with. Each contact can be linked to deals and have activities logged against them.', gd_add_contact_title:'Creating a Contact', gd_add_contact_body:'Click <strong>+ Add Contact</strong> to add a person or company. You can add custom fields like industry, notes, or any data that matters to your workflow.',
    gd_link_contact_title:'Linking a Contact to a Deal', gd_link_contact_body:'When creating or editing a deal, use the <strong>Contact</strong> field to link a contact to it. Open any deal, click the contact search box, and pick from your contact list.', gd_listings_title:'Listings',
    gd_listings_body:'Listings (also called Objects) are extra entities — properties, products, projects, or anything you want to track alongside deals and contacts.', gd_link_listing_title:'Connecting a Listing to a Deal', gd_link_listing_body:'Inside any deal, the <strong>Listings</strong> section sits under the Contact panel. Pick a listing from the dropdown and press <strong>Add</strong> to link it; press <strong>×</strong> on a card to unlink it.',
    gd_settings_title:'Settings', gd_settings_body:'Settings is where you customise the workspace — pipelines, custom fields, team members, and more. Open it from the gear icon at the bottom of the sidebar.', gd_contact_fields_title:'Adding Contact Fields',
    gd_contact_fields_body:'Go to the <strong>Contacts</strong> tab in Settings. Under <em>Custom Fields</em>, click <strong>+ Add</strong> to create a new field — text, number, date, dropdown, and more.', gd_deal_fields_title:'Adding Deal Fields', gd_deal_fields_body:'Go to the <strong>Deals</strong> tab in Settings. Under <em>Deal Fields</em>, click <strong>+ Add</strong> to attach extra properties to every deal — like deal type, priority, or close probability.',
    gd_done_title:'You\'re all set!', gd_done_body:'That covers the essentials. Explore at your own pace — and remember, you can reopen this guide any time by clicking the <strong>?</strong> button in the sidebar. Good luck!', gd_next:'Next',
    gd_finish:'Finish', imp_admin_no_invites:'No invite codes yet. Click + Generate to create one.', imp_admin_used:'Used · {name}',
    imp_admin_available:'Available', imp_admin_confirm_delete:'Delete this invite code?', imp_no_contacts_export:'No contacts to export.',
    imp_opt_no_pipelines:'— No pipelines available —', imp_opt_select_pipeline:'— Select a pipeline —', imp_opt_default_assignee:'— Use default or unassigned —',
    imp_opt_auto_stage:'— Auto (first stage) —', imp_err_csv_rows:'CSV must have a header row and at least one data row.', imp_rows_detected_one:'{n} row detected — match each column to a CRM field.',
    imp_rows_detected_many:'{n} rows detected — match each column to a CRM field.', imp_first_name:'First Name', imp_last_name:'Last Name',
    imp_name_required:'Name *', imp_opt_skip:'— Don\'t import —', imp_group_contact_fields:'Contact fields',
    imp_group_new_field:'New field', imp_opt_create_field:'Create as custom field…', imp_ph_field_name:'Field name',
    imp_err_map_split_name:'Please map at least "First Name" or "Last Name" when splitting names.', imp_err_map_name:'Please map a column to "Name" before importing.', imp_importing:'Importing…',
    imp_done_one:'Successfully imported {n} contact.', imp_done_many:'Successfully imported {n} contacts.', imp_deals_created_one:'Created {n} deal.',
    imp_deals_created_many:'Created {n} deals.', ws_loading:'Loading…', ws_load_error:'Could not load workspaces.',
    ws_active:'Active', ws_current:'Currently open', ws_switch:'Switch',
    ws_add_title:'Add a Workspace', ws_join_or_create:'Join or create', ws_get_started:'Get started',
    intg_step_paste_url:'Paste your Webhook URL (copy from the field at the top).', intg_make_step1:'Create a new Scenario in Make.com. Add a trigger — e.g. <strong>Facebook Lead Ads → Watch leads</strong> or <strong>New lead</strong>, or any other lead source.', intg_make_step2:'Add module: <strong>HTTP → Make a request</strong>. Authentication: <strong>No authentication</strong>. Method: <code>POST</code>.',
    intg_make_step4:'Body type: <code>Raw</code> · Content-Type: <code>application/json</code>.', intg_make_step5:'Paste the JSON body below into the Body field.', intg_make_step6:'For each value shown as <code>{{1.field_name}}</code> — click that value in Make and select the matching field from your trigger module (module 1). The <code>1</code> is the module number; the part after the dot is the field name from your trigger output.',
    intg_make_step7:'Save and activate.', intg_make_note:'Each value like <code>{{1.full_name}}</code> is a <strong>Make variable</strong>. In the HTTP Body field, click where the value is and use Make\'s variable picker to select the matching output from your trigger module instead of typing it manually.', intg_make_json_label:'JSON Body — paste into Make HTTP module',
    intg_zapier_step1:'Create a new Zap. Trigger: e.g. <strong>Facebook Lead Ads → New Lead</strong>, or any lead source.', intg_zapier_step2:'Add Action: <strong>Webhooks by Zapier → POST</strong>. Authentication: <strong>No authentication</strong>.', intg_zapier_step3:'Paste your Webhook URL (copy from the field at the top). Payload Type: <code>JSON</code>.',
    intg_zapier_step4:'In the <strong>Data</strong> section, add one row per field. The key on the left is fixed (e.g. <code>full_name</code>). For the value on the right, click the field and use Zapier\'s field picker to select the matching data from your trigger step.', intg_zapier_step5:'Test and publish.', intg_zapier_note:'The keys on the left (e.g. <code>full_name</code>) must match exactly. For the values — <strong>do not type them manually</strong>. In Zapier\'s data section, click the value field and pick the corresponding output from your trigger step using the dropdown.',
    intg_zapier_json_label:'Key/value pairs to add in Zapier', intg_n8n_step1:'Add your trigger node (e.g. a lead source), then an <strong>HTTP Request</strong> node.', intg_n8n_step2:'Method: <code>POST</code>. Authentication: <strong>No authentication</strong>.',
    intg_n8n_step4:'Body Content Type: <code>JSON</code>.', intg_n8n_step5:'Paste the JSON below. Each value like <code>{{ $json.field_name }}</code> is an n8n expression — it reads the field named <code>field_name</code> from your trigger node\'s output.', intg_n8n_step6:'To find the correct field name: run your trigger once, click the output of the trigger node, and check the JSON keys shown there. Use those exact key names inside <code>{{ $json.KEY_HERE }}</code>.',
    intg_n8n_step7:'Activate the workflow.', intg_n8n_note:'Each value like <code>{{ $json.full_name }}</code> pulls data from your trigger node. Replace <code>full_name</code> with the exact key name shown in your trigger node\'s output data. You can drag fields directly from the n8n data panel into the expression editor.', intg_n8n_json_label:'JSON Body — paste into HTTP Request node',
    intg_custom_step1:'Send a <code>POST</code> request to the webhook URL (copy it from the field at the top). No authentication is needed.', intg_custom_step2:'The body can be JSON, a form post or a multipart form. Any field names work: nothing has to be called as in the example below.', intg_custom_step3:'To set it up, press <strong>Listen for a test delivery</strong> on the webhook\'s card and send one delivery from the tool. It is kept as a sample and creates no contact.',
    intg_custom_step4:'Under <strong>Field mapping</strong>, choose for each contact field the value from that delivery. The preview below it shows what would be created.', intg_custom_step5:'A successful response returns <code>{"success": true, "contact_id": 42}</code>; a test delivery returns <code>{"success": true, "test": true}</code>.', intg_custom_note:'The JSON below is only an example that fits the mapping as it stands now. A tool that sends other field names needs no change on its side: connect them in the field mapping.',
    intg_custom_json_label:'JSON Body', intg_platform_custom:'Custom / API', intg_example_value:'example value',
    // Part 45 — German sweep: index-html
    html_alt_loading:'Loading…', html_alt_logo:'CRM Logo', html_admin_title:'Platform Admin',
    html_admin_sub:'Enter your admin secret to manage platform invite codes.', html_admin_secret:'Admin Secret', html_admin_access:'Access panel',
    html_back_to_app:'Back to app', html_admin_invites:'Platform Invites', html_admin_invites_hint:'One-time codes that allow someone to create a new workspace on signup.',
    html_admin_logout:'Log out of admin', html_nav_main:'Main', html_collapse_sidebar:'Collapse sidebar',
    html_click_change_tz:'Click to change timezone', html_search:'Search', html_help:'Help',
    html_mark_all_read:'Mark all read', html_clear:'Clear', html_more_actions:'More actions',
    html_pipeline_summary:'Pipeline summary', html_chat_ph:'Message your team...', html_send:'Send',
    html_send_message:'Send message', html_month:'Month', html_week:'Week',
    html_year:'Year', html_add_event:'Add event', html_add_column:'Add column',
    html_add_column_title:'Add a new property (column) to every listing', html_task_projects:'Task projects', html_time_range:'Time range',
    html_configure_metrics:'Configure Metrics', html_drag_section:'Drag to reorder section', html_trends:'Trends',
    html_visible_cards:'Visible Metric Cards', html_visible_cards_hint:'Toggle which cards appear in the overview row.', html_deal_value_field:'Deal Value Field',
    html_deal_value_field_hint:'Which field holds the deal price? Only numeric/currency fields appear here.',
    html_currency:'Currency', html_currency_hint:'How money is shown in Analytics.', an_cur_eur:'Euro (€)', an_cur_usd:'US dollar ($)', an_cur_gbp:'British pound (£)', an_cur_chf:'Swiss franc (CHF)', html_won_stages:'Won Stages', html_lost_stages:'Lost Stages',
    html_ph_suppliers:'Suppliers', html_ph_listings:'Listings', html_invite_role_aria:'Role for the new invite code',
    html_ws_sub:'Switch between your workspaces or create a new one.', html_new_workspace:'New Workspace', html_join_ws_title:'Join a Workspace',
    html_ws_invite_code:'Workspace Invite Code', html_ph_invite_code:'Paste invite code here', html_join_ws_btn:'Join Workspace',
    html_add_ws_title:'Add a Workspace', html_join_ws_sub:'Enter an invite code from a workspace owner or admin', html_create_ws:'Create a workspace',
    html_create_ws_sub:'Start fresh with a platform invite code', html_create_ws_title:'Create New Workspace', html_ws_name:'Workspace Name',
    html_ph_ws_name:'e.g. Acme Sales', html_platform_code:'Platform Invite Code', html_ph_platform_code:'Paste platform code here',
    html_platform_code_help:'Get a code from the admin panel (yoursite.com/?admin)', html_create_ws_btn:'Create Workspace', html_confirm_delete:'Confirm Delete',
    html_confirm_delete_hint:'To confirm, type the number of contacts you want to delete:', html_ph_eg_5:'e.g., 5', html_act_time_hint:'Leave the time empty for an all-day entry. A date puts it on the calendar.',
    html_ft_text:'Text', html_ft_email:'Email', html_ft_phone:'Phone',
    html_ft_number:'Number', html_ft_date:'Date', html_ft_dropdown:'Dropdown',
    html_ph_options:'Option A\nOption B\nOption C', html_add_status:'Add Status', html_add_task_field:'Add Task Field',
    html_new_project:'New Project', html_new_list:'New List', html_new_pipeline:'New Pipeline',
    html_add_deal_field:'Add Deal Field', html_objf_hint:'Each field becomes a column in the list and a property on every item.', html_import_title:'Import Contacts from CSV',
    html_import_drop:'Drag & drop a CSV here, or', html_import_browse:'browse', html_import_hint:'First row must be column headers',
    html_import_split_name:'Combine First Name + Last Name into Contact Name', html_import_create_deals:'Create deals during import', html_import_deals_new:'For new contacts',
    html_import_deals_updated:'For updated contacts (optional)', html_opt_select_pipeline:'— Select a pipeline —', html_import_stage:'Starting Stage (optional)',
    html_opt_auto_stage:'— Auto (first stage) —', html_import_assignee:'Assignee (optional)', html_opt_default_assignee:'— Use default or unassigned —',
    html_import_col_sample:'CSV column & sample', html_import_maps_to:'Maps to CRM field', html_import_run:'Import contacts',
    html_done_btn:'Done', html_skip_tour:'Skip tour', html_next:'Next',
    html_search_ph:'Search…', html_ft_url:'URL',
    // Part 45 — German sweep: objects-contacts
    obj_listings_fallback:'Listings', obj_listing_fallback:'Listing', obj_add_item:'Add {name}',
    obj_edit_item:'Edit {name}', obj_search_ph:'Search {name}…', obj_name_label:'{name} name',
    obj_no_matches:'No matches found', obj_nothing_matches:'Nothing matches “{q}”. Try a different search term.', obj_add_first:'Add your first {name} to keep everything in one place.',
    obj_clear_search:'Clear search', obj_add_column:'Add column', obj_n_of_total_shown:'{a} of {b} shown',
    obj_one_item:'1 item', obj_n_items:'{n} items', obj_no_extra_fields:'No extra fields set up yet — the name is all that is needed.',
    obj_delete_q:'Delete this {name}?', obj_delete_msg:'Links to deals and contacts are removed with it. This cannot be undone.', obj_details:'Details',
    obj_no_details:'No details recorded yet.', obj_contacts_and:'Contacts & {name}', obj_link_btn:'Link',
    obj_unlink_aria:'Unlink {name}', obj_no_people_linked:'No contacts or {name} linked.', obj_no_stage:'No stage',
    obj_no_deals_linked:'No deals linked.', obj_all_people_linked:'Everyone is already linked.', obj_all_deals_linked:'Every deal is already linked.',
    obj_linked:'Linked', obj_unlinked:'Unlinked', obj_field_hint:'Each field becomes a column in {name} and a property on every item.',
    obj_delete_column_confirm:'Delete this column? Values stored in it will no longer show on any item.', obj_board_empty_title:'No Miro board linked yet', obj_board_step1:'Open {path}.',
    obj_board_step2:'In Miro, choose {menu} and copy the link.', obj_board_step3:'Paste it there and save — this page will show it from then on.', obj_board_login_hint:'Seeing a login page or 403? Google blocks login inside iframes. Open Miro in a new tab, log in, then click Reload.',
    obj_board_reload:'Reload', obj_board_open_miro:'Open in Miro', obj_actions_aria:'Actions',
    obj_csv_date:'Date', obj_csv_text:'Text', ct_suppliers_fallback:'Suppliers',
    ct_showing_range:'Showing {s}–{e} of {n}', ct_pagination_aria:'Pagination', ct_prev_page:'Previous page',
    ct_next_page:'Next page', ct_bulk_delete_one:'You are about to delete 1 contact. This action cannot be undone.', ct_bulk_delete_n:'You are about to delete {n} contacts. This action cannot be undone.',
    ct_bulk_confirm_number:'Please enter the correct number ({n}) to confirm deletion.', ct_bulk_delete_error:'Error deleting contacts: {error}', md_opt_select:'— Select —',
    md_opt_no_deal:'— No deal —', md_delete_contact_q:'Delete this contact?', cf_err_email_taken:'A contact with this email address already exists.', cf_err_save:'The contact was not saved. Try again.', md_delete_contact_msg:'Their activities are deleted with them. This cannot be undone.',
    stg_rename_pipeline:'Rename Pipeline', stg_new_pipeline:'New Pipeline', stg_delete_pipeline_confirm:'Delete this pipeline? Its stages go with it. A pipeline can only be deleted while no deal is in it.', stg_pipeline_has_deal:'This pipeline still has 1 deal. Move or delete it first.', stg_pipeline_has_deals:'This pipeline still has {n} deals. Move or delete them first.', stg_pipeline_not_deleted:'The pipeline could not be deleted.',
    stg_stage_name_prompt:'Stage name:', stg_delete_stage_confirm:'Delete this stage? Deals in it will become unsorted.', stg_edit_deal_field:'Edit Deal Field',
    stg_add_deal_field:'Add Deal Field', stg_delete_field_confirm:'Delete this field?', stg_delete_field_values_confirm:'Delete this field? Saved values will be lost.',
    stg_n_opts:'{n} opts', stg_kanban_saved:'Kanban fields saved.', stg_someone:'someone',
    stg_copied_code:'Copied: {code}', stg_remove_member_confirm:'Remove {name} from this workspace? Their assigned contacts will become unassigned.', stg_delete_ws_confirm1:'Are you sure you want to delete this workspace? This action cannot be undone. All data will be permanently deleted.',
    stg_delete_ws_confirm2:'This will delete all contacts, deals, tasks, and messages. Confirm deletion?', stg_edit_status:'Edit Status', stg_add_status:'Add Status',
    stg_delete_status_confirm:'Delete this status? Tasks with this status will keep it but it won\'t appear in the kanban.', stg_edit_task_field:'Edit Task Field', stg_add_task_field:'Add Task Field',
    // Cal.com (Integrations → Cal.com tab; routes/integrations.js /calcom)
    intg_tab_calcom:'Cal.com', intg_pane_calcom:'Cal.com', intg_pane_calcom_hint:'One Cal.com account for the whole workspace: its bookings land on the calendar, and a meeting can be booked from a deal or a contact.',
    cal_title:'Cal.com connection', cal_status_none:'Not connected', cal_status_connected:'Connected',
    cal_hint:'Connect the Cal.com account whose bookings this workspace should see. Everyone in the workspace sees the account and its bookings; only owners and admins can change the connection.',
    cal_readonly_hint:'Only owners and admins can connect or disconnect Cal.com.',
    cal_key_label:'API key', cal_key_hint:'In Cal.com under Settings, Developer, API keys. The key is stored encrypted and never shown again.', cal_key_ph:'cal_live_…',
    cal_btn_connect:'Connect', cal_key_required:'Paste the API key first.', cal_none:'No Cal.com account is connected yet.',
    cal_guide_title:'How to connect Cal.com', cal_guide_show:'Show guide', cal_guide_hide:'Hide guide',
    cal_guide_step1:'Log in to Cal.com with the account whose calendar the team will use. Every meeting booked from the CRM lands on this account.',
    cal_guide_step2:'There, under <strong>Settings → Developer → API keys</strong>, click <strong>New</strong>: give it a name (Upgrads CRM, say), switch on <strong>Never expires</strong>, then <strong>Create</strong>.',
    cal_guide_step3:'Copy the key right away: Cal.com shows it only this once. It starts with <code>cal_live_</code>.',
    cal_guide_step4:'Paste the key above and press <strong>Connect</strong>. It is stored encrypted and never shown again; the booking webhook registers itself in the same step.',
    cal_guide_step5:'Under <strong>Event type for bookings</strong>, pick the Cal.com event type the team books from a deal or a contact.',
    cal_guide_step6:'For Google Meet or Zoom: connect the app in Cal.com under <strong>Apps</strong> (Google Meet needs Google Calendar) and add it to the event type under <strong>Location</strong>. Then press <strong>Refresh event types</strong>; the place is offered in the booking dialog.',
    cal_guide_step7:'To check, the booking webhook under <strong>Connected account</strong> reads “registered”. If it reads “not registered”, the CRM must be reachable from the internet; then press <strong>Register webhook</strong>.',
    cal_guide_note:'One account per workspace. Disconnecting removes the key; the meetings already on the deals stay.',
    cal_account_label:'Connected account', cal_fact_account:'Account', cal_fact_username:'Username', cal_fact_timezone:'Time zone', cal_fact_connected_by:'Connected by', cal_connected_by_on:'{name}, {date}',
    cal_event_type_label:'Event type for bookings', cal_event_type_hint:'The Cal.com event type a meeting booked from a deal or a contact uses.',
    cal_existing_only:'Only note bookings on contacts the CRM already has', cal_existing_only_hint:'On: a booking from an email that matches no contact is only logged, and no contact or deal is made. Off: a booking with a new email makes a contact and a deal, as before.',
    cal_minutes:'{n} min', cal_hidden_tag:'hidden in Cal.com', cal_no_event_types:'This account has no event types yet.',
    cal_btn_refresh:'Refresh event types', cal_btn_disconnect:'Disconnect',
    cal_confirm_disconnect:'Disconnect Cal.com? Bookings already on the calendar stay; new ones stop arriving until an account is connected again.',
    cal_connected_ok:'Cal.com connected.', cal_disconnected_ok:'Cal.com disconnected.', cal_saved:'Saved.', cal_refreshed:'Event types refreshed.', cal_err_generic:'That did not work. Please try again.',
    cal_err_calendly:'Calendly is connected in this workspace. A workspace books with one service: to use Cal.com, disconnect Calendly first.',
    intg_tab_calendly:'Calendly', intg_tab_hubspot:'HubSpot', intg_pane_hubspot:'HubSpot', intg_pane_hubspot_hint:'The HubSpot accounts this workspace reads from, each under a name of its own. The CRM only reads from HubSpot; nothing is changed there.', hs_title:'HubSpot accounts', hs_hint:'Connect the HubSpot accounts whose deals this workspace should mirror, and give each a name. Everyone in the workspace sees them; only owners and admins can change them.', hs_add_title:'Add a HubSpot account', hs_name_label:'Name', hs_name_ph:'e.g. HubSpot Sales', hs_name_hint:'What deals, notes and workflows will say they came from. Left empty: the name the account has in HubSpot.', hs_max:'All {n} connections are in use. Disconnect one to add another.', hs_status_n:'{n} connected', hs_attention:'Needs attention', hs_btn_rename:'Rename', hs_btn_save_name:'Save name', hs_name_aria:'Name of this connection', hs_renamed_msg:'Renamed.', hs_renewed_msg:'The key of "{name}" was renewed.', hs_err_name:'Give the connection a name of up to 60 characters.', hs_err_name_taken:'Another connection already has this name.', hs_err_max:'No more HubSpot accounts can be connected.', hs_err_not_found:'This connection no longer exists.', hs_set_pipe_hs:'Pipeline in HubSpot', hs_set_pipe_here:'Pipeline here', hs_set_pipe_new:'New deals', hs_set_pipe_aria:'Pipeline here for {pipeline}', hs_opt_not_synced:'Not synced', hs_set_create:'Create a new deal when none is found', hs_set_create_aria:'Create a new deal when none is found, for {pipeline}', hs_set_create_hint:'Off: a HubSpot deal whose contact has no deal in that pipeline here is left alone — and linked once there is one here and the HubSpot deal changes again.', hs_set_stages_none:'Connect a pipeline above to choose its stages.', hs_crm_pipeline_gone:'a pipeline that no longer exists here', hs_sum_no_pipelines:'None connected: nothing comes over', hs_sum_pipe:'{hs} → {here}', hs_sum_pipe_nocreate:'{hs} → {here} (no new deals)', hs_pv_no_deal:'Not created', hs_pv_no_deal_v:'{n}: no deal of their contact in the connected pipeline here, and new deals are switched off there', hs_r_no_deal:'{n} not created', hs_err_no_pipelines:'Connect at least one HubSpot pipeline first ("Set up").', hs_set_whose:'Whose contacts and deals', hs_set_whose_hint:'A HubSpot deal comes over when its contact is assigned here to someone ticked, or it belongs to a deal here that is theirs. Nobody ticked: nothing comes over.', hs_member_gone:'someone who is no longer in the team', hs_set_no_team:'The team could not be read just now.', hs_sum_whose:'Contacts and deals of', hs_pv_skipped:'Left alone', hs_pv_skipped_v:'{n}: their contact is not here or not assigned to anyone ticked, or their pipeline is not connected', hs_r_skipped:'{n} left alone', hs_err_member:'Someone ticked is not in the team (any more).', hs_pipeline_gone:'a pipeline HubSpot no longer lists', hs_mirror_label:'What is mirrored', hs_btn_setup:'Set up', hs_btn_change:'Change', hs_btn_preview:'Preview', hs_btn_import:'Import now', hs_btn_sync:'Sync now', hs_set_pipelines:'Pipelines', hs_set_pipelines_hint:'Each HubSpot pipeline goes to one of the pipelines here, or is not synced. A HubSpot deal is linked to its contact\'s deal in the connected pipeline here.', hs_set_no_pipelines:'HubSpot lists no deal pipelines for this key.', hs_set_stages:'Stages', hs_set_stages_hint:'When a deal moves to a stage in HubSpot, it moves to the stage chosen here. Only the stages of the pipeline it is connected to can be chosen.', hs_set_stage_hs:'Stage in HubSpot', hs_set_stage_here:'Stage here', hs_set_stage_aria:'Stage here for {stage}', hs_opt_note_only:'Only a note (the deal does not move)', hs_set_sync:'Keep in sync', hs_set_sync_hint:'Every few minutes: HubSpot deals in the connected pipelines whose contacts are the ticked people\'s are linked to their deal here — or added, where that is switched on; a stage move in HubSpot moves the deal here, notes from HubSpot become notes here, and every other change is written as a note. Nothing here is overwritten.', hs_saved_msg:'Saved.', hs_options_stale:'HubSpot could not be asked just now; these are the lists as they were last read.', hs_sum_nobody:'Nobody yet: nothing comes over', hs_sum_n_people:'{n} people', hs_sum_stages:'Stages set', hs_sum_stages_n:'{a} of {b}', hs_sum_sync:'Sync', hs_sync_on:'on', hs_sync_off:'off', hs_running:'running now', hs_sum_last:'Last run', hs_never_run:'Not run yet', hs_sum_linked:'Deals linked', hs_r_made:'{n} deals new', hs_r_linked:'{n} linked', hs_r_moved:'{n} moved', hs_r_notes:'{n} notes', hs_r_changes:'{n} changes noted', hs_r_errors:'{n} could not be taken over', hs_r_nothing:'nothing new', hs_r_error:'failed: {error}', hs_sync_done:'Done: {what}.', hs_pv_deals_v:'{n}: {made} new, {linked} linked to a deal that is here', hs_pv_unmapped:'Stages without a stage here', hs_pv_none:'none', hs_pv_capped:'Only the first 500 deals were looked at.', hs_import_q:'Import from "{name}"?', hs_import_msg_n:'{deals} deals will be added and {linked} linked to deals that are here. No contacts are added: only contacts that are already here. Nothing that is here is changed, except a deal\'s stage when it moves in HubSpot.', hs_import_msg:'The HubSpot deals of the ticked people\'s contacts in the connected pipelines will be linked to their deal here, or added where that is switched on. No contacts are added: only contacts that are already here. Nothing that is here is changed, except a deal\'s stage when it moves in HubSpot.', hs_err_settings:'These settings could not be saved. Open them again and retry.', hs_err_stage:'A stage chosen here no longer exists in this workspace.', hs_err_pipeline:'A pipeline chosen here no longer exists.', hs_err_no_owners:'Tick at least one person of the team first ("Set up").', hs_err_busy:'A run of this connection is under way. Try again in a moment.', hs_readonly_hint:'Only owners and admins can connect or disconnect HubSpot.', hs_key_hint:'From HubSpot: Development → Keys → Service keys → Create service key, with the read scopes for deals, contacts and owners. The key is stored encrypted and never shown again.', hs_key_ph:'Paste the HubSpot service key', hs_key_required:'Paste the service key first.', hs_none:'No HubSpot account is connected yet.', hs_can_label:'What the key can read', hs_a_deals:'Deals', hs_a_contacts:'Contacts', hs_a_owners:'Owners', hs_a_pipelines:'Pipelines and stages', hs_a_notes:'Notes', hs_can_yes:'can be read', hs_can_scope:'not allowed: the key lacks the scope', hs_can_limit:'not checked: HubSpot was asked too often', hs_can_error:'could not be read', hs_missing:'HubSpot names these scopes as missing: {scopes}', hs_f_account:'Account', hs_f_portal:'Account ID', hs_f_seen:'Sees', hs_seen:'{deals} deals, {contacts} contacts', hs_f_checked:'Last checked', hs_last_error:'the last check failed: {error}', hs_btn_check:'Check again', hs_connected_msg:'HubSpot connected.', hs_checked_msg:'Checked.', hs_disconnected_msg:'HubSpot disconnected.', hs_disconnect_q:'Disconnect "{name}"?', hs_disconnect_msg:'The key is forgotten. Deals, contacts and notes that are already in the CRM stay.', hs_err_key_shape:'That does not look like a HubSpot service key.', hs_err_rejected:'HubSpot rejected the key. Check that it was copied whole and has not been rotated or deleted.', hs_err_unreachable:'HubSpot could not be reached. Try again in a moment.', hs_err_limit:'HubSpot is asked too often right now. Try again in a moment.', hs_err_reseal:'The stored key cannot be read any more. Connect HubSpot again.', intg_pane_calendly:'Calendly', intg_pane_calendly_hint:'One Calendly account for the whole workspace: its bookings land on the calendar. Booking a meeting from a deal or a contact is not possible with Calendly yet.',
    cly_title:'Calendly connection', cly_hint:'Connect the Calendly account whose bookings this workspace should see. Everyone in the workspace sees the account and its bookings; only owners and admins can change the connection.',
    cly_readonly_hint:'Only owners and admins can connect or disconnect Calendly.',
    cly_blocked:'Cal.com is connected in this workspace. A workspace books with one service: to use Calendly, disconnect Cal.com first.',
    cly_token_label:'Personal access token', cly_token_hint:'From Calendly, as the guide below describes. The token is stored encrypted and never shown again.', cly_token_ph:'Paste the Calendly token',
    cly_token_required:'Paste the token first.', cly_none:'No Calendly account is connected yet.',
    cly_guide_title:'How to connect Calendly',
    cly_guide_step1:'Log in to Calendly with the account whose calendar the team will use. Every meeting booked from the CRM will land on this account.',
    cly_guide_step2:'Open the profile menu, then <strong>Developer → Personal access tokens</strong>, and create a new token. If the menu has no Developer entry, the tokens are on the <strong>Integrations</strong> page under <strong>API and webhooks</strong>.',
    cly_guide_step3:'Give the token a name (Upgrads CRM, say) and tick these permissions: <code>users:read</code>, <code>event_types:read</code>, <code>scheduled_events:read</code>, <code>scheduled_events:write</code>, <code>webhooks:write</code>. Calendly confirms with a code sent by email.',
    cly_guide_step4:'Copy the token right away: Calendly shows it only this once.',
    cly_guide_step5:'Paste the token above and press <strong>Connect</strong>. It is stored encrypted and never shown again; the booking webhook registers itself in the same step.',
    cly_guide_step6:'Under <strong>Event type for bookings</strong>, pick the Calendly event type the team will book from a deal or a contact.',
    cly_guide_step7:'To check, the booking webhook under <strong>Connected account</strong> reads “registered”. If it reads “not registered”, the CRM must be reachable from the internet; then press <strong>Register webhook</strong>.',
    cly_guide_note:'One booking service per workspace: Calendly or Cal.com. Disconnecting removes the token; the meetings already on the deals stay.',
    cly_fact_page:'Booking page', cly_event_type_hint:'The Calendly event type a meeting booked from a deal or a contact will use.', cly_secret_tag:'secret in Calendly',
    cly_confirm_disconnect:'Disconnect Calendly? Bookings already on the calendar stay; new ones stop arriving until an account is connected again.',
    cly_webhook_hint:'Calendly reports every booking of this account to this CRM, which must be reachable from the internet for that.', cly_log_hint:'Every booking Calendly reported, and what became of it.', cly_err_webhook:'Calendly did not take the webhook: {detail}', src_calendly:'Calendly',
    cly_connected_ok:'Calendly connected.', cly_disconnected_ok:'Calendly disconnected.',
    cly_err_token_shape:'That does not look like a Calendly token. Copy the whole token, without spaces.',
    cly_err_rejected:'Calendly rejected the token. Create a new one in Calendly and paste it again.',
    cly_err_scope:'The token lacks these permissions: {scopes}. Create a new token in Calendly with them ticked.',
    cly_err_unreachable:'Calendly could not be reached. Please try again in a moment.',
    cly_err_answer:'Calendly answered with an error: {detail}',
    cly_err_event_type:'Choose one of the connected account\'s event types.',
    cly_err_reseal:'The stored token cannot be read any more. Disconnect and connect Calendly again.',
    // Booking from a deal or a contact while Calendly is the connected service (CALENDLY_CHANGES Part 4)
    cly_book_done:'Booked: {when}. Calendly sends the invitation.',
    cly_book_conflict_hint:'Calendly does not see the tasks and entries of this CRM. Book anyway, or pick another time.',
    cly_loc_outbound_call:'Phone: the host calls the customer', cly_loc_inbound_call:'Phone: the customer calls the host', cly_loc_ask_invitee:'A place the customer names', cly_loc_other:'As set in Calendly',
    cly_err_refused:'Calendly did not accept the booking: {detail}',
    cly_err_start:'That time could not be read. Pick the time again.',
    cly_err_contact:'The contact or the deal was not found. Reload the page and try again.',
    cly_err_no_phone:'For this place the contact needs a phone number.',
    cly_cancel_msg:'The booking is cancelled at Calendly and {name} is informed. The entry stays in the CRM, marked as cancelled.',
    cly_del_msg:'This meeting is booked at Calendly. Deleting the entry here does not cancel it there: the time stays taken and the customer keeps the invitation.',
    cly_resched_btn:'Reschedule at Calendly', cly_open_btn:'Open Calendly',
    cly_resched_msg:'Calendly moves a booking on its own page. The new time is chosen there; the entry here then moves by itself, and Calendly sends the customer the new invitation.',
    cly_group_msg:'Several people are booked on this meeting. Cancelling it here would cancel it for all of them, so nothing was cancelled. Calendly\'s own page cancels only this one booking.',
    cly_err_meeting:'This meeting was not found. It may have been removed.', cly_err_cancelled:'This meeting is already cancelled.',
    cly_err_past:'Calendly does not cancel a meeting that is already over.', cly_err_cancel_refused:'Calendly did not accept the cancellation: {detail}',
    cly_err_inactive:'This booking is no longer active at Calendly.', cly_err_no_link:'Calendly named no page for moving this booking.',
    cly_err_location:'This event type no longer offers that place. Choose another one.',
    intg_tab_notetaker:'Notetaker', intg_pane_notetaker:'Notetaker', intg_pane_notetaker_hint:'The bot that records a Google Meet booked through Cal.com. After the meeting it puts a note on the deal: the transcript, or a summary written by the AI set here.',
    nt_ai_title:'Summary AI', nt_ai_status_none:'Not set', nt_ai_status_set:'Set', nt_ai_status_soon:'Coming soon', nt_ai_soon:'Coming soon: Notetaker is still being tested. The summary AI can be set here once Notetaker is available.',
    nt_ai_hint:'One AI for the whole workspace writes the summaries. When a meeting is booked with the Notetaker, a box offers the summary; without an AI here, the note is the transcript. Everyone sees which AI is set; only owners and admins can change it.',
    nt_ai_readonly_hint:'Only owners and admins can change the summary AI.', nt_ai_none:'No AI is set. Meeting notes are the transcript.',
    nt_ai_current_label:'Current AI', nt_ai_fact_ai:'AI', nt_ai_fact_model:'Model', nt_ai_model_default:'The Notetaker\'s default', nt_ai_fact_key:'API key', nt_ai_fact_saved_by:'Saved by', nt_ai_saved_by_on:'{name}, {date}',
    nt_ai_form_label:'Set the AI', nt_ai_form_hint:'Only one AI writes the summaries; saving another replaces it. The key is checked with the AI first, stored encrypted and never shown again. To change the model, enter the key again.',
    nt_ai_provider_label:'AI', nt_ai_key_label:'API key', nt_ai_key_ph:'Paste the API key', nt_ai_model_label:'Model (optional)', nt_ai_model_ph:'Empty: the Notetaker\'s default',
    nt_ai_model_hint:'The model name as the AI spells it. Left empty, the Notetaker uses its own default for that AI.',
    nt_ai_btn_save:'Check and save', nt_ai_checking:'Checking the key', nt_ai_btn_remove:'Remove',
    nt_ai_confirm_remove:'Remove the summary AI? Its key is deleted. Meetings recorded from now on get the transcript as their note.',
    nt_ai_saved_ok:'{ai} saved. The key works.', nt_ai_removed_ok:'Summary AI removed.', nt_ai_pick_required:'Choose an AI first.', nt_ai_key_required:'Paste the API key first.',
    nt_ai_err_key:'{ai} did not accept this key.', nt_ai_err_model:'{ai} has no model "{model}" for this key.', nt_ai_err_unreachable:'{ai} could not be reached. Please try again.',
    nt_ai_err_refused:'{ai} is not answering the check right now. Please try again later.', nt_ai_err_key_shape:'That does not look like an API key.', nt_ai_err_model_shape:'That does not look like a model name.',
    nt_ai_err_generic:'That did not work. Please try again.', nt_ai_detail:'Details: {detail}',
    intg_tab_fonio:'fonio', intg_pane_fonio:'fonio', intg_pane_fonio_hint:'fonio\'s AI phone assistant calls the contact of every new deal, a set number of minutes after the deal is created, inside the calling hours.',
    fonio_title:'Connection', fonio_status_none:'Not connected', fonio_status_active:'Active', fonio_status_paused:'Paused',
    // the tab in parts, its one-line status and the folded explanations (FONIO_CHANGES Part 41)
    fonio_parts_aria:'Parts of the fonio settings', fonio_part_who:'Who and when', fonio_part_after:'After the call', fonio_part_setup:'Setup in fonio',
    fonio_more:'More', fonio_more_how:'How to set this up', fonio_more_slots:'Free times and today\'s date in the prompt',
    fonio_line_none:'Not connected yet. The API key and the fonio number are entered under "Connection".', fonio_line_active:'Connected with {number}. Active: new deals are called {minutes} min after they are created.',
    fonio_line_paused:'Connected with {number}. Paused: no calls go out.', fonio_line_hours:'Calling hours {from} to {to}.',
    fonio_hint:'One fonio account for the whole workspace. Everyone sees the settings and the calls; only owners and admins can change them.',
    fonio_readonly_hint:'Only owners and admins can change the fonio settings.',
    fonio_conn_label:'Account', fonio_conn_hint:'The API key from fonio and the fonio number the calls come from. In fonio, the assistant assigned to this number for outbound calls makes the call. fonio has to have verified the company (KYC) before it calls out.',
    fonio_key_label:'API key', fonio_key_ph:'Paste the fonio API key', fonio_key_ph_keep:'Saved (…{hint}). Paste a new key to replace it',
    fonio_from_label:'fonio number', fonio_from_ph:'+4930123456', fonio_from_hint:'With + and the country code.',
    fonio_paused_hint:'Paused: no calls go out until "Active" is on. The two switches under "Who and when" apply once it is.',
    fonio_when_label:'When fonio calls', fonio_active:'Active: call the contact of new deals', fonio_on_manual:'New deals created by hand', fonio_on_webhook:'New deals from the lead webhook',
    fonio_delay_label:'Call after (minutes)', fonio_delay_hint:'0 calls within half a minute.',
    fonio_numbers_label:'Numbers', fonio_numbers_hint:'fonio dials numbers with + and the country code. A contact\'s number that starts with 0 gets the country code below.',
    fonio_cc_label:'Country code for numbers starting with 0', fonio_cc_ph:'+49',
    fonio_prefixes_label:'Only call numbers starting with', fonio_prefixes_ph:'+49, 0171, 0160', fonio_prefixes_hint:'Separated by commas. Empty: every number.',
    fonio_hours_label:'Calling hours', fonio_hours_hint:'A call that falls due outside these hours waits for the next opening.', fonio_hours_on:'Only call within these hours',
    fonio_days_label:'Days', fonio_day_1:'Mon', fonio_day_2:'Tue', fonio_day_3:'Wed', fonio_day_4:'Thu', fonio_day_5:'Fri', fonio_day_6:'Sat', fonio_day_7:'Sun',
    fonio_hours_from:'From', fonio_hours_to:'To', fonio_hours_tz:'In the time zone {tz}.', fonio_hours_tz_own:'In your own time zone.',
    fonio_meet_label:'Meetings agreed in the call', fonio_meet_hint:'The assistant can agree a meeting in the call; where it is booked is decided here.',
    fonio_book_meetings:'Book the agreed meeting in the CRM', fonio_book_meetings_hint:'On: the CRM books the agreed time at the connected Cal.com or Calendly. Off: fonio books it itself, because Cal.com or Calendly is connected there — the note on the call only says what was agreed.',
    fonio_follow_label:'If nobody answers', fonio_follow_on:'Call again when nobody answers',
    fonio_follow_hint:'A call can be tried again when it reaches nobody. The delay counts from the call itself, and the retry waits for the calling hours like any call. It is a normal call under "Calls", where it can be cancelled.',
    fonio_follow_no_answer:'Not answered: call again after (minutes)', fonio_follow_voicemail:'Mailbox: call again after (minutes)',
    fonio_follow_busy:'Busy: call again after (minutes)', fonio_follow_attempts:'Follow-up calls per contact',
    fonio_follow_attempts_hint:'0 books none. The delays are read from the call\'s outcome, which the assistant writes as call_outcome (see "Call results", in the part "Setup in fonio").',
    fonio_outcome_label:'How the call ended',
    fonio_outcome_hint:'For a call that is tried again, the CRM has to know how it ended. In fonio, add a variable of your own called call_outcome (Add Variable) with the description: How the call ended: answered, no_answer, voicemail or busy. Have the assistant say it at the end of the prompt, keep its value in the Body as call_outcome. Without it, only a call fonio reports nothing about for an hour is tried again.',
    fonio_outcome_answered:'answered', fonio_outcome_no_answer:'not answered', fonio_outcome_voicemail:'mailbox', fonio_outcome_busy:'busy',
    fonio_trigger_follow_up:'Follow-up call', fonio_trigger_follow_up_n:'Follow-up call {n}',
    fonio_trigger_callback:'Callback at the time asked for', fonio_trigger_manual:'Started by a person', fonio_trigger_journey:'Workflow step',
    // A callback at the time the contact named in the call (FONIO_CHANGES Parts 35 and 36)
    fonio_callback_label:'When the contact asks for a callback',
    fonio_callback_hint:'"No time now, call me this afternoon": the next call goes out at the time named in the call instead of after the delays above. It is a normal call under "Calls", where it can be cancelled.',
    fonio_callback_on:'Call back at the time asked for in the call',
    fonio_rules_label:'The deal after the call', fonio_rules_hint:'What came out of a call can move the deal to another stage and set its urgency. The assistant reports it as lead_status (see "What came out of the conversation" under "Call results", in the part "Setup in fonio"); "Not reached" is decided by the CRM itself, after the last try. Each pipeline has its own table.', fonio_rules_pipeline:'Pipeline', fonio_rules_col_event:'What came out of the call', fonio_rules_col_stage:'Move the deal to', fonio_rules_col_urgency:'Urgency', fonio_rules_keep:'Leave as it is', fonio_rules_note:'A deal is moved only while it is still in the stage it had when the call went out: one that somebody moved by hand since is left alone. The call\'s note says what was done.', fonio_rules_none:'No pipelines yet.', fonio_rules_no_stages:'This pipeline has no stages yet.', fonio_ev_interested:'Interested', fonio_ev_meeting_booked:'Meeting agreed', fonio_ev_callback:'Callback asked for', fonio_ev_not_interested:'Not interested', fonio_ev_wrong_person:'Wrong person or number', fonio_ev_not_reached:'Not reached after the last try', fonio_ev_not_reached_hint:'Decided by the CRM: the call was not answered and no further try is planned.', fonio_err_stage_rules:'The table under "The deal after the call" could not be saved: a pipeline or stage in it no longer exists. Reload the page and set it again.', fonio_ls_label:'What came out of the conversation', fonio_ls_hint:'For the deal to move after a call ("The deal after the call" under "After the call"), the assistant has to report what came out of it. In fonio, add a variable of your own (Add Variable) called lead_status with the description below. The Body above carries it already. Then put the sentence into the assistant\'s prompt.', fonio_ls_desc:'The result of the conversation, as exactly one of these words: interested, meeting_booked, callback, not_interested, wrong_person. If nobody was reached or the result is unclear, leave empty.', fonio_ls_prompt_label:'Sentence for the prompt', fonio_ls_prompt:'At the end of the conversation, set lead_status to exactly one word: interested (wants to go on, no meeting agreed yet), meeting_booked (a meeting was agreed), callback (asked to be called again later), not_interested (declined) or wrong_person (wrong number or not the right contact).',
    fonio_who_label:'Who gets the call', fonio_who_hint:'As long as nothing is limited here, every new deal is called. The calls can be limited to some pipelines and to some lead webhooks; a lead is called only when both its webhook and its pipeline are allowed.', fonio_who_pipelines:'Pipelines', fonio_who_webhooks:'Lead webhooks', fonio_who_all:'All', fonio_who_only:'Only these', fonio_who_all_pipelines:'New deals in every pipeline are called, also in pipelines added later.', fonio_who_all_webhooks:'Leads from every lead webhook are called, also from webhooks added later.', fonio_who_only_hint:'What is added later is not called until it is switched on here.', fonio_who_into:'Pipeline: {pipeline}', fonio_who_pipeline_off:'Not called: the pipeline "{pipeline}" is switched off above.', fonio_who_no_deal:'Creates no deal, so nobody is called.', fonio_who_none_pipelines:'No pipelines yet.', fonio_who_none_webhooks:'No lead webhooks yet.', fonio_err_only_pipelines:'Switch on at least one pipeline, or choose "All".', fonio_err_only_webhooks:'Switch on at least one lead webhook, or choose "All".',
    fonio_callback_rules:'That time counts outside the calling hours too, but nobody is called between 22:00 and 07:00. Without an exact time: morning 10:00, midday 12:00, afternoon 15:00, evening 18:00. At most 3 callbacks in a row per contact. The assistant has to report the time: see "A callback asked for in the call" under "Call results", in the part "Setup in fonio".',
    fonio_cb_label:'A callback asked for in the call',
    fonio_cb_hint:'For a callback at the time the person names, the assistant has to report that time. In fonio, add two variables of your own (Add Variable) called callback_date and callback_time, each with its description below. The Body above carries both already. Then put the sentence into the assistant\'s prompt.',
    fonio_cb_date_desc:'Fill in only when the person has no time now and asks to be called back: the day as "today", "tomorrow", a weekday or a date (YYYY-MM-DD). Otherwise leave empty.',
    fonio_cb_time_desc:'Fill in only when a callback was asked for: the time in 24-hour format, for example 15:00. Without an exact time: "morning", "midday", "afternoon" or "evening". For "in two hours" write exactly that. Otherwise leave empty.',
    fonio_cb_prompt_label:'Sentence for the prompt',
    fonio_cb_prompt:'If the person has no time right now, ask when a callback suits (day and time), confirm the time briefly and end the call politely. Do not agree a meeting in that case.',
    fonio_fact_number:'fonio number', fonio_fact_key:'API key', fonio_fact_saved_by:'Saved by', fonio_saved_by_on:'{name}, {date}',
    fonio_btn_save:'Save', fonio_checking:'Checking the key', fonio_btn_remove:'Remove',
    fonio_confirm_remove:'Remove the fonio connection? Its key is deleted and calls still waiting are cancelled. The call history stays.',
    fonio_saved_ok:'Saved.', fonio_saved_key_ok:'Saved. fonio accepted the key.', fonio_removed_ok:'fonio removed.',
    fonio_err_key_required:'Paste the fonio API key first.', fonio_err_key_shape:'That does not look like a fonio API key.',
    fonio_err_from_number:'Enter the fonio number with + and the country code, e.g. +4930123456.', fonio_err_delay:'Enter the minutes as a whole number from 0 to 10080.',
    fonio_err_country_code:'The country code looks like +49.', fonio_err_prefixes:'Number starts are digits, with or without + in front; up to 20.',
    fonio_err_hours_days:'Pick at least one day.', fonio_err_hours:'Enter the calling hours as from and to, the start before the end.', fonio_err_follow_up:'The follow-up delays are whole minutes from 0 to 10080, and the follow-up calls a whole number from 0 to 3.', fonio_err_variables:'A variable is not right: names are letters, digits and _, each one once, each connected to a CRM value.',
    fonio_err_key:'fonio did not accept this key.', fonio_err_refused:'fonio is not answering the check right now. Please try again later.',
    fonio_err_unreachable:'fonio could not be reached. Please try again.', fonio_err_generic:'That did not work. Please try again.', fonio_detail:'fonio says: {detail}',
    fonio_result_title:'Call results', fonio_result_hint:'After a call, fonio can send its summary and transcript to this CRM, which writes them as a note on the deal. This is set up once in fonio.',
    fonio_result_link_label:'Result link', fonio_result_link_hint:'In fonio, add an HTTP Request to the assistant that makes the calls: Run "After the conversation", method POST, this link as the URL. Keep the link secret: whoever has it can write notes into this workspace.',
    fonio_result_body_label:'Body for the HTTP Request', fonio_result_body_name:'Body', fonio_result_body_hint:'Paste this as the Body. Replace the three values in angle brackets with fonio\'s variables from "Add Variable"; keep the names on the left as they are. caller_name is your own variable in fonio; as its description, write: "The caller\'s first and last name as said in the call. Empty when no name was said." meeting_booked, meeting_date, meeting_time and meeting_email are your own variables too, for a meeting the assistant agrees in the call. Descriptions: meeting_booked: "yes if a meeting was agreed in the call, otherwise no." meeting_date: "The agreed day as YYYY-MM-DD. Empty when none." meeting_time: "The agreed time as HH:MM, 24-hour clock. Empty when none." meeting_email: "The email address confirmed or corrected in the call. Empty when none." With Cal.com or Calendly connected, the CRM books that meeting for the contact. call_outcome is your own variable for a call that is tried again: "How the call ended: answered, no_answer, voicemail or busy." callback_date and callback_time are your own variables for a callback the person asks for; their descriptions are below, under "A callback asked for in the call". lead_status is your own variable for what came out of the conversation, which moves the deal; its description is below, under "What came out of the conversation".',
    fonio_result_last_none:'Nothing has arrived from fonio yet.', fonio_result_last:'Last delivery {date}: {outcome}.', fonio_delivery_fields:'Fields: {fields}',
    fonio_delivery_noted:'note written', fonio_delivery_already:'already noted', fonio_delivery_no_match:'nothing in it to keep', fonio_delivery_gone:'the deal and contact no longer exist', fonio_delivery_logged:'kept in the call log, no contact with this number', fonio_delivery_bad_json:'the Body was not valid JSON', fonio_delivery_other:'received',
    fonio_vars_title:'Variables for the assistant', fonio_vars_hint:'The assistant in fonio only knows a contact\'s details where its prompt names them as {{variable}}. Here you decide which CRM value is sent under which name with every call.', fonio_vars_slots_hint:'While Cal.com or Calendly is connected, every call the CRM starts also carries {{freie_termine}} (the next free times of the chosen event type, for example "Do 20.11.2026: 09:00, 09:30; Fr 21.11.2026: 14:00"), {{freie_termine_json}} (the same as a list) and {{heute}} (today\'s weekday and date). Name them in the prompt so the assistant only offers times that can be booked. A prompt that calls them something else works too: connect its name below to “Free times” or “Today\'s date”.', fonio_vars_prompt_label:'Start from your prompt', fonio_vars_prompt_hint:'Paste the assistant\'s prompt from fonio. Every placeholder in braces becomes a row below. The prompt is not saved in the CRM.', fonio_vars_prompt_ph:'Paste the prompt here', fonio_vars_find:'Find placeholders', fonio_vars_found:'{n} placeholders found.', fonio_vars_found_none:'No placeholders in braces found.', fonio_vars_list_label:'Variables', fonio_vars_list_hint:'The name is what the prompt uses in double braces. Rows set to "Not from the CRM" are not sent and stay in the prompt as they are.', fonio_vars_none:'No variables yet.', fonio_vars_add:'Add variable', fonio_vars_out_label:'Your prompt for fonio', fonio_vars_out_hint:'The same prompt with the connected placeholders written as variables. Save below, then paste this into the assistant in fonio.', fonio_vars_out_name:'Prompt', fonio_vars_save:'Save variables', fonio_vars_saved:'Variables saved. They are sent with every call from now on.', fonio_var_name_label:'Variable name', fonio_var_name_ph:'e.g. vorname', fonio_var_source_label:'CRM value', fonio_var_remove:'Remove', fonio_var_src_none:'Not from the CRM', fonio_var_missing:'Field no longer exists', fonio_var_group_contact:'Contact', fonio_var_group_deal:'Deal', fonio_var_group_contact_fields:'Custom contact fields', fonio_var_group_deal_fields:'Custom deal fields', fonio_var_group_calendar:'Calendar (Cal.com or Calendly)', fonio_var_src_free_times:'Free times, as text', fonio_var_src_free_times_json:'Free times, as a list (JSON)', fonio_var_src_today:'Today\'s date', fonio_var_src_name:'Full name', fonio_var_src_first_name:'First name', fonio_var_src_last_name:'Last name', fonio_var_src_email:'E-mail', fonio_var_src_phone:'Phone', fonio_var_src_company:'Company', fonio_var_src_rechtsform:'Legal form', fonio_var_src_ust_id:'VAT ID', fonio_var_src_handelsregisternummer:'Commercial register number', fonio_var_src_webseite:'Website', fonio_var_src_quelle:'Source', fonio_var_src_strasse:'Street', fonio_var_src_plz:'Postcode', fonio_var_src_ort:'City', fonio_var_src_contact_owner:'Contact owner', fonio_var_src_request_date:'Request date', fonio_var_src_deal_title:'Deal title', fonio_var_src_deal_value:'Deal value', fonio_var_src_deal_pipeline:'Pipeline', fonio_var_src_deal_stage:'Stage', fonio_var_src_deal_owner:'Deal owner',
    fonio_calls_title:'Calls', fonio_calls_refresh:'Refresh', fonio_calls_hint:'The last 50 calls, newest first. A waiting call can be cancelled until it is made.', fonio_calls_none:'No calls yet.',
    fonio_call_status_scheduled:'Waiting', fonio_call_status_sending:'Calling', fonio_call_status_sent:'Called', fonio_call_status_failed:'Failed', fonio_call_status_skipped:'Skipped', fonio_call_status_cancelled:'Cancelled',
    fonio_trigger_deal_manual:'Deal by hand', fonio_trigger_deal_webhook:'Deal from the webhook', fonio_call_due:'Due {date}',
    fonio_reason_no_contact:'The deal has no contact', fonio_reason_no_phone:'The contact has no phone number', fonio_reason_bad_number:'The number has no country code and no leading 0',
    fonio_reason_number_not_allowed:'The number does not start with one of the number starts', fonio_reason_already_scheduled:'A call to this contact is already waiting',
    fonio_reason_no_hours:'No calling day is set', fonio_reason_inactive:'fonio was switched off', fonio_reason_disconnected:'fonio was removed',
    fonio_reason_by_user:'Cancelled by hand', fonio_reason_by_name:'Cancelled by {name}', fonio_reason_interrupted:'Interrupted while asking fonio; not repeated, the call may have started',
    fonio_reason_fonio:'fonio did not start the call', fonio_reason_key:'The saved key cannot be opened; save it again', fonio_reason_error:'Something went wrong; not repeated',
    fonio_reason_late_result:'The person answered after all; the follow-up call was cancelled',
    fonio_call_cancel:'Cancel call', fonio_call_cancelled_ok:'Call cancelled.', fonio_call_not_waiting:'This call is no longer waiting.',
    cal_fact_webhook:'Booking webhook', cal_webhook_on:'registered', cal_webhook_off:'not registered', cal_btn_register:'Register webhook', cal_registered_ok:'Webhook registered.',
    cal_webhook_hint:'Cal.com reports every booking it hosts to this CRM, which must be reachable from the internet for that.',
    cal_log_title:'Recent bookings', cal_log_hint:'Every booking Cal.com reported, and what became of it.', cal_log_none:'No booking has arrived yet.',
    cal_log_BOOKING_CREATED:'Booked', cal_log_BOOKING_RESCHEDULED:'Rescheduled', cal_log_BOOKING_CANCELLED:'Cancelled', cal_log_new_contact:'new contact', cal_log_new_deal:'new deal', cal_log_BOOKED_FROM_CRM:'Booked from the CRM',
    cal_book_btn:'Book meeting', cal_book_title:'Book a meeting with {name}', cal_book_type:'Event type', cal_book_zone:'Times in {zone}. Host: {host}.', cal_book_month_prev:'Previous month', cal_book_month_next:'Next month',
    cal_book_loading:'Loading free times', cal_book_none_month:'Nothing is free this month.',
    cal_book_note:'Note for the invitation (optional)', cal_book_note_ph:'For example: please bring the documents', cal_book_submit:'Book', cal_book_booking:'Booking', cal_book_pick_first:'Pick a time first.',
    cal_book_done:'Booked: {when}. Cal.com sends the invitation.', cal_book_no_email:'The contact needs an email address for the invitation.', cal_book_open_contact:'Edit contact',
    cal_book_date:'Date', cal_book_time:'Time', cal_book_time_ph:'Pick a time', cal_book_one_time:'1 free time', cal_book_n_times:'{n} free times',
    cal_book_slot:'{from} to {to} ({ampm})', cal_book_where:'Where', cal_book_invite_to:'The invitation goes to {email}.', cal_book_with:'with {name}',
    cal_book_record:'Record with Notetaker', cal_book_record_help:'The Notetaker bot joins the Google Meet at the start, records and transcribes it, and writes notes. It announces itself in the chat.', cal_book_record_short:'with Notetaker',
    note_show_all:'Show the whole note',
    cal_book_summary:'Write a summary with {ai}', cal_book_summary_help:'Without it, the note on the deal is the transcript.', cal_book_summary_short:'summary by {ai}',
    cal_rec_scheduled:'Notetaker is booked for the start of the meeting.', cal_rec_queued:'Notetaker is joining the meeting now.', cal_rec_updated:'Notetaker has the new time.', cal_rec_duplicate:'A Notetaker is already booked for this meeting.', cal_rec_waiting:'Notetaker joins as soon as Cal.com sends the Meet link.', cal_rec_failed:'Notetaker was not booked: {error}',
    cal_rec_soon:'Coming soon: Notetaker is still being tested.', cal_rec_checking:'Checking whether Notetaker is ready…', cal_rec_down_unreachable:'Notetaker is not reachable right now, so this meeting cannot be recorded.', cal_rec_down_token:'Notetaker refused the CRM\'s access token. An admin can check NOTETAKER_CRM_TOKEN.', cal_rec_down_error:'Notetaker reported a problem, so this meeting cannot be recorded.', cal_rec_recheck:'Check again',
    cal_resched_btn:'Reschedule', cal_resched_title:'Move the meeting with {name}', cal_resched_current:'Currently', cal_resched_submit:'Move', cal_resched_busy:'Moving', cal_resched_reason:'Reason (optional, {name} sees it)', cal_resched_reason_ph:'For example: something came up', cal_resched_done:'Moved to {when}. Cal.com informs {name}.',
    cal_cancel_btn:'Cancel meeting', cal_cancel_q:'Cancel this meeting?', cal_cancel_msg:'The booking is cancelled in Cal.com and {name} is informed. The entry stays in the CRM, marked as cancelled.', cal_cancel_reason:'Reason (optional, the customer sees it)', cal_cancel_busy:'Cancelling', cal_cancel_done:'Meeting cancelled.',
    cal_del_q:'Delete this meeting entry?', cal_del_msg:'This meeting is booked in Cal.com. Deleting the entry here does not cancel it there: the slot stays taken and the customer keeps the invitation.', cal_del_only:'Delete here only',
    cal_log_CANCELLED_FROM_CRM:'Cancelled from the CRM', cal_log_RESCHEDULED_FROM_CRM:'Moved from the CRM', cal_loc_address:'In person: {address}', cal_loc_address_plain:'In person', cal_loc_link:'Link from the host', cal_loc_phone:'Phone call', cal_book_checking:'Checking the calendar', cal_book_conflict:'Conflict: {time} {title} ({who}) is already on the calendar.', cal_book_conflict_hint:'Cal.com does not see the tasks and entries of this CRM. Book anyway, or pick another time.', cal_book_anyway:'Book anyway',
    cal_join:'Join {app}', cal_join_link:'Open the meeting link',
  },
  de: {
    nav_deals:'Deals', nav_contacts:'Kontakte', nav_activities:'Aktivitäten', nav_settings:'Einstellungen', nav_board:'Board',
    // Hülle (Seitenleiste, obere Leiste, Menüs, Befehlspalette)
    sb_workspace:'Arbeitsbereich', sb_tools:'Werkzeuge', nav_tasks:'Aufgaben', nav_chat:'Team-Chat', nav_calendar:'Kalender', nav_analytics:'Analysen', nav_integrations:'Integrationen', nav_workspaces:'Arbeitsbereiche',
    topbar_search:'Zu einer Seite springen…', topbar_new:'Neu', new_deal:'Deal', new_contact:'Kontakt', new_task:'Aufgabe',
    kbd_shortcuts:'Tastenkürzel', start_tour:'Produkttour starten', btn_close:'Schließen',
    sc_search:'Suchen und zu einer Seite springen', sc_close:'Dialog oder Menü schließen', sc_move:'In Menüs und Suche bewegen', palette_none:'Keine Seite passt', palette_group_pages:'Gehe zu',
    // Die Pause: das versteckte Spiel mit fallenden Blöcken (js/break-game.js fragt diese Wörter ab; die Landingpage hat dieselben)
    brk_title:'Kurze Pause', brk_close:'Schließen', brk_field:'Spielfeld', brk_hold:'Gehalten', brk_next:'Als Nächstes',
    brk_score:'Punkte', brk_lines:'Reihen', brk_level:'Stufe', brk_record:'Rekord',
    brk_pause:'Pausieren', brk_resume:'Weiter', brk_board:'Bestenliste', brk_back:'Zurück zum Spiel', brk_again:'Nochmal',
    brk_over:'Vorbei. {n} Punkte.', brk_place:'Platz {n} auf der Bestenliste!', brk_name_label:'Name für die Bestenliste', brk_name_default:'Gast', brk_save:'Eintragen',
    brk_board_empty:'Noch keine Einträge. Platz eins ist frei.', brk_scope_browser:'Gespeichert in diesem Browser.', brk_scope_team:'Die Bestenliste des ganzen Teams.',
    brk_help:'Pfeiltasten bewegen und drehen, Leertaste lässt fallen, C hält, P pausiert.',
    brk_pad:'Steuerung', brk_key_left:'Links', brk_key_right:'Rechts', brk_key_rotate:'Drehen', brk_key_down:'Runter', brk_key_drop:'Fallen lassen', brk_key_hold:'Halten',
    kbd_to_move:'bewegen', kbd_to_open:'öffnen', kbd_to_close:'schließen',
    set_miro:'Miro-Board', hint_miro:'Embed-URL aus Miro → Teilen → Einbetten einfügen.',
    add_deal:'Deal hinzufügen', lbl_deal_title:'Titel', lbl_deal_value:'Wert',
    // Deals-Seite (Board, Liste, Übersicht, Werkzeugleiste, Menüs)
    deals_in_pipeline:'{n} Deals in {p}', deals_all_pipelines:'{n} Deals in allen Pipelines', search_deals:'Deals durchsuchen',
    kpi_pipeline_value:'Pipeline-Wert', kpi_deals:'Deals', kpi_avg_deal:'Durchschnittlicher Deal', kpi_urgent:'Dringend', kpi_urgent_foot:'Hoch oder sehr dringend', kpi_deals_foot:'in dieser Ansicht', kpi_avg_foot:'der Deals mit Wert', strip_label:'Pipeline-Wert nach Phase',
    chip_owner:'Zuständig', chip_urgency:'Dringlichkeit', chip_stage:'Phase', filter_all:'Alle', or_higher:'oder höher', clear_filters:'Filter zurücksetzen', btn_columns:'Spalten', show_summary:'Übersicht anzeigen', hide_summary:'Übersicht ausblenden',
    view_board:'Board', view_list:'Liste', no_deals_match:'Keine Deals passen zu deinen Filtern', try_removing_filter:'Entferne einen Filter.', n_selected:'{n} ausgewählt', clear_selection:'Auswahl aufheben', bulk_set_unassigned:'{n} auf „Nicht zugewiesen“ gesetzt',
    move_to_stage:'In Phase verschieben', set_urgency:'Dringlichkeit setzen', open_deal:'Deal öffnen', delete_deal:'Deal löschen', delete_deal_q:'Diesen Deal löschen?', delete_deals_q:'{n} Deals löschen?', delete_deal_msg:'Der Deal und sein Aktivitätsverlauf werden entfernt. Das lässt sich nicht rückgängig machen.',
    deal_deleted:'Deal gelöscht', deals_deleted:'{n} Deals gelöscht', moved_to:'Verschoben nach {s}', deals_moved_to:'{n} Deals verschoben nach {s}', undo:'Rückgängig', import_csv:'Aus CSV importieren', export_csv:'Als CSV exportieren', manage_pipelines:'Pipelines verwalten', exported_n:'{n} Deals exportiert',
    no_contact:'Kein Kontakt', not_set:'Nicht gesetzt', created_lbl:'Erstellt', updated_lbl:'Aktualisiert', of_deals:'{a} von {b} Deals', total_lbl:'Gesamt', col_urgency:'Dringlichkeit', col_owner:'Zuständig', col_title:'Deal', col_pipeline:'Pipeline', no_pipeline_selected:'Wähle eine Pipeline für das Board oder wechsle zur Liste, um alle Deals zu sehen.',
    n_deals:'{n} Deals', no_deals_yet:'Noch keine Deals', opt_all_pipelines:'Alle Pipelines', urg_0:'Keine Dringlichkeit', urg_1:'Niedrig', urg_2:'Mittel', urg_3:'Hoch', urg_4:'Sehr dringend',
    // Aktivitäten-Seite (Werkzeugleiste, Feed, Export)
    search_activities:'Aktivitäten durchsuchen', chip_type:'Typ', chip_person:'Person', chip_deal:'Deal', activities_logged:'{n} erfasst, {m} in den letzten 7 Tagen', no_activities_match:'Keine Aktivitäten passen zu deinen Filtern',
    delete_activity:'Aktivität löschen', activity_deleted:'Aktivität gelöscht', export_activities_csv:'{n} Aktivitäten exportiert',
    // Aktivitäten-Seite, vollständige Portierung (Erfassen-Karte, Zeitraum-Chip, Tagesgruppen, Seitenleiste, Menü)
    chip_period:'Zeitraum', period_all:'Gesamt', period_today:'Heute', period_7d:'Letzte 7 Tage', period_30d:'Letzte 30 Tage',
    act_verb_note:'Notiz hinzufügen', act_verb_call:'Anruf erfassen', act_verb_email:'E-Mail erfassen', act_verb_whatsapp:'Nachricht erfassen', act_verb_meeting:'Termin erfassen',
    act_ph_note:'Notiz schreiben', act_ph_call:'Was wurde im Gespräch besprochen?', act_ph_email:'E-Mail zusammenfassen oder die Kernpunkte einfügen', act_ph_whatsapp:'Nachrichtentext oder Zusammenfassung des Chats', act_ph_meeting:'Was wurde im Termin besprochen?',
    act_err_text:'Füge eine kurze Beschreibung hinzu, bevor du speicherst.', act_err_link:'Verknüpfe einen Deal oder einen Kontakt, damit der Eintrag später auffindbar ist.', act_err_save:'Der Eintrag konnte nicht gespeichert werden. Bitte erneut versuchen.', act_logged:'{type} erfasst',
    act_compose_aria:'Neue Aktivität erfassen', opt_no_deal:'Kein Deal', opt_no_contact:'Kein Kontakt', one_activity:'1 Aktivität', n_activities:'{n} Aktivitäten',
    rail_aria:'Aufschlüsselung', rail_by_type:'Nach Typ', rail_by_person:'Nach Person', rail_top_deals:'Aktivste Deals', rail_no_deals:'Keine Deal-Aktivität in dieser Ansicht',
    no_activities_sub:'Erfasse einen Anruf, eine E-Mail oder eine Notiz, um den Feed zu starten.', no_activities_match_sub:'Versuche einen anderen Suchbegriff oder setze die Filter zurück.',
    delete_activity_q:'Diese Aktivität löschen?', delete_activity_msg:'Der Eintrag wird aus dem Feed und aus dem Verlauf des verknüpften Deals entfernt.', open_contact:'Kontakt öffnen', open_supplier:'{name} öffnen',
    today:'Heute', yesterday:'Gestern', ago_now:'Gerade eben', ago_h:'vor {n} Std.', ago_d:'vor {n} Tagen',
    // Aufgaben-Seite, Portierung des Referenz-Screens (Ansichten in der Seitenleiste, Übersicht, Chips, gruppierte Tabelle, Sammelaktionen, Board)
    tk_views:'Ansichten', tk_all:'Alle Aufgaben', tk_mine:'Meine Aufgaben', tk_projects:'Projekte', tk_new_project:'Neues Projekt', tk_edit_project:'Projekt bearbeiten', tk_add_list:'Liste hinzufügen', tk_new_list:'Neue Liste', tk_no_projects:'Noch keine Projekte.', tk_one_open:'1 offene Aufgabe', tk_open_n:'{n} offene Aufgaben', tk_overdue_n:'{n} überfällig',
    tk_collapse:'Einklappen', tk_expand:'Ausklappen', tk_actions_for:'Aktionen für {name}', tk_rename_project:'Projekt umbenennen', tk_delete_project:'Projekt löschen', tk_rename_list:'Liste umbenennen', tk_delete_list:'Liste löschen',
    tk_view:'Ansicht', tk_list:'Liste', tk_board:'Board', tk_add_task:'Aufgabe hinzufügen', tk_summary:'Aufgabenübersicht',
    tk_kpi_open:'Offene Aufgaben', tk_kpi_inprog:'{n} in Arbeit', tk_kpi_overdue:'Überfällig', tk_kpi_needs:'Braucht Aufmerksamkeit', tk_kpi_none_overdue:'Nichts überfällig', tk_kpi_week:'Fällig in 7 Tagen', tk_kpi_incl_today:'Einschließlich heute', tk_kpi_done:'Erledigt', tk_kpi_done_foot:'{p} % von {n}',
    tk_search:'Aufgaben durchsuchen', chip_assignee:'Zuständig', chip_priority:'Priorität', chip_status:'Status', chip_due:'Fällig', tk_not_done:'Nicht erledigt', tk_done:'Erledigt', tk_due_overdue:'Überfällig', tk_due_today:'Heute', tk_due_week:'Nächste 7 Tage', tk_due_none:'Ohne Fälligkeit',
    tk_sort:'Sortierung', tk_sort_due:'Fälligkeit', tk_sort_priority:'Priorität', tk_sort_title:'Titel', tk_sort_owner:'Zuständig',
    tk_col_task:'Aufgabe', tk_col_subtasks:'Teilaufgaben', tk_col_priority:'Priorität', tk_col_due:'Fällig', tk_col_assignee:'Zuständig', tk_select_all:'Alle sichtbaren Aufgaben auswählen', tk_select:'{name} auswählen', tk_complete:'Erledigen', tk_reopen:'Wieder öffnen', tk_subs_done:'{d} von {n} Teilaufgaben erledigt',
    tk_open_deal:'Deal öffnen', tk_open_contact:'Kontakt öffnen', tk_no_deal:'Kein Deal', tk_not_set:'Nicht gesetzt', tk_no_project:'Kein Projekt', tk_add_placeholder:'Aufgabe hinzufügen', tk_add_to:'Aufgabe hinzufügen zu {name}', tk_press_enter:'Enter drücken zum Hinzufügen',
    tk_n_of_total:'{n} von {total}', one_task:'1 Aufgabe', n_tasks:'{n} Aufgaben', one_list:'1 Liste', n_lists:'{n} Listen', tk_foot_open:'{open} offen, {late} überfällig', tk_no_match:'Keine Aufgaben passen zu deinen Filtern', tk_no_match_sub:'Entferne einen Filter oder ändere die Suche.',
    tk_bulk_aria:'Sammelaktionen', tk_bulk_status:'Status setzen', tk_bulk_priority:'Priorität setzen', tk_bulk_assign:'Zuweisen', tk_bulk_due:'Fälligkeit setzen', tk_clear_sel:'Auswahl aufheben', tk_due_tomorrow:'Morgen', tk_due_in7:'In 7 Tagen', tk_due_clear:'Fälligkeit entfernen',
    tk_moved_to:'{n} verschoben nach {s}', tk_prio_set:'Priorität von {n} auf {p} gesetzt', tk_assigned_to:'{n} zugewiesen an {m}', tk_due_cleared:'Fälligkeit entfernt bei {n}', tk_due_set:'Fälligkeit von {n} gesetzt auf {d}',
    tk_open_task:'Aufgabe öffnen', tk_mark_complete:'Als erledigt markieren', tk_reopen_task:'Aufgabe wieder öffnen', tk_move_to:'Status wechseln', tk_priority:'Priorität', tk_delete_task:'Aufgabe löschen', tk_delete_task_q:'Diese Aufgabe löschen?', tk_delete_tasks_q:'{n} Aufgaben löschen?', tk_delete_msg:'Die Aufgaben und ihre Teilaufgaben werden entfernt. Das lässt sich nicht rückgängig machen.',
    tk_deleted:'Aufgabe gelöscht', tk_deleted_n:'{n} Aufgaben gelöscht', tk_completed:'Aufgabe erledigt', tk_reopened:'Aufgabe wieder geöffnet', tk_moved:'Verschoben nach {s}', tk_prio_single:'Priorität auf {p} gesetzt', tk_added_to:'Aufgabe hinzugefügt zu {g}', tk_open:'Öffnen', tk_err_add:'Die Aufgabe konnte nicht hinzugefügt werden.',
    tk_col_nothing_overdue:'Nichts überfällig', tk_col_overdue:'{n} überfällig', tk_col_none:'Keine Aufgaben', tk_drop_here:'Aufgabe hier ablegen',
    tk_delete_project_q:'Dieses Projekt löschen?', tk_delete_project_msg:'„{name}“ mit {lists} und {tasks} wird entfernt.', tk_delete_list_q:'Diese Liste löschen?', tk_delete_list_msg:'„{name}“ und ihre {tasks} werden entfernt.', tk_project_deleted:'Projekt „{name}“ gelöscht', tk_list_deleted:'Liste „{name}“ gelöscht',
    tk_project_created:'Projekt „{name}“ erstellt', tk_project_updated:'Projekt aktualisiert', tk_list_created:'Liste „{name}“ erstellt', tk_list_renamed:'Liste umbenannt',
    prio_urgent:'Dringend', prio_high:'Hoch', prio_medium:'Mittel', prio_low:'Niedrig',
    tab_deals:'Deals', set_pipelines:'Pipelines', hint_pipelines:'Jede Pipeline hat eigene Phasen. Deals gehören zu einer Pipeline.',
    set_deal_fields:'Deal-Felder', hint_deal_fields:'Zusätzliche Eigenschaften für jeden Deal.',
    no_pipelines:'Noch keine Pipelines. Erstelle eine unter Einstellungen → Deals.',
    no_deals:'Keine Deals in dieser Phase.',
    dark_mode:'Dunkelmodus', light_mode:'Hellmodus', logout:'Abmelden',
    page_pipeline:'Pipeline', page_contacts:'Kontakte', page_activities:'Aktivitäten', page_settings:'Einstellungen',
    add_contact:'+ Kontakt hinzufügen', log_activity:'+ Aktivität erfassen',
    col_name:'Name', col_company:'Unternehmen', col_email:'E-Mail', col_phone:'Telefon', col_stage:'Phase', col_assignee:'Zuständig', col_created_at:'Hinzugefügt am',
    search_ph:'Name, Unternehmen, E-Mail oder Telefon suchen', chip_last:'Letzter Kontakt', last_today:'Heute', last_week:'Letzte 7 Tage', last_month:'Letzte 30 Tage', last_older:'Älter als 30 Tage', last_never:'Nie kontaktiert',
    add_filter:'Filter', remove_filter:'Filter entfernen', btn_select:'Auswählen',
    filter_contains_ph:'Tippen zum Filtern…', click_to_edit:'Zum Bearbeiten klicken', edit_entry:'Eintrag bearbeiten', delete_entry:'Eintrag löschen', entry_updated:'Eintrag aktualisiert', ctrl_enter_saves_esc_cancels:'Strg+Enter speichert · Esc bricht ab', ntpl_insert:'Vorlage einfügen', ntpl_none:'Noch keine Vorlagen', ntpl_add:'Vorlage hinzufügen', ntpl_manage:'Vorlagen verwalten', ntpl_title_manage:'Notizvorlagen', ntpl_title_add:'Vorlage hinzufügen', ntpl_title_edit:'Vorlage bearbeiten', ntpl_name:'Name', ntpl_name_ph:'z. B. Erstgespräch', ntpl_text:'Text', ntpl_text_ph:'Die Fragen oder Überschriften, mit denen die Notiz beginnen soll', ntpl_text_hint:'Dieser Text wird in die Notiz eingefügt, wenn die Vorlage gewählt wird. Dort lässt er sich vor dem Speichern der Notiz noch ändern.', ntpl_empty_hint:'Eine Vorlage ist ein Text, der einmal geschrieben und mit einem Klick in eine Notiz eingefügt wird, zum Beispiel die Fragen für ein Erstgespräch.', ntpl_saved:'Vorlage gespeichert', ntpl_deleted:'Vorlage gelöscht', ntpl_delete_q:'Diese Vorlage löschen?', ntpl_delete_msg:'„{name}“ wird aus der Liste entfernt. Bereits damit geschriebene Notizen bleiben unverändert.', ntpl_edit_aria:'Vorlage {name} bearbeiten', ntpl_delete_aria:'Vorlage {name} löschen', ntpl_err_name:'Der Vorlage einen Namen mit bis zu 80 Zeichen geben.', ntpl_err_content:'Den Text der Vorlage schreiben (bis zu 20.000 Zeichen).', ntpl_err_name_taken:'Eine Vorlage mit diesem Namen gibt es schon.', ntpl_err_limit:'Es gibt bereits 50 Vorlagen. Zuerst eine löschen.', ntpl_err_gone:'Diese Vorlage gibt es nicht mehr.', ntpl_err_generic:'Die Vorlage konnte nicht gespeichert werden.', ntpl_kind:'Art der Vorlage', ntpl_kind_q:'Fragebogen', ntpl_questions:'Fragen', ntpl_q_ph:'Frage {n}', ntpl_q_add:'Frage hinzufügen', ntpl_q_remove:'Frage {n} entfernen', ntpl_q_up:'Frage {n} nach oben', ntpl_q_down:'Frage {n} nach unten', ntpl_q_hint:'Eine Frage pro Zeile; Enter fügt die nächste hinzu. Höchstens 40 Fragen. Wird die Vorlage für eine Notiz gewählt, erscheint jede Frage mit einem Feld für die Antwort.', ntpl_q_one:'Fragebogen, 1 Frage', ntpl_q_many:'Fragebogen, {n} Fragen', ntpl_err_questions:'Mindestens eine Frage hinzufügen (bis zu 40, jede bis zu 300 Zeichen).', ntpl_a_hint:'Antworten eintragen. Eine Frage ohne Antwort kommt nicht in die Notiz.', ntpl_a_ph:'Antwort', ntpl_a_insert:'In Notiz einfügen', ntpl_a_err_none:'Mindestens eine Frage beantworten.', ntpl_a_err_gone:'Die Notiz, aus der dieses Fenster geöffnet wurde, ist nicht mehr offen. Antworten vor dem Schließen dieses Fensters kopieren.', note_saving:'Speichert…', note_saved:'Gespeichert', note_not_saved:'Nicht gespeichert', note_empty:'Leer, nicht gespeichert', note_unsaved_title:'Ungespeicherte Änderungen', note_unsaved_msg:'Es gibt ungespeicherte Änderungen. Wirklich schließen?', note_unsaved_leave:'Ohne Speichern schließen', note_unsaved_stay:'Weiter bearbeiten', no_contacts_match:'Keine {noun} passen zu deinen Filtern', no_contacts_yet:'Noch keine {noun}', n_items:'{n} {noun}', n_of_items:'{a} von {b} {noun}',
    no_activities:'Noch keine Aktivitäten.', no_fields:'Noch keine benutzerdefinierten Felder.',
    drop_here:'Kontakte hierher ziehen', unassigned:'Nicht zugewiesen',
    act_note:'Notiz', act_call:'Anruf', act_email:'E-Mail', act_whatsapp:'WhatsApp', act_meeting:'Termin', act_hubspot:'HubSpot', act_hubspot_account:'HubSpot-Konto', act_cancelled:'Abgesagt', src_calcom:'Cal.com',
    app_update_ready:'Eine neue Version der App ist da.', app_update_reload:'Neu laden',
    logged_by:'von',
    tab_general:'Allgemein', tab_pipeline:'Pipeline', tab_contacts:'Kontakte', tab_team:'Team',
    set_stages:'Pipeline-Phasen', set_fields:'Benutzerdefinierte Felder', set_kanban:'Kanban-Kartenfelder',
    set_invites:'Einladungscodes', set_members:'Mitglieder', set_language:'Sprache', set_workspace:'Name des Arbeitsbereichs',
    set_contact_cols:'Tabellenspalten', hint_contact_cols:'Zum Neuanordnen ziehen. Name steht immer an erster Stelle.',
    set_wa_template:'WhatsApp-Nachrichtenvorlage',
    hint_wa_template:'Wird beim Klicken auf den WhatsApp-Button des Kontakts vorausgefüllt.',
    wa_vars:'Verfügbare Variablen:',
    hint_stages:'Zum Neuanordnen ziehen. Kontakte werden bei Phasenlöschung nicht zugewiesen.',
    hint_fields:'Zusätzliche Eigenschaften für jeden Kontakt.',
    hint_kanban:'Felder auswählen, die auf Pipeline-Karten erscheinen. Name wird immer angezeigt.',
    hint_invites:'Einmalcodes, damit Personen diesem Arbeitsbereich beitreten können.',
    set_visibility:'Wer sieht was', hint_visibility:'Inhaber und Admins sehen immer alle Deals und Kontakte.', own_only_toggle:'Mitglieder sehen nur die ihnen zugewiesenen Deals und Kontakte',
    own_only_note:'Ein Deal ohne zugewiesene Person wird dem Mitglied gezeigt, dem der Kontakt zugewiesen ist. Ein Lead ganz ohne Zuweisung ist nur für Inhaber und Admins sichtbar, bis er zugewiesen wird.',
    own_only_not_saved:'Die Einstellung konnte nicht gespeichert werden.',
    imp_skipped_one:'{n} Zeile wurde ausgelassen: Die E-Mail-Adresse gehört zu einem Kontakt, der jemand anderem zugewiesen ist.', imp_skipped_many:'{n} Zeilen wurden ausgelassen: Die E-Mail-Adressen gehören zu Kontakten, die jemand anderem zugewiesen sind.',
    hint_language:'Die Sprache von Menüs, Beschriftungen und Hinweisen.',
    hint_workspace:'Wird in der Seitenleiste und allen Eingeladenen angezeigt.',
    add_btn:'Hinzufügen', generate_btn:'Generieren', save_btn:'Speichern',
    add_contact_title:'Kontakt hinzufügen', edit_contact_title:'Kontakt bearbeiten',
    log_activity_title:'Aktivität erfassen',
    add_field_title:'Feld hinzufügen', edit_field_title:'Feld bearbeiten',
    lbl_name:'Name', lbl_company:'Unternehmen', lbl_email:'E-Mail', lbl_phone:'Telefon',
    lbl_stage:'Phase', lbl_assignee:'Zuständig', lbl_type:'Typ', lbl_contact:'Kontakt', lbl_deal:'Deal',
    lbl_content:'Inhalt', lbl_color:'Farbe', lbl_field_label:'Bezeichnung', lbl_key:'Schlüssel',
    lbl_options:'Optionen (eine pro Zeile)',
    btn_cancel:'Abbrechen', btn_save:'Speichern', btn_delete:'Löschen', btn_view:'Ansehen', btn_log:'Erfassen', btn_edit:'Bearbeiten',
    detail_stage:'Phase', detail_activities:'Aktivitäten',
    detail_log_ph:'Notiz, Anruf oder E-Mail hinzufügen…', detail_unassigned:'Nicht zugewiesen',
    opt_none:'— Keine —', opt_no_deal_stage:'— Keine Phase —', opt_unassigned:'— Nicht zugewiesen —',
    lang_en:'Englisch', lang_de:'Deutsch',
    role_owner:'Inhaber', role_admin:'Admin', role_member:'Mitglied', lbl_invite_role:'Rolle',
    btn_copy:'Kopieren', btn_regenerate:'Neu erzeugen', btn_refresh:'Aktualisieren', btn_save_changes:'Änderungen speichern', copied:'Kopiert!',
    engine_title:'Upgrads Engine', engine_active:'Aktiv',
    engine_hint:'Wechselt ein Deal in eine der Auslöser-Phasen, wird ein signiertes vertrag.unterschrieben-Ereignis an die Engine-URL gesendet.',
    engine_readonly_hint:'Nur Inhaber und Admins können diese Einstellungen ändern.',
    engine_url_label:'Engine-URL', engine_url_hint:'Wohin das Ereignis gesendet wird. Muss mit http:// oder https:// beginnen und auf einen öffentlichen Host zeigen.',
    engine_url_ph:'https://engine.example.com/webhooks/crm',
    engine_stages_label:'Auslöser-Phasen',
    engine_stages_hint:'Wechselt ein Deal in eine dieser Phasen, wird das Ereignis gesendet. Vorbelegt mit den Gewonnen-Phasen aus der Analyse.',
    engine_no_stages:'Noch keine Pipeline-Phasen.',
    engine_secret_label:'Webhook-Secret',
    engine_secret_hint:'Gib dieses Secret dem Engine-Team. Jede Anfrage wird damit signiert (X-Upgrads-Signature).',
    engine_btn_test:'Testereignis senden',
    engine_deliveries_title:'Gesendete Ereignisse', engine_deliveries_hint:'Versuche und die letzte Antwort der Engine für jedes Ereignis.',
    engine_no_deliveries:'Noch keine Ereignisse gesendet.',
    engine_saved:'Gespeichert', engine_test_ok:'Testereignis zugestellt.', engine_test_failed:'Testereignis fehlgeschlagen:',
    engine_confirm_regen_secret:'Das aktuelle Secret wird ungültig. Die Engine muss mit dem neuen Secret aktualisiert werden. Fortfahren?',
    engine_status_pending:'Ausstehend', engine_status_success:'Zugestellt', engine_status_failed:'Fehlgeschlagen',
    engine_attempt_one:'Versuch', engine_attempts:'Versuche', engine_view_payload:'Payload anzeigen',
    engine_btn_retry:'Erneut senden', engine_retry_ok:'Zugestellt.', engine_retry_failed:'Weiterhin fehlgeschlagen: {error}', engine_next_attempt:'Nächster Versuch {when}',
    // Dokumente-Reiter in der Kontaktansicht (Verträge / Aufnahmen für die Upgrads Engine) — detail-views.js
    dv_tab_documents:'Dokumente', dv_doc_upload:'Dokument hochladen', dv_doc_uploading:'Wird hochgeladen…', dv_doc_download:'Herunterladen',
    dv_doc_type_aria:'Dokumenttyp', dv_doc_type_vertrag:'Vertrag', dv_doc_type_aufnahme:'Aufnahme', dv_doc_type_sonstiges:'Sonstiges',
    dv_no_docs:'Noch keine Dokumente', dv_docs_hint:'Verträge und Gesprächsaufnahmen für die Upgrads Engine liegen hier. Die Engine holt sie über ihre API ab.',
    dv_one_doc:'1 Dokument', n_docs:'{n} Dokumente', dv_doc_uploaded:'Dokument hochgeladen', dv_doc_too_large:'Datei zu groß (max. 10 MB)',
    dv_doc_delete_q:'Dokument löschen?', dv_doc_delete_msg:'Die Datei wird aus dem Speicher entfernt. Das kann nicht rückgängig gemacht werden.', dv_doc_deleted:'Dokument gelöscht',
    // API-Schlüssel-Karte (Zugangsdaten der Engine für /api/kunden)
    engine_keys_title:'API-Schlüssel', engine_keys_hint:'Die Engine liest und schreibt Kundendaten über /api/kunden mit einem dieser Schlüssel (Authorization: Bearer). Ein Schlüssel wird nur einmal angezeigt, direkt nach dem Erstellen.',
    engine_keys_new_label:'Neuer Schlüssel', engine_keys_new_hint:'Benenne ihn nach dem System, das ihn verwendet, z. B. „Engine Produktion“.', engine_keys_name_ph:'Engine Produktion',
    engine_keys_create:'Schlüssel erstellen', engine_keys_name_required:'Gib dem Schlüssel zuerst einen Namen.',
    engine_keys_reveal_label:'Dein neuer Schlüssel', engine_keys_reveal_hint:'Jetzt kopieren und dem Engine-Team geben. Er wird nicht noch einmal angezeigt.', engine_keys_hide:'Fertig',
    engine_keys_list_label:'Ausgestellte Schlüssel', engine_keys_none:'Noch keine Schlüssel.', engine_keys_col_name:'Name', engine_keys_col_key:'Schlüssel', engine_keys_col_created:'Erstellt', engine_keys_col_last_used:'Zuletzt verwendet', engine_keys_never:'nie',
    engine_keys_revoke:'Widerrufen', engine_keys_revoked:'Widerrufen', engine_keys_confirm_revoke:'Schlüssel „{name}“ widerrufen? Die Engine kann damit sofort nicht mehr arbeiten.', engine_keys_revoked_toast:'Schlüssel widerrufen.',
    engine_keys_openapi:'API-Beschreibung (OpenAPI 3.1) für das Engine-Team herunterladen',
    // Onboarding-Monitor (Upgrads Engine) — public/js/onboarding.js
    // Seite fonio-Anrufe (public/js/fonio-log.js, FONIO_CHANGES Part 17)
    nav_calls:'fonio-Anrufe', fcl_sub:'{inbound} eingehend, {outbound} ausgehend',
    fcl_filter_aria:'Anrufe filtern', fcl_filter_all:'Alle', fcl_filter_planned:'Anstehend', fcl_planned:'Geplant', fcl_planned_waiting:'wartet auf seine Zeit', fcl_planned_callback:'Rückruf zur im Gespräch gewünschten Zeit', fcl_filter_inbound:'Eingehend', fcl_filter_outbound:'Ausgehend', fcl_filter_unknown:'Nicht in Kontakten',
    fcl_col_when:'Wann', fcl_col_direction:'Richtung', fcl_col_number:'Nummer', fcl_col_contact:'Kontakt', fcl_col_deal:'Deal', fcl_col_result:'Zusammenfassung', fcl_col_actions:'Aktion',
    fcl_dir_inbound:'Eingehend', fcl_dir_outbound:'Ausgehend', fcl_by_crm:'Vom CRM gestartet', fcl_hidden_number:'Unterdrückte Nummer', fcl_unknown:'Nicht in Kontakten',
    fcl_btn_add:'Kontakt anlegen', fcl_btn_connect:'Mit Kontakt verbinden', fcl_duration:'Dauer {d}', fcl_open_fonio:'In fonio öffnen',
    fcl_no_result:'Noch kein Ergebnis von fonio', fcl_noted:'Als Notiz geschrieben', fcl_result_no_note:'Ergebnis erhalten, keine Notiz', fcl_no_summary:'Keine Zusammenfassung',
    fcl_empty:'Noch keine Anrufe', fcl_empty_filter:'Kein Anruf passt zu diesem Filter', fcl_empty_hint:'Ein Anruf erscheint hier, sobald er geplant ist, und bleibt, wenn fonio ihn geführt hat.',
    fcl_connected:'Der Anruf steht jetzt mit seiner Notiz beim Kontakt.', fcl_already:'Dieser Anruf hat bereits einen Kontakt.', fcl_connect_failed:'Der Anruf konnte nicht mit dem Kontakt verbunden werden.',
    fcl_pick_title:'Mit Kontakt verbinden', fcl_pick_hint:'Die Notiz zum Anruf wird beim gewählten Kontakt geschrieben.', fcl_pick_ph:'Name, Firma, Telefon suchen',
    fcl_tech_title:'Technische Details', fcl_tech_hint:'Für Entwickler: was das CRM zu diesem Anruf aufbewahrt. Der API-Schlüssel ist nie enthalten.',
    fcl_tech_request:'An fonio gesendet (outbound_call)', fcl_tech_response:'Antwort von fonio', fcl_tech_result:'Body, den fonio nach dem Anruf gesendet hat', fcl_tech_record:'Der Datensatz des Anrufs im CRM',
    fcl_tech_none:'Nichts aufbewahrt. Anrufe von vor dieser Ansicht haben keinen Eintrag, und ein Ergebnis ist vielleicht noch nicht angekommen.', fcl_tech_failed:'Die technischen Details konnten nicht geladen werden.',
    fcl_pick_none:'Kein Kontakt passt.', fcl_pick_more:'Die ersten {n} werden gezeigt. Tippen grenzt weiter ein.',
    // „Diesen Kontakt anrufen" in den drei Punkten einer Zeile (FONIO_CHANGES Part 42)
    fcl_more:'Weitere Aktionen', fcl_call:'Diesen Kontakt anrufen', fcl_call_q:'Mit fonio anrufen?', fcl_call_btn:'Jetzt anrufen', fcl_call_ok:'fonio ruft {name} jetzt an.',
    fcl_call_msg:'fonio ruft {name} unter {number} innerhalb einer Minute an.',
    fcl_call_msg_outside:'fonio ruft {name} unter {number} innerhalb einer Minute an. Das liegt außerhalb der für fonio eingestellten Anrufzeiten; der Anruf geht trotzdem raus.',
    fcl_planned_manual:'gestartet von {name}', fcl_planned_manual_none:'von Hand gestartet',
    fcl_call_err_not_connected:'fonio ist nicht verbunden.', fcl_call_err_inactive:'fonio ist in den Einstellungen ausgeschaltet.', fcl_call_err_no_contact:'Diesen Kontakt gibt es nicht mehr.',
    fcl_call_err_no_phone:'Der Kontakt hat keine Telefonnummer.', fcl_call_err_bad_number:'Die Telefonnummer des Kontakts lässt sich so, wie sie geschrieben ist, nicht wählen.',
    fcl_call_err_number_not_allowed:'Die Nummer des Kontakts liegt außerhalb der Nummern, die fonio anrufen darf (fonio-Einstellungen).',
    fcl_call_err_already_scheduled:'Ein Anruf an diesen Kontakt wartet bereits.', fcl_call_err_just_called:'fonio hat diesen Kontakt gerade eben angerufen.',
    // Seite Customer Journey: Workflows (public/js/journey.js, CUSTOMER_JOURNEY_CHANGES Part 3)
    nav_journey:'Workflows', jr_sub:'Workflows legen fest, was mit einem Lead passiert, Schritt für Schritt. Ein Workflow läuft, solange er eingeschaltet ist.',
    jr_flow_aria:'Workflow', jr_group_own:'Eigene Workflows', jp_choose:'Workflow wählen', jp_button_aria:'Workflow wählen – angezeigt: {name}', jp_search:'Workflows durchsuchen', jp_none:'Kein Workflow passt zur Suche', jp_no_start:'Noch kein Start', jp_steps_none:'noch keine Schritte', jp_steps_one:'1 Schritt', jp_steps_many:'{n} Schritte',
    jr_new:'Neuer Workflow', jr_rename:'Umbenennen', jr_delete_flow:'Workflow löschen', jr_name_title:'Workflow umbenennen', jr_f_name:'Name', jr_f_name_ph:'z. B. Neuer Lead von der Website',
    jr_flow_saved:'Workflow gespeichert', jr_flow_deleted:'Workflow gelöscht', jr_flow_delete_q:'Diesen Workflow löschen?', jr_flow_delete_msg:'„{name}“ und alle seine Schritte werden gelöscht.',
    jr_empty_title:'Noch kein Workflow', jr_empty_hint:'Ein Workflow beginnt mit dem Auslöser, etwa einem neuen Lead, und geht mit Anrufen, E-Mails und Aufgaben weiter, je ein Schritt.', jr_empty_member:'Inhaber und Admins können einen anlegen.',
    jr_kind_start:'Start', jr_kind_call:'Anruf (fonio)', jr_kind_email:'E-Mail', jr_kind_whatsapp:'WhatsApp', jr_kind_sms:'SMS', jr_kind_task:'Aufgabe', jr_kind_move:'Deal verschieben', jr_kind_wait:'Warten',
    jr_add:'Schritt hinzufügen', jr_out_aria:'Schritt hinzufügen, oder auf einen anderen Schritt ziehen, um eine Linie zu zeichnen', jr_line_remove:'Diese Linie entfernen',
    jr_board_hint:'Einen Schritt ziehen, um ihn zu verschieben. Das + unter einem Schritt auf einen anderen Schritt ziehen, um beide zu verbinden.',
    jr_on:'Läuft', jr_off:'Aus', jr_switch_aria:'Der Workflow läuft', jr_switched_on:'Der Workflow läuft jetzt. Deals, die ab jetzt ankommen, werden aufgenommen.', jr_switched_off:'Der Workflow ist aus. Bis zum Wiedereinschalten passiert nichts mehr.',
    jr_start_locked:'Zum Ändern des Starts den Workflow ausschalten.',
    jr_activity:'Verlauf', jr_activity_title:'Verlauf: {name}', jr_act_counts:'{waiting} warten, {done} fertig, {stopped} beendet', jr_act_waiting:'Warten auf den nächsten Schritt', jr_act_none_waiting:'Kein Deal wartet.',
    jr_act_due:'fällig {when}',
    jr_d_no_sender:'keine E-Mail-Adresse verbunden', jr_d_no_email:'der Kontakt hat keine E-Mail-Adresse', jr_d_opted_out:'der Kontakt möchte keine E-Mails mehr', jr_d_fonio_off:'fonio ist nicht verbunden oder ausgeschaltet',
    jr_d_gone:'Google nimmt die E-Mail-Verbindung nicht mehr an', jr_d_unreachable:'Google war nicht erreichbar', jr_d_stage_gone:'die Phase gibt es nicht mehr', jr_d_already_there:'der Deal war schon dort',
    jr_d_interrupted:'durch einen Neustart unterbrochen', jr_d_error:'ein Fehler', jr_d_scheduled:'Anruf geplant', jr_d_assigned:'Aufgabe angelegt', jr_d_unassigned:'Aufgabe angelegt, niemand zugewiesen',
    jr_include:'In einen Workflow aufnehmen', jr_include_hint:'Der Deal beginnt beim ersten Schritt des Workflows, unabhängig von dessen Start.', jr_include_none:'Kein Workflow ist eingeschaltet.', jr_included:'„{deal}“ ist jetzt in „{name}“.',
    jr_footer:'Abmeldezeile am Ende der E-Mail anfügen', jr_footer_need:'Jede E-Mail muss eine Möglichkeit zum Abmelden bieten. Die Zeile lässt sich abschalten, sobald der Text selbst {name} enthält.', jr_footer_own:'Der Text enthält einen eigenen Abmeldelink ({name}), die Zeile lässt sich daher abschalten.',
    jr_preview:'Vorschau', jr_preview_hint:'Mit Beispielwerten. Mailprogramme entfernen Skripte und ignorieren einen Teil des modernen CSS, daher sind Inline-Styles die sichere Wahl.',
    jr_test:'Test-E-Mail an mich senden', jr_test_sending:'Wird gesendet …', jr_test_ok:'Test-E-Mail an {to} gesendet.', jr_test_saved_hint:'Der Test sendet den gespeicherten Schritt. Für eine Änderung zuerst speichern.',
    jr_wait_now:'Sofort', jr_wait_min:'nach {n} Min.', jr_wait_hour:'nach 1 Stunde', jr_wait_hours:'nach {n} Stunden', jr_wait_day:'nach 1 Tag', jr_wait_days:'nach {n} Tagen',
    jr_stage_gone:'eine Phase, die es nicht mehr gibt', jr_stage_of:'{stage} ({pipeline})',
    jr_move_to:'Deal verschieben nach {stage}', jr_kind_assign:'Deal zuweisen', jr_assign_to:'Deal zuweisen an {who}', jr_assign_contact:'Deal an die für den Kontakt zuständige Person geben', jr_f_who:'Wer den Deal bekommt', jr_opt_who_contact:'Wer für den Kontakt zuständig ist', jr_who_hint:'Ist der Kontakt niemandem zugewiesen, wird auch der Deal niemandem zugewiesen.', jr_person_gone:'eine Person, die nicht mehr im Team ist', jr_err_who:'Wählen, wer den Deal bekommt.', jr_d_member_gone:'die Person ist nicht mehr im Team', jr_d_same_assignee:'der Deal war schon so zugewiesen', jr_d_deal_unassigned:'der Deal ist jetzt niemandem zugewiesen', jr_warn_fonio:'fonio ist nicht verbunden', jr_warn_mail:'Keine E-Mail-Adresse verbunden',
    jr_title_add:'Neuer Schritt', jr_title_edit:'Schritt bearbeiten', jr_title_view:'Schritt',
    jr_f_wait:'Passiert nach', jr_f_wait_hint:'Gezählt ab dem Schritt davor. 0 heißt sofort.', jr_unit_aria:'Einheit', jr_unit_min:'Minuten', jr_unit_hours:'Stunden', jr_unit_days:'Tagen',
    jr_f_title:'Titel', jr_f_subject:'Betreff', jr_f_text:'Text oder Anweisung', jr_f_text_email:'Text der E-Mail (reiner Text oder HTML)', jr_f_text_call:'Notiz für das Team', jr_f_stage:'Phase',
    jr_hint_call:'fonio führt den Anruf mit dem Assistenten und den Einstellungen unter Integrationen, fonio.', jr_call_default:'fonio ruft den Lead an',
    jr_opt_choose:'— wählen —',
    jr_dur_min:'{n} Min.', jr_dur_hour:'1 Stunde', jr_dur_hours:'{n} Stunden', jr_dur_day:'1 Tag', jr_dur_days:'{n} Tage',
    jr_pause_for:'{time} warten', jr_pause_until:'Warten bis {at}', jr_pause_for_until:'{time} warten, dann bis {at}', jr_pause_days:'Nur an: {days}',
    jr_f_wait_long:'Wie lange nichts passiert', jr_f_wait_long_hint:'Ab dem Schritt davor gezählt. Was nach diesem Schritt kommt, beginnt, wenn die Wartezeit vorbei ist.',
    jr_f_wait_then:'Danach', jr_opt_wait_now:'Sofort weiter', jr_opt_wait_until:'Bis zu einer Uhrzeit warten', jr_f_wait_at:'Bis wie viel Uhr', jr_pause_at_hint:'Nach der Uhr der Person, die diesen Schritt speichert.',
    jr_f_wait_days:'Nur an diesen Tagen', jr_pause_days_hint:'Keiner angekreuzt: jeder Tag.',
    jr_err_wait_none:'Eine Wartezeit eingeben oder eine Uhrzeit wählen, bis zu der gewartet wird.', jr_err_until:'Eine Uhrzeit eingeben, zum Beispiel 09:00.', jr_d_waited:'gewartet',
    // ein Verzweigungs-Schritt (Part 11): sein Name in der Liste der Schritte, seine zwei Füße, und was die Aktivität zur Antwort sagt
    jr_kind_branch:'Wenn / sonst', jr_side_yes:'Ja', jr_side_no:'Nein',
    // Ein Router: mehrere Routen, jede mit eigener Frage (public/js/journey-router.js, CUSTOMER_JOURNEY_CHANGES Part 24)
    jr_kind_router:'Router', jrt_one:'1 Route', jrt_many:'{n} Routen', jrt_always:'Jeder Deal', jrt_else:'sonst', jrt_else_long:'Sonst: wenn keine Route passt',
    jrt_route_aria:'Route {n}: Schritt hinzufügen, oder auf einen anderen Schritt ziehen, um die Linie zu zeichnen', jrt_else_aria:'Wenn keine Route passt: Schritt hinzufügen, oder auf einen anderen Schritt ziehen, um die Linie zu zeichnen',
    jrt_hint:'Ein Deal geht jede Route entlang, deren Frage mit Ja beantwortet wird, nebeneinander. Passt keine, nimmt er die Linie „sonst“.',
    jrt_f_routes:'Routen', jrt_name_ph:'Name (optional)', jrt_name_aria:'Name der Route {n}', jrt_cond_set:'Bedingung festlegen', jrt_cond_change:'Ändern', jrt_cond_clear:'Keine Bedingung',
    jrt_add:'Route hinzufügen', jrt_up:'Route {n} nach oben', jrt_down:'Route {n} nach unten', jrt_remove:'Route {n} entfernen', jrt_cond_title:'Bedingung der Route {n}',
    jrt_routes_hint:'Bis zu 6 Routen. Eine Route ohne Bedingung nimmt jeden Deal. Die Nummer einer Route steht auf ihrem Fuß unter dem Schritt; eine entfernte Route verliert ihre Linie.',
    jr_out_yes_aria:'Bei Ja: Schritt hinzufügen, oder auf einen anderen Schritt ziehen, um die Linie zu zeichnen', jr_out_no_aria:'Bei Nein: Schritt hinzufügen, oder auf einen anderen Schritt ziehen, um die Linie zu zeichnen',
    jr_err_branch:'Diese Frage konnte nicht gespeichert werden. Eine Frage wählen und angeben, was sie braucht.', jr_d_yes:'Antwort: ja', jr_d_no:'Antwort: nein',
    jr_d_route:'Route {list} genommen', jr_d_routes:'Routen {list} genommen', jr_d_else:'keine Route passte: weiter über „sonst“', jr_d_paths_limit:'an zu vielen Stellen des Workflows zugleich: eine Route wurde ausgelassen',
    // warum ein Anruf-Schritt keinen Anruf geplant hat, ein Schritt einer Art, die diese Version nicht kennt, und was Google zu einer abgelehnten E-Mail gesagt hat
    jr_d_no_contact:'der Deal hat keinen Kontakt', jr_d_no_phone:'der Kontakt hat keine Telefonnummer', jr_d_bad_number:'die Telefonnummer ist so nicht anrufbar',
    jr_d_number_not_allowed:'diese Nummer gehört nicht zu den Nummern, die fonio anrufen darf', jr_d_already_scheduled:'für diese Nummer ist bereits ein Anruf geplant',
    jr_d_no_hours:'in den fonio-Einstellungen sind keine Anrufzeiten festgelegt', jr_d_skipped:'es wurde kein Anruf geplant', jr_d_unknown_kind:'eine Art von Schritt, die diese Version nicht kennt',
    jr_d_rejected:'Google hat die E-Mail abgelehnt: {detail}',
    // warum eine E-Mail bei ihrem Schritt wartet: ein Versandlimit der Adresse oder eine Pause (journey-mail.js, Part 17)
    jr_d_limit_day:'das Tageslimit der Absenderadresse ist erreicht', jr_d_limit_hour:'das Stundenlimit der Absenderadresse ist erreicht',
    jr_d_limit_person:'das Limit an E-Mails pro Person pro Tag ist erreicht', jr_d_paused:'der Versand ist pausiert',
    jr_saved:'Schritt gespeichert', jr_deleted:'Schritt gelöscht', jr_delete_q:'Diesen Schritt löschen?', jr_delete_msg:'„{title}“ wird aus dem Workflow entfernt.',
    jr_err_name:'Ein Workflow braucht einen Namen mit höchstens 80 Zeichen.', jr_err_limit:'Ein Arbeitsbereich fasst höchstens {max} Workflows.', jr_err_nodes_limit:'Ein Workflow fasst höchstens {max} Schritte.',
    jr_err_after:'Den Schritt, auf den dieser folgen soll, gibt es nicht mehr.', jr_err_kind:'Eine Art wählen.', jr_err_title:'Ein Schritt braucht einen Titel mit höchstens 120 Zeichen.', jr_err_body:'Der Text darf höchstens 20.000 Zeichen haben.',
    jr_err_wait:'Die Wartezeit ist eine ganze Zahl, von 0 bis höchstens 365 Tagen.', jr_err_stage:'Eine Phase dieses Arbeitsbereichs wählen.', jr_err_user:'Personen dieses Arbeitsbereichs wählen.', jr_err_router:'Dieser Router konnte nicht gespeichert werden. Er braucht 1 bis 6 Routen, jede mit einem Namen von höchstens 60 Zeichen.', jr_err_webhooks:'Ein gewählter Lead-Webhook existiert nicht mehr.',
    jr_err_field:'Dieses Feld gibt es nicht mehr, oder es ist nicht von der Art, die dieser Auslöser braucht.', jr_err_pipeline:'Diese Pipeline gibt es nicht mehr.', jr_err_flow:'Den anderen Workflow gibt es nicht mehr.',
    jr_err_loop:'Der andere Workflow beginnt, wenn dieser endet. Die beiden würden sich endlos gegenseitig starten.',
    jr_err_start:'Einen Auslöser wählen, mit allem, was dieser Auslöser braucht.', jr_err_start_fixed:'Der Start kann nicht gelöscht werden.', jr_err_gone:'Das gibt es nicht mehr.',
    jr_err_inactive:'Der Workflow ist nicht eingeschaltet.', jr_err_deal:'Diesen Deal gibt es nicht mehr.', jr_err_place:'Der Platz konnte nicht gespeichert werden.',
    jr_err_line:'Eine Linie führt zu einem anderen Schritt desselben Workflows, nie zum Start und nie im Kreis.',
    jr_err_forbidden:'Nur Inhaber und Admins können Workflows ändern.', jr_err_generic:'Das hat nicht geklappt. Bitte noch einmal versuchen.',
    // Die Absenderadresse der Journey (public/js/journey-mail.js, CUSTOMER_JOURNEY_CHANGES Part 2)
    jm_btn_off:'E-Mail verbinden', jm_btn_on:'E-Mail: {email}', jm_title:'E-Mail-Verbindung',
    jm_intro:'Die E-Mails der Workflows werden von einer Adresse des Arbeitsbereichs gesendet, einer Gmail-Adresse.',
    jm_signin:'Mit Google anmelden', jm_signin_hint:'Die Anmeldung findet auf der Seite von Google statt. Das CRM sieht das Passwort nie. Es darf von dieser Adresse senden und kann das Postfach nicht lesen.',
    jm_none_member:'Noch ist keine Adresse verbunden. Inhaber und Admins können eine verbinden.',
    jm_not_configured:'Die Google-Anmeldung ist auf diesem Server noch nicht eingerichtet. Dafür werden GOOGLE_MAIL_CLIENT_ID und GOOGLE_MAIL_CLIENT_SECRET gebraucht.',
    jm_connected_by:'Verbunden von {name} am {date}.', jm_connected_on:'Verbunden am {date}.', jm_send_only:'Das CRM darf von dieser Adresse senden und kann das Postfach nicht lesen.',
    jm_test:'Test-E-Mail an mich senden', jm_test_sending:'Wird gesendet …', jm_test_ok:'Test-E-Mail an {to} gesendet. Es kann einen Moment dauern, bis sie ankommt.',
    jm_other:'Andere Adresse verbinden', jm_disconnect:'Trennen', jm_disconnect_q:'{email} trennen?', jm_disconnect_msg:'Workflows können dann keine E-Mails senden, bis wieder eine Adresse verbunden ist.', jm_disconnected:'E-Mail-Adresse getrennt.',
    jm_ret_connected:'E-Mail-Adresse verbunden.', jm_ret_denied:'Der Zugriff wurde bei Google nicht erlaubt.', jm_ret_expired:'Das hat zu lange gedauert oder kam aus einer anderen Sitzung. Bitte erneut anmelden.',
    jm_ret_scopes:'Die Berechtigung zum Senden von E-Mails wird gebraucht. Bitte erneut anmelden und das Häkchen gesetzt lassen.', jm_ret_failed:'Google war nicht erreichbar oder hat abgelehnt. Bitte noch einmal versuchen.',
    jm_ret_not_configured:'Die Google-Anmeldung ist auf diesem Server noch nicht eingerichtet.', jm_ret_forbidden:'Nur Inhaber und Admins können die E-Mail-Adresse verbinden.',
    jm_err_not_connected:'Es ist keine Adresse verbunden.', jm_err_no_address:'Das angemeldete Konto hat keine gültige E-Mail-Adresse für den Test.', jm_err_gone:'Google nimmt diese Verbindung nicht mehr an. Bitte erneut mit Google anmelden.',
    jm_err_rejected:'Google hat die E-Mail abgelehnt: {detail}', jm_err_unreachable:'Google war nicht erreichbar. Bitte noch einmal versuchen.', jm_err_generic:'Das hat nicht geklappt. Bitte noch einmal versuchen.',
    // Versandlimits und die Pause: was die verbundene Adresse davor bewahrt, gesperrt zu werden (CUSTOMER_JOURNEY_CHANGES Part 17)
    jm_lim_title:'Versandlimits', jm_lim_sent_day:'In den letzten 24 Stunden gesendet', jm_lim_sent_hour:'In der letzten Stunde', jm_lim_of:'{sent} von {limit}',
    jm_lim_full:'Limit erreicht. Weitere E-Mails warten, bis wieder Platz ist.',
    jm_lim_day:'Pro Tag', jm_lim_hour:'Pro Stunde', jm_lim_person:'Pro Person pro Tag',
    jm_lim_google_personal:'Google erlaubt für eine Gmail-Adresse {n} E-Mails am Tag. Das CRM geht nicht darüber hinaus.',
    jm_lim_google_workspace:'Google erlaubt für eine Google-Workspace-Adresse {n} E-Mails am Tag, und 500, solange das Konto ein Testkonto ist. Das CRM geht nicht darüber hinaus. Für ein Testkonto dieses Limit unter 500 setzen.',
    jm_lim_hour_hint:'Verteilt die E-Mails über den Tag, statt alle auf einmal zu senden. Höchstens das Tageslimit.',
    jm_lim_person_hint:'So viele E-Mails bekommt eine Person höchstens am Tag, damit niemand zu oft angeschrieben wird.',
    jm_lim_save:'Limits speichern', jm_lim_defaults:'Zurück zu den empfohlenen Werten', jm_lim_saved:'Limits gespeichert.',
    jm_lim_wait:'Eine E-Mail, die ein Limit überschreiten würde, wartet und geht hinaus, sobald wieder Platz ist. Verloren geht sie nicht.',
    jm_lim_advice:'Nur Menschen anschreiben, die ihre Adresse dafür gegeben haben: Spam-Meldungen sind es, die zur Sperrung einer Adresse führen. Jede E-Mail eines Workflows enthält einen Abmeldelink und unterstützt Gmails eigene Schaltfläche „Abmelden“.',
    jm_pause_title:'Der Versand ist bis {when} pausiert', jm_pause_google:'Google hat geantwortet: {detail}', jm_pause_google_plain:'Google hat gemeldet, dass diese Adresse ihr Sendelimit erreicht hat.',
    jm_pause_what:'Fällige E-Mails warten und gehen danach hinaus. Nichts geht verloren.',
    jm_resume:'Jetzt wieder senden', jm_resume_q:'Jetzt wieder senden?',
    jm_resume_msg:'Die Pause schützt die Adresse: Google hat sie begrenzt. Wird weiter gesendet, bevor Google es wieder erlaubt, kann die Adresse länger gesperrt werden.', jm_resumed:'Der Versand läuft wieder.',
    jm_btn_paused:'E-Mail pausiert: {email}',
    jm_err_limits:'Die Limits sind ganze Zahlen: pro Tag von 1 bis {day}, pro Stunde von 1 bis zum Tageslimit, pro Person pro Tag von 1 bis {person}.',
    jm_err_paused:'Der Versand ist pausiert. Eine Test-E-Mail kann hinausgehen, wenn die Pause vorbei ist.',
    jm_err_limit:'Das Tageslimit dieser Adresse ist erreicht. Eine Test-E-Mail kann hinausgehen, sobald wieder Platz ist.',
    // Variablen in den Texten eines Schritts: die Liste zum Einfügen, was jede ist, die Worte der Vorschau (public/js/journey-vars.js, CUSTOMER_JOURNEY_CHANGES Part 14)
    jv_insert:'Variable einfügen', jv_unknown:'Keine Variable: {names}', jv_preview_subject:'Betreff: {subject}', jv_bare:'Für einen Kontakt anzeigen, über den nichts bekannt ist',
    jv_help:'Eine Variable steht für einen Wert des Kontakts oder des Deals und wird ausgefüllt, wenn der Schritt passiert. {{vorname|zusammen}} ergibt „zusammen“, wenn kein Vorname da ist. Ein Name, den das CRM nicht kennt, bleibt so stehen, wie er getippt wurde.',
    jv_g_contact:'Kontakt', jv_g_deal:'Deal', jv_g_owner:'Zuständige Person', jv_g_now:'Datum und Uhrzeit, wenn der Schritt passiert', jv_g_other:'Sonstiges', jv_g_deal_fields:'Felder des Deals', jv_g_contact_fields:'Felder des Kontakts',
    jv_v_name:'Voller Name', jv_v_first_name:'Vorname', jv_v_last_name:'Nachname', jv_v_email:'E-Mail-Adresse', jv_v_phone:'Telefonnummer', jv_v_company:'Firma',
    jv_v_deal:'Titel des Deals', jv_v_deal_value:'Wert des Deals', jv_v_stage:'Phase, in der der Deal ist', jv_v_pipeline:'Pipeline des Deals',
    jv_v_owner:'Name der zuständigen Person', jv_v_owner_first_name:'Vorname der zuständigen Person', jv_v_owner_email:'E-Mail-Adresse der zuständigen Person',
    jv_v_date:'Datum', jv_v_time:'Uhrzeit', jv_v_date_time:'Datum und Uhrzeit', jv_v_weekday:'Wochentag', jv_v_month:'Monat', jv_v_year:'Jahr',
    jv_zone:'Datum und Uhrzeit richten sich nach der Zeitzone der Person, die den Schritt speichert: {zone}.',
    jv_v_workspace:'Name des Arbeitsbereichs', jv_v_today:'Heutiges Datum', jv_v_meeting_date:'Datum des nächsten Termins', jv_v_meeting_time:'Uhrzeit des nächsten Termins', jv_v_unsubscribe:'Link: keine weiteren E-Mails',
    // Das Protokoll dessen, was die Workflows getan haben: jeder Schritt, jeder aufgenommene oder ausgeschiedene Deal, jede Änderung (public/js/journey-history.js, CUSTOMER_JOURNEY_CHANGES Part 15)
    jh_button:'Protokoll', jh_title_all:'Protokoll der Workflows', jh_title_deal:'Workflow-Protokoll: {deal}', jh_deal_menu:'Workflow-Protokoll', jh_head:'Alles, was passiert ist',
    jh_hint:'Jeder Schritt, jeder aufgenommene oder ausgeschiedene Deal und jede Änderung an einem Workflow wird hier festgehalten. Es bleibt erhalten, wenn der Workflow oder der Deal gelöscht wird.',
    jh_filter_aria:'Was angezeigt wird', jh_g_all:'Alles', jh_g_steps:'Schritte', jh_g_deals:'Deals, die hinzukommen und ausscheiden', jh_g_flow:'Änderungen am Workflow',
    jh_search_ph:'Nach Deal, Schritt oder Workflow suchen', jh_more:'Mehr laden', jh_loading:'Lädt …', jh_empty:'Noch ist nichts festgehalten.', jh_empty_filter:'Nichts passt dazu.',
    jh_err_query:'Diese Suche kann nicht beantwortet werden. Suche ändern und noch einmal versuchen.', jh_flow_gone:'{name} (gelöscht)', jh_flow_none:'ein Workflow', jh_deal_none:'Ein Deal', jh_someone:'Jemand', jh_quoted:'„{text}“',
    jh_s_done:'erledigt', jh_s_skipped:'übersprungen', jh_s_failed:'fehlgeschlagen',
    jh_l_retry:'wird noch einmal versucht: {why}', jh_l_retry_plain:'wird noch einmal versucht', jh_l_waits:'wartet: {why}', jh_l_entered:'aufgenommen (Auslöser: {start})', jh_l_entered_plain:'aufgenommen',
    jh_l_manual_by:'von {name} aufgenommen', jh_l_manual:'von Hand aufgenommen', jh_l_restart_by:'von {name} neu gestartet', jh_l_restart:'von Hand neu gestartet',
    jh_l_finished:'durchgelaufen', jh_l_ended:'beendet: {why}', jh_l_ended_plain:'beendet',
    jh_l_moved:'zum nächsten Schritt weitergeleitet, weil der Schritt {step} gelöscht wurde', jh_l_moved_plain:'zum nächsten Schritt weitergeleitet, weil der eigene Schritt gelöscht wurde',
    jh_r_stop_stage:'der Deal ist in einer Phase angekommen, die den Workflow beendet', jh_r_left_stages:'der Deal ist nicht mehr in einer der Phasen, für die der Workflow gedacht ist',
    jh_r_meeting_booked:'ein Termin wurde gebucht', jh_r_call_answered:'ein fonio-Anruf hat die Person erreicht', jh_r_opted_out:'der Kontakt möchte keine E-Mails mehr',
    jh_r_deal_assigned:'der Deal ist jemandem zugewiesen', jh_r_urgency_reached:'der Deal hat die Dringlichkeit erreicht, die den Workflow beendet',
    jh_r_field_set:'ein Deal-Feld hat den Wert, der den Workflow beendet', jh_r_contact_field_set:'ein Kontaktfeld hat den Wert, der den Workflow beendet',
    jh_r_document_added:'ein Dokument wurde hinzugefügt', jh_r_onboarding_done:'das Onboarding ist abgeschlossen', jh_r_call_result:'ein Anruf hatte ein Ergebnis, das den Workflow beendet',
    jh_r_call_inbound:'der Kontakt hat angerufen', jh_r_meeting_cancelled:'ein gebuchter Termin wurde abgesagt', jh_r_task_done:'eine Aufgabe des Deals wurde erledigt',
    jh_r_max_days:'der Deal war so viele Tage im Workflow, wie dieser höchstens dauern darf', jh_r_other_flow:'der Deal wurde in einen anderen Workflow aufgenommen',
    jh_c_created:'hat den Workflow angelegt', jh_c_renamed:'hat den Workflow in {name} umbenannt', jh_c_renamed_plain:'hat den Workflow umbenannt', jh_c_switched_on:'hat den Workflow eingeschaltet',
    jh_c_switched_off:'hat den Workflow ausgeschaltet', jh_c_deleted:'hat den Workflow gelöscht', jh_c_step_added:'hat den Schritt {step} hinzugefügt', jh_c_step_changed:'hat den Schritt {step} geändert',
    jh_c_step_deleted:'hat den Schritt {step} gelöscht', jh_c_line_changed:'hat eine Linie zwischen zwei Schritten geändert', jh_c_start_changed:'hat den Start geändert', jh_c_unknown:'hat den Workflow geändert',
    // Ein Verzweigungs-Schritt eines Workflows: eine Frage, zwei Linien (public/js/journey-branch.js, CUSTOMER_JOURNEY_CHANGES Part 11)
    jb_f_wait:'Gefragt nach', jb_f_wait_hint:'Gezählt ab dem Schritt davor. 0 heißt sofort. Die Antwort ist der Stand des Deals in diesem Moment.',
    jb_g_deal:'Zum Deal', jb_g_contact:'Zum Kontakt', jb_g_since:'Seit der Deal im Workflow ist', jb_g_op_filled:'Ausgefüllt oder nicht', jb_g_op_text:'Text', jb_g_op_size:'Zahlen und Datumsangaben',
    jb_f_test:'Frage', jb_q_stage:'Ist der Deal in einer dieser Phasen?', jb_q_meeting:'Wurde ein Termin gebucht, seit der Deal im Workflow ist?',
    jb_q_answered:'Hat ein fonio-Anruf die Person erreicht, seit der Deal im Workflow ist?', jb_q_opt_out:'Hat der Kontakt auf „keine weiteren E-Mails“ geklickt?',
    jb_q_has_email:'Hat der Kontakt eine E-Mail-Adresse?', jb_q_has_phone:'Hat der Kontakt eine Telefonnummer?', jb_q_assigned:'Ist der Deal jemandem zugewiesen?',
    jb_q_urgency:'Ist die Dringlichkeit des Deals mindestens auf einer bestimmten Stufe?', jb_q_field:'Hat ein Deal-Feld einen bestimmten Wert?', jb_q_contact_field:'Hat ein Kontaktfeld einen bestimmten Wert?',
    jb_q_deal_owner:'Wem ist der Deal zugewiesen?', jb_q_contact_owner:'Wem ist der Kontakt zugewiesen?', jb_q_deal_age:'Wann wurde der Deal angelegt?', jb_q_contact_age:'Wann wurde der Kontakt angelegt?',
    jb_f_who:'Zugewiesen an', jb_who_is:'eine dieser Personen', jb_who_is_not:'keine dieser Personen', jb_who_nobody:'niemanden', jb_f_people:'Welche Personen', jb_people_none:'In diesem Arbeitsbereich gibt es keine Personen zur Auswahl.',
    jb_f_age:'Angelegt', jb_age_older:'länger her als', jb_age_newer:'innerhalb der letzten', jb_age_before:'vor einem Tag', jb_age_after:'an einem Tag oder später', jb_f_span:'Wie lange', jb_unit_min:'Minuten', jb_unit_hours:'Stunden', jb_unit_days:'Tage',
    jb_span_hint:'Zurückgerechnet ab dem Moment, in dem der Deal diesen Schritt erreicht.', jb_f_day:'Welcher Tag', jb_day_hint:'Der Tag zählt nach der Uhr der Person, die diesen Schritt speichert.',
    jb_w_deal:'Deal', jb_w_contact:'Kontakt', jb_user_gone:'jemand, der nicht mehr hier ist',
    jb_l_owner_is:'{what} zugewiesen an {names}?', jb_l_owner_is_not:'{what} nicht zugewiesen an {names}?', jb_l_owner_nobody:'{what} niemandem zugewiesen?',
    jb_l_age_older:'{what} älter als {time}?', jb_l_age_newer:'{what} jünger als {time}?', jb_l_age_before:'{what} vor dem {day} angelegt?', jb_l_age_after:'{what} am {day} oder später angelegt?',
    jb_err_who:'Wählen, wem es zugewiesen ist.', jb_err_people:'Mindestens eine Person ankreuzen.', jb_err_people_many:'Höchstens 20 Personen.', jb_err_age:'Wählen, wie das Anlagedatum verglichen wird.',
    jb_err_span:'Die Zeit ist eine ganze Zahl ab 1, höchstens 10 Jahre.', jb_err_day:'Einen Tag wählen.',
    jb_f_stages:'Welche Phasen', jb_f_urgency:'Mindestens', jb_f_field:'Welches Feld', jb_field_hint:'Felder werden in den Einstellungen angelegt.',
    jb_f_cfield:'Welches Kontaktfeld', jb_cfield_hint:'Name, E-Mail, Telefon und Firma oder ein Feld aus den Einstellungen. Gefragt wird nach dem Kontakt des Deals; ein Deal ohne Kontakt erhält die Antwort Nein.',
    jb_g_base:'Kontaktdaten', jb_g_own:'Eigene Felder', jb_base_name:'Name', jb_base_email:'E-Mail', jb_base_phone:'Telefon', jb_base_company:'Firma',
    jb_f_op:'Vergleich', jb_op_any:'hat irgendeinen Wert', jb_op_empty:'ist leer', jb_op_is:'ist genau', jb_op_is_not:'ist nicht', jb_op_contains:'enthält', jb_op_not_contains:'enthält nicht',
    jb_op_starts:'beginnt mit', jb_op_gt:'ist größer als oder später als', jb_op_gte:'ist mindestens oder nicht früher als', jb_op_lt:'ist kleiner als oder früher als', jb_op_lte:'ist höchstens oder nicht später als',
    jb_f_value:'Wert', jb_f_value_hint:'Groß- und Kleinschreibung spielt keine Rolle. Größer und kleiner vergleichen Zahlen (250000 oder 300.000) und Datumsangaben (31.12.2027).',
    jb_f_name:'Name auf dem Schritt (optional)', jb_hint:'Bei Ja geht der Deal über die linke Linie weiter, bei Nein über die rechte. Eine Linie, die nirgends hinführt, beendet den Workflow für diesen Deal.',
    jb_l_stage:'Deal in: {stages}?', jb_l_meeting:'Termin gebucht?', jb_l_answered:'Von fonio erreicht?', jb_l_opt_out:'Keine E-Mails mehr gewünscht?', jb_l_has_email:'E-Mail-Adresse bekannt?',
    jb_l_has_phone:'Telefonnummer bekannt?', jb_l_assigned:'Deal zugewiesen?', jb_l_urgency:'Dringlichkeit mindestens „{level}“?', jb_l_field_any:'„{name}“ ausgefüllt?', jb_l_field_is:'„{name}“ ist „{value}“?',
    jb_l_field_empty:'„{name}“ leer?', jb_l_field_is_not:'„{name}“ ist nicht „{value}“?', jb_l_field_contains:'„{name}“ enthält „{value}“?', jb_l_field_not_contains:'„{name}“ enthält nicht „{value}“?',
    jb_l_field_starts:'„{name}“ beginnt mit „{value}“?', jb_l_field_gt:'„{name}“ > {value}?', jb_l_field_gte:'„{name}“ ≥ {value}?', jb_l_field_lt:'„{name}“ < {value}?', jb_l_field_lte:'„{name}“ ≤ {value}?',
    jb_l_contact:'Kontakt: {text}',
    jb_l_unknown:'Eine Frage, die diese Version nicht kennt', jb_l_none:'Keine Frage gewählt', jb_field_gone:'ein Feld, das es nicht mehr gibt',
    jb_err_test:'Eine Frage wählen.', jb_err_stages:'Mindestens eine Phase ankreuzen.', jb_err_stages_many:'Höchstens 20 Phasen.', jb_err_urgency:'Eine Stufe wählen.', jb_err_field:'Ein Feld wählen.',
    jb_err_op:'Einen Vergleich wählen.', jb_err_value:'Den Wert eingeben, mit dem verglichen wird.', jb_err_size:'Größer und kleiner brauchen eine Zahl oder ein Datum, zum Beispiel 250000 oder 31.12.2027.',
    // Der Start eines Workflows: was ihn auslöst, nach Bereich gewählt (public/js/journey-start.js, CUSTOMER_JOURNEY_CHANGES Part 9)
    jt_title:'Start des Workflows', jt_f_when:'Beginnt, wenn', jt_cats_aria:'Worum es beim Auslöser geht', jt_trigs_aria:'Die Auslöser dieser Art', jt_choose:'Oben wählen, was den Workflow auslöst.',
    jt_start_empty:'Auslöser für diesen Workflow wählen', jt_start_none:'Noch kein Auslöser gewählt',
    jt_cat_deals:'Leads und Deals', jt_cat_contacts:'Kontakte', jt_cat_calls:'Anrufe (fonio)', jt_cat_meetings:'Termine', jt_cat_tasks:'Aufgaben', jt_cat_time:'Zeit', jt_cat_other:'Sonstiges',
    jt_t_lead:'Ein Lead kommt über einen Lead-Webhook', jt_h_lead:'Der Deal, den ein Lead-Webhook für den Lead anlegt. Jeder Lead-Webhook oder nur gewählte.',
    jt_t_deal_manual:'Ein Deal wird von Hand angelegt', jt_h_deal_manual:'Jemand legt im CRM einen Deal an.',
    jt_t_deal_import:'Ein Deal entsteht durch einen Import', jt_h_deal_import:'Jeder Deal, den ein Kontakt-Import anlegt. Ein Import kann den Workflow für viele Deals auf einmal auslösen.',
    jt_t_deal_new:'Jeder neue Deal', jt_h_deal_new:'Egal wie er entstanden ist: Lead-Webhook, von Hand, Buchung oder Import.',
    jt_t_stage:'Ein Deal kommt in einer Phase an', jt_h_stage:'Von einer Person, von fonio oder von einem anderen Workflow dorthin verschoben.',
    jt_t_stage_left:'Ein Deal verlässt eine Phase', jt_h_stage_left:'Jedes Mal, wenn ein Deal aus dieser Phase herausverschoben wird.',
    jt_t_assigned:'Ein Deal wird jemandem zugewiesen', jt_h_assigned:'Auch wenn er von einer Person zu einer anderen wechselt.',
    jt_t_urgency:'Die Dringlichkeit eines Deals ändert sich', jt_h_urgency:'Jede Änderung, oder nur wenn sie auf eine Stufe steigt.',
    jt_t_deal_field:'Ein Deal-Feld ändert sich', jt_h_deal_field:'Jede Änderung eines Feldes, oder nur wenn es einen bestimmten Wert bekommt.',
    jt_t_manual:'Nur wenn ein Deal von Hand aufgenommen wird', jt_h_manual:'Nichts löst ihn von selbst aus. Ein Deal wird über „In einen Workflow aufnehmen“ im Menü des Deals aufgenommen.',
    jt_t_contact_field:'Ein Kontakt-Feld ändert sich', jt_h_contact_field:'Jede Änderung eines Feldes, oder nur ein bestimmter Wert. Zählt für den neuesten Deal des Kontakts.',
    jt_t_contact_assigned:'Die Zuständigkeit eines Kontakts ändert sich', jt_h_contact_assigned:'Auch auf niemanden. Zählt für jeden Deal des Kontakts.', jt_t_hubspot_stage:'HubSpot ändert die Phase eines Deals', jt_h_hubspot_stage:'Jede Phasenänderung in HubSpot bei einem Deal, dem die HubSpot-Synchronisierung folgt, ob der Deal hier verschoben wurde oder nur eine Notiz bekam.', jt_t_hubspot_note:'Eine Notiz kommt aus HubSpot', jt_h_hubspot_note:'Eine Notiz, die in HubSpot zu einem Deal geschrieben wurde, dem die HubSpot-Synchronisierung folgt: neu oder dort bearbeitet.', jt_f_hspipe:'HubSpot-Pipeline', jt_opt_hspipe_any:'Jede Pipeline', jt_hspipe_hint:'Die Pipelines, die dieses HubSpot-Konto verbunden hat (Integrationen → HubSpot → Einrichten), mit der Pipeline hier, zu der sie führen.', jt_hspipe_pair:'{hs} → {ours}', jt_l_hspipe:'HubSpot-Pipeline: {name}', jt_l_hspipe_gone:'eine HubSpot-Pipeline, die nicht mehr verbunden ist', jt_l_hspipe_ours_gone:'eine Pipeline, die es nicht mehr gibt', jt_f_how:'Zählt', jt_how_made:'Hier angelegt', jt_how_linked:'Mit einem Deal hier verknüpft', jt_how_both:'Angelegt oder verknüpft', jt_how_hint:'Angelegt: Die HubSpot-Synchronisierung hat den Deal hier angelegt. Verknüpft: Die Synchronisierung hat einen Deal gefunden, der schon hier war, und ihn verknüpft.', jt_l_how:'Zählt: {how}', jb_l_hubspot_pipe:'Aus HubSpot ({name}, {pipe})?', jt_t_hubspot_deal:'Ein Deal kommt aus HubSpot', jt_h_hubspot_deal:'Ein Deal aus HubSpot: von der HubSpot-Synchronisierung hier angelegt, mit einem Deal verknüpft, der schon hier war, oder beides. Aus jedem verbundenen HubSpot-Konto oder aus einem bestimmten.', jt_f_hubspot:'HubSpot-Konto', jt_opt_hubspot_any:'Jedes HubSpot-Konto', jt_hubspot_hint:'Die unter Integrationen → HubSpot verbundenen Konten, mit den dort vergebenen Namen.', jt_hubspot_none:'Noch ist kein HubSpot-Konto verbunden (Integrationen → HubSpot). Der Workflow startet, sobald eines verbunden ist und Deals bringt.', jt_l_hubspot:'HubSpot-Konto: {name}', jt_l_hubspot_gone:'ein HubSpot-Konto, das es nicht mehr gibt', jr_err_hubspot:'Dieses HubSpot-Konto ist nicht mehr verbunden.', jb_q_hubspot:'Kam der Deal aus HubSpot?', jb_f_hubspot:'Aus welchem HubSpot-Konto', jb_hubspot_hint:'Ja bei einem Deal, den die HubSpot-Synchronisierung angelegt oder verknüpft hat.', jb_l_hubspot:'Aus HubSpot?', jb_l_hubspot_of:'Aus HubSpot ({name})?', jt_t_document:'Ein Dokument wird bei einem Kontakt hochgeladen', jt_h_document:'Zum Beispiel ein Vertrag. Zählt für den Deal des Dokuments, sonst für den neuesten des Kontakts.',
    jt_t_call_result:'Ein fonio-Anruf endet mit einem Ergebnis', jt_h_call_result:'Was beim Anruf herauskam, wie es der fonio-Assistent gemeldet hat.',
    jt_t_call_inbound:'Ein Kontakt ruft an', jt_h_call_inbound:'Ein Anruf, den fonio von einer Nummer angenommen hat, die zu einem Kontakt gehört.',
    jt_t_meeting_booked:'Ein Termin wird gebucht', jt_h_meeting_booked:'Eine Buchung über Cal.com oder Calendly, aus dem CRM oder über die Buchungsseite.',
    jt_t_meeting_moved:'Ein Termin wird verschoben', jt_h_meeting_moved:'Eine Buchung bekommt ein anderes Datum oder eine andere Uhrzeit.',
    jt_t_meeting_cancelled:'Ein Termin wird abgesagt', jt_h_meeting_cancelled:'Eine Buchung wird abgesagt, im CRM oder vom Gast.',
    jt_t_meeting_before:'Einige Stunden vor einem Termin', jt_h_meeting_before:'Für eine Erinnerung. Ein verschobener Termin wird erneut erinnert.',
    jt_t_meeting_after:'Einige Stunden nach einem Termin', jt_h_meeting_after:'Ab dem Beginn des Termins gezählt, für ein Nachfassen.',
    jt_t_notetaker:'Die Notizen des Notetakers kommen an', jt_h_notetaker:'Nach einem aufgezeichneten Termin, sobald seine Notiz am Deal steht.',
    jt_t_task_done:'Eine Aufgabe des Deals wird erledigt', jt_h_task_done:'Eine Aufgabe, die zu einem Deal gehört, erreicht ihren letzten Status.',
    jt_t_task_overdue:'Eine Aufgabe des Deals ist überfällig', jt_h_task_overdue:'Das Datum der Aufgabe ist vorbei und sie ist nicht erledigt.',
    jt_t_stage_days:'Ein Deal ist seit einigen Tagen in einer Phase', jt_h_stage_days:'Ab der Ankunft des Deals gezählt; für Deals, die schon dort sind, ab dem Einschalten des Workflows.',
    jt_t_quiet_days:'Bei einem Deal ist seit einigen Tagen nichts passiert', jt_h_quiet_days:'Keine Notiz, kein Anruf, keine E-Mail, keine Änderung. Einmal pro Deal.',
    jt_t_date_field:'Ein Datum in einem Deal-Feld ist erreicht', jt_h_date_field:'Am Tag selbst oder einige Tage davor oder danach, zu einer Uhrzeit.',
    jt_t_schedule:'An festen Wochentagen', jt_h_schedule:'Für jeden Deal, der zu dieser Zeit in einer Phase ist.',
    jt_t_opt_out:'Ein Kontakt klickt auf „keine weiteren E-Mails“', jt_h_opt_out:'Der Link am Ende einer Workflow-E-Mail.',
    jt_t_onboarding_done:'Das Onboarding ist abgeschlossen', jt_h_onboarding_done:'Die Upgrads Engine meldet, dass das Onboarding des Kunden fertig ist.',
    jt_t_flow_done:'Ein anderer Workflow endet', jt_h_flow_done:'Ein Deal, der den anderen Workflow durchlaufen hat, geht in diesem weiter.',
    jt_f_from:'Welche Lead-Webhooks', jt_opt_from_all:'Jeder Lead-Webhook', jt_opt_from_some:'Nur gewählte', jt_no_webhooks:'Es gibt noch keinen Lead-Webhook.',
    jt_f_stage:'Welche Phase', jt_opt_choose:'— wählen —', jt_f_urgency:'Welche Änderung', jt_opt_urgency_any:'Jede Änderung', jt_opt_urgency_min:'Nur wenn sie auf „{level}“ oder höher steigt',
    jt_f_field:'Welches Feld', jt_field_hint:'Felder werden in den Einstellungen angelegt. Ein Datums-Auslöser bietet nur Felder an, die ein Datum enthalten.',
    jt_f_value:'Nur wenn es diesen Wert bekommt (optional)', jt_f_value_ph:'z. B. ja', jt_f_value_hint:'Leer: jede Änderung des Feldes.',
    jt_f_doc:'Welche Art von Dokument', jt_opt_doc_any:'Jedes Dokument', jt_doc_vertrag:'Vertrag', jt_doc_aufnahme:'Aufnahme', jt_doc_sonstiges:'Sonstiges',
    jt_f_result:'Welches Ergebnis', jt_res_interested:'Interessiert', jt_res_meeting_booked:'Ein Termin wurde vereinbart', jt_res_callback:'Rückruf gewünscht', jt_res_not_interested:'Kein Interesse',
    jt_res_wrong_person:'Falsche Person', jt_res_not_reached:'Nach dem letzten Versuch nicht erreicht',
    jt_f_hours:'Wie viele Stunden', jt_f_days:'Wie viele Tage', jt_f_date_when:'Wann', jt_opt_on_day:'Am Tag selbst', jt_opt_days_before:'Tage davor', jt_opt_days_after:'Tage danach', jt_f_offset:'Wie viele Tage',
    jt_f_at:'Um wie viel Uhr', jt_at_hint:'Nach der Uhr der Person, die diesen Auslöser speichert.', jt_f_weekdays:'An welchen Tagen', jt_f_flow:'Welcher Workflow', jt_no_flows:'Es gibt noch keinen anderen Workflow.',
    jt_f_pipeline:'Nur Deals in der Pipeline', jt_opt_pipeline_all:'Jede Pipeline',
    // wo ein Workflow für einen Deal endet (Part 13): eine Liste von Regeln unter kleinen Überschriften; eine angekreuzte Regel zeigt, was sie braucht
    jt_f_stop:'Endet für einen Deal', jt_f_stop_any:'Der Workflow ist für einen Deal vorbei, sobald eine der eingeschalteten Regeln zutrifft.',
    // das Feld (Part 16): was eingeschaltet ist als Liste, jede Regel als Karte mit Schalter hinter dem Reiter, zu dem sie gehört
    jt_es_on:'Eingeschaltet', jt_es_none:'Keine Regel ist eingeschaltet. Jeder Deal läuft bis zum letzten Schritt durch.', jt_es_all:'Alle Regeln', jt_es_tabs_aria:'Worum es bei den Regeln geht',
    jt_es_n:'{n} eingeschaltet', jt_es_missing:'braucht noch eine Angabe', jt_es_off:'Ausschalten: {rule}', jt_es_goto:'Diese Regel zeigen', jt_es_level:'mindestens „{level}“', jt_es_field_any:'{name}: jeder Wert',
    jt_et_arrive:'Der Deal kommt in eine Phase', jt_eh_arrive:'Sobald der Deal in einer der hier gewählten Phasen ist.',
    jt_et_leave:'Der Deal verlässt seine Phasen', jt_eh_leave:'Der Workflow läuft nur, solange der Deal in einer der hier gewählten Phasen ist. Woanders endet er.',
    jt_et_assigned:'Der Deal ist jemandem zugewiesen', jt_eh_assigned:'Es zählt der Stand des Deals, wenn ein Schritt fällig ist. Ein von Hand angelegter Deal ist immer der anlegenden Person zugewiesen: Sein Workflow würde beim ersten Schritt enden.',
    jt_et_urgency:'Die Dringlichkeit erreicht eine Stufe', jt_eh_urgency:'Der Deal hat diese Stufe oder eine höhere, wenn ein Schritt fällig ist.',
    jt_et_field:'Ein Deal-Feld hat einen Wert', jt_eh_field:'Ein Feld des Deals hat irgendeinen oder einen bestimmten Wert, wenn ein Schritt fällig ist.',
    jt_et_contact_field:'Ein Kontaktfeld hat einen Wert', jt_eh_contact_field:'Ein Feld des Kontakts hat irgendeinen oder einen bestimmten Wert, wenn ein Schritt fällig ist.',
    jt_et_document:'Ein Dokument kommt hinzu', jt_eh_document:'Ein Dokument, das dem Kontakt hinzugefügt wird, nachdem der Deal in den Workflow kam: jede Art oder eine bestimmte.',
    jt_et_onboarding_done:'Das Onboarding ist abgeschlossen', jt_eh_onboarding_done:'Die Upgrads Engine hat das Onboarding des Kunden als abgeschlossen gemeldet.',
    jt_et_opt_out:'Der Kontakt möchte keine E-Mails mehr', jt_eh_opt_out:'Der Kontakt hat auf „keine weiteren E-Mails“ geklickt. Ohne diese Regel enden nur die E-Mails; Anrufe und Aufgaben gehen weiter.',
    jt_et_answered:'Ein fonio-Anruf erreicht die Person', jt_eh_answered:'Ein Anruf, der angenommen wurde, nachdem der Deal in den Workflow kam.',
    jt_et_call_result:'Ein fonio-Anruf endet mit einem Ergebnis', jt_eh_call_result:'Eines der hier gewählten Ergebnisse, wie es der fonio-Assistent gemeldet hat.',
    jt_et_call_inbound:'Der Kontakt ruft an', jt_eh_call_inbound:'Ein Anruf, den fonio von der Nummer des Kontakts angenommen hat, nachdem der Deal in den Workflow kam.',
    jt_et_meeting:'Ein Termin wird gebucht', jt_eh_meeting:'Eine Buchung über Cal.com oder Calendly, nachdem der Deal in den Workflow kam.',
    jt_et_meeting_cancelled:'Ein gebuchter Termin wird abgesagt', jt_eh_meeting_cancelled:'Im CRM oder vom Gast abgesagt, nachdem der Deal in den Workflow kam.',
    jt_et_task_done:'Eine Aufgabe des Deals ist erledigt', jt_eh_task_done:'Eine Aufgabe, die zum Deal gehört, erreicht den letzten Status, nachdem der Deal in den Workflow kam.',
    jt_et_max_days:'Nach einer Anzahl von Tagen', jt_eh_max_days:'So viele Tage, nachdem der Deal in den Workflow kam, ist dieser für ihn vorbei, wie weit er auch gekommen ist.',
    jt_et_other_flow:'Ein anderer Workflow übernimmt den Deal', jt_eh_other_flow:'Für eine Übergabe: Sobald der andere Workflow den Deal aufgenommen hat, lässt dieser ihn los.',
    jt_ec_stages:'Phasen', jt_ec_deal:'Deal', jt_ec_contact:'Kontakt',
    jt_on_arrive:'der Deal in einer dieser Phasen ankommt', jt_on_leave:'der Deal in keiner dieser Phasen mehr ist',
    jt_on_assigned:'der Deal jemandem zugewiesen ist', jt_on_urgency:'die Dringlichkeit des Deals mindestens … ist', jt_on_field:'ein Deal-Feld einen Wert hat',
    jt_on_contact_field:'ein Kontakt-Feld einen Wert hat', jt_on_document:'ein Dokument hinzugefügt wird', jt_on_onboarding_done:'das Onboarding abgeschlossen ist', jt_on_opt_out:'der Kontakt auf „keine weiteren E-Mails“ klickt',
    jt_on_answered:'ein fonio-Anruf die Person erreicht', jt_on_call_result:'das Ergebnis eines fonio-Anrufs eines von … ist', jt_on_call_inbound:'der Kontakt anruft',
    jt_on_meeting:'ein Termin für den Kontakt gebucht wird', jt_on_meeting_cancelled:'ein gebuchter Termin abgesagt wird', jt_on_task_done:'eine Aufgabe des Deals erledigt wird',
    jt_on_max_days:'der Deal seit … Tagen im Workflow ist', jt_on_other_flow:'der Deal in einen anderen Workflow aufgenommen wird',
    jt_e_level:'Mindestens', jt_e_value:'Nur wenn der Wert so lautet (optional)', jt_e_value_hint:'Leer: jeder Wert beendet ihn.', jt_e_field_hint:'Felder werden in den Einstellungen angelegt.', jt_e_results:'Welche Ergebnisse',
    jt_f_stop_hint:'Wird jedes Mal geprüft, wenn ein Schritt fällig ist. Ein Deal, für den der Workflow beendet ist, bekommt keinen weiteren Schritt.',
    jt_err_stop_stages:'Mindestens eine Phase wählen.', jt_err_stop_many:'Höchstens 20 Phasen.', jt_err_level:'Eine Stufe wählen.', jt_err_results:'Mindestens ein Ergebnis wählen.',
    jt_l_stays:'Läuft nur, solange der Deal ist in: {stages}', jt_l_stop_on:'Endet außerdem, wenn: {what}',
    jt_ol_urgency:'die Dringlichkeit des Deals mindestens „{level}“ ist', jt_ol_call_result:'das Ergebnis eines fonio-Anrufs eines von diesen ist: {results}', jt_ol_max_days:'der Deal {days} im Workflow ist',
    jt_err_choose:'Einen Auslöser wählen.', jt_err_pick_webhook:'Mindestens einen Lead-Webhook ankreuzen.', jt_err_stage:'Eine Phase wählen.', jt_err_field:'Ein Feld wählen.', jt_err_result:'Ein Ergebnis wählen.',
    jt_err_hours:'Die Stunden sind eine ganze Zahl von 1 bis 720.', jt_err_days:'Die Tage sind eine ganze Zahl von 1 bis 365.', jt_err_at:'Eine Uhrzeit eingeben, zum Beispiel 09:00.', jt_err_weekdays:'Mindestens einen Tag ankreuzen.',
    jt_err_flow:'Einen Workflow wählen.',
    jt_l_webhooks_all:'Jeder Lead-Webhook', jt_l_webhooks:'Nur: {names}', jt_l_webhooks_gone:'Ein Lead-Webhook, den es nicht mehr gibt', jt_l_stage:'Phase: {stage}', jt_l_stage_gone:'eine Phase, die es nicht mehr gibt',
    jt_l_urgency:'Ab „{level}“', jt_l_field:'Feld: {name}', jt_l_field_gone:'ein Feld, das es nicht mehr gibt', jt_l_value:'Wird zu: {value}', jt_l_doc:'Nur: {type}', jt_l_result:'Ergebnis: {result}',
    jt_l_hours_one:'1 Stunde', jt_l_hours:'{n} Stunden', jt_l_days_one:'1 Tag', jt_l_days:'{n} Tage', jt_l_date_on:'Am Tag selbst, um {at}', jt_l_date_before:'{n} Tage davor, um {at}', jt_l_date_after:'{n} Tage danach, um {at}',
    jt_l_schedule:'{days}, um {at}', jt_l_flow:'Nach: {name}', jt_l_flow_gone:'ein Workflow, den es nicht mehr gibt', jt_l_pipeline:'Nur die Pipeline {name}', jt_l_stops:'Endet, wenn der Deal ankommt in: {stages}',
    // Was die Integrationen tun, als Workflows, die auf der Seite niemand bearbeitet (public/js/journey-fixed.js, CUSTOMER_JOURNEY_CHANGES Part 8)
    jx_group:'Aus Integrationen', jx_fixed:'Fest vorgegeben', jx_open:'Einstellungen öffnen', jx_off:'Aus',
    jx_hint:'Aus den Einstellungen der Integration gezeichnet. Geändert wird dort, nicht hier.',
    jx_always:'Läuft, solange {service} verbunden ist', jx_blocked_fonio_off:'fonio ist in den Einstellungen ausgeschaltet.',
    jx_switched_on:'Eingeschaltet. Die Einstellungen der Integration zeigen dasselbe.', jx_switched_off:'Ausgeschaltet. Die Einstellungen der Integration zeigen dasselbe.',
    jx_err_no_switch:'Dieser Workflow hat keinen Schalter: er läuft, solange der Dienst verbunden ist.', jx_err_fonio_off:'fonio ist ausgeschaltet. Zuerst fonio in den Einstellungen einschalten.',
    jx_err_gone:'Diese Integration ist nicht mehr eingerichtet.',
    jx_name_fonio_webhook:'fonio: Lead über einen Lead-Webhook', jx_name_fonio_manual:'fonio: Deal von Hand angelegt', jx_name_webhook:'Lead-Webhook: {name}',
    jx_name_engine:'Upgrads Engine: Übergabe', jx_name_calcom:'Cal.com: Buchung', jx_name_calendly:'Calendly: Buchung',
    jx_kind_call:'Anruf (fonio)', jx_kind_note:'Notiz', jx_kind_meeting:'Termin', jx_kind_move:'Deal verschieben', jx_kind_contact:'Kontakt', jx_kind_deal:'Deal', jx_kind_engine:'Upgrads Engine',
    jx_kind_notify:'Benachrichtigung', jx_kind_flow:'Workflow',
    jx_s_lead_webhook:'Ein Lead-Webhook legt einen Deal an', jx_from_all:'Über jeden Lead-Webhook', jx_from_some:'Nur über: {names}',
    jx_from_gone:'Nur über Lead-Webhooks, die es nicht mehr gibt: niemand wird angerufen',
    jx_only_pipelines:'Nur Deals in: {names}', jx_only_gone:'Nur Deals in Pipelines, die es nicht mehr gibt: niemand wird angerufen',
    jx_s_deal_manual:'Ein Deal wird von Hand angelegt',
    jx_s_fonio_call:'fonio ruft den Kontakt des Deals an', jx_hours:'Nur innerhalb der Anrufzeiten: {days}, {from} bis {to}', jx_hours_any:'Zu jeder Tageszeit', jx_at_once:'sofort',
    jx_s_fonio_retry:'Niemand geht ran: fonio ruft erneut an',
    jx_retry_one:'Ein weiterer Anruf. Niemand erreicht: {no_answer}; Mailbox: {voicemail}; besetzt: {busy}', jx_retry_many:'Bis zu {n} weitere Anrufe. Niemand erreicht: {no_answer}; Mailbox: {voicemail}; besetzt: {busy}',
    jx_s_fonio_callback:'Die Person nennt einen späteren Zeitpunkt: fonio ruft dann zurück',
    jx_s_fonio_note:'Das Gespräch wird am Deal und am Kontakt notiert', jx_fonio_note_line:'Zusammenfassung und Transkript, wie fonio sie nach dem Anruf sendet',
    jx_s_fonio_meeting:'Ein im Anruf vereinbarter Termin wird bei {service} gebucht', jx_s_fonio_meeting_any:'Ein im Anruf vereinbarter Termin wird gebucht',
    jx_fonio_meeting_off:'fonio bucht den Termin selbst', jx_warn_no_booking:'Weder Cal.com noch Calendly ist verbunden: es wird nichts gebucht',
    jx_s_fonio_stage:'Der Deal wandert je nach Ergebnis des Anrufs', jx_stage_rule_one:'1 Regel für Phase und Dringlichkeit', jx_stage_rules:'{n} Regeln für Phase und Dringlichkeit',
    jx_fonio_stage_off:'Keine Regel festgelegt: der Deal bleibt, wo er ist',
    jx_s_lead_arrives:'Ein Lead kommt an diesem Lead-Webhook an',
    jx_s_lead_contact:'Der Kontakt wird angelegt', jx_lead_contact_line:'Eine bekannte E-Mail-Adresse aktualisiert den Kontakt, der sie hat', jx_assigned:'Zuständig: {name}',
    jx_s_lead_engine:'Die Upgrads Engine erfährt vom neuen oder geänderten Kunden',
    jx_s_lead_deal:'Ein Deal wird angelegt', jx_in_stage:'In der Phase {stage}', jx_in_stage_first:'In der ersten Phase seiner Pipeline', jx_lead_deal_off:'Ausgeschaltet: es wird nur der Kontakt angelegt',
    jx_s_lead_fonio:'fonio ruft den Lead an', jx_see:'Weiter im Workflow „{name}“',
    jx_s_lead_flow:'Der Workflow „{name}“ startet', jx_s_lead_flows:'Diese Workflows starten: {names}',
    jx_s_engine_stage:'Ein Deal kommt in eine Phase, die bedeutet: Vertrag unterschrieben', jx_warn_no_stage:'Keine Phase gewählt: es wird nichts übergeben',
    jx_s_engine_handover:'Der Kunde wird an die Upgrads Engine übergeben', jx_engine_line:'Mit dem Deal als unterschriebenem Vertrag',
    jx_s_booking_arrives:'Jemand bucht einen Termin bei {service}',
    jx_s_booking_contact:'Der Kontakt wird über die E-Mail-Adresse gefunden', jx_booking_new:'Ein unbekannter Gast wird Kontakt, mit einem Deal in der Phase {stage}',
    jx_booking_new_first:'Ein unbekannter Gast wird Kontakt, mit einem Deal in der ersten Phase der ersten Pipeline',
    jx_s_booking_known:'Nur für Personen, die schon Kontakt sind', jx_booking_known_line:'Eine Buchung von einer unbekannten E-Mail-Adresse wird nur protokolliert',
    jx_s_booking_entry:'Der Termin wird am Kontakt eingetragen', jx_booking_entry_line:'Eine verschobene oder abgesagte Buchung ändert denselben Eintrag',
    jx_s_booking_tell:'Die zuständige Person wird benachrichtigt', jx_booking_tell_line:'Wem der Deal zugewiesen ist, sonst der Kontakt',
    nav_onboarding:'Onboarding', onb_sub:'{running} im Onboarding · {done} abgeschlossen',
    onb_inactive_hint:'Die Upgrads-Engine-Integration ist ausgeschaltet. Deals werden angezeigt, aber nichts wird gesendet, bis sie auf der Seite Integrationen aktiviert wird.',
    onb_filter_aria:'Deals filtern', onb_filter_all:'Alle', onb_filter_not_started:'Nicht gestartet', onb_filter_running:'Im Onboarding', onb_filter_done:'Abgeschlossen',
    onb_col_deal:'Deal', onb_col_customer:'Kunde', onb_col_stage:'Phase', onb_col_status:'Engine-Status', onb_col_since:'Seit', onb_col_delivery:'Webhook', onb_col_drive:'Drive', onb_col_actions:'Aktion',
    onb_status_kein_onboarding:'Kein Onboarding', onb_status_formular_versendet:'Formular versendet', onb_status_formular_ausgefuellt:'Formular ausgefüllt', onb_status_termin_gebucht:'Termin gebucht',
    onb_status_call_erfolgt:'Call erfolgt', onb_status_briefing_fertig:'Briefing fertig', onb_status_onboarding_abgeschlossen:'Abgeschlossen',
    onb_stale:'{days}+ Tage unverändert', onb_delivery_none:'Nicht gesendet', onb_drive_link:'Drive-Ordner öffnen',
    onb_btn_start:'Onboarding starten', onb_no_contact:'Zuerst einen Kunden mit diesem Deal verknüpfen', onb_no_trigger_stage:'Für diese Pipeline ist keine Trigger-Phase konfiguriert (Integrationen → Upgrads Engine)',
    onb_confirm_title:'Onboarding starten?', onb_confirm_body:'„{deal}“ wird in die Phase „{stage}“ verschoben. Der Deal gilt dann als gewonnen und die Upgrads Engine wird benachrichtigt.',
    onb_started_toast:'Onboarding für „{deal}“ gestartet', onb_empty:'Noch keine Deals', onb_empty_filter:'Keine Deals für diesen Filter',
    onb_empty_hint:'Hier erscheint jeder Deal des Arbeitsbereichs mit dem Onboarding-Status seines Kunden.',
    // Einstellungen (Design von NewUIAI übernommen): Reiter, Abschnittstitel und Kurzbeschreibungen, Karten
    tab_workspace:'Arbeitsbereich', tab_preferences:'Meine Einstellungen', tab_tasks:'Aufgaben', tab_integrations:'Integrationen',
    hint_preferences:'Diese Einstellungen gelten nur für dich, nicht für den ganzen Arbeitsbereich.',
    set_appearance:'Darstellung', hint_appearance:'Helles oder dunkles Design für diesen Browser.', set_danger:'Arbeitsbereich löschen',
    hint_members:'Alle, die diesem Arbeitsbereich beigetreten sind.',
    pane_workspace:'Arbeitsbereich', hint_pane_workspace:'Name des Arbeitsbereichs und Bezeichnungen für Lieferanten und Objekte.',
    pane_preferences:'Meine Einstellungen', pane_contacts:'Kontakte', hint_pane_contacts:'Eigene Felder, Tabellenspalten und die WhatsApp-Vorlage.',
    pane_deals:'Deals', hint_pane_deals:'Pipelines mit Phasen, Deal-Felder und Listenspalten.',
    hint_pane_objects:'Felder und Tabellenspalten.', pane_tasks:'Aufgaben', hint_pane_tasks:'Status und eigene Felder für Aufgaben.',
    pane_team:'Team', hint_pane_team:'Mitglieder dieses Arbeitsbereichs und Einladungscodes für neue Mitglieder.',
    pane_integrations:'Integrationen', hint_pane_integrations:'Das Miro-Board, das auf der Board-Seite eingebettet wird.',
    set_supplier_name:'Bezeichnung für Lieferanten', hint_supplier_name:'So heißt die zweite Kontaktliste in der Seitenleiste, zum Beispiel Lieferanten oder Partner.',
    set_object_name:'Bezeichnung für Objekte', hint_object_name:'So heißen die Dinge, die du verwaltest, in der ganzen App, zum Beispiel Immobilien oder Produkte.',
    hint_delete_workspace:'Löscht alle Kontakte, Deals, Aufgaben und Dateien in diesem Arbeitsbereich. Das lässt sich nicht rückgängig machen.', btn_delete_workspace:'Arbeitsbereich löschen',
    set_timezone:'Zeitzone', hint_timezone:'Wird von der Uhr in der Seitenleiste, vom Kalender für das heutige Datum und für die Überfälligkeit von Aufgaben verwendet. Standard ist Berlin.',
    set_notifications:'Benachrichtigungen', hint_notifications:'Wähle, welche Aktivitäten dich benachrichtigen.',
    notif_contacts:'Kontakte und Lieferanten', notif_deals:'Deals', notif_tasks:'Aufgaben', notif_objects:'Objekte', notif_activities:'Aktivitäten',
    // E-Mail-Karte unter Meine Einstellungen (public/js/mailbox.js, EMAIL_SYNC_CHANGES Part 1)
    set_mailbox:'E-Mail', hint_mailbox:'Das eigene Postfach verbinden. Das CRM übernimmt nur E-Mails mit Kontakten, und das ganze Team sieht sie am Kontakt und am Deal.',
    mb_connect_google:'Mit Google verbinden', mb_connected_since:'Verbunden am {date}', mb_disconnect:'Trennen', mb_disconnected:'Postfach getrennt.',
    mb_confirm_disconnect:'{email} trennen? Das CRM liest dieses Postfach nicht mehr, und die daraus übernommenen E-Mails werden im CRM gelöscht.',
    mb_last_error:'Letztes Problem: {error}', mb_sync_pending:'Das Einlesen der E-Mails ist der nächste Schritt und noch nicht eingeschaltet.',
    mb_not_configured:'Die Google-Anmeldung ist auf diesem Server noch nicht eingerichtet. Dafür werden GOOGLE_MAIL_CLIENT_ID und GOOGLE_MAIL_CLIENT_SECRET gebraucht.',
    mb_ret_connected:'Postfach verbunden.', mb_ret_denied:'Der Zugriff wurde bei Google nicht erlaubt.',
    mb_ret_expired:'Das hat zu lange gedauert oder kam aus einer anderen Sitzung. Bitte erneut verbinden.',
    mb_ret_scopes:'Beide Berechtigungen werden gebraucht: E-Mails lesen und senden. Bitte erneut verbinden und beide Häkchen gesetzt lassen.',
    mb_ret_taken:'Dieses Postfach ist in diesem Arbeitsbereich schon verbunden.', mb_ret_failed:'Google war nicht erreichbar oder hat abgelehnt. Bitte noch einmal versuchen.',
    mb_ret_not_configured:'Die Google-Anmeldung ist auf diesem Server noch nicht eingerichtet.',
    set_deal_cols:'Spalten der Deal-Liste', hint_deal_cols:'Spalten der Deal-Listenansicht. Ziehen zum Sortieren. Titel steht immer zuerst.',
    set_object_fields:'Felder', hint_object_fields:'Zusätzliche Eigenschaften für jeden Eintrag dieser Liste.', set_object_cols:'Tabellenspalten',
    set_task_statuses:'Aufgabenstatus', hint_task_statuses:'Ziehen zum Sortieren. Status sind die Spalten des Aufgaben-Boards.',
    set_task_fields:'Eigene Felder', hint_task_fields:'Zusätzliche Eigenschaften für jede Aufgabe.',
    add_stage_btn:'Phase hinzufügen', copy_btn:'Kopieren', remove_btn:'Entfernen', you_marker:'(du)', used_by:'Verwendet von',
    no_pipelines_yet:'Noch keine Pipelines.', no_deal_fields_yet:'Noch keine Deal-Felder.', no_invites_yet:'Noch keine Einladungscodes.', no_task_fields_yet:'Noch keine Felder.',
    // Integrationen (gleiche Hülle wie Einstellungen): Reiter, Abschnittstitel und Kurzbeschreibungen, Karten
    page_integrations:'Integrationen', hint_page_integrations:'Verbinde die Tools, die dir Leads schicken, und die Upgrads Engine, die unterschriebene Verträge übernimmt.',
    intg_tab_webhook:'Lead-Webhook', intg_tab_platforms:'Plattformen', intg_tab_activity:'Letzte Leads', intg_tab_engine:'Upgrads Engine', intg_tab_deliveries:'Zustellungen',
    intg_pane_webhook:'Lead-Webhook', intg_pane_webhook_hint:'Andere Tools legen über diese URLs neue Leads in diesem Arbeitsbereich an.',
    intg_pane_platforms:'Plattform verbinden', intg_pane_platforms_hint:'Einrichtungsschritte und ein Beispiel-Payload für das Tool, aus dem du Leads sendest.',
    intg_pane_activity:'Letzte Leads', intg_pane_activity_hint:'Was dieser Webhook empfangen hat und was aus jedem Lead übernommen wurde.',
    intg_pane_engine:'Upgrads Engine', intg_pane_engine_hint:'Die Engine erfährt sofort, wenn ein Vertrag unterschrieben ist.',
    intg_pane_deliveries:'Zustellungen', intg_pane_deliveries_hint:'Jedes an die Engine gesendete Ereignis mit seinem Ergebnis.',
    intg_webhook_title:'Webhook-Verbindungen', intg_active:'Aktiv',
    intg_webhook_hint:'Sende Leads aus Zapier, Make.com, Facebook oder jedem anderen Tool an diese URL. Aus jedem Lead wird ein Kontakt, optional auch ein Deal.',
    intg_url_label:'Deine Webhook-URL', intg_url_hint:'Füge diese URL in dem Tool ein, das die Leads sendet.',
    intg_mapping_title:'Feldzuordnung', intg_mapping_hint:'Welcher Wert einer eingehenden Lieferung welches Kontaktfeld füllt. Nach einer Testlieferung jeden aus der Liste wählen. Ohne Testlieferung den Schlüssel eintippen; für verschachtelte Schlüssel Punkte verwenden, z. B. data.email.',
    intg_builtin_fields:'Standardfelder', intg_custom_fields:'Eigene Felder', intg_add_field_ph:'Eigenes Feld hinzufügen…', intg_edit_key:'Schlüssel bearbeiten', intg_custom_tag:'Eigenes Feld',
    intg_autodeal_title:'Deal automatisch anlegen', intg_autodeal_hint:'Für jeden eingehenden Lead einen Deal in deiner Pipeline starten.', intg_autodeal_toggle:'Für jeden eingehenden Lead einen Deal anlegen',
    intg_assignee_title:'Standard-Zuständigkeit', intg_assignee_hint:'Wem neue Kontakte aus diesem Webhook zugewiesen werden.', opt_assignee_self:'Niemand (bleibt offen)',
    lbl_pipeline:'Pipeline', intg_no_stages_in_pipeline:'Keine Phasen in dieser Pipeline', msg_saved:'Gespeichert', intg_autosaved:'Automatisch gespeichert',
    intg_confirm_regen_url:'Deine Webhook-URL wird ersetzt. Jedes Tool, das Leads an die alte URL sendet, muss aktualisiert werden. Fortfahren?',
    intg_platforms_title:'Einrichtungsanleitungen', intg_platforms_hint:'Wähle das Tool, aus dem du Leads sendest, um die Einrichtungsschritte und ein Beispiel-Payload zu sehen.',
    intg_pick_platform:'Wähle links eine Plattform, um die Anleitung zu sehen.', intg_setup_guide:'Einrichtungsanleitung', intg_guide_url:'Deine Webhook-URL',
    intg_activity_title:'Empfangene Leads', intg_activity_hint:'Die letzten 50 Leads, die diese Webhooks empfangen haben, und was daraus übernommen wurde.',
    intg_no_activity:'Noch keine Leads empfangen. Sende einen Test aus deiner Plattform, dann erscheint er hier.',
    intg_fields_missing:'Nicht im Payload gefunden:', intg_fields_missing_hint:'Prüfe, ob die Zuordnungsschlüssel zu den eingehenden Daten passen.', intg_view_raw:'Rohdaten anzeigen',
    intg_log_success:'Lead empfangen', intg_log_test:'Testlieferung', intg_test_title:'Testlieferung', intg_test_hint:'Eine Lieferung aus dem Tool senden, das später die Leads schickt. Das CRM behält sie als Muster für die Zuordnung und legt daraus keinen Kontakt an.', intg_test_start:'Auf eine Testlieferung warten', intg_test_stop:'Nicht mehr warten', intg_test_listening:'Wartet: innerhalb von {minutes} Minuten eine Lieferung an die Adresse oben senden. Daraus wird kein Kontakt.', intg_test_received:'Testlieferung angekommen.', intg_sample_when:'Muster empfangen {date}', intg_sample_discard:'Muster verwerfen', intg_sample_last:'Letzte Lieferung verwenden', intg_err_no_delivery:'An diesem Webhook ist noch keine Lieferung angekommen.', intg_map_first_name:'Vorname (wenn es keinen vollen Namen gibt)', intg_map_last_name:'Nachname (wenn es keinen vollen Namen gibt)', intg_pick_none:'Nicht füllen', intg_pick_missing:'{key} (nicht im Muster)', intg_pick_type:'Schlüssel von Hand eintippen', intg_pick_aria:'Wert aus dem Muster', intg_preview_title:'Was aus dem Muster würde', intg_preview_new:'Ein neuer Kontakt', intg_preview_update:'Aktualisiert den Kontakt {name}', intg_preview_rejected:'Würde abgelehnt', intg_preview_rejected_hint:'Weder Name noch E-Mail sind gefüllt. Mindestens eines der beiden verbinden.', intg_preview_skipped:'Nicht im Muster: {fields}', intg_preview_deal:'Ein Deal wird in {pipeline} angelegt, Phase {stage}.', intg_preview_name_from_email:'{email} (die E-Mail dient als Name)', intg_preview_empty:'nicht gefüllt', intg_log_error:'Abgelehnt',
    // Bis zu fünf benannte Lead-Webhooks pro Arbeitsbereich (LEAD_WEBHOOK_CHANGES Parts 1 und 6)
    intg_webhooks_title:'Deine Webhooks', intg_webhooks_hint:'Bis zu fünf, jeder mit eigener URL, Feldzuordnung und Auto-Deal-Einstellungen. Wähle einen zum Bearbeiten.',
    intg_webhook_default_hint:'Buchungen aus Cal.com oder Calendly, aus denen ein neuer Kontakt entsteht, nutzen Pipeline, Phase und Zuständigkeit des ersten Webhooks.',
    intg_webhook_name_label:'Name des Webhooks', intg_webhook_name_hint:'Nur ein Label fürs Team — es erscheint bei jedem Lead dieses Webhooks unter Letzte Leads.',
    intg_webhook_name_ph:'z. B. Facebook-Leads', intg_webhook_untitled:'Unbenannter Webhook',
    intg_btn_add_webhook:'Webhook hinzufügen', intg_add_webhook_max:'Alle {n} Webhooks sind belegt',
    intg_btn_delete_webhook:'Webhook löschen', intg_confirm_delete_webhook:'{name} löschen? Leads an seine URL werden abgelehnt. Das lässt sich nicht rückgängig machen.',
    intg_msg_webhook_deleted:'Webhook gelöscht',
    intg_last_webhook_hint:'Der letzte Webhook lässt sich nicht löschen — schalte ihn stattdessen aus.',
    intg_err_last_webhook:'Der letzte Webhook lässt sich nicht löschen. Schalte ihn stattdessen aus.',
    intg_err_limit:'Ein Arbeitsbereich kann höchstens fünf Lead-Webhooks haben.',
    intg_err_name_taken:'Ein anderer Webhook hat bereits diesen Namen.',
    intg_err_invalid_name:'Gib dem Webhook einen Namen mit 1 bis 60 Zeichen.',
    intg_err_generic:'Etwas ist schiefgelaufen. Versuche es erneut.',
    intg_log_filter_label:'Webhook', intg_log_all_webhooks:'Alle Webhooks', intg_webhook_deleted:'Gelöschter Webhook',
    // Login-Seite (2026-10-06) — unpersönlich formuliert, damit sie neben den App-Texten besteht
    au_headline:'Vom ersten Lead bis zum unterschriebenen Vertrag – auf einem Board.',
    au_lede:'Upgrads CRM bündelt Pipeline, Kontakte, Aufgaben und Team-Chat in einem Arbeitsbereich. So sieht jeder im Team, was als Nächstes zählt.',
    au_pt_pipe_t:'Die Pipeline im Blick', au_pt_pipe_d:'Deals per Drag-and-drop durch die Phasen ziehen – mit Wert, Dringlichkeit und Forecast je Phase.',
    au_pt_contacts_t:'Kontakte mit Kontext', au_pt_contacts_d:'Notizen, Anrufe, E-Mails und WhatsApp: die ganze Historie eines Kontakts an einem Ort, nach Deal filterbar.',
    au_pt_team_t:'Ein Team, jede Zeitzone', au_pt_team_d:'Aufgaben, Kalender und Chat im selben Arbeitsbereich. Jeder Termin erscheint in der Ortszeit des Betrachters.',
    au_switch_q_signup:'Noch kein Konto?', tab_signup:'Konto erstellen', au_switch_q_login:'Bereits ein Konto?', tab_login:'Anmelden',
    au_title_login:'Willkommen zurück', au_sub_login:'Anmelden und direkt weiterarbeiten.',
    au_lbl_email:'E-Mail-Adresse', lbl_password:'Passwort', auth_forgot:'Passwort vergessen?', auth_show:'Passwort anzeigen', auth_hide:'Passwort verbergen',
    btn_login:'Anmelden', auth_logging_in:'Anmeldung läuft…',
    au_title_signup:'Konto erstellen', au_sub_signup:'Einen neuen Arbeitsbereich anlegen oder dem Team mit einem Einladungscode beitreten.',
    auth_mode_create:'Neuen Arbeitsbereich anlegen', auth_mode_join:'Bestehendem Arbeitsbereich beitreten',
    lbl_workspace_name:'Name des Arbeitsbereichs', ph_workspace_name:'z. B. Vertrieb Nord',
    auth_platform_code:'Plattform-Einladungscode', auth_platform_code_help:'Wird vom Plattform-Administrator vergeben und ist für einen neuen Arbeitsbereich erforderlich.', ph_platform_code:'Code einfügen',
    auth_ws_code:'Einladungscode des Arbeitsbereichs', ph_ws_code:'Code einfügen',
    lbl_your_name:'Vollständiger Name', auth_pw_min:'Mindestens 6 Zeichen.', btn_create_account:'Konto erstellen',
    au_title_forgot:'Passwort zurücksetzen', au_sub_forgot:'Der Link zum Zurücksetzen geht an die hinterlegte E-Mail-Adresse.',
    auth_copy_link:'Link zum Zurücksetzen:', btn_send_reset:'Link senden', auth_back_login:'Zurück zur Anmeldung',
    au_title_reset:'Neues Passwort festlegen', au_sub_reset:'Mindestens 6 Zeichen.', auth_new_password:'Neues Passwort', lbl_confirm_password:'Passwort bestätigen', btn_set_password:'Passwort speichern',
    au_title_picker:'Arbeitsbereich wählen', au_sub_picker:'Dieses Konto gehört zu mehreren Arbeitsbereichen. Welcher soll geöffnet werden?',
    // the master CRM (MASTER_ACCESS_CHANGES Parts 3–4)
    au_title_picker_master:'Plattform-Zugang', au_sub_picker_master:'Jeder Arbeitsbereich öffnet sich als sein Inhaber. Jeder Besuch wird protokolliert.',
    au_back_console:'Zurück zur Admin-Konsole',
    master_label:'Plattform-Zugang:', master_as:'geöffnet als', master_all:'Alle Arbeitsbereiche', master_end:'Beenden',
    au_title_join:'Arbeitsbereich beitreten', au_sub_join:'Den Einladungscode vom Inhaber oder Admin des Arbeitsbereichs eingeben.', btn_join_workspace:'Beitreten', btn_back:'Zurück',
    auth_pw_updated:'Passwort aktualisiert. Jetzt mit dem neuen Passwort anmelden.', auth_pw_mismatch:'Die Passwörter stimmen nicht überein.', auth_code_required:'Bitte den Einladungscode eingeben.',
    auth_err_invalid:'E-Mail-Adresse oder Passwort ist nicht korrekt.', auth_err_limit:'Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen.',
    auth_retry_in:'Erneut versuchen in %s s', auth_fails_hint:'Fünf Fehlversuche. Vielleicht hilft ein neues Passwort.', auth_fails_link:'Passwort zurücksetzen',
    // Part 45 — German sweep: analytics
    an_show_chart:'Diagramm anzeigen', an_show_table:'Datentabelle anzeigen', an_kpi_open_pipeline:'Offene Pipeline',
    an_kpi_won_value:'Gewonnener Wert', an_win_rate:'Abschlussquote', an_kpi_new_deals:'Neue Deals',
    an_kpi_avg_deal_size:'Ø Deal-Größe', an_kpi_total_contacts:'Kontakte gesamt', an_kpi_total_deals:'Deals gesamt',
    an_period_label:'Letzte {n} Monate ({from} bis {to})', an_prev_period:'Vorperiode', an_no_prior_period:'Keine Vorperiode',
    an_no_change_vs:'Keine Änderung ggü. {vs}', an_vs:'ggü. {vs}', an_snapshot:'Aktueller Stand',
    an_one_open_deal:'1 offener Deal', an_n_open_deals:'{n} offene Deals', an_closed_won:'Gewonnen abgeschlossen',
    an_won_lost:'{w} gewonnen, {l} verloren', an_set_won_lost:'Gewonnen- und Verloren-Phasen festlegen', an_not_configured:'Nicht konfiguriert',
    an_one_deal:'1 Deal', an_in_workspace:'In diesem Arbeitsbereich', an_new_this_month:'+{n} in diesem Monat',
    an_key_metrics_aria:'Kennzahlen', an_kpi_fill:'Änderungen vergleichen die letzten {n} Monate mit den {n} Monaten davor.', an_aria_nothing_decided:'noch nichts entschieden',
    an_aria_win_rate:'Abschlussquote {rate} %', an_rate_tip:'{rate} % gewonnen · {won} von {decided} entschieden · {created} erstellt', an_rate_chart_aria:'Abschlussquote pro Monat, Liniendiagramm',
    an_rate_empty_title:'Noch nichts entschieden', an_rate_empty_sub:'Ein Monat bekommt eine Abschlussquote, sobald seine Deals eine Gewonnen- oder Verloren-Phase erreichen. Lege unter „Kennzahlen konfigurieren“ fest, welche Phasen als gewonnen oder verloren zählen.', an_col_month:'Monat',
    an_col_decided:'Entschieden', an_nothing_decided:'Nichts entschieden', an_rate_title:'Abschlussquote pro Monat',
    an_rate_sub:'Deals nach Erstellungsmonat · Anteil der entschiedenen Deals, die gewonnen wurden · letzte {n} Monate', an_fn_row_title:'{name}: {reached} erreicht, {now} aktuell in dieser Phase, {value} in Phase', an_fn_conv:'{pct} % gehen weiter zu {next}',
    an_fn_lost_text:'{n} verloren · {pct} % aller Deals in diesem Zeitraum', an_col_reached:'Erreicht', an_col_conversion:'Konversion',
    an_col_in_stage_now:'Aktuell in Phase', an_value_in_stage:'Wert in Phase', an_funnel_title:'Pipeline-Funnel',
    an_funnel_sub:'Deals aus den letzten {n} Monaten, nach erreichter Phase', an_funnel_empty_title:'Keine Pipeline für den Funnel', an_funnel_empty_sub:'Lege eine Pipeline mit Phasen an, dann erscheint ihr Funnel hier.',
    an_owner_row_title:'{name}: {deals} Deals, {open} offen, {won} gewonnen, {lost} verloren', an_owner_empty_title:'Keine Deals in diesem Zeitraum', an_owner_empty_sub:'Hier zählen Deals aus den letzten {n} Monaten, je zuständiger Person.',
    an_open:'Offen', an_won:'Gewonnen', an_lost:'Verloren',
    an_owner_card_title:'Deals nach Zuständigkeit', an_owner_card_sub:'Erstellt in den letzten {n} Monaten', an_open_deal_aria:'Deal {title} öffnen',
    an_top_empty_title:'Keine offenen Deals', an_top_empty_sub:'Laufende Deals erscheinen hier, die größten zuerst.', an_top_title:'Größte offene Deals',
    an_top_sub:'Die größten laufenden Deals', an_view_all_deals:'Alle Deals anzeigen', an_showing_top:'Top {n} von {total} offenen Deals angezeigt',
    an_open_value:'Offener Wert', an_wl_empty_title:'Noch keine Deal-Ergebnisse', an_wl_empty_sub:'Lege unter „Kennzahlen konfigurieren“ fest, welche Phasen als gewonnen und verloren zählen, dann füllt sich das hier.',
    an_col_outcome:'Ergebnis', an_col_share:'Anteil', an_by_pipeline:'Nach Pipeline',
    an_wl_title:'Gewonnen und verloren', an_wl_sub:'Jeder Deal nach Ergebnis, Stand jetzt', an_trend_contacts:'Neue Kontakte',
    an_trend_deals:'Neue Deals', an_trend_value:'Deal-Wert', an_drag_reorder:'Zum Neuanordnen ziehen',
    an_view_line:'Linie', an_view_bar:'Balken', an_view_detail:'Detail',
    an_opt_none_value:'Keine — Wertkennzahlen ausblenden', an_opt_deal_value_builtin:'Deal-Wert (integriert)', an_err_stage_both:'Eine Phase kann nicht gleichzeitig Gewonnen und Verloren sein.',
    // Part 45 — German sweep: calendar-chat
    cal_all_day:'Ganztägig', cal_upcoming:'Anstehend', cal_next_7_days:'Heute und die nächsten 7 Tage',
    cal_nothing_scheduled:'Nichts geplant', cal_nothing_matches:'In den nächsten 7 Tagen passt nichts zu den Filtern.', cal_nothing_next_7:'In den nächsten 7 Tagen ist nichts geplant.',
    cal_add_event:'Termin hinzufügen', cal_prev_month:'Vorheriger Monat', cal_next_month:'Nächster Monat',
    cal_prev_week:'Vorherige Woche', cal_next_week:'Nächste Woche', cal_legend:'Legende',
    cal_show_day:'Ganzen Tag anzeigen', cal_add_on_day:'An diesem Tag hinzufügen', cal_add_on_date:'Hinzufügen am {date}',
    cal_n_more:'+{n} weitere', cal_week_range:'{from} bis {to} {year}', cal_events_in_one:'{n} Termin im {label}',
    cal_events_in_many:'{n} Termine im {label}', cal_events_week_one:'{n} Termin diese Woche', cal_events_week_many:'{n} Termine diese Woche',
    cal_gone:'Dieser Eintrag ist nicht mehr da.', cal_err_save:'Das wurde nicht gespeichert. Bitte erneut versuchen.', cal_past:'Vergangen',
    cal_when:'Wann', cal_added_by:'Hinzugefügt von', cal_unknown:'Unbekannt',
    cal_mark_done:'Als erledigt markieren', cal_no_details:'Keine Details.', cal_entered_as:'(eingegeben als {time} {tz})',
    cal_nothing_this_day:'An diesem Tag ist nichts geplant.', cal_not_done:'Noch nicht erledigt', chat_no_one_online:'Niemand online',
    chat_online:'Online:', chat_err_load:'Nachrichten konnten nicht geladen werden.', chat_empty:'Noch keine Nachrichten. Sag deinem Team Hallo!',
    chat_err_loading:'Fehler beim Laden der Nachrichten.', chat_loading:'Lädt…', chat_you:'Du',
    chat_ago_m:'vor {n} Min.', notif_by:'Von {name}', notif_caught_up:'Alles auf dem neuesten Stand!',
    notif_meeting_booked:'Termin gebucht', notif_meeting_moved:'Termin verschoben', notif_meeting_cancelled:'Termin abgesagt', notif_meeting_failed:'Termin nicht gebucht',
    notif_notetaker_done:'Notetaker-Notizen sind da', notif_notetaker_failed:'Notetaker konnte nicht aufnehmen',
    notif_appear_here:'Benachrichtigungen erscheinen hier.',
    // Part 45 — German sweep: core
    core_network_error:'Netzwerkfehler', core_server_error:'Serverfehler ({status})', core_confirm:'Bestätigen',
    core_supplier:'Lieferant', core_search:'Suche', core_wa_default:'Hallo {{name}}, ',
    lbl_date:'Datum', lbl_time:'Uhrzeit',
    // Part 45 — German sweep: detail-views
    dv_supplier_one:'Lieferant', dv_object_one:'Objekt', dv_objects_many:'Objekte',
    dv_due_today:'Heute fällig', dv_due_today_at:'Heute fällig um {time}', dv_due_tomorrow:'Morgen fällig',
    dv_due_tomorrow_at:'Morgen fällig um {time}', dv_due_in_days:'In {n} Tagen', dv_due_in_days_at:'In {n} Tagen um {time}',
    dv_overdue_one:'1 Tag überfällig', dv_overdue_n:'{n} Tage überfällig', dv_deal_title_ph:'Zum Beispiel Mehrfamilienhaus Köln, Finanzierung',
    dv_contact_help:'Ermöglicht Anruf, E-Mail und WhatsApp.', dv_none:'Keiner', dv_supplier_help:'Notar, Gutachter oder Partner.',
    dv_edit_deal:'Deal bearbeiten', dv_new_deal:'Neuer Deal', dv_create_deal:'Deal erstellen',
    dv_err_deal_title:'Gib einen Deal-Titel ein.', dv_err_title_len:'Höchstens 140 Zeichen.', dv_err_value:'Gib eine Zahl ab 0 ein.',
    dv_err_value_min:'Mindestens 0.', dv_deal_updated:'Deal aktualisiert', dv_deal_created:'Deal erstellt',
    dv_deal_gone:'Dieser Deal existiert nicht mehr.', dv_edit_aria:'{what} bearbeiten', dv_no_contact_deal:'Kein Kontakt mit diesem Deal verknüpft',
    dv_edit_title_aria:'Titel bearbeiten: {title}', dv_created_ago:'Erstellt {when}', dv_more_actions:'Weitere Aktionen',
    dv_deal_stage_aria:'Deal-Phase', dv_current_stage:'Aktuelle Phase: {s}', dv_move_to_stage:'Nach {s} verschieben',
    dv_deal_value:'Deal-Wert', dv_change_stage:'Phase ändern', dv_stage_pos:'Phase {a} von {b}',
    dv_shown_on_board:'Auf dem Board sichtbar', dv_change_owner:'Zuständigkeit ändern', dv_last_activity:'Letzte Aktivität',
    dv_never:'Nie', dv_one_logged_activity:'1 erfasste Aktivität', dv_n_logged_activities:'{n} erfasste Aktivitäten',
    dv_tab_overview:'Übersicht', dv_tab_activity:'Aktivität', dv_deal_sections:'Deal-Bereiche',
    dv_next_tasks:'Nächste Aufgaben', dv_view_all:'Alle anzeigen', dv_no_open_tasks:'Keine offenen Aufgaben.',
    dv_latest_activity:'Neueste Aktivität', dv_no_activity_yet_dot:'Noch keine Aktivität.', dv_no_activity_yet:'Noch keine Aktivität',
    dv_log_activity:'Aktivität erfassen', dv_hint_no_contact_overview:'Mit diesem Deal ist kein Kontakt verknüpft. Verknüpfe einen über die Kontakt-Karte, um Anrufe, E-Mails und Nachrichten zu erfassen.', dv_hint_link_call:'Mit diesem Deal ist kein Kontakt verknüpft. Verknüpfe einen, um einen Anruf zu erfassen.',
    dv_hint_link_email:'Mit diesem Deal ist kein Kontakt verknüpft. Verknüpfe einen, um eine E-Mail zu erfassen.', dv_hint_link_whatsapp:'Mit diesem Deal ist kein Kontakt verknüpft. Verknüpfe einen, um eine Nachricht zu erfassen.', dv_open_dialer:'Anrufen',
    dv_to_whom:'An {who}', dv_open_mail:'E-Mail-Programm öffnen', dv_open_whatsapp:'WhatsApp öffnen',
    dv_logged_other_deal:'Bei einem anderen Deal dieses Kontakts erfasst', dv_other_deal:'Anderer Deal', dv_by_name:'von {name}',
    dv_activity_type:'Aktivitätstyp', dv_compose_text_lbl:'{type}-Text', dv_logged_as:'Erfasst als {user}.',
    dv_logged_as_on:'Erfasst als {user} bei {contact}.', dv_ctrl_enter:'Strg+Enter speichert.', dv_tlonly_on_title:'Zeigt Notizen zu diesem Deal und ungebundene Kontakt-Notizen. Klicken zeigt alle Notizen des Kontakts.',
    dv_tlonly_off_title:'Notizen zu diesem Deal plus Kontakt-Notizen ohne Deal-Bezug', dv_show_all_notes:'Alle Notizen anzeigen', dv_this_deal_only:'Nur dieser Deal',
    dv_one_entry:'1 Eintrag', dv_n_entries:'{n} Einträge', dv_no_entries_type:'Keine Einträge dieses Typs',
    dv_choose_type_or_clear:'Wähle einen anderen Typ oder setze den Filter zurück.', dv_log_to_start_deal:'Erfasse einen Anruf, eine E-Mail oder eine Notiz, um die Historie dieses Deals zu beginnen.', dv_link_contact_first:'Verknüpfe zuerst einen Kontakt mit diesem Deal.',
    dv_clear_filter:'Filter zurücksetzen', dv_new_task:'Neue Aufgabe', dv_task_title_ph:'Was ist zu tun?',
    dv_set_due:'Fälligkeit setzen', dv_due_date:'Fälligkeitsdatum', dv_time:'Uhrzeit',
    dv_n_open:'{n} offen', dv_n_done:'{n} erledigt', dv_tasks_linked_deal:'Mit diesem Deal verknüpfte Aufgaben',
    dv_no_tasks_deal:'Keine Aufgaben mit diesem Deal verknüpft', dv_no_tasks_deal_sub:'Lege eine Aufgabe an, um den nächsten Schritt festzuhalten, zum Beispiel einen Rückruf oder eine Unterlagenanfrage.', dv_details:'Details',
    dv_edit_all:'Alles bearbeiten', dv_change_x:'{x} ändern', dv_add_x:'{x} hinzufügen',
    dv_remove_x:'{x} entfernen', dv_x_set_to:'{x} auf {name} gesetzt', dv_x_removed:'{x} entfernt',
    dv_unlink_x:'Verknüpfung mit {name} lösen', dv_no_x_linked:'Kein {x} verknüpft', dv_no_xs_linked:'Keine {x} verknüpft',
    dv_link_object_sub:'Verknüpfe {many}, die zu diesem Deal gehören.', dv_add_objects_first:'Lege zuerst {many} auf der Seite „{page}“ an.', dv_no_contact_linked:'Kein Kontakt verknüpft',
    dv_link_contact_sub:'Verknüpfe einen Kontakt, um aus diesem Deal heraus anzurufen, zu mailen oder zu schreiben.', dv_add_contact:'Kontakt hinzufügen', dv_supplier_empty_sub:'Notar, Gutachter oder Finanzierungspartner für diesen Deal.',
    dv_deal_summary:'Deal-Übersicht', dv_title_updated:'Titel aktualisiert', dv_value_updated:'Wert aktualisiert',
    dv_urgency_updated:'Dringlichkeit aktualisiert', dv_moved_pipeline:'Nach {p} verschoben, Phase auf {s} zurückgesetzt', dv_none_stage:'keine',
    dv_x_updated:'{x} aktualisiert', dv_field:'Feld', dv_delete_entry_q:'Diesen Eintrag löschen?',
    dv_delete_entry_deal_msg:'Der Eintrag wird aus der Aktivitätshistorie dieses Deals entfernt.', dv_delete_entry_msg:'Der Eintrag wird aus der Aktivitätshistorie entfernt.', dv_entry_deleted:'Eintrag gelöscht',
    dv_delete_deal_msg:'Der Deal wird aus allen Pipelines entfernt. Verknüpfte Aktivitäten und Aufgaben bleiben im Arbeitsbereich.', dv_copy_suffix:'{title} (Kopie)', dv_deal_duplicated:'Deal dupliziert',
    dv_duplicate:'Duplizieren', dv_err_task_title:'Gib einen Aufgabentitel ein.', dv_task_added:'Aufgabe hinzugefügt',
    dv_owner_updated:'Zuständigkeit aktualisiert', dv_all_types:'Alle Typen', dv_x_linked:'{x} verknüpft',
    dv_x_unlinked:'Verknüpfung mit {x} gelöst', dv_contact_gone:'Dieser Kontakt existiert nicht mehr.', dv_email_x_aria:'E-Mail an {name}',
    dv_send_email:'E-Mail senden', dv_call_x_aria:'{name} anrufen', dv_logged_on_deal:'Bei diesem Deal erfasst',
    dv_mark_done:'{title} als erledigt markieren', dv_mark_not_done:'{title} als nicht erledigt markieren', dv_x_information:'{x}-Informationen',
    dv_click_value_hint:'Wert anklicken zum Bearbeiten, Enter speichert, Esc bricht ab', dv_ct_show_all:'Alle Angaben anzeigen', dv_ct_show_less:'Weniger Angaben anzeigen', dv_no_activity_logged:'Noch keine Aktivität erfasst.', dv_log_first:'Erste Interaktion erfassen',
    dv_no_open_tasks_for:'Dieser {noun} hat keine offenen Aufgaben.', dv_activity_details:'Details zur Aktivität', dv_ph_note_about:'Notiz zu {name} schreiben…',
    dv_ph_discussed:'Was wurde besprochen oder vereinbart?', dv_activity_timeline:'Aktivitätsverlauf', dv_filter_activity:'Aktivitäten filtern',
    dv_filter_note:'Notizen', dv_filter_call:'Anrufe', dv_filter_email:'E-Mails',
    dv_filter_whatsapp:'WhatsApp-Nachrichten', dv_filter_meeting:'Termine', dv_filter_hubspot:'HubSpot', dv_no_activity_type:'Keine Aktivität dieses Typs', dv_choose_type_above:'Wähle oben einen anderen Typ.',
    dv_log_to_start_contact:'Erfasse eine Notiz, einen Anruf oder eine E-Mail, um den Verlauf zu beginnen.', dv_one_deal:'1 Deal', dv_total_value:'Gesamtwert',
    dv_deals_linked_here:'Verknüpfte Deals erscheinen hier.', dv_no_tasks_yet:'Noch keine Aufgaben', dv_tasks_linked_here:'Verknüpfte Aufgaben erscheinen hier.',
    dv_one_deal_total:'1 Deal insgesamt', dv_n_deals_total:'{n} Deals insgesamt', dv_no_deals:'Keine Deals',
    dv_n_more:'+ {n} weitere', dv_last_contact_when:'Letzter Kontakt: {when}', dv_no_phone:'Keine Telefonnummer hinterlegt',
    dv_no_email:'Keine E-Mail-Adresse hinterlegt', dv_err_name:'Gib einen Namen ein.', dv_err_email:'Gib eine gültige E-Mail-Adresse ein.',
    dv_err_email_not_saved:'Nicht gespeichert. Gib eine gültige E-Mail-Adresse ein.', dv_copy_email:'E-Mail kopieren', dv_email_copied:'E-Mail kopiert',
    dv_copy_phone:'Telefonnummer kopieren', dv_phone_copied:'Telefonnummer kopiert', dv_delete_noun:'{noun} löschen',
    dv_delete_noun_q:'{noun} wirklich löschen?', dv_delete_contact_msg:'Die zugehörigen Aktivitäten werden mitgelöscht. Das kann nicht rückgängig gemacht werden.', dv_noun_deleted:'{noun} gelöscht',
    dv_description:'Beschreibung', dv_optional_details:'Optionale Details', dv_project:'Projekt',
    dv_list:'Liste', dv_set_due_time:'Fälligkeit mit Uhrzeit setzen', dv_due_hint:'Aus bedeutet keine Fälligkeit. An startet mit heute, in drei Stunden.',
    dv_time_hint:'Mit Uhrzeit erscheint sie im Stundenraster des Kalenders.', dv_create_task:'Aufgabe erstellen', dv_task_created:'Aufgabe erstellt',
    dv_task_gone:'Diese Aufgabe existiert nicht mehr.', dv_complete_task:'Aufgabe erledigen', dv_task_title_aria:'Aufgabentitel',
    dv_has_due:'Hat eine Fälligkeit', dv_add_description:'Beschreibung hinzufügen', dv_task_details:'Aufgabendetails',
    dv_err_title_empty:'Der Titel darf nicht leer sein. Der vorherige Titel wurde wiederhergestellt.', dv_title_saved:'Titel gespeichert', dv_entered_as:'(eingegeben als {time} {tz})',
    dv_due_set:'Fälligkeit gesetzt: {d}', dv_due_removed:'Fälligkeit entfernt', dv_status_updated:'Status aktualisiert',
    dv_priority_updated:'Priorität aktualisiert', dv_assignee_updated:'Zuständigkeit aktualisiert', dv_due_updated:'Fälligkeit aktualisiert',
    dv_time_updated:'Uhrzeit aktualisiert', dv_description_saved:'Beschreibung gespeichert', dv_list_updated:'Liste aktualisiert',
    dv_deal_link_updated:'Deal-Verknüpfung aktualisiert', dv_contact_updated:'Kontakt aktualisiert', dv_delete_task_msg:'Die Teilaufgaben werden mitgelöscht. Das kann nicht rückgängig gemacht werden.',
    dv_n_of_done:'{d} von {n} erledigt', dv_delete_subtask_aria:'Teilaufgabe {title} löschen', dv_no_subtasks:'Noch keine Teilaufgaben.',
    dv_add_subtask_ph:'Teilaufgabe hinzufügen', dv_new_subtask:'Neue Teilaufgabe', dv_subtask_deleted:'Teilaufgabe gelöscht',
    // Part 45 — German sweep: guide-import-auth
    gd_welcome_title:'Willkommen in deinem CRM!', gd_welcome_body:'Diese kurze Tour führt dich durch die wichtigsten Funktionen. Nutze die Pfeile, um zwischen den Schritten zu wechseln, oder überspringe sie jederzeit. Über den <strong>?</strong>-Button in der Seitenleiste kannst du sie neu starten.', gd_sidebar_title:'Navigation in der Seitenleiste',
    gd_sidebar_body:'Über die Seitenleiste bewegst du dich durch die App. <strong>Arbeitsbereich</strong> enthält deine Kerndaten — Deals, Kontakte, Lieferanten und Aufgaben. Unter <strong>Werkzeuge</strong> findest du Aktivitäten, Objekte, Board und Analysen.', gd_deals_title:'Deals', gd_deals_body:'Das ist deine Pipeline. Deals wandern mit ihrem Fortschritt durch die Phasen. Du kannst sie als Kanban-Board oder als Tabelle anzeigen.',
    gd_add_deal_title:'Einen Deal anlegen', gd_add_deal_body:'Klicke auf <strong>+ Deal hinzufügen</strong>, um einen neuen Deal anzulegen. Gib ihm einen Titel, ordne ihn einer Pipeline und Phase zu, setze einen Wert und weise ihn einem Teammitglied zu.', gd_contacts_title:'Kontakte',
    gd_contacts_body:'Kontakte sind die Personen und Unternehmen, mit denen du arbeitest. Jeder Kontakt kann mit Deals verknüpft werden, und zu jedem lassen sich Aktivitäten erfassen.', gd_add_contact_title:'Einen Kontakt anlegen', gd_add_contact_body:'Klicke auf <strong>+ Kontakt hinzufügen</strong>, um eine Person oder ein Unternehmen anzulegen. Du kannst eigene Felder wie Branche, Notizen oder beliebige andere Daten ergänzen, die für deinen Arbeitsablauf wichtig sind.',
    gd_link_contact_title:'Einen Kontakt mit einem Deal verknüpfen', gd_link_contact_body:'Beim Anlegen oder Bearbeiten eines Deals verknüpfst du über das Feld <strong>Kontakt</strong> einen Kontakt damit. Öffne einen Deal, klicke in das Kontakt-Suchfeld und wähle aus deiner Kontaktliste.', gd_listings_title:'Objekte',
    gd_listings_body:'Objekte sind zusätzliche Einträge — Immobilien, Produkte, Projekte oder alles, was du neben Deals und Kontakten im Blick behalten willst.', gd_link_listing_title:'Ein Objekt mit einem Deal verknüpfen', gd_link_listing_body:'In jedem Deal liegt der Bereich <strong>Objekte</strong> unter dem Kontakt-Panel. Wähle ein Objekt aus der Liste und klicke auf <strong>Hinzufügen</strong>, um es zu verknüpfen; mit <strong>×</strong> auf einer Karte löst du die Verknüpfung.',
    gd_settings_title:'Einstellungen', gd_settings_body:'In den Einstellungen passt du den Arbeitsbereich an — Pipelines, eigene Felder, Teammitglieder und mehr. Du öffnest sie über das Zahnrad-Symbol unten in der Seitenleiste.', gd_contact_fields_title:'Kontaktfelder hinzufügen',
    gd_contact_fields_body:'Öffne in den Einstellungen den Tab <strong>Kontakte</strong>. Unter <em>Benutzerdefinierte Felder</em> klickst du auf <strong>+ Hinzufügen</strong>, um ein neues Feld anzulegen — Text, Zahl, Datum, Auswahlliste und mehr.', gd_deal_fields_title:'Deal-Felder hinzufügen', gd_deal_fields_body:'Öffne in den Einstellungen den Tab <strong>Deals</strong>. Unter <em>Deal-Felder</em> klickst du auf <strong>+ Hinzufügen</strong>, um jedem Deal zusätzliche Eigenschaften zu geben — etwa Deal-Typ, Priorität oder Abschlusswahrscheinlichkeit.',
    gd_done_title:'Alles bereit!', gd_done_body:'Das waren die Grundlagen. Erkunde den Rest in deinem Tempo — und denk daran: Über den <strong>?</strong>-Button in der Seitenleiste kannst du diese Tour jederzeit neu öffnen. Viel Erfolg!', gd_next:'Weiter',
    gd_finish:'Fertig', imp_admin_no_invites:'Noch keine Einladungscodes. Klicke auf + Generieren, um einen zu erstellen.', imp_admin_used:'Verwendet · {name}',
    imp_admin_available:'Verfügbar', imp_admin_confirm_delete:'Diesen Einladungscode löschen?', imp_no_contacts_export:'Keine Kontakte zum Exportieren.',
    imp_opt_no_pipelines:'— Keine Pipelines verfügbar —', imp_opt_select_pipeline:'— Pipeline wählen —', imp_opt_default_assignee:'— Standard oder nicht zugewiesen —',
    imp_opt_auto_stage:'— Automatisch (erste Phase) —', imp_err_csv_rows:'Die CSV braucht eine Kopfzeile und mindestens eine Datenzeile.', imp_rows_detected_one:'{n} Zeile erkannt — ordne jede Spalte einem CRM-Feld zu.',
    imp_rows_detected_many:'{n} Zeilen erkannt — ordne jede Spalte einem CRM-Feld zu.', imp_first_name:'Vorname', imp_last_name:'Nachname',
    imp_name_required:'Name *', imp_opt_skip:'— Nicht importieren —', imp_group_contact_fields:'Kontaktfelder',
    imp_group_new_field:'Neues Feld', imp_opt_create_field:'Als eigenes Feld anlegen…', imp_ph_field_name:'Feldname',
    imp_err_map_split_name:'Beim Aufteilen des Namens muss mindestens „Vorname“ oder „Nachname“ zugeordnet sein.', imp_err_map_name:'Ordne vor dem Import eine Spalte dem Feld „Name“ zu.', imp_importing:'Wird importiert…',
    imp_done_one:'{n} Kontakt erfolgreich importiert.', imp_done_many:'{n} Kontakte erfolgreich importiert.', imp_deals_created_one:'{n} Deal angelegt.',
    imp_deals_created_many:'{n} Deals angelegt.', ws_loading:'Lädt…', ws_load_error:'Arbeitsbereiche konnten nicht geladen werden.',
    ws_active:'Aktiv', ws_current:'Gerade geöffnet', ws_switch:'Wechseln',
    ws_add_title:'Arbeitsbereich hinzufügen', ws_join_or_create:'Beitreten oder erstellen', ws_get_started:'Loslegen',
    intg_step_paste_url:'Füge deine Webhook-URL ein (aus dem Feld oben kopieren).', intg_make_step1:'Erstelle in Make.com ein neues Szenario. Füge einen Trigger hinzu — z. B. <strong>Facebook Lead Ads → Watch leads</strong> oder <strong>New lead</strong> oder eine beliebige andere Lead-Quelle.', intg_make_step2:'Füge das Modul <strong>HTTP → Make a request</strong> hinzu. Authentifizierung: <strong>No authentication</strong>. Methode: <code>POST</code>.',
    intg_make_step4:'Body type: <code>Raw</code> · Content-Type: <code>application/json</code>.', intg_make_step5:'Füge den JSON-Body unten in das Feld Body ein.', intg_make_step6:'Klicke für jeden Wert der Form <code>{{1.field_name}}</code> in Make auf diesen Wert und wähle das passende Feld aus deinem Trigger-Modul (Modul 1). Die <code>1</code> ist die Modulnummer; der Teil nach dem Punkt ist der Feldname aus der Ausgabe deines Triggers.',
    intg_make_step7:'Speichern und aktivieren.', intg_make_note:'Jeder Wert wie <code>{{1.full_name}}</code> ist eine <strong>Make-Variable</strong>. Klicke im Body-Feld des HTTP-Moduls auf die Stelle des Werts und wähle über die Variablenauswahl von Make die passende Ausgabe deines Trigger-Moduls, statt sie von Hand einzutippen.', intg_make_json_label:'JSON-Body — in das HTTP-Modul von Make einfügen',
    intg_zapier_step1:'Erstelle einen neuen Zap. Trigger: z. B. <strong>Facebook Lead Ads → New Lead</strong> oder eine beliebige Lead-Quelle.', intg_zapier_step2:'Füge eine Aktion hinzu: <strong>Webhooks by Zapier → POST</strong>. Authentifizierung: <strong>No authentication</strong>.', intg_zapier_step3:'Füge deine Webhook-URL ein (aus dem Feld oben kopieren). Payload Type: <code>JSON</code>.',
    intg_zapier_step4:'Lege im Abschnitt <strong>Data</strong> eine Zeile pro Feld an. Der Schlüssel links ist fest vorgegeben (z. B. <code>full_name</code>). Klicke für den Wert rechts in das Feld und wähle über die Feldauswahl von Zapier die passenden Daten aus deinem Trigger-Schritt.', intg_zapier_step5:'Testen und veröffentlichen.', intg_zapier_note:'Die Schlüssel links (z. B. <code>full_name</code>) müssen exakt übereinstimmen. Die Werte <strong>nicht von Hand eintippen</strong>: Klicke im Data-Abschnitt von Zapier in das Wertfeld und wähle über das Dropdown die passende Ausgabe deines Trigger-Schritts.',
    intg_zapier_json_label:'Schlüssel/Wert-Paare für Zapier', intg_n8n_step1:'Füge deinen Trigger-Node hinzu (z. B. eine Lead-Quelle) und danach einen <strong>HTTP Request</strong>-Node.', intg_n8n_step2:'Methode: <code>POST</code>. Authentifizierung: <strong>No authentication</strong>.',
    intg_n8n_step4:'Body Content Type: <code>JSON</code>.', intg_n8n_step5:'Füge das JSON unten ein. Jeder Wert wie <code>{{ $json.field_name }}</code> ist ein n8n-Ausdruck — er liest das Feld <code>field_name</code> aus der Ausgabe deines Trigger-Nodes.', intg_n8n_step6:'So findest du den richtigen Feldnamen: Führe deinen Trigger einmal aus, klicke auf die Ausgabe des Trigger-Nodes und sieh dir die dort angezeigten JSON-Schlüssel an. Verwende genau diese Schlüsselnamen in <code>{{ $json.KEY_HERE }}</code>.',
    intg_n8n_step7:'Aktiviere den Workflow.', intg_n8n_note:'Jeder Wert wie <code>{{ $json.full_name }}</code> holt Daten aus deinem Trigger-Node. Ersetze <code>full_name</code> durch den exakten Schlüsselnamen aus der Ausgabe deines Trigger-Nodes. Du kannst Felder direkt aus dem Datenbereich von n8n in den Ausdruckseditor ziehen.', intg_n8n_json_label:'JSON-Body — in den HTTP Request-Node einfügen',
    intg_custom_step1:'Eine <code>POST</code>-Anfrage an die Webhook-URL senden (aus dem Feld oben kopieren). Eine Authentifizierung ist nicht nötig.', intg_custom_step2:'Der Inhalt kann JSON, ein Formular-Post oder ein Multipart-Formular sein. Beliebige Feldnamen funktionieren: nichts muss so heißen wie im Beispiel unten.', intg_custom_step3:'Zum Einrichten auf der Karte des Webhooks <strong>Auf eine Testlieferung warten</strong> drücken und aus dem Tool eine Lieferung senden. Sie bleibt als Muster erhalten und legt keinen Kontakt an.',
    intg_custom_step4:'Unter <strong>Feldzuordnung</strong> für jedes Kontaktfeld den Wert aus dieser Lieferung wählen. Die Vorschau darunter zeigt, was angelegt würde.', intg_custom_step5:'Bei Erfolg lautet die Antwort <code>{"success": true, "contact_id": 42}</code>, bei einer Testlieferung <code>{"success": true, "test": true}</code>.', intg_custom_note:'Das JSON unten ist nur ein Beispiel, das zur aktuellen Zuordnung passt. Ein Tool mit anderen Feldnamen muss nichts ändern: die Namen werden in der Feldzuordnung verbunden.',
    intg_custom_json_label:'JSON-Body', intg_platform_custom:'Eigene Anbindung / API', intg_example_value:'Beispielwert',
    // Part 45 — German sweep: index-html
    html_alt_loading:'Lädt…', html_alt_logo:'CRM-Logo', html_admin_title:'Plattform-Admin',
    html_admin_sub:'Gib dein Admin-Secret ein, um Plattform-Einladungscodes zu verwalten.', html_admin_secret:'Admin-Secret', html_admin_access:'Panel öffnen',
    html_back_to_app:'Zurück zur App', html_admin_invites:'Plattform-Einladungen', html_admin_invites_hint:'Einmalcodes, mit denen jemand bei der Registrierung einen neuen Arbeitsbereich anlegen kann.',
    html_admin_logout:'Vom Admin-Bereich abmelden', html_nav_main:'Hauptnavigation', html_collapse_sidebar:'Seitenleiste einklappen',
    html_click_change_tz:'Klicken, um die Zeitzone zu ändern', html_search:'Suchen', html_help:'Hilfe',
    html_mark_all_read:'Alle als gelesen markieren', html_clear:'Leeren', html_more_actions:'Weitere Aktionen',
    html_pipeline_summary:'Pipeline-Übersicht', html_chat_ph:'Nachricht an dein Team…', html_send:'Senden',
    html_send_message:'Nachricht senden', html_month:'Monat', html_week:'Woche',
    html_year:'Jahr', html_add_event:'Termin hinzufügen', html_add_column:'Spalte hinzufügen',
    html_add_column_title:'Neue Eigenschaft (Spalte) für jedes Objekt hinzufügen', html_task_projects:'Aufgabenprojekte', html_time_range:'Zeitraum',
    html_configure_metrics:'Kennzahlen konfigurieren', html_drag_section:'Ziehen, um den Abschnitt zu verschieben', html_trends:'Trends',
    html_visible_cards:'Sichtbare Kennzahlen-Karten', html_visible_cards_hint:'Wähle, welche Karten in der Übersichtszeile erscheinen.', html_deal_value_field:'Feld für den Deal-Wert',
    html_deal_value_field_hint:'Welches Feld enthält den Deal-Preis? Nur Zahlen- und Währungsfelder erscheinen hier.',
    html_currency:'Währung', html_currency_hint:'So werden Beträge in den Analysen angezeigt.', an_cur_eur:'Euro (€)', an_cur_usd:'US-Dollar ($)', an_cur_gbp:'Britisches Pfund (£)', an_cur_chf:'Schweizer Franken (CHF)', html_won_stages:'Gewonnen-Phasen', html_lost_stages:'Verloren-Phasen',
    html_ph_suppliers:'Lieferanten', html_ph_listings:'Objekte', html_invite_role_aria:'Rolle für den neuen Einladungscode',
    html_ws_sub:'Wechsle zwischen deinen Arbeitsbereichen oder lege einen neuen an.', html_new_workspace:'Neuer Arbeitsbereich', html_join_ws_title:'Arbeitsbereich beitreten',
    html_ws_invite_code:'Einladungscode des Arbeitsbereichs', html_ph_invite_code:'Einladungscode hier einfügen', html_join_ws_btn:'Arbeitsbereich beitreten',
    html_add_ws_title:'Arbeitsbereich hinzufügen', html_join_ws_sub:'Einladungscode vom Inhaber oder Admin eines Arbeitsbereichs eingeben', html_create_ws:'Arbeitsbereich anlegen',
    html_create_ws_sub:'Neu starten mit einem Plattform-Einladungscode', html_create_ws_title:'Neuen Arbeitsbereich anlegen', html_ws_name:'Name des Arbeitsbereichs',
    html_ph_ws_name:'z. B. Acme Vertrieb', html_platform_code:'Plattform-Einladungscode', html_ph_platform_code:'Plattform-Code hier einfügen',
    html_platform_code_help:'Einen Code gibt es im Admin-Panel (yoursite.com/?admin)', html_create_ws_btn:'Arbeitsbereich anlegen', html_confirm_delete:'Löschen bestätigen',
    html_confirm_delete_hint:'Gib zur Bestätigung die Anzahl der Kontakte ein, die du löschen möchtest:', html_ph_eg_5:'z. B. 5', html_act_time_hint:'Ohne Uhrzeit wird ein ganztägiger Eintrag angelegt. Mit Datum erscheint er im Kalender.',
    html_ft_text:'Text', html_ft_email:'E-Mail', html_ft_phone:'Telefon',
    html_ft_number:'Zahl', html_ft_date:'Datum', html_ft_dropdown:'Auswahlliste',
    html_ph_options:'Option A\nOption B\nOption C', html_add_status:'Status hinzufügen', html_add_task_field:'Aufgabenfeld hinzufügen',
    html_new_project:'Neues Projekt', html_new_list:'Neue Liste', html_new_pipeline:'Neue Pipeline',
    html_add_deal_field:'Deal-Feld hinzufügen', html_objf_hint:'Jedes Feld wird zu einer Spalte in der Liste und zu einer Eigenschaft jedes Eintrags.', html_import_title:'Kontakte aus CSV importieren',
    html_import_drop:'CSV hierher ziehen oder', html_import_browse:'Datei wählen', html_import_hint:'Die erste Zeile muss die Spaltenüberschriften enthalten',
    html_import_split_name:'Vorname + Nachname zum Kontaktnamen zusammenführen', html_import_create_deals:'Deals beim Import anlegen', html_import_deals_new:'Für neue Kontakte',
    html_import_deals_updated:'Für aktualisierte Kontakte (optional)', html_opt_select_pipeline:'— Pipeline wählen —', html_import_stage:'Startphase (optional)',
    html_opt_auto_stage:'— Automatisch (erste Phase) —', html_import_assignee:'Zuständig (optional)', html_opt_default_assignee:'— Standard oder nicht zugewiesen —',
    html_import_col_sample:'CSV-Spalte & Beispiel', html_import_maps_to:'Zugeordnetes CRM-Feld', html_import_run:'Kontakte importieren',
    html_done_btn:'Fertig', html_skip_tour:'Tour überspringen', html_next:'Weiter',
    html_search_ph:'Suchen…', html_ft_url:'URL',
    // Part 45 — German sweep: objects-contacts
    obj_listings_fallback:'Objekte', obj_listing_fallback:'Objekt', obj_add_item:'{name} hinzufügen',
    obj_edit_item:'{name} bearbeiten', obj_search_ph:'{name} durchsuchen…', obj_name_label:'Name ({name})',
    obj_no_matches:'Keine Treffer', obj_nothing_matches:'Nichts passt zu „{q}“. Versuche einen anderen Suchbegriff.', obj_add_first:'Lege die ersten {name} an, um alles an einem Ort zu haben.',
    obj_clear_search:'Suche zurücksetzen', obj_add_column:'Spalte hinzufügen', obj_n_of_total_shown:'{a} von {b} angezeigt',
    obj_one_item:'1 Eintrag', obj_n_items:'{n} Einträge', obj_no_extra_fields:'Noch keine zusätzlichen Felder eingerichtet – der Name genügt.',
    obj_delete_q:'{name} löschen?', obj_delete_msg:'Verknüpfungen zu Deals und Kontakten werden mit entfernt. Das lässt sich nicht rückgängig machen.', obj_details:'Details',
    obj_no_details:'Noch keine Details erfasst.', obj_contacts_and:'Kontakte & {name}', obj_link_btn:'Verknüpfen',
    obj_unlink_aria:'Verknüpfung zu {name} lösen', obj_no_people_linked:'Keine Kontakte oder {name} verknüpft.', obj_no_stage:'Keine Phase',
    obj_no_deals_linked:'Keine Deals verknüpft.', obj_all_people_linked:'Alle sind bereits verknüpft.', obj_all_deals_linked:'Alle Deals sind bereits verknüpft.',
    obj_linked:'Verknüpft', obj_unlinked:'Verknüpfung gelöst', obj_field_hint:'Jedes Feld wird zu einer Spalte in {name} und zu einer Eigenschaft jedes Eintrags.',
    obj_delete_column_confirm:'Diese Spalte löschen? Darin gespeicherte Werte werden bei keinem Eintrag mehr angezeigt.', obj_board_empty_title:'Noch kein Miro-Board verknüpft', obj_board_step1:'Öffne {path}.',
    obj_board_step2:'Wähle in Miro {menu} und kopiere den Link.', obj_board_step3:'Füge ihn dort ein und speichere – ab dann zeigt diese Seite das Board.', obj_board_login_hint:'Login-Seite oder 403? Google blockiert die Anmeldung in iframes. Öffne Miro in einem neuen Tab, melde dich an und klicke dann auf „Neu laden“.',
    obj_board_reload:'Neu laden', obj_board_open_miro:'In Miro öffnen', obj_actions_aria:'Aktionen',
    obj_csv_date:'Datum', obj_csv_text:'Text', ct_suppliers_fallback:'Lieferanten',
    ct_showing_range:'{s}–{e} von {n} angezeigt', ct_pagination_aria:'Seitennavigation', ct_prev_page:'Vorherige Seite',
    ct_next_page:'Nächste Seite', ct_bulk_delete_one:'Du bist dabei, 1 Kontakt zu löschen. Das lässt sich nicht rückgängig machen.', ct_bulk_delete_n:'Du bist dabei, {n} Kontakte zu löschen. Das lässt sich nicht rückgängig machen.',
    ct_bulk_confirm_number:'Bitte gib zur Bestätigung die richtige Zahl ({n}) ein.', ct_bulk_delete_error:'Fehler beim Löschen der Kontakte: {error}', md_opt_select:'— Auswählen —',
    md_opt_no_deal:'— Kein Deal —', md_delete_contact_q:'Diesen Kontakt löschen?', cf_err_email_taken:'Ein Kontakt mit dieser E-Mail-Adresse existiert bereits.', cf_err_save:'Der Kontakt wurde nicht gespeichert. Bitte erneut versuchen.', md_delete_contact_msg:'Ihre Aktivitäten werden mit gelöscht. Das lässt sich nicht rückgängig machen.',
    stg_rename_pipeline:'Pipeline umbenennen', stg_new_pipeline:'Neue Pipeline', stg_delete_pipeline_confirm:'Diese Pipeline löschen? Ihre Phasen werden mit gelöscht. Löschen ist nur möglich, solange kein Deal darin liegt.', stg_pipeline_has_deal:'In dieser Pipeline liegt noch 1 Deal. Erst verschieben oder löschen.', stg_pipeline_has_deals:'In dieser Pipeline liegen noch {n} Deals. Erst verschieben oder löschen.', stg_pipeline_not_deleted:'Die Pipeline konnte nicht gelöscht werden.',
    stg_stage_name_prompt:'Name der Phase:', stg_delete_stage_confirm:'Diese Phase löschen? Deals darin verlieren ihre Phase.', stg_edit_deal_field:'Deal-Feld bearbeiten',
    stg_add_deal_field:'Deal-Feld hinzufügen', stg_delete_field_confirm:'Dieses Feld löschen?', stg_delete_field_values_confirm:'Dieses Feld löschen? Gespeicherte Werte gehen verloren.',
    stg_n_opts:'{n} Optionen', stg_kanban_saved:'Kanban-Felder gespeichert.', stg_someone:'jemandem',
    stg_copied_code:'Kopiert: {code}', stg_remove_member_confirm:'{name} aus diesem Arbeitsbereich entfernen? Zugewiesene Kontakte sind danach nicht mehr zugewiesen.', stg_delete_ws_confirm1:'Diesen Arbeitsbereich wirklich löschen? Das lässt sich nicht rückgängig machen. Alle Daten werden dauerhaft gelöscht.',
    stg_delete_ws_confirm2:'Alle Kontakte, Deals, Aufgaben und Nachrichten werden gelöscht. Löschen bestätigen?', stg_edit_status:'Status bearbeiten', stg_add_status:'Status hinzufügen',
    stg_delete_status_confirm:'Diesen Status löschen? Aufgaben behalten ihn, aber er erscheint nicht mehr im Kanban.', stg_edit_task_field:'Aufgabenfeld bearbeiten', stg_add_task_field:'Aufgabenfeld hinzufügen',
    // Cal.com (Integrationen → Cal.com-Reiter; routes/integrations.js /calcom)
    intg_tab_calcom:'Cal.com', intg_pane_calcom:'Cal.com', intg_pane_calcom_hint:'Ein Cal.com-Konto für den ganzen Arbeitsbereich: seine Buchungen landen im Kalender, und aus einem Deal oder Kontakt lässt sich ein Termin buchen.',
    cal_title:'Cal.com-Verbindung', cal_status_none:'Nicht verbunden', cal_status_connected:'Verbunden',
    cal_hint:'Das Cal.com-Konto verbinden, dessen Buchungen dieser Arbeitsbereich sehen soll. Alle im Arbeitsbereich sehen das Konto und seine Buchungen; nur Inhaber und Admins können die Verbindung ändern.',
    cal_readonly_hint:'Nur Inhaber und Admins können Cal.com verbinden oder trennen.',
    cal_key_label:'API-Schlüssel', cal_key_hint:'In Cal.com unter Einstellungen, Entwickler, API-Schlüssel. Der Schlüssel wird verschlüsselt gespeichert und nie wieder angezeigt.', cal_key_ph:'cal_live_…',
    cal_btn_connect:'Verbinden', cal_key_required:'Zuerst den API-Schlüssel einfügen.', cal_none:'Noch kein Cal.com-Konto verbunden.',
    cal_guide_title:'So wird Cal.com verbunden', cal_guide_show:'Anleitung anzeigen', cal_guide_hide:'Anleitung ausblenden',
    cal_guide_step1:'In Cal.com mit dem Konto anmelden, dessen Kalender das Team nutzen soll. Jeder Termin aus dem CRM wird auf diesem Konto gebucht.',
    cal_guide_step2:'Dort unter <strong>Einstellungen → Entwickler → API-Schlüssel</strong> auf <strong>Neu</strong> klicken: einen Namen vergeben (etwa Upgrads CRM), <strong>Läuft nie ab</strong> einschalten, dann <strong>Erstellen</strong>.',
    cal_guide_step3:'Den Schlüssel sofort kopieren: Cal.com zeigt ihn nur dieses eine Mal. Er beginnt mit <code>cal_live_</code>.',
    cal_guide_step4:'Den Schlüssel oben einfügen und <strong>Verbinden</strong> drücken. Er wird verschlüsselt gespeichert und nie wieder angezeigt; der Buchungs-Webhook wird im selben Schritt registriert.',
    cal_guide_step5:'Unter <strong>Terminart für Buchungen</strong> die Cal.com-Terminart wählen, die das Team aus einem Deal oder Kontakt bucht.',
    cal_guide_step6:'Für Google Meet oder Zoom: in Cal.com unter <strong>Apps</strong> die App verbinden (Google Meet braucht den Google-Kalender) und sie in der Terminart unter <strong>Ort</strong> hinzufügen. Danach <strong>Terminarten aktualisieren</strong> drücken; der Ort steht dann im Buchungsdialog zur Wahl.',
    cal_guide_step7:'Zur Kontrolle steht unter <strong>Verbundenes Konto</strong> der Buchungs-Webhook auf „registriert“. Steht dort „nicht registriert“, muss das CRM aus dem Internet erreichbar sein; dann <strong>Webhook registrieren</strong> drücken.',
    cal_guide_note:'Ein Konto je Arbeitsbereich. Trennen entfernt den Schlüssel; die Termine an den Deals bleiben.',
    cal_account_label:'Verbundenes Konto', cal_fact_account:'Konto', cal_fact_username:'Benutzername', cal_fact_timezone:'Zeitzone', cal_fact_connected_by:'Verbunden von', cal_connected_by_on:'{name}, {date}',
    cal_event_type_label:'Terminart für Buchungen', cal_event_type_hint:'Die Terminart (in Cal.com: Event Type), die ein aus einem Deal oder Kontakt gebuchter Termin verwendet.',
    cal_existing_only:'Buchungen nur bei bekannten Kontakten vermerken', cal_existing_only_hint:'An: Eine Buchung mit einer E-Mail, die zu keinem Kontakt gehört, wird nur protokolliert; Kontakt und Deal entstehen nicht. Aus: Wie bisher legt eine Buchung mit neuer E-Mail einen Kontakt und einen Deal an.',
    cal_minutes:'{n} Min.', cal_hidden_tag:'in Cal.com ausgeblendet', cal_no_event_types:'Dieses Konto hat noch keine Terminarten.',
    cal_btn_refresh:'Terminarten aktualisieren', cal_btn_disconnect:'Trennen',
    cal_confirm_disconnect:'Cal.com trennen? Buchungen, die schon im Kalender stehen, bleiben; neue kommen erst wieder an, wenn ein Konto verbunden ist.',
    cal_connected_ok:'Cal.com verbunden.', cal_disconnected_ok:'Cal.com getrennt.', cal_saved:'Gespeichert.', cal_refreshed:'Terminarten aktualisiert.', cal_err_generic:'Das hat nicht geklappt. Bitte noch einmal versuchen.',
    cal_err_calendly:'In diesem Arbeitsbereich ist Calendly verbunden. Ein Arbeitsbereich bucht mit einem Dienst: für Cal.com zuerst Calendly trennen.',
    intg_tab_calendly:'Calendly', intg_tab_hubspot:'HubSpot', intg_pane_hubspot:'HubSpot', intg_pane_hubspot_hint:'Die HubSpot-Konten, aus denen dieser Arbeitsbereich liest, jedes unter einem eigenen Namen. Das CRM liest nur aus HubSpot; dort wird nichts verändert.', hs_title:'HubSpot-Konten', hs_hint:'Die HubSpot-Konten verbinden, deren Deals dieser Arbeitsbereich spiegeln soll, und jedem einen Namen geben. Alle im Arbeitsbereich sehen sie; nur Inhaber und Admins können sie ändern.', hs_add_title:'HubSpot-Konto hinzufügen', hs_name_label:'Name', hs_name_ph:'z. B. HubSpot Vertrieb', hs_name_hint:'So heißt die Quelle bei Deals, Notizen und Workflows. Leer gelassen: der Name des Kontos in HubSpot.', hs_max:'Alle {n} Verbindungen sind belegt. Eine trennen, um eine weitere hinzuzufügen.', hs_status_n:'{n} verbunden', hs_attention:'Bitte prüfen', hs_btn_rename:'Umbenennen', hs_btn_save_name:'Name speichern', hs_name_aria:'Name dieser Verbindung', hs_renamed_msg:'Umbenannt.', hs_renewed_msg:'Der Schlüssel von „{name}“ wurde erneuert.', hs_err_name:'Der Verbindung einen Namen mit bis zu 60 Zeichen geben.', hs_err_name_taken:'Eine andere Verbindung hat diesen Namen bereits.', hs_err_max:'Es können keine weiteren HubSpot-Konten verbunden werden.', hs_err_not_found:'Diese Verbindung gibt es nicht mehr.', hs_set_pipe_hs:'Pipeline in HubSpot', hs_set_pipe_here:'Pipeline hier', hs_set_pipe_new:'Neue Deals', hs_set_pipe_aria:'Pipeline hier für {pipeline}', hs_opt_not_synced:'Nicht synchronisiert', hs_set_create:'Neuen Deal anlegen, wenn keiner gefunden wird', hs_set_create_aria:'Neuen Deal anlegen, wenn keiner gefunden wird, für {pipeline}', hs_set_create_hint:'Aus: Ein HubSpot-Deal, dessen Kontakt hier in dieser Pipeline keinen Deal hat, bleibt unberührt — und wird verknüpft, sobald es hier einen gibt und sich der HubSpot-Deal wieder ändert.', hs_set_stages_none:'Oben eine Pipeline verbinden, um ihre Phasen zu wählen.', hs_crm_pipeline_gone:'eine Pipeline, die es hier nicht mehr gibt', hs_sum_no_pipelines:'Keine verbunden: nichts kommt herüber', hs_sum_pipe:'{hs} → {here}', hs_sum_pipe_nocreate:'{hs} → {here} (keine neuen Deals)', hs_pv_no_deal:'Nicht angelegt', hs_pv_no_deal_v:'{n}: kein Deal ihres Kontakts in der verbundenen Pipeline hier, und neue Deals sind dort ausgeschaltet', hs_r_no_deal:'{n} nicht angelegt', hs_err_no_pipelines:'Zuerst mindestens eine HubSpot-Pipeline verbinden („Einrichten“).', hs_set_whose:'Wessen Kontakte und Deals', hs_set_whose_hint:'Ein HubSpot-Deal kommt herüber, wenn sein Kontakt hier einer angekreuzten Person zugewiesen ist oder er zu einem Deal hier gehört, der einer von ihnen zugewiesen ist. Niemand angekreuzt: nichts kommt herüber.', hs_member_gone:'jemand, der nicht mehr im Team ist', hs_set_no_team:'Das Team konnte gerade nicht gelesen werden.', hs_sum_whose:'Kontakte und Deals von', hs_pv_skipped:'Ausgelassen', hs_pv_skipped_v:'{n}: ihr Kontakt ist nicht hier oder keiner angekreuzten Person zugewiesen, oder ihre Pipeline ist nicht verbunden', hs_r_skipped:'{n} ausgelassen', hs_err_member:'Eine angekreuzte Person ist nicht (mehr) im Team.', hs_pipeline_gone:'eine Pipeline, die HubSpot nicht mehr nennt', hs_mirror_label:'Was gespiegelt wird', hs_btn_setup:'Einrichten', hs_btn_change:'Ändern', hs_btn_preview:'Vorschau', hs_btn_import:'Jetzt importieren', hs_btn_sync:'Jetzt synchronisieren', hs_set_pipelines:'Pipelines', hs_set_pipelines_hint:'Jede HubSpot-Pipeline kommt in eine der Pipelines hier oder wird nicht synchronisiert. Ein HubSpot-Deal wird mit dem Deal seines Kontakts in der verbundenen Pipeline hier verknüpft.', hs_set_no_pipelines:'HubSpot nennt für diesen Schlüssel keine Deal-Pipelines.', hs_set_stages:'Phasen', hs_set_stages_hint:'Wechselt ein Deal in HubSpot in eine Phase, wechselt er hier in die gewählte Phase. Wählbar sind nur die Phasen der verbundenen Pipeline.', hs_set_stage_hs:'Phase in HubSpot', hs_set_stage_here:'Phase hier', hs_set_stage_aria:'Phase hier für {stage}', hs_opt_note_only:'Nur eine Notiz (der Deal wechselt nicht)', hs_set_sync:'Synchron halten', hs_set_sync_hint:'Alle paar Minuten: HubSpot-Deals in den verbundenen Pipelines, deren Kontakte den angekreuzten Personen gehören, werden mit ihrem Deal hier verknüpft — oder angelegt, wo das eingeschaltet ist; ein Phasenwechsel in HubSpot verschiebt den Deal hier, Notizen aus HubSpot werden hier zu Notizen, und jede andere Änderung wird als Notiz festgehalten. Hier wird nichts überschrieben.', hs_saved_msg:'Gespeichert.', hs_options_stale:'HubSpot konnte gerade nicht gefragt werden; dies sind die zuletzt gelesenen Listen.', hs_sum_nobody:'Noch niemand: nichts kommt herüber', hs_sum_n_people:'{n} Personen', hs_sum_stages:'Phasen gesetzt', hs_sum_stages_n:'{a} von {b}', hs_sum_sync:'Synchronisierung', hs_sync_on:'an', hs_sync_off:'aus', hs_running:'läuft gerade', hs_sum_last:'Letzter Lauf', hs_never_run:'Noch nicht gelaufen', hs_sum_linked:'Verknüpfte Deals', hs_r_made:'{n} Deals neu', hs_r_linked:'{n} verknüpft', hs_r_moved:'{n} verschoben', hs_r_notes:'{n} Notizen', hs_r_changes:'{n} Änderungen notiert', hs_r_errors:'{n} konnten nicht übernommen werden', hs_r_nothing:'nichts Neues', hs_r_error:'fehlgeschlagen: {error}', hs_sync_done:'Fertig: {what}.', hs_pv_deals_v:'{n}: {made} neu, {linked} mit einem vorhandenen Deal verknüpft', hs_pv_unmapped:'Phasen ohne Phase hier', hs_pv_none:'keine', hs_pv_capped:'Nur die ersten 500 Deals wurden angesehen.', hs_import_q:'Aus „{name}“ importieren?', hs_import_msg_n:'{deals} Deals kommen hinzu, {linked} werden mit vorhandenen Deals verknüpft. Es kommen keine Kontakte hinzu: nur Kontakte, die schon hier sind. Vorhandenes wird nicht geändert, außer der Phase eines Deals, wenn er in HubSpot wechselt.', hs_import_msg:'Die HubSpot-Deals der Kontakte der angekreuzten Personen in den verbundenen Pipelines werden mit ihrem Deal hier verknüpft oder, wo das eingeschaltet ist, angelegt. Es kommen keine Kontakte hinzu: nur Kontakte, die schon hier sind. Vorhandenes wird nicht geändert, außer der Phase eines Deals, wenn er in HubSpot wechselt.', hs_err_settings:'Diese Einstellungen konnten nicht gespeichert werden. Neu öffnen und erneut versuchen.', hs_err_stage:'Eine hier gewählte Phase gibt es in diesem Arbeitsbereich nicht mehr.', hs_err_pipeline:'Eine hier gewählte Pipeline gibt es nicht mehr.', hs_err_no_owners:'Zuerst mindestens eine Person des Teams ankreuzen („Einrichten“).', hs_err_busy:'Ein Lauf dieser Verbindung ist gerade unterwegs. Gleich noch einmal versuchen.', hs_readonly_hint:'Nur Inhaber und Admins können HubSpot verbinden oder trennen.', hs_key_hint:'Aus HubSpot: Entwicklung → Schlüssel → Service Keys → Service Key erstellen, mit den Lese-Berechtigungen für Deals, Kontakte und Zuständige. Der Schlüssel wird verschlüsselt gespeichert und nie wieder angezeigt.', hs_key_ph:'HubSpot Service Key einfügen', hs_key_required:'Zuerst den Service Key einfügen.', hs_none:'Noch kein HubSpot-Konto verbunden.', hs_can_label:'Was der Schlüssel lesen kann', hs_a_deals:'Deals', hs_a_contacts:'Kontakte', hs_a_owners:'Zuständige', hs_a_pipelines:'Pipelines und Phasen', hs_a_notes:'Notizen', hs_can_yes:'lesbar', hs_can_scope:'nicht erlaubt: dem Schlüssel fehlt die Berechtigung', hs_can_limit:'nicht geprüft: HubSpot wurde zu oft gefragt', hs_can_error:'konnte nicht gelesen werden', hs_missing:'HubSpot nennt diese Berechtigungen als fehlend: {scopes}', hs_f_account:'Konto', hs_f_portal:'Konto-ID', hs_f_seen:'Sieht', hs_seen:'{deals} Deals, {contacts} Kontakte', hs_f_checked:'Zuletzt geprüft', hs_last_error:'die letzte Prüfung ist fehlgeschlagen: {error}', hs_btn_check:'Erneut prüfen', hs_connected_msg:'HubSpot verbunden.', hs_checked_msg:'Geprüft.', hs_disconnected_msg:'HubSpot getrennt.', hs_disconnect_q:'„{name}“ trennen?', hs_disconnect_msg:'Der Schlüssel wird vergessen. Deals, Kontakte und Notizen, die schon im CRM sind, bleiben.', hs_err_key_shape:'Das sieht nicht nach einem HubSpot Service Key aus.', hs_err_rejected:'HubSpot hat den Schlüssel abgelehnt. Prüfen, ob er vollständig kopiert und nicht erneuert oder gelöscht wurde.', hs_err_unreachable:'HubSpot war nicht erreichbar. Gleich noch einmal versuchen.', hs_err_limit:'HubSpot wird gerade zu oft gefragt. Gleich noch einmal versuchen.', hs_err_reseal:'Der gespeicherte Schlüssel ist nicht mehr lesbar. HubSpot neu verbinden.', intg_pane_calendly:'Calendly', intg_pane_calendly_hint:'Ein Calendly-Konto für den ganzen Arbeitsbereich: seine Buchungen landen im Kalender. Einen Termin aus einem Deal oder Kontakt zu buchen ist mit Calendly noch nicht möglich.',
    cly_title:'Calendly-Verbindung', cly_hint:'Das Calendly-Konto verbinden, dessen Buchungen dieser Arbeitsbereich sehen soll. Alle im Arbeitsbereich sehen das Konto und seine Buchungen; nur Inhaber und Admins können die Verbindung ändern.',
    cly_readonly_hint:'Nur Inhaber und Admins können Calendly verbinden oder trennen.',
    cly_blocked:'In diesem Arbeitsbereich ist Cal.com verbunden. Ein Arbeitsbereich bucht mit einem Dienst: für Calendly zuerst Cal.com trennen.',
    cly_token_label:'Persönliches Zugriffstoken', cly_token_hint:'Aus Calendly, wie in der Anleitung unten beschrieben. Das Token wird verschlüsselt gespeichert und nie wieder angezeigt.', cly_token_ph:'Calendly-Token einfügen',
    cly_token_required:'Zuerst das Token einfügen.', cly_none:'Noch kein Calendly-Konto verbunden.',
    cly_guide_title:'So wird Calendly verbunden',
    cly_guide_step1:'In Calendly mit dem Konto anmelden, dessen Kalender das Team nutzen soll. Jeder Termin aus dem CRM wird später auf diesem Konto gebucht.',
    cly_guide_step2:'Das Profilmenü öffnen, dann <strong>Developer → Personal access tokens</strong>, und ein neues Token erstellen. Fehlt der Eintrag Developer im Menü, stehen die Tokens auf der Seite <strong>Integrationen</strong> unter <strong>API und Webhooks</strong>.',
    cly_guide_step3:'Dem Token einen Namen geben (etwa Upgrads CRM) und diese Berechtigungen ankreuzen: <code>users:read</code>, <code>event_types:read</code>, <code>scheduled_events:read</code>, <code>scheduled_events:write</code>, <code>webhooks:write</code>. Calendly bestätigt mit einem Code per E-Mail.',
    cly_guide_step4:'Das Token sofort kopieren: Calendly zeigt es nur dieses eine Mal.',
    cly_guide_step5:'Das Token oben einfügen und <strong>Verbinden</strong> drücken. Es wird verschlüsselt gespeichert und nie wieder angezeigt; der Buchungs-Webhook wird im selben Schritt registriert.',
    cly_guide_step6:'Unter <strong>Terminart für Buchungen</strong> die Calendly-Terminart wählen, die das Team aus einem Deal oder Kontakt buchen wird.',
    cly_guide_step7:'Zur Kontrolle steht unter <strong>Verbundenes Konto</strong> der Buchungs-Webhook auf „registriert“. Steht dort „nicht registriert“, muss das CRM aus dem Internet erreichbar sein; dann <strong>Webhook registrieren</strong> drücken.',
    cly_guide_note:'Ein Buchungsdienst je Arbeitsbereich: Calendly oder Cal.com. Trennen entfernt das Token; die Termine an den Deals bleiben.',
    cly_fact_page:'Buchungsseite', cly_event_type_hint:'Die Terminart (in Calendly: Event Type), die ein aus einem Deal oder Kontakt gebuchter Termin verwenden wird.', cly_secret_tag:'in Calendly geheim',
    cly_confirm_disconnect:'Calendly trennen? Buchungen, die schon im Kalender stehen, bleiben; neue kommen erst wieder an, wenn ein Konto verbunden ist.',
    cly_webhook_hint:'Calendly meldet jede Buchung dieses Kontos an dieses CRM; dafür muss das CRM aus dem Internet erreichbar sein.', cly_log_hint:'Jede Buchung, die Calendly gemeldet hat, und was daraus wurde.', cly_err_webhook:'Calendly hat den Webhook nicht angenommen: {detail}', src_calendly:'Calendly',
    cly_connected_ok:'Calendly verbunden.', cly_disconnected_ok:'Calendly getrennt.',
    cly_err_token_shape:'Das sieht nicht nach einem Calendly-Token aus. Das ganze Token kopieren, ohne Leerzeichen.',
    cly_err_rejected:'Calendly hat das Token abgelehnt. In Calendly ein neues erstellen und erneut einfügen.',
    cly_err_scope:'Dem Token fehlen diese Berechtigungen: {scopes}. In Calendly ein neues Token erstellen und sie ankreuzen.',
    cly_err_unreachable:'Calendly war nicht erreichbar. Bitte gleich noch einmal versuchen.',
    cly_err_answer:'Calendly hat mit einem Fehler geantwortet: {detail}',
    cly_err_event_type:'Eine der Terminarten des verbundenen Kontos wählen.',
    cly_err_reseal:'Das gespeicherte Token ist nicht mehr lesbar. Calendly trennen und neu verbinden.',
    // Buchen aus einem Deal oder Kontakt, solange Calendly der verbundene Dienst ist (CALENDLY_CHANGES Part 4)
    cly_book_done:'Gebucht: {when}. Calendly schickt die Einladung.',
    cly_book_conflict_hint:'Calendly kennt die Aufgaben und Einträge dieses CRM nicht. Trotzdem buchen oder eine andere Zeit wählen.',
    cly_loc_outbound_call:'Telefon: der Gastgeber ruft den Kunden an', cly_loc_inbound_call:'Telefon: der Kunde ruft den Gastgeber an', cly_loc_ask_invitee:'Ein Ort, den der Kunde nennt', cly_loc_other:'Wie in Calendly festgelegt',
    cly_err_refused:'Calendly hat die Buchung nicht angenommen: {detail}',
    cly_err_start:'Die Zeit war nicht lesbar. Bitte die Zeit noch einmal wählen.',
    cly_err_contact:'Der Kontakt oder der Deal wurde nicht gefunden. Bitte die Seite neu laden und noch einmal versuchen.',
    cly_err_no_phone:'Für diesen Ort braucht der Kontakt eine Telefonnummer.',
    cly_cancel_msg:'Die Buchung wird bei Calendly abgesagt und {name} wird informiert. Der Eintrag bleibt im CRM, als abgesagt markiert.',
    cly_del_msg:'Dieser Termin ist bei Calendly gebucht. Den Eintrag hier zu löschen sagt ihn dort nicht ab: die Zeit bleibt belegt und der Kunde behält die Einladung.',
    cly_resched_btn:'Bei Calendly verschieben', cly_open_btn:'Calendly öffnen',
    cly_resched_msg:'Calendly verschiebt eine Buchung auf seiner eigenen Seite. Dort wird die neue Zeit gewählt; der Eintrag hier verschiebt sich danach von selbst, und Calendly schickt dem Kunden die neue Einladung.',
    cly_group_msg:'Auf diesen Termin sind mehrere Personen gebucht. Eine Absage von hier würde ihn für alle absagen, deshalb wurde nichts abgesagt. Auf der Seite von Calendly wird nur diese eine Buchung abgesagt.',
    cly_err_meeting:'Dieser Termin wurde nicht gefunden. Möglicherweise wurde er entfernt.', cly_err_cancelled:'Dieser Termin ist bereits abgesagt.',
    cly_err_past:'Calendly sagt keinen Termin ab, der schon vorbei ist.', cly_err_cancel_refused:'Calendly hat die Absage nicht angenommen: {detail}',
    cly_err_inactive:'Diese Buchung ist bei Calendly nicht mehr aktiv.', cly_err_no_link:'Calendly hat keine Seite zum Verschieben dieser Buchung genannt.',
    cly_err_location:'Diese Terminart bietet den Ort nicht mehr an. Bitte einen anderen wählen.',
    intg_tab_notetaker:'Notetaker', intg_pane_notetaker:'Notetaker', intg_pane_notetaker_hint:'Der Bot, der ein über Cal.com gebuchtes Google Meet aufzeichnet. Nach dem Meeting legt er eine Notiz am Deal ab: das Transkript oder eine Zusammenfassung der hier eingestellten KI.',
    nt_ai_title:'KI für die Zusammenfassung', nt_ai_status_none:'Nicht eingestellt', nt_ai_status_set:'Eingestellt', nt_ai_status_soon:'Kommt bald', nt_ai_soon:'Kommt bald: Notetaker wird noch getestet. Die KI für die Zusammenfassung lässt sich hier einstellen, sobald Notetaker verfügbar ist.',
    nt_ai_hint:'Eine KI für den ganzen Arbeitsbereich schreibt die Zusammenfassungen. Beim Buchen eines Meetings mit Notetaker bietet ein Kästchen die Zusammenfassung an; ohne KI hier ist die Notiz das Transkript. Alle sehen, welche KI eingestellt ist; ändern können sie nur Inhaber und Admins.',
    nt_ai_readonly_hint:'Nur Inhaber und Admins können die KI für die Zusammenfassung ändern.', nt_ai_none:'Keine KI eingestellt. Die Notiz eines Meetings ist das Transkript.',
    nt_ai_current_label:'Eingestellte KI', nt_ai_fact_ai:'KI', nt_ai_fact_model:'Modell', nt_ai_model_default:'Standard des Notetakers', nt_ai_fact_key:'API-Schlüssel', nt_ai_fact_saved_by:'Gespeichert von', nt_ai_saved_by_on:'{name}, {date}',
    nt_ai_form_label:'KI einstellen', nt_ai_form_hint:'Nur eine KI schreibt die Zusammenfassungen; eine andere zu speichern ersetzt sie. Der Schlüssel wird zuerst bei der KI geprüft, verschlüsselt gespeichert und nie wieder angezeigt. Um das Modell zu ändern, den Schlüssel erneut eingeben.',
    nt_ai_provider_label:'KI', nt_ai_key_label:'API-Schlüssel', nt_ai_key_ph:'API-Schlüssel einfügen', nt_ai_model_label:'Modell (optional)', nt_ai_model_ph:'Leer: Standard des Notetakers',
    nt_ai_model_hint:'Der Modellname, wie die KI ihn schreibt. Leer gelassen nimmt der Notetaker seinen eigenen Standard für diese KI.',
    nt_ai_btn_save:'Prüfen und speichern', nt_ai_checking:'Schlüssel wird geprüft', nt_ai_btn_remove:'Entfernen',
    nt_ai_confirm_remove:'KI für die Zusammenfassung entfernen? Der Schlüssel wird gelöscht. Meetings, die ab jetzt aufgezeichnet werden, bekommen das Transkript als Notiz.',
    nt_ai_saved_ok:'{ai} gespeichert. Der Schlüssel funktioniert.', nt_ai_removed_ok:'KI für die Zusammenfassung entfernt.', nt_ai_pick_required:'Zuerst eine KI wählen.', nt_ai_key_required:'Zuerst den API-Schlüssel einfügen.',
    nt_ai_err_key:'{ai} hat diesen Schlüssel nicht angenommen.', nt_ai_err_model:'{ai} hat für diesen Schlüssel kein Modell „{model}“.', nt_ai_err_unreachable:'{ai} war nicht erreichbar. Bitte noch einmal versuchen.',
    nt_ai_err_refused:'{ai} beantwortet die Prüfung gerade nicht. Bitte später noch einmal versuchen.', nt_ai_err_key_shape:'Das sieht nicht nach einem API-Schlüssel aus.', nt_ai_err_model_shape:'Das sieht nicht nach einem Modellnamen aus.',
    nt_ai_err_generic:'Das hat nicht geklappt. Bitte noch einmal versuchen.', nt_ai_detail:'Details: {detail}',
    intg_tab_fonio:'fonio', intg_pane_fonio:'fonio', intg_pane_fonio_hint:'Der KI-Telefonassistent von fonio ruft den Kontakt jedes neuen Deals an – eine eingestellte Zahl von Minuten nach dem Anlegen, innerhalb der Anrufzeiten.',
    fonio_title:'Verbindung', fonio_status_none:'Nicht verbunden', fonio_status_active:'Aktiv', fonio_status_paused:'Pausiert',
    // der Tab in Teilen, seine Statuszeile und die eingeklappten Erklärungen (FONIO_CHANGES Part 41)
    fonio_parts_aria:'Teile der fonio-Einstellungen', fonio_part_who:'Wer und wann', fonio_part_after:'Nach dem Anruf', fonio_part_setup:'Einrichtung in fonio',
    fonio_more:'Mehr dazu', fonio_more_how:'So wird es eingerichtet', fonio_more_slots:'Freie Termine und heutiges Datum im Prompt',
    fonio_line_none:'Noch nicht verbunden. API-Schlüssel und fonio-Nummer werden unter „Verbindung“ eingetragen.', fonio_line_active:'Verbunden mit {number}. Aktiv: Neue Deals werden {minutes} Min. nach dem Anlegen angerufen.',
    fonio_line_paused:'Verbunden mit {number}. Pausiert: Es gehen keine Anrufe raus.', fonio_line_hours:'Anrufzeiten {from} bis {to}.',
    fonio_hint:'Ein fonio-Konto für den ganzen Arbeitsbereich. Alle sehen die Einstellungen und die Anrufe; ändern können sie nur Inhaber und Admins.',
    fonio_readonly_hint:'Nur Inhaber und Admins können die fonio-Einstellungen ändern.',
    fonio_conn_label:'Konto', fonio_conn_hint:'Der API-Schlüssel von fonio und die fonio-Nummer, von der aus angerufen wird. In fonio ruft der Assistent an, der dieser Nummer für ausgehende Anrufe zugeordnet ist. Vorher muss fonio das Unternehmen verifiziert haben (KYC).',
    fonio_key_label:'API-Schlüssel', fonio_key_ph:'fonio-API-Schlüssel einfügen', fonio_key_ph_keep:'Gespeichert (…{hint}). Zum Ersetzen einen neuen Schlüssel einfügen',
    fonio_from_label:'fonio-Nummer', fonio_from_ph:'+4930123456', fonio_from_hint:'Mit + und Ländervorwahl.',
    fonio_paused_hint:'Pausiert: Es gehen keine Anrufe raus, bis „Aktiv“ eingeschaltet ist. Die beiden Schalter unter „Wer und wann“ gelten erst dann.',
    fonio_when_label:'Wann fonio anruft', fonio_active:'Aktiv: Kontakte neuer Deals anrufen', fonio_on_manual:'Neue Deals, von Hand angelegt', fonio_on_webhook:'Neue Deals über den Lead-Webhook',
    fonio_delay_label:'Anruf nach (Minuten)', fonio_delay_hint:'0 ruft innerhalb einer halben Minute an.',
    fonio_numbers_label:'Nummern', fonio_numbers_hint:'fonio wählt Nummern mit + und Ländervorwahl. Eine Kontaktnummer mit 0 am Anfang bekommt die Ländervorwahl unten.',
    fonio_cc_label:'Ländervorwahl für Nummern mit 0 am Anfang', fonio_cc_ph:'+49',
    fonio_prefixes_label:'Nur Nummern anrufen, die so beginnen', fonio_prefixes_ph:'+49, 0171, 0160', fonio_prefixes_hint:'Mit Komma getrennt. Leer: jede Nummer.',
    fonio_hours_label:'Anrufzeiten', fonio_hours_hint:'Ein Anruf, der außerhalb dieser Zeiten fällig wird, wartet bis zum nächsten Beginn.', fonio_hours_on:'Nur innerhalb dieser Zeiten anrufen',
    fonio_days_label:'Tage', fonio_day_1:'Mo', fonio_day_2:'Di', fonio_day_3:'Mi', fonio_day_4:'Do', fonio_day_5:'Fr', fonio_day_6:'Sa', fonio_day_7:'So',
    fonio_hours_from:'Von', fonio_hours_to:'Bis', fonio_hours_tz:'In der Zeitzone {tz}.', fonio_hours_tz_own:'In der eigenen Zeitzone.',
    fonio_meet_label:'Im Gespräch vereinbarte Termine', fonio_meet_hint:'Der Assistent kann im Gespräch einen Termin vereinbaren; wo er gebucht wird, entscheidet sich hier.',
    fonio_book_meetings:'Den vereinbarten Termin im CRM buchen', fonio_book_meetings_hint:'An: Das CRM bucht die vereinbarte Zeit beim verbundenen Cal.com oder Calendly. Aus: fonio bucht selbst, weil Cal.com oder Calendly dort verbunden ist — die Notiz zum Anruf hält nur fest, was vereinbart wurde.',
    fonio_follow_label:'Wenn niemand rangeht', fonio_follow_on:'Erneut anrufen, wenn niemand rangeht',
    fonio_follow_hint:'Ein Anruf lässt sich wiederholen, wenn niemand erreicht wurde. Die Verzögerung zählt ab dem Anruf, und der neue Anruf wartet wie jeder andere auf die Anrufzeiten. Er steht als normaler Anruf unter „Anrufe“ und lässt sich dort abbrechen.',
    fonio_follow_no_answer:'Nicht abgenommen: erneut anrufen nach (Minuten)', fonio_follow_voicemail:'Mailbox: erneut anrufen nach (Minuten)',
    fonio_follow_busy:'Besetzt: erneut anrufen nach (Minuten)', fonio_follow_attempts:'Folgeanrufe pro Kontakt',
    fonio_follow_attempts_hint:'0 bucht keinen. Die Verzögerung richtet sich nach dem Ergebnis, das der Assistent als call_outcome schreibt (siehe „Anrufergebnisse“, im Teil „Einrichtung in fonio“).',
    fonio_outcome_label:'Wie der Anruf ausging',
    fonio_outcome_hint:'Für einen wiederholten Anruf muss das CRM wissen, wie der Anruf ausging. In fonio eine eigene Variable namens call_outcome anlegen (Add Variable) mit der Beschreibung: Wie der Anruf ausging: answered, no_answer, voicemail oder busy. Den Assistenten das am Ende des Prompts sagen lassen und den Wert im Body als call_outcome mitschicken. Ohne sie wird nur ein Anruf wiederholt, über den fonio eine Stunde lang nichts meldet.',
    fonio_outcome_answered:'angenommen', fonio_outcome_no_answer:'nicht abgenommen', fonio_outcome_voicemail:'Mailbox', fonio_outcome_busy:'besetzt',
    fonio_trigger_follow_up:'Folgeanruf', fonio_trigger_follow_up_n:'Folgeanruf {n}',
    fonio_trigger_callback:'Rückruf zur gewünschten Zeit', fonio_trigger_manual:'Von einer Person gestartet', fonio_trigger_journey:'Workflow-Schritt',
    // Rückruf zu der Zeit, die der Kontakt im Gespräch genannt hat (FONIO_CHANGES Parts 35 und 36)
    fonio_callback_label:'Wenn der Kontakt um einen Rückruf bittet',
    fonio_callback_hint:'„Gerade keine Zeit, bitte heute Nachmittag anrufen“: Der nächste Anruf geht zur im Gespräch genannten Zeit raus statt nach den Verzögerungen oben. Er steht als normaler Anruf unter „Anrufe“ und lässt sich dort abbrechen.',
    fonio_callback_on:'Zur im Gespräch gewünschten Zeit zurückrufen',
    fonio_rules_label:'Der Deal nach dem Anruf', fonio_rules_hint:'Das Ergebnis eines Anrufs kann den Deal in eine andere Phase verschieben und seine Dringlichkeit setzen. Der Assistent meldet es als lead_status (siehe „Was beim Gespräch herauskam“ unter „Anrufergebnisse“, im Teil „Einrichtung in fonio“); „Nicht erreicht“ entscheidet das CRM selbst, nach dem letzten Versuch. Jede Pipeline hat ihre eigene Tabelle.', fonio_rules_pipeline:'Pipeline', fonio_rules_col_event:'Ergebnis des Anrufs', fonio_rules_col_stage:'Deal verschieben nach', fonio_rules_col_urgency:'Dringlichkeit', fonio_rules_keep:'Unverändert lassen', fonio_rules_note:'Ein Deal wird nur verschoben, solange er noch in der Phase ist, in der er beim Anruf war: Wurde er seitdem von Hand verschoben, bleibt er unberührt. In der Notiz zum Anruf steht, was geschehen ist.', fonio_rules_none:'Noch keine Pipelines.', fonio_rules_no_stages:'Diese Pipeline hat noch keine Phasen.', fonio_ev_interested:'Interessiert', fonio_ev_meeting_booked:'Termin vereinbart', fonio_ev_callback:'Rückruf gewünscht', fonio_ev_not_interested:'Kein Interesse', fonio_ev_wrong_person:'Falsche Person oder Nummer', fonio_ev_not_reached:'Nach dem letzten Versuch nicht erreicht', fonio_ev_not_reached_hint:'Entscheidet das CRM: Der Anruf wurde nicht angenommen und kein weiterer Versuch ist geplant.', fonio_err_stage_rules:'Die Tabelle unter „Der Deal nach dem Anruf“ konnte nicht gespeichert werden: Eine Pipeline oder Phase darin gibt es nicht mehr. Seite neu laden und erneut einstellen.', fonio_ls_label:'Was beim Gespräch herauskam', fonio_ls_hint:'Damit sich der Deal nach einem Anruf bewegt („Der Deal nach dem Anruf“ unter „Nach dem Anruf“), muss der Assistent das Ergebnis melden. In fonio eine eigene Variable anlegen (Add Variable) mit dem Namen lead_status und der Beschreibung unten. Der Body oben enthält sie bereits. Danach den Satz in den Prompt des Assistenten einfügen.', fonio_ls_desc:'Das Ergebnis des Gesprächs, als genau eines dieser Wörter: interested, meeting_booked, callback, not_interested, wrong_person. Wenn niemand erreicht wurde oder das Ergebnis unklar ist, leer lassen.', fonio_ls_prompt_label:'Satz für den Prompt', fonio_ls_prompt:'Setze am Ende des Gesprächs lead_status auf genau ein Wort: interested (möchte weitermachen, noch kein Termin vereinbart), meeting_booked (ein Termin wurde vereinbart), callback (möchte später erneut angerufen werden), not_interested (hat abgelehnt) oder wrong_person (falsche Nummer oder nicht die richtige Ansprechperson).',
    fonio_who_label:'Wer angerufen wird', fonio_who_hint:'Solange hier nichts eingeschränkt ist, wird bei jedem neuen Deal angerufen. Die Anrufe lassen sich auf einzelne Pipelines und auf einzelne Lead-Webhooks beschränken; ein Lead wird nur angerufen, wenn sein Webhook und seine Pipeline erlaubt sind.', fonio_who_pipelines:'Pipelines', fonio_who_webhooks:'Lead-Webhooks', fonio_who_all:'Alle', fonio_who_only:'Nur diese', fonio_who_all_pipelines:'Neue Deals in jeder Pipeline werden angerufen, auch in später angelegten Pipelines.', fonio_who_all_webhooks:'Leads aus jedem Lead-Webhook werden angerufen, auch aus später angelegten Webhooks.', fonio_who_only_hint:'Später Angelegtes wird erst angerufen, wenn es hier eingeschaltet ist.', fonio_who_into:'Pipeline: {pipeline}', fonio_who_pipeline_off:'Wird nicht angerufen: Die Pipeline „{pipeline}“ ist oben ausgeschaltet.', fonio_who_no_deal:'Legt keinen Deal an, daher wird niemand angerufen.', fonio_who_none_pipelines:'Noch keine Pipelines.', fonio_who_none_webhooks:'Noch keine Lead-Webhooks.', fonio_err_only_pipelines:'Mindestens eine Pipeline einschalten oder „Alle“ wählen.', fonio_err_only_webhooks:'Mindestens einen Lead-Webhook einschalten oder „Alle“ wählen.',
    fonio_callback_rules:'Diese Zeit gilt auch außerhalb der Anrufzeiten; zwischen 22 und 7 Uhr wird aber niemand angerufen. Ohne genaue Uhrzeit: vormittags 10:00, mittags 12:00, nachmittags 15:00, abends 18:00. Höchstens 3 Rückrufe in Folge pro Kontakt. Der Assistent muss die Zeit melden: siehe „Im Gespräch gewünschter Rückruf“ unter „Anrufergebnisse“, im Teil „Einrichtung in fonio“.',
    fonio_cb_label:'Im Gespräch gewünschter Rückruf',
    fonio_cb_hint:'Für einen Rückruf zur gewünschten Zeit muss der Assistent diese Zeit melden. In fonio zwei eigene Variablen anlegen (Add Variable), callback_date und callback_time, jede mit ihrer Beschreibung unten. Der Body oben enthält beide schon. Danach den Satz in den Prompt des Assistenten einfügen.',
    fonio_cb_date_desc:'Nur ausfüllen, wenn die Person jetzt keine Zeit hat und um einen Rückruf bittet: der Tag als „heute“, „morgen“, ein Wochentag oder ein Datum (JJJJ-MM-TT). Sonst leer lassen.',
    fonio_cb_time_desc:'Nur ausfüllen, wenn um einen Rückruf gebeten wurde: die Uhrzeit im 24-Stunden-Format, zum Beispiel 15:00. Ohne genaue Zeit: „vormittags“, „mittags“, „nachmittags“ oder „abends“. Bei „in zwei Stunden“ genau das schreiben. Sonst leer lassen.',
    fonio_cb_prompt_label:'Satz für den Prompt',
    fonio_cb_prompt:'Wenn die Person gerade keine Zeit hat, frage, wann ein Rückruf passt (Tag und Uhrzeit), bestätige die Zeit kurz und beende das Gespräch freundlich. Vereinbare in diesem Fall keinen Termin.',
    fonio_fact_number:'fonio-Nummer', fonio_fact_key:'API-Schlüssel', fonio_fact_saved_by:'Gespeichert von', fonio_saved_by_on:'{name}, {date}',
    fonio_btn_save:'Speichern', fonio_checking:'Schlüssel wird geprüft', fonio_btn_remove:'Entfernen',
    fonio_confirm_remove:'fonio-Verbindung entfernen? Der Schlüssel wird gelöscht, wartende Anrufe werden abgebrochen. Die Anrufliste bleibt.',
    fonio_saved_ok:'Gespeichert.', fonio_saved_key_ok:'Gespeichert. fonio hat den Schlüssel angenommen.', fonio_removed_ok:'fonio entfernt.',
    fonio_err_key_required:'Zuerst den fonio-API-Schlüssel einfügen.', fonio_err_key_shape:'Das sieht nicht nach einem fonio-API-Schlüssel aus.',
    fonio_err_from_number:'Die fonio-Nummer mit + und Ländervorwahl eingeben, z. B. +4930123456.', fonio_err_delay:'Die Minuten als ganze Zahl von 0 bis 10080 eingeben.',
    fonio_err_country_code:'Die Ländervorwahl sieht aus wie +49.', fonio_err_prefixes:'Nummernanfänge sind Ziffern, mit oder ohne + davor; höchstens 20.',
    fonio_err_hours_days:'Mindestens einen Tag wählen.', fonio_err_hours:'Die Anrufzeiten als Von und Bis eingeben, der Beginn vor dem Ende.', fonio_err_follow_up:'Die Verzögerungen sind ganze Minuten von 0 bis 10080, die Folgeanrufe eine ganze Zahl von 0 bis 3.', fonio_err_variables:'Eine Variable stimmt nicht: Namen bestehen aus Buchstaben, Ziffern und _, jeder nur einmal und jeder mit einem CRM-Wert verbunden.',
    fonio_err_key:'fonio hat diesen Schlüssel nicht angenommen.', fonio_err_refused:'fonio antwortet gerade nicht auf die Prüfung. Bitte später noch einmal versuchen.',
    fonio_err_unreachable:'fonio war nicht erreichbar. Bitte noch einmal versuchen.', fonio_err_generic:'Das hat nicht geklappt. Bitte noch einmal versuchen.', fonio_detail:'fonio meldet: {detail}',
    fonio_result_title:'Anrufergebnisse', fonio_result_hint:'Nach einem Anruf kann fonio Zusammenfassung und Transkript an dieses CRM senden; es legt sie als Notiz am Deal ab. Das wird einmal in fonio eingerichtet.',
    fonio_result_link_label:'Ergebnis-Link', fonio_result_link_hint:'In fonio beim Assistenten, der die Anrufe führt, einen HTTP Request hinzufügen: Run „After the conversation“, Methode POST, dieser Link als URL. Den Link geheim halten: Wer ihn hat, kann Notizen in diesen Workspace schreiben.',
    fonio_result_body_label:'Body für den HTTP Request', fonio_result_body_name:'Body', fonio_result_body_hint:'Als Body einfügen. Die drei Werte in spitzen Klammern durch fonios Variablen aus „Add Variable“ ersetzen; die Namen links unverändert lassen. caller_name ist eine eigene Variable in fonio; als Beschreibung: „Vor- und Nachname des Anrufers, wie im Gespräch genannt. Leer, wenn kein Name genannt wurde.“ meeting_booked, meeting_date, meeting_time und meeting_email sind ebenfalls eigene Variablen, für einen Termin, den der Assistent im Gespräch vereinbart. Beschreibungen: meeting_booked: „yes, wenn im Gespräch ein Termin vereinbart wurde, sonst no.“ meeting_date: „Der vereinbarte Tag als JJJJ-MM-TT. Leer, wenn keiner.“ meeting_time: „Die vereinbarte Uhrzeit als HH:MM, 24-Stunden-Format. Leer, wenn keine.“ meeting_email: „Die im Gespräch bestätigte oder korrigierte E-Mail-Adresse. Leer, wenn keine.“ Ist Cal.com oder Calendly verbunden, bucht das CRM diesen Termin für den Kontakt. call_outcome ist eine eigene Variable für einen wiederholten Anruf: „Wie der Anruf ausging: answered, no_answer, voicemail oder busy.“ callback_date und callback_time sind eigene Variablen für einen Rückruf, um den die Person bittet; die Beschreibungen stehen unten unter „Im Gespräch gewünschter Rückruf“. lead_status ist eine eigene Variable für das Ergebnis des Gesprächs, das den Deal verschiebt; die Beschreibung steht unten unter „Was beim Gespräch herauskam“.',
    fonio_result_last_none:'Von fonio ist noch nichts angekommen.', fonio_result_last:'Letzte Zustellung {date}: {outcome}.', fonio_delivery_fields:'Felder: {fields}',
    fonio_delivery_noted:'Notiz geschrieben', fonio_delivery_already:'bereits notiert', fonio_delivery_no_match:'nichts darin zum Ablegen', fonio_delivery_gone:'Deal und Kontakt gibt es nicht mehr', fonio_delivery_logged:'im Anrufprotokoll abgelegt, kein Kontakt mit dieser Nummer', fonio_delivery_bad_json:'der Body war kein gültiges JSON', fonio_delivery_other:'empfangen',
    fonio_vars_title:'Variablen für den Assistenten', fonio_vars_hint:'Der Assistent in fonio kennt die Angaben eines Kontakts nur dort, wo sein Prompt sie als {{variable}} nennt. Hier wird festgelegt, welcher CRM-Wert bei jedem Anruf unter welchem Namen mitgeschickt wird.', fonio_vars_slots_hint:'Solange Cal.com oder Calendly verbunden ist, trägt jeder Anruf, den das CRM startet, zusätzlich {{freie_termine}} (die nächsten freien Zeiten der gewählten Terminart, zum Beispiel „Do 20.11.2026: 09:00, 09:30; Fr 21.11.2026: 14:00“), {{freie_termine_json}} (dasselbe als Liste) und {{heute}} (Wochentag und Datum von heute). Im Prompt genannt, bietet der Assistent nur Zeiten an, die sich buchen lassen. Nennt der Prompt sie anders, den Namen unten mit „Freie Zeiten“ oder „Heutiges Datum“ verbinden.', fonio_vars_prompt_label:'Vom eigenen Prompt ausgehen', fonio_vars_prompt_hint:'Den Prompt des Assistenten aus fonio einfügen. Jeder Platzhalter in geschweiften Klammern wird unten zu einer Zeile. Der Prompt wird nicht im CRM gespeichert.', fonio_vars_prompt_ph:'Prompt hier einfügen', fonio_vars_find:'Platzhalter finden', fonio_vars_found:'{n} Platzhalter gefunden.', fonio_vars_found_none:'Keine Platzhalter in geschweiften Klammern gefunden.', fonio_vars_list_label:'Variablen', fonio_vars_list_hint:'Der Name ist das, was im Prompt in doppelten geschweiften Klammern steht. Zeilen mit „Nicht aus dem CRM“ werden nicht gesendet und bleiben im Prompt unverändert.', fonio_vars_none:'Noch keine Variablen.', fonio_vars_add:'Variable hinzufügen', fonio_vars_out_label:'Der Prompt für fonio', fonio_vars_out_hint:'Derselbe Prompt, die verbundenen Platzhalter als Variablen geschrieben. Unten speichern, dann diesen Text beim Assistenten in fonio einfügen.', fonio_vars_out_name:'Prompt', fonio_vars_save:'Variablen speichern', fonio_vars_saved:'Variablen gespeichert. Sie werden ab jetzt bei jedem Anruf mitgeschickt.', fonio_var_name_label:'Name der Variable', fonio_var_name_ph:'z. B. vorname', fonio_var_source_label:'CRM-Wert', fonio_var_remove:'Entfernen', fonio_var_src_none:'Nicht aus dem CRM', fonio_var_missing:'Feld gibt es nicht mehr', fonio_var_group_contact:'Kontakt', fonio_var_group_deal:'Deal', fonio_var_group_contact_fields:'Eigene Kontaktfelder', fonio_var_group_deal_fields:'Eigene Deal-Felder', fonio_var_group_calendar:'Kalender (Cal.com oder Calendly)', fonio_var_src_free_times:'Freie Zeiten, als Text', fonio_var_src_free_times_json:'Freie Zeiten, als Liste (JSON)', fonio_var_src_today:'Heutiges Datum', fonio_var_src_name:'Vollständiger Name', fonio_var_src_first_name:'Vorname', fonio_var_src_last_name:'Nachname', fonio_var_src_email:'E-Mail', fonio_var_src_phone:'Telefon', fonio_var_src_company:'Firma', fonio_var_src_rechtsform:'Rechtsform', fonio_var_src_ust_id:'USt-IdNr.', fonio_var_src_handelsregisternummer:'Handelsregisternummer', fonio_var_src_webseite:'Webseite', fonio_var_src_quelle:'Quelle', fonio_var_src_strasse:'Straße', fonio_var_src_plz:'PLZ', fonio_var_src_ort:'Ort', fonio_var_src_contact_owner:'Zuständig für den Kontakt', fonio_var_src_request_date:'Anfragedatum', fonio_var_src_deal_title:'Deal-Titel', fonio_var_src_deal_value:'Deal-Wert', fonio_var_src_deal_pipeline:'Pipeline', fonio_var_src_deal_stage:'Phase', fonio_var_src_deal_owner:'Zuständig für den Deal',
    fonio_calls_title:'Anrufe', fonio_calls_refresh:'Aktualisieren', fonio_calls_hint:'Die letzten 50 Anrufe, neueste zuerst. Ein wartender Anruf lässt sich abbrechen, bis er gestartet wird.', fonio_calls_none:'Noch keine Anrufe.',
    fonio_call_status_scheduled:'Wartet', fonio_call_status_sending:'Wird gestartet', fonio_call_status_sent:'Angerufen', fonio_call_status_failed:'Fehlgeschlagen', fonio_call_status_skipped:'Übersprungen', fonio_call_status_cancelled:'Abgebrochen',
    fonio_trigger_deal_manual:'Deal von Hand', fonio_trigger_deal_webhook:'Deal über den Webhook', fonio_call_due:'Fällig {date}',
    fonio_reason_no_contact:'Der Deal hat keinen Kontakt', fonio_reason_no_phone:'Der Kontakt hat keine Telefonnummer', fonio_reason_bad_number:'Die Nummer hat weder Ländervorwahl noch eine 0 am Anfang',
    fonio_reason_number_not_allowed:'Die Nummer beginnt mit keinem der Nummernanfänge', fonio_reason_already_scheduled:'Ein Anruf an diesen Kontakt wartet schon',
    fonio_reason_no_hours:'Kein Anruftag eingestellt', fonio_reason_inactive:'fonio wurde ausgeschaltet', fonio_reason_disconnected:'fonio wurde entfernt',
    fonio_reason_by_user:'Von Hand abgebrochen', fonio_reason_by_name:'Abgebrochen von {name}', fonio_reason_interrupted:'Unterbrochen beim Auftrag an fonio; nicht wiederholt, der Anruf kann schon begonnen haben',
    fonio_reason_fonio:'fonio hat den Anruf nicht gestartet', fonio_reason_key:'Der gespeicherte Schlüssel lässt sich nicht öffnen; bitte neu speichern', fonio_reason_error:'Etwas ist schiefgegangen; nicht wiederholt',
    fonio_reason_late_result:'Die Person wurde doch erreicht; der Folgeanruf wurde abgebrochen',
    fonio_call_cancel:'Anruf abbrechen', fonio_call_cancelled_ok:'Anruf abgebrochen.', fonio_call_not_waiting:'Dieser Anruf wartet nicht mehr.',
    cal_fact_webhook:'Buchungs-Webhook', cal_webhook_on:'registriert', cal_webhook_off:'nicht registriert', cal_btn_register:'Webhook registrieren', cal_registered_ok:'Webhook registriert.',
    cal_webhook_hint:'Cal.com meldet jede Buchung, die es ausrichtet, an dieses CRM; dafür muss das CRM aus dem Internet erreichbar sein.',
    cal_log_title:'Letzte Buchungen', cal_log_hint:'Jede Buchung, die Cal.com gemeldet hat, und was daraus wurde.', cal_log_none:'Noch keine Buchung angekommen.',
    cal_log_BOOKING_CREATED:'Gebucht', cal_log_BOOKING_RESCHEDULED:'Verschoben', cal_log_BOOKING_CANCELLED:'Abgesagt', cal_log_new_contact:'neuer Kontakt', cal_log_new_deal:'neuer Deal', cal_log_BOOKED_FROM_CRM:'Aus dem CRM gebucht',
    cal_book_btn:'Termin buchen', cal_book_title:'Termin mit {name} buchen', cal_book_type:'Terminart', cal_book_zone:'Zeiten in {zone}. Gastgeber: {host}.', cal_book_month_prev:'Voriger Monat', cal_book_month_next:'Nächster Monat',
    cal_book_loading:'Freie Zeiten werden geladen', cal_book_none_month:'In diesem Monat ist nichts frei.',
    cal_book_note:'Notiz für die Einladung (optional)', cal_book_note_ph:'Zum Beispiel: bitte die Unterlagen mitbringen', cal_book_submit:'Buchen', cal_book_booking:'Wird gebucht', cal_book_pick_first:'Zuerst eine Zeit wählen.',
    cal_book_done:'Gebucht: {when}. Cal.com schickt die Einladung.', cal_book_no_email:'Für die Einladung braucht der Kontakt eine E-Mail-Adresse.', cal_book_open_contact:'Kontakt bearbeiten',
    cal_book_date:'Datum', cal_book_time:'Uhrzeit', cal_book_time_ph:'Uhrzeit wählen', cal_book_one_time:'1 freie Zeit', cal_book_n_times:'{n} freie Zeiten',
    cal_book_slot:'{from} bis {to} ({ampm})', cal_book_where:'Wo', cal_book_invite_to:'Die Einladung geht an {email}.', cal_book_with:'mit {name}',
    cal_book_record:'Mit Notetaker aufzeichnen', cal_book_record_help:'Der Notetaker-Bot tritt dem Google Meet zum Start bei, nimmt auf, transkribiert und schreibt Notizen. Im Chat kündigt er sich an.', cal_book_record_short:'mit Notetaker',
    note_show_all:'Ganze Notiz anzeigen',
    cal_book_summary:'Zusammenfassung mit {ai} schreiben', cal_book_summary_help:'Ohne Häkchen ist die Notiz am Deal das Transkript.', cal_book_summary_short:'Zusammenfassung von {ai}',
    cal_rec_scheduled:'Notetaker ist zum Start des Meetings eingeplant.', cal_rec_queued:'Notetaker geht jetzt ins Meeting.', cal_rec_updated:'Notetaker hat die neue Zeit.', cal_rec_duplicate:'Für dieses Meeting ist schon ein Notetaker gebucht.', cal_rec_waiting:'Notetaker kommt dazu, sobald Cal.com den Meet-Link schickt.', cal_rec_failed:'Notetaker nicht eingeplant: {error}',
    cal_rec_soon:'Kommt bald: Notetaker wird noch getestet.', cal_rec_checking:'Es wird geprüft, ob Notetaker bereit ist …', cal_rec_down_unreachable:'Notetaker ist gerade nicht erreichbar, daher kann dieses Meeting nicht aufgezeichnet werden.', cal_rec_down_token:'Notetaker lehnt den Zugangsschlüssel des CRM ab. Ein Admin kann NOTETAKER_CRM_TOKEN prüfen.', cal_rec_down_error:'Notetaker meldet ein Problem, daher kann dieses Meeting nicht aufgezeichnet werden.', cal_rec_recheck:'Erneut prüfen',
    cal_resched_btn:'Verschieben', cal_resched_title:'Termin mit {name} verschieben', cal_resched_current:'Bisher', cal_resched_submit:'Verschieben', cal_resched_busy:'Wird verschoben', cal_resched_reason:'Grund (optional, {name} sieht ihn)', cal_resched_reason_ph:'Zum Beispiel: etwas ist dazwischengekommen', cal_resched_done:'Verschoben auf {when}. Cal.com informiert {name}.',
    cal_cancel_btn:'Termin absagen', cal_cancel_q:'Diesen Termin absagen?', cal_cancel_msg:'Die Buchung wird in Cal.com abgesagt und {name} wird informiert. Der Eintrag bleibt im CRM, als abgesagt markiert.', cal_cancel_reason:'Grund (optional, der Kunde sieht ihn)', cal_cancel_busy:'Wird abgesagt', cal_cancel_done:'Termin abgesagt.',
    cal_del_q:'Diesen Termin-Eintrag löschen?', cal_del_msg:'Dieser Termin ist in Cal.com gebucht. Den Eintrag hier zu löschen sagt ihn dort nicht ab: der Slot bleibt belegt und der Kunde behält die Einladung.', cal_del_only:'Nur hier löschen',
    cal_log_CANCELLED_FROM_CRM:'Aus dem CRM abgesagt', cal_log_RESCHEDULED_FROM_CRM:'Aus dem CRM verschoben', cal_loc_address:'Vor Ort: {address}', cal_loc_address_plain:'Vor Ort', cal_loc_link:'Link des Gastgebers', cal_loc_phone:'Telefonat', cal_book_checking:'Kalender wird geprüft', cal_book_conflict:'Konflikt: um {time} steht bereits {title} ({who}) im Kalender.', cal_book_conflict_hint:'Cal.com kennt die Aufgaben und Einträge dieses CRM nicht. Trotzdem buchen oder eine andere Zeit wählen.', cal_book_anyway:'Trotzdem buchen',
    cal_join:'{app} beitreten', cal_join_link:'Link zum Termin öffnen',
  },
};

function t(key) {
  return (TRANSLATIONS[currentLang] || TRANSLATIONS.en)[key] ?? TRANSLATIONS.en[key] ?? key;
}

// Human label for a workspace role ('owner' | 'admin' | 'member'); unknown values fall back to the raw string.
function roleLabel(role) {
  const key = `role_${role}`;
  const label = t(key);
  return label === key ? esc(String(role ?? '')) : label;
}

function applyTranslations() {
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-ph]').forEach(el => { el.placeholder = t(el.dataset.i18nPh); });
  document.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = t(el.dataset.i18nTitle); });
  document.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
  document.querySelectorAll('[data-i18n-alt]').forEach(el => { el.alt = t(el.dataset.i18nAlt); });
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const lbl = document.getElementById('dark-toggle-label');
  if (lbl) lbl.textContent = t(dark ? 'light_mode' : 'dark_mode');
  document.querySelectorAll('input[name="language"]').forEach(r => { r.checked = r.value === currentLang; });
  document.querySelectorAll('.au-lang button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === currentLang)));   // the login page's DE | EN switch
}

function setLanguage(lang) {
  currentLang = lang;
  localStorage.setItem('lang', lang);
  applyTranslations();
  applyTheme(document.documentElement.getAttribute('data-theme') === 'dark');   // re-names the login page's theme switch
  const nav = document.querySelector('.sb-link[aria-current="page"]')?.dataset.page;
  if (nav) setCrumbs(nav);   // the crumb is the (now re-translated) sidebar label
  const page = document.querySelector('.page.active')?.id.replace('page-', '');
  if (page === 'deals')      loadDeals();
  if (page === 'contacts')   filterContacts();
  if (page === 'activities') loadActivities();
  if (page === 'settings')   loadSettings();
  if (page === 'objects')    loadObjects();
  if (page === 'board')      loadBoard();
  if (page === 'integrations') loadIntegrations();   // re-renders the Engine card's runtime strings (badges, empty states)
  // Part 45: these pages render their labels at run time too, so they re-render on a switch as well
  if (page === 'tasks')        renderTasksCurrent();
  if (page === 'calendar')     renderCalendar();
  if (page === 'analytics')    loadAnalytics();
  if (page === 'chat')         loadChatPage();
  if (page === 'workspaces')   loadWorkspacesPage();
  if (page === 'calls')        renderFonioLog();
  if (page === 'journey')      renderJourney();
  // the sidebar's supplier label and the Contacts page header carry workspace words with dictionary fallbacks
  if (typeof updateSuppliersNav === 'function') updateSuppliersNav();
  if (page === 'contacts' && typeof updateContactsPageHeader === 'function') updateContactsPageHeader();
}

const WA_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" width="13" height="13" style="vertical-align:middle"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>`;
const ICONS = { note: '📝', call: '📞', email: '✉️', whatsapp: WA_SVG };

// Interface icons for JS-rendered controls: the same 1.85-stroke line style as
// the markup's inline SVGs. Use `${UI_ICON.edit}` inside a template literal.
const UI_ICON = {
  edit:   '<svg class="ic" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  remove: '<svg class="ic" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>',
  drag:   '<svg class="ic" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg>',
  pin:    '<svg class="ic" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.5 6H14a4 4 0 0 1 4 4v5.5"/></svg>',
  plus:   '<svg class="ic" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
};

function waLink(phone, contact) {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 6) return null;
  const name    = typeof contact === 'string' ? contact : (contact?.name    || '');
  const company = typeof contact === 'string' ? ''      : (contact?.company || '');
  const tpl = (currentWorkspace?.whatsapp_template || t('core_wa_default'))
    .replace(/\{\{name\}\}/g,    name)
    .replace(/\{\{company\}\}/g, company);
  return `https://wa.me/${digits}?text=${encodeURIComponent(tpl)}`;
}

const BUILTIN_FIELDS = [
  // `label` is a getter so the list follows the language at the moment it is read.
  { key: 'company',  get label() { return t('col_company'); },  type: 'text' },
  { key: 'email',    get label() { return t('col_email'); },    type: 'email' },
  { key: 'phone',    get label() { return t('col_phone'); },    type: 'phone' },
  { key: 'assignee', get label() { return t('lbl_assignee'); }, type: 'text' },
];

function closeModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('hidden');
  el.querySelectorAll('form').forEach(f => {
    f._submitting = false;
    f.querySelectorAll('[type="submit"]').forEach(btn => { btn.disabled = false; });
  });
}

function esc(str) {
  if (str == null) return '';
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function fmtDate(dt) {
  if (!dt) return '';
  return new Date(dt).toLocaleDateString(currentLang === 'de' ? 'de-DE' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function toggleNoDate(cb) {
  if (!cb) return;
  const row = cb.closest('div');
  const dateInput = row ? row.querySelector('input[type="date"]') : null;
  if (dateInput) {
    dateInput.disabled = cb.checked;
    if (cb.checked) dateInput.value = '';
  }
}

function resetNoDate(cb) {
  if (!cb) return;
  cb.checked = false;
  const row = cb.closest('div');
  const dateInput = row ? row.querySelector('input[type="date"]') : null;
  if (dateInput) {
    dateInput.disabled = false;
  }
}

function toggleInlineNoDate(cb) {
  toggleNoDate(cb);
}

function defaultNoDate(cb) {
  if (!cb) return;
  cb.checked = true;
  const row = cb.closest('div');
  const dateInput = row ? row.querySelector('input[type="date"]') : null;
  if (dateInput) {
    dateInput.disabled = true;
    dateInput.value = '';
  }
}

function buildPageNumbers(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages = [1];
  if (current > 3) pages.push('…');
  for (let i = Math.max(2, current - 1); i <= Math.min(total - 1, current + 1); i++) pages.push(i);
  if (current < total - 2) pages.push('…');
  pages.push(total);
  return pages;
}

function applyTheme(dark) {
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : '');
  const track = document.getElementById('dark-toggle-track');
  const label = document.getElementById('dark-toggle-label');
  if (track) track.classList.toggle('on', dark);
  if (label) label.textContent = t(dark ? 'light_mode' : 'dark_mode');
  const pref = document.getElementById('pref-dark-toggle');   // Settings → My preferences → Appearance
  if (pref) pref.checked = dark;
  const door = document.getElementById('au-theme');            // the login page's sun / moon switch
  if (door) {
    door.setAttribute('aria-pressed', String(dark));
    const name = t(dark ? 'light_mode' : 'dark_mode');
    door.setAttribute('aria-label', name); door.title = name;
    document.getElementById('au-theme-ic')?.setAttribute('href', dark ? '#i-sun' : '#i-moon');
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0B1424' : '#18345D');
}

function toggleDarkMode() {
  const next = document.documentElement.getAttribute('data-theme') !== 'dark';
  localStorage.setItem('theme', next ? 'dark' : 'light');
  applyTheme(next);
}

(function () {
  const saved = localStorage.getItem('theme');
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(saved ? saved === 'dark' : prefersDark);
})();

// Two tiers. The top bar runs for every request and finishes the moment the
// request does — no minimum display time, so a millisecond request costs no
// visible wait. The blocking overlay only appears when a request has been in
// flight for OVERLAY_DELAY (2 s): fast navigation never shows it.
const loader = (() => {
  let count = 0, fillTimer = null, hideTimer = null, overlayTimer = null;
  const bar     = () => document.getElementById('loading-bar');
  const fill    = () => document.getElementById('loading-bar-fill');
  const overlay = () => document.getElementById('loading-overlay');
  const OVERLAY_DELAY = 2000;
  const clearFill = () => { (fillTimer || []).forEach(clearTimeout); fillTimer = null; };

  function start() {
    count++;
    clearTimeout(hideTimer);
    const b = bar(), f = fill();
    if (b && f) {
      b.classList.add('active');
      let pct = parseFloat(f.style.width) || 0;
      if (pct >= 80) pct = 30;
      f.style.width = pct + '%';
      clearFill();
      fillTimer = [
        setTimeout(() => { if (fill()) fill().style.width = '70%'; }, 50),
        setTimeout(() => { if (fill()) fill().style.width = '82%'; }, 400),
      ];
    }
    if (!overlayTimer) overlayTimer = setTimeout(() => { overlayTimer = null; if (count > 0) overlay()?.classList.remove('hidden'); }, OVERLAY_DELAY);
  }

  function done() {
    count = Math.max(0, count - 1);
    if (count > 0) return;
    clearTimeout(overlayTimer); overlayTimer = null;
    clearFill();
    overlay()?.classList.add('hidden');
    const f = fill();
    if (f) f.style.width = '100%';

    hideTimer = setTimeout(() => {
      const b = bar(), f2 = fill();
      if (b) b.classList.remove('active');
      setTimeout(() => { if (f2) f2.style.width = '0%'; }, 160);
    }, 200);
  }

  return { start, done };
})();

async function apiFetch(url, opts = {}) {
  loader.start();
  try {
    const r = await fetch(url, opts);
    const text = await r.text();
    try { return JSON.parse(text); }
    catch { return { error: tf('core_server_error', { status: r.status }) }; }
  } finally {
    loader.done();
  }
}

async function apiFetchSilent(url, opts = {}) {
  try {
    const r = await fetch(url, opts);
    const text = await r.text();
    try { return JSON.parse(text); }
    catch { return { error: tf('core_server_error', { status: r.status }) }; }
  } catch { return { error: t('core_network_error') }; }
}

/* ---------- a new version of the app ---------- */
// The server fingerprints its client files (utils/app-version.js, GET /api/version). A tab learns
// the fingerprint it was loaded with and checks again on every socket connect (chat.js), when it
// comes back into view, and once a minute. A changed fingerprint reloads the tab by itself as soon
// as nobody is typing, no dialog is open and no draft sits in a note or chat field; until then a
// toast offers the reload with one click. The reload comes back to the page that was open.
let appVersion = null, appVersionPending = false, appVersionToast = null;
const APP_PAGES = ['deals', 'contacts', 'suppliers', 'activities', 'calendar', 'settings', 'objects', 'tasks', 'board', 'journey', 'analytics', 'onboarding', 'calls', 'integrations', 'workspaces', 'chat'];
function appIsQuiet() {
  const a = document.activeElement;
  const typing = !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);
  const draft = Array.from(document.querySelectorAll('textarea, input.chat-input')).some(el => el.value && el.value.trim());
  return !typing && !draft && !document.querySelector('.overlay');
}
// The page that is open, kept across the reload for five minutes (sessionStorage: this tab only).
function appRememberPage() {
  const page = document.querySelector('.sb-link[aria-current="page"]')?.dataset.page;
  try { if (page) sessionStorage.setItem('crm_reload_page', JSON.stringify({ page, at: Date.now() })); } catch { /* storage blocked: Deals it is */ }
}
function appRestorePage() {
  try {
    const raw = sessionStorage.getItem('crm_reload_page'); if (!raw) return null;
    sessionStorage.removeItem('crm_reload_page');
    const { page, at } = JSON.parse(raw);
    return APP_PAGES.includes(page) && Date.now() - at < 5 * 60 * 1000 ? page : null;
  } catch { return null; }
}
function appReloadNow() { appRememberPage(); location.reload(); }
function noteAppVersion(v) {
  if (typeof v !== 'string' || !v) return;
  if (appVersion === null) { appVersion = v; return; }
  if (v !== appVersion && !appVersionPending) { appVersionPending = true; appReloadWhenQuiet(); }
}
async function checkAppVersion() {
  try { const r = await fetch('/api/version', { cache: 'no-store' }); if (r.ok) noteAppVersion((await r.json()).version); } catch { /* offline: the next check will tell */ }
}
function appReloadWhenQuiet() {
  if (document.visibilityState === 'visible' && appIsQuiet()) { appReloadNow(); return; }
  if (!appVersionToast) appVersionToast = ui.toast(t('app_update_ready'), { ms: 24 * 60 * 60 * 1000, action: { label: t('app_update_reload'), onClick: appReloadNow } });
  setTimeout(appReloadWhenQuiet, 10000);
}
function startAppVersionWatch() {
  checkAppVersion();
  setInterval(checkAppVersion, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return; if (appVersionPending) appReloadWhenQuiet(); else checkAppVersion(); });
}

const api = {
  get:   url      => apiFetch(url),
  post:  (url, d) => apiFetch(url, { method:'POST',   headers:{'Content-Type':'application/json'}, body:JSON.stringify(d) }),
  put:   (url, d) => apiFetch(url, { method:'PUT',    headers:{'Content-Type':'application/json'}, body:JSON.stringify(d) }),
  patch: (url, d) => apiFetch(url, { method:'PATCH',  headers:{'Content-Type':'application/json'}, body:JSON.stringify(d) }),
  del:   url      => apiFetch(url, { method:'DELETE' }),
};

document.addEventListener('submit', e => {
  const form = e.target;
  if (form._submitting) {
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  form._submitting = true;
  const btn = e.submitter || form.querySelector('[type="submit"]');
  if (btn) btn.disabled = true;
  setTimeout(() => {
    form._submitting = false;
    if (btn) btn.disabled = false;
  }, 10000);
}, true);

// One press per second on a save button (2026-10-20). A second click on the same primary or submit
// button within SAVE_LOCK_MS is swallowed here, before any handler sees it, so a double click cannot
// save twice. Keyboard shortcuts that save by clicking the button (btn.click()) and a form's implicit
// submission on Enter dispatch a click too, so they pass through the same lock. The lock is a class,
// never `disabled`: the form guard above and handlers that disable their own button keep control.
const SAVE_LOCK_MS = 1000;
const SAVE_BUTTONS = 'button.btn-primary, button[type="submit"]';
const saveLocks = new WeakSet();
function lockSave(btn) {
  saveLocks.add(btn); btn.classList.add('is-save-locked');
  setTimeout(() => { saveLocks.delete(btn); btn.classList.remove('is-save-locked'); }, SAVE_LOCK_MS);
}
function saveLockClick(e) {
  const btn = e.target && e.target.closest ? e.target.closest(SAVE_BUTTONS) : null;
  if (!btn || btn.disabled) return;
  if (saveLocks.has(btn)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
  lockSave(btn);
}
document.addEventListener('click', saveLockClick, true);

// A click beside one of these windows closes it. A window that may hold unsaved text names its own closer in
// data-ask-close (the "Log activity" window: closeActivityModal, modals.js), which asks before it closes.
document.querySelectorAll('.modal-overlay').forEach(overlay => {
  overlay.addEventListener('click', e => {
    if (e.target !== overlay) return;
    const ask = overlay.dataset.askClose;
    if (ask && typeof window[ask] === 'function') window[ask](); else overlay.classList.add('hidden');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   DESIGN FOUNDATION — ported from reference/pro/src/core.js
   Icons from the sprite in index.html, the ui primitives (popover, menu,
   modal, drawer, confirm, toast) and the shell helpers (crumbs, rail, the
   New / help / user menus, the page palette). Screens ported later build on
   these; the existing inline-handler code keeps working next to them.
   ═══════════════════════════════════════════════════════════════════════════ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
function on(root, type, selector, handler) {
  const fn = e => { const el = e.target.closest(selector); if (el && root.contains(el)) handler(e, el); };
  root.addEventListener(type, fn); return () => root.removeEventListener(type, fn);
}
const uid = () => Math.random().toString(36).slice(2, 9);

/* ---------- icons ---------- */
// Page / concept names → sprite symbol ids (reference alias map, plus the app's own page names).
const ICON_ALIAS = { deals: 'kanban', contacts: 'users', tasks: 'check-square', suppliers: 'truck', chat: 'message', activities: 'activity',
  listings: 'building', objects: 'building', analytics: 'bar-chart', integrations: 'plug', board: 'presentation', workspaces: 'building', logout: 'log-out', more: 'ellipsis',
  // activity/timeline entry types (shared by the Activities feed, the deal modal and contact panel timelines)
  call: 'phone', email: 'mail', whatsapp: 'message-circle', meeting: 'calendar' };
function icon(name, cls = '') { return `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${ICON_ALIAS[name] || name}"/></svg>`; }

/* ---------- people ---------- */
// Avatar colours and initials (reference core.js): the colour is hashed from the
// name so the same person always gets the same one, without storing anything.
const AV_COLORS = ['#3D6DA9', '#0E7C86', '#6D5AE0', '#B45309', '#9D2B6B', '#2F7D32', '#5C6BC0', '#C2410C'];
function initialsOf(name) { return String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase(); }
function hashColor(s) { return AV_COLORS[[...String(s || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % AV_COLORS.length]; }
// who: a name, or { name, color?, initials? }; size: '' | 'sm' | 'lg' | 'xl'
function avatar(who, size = '') {
  const p = typeof who === 'string' ? { name: who } : who;
  if (!p || !p.name) return '';
  return `<span class="avatar${size ? ' avatar-' + size : ''}" style="background:${p.color || hashColor(p.name)}" title="${esc(p.name)}">${esc(p.initials || initialsOf(p.name))}</span>`;
}
// Fills {placeholders} in a translated string: tf('of_deals', { a: 3, b: 12 }).
function tf(key, vars = {}) { return t(key).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)); }

/* ---------- ui primitives ---------- */
const ui = {};
let openPopover = null;
ui.closePopover = () => { if (openPopover) { openPopover.close(); openPopover = null; } };

// Floating panel anchored to an element (or an {x, y} point); closes on outside click and Escape.
ui.popover = (anchor, content, opts = {}) => {
  ui.closePopover();
  const el = document.createElement('div'); el.className = opts.className || 'menu'; if (opts.width) el.style.width = opts.width + 'px';
  if (typeof content === 'string') el.innerHTML = content; else el.appendChild(content);
  document.body.appendChild(el);
  const rect = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0 };
  const w = el.offsetWidth, h = el.offsetHeight;
  let left = opts.align === 'right' ? rect.right - w : rect.left;
  left = Math.max(8, Math.min(left, innerWidth - w - 8));
  let top = rect.bottom + 6; if (top + h > innerHeight - 8) top = Math.max(8, rect.top - h - 6);
  el.style.left = left + 'px'; el.style.top = top + 'px';
  const prevFocus = document.activeElement;
  const onDown = e => { if (!el.contains(e.target) && !(anchor.contains && anchor.contains(e.target))) close(); };
  const onKey = e => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); prevFocus && prevFocus.focus && prevFocus.focus(); }
    if (opts.keys !== false && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const items = $$('.menu-item', el); if (!items.length) return; e.preventDefault();
      const i = items.indexOf(document.activeElement); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    }
  };
  function close() { el.remove(); document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey, true); if (openPopover && openPopover.el === el) openPopover = null; opts.onClose && opts.onClose(); }
  setTimeout(() => document.addEventListener('pointerdown', onDown, true), 0); document.addEventListener('keydown', onKey, true);
  openPopover = { el, close };
  return { el, close };
};

// items: { label, icon?, hint?, checked?, danger?, onSelect } | { sep: true } | { heading }
ui.menu = (anchor, items, opts = {}) => {
  const html = items.map((it, i) => it.sep ? '<div class="menu-sep"></div>' : it.heading ? `<div class="menu-label">${esc(it.heading)}</div>`
    : `<button class="menu-item ${it.danger ? 'danger' : ''}" role="menuitem" data-i="${i}">${it.icon ? icon(it.icon) : ''}<span>${esc(it.label)}</span>${it.hint ? `<span class="kbd" style="margin-left:auto">${esc(it.hint)}</span>` : ''}${it.checked ? icon('check', 'check-mark') : ''}</button>`).join('');
  const pop = ui.popover(anchor, html, { ...opts });
  pop.el.setAttribute('role', 'menu');
  on(pop.el, 'click', '.menu-item', (e, b) => { const it = items[+b.dataset.i]; pop.close(); it.onSelect && it.onSelect(); });
  const first = $('.menu-item', pop.el); first && first.focus();
  return pop;
};

ui.select = (anchor, options, current, cb, opts = {}) =>
  ui.menu(anchor, options.map(o => ({ label: o.label, icon: o.icon, checked: o.value === current, onSelect: () => cb(o.value) })), opts);

// Shared body of ui.modal / ui.drawer: scrim, focus trap, Escape, [data-close].
// beforeClose (optional, may be async): asked when a person closes the window; false keeps it open.
function uiOverlay(kind, { title, body, footer, size = 'md', onClose, beforeClose, width }) {
  const prev = document.activeElement;
  const ov = document.createElement('div'); ov.className = 'overlay' + (kind === 'drawer' ? ' drawer-wrap' : '');
  const id = 'dlg-' + uid();
  ov.innerHTML = kind === 'drawer'
    ? `<aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="${id}" ${width ? `style="width:min(${width}px,100%)"` : ''}><div class="modal-head"><h2 class="modal-title" id="${id}">${esc(title)}</h2><button class="iconbtn" data-close aria-label="${esc(t('btn_close'))}">${icon('x')}</button></div><div class="modal-body" style="flex:1 1 auto"></div>${footer ? '<div class="modal-foot" style="border-radius:0"></div>' : ''}</aside>`
    : `<div class="modal ${size}" role="dialog" aria-modal="true" aria-labelledby="${id}"><div class="modal-head"><h2 class="modal-title" id="${id}">${esc(title)}</h2><button class="iconbtn" data-close aria-label="${esc(t('btn_close'))}">${icon('x')}</button></div><div class="modal-body"></div>${footer ? '<div class="modal-foot"></div>' : ''}</div>`;
  const fill = (sel, c) => { const tgt = $(sel, ov); if (!tgt || c == null) return; if (typeof c === 'string') tgt.innerHTML = c; else tgt.appendChild(c); };
  fill('.modal-body', body); fill('.modal-foot', footer);
  document.body.appendChild(ov);
  const panel = $('.modal, .drawer', ov);
  const isTop = () => $$('.overlay').at(-1) === ov;
  const onKey = e => {
    if (!isTop()) return;
    // This listener hears the key before anything inside the window does. A field marked data-esc handles Escape
    // itself (a note editor puts its note back), so the key is left to it and the window stays open.
    if (e.key === 'Escape' && !openPopover && e.target.closest && e.target.closest('[data-esc]')) return;
    if (e.key === 'Escape' && !openPopover) { e.stopPropagation(); askClose(); }
    if (e.key === 'Tab') {
      const f = $$('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])', panel).filter(x => !x.disabled && x.offsetParent !== null);
      if (!f.length) return; const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  function close() { ov.remove(); document.removeEventListener('keydown', onKey, true); prev && prev.focus && prev.focus(); onClose && onClose(); }
  // What a person does to close the window — the X, a click beside it, Escape — asks beforeClose first when the window
  // has one (the deal and contact windows: unsaved note text). close() itself never asks. A second attempt while the
  // first is still being answered is ignored, and so is an answer that arrives after the window is gone.
  let asking = false;
  async function askClose() {
    if (asking) return;
    if (beforeClose) {
      asking = true; let go = false;
      try { go = await beforeClose(); } finally { asking = false; }
      if (!go || !ov.isConnected) return;
    }
    close();
  }
  ov.addEventListener('mousedown', e => { if (e.target === ov) askClose(); });
  on(ov, 'click', '[data-close]', () => askClose());
  document.addEventListener('keydown', onKey, true);
  const autof = $('[autofocus]', ov) || $('input:not([type=hidden]),select,textarea', $('.modal-body', ov)) || $('[data-close]', ov); autof && autof.focus();
  return { el: ov, body: $('.modal-body', ov), footer: $('.modal-foot', ov), close };
}
ui.modal = opts => uiOverlay('modal', opts);
ui.drawer = opts => uiOverlay('drawer', opts);
ui.confirm = ({ title, message, confirmLabel = t('core_confirm'), cancelLabel = t('btn_cancel'), danger = false }) => new Promise(resolve => {
  const m = ui.modal({ title, size: 'sm', body: `<p class="sub">${esc(message)}</p>`,
    footer: `<button class="btn btn-secondary" data-no>${esc(cancelLabel)}</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-yes>${esc(confirmLabel)}</button>`,
    onClose: () => resolve(false) });
  $('[data-yes]', m.el).addEventListener('click', () => { resolve(true); m.close(); });
  $('[data-no]', m.el).addEventListener('click', () => m.close());
});
ui.toast = (message, opts = {}) => {
  let wrap = $('.toasts'); if (!wrap) { wrap = document.createElement('div'); wrap.className = 'toasts'; wrap.setAttribute('role', 'status'); wrap.setAttribute('aria-live', 'polite'); document.body.appendChild(wrap); }
  const el = document.createElement('div'); el.className = 'toast'; el.innerHTML = `<span>${esc(message)}</span>${opts.action ? `<button>${esc(opts.action.label)}</button>` : ''}`;
  while (wrap.children.length >= 3) wrap.firstChild.remove(); wrap.appendChild(el); const kill = () => el.remove(); setTimeout(kill, opts.ms || 4200);
  if (opts.action) $('button', el).addEventListener('click', () => { opts.action.onClick(); kill(); });
  return { close: kill };
};
ui.formData = form => Object.fromEntries(new FormData(form).entries());

/* ---------- shell ---------- */
// Breadcrumbs in the top bar: the active page's sidebar label (translated, and
// dynamic for Listings / Suppliers), optionally preceded by a trail.
function setCrumbs(page, trail = []) {
  const el = document.getElementById('crumbs'); if (!el) return;
  const link = document.querySelector(`.sb-link[data-page="${page}"] .sb-text`);
  const label = link ? link.textContent.trim() : page === 'workspaces' ? t('nav_workspaces') : String(page || '');
  el.innerHTML = [...trail, label].map((c, i, all) => (i ? icon('chevron-right') : '') + (i === all.length - 1 ? `<b>${esc(c)}</b>` : `<span>${esc(c)}</span>`)).join('');
}
function toggleRail() {
  const app = document.getElementById('app'); if (!app) return;
  const rail = app.classList.toggle('rail');
  localStorage.setItem('sidebarRail', rail ? '1' : '0');
}
function applyRailState() {
  document.getElementById('app')?.classList.toggle('rail', localStorage.getItem('sidebarRail') === '1');
}
// Workspace name in the sidebar button plus its two-letter badge.
function setSidebarWorkspace(name) {
  const n = String(name || '');
  const el = document.getElementById('sidebar-workspace'); if (el) el.textContent = n;
  const badge = document.getElementById('sidebar-workspace-badge');
  if (badge) badge.textContent = n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '·';
}

// Top bar "New": the record types the app can create from anywhere. Contact and
// supplier open on their own list page first, so the new record shows up there.
function openNewMenu(anchor) {
  const supplierLabel = (currentWorkspace?.supplier_name || t('core_supplier')).replace(/s$/i, '');
  ui.menu(anchor, [
    { label: t('new_deal'), icon: 'deals', onSelect: () => openDealModal() },
    { label: t('new_contact'), icon: 'contacts', onSelect: async () => { if (currentContactType !== 'contact') await switchPage('contacts'); currentContactType = 'contact'; openContactModal(); } },
    { label: supplierLabel, icon: 'suppliers', onSelect: async () => { if (currentContactType !== 'supplier') await switchPage('suppliers'); currentContactType = 'supplier'; openContactModal(); } },
    { label: t('new_task'), icon: 'tasks', onSelect: () => openTaskModal() },
  ], { align: 'right' });
}
// Top bar "?": shortcuts, and the product tour while the admin console has it enabled.
function openHelpMenu(anchor) {
  const items = [{ label: t('kbd_shortcuts'), icon: 'keyboard', onSelect: () => showShortcuts() }];
  if (typeof tourEnabled !== 'undefined' && tourEnabled) items.push({ label: t('start_tour'), icon: 'info', onSelect: () => startGuide() });
  ui.menu(anchor, items, { align: 'right' });
}
// Sidebar user button: Settings, theme, log out.
function openUserMenu(anchor) {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  ui.menu(anchor, [
    { label: t('nav_settings'), icon: 'settings', onSelect: () => switchPage('settings') },
    { label: t(dark ? 'light_mode' : 'dark_mode'), icon: dark ? 'sun' : 'moon', onSelect: () => toggleDarkMode() },
    { sep: true },
    { label: t('logout'), icon: 'log-out', danger: true, onSelect: () => logout() },
  ]);
}

/* ---------- command palette (pages; records come with their tabs) ---------- */
function openPalette() {
  ui.closePopover();
  if ($('.overlay .palette')) return;
  const all = $$('.sb-link[data-page]').filter(a => !a.classList.contains('hidden'))
    .map(a => ({ label: a.querySelector('.sb-text')?.textContent.trim() || a.dataset.page, page: a.dataset.page, icon: a.dataset.page }))
    .concat([{ label: t('nav_workspaces'), page: 'workspaces', icon: 'workspaces' }]);
  let sel = 0, list = all;
  const m = document.createElement('div'); m.className = 'overlay'; m.style.alignItems = 'start';
  m.innerHTML = `<div class="palette" role="dialog" aria-modal="true" aria-label="${esc(t('core_search'))}"><div class="palette-input">${icon('search')}<input id="pal-q" placeholder="${esc(t('topbar_search'))}" autocomplete="off" aria-label="${esc(t('core_search'))}"></div><div class="palette-list" role="listbox"></div><div class="palette-foot"><span><span class="kbd">↑</span> <span class="kbd">↓</span> ${esc(t('kbd_to_move'))}</span><span><span class="kbd">Enter</span> ${esc(t('kbd_to_open'))}</span><span><span class="kbd">Esc</span> ${esc(t('kbd_to_close'))}</span></div></div>`;
  document.body.appendChild(m);
  const q = $('#pal-q', m), box = $('.palette-list', m);
  const draw = () => {
    box.innerHTML = list.length ? `<div class="palette-group">${esc(t('palette_group_pages'))}</div>` + list.map((it, i) =>
      `<button class="palette-item" role="option" data-i="${i}" aria-selected="${i === sel}">${icon(it.icon)}<span class="grow truncate">${esc(it.label)}</span></button>`).join('')
      : `<div class="empty" style="padding:28px">${esc(t('palette_none'))}</div>`;
    const s = $('[aria-selected="true"]', box); s && s.scrollIntoView({ block: 'nearest' });
  };
  const close = () => { m.remove(); document.removeEventListener('keydown', key, true); };
  const run = i => { const it = list[i]; if (!it) return; close(); if (it.action) it.action(); else switchPage(it.page); };
  const key = e => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(list.length - 1, sel + 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
  };
  document.addEventListener('keydown', key, true);
  q.addEventListener('input', () => {
    const term = q.value.trim().toLowerCase();
    list = term ? all.filter(x => x.label.toLowerCase().includes(term)) : all;
    if (breakPaletteMatch(term)) list = list.concat([{ label: t('brk_title'), icon: 'keyboard', action: openBreak }]);   // the hidden way in
    sel = 0; draw();
  });
  on(m, 'click', '.palette-item', (e, el) => run(+el.dataset.i)); m.addEventListener('mousedown', e => { if (e.target === m) close(); });
  draw(); q.focus();
}
/* ---------- the break: the hidden game (js/break-game.js) and the team's board (/api/break-scores) ---------- */
// Two ways in, both hidden: the faint four squares at the foot of the sidebar, and "Kurze Pause" in the palette, which
// shows up only when one of these words is typed. The board belongs to the workspace (routes/break-scores.js); the
// signed-in user plays under their own name, so a finished game is saved without asking.
const BREAK_WORDS = ['pause', 'break', 'spiel', 'game', 'tetris', 'blocks', 'blöcke'];
function breakPaletteMatch(term) {
  const q = String(term || '').trim().toLowerCase();
  return q.length >= 4 && BREAK_WORDS.some(w => w.startsWith(q) || q.includes(w));
}
const breakTeamStore = {
  scope: 'team',
  load: () => api.get('/api/break-scores').then(r => (Array.isArray(r) ? r : [])),
  save: e => api.post('/api/break-scores', { score: e.score, lines: e.lines, level: e.level }).then(r => (Array.isArray(r) ? r : Promise.reject(r))),
};
function openBreak() {
  if (typeof brkOpen !== 'function') return;
  ui.closePopover();
  brkOpen({ t: (k, v) => (v ? tf(k, v) : t(k)), player: (currentUser && currentUser.name) || '', store: breakTeamStore });
}
function showShortcuts() {
  const row = (k, txt) => `<div class="row-between" style="padding:8px 0;border-bottom:1px solid var(--divider)"><span>${esc(txt)}</span><span class="kbd">${esc(k)}</span></div>`;
  ui.modal({ title: t('kbd_shortcuts'), size: 'sm', body: row('Ctrl K', t('sc_search')) + row('/', t('sc_search')) + row('Esc', t('sc_close')) + row('↑ ↓', t('sc_move')), footer: `<button class="btn btn-secondary" data-close>${esc(t('btn_close'))}</button>` });
}
document.addEventListener('keydown', e => {
  if (!document.getElementById('app') || document.getElementById('app').classList.contains('hidden')) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  else if (e.key === '/' && !typing && !$('.overlay') && !$('.modal-overlay:not(.hidden)')) { e.preventDefault(); openPalette(); }
});
