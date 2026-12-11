/* ═══════════════════════════════════════════════════════════════════════════
   HUBSPOT SYNC — a connected HubSpot account's deals, mirrored here
   (HUBSPOT_CHANGES Parts 2, 3 and 4). Read only: nothing is ever written to
   HubSpot (utils/hubspot.js has no call that could).

   WHOSE — Part 4, the user's own words: "sync only the one that is assigned
   … in our crm not in hubspot". Per connection (a row of workspace_hubspot)
   people of the CRM's OWN team are ticked (member_ids; none: nothing).
   WHICH PIPELINES — Part 5, the user's own words: "connect [HubSpot pipeline]
   x to our pipeline y then just check if the contact that is connected to
   that deal is the same as the deal's contact in our crm". pipeline_map:
   { "<HubSpot pipeline id>": { pipeline_id: <our pipeline>, create } } — a
   HubSpot pipeline not in it is not synced; `create` is the switch "Create a
   new deal when none is found" (default on). A connected pipeline whose
   pipeline here is gone counts as not connected (checked at every run).

   A HubSpot deal NOT LINKED YET is FOLLOWED when its contact (the first
   contact HubSpot associates with it) is a contact HERE — same email,
   lower-cased, trimmed — assigned to someone ticked, AND its HubSpot pipeline
   is connected. Anything else is left alone: looked at and passed (counted as
   `skipped`), nothing written. No contact is ever made.
     The deal is one of that contact's deals IN THE CONNECTED PIPELINE here that
     no HubSpot deal is linked to (of any connection): exactly one → linked to
     it, whatever its title; several → the one with the same title (capitals
     and spaces aside), if exactly one; else NONE FOUND:
       switch on → a NEW deal in the connected pipeline: title = dealname,
         value = amount, stage = the stage mapped to its HubSpot stage when it
         is of that pipeline, else that pipeline's first stage; assigned to the
         contact's assignee here (someone ticked); origin 'hubspot';
       switch off → nothing is written (counted `no_deal`); it is looked at
         again on its next change in HubSpot.
     Linked or made, a note says so on the deal. A deal that was here is not
     changed by being linked (imports only add); from then on HubSpot's values
     are remembered (seen — `pipeline` among them) and compared.
   (The first-import rule of Part 4 is gone: first_run_at is still written by
   the first run that finishes, nothing reads it for matching.)
   A DEAL THAT IS LINKED is followed (whatever its HubSpot pipeline) while it,
   or its contact here, is assigned to someone ticked, or its HubSpot contact is
   a contact here someone ticked's. One no longer followed is passed, and what
   it missed is said when it is followed again:
     its HubSpot stage changed → the deal here moves to the mapped stage when
       that stage is of the pipeline here that its CURRENT HubSpot pipeline is
       connected to (which also moves it into that pipeline when HubSpot moved
       it into another connected one) — the one value the sync changes — and a
       note says so; else only the note. Each such change is also an event
       (hubspot_events, kind 'stage') for the workflows.
     any other value that is watched changed (name, amount, close date, owner,
       pipeline, and the account's own deal properties when they can be read)
       → a note; the values here stay as they are.
   A HUBSPOT NOTE on a linked deal that is followed (the deal here, or its
     contact here, assigned to someone ticked) → a note here, once (hubspot_notes). Its
     text EDITED in HubSpot later → one more note here, "Note by … updated —
     <the text now>", at the time of the edit; the first one stays as it was.
     What changes nothing of the text (a note hung on another deal, the same
     text saved again) writes nothing (hubspot_notes.body_hash). Every note
     written is also an event (hubspot_events, kind 'note').

   NOTES are activities: type 'note', source 'hubspot', created_by NULL, on the
   deal and its contact. HubSpot's HTML note body becomes plain text (tags out,
   entities decoded), then the text is escaped and its line breaks made <br>:
   an activity is shown as raw HTML when it looks like HTML, so nothing from
   HubSpot may arrive as markup. Every note begins "HubSpot · <name>: ".

   ONE TRANSACTION PER HUBSPOT DEAL (deal, link, notes, events) and per note
   (note, event): a failure leaves nothing half-made of it. A deal's transaction takes the lock
   the lead webhook takes for an email (pg_advisory_xact_lock(wid,
   hashtext(email))), so that two runs never link one contact's deal twice.

   HOW FAR: deals_cursor / notes_cursor are the hs_lastmodifieddate (ms) up to
   which everything was handled. A run asks for what changed at or after the
   cursor, oldest first, at most DEAL_CAP deals and NOTE_CAP notes; the next
   run goes on from there. Seeing a deal twice changes nothing the second
   time. A record that failed holds the cursor at its time (it is tried
   again; what came after it is looked at again, which changes nothing). The
   notes are read only once the deals are caught up — a note must find its
   deal linked. The first run of a connection (cursor NULL) looks at every
   deal; changing who is ticked or which pipelines are connected
   (routes/hubspot.js) sets both cursors back to NULL, so that what is newly
   followed comes too, with its notes.

   THE ENGINE hears of a stage move as of a move by a workflow (utils/journey-
   run.js doMove), through `tell`. A deal the sync MAKES is not told to anyone:
   the first import may bring many old deals, as a contact import does.

   PER CONNECTION ONE RUN AT A TIME: sync_claim (stale after CLAIM_MS).
     preview(pool, row, key)                      what an import would do now
     run(pool, row, key, { now, tell, wait })     one run; never throws for HubSpot
     syncConnection(pool, wid, id, opts)          claim, open the key, run, write down
     tick(pool, opts) / startWorker(pool, opts)   every connection that is on
                                                  (every HUBSPOT_SYNC_MINUTES, 1–60; default 1)

   Every function takes the pool; nothing here opens the database module.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const crypto  = require('crypto');    // a note's text as a hash: was it edited over there (hubspot_notes.body_hash)
const hubspot = require('./hubspot');

const DEAL_CAP    = 500;               // deals one run looks at
const NOTE_CAP    = 500;               // notes one run looks at
const PREVIEW_CAP = 500;               // deals a preview looks at
const CLAIM_MS    = 10 * 60 * 1000;    // a run claimed longer ago than this is taken for dead
const NOTE_MAX    = 20000;             // characters of a HubSpot note that are written down
const SEARCH_GAP_MS = 250;             // HubSpot allows five searches a second per account
const EVERY_MINUTES = 1;               // how often the worker runs, unless HUBSPOT_SYNC_MINUTES names 1 to 60
const CORE = ['dealname', 'amount', 'dealstage', 'pipeline', 'hubspot_owner_id', 'closedate'];
const READ = CORE;                     // what a deal is read with: the watched values (its pipeline among them)
const LABELS = { dealname: 'Name', amount: 'Amount', dealstage: 'Stage', pipeline: 'Pipeline', hubspot_owner_id: 'Owner', closedate: 'Close date' };

class SyncError extends Error {
  constructor(code, message) { super(message || code); this.name = 'SyncError'; this.code = code; }
}

// ── pure helpers ──────────────────────────────────────────────────────────────
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
// HubSpot's note body (HTML) as plain text: scripts and styles out with what is in them, block ends and <br> as line
// breaks, every other tag out, entities decoded, runs of blank lines made one, at most NOTE_MAX characters.
function noteText(html) {
  if (typeof html !== 'string') return '';
  let s = html.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|tr|blockquote)\s*>/gi, '\n').replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<[^>]*>/g, '').replace(/<[^>]*$/, '');
  s = s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8}|#39);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k.startsWith('#x')) { const n = parseInt(k.slice(2), 16); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
    if (k.startsWith('#')) { const n = parseInt(k.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
    return Object.hasOwn(ENTITIES, k) ? ENTITIES[k] : m;
  });
  s = s.replace(/\r\n?/g, '\n').replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return s.length > NOTE_MAX ? s.slice(0, NOTE_MAX) + ' …' : s;
}
// Text as an activity holds it: escaped, its line breaks as <br> (as the CRM's own note box stores a note).
function safeHtml(text) {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/\n/g, '<br>');
}
const noteContent = (connName, text) => safeHtml(`HubSpot · ${connName}: ${text}`);

// An email as the CRM compares it: lower-cased, trimmed — or null when it is none.
function emailOf(v) {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return /^[^\s@]+@[^\s@]+$/.test(s) && s.length <= 320 ? s : null;
}
const clean = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max) : null);
function contactName(p) {
  const name = [clean(p?.firstname, 100), clean(p?.lastname, 100)].filter(Boolean).join(' ');
  return name || emailOf(p?.email) || 'HubSpot contact';
}
// A value as `seen` keeps it: text, '' for nothing.
const textOf = v => (v === null || v === undefined ? '' : String(v).trim());
function seenOf(props, names) {
  const out = {};
  for (const n of names) out[n] = textOf(props?.[n]);
  return out;
}
// What changed between what was seen and what is seen now: only properties that were seen before (a property read
// for the first time — the account's own ones after a run that could not read them — is no change).
function changesOf(before, after) {
  const was = before && typeof before === 'object' ? before : {};
  return Object.keys(after).filter(k => Object.hasOwn(was, k) && textOf(was[k]) !== textOf(after[k])).map(k => ({ prop: k, from: textOf(was[k]), to: textOf(after[k]) }));
}
// HubSpot's moments come as ISO text or as milliseconds: ms, or null.
function msOf(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = /^\d{9,16}$/.test(String(v)) ? Number(v) : Date.parse(String(v));
  return Number.isFinite(n) ? n : null;
}
const dayOf = v => { const ms = msOf(v); return ms === null ? textOf(v) : new Date(ms).toISOString().slice(0, 10); };
// The amount as a number for a new deal (HubSpot sends text), or null.
function amountOf(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).trim());
  return Number.isFinite(n) && Math.abs(n) < 1e13 ? Math.round(n * 100) / 100 : null;
}
// Of a contact's deals here in the connected pipeline that no HubSpot deal is linked to ({ id, title, mine } —
// mine: a deal this preview has given to another HubSpot deal already), the one a HubSpot deal is (Part 5): the only
// one, whatever its title; of several, the only one with the same title (capitals and spaces aside); else none.
function pickDeal(candidates, title) {
  const free = (Array.isArray(candidates) ? candidates : []).filter(d => d && !d.mine);
  if (free.length === 1) return free[0].id;
  if (!free.length) return null;
  const want = textOf(title).toLowerCase().replace(/\s+/g, ' ');
  if (!want) return null;
  const same = free.filter(d => textOf(d.title).toLowerCase().replace(/\s+/g, ' ') === want);
  return same.length === 1 ? same[0].id : null;
}
// One change in words. ctx: owner(id) → name, pipeline(id) → label, stage(id) → label, prop(name) → label.
function wordChange(ch, ctx) {
  const shown = (v, f) => (v === '' ? '(empty)' : f ? f(v) : v);
  if (ch.prop === 'hubspot_owner_id') return `Owner changed from ${shown(ch.from, ctx.owner)} to ${shown(ch.to, ctx.owner)}`;
  if (ch.prop === 'pipeline') return `Pipeline changed from ${shown(ch.from, ctx.pipeline)} to ${shown(ch.to, ctx.pipeline)}`;
  if (ch.prop === 'dealstage') return `Stage changed from ${shown(ch.from, ctx.stage)} to ${shown(ch.to, ctx.stage)}`;
  if (ch.prop === 'closedate') return `Close date changed from ${shown(ch.from, dayOf)} to ${shown(ch.to, dayOf)}`;
  const label = Object.hasOwn(LABELS, ch.prop) ? LABELS[ch.prop] : (ctx.prop ? ctx.prop(ch.prop) : ch.prop);
  const cut = v => (v.length > 300 ? v.slice(0, 300) + ' …' : v);
  return `${label} changed from ${shown(cut(ch.from))} to ${shown(cut(ch.to))}`;
}
const arr = v => (Array.isArray(v) ? v : []);
const nameOfRow = row => row.name || row.portal_name || 'HubSpot';

// ── what the workspace has: stages, members ───────────────────────────────────
// The workspace's pipelines and stages (pipelines in their order, stages in theirs). mapped(hsStage, pipelineId): the
// stage mapped to a HubSpot stage — only one that exists now AND is of that pipeline here (Part 5: a mapping into
// another pipeline counts as "only a note"); firstOf(pipelineId): that pipeline's first stage, or null.
async function stagesOf(db, row) {
  const { rows } = await db.query(
    `SELECT s.id, s.name, s.pipeline_id FROM pipeline_stages s JOIN pipelines p ON p.id = s.pipeline_id AND p.workspace_id = s.workspace_id
      WHERE s.workspace_id = $1 ORDER BY p.position, p.id, s.position, s.id`, [row.workspace_id]
  );
  const { rows: pipes } = await db.query('SELECT id FROM pipelines WHERE workspace_id = $1', [row.workspace_id]);
  const byId = new Map(rows.map(s => [Number(s.id), { id: Number(s.id), name: s.name, pipeline_id: Number(s.pipeline_id) }]));
  const map = row.stage_map && typeof row.stage_map === 'object' && !Array.isArray(row.stage_map) ? row.stage_map : {};
  const mapped = (hsStage, pipelineId) => {
    const id = Number(map[textOf(hsStage)]), st = Number.isInteger(id) ? byId.get(id) : null;
    return st && st.pipeline_id === Number(pipelineId) ? st : null;
  };
  const firstOf = pipelineId => [...byId.values()].find(st => st.pipeline_id === Number(pipelineId)) || null;
  return { byId, pipelines: new Set(pipes.map(r => Number(r.id))), mapped, firstOf };
}
// The connected HubSpot pipelines (Part 5): Map(HubSpot pipeline id → { pipeline_id, create }) — only entries whose
// pipeline here exists (stages.pipelines); `create` is on unless it is false.
function connectedOf(row, stages) {
  const map = row.pipeline_map && typeof row.pipeline_map === 'object' && !Array.isArray(row.pipeline_map) ? row.pipeline_map : {};
  const out = new Map();
  for (const [hs, v] of Object.entries(map)) {
    const id = Number(v && v.pipeline_id);
    if (Number.isInteger(id) && stages.pipelines.has(id)) out.set(textOf(hs), { pipeline_id: id, create: !(v && v.create === false) });
  }
  return out;
}
// The ticked people that are still of this workspace's team (users.workspace_id), as ids.
async function tickedOf(db, row) {
  const want = [...new Set(arr(row.member_ids).map(Number).filter(n => Number.isInteger(n) && n > 0))];
  if (!want.length) return [];
  const { rows } = await db.query('SELECT id FROM users WHERE workspace_id = $1 AND id = ANY($2::int[]) ORDER BY id', [row.workspace_id, want]);
  return rows.map(r => Number(r.id));
}
// The contact here a HubSpot deal's contact is, when it is someone ticked's: { id, assigned_to }, or null.
async function ourContact(db, wid, email, ticked) {
  if (!email || !ticked.length) return null;
  const { rows: [c] } = await db.query(
    `SELECT id, assigned_to FROM contacts WHERE workspace_id = $1 AND LOWER(TRIM(email)) = $2 AND assigned_to = ANY($3::int[])
      ORDER BY (contact_type = 'contact') DESC, id LIMIT 1`, [wid, email, ticked]
  );
  return c ? { id: Number(c.id), assigned_to: Number(c.assigned_to) } : null;
}

// ── what HubSpot has: names for the notes, the properties to watch ────────────
async function namesOf(key, row, result, call) {
  const opts = row.options && typeof row.options === 'object' ? row.options : {};
  let owners = arr(opts.owners), pipes = arr(opts.pipelines), props = [];
  try { owners = await call(() => hubspot.owners(key)); } catch (err) { if (!soft(err)) throw err; result.unavailable.push('owners'); }
  try { pipes = await call(() => hubspot.pipelines(key)); } catch (err) { if (!soft(err)) throw err; result.unavailable.push('pipelines'); }
  try { props = await call(() => hubspot.dealProperties(key)); } catch (err) { if (!soft(err)) throw err; result.unavailable.push('properties'); }
  const ownerById = new Map(owners.map(o => [textOf(o.id), o]));
  const pipeById = new Map(pipes.map(p => [textOf(p.id), p]));
  const stageById = new Map(pipes.flatMap(p => arr(p.stages).map(s => [textOf(s.id), s.label])));
  const propLabel = new Map(props.map(p => [p.name, p.label]));
  return {
    owners: ownerById, props: props.map(p => p.name).filter(n => !CORE.includes(n)),
    ctx: { owner: id => ownerById.get(id)?.name || `owner ${id}`, pipeline: id => pipeById.get(id)?.label || id, stage: id => stageById.get(id) || id, prop: n => propLabel.get(n) || n },
  };
}
// A refusal that concerns one read, not the key or HubSpot as a whole: the run goes on without it.
const soft = err => err instanceof hubspot.HubspotError && [400, 403, 404, 405].includes(err.status);
// A refusal that ends the run: said in last_sync with the route's code for it.
function stopCode(err) {
  if (!(err instanceof hubspot.HubspotError)) return null;
  return err.status === 401 ? 'rejected' : err.status === 0 ? 'unreachable' : err.status === 429 ? 'limit' : 'hubspot_error';
}

// Every deal changed since the cursor, oldest change first, a page at a time, with each one's first contact. Whose
// they are and whether their pipeline is connected is decided here, per deal (WHOSE, WHICH PIPELINES above):
// HubSpot's search names no owner and no pipeline — a linked deal is followed into any pipeline.
async function dealPage(key, row, props, since, after, call, limit = hubspot.SEARCH_MAX) {
  const page = await call(() => hubspot.searchDeals(key, { since, after, limit, properties: [...READ, ...props] }), true);
  const assoc = page.rows.length ? await call(() => hubspot.dealContacts(key, page.rows.map(r => r.id))) : new Map();
  const firstContact = new Map(page.rows.map(r => [r.id, (assoc.get(r.id) || [])[0] || null]));
  const ids = [...new Set([...firstContact.values()].filter(Boolean))];
  const contacts = ids.length ? await call(() => hubspot.readContacts(key, ids)) : new Map();
  return { ...page, firstContact, contacts };
}

// A pacer for HubSpot's calls: searches at least SEARCH_GAP_MS apart. `wait` is setTimeout's promise (a test hands its own).
function pacer(wait) {
  let last = 0;
  return async (fn, search = false) => {
    if (search) { const gap = SEARCH_GAP_MS - (Date.now() - last); if (gap > 0) await wait(gap); last = Date.now(); }
    return fn();
  };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── one HubSpot deal, in one transaction ──────────────────────────────────────
async function inTransaction(pool, fn) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const out = await fn(db);
    await db.query('COMMIT');
    return out;
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { db.release(); }
}
async function addNote(db, row, { contactId, dealId, text, at = null }) {
  const { rows: [a] } = await db.query(
    `INSERT INTO activities (workspace_id, contact_id, deal_id, type, content, created_by, source, created_at)
     VALUES ($1,$2,$3,'note',$4,NULL,'hubspot',COALESCE($5::timestamptz, NOW())) RETURNING id`,
    [row.workspace_id, contactId || null, dealId, noteContent(nameOfRow(row), text), at]
  );
  return Number(a.id);
}
// An event for the workflows (Part 5: the starts "HubSpot changed the deal's stage" and "A note arrived from HubSpot"):
// kind is one of this file's two words, never what HubSpot sent; hs_pipeline the deal's HubSpot pipeline then.
async function addEvent(db, row, dealId, kind, hsPipeline) {
  await db.query(
    `INSERT INTO hubspot_events (workspace_id, connection_id, deal_id, kind, hs_pipeline) VALUES ($1,$2,$3,$4,$5)`,
    [row.workspace_id, Number(row.id), dealId, kind === 'note' ? 'note' : 'stage', textOf(hsPipeline) || null]
  );
}

// What one HubSpot deal becomes. Answers { made, linked, moved, changes, skipped, no_deal, move } — skipped: not followed
// (WHOSE, WHICH PIPELINES), nothing written; no_deal: followed, none found and the switch off, nothing written;
// `move`: what the Engine is to hear after the commit.
async function takeDeal(db, row, deal, hsContact, s) {
  const wid = row.workspace_id, conn = Number(row.id), p = deal.properties;
  const email = hsContact ? emailOf(hsContact.email) : null;
  if (email) await db.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2))', [wid, email]);
  const ours = await ourContact(db, wid, email, s.ticked);
  const now = seenOf(p, [...CORE, ...s.props]);
  const { rows: [link] } = await db.query(
    `SELECT l.id, l.deal_id, l.seen, d.stage_id, d.contact_id, d.title, d.assigned_to, c.assigned_to AS contact_assigned_to
       FROM hubspot_deals l JOIN deals d ON d.id = l.deal_id AND d.workspace_id = l.workspace_id
       LEFT JOIN contacts c ON c.id = d.contact_id AND c.workspace_id = d.workspace_id
      WHERE l.workspace_id = $1 AND l.connection_id = $2 AND l.hs_deal_id = $3 FOR UPDATE OF l`, [wid, conn, deal.id]
  );
  const out = { made: false, linked: false, moved: false, changes: 0, skipped: false, no_deal: false, move: null };
  const hsPipeline = textOf(p.pipeline), target = s.connected.get(hsPipeline) || null;   // the pipeline here its HubSpot pipeline is connected to
  if (link) {
    const theirs = id => id !== null && id !== undefined && s.ticked.includes(Number(id));
    if (!ours && !theirs(link.assigned_to) && !theirs(link.contact_assigned_to)) { out.skipped = true; return out; }   // not followed now: what it misses is said when it is again
    const changes = changesOf(link.seen, now);
    const dealId = Number(link.deal_id), contactId = link.contact_id ? Number(link.contact_id) : null;
    for (const ch of changes) {
      let text = wordChange(ch, s.names.ctx);
      if (ch.prop === 'dealstage') {
        // only a stage of the pipeline here that its current HubSpot pipeline is connected to (into it, when HubSpot moved it there)
        const to = target ? s.stages.mapped(ch.to, target.pipeline_id) : null, from = link.stage_id ? Number(link.stage_id) : null;
        if (!to) text += ' (no stage here is set for it)';
        else if (to.id === from) text += ` — already in "${to.name}"`;
        else {
          await db.query('UPDATE deals SET stage_id = $3, pipeline_id = $4, updated_at = NOW() WHERE id = $1 AND workspace_id = $2', [dealId, wid, to.id, to.pipeline_id]);
          text += ` — moved to "${to.name}"`;
          out.moved = true;
          out.move = { dealId, contactId, title: link.title, from, to: to.id };
        }
      }
      await addNote(db, row, { contactId, dealId, text });
      if (ch.prop === 'dealstage') await addEvent(db, row, dealId, 'stage', hsPipeline);
      out.changes++;
    }
    // what is remembered: what was read now, and what could not be read this time as it was
    await db.query('UPDATE hubspot_deals SET seen = $3::jsonb, updated_at = NOW() WHERE id = $1 AND workspace_id = $2', [link.id, wid, JSON.stringify({ ...(link.seen || {}), ...now })]);
    return out;
  }
  // not linked yet: followed only through its contact here, someone ticked's, and a connected pipeline — no contact is ever made
  if (!ours || !target) { out.skipped = true; return out; }
  const contactId = ours.id;
  const { rows: candidates } = await db.query(
    `SELECT d.id, d.title FROM deals d
      WHERE d.workspace_id = $1 AND d.contact_id = $2 AND d.pipeline_id = $3 AND NOT EXISTS (SELECT 1 FROM hubspot_deals l WHERE l.deal_id = d.id)
      ORDER BY d.id`, [wid, contactId, target.pipeline_id]
  );
  let dealId = pickDeal(candidates.map(d => ({ id: Number(d.id), title: d.title })), p.dealname);
  const title = clean(p.dealname, 300) || `HubSpot deal ${deal.id}`;
  if (dealId) {
    out.linked = true;
  } else if (!target.create) {
    out.no_deal = true;   // "Create a new deal when none is found" is off: nothing — looked at again on its next change in HubSpot
    return out;
  } else {
    const stage = s.stages.mapped(p.dealstage, target.pipeline_id) || s.stages.firstOf(target.pipeline_id);
    if (!stage) throw new SyncError('no_stage', 'The connected pipeline has no stage for a new deal');
    const { rows: [d] } = await db.query(
      `INSERT INTO deals (workspace_id, contact_id, pipeline_id, stage_id, title, value, assigned_to, origin) VALUES ($1,$2,$3,$4,$5,$6,$7,'hubspot') RETURNING id`,
      [wid, contactId, stage.pipeline_id, stage.id, title, amountOf(p.amount), ours.assigned_to]
    );
    dealId = Number(d.id); out.made = true;
  }
  await db.query(
    `INSERT INTO hubspot_deals (workspace_id, connection_id, deal_id, hs_deal_id, made, seen) VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
    [wid, conn, dealId, deal.id, out.made, JSON.stringify(now)]
  );
  await addNote(db, row, { contactId, dealId, text: out.made ? 'Deal taken over from HubSpot' : `Linked to the HubSpot deal "${title}"` });
  return out;
}

// One HubSpot note, in one transaction: written down once, on the first deal it hangs on that is linked here — and once
// more each time its text is edited in HubSpot afterwards (HUBSPOT_CHANGES Part 3). body_hash is the text as last
// written down (the hash of '' while nothing was): the same text again (a note hung on another deal, saved unchanged)
// writes nothing; text that was empty and now is not is the note's first writing, not an "update"; text emptied over
// there writes nothing and keeps the hash, so text after that is compared with what was written. A row from before
// body_hash (NULL) cannot tell what was written: its next sighting with text only takes the hash.
const hashOf = text => crypto.createHash('sha256').update(String(text)).digest('hex');
async function takeNote(db, row, note, linked, names) {
  const wid = row.workspace_id, conn = Number(row.id);
  const text = noteText(note.properties.hs_note_body), hash = hashOf(text);
  const { rows: [fresh] } = await db.query(
    `INSERT INTO hubspot_notes (connection_id, hs_note_id, workspace_id, body_hash) VALUES ($1,$2,$3,$4) ON CONFLICT (connection_id, hs_note_id) DO NOTHING RETURNING hs_note_id`, [conn, note.id, wid, hash]
  );
  let updated = false;
  if (!fresh) {
    const { rows: [kept] } = await db.query('SELECT body_hash FROM hubspot_notes WHERE connection_id = $1 AND hs_note_id = $2 FOR UPDATE', [conn, note.id]);
    if (!kept || kept.body_hash === hash) return false;   // written down before, and its text is the same
    if (!text) return false;                               // emptied over there: nothing — what was written stays what an edit is compared with
    await db.query('UPDATE hubspot_notes SET body_hash = $3 WHERE connection_id = $1 AND hs_note_id = $2', [conn, note.id, hash]);
    if (kept.body_hash === null) return false;             // a row from before body_hash: it cannot tell what was written
    updated = kept.body_hash !== hashOf('');                // it was written down with text before: this is an update
  }
  if (!text) return false;    // nothing to write down: remembered, so that it is not looked at again
  const author = textOf(note.properties.hubspot_owner_id);
  const by = author ? `Note by ${names.ctx.owner(author)}` : 'Note';
  const ms = msOf(updated ? note.properties.hs_lastmodifieddate : note.properties.hs_timestamp);
  const id = await addNote(db, row, { contactId: linked.contact_id, dealId: linked.deal_id, text: `${by}${updated ? ' updated' : ''} — ${text}`, at: ms === null ? null : new Date(ms).toISOString() });
  await db.query('UPDATE hubspot_notes SET activity_id = $3 WHERE connection_id = $1 AND hs_note_id = $2', [conn, note.id, id]);
  await addEvent(db, row, linked.deal_id, 'note', linked.hs_pipeline);   // the deal's HubSpot pipeline as last seen
  return true;
}

// ── a run ─────────────────────────────────────────────────────────────────────
function emptyResult() {
  return { deals_made: 0, deals_linked: 0, deals_moved: 0, notes: 0, changes: 0, skipped: 0, no_deal: 0, errors: 0, looked: 0, more: false, unavailable: [], failed: [] };
}
// One run for a connection whose key is `key`. Never throws for HubSpot: a refusal ends the run with result.error
// (and the cursors as far as everything before was handled). Answers { result, deals_cursor, notes_cursor }.
async function run(pool, row, key, { tell = {}, wait = sleep, log = console } = {}) {
  const result = emptyResult();
  const start = v => (v === null || v === undefined ? null : Number(v));
  const dealsFrom = start(row.deals_cursor), notesFrom = start(row.notes_cursor);
  const ticked = await tickedOf(pool, row);
  if (!ticked.length) return { result: { ...result, error: 'no_owners' }, deals_cursor: dealsFrom, notes_cursor: notesFrom };
  const stages = await stagesOf(pool, row), connected = connectedOf(row, stages);
  if (!connected.size) return { result: { ...result, error: 'no_pipelines' }, deals_cursor: dealsFrom, notes_cursor: notesFrom };
  const call = pacer(wait);
  const moves = [];
  // how far everything was handled: the highest time seen, unless a record failed (then that one's time: it is tried again)
  const deals = { held: null, highest: dealsFrom }, notes = { held: null, highest: notesFrom };
  const reach = (c, ms, failed) => {
    if (ms === null) return;
    if (failed) { if (c.held === null || ms < c.held) c.held = ms; }
    else if (c.highest === null || ms > c.highest) c.highest = ms;
  };
  const failed = (what, id, err) => {
    result.errors++;
    if (result.failed.length < 20) result.failed.push({ [what]: id, error: String(err?.code || err?.message || err).slice(0, 120) });
    log.error?.(`hubspot sync (${row.id}): ${what} ${id} not taken:`, err?.message || err);
  };
  try {
    const names = await namesOf(key, row, result, call);
    const s = { names, props: names.props, stages, connected, ticked };
    // the deals
    let after = null, caughtUp = false;
    while (result.looked < DEAL_CAP) {
      const page = await dealPage(key, row, s.props, dealsFrom, after, call, Math.min(hubspot.SEARCH_MAX, DEAL_CAP - result.looked));
      for (const deal of page.rows) {
        result.looked++;
        const ms = msOf(deal.properties.hs_lastmodifieddate);
        const hsContactId = page.firstContact.get(deal.id);
        const hsContact = hsContactId ? (page.contacts.get(hsContactId) || {}) : null;
        try {
          const o = await inTransaction(pool, db => takeDeal(db, row, deal, hsContact, s));
          if (o.made) result.deals_made++;
          if (o.linked) result.deals_linked++;
          if (o.moved) { result.deals_moved++; moves.push(o.move); }
          if (o.skipped) result.skipped++;
          if (o.no_deal) result.no_deal++;
          result.changes += o.changes;
          reach(deals, ms, false);
        } catch (err) { failed('deal', deal.id, err); reach(deals, ms, true); }
      }
      if (!page.after) { caughtUp = true; break; }
      after = page.after;
    }
    result.more = !caughtUp;
    // the notes: once the deals are caught up, so that a note finds its deal linked
    if (caughtUp) {
      try {
        let looked = 0, nAfter = null, done = false;
        while (looked < NOTE_CAP) {
          const page = await call(() => hubspot.searchNotes(key, { since: notesFrom, after: nAfter, limit: Math.min(hubspot.SEARCH_MAX, NOTE_CAP - looked) }), true);
          const assoc = page.rows.length ? await call(() => hubspot.noteDeals(key, page.rows.map(r => r.id))) : new Map();
          const hsDeals = [...new Set([...assoc.values()].flat())];
          // only deals that are followed: the deal here, or its contact here, someone ticked's (WHOSE)
          const { rows: links } = hsDeals.length ? await pool.query(
            `SELECT l.hs_deal_id, l.deal_id, d.contact_id, l.seen->>'pipeline' AS hs_pipeline FROM hubspot_deals l JOIN deals d ON d.id = l.deal_id AND d.workspace_id = l.workspace_id
               LEFT JOIN contacts c ON c.id = d.contact_id AND c.workspace_id = d.workspace_id
              WHERE l.workspace_id = $1 AND l.connection_id = $2 AND l.hs_deal_id = ANY($3::text[]) AND (d.assigned_to = ANY($4::int[]) OR c.assigned_to = ANY($4::int[]))`,
            [row.workspace_id, Number(row.id), hsDeals, ticked]
          ) : { rows: [] };
          const byHs = new Map(links.map(l => [String(l.hs_deal_id), { deal_id: Number(l.deal_id), contact_id: l.contact_id ? Number(l.contact_id) : null, hs_pipeline: l.hs_pipeline || null }]));
          for (const note of page.rows) {
            looked++;
            const ms = msOf(note.properties.hs_lastmodifieddate);
            const linked = (assoc.get(note.id) || []).map(id => byHs.get(String(id))).find(Boolean);
            if (!linked) { reach(notes, ms, false); continue; }   // on no deal mirrored and followed here
            try {
              if (await inTransaction(pool, db => takeNote(db, row, note, linked, names))) result.notes++;
              reach(notes, ms, false);
            } catch (err) { failed('note', note.id, err); reach(notes, ms, true); }
          }
          if (!page.after) { done = true; break; }
          nAfter = page.after;
        }
        if (!done) result.more = true;
      } catch (err) {
        if (!soft(err)) throw err;
        result.unavailable.push('notes');   // not readable with this key, or not as the reference's pattern says: the deals go on
      }
    }
  } catch (err) {
    const code = stopCode(err);
    if (!code) throw err;
    result.error = code;
    result.message = String(err.message || '').slice(0, 200);
  }
  // the Engine hears of what moved, as of a move by a workflow (utils/journey-run.js doMove)
  for (const m of moves) {
    try {
      const to = tell.engine ? tell.engine.stageNum(m.to) : null;
      if (to && to !== tell.engine.stageNum(m.from)) {
        tell.engine.dispatchContractSigned({ workspaceId: row.workspace_id, dealId: m.dealId, contactId: m.contactId, title: m.title, stageId: to }).catch(() => {});
      }
    } catch (err) { log.error?.('hubspot sync: telling the Engine failed:', err?.message || err); }
  }
  if (!result.failed.length) delete result.failed;
  return { result, deals_cursor: deals.held !== null ? deals.held : deals.highest, notes_cursor: notes.held !== null ? notes.held : notes.highest };
}

// ── what an import would do now, without doing it ─────────────────────────────
// { deals, deals_linked, deals_new, no_deal, skipped, unmapped_stages, capped } over at most PREVIEW_CAP deals looked
// at: deals = what would be linked (or is linked and followed) and made; no_deal = followed, none found, switch off;
// skipped = looked at and left alone; unmapped_stages = the HubSpot stages of deals that would be made without a
// stage of their pipeline here set for them (they start in that pipeline's first stage).
async function preview(pool, row, key, { wait = sleep } = {}) {
  const ticked = await tickedOf(pool, row);
  if (!ticked.length) throw new SyncError('no_owners', 'Nobody is ticked: nothing would come over');
  const stages = await stagesOf(pool, row), connected = connectedOf(row, stages);
  if (!connected.size) throw new SyncError('no_pipelines', 'No HubSpot pipeline is connected: nothing would come over');
  const call = pacer(wait);
  const wid = row.workspace_id, conn = Number(row.id);
  const opts = row.options && typeof row.options === 'object' ? row.options : {};
  let labels = new Map(arr(opts.pipelines).flatMap(p => arr(p.stages).map(st => [textOf(st.id), st.label])));
  try { const pipes = await call(() => hubspot.pipelines(key)); labels = new Map(pipes.flatMap(p => arr(p.stages).map(st => [textOf(st.id), st.label]))); }
  catch (err) { if (!soft(err)) throw err; }
  const out = { deals: 0, deals_linked: 0, deals_new: 0, no_deal: 0, skipped: 0, unmapped_stages: [], capped: false };
  const claimed = new Set(), unmapped = new Map();
  let after = null, looked = 0;
  while (looked < PREVIEW_CAP) {
    const page = await dealPage(key, row, [], null, after, call, Math.min(hubspot.SEARCH_MAX, PREVIEW_CAP + 1 - looked));
    const ids = page.rows.map(r => r.id);
    const { rows: links } = ids.length ? await pool.query(
      `SELECT l.hs_deal_id, d.assigned_to, c.assigned_to AS contact_assigned_to FROM hubspot_deals l JOIN deals d ON d.id = l.deal_id AND d.workspace_id = l.workspace_id
         LEFT JOIN contacts c ON c.id = d.contact_id AND c.workspace_id = d.workspace_id
        WHERE l.workspace_id = $1 AND l.connection_id = $2 AND l.hs_deal_id = ANY($3::text[])`, [wid, conn, ids]
    ) : { rows: [] };
    const linkOf = new Map(links.map(l => [String(l.hs_deal_id), l]));
    const theirs = id => id !== null && id !== undefined && ticked.includes(Number(id));
    for (const deal of page.rows) {
      if (looked >= PREVIEW_CAP) { out.capped = true; break; }
      looked++;
      const p = deal.properties;
      const hsContactId = page.firstContact.get(deal.id);
      const c = hsContactId ? (page.contacts.get(hsContactId) || {}) : null;
      const ours = await ourContact(pool, wid, c ? emailOf(c.email) : null, ticked);
      const link = linkOf.get(deal.id);
      if (link) {
        if (ours || theirs(link.assigned_to) || theirs(link.contact_assigned_to)) { out.deals++; out.deals_linked++; } else out.skipped++;
        continue;
      }
      const target = connected.get(textOf(p.pipeline));
      if (!ours || !target) { out.skipped++; continue; }
      const { rows: candidates } = await pool.query(
        `SELECT d.id, d.title FROM deals d
          WHERE d.workspace_id = $1 AND d.contact_id = $2 AND d.pipeline_id = $3 AND NOT EXISTS (SELECT 1 FROM hubspot_deals l WHERE l.deal_id = d.id)
          ORDER BY d.id`, [wid, ours.id, target.pipeline_id]
      );
      const here = pickDeal(candidates.map(d => ({ id: Number(d.id), title: d.title, mine: claimed.has(Number(d.id)) })), p.dealname);
      if (here) { claimed.add(here); out.deals++; out.deals_linked++; }
      else if (!target.create) out.no_deal++;
      else {
        out.deals++; out.deals_new++;
        if (!stages.mapped(p.dealstage, target.pipeline_id)) {
          const id = textOf(p.dealstage);
          const u = unmapped.get(id) || { id, label: labels.get(id) || id || '(none)', count: 0 };
          u.count++; unmapped.set(id, u);
        }
      }
    }
    if (out.capped) break;
    if (!page.after) break;
    if (looked >= PREVIEW_CAP) { out.capped = true; break; }
    after = page.after;
  }
  out.unmapped_stages = [...unmapped.values()].sort((a, b) => b.count - a.count);
  return out;
}

// ── claim, run, write down ────────────────────────────────────────────────────
// One run of connection `id` of workspace `wid`: claimed (one at a time), its key opened, run, its result and
// cursors written down, the claim released. Throws SyncError: not_found, busy, no_owners, no_pipelines, reseal.
async function syncConnection(pool, wid, id, { now = new Date(), tell = {}, openKey = require('./calcom').openKey, wait = sleep, log = console } = {}) {
  const at = now instanceof Date ? now : new Date(now);
  const { rows: [row] } = await pool.query(
    `UPDATE workspace_hubspot SET sync_claim = $3 WHERE id = $1 AND workspace_id = $2 AND (sync_claim IS NULL OR sync_claim < $4) RETURNING *`,
    [id, wid, at, new Date(at.getTime() - CLAIM_MS)]
  );
  if (!row) {
    const { rows: [there] } = await pool.query('SELECT id FROM workspace_hubspot WHERE id = $1 AND workspace_id = $2', [id, wid]);
    throw new SyncError(there ? 'busy' : 'not_found');
  }
  let outcome;
  try {
    if (!arr(row.member_ids).length) throw new SyncError('no_owners');
    if (!row.pipeline_map || typeof row.pipeline_map !== 'object' || !Object.keys(row.pipeline_map).length) throw new SyncError('no_pipelines');
    let key;
    try { key = openKey(row.key_sealed); } catch { throw new SyncError('reseal'); }
    outcome = await run(pool, row, key, { tell, wait, log });
  } catch (err) {
    const code = err instanceof SyncError ? err.code : 'error';
    if (!(err instanceof SyncError)) log.error?.(`hubspot sync (${id}):`, err?.message || err);
    await pool.query('UPDATE workspace_hubspot SET sync_claim = NULL, last_sync_at = $3, last_sync = $4::jsonb WHERE id = $1 AND workspace_id = $2',
      [id, wid, at, JSON.stringify({ error: code })]).catch(() => {});
    throw err instanceof SyncError ? err : new SyncError('error', String(err?.message || err));
  }
  // the account's first import: the first run that finished without HubSpot (or nobody ticked) ending it — its start, once
  await pool.query(
    `UPDATE workspace_hubspot SET sync_claim = NULL, last_sync_at = $3, last_sync = $4::jsonb, deals_cursor = $5, notes_cursor = $6,
            first_run_at = COALESCE(first_run_at, $7::timestamptz) WHERE id = $1 AND workspace_id = $2`,
    [id, wid, at, JSON.stringify(outcome.result), outcome.deals_cursor, outcome.notes_cursor, outcome.result.error ? null : at]
  );
  return outcome.result;
}

// Every connection that is switched on, has somebody ticked and a HubSpot pipeline connected: one run each. Never throws.
async function tick(pool, { now = new Date(), tell = {}, openKey, wait = sleep, log = console } = {}) {
  const done = [];
  let rows;
  try {
    ({ rows } = await pool.query(`SELECT id, workspace_id FROM workspace_hubspot WHERE sync_on AND jsonb_array_length(member_ids) > 0 AND pipeline_map <> '{}'::jsonb ORDER BY id`));
  } catch (err) { log.error?.('hubspot sync: the connections could not be read:', err?.message || err); return done; }
  for (const r of rows) {
    try { done.push({ id: Number(r.id), result: await syncConnection(pool, r.workspace_id, Number(r.id), { now, tell, ...(openKey ? { openKey } : {}), wait, log }) }); }
    catch (err) { done.push({ id: Number(r.id), error: err?.code || 'error' }); }
  }
  return done;
}

// The worker's interval in ms: HUBSPOT_SYNC_MINUTES as a whole number from 1 to 60; anything else (unset, 0, 1.5,
// 90, words) is the default, EVERY_MINUTES.
function everyMs(value) {
  const text = String(value ?? '').trim();
  const n = /^\d{1,2}$/.test(text) ? Number(text) : NaN;
  return (n >= 1 && n <= 60 ? n : EVERY_MINUTES) * 60 * 1000;
}

let worker = null;
function startWorker(pool, { intervalMs = everyMs(process.env.HUBSPOT_SYNC_MINUTES), tell = {}, log = console } = {}) {
  if (worker) return worker;
  let busy = false;
  const go = async () => {
    if (busy) return null;
    busy = true;
    try { return await tick(pool, { tell, log }); }
    catch (err) { log.error('hubspot sync worker:', err?.message || err); return null; }
    finally { busy = false; }
  };
  const timer = setInterval(() => { go(); }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  worker = { tick: go, stop() { clearInterval(timer); worker = null; } };
  return worker;
}

module.exports = {
  DEAL_CAP, NOTE_CAP, PREVIEW_CAP, CLAIM_MS, EVERY_MINUTES, everyMs, CORE, READ, SyncError,
  noteText, safeHtml, noteContent, emailOf, contactName, seenOf, changesOf, msOf, amountOf, pickDeal, wordChange,
  stagesOf, connectedOf, tickedOf, ourContact, takeDeal, takeNote, hashOf, run, preview, syncConnection, tick, startWorker,
};
