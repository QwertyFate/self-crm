// CLIENT test: no function is declared twice across the scripts one page loads.
//
// The browser files are plain scripts sharing ONE scope, so a second `function name()` in a file loaded
// later silently replaces the first for every caller. That is how the Calendar came to say "undefined":
// integrations.js declared its own calTypeLabel (label of a Cal.com event type) after calendar.js had
// declared calTypeLabel (label of an entry's type), and the Calendar called the wrong one.
//
// Static reads of the page and its scripts, plus the Calendar's real function run. Not a browser.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { read, loadFns } = require('../helpers/client-fn');
const { ROOT } = require('../helpers/load-route');

const PAGES = fs.readdirSync(path.join(ROOT, 'public')).filter(f => f.endsWith('.html'));
const scriptsOf = page => [...read(`public/${page}`).matchAll(/<script[^>]*\ssrc="\/?(js\/[^"?]+)"/g)].map(m => m[1]);
const declaredIn = file => [...read(`public/${file}`).matchAll(/^(?:async )?function\*? ([A-Za-z0-9_$]+)\s*\(/gm)].map(m => m[1]);

describe('one page, one scope: every top-level function has one declaration', () => {
  test('the app page loads the Calendar before the integrations (the order that made the second declaration win)', () => {
    const files = scriptsOf('index.html');
    assert.ok(files.length > 20, 'the page\'s scripts are found');
    assert.ok(files.indexOf('js/calendar.js') > -1 && files.indexOf('js/calendar.js') < files.indexOf('js/integrations.js'));
  });
  for (const page of PAGES) {
    test(`${page}: no name declared twice`, () => {
      const where = new Map();
      for (const file of scriptsOf(page)) for (const name of declaredIn(file)) where.set(name, [...(where.get(name) || []), file]);
      const twice = [...where].filter(([, files]) => files.length > 1).map(([name, files]) => `${name}: ${files.join(', ')}`);
      assert.deepEqual(twice, []);
    });
  }
});

describe('the two labels have two names', () => {
  test('the Calendar\'s calTypeLabel is the only one and gives the entry type\'s own word', () => {
    assert.deepEqual(declaredIn('js/calendar.js').filter(n => n === 'calTypeLabel'), ['calTypeLabel']);
    assert.ok(!declaredIn('js/integrations.js').includes('calTypeLabel'));
    // the file's own list of types, so a type added later is checked too
    const types = /^const CAL_TYPES = \[[\s\S]*?^\];/m.exec(read('public/js/calendar.js'))[0];
    const F = loadFns('public/js/calendar.js', ['calTypeOf', 'calTypeLabel', 'calTitleOf'], { extra: `${types} const t = k => 'word:' + k; function ids() { return CAL_TYPES.map(x => x.id); }`, expose: ['ids'] });
    assert.ok(F.ids().length >= 6);
    for (const type of F.ids()) assert.match(F.calTypeLabel(type), /^word:(act_\w+|new_task)$/, type);
    assert.equal(F.calTypeLabel('call'), 'word:act_call');
    assert.equal(F.calTitleOf({ type: 'call', title: '' }), 'word:act_call', 'an entry without text is titled by its type');
  });
  test('the Cal.com settings\' label of an event type is calcomTypeLabel', () => {
    const F = loadFns('public/js/integrations.js', ['calcomTypeLabel'], { extra: 'const t = k => k; const tf = (k, v) => k + ":" + v.n;' });
    assert.equal(F.calcomTypeLabel({ id: 7, title: 'Erstgespräch', lengthInMinutes: 30 }), 'Erstgespräch (cal_minutes:30)');
    assert.equal(F.calcomTypeLabel({ id: 7, slug: 'intro', hidden: true }), 'intro [cal_hidden_tag]');
    assert.equal(F.calcomTypeLabel({ id: 7 }), '7');
  });
});
