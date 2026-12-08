// UNIT tests for utils/ids.js (BULK_EDIT_CHANGES Part 2, 2026-12-08): what a request may name as a row's id, and a
// list of them. The bulk actions of routes/contacts.js and routes/deals.js hand what they are sent through it
// before anything reaches a statement.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('../helpers/client-fn');
const { ROOT } = require('../helpers/load-route');
const ids = require(require('path').join(ROOT, 'utils', 'ids.js'));

describe('isId', () => {
  test('a whole number above 0, as a number or as its digits, up to nine digits', () => {
    for (const v of [1, 5, 42, 999999999, '1', '5', '42', '999999999']) assert.equal(ids.isId(v), true, JSON.stringify(v));
  });
  test('nothing else', () => {
    for (const v of [0, '0', -1, '-1', 1.5, '1.5', '05', ' 5', '5 ', '5\n', '0x10', '1e3', 1e21, 1000000000, '1000000000', '99999999999', NaN, Infinity, '', 'abc', '5abc', '5 OR 1=1', '5;', null, undefined, true, false, [5], ['5'], [], {}, { id: 5 }, () => 5])
      assert.equal(ids.isId(v), false, String(JSON.stringify(v)));
  });
  test('an object that pretends to be a number is not asked for its text', () => {
    let asked = 0;
    assert.equal(ids.isId({ toString() { asked++; return '5'; } }), false);
    assert.equal(asked, 0);
  });
});

describe('idList', () => {
  test('the ids as numbers, each once, in the order they were named', () => {
    assert.deepEqual(ids.idList([5]), [5]);
    assert.deepEqual(ids.idList([8, 5, 6]), [8, 5, 6]);
    assert.deepEqual(ids.idList(['8', 5, '6']), [8, 5, 6]);
    assert.deepEqual(ids.idList([5, '5', 6, 5, '6', 7]), [5, 6, 7]);
  });
  test('what is no list, or an empty one: null', () => {
    for (const v of [undefined, null, '', 'x', '5', 5, {}, { 0: 5, length: 1 }, [], new Set([5]), true]) assert.equal(ids.idList(v), null, String(JSON.stringify(v)));
  });
  test('a list is taken whole or not at all: one entry that is no id is enough', () => {
    for (const v of [[5, 'abc'], ['abc', 5], [5, 0], [5, -1], [5, 1.5], [5, null], [5, undefined], [[5]], [5, [6]], [5, {}], [5, true], ['5 OR 1=1'], [5, '06'], [5, 99999999999], [5, ''], [NaN]])
      assert.equal(ids.idList(v), null, JSON.stringify(v));
  });
  test('a long list is as good as a short one', () => {
    const many = Array.from({ length: 5000 }, (_, i) => i + 1);
    assert.deepEqual(ids.idList(many), many);
    assert.equal(ids.idList([...many, 'x']), null);
  });
  test('the list that was handed in is not changed', () => {
    const given = ['5', 5, 6];
    ids.idList(given);
    assert.deepEqual(given, ['5', 5, 6]);
  });
});

describe('how it is built', () => {
  const code = read('utils/ids.js').replace(/\/\*[\s\S]*?\*\//, '');
  test('pure: it opens nothing — no database, no file, no other module', () => {
    assert.equal(/require\(/.test(code), false);
    assert.deepEqual(Object.keys(ids).sort(), ['idList', 'isId']);
  });
  test('both bulk routes use it, and neither has a check of its own for a list of ids', () => {
    for (const file of ['routes/contacts.js', 'routes/deals.js']) {
      const route = read(file);
      assert.match(route, /const \{ isId, idList \} = require\('\.\.\/utils\/ids'\);/, file);
      assert.equal(/function idList/.test(route), false, file);
      const bulk = route.slice(route.indexOf("router.post('/bulk/assign'"));
      assert.match(bulk, /const ids = idList\(body\.(contactIds|dealIds)\);\s+if \(!ids\) return res\.status\(400\)/, file);
      assert.match(bulk, /if \(!nobody && !isId\(to\)\) \{/, file);
    }
  });
});
