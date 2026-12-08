// CLIENT (static + pure-function) tests: the admin console's "Restore a backup" (AUTO_BACKUP_CHANGES Part 3,
// 2026-12-08; public/admin.html, routes/admin-backups.js, utils/database-restore.js). A whole backup back into an
// EMPTY database: first the file is checked, then — after a question — the same file is sent again to be restored.
//
// Part 4 (2026-12-08): the backup can also be one that is kept on the server — "Restore…" beside it in the list of
// saved backups. Then only its name is sent. The check, the question and the restore are the same; the page speaks
// about one source at a time, and only the answer to what was asked last is shown.
//
// The page's own functions are sliced out of admin.html and run against a stand-in document and server.
// Not a browser: that the section sits and looks right is not shown here.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceFn, loadFns } = require('../helpers/client-fn');

const html   = read('public/admin.html');
const panel  = html.slice(html.indexOf('<div id="tab-provisioning"'), html.indexOf('<!-- /#tab-provisioning -->'));
const inline = html.slice(html.lastIndexOf('<script>'), html.lastIndexOf('</script>'));
const section = panel.slice(panel.indexOf('<div class="section" id="rst-section">'), panel.indexOf('<div class="section" id="imp-section">'));
const flat = section.replace(/\s+/g, ' ');

const CHECK = (patch = {}) => ({ file: { created_at: '2026-12-08T01:00:00.000Z', database: 'postgres', postgres: '15.8', tables: 59, rows: 4812 }, tables: [{ name: 'workspaces', rows: 3 }],
  replaced: [{ name: 'platform_invites', rows: 1 }], notes: ['What this fresh install has written itself is replaced by the backup\'s: platform_invites (1 row).', 'Who was logged in is not part of a backup.'], blockers: [], can_restore: true, ...patch });
const BLOCKED = 'This database is not empty: workspaces (3 rows). A backup is only restored into an empty database — nothing is ever replaced.';

describe('the section and what the page says about it', () => {
  test('in the Provisioning tab, after the automatic backups and before the import', () => {
    assert.ok(panel.indexOf('id="bak-section"') < panel.indexOf('id="rst-section"') && panel.indexOf('id="rst-section"') < panel.indexOf('id="imp-section"'));
    assert.equal(html.split('id="rst-section"').length, 2);
    assert.match(flat, /<h2 style="margin: 0 0 4px 0;">Restore a backup<\/h2>/);
  });
  test('a file to choose and "Check the file" — no Restore button until a check has found nothing in the way', () => {
    assert.match(flat, /<input type="file" id="rst-file" accept="\.gz,\.tgz,application\/gzip" onchange="restoreChanged\(\)" \/> <button class="btn btn-primary" id="rst-check" onclick="checkRestoreFile\(\)">Check the file<\/button>/);
    assert.match(flat, /<div id="rst-result" style="margin-top:14px"><\/div> <div id="rst-actions" style="margin-top:14px"><\/div> <\/div>\s*$/);
    assert.equal(section.includes('restoreCheckedFile'), false, 'the Restore button is not in the page\'s markup: it is drawn after a check');
    for (const id of ['rst-file', 'rst-check', 'rst-result', 'rst-actions']) assert.equal(html.split(`id="${id}"`).length, 2, id);
  });
  test('the page says: only into an empty database, nothing is ever replaced, where the backup comes from, that it is checked first, and what is not restored', () => {
    for (const said of [/Brings a whole backup back into an <strong>empty<\/strong> database/,
      /<strong>A restore only fills an empty database: where there is a workspace, a user or anything of anybody's work it refuses, and nothing is ever replaced\.<\/strong>/,
      /The backup is a file from this computer, chosen here — or one that is kept on this server: <strong>Restore…<\/strong> beside it under "Saved backups" above\./,
      /Either way it is checked first: the check only reads the file and this database and says what a restore would do\./,
      /Not restored, because it is not in a backup: uploaded files, the server's <code>\.env<\/code> — the connections of the integrations open only with the same <code>SESSION_SECRET<\/code> — and who was logged in\./]) assert.match(flat, said);
  });
  test('…and what happens afterwards: this CRM carries on what was waiting — with the way to hold it back', () => {
    for (const said of [/<strong>After a restore this CRM carries on what was waiting in the backup:<\/strong> workflows send their next emails, fonio makes the calls that were queued, the Engine is told what was still to tell\./,
      /If the CRM the backup came from is still running, both would do it\. Switch that one off first/,
      /<code>JOURNEY_WORKER=0<\/code>, <code>FONIO_WORKER=0<\/code> and <code>ENGINE_RETRY_WORKER=0<\/code> in its <code>\.env<\/code>/]) assert.match(flat, said);
    const server = read('server.js');
    for (const name of ['JOURNEY_WORKER', 'FONIO_WORKER', 'ENGINE_RETRY_WORKER']) assert.match(server, new RegExp(`process\\.env\\.${name} !== '0'`), `${name} is a switch the server really reads`);
  });
});

// The page's functions over a stand-in document: the file input, the two boxes, the button, a recorded server.
const ENV = `
  const API_BASE = '/api/admin';
  const els = {};
  const el = id => (els[id] = els[id] || { id, innerHTML: '', disabled: false, files: [], value: 'C:\\fakepath\\chosen.tar.gz', scrollIntoView(how) { scrolled.push([id, how]); } });
  const document = { getElementById: id => el(id) };
  const asked = [], said = [], questions = [], reloads = [], scrolled = [];
  let answer = null, yes = true;
  function confirm(text) { questions.push(text); return yes; }
  function showMessage(text, type) { said.push([text, type]); }
  function loadProvisionList() { reloads.push('workspaces'); }
  function loadBackups(fill) { reloads.push(fill === false ? 'backups, the list only' : 'backups'); }
  function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  async function fetch(url, init) {
    asked.push([url, init.method, init.headers, init.body, el('rst-check').disabled, el('rst-result').innerHTML]);
    const a = await (typeof answer === 'function' ? answer(url) : answer);
    if (a instanceof Error) throw a;
    return { json: async () => { if (a === undefined) throw new Error('no json'); return a; } };
  }
  function __answer(a) { answer = a; }
  function __yes(v) { yes = v; }
  function __choose(file) { el('rst-file').files = file ? [file] : []; }
  function __ready() { return restoreReady; }
  function __btn(name) { return { dataset: { name }, textContent: 'Restore…', disabled: false }; }
  function __now() { return { asked: asked.splice(0), said: said.splice(0), questions: questions.splice(0), reloads: reloads.splice(0), scrolled: scrolled.splice(0), result: el('rst-result').innerHTML, actions: el('rst-actions').innerHTML, checkDisabled: el('rst-check').disabled, chosen: el('rst-file').value }; }`;
const NAMES = ['restoreChosen', 'restoreChanged', 'restoreSay', 'drawRestoreActions', 'restoreMoment', 'restoreList', 'restoreRequest', 'renderRestoreCheck', 'checkRestoreFile', 'checkSavedBackup', 'checkRestore', 'restoreCheckedFile'];
const page = () => loadFns('public/admin.html', NAMES, { state: { restoreReady: null, restoreAsked: 0 }, extra: ENV, expose: ['__answer', '__yes', '__choose', '__ready', '__now', '__btn'] });
const FILE = { name: 'upgrads-crm-backup-2026-12-08-0100.tar.gz', size: 3250586 };
const BUTTON = '<button class="btn btn-primary" id="rst-go" onclick="restoreCheckedFile()">Restore this backup</button>';

describe('what a check found, as the page writes it', () => {
  const F = page();
  test('nothing in the way: when the backup was made, how much it holds, where from — "This database is empty" — and the notes', () => {
    assert.equal(F.renderRestoreCheck(CHECK()),
      '<p class="prov-hint"><strong>A backup made 2026-12-08 01:00 UTC</strong>: 59 tables, 4,812 rows (database &quot;postgres&quot;, Postgres 15.8). The file is whole.</p>'
      + '<p class="prov-hint rst-ok">This database is empty: the backup can be restored.</p>'
      + '<ul class="prov-hint"><li>What this fresh install has written itself is replaced by the backup&#39;s: platform_invites (1 row).</li><li>Who was logged in is not part of a backup.</li></ul>');
  });
  test('something in the way: said in the warning colour, each reason on its own line — and no word of "can be restored"', () => {
    const out = F.renderRestoreCheck(CHECK({ blockers: [BLOCKED, 'A second reason.'], can_restore: false }));
    assert.ok(out.includes(`<p class="prov-hint bak-bad">It cannot be restored into this database:</p><ul class="bak-bad"><li>${BLOCKED}</li><li>A second reason.</li></ul>`));
    assert.equal(out.includes('can be restored'), false);
  });
  test('an answer that says less: no "where from", no notes — and never a crash', () => {
    const out = F.renderRestoreCheck({ file: { created_at: null, tables: 2, rows: 0 }, blockers: [] });
    assert.equal(out, '<p class="prov-hint"><strong>A backup made an unknown time</strong>: 2 tables, 0 rows. The file is whole.</p><p class="prov-hint rst-ok">This database is empty: the backup can be restored.</p>');
  });
  test('whatever the server sends goes into the page as text', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const out = F.renderRestoreCheck({ file: { created_at: evil, database: evil, postgres: evil, tables: 1, rows: 1 }, blockers: [evil], notes: [evil] });
    assert.equal(out.includes('<img'), false);
  });
  test('the moment a backup was made: the file\'s own UTC time, to the minute', () => {
    assert.deepEqual(['2026-12-08T01:00:00.000Z', '2027-01-01T23:59:59.999Z', null, undefined, '', 'yesterday', 5].map(F.restoreMoment),
      ['2026-12-08 01:00 UTC', '2027-01-01 23:59 UTC', 'an unknown time', 'an unknown time', 'an unknown time', 'an unknown time', 'an unknown time']);
  });
});

describe('Check the file', () => {
  test('no file chosen: the page says so and asks the server nothing', async () => {
    const F = page();
    await F.checkRestoreFile();
    const now = F.__now();
    assert.deepEqual([now.asked, now.result, now.actions], [[], '<div class="message error">Choose the backup file (.tar.gz) first.</div>', '']);
  });
  test('the file itself is sent, as a gzip, to the check; the button is locked and the page says "Checking" meanwhile', async () => {
    const F = page(); F.__choose(FILE); F.__answer(CHECK());
    await F.checkRestoreFile();
    const now = F.__now();
    assert.deepEqual(now.asked, [['/api/admin/restore/check', 'POST', { 'Content-Type': 'application/gzip' }, FILE, true, '<div class="loading">Checking the file…</div>']]);
    assert.equal(now.checkDisabled, false);
  });
  test('nothing in the way: what was found is shown, and only now there is a Restore button — for exactly that file', async () => {
    const F = page(); F.__choose(FILE); F.__answer(CHECK());
    await F.checkRestoreFile();
    const now = F.__now();
    assert.match(now.result, /This database is empty: the backup can be restored\./);
    assert.equal(now.actions, BUTTON);
    assert.deepEqual(F.__ready(), { source: { file: FILE }, made: '2026-12-08 01:00 UTC', tables: 59, rows: 4812 });
  });
  test('something in the way: shown, and no Restore button', async () => {
    for (const answer of [CHECK({ blockers: [BLOCKED], can_restore: false }), CHECK({ blockers: [BLOCKED], can_restore: true }), CHECK({ can_restore: false }), CHECK({ can_restore: 'yes' })]) {
      const F = page(); F.__choose(FILE); F.__answer(answer);
      await F.checkRestoreFile();
      assert.deepEqual([F.__now().actions, F.__ready()], ['', null], JSON.stringify([answer.blockers, answer.can_restore]));
    }
  });
  test('a file that is no backup, a server that does not answer, an answer that is none: the reason is shown, no button', async () => {
    for (const [answer, text] of [[{ error: 'The file is not a .tar.gz as the "Back up" button and the automatic backups make it.', code: 'not_gzip' }, 'The file is not a .tar.gz as the &quot;Back up&quot; button and the automatic backups make it.'],
      [new Error('Failed to fetch'), 'The server could not be reached, or it did not answer the check.'], [undefined, 'The server could not be reached, or it did not answer the check.'],
      [{}, 'That did not work.'], [null, 'That did not work.'], [{ file: {}, blockers: 'none' }, 'That did not work.']]) {
      const F = page(); F.__choose(FILE); F.__answer(answer);
      await F.checkRestoreFile();
      const now = F.__now();
      assert.deepEqual([now.result, now.actions, now.checkDisabled, F.__ready()], [`<div class="message error">${text}</div>`, '', false, null], text);
    }
  });
  test('a new check forgets the one before it — also when the new one fails', async () => {
    const F = page(); F.__choose(FILE); F.__answer(CHECK());
    await F.checkRestoreFile();
    F.__answer({ error: 'Another backup file is being read right now. Try again in a moment.', code: 'busy' });
    await F.checkRestoreFile();
    assert.deepEqual([F.__now().actions, F.__ready()], ['', null]);
  });
  test('choosing another file forgets the check: what is restored is always what was just checked', async () => {
    const F = page(); F.__choose(FILE); F.__answer(CHECK());
    await F.checkRestoreFile(); F.__now();
    F.__choose({ name: 'another.tar.gz' }); F.restoreChanged();
    const now = F.__now();
    assert.deepEqual([now.result, now.actions, F.__ready()], ['', '', null]);
  });
});

describe('Restore this backup', () => {
  const checked = async () => { const F = page(); F.__choose(FILE); F.__answer(CHECK()); await F.checkRestoreFile(); F.__now(); return F; };
  test('it asks first: when the backup was made, how much it holds, that the database is empty — and what this CRM will carry on', async () => {
    const F = await checked(); F.__yes(false);
    await F.restoreCheckedFile();
    const now = F.__now();
    assert.deepEqual(now.questions, ['Restore this backup into the database?\n\nMade 2026-12-08 01:00 UTC: 59 tables, 4,812 rows.\n\nThe database is empty; afterwards it holds everything of the backup. This CRM then carries on the workflows, calls and Engine messages that were waiting in it — if the CRM the backup came from is still running, switch that one off first.']);
    assert.deepEqual([now.asked, now.actions, now.reloads], [[], BUTTON, []], '"no": nothing is sent, and the button is still there');
  });
  test('"yes": the file that was checked is sent once more, to the restore; the button is gone at once and the page says not to close it', async () => {
    const F = await checked(); F.__answer({ restored: { tables: 59, rows: 4812, created_at: '2026-12-08T01:00:00.000Z' } });
    await F.restoreCheckedFile();
    const now = F.__now();
    assert.deepEqual(now.asked, [['/api/admin/restore', 'POST', { 'Content-Type': 'application/gzip' }, FILE, false, '<div class="loading">Restoring… this can take a moment. Do not close this page.</div>']]);
    assert.deepEqual([now.actions, F.__ready()], ['', null]);
  });
  test('restored: how much came back and from when, that everyone logs in again, to restart the server once — and the lists above are read anew', async () => {
    const F = await checked(); F.__answer({ restored: { tables: 59, rows: 4812, created_at: '2026-12-08T01:00:00.000Z' } });
    await F.restoreCheckedFile();
    const now = F.__now();
    assert.equal(now.result, '<p class="prov-hint rst-ok">Restored: 59 tables, 4,812 rows, as they were 2026-12-08 01:00 UTC.</p>'
      + '<p class="prov-hint">Everyone logs in again with the password they had. <strong>Restart the CRM server once before anybody works in it</strong>, so that nothing it remembers from before the restore stays.</p>');
    assert.deepEqual([now.said, now.reloads], [[['The backup was restored.', 'success']], ['workspaces', 'backups']]);
  });
  test('refused after all (the database got a workspace meanwhile): the reasons in the warning colour, nothing announced as done', async () => {
    const F = await checked(); F.__answer({ error: 'This backup cannot be restored into this database as things are. Nothing was written.', code: 'blocked', blockers: [BLOCKED] });
    await F.restoreCheckedFile();
    const now = F.__now();
    assert.equal(now.result, `<p class="prov-hint bak-bad">This backup cannot be restored into this database as things are. Nothing was written.</p><ul class="bak-bad"><li>${BLOCKED}</li></ul>`);
    assert.deepEqual([now.said, now.actions, now.reloads], [[], '', ['workspaces', 'backups']]);
  });
  test('a row that did not fit, a server that did not answer: the reason is shown — and where to look before trying again', async () => {
    for (const [answer, text] of [[{ error: 'The backup could not be restored, and nothing was written: insert or update on table "users" violates foreign key constraint', code: 'failed' }, 'The backup could not be restored, and nothing was written: insert or update on table &quot;users&quot; violates foreign key constraint'],
      [new Error('Failed to fetch'), 'The server could not be reached, or it did not answer. Whether the restore went through shows in the list of workspaces above — look there before trying again.'],
      [{}, 'That did not work.'], [null, 'That did not work.']]) {
      const F = await checked(); F.__answer(answer);
      await F.restoreCheckedFile();
      const now = F.__now();
      assert.deepEqual([now.result, now.said, now.reloads], [`<div class="message error">${text}</div>`, [], ['workspaces', 'backups']], text);
    }
  });
  test('offered once per check: a second click, or a click without a check, sends nothing', async () => {
    const F = await checked(); F.__answer({ restored: { tables: 1, rows: 1, created_at: 'x' } });
    await F.restoreCheckedFile(); F.__now();
    await F.restoreCheckedFile();
    assert.deepEqual([F.__now().asked, F.__now().questions], [[], []]);
    const G = page();
    await G.restoreCheckedFile();
    assert.deepEqual(G.__now().asked, []);
  });
  test('whatever the server answers goes into the page as text', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    for (const answer of [{ restored: { tables: evil, rows: evil, created_at: evil } }, { error: evil, blockers: [evil] }, { error: evil }]) {
      const F = await checked(); F.__answer(answer);
      await F.restoreCheckedFile();
      assert.equal(F.__now().result.includes('<img'), false, JSON.stringify(Object.keys(answer)));
    }
  });
});

describe('Part 4 — "Restore…" beside a saved backup', () => {
  const SAVED = 'upgrads-crm-backup-2026-12-07-0100.tar.gz';
  const CHECK_URL = `/api/admin/backups/files/${SAVED}/restore/check`, RESTORE_URL = `/api/admin/backups/files/${SAVED}/restore`;
  const hold = () => { let let_go; const answer = new Promise(resolve => { let_go = resolve; }); return { answer, let_go }; };
  const tick = () => new Promise(r => setTimeout(r, 5));

  test('only the name is sent — no file, no body — to the check of that saved backup; the row\'s button is locked and the page says which one is being checked', async () => {
    const F = page(), btn = F.__btn(SAVED); let seen;
    F.__answer(() => { seen = btn.disabled; return CHECK(); });
    await F.checkSavedBackup(btn);
    const now = F.__now();
    assert.deepEqual(now.asked, [[CHECK_URL, 'POST', undefined, undefined, false, `<div class="loading">Checking ${SAVED}…</div>`]]);
    assert.deepEqual([seen, btn.disabled, btn.textContent], [true, false, 'Restore…']);
  });
  test('the page goes to "Restore a backup", where the answer stands, and a file chosen before is no longer in the input', async () => {
    const F = page(); F.__answer(CHECK());
    await F.checkSavedBackup(F.__btn(SAVED));
    const now = F.__now();
    assert.deepEqual([now.scrolled, now.chosen], [[['rst-section', { block: 'nearest' }]], '']);
  });
  test('nothing in the way: the result names the saved backup, and there is a Restore button — for exactly that one', async () => {
    const F = page(); F.__answer(CHECK());
    await F.checkSavedBackup(F.__btn(SAVED));
    const now = F.__now();
    assert.ok(now.result.startsWith(`<p class="prov-hint"><strong>The saved backup ${SAVED}, made 2026-12-08 01:00 UTC</strong>: 59 tables, 4,812 rows (database &quot;postgres&quot;, Postgres 15.8). The file is whole.</p><p class="prov-hint rst-ok">This database is empty: the backup can be restored.</p>`), now.result);
    assert.equal(now.actions, BUTTON);
    assert.deepEqual(F.__ready(), { source: { saved: SAVED }, made: '2026-12-08 01:00 UTC', tables: 59, rows: 4812 });
  });
  test('something in the way (this database is in use): shown, and no Restore button', async () => {
    const F = page(); F.__answer(CHECK({ blockers: [BLOCKED], can_restore: false }));
    await F.checkSavedBackup(F.__btn(SAVED));
    const now = F.__now();
    assert.ok(now.result.includes(`<p class="prov-hint bak-bad">It cannot be restored into this database:</p><ul class="bak-bad"><li>${BLOCKED}</li></ul>`));
    assert.deepEqual([now.actions, F.__ready()], ['', null]);
  });
  test('gone meanwhile, no backup after all, no answer: the reason is shown, no button — and the list of saved backups is read again', async () => {
    for (const [answer, text] of [[{ error: 'There is no such backup in the folder.', code: 'gone' }, 'There is no such backup in the folder.'],
      [{ error: 'This saved backup is an empty file: there is nothing in it to restore.', code: 'file' }, 'This saved backup is an empty file: there is nothing in it to restore.'],
      [new Error('Failed to fetch'), 'The server could not be reached, or it did not answer the check.'], [{}, 'That did not work.']]) {
      const F = page(), btn = F.__btn(SAVED); F.__answer(answer);
      await F.checkSavedBackup(btn);
      const now = F.__now();
      assert.deepEqual([now.result, now.actions, F.__ready(), now.reloads, btn.disabled], [`<div class="message error">${text}</div>`, '', null, ['backups, the list only'], false], text);
    }
  });
  test('…a file from this computer that fails its check does not reload that list', async () => {
    const F = page(); F.__choose(FILE); F.__answer({ error: 'no', code: 'not_gzip' });
    await F.checkRestoreFile();
    assert.deepEqual(F.__now().reloads, []);
  });
  test('the name is part of the address as data: whatever it is, it cannot leave its place — and it goes into the page as text', async () => {
    const evil = '../../restore?x=<img src=x onerror=alert(1)>';
    const F = page(); F.__answer(CHECK());
    await F.checkSavedBackup(F.__btn(evil));
    const now = F.__now();
    assert.equal(now.asked[0][0], `/api/admin/backups/files/${encodeURIComponent(evil)}/restore/check`);
    assert.equal(/files\/[^/]*\/restore\/check$/.test(now.asked[0][0]), true, 'one segment');
    assert.equal((now.asked[0][5] + now.result).includes('<img'), false);
  });

  describe('Restore this backup, for a saved one', () => {
    const checked = async () => { const F = page(); F.__answer(CHECK()); await F.checkSavedBackup(F.__btn(SAVED)); F.__now(); return F; };
    test('it asks first and names the file and where it is kept; "no" sends nothing', async () => {
      const F = await checked(); F.__yes(false);
      await F.restoreCheckedFile();
      const now = F.__now();
      assert.deepEqual(now.questions, [`Restore this backup into the database?\n\n${SAVED} — kept on this server.\nMade 2026-12-08 01:00 UTC: 59 tables, 4,812 rows.\n\nThe database is empty; afterwards it holds everything of the backup. This CRM then carries on the workflows, calls and Engine messages that were waiting in it — if the CRM the backup came from is still running, switch that one off first.`]);
      assert.deepEqual([now.asked, now.actions], [[], BUTTON]);
    });
    test('"yes": the name alone is sent to that backup\'s restore; then the same words as for a file — and the lists are read anew', async () => {
      const F = await checked(); F.__answer({ restored: { tables: 59, rows: 4812, created_at: '2026-12-08T01:00:00.000Z' } });
      await F.restoreCheckedFile();
      const now = F.__now();
      assert.deepEqual(now.asked, [[RESTORE_URL, 'POST', undefined, undefined, false, '<div class="loading">Restoring… this can take a moment. Do not close this page.</div>']]);
      assert.ok(now.result.startsWith('<p class="prov-hint rst-ok">Restored: 59 tables, 4,812 rows, as they were 2026-12-08 01:00 UTC.</p>'));
      assert.deepEqual([now.said, now.reloads, now.actions, F.__ready()], [[['The backup was restored.', 'success']], ['workspaces', 'backups'], '', null]);
    });
    test('refused after all: the reasons, nothing announced as done', async () => {
      const F = await checked(); F.__answer({ error: 'This backup cannot be restored into this database as things are. Nothing was written.', code: 'blocked', blockers: [BLOCKED] });
      await F.restoreCheckedFile();
      const now = F.__now();
      assert.deepEqual([now.result.includes(`<li>${BLOCKED}</li>`), now.said, now.actions], [true, [], '']);
    });
  });

  describe('one source at a time', () => {
    test('a file was checked, then a saved backup: the button now restores the saved one, and the file is out of the input', async () => {
      const F = page(); F.__choose(FILE); F.__answer(CHECK());
      await F.checkRestoreFile();
      assert.deepEqual(F.__ready().source, { file: FILE });
      await F.checkSavedBackup(F.__btn(SAVED));
      const now = F.__now();
      assert.deepEqual([F.__ready().source, now.chosen, now.actions], [{ saved: SAVED }, '', BUTTON]);
      F.__answer({ restored: { tables: 1, rows: 1, created_at: 'x' } });
      await F.restoreCheckedFile();
      assert.deepEqual(F.__now().asked.map(a => [a[0], a[3]]), [[RESTORE_URL, undefined]]);
    });
    test('a saved backup was checked, then a file is chosen: the check is forgotten', async () => {
      const F = page(); F.__answer(CHECK());
      await F.checkSavedBackup(F.__btn(SAVED)); F.__now();
      F.__choose(FILE); F.restoreChanged();
      const now = F.__now();
      assert.deepEqual([now.result, now.actions, F.__ready()], ['', '', null]);
    });
    test('a saved backup was checked, then a file: the button restores the file', async () => {
      const F = page(); F.__answer(CHECK());
      await F.checkSavedBackup(F.__btn(SAVED));
      F.__choose(FILE);
      await F.checkRestoreFile(); F.__now();
      F.__answer({ restored: { tables: 1, rows: 1, created_at: 'x' } });
      await F.restoreCheckedFile();
      assert.deepEqual(F.__now().asked.map(a => [a[0], a[3]]), [['/api/admin/restore', FILE]]);
    });
  });

  describe('only the answer to what was asked last is shown', () => {
    const OTHER = 'upgrads-crm-backup-2026-12-06-0100.tar.gz';
    test('two saved backups asked one after the other, the first answer arriving last: the page still speaks of the second, and restores the second', async () => {
      const F = page(), first = hold();
      F.__answer(url => (url.includes(SAVED) ? first.answer : CHECK({ file: { created_at: '2026-12-06T01:00:00.000Z', tables: 5, rows: 6 } })));
      const slow = F.checkSavedBackup(F.__btn(SAVED));
      await F.checkSavedBackup(F.__btn(OTHER));
      first.let_go(CHECK()); await slow;
      const now = F.__now();
      assert.ok(now.result.startsWith(`<p class="prov-hint"><strong>The saved backup ${OTHER}, made 2026-12-06 01:00 UTC</strong>: 5 tables, 6 rows.`), now.result);
      assert.deepEqual([F.__ready().source, now.actions], [{ saved: OTHER }, BUTTON]);
    });
    test('…also when the late answer is a refusal: it draws nothing', async () => {
      const F = page(), first = hold();
      F.__answer(url => (url.includes(SAVED) ? first.answer : CHECK()));
      const slow = F.checkSavedBackup(F.__btn(SAVED));
      await F.checkSavedBackup(F.__btn(OTHER));
      first.let_go({ error: 'There is no such backup in the folder.', code: 'gone' }); await slow;
      const now = F.__now();
      assert.deepEqual([now.result.includes('no such backup'), F.__ready().source, now.reloads], [false, { saved: OTHER }, []]);
    });
    test('a file is being checked and another one is chosen meanwhile: the late answer is not that file\'s — nothing is drawn, no button', async () => {
      const F = page(), first = hold(); F.__choose(FILE); F.__answer(() => first.answer);
      const slow = F.checkRestoreFile(); await tick();
      F.__choose({ name: 'another.tar.gz' }); F.restoreChanged();
      first.let_go(CHECK()); await slow;
      const now = F.__now();
      assert.deepEqual([now.result, now.actions, F.__ready(), now.checkDisabled], ['', '', null, false]);
    });
    test('"Check the file" with nothing chosen while a saved one is being checked: the page says to choose a file, and the late answer does not draw over it', async () => {
      const F = page(), first = hold(); F.__answer(() => first.answer);
      const slow = F.checkSavedBackup(F.__btn(SAVED)); await tick();
      await F.checkRestoreFile();
      first.let_go(CHECK()); await slow;
      const now = F.__now();
      assert.deepEqual([now.result, now.actions, F.__ready()], ['<div class="message error">Choose the backup file (.tar.gz) first.</div>', '', null]);
    });
    test('the restore has the last word: a check asked while it runs and answered first is taken back — no button beside "Restored"', async () => {
      const F = page(); F.__answer(CHECK());
      await F.checkSavedBackup(F.__btn(SAVED)); F.__now();
      const run = hold();
      F.__answer(url => (url.endsWith('/restore') ? run.answer : CHECK({ file: { created_at: '2026-12-06T01:00:00.000Z', tables: 5, rows: 6 } })));
      const restoring = F.restoreCheckedFile(); await tick();
      await F.checkSavedBackup(F.__btn(OTHER));
      assert.equal(F.__now().actions, BUTTON, 'meanwhile the check has offered the other one');
      run.let_go({ restored: { tables: 59, rows: 4812, created_at: '2026-12-08T01:00:00.000Z' } }); await restoring;
      const now = F.__now();
      assert.ok(now.result.startsWith('<p class="prov-hint rst-ok">Restored: 59 tables, 4,812 rows'), now.result);
      assert.deepEqual([now.actions, F.__ready()], ['', null]);
    });
    test('…and one that answers after the restore does not draw over what the restore said', async () => {
      const F = page(); F.__answer(CHECK());
      await F.checkSavedBackup(F.__btn(SAVED)); F.__now();
      const run = hold(), late = hold();
      F.__answer(url => (url.endsWith('/restore') ? run.answer : late.answer));
      const restoring = F.restoreCheckedFile(); await tick();
      const checking = F.checkSavedBackup(F.__btn(OTHER)); await tick();
      run.let_go({ restored: { tables: 59, rows: 4812, created_at: '2026-12-08T01:00:00.000Z' } }); await restoring;
      late.let_go(CHECK()); await checking;
      const now = F.__now();
      assert.ok(now.result.startsWith('<p class="prov-hint rst-ok">Restored: 59 tables, 4,812 rows'), now.result);
      assert.deepEqual([now.actions, F.__ready()], ['', null]);
    });
    test('…the same after a restore that was refused: what a check offered meanwhile is taken back, the refusal stands', async () => {
      const F = page(); F.__choose(FILE); F.__answer(CHECK());
      await F.checkRestoreFile(); F.__now();
      const run = hold();
      F.__answer(url => (url.endsWith('/restore') ? run.answer : CHECK()));
      const restoring = F.restoreCheckedFile(); await tick();
      await F.checkSavedBackup(F.__btn(OTHER));
      run.let_go({ error: 'This backup cannot be restored into this database as things are. Nothing was written.', code: 'blocked', blockers: [BLOCKED] }); await restoring;
      const now = F.__now();
      assert.deepEqual([now.result.includes(`<li>${BLOCKED}</li>`), now.actions, F.__ready()], [true, '', null]);
    });
  });
});

describe('the page talks to the four restore routes and to nothing else', () => {
  const fns = NAMES.map(n => sliceFn(inline, n, 'admin.html')).join('\n');
  test('every request is made in one place: a file goes as the body, a saved backup by its name alone', () => {
    const request = sliceFn(inline, 'restoreRequest', 'admin.html').replace(/\s+/g, ' ');
    assert.equal(request, "function restoreRequest(source, step) { return source.saved ? fetch(`${API_BASE}/backups/files/${encodeURIComponent(source.saved)}/${step}`, { method: 'POST' }) : fetch(`${API_BASE}/${step}`, { method: 'POST', headers: { 'Content-Type': 'application/gzip' }, body: source.file }); }");
    assert.equal((fns.match(/fetch\(/g) || []).length, 2);
    assert.deepEqual([...fns.matchAll(/restoreRequest\((\w+(?:\.\w+)?), '([^']+)'\)/g)].map(m => [m[1], m[2]]), [['source', 'restore/check'], ['ready.source', 'restore']]);
    assert.equal(/localStorage|sessionStorage|FileReader|readAsText/.test(fns), false, 'the file is never read or kept in the page');
  });
  test('the row\'s button only ever starts a check: no restore without the question', () => {
    const saved = sliceFn(inline, 'checkSavedBackup', 'admin.html');
    assert.equal(/restoreCheckedFile|confirm\(|'restore'\)/.test(saved), false);
    assert.match(sliceFn(inline, 'restoreCheckedFile', 'admin.html'), /if \(!ready\) return;\s+if \(!confirm\(/);
  });
  test('its few styles', () => {
    for (const rule of ['#rst-result p { margin: 0 0 6px 0; }', '#rst-result ul { margin: 4px 0 10px 0; padding-left: 20px; }', '.rst-ok { color: #047857; font-weight: 600; }']) assert.ok(html.includes(rule), rule);
  });
});
