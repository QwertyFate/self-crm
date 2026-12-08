// CLIENT (static + pure-function) tests: the admin console's "Back up" button (DATABASE_BACKUP_CHANGES Part 1,
// 2026-11-26; public/admin.html, routes/admin-transfer.js, utils/database-backup.js).
//
// The page's own functions are sliced out of admin.html and run against a stand-in document and server.
// Not a browser: that the button sits and looks right is not shown here.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read, sliceFn, loadFns } = require('../helpers/client-fn');

const html   = read('public/admin.html');
const panel  = html.slice(html.indexOf('<div id="tab-provisioning"'), html.indexOf('<!-- /#tab-provisioning -->'));
const inline = html.slice(html.lastIndexOf('<script>'), html.lastIndexOf('</script>'));

describe('the button and what the page says about it', () => {
  test('one "Back up" button, in the head of the workspace list beside Refresh', () => {
    assert.equal(html.split('onclick="backupDatabase(this)"').length, 2, 'once in the page');
    const head = panel.slice(panel.indexOf('Workspaces &amp; owners'), panel.indexOf('id="backup-hint"'));
    assert.match(head, /<button class="prov-copy-btn" id="backup-btn" onclick="backupDatabase\(this\)">Back up<\/button>\s*<button class="prov-copy-btn" onclick="loadProvisionList\(\)">Refresh<\/button>/);
  });
  test('the page says what the file is, what is not in it, and that it must be kept like a password', () => {
    const hint = panel.slice(panel.indexOf('id="backup-hint"'), panel.indexOf('<div class="prov-table-wrap">'));
    for (const said of [/whole database in one file/, /Unlike an export it also holds the connections of the integrations \(their keys, still sealed\), logs and chat\./, /Not in it: uploaded files/, /every workspace and every table/, /Nothing here is changed/, /keys, still sealed/, /logs and chat/,
      /uploaded files \(task attachments, contact documents\)/, /<code>\.env<\/code>/, /<code>SESSION_SECRET<\/code>/, /who is logged in right now/,
      /<strong>The file holds every password hash and every connection of every workspace: keep it like a password\.<\/strong>/]) assert.match(hint.replace(/\s+/g, ' '), said);
  });
  test('the export\'s own sentence is still there, unchanged', () => {
    assert.match(panel.replace(/\s+/g, ' '), /<strong>Export<\/strong> downloads a copy of the whole workspace/);
    assert.match(panel, /<strong>The file holds every member's password hash: keep it like a password\.<\/strong>/);
  });
});

describe('backupDatabase', () => {
  const ENV = `
    const API_BASE = '/api/admin';
    const asked = [], said = [], saved = [], revoked = [];
    let answer = null;
    const document = { body: { appendChild(a) { saved.push(['in', a.download]); } },
      createElement: tag => ({ tag, href: '', download: '', click() { saved.push(['click', this.download, this.href]); }, remove() { saved.push(['out', this.download]); } }) };
    const URL = { createObjectURL: blob => 'blob:' + blob.size, revokeObjectURL: u => revoked.push(u) };
    const setTimeout = (fn, ms) => { fn(); return ms; };
    function showMessage(text, type) { said.push([text, type]); }
    async function fetch(url, init) {
      asked.push([url, init || null, btn.disabled, btn.textContent]);
      const a = typeof answer === 'function' ? answer() : answer;
      if (a instanceof Error) throw a;
      return a;
    }
    const btn = { disabled: false, textContent: 'Back up' };
    function probe() { return { asked, said, saved, revoked, btn }; }
    function answerWith(a) { answer = a; }`;
  const F = () => loadFns('public/admin.html', ['backupDatabase', 'saveDownload', 'exportWorkspace'], { extra: ENV, expose: ['probe', 'answerWith'] });
  const file = (name, size = 2048) => ({ ok: true, status: 200, headers: { get: h => (h === 'Content-Disposition' && name ? `attachment; filename="${name}"` : null) }, blob: async () => ({ size }) });
  const refusal = (status, body) => ({ ok: false, status, headers: { get: () => null }, json: async () => { if (body === undefined) throw new Error('not json'); return body; } });

  test('asks the one address with a plain GET, the button locked and saying so meanwhile', async () => {
    const f = F(); f.answerWith(file('upgrads-crm-backup-2026-11-26-1430.tar.gz'));
    await f.backupDatabase(f.probe().btn);
    assert.deepEqual(f.probe().asked, [['/api/admin/backup', null, true, 'Backing up…']]);
    assert.deepEqual([f.probe().btn.disabled, f.probe().btn.textContent], [false, 'Back up']);
  });
  test('saves the file under the server\'s name, says which, and lets the blob go', async () => {
    const f = F(); f.answerWith(file('upgrads-crm-backup-2026-11-26-1430.tar.gz', 777));
    await f.backupDatabase(f.probe().btn);
    const p = f.probe();
    assert.deepEqual(p.saved, [['in', 'upgrads-crm-backup-2026-11-26-1430.tar.gz'], ['click', 'upgrads-crm-backup-2026-11-26-1430.tar.gz', 'blob:777'], ['out', 'upgrads-crm-backup-2026-11-26-1430.tar.gz']]);
    assert.deepEqual(p.said, [['The backup was downloaded: upgrads-crm-backup-2026-11-26-1430.tar.gz', 'success']]);
    assert.deepEqual(p.revoked, ['blob:777']);
  });
  test('an answer without a file name is still saved, under a name of its own', async () => {
    const f = F(); f.answerWith(file(null));
    await f.backupDatabase(f.probe().btn);
    assert.equal(f.probe().saved[1][1], 'upgrads-crm-backup.tar.gz');
  });
  for (const [what, answer, text] of [
    ['"busy": the server\'s own words', refusal(409, { error: 'A backup is already being made. Try again in a moment.', code: 'busy' }), 'A backup is already being made. Try again in a moment.'],
    ['a failure on the server', refusal(500, { error: 'Internal server error' }), 'Internal server error'],
    ['an answer that is no JSON', refusal(502), 'The backup could not be made.'],
    ['no answer at all', new Error('Failed to fetch'), 'Failed to fetch'],
  ]) {
    test(`${what}: nothing is saved, it is said as an error, and the button works again`, async () => {
      const f = F(); f.answerWith(answer);
      await f.backupDatabase(f.probe().btn);
      const p = f.probe();
      assert.deepEqual(p.saved, []);
      assert.deepEqual(p.said, [[text, 'error']]);
      assert.deepEqual([p.btn.disabled, p.btn.textContent], [false, 'Back up']);
    });
  }
  test('a refusal page is never saved as if it were the backup', () => {
    const fn = sliceFn(inline, 'backupDatabase', 'admin.html');
    assert.ok(fn.indexOf('if (!res.ok) throw') < fn.indexOf('saveDownload('), 'the status is looked at before anything is saved');
    assert.doesNotMatch(fn, /innerHTML|window\.location|location\.href/);
  });
  test('the export still saves its file the same way, through the one helper', async () => {
    const f = F(); f.answerWith(file('upgrads-acme-7-2026-11-26.tar.gz', 5));
    const btn = { disabled: false, textContent: 'Export' };
    await f.exportWorkspace(7, btn);
    const p = f.probe();
    assert.equal(p.asked[0][0], '/api/admin/workspaces/7/export');
    assert.deepEqual(p.saved[1], ['click', 'upgrads-acme-7-2026-11-26.tar.gz', 'blob:5']);
    assert.deepEqual(p.said, [], 'an export says nothing when it worked, as before');
    assert.deepEqual([btn.disabled, btn.textContent], [false, 'Export']);
    f.answerWith(file(null));
    await f.exportWorkspace(9, btn);
    assert.equal(f.probe().saved.at(-2)[1], 'workspace-9.tar.gz');
    assert.equal(inline.split('URL.createObjectURL').length, 2, 'one place in the console turns an answer into a saved file');
  });
});
