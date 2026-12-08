/* ═══════════════════════════════════════════════════════════════════════════
   BACKUP FILES — the folder the automatic backups are kept in
   (AUTO_BACKUP_CHANGES Part 1, 2026-12-08; utils/backup-schedule.js writes
   and prunes through this file).

   THE FOLDER  data/backups in the app's folder, or what BACKUP_DIR in .env
   names. On this server's own disk — not in the database, not in a bucket.
   Each file is a whole backup (utils/database-backup.js): every password
   hash and every sealed key of every workspace. So the folder is made for
   this user only (0700, files 0600), data/ is in .gitignore, and nothing
   serves it: the only way to a file is the admin console.

   ONLY BACKUPS ARE EVER TOUCHED. A file counts as one by its name alone,
     upgrads-crm-backup-<YYYY-MM-DD>-<HHMM>.tar.gz      (the moment in UTC)
   — what backupFileName() gives. list() names no other file and prune()
   deletes no other file, whatever else lies in the folder. The names sort
   by time, so "the oldest" needs no clock. And it must be a real file: a
   folder or a link that carries such a name is no backup (a link could point
   anywhere on the disk).

   ONE BACKUP BY ITS NAME (Part 2: the console's Download and Delete). The
   name comes from a request, so it is checked against the same pattern
   before it becomes part of a path — nothing with a slash, a dot-dot or any
   other file's name ever does. open() and remove() answer "there is none"
   for everything that is not a backup lying in the folder.

   A file is written beside itself (<name>.<pid>.<ms>.<n>.tmp) and then put
   in its place: a server that stops in the middle leaves no half backup that
   looks like a whole one. Such a left-over is removed by the next prune once
   it is an hour old.

     dir()                 → the folder
     save(name, entries)   → { name, bytes }   the tar entries, gzipped
     list()                → [{ name, bytes, saved_at }] oldest first; [] when
                             there is no folder yet
     prune(keep)           → the names it deleted: every backup beyond the
                             newest `keep`
     open(name)            → { name, bytes, saved_at, stream } | null
     read(name, max)       → { name, saved_at, bytes: Buffer } | null — the whole
                             file in memory, for a restore (Part 4). A file of
                             more than `max` bytes is refused (BackupFileError,
                             code 'too_big') before a byte of it is read.
     remove(name)          → true when it was there and is deleted now

   No database and no log here.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const fs = require('fs/promises');
const { createWriteStream, constants } = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const { tarStream } = require('./tar');

const NAME = /^upgrads-crm-backup-\d{4}-\d{2}-\d{2}-\d{4}\.tar\.gz$/;
const LEFT_OVER = /^upgrads-crm-backup-\d{4}-\d{2}-\d{2}-\d{4}\.tar\.gz\.\d+\.\d+\.\d+\.tmp$/;
const LEFT_OVER_MS = 60 * 60 * 1000;

class BackupFileError extends Error {
  constructor(message, code) { super(message); this.name = 'BackupFileError'; if (code) this.code = code; }
}

const dir = () => path.resolve(String(process.env.BACKUP_DIR || '').trim() || path.join(__dirname, '..', 'data', 'backups'));

let writes = 0;   // tells two files apart that are written in the same millisecond
async function save(name, entries) {
  if (typeof name !== 'string' || !NAME.test(name)) throw new BackupFileError('a backup is kept under its own name only');
  const file = path.join(dir(), name), beside = `${file}.${process.pid}.${Date.now()}.${++writes}.tmp`;
  try {
    await fs.mkdir(dir(), { recursive: true, mode: 0o700 });
    await pipeline(tarStream(entries), zlib.createGzip(), createWriteStream(beside, { mode: 0o600 }));
    const { size } = await fs.stat(beside);
    await fs.rename(beside, file);
    return { name, bytes: size };
  } catch (err) {
    await fs.unlink(beside).catch(() => {});
    throw new BackupFileError(`the backup could not be written to the folder (${(err && err.code) || (err && err.message) || 'error'})`);
  }
}

// What is in the folder, by name. No folder yet is an empty one; a folder that cannot be read is an error.
async function names() {
  try { return await fs.readdir(dir()); }
  catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw new BackupFileError(`the folder of the backups could not be read (${(err && err.code) || 'error'})`);
  }
}

async function list() {
  const found = [];
  for (const name of (await names()).filter(n => NAME.test(n)).sort()) {
    try {
      const st = await fs.lstat(path.join(dir(), name));
      if (st.isFile()) found.push({ name, bytes: st.size, saved_at: st.mtime.toISOString() });
    } catch { /* gone between the listing and the look: not there */ }
  }
  return found;
}

async function prune(keep, { now = Date.now() } = {}) {
  if (!Number.isInteger(keep) || keep < 1) throw new BackupFileError('how many backups are kept must be a whole number above 0');
  const all = await list(), removed = [];
  for (const { name } of all.slice(0, Math.max(0, all.length - keep))) {
    await fs.unlink(path.join(dir(), name));
    removed.push(name);
  }
  for (const name of (await names()).filter(n => LEFT_OVER.test(n))) {
    const file = path.join(dir(), name);
    try { if (now - (await fs.stat(file)).mtimeMs >= LEFT_OVER_MS) await fs.unlink(file); } catch { /* gone already */ }
  }
  return removed;
}

// One backup, opened for reading. The size and the stream come from the same open file, so what is announced is
// what is sent even when the file is deleted meanwhile. The stream closes the file when it ends or is destroyed.
async function open(name) {
  if (typeof name !== 'string' || !NAME.test(name)) return null;
  let handle;
  try { handle = await fs.open(path.join(dir(), name), constants.O_RDONLY | (constants.O_NOFOLLOW || 0)); }
  catch (err) {
    if (err && ['ENOENT', 'ENOTDIR', 'ELOOP', 'EISDIR'].includes(err.code)) return null;   // not there, or a link
    throw new BackupFileError(`the backup could not be read (${(err && err.code) || 'error'})`);
  }
  try {
    const st = await handle.stat();
    if (!st.isFile()) { await handle.close(); return null; }
    return { name, bytes: st.size, saved_at: st.mtime.toISOString(), stream: handle.createReadStream() };
  } catch (err) {
    await handle.close().catch(() => {});
    throw new BackupFileError(`the backup could not be read (${(err && err.code) || 'error'})`);
  }
}

// One backup, whole, in memory: what a restore reads (Part 4). The same door as open() — the name is checked there,
// a link or a folder is no backup — and a limit: a file larger than `max` is not read at all.
async function read(name, max) {
  if (!Number.isInteger(max) || max < 1) throw new BackupFileError('how large a backup may be read must be a whole number above 0');
  const file = await open(name);
  if (!file) return null;
  const tooBig = () => new BackupFileError('the backup is larger than a backup can be read here', 'too_big');
  const chunks = [];
  let size = 0;
  try {
    if (file.bytes > max) throw tooBig();
    for await (const chunk of file.stream) {
      size += chunk.length;
      if (size > max) throw tooBig();   // it grew after it was opened: the limit holds for what is read, not for what was announced
      chunks.push(chunk);
    }
  } catch (err) {
    file.stream.destroy();   // closes the file
    if (err instanceof BackupFileError) throw err;
    throw new BackupFileError(`the backup could not be read (${(err && err.code) || 'error'})`);
  }
  return { name: file.name, saved_at: file.saved_at, bytes: Buffer.concat(chunks) };
}

async function remove(name) {
  if (typeof name !== 'string' || !NAME.test(name)) return false;
  const file = path.join(dir(), name);
  try {
    if (!(await fs.lstat(file)).isFile()) return false;
    await fs.unlink(file);
    return true;
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return false;
    throw new BackupFileError(`the backup could not be deleted (${(err && err.code) || 'error'})`);
  }
}

module.exports = { NAME, LEFT_OVER_MS, BackupFileError, dir, save, list, prune, open, read, remove };
