// Node 22+ and jsdom 25. Simulates user actions and storage events with synthetic records.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM, VirtualConsole} = require('jsdom');
const html = require('node:fs').readFileSync(require.resolve('../index.html'), 'utf8');
const key = 'luna.review.v2';

function session(t, lang='en', initial) {
  const errors = [], pdfs = [];
  const log = new VirtualConsole().on('jsdomError', e=>errors.push(e.message)).on('error', e=>errors.push(String(e)));
  const {window:w} = new JSDOM(html, {
    url:'https://luna.invalid/', runScripts:'dangerously', virtualConsole:log, pretendToBeVisual:true,
    beforeParse(w) {
      w.structuredClone=structuredClone;
      w.scrollTo=w.HTMLElement.prototype.scrollIntoView=()=>{};
      w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
      w.HTMLDialogElement.prototype.close=function(){this.open=false};
      w.HTMLCanvasElement.prototype.getContext=()=>null;
      w.HTMLAnchorElement.prototype.click=()=>{};
      w.Blob=Blob;
      w.URL.createObjectURL=b=>{pdfs.push(b);return 'blob:demo'};
      if(initial)w.localStorage.setItem(key,JSON.stringify(initial));
    }
  });
  t.after(()=>{w.close();assert.deepEqual(errors,[])});
  const $=s=>w.document.querySelector(s);
  const state=()=>JSON.parse(w.localStorage.getItem(key));
  function click(a) {
    const root=$('#confirm').open?'#confirm':$('#dialog').open?'#dialog':'#app';
    const button=$(root+' [data-act="'+a+'"]');
    assert.ok(button&&!button.disabled, a+' in '+root);
    button.click();
  }
  const field=(k,i=0)=>w.document.querySelectorAll('#form [name="'+k+'"]')[i];
  function fill(k,value,i) {
    const input=field(k,i);
    assert.ok(input&&!input.disabled,k);
    input.value=value;
    input.dispatchEvent(new w.Event('input',{bubbles:true}));
  }
  const submit=()=>$('#form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  function publish(data,notify=true) {
    const value=JSON.stringify(data);
    w.localStorage.setItem(key,value);
    if(notify)w.dispatchEvent(new w.StorageEvent('storage',{key,newValue:value}));
  }
  const next=()=>$('#form [data-qnext]').click();
  if(lang!==state().lang){click('settings');click('lang');click('close')}
  return {w,$,state,click,field,fill,submit,publish,pdfs,next};
}

for(const lang of ['en','es']){
  test(lang+' · overdue payments appear once per filter, settle once, and survive reload',t=>{
    const {w,$,state,click,fill,submit}=session(t,lang);
    click('go:invoices');
    const original=state();
    assert.equal($('.fin-amount b').textContent,'$920.00');
    click('newPay:F-1002');
    fill('value','280.01');submit();
    assert.ok(!$('#confirm').open&&$('#error').textContent);
    fill('value','100');fill('date','1999-01-01');submit();
    assert.match($('#error').textContent,/date|fecha/i);
    fill('date',$('[name=date]').max);submit();click('no');
    assert.deepEqual(state(),original);
    submit();click('yes');
    assert.equal($('.tinted .em strong').textContent,'$180.00');
    assert.ok($('.invoice-status.partial')||$('#dialog .invoice-status .partial'));
    assert.ok($('#dialog .invoice-status .overdue'));
    click('close');
    const count=()=>w.document.querySelectorAll('#results [data-act="show:invoices:F-1002"]').length;
    for(const filter of ['open','overdue','partial','paid']){
      click('filter:'+filter);
      assert.equal(count(),filter==='paid'?0:1);
      assert.equal($('.fin-amount b').textContent,'$820.00');
    }
    click('filter:overdue');
    assert.match($('.ledger-results').textContent,/\$180\.00/);
    const b=session(t,lang,state());
    b.click('go:invoices');b.click('filter:partial');b.click('newPay:F-1002');
    assert.equal(b.field('value').value,'180.00');
    b.submit();b.click('yes');b.click('close');
    for(const filter of ['open','overdue','partial','paid']){
      b.click('filter:'+filter);
      assert.equal(!!b.$('#results [data-act="show:invoices:F-1002"]'),filter==='paid');
    }
    assert.deepEqual(b.state().invoices[1].payments.map(p=>p.value),[10000,18000]);
    b.click('go:finances');
    assert.equal(b.$('.fin-amount b').textContent,'$640.00');
    const c=session(t,lang,b.state());
    c.click('go:invoices');c.click('filter:paid');c.click('show:invoices:F-1002');
    assert.equal(c.$('.tinted .em strong').textContent,'$0.00');
    assert.equal(c.$('#dialog .overdue'),null);
  });

  test(lang+' · due today is current, overdue tomorrow, settled never late',t=>{
    const a=session(t,lang);
    const data=a.state();
    data.invoices[0].due=data.jobs[4].date;
    data.invoices[2].due=data.invoices[2].date;
    data.rev++;
    a.publish(data);
    a.click('go:invoices');a.click('filter:overdue');
    assert.ok(!a.$('#results [data-act="show:invoices:F-1001"]'));
    assert.ok(!a.$('#results [data-act="show:invoices:F-1003"]'));
    a.click('filter:partial');a.click('show:invoices:F-1001');
    const tomorrow=new Date(data.invoices[0].due+'T12:00:00');
    tomorrow.setDate(tomorrow.getDate()+1);
    const Original=a.w.Date;
    a.w.Date=class extends Original{constructor(...args){super(...(args.length?args:[tomorrow.getTime()]))}};
    a.w.document.dispatchEvent(new a.w.Event('visibilitychange'));
    assert.ok(a.$('#dialog .overdue')&&a.$('#dialog .partial'));
  });

  test(lang+' · contact edit preserves issued copy until previewed and saved revision',async t=>{
    const a=session(t,lang),old=a.state().estimates[2];
    a.click('go:clients');a.click('show:clients:C-1005');a.click('newClient:C-1005');
    const fields={name:'Sample Green',address:'200 Example Way',phone:'5550108888',email:'sample-new@example.com'};
    for(const [k,v] of Object.entries(fields))a.fill(k,v);
    a.submit();a.click('close');
    a.click('go:estimates');a.click('show:estimates:E-1003');
    assert.deepEqual(a.state().estimates[2],old);
    assert.match(a.$('.issued').textContent,/Ana Torres/);
    a.click('editEst:E-1003');
    assert.ok(!a.$('[data-recipient]').hidden);
    assert.equal(a.field('findClient').value,fields.name);
    a.next();a.next();
    for(const v of Object.values(fields))assert.ok(a.$('.qe-check .issued').textContent.includes(v));
    assert.deepEqual(a.state().estimates[2],old);
    a.submit();
    assert.equal(a.state().estimates[2].client,old.client);
    a.click('document:estimates:E-1003');a.click('pdf:estimates:E-1003');
    const pdf=await a.pdfs[0].text();
    for(const [k,v] of Object.entries(fields)){
      assert.equal(a.state().estimates[2].customer[k],v);
      assert.ok(a.$('.sheet').textContent.includes(v));
      assert.ok(pdf.includes(v));
    }
    assert.doesNotMatch(pdf,/Ana Torres|603 Mossfield|overhead|gastos generales|margin|margen/i);
  });

  test(lang+' · the estimate editor can reuse an existing contact inside a new-contact draft',t=>{
    const a=session(t,lang);
    a.click('go:estimates');a.click('newEst');a.click('inline');
    a.fill('inlineName','Draft');a.fill('inlinePhone','3525550100');
    a.fill('title','New garden');a.fill('item','Service');a.fill('price','123.45');
    a.next();assert.ok(a.$('#error [data-act="useCustomer:C-1001"]'));
    a.click('useCustomer:C-1001');assert.equal(a.field('client').value,'C-1001');
    a.click('inline');assert.equal(a.field('inlineName').value,'Draft');
    a.click('inline:existing');a.next();a.fill('cost','90');a.next();
    assert.equal(a.state().clients.length,9);
    a.submit();
    assert.equal(a.state().clients.length,9);
    assert.equal(a.state().estimates.at(-1).client,'C-1001');
    assert.equal(a.state().estimates.at(-1).lines[0].price,12345);
  });

  test(lang+' · stale estimate exports in detail, document and Open PDF require fresh review',async t=>{
    for(const cmd of ['detail','download','openPDF']){
      const a=session(t,lang);
      a.click('go:estimates');a.click('show:estimates:E-1003');
      if(cmd!=='detail')a.click('document:estimates:E-1003');
      const data=a.state();data.rev++;data.estimates[2].lines[0].price=9985;
      a.publish(data,false);
      const act=(cmd==='openPDF'?'openPDF':'pdf')+':estimates:E-1003';
      a.click(act);assert.equal(a.pdfs.length,0);
      assert.match(a.$('#dialog').textContent,/\$1,973\.50/);
      a.click(act);assert.equal(a.pdfs.length,1);
      assert.match(await a.pdfs[0].text(),/\$1,973\.50/);
    }
  });

  test(lang+' · missing or inconsistent legacy invoice lines reconcile to billed total',async t=>{
    for(const missing of [true,false]){
      const a=session(t,lang),d=a.state(),invoice=d.invoices[0];
      delete invoice.issuedTitle;delete invoice.serviceDate;
      if(missing)delete invoice.issuedItems;
      else invoice.issuedItems=[{name:'Incorrect sample',price:1,qty:100}];
      d.rev++;a.publish(d);
      a.click('go:invoices');a.click('show:invoices:F-1001');a.click('document:invoices:F-1001');
      assert.match(a.$('.sheet').textContent,/\$2,140\.00/);
      assert.doesNotMatch(a.$('.sheet').textContent,/Incorrect sample/);
      a.click('pdf:invoices:F-1001');
      assert.doesNotMatch(await a.pdfs[0].text(),/Incorrect sample/);
    }
  });

  test(lang+' · sample reset locks even a visually identical payment record',t=>{
    const a=session(t,lang),b=session(t,lang,a.state());
    a.click('go:invoices');a.click('newPay:F-1002');a.fill('value','45');a.submit();
    b.click('settings');b.click('reset');b.click('yes');
    a.publish(b.state());
    assert.ok(!a.$('#confirm').open&&a.field('value').disabled);
    assert.equal(a.field('value').value,'45');
    a.submit();assert.deepEqual(a.state(),b.state());
  });

  test(lang+' · unrelated save preserves expenses, but concurrent correction cannot be overwritten',t=>{
    const a=session(t,lang);
    a.click('go:jobs');a.click('finish:J-1005');a.fill('labor','45.60');a.click('costZero');a.submit();
    assert.ok(a.$('#confirm').open);
    const d=a.state();d.rev++;d.clients[3].name='Sample other';
    a.publish(d);
    assert.ok(!a.$('#confirm').open);
    assert.equal(a.field('labor').value,'45.60');
    a.submit();a.click('yes');
    assert.equal(a.state().jobs[4].actual.labor,4560);
    assert.equal(a.state().clients[3].name,'Sample other');
    a.click('finish:J-1005');a.fill('labor','100');
    const other=a.state();other.rev++;other.jobs[4].actual.labor=5100;
    a.publish(other,false);a.submit();
    assert.ok(a.$('#form[data-conflict]')&&!a.$('#confirm').open);
    assert.equal(a.field('labor').value,'100');
    assert.deepEqual(a.state(),other);
  });
}
for(const lang of ['en','es']){
  test(lang+' · changing language elsewhere keeps the editor’s bilingual source data',t=>{
    const a=session(t,lang),original=a.state();
    a.click('go:estimates');a.click('show:estimates:E-1003');a.click('editEst:E-1003');
    a.fill('price','45.01');a.next();a.next();
    const other=a.state();other.rev++;other.lang=lang==='en'?'es':'en';
    a.publish(other);
    assert.equal(a.w.document.documentElement.lang,lang);
    assert.equal(a.$('#form').dataset.qstage,'2');
    a.next();a.submit();
    assert.equal(a.state().lang,other.lang);
    const revised=a.state().estimates[2];
    assert.deepEqual(revised.title,original.estimates[2].title);
    assert.deepEqual(revised.lines.map(x=>x.name),original.estimates[2].lines.map(x=>x.name));
    assert.equal(revised.lines[0].price,4501);
    assert.equal(a.w.document.documentElement.lang,other.lang);
  });

  test(lang+' · back from a blocked edit shows the current record',t=>{
    const a=session(t,lang);
    a.click('go:estimates');a.click('show:estimates:E-1003');a.click('editEst:E-1003');
    a.fill('price','45.01');
    const other=a.state();other.rev++;other.estimates[2].lines[0].price=7550;
    a.publish(other);
    a.click('back');a.click('no');
    assert.equal(a.field('price').value,'45.01');
    a.click('back');a.click('yes');
    assert.match(a.$('#dialog').textContent,/\$1,730\.00/);
    assert.deepEqual(a.state(),other);
  });

  test(lang+' · presets resolve validation and update balance without recording payment',t=>{
    const a=session(t,lang),before=a.state();
    a.click('go:invoices');a.click('newPay:F-1002');a.fill('value','300');a.submit();
    assert.ok(a.$('#fieldIssue')&&a.field('value').getAttribute('aria-invalid'));
    a.click('finAmount:half');
    assert.ok(!a.$('#fieldIssue')&&!a.field('value').getAttribute('aria-invalid'));
    assert.equal(a.field('value').value,'140.00');
    assert.match(a.$('#preview').textContent,/\$140\.00/);
    assert.deepEqual(a.state(),before);
  });

  test(lang+' · calculator retains draft, keeps private costs and reconciles to the cent',t=>{
    const a=session(t,lang),initial=a.state();
    a.click('go:finances');a.click('calc');a.fill('supplies','555');
    assert.match(a.$('#fin-target').textContent,/\$740\.00/);
    a.click('close');a.click('calc');
    assert.equal(a.field('supplies').value,'555');
    a.click('finClear');a.click('no');
    assert.equal(a.field('supplies').value,'555');
    a.fill('laborHours','3');a.fill('cost','27.33');a.fill('overheadPct','10');
    a.fill('testPrice','999.99');a.click('finEstimate:test');
    a.fill('findClient','Sofía Vega');a.fill('title','Fictional demo');
    a.next();a.next();
    assert.match(a.$('.qe-check').textContent,/\$999\.99/);
    assert.doesNotMatch(a.$('.qe-check').textContent,/\$81\.99|\$555\.00/);
    assert.deepEqual(a.state(),initial);
    a.submit();
    const e=a.state().estimates.at(-1);
    assert.equal(e.client,'C-1003');
    assert.equal(e.lines.reduce((sum,l)=>sum+l.price,0),99999);
    assert.equal(e.lines.reduce((sum,l)=>sum+l.cost,0),63699);
    assert.equal(e.rate,1000);
  });

  test(lang+' · no blank invoice, direct completion and exactly one bill for a visit',t=>{
    const a=session(t,lang);
    a.click('go:invoices');a.click('newInv');a.click('finish:J-1005');
    assert.ok(a.field('draftInvoice').checked);
    a.click('copy');a.fill('expenseNote','Synthetic internal note');a.submit();a.click('yes');
    assert.ok(a.field('due'));
    a.submit();a.click('close');
    const job=a.state().jobs[4];
    assert.equal(a.state().invoices.filter(i=>i.job===job.id).length,1);
    assert.equal(a.state().invoices.at(-1).total,job.price);
    assert.ok(!JSON.stringify(a.state().invoices.at(-1)).includes('Synthetic internal note'));
    a.click('newInv');assert.equal(a.$('#dialog [data-act="finish:J-1005"]'),null);
  });
}
for (const lang of ['en','es']) {
  test(lang+' · Finances uses the date of each payment and links to both sources',t=>{
    const {w,$,click,fill,submit}=session(t,lang);
    click('go:invoices');click('newPay:F-1002');fill('value','100.13');submit();click('yes');click('close');
    click('go:finances');click('range:7');
    const stats=()=>Array.from(w.document.querySelectorAll('.fin-summary .pair b'),b=>b.textContent);
    assert.deepEqual(stats(),['$460.00','$280.00','$180.00','$635.13']);
    assert.equal($('.fin-amount b').textContent,'$819.87');
    assert.equal($('.fin-period [aria-pressed=true]').dataset.act,'range:7');
    assert.equal(w.document.querySelectorAll('.fin-earnings .row').length,1);
    assert.equal(w.document.querySelectorAll('.fin-receipts .row').length,3);
    assert.equal($('.fin-receipts .row').dataset.act,'show:invoices:F-1002');
    $('.fin-receipts .row').click();
    assert.match($('.payment-log').textContent,/\$100\.13/);
    click('close');
    $('.fin-earnings .row').click();assert.match($('#heading').textContent,/J-1003/);click('close');
    click('range:0');
    assert.deepEqual(stats(),['$2,955.00','$1,701.00','$1,254.00','$2,135.13']);
    assert.equal($('.fin-amount b').textContent,'$819.87');
  });
  test(lang+' · an unbilled loss changes profit but not collections or open invoices',t=>{
    const {w,$,click,field,fill,submit}=session(t,lang);
    click('go:jobs');click('finish:J-1005');
    fill('labor','300.23');click('costZero');field('draftInvoice').checked=false;submit();click('yes');click('close');
    click('go:finances');click('range:7');
    assert.deepEqual(Array.from(w.document.querySelectorAll('.fin-summary .pair b'),b=>b.textContent),
      ['$535.00','$580.23','-$45.23','$535.00']);
    assert.equal($('.fin-earnings .row .loss').textContent,'-$225.23');
    assert.equal($('.fin-amount b').textContent,'$920.00');
    click('go:jobs:unbilled');assert.match($('#results').textContent,/75|Elena/);
    click('newInv:J-1005');submit();click('close');click('go:finances');
    assert.equal($('.fin-amount b').textContent,'$995.00');
    assert.equal($('main [data-act="go:jobs:unbilled"]'),null);
  });
  test(lang+' · layout changes preserve edits, clear old Undo and catch missed events',t=>{
    const {w,$,click,field,fill}=session(t,lang);
    const key='luna.layout.2',prefs=()=>JSON.parse(w.localStorage.getItem(key));
    click('arrange');click('layout:select:summary');click('layout:hide:summary');
    assert.ok($('[data-act="layout:undo"]'));
    const changed={...prefs(),slim:true};
    w.localStorage.setItem(key,JSON.stringify(changed));
    click('layout:undo');
    assert.deepEqual(prefs(),changed);
    assert.equal($('[data-act="layout:undo"]'),null);
    assert.ok(w.document.body.classList.contains('slim'));
    click('close');click('quick');click('newClient');fill('name','Unsaved Prospect');
    w.localStorage.setItem(key,JSON.stringify({...changed,hidden:[]}));
    w.dispatchEvent(new w.StorageEvent('storage',{key}));
    assert.ok($('main .moneycard'));assert.equal(field('name').value,'Unsaved Prospect');
  });
  test(lang+' · a new write with the same numeric revision refreshes a stale invoice',t=>{
    const {state,$,click,publish}=session(t,lang);
    click('go:invoices');click('show:invoices:F-1002');
    const d=state();
    d.writeId='other-tab-replaced-same-revision';
    d.invoices[1].payments.push({method:'check',date:d.invoices[1].date,value:1111});
    publish(d);
    assert.match($('.payment-log').textContent,/\$11\.11/);
    assert.match($('#form').textContent,/\$268\.89/);
  });
  test(lang+' · avoid a submit that accepts an exponent but fails cents conversion',t=>{
    const {state,$,click,field,fill,submit}=session(t,lang);
    click('go:invoices');click('newPay:F-1002');fill('value','1e2');submit();
    assert.equal(field('value').getAttribute('aria-invalid'),'true');
    assert.ok($('#fieldIssue').textContent);assert.equal(state().invoices[1].payments.length,0);
    click('finAmount:half');assert.equal($('#fieldIssue'),null);
    submit();assert.ok($('#confirm').open);
  });
}
for (const lang of ['en','es']){
  test(lang+' · reconfirm a changed contact without retyping a prepared estimate',t=>{
    const a=session(t,lang);
    a.click('go:estimates');a.click('show:estimates:E-1003');a.click('editEst:E-1003');
    a.fill('price','48.34');a.next();a.fill('cost','21.09');a.next();
    assert.equal(a.$('#form').dataset.qstage,'3');
    const other=a.state();other.rev++;
    const index=other.clients.findIndex(c=>c.id==='C-1005');
    Object.assign(other.clients[index],{name:'Ana Vista',address:'301 Example',notes:'PRIVATE_REMINDER',phone:'(352) 555-0199'});
    a.publish(other,false);a.submit();
    assert.equal(a.$('#form').dataset.qstage,'1');
    assert.equal(a.field('client').value,'');
    assert.equal(a.field('findClient').value,'');
    assert.match(a.$('.recipient-review').textContent,/Ana Vista/);assert.match(a.$('.recipient-review').textContent,/Ana Torres/);
    assert.doesNotMatch(a.$('.recipient-review').textContent,/PRIVATE_REMINDER/);
    a.next();assert.equal(a.$('#form').dataset.qstage,'1');
    assert.equal(a.field('price').value,'48.34');assert.equal(a.field('cost').value,'21.09');
    assert.deepEqual(a.state(),other);
    a.click('useCustomer:C-1005');assert.equal(a.$('.recipient-review'),null);
    a.next();a.next();assert.match(a.$('.qe-check').textContent,/301 Example/);
    a.submit();
    const saved=a.state();
    assert.equal(saved.estimates[2].lines[0].price,4834);assert.equal(saved.estimates[2].lines[0].cost,2109);
    assert.equal(saved.estimates[2].customer.name,'Ana Vista');assert.equal(saved.estimates[2].customer.notes,undefined);
    assert.equal(saved.clients[index].notes,'PRIVATE_REMINDER');
  });
  test(lang+' · a reminder change keeps a booking intact and a new recipient requires selection',t=>{
    const a=session(t,lang);
    a.click('go:clients');a.click('show:clients:C-1005');a.click('newJob:C-1005');
    a.fill('title','Eastern service');a.fill('price','802.53');a.fill('time','11:01');
    const other=a.state(),c=other.clients.find(x=>x.id==='C-1005');
    c.follow=other.jobs[4].date;other.rev++;a.publish(other);
    assert.equal(a.field('client').value,c.id);assert.equal(a.$('#form[data-conflict]'),null);
    c.name='Ana Vista';other.rev++;a.publish(other);
    assert.equal(a.field('client').value,'');assert.equal(a.field('price').value,'802.53');
    a.fill('findClient','C-1002');a.$('[data-pick="0"]').click();
    assert.equal(a.field('findClient').value,'Daniel Rivera');
    assert.equal(a.$('.recipient-review'),null);
    a.submit();
    const saved=a.state();
    assert.equal(saved.jobs.at(-1).client,'C-1002');
    assert.equal(saved.clients.find(x=>x.id===c.id).follow,c.follow);
  });
  test(lang+' · a replaced record never offers to reuse a matching customer ID',t=>{
    const a=session(t,lang);a.click('quick');a.click('newVisit');a.fill('findClient','Daniel Rivera');
    a.fill('title','Garden walk');const other=a.state();other.generation='new-dataset';other.rev++;
    a.publish(other);assert.ok(a.$('#form[data-conflict]'));assert.equal(a.$('.recipient-review'),null);
    a.submit();assert.deepEqual(a.state(),other);assert.equal(a.field('title').value,'Garden walk');
  });
}
for(const lang of ['en','es']){
  test(lang+' · contact form explains all matches and leaving requires explicit discard',t=>{
    const a=session(t,lang),before=a.state();
    a.click('quick');a.click('newClient');
    a.fill('name','Elena Morales');a.fill('phone','352 555 0101');a.fill('email','sample3@example.com');
    a.submit();
    const matches=Array.from(a.w.document.querySelectorAll('#error .contact-match'));
    assert.equal(matches.length,3);
    for(const [i,match] of matches.entries()){
      assert.ok(match.textContent.includes(before.clients[i].email));
      assert.ok(match.textContent.includes(before.clients[i].id));
    }
    matches[1].querySelector('button').click();
    assert.ok(a.$('#confirm').open);
    a.click('no');assert.equal(a.field('phone').value,'352 555 0101');
    matches[1].querySelector('button').click();a.click('yes');
    assert.ok(a.$('#form').textContent.includes('Daniel Rivera'));
    assert.deepEqual(a.state(),before);
  });
  test(lang+' · open invoice search clears misses and retains query after Back',t=>{
    const a=session(t,lang),before=a.state();
    a.click('quick');a.click('newPay');
    const query=value=>{
      const el=a.$('#fin-find');el.value=value;
      el.dispatchEvent(new a.w.Event('input',{bubbles:true}));
    };
    query('F-1004');
    assert.equal(a.$('#fin-list [data-act^="newPay:"]'),null);
    assert.ok(a.$('#fin-list [data-act="go:invoices"]'));
    a.click('clearPaySearch');
    assert.equal(a.w.document.activeElement,a.$('#fin-find'));
    assert.equal(a.w.document.querySelectorAll('#fin-list [data-act^="newPay:"]').length,2);
    query('280.00');a.click('newPay:F-1002');a.click('back');
    assert.equal(a.$('#fin-find').value,'280.00');
    assert.equal(a.w.document.querySelectorAll('#fin-list [data-act^="newPay:"]').length,1);
    assert.deepEqual(a.state(),before);
  });
  test(lang+' · storage quota blocks a payment with a visible draft, then retry records once',t=>{
    const a=session(t,lang),initial=a.state();
    const proto=a.w.Storage.prototype,save=proto.setItem;
    a.click('go:invoices');a.click('newPay:F-1002');a.fill('value','38.52');a.submit();
    proto.setItem=()=>{throw new a.w.DOMException('full','QuotaExceededError')};
    a.click('yes');
    assert.deepEqual(a.state(),initial);
    assert.match(a.$('#error').textContent,lang==='en'?/full|space/i:/lleno|espacio/i);
    assert.equal(a.field('value').value,'38.52');
    proto.setItem=save;
    a.submit();a.click('yes');
    assert.deepEqual(a.state().invoices[1].payments.map(p=>p.value),[3852]);
  });
}
for(const lang of ['en','es']){
  test(lang+' · a changed template cannot replace a draft before the new price is reviewed',t=>{
    const a=session(t,lang);
    a.click('quick');a.click('newEst');
    a.fill('findClient','Elena Morales');a.fill('title','Proposal draft');
    a.fill('item','Custom row');a.fill('price','90.21');
    const select=()=>a.$('button[data-qcopy="E-1004"]');
    assert.match(select().textContent,/\$485\.00/);
    const newer=a.state();newer.rev++;
    const source=newer.estimates.find(e=>e.id==='E-1004');
    source.lines[0].price+=1000;source.title='Revised template';
    a.publish(newer,false);
    select().click();
    assert.equal(a.$('#confirm').open,false);
    assert.equal(a.field('price').value,'90.21');
    assert.match(select().textContent,/Revised template/);
    assert.match(select().textContent,/\$535\.00/);
    select().click();assert.ok(a.$('#confirm').open);a.click('no');
    assert.equal(a.field('item').value,'Custom row');
    select().click();a.click('yes');
    assert.equal(a.field('title').value,'Revised template');
    assert.equal(a.field('findClient').value,'Elena Morales');
    assert.equal(a.field('price').value,'65.00');
    assert.deepEqual(a.state(),newer);
  });
  test(lang+' · stale detail does not use a replaced template on the first click',t=>{
    const a=session(t,lang);
    a.click('go:estimates');a.click('show:estimates:E-1004');
    const newer=a.state();newer.rev++;newer.estimates[3].title='New source';
    a.publish(newer,false);
    a.$('[data-qcopy]').click();
    assert.match(a.$('#form').textContent,/New source/);
    assert.equal(a.field('item'),undefined);
    a.$('[data-qcopy]').click();
    assert.equal(a.field('title').value,'New source');
    assert.equal(a.field('findClient').value,'');
  });
}
