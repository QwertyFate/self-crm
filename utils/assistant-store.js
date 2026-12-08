/* ═══════════════════════════════════════════════════════════════════════════
   ASSISTANT — where a conversation is kept (ASSISTANT_CHANGES Part 3,
   2026-11-27; routes/admin-assistant.js reads and writes through this file).

   WHAT IT IS  One JSON file per conversation, on this server's disk — not in
   the database. The row of assistant_chats stays what lists a conversation
   (its number, title, time, and the claim while an order runs); what was said
   in it is here:

     <folder>/chat-<id>.json
       { "version": 1, "chat_id": 12, "saved_at": "2026-11-27T09:30:00.000Z",
         "messages": [ { "role": "user", "content": "…" },
                       { "role": "assistant", "content": [ … ], "model": "claude-opus-5-5" },
                       … ] }

   `messages` are Messages API entries exactly as they were sent and answered,
   and each of the assistant's carries the model that wrote it. That is what
   lets a conversation go on with another model: utils/assistant.js forModel()
   makes from it what each maker's model is sent.

   THE FOLDER  data/assistant in the app's folder, or what ASSISTANT_DIR in
   .env names. It holds what the assistant read from workspaces (customer
   names, emails, notes): it is in .gitignore, made for this user only (0700,
   files 0600), and nodemon is told not to restart the server when a file in
   it changes (package.json nodemonConfig).

   A file is written whole, beside itself, and then put in its place: a
   server that stops in the middle leaves the conversation as it was.

   read(id)             → the messages, or null when there is no file (a
                          conversation from before Part 3 is still in its row)
   write(id, messages)  → the file is there
   A file that cannot be read, or holds something else, is a StoreError —
   never an empty conversation: the next order would write over it.

   Nothing here opens the database module, and nothing here writes a log.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const fs = require('fs/promises');
const path = require('path');

const VERSION = 1;
class StoreError extends Error {
  constructor(message) { super(message); this.name = 'StoreError'; }
}

const dir = () => path.resolve(String(process.env.ASSISTANT_DIR || '').trim() || path.join(__dirname, '..', 'data', 'assistant'));
// Only a conversation's number ever becomes part of a file's name.
const idOf = v => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 2147483647 ? v : null);
const fileOf = id => path.join(dir(), `chat-${id}.json`);

async function read(id) {
  if (!idOf(id)) return null;
  let text;
  try { text = await fs.readFile(fileOf(id), 'utf8'); }
  catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw new StoreError(`the file of conversation ${id} could not be read (${(err && err.code) || 'error'})`);
  }
  let data = null;
  try { data = JSON.parse(text); } catch { /* said below */ }
  if (!data || typeof data !== 'object' || !Array.isArray(data.messages)) throw new StoreError(`the file of conversation ${id} is not a conversation`);
  return data.messages;
}

let writes = 0;   // tells two files apart that are written in the same millisecond
async function write(id, messages) {
  if (!idOf(id) || !Array.isArray(messages)) throw new StoreError('a conversation is kept by its number, as a list');
  const file = fileOf(id), beside = `${file}.${process.pid}.${Date.now()}.${++writes}.tmp`;
  try {
    await fs.mkdir(dir(), { recursive: true, mode: 0o700 });
    await fs.writeFile(beside, JSON.stringify({ version: VERSION, chat_id: id, saved_at: new Date().toISOString(), messages }, null, 2), { mode: 0o600 });
    await fs.rename(beside, file);
  } catch (err) {
    await fs.unlink(beside).catch(() => {});
    throw new StoreError(`the file of conversation ${id} could not be written (${(err && err.code) || 'error'})`);
  }
}

module.exports = { VERSION, StoreError, dir, fileOf, read, write };
