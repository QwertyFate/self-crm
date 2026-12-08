/* ═══════════════════════════════════════════════════════════════════════════
   IDS — what a request may name as a row's id (BULK_EDIT_CHANGES Part 2,
   2026-12-08; used by the bulk actions of routes/contacts.js and
   routes/deals.js).

   An id is a whole number above 0, sent as a number or as its digits — at
   most nine digits, so it always fits the database's integer. Nothing else
   is one: not 0, not a negative or a fraction, not digits with a leading
   zero or with anything around them, not a list, an object or true.

     isId(v)     → is this one id?
     idList(v)   → the ids of a list as numbers, each once, in the order they
                   were named — or null when it is no list, an empty one, or
                   holds a single entry that is no id. A list is taken whole
                   or not at all: nothing of a doubtful one reaches a
                   statement.

   Pure: no database, no request, nothing kept.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const isId = v => (typeof v === 'number' || typeof v === 'string') && /^[1-9]\d{0,8}$/.test(String(v));

function idList(v) {
  if (!Array.isArray(v) || v.length === 0) return null;
  return v.every(isId) ? [...new Set(v.map(Number))] : null;
}

module.exports = { isId, idList };
