/* ═══════════════════════════════════════════════════════════════════════════
   HUBSPOT — the client for one HubSpot account (HUBSPOT_CHANGES Part 1).

   The CRM only READS from HubSpot: the deals of the contacts and deals of
   chosen people of the CRM's own team (utils/hubspot-sync.js decides whose a
   deal is, HUBSPOT_CHANGES Part 4), their stage moves and notes are mirrored
   here. This file never writes to HubSpot — it has no call that could.

   THE KEY is a HubSpot SERVICE KEY (the credential that replaced legacy
   private apps, which cannot be created since 26 October 2026): made in
   HubSpot under Development → Keys → Service keys, with read scopes, and sent
   as `Authorization: Bearer <key>`. A service key cannot register webhooks,
   so what changes over there is found by asking (polling), not by being told.
   The key is sealed at rest exactly as the Cal.com key is (utils/calcom.js
   sealKey / openKey, by routes/hubspot.js); this file only ever holds it for
   the length of a request and never logs it.

   THE API is HubSpot's date-versioned one (2026-09), host api.hubapi.com:
     GET  /account-info/2026-09/details         which account the key is of
     POST /crm/objects/2026-09/{object}/search  one row + `total`: how many
     GET  /crm/owners/2026-09                   the people deals belong to
     GET  /crm/pipelines/2026-09/deals          the deal pipelines and stages
     GET  /crm/objects/2026-09/notes            notes
   HubSpot's reference names the read scopes for deals, contacts and owners
   (crm.objects.*.read) but none for pipelines or notes — so probe() asks each
   of the five once and says, for each, whether this key may read it. What is
   missing is shown on the card instead of failing later in a sync.

   WHAT THE SYNC READS (Parts 2 and 3; utils/hubspot-sync.js does the work):
     owners()          GET  /crm/owners/2026-09                    who deals belong to
     pipelines()       GET  /crm/pipelines/2026-09/deals           the pipelines with their stages
     dealProperties()  GET  /crm/properties/2026-09/deals          the account's own deal properties *
     searchDeals()     POST /crm/objects/2026-09/deals/search      deals of the ticked pipelines (no owner), oldest change first
     dealContacts()    POST /crm/associations/2026-09/deals/contacts/batch/read
     readContacts()    POST /crm/objects/2026-09/contacts/batch/read
     searchNotes()     POST /crm/objects/2026-09/notes/search      notes by when they changed *
     noteDeals()       POST /crm/associations/2026-09/notes/deals/batch/read *
   * not verified against HubSpot: written as its reference's pattern suggests. The sync treats a refusal of
     these three as "not available" and goes on without them.
   Every one of them is a GET, or a POST to a search or a batch READ: nothing here can change HubSpot.

   HUBSPOT'S ANSWERS: 401 the key is not valid (any more); 403 the key lacks
   a scope (the scopes are named when HubSpot names them); 429 too many
   requests. Anything that is not reached, or not in time, is status 0.

   Nothing here opens the database.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const DEFAULT_API_URL = 'https://api.hubapi.com';
const VERSION    = '2026-09';
const TIMEOUT_MS = 10000;
// what a sync will need to read, in the order the card lists it
const ABILITIES  = ['deals', 'contacts', 'owners', 'pipelines', 'notes'];

class HubspotError extends Error {
  constructor(status, message, body) {
    super(message);
    this.name   = 'HubspotError';
    this.status = status;        // HubSpot's HTTP status; 0 = not reached / timed out / no key
    this.body   = body ?? null;
    // the scopes HubSpot says are missing, when it says so (context.missingScopes, or errors[].context)
    const from = [body?.context?.missingScopes, ...(Array.isArray(body?.errors) ? body.errors.map(e => e?.context?.missingScopes) : [])];
    this.scopes = [...new Set(from.flat().filter(s => typeof s === 'string' && /^[a-z0-9._-]{3,80}$/i.test(s)))].slice(0, 20);
  }
}

function apiUrl() {
  return String(process.env.HUBSPOT_API_URL || DEFAULT_API_URL).trim().replace(/\/+$/, '');
}

// A service key is one long word ("pat-na1-…" in HubSpot's own example). A shape check only: whether the key is
// real is HubSpot's answer to account().
function isKeyShaped(s) {
  return typeof s === 'string' && /^\S{20,400}$/.test(s.trim());
}

function messageOf(body, status) {
  const m = body?.message;
  return typeof m === 'string' && m.trim() ? m.trim().slice(0, 300) : `HubSpot answered HTTP ${status}`;
}

// One request to HubSpot. `query` becomes the query string; `body` is sent as JSON.
async function hsFetch(key, path, { method = 'GET', body, query, timeoutMs = TIMEOUT_MS } = {}) {
  if (!isKeyShaped(key)) throw new HubspotError(0, 'A HubSpot service key is required');
  const url = new URL(apiUrl() + path);
  if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  const headers = { Authorization: `Bearer ${key.trim()}`, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const ctl   = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  try {
    res = await globalThis.fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal });
  } catch (err) {
    throw new HubspotError(0, err?.name === 'AbortError' ? 'HubSpot did not answer in time' : 'HubSpot could not be reached');
  } finally {
    clearTimeout(timer);
  }
  let json = null;
  try { json = await res.json(); } catch { /* no JSON body */ }
  if (!res.ok) throw new HubspotError(res.status, messageOf(json, res.status), json);
  return json;
}

const text = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

// Which account the key belongs to. Works with any valid key: it is how a key is told from a wrong one.
async function account(key, opts) {
  const a = await hsFetch(key, `/account-info/${VERSION}/details`, opts);
  const id = Number(a?.portalId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HubspotError(0, 'HubSpot named no account for this key', a);
  return { portalId: id, name: text(a.portalName), domain: text(a.uiDomain, 120), timezone: text(a.timeZone, 80), currency: text(a.companyCurrency, 10), location: text(a.dataHostingLocation, 20), type: text(a.accountType, 40) };
}

// How many records of a kind the key can see: a search for one row answers `total`.
async function count(key, object, opts) {
  const r = await hsFetch(key, `/crm/objects/${VERSION}/${object}/search`, { method: 'POST', body: { limit: 1, properties: ['hs_object_id'] }, ...opts });
  const n = Number(r?.total);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

// What this key may read, asked once each. For every ability: true, or why not — 'scope' (HubSpot refused: 403),
// 'limit' (429: asked too often, try again), 'error' (anything else). `missing` collects the scopes HubSpot named.
// Throws only what concerns the key as a whole: not valid (401), or HubSpot not reached at all.
async function probe(key, opts) {
  const asks = {
    deals:     () => count(key, 'deals', opts),
    contacts:  () => count(key, 'contacts', opts),
    owners:    () => hsFetch(key, `/crm/owners/${VERSION}`, { query: { limit: 1 }, ...opts }),
    pipelines: () => hsFetch(key, `/crm/pipelines/${VERSION}/deals`, opts),
    notes:     () => hsFetch(key, `/crm/objects/${VERSION}/notes`, { query: { limit: 1 }, ...opts }),
  };
  const can = {}, counts = {}, missing = new Set();
  for (const what of ABILITIES) {
    try {
      const out = await asks[what]();
      can[what] = true;
      if (what === 'deals' || what === 'contacts') counts[what] = out;
    } catch (err) {
      if (!(err instanceof HubspotError)) throw err;
      if (err.status === 401 || err.status === 0) throw err;   // the key itself, or no HubSpot at all: not a matter of one ability
      can[what] = err.status === 403 ? 'scope' : err.status === 429 ? 'limit' : 'error';
      err.scopes.forEach(s => missing.add(s));
    }
  }
  return { can, counts: { deals: counts.deals ?? null, contacts: counts.contacts ?? null }, missing: [...missing] };
}

// ── what the sync reads (Parts 2 and 3) ─────────────────────────────────────
const PAGE = 100, MAX_PAGES = 20;          // owners: 2,000 are more than any account here has; the loop must end
const SEARCH_MAX = 200;                    // HubSpot's largest search page
const idText = v => (v === null || v === undefined ? '' : String(v));
const order = (a, b) => (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0);

// The people deals belong to: [{ id, name, email }], ids as text. Archived owners are left out.
async function owners(key, opts) {
  const out = [];
  let after;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await hsFetch(key, `/crm/owners/${VERSION}`, { query: { limit: PAGE, after }, ...opts });
    for (const o of Array.isArray(r?.results) ? r.results : []) {
      const id = idText(o?.id);
      if (!id || o.archived === true) continue;
      const name = [o.firstName, o.lastName].map(x => text(x, 80)).filter(Boolean).join(' ');
      out.push({ id, name: name || text(o.email, 200) || id, email: text(o.email, 200) });
    }
    after = r?.paging?.next?.after;
    if (!after) break;
  }
  return out;
}

// The deal pipelines with their stages, in HubSpot's own order: [{ id, label, stages: [{ id, label }] }].
// A pipeline that comes without its stages is asked for them.
async function pipelines(key, opts) {
  const r = await hsFetch(key, `/crm/pipelines/${VERSION}/deals`, opts);
  const out = [];
  for (const p of (Array.isArray(r?.results) ? r.results : []).filter(x => x && x.archived !== true).sort(order)) {
    const id = idText(p.id);
    if (!id) continue;
    let stages = p.stages;
    if (!Array.isArray(stages)) stages = (await hsFetch(key, `/crm/pipelines/${VERSION}/deals/${encodeURIComponent(id)}/stages`, opts))?.results;
    out.push({ id, label: text(p.label, 120) || id,
      stages: (Array.isArray(stages) ? stages : []).filter(x => x && x.archived !== true).sort(order).map(st => ({ id: idText(st.id), label: text(st.label, 120) || idText(st.id) })).filter(st => st.id) });
  }
  return out;
}

// The account's OWN deal properties (not HubSpot's, not calculated, not hidden): [{ name, label }], at most `max`.
// Not verified against HubSpot (the path follows the reference's pattern): the sync goes on without them when this fails.
async function dealProperties(key, { max = 60, ...opts } = {}) {
  const r = await hsFetch(key, `/crm/properties/${VERSION}/deals`, opts);
  return (Array.isArray(r?.results) ? r.results : [])
    .filter(p => p && typeof p.name === 'string' && /^[a-z0-9_]{1,100}$/i.test(p.name) && p.hubspotDefined !== true && p.calculated !== true && p.hidden !== true && p.archived !== true)
    .slice(0, max).map(p => ({ name: p.name, label: text(p.label, 120) || p.name }));
}

// A page of a search, oldest change first: { rows: [{ id, properties }], after, total }.
// filters: [{ propertyName, operator, value | values }]; since: ms — only what changed at or after it.
async function searchChanged(key, object, { filters = [], since = null, after, limit = SEARCH_MAX, properties = [] } = {}, opts) {
  const all = [...filters];
  if (since !== null && since !== undefined) all.push({ propertyName: 'hs_lastmodifieddate', operator: 'GTE', value: String(since) });
  const body = { sorts: [{ propertyName: 'hs_lastmodifieddate', direction: 'ASCENDING' }], properties: [...new Set([...properties, 'hs_lastmodifieddate'])], limit: Math.max(1, Math.min(SEARCH_MAX, Number(limit) || SEARCH_MAX)) };
  if (all.length) body.filterGroups = [{ filters: all }];
  if (after) body.after = String(after);
  const r = await hsFetch(key, `/crm/objects/${VERSION}/${object}/search`, { method: 'POST', body, ...opts });
  const rows = (Array.isArray(r?.results) ? r.results : []).filter(x => x && idText(x.id)).map(x => ({ id: idText(x.id), properties: x.properties && typeof x.properties === 'object' ? x.properties : {} }));
  const total = Number(r?.total);
  return { rows, after: r?.paging?.next?.after ? String(r.paging.next.after) : null, total: Number.isSafeInteger(total) ? total : null };
}
// The deals of the given pipelines (every pipeline when none are given). WHOSE a deal is, is not HubSpot's owner: the
// CRM decides it by its own team (utils/hubspot-sync.js, HUBSPOT_CHANGES Part 4), so the search names no owner.
function searchDeals(key, { pipelineIds = [], ...rest } = {}, opts) {
  const filters = pipelineIds.length ? [{ propertyName: 'pipeline', operator: 'IN', values: pipelineIds.map(String) }] : [];
  return searchChanged(key, 'deals', { filters, ...rest }, opts);
}
// Notes by when they changed. Not verified against HubSpot: the sync says so when it cannot read them.
function searchNotes(key, args = {}, opts) {
  return searchChanged(key, 'notes', { properties: ['hs_note_body', 'hs_timestamp', 'hubspot_owner_id'], ...args }, opts);
}

// What each of `ids` is associated with: Map(id → [other ids]), asked in batches of 1,000.
async function associated(key, from, to, ids, opts) {
  const out = new Map();
  const list = [...new Set(ids.map(idText).filter(Boolean))];
  for (let i = 0; i < list.length; i += 1000) {
    const r = await hsFetch(key, `/crm/associations/${VERSION}/${from}/${to}/batch/read`, { method: 'POST', body: { inputs: list.slice(i, i + 1000).map(id => ({ id })) }, ...opts });
    for (const row of Array.isArray(r?.results) ? r.results : []) {
      const id = idText(row?.from?.id);
      if (!id) continue;
      const others = (Array.isArray(row.to) ? row.to : []).map(x => idText(x?.toObjectId ?? x?.id)).filter(Boolean);
      out.set(id, [...new Set([...(out.get(id) || []), ...others])]);
    }
  }
  return out;
}
const dealContacts = (key, dealIds, opts) => associated(key, 'deals', 'contacts', dealIds, opts);
// Not verified against HubSpot (the path follows the deals → contacts one).
const noteDeals    = (key, noteIds, opts) => associated(key, 'notes', 'deals', noteIds, opts);

// The contacts with these ids: Map(id → { email, firstname, lastname, phone, company }), asked 100 at a time.
async function readContacts(key, ids, opts) {
  const out = new Map();
  const list = [...new Set(ids.map(idText).filter(Boolean))];
  for (let i = 0; i < list.length; i += 100) {
    const r = await hsFetch(key, `/crm/objects/${VERSION}/contacts/batch/read`, { method: 'POST', body: { properties: ['email', 'firstname', 'lastname', 'phone', 'company'], inputs: list.slice(i, i + 100).map(id => ({ id })) }, ...opts });
    for (const c of Array.isArray(r?.results) ? r.results : []) if (c && idText(c.id)) out.set(idText(c.id), c.properties && typeof c.properties === 'object' ? c.properties : {});
  }
  return out;
}

module.exports = { VERSION, ABILITIES, SEARCH_MAX, HubspotError, isKeyShaped, hsFetch, account, count, probe,
  owners, pipelines, dealProperties, searchDeals, searchNotes, dealContacts, noteDeals, readContacts };
