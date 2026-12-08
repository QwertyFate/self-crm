/* ═══════════════════════════════════════════════════════════════════════════
   /api/admin/backups — the automatic backups (AUTO_BACKUP_CHANGES Part 1,
   2026-12-08). Mounted at /api/admin behind the platform gate
   (middleware/admin-auth.js): the console's session, or X-Admin-Secret.

   The server makes the backup itself on a schedule the admin sets here and
   keeps the files in a folder on its own disk. The rules — when one is due,
   who makes it when two processes share the database, what a failure does —
   are in utils/backup-schedule.js; the folder is utils/backup-files.js; the
   file is the one GET /api/admin/backup downloads (utils/database-backup.js).

   The first two routes only read and save the settings. No route here ever
   MAKES a backup: the worker does (server.js starts it).

   THE SAVED FILES (Part 2). The console lists them (GET /backups, folder.files),
   downloads one and deletes one. The name in the address is checked in
   utils/backup-files.js against the pattern of a backup's own name before it
   becomes part of a path: anything else — a slash, a dot-dot, another file
   that lies in the folder — is "no such backup", a 404, and no file is
   opened. A download is the file as it lies on the disk, no-store like every
   backup (it holds every password hash and every sealed key).

   ENDPOINTS
     GET  /backups            what the console shows:
                              { settings: { on, every, unit, at, keep },
                                last:   { at, clock, file, bytes, tables, rows, host } | null,
                                failed: { at, clock, error, retry_clock, host } | null,
                                prune_error, next: { at, clock, overdue } | null, running,
                                server: { clock, zone, host },
                                folder: { path, kept, bytes, error,
                                          files: [{ name, bytes, saved_at, clock }] newest first }, worker }
                              "clock" values are the SERVER'S clock ("2026-12-08 02:00"), the one `at` is set on.
     PUT  /backups/settings   { on, every, unit, at, keep } — all five, each of its own kind → the same answer as
                              GET · 400 { error, code: 'settings', field } and nothing is saved
     GET    /backups/files/:name   the saved backup as a download (application/gzip, its own name, no-store) ·
                                   404 { error, code: 'gone' }
     DELETE /backups/files/:name   that one file is deleted → { success: true, name } · 404 as above. It asks the
                                   database nothing: a file can be deleted while the database is away.

   RESTORE (Part 3; the rule and the reasons: utils/database-restore.js). A backup goes back into an EMPTY
   database — never into one that holds a workspace or a user. The file is the request's body (server.js keeps
   its bytes, up to 200 MB). First the check, which writes nothing; then the same file again for the restore,
   which decides everything anew inside one transaction.
     POST /restore/check   → { file: { created_at, database, postgres, tables, rows },
                               tables: [{ name, rows }] in the order they would be filled,
                               replaced: [{ name, rows }], notes: [string], blockers: [string], can_restore }
                             400 { error, code }: file · not_gzip · too_big · not_backup · format · version ·
                             shape · damaged  ·  409 { code: 'busy' } while another file is being read
     POST /restore         → { restored: { tables, rows, created_at } } · the check's refusals ·
                             409 { error, code: 'blocked', blockers } · 422 { error, code: 'failed' } when a row
                             does not fit (a value, a reference). In every one of these NOTHING was written.

   RESTORE FROM A SAVED BACKUP (Part 4). The same check and the same restore, of a file that lies in the
   server's folder instead of one that is sent: the request names it and carries nothing. The name goes through
   utils/backup-files.js like a download's — anything that is not a backup lying in the folder is a 404 — and the
   file is read whole, up to the size an uploaded one may have. From there on nothing differs: the same answers,
   the same refusals, one file at a time, and only into an empty database.
     POST /backups/files/:name/restore/check   → as POST /restore/check · 404 { code: 'gone' } ·
                                                 400 { code: 'too_big' } (above 200 MB) · 400 { code: 'file' } (empty)
     POST /backups/files/:name/restore         → as POST /restore · the same three

   THE ONE THING A RESTORE CHANGES. A backup the schedule made was read while the claim of its own run stood
   (utils/backup-schedule.js), so the claim is in it. In the restored database that claim is nobody's; it is taken
   out inside the restore's transaction (releaseClaim), or the console would say "a backup is being made right
   now" for half an hour. Nothing else of what a backup holds is touched — and a backup without a claim not at all.
   ═══════════════════════════════════════════════════════════════════════════ */

const express      = require('express');
const router       = express.Router();
const { pipeline } = require('stream/promises');
const { pool }     = require('../db');
const requireAdmin = require('../middleware/admin-auth');
const schedule     = require('../utils/backup-schedule');
const files        = require('../utils/backup-files');
const restorer     = require('../utils/database-restore');

const GONE = { error: 'There is no such backup in the folder.', code: 'gone' };

router.get('/backups', requireAdmin, async (req, res, next) => {
  try { res.set('Cache-Control', 'no-store').json(await schedule.status(pool)); }
  catch (e) { next(e); }
});

router.put('/backups/settings', requireAdmin, async (req, res, next) => {
  try {
    const { settings, error, field } = schedule.settingsOf(req.body);
    if (error) return res.status(400).json({ error, code: 'settings', field });
    await schedule.saveSettings(pool, settings);
    res.set('Cache-Control', 'no-store').json(await schedule.status(pool));
  } catch (e) { next(e); }
});

router.get('/backups/files/:name', requireAdmin, async (req, res, next) => {
  let file;
  try { file = await files.open(req.params.name); }
  catch (e) { return next(e); }
  if (!file) return res.status(404).json(GONE);
  res.set({
    'Content-Type':        'application/gzip',
    'Content-Disposition': `attachment; filename="${file.name}"`,
    'Content-Length':      String(file.bytes),
    'Cache-Control':       'no-store',
  });
  try { await pipeline(file.stream, res); }
  catch (e) { res.destroy(e); }   // the headers are sent; a cut-off download is the only signal left
});

router.delete('/backups/files/:name', requireAdmin, async (req, res, next) => {
  try {
    if (!(await files.remove(req.params.name))) return res.status(404).json(GONE);
    console.log(`[backup] a saved backup was deleted in the admin console: ${req.params.name}`);
    res.json({ success: true, name: req.params.name });
  } catch (e) { next(e); }
});

/* ---------- restore ---------- */
// A backup is read into memory whole, so one file at a time: a second request waits its turn by being told so.
let reading = false;
const BUSY = { error: 'Another backup file is being read right now. Try again in a moment.', code: 'busy' };

// A backup read from its bytes — or the refusal has been answered (null). `empty` is what is said when there is
// not one byte (the words for an upload ask to choose a file, which is no answer about a file that was named).
async function backupFrom(res, bytes, empty) {
  try { return await restorer.readBackup(bytes); }
  catch (err) {
    if (!(err instanceof restorer.RestoreError)) throw err;
    res.status(400).json({ error: (err.code === 'file' && empty) || err.message, code: err.code });
    return null;
  }
}
// The two places a backup comes from. Each gives the backup, or has answered the refusal and gives null.
// — the file the request carries
const uploaded = (req, res) => backupFrom(res, Buffer.isBuffer(req.body) ? req.body : null);
// — a file in the server's folder, by its name (Part 4). As large as an uploaded one may be (server.js: 200 MB).
const SAVED_MAX = 200 * 1024 * 1024;
async function saved(req, res) {
  let file;
  try { file = await files.read(req.params.name, SAVED_MAX); }
  catch (err) {
    if (!err || err.code !== 'too_big') throw err;
    res.status(400).json({ error: 'This saved backup is larger than a backup can be read here (200 MB).', code: 'too_big' });
    return null;
  }
  if (!file) { res.status(404).json(GONE); return null; }
  const backup = await backupFrom(res, file.bytes, 'This saved backup is an empty file: there is nothing in it to restore.');
  return backup && Object.assign(backup, { name: file.name });
}
// What the console is told of a plan: the tables by name and rows, never their inner description.
const planView = p => ({ file: p.file, tables: p.tables.map(t => ({ name: t.name, rows: t.rows })), replaced: p.replaced, notes: p.notes, blockers: p.blockers, can_restore: p.can_restore });

// The check: what a restore of this file into this database would do. It reads the file and this database's own
// description of its tables — and writes nothing.
const check = from => async (req, res, next) => {
  if (reading) return res.status(409).json(BUSY);
  reading = true;
  try {
    const backup = await from(req, res);
    if (!backup) return;
    const plan = restorer.plan(backup, await restorer.schemaOf(pool));
    res.set('Cache-Control', 'no-store').json(planView(plan));
  } catch (e) { next(e); } finally { reading = false; }
};

// The restore: decided again as the check decided it, written in one transaction (utils/database-restore.js).
const restore = from => async (req, res, next) => {
  if (reading) return res.status(409).json(BUSY);
  reading = true;
  try {
    const backup = await from(req, res);
    if (!backup) return;
    let out;
    // (a backup the schedule made carries the claim of the run that made it: here it is nobody's, and it goes
    // with the same commit — utils/backup-schedule.js releaseClaim)
    try { out = await restorer.restore(pool, backup, { finish: db => schedule.releaseClaim(db) }); }
    catch (err) {
      // a row that does not fit — a value Postgres cannot read, a reference that points nowhere: the file's fault,
      // said with Postgres's own words. The transaction is rolled back: nothing was written.
      if (!/^(22|23)/.test(String((err && err.code) || ''))) throw err;
      return res.status(422).json({ error: `The backup could not be restored, and nothing was written: ${err.message}${err.detail ? ` (${err.detail})` : ''}`, code: 'failed' });
    }
    if (!out.ok) return res.status(409).json({ error: 'This backup cannot be restored into this database as things are. Nothing was written.', code: 'blocked', blockers: out.blockers });
    console.log(`[restore] the database was restored from ${backup.name ? `the saved backup ${backup.name}, made` : 'a backup of'} ${out.created_at}: ${out.tables} tables, ${out.rows} rows`);
    res.set('Cache-Control', 'no-store').json({ restored: { tables: out.tables, rows: out.rows, created_at: out.created_at } });
  } catch (e) { next(e); } finally { reading = false; }
};

router.post('/restore/check', requireAdmin, check(uploaded));
router.post('/restore', requireAdmin, restore(uploaded));
router.post('/backups/files/:name/restore/check', requireAdmin, check(saved));
router.post('/backups/files/:name/restore', requireAdmin, restore(saved));

module.exports = router;
