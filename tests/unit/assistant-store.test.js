// UNIT tests for utils/assistant-store.js (ASSISTANT_CHANGES Part 3, 2026-11-27): where the admin console's
// assistant keeps a conversation — one JSON file each, on this server's disk, not in the database.
//
// The real file module on a folder of its own in the system's temporary place, made for this run and taken away
// after it. Nothing of the app's own data/ folder is touched.
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { read: source } = require('../helpers/client-fn');
const store = require('../../utils/assistant-store');

const saved = process.env.ASSISTANT_DIR;
let root, dir;
before(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'assistant-store-')); });
after(() => { fs.rmSync(root, { recursive: true, force: true }); if (saved === undefined) delete process.env.ASSISTANT_DIR; else process.env.ASSISTANT_DIR = saved; });
beforeEach(() => { dir = fs.mkdtempSync(path.join(root, 'run-')); process.env.ASSISTANT_DIR = path.join(dir, 'assistant'); });

const MESSAGES = () => [{ role: 'user', content: 'Which workspaces are there? Müller & Söhne — “quoted” 🙂' },
  { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text: 'Two.' }], model: 'claude-opus-5-5' }];
const names = () => (fs.existsSync(store.dir()) ? fs.readdirSync(store.dir()).sort() : []);

describe('the folder', () => {
  test('data/assistant in the app\'s folder, or what ASSISTANT_DIR names', () => {
    assert.equal(store.dir(), path.join(dir, 'assistant'));
    assert.equal(store.fileOf(12), path.join(dir, 'assistant', 'chat-12.json'));
    for (const none of ['', '   ']) { process.env.ASSISTANT_DIR = none; assert.equal(store.dir(), path.resolve(__dirname, '..', '..', 'data', 'assistant'), JSON.stringify(none)); }
    delete process.env.ASSISTANT_DIR;
    assert.equal(store.dir(), path.resolve(__dirname, '..', '..', 'data', 'assistant'));
    process.env.ASSISTANT_DIR = 'somewhere/else';
    assert.equal(store.dir(), path.resolve('somewhere/else'), 'a folder named from where the server runs');
  });
  test('it is never committed, and a file in it does not restart the server under "npm run dev"', () => {
    assert.match(source('.gitignore'), /^data\/$/m);
    assert.deepEqual(JSON.parse(source('package.json')).nodemonConfig, { ignore: ['data/*'] });
    const env = source('.env.example');
    assert.match(env, /^# ASSISTANT_DIR=$/m);
  });
});

describe('a conversation is written and read', () => {
  test('written: one file by the conversation\'s number — what it is, when, and every entry as it was handed in', async () => {
    const at = Date.now();
    await store.write(12, MESSAGES());
    assert.deepEqual(names(), ['chat-12.json']);
    const file = JSON.parse(fs.readFileSync(store.fileOf(12), 'utf8'));
    assert.deepEqual([Object.keys(file), file.version, file.chat_id, file.messages], [['version', 'chat_id', 'saved_at', 'messages'], 1, 12, MESSAGES()]);
    assert.equal(store.VERSION, 1);
    assert.ok(Date.parse(file.saved_at) >= at - 5 && Date.parse(file.saved_at) <= Date.now() + 5 && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(file.saved_at), file.saved_at);
    assert.match(fs.readFileSync(store.fileOf(12), 'utf8'), /^\{\n  "version": 1,\n  "chat_id": 12,/, 'laid out to be read by a person');
  });
  test('read: the entries, exactly', async () => {
    await store.write(12, MESSAGES());
    assert.deepEqual(await store.read(12), MESSAGES());
    await store.write(12, []);
    assert.deepEqual(await store.read(12), [], 'an empty conversation is a conversation');
  });
  test('no file: nothing (null) — not an empty conversation', async () => {
    assert.equal(await store.read(12), null);
    await store.write(12, MESSAGES());
    assert.equal(await store.read(13), null, 'each conversation has its own file');
    assert.deepEqual(names(), ['chat-12.json']);
  });
  test('written again: the whole file is replaced, and nothing is left beside it', async () => {
    await store.write(12, MESSAGES());
    const longer = [...MESSAGES(), { role: 'user', content: 'And?' }];
    await store.write(12, longer);
    assert.deepEqual([await store.read(12), names()], [longer, ['chat-12.json']]);
    await Promise.all([1, 2, 3, 4, 5, 6].map(n => store.write(20 + n, [{ role: 'user', content: `c${n}` }])));
    assert.deepEqual(names(), ['chat-12.json', 'chat-21.json', 'chat-22.json', 'chat-23.json', 'chat-24.json', 'chat-25.json', 'chat-26.json']);
    assert.deepEqual(await store.read(24), [{ role: 'user', content: 'c4' }]);
  });
  test('the folder is made when it is first needed — for this user only, and so is the file', async () => {
    assert.equal(fs.existsSync(store.dir()), false);
    await store.write(1, []);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(store.dir()).mode & 0o777, 0o700);
      assert.equal(fs.statSync(store.fileOf(1)).mode & 0o777, 0o600);
    }
  });
});

describe('what is refused', () => {
  test('only a conversation\'s number ever names a file: anything else is read as nothing and is not written', async () => {
    for (const odd of ['12', '../x', '12/../../x', 0, -1, 1.5, NaN, Infinity, 2147483647, null, undefined, {}, [12], true]) {
      assert.equal(await store.read(odd), null, String(odd));
      await assert.rejects(store.write(odd, []), store.StoreError, String(odd));
    }
    for (const none of [null, undefined, 'text', {}, 5]) await assert.rejects(store.write(12, none), store.StoreError, String(none));
    assert.deepEqual(names(), []);
    assert.equal(fs.readdirSync(dir).length <= 1, true, 'nothing was written anywhere else');
  });
  test('a file that holds something else is an error — never an empty conversation the next order would write over', async () => {
    fs.mkdirSync(store.dir(), { recursive: true });
    for (const content of ['', 'not json', '{"version":1', '[]', 'null', '5', '{}', '{"messages":"text"}', '{"messages":{}}', '{"messages":null}']) {
      fs.writeFileSync(store.fileOf(12), content);
      await assert.rejects(store.read(12), e => e instanceof store.StoreError && e.name === 'StoreError' && /conversation 12 is not a conversation/.test(e.message), JSON.stringify(content));
    }
    fs.writeFileSync(store.fileOf(12), '{"messages":[]}');
    assert.deepEqual(await store.read(12), [], 'a file with a list of entries is one, whatever else it holds');
  });
  test('a file that cannot be read (not "there is none") is an error too, and says why without its path', async () => {
    fs.mkdirSync(path.join(store.dir(), 'chat-12.json'), { recursive: true });   // a folder where the file should be
    await assert.rejects(store.read(12), e => e instanceof store.StoreError && e.message === 'the file of conversation 12 could not be read (EISDIR)');
  });
  test('a folder that cannot be written: an error, the conversation that was there stays, and nothing half is left', async () => {
    await store.write(12, MESSAGES());
    fs.mkdirSync(path.join(store.dir(), 'chat-13.json'));   // a folder where the file should go: the last step fails
    await assert.rejects(store.write(13, MESSAGES()), e => e instanceof store.StoreError && /^the file of conversation 13 could not be written \(\w+\)$/.test(e.message));
    assert.deepEqual(names(), ['chat-12.json', 'chat-13.json'], 'the file written beside it is taken away again');
    assert.deepEqual(await store.read(12), MESSAGES());
    process.env.ASSISTANT_DIR = path.join(store.fileOf(12), 'under-a-file');
    await assert.rejects(store.write(14, []), store.StoreError, 'a folder that cannot be made');
  });
});

describe('how it is built', () => {
  const code = source('utils/assistant-store.js').replace(/\/\*[\s\S]*?\*\//, '');
  test('files only: no database, no log, nothing sent anywhere', () => {
    assert.deepEqual([...code.matchAll(/require\('([^']+)'\)/g)].map(m => m[1]), ['fs/promises', 'path']);
    assert.doesNotMatch(code, /console\.|\.query\(|fetch\(|http/);
    assert.deepEqual(Object.keys(store).sort(), ['StoreError', 'VERSION', 'dir', 'fileOf', 'read', 'write']);
  });
  test('written beside itself and then put in its place: a server that stops in the middle leaves the conversation as it was', () => {
    assert.match(code, /await fs\.writeFile\(beside, JSON\.stringify\(\{ version: VERSION, chat_id: id, saved_at: new Date\(\)\.toISOString\(\), messages \}, null, 2\), \{ mode: 0o600 \}\);\s+await fs\.rename\(beside, file\);/);
    assert.match(code, /const file = fileOf\(id\), beside = `\$\{file\}\.\$\{process\.pid\}\.\$\{Date\.now\(\)\}\.\$\{\+\+writes\}\.tmp`;/);
    assert.doesNotMatch(code, /appendFile|createWriteStream|writeFile\(file/);
  });
});
