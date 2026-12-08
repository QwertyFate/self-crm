/* ═══════════════════════════════════════════════════════════════════════════
   /api/integrations/calendly — the workspace's Calendly account (CALENDLY_CHANGES).

   ONE CONNECTION PER WORKSPACE (workspace_calendly): the personal access
   token of a Calendly account, sealed at rest like the Cal.com key
   (utils/calcom.js sealKey / openKey). Everyone may read the status; connect,
   the event type, refresh and disconnect are owner/admin only. The token,
   the receive token and the webhook secret never leave the server.

   CAL.COM OR CALENDLY, NEVER BOTH. A workspace books with one service, so
   "book a meeting" never has to ask which. Connecting Calendly is refused
   while Cal.com is connected (409, code calcom_connected), and Cal.com's
   connect refuses the other way round (routes/integrations.js). The status
   says so too (blocked_by: 'calcom'), so the card can explain it before
   anyone pastes a token.

   EVERY REFUSAL NAMES ITS REASON in `code`, so the page can say it in its
   own language: token_shape, calcom_connected, rejected (Calendly took the
   token for wrong), scope (the token lacks permissions: `scopes` lists them),
   unreachable, calendly_error (`detail` is Calendly's message), not_connected,
   event_type, reseal (the stored token cannot be opened any more); and when
   booking: start, contact, no_email, no_phone, location, refused (`detail` is
   why Calendly would not book: the time is taken, most often); and when
   cancelling or moving a meeting: activity, not_found, cancelled (the entry
   already is), past, group (`cancel_url` is Calendly's page for the one
   person), cancel_refused (`detail`), inactive, no_link.

   requireAuth is applied per route, not with router.use, so that Calendly's
   public booking receiver can share this prefix.

   INCOMING BOOKINGS (Part 2)  Connecting subscribes the workspace's receiver
   to the account's bookings at Calendly (invitee.created, invitee.canceled;
   signed with the workspace's webhook secret). A refusal is kept in
   last_error and shown on the card; the connection stands, and
   /register-webhook tries again. POST /receive/:token is PUBLIC: the token
   names the workspace, the signature over the raw body proves Calendly
   (server.js hands this path the raw bytes). A booking becomes ONE activity
   of type 'meeting', source 'calendly', named by its invitee URI, under the
   Cal.com receiver's own rules (routes/integrations.js router.booking): the
   invitee's email finds the contact; an unknown email creates the contact
   AND a deal in the lead link's pipeline (unless the card's
   existing_contacts_only is on — FONIO_CHANGES Part 34 — when the delivery
   is only logged); the assignee is told; a cancelled
   booking stays visible as cancelled. A reschedule is Calendly's pair of
   deliveries: a canceled with rescheduled: true (acknowledged, changes
   nothing) and a created whose old_invitee names the entry to move. Every
   delivery is logged in webhook_logs with source 'calendly'; `captured.trigger`
   uses Cal.com's three words (BOOKING_CREATED / _RESCHEDULED / _CANCELLED) so
   the page shows both logs with the same texts.

   BOOKING FROM THE CRM (Part 4)  "Book meeting" on a deal or a contact books
   at Calendly while Calendly is the connected service, in the dialog Cal.com
   bookings use (public/js/detail-views.js). GET /slots answers a month's free
   times in the shape /calcom/slots has; POST /book books one for the contact
   (Calendly sends the invitation) and writes the 'meeting' entry at once, named
   by the invitee URI Calendly answers with — so the webhook's invitee.created
   lands on the same row and only fills in the meeting link. Any member may
   book; the host is the connected account, the entry belongs to whoever booked.
   Not here yet: a note for the invitation, the assignee as a guest, the
   Notetaker.

   CANCEL AND RESCHEDULE FROM THE CRM (Part 5)  Both act on an entry Calendly's
   booking made (source 'calendly', named by its invitee URI) that is not
   cancelled; everyone may, as everyone may book. POST /cancel cancels the
   scheduled event at Calendly (which tells the customer, with the reason when
   given) and marks the entry, which stays. Calendly cancels the whole EVENT,
   so an event more than one person is booked on is NOT cancelled from here:
   the answer (409, code group) carries Calendly's own cancel page for the one
   person. Calendly's API cannot move a booking, so GET /reschedule-link only
   answers the address of Calendly's reschedule page for the booking, asked
   from Calendly at that moment (nothing is stored); the entry moves when
   Calendly's webhook reports the new time (Part 2).

   WHO SEES WHAT. When the workspace holds members to what is assigned to them
   (utils/visibility.js), such a member books only for a deal and a contact
   they see: somebody else's is answered exactly like one that does not exist
   (400, code contact), and Calendly is never asked. A meeting follows its
   deal, else its contact: somebody else's is a 404 (code not_found) for
   cancelling it and for its reschedule page, before Calendly is asked
   anything. GET /logs gives them only
   the deliveries that name a deal or a contact they see; a delivery that names
   nobody the CRM knows (a guest it did not take, a bad signature) is for
   owners and admins. The status, the event types and the free times are the
   connected account's own and stay open to everyone. Owners, admins and
   workspaces without the switch run the statements unchanged.

   ENDPOINTS
     GET    /                  status (everyone): { connected, calendly, can_manage, blocked_by }
     POST   /connect           { token }       owner/admin; registers the booking webhook
     PATCH  /                  { event_type } | { existing_contacts_only }  owner/admin
     POST   /refresh           re-fetch the event types, owner/admin
     POST   /register-webhook  (re)register the booking webhook at Calendly, owner/admin
     DELETE /                  disconnect (and remove the webhook at Calendly), owner/admin
     GET    /logs              the last 30 Calendly deliveries (everyone)
     POST   /receive/:token    PUBLIC: Calendly's booking webhook, signed
     GET    /slots             ?from=YYYY-MM-DD&days=N&event_type=<uri>: free times by day (everyone)
     POST   /book              { deal_id?, contact_id, event_type?, start, location? }: book it (everyone)
     POST   /cancel            { activity_id, reason? }: cancel the meeting at Calendly (everyone)
     GET    /reschedule-link   ?activity_id=: { url } of Calendly's reschedule page for the booking (everyone)
   ═══════════════════════════════════════════════════════════════════════════ */

const express     = require('express');
const router      = express.Router();
const crypto      = require('crypto');
const { pool }    = require('../db');
const requireAuth = require('../middleware/auth');
const calendly    = require('../utils/calendly');   // the Calendly client
const calcom      = require('../utils/calcom');     // the sealing of the token, shared with the Cal.com key
const baseUrl     = require('../utils/base-url');   // the public origin Calendly must reach for the booking webhook
const { booking } = require('./integrations');      // the Cal.com receiver's rules: the contact and deal, the host, telling the assignee
const visibility  = require('../utils/visibility'); // members held to what is assigned to them

const canManage = role => role === 'owner' || role === 'admin';
function requireManage(req, res, next) {
  if (!canManage(req.userRole)) return res.status(403).json({ error: 'Owner or admin only' });
  next();
}

async function loadRow(wid) {
  const { rows: [row] } = await pool.query(
    `SELECT c.*, u.name AS connected_by_name, h.id AS host_user_id
     FROM workspace_calendly c
     LEFT JOIN users u ON u.id = c.connected_by
     LEFT JOIN users h ON h.workspace_id = c.workspace_id AND LOWER(h.email) = LOWER(c.cly_email)
     WHERE c.workspace_id=$1`, [wid]
  );
  return row || null;
}

async function calcomConnected(wid) {
  const { rows } = await pool.query('SELECT 1 FROM workspace_calcom WHERE workspace_id=$1', [wid]);
  return rows.length > 0;
}

// What the browser sees. Never the sealed token, the receive token or the webhook secret.
// The event-type list goes to everyone: a member picks one when booking from a deal.
function view(row, manage) {
  const types  = Array.isArray(row.event_types) ? row.event_types : [];
  const chosen = types.find(t => t.uri === row.event_type_uri) || null;
  return {
    name: row.cly_name, email: row.cly_email, slug: row.cly_slug, timezone: row.cly_timezone,
    scheduling_url: row.scheduling_url || null,
    event_type: chosen ? { uri: chosen.uri, name: chosen.name, slug: chosen.slug, duration: chosen.duration } : null,
    event_types: types,
    webhook_registered: !!row.webhook_uri,
    host_user_id: row.host_user_id ?? null,   // the CRM user whose email is the connected account's
    // bookings from emails the CRM does not know only get a note while this is on (FONIO_CHANGES Part 34)
    existing_contacts_only: !!row.existing_contacts_only,
    connected_by: row.connected_by, connected_by_name: row.connected_by_name || null,
    connected_at: row.connected_at, updated_at: row.updated_at, last_error: row.last_error || null,
    can_manage: manage,
  };
}
async function answer(wid, row, role) {
  const manage = canManage(role);
  return { connected: !!row, calendly: row ? view(row, manage) : null, can_manage: manage, blocked_by: !row && await calcomConnected(wid) ? 'calcom' : null };
}

// Keep the chosen event type when it still exists; otherwise the first one Calendly shows on the
// account's booking page, else the first.
function pickEventType(types, currentUri) {
  if (types.some(t => t.uri === currentUri)) return currentUri;
  return (types.find(t => !t.secret) || types[0] || {}).uri ?? null;
}

// Calendly's failure → this route's status. 401 means the token is wrong, 403 that it lacks a
// permission (Calendly lists them) or may not do this: our 400. 0 means Calendly was not reachable (502).
function failure(res, err) {
  if (!(err instanceof calendly.CalendlyError)) return null;
  if (err.status === 403 && err.scopes.length) return res.status(400).json({ error: 'The Calendly token lacks permissions: ' + err.scopes.join(', '), code: 'scope', scopes: err.scopes });
  if (err.status === 401 || err.status === 403) return res.status(400).json({ error: 'Calendly rejected the token: ' + err.message, code: 'rejected' });
  if (err.status === 0)                         return res.status(502).json({ error: err.message, code: 'unreachable' });
  return res.status(502).json({ error: 'Calendly answered with an error: ' + err.message, code: 'calendly_error', detail: err.message });
}

// The receiver's public address: the origin Calendly must reach, plus the workspace's token.
function receiveUrl(req, row) {
  const origin = baseUrl(req);
  return origin ? `${origin}/api/integrations/calendly/receive/${row.receive_token}` : null;
}

// Register (or re-register) the booking webhook for the connected account and remember its URI.
// Never throws: a failure is written to last_error and shown on the card; the connection stands.
async function registerWebhook(req, wid, row, token) {
  const url = receiveUrl(req, row);
  try {
    if (!url) throw new calendly.CalendlyError(0, 'The CRM has no public address (set APP_BASE_URL)');
    if (!row.org_uri) throw new calendly.CalendlyError(0, 'Calendly named no organization for this account');
    if (row.webhook_uri) await calendly.deleteWebhook(token, row.webhook_uri).catch(() => {});   // never two for one receiver
    const wh = await calendly.createWebhook(token, { url, organization: row.org_uri, user: row.user_uri, signingKey: row.webhook_secret });
    await pool.query('UPDATE workspace_calendly SET webhook_uri=$1, last_error=NULL, updated_at=NOW() WHERE workspace_id=$2', [wh.uri, wid]);
    return { ok: true, uri: wh.uri };
  } catch (err) {
    const message = err instanceof calendly.CalendlyError ? (err.scopes.length ? 'the token lacks ' + err.scopes.join(', ') : err.message) : 'Could not register the webhook';
    await pool.query('UPDATE workspace_calendly SET webhook_uri=NULL, last_error=$1, updated_at=NOW() WHERE workspace_id=$2', [('Webhook: ' + message).slice(0, 300), wid]);
    return { ok: false, error: message };
  }
}

const NOT_CONNECTED = { error: 'Calendly is not connected', code: 'not_connected' };
const RESEAL        = { error: 'The stored token cannot be read any more; connect Calendly again', code: 'reseal' };

router.get('/', requireAuth, async (req, res, next) => {
  try {
    res.json(await answer(req.workspaceId, await loadRow(req.workspaceId), req.userRole));
  } catch (err) { next(err); }
});

router.post('/connect', requireAuth, requireManage, async (req, res, next) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!calendly.isTokenShaped(token)) return res.status(400).json({ error: 'That does not look like a Calendly access token', code: 'token_shape' });
    const wid = req.workspaceId;
    if (await calcomConnected(wid)) return res.status(409).json({ error: 'Cal.com is connected; disconnect it before connecting Calendly', code: 'calcom_connected' });
    let me, types;
    try {
      me    = await calendly.getMe(token);
      types = await calendly.listEventTypes(token, me.uri);
    } catch (err) {
      if (failure(res, err)) return;
      throw err;
    }
    const existing = await loadRow(wid);
    // another account than before: its webhook belongs to the old account, remove it with the old token
    const sameAccount = !!existing && existing.user_uri === me.uri;
    if (existing?.webhook_uri && !sameAccount) {
      let oldToken = null;
      try { oldToken = calcom.openKey(existing.token_sealed); } catch { /* unreadable: nothing to remove with */ }
      if (oldToken) await calendly.deleteWebhook(oldToken, existing.webhook_uri).catch(() => {});
      await pool.query('UPDATE workspace_calendly SET webhook_uri=NULL WHERE workspace_id=$1', [wid]);
    }
    await pool.query(
      `INSERT INTO workspace_calendly
         (workspace_id, token_sealed, user_uri, org_uri, cly_name, cly_email, cly_slug, cly_timezone, scheduling_url,
          event_types, event_type_uri, receive_token, webhook_secret, connected_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14)
       ON CONFLICT (workspace_id) DO UPDATE SET
         token_sealed=EXCLUDED.token_sealed, user_uri=EXCLUDED.user_uri, org_uri=EXCLUDED.org_uri, cly_name=EXCLUDED.cly_name,
         cly_email=EXCLUDED.cly_email, cly_slug=EXCLUDED.cly_slug, cly_timezone=EXCLUDED.cly_timezone,
         scheduling_url=EXCLUDED.scheduling_url, event_types=EXCLUDED.event_types, event_type_uri=EXCLUDED.event_type_uri,
         connected_by=EXCLUDED.connected_by, connected_at=NOW(), updated_at=NOW(), last_error=NULL`,
      [wid, calcom.sealKey(token), me.uri, me.organization, me.name, me.email, me.slug, me.timezone, me.schedulingUrl,
       JSON.stringify(types), pickEventType(types, existing?.event_type_uri ?? null),
       crypto.randomBytes(20).toString('hex'), crypto.randomBytes(32).toString('hex'), req.userId]
    );
    // the same account as before keeps its webhook; otherwise (or on a first connect) register one
    const current = await loadRow(wid);
    if (!(sameAccount && existing.webhook_uri)) await registerWebhook(req, wid, current, token);
    res.json(await answer(wid, await loadRow(wid), req.userRole));
  } catch (err) { next(err); }
});

router.patch('/', requireAuth, requireManage, async (req, res, next) => {
  try {
    const wid = req.workspaceId;
    const row = await loadRow(wid);
    if (!row) return res.status(404).json(NOT_CONNECTED);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    // the rule for invitees the CRM does not know (FONIO_CHANGES Part 34): a field of its own, saved beside the type
    const only = body.existing_contacts_only;
    if (only !== undefined && typeof only !== 'boolean') {
      return res.status(400).json({ error: 'existing_contacts_only must be true or false', reason: 'existing_contacts_only' });
    }
    const uri   = typeof body.event_type === 'string' ? body.event_type.trim() : '';
    const types = Array.isArray(row.event_types) ? row.event_types : [];
    const picked = body.event_type !== undefined;   // the event type is touched only when the body names one
    if (picked || only === undefined) {
      if (!uri || !types.some(t => t.uri === uri)) return res.status(400).json({ error: 'Choose one of the connected account\'s event types', code: 'event_type' });
    }
    if (only !== undefined) await pool.query('UPDATE workspace_calendly SET existing_contacts_only=$1, updated_at=NOW() WHERE workspace_id=$2', [only, wid]);
    if (picked) await pool.query('UPDATE workspace_calendly SET event_type_uri=$1, updated_at=NOW() WHERE workspace_id=$2', [uri, wid]);
    res.json(await answer(wid, await loadRow(wid), req.userRole));
  } catch (err) { next(err); }
});

router.post('/refresh', requireAuth, requireManage, async (req, res, next) => {
  try {
    const wid = req.workspaceId;
    const row = await loadRow(wid);
    if (!row) return res.status(404).json(NOT_CONNECTED);
    let token;
    try { token = calcom.openKey(row.token_sealed); }
    catch { return res.status(409).json(RESEAL); }
    let types;
    try { types = await calendly.listEventTypes(token, row.user_uri); }
    catch (err) {
      if (err instanceof calendly.CalendlyError) await pool.query('UPDATE workspace_calendly SET last_error=$1, updated_at=NOW() WHERE workspace_id=$2', [err.message.slice(0, 300), wid]);
      if (failure(res, err)) return;
      throw err;
    }
    await pool.query(
      'UPDATE workspace_calendly SET event_types=$1::jsonb, event_type_uri=$2, last_error=NULL, updated_at=NOW() WHERE workspace_id=$3',
      [JSON.stringify(types), pickEventType(types, row.event_type_uri), wid]
    );
    res.json(await answer(wid, await loadRow(wid), req.userRole));
  } catch (err) { next(err); }
});

router.post('/register-webhook', requireAuth, requireManage, async (req, res, next) => {
  try {
    const wid = req.workspaceId;
    const row = await loadRow(wid);
    if (!row) return res.status(404).json(NOT_CONNECTED);
    let token;
    try { token = calcom.openKey(row.token_sealed); }
    catch { return res.status(409).json(RESEAL); }
    const result = await registerWebhook(req, wid, row, token);
    const body = await answer(wid, await loadRow(wid), req.userRole);
    if (!result.ok) return res.status(502).json({ ...body, error: 'Calendly did not take the webhook: ' + result.error, code: 'webhook', detail: result.error });
    res.json(body);
  } catch (err) { next(err); }
});

router.delete('/', requireAuth, requireManage, async (req, res, next) => {
  try {
    const row = await loadRow(req.workspaceId);
    if (row?.webhook_uri) {
      let token = null;
      try { token = calcom.openKey(row.token_sealed); } catch { /* unreadable: the webhook stays at Calendly, which will see 404s */ }
      if (token) await calendly.deleteWebhook(token, row.webhook_uri).catch(() => {});
    }
    await pool.query('DELETE FROM workspace_calendly WHERE workspace_id=$1', [req.workspaceId]);
    res.json({ success: true, ...await answer(req.workspaceId, null, req.userRole) });
  } catch (err) { next(err); }
});


// ═══ Calendly: the booking receiver (Part 2) ═════════════════════════════════

async function logDelivery(wid, status, payload, captured, contactId, dealId, error) {
  await pool.query(
    `INSERT INTO webhook_logs (workspace_id, source, status, payload, captured, contact_id, deal_id, error)
     VALUES ($1,'calendly',$2,$3,$4,$5,$6,$7)`,
    [wid, status, payload == null ? null : JSON.stringify(payload), JSON.stringify(captured || {}), contactId || null, dealId || null, error || null]
  ).catch(() => {});
}

router.get('/logs', requireAuth, async (req, res, next) => {
  try {
    const params = [req.workspaceId];
    const { rows } = await pool.query(
      `SELECT l.id, l.status, l.captured, l.error, l.created_at, c.name AS contact_name, l.contact_id, l.deal_id
       FROM webhook_logs l LEFT JOIN contacts c ON c.id = l.contact_id
       WHERE l.workspace_id=$1 AND l.source='calendly'${visibility.linked(req, params, { deal: 'l.deal_id', contact: 'l.contact_id', orphans: false })}
       ORDER BY l.created_at DESC LIMIT 30`,
      params
    );
    res.json({ logs: rows });
  } catch (err) { next(err); }
});

router.post('/receive/:token', async (req, res) => {
  let wid = null;
  try {
    const { rows: [conn] } = await pool.query('SELECT * FROM workspace_calendly WHERE receive_token=$1', [req.params.token]);
    if (!conn) return res.status(404).json({ error: 'Unknown receiver' });
    wid = conn.workspace_id;
    // the raw bytes (server.js mounts express.raw on this path); a body some other parser already read is re-serialised
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body ?? {}));
    if (!calendly.verifySignature(raw, req.get('Calendly-Webhook-Signature'), conn.webhook_secret)) {
      await logDelivery(wid, 'error', null, { bytes: raw.length }, null, null, 'Signature missing, wrong or too old');
      return res.status(401).json({ error: 'Bad signature' });
    }
    let body;
    try { body = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'Body is not JSON' }); }
    const b = calendly.parseInvitee(body);
    if (!b.trigger) return res.json({ ignored: b.ignored || true });
    if (!b.uid) { await logDelivery(wid, 'error', body, { event: b.trigger }, null, null, 'Booking without an invitee'); return res.status(422).json({ error: 'Booking without an invitee' }); }
    const a = calendly.inviteeToActivity(b, conn.cly_timezone);
    const captured = { event: b.trigger, uid: b.uid, title: a.content, event_date: a.event_date, event_time: a.event_time, event_tz: a.event_tz, attendee: b.attendee?.email || null };

    if (b.trigger === 'invitee.canceled') {
      // replaced by a new booking: the created that follows (or came first) moves the entry
      if (b.rescheduled) {
        captured.trigger = 'BOOKING_RESCHEDULED'; captured.waiting_for_new = true;
        await logDelivery(wid, 'success', body, captured, null, null, null);
        return res.json({ success: true, event: b.trigger, rescheduled: true });
      }
      captured.trigger = 'BOOKING_CANCELLED';
      const { rows: [row] } = await pool.query(
        'UPDATE activities SET cancelled_at=NOW() WHERE workspace_id=$1 AND calendly_uri=$2 AND cancelled_at IS NULL RETURNING id, contact_id, deal_id, content, event_date, event_time, event_tz',
        [wid, b.uid]
      );
      captured.found = !!row;
      if (b.cancellationReason) captured.reason = b.cancellationReason;
      if (row) captured.told = await booking.tellAssignee(wid, null, { kind: 'cancelled', dealId: row.deal_id, contactId: row.contact_id, title: row.content, start: b.start, event_date: row.event_date, event_time: row.event_time, event_tz: row.event_tz, url: b.meetingUrl || calcom.meetingLinkOf(row.content), location: b.location });
      await logDelivery(wid, 'success', body, captured, row?.contact_id, row?.deal_id, null);
      return res.json({ success: true, event: b.trigger, activity_id: row?.id || null, found: !!row });
    }

    if (b.oldInvitee) {
      const { rows: [row] } = await pool.query(
        `UPDATE activities SET calendly_uri=$1, calendly_event_uri=$2, content=$3, event_date=$4, event_time=$5, event_tz=$6, cancelled_at=NULL
         WHERE workspace_id=$7 AND calendly_uri=$8 RETURNING id, contact_id, deal_id`,
        [b.uid, a.calendly_event_uri, a.content, a.event_date, a.event_time, a.event_tz, wid, b.oldInvitee]
      );
      if (row) {
        captured.trigger = 'BOOKING_RESCHEDULED'; captured.rescheduled_from = b.oldInvitee;
        captured.told = await booking.tellAssignee(wid, null, { kind: 'moved', dealId: row.deal_id, contactId: row.contact_id, title: a.content, start: b.start, url: b.meetingUrl, location: b.location });
        await logDelivery(wid, 'success', body, captured, row.contact_id, row.deal_id, null);
        return res.json({ success: true, event: b.trigger, moved: true, activity_id: row.id, contact_id: row.contact_id, deal_id: row.deal_id });
      }
      // nothing to move: the booking before was never seen, so this one is created below
    }

    captured.trigger = 'BOOKING_CREATED';
    const { contact, createdContact, createdDealId } = await booking.contactFor(wid, b, conn);
    if (!contact) {   // an email the CRM does not know, and this workspace only notes bookings on its own contacts (Part 34)
      captured.skipped = 'unknown_contact';
      await logDelivery(wid, 'success', body, captured, null, null, null);
      return res.json({ ignored: true, reason: 'unknown_contact' });
    }
    const dealId = createdDealId;
    const createdBy = await booking.ownerFor(wid, b, conn);
    const { rows: [row] } = await pool.query(
      `INSERT INTO activities (workspace_id, contact_id, deal_id, type, content, created_by, event_date, event_time, event_tz, source, calendly_uri, calendly_event_uri)
       VALUES ($1,$2,$3,'meeting',$4,$5,$6,$7,$8,'calendly',$9,$10)
       ON CONFLICT (workspace_id, calendly_uri) WHERE calendly_uri IS NOT NULL
       DO UPDATE SET content=EXCLUDED.content, event_date=EXCLUDED.event_date, event_time=EXCLUDED.event_time, event_tz=EXCLUDED.event_tz, cancelled_at=NULL,
                     calendly_event_uri=COALESCE(EXCLUDED.calendly_event_uri, activities.calendly_event_uri)
       RETURNING id, (xmax = 0) AS inserted`,
      [wid, contact.id, dealId, a.content, createdBy, a.event_date, a.event_time, a.event_tz, b.uid, a.calendly_event_uri]
    );
    Object.assign(captured, { contact_id: contact.id, deal_id: dealId, created_contact: createdContact, created_deal: !!createdDealId });
    // a NEW row (xmax = 0: inserted, not updated) is told to the assignee; a delivery Calendly repeats is not
    if (row.inserted) captured.told = await booking.tellAssignee(wid, null, { kind: 'booked', dealId, contactId: contact.id, title: a.content, start: b.start, url: b.meetingUrl, location: b.location });
    await logDelivery(wid, 'success', body, captured, contact.id, dealId, null);
    res.json({ success: true, event: b.trigger, activity_id: row.id, contact_id: contact.id, deal_id: dealId, created_contact: createdContact, created_deal: !!createdDealId });
  } catch (err) {
    console.error('Calendly webhook error:', err);
    if (wid) await logDelivery(wid, 'error', null, {}, null, null, String(err?.message || err).slice(0, 300));
    res.status(500).json({ error: 'Internal error' });
  }
});


// ═══ Calendly: booking from the CRM (Part 4) ═════════════════════════════════
// Any member may book, as with Cal.com: the host is always the connected account, and the entry belongs to whoever
// booked. The customer is the deal's contact or the contact itself; Calendly needs a name and an email for the
// invitation, which it sends itself. The entry is written here at once under the invitee URI Calendly answers with,
// and the webhook's delivery lands on that row.

const DAY_MS = 24 * 60 * 60000;
const dateOnly = s => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
function addDays(date, n) { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

// The connection with its token opened; answers 404 / 409 itself and returns null then.
async function openConnection(req, res) {
  const row = await loadRow(req.workspaceId);
  if (!row) { res.status(404).json(NOT_CONNECTED); return null; }
  let token;
  try { token = calcom.openKey(row.token_sealed); }
  catch { res.status(409).json(RESEAL); return null; }
  return { row, token };
}
// The event type a request names by its URI, else the one chosen on the card; null when the account has none such.
function eventTypeFor(row, wanted) {
  const types = Array.isArray(row.event_types) ? row.event_types : [];
  const uri = typeof wanted === 'string' && wanted.trim() ? wanted.trim() : row.event_type_uri;
  return types.find(t => t.uri === uri) || null;
}
const NO_TYPE = { error: 'Choose one of the connected account\'s event types', code: 'event_type' };

// The free start times of an event type from `from` on, for `days` days, grouped by the day on the viewer's clock:
// the shape /calcom/slots answers, so one dialog reads both. Calendly gives at most a week a request and refuses a
// start in the past, so the range is asked a week at a time and begins a minute from now at the earliest.
router.get('/slots', requireAuth, async (req, res, next) => {
  try {
    const opened = await openConnection(req, res); if (!opened) return;
    const { row, token } = opened;
    const type = eventTypeFor(row, req.query.event_type);
    if (!type) return res.status(400).json(NO_TYPE);
    const zone = req.userTimezone || calcom.FALLBACK_ZONE;
    const from = dateOnly(req.query.from) || calcom.wallClock(new Date().toISOString(), zone).date;
    const days = Math.min(42, Math.max(1, parseInt(req.query.days, 10) || 7));   // up to a month's grid
    const first = Math.max(Date.parse(calcom.utcFromWallClock(from, '00:00', zone)), Date.now() + 60000);
    const last  = Date.parse(calcom.utcFromWallClock(addDays(from, days), '00:00', zone));
    const weeks = [];
    for (let s = first; s < last; s += 7 * DAY_MS) weeks.push([s, Math.min(s + 7 * DAY_MS, last)]);
    let lists;
    try { lists = await Promise.all(weeks.map(([s, e]) => calendly.listAvailableTimes(token, { eventType: type.uri, start: new Date(s).toISOString(), end: new Date(e).toISOString() }))); }
    catch (err) { if (failure(res, err)) return; throw err; }
    const slots = {};
    const starts = [...new Set(lists.flat().map(s => Date.parse(s)).filter(Number.isFinite))].sort((a, b) => a - b);
    for (const ms of starts) {
      const start = new Date(ms).toISOString();
      const day = calcom.wallClock(start, zone).date;
      (slots[day] ||= []).push({ start, end: type.duration ? new Date(ms + type.duration * 60000).toISOString() : null });
    }
    res.json({ event_type: { uri: type.uri, name: type.name, duration: type.duration }, time_zone: zone, from, days, slots });
  } catch (err) { next(err); }
});

router.post('/book', requireAuth, async (req, res, next) => {
  try {
    const opened = await openConnection(req, res); if (!opened) return;
    const { row, token } = opened;
    const wid = req.workspaceId, body = req.body && typeof req.body === 'object' ? req.body : {};
    const type = eventTypeFor(row, body.event_type);
    if (!type) return res.status(400).json(NO_TYPE);
    const startMs = typeof body.start === 'string' ? Date.parse(body.start) : NaN;
    if (Number.isNaN(startMs)) return res.status(400).json({ error: 'start must be an ISO date-time', code: 'start' });
    const start = new Date(startMs).toISOString();
    const dealId = body.deal_id ? parseInt(body.deal_id, 10) || null : null;
    let contactId = body.contact_id ? parseInt(body.contact_id, 10) || null : null;
    let deal = null;
    if (dealId) {
      const asked = [dealId, wid];   // a held member's deal, or none: Calendly is asked nothing for somebody else's
      const { rows: [d] } = await pool.query(`SELECT id, title, contact_id, assigned_to FROM deals WHERE id=$1 AND workspace_id=$2${visibility.deals(req, asked, 'deals')}`, asked);
      if (!d) return res.status(400).json({ error: 'Deal not found in this workspace', code: 'contact' });
      deal = d;
      if (!contactId) contactId = d.contact_id;
    }
    if (!contactId) return res.status(400).json({ error: 'A contact is required', code: 'contact' });
    const who = [contactId, wid];
    const { rows: [contact] } = await pool.query(`SELECT id, name, email, phone FROM contacts WHERE id=$1 AND workspace_id=$2${visibility.contacts(req, who, 'contacts')}`, who);
    if (!contact) return res.status(400).json({ error: 'Contact not found in this workspace', code: 'contact' });
    const email = String(contact.email || '').trim();
    if (!email) return res.status(400).json({ error: 'The contact has no email address; Calendly needs one for the invitation', code: 'no_email' });
    // where it happens: the place chosen in the dialog, named by its position among the type's places; none means the first
    const places = type.poolingType === 'round_robin' ? [] : (Array.isArray(type.locations) ? type.locations : []);
    const chosen = body.location !== undefined && body.location !== null && body.location !== '';
    const at = chosen ? Number(body.location) : 0;
    if (chosen && (!Number.isInteger(at) || at < 0 || at >= places.length)) return res.status(400).json({ error: 'Choose one of the event type\'s places', code: 'location' });
    // Calendly calls the customer there: without a number it has nobody to call
    if (places[at]?.kind === 'outbound_call' && !String(contact.phone || '').trim()) return res.status(400).json({ error: 'This place needs the contact\'s phone number', code: 'no_phone' });
    const location = calendly.bookingLocation(type, contact.phone, at);
    const zone = req.userTimezone || calcom.FALLBACK_ZONE;
    let made;
    try { made = await calendly.createInvitee(token, { eventType: type.uri, start, name: contact.name || email, email, timezone: zone, location }); }
    catch (err) {
      if (!(err instanceof calendly.CalendlyError)) throw err;
      // the token (401, a missing permission) and Calendly being away are the connection's failures; anything else is
      // Calendly's no to THIS booking — the time was taken meanwhile, most often — and is said in its own words
      if (err.status === 0 || err.status === 401 || err.status >= 500 || (err.status === 403 && err.scopes.length)) { failure(res, err); return; }
      return res.status(409).json({ error: 'Calendly did not accept the booking: ' + err.message, code: 'refused', detail: err.message });
    }
    // the entry, at once, on the connected account's clock like the receiver's: the row the webhook will land on
    // (same invitee URI). Should the webhook have been faster, its row is taken over: it keeps Calendly's title, link
    // and time, and gets the deal, the contact booked for, and the booker as its owner.
    const a = calendly.inviteeToActivity({ uid: made.uri, eventUri: made.eventUri, title: type.name, start, attendee: { name: contact.name, email }, meetingUrl: null }, row.cly_timezone);
    const { rows: [act] } = await pool.query(
      `INSERT INTO activities (workspace_id, contact_id, deal_id, type, content, created_by, event_date, event_time, event_tz, source, calendly_uri, calendly_event_uri)
       VALUES ($1,$2,$3,'meeting',$4,$5,$6,$7,$8,'calendly',$9,$10)
       ON CONFLICT (workspace_id, calendly_uri) WHERE calendly_uri IS NOT NULL
       DO UPDATE SET contact_id=EXCLUDED.contact_id, deal_id=COALESCE(EXCLUDED.deal_id, activities.deal_id), created_by=EXCLUDED.created_by, cancelled_at=NULL,
                     calendly_event_uri=COALESCE(EXCLUDED.calendly_event_uri, activities.calendly_event_uri)
       RETURNING id, content, (xmax = 0) AS inserted`,
      [wid, contact.id, deal?.id || null, a.content, req.userId, a.event_date, a.event_time, a.event_tz, made.uri, made.eventUri]
    );
    // told once: a row the webhook made first has already told the assignee
    const told = act.inserted
      ? await booking.tellAssignee(wid, req.userId, { kind: 'booked', dealId: deal?.id || null, contactId: contact.id, title: a.content, start, url: null, location: calendly.placeName(location) })
      : null;
    const captured = { trigger: 'BOOKED_FROM_CRM', uid: made.uri, title: a.content, event_date: a.event_date, event_time: a.event_time, event_tz: a.event_tz, attendee: email.toLowerCase(), contact_id: contact.id, deal_id: deal?.id || null, booked_by: req.userId, told };
    await logDelivery(wid, 'success', { booking: { uri: made.uri, event: made.eventUri }, request: { start, event_type: type.uri, deal_id: deal?.id || null, contact_id: contact.id, location } }, captured, contact.id, deal?.id || null, null);
    res.status(201).json({
      activity: { id: act.id, type: 'meeting', content: act.content, event_date: a.event_date, event_time: a.event_time, event_tz: a.event_tz, contact_id: contact.id, deal_id: deal?.id || null, calendly_uri: made.uri, calendly_event_uri: made.eventUri, source: 'calendly', created_by: req.userId },
      booking: { uri: made.uri, event_uri: made.eventUri, start, location },
      told,
    });
  } catch (err) { next(err); }
});


// ═══ Calendly: cancel and reschedule from the CRM (Part 5) ═══════════════════

// What a meeting's entry names, for utils/visibility.js: the entry follows its deal, else its contact.
const MEETING_OF = { deal: 'activities.deal_id', contact: 'activities.contact_id' };

// The entry a request names: one Calendly's booking made, not cancelled. Answers the refusal itself and returns
// null then. For a member held to their own the entry must be one they see; this read is the gate for both routes:
// Calendly is asked only after it, and a cancelled booking is then marked whatever happened to its deal meanwhile.
async function meetingEntry(req, res, wanted) {
  const id = parseInt(wanted, 10) || null;
  if (!id) { res.status(400).json({ error: 'activity_id is required', code: 'activity' }); return null; }
  const asked = [id, req.workspaceId];
  const { rows: [a] } = await pool.query(
    `SELECT id, contact_id, deal_id, content, calendly_uri, calendly_event_uri, cancelled_at, event_date, event_time, event_tz FROM activities WHERE id=$1 AND workspace_id=$2 AND source='calendly'${visibility.linked(req, asked, MEETING_OF)}`,
    asked
  );
  if (!a || !a.calendly_uri) { res.status(404).json({ error: 'No Calendly meeting with that id in this workspace', code: 'not_found' }); return null; }
  if (a.cancelled_at) { res.status(409).json({ error: 'This meeting is already cancelled', code: 'cancelled' }); return null; }
  return a;
}

// Calendly's no to something asked about ONE meeting. The connection's own failures (Calendly away, the token wrong
// or without the permission, Calendly's own fault) are answered by failure(); returns false when `err` is none of those.
function connectionFailure(res, err) {
  if (!(err instanceof calendly.CalendlyError)) return false;
  if (err.status === 0 || err.status === 401 || err.status >= 500 || (err.status === 403 && err.scopes.length)) { failure(res, err); return true; }
  return false;
}

router.post('/cancel', requireAuth, async (req, res, next) => {
  try {
    const opened = await openConnection(req, res); if (!opened) return;
    const a = await meetingEntry(req, res, req.body?.activity_id); if (!a) return;
    const { token } = opened, wid = req.workspaceId;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
    const eventUri = a.calendly_event_uri || a.calendly_uri;   // the booking's own URI names its event too
    let gone = false;
    try {
      // the event as it stands now: Calendly cancels it for EVERYONE booked on it, so with more than this one person
      // on it nothing is cancelled from here; the answer points at Calendly's page that cancels only this person
      const ev = await calendly.getEvent(token, eventUri);
      if (ev.active && ev.invitees > 1) {
        const inv = await calendly.getInvitee(token, a.calendly_uri).catch(() => null);
        return res.status(409).json({ error: 'More than one person is booked on this meeting; cancelling it here would cancel it for all of them', code: 'group', invitees: ev.invitees, cancel_url: inv?.cancelUrl || null });
      }
      gone = ev.active ? (await calendly.cancelEvent(token, eventUri, { reason })).gone : true;
    } catch (err) {
      if (!(err instanceof calendly.CalendlyError)) throw err;
      if (connectionFailure(res, err)) return;
      const why = calendly.cancelRefusal(err);
      if (why === 'past') return res.status(409).json({ error: 'Calendly does not cancel a meeting that is over', code: 'past' });
      // an event Calendly no longer knows is as cancelled as one can be; anything else is its no to THIS cancellation
      if (err.status !== 404) return res.status(409).json({ error: 'Calendly did not accept the cancellation: ' + err.message, code: 'cancel_refused', detail: err.message });
      gone = true;
    }
    // marked, not removed. Calendly's invitee.canceled finds the entry cancelled and changes nothing; should it have
    // been faster than this line, it has told the assignee already and they are not told twice
    const { rows: [row] } = await pool.query('UPDATE activities SET cancelled_at=NOW() WHERE id=$1 AND workspace_id=$2 AND cancelled_at IS NULL RETURNING cancelled_at', [a.id, wid]);
    const told = row
      ? await booking.tellAssignee(wid, req.userId, { kind: 'cancelled', dealId: a.deal_id, contactId: a.contact_id, title: a.content, event_date: a.event_date, event_time: a.event_time, event_tz: a.event_tz, url: calcom.meetingLinkOf(a.content) })
      : null;
    await logDelivery(wid, 'success', { cancel: { event: eventUri, gone }, request: { activity_id: a.id, reason: reason || null } },
      { trigger: 'CANCELLED_FROM_CRM', uid: a.calendly_uri, title: a.content, reason: reason || null, gone, cancelled_by: req.userId, contact_id: a.contact_id, deal_id: a.deal_id, told }, a.contact_id, a.deal_id, null);
    res.json({ success: true, activity: { id: a.id, cancelled_at: row?.cancelled_at || new Date().toISOString(), calendly_uri: a.calendly_uri }, gone, told });
  } catch (err) { next(err); }
});

// Where the booking is moved: Calendly's own reschedule page for it. Asked from Calendly now, never stored — the
// address belongs to the booking as it stands, and a moved booking is a new one with a new page.
router.get('/reschedule-link', requireAuth, async (req, res, next) => {
  try {
    const opened = await openConnection(req, res); if (!opened) return;
    const a = await meetingEntry(req, res, req.query.activity_id); if (!a) return;
    let inv;
    try { inv = await calendly.getInvitee(opened.token, a.calendly_uri); }
    catch (err) {
      if (!(err instanceof calendly.CalendlyError)) throw err;
      if (connectionFailure(res, err)) return;
      // Calendly no longer knows the booking (404), or will not show it to this account
      return res.status(409).json({ error: 'Calendly no longer has this booking', code: 'inactive' });
    }
    if (!inv.active) return res.status(409).json({ error: 'This booking is no longer active at Calendly', code: 'inactive' });
    if (!inv.rescheduleUrl) return res.status(409).json({ error: 'Calendly named no reschedule page for this booking', code: 'no_link' });
    res.json({ url: inv.rescheduleUrl, activity_id: a.id });
  } catch (err) { next(err); }
});

module.exports = router;
