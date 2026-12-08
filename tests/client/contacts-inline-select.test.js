// CLIENT: a choice made in a Contacts-list cell's drop-down (Assignee, a dropdown field) is saved — in Chrome too.
//
// WHY. In Chrome nothing was saved: the cell showed the old value again and no request left the page. Chrome is
// the only browser that sends "blur" to a focused element WHILE it is being taken out of the page. The drop-down
// had two handlers that both put the cell's text back: "change" (then save) and "blur". In Chrome the first one's
// rewrite of the cell triggered the second one in the middle of it; Chrome then refuses the first rewrite with
// "NotFoundError … Perhaps it was moved in a 'blur' event handler?" — thrown inside the change handler, one
// statement BEFORE the save. Firefox and Safari send no such blur, so there it worked.
//
// No browser is started here (and none may be on this machine). The page below is a stand-in that takes a
// focused element out the way Chrome does, or the way the others do; the real startInlineEdit and
// commitInlineEdit run against it. The first group shows the stand-in really refuses what Chrome refuses.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { sliceConst, loadFns } = require('../helpers/client-fn');

const dict = new Function(sliceConst('public/js/core.js', 'TRANSLATIONS').replace(/^[^{]*/, 'return '))();

// engine 'chrome': removing the focused element sends it "blur" first, synchronously; when the container held
// exactly that one child, the child is REPLACED, and a child that a blur handler took away meanwhile is an error.
// engine 'other' (Firefox, Safari): focus just goes, nobody is told.
function page(engine) {
  const doc = { active: null, removalBlurs: 0 };
  class El {
    constructor(tag) {
      this.tag = tag; this.parent = null; this.kids = []; this.html = ''; this.value = ''; this.className = ''; this.writes = 0;
      if (tag === 'input') this.select = () => {};   // a <select> has no select()
    }
    holds(el) { for (let p = el.parent; p; p = p.parent) if (p === this) return true; return false; }
    contains(el) { return el === this || this.holds(el); }
    querySelector() { return this.kids.find(k => k.tag === 'input' || k.tag === 'select') || null; }
    appendChild(el) { el.parent = this; this.kids.push(el); return el; }
    focus() { doc.active = this; }
    blur() { if (doc.active !== this) return; doc.active = null; if (this.onblur) this.onblur({ type: 'blur', target: this }); }
    get innerHTML() { return this.html; }
    set innerHTML(s) {
      this.writes++;
      if (this.tag === 'select') {   // its options: the chosen one, else the first, is the value
        this.html = String(s);
        const opts = [...this.html.matchAll(/<option value="([^"]*)"( selected)?>/g)];
        this.value = (opts.find(o => o[2]) || opts[0] || [null, ''])[1];
        return;
      }
      const gone = doc.active && this.holds(doc.active) ? doc.active : null;
      if (gone) {
        const only = this.kids.length === 1 && !this.html ? this.kids[0] : null;
        doc.active = null;
        if (engine === 'chrome') {
          doc.removalBlurs++;
          if (gone.onblur) gone.onblur({ type: 'blur', target: gone });
          if (only && only.parent !== this) {
            const err = new Error("Failed to set the 'innerHTML' property on 'Element': The node to be removed is no longer a child of this node. Perhaps it was moved in a 'blur' event handler?");
            err.name = 'NotFoundError';
            throw err;
          }
        }
      }
      for (const k of this.kids) k.parent = null;
      this.kids = []; this.html = String(s);
    }
  }
  const document = { createElement: tag => new El(tag), getElementById: () => ({ classList: { contains: () => false } }) };
  return { doc, El, document };
}

const NAME = 'Jonas Becker';

function table(engine, answer = { success: true }) {
  const extra = `
    const api = { put: async (u, p) => { __log.sent.push({ url: u, body: JSON.parse(JSON.stringify(p)) }); return __answer; } };
    const ui = { toast: m => __log.toasts.push(m) };
    function t(k) { return __dict.de[k] ?? k; }
    function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
    function filterContacts() { __log.rendered++; }
    function renderDealsBoard() {}`;
  const F = loadFns('public/js/contacts.js', ['startInlineEdit', 'commitInlineEdit'], {
    state: { contacts: null, members: null, fields: null, document: null, __log: null, __answer: null, __dict: null }, extra });
  const p = page(engine);
  const contacts = [{ id: 10, name: 'Erika Muster', email: 'erika@muster.de', phone: '+49 1', company: 'Muster GmbH', assigned_to: 3, assigned_to_name: NAME, custom_data: { quelle: 'Web' } }];
  const members = [{ id: 3, name: NAME }, { id: 7, name: 'Lena Vogt' }];
  const fields = [{ field_key: 'quelle', type: 'dropdown', options: ['Web', 'Messe', 'Empfehlung'] }];
  const log = { sent: [], toasts: [], rendered: 0 };
  F.__set('contacts', contacts); F.__set('members', members); F.__set('fields', fields); F.__set('document', p.document);
  F.__set('__log', log); F.__set('__answer', answer); F.__set('__dict', dict);
  const cell = text => { const td = new p.El('td'); td.html = text; return td; };
  return { F, contacts, log, cell, ...p };
}

describe('the stand-in takes a focused element out the way the browser does', () => {
  // the two handlers as they were: both put the cell's text back
  const asItWas = (p) => {
    const td = new p.El('td'); td.html = NAME;
    const el = p.document.createElement('select');
    const said = [];
    el.onchange = () => { td.innerHTML = NAME; said.push('saved'); };
    el.onblur = () => { if (td.contains(el)) td.innerHTML = NAME; };
    td.innerHTML = ''; td.appendChild(el); el.focus();
    return { el, said };
  };
  test('Chrome: the blur arrives in the middle of the rewrite, the rewrite is refused, what came after it never ran', () => {
    const p = page('chrome');
    const { el, said } = asItWas(p);
    assert.throws(() => el.onchange(), { name: 'NotFoundError', message: /Perhaps it was moved in a 'blur' event handler\?/ });
    assert.deepEqual(said, [], 'the statement after the rewrite was never reached');
    assert.equal(p.doc.removalBlurs, 1);
  });
  test('Firefox / Safari: no blur on removal, so the same handlers ran through', () => {
    const p = page('other');
    const { el, said } = asItWas(p);
    el.onchange();
    assert.deepEqual(said, ['saved']);
    assert.equal(p.doc.removalBlurs, 0);
  });
  test('Chrome: several children are cleared without the check; a handler that leaves the cell alone is no error', () => {
    const p = page('chrome');
    const td = new p.El('td'); const a = p.document.createElement('select'), b = p.document.createElement('input');
    td.appendChild(a); td.appendChild(b); a.focus(); a.onblur = () => { td.innerHTML = 'x'; };
    td.innerHTML = 'y';
    assert.equal(td.innerHTML, 'y');
    const one = new p.El('td'); const c = p.document.createElement('select'); let told = 0;
    one.appendChild(c); c.focus(); c.onblur = () => { told++; };
    one.innerHTML = 'z';
    assert.equal(told, 1, 'the blur was sent');
    assert.equal(one.innerHTML, 'z');
  });
});

for (const engine of ['chrome', 'other']) {
  const where = engine === 'chrome' ? 'Chrome' : 'Firefox / Safari';

  describe(`${where} — the Contacts list: the drop-down in a cell`, () => {
    test('Assignee: the cell becomes a drop-down with the team, the present assignee chosen, and it has the focus', () => {
      const { F, cell, doc } = table(engine);
      const td = cell(NAME);
      F.startInlineEdit(td, 10, 'assigned_to', 'assignee');
      const sel = td.querySelector();
      assert.equal(sel.tag, 'select');
      assert.equal(sel.className, 'inline-select');
      assert.equal(sel.html, `<option value="">${dict.de.opt_unassigned}</option><option value="3" selected>${NAME}</option><option value="7">Lena Vogt</option>`);
      assert.equal(sel.value, '3');
      assert.equal(doc.active, sel);
    });

    test('Assignee: another member is chosen → it is sent, the row holds it, the cell is text again', async () => {
      const { F, contacts, log, cell, doc } = table(engine);
      const td = cell(NAME);
      F.startInlineEdit(td, 10, 'assigned_to', 'assignee');
      const sel = td.querySelector();
      sel.value = '7';
      await sel.onchange({ type: 'change', target: sel });
      assert.equal(log.sent.length, 1, 'one request');
      assert.equal(log.sent[0].url, '/api/contacts/10');
      assert.deepEqual(log.sent[0].body, { name: 'Erika Muster', company: 'Muster GmbH', email: 'erika@muster.de', phone: '+49 1', assigned_to: 7, custom_data: { quelle: 'Web' } });
      assert.equal(contacts[0].assigned_to, 7);
      assert.equal(contacts[0].assigned_to_name, 'Lena Vogt');
      assert.equal(td.querySelector(), null, 'no drop-down left in the cell');
      assert.equal(td.innerHTML, NAME, 'the cell\'s own text is back until the table is drawn again');
      assert.equal(log.rendered, 1, 'the table is drawn again');
      assert.deepEqual(log.toasts, []);
      assert.equal(doc.active, null);
    });

    test('Assignee: "Unassigned" is chosen → nobody is sent', async () => {
      const { F, contacts, log, cell } = table(engine);
      const td = cell(NAME);
      F.startInlineEdit(td, 10, 'assigned_to', 'assignee');
      const sel = td.querySelector();
      sel.value = '';
      await sel.onchange({ type: 'change', target: sel });
      assert.equal(log.sent.length, 1);
      assert.equal(log.sent[0].body.assigned_to, null);
      assert.equal(contacts[0].assigned_to, null);
      assert.equal(contacts[0].assigned_to_name, null);
    });

    test('a dropdown field: the choice is sent as that field\'s value; the empty line clears it', async () => {
      const { F, contacts, log, cell } = table(engine);
      const td = cell('Web');
      F.startInlineEdit(td, 10, 'quelle', 'dropdown');
      const sel = td.querySelector();
      assert.equal(sel.html, '<option value="">—</option><option value="Web" selected>Web</option><option value="Messe">Messe</option><option value="Empfehlung">Empfehlung</option>');
      sel.value = 'Messe';
      await sel.onchange({ type: 'change', target: sel });
      assert.deepEqual(log.sent[0].body.custom_data, { quelle: 'Messe' });
      assert.equal(log.sent[0].body.assigned_to, 3, 'the assignee is not touched');
      assert.deepEqual(contacts[0].custom_data, { quelle: 'Messe' });

      const td2 = cell('Messe');
      F.startInlineEdit(td2, 10, 'quelle', 'dropdown');
      const sel2 = td2.querySelector();
      sel2.value = '';
      await sel2.onchange({ type: 'change', target: sel2 });
      assert.deepEqual(log.sent[1].body.custom_data, { quelle: null });
    });

    test('the server refuses: the row shows what is really saved, and the message says so', async () => {
      const { F, contacts, log, cell } = table(engine, { error: 'Serverfehler (500)' });
      const td = cell(NAME);
      F.startInlineEdit(td, 10, 'assigned_to', 'assignee');
      const sel = td.querySelector();
      sel.value = '7';
      await sel.onchange({ type: 'change', target: sel });
      assert.equal(log.sent.length, 1, 'it was sent');
      assert.equal(contacts[0].assigned_to, 3);
      assert.equal(contacts[0].assigned_to_name, NAME);
      assert.deepEqual(log.toasts, [dict.de.cf_err_save]);
    });

    test('the cell\'s text is put back exactly once per choice — never a second time from inside the first', async () => {
      const { F, cell, doc } = table(engine);
      const td = cell(NAME);
      F.startInlineEdit(td, 10, 'assigned_to', 'assignee');
      const before = td.writes;
      const sel = td.querySelector();
      sel.value = '7';
      await sel.onchange({ type: 'change', target: sel });
      assert.equal(td.writes - before, 1);
      assert.equal(doc.removalBlurs, engine === 'chrome' ? 1 : 0, 'Chrome did send its blur; it changed nothing');
    });

    test('Escape: the cell is text again, nothing is sent, no error', () => {
      const { F, log, cell } = table(engine);
      const td = cell(NAME);
      F.startInlineEdit(td, 10, 'assigned_to', 'assignee');
      const before = td.writes;
      const sel = td.querySelector();
      sel.value = '7';
      sel.onkeydown({ key: 'Escape' });
      assert.equal(td.querySelector(), null);
      assert.equal(td.innerHTML, NAME);
      assert.equal(td.writes - before, 1);
      assert.deepEqual(log.sent, []);
      sel.onkeydown({ key: 'ArrowDown' });   // any other key does nothing
      assert.equal(td.writes - before, 1);
    });

    test('a click elsewhere without a choice: the cell is text again, nothing is sent', () => {
      const { F, log, cell } = table(engine);
      const td = cell(NAME);
      F.startInlineEdit(td, 10, 'assigned_to', 'assignee');
      const sel = td.querySelector();
      sel.blur();
      assert.equal(td.querySelector(), null);
      assert.equal(td.innerHTML, NAME);
      assert.deepEqual(log.sent, []);
    });

    test('a late blur or a late Escape after the choice changes nothing and sends nothing more', async () => {
      const { F, log, cell } = table(engine);
      const td = cell(NAME);
      F.startInlineEdit(td, 10, 'assigned_to', 'assignee');
      const sel = td.querySelector();
      sel.value = '7';
      await sel.onchange({ type: 'change', target: sel });
      td.html = 'drawn again';   // what the table wrote meanwhile
      const before = td.writes;
      sel.onblur({ type: 'blur', target: sel });
      sel.onkeydown({ key: 'Escape' });
      assert.equal(td.writes, before);
      assert.equal(td.innerHTML, 'drawn again');
      assert.equal(log.sent.length, 1);
    });

    test('a second click on the cell while the drop-down is there makes no second one', () => {
      const { F, cell } = table(engine);
      const td = cell(NAME);
      F.startInlineEdit(td, 10, 'assigned_to', 'assignee');
      const sel = td.querySelector();
      F.startInlineEdit(td, 10, 'assigned_to', 'assignee');
      assert.equal(td.kids.length, 1);
      assert.equal(td.querySelector(), sel);
    });

    test('a contact that is no longer in the list: the cell is left alone', () => {
      const { F, cell } = table(engine);
      const td = cell(NAME);
      F.startInlineEdit(td, 99, 'assigned_to', 'assignee');
      assert.equal(td.querySelector(), null);
      assert.equal(td.innerHTML, NAME);
    });
  });

  describe(`${where} — the Contacts list: the text box in a cell (unchanged)`, () => {
    test('typed and left: sent once; Enter: sent once; unchanged: nothing sent', async () => {
      const { F, log, cell } = table(engine);
      const td = cell('Muster GmbH');
      F.startInlineEdit(td, 10, 'company', 'text');
      const inp = td.querySelector();
      assert.equal(inp.tag, 'input');
      assert.equal(inp.value, 'Muster GmbH');
      inp.value = 'Muster AG';
      inp.blur();
      await new Promise(r => setImmediate(r));
      assert.equal(log.sent.length, 1);
      assert.equal(log.sent[0].body.company, 'Muster AG');
      assert.equal(td.innerHTML, 'Muster GmbH');

      const td2 = cell('Muster AG');
      F.startInlineEdit(td2, 10, 'company', 'text');
      const inp2 = td2.querySelector();
      inp2.value = 'Muster SE';
      inp2.onkeydown({ key: 'Enter', preventDefault() {} });
      await new Promise(r => setImmediate(r));
      assert.equal(log.sent.length, 2);
      assert.equal(log.sent[1].body.company, 'Muster SE');

      const td3 = cell('Muster SE');
      F.startInlineEdit(td3, 10, 'company', 'text');
      td3.querySelector().blur();
      await new Promise(r => setImmediate(r));
      assert.equal(log.sent.length, 2, 'nothing was changed, nothing is sent');
    });

    test('Escape: the cell is text again and nothing is sent, although something was typed', async () => {
      const { F, log, cell } = table(engine);
      const td = cell('Muster GmbH');
      F.startInlineEdit(td, 10, 'company', 'text');
      const inp = td.querySelector();
      inp.value = 'Tippfehler';
      inp.onkeydown({ key: 'Escape' });
      await new Promise(r => setImmediate(r));
      assert.equal(td.querySelector(), null);
      assert.equal(td.innerHTML, 'Muster GmbH');
      assert.deepEqual(log.sent, []);
    });
  });
}
