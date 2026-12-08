/* ═══════════════════════════════════════════════════════════════════════════
   BACKUP SCHEDULE — the server makes a backup by itself (AUTO_BACKUP_CHANGES
   Part 1, 2026-12-08). The admin console sets it (routes/admin-backups.js);
   server.js starts the worker; the file is the one the console's "Back up"
   button downloads (utils/database-backup.js), kept in a folder on this
   server's disk (utils/backup-files.js).

   THE SETTINGS  platform_settings, key "backup":
     { on, every, unit, at, keep }
       on     true | false
       every  1–365 with unit "days", 1–52 with unit "weeks"
       at     "HH:MM", the SERVER'S clock (its own time zone)
       keep   1–365: so many backups stay in the folder, the oldest go
   Whatever else is stored there counts as the defaults (off).

   WHAT HAPPENED  platform_settings, key "backup_state":
     { last_ok_at, last_file, last_bytes, last_tables, last_rows, last_removed,
       last_try_at, last_error, retry_at, prune_error, host,
       claimed_at, claimed_by }

   WHEN ONE IS DUE  dueAt():
     · switched off                      never
     · no backup has been made yet       now — switching it on makes the first
                                         one within a minute, which also shows
                                         at once that it works
     · otherwise                         `every` days (or weeks) after the DAY
                                         of the last one, at `at`. A server
                                         that was down at that moment makes it
                                         when it is up again, once, and the one
                                         after that is back on the time of day.
     · after a failure                   not before retry_at (an hour later);
                                         saving the settings clears the wait.

   ONE BACKUP PER DUE MOMENT, also when two processes run against the same
   database (a second instance, a developer's machine): a tick first CLAIMS
   the backup inside a transaction that holds pg_advisory_xact_lock — a lock
   that also works behind a transaction pooler — and only the process that
   wrote claimed_at makes it. The file is on THAT process's disk; `host` says
   which. BACKUP_WORKER=0 in a process's .env keeps it from making any. A
   claim older than half an hour is a process that died: the next tick takes
   over.

   THE WORKER NEVER THROWS INTO THE SERVER. A failure is written to the state
   (last_error) and to the log, and tried again an hour later. Deleting the
   old backups is a second step: when it fails the backup still counts, and
   prune_error says so.

     settingsOf(body)            → { settings } | { error, field }
     normal(value)               → complete settings from what is stored
     dueAt(settings, state)      → Date | null
     saveSettings(pool, settings)
     status(pool)                → what the console shows, the kept files among it
     claim(pool, { now, host })  → { settings, state } | null
     releaseClaim(db)            → true when a claim was taken away (after a restore)
     run(pool, job)              → the new state
     startWorker(pool)           → { tick, stop }

   Like every utility: no require of ../db — the pool is handed in.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const os = require('os');
const { readDatabase, backupEntries, backupFileName } = require('./database-backup');
const files = require('./backup-files');

const KEY = 'backup';
const STATE_KEY = 'backup_state';
const DEFAULTS = Object.freeze({ on: false, every: 1, unit: 'days', at: '02:00', keep: 14 });
const UNITS = Object.freeze({ days: { days: 1, max: 365 }, weeks: { days: 7, max: 52 } });
const MAX_KEEP = 365;
const RETRY_MS = 60 * 60 * 1000;
const CLAIM_MS = 30 * 60 * 1000;
const LOCK = 742001108;   // this feature's own number for pg_advisory_xact_lock
const AT = /^([01]\d|2[0-3]):[0-5]\d$/;

const refuse = (field, error) => ({ error, field });
const whole = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;

// What the console sends → the settings, or what is wrong with them. Every value must be there and of its own
// kind: nothing is guessed, so a half-filled form never switches a schedule on.
function settingsOf(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  if (typeof b.on !== 'boolean') return refuse('on', 'Say whether backups are made automatically: "on" must be true or false.');
  if (typeof b.unit !== 'string' || !Object.hasOwn(UNITS, b.unit)) return refuse('unit', 'The interval is counted in days or in weeks.');
  if (!whole(b.every, UNITS[b.unit].max)) return refuse('every', `"Every" must be a whole number from 1 to ${UNITS[b.unit].max} ${b.unit}.`);
  if (typeof b.at !== 'string' || !AT.test(b.at)) return refuse('at', 'The time of day must look like 02:00 (00:00 to 23:59).');
  if (!whole(b.keep, MAX_KEEP)) return refuse('keep', `"Keep the last" must be a whole number from 1 to ${MAX_KEEP}.`);
  return { settings: { on: b.on, every: b.every, unit: b.unit, at: b.at, keep: b.keep } };
}
const normal = value => settingsOf(value).settings || { ...DEFAULTS };
const stateOf = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

// A stored moment as a Date, or null for anything that is none.
function when(v) {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : new Date(t);
}
// `at` on the day of `day`, so many days later — on the server's clock. (A time the clock skips when it is put
// forward becomes the hour after it; a time it shows twice when it is put back is the first of the two.)
function atOn(day, at, plusDays = 0) {
  const [h, m] = at.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + plusDays, h, m, 0, 0);
}

function dueAt(settings, state) {
  if (!settings || settings.on !== true) return null;
  const s = stateOf(state), last = when(s.last_ok_at), retry = when(s.retry_at);
  const due = last ? atOn(last, settings.at, settings.every * UNITS[settings.unit].days) : new Date(0);
  return retry && retry > due ? retry : due;
}

/* ---------- platform_settings ---------- */
const get = async (db, key) => (await db.query('SELECT value FROM platform_settings WHERE key=$1', [key])).rows[0]?.value ?? null;
const put = (db, key, value) => db.query(
  'INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, NOW()) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=NOW()',
  [key, JSON.stringify(value)]);

// One at a time across every process on this database: the work happens inside a transaction that holds the lock.
async function locked(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// The settings are saved; a wait after a failure ends with it, so a fixed cause is tried at the next tick.
async function saveSettings(pool, settings) {
  return locked(pool, async db => {
    const state = stateOf(await get(db, STATE_KEY));
    await put(db, KEY, settings);
    if (state.retry_at) await put(db, STATE_KEY, { ...state, retry_at: null });
    return settings;
  });
}

/* ---------- one backup ---------- */
const said = err => String((err && err.message) || err || 'error').slice(0, 300);

// Is a backup due, and is it this process's to make? Yes → the claim is written and the job comes back.
async function claim(pool, { now = new Date(), host = os.hostname() } = {}) {
  return locked(pool, async db => {
    const settings = normal(await get(db, KEY)), state = stateOf(await get(db, STATE_KEY));
    const due = dueAt(settings, state), claimed = when(state.claimed_at);
    if (!due || due > now) return null;
    if (claimed && now - claimed < CLAIM_MS) return null;   // another process is making it
    const mine = { ...state, claimed_at: now.toISOString(), claimed_by: host };
    await put(db, STATE_KEY, mine);
    return { settings, state: mine };
  });
}

// AFTER A RESTORE (Part 4). A backup the schedule made was read while its own claim stood, so the claim is in the
// backup — and in the database it is restored into it is nobody's: no process there is making that backup. Left
// in, the console says "a backup is being made right now" and the worker waits half an hour for one that never
// comes. `db` is the restore's own transaction (utils/database-restore.js, `finish`): the claim goes with the same
// commit that brings the rows. Everything else of the state stays as the backup has it; a state without a claim is
// not written at all.
async function releaseClaim(db) {
  const state = stateOf(await get(db, STATE_KEY));
  if (!state.claimed_at && !state.claimed_by) return false;
  await put(db, STATE_KEY, { ...state, claimed_at: null, claimed_by: null });
  return true;
}

// Reads the database, writes the file, deletes the oldest beyond `keep`, and records what happened — also a failure.
async function run(pool, { settings, state, now = new Date(), host = os.hostname(), log = console }) {
  const done = { ...stateOf(state), claimed_at: null, claimed_by: null, last_try_at: now.toISOString(), host };
  try {
    const backup = await readDatabase(pool, { now });
    const saved = await files.save(backupFileName(backup), backupEntries(backup));
    Object.assign(done, {
      last_ok_at: now.toISOString(), last_file: saved.name, last_bytes: saved.bytes,
      last_tables: backup.manifest.tables.length, last_rows: backup.manifest.rows,
      last_error: null, retry_at: null, prune_error: null, last_removed: 0,
    });
    try { done.last_removed = (await files.prune(settings.keep)).length; }
    catch (err) { done.prune_error = said(err); log.error('[backup] the old backups could not be deleted:', said(err)); }
    log.log(`[backup] an automatic backup was saved: ${saved.name}, ${done.last_tables} tables, ${done.last_rows} rows`);
  } catch (err) {
    Object.assign(done, { last_error: said(err), retry_at: new Date(now.getTime() + RETRY_MS).toISOString() });
    log.error('[backup] the automatic backup failed:', said(err));
  }
  await put(pool, STATE_KEY, done);
  return done;
}

/* ---------- what the console shows ---------- */
const two = n => String(n).padStart(2, '0');
// A moment on the server's clock, the way the time of day is set: "2026-12-08 02:00".
const clock = d => (d ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}` : null);
// The server's distance from UTC at that moment: "UTC+01:00".
function zone(d) {
  const off = -d.getTimezoneOffset(), a = Math.abs(off);
  return `UTC${off < 0 ? '-' : '+'}${two(Math.floor(a / 60))}:${two(a % 60)}`;
}

async function status(pool, { now = new Date(), host = os.hostname() } = {}) {
  const settings = normal(await get(pool, KEY)), state = stateOf(await get(pool, STATE_KEY));
  // files: what is kept, newest first, each with when it was written on the server's clock (Part 2: the console's list)
  const folder = { path: files.dir(), kept: 0, bytes: 0, error: null, files: [] };
  try {
    const kept = await files.list();
    folder.kept = kept.length;
    folder.bytes = kept.reduce((sum, f) => sum + f.bytes, 0);
    folder.files = kept.reverse().map(f => ({ name: f.name, bytes: f.bytes, saved_at: f.saved_at, clock: clock(when(f.saved_at)) }));
  } catch (err) { folder.error = said(err); }
  const due = dueAt(settings, state), claimed = when(state.claimed_at);
  return {
    settings,
    last: when(state.last_ok_at) ? {
      at: state.last_ok_at, clock: clock(when(state.last_ok_at)), file: state.last_file || null, bytes: state.last_bytes ?? null,
      tables: state.last_tables ?? null, rows: state.last_rows ?? null, host: state.host || null,
      here: folder.files.some(f => f.name === state.last_file),   // still in THIS server's folder
    } : null,
    failed: state.last_error ? {
      at: state.last_try_at || null, clock: clock(when(state.last_try_at)), error: String(state.last_error),
      retry_clock: clock(when(state.retry_at)), host: state.host || null,
    } : null,
    prune_error: state.prune_error ? String(state.prune_error) : null,
    next: due ? { at: due.toISOString(), clock: clock(due), overdue: due <= now } : null,
    running: !!(claimed && now - claimed < CLAIM_MS),
    server: { clock: clock(now), zone: zone(now), host },
    folder,
    worker: process.env.BACKUP_WORKER !== '0',
  };
}

/* ---------- the worker ---------- */
let worker = null;
function startWorker(pool, { intervalMs = 60000, log = console, host = os.hostname() } = {}) {
  if (worker) return worker;
  let busy = false;
  const tick = async at => {
    if (busy) return null;
    busy = true;
    try {
      const now = at instanceof Date ? at : new Date();
      const job = await claim(pool, { now, host });
      return job ? await run(pool, { ...job, now, host, log }) : null;
    } catch (err) {
      log.error('backup worker:', said(err));
      return null;
    } finally { busy = false; }
  };
  const timer = setInterval(() => { tick(); }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  worker = { tick, stop() { clearInterval(timer); worker = null; } };
  return worker;
}

module.exports = {
  KEY, STATE_KEY, DEFAULTS, UNITS, MAX_KEEP, RETRY_MS, CLAIM_MS, LOCK,
  settingsOf, normal, dueAt, saveSettings, status, claim, releaseClaim, run, startWorker,
};
