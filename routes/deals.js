/* ═══════════════════════════════════════════════════════════════════════════
   /api/deals — the pipeline. Deals, their stage, and their linked listings.

   A DEAL belongs to exactly one pipeline and (usually) one of that pipeline's
   stages. stage_id is nullable and the FK is ON DELETE SET NULL, so deleting a
   stage leaves its deals in place with no stage rather than destroying them.
   contact_id and supplier_id both point at `contacts` — a supplier is just a
   contact with contact_type='supplier'.

   THE LIST AND DETAIL QUERIES FLATTEN everything the UI needs into each row
   (contact name/email/phone/company, supplier name, stage name + colour,
   assignee name) so the board can render without a second request.

   MOVING A DEAL IS NOT JUST AN UPDATE. POST /, PUT /:id and
   PATCH /:id/stage all:
     1. read the row FIRST to learn the previous stage,
     2. write,
     3. notify the workspace,
     4. and, only when the stage actually CHANGED to one of the workspace's
        configured trigger stages, fire an outbound Engine event through
        fireEngine() → utils/engine.js → dispatchContractSigned().
   That dispatch is fire-and-forget: it never throws into the request, and the
   route does not wait for the HTTP delivery. Everything it does is visible
   afterwards in engine_deliveries (GET /api/engine/deliveries).

   A NEW DEAL (POST / only) may also get a phone call: when the workspace has
   fonio on for deals made by hand, utils/fonio-calls.js schedules fonio's call
   to the deal's contact (FONIO_CHANGES). It never fails the request; what it
   decided is in fonio_calls (GET /api/integrations/fonio/calls).

   A DEAL'S STAGE IS ONE OF ITS OWN PIPELINE'S (DEALS_BOARD_CHANGES Part 1).
   PATCH /:id/stage — what the board's drag and drop, the card's menu, the deal
   window's stepper and the Onboarding page call — answers 400 (code 'stage')
   to a stage of another pipeline, to a stage that does not exist and to what
   is no stage id; nothing is written and nothing is fired. No stage at all
   (null) stays allowed. The Deals board can show the columns of every pipeline
   at once, so the rule cannot live in the screen alone. POST / and PUT /:id
   still take pipeline and stage as the deal form sends them.

   ASSIGNING MANY AT ONCE (BULK_EDIT_CHANGES Part 2). POST /bulk/assign gives
   the deals ticked in the Deals list to one member, or to nobody (null), in
   ONE statement: they all change or, when it fails, none does. The member
   must be one of this workspace; a deal that is gone, is another workspace's
   or is one the member may not see is simply not among the changed ones, and
   the answer says how many were. Only the assignee and updated_at change. It
   does NOT notify the workspace — PUT /:id posts "Deal updated" for one deal;
   fifty at once would be fifty of them — and the Engine has nothing to hear
   (it listens to stages). A workflow that starts when a deal is assigned
   sees every one of them at its next tick, as it would one by one.

   urgency is an integer 0-4, clamped by clampUrgency() — never trust the body.

   WHO SEES A DEAL. When the workspace holds members to what is assigned to
   them (utils/visibility.js), every statement here that reads or changes a
   deal by id, and the list, carries visibility.deals(): a deal that is not the
   member's is a 404, exactly as if it did not exist. A member may hand a deal
   to someone else (it then leaves their view) but may only put it on a contact
   they can see. Owners, admins and workspaces without the switch run the
   statements unchanged.

   ENDPOINTS
     GET    /?pipeline_id=&contact_id=
     GET    /:id                      + its linked listings
     POST   / · PUT /:id · DELETE /:id
     PATCH  /:id/stage                what drag and drop calls
     PATCH  /:id/urgency
     POST   /bulk/assign              { dealIds: [...], assigned_to: id | null }
     GET/POST /:id/objects · DELETE /:id/objects/:objectId   listing links

   ⚠ The three /:id/objects handlers query deal_objects by the id in the URL
     without an AND workspace_id — see §8 of readmedev.md.
   ═══════════════════════════════════════════════════════════════════════════ */

const express     = require('express');
const router      = express.Router();
const { pool }    = require('../db');
const requireAuth = require('../middleware/auth');
const { notify }  = require('../notifications');
const engine      = require('../utils/engine');
const baseUrl     = require('../utils/base-url');
const fonioCalls  = require('../utils/fonio-calls');   // fonio calls a new deal's contact (FONIO_CHANGES Part 3)
const visibility  = require('../utils/visibility');    // members held to what is assigned to them
const { isId, idList } = require('../utils/ids');      // what a bulk action may name as an id

router.use(requireAuth);

function clampUrgency(v) {
  const n = parseInt(v, 10);
  if (!Number.isInteger(n)) return 0;
  return Math.min(4, Math.max(0, n));
}

// A stage id as the screen sends it: a whole number above 0, as a number or as its digits — nothing
// else is handed to the database as one.
function isStageId(v) {
  return (typeof v === 'number' || typeof v === 'string') && /^[1-9]\d{0,8}$/.test(String(v));
}

// Tell the Upgrads Engine when a deal lands in a trigger stage. Fire-and-forget:
// the dispatcher checks the workspace settings itself and never throws into the route.
// The acting user's timezone dates the signature (`unterschrieben_am`) the way they saw it.
function fireEngine(req, { dealId, contactId, title, stageId }) {
  engine.dispatchContractSigned({
    workspaceId: req.workspaceId, dealId: Number(dealId),
    contactId: contactId ? Number(contactId) : null, title, stageId,
    timezone: req.userTimezone,
    baseUrl:  baseUrl(req),   // makes dokument_url absolute when a contract document exists
  }).catch(() => {});
}

router.get('/', async (req, res, next) => {
  try {
    const pipeline_id = parseInt(req.query.pipeline_id) || null;
    const contact_id  = parseInt(req.query.contact_id)  || null;
    const params = [req.workspaceId];
    let filter = '';
    if (pipeline_id) { params.push(pipeline_id); filter += ` AND d.pipeline_id = $${params.length}`; }
    if (contact_id)  { params.push(contact_id);  filter += ` AND d.contact_id  = $${params.length}`; }
    const { rows } = await pool.query(`
      SELECT d.*,
             c.name  AS contact_name,  c.email AS contact_email, c.phone AS contact_phone, c.company AS contact_company,
             s.name  AS supplier_name_val,
             ps.name AS stage_name,    ps.color AS stage_color,
             u.name  AS assigned_to_name
      FROM deals d
      LEFT JOIN contacts       c  ON c.id  = d.contact_id
      LEFT JOIN contacts       s  ON s.id  = d.supplier_id
      LEFT JOIN pipeline_stages ps ON ps.id = d.stage_id
      LEFT JOIN users           u  ON u.id  = d.assigned_to
      WHERE d.workspace_id = $1 ${filter}${visibility.deals(req, params)}
      ORDER BY d.created_at DESC
    `, params);
    res.json(rows);
  } catch (e) { next(e); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const params = [req.params.id, req.workspaceId];
    const { rows: [deal] } = await pool.query(`
      SELECT d.*,
             c.name  AS contact_name,  c.email AS contact_email, c.phone AS contact_phone, c.company AS contact_company,
             s.name  AS supplier_name_val,
             ps.name AS stage_name,    ps.color AS stage_color,
             u.name  AS assigned_to_name
      FROM deals d
      LEFT JOIN contacts       c  ON c.id  = d.contact_id
      LEFT JOIN contacts       s  ON s.id  = d.supplier_id
      LEFT JOIN pipeline_stages ps ON ps.id = d.stage_id
      LEFT JOIN users           u  ON u.id  = d.assigned_to
      WHERE d.id = $1 AND d.workspace_id = $2${visibility.deals(req, params)}
    `, params);
    if (!deal) return res.status(404).json({ error: 'Not found' });
    const { rows: objects } = await pool.query(
      'SELECT o.id, o.name, o.custom_data FROM deal_objects dobj JOIN objects o ON o.id=dobj.object_id WHERE dobj.deal_id=$1',
      [req.params.id]
    );
    res.json({ ...deal, objects });
  } catch (e) { next(e); }
});

router.post('/', async (req, res, next) => {
  try {
    const { contact_id, supplier_id, pipeline_id, stage_id, title, value, assigned_to, custom_data, urgency } = req.body;
    if (!title?.trim()) return res.status(400).json({ error: 'Title required' });
    if (!pipeline_id)   return res.status(400).json({ error: 'Pipeline required' });
    if (contact_id && !(await visibility.seesContact(pool, req, contact_id))) return res.status(404).json({ error: 'Contact not found' });
    const assignee = assigned_to ? Number(assigned_to) : req.userId;
    const { rows: [row] } = await pool.query(
      'INSERT INTO deals (workspace_id,contact_id,supplier_id,pipeline_id,stage_id,title,value,assigned_to,urgency,custom_data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
      [req.workspaceId, contact_id||null, supplier_id||null, pipeline_id, stage_id||null, title.trim(), value||null, assignee, clampUrgency(urgency), JSON.stringify(custom_data||{})]
    );
    notify(req.workspaceId, req.userId, {
      type: 'deal_created', category: 'deals',
      title: `New deal: ${title.trim()}`,
      body: value ? `Value: € ${Number(value).toLocaleString()}` : null,
      entityType: 'deal', entityId: row.id,
    });
    if (engine.stageNum(stage_id)) fireEngine(req, { dealId: row.id, contactId: contact_id, title: title.trim(), stageId: engine.stageNum(stage_id) });
    // fonio's call to the contact, when the workspace has it on for deals made by hand; it never fails the deal
    await fonioCalls.scheduleForDeal(pool, { workspaceId: req.workspaceId, dealId: row.id, trigger: 'deal_manual' })
      .catch(err => console.error('fonio scheduling:', err?.message || err));
    res.status(201).json({ id: row.id });
  } catch (e) { next(e); }
});

router.put('/:id', async (req, res, next) => {
  try {
    const { contact_id, supplier_id, pipeline_id, stage_id, title, value, assigned_to, custom_data, urgency } = req.body;
    if (!title?.trim()) return res.status(400).json({ error: 'Title required' });
    const read = [req.params.id, req.workspaceId];
    const { rows: [before] } = await pool.query(
      `SELECT stage_id, contact_id, title FROM deals WHERE id=$1 AND workspace_id=$2${visibility.deals(req, read, 'deals')}`,
      read
    );
    if (!before) return res.status(404).json({ error: 'Not found' });
    if (contact_id && !(await visibility.seesContact(pool, req, contact_id))) return res.status(404).json({ error: 'Contact not found' });
    const write = [contact_id||null, supplier_id||null, pipeline_id, stage_id||null, title.trim(), value||null, assigned_to||null, clampUrgency(urgency), JSON.stringify(custom_data||{}), req.params.id, req.workspaceId];
    const result = await pool.query(
      `UPDATE deals SET contact_id=$1,supplier_id=$2,pipeline_id=$3,stage_id=$4,title=$5,value=$6,assigned_to=$7,urgency=$8,custom_data=$9,updated_at=NOW() WHERE id=$10 AND workspace_id=$11${visibility.deals(req, write, 'deals')}`,
      write
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    notify(req.workspaceId, req.userId, {
      type: 'deal_updated', category: 'deals',
      title: `Deal updated: ${title.trim()}`,
      entityType: 'deal', entityId: Number(req.params.id),
    });
    const newStage = engine.stageNum(stage_id);
    if (newStage && newStage !== engine.stageNum(before.stage_id)) {
      fireEngine(req, { dealId: req.params.id, contactId: contact_id, title: title.trim(), stageId: newStage });
    }
    res.json({ success: true });
  } catch (e) { next(e); }
});

router.patch('/:id/stage', async (req, res, next) => {
  try {
    const read = [req.params.id, req.workspaceId];
    const { rows: [before] } = await pool.query(
      `SELECT stage_id, contact_id, title FROM deals WHERE id=$1 AND workspace_id=$2${visibility.deals(req, read, 'deals')}`,
      read
    );
    if (!before) return res.status(404).json({ error: 'Not found' });
    // The stage must be one of the deal's own pipeline. Asked after the read above, which has already
    // answered whether this user sees the deal at all; no stage (null) needs no question.
    const stageId = req.body.stage_id||null;
    if (stageId !== null) {
      if (!isStageId(stageId)) return res.status(400).json({ error: 'That is not a stage.', code: 'stage' });
      const { rows: [own] } = await pool.query(
        'SELECT 1 FROM pipeline_stages ps JOIN deals d ON d.pipeline_id = ps.pipeline_id WHERE ps.id=$1 AND d.id=$2 AND d.workspace_id=$3',
        [stageId, req.params.id, req.workspaceId]
      );
      if (!own) return res.status(400).json({ error: 'That stage belongs to another pipeline.', code: 'stage' });
    }
    const write = [stageId, req.params.id, req.workspaceId];
    const result = await pool.query(
      `UPDATE deals SET stage_id=$1, updated_at=NOW() WHERE id=$2 AND workspace_id=$3${visibility.deals(req, write, 'deals')}`,
      write
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    notify(req.workspaceId, req.userId, {
      type: 'deal_stage_changed', category: 'deals',
      title: `Deal stage changed: ${before.title}`,
      entityType: 'deal', entityId: Number(req.params.id),
    });
    const newStage = engine.stageNum(req.body.stage_id);
    if (newStage && newStage !== engine.stageNum(before.stage_id)) {
      fireEngine(req, { dealId: req.params.id, contactId: before.contact_id, title: before.title, stageId: newStage });
    }
    res.json({ success: true });
  } catch (e) { next(e); }
});

router.patch('/:id/urgency', async (req, res, next) => {
  try {
    const urgency = clampUrgency(req.body.urgency);
    const params = [urgency, req.params.id, req.workspaceId];
    const result = await pool.query(
      `UPDATE deals SET urgency=$1, updated_at=NOW() WHERE id=$2 AND workspace_id=$3${visibility.deals(req, params, 'deals')}`,
      params
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ success: true, urgency });
  } catch (e) { next(e); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const params = [req.params.id, req.workspaceId];
    const result = await pool.query(
      `DELETE FROM deals WHERE id=$1 AND workspace_id=$2${visibility.deals(req, params, 'deals')}`,
      params
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ success: true });
  } catch (e) { next(e); }
});

router.post('/bulk/assign', async (req, res, next) => {
  try {
    const body = req.body || {};
    const ids = idList(body.dealIds);
    if (!ids) return res.status(400).json({ error: 'dealIds must be a list of deal ids', code: 'ids' });
    // Who they go to must be SAID: null for nobody, or a member's id. A request without it changes nothing.
    const to = body.assigned_to;
    const nobody = to === null;
    if (!nobody && !isId(to)) {
      return res.status(400).json({ error: 'assigned_to must be a member of this workspace, or null for nobody', code: 'assignee' });
    }
    let member = null;
    if (!nobody) {
      ({ rows: [member] } = await pool.query('SELECT id, name FROM users WHERE id=$1 AND workspace_id=$2', [Number(to), req.workspaceId]));
      if (!member) return res.status(400).json({ error: 'That person is not a member of this workspace.', code: 'assignee' });
    }
    const params = [member ? member.id : null, req.workspaceId, ids];
    const result = await pool.query(
      `UPDATE deals SET assigned_to=$1, updated_at=NOW() WHERE workspace_id=$2 AND id = ANY($3::int[])${visibility.deals(req, params, 'deals')}`,
      params
    );
    res.json({ updated: result.rowCount, assigned_to: member ? member.id : null, assigned_to_name: member ? member.name : null });
  } catch (e) { next(e); }
});

router.get('/:id/objects', async (req, res, next) => {
  try {
    if (!(await visibility.seesDeal(pool, req, req.params.id))) return res.status(404).json({ error: 'Not found' });
    const { rows } = await pool.query(
      'SELECT o.* FROM deal_objects dobj JOIN objects o ON o.id=dobj.object_id WHERE dobj.deal_id=$1',
      [req.params.id]
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.post('/:id/objects', async (req, res, next) => {
  try {
    const { object_id } = req.body;
    if (!object_id) return res.status(400).json({ error: 'object_id required' });
    if (!(await visibility.seesDeal(pool, req, req.params.id))) return res.status(404).json({ error: 'Not found' });
    await pool.query(
      'INSERT INTO deal_objects (deal_id, object_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
      [req.params.id, object_id]
    );
    res.status(201).json({ success: true });
  } catch (e) { next(e); }
});

router.delete('/:id/objects/:objectId', async (req, res, next) => {
  try {
    if (!(await visibility.seesDeal(pool, req, req.params.id))) return res.status(404).json({ error: 'Not found' });
    await pool.query(
      'DELETE FROM deal_objects WHERE deal_id=$1 AND object_id=$2',
      [req.params.id, req.params.objectId]
    );
    res.json({ success: true });
  } catch (e) { next(e); }
});

module.exports = router;
