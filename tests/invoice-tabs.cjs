// Node 22+ with jsdom@25 available to require(). Run node --test tests/invoice-tabs.cjs.
// Isolated DOMs, synthetic storage events and in-memory PDFs. No network or real payments.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM, VirtualConsole } = require('jsdom');
const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
const key = 'luna.review.v2';
const detail = 'show:invoices:F-1001', pay = 'newPay:F-1001', doc = 'document:invoices:F-1001';
const download = 'pdf:invoices:F-1001', openPDF = 'openPDF:invoices:F-1001';

function tab(t, initial) {
  const errors = [], pdfs = [];
  const log = new VirtualConsole().on('jsdomError', e => errors.push(e.message)).on('error', e => errors.push(String(e)));
  const { window: w } = new JSDOM(html, {
    url: 'https://demo.invalid/', runScripts: 'dangerously', virtualConsole: log, pretendToBeVisual: true,
    beforeParse(w) {
      w.structuredClone = structuredClone;
      w.scrollTo = w.HTMLElement.prototype.scrollIntoView = () => {};
      w.HTMLDialogElement.prototype.showModal = function () { this.open = true };
      w.HTMLDialogElement.prototype.close = function () { this.open = false };
      w.HTMLCanvasElement.prototype.getContext = () => null;
      w.HTMLAnchorElement.prototype.click = () => {};
      w.Blob = Blob;
      w.URL.createObjectURL = blob => { pdfs.push(blob); return 'blob:demo' };
      if (initial) w.localStorage.setItem(key, initial);
    }
  });
  t.after(() => { w.close(); assert.deepEqual(errors, []) });
  const $ = s => w.document.querySelector(s);
  function click(act) {
    const root = $('#confirm').open ? '#confirm' : $('#dialog').open ? '#dialog' : '#app';
    const el = $(root + ' [data-act="' + act + '"]');
    assert.ok(el, 'Missing ' + act);
    el.click();
  }
  function fill(name, value) {
    const field = $('#form').elements[name];
    field.value = value;
    field.dispatchEvent(new w.Event('input', { bubbles: true }));
  }
  const read = () => w.localStorage.getItem(key);
  function publish(value, notify = true) {
    const oldValue = read();
    w.localStorage.setItem(key, value);
    if (notify) w.dispatchEvent(new w.StorageEvent('storage', { key, oldValue, newValue: value, storageArea: w.localStorage }));
  }
  function submit() {
    $('#form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  }
  return { w, $, click, fill, read, publish, submit, pdfs };
}

function pair(t, lang) {
  const a = tab(t);
  if (lang === 'es') { a.click('settings'); a.click('lang'); a.click('close') }
  const b = tab(t, a.read());
  for (const x of [a, b]) {
    assert.equal(x.w.document.documentElement.lang, lang);
    x.click('go:invoices');
    x.click(detail);
  }
  function post(value, notify = true) {
    b.click(pay);
    b.fill('value', value);
    b.submit();
    b.click('yes');
    assert.equal(JSON.parse(b.read()).invoices[0].payments.at(-1).value, value * 100);
    a.publish(b.read(), notify);
  }
  return { a, b, post };
}

for (const lang of ['en', 'es']) {
  test(lang + ' · settle invoice with document open, back, Finances and reload', async t => {
    const { a, b, post } = pair(t, lang);
    a.click(doc);
    assert.equal(a.$('.sheet .kv.em:last-of-type strong').textContent, '$640.00');
    post(640);
    assert.equal(a.$('.sheet .kv.em:last-of-type strong').textContent, '$0.00');
    a.click(download);
    assert.match(await a.pdfs[0].text(), /\$0\.00/);
    a.click('back');
    assert.equal(a.$('.tinted .kv.em strong').textContent, '$0.00');
    assert.equal(a.$('[data-act="' + pay + '"]'), null);
    a.click('close');
    for (const x of [a, tab(t, a.read())]) {
      x.click('go:finances');
      assert.equal(x.$('.fin-amount b').textContent, '$280.00');
      assert.equal(x.read(), b.read());
    }
  });

  for (const [from, command] of [['detail', download], ['document', download], ['document', openPDF]]) {
    test(lang + ' · ' + from + ' ' + command + ' checks storage before a delayed notification', async t => {
      const { a, post } = pair(t, lang);
      if (from === 'document') a.click(doc);
      post(300, false);
      a.click(command);
      assert.equal(a.pdfs.length, 0, 'require a fresh click after balance changes');
      assert.match(a.$('#dialog').textContent, /\$340\.00/);
      a.click(command);
      assert.equal(a.pdfs.length, 1);
      const bytes = await a.pdfs[0].text();
      assert.match(bytes, /\$340\.00/);
      assert.doesNotMatch(bytes, /\$640\.00/);
    });
  }

  for (const when of ['editing', 'confirming', 'delayed confirmation']) {
    test(lang + ' · settlement while ' + when + ' keeps draft and prevents an extra payment', t => {
      const { a, b, post } = pair(t, lang);
      a.click(pay);
      a.fill('value', '300');
      a.fill('method', 'transfer');
      const date = a.$('[name=date]').value;
      if (when !== 'editing') { a.submit(); assert.ok(a.$('#confirm').open) }
      post(640, when !== 'delayed confirmation');
      if (when === 'delayed confirmation') a.click('yes');
      assert.ok(!a.$('#confirm').open);
      assert.equal(a.$('[name=value]').value, '300');
      assert.equal(a.$('[name=method]').value, 'transfer');
      assert.equal(a.$('[name=date]').value, date);
      const notice = a.$('#dialog [role=alert]');
      assert.match(notice.textContent, lang === 'es' ? /pagada/ : /paid/);
      assert.match(notice.textContent, /\$0\.00/);
      assert.doesNotMatch(a.$('#dialog').textContent, /\$640\.00/);
      a.submit(); // A keyboard or programmatic submit must be safe too.
      assert.ok(!a.$('#confirm').open);
      a.click('reviewInvoice');
      a.click('no');
      assert.equal(a.$('[name=value]').value, '300');
      a.click('reviewInvoice');
      a.click('yes');
      assert.equal(a.$('.tinted .kv.em strong').textContent, '$0.00');
      assert.equal(a.read(), b.read());
    });
  }

  test(lang + ' · pending partial payment requires fresh review and keeps the other payment', t => {
    const { a, b, post } = pair(t, lang);
    a.click(pay);
    a.fill('value', '300');
    a.fill('method', 'transfer');
    a.submit();
    post(200);
    assert.ok(!a.$('#confirm').open);
    assert.equal(a.read(), b.read());
    assert.equal(a.$('[name=value]').value, '300');
    assert.match(a.$('.fin-invoice').textContent, /\$440\.00/);
    assert.match(a.$('#preview').textContent, /\$140\.00/);
    assert.match(a.$('#dialog [role=alert]').textContent, lang === 'es' ? /revisa/i : /review/i);
    a.fill('value', '500');
    a.submit();
    assert.ok(!a.$('#confirm').open);
    a.fill('value', '300');
    a.submit();
    assert.match(a.$('#confirm').textContent, /\$140\.00/);
    a.click('yes');
    assert.equal(a.$('.tinted .kv.em strong').textContent, '$140.00');
    assert.deepEqual(JSON.parse(a.read()).invoices[0].payments.slice(-2).map(p => p.value), [20000, 30000]);
  });
}

for (const lang of ['en', 'es']) {
  test(lang + ' · even the original full amount must survive a delayed confirmation', t => {
    const { a, b, post } = pair(t, lang);
    a.click(pay);
    a.submit();
    post(300, false);
    a.click('yes');
    assert.equal(a.read(), b.read());
    assert.equal(Number(a.$('[name=value]').value), 640);
    assert.equal(Number(a.$('[name=value]').max), 340);
    assert.match(a.$('.fin-invoice').textContent, /\$340\.00/);
    a.submit();
    assert.ok(!a.$('#confirm').open);
  });

  test(lang + ' · fully settled notice replaces a previous validation error', t => {
    const { a, post } = pair(t, lang);
    a.click(pay);
    a.fill('value', '900');
    a.submit();
    assert.ok(a.$('#error').textContent);
    post(640);
    assert.equal(a.$('#error').textContent, '');
    assert.equal(a.$('#form [aria-invalid=true]'), null);
    assert.equal(a.$('[name=value]').value, '900');
    assert.ok(a.$('[name=value]').disabled);
  });

  test(lang + ' · storage loss cancels the pending confirmation without claiming settlement', t => {
    const { a } = pair(t, lang);
    a.click(pay);
    a.fill('value', '300');
    a.submit();
    a.w.localStorage.removeItem(key);
    a.w.dispatchEvent(new a.w.StorageEvent('storage', { key, newValue: null }));
    assert.ok(!a.$('#confirm').open);
    assert.match(a.$('#dialog [role=alert]').textContent, lang === 'es' ? /verificar/ : /verify/);
    assert.equal(a.$('[name=value]').value, '300');
    a.submit();
    assert.ok(!a.$('#confirm').open);
    assert.equal(a.read(), null);
  });

  test(lang + ' · a replacement invoice with the same ID cannot inherit a draft', t => {
    const { a } = pair(t, lang);
    a.click(pay);
    a.fill('value', '100');
    const data = JSON.parse(a.read());
    data.invoices[0].customer.name = 'Replacement';
    data.rev++;
    const latest = JSON.stringify(data);
    a.publish(latest);
    assert.ok(a.$('[name=value]').disabled);
    a.submit();
    assert.ok(!a.$('#confirm').open);
    assert.equal(a.read(), latest);
  });

  test(lang + ' · returning to the tab refreshes the open invoice without an event', t => {
    const { a, post } = pair(t, lang);
    post(300, false);
    a.w.document.dispatchEvent(new a.w.Event('visibilitychange'));
    assert.equal(a.$('.tinted .kv.em strong').textContent, '$340.00');
  });
}
