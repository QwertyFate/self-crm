/* ═══════════════════════════════════════════════════════════════════════════
   HUBSPOT — /api/integrations/hubspot (HUBSPOT_CHANGES Parts 1 and 1b: the
   connections; Parts 2 to 4: what is mirrored, the preview, the sync)

   A workspace reads from up to MAX_CONNECTIONS HubSpot accounts, each under
   a NAME the workspace gives it ("HubSpot Sales DE") so that nobody confuses
   them: the name is what a deal, a note or a workflow will say it came from.
   The CRM mirrors the HubSpot deals of the contacts and deals of chosen people
   of its OWN team (Parts 2 to 4: who, stage mapping, first import, the sync —
   utils/hubspot-sync.js says whose a deal is); this file CONNECTS:
   it takes a HubSpot service key, asks HubSpot which account it is of and
   what it may read, and keeps the key sealed (utils/calcom.js sealKey /
   openKey, as the Cal.com and Calendly keys are kept).

   Everyone in the workspace may read the list; connecting, renaming,
   checking again and disconnecting are for owners and admins. A key is sent
   once and never comes back: the answer has the account, what the key can
   read, and how many deals and contacts it sees — never the key.

     GET    /            { connections: [...], can_manage, max }
     POST   /connect     { key, name? } → asks HubSpot, saves, answers the list
                         and `id`, the connection it made or renewed
     PUT    /:id         { name } → renames
     POST   /:id/check   asks HubSpot again with the saved key (scopes changed
                         in HubSpot, the key rotated or revoked)
     DELETE /:id         forgets that connection. Nothing in the CRM is deleted
                         (the links of its deals and notes go with it).

   WHAT IS MIRRORED (Parts 2 to 5; utils/hubspot-sync.js does the work):
     GET    /            each connection also has `settings` (member_ids — ids
                         of the CRM's own team, Part 4 —, pipeline_map — Part 5:
                         { "<HubSpot pipeline id>": { pipeline_id, create } },
                         which HubSpot pipeline is synced into which pipeline
                         here and whether a deal is made when none is found —,
                         stage_map, sync_on), `options` (HubSpot's owners — who
                         wrote a note — and pipelines, as last read), `sync`
                         (last_at, last, linked, running) and `first_run_at`
     POST   /:id/options reads the owners and the deal pipelines from HubSpot now
     PUT    /:id/settings any of the four settings; what is not sent stays. A
                         change of who is ticked or of the connected pipelines
                         sets both cursors back, so that what is newly followed
                         comes too. Passed over when sent: `owner_ids` (Part 2),
                         `pipeline_ids` and `target_pipeline_id` (Parts 2–4,
                         replaced by pipeline_map).
     POST   /:id/preview what an import would do now (nothing is written)
     POST   /:id/sync    one run now: { result }
   Refusals beside the ones below: settings (a setting of the wrong shape),
   member (someone ticked is not of this workspace's team), stage / pipeline
   (not one of this workspace), no_owners (nobody ticked), no_pipelines (no
   HubSpot pipeline connected), busy (a run of this connection is under way).

   ONE ROW PER HUBSPOT ACCOUNT. A key of an account that is connected already
   renews that connection (a rotated key) and keeps its name unless one is
   sent; it never makes a second row.

   THE NAME: up to MAX_NAME characters, one per workspace whatever the
   capitals. Sent empty on connect, it is the name the account has in HubSpot
   (with " 2", " 3" … when that is taken).

   REFUSALS carry a `code`: key_shape (not a key at all), rejected (HubSpot
   says the key is not valid), unreachable (HubSpot not reached), limit (asked
   too often), hubspot_error (anything else HubSpot answered), max (no more
   connections), name (none, or too long), name_taken, not_found, reseal (the
   saved key cannot be opened any more: connect again).

   A key that is valid but lacks a scope is NOT refused: the connection is
   saved and the answer says, per ability, what the key cannot read — so the
   person sees which scope to add in HubSpot and presses "Check again".
   ═══════════════════════════════════════════════════════════════════════════ */
const express     = require('express');
const router      = express.Router();
const { pool }    = require('../db');
const requireAuth = require('../middleware/auth');
const hubspot     = require('../utils/hubspot');   // the HubSpot client: reads only
const calcom      = require('../utils/calcom');    // the sealing of the key, shared with the Cal.com key
const sync        = require('../utils/hubspot-sync');   // what is mirrored, the preview, a run (Parts 2 and 3)

const MAX_CONNECTIONS = 5;
const MAX_NAME = 60;

const canManage = role => role === 'owner' || role === 'admin';
function requireManage(req, res, next) {
  if (!canManage(req.userRole)) return res.status(403).json({ error: 'Owner or admin only' });
  next();
}
const idOf = v => (/^[1-9]\d{0,9}$/.test(String(v)) ? Number(v) : null);

async function loadRows(wid) {
  const { rows } = await pool.query(
    `SELECT h.*, u.name AS connected_by_name,
            (SELECT COUNT(*) FROM hubspot_deals l WHERE l.connection_id = h.id AND l.workspace_id = h.workspace_id)::int AS linked
       FROM workspace_hubspot h LEFT JOIN users u ON u.id = h.connected_by WHERE h.workspace_id=$1 ORDER BY h.id`, [wid]
  );
  return rows;
}
// The name a connection goes by: the one it was given, else (a connection of the first day) the account's own.
const nameOf = row => row.name || row.portal_name || 'HubSpot';

// What the browser sees of one connection. Never the sealed key.
function view(row) {
  const can = row.can && typeof row.can === 'object' ? row.can : {};
  return {
    id: Number(row.id), name: nameOf(row),
    portal_id: row.portal_id === null || row.portal_id === undefined ? null : Number(row.portal_id),
    account: row.portal_name || null, domain: row.ui_domain || null, timezone: row.hs_timezone || null, currency: row.hs_currency || null,
    // per ability: true, or why not ('scope', 'limit', 'error'); one the server never asked reads false
    can: Object.fromEntries(hubspot.ABILITIES.map(a => [a, can[a] === true ? true : typeof can[a] === 'string' ? can[a] : false])),
    missing_scopes: Array.isArray(row.missing_scopes) ? row.missing_scopes : [],
    deals: row.deals_seen ?? null, contacts: row.contacts_seen ?? null,
    connected_by: row.connected_by, connected_by_name: row.connected_by_name || null,
    connected_at: row.connected_at, checked_at: row.checked_at, last_error: row.last_error || null,
    first_run_at: row.first_run_at || null,
    settings: settingsView(row),
    options: { owners: list(row.options?.owners), pipelines: list(row.options?.pipelines) },
    sync: { last_at: row.last_sync_at || null, last: row.last_sync && typeof row.last_sync === 'object' ? row.last_sync : null, linked: Number(row.linked) || 0,
      running: !!row.sync_claim && new Date(row.sync_claim).getTime() > Date.now() - sync.CLAIM_MS },
  };
}
const list = v => (Array.isArray(v) ? v : []);
const plain = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
function settingsView(row) {
  const map = plain(row.stage_map), pipes = plain(row.pipeline_map);
  return {
    member_ids: list(row.member_ids).map(Number).filter(n => Number.isInteger(n) && n > 0),
    pipeline_map: Object.fromEntries(Object.entries(pipes).filter(([, v]) => v && Number.isInteger(Number(v.pipeline_id)) && Number(v.pipeline_id) > 0)
      .map(([k, v]) => [k, { pipeline_id: Number(v.pipeline_id), create: v.create !== false }])),
    stage_map: Object.fromEntries(Object.entries(map).filter(([, v]) => Number.isInteger(Number(v)) && Number(v) > 0).map(([k, v]) => [k, Number(v)])),
    sync_on: !!row.sync_on,
  };
}
const answer = (rows, role) => ({ connections: rows.map(view), can_manage: canManage(role), max: MAX_CONNECTIONS });

// A name as sent: trimmed, its inner space runs made one. '' when nothing was sent; null when it is no name.
function cleanName(raw) {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim();
  return name.length > MAX_NAME ? null : name;
}
const takenBy = (rows, name, exceptId = null) => rows.find(r => Number(r.id) !== exceptId && nameOf(r).toLowerCase() === name.toLowerCase()) || null;
// The account's own name as a connection's name — with " 2", " 3" … while another connection goes by it.
function freeName(rows, wanted) {
  const base = (wanted || 'HubSpot').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME - 4) || 'HubSpot';
  for (let n = 1; n <= MAX_CONNECTIONS + 1; n++) { const name = n === 1 ? base : `${base} ${n}`; if (!takenBy(rows, name)) return name; }
  return `${base} ${Date.now()}`;
}

// HubSpot's failure → this route's status. 401: the key is not valid (any more). 0: HubSpot was not reached.
function failure(res, err) {
  if (!(err instanceof hubspot.HubspotError)) return null;
  if (err.status === 401) return res.status(400).json({ error: 'HubSpot rejected the key: ' + err.message, code: 'rejected' });
  if (err.status === 0)   return res.status(502).json({ error: err.message, code: 'unreachable' });
  if (err.status === 429) return res.status(502).json({ error: 'HubSpot is asked too often right now; try again in a moment', code: 'limit' });
  return res.status(502).json({ error: 'HubSpot answered with an error: ' + err.message, code: 'hubspot_error', detail: err.message });
}

// Asks HubSpot what the key is of and what it may read. Throws HubspotError for what concerns the key as a whole.
async function ask(key) {
  const account = await hubspot.account(key);
  const seen = await hubspot.probe(key);
  return { account, ...seen };
}
const NOT_FOUND  = { error: 'This HubSpot connection does not exist (any more)', code: 'not_found' };
const RESEAL     = { error: 'The stored key cannot be read any more; connect this HubSpot account again', code: 'reseal' };
const NAME       = { error: `A connection needs a name of up to ${MAX_NAME} characters`, code: 'name' };
const NAME_TAKEN = { error: 'Another HubSpot connection of this workspace has that name', code: 'name_taken' };

router.get('/', requireAuth, async (req, res, next) => {
  try {
    res.json(answer(await loadRows(req.workspaceId), req.userRole));
  } catch (err) { next(err); }
});

router.post('/connect', requireAuth, requireManage, async (req, res, next) => {
  try {
    const wid = req.workspaceId;
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    if (!hubspot.isKeyShaped(key)) return res.status(400).json({ error: 'That does not look like a HubSpot service key', code: 'key_shape' });
    const typed = cleanName(req.body?.name);
    if (typed === null) return res.status(400).json(NAME);
    let got;
    try { got = await ask(key); }
    catch (err) {
      if (failure(res, err)) return;
      throw err;
    }
    const a = got.account, rows = await loadRows(wid);
    const same = rows.find(r => Number(r.portal_id) === a.portalId) || null;   // this account is connected already: its key is renewed
    if (!same && rows.length >= MAX_CONNECTIONS) return res.status(409).json({ error: `A workspace connects up to ${MAX_CONNECTIONS} HubSpot accounts`, code: 'max' });
    if (typed && takenBy(rows, typed, same ? Number(same.id) : null)) return res.status(409).json(NAME_TAKEN);
    const facts = [a.portalId, a.name, a.domain, a.timezone, a.currency, JSON.stringify(got.can), JSON.stringify(got.missing), got.counts.deals, got.counts.contacts];
    let id;
    if (same) {
      id = Number(same.id);
      await pool.query(
        `UPDATE workspace_hubspot SET key_sealed=$3, name=$4, portal_id=$5, portal_name=$6, ui_domain=$7, hs_timezone=$8, hs_currency=$9, can=$10::jsonb, missing_scopes=$11::jsonb,
                deals_seen=$12, contacts_seen=$13, connected_by=$14, connected_at=NOW(), checked_at=NOW(), updated_at=NOW(), last_error=NULL
          WHERE id=$1 AND workspace_id=$2`,
        [id, wid, calcom.sealKey(key), typed || same.name || '', ...facts, req.userId]
      );
    } else {
      const { rows: [made] } = await pool.query(
        `INSERT INTO workspace_hubspot
           (workspace_id, key_sealed, name, portal_id, portal_name, ui_domain, hs_timezone, hs_currency, can, missing_scopes, deals_seen, contacts_seen, connected_by, connected_at, checked_at, updated_at, last_error)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,NOW(),NOW(),NOW(),NULL)
         RETURNING id`,
        [wid, calcom.sealKey(key), typed || freeName(rows, a.name), ...facts, req.userId]
      );
      id = Number(made.id);
    }
    res.json({ ...answer(await loadRows(wid), req.userRole), id, renewed: !!same });
  } catch (err) {
    if (err && err.code === '23505') return res.status(409).json(/name/.test(String(err.constraint)) ? NAME_TAKEN : { error: 'That HubSpot account was connected a moment ago; read the list again', code: 'duplicate' });   // two at once
    next(err);
  }
});

router.put('/:id', requireAuth, requireManage, async (req, res, next) => {
  try {
    const wid = req.workspaceId, id = idOf(req.params.id);
    const name = cleanName(req.body?.name);
    if (!name) return res.status(400).json(NAME);
    const rows = await loadRows(wid);
    if (!id || !rows.some(r => Number(r.id) === id)) return res.status(404).json(NOT_FOUND);
    if (takenBy(rows, name, id)) return res.status(409).json(NAME_TAKEN);
    await pool.query('UPDATE workspace_hubspot SET name=$3, updated_at=NOW() WHERE id=$1 AND workspace_id=$2', [id, wid, name]);
    res.json({ ...answer(await loadRows(wid), req.userRole), id });
  } catch (err) {
    if (err && err.code === '23505') return res.status(409).json(NAME_TAKEN);
    next(err);
  }
});

router.post('/:id/check', requireAuth, requireManage, async (req, res, next) => {
  try {
    const wid = req.workspaceId, id = idOf(req.params.id);
    const row = id ? (await loadRows(wid)).find(r => Number(r.id) === id) : null;
    if (!row) return res.status(404).json(NOT_FOUND);
    let key;
    try { key = calcom.openKey(row.key_sealed); }
    catch { return res.status(409).json(RESEAL); }
    let got;
    try { got = await ask(key); }
    catch (err) {
      // why the check failed stays on the card until one succeeds; the connection itself is kept
      if (err instanceof hubspot.HubspotError) await pool.query('UPDATE workspace_hubspot SET last_error=$3, checked_at=NOW(), updated_at=NOW() WHERE id=$1 AND workspace_id=$2', [id, wid, err.message.slice(0, 300)]);
      if (failure(res, err)) return;
      throw err;
    }
    const a = got.account;
    // the key answers for another account than the one this connection is of: it is not taken for it
    if (row.portal_id !== null && row.portal_id !== undefined && Number(row.portal_id) !== a.portalId) {
      await pool.query('UPDATE workspace_hubspot SET last_error=$3, checked_at=NOW(), updated_at=NOW() WHERE id=$1 AND workspace_id=$2', [id, wid, 'The key now belongs to another HubSpot account']);
      return res.status(409).json({ error: 'The key now belongs to another HubSpot account; connect that account anew', code: 'hubspot_error' });
    }
    await pool.query(
      `UPDATE workspace_hubspot SET portal_name=$3, ui_domain=$4, hs_timezone=$5, hs_currency=$6, can=$7::jsonb, missing_scopes=$8::jsonb,
              deals_seen=$9, contacts_seen=$10, checked_at=NOW(), updated_at=NOW(), last_error=NULL WHERE id=$1 AND workspace_id=$2`,
      [id, wid, a.name, a.domain, a.timezone, a.currency, JSON.stringify(got.can), JSON.stringify(got.missing), got.counts.deals, got.counts.contacts]
    );
    res.json({ ...answer(await loadRows(wid), req.userRole), id });
  } catch (err) { next(err); }
});

router.delete('/:id', requireAuth, requireManage, async (req, res, next) => {
  try {
    const wid = req.workspaceId, id = idOf(req.params.id);
    const { rowCount } = id ? await pool.query('DELETE FROM workspace_hubspot WHERE id=$1 AND workspace_id=$2', [id, wid]) : { rowCount: 0 };
    if (!rowCount) return res.status(404).json(NOT_FOUND);
    res.json({ success: true, ...answer(await loadRows(wid), req.userRole) });
  } catch (err) { next(err); }
});

// ── what is mirrored (Parts 2 and 3) ─────────────────────────────────────────
const MAX_MEMBERS = 200, MAX_PIPELINES = 50, MAX_STAGES = 500;
const HS_ID = /^[A-Za-z0-9_-]{1,64}$/;      // HubSpot's ids of pipelines and stages ("default", "appointmentscheduled", "12345")
const SETTINGS = { error: 'A setting is not of the shape it needs', code: 'settings' };
// The settings as sent: { set: { column: value } } with only what was sent, or { code } — the CRM's stages and
// pipeline must be this workspace's.
async function settingsFrom(body, wid) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  if (!b) return { code: 'settings' };
  const set = {};
  // who: people of this workspace's own team (Part 4) — whole numbers, each a user of this workspace
  if (b.member_ids !== undefined) {
    const v = b.member_ids;
    if (!Array.isArray(v) || v.length > MAX_MEMBERS || !v.every(x => Number.isInteger(x) && x > 0 && x <= 2147483647)) return { code: 'settings' };
    const want = [...new Set(v)];
    if (want.length) {
      const { rows } = await pool.query('SELECT id FROM users WHERE workspace_id = $1 AND id = ANY($2::int[])', [wid, want]);
      if (rows.length !== want.length) return { code: 'member' };
    }
    set.member_ids = want;
  }
  // which HubSpot pipeline is synced into which pipeline here (Part 5): HubSpot's ids as keys, our pipelines (this
  // workspace's) as values, each with its switch "Create a new deal when none is found"
  if (b.pipeline_map !== undefined) {
    const m = b.pipeline_map;
    if (!m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).length > MAX_PIPELINES) return { code: 'settings' };
    const out = {};
    for (const [k, v] of Object.entries(m)) {
      if (!HS_ID.test(k) || !v || typeof v !== 'object' || Array.isArray(v)) return { code: 'settings' };
      if (!Number.isInteger(v.pipeline_id) || v.pipeline_id <= 0 || v.pipeline_id > 2147483647 || typeof v.create !== 'boolean') return { code: 'settings' };
      out[k] = { pipeline_id: v.pipeline_id, create: v.create };
    }
    const want = [...new Set(Object.values(out).map(v => v.pipeline_id))];
    if (want.length) {
      const { rows } = await pool.query('SELECT id FROM pipelines WHERE workspace_id = $1 AND id = ANY($2::int[])', [wid, want]);
      if (rows.length !== want.length) return { code: 'pipeline' };
    }
    set.pipeline_map = out;
  }
  if (b.stage_map !== undefined) {
    const m = b.stage_map;
    if (!m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).length > MAX_STAGES) return { code: 'settings' };
    const out = {};
    for (const [k, v] of Object.entries(m)) {
      if (!HS_ID.test(k)) return { code: 'settings' };
      if (v === null || v === '' || v === undefined) continue;   // "only a note": not in the map
      const n = Number(v);
      if (!Number.isInteger(n) || n <= 0 || n > 2147483647 || (typeof v !== 'number' && !/^\d+$/.test(String(v)))) return { code: 'settings' };
      out[k] = n;
    }
    const want = [...new Set(Object.values(out))];
    if (want.length) {
      const { rows } = await pool.query('SELECT id FROM pipeline_stages WHERE workspace_id = $1 AND id = ANY($2::int[])', [wid, want]);
      if (rows.length !== want.length) return { code: 'stage' };
    }
    set.stage_map = out;
  }
  if (b.sync_on !== undefined) { if (typeof b.sync_on !== 'boolean') return { code: 'settings' }; set.sync_on = b.sync_on; }
  return { set };
}
const sameIds = (a, b) => { const x = new Set(list(a).map(String)), y = new Set(list(b).map(String)); return x.size === y.size && [...x].every(v => y.has(v)); };
// two pipeline maps alike: the same HubSpot pipelines into the same pipelines here, with the same switches (the order aside)
const sameMap = (a, b) => { const x = settingsView({ pipeline_map: a }).pipeline_map, y = settingsView({ pipeline_map: b }).pipeline_map; return Object.keys(x).length === Object.keys(y).length && Object.keys(x).every(k => y[k] && y[k].pipeline_id === x[k].pipeline_id && y[k].create === x[k].create); };
// the connection of this workspace with this id, with its key opened — or the refusal already sent
async function opened(req, res) {
  const id = idOf(req.params.id);
  const row = id ? (await loadRows(req.workspaceId)).find(r => Number(r.id) === id) : null;
  if (!row) { res.status(404).json(NOT_FOUND); return null; }
  try { return { row, id, key: calcom.openKey(row.key_sealed) }; }
  catch { res.status(409).json(RESEAL); return null; }
}
const REFUSED = { no_owners: [409, 'Nobody is ticked: nothing comes over'], no_pipelines: [409, 'No HubSpot pipeline is connected: nothing comes over'],
  busy: [409, 'A run of this connection is under way; try again in a moment'],
  not_found: [404, NOT_FOUND.error], reseal: [409, RESEAL.error] };
const STOPPED = { rejected: 400, unreachable: 502, limit: 502, hubspot_error: 502 };

router.post('/:id/options', requireAuth, requireManage, async (req, res, next) => {
  try {
    const got = await opened(req, res); if (!got) return;
    const before = got.row.options && typeof got.row.options === 'object' ? got.row.options : {};
    const options = { owners: list(before.owners), pipelines: list(before.pipelines) }, unavailable = [];
    for (const [what, read] of [['owners', () => hubspot.owners(got.key)], ['pipelines', () => hubspot.pipelines(got.key)]]) {
      try { options[what] = await read(); }
      catch (err) {
        if (err instanceof hubspot.HubspotError && [400, 403, 404].includes(err.status)) { unavailable.push(what); continue; }   // this key may not read it: what was read before stays
        if (failure(res, err)) return;
        throw err;
      }
    }
    await pool.query('UPDATE workspace_hubspot SET options = $3::jsonb, updated_at = NOW() WHERE id = $1 AND workspace_id = $2', [got.id, req.workspaceId, JSON.stringify(options)]);
    res.json({ ...answer(await loadRows(req.workspaceId), req.userRole), id: got.id, unavailable });
  } catch (err) { next(err); }
});

router.put('/:id/settings', requireAuth, requireManage, async (req, res, next) => {
  try {
    const wid = req.workspaceId, id = idOf(req.params.id);
    const row = id ? (await loadRows(wid)).find(r => Number(r.id) === id) : null;
    if (!row) return res.status(404).json(NOT_FOUND);
    const out = await settingsFrom(req.body, wid);
    if (out.code === 'stage') return res.status(400).json({ error: 'A stage is not one of this workspace', code: 'stage' });
    if (out.code === 'pipeline') return res.status(400).json({ error: 'The pipeline is not one of this workspace', code: 'pipeline' });
    if (out.code === 'member') return res.status(400).json({ error: 'Someone ticked is not a member of this workspace', code: 'member' });
    if (out.code) return res.status(400).json(SETTINGS);
    const set = out.set, cols = Object.keys(set);
    // who or which pipelines changed: the deals (and the notes on them) are read from the beginning, so that what is newly followed comes too
    const widened = ('member_ids' in set && !sameIds(set.member_ids, row.member_ids)) || ('pipeline_map' in set && !sameMap(set.pipeline_map, row.pipeline_map));
    if (cols.length || widened) {
      const json = new Set(['member_ids', 'pipeline_map', 'stage_map']);
      const parts = cols.map((c, i) => `${c} = $${i + 3}${json.has(c) ? '::jsonb' : ''}`);   // the names are this file's own four, never what was sent
      if (widened) parts.push('deals_cursor = NULL', 'notes_cursor = NULL');
      await pool.query(`UPDATE workspace_hubspot SET ${parts.join(', ')}, updated_at = NOW() WHERE id = $1 AND workspace_id = $2`,
        [id, wid, ...cols.map(c => (json.has(c) ? JSON.stringify(set[c]) : set[c]))]);
    }
    res.json({ ...answer(await loadRows(wid), req.userRole), id });
  } catch (err) { next(err); }
});

router.post('/:id/preview', requireAuth, requireManage, async (req, res, next) => {
  try {
    const got = await opened(req, res); if (!got) return;
    let preview;
    try { preview = await sync.preview(pool, got.row, got.key); }
    catch (err) {
      if (err instanceof sync.SyncError && Object.hasOwn(REFUSED, err.code)) return res.status(REFUSED[err.code][0]).json({ error: REFUSED[err.code][1], code: err.code });
      if (failure(res, err)) return;
      throw err;
    }
    res.json({ preview, id: got.id });
  } catch (err) { next(err); }
});

router.post('/:id/sync', requireAuth, requireManage, async (req, res, next) => {
  try {
    const wid = req.workspaceId, id = idOf(req.params.id);
    if (!id) return res.status(404).json(NOT_FOUND);
    let result;
    try { result = await sync.syncConnection(pool, wid, id, { tell: { engine: require('../utils/engine') } }); }
    catch (err) {
      if (err instanceof sync.SyncError && Object.hasOwn(REFUSED, err.code)) return res.status(REFUSED[err.code][0]).json({ error: REFUSED[err.code][1], code: err.code });
      throw err;
    }
    const body = { ...answer(await loadRows(wid), req.userRole), id, result };
    // nobody (left) ticked, no pipeline (left) connected — found by the run itself: a refusal as when found before it
    if (result && (result.error === 'no_owners' || result.error === 'no_pipelines')) return res.status(409).json({ ...body, error: REFUSED[result.error][1], code: result.error });
    // HubSpot ended the run: said as a refusal, with what was done before it
    if (result && Object.hasOwn(STOPPED, result.error)) return res.status(STOPPED[result.error]).json({ ...body, error: result.message || 'HubSpot ended the run', code: result.error });
    res.json(body);
  } catch (err) { next(err); }
});

router.limits = { MAX_CONNECTIONS, MAX_NAME, MAX_MEMBERS, MAX_PIPELINES, MAX_STAGES };
module.exports = router;
