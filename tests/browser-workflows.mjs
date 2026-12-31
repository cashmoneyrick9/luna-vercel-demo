// Run with node --test tests/browser-workflows.mjs. Requires Playwright and Chromium.
// No external requests. Optional LUNA_PORT targets the same local HTTP preview.
import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';

const {chromium}=createRequire(import.meta.url)('playwright');
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const port=Number(process.env.LUNA_PORT);
const origin=port?'http://127.0.0.1:'+port:'http://localhost';
let browser;
before(async()=>{browser=await chromium.launch({executablePath:process.env.LUNA_CHROMIUM||'/usr/bin/chromium'})});
after(()=>browser?.close());

async function scenario(t,lang,width,height=820,touch=false){
  const context=await browser.newContext({
    viewport:{width,height},locale:lang==='es'?'es-US':'en-US',
    ...(touch?{hasTouch:true,isMobile:true,deviceScaleFactor:2}:{})
  });
  const errors=[];
  await context.route(/^https?:/,r=>{
    if(r.request().url()!==origin+'/')return r.abort();
    return port?r.continue():r.fulfill({body:html,contentType:'text/html'});
  });
  t.after(async()=>{await context.close();assert.deepEqual(errors,[])});
  async function tab(){
    const page=await context.newPage();
    page.setDefaultTimeout(7000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())});
    await page.goto(origin+'/');
    const $=selector=>page.locator(selector);
    await $('main[data-page]').waitFor();
    const activate=control=>touch?control.tap():control.click();
    const saved=() => $('#app[aria-busy=true],#dialog[aria-busy=true]').waitFor({state:'detached'});
    async function act(action){
      if(await page.evaluate(()=>document.hidden))await page.bringToFront();
      const root=await $('#confirm').isVisible()?'#confirm':await $('#dialog').isVisible()?'#dialog':'#app';
      await activate($(root+' [data-act="'+action+'"]:visible').first());
      await saved();
    }
    async function go(dest){
      if(width<=900)await act('more');
      await act('go:'+dest);
    }
    const state=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('luna.review.v2')));
    const field=(k,index=0)=>$('#form [name="'+k+'"]:visible').nth(index);
    const fill=(k,v,i)=>field(k,i).fill(v);
    async function submit(){
      await activate($('#form button[type=submit]:visible'));
      await saved();
    }
    const next=()=>activate($('#form [data-qnext]'));
    const quick=async action=>{await act('quick');await act(action)};
    const fits=async()=>{
      const sizes=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('dialog[open]')]
        .map(el=>[el.tagName,el.scrollWidth,el.clientWidth]));
      for(const [name,needed,available] of sizes)assert.ok(needed<=available+1,name+' scroll width '+needed+' > '+available);
    };
    if(await $('html').getAttribute('lang')!==lang){await act('settings');await act('lang');await act('close')}
    return {page,$,act,go,field,fill,submit,state,next,quick,tab,fits,saved};
  }
  return tab();
}

for(const [lang,width] of [['en',1280],['es',390],['es',320],['en',768]]){
  test(`${lang} ${width} · lead, appointment, revised estimate, job, expense correction and payment`,async t=>{
    const {page,$,act,go,field,fill,submit,state,next,quick,fits}=await scenario(t,lang,width);
    await quick('newClient');
    await fill('name','Prueba Díaz');await fill('phone','352-555-0198');
    await fill('address','50 Calle de Prueba');await fill('email','m3@example.com');
    await submit();
    const contact=(await state()).clients.at(-1);
    assert.equal(contact.status,'lead');
    await act('newVisit:'+contact.id);
    await fill('title','Jardín de prueba');await fill('time','12:31');
    await fill('notes','PRIVATE_MEASUREMENTS');await submit();
    const visit=(await state()).visits.at(-1);
    await act('finishVisit:'+visit.id);await act('yes');
    await act('newEst:'+contact.id+':'+visit.id);
    assert.equal(await field('findClient').inputValue(),contact.name);
    assert.match(await $('.source-visit').textContent(),/PRIVATE_MEASUREMENTS/);
    await fill('findClient','Daniel Rivera');
    assert.equal(await $('.source-visit').isVisible(),false);
    await fill('findClient',contact.name);
    assert.ok(await $('.source-visit').isVisible());
    await fill('title','Riego de muestra');await fill('item','Materia prima');
    await fill('qty','20');await fill('price','5.20');await next();
    await field('kind').selectOption('materials');await fill('cost','4.25');await fill('rate','10');
    await next();await fits();
    assert.doesNotMatch(await $('.qe-check').innerText(),/PRIVATE_MEASUREMENTS|\$85\.00|\$93\.50/);
    await submit();
    const estimate=(await state()).estimates.at(-1);
    await act('editEst:'+estimate.id);await fill('price','5.25');await next();await next();
    assert.match(await $('.qe-check').innerText(),/\$105\.00/);await submit();
    await act('mark:accepted:'+estimate.id);await act('yes');await act('close');
    await act('go:estimates:ready');await act('convert:'+estimate.id);
    await fill('time','13:07');await fill('minutes','30');await fill('crew','Team 1');await submit();
    const job=(await state()).jobs.at(-1);
    assert.equal(job.client,contact.id);assert.equal(job.estimate,estimate.id);
    assert.equal(job.price,10500);assert.equal(job.plan.overhead,850);
    assert.equal((await state()).clients.at(-1).status,'customer');
    await fits();
    await act('finish:'+job.id);await act('copy');await fill('materials','77.77');
    await $('.expense-note summary').click();await fill('expenseNote','PRIVATE_COST_NOTE');
    await field('draftInvoice').check();await submit();
    assert.match(await $('#confirm').innerText(),/\$86\.27/);
    await act('no');assert.equal(await field('materials').inputValue(),'77.77');
    await submit();await act('yes');
    await fits();await submit();
    const invoice=(await state()).invoices.at(-1);
    assert.equal(invoice.total,10500);assert.equal(invoice.job,job.id);
    await act('newPay:'+invoice.id);await fill('value','30');await field('method').selectOption('transfer');
    await submit();await act('yes');await fits();await act('show:jobs:'+job.id);
    await act('finish:'+job.id);await fill('materials','79.99');await submit();await act('yes');
    await act('close');await page.reload();
    const d=await state(),corrected=d.jobs.at(-1);
    assert.equal(corrected.actual.materials+corrected.actual.overhead,8849);
    assert.equal(corrected.changes.length,1);assert.equal(corrected.expenseNote,'PRIVATE_COST_NOTE');
    assert.equal(d.invoices.filter(x=>x.job===job.id).length,1);
    assert.equal(d.invoices.at(-1).total,10500);assert.equal(d.invoices.at(-1).payments[0].value,3000);
    await go('clients');await act('show:clients:'+contact.id);
    assert.match(await $('.profile-billing').innerText(),/\$75\.00/);
    await act('show:invoices:'+invoice.id);await act('document:invoices:'+invoice.id);
    const text=await $('.sheet').innerText();
    for(const amount of ['$105.00','$30.00','$75.00'])assert.ok(text.includes(amount));
    assert.ok(text.includes('m3@example.com'));assert.doesNotMatch(text,/PRIVATE_|\$88\.49/);
    await fits();
    const download=page.waitForEvent('download');await act('pdf:invoices:'+invoice.id);
    const bytes=readFileSync(await (await download).path(),'latin1');
    assert.ok(bytes.startsWith('%PDF'));assert.match(bytes,/\$75\.00/);assert.doesNotMatch(bytes,/PRIVATE_|\$88\.49/);
    await act('close');await go('finances');
    assert.equal(await $('.fin-amount b').innerText(),'$995.00');
    await fits();
  });
}
for(const [lang,width] of [['es',320],['en',1280]]){
  test(`${lang} · weekly visits, reschedule conflicts, one visit billed at a time`,async t=>{
    const {page,$,act,go,field,fill,submit,state,quick,fits}=await scenario(t,lang,width);
    await quick('newJob');await fill('findClient','Daniel Rivera');await fill('title','Synthetic visit');
    await fill('time','12:00');await fill('minutes','30');await fill('crew','Team 1');
    await field('repeat').selectOption('7');await fill('count','3');await fill('price','175.15');
    await submit();await act('no');assert.equal(await field('count').inputValue(),'3');
    await submit();await act('yes');
    const before=await state(),three=before.jobs.slice(-3);
    assert.equal(three.length,3);assert.ok(three.every(j=>j.series===three[0].id&&j.price===17515));
    assert.equal(await $('.series .row').count(),2);
    await act('reschedule:'+three[0].id);
    await fill('time','08:00');assert.ok(await $('.dc-alert').isVisible());
    await submit();await act('no');assert.deepEqual(await state(),before);
    await $('[data-slot]').first().click();await submit();
    const revised=(await state()).jobs.slice(-3);
    assert.deepEqual(three.slice(1),revised.slice(1));assert.notEqual(revised[0].time,three[0].time);
    await $('.series summary').click();await act('show:jobs:'+three[1].id);await fits();
    assert.equal(await $('#dialog [data-act^="finish:"]').count(),0);
    await act('back');await act('finish:'+three[0].id);await fill('labor','60');await act('costZero');
    await field('draftInvoice').check();await submit();await act('yes');await submit();
    await act('close');await page.reload();await go('jobs');
    const after=await state();
    assert.equal(after.invoices.at(-1).job,three[0].id);
    assert.equal(after.invoices.at(-1).total,17515);
    assert.deepEqual(after.jobs.slice(-2),three.slice(1));
  });
  test(`${lang} · three real tabs interrupt stale payment and refresh statement`,async t=>{
    const a=await scenario(t,lang,width),b=await a.tab(),c=await a.tab();
    for(const tab of [a,b,c])await tab.go('invoices');
    await a.act('newPay:F-1001');await a.fill('value','300');await a.submit();
    await c.act('show:invoices:F-1001');await c.act('document:invoices:F-1001');
    await b.act('newPay:F-1001');await b.fill('value','200');await b.submit();await b.act('yes');
    await a.$('#confirm').waitFor({state:'hidden'});
    assert.equal(await a.field('value').inputValue(),'300');
    assert.equal(await a.field('value').getAttribute('max'),'440.00');
    assert.match(await c.$('.sheet').innerText(),/\$440\.00/);
    await b.act('newPay:F-1001');await b.submit();await b.act('yes');
    await a.$('[data-locked]').waitFor();
    assert.ok(await a.field('value').isDisabled());
    assert.match(await c.$('.sheet').innerText(),/\$0\.00/);
    await a.act('reviewInvoice');await a.act('no');await a.fits();
    assert.equal(await a.field('value').inputValue(),'300');
    assert.equal((await a.state()).invoices[0].payments.length,3);
  });
}
for (const [lang,width,height] of [['en',1280,820],['es',320,640]]) {
  test(`${lang} · navigate all pages, enter a date by keyboard and schedule for that day`,async t=>{
    const {page,$,act,go,field,fits}=await scenario(t,lang,width,height);
    for(const name of ['home','clients','estimates','jobs','invoices','finances','calendar']){
      await go(name);
      assert.ok(await $(`main[data-page=${name}] .pagehead .purpose`).isVisible());
      assert.equal(await $('main h1').evaluate(h=>h===document.activeElement),true);
      assert.ok(await $('[aria-current=page][data-act="go:'+name+'"]').count());
      await fits();
      if(await $('#query').count()){
        await $('#query').fill('Unmatched synthetic search 124093');
        assert.ok(await $('#results .empty-guide .hint').isVisible());
        await $('#results [data-act="clearResults"]').click();
        assert.equal(await $('#query').inputValue(),'');
        assert.ok(await $('#results .row').count()>0);
        assert.equal(await $('#query').evaluate(q=>document.activeElement===q),true);
        await $('#query').fill('Elena');
        assert.ok((await $('#results').innerText()).length>0);
      }
    }
    await act('mode:day');
    const jump=$('#calendar-date');
    await jump.fill('2027-01-05');
    await jump.blur();await jump.focus();await page.keyboard.press('Home');
    for(const k of '08172028'){
      await page.keyboard.press(k);
      assert.equal(await page.evaluate(()=>document.activeElement.id),'calendar-date');
    }
    assert.equal(await jump.inputValue(),'2028-08-17');
    assert.ok(await $('[data-act="on:2028-08-17"]').isVisible());
    await act('plan');await act('newVisit');assert.equal(await field('date').inputValue(),'2028-08-17');
    await act('close');await act('mode:month');await act('date:2028-08-21');
    await go('clients');await go('calendar');
    assert.equal(await jump.inputValue(),'2028-08-21');
    await act('plan');await act('newJob');assert.equal(await field('date').inputValue(),'2028-08-21');
    await act('close');await act('mode:day');
    await jump.fill('2100-12-31');assert.ok(await $('[data-act="shift:1"]').isDisabled());
    await jump.fill('2000-01-01');assert.ok(await $('[data-act="shift:-1"]').isDisabled());
  });
  test(`${lang} · customer suggestions by address, number and email, keyboard and Back`,async t=>{
    const {page,$,act,go,quick,field,fill,fits}=await scenario(t,lang,width,height);
    await quick('newVisit');await fill('title','Synthetic walk-through');
    await fill('findClient','Sunleaf Elena');
    assert.equal(await $('[data-pick]').count(),1);
    await field('findClient').press('ArrowUp');
    assert.equal(await field('findClient').getAttribute('aria-activedescendant'),'luna-option-0');
    assert.equal(await $('[data-pick]').getAttribute('aria-selected'),'true');
    await field('findClient').press('Escape');assert.ok(await $('#dialog').isVisible());
    await fill('findClient','3525550100');await field('findClient').press('ArrowDown');await field('findClient').press('Enter');
    assert.equal(await field('findClient').inputValue(),'Elena Morales');
    assert.equal(await field('title').inputValue(),'Synthetic walk-through');
    await fill('findClient','sample1@example.com');
    await $('[data-pick="0"]').click();
    assert.ok((await $('#selection').innerText()).includes('C-1001'));
    await fill('findClient','352-555-0199');await $('.suggest-empty [data-act=inline]').click();
    assert.equal(await field('inlinePhone').inputValue(),'352-555-0199');assert.equal(await field('inlineName').inputValue(),'');
    await act('close');await act('no');assert.equal(await field('title').inputValue(),'Synthetic walk-through');
    await act('close');await act('yes');
    await go('clients');await $('#query').fill('Mórales sunleaf');
    assert.equal(await $('#results .row').count(),1);
    await page.keyboard.press('Control+k');
    await $('#find').fill('352 555 0100');await act('show:clients:C-1001');
    await act('show:jobs:J-1005');await act('back');await act('back');
    assert.equal(await $('#find').inputValue(),'352 555 0100');await fits();
    await act('close');assert.equal(await $('#query').inputValue(),'Mórales sunleaf');
  });
  test(`${lang} · linked layout across tabs, native reload, Undo and preserved contact draft`,async t=>{
    const a=await scenario(t,lang,width,height),b=await a.tab();
    await a.act('arrange');await b.act('arrange');
    await a.act('layout:select:summary');await a.act('layout:hide:summary');
    await b.$('[data-act="layout:show:summary"]').waitFor();
    await b.act('layout:area:nav');await b.act('layout:select:clients');await b.act('layout:select:calendar');
    await a.$('[data-act="layout:undo"]').waitFor({state:'detached'});
    assert.match(await a.$('.lay-footer').innerText(),/pestaña|another tab/i);
    await a.act('close');await a.quick('newClient');await a.fill('name','In progress');
    await b.act('layout:undo');await b.act('layout:area:widgets');await b.act('layout:show:summary');
    await a.$('main .moneycard').waitFor();
    assert.equal(await a.field('name').inputValue(),'In progress');
    await a.act('close');await a.act('yes');
    await b.act('layout:select:agenda');await b.act('layout:hide:agenda');await b.act('close');
    await a.$('main [data-act="go:calendar"]').waitFor({state:'hidden'});
    if(width>900)await a.act('collapse');
    await b.page.reload();
    assert.deepEqual(await b.page.evaluate(()=>JSON.parse(localStorage.getItem('luna.layout.2')).hidden),['agenda','routeCard','billingCard']);
    if(width>900)assert.ok(await b.$('body.slim').count()>0);
    await b.fits();
  });
}
for(const [lang,width] of [['es',320],['en',1280]]){
  test(`${lang} · photo upload, invalid format, preview, reorder and concurrent rename/delete`,async t=>{
    const a=await scenario(t,lang,width,750),b=await a.tab();
    const showJob=async(tab,id='J-1005')=>{
      await tab.go('jobs');await tab.act('show:jobs:'+id);
      await tab.$('[data-images-add]:enabled').waitFor();
    };
    const names=tab=>tab.$('.mockups-grid button').allTextContents();
    const viewer=tab=>tab.$('dialog.mockups-view[open]');
    const control=(tab,n)=>viewer(tab).locator('.mockups-controls button').nth(n).click();
    const quit=tab=>viewer(tab).locator('[data-quit]').click();
    await showJob(a);await showJob(b);
    const buffer=Buffer.from(await a.page.evaluate(()=>{
      const c=document.createElement('canvas');c.width=100;c.height=50;
      c.getContext('2d').fillRect(10,10,75,20);return c.toDataURL().split(',')[1];
    }),'base64');
    const input=a.$('.mockups input[type=file]');
    await input.setInputFiles([{name:'bad.txt',mimeType:'text/plain',buffer:Buffer.from('synthetic')}]);
    await a.$('.mockups-note.problem').waitFor();assert.deepEqual(await names(a),[]);
    await input.setInputFiles(['East','West'].map(name=>({name:name+'.png',mimeType:'image/png',buffer})));
    await a.$('[data-images-add]:enabled').waitFor();
    await b.$('[data-image-index="1"]').waitFor();assert.deepEqual(await names(b),await names(a));
    const original=await names(a);
    await a.$('[data-image-index="1"]').click();await viewer(a).locator('img:visible').waitFor();
    await a.fits();await control(a,1);
    await viewer(a).locator('small').filter({hasText:/^1 \/ 2/}).waitFor();
    await quit(a);
    assert.equal((await names(a))[0],original[1]);
    await a.page.reload();await showJob(a);
    assert.equal((await names(a))[0],original[1]);
    for(const tab of [a,b]){
      await tab.page.bringToFront();
      await tab.$('[data-image-index="0"]').filter({hasText:original[1]}).click();
      await control(tab,0);
      await viewer(tab).locator('input').fill(tab===a?'Draft A':'Final B');
    }
    await viewer(b).locator('input').press('Enter');
    await viewer(b).locator('h2').filter({hasText:'Final B'}).waitFor();
    await quit(b);await a.page.bringToFront();
    assert.equal(await viewer(a).locator('input').inputValue(),'Draft A');
    await viewer(a).locator('input').press('Enter');
    const alert=viewer(a).locator('[role=alert]');
    await alert.filter({hasText:/otra pestaña|another tab/i}).waitFor();
    assert.equal(await viewer(a).locator('input').inputValue(),'Draft A');
    await control(a,0);await quit(a);
    await a.$('[data-image-index="0"]').filter({hasText:'Final B'}).waitFor();
    await b.page.bringToFront();
    await b.$('[data-image-index="0"]').click();await control(b,-1);await control(b,0);
    assert.deepEqual(await names(b),['Final B',original[0]]);
    await control(b,-1);await control(b,-1);
    await b.$('[data-image-index="1"]').waitFor({state:'detached'});
    await a.$('[data-image-index="1"]').waitFor({state:'detached'});
    assert.deepEqual(await names(a),[original[0]]);
    await a.act('close');await showJob(a,'J-1006');assert.deepEqual(await names(a),[]);
    await a.page.reload();await showJob(a);assert.deepEqual(await names(a),[original[0]]);
  });
  test(`${lang} · duplicate discovered in a second tab while reviewing an estimate`,async t=>{
    const a=await scenario(t,lang,width,720),b=await a.tab();
    await a.quick('newEst');await a.act('inline');
    await a.fill('inlineName','Synthetic Sun');await a.fill('inlineEmail','sun@example.com');
    await a.fill('title','North garden');await a.fill('item','Plants');await a.fill('price','399.95');
    await a.next();await a.fill('cost','270.80');await a.next();
    await b.quick('newClient');await b.fill('name','Trial Sun');await b.fill('email','sun@example.com');await b.submit();
    await a.$('#form[data-qstage="2"] .fin-notice').waitFor();
    await a.page.bringToFront();await a.next();
    assert.ok(await a.$('.contact-match').isVisible());await a.fits();
    assert.equal((await a.state()).estimates.length,4);
    await a.act('useCustomer:C-1010');await a.next();
    assert.equal(await a.field('cost').inputValue(),'270.80');await a.next();
    assert.match(await a.$('.qe-check').innerText(),/Trial Sun/);await a.submit();
    const d=await a.state();
    assert.equal(d.clients.length,10);assert.equal(d.estimates.at(-1).customer.name,'Trial Sun');
    assert.equal(d.estimates.at(-1).lines[0].cost,27080);
  });
}
for(const [lang,width] of [['en',1280],['es',320]]){
  test(`${lang} · preserve estimate prices when another tab updates the recipient`,async t=>{
    const a=await scenario(t,lang,width,720),b=await a.tab();
    await a.go('estimates');await a.act('show:estimates:E-1003');await a.act('editEst:E-1003');
    await a.fill('price','49.27');await a.next();await a.fill('cost','19.22');await a.next();
    await b.go('clients');await b.act('show:clients:C-1005');await b.act('newClient:C-1005');
    await b.fill('name','Ana Pérez');await b.fill('address','780 Example Avenue');
    await b.fill('notes','PRIVATE_CHANGE');await b.submit();
    await a.$('.recipient-review').waitFor();await a.page.bringToFront();
    const text=await a.$('.recipient-review').innerText();
    assert.match(text,/Ana Torres/);assert.match(text,/Ana Pérez/);assert.doesNotMatch(text,/PRIVATE_CHANGE/);
    assert.equal(await a.field('findClient').inputValue(),'');
    assert.equal(await a.field('price').inputValue(),'49.27');
    await a.fits();await a.act('useCustomer:C-1005');await a.next();
    assert.equal(await a.field('cost').inputValue(),'19.22');await a.next();
    assert.match(await a.$('.qe-check').innerText(),/780 Example Avenue/);
    await a.submit();
    assert.equal((await a.state()).estimates[2].lines[0].cost,1922);
    await a.act('document:estimates:E-1003');
    const pdf=a.page.waitForEvent('download');await a.act('pdf:estimates:E-1003');
    const bytes=readFileSync(await (await pdf).path(),'latin1');
    assert.match(bytes,/780 Example Avenue/);assert.match(bytes,/\$1,467\.70/);
    assert.doesNotMatch(bytes,/PRIVATE_CHANGE|Ana Torres|\$19\.22/);
    await a.page.reload();
    const saved=await a.state();
    assert.equal(saved.estimates[2].customer.name,'Ana Pérez');
    assert.equal(saved.estimates[2].customer.notes,undefined);
    assert.equal(saved.clients[4].notes,'PRIVATE_CHANGE');
  });
}
test('es · eight in-flight photos survive a contact save in a different tab',async t=>{
  const a=await scenario(t,'es',390,775),b=await a.tab();
  await b.quick('newClient');await b.fill('name','Otra prueba');
  await a.go('jobs');await a.act('show:jobs:J-1005');await a.$('[data-images-add]:enabled').waitFor();
  const buffer=Buffer.from(await a.page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=2400;c.height=1600;
    c.getContext('2d').fillRect(0,0,2100,1400);return c.toDataURL().split(',')[1];
  }),'base64');
  const files=Array.from({length:8},(_,i)=>({name:`Lawn-${i}.png`,mimeType:'image/png',buffer}));
  await a.$('.mockups input[type=file]').setInputFiles(files);
  assert.ok(await a.$('.mockups[data-writing]').count());
  await b.field('name').press('Enter');
  await a.$('[data-images-add]:enabled').waitFor({timeout:25000});
  assert.equal(await a.$('[data-image-index]').count(),8);
  await a.act('close');await a.page.reload();
  await a.go('jobs');await a.act('show:jobs:J-1005');
  await a.$('[data-images-add]:enabled').waitFor();
  assert.deepEqual((await a.$('.mockups-grid button').allTextContents()).sort(),files.map(f=>f.name.slice(0,-4)));
  assert.equal((await a.state()).clients.at(-1).name,'Otra prueba');
});
// Hold the actual same-origin Web Lock until both user actions have been queued,
// then release it. This exercises serialized writes, not arbitrary device races.
async function queueTogether(coordinator,a,b,action){
  await coordinator.page.evaluate(()=>new Promise(resolve=>{
    navigator.locks.request('luna.review.v2',()=>new Promise(release=>{
      window.releaseTestLock=release;resolve();
    }));
  }));
  try{
    await Promise.all([a,b].map(async tab=>{
      const locked=await tab.page.evaluate(action=>{
        if(action==='confirm')document.querySelector('#confirm [data-act="yes"]').click();
        else document.querySelector('#form').requestSubmit();
        return document.querySelector('#dialog').getAttribute('aria-busy');
      },action);
      assert.equal(locked,'true');
    }));
  }finally{
    await coordinator.page.evaluate(()=>window.releaseTestLock());
  }
  await Promise.all([a.saved(),b.saved()]);
}

for(const [lang,width] of [['en',1280],['es',390]]){
  test(`${lang} · two queued contacts save once each after review`,async t=>{
    const a=await scenario(t,lang,width),b=await a.tab(),coordinator=await a.tab();
    const original=await a.state();
    await a.quick('newClient');await a.fill('name','Test A');
    await b.quick('newClient');await b.fill('name','Test B');
    await queueTogether(coordinator,a,b,'contact');
    const first=await a.state();
    assert.equal(first.clients.length,original.clients.length+1);
    const second=first.clients.at(-1).name==='Test A'?b:a;
    assert.ok(await second.$('.fin-notice').isVisible());
    assert.equal(await second.field('name').inputValue(),second===b?'Test B':'Test A');
    await second.page.bringToFront();await second.submit();
    const d=await a.state();
    assert.equal(d.rev,original.rev+2);
    assert.deepEqual(d.clients.slice(-2).map(c=>c.name).sort(),['Test A','Test B']);
    assert.notEqual(d.clients.at(-1).id,d.clients.at(-2).id);
    await second.page.reload();assert.deepEqual(await second.state(),d);
  });
  test(`${lang} · queued confirmations recheck balance and preserve the other payment`,async t=>{
    const a=await scenario(t,lang,width),b=await a.tab(),coordinator=await a.tab();
    for(const tab of [a,b]){
      await tab.go('invoices');await tab.act('newPay:F-1002');
      await tab.fill('value',tab===a?'100':'80');await tab.submit();
      assert.ok(await tab.$('#confirm').isVisible());
    }
    await queueTogether(coordinator,a,b,'confirm');
    const first=await a.state(),payments=first.invoices[1].payments;
    assert.equal(payments.length,1);
    const second=payments[0].value===10000?b:a;
    assert.ok(await second.$('.fin-notice').isVisible());
    assert.equal(await second.field('value').inputValue(),second===b?'80':'100');
    assert.equal(await second.field('value').getAttribute('max'),second===b?'180.00':'200.00');
    await second.page.bringToFront();await second.submit();await second.act('yes');
    const d=await second.state();
    assert.deepEqual(d.invoices[1].payments.map(p=>p.value).sort((a,b)=>a-b),[8000,10000]);
    await second.act('close');await second.page.reload();await second.go('invoices');
    assert.equal(await second.$('.fin-amount b').innerText(),'$740.00');
    await second.act('filter:overdue');
    assert.match(await second.$('#results').innerText(),/\$100\.00/);
  });
}
test('en · demo reset and undo restore a single consistent snapshot',async t=>{
  const a=await scenario(t,'en',1024),b=await a.tab();
  await a.quick('newClient');await a.fill('name','Retained in backup');await a.submit();await a.act('close');
  const before=await a.state();
  await b.go('invoices');await b.act('newPay:F-1002');await b.fill('value','75');
  await a.act('settings');await a.act('reset');await a.act('yes');
  await b.$('#form[data-locked]').waitFor();
  const reset=await a.state();assert.equal(reset.clients.length,9);
  assert.notEqual(reset.generation,before.generation);
  await a.act('settings');await a.act('undo');await a.act('yes');
  const restored=await a.state();
  assert.deepEqual(restored.clients,before.clients);assert.deepEqual(restored.invoices,before.invoices);
  assert.notEqual(restored.generation,before.generation);assert.notEqual(restored.generation,reset.generation);
  assert.equal(await b.field('value').inputValue(),'75');assert.ok(await b.field('value').isDisabled());
});
for(const [lang,width] of [['en',1280],['es',320]]){
  test(`${lang} · keep or discard a new contact, then recover from empty payment search`,async t=>{
    const a=await scenario(t,lang,width,680);
    const initial=await a.state();
    await a.quick('newClient');await a.fill('name','Elena Morales');
    await a.fill('phone','3525550101');await a.fill('email','sample3@example.com');
    await a.submit();
    assert.equal(await a.$('#error .contact-match').count(),3);
    await a.fits();
    await a.act('show:clients:C-1002');await a.act('no');
    assert.equal(await a.field('name').inputValue(),'Elena Morales');
    await a.act('show:clients:C-1002');await a.act('yes');
    assert.match(await a.$('#form').innerText(),/Daniel Rivera/);
    await a.act('close');await a.quick('newPay');
    await a.$('#fin-find').fill('F-1003');
    await a.fits();await a.act('clearPaySearch');
    assert.equal(await a.$('#fin-list [data-act^="newPay:"]').count(),2);
    await a.$('#fin-find').fill('280.00');await a.act('newPay:F-1002');await a.act('back');
    assert.equal(await a.$('#fin-find').inputValue(),'280.00');
    await a.$('#fin-find').fill('F-1003');await a.act('go:invoices');
    assert.equal(await a.$('main').getAttribute('data-page'),'invoices');
    assert.deepEqual(await a.state(),initial);
  });
  test(`${lang} · a full local store keeps the actual ledger visible, retry pays only once`,async t=>{
    const a=await scenario(t,lang,width,680);
    await a.quick('newClient');await a.fill('name','Quota trial');await a.submit();await a.act('close');
    const before=await a.state();
    // Fill this disposable browser context only. Do not assume a platform quota.
    const filled=await a.page.evaluate(()=>{
      let min=0,max=12*1024*1024;
      while(min<max){
        const size=Math.ceil((min+max)/2);
        try{localStorage.setItem('trial-fill','a'.repeat(size));min=size}
        catch(e){if(e.name!=='QuotaExceededError')throw e;max=size-1}
      }
      return min;
    });
    assert.ok(filled>0&&filled<12*1024*1024);
    await a.page.reload();await a.go('clients');
    assert.match(await a.$('#results').innerText(),/Quota trial/);
    await a.go('invoices');await a.act('newPay:F-1002');await a.fill('value','60.67');
    await a.submit();await a.act('yes');
    assert.match(await a.$('#error').innerText(),lang==='es'?/lleno/:/full/);
    assert.equal(await a.field('value').inputValue(),'60.67');
    assert.deepEqual(await a.state(),before);
    await a.page.evaluate(()=>localStorage.removeItem('trial-fill'));
    await a.submit();await a.act('yes');await a.act('close');await a.page.reload();
    assert.deepEqual((await a.state()).invoices[1].payments.map(p=>p.value),[6067]);
  });
}
for(const [lang,width] of [['es',320],['en',1280]]){
  test(`${lang} · calculator guides repairs, reloads draft, and copies the chosen price to a quote`,async t=>{
    const a=await scenario(t,lang,width,650);
    await a.go('finances');await a.act('calc');
    assert.ok(await a.$('[data-act="finEstimate:target"]').isDisabled());
    await a.fill('laborHours','4');await a.act('calcIssue');
    assert.equal(await a.page.evaluate(()=>document.activeElement.name),'cost');
    assert.equal(await a.field('cost').getAttribute('aria-invalid'),'true');
    await a.fill('cost','25');await a.fill('supplies','50');
    assert.match(await a.$('#fin-target').innerText(),/\$200\.00/);
    await a.fill('rate','100');
    await a.fits();await a.act('calcIssue');
    assert.equal(await a.page.evaluate(()=>document.activeElement.name),'rate');
    assert.match(await a.$('#calcIssue').innerText(),/100%/);
    await a.act('rate:25');
    assert.equal(await a.$('#calcIssue').count(),0);
    await a.field('mode').selectOption('markup');
    assert.match(await a.$('#fin-target').innerText(),/\$187\.50/);
    await a.fill('testPrice','165.01');await a.act('close');await a.page.reload();
    await a.quick('calc');assert.equal(await a.field('mode').inputValue(),'markup');
    assert.equal(await a.field('testPrice').inputValue(),'165.01');
    await a.act('finClear');await a.act('no');await a.act('finEstimate:test');
    assert.match(await a.$('.qe-total').innerText(),/\$165\.01/);
    await a.fill('findClient','Ana Torres');await a.fill('title','Trial cleanup');
    await a.next();assert.match(await a.$('#preview').innerText(),/\$150\.00/);await a.next();
    assert.doesNotMatch(await a.$('.qe-check').innerText(),/\$150\.00|\$187\.50/);
    await a.submit();await a.act('close');await a.quick('calc');await a.act('finClear');await a.act('yes');
    assert.equal(await a.field('supplies').inputValue(),'');
    await a.act('close');await a.page.reload();await a.quick('calc');
    assert.equal(await a.field('testPrice').inputValue(),'');
    const estimate=(await a.state()).estimates.at(-1);
    assert.equal(estimate.lines.reduce((sum,line)=>sum+line.price,0),16501);
    assert.equal(estimate.lines.reduce((sum,line)=>sum+line.cost,0),15000);
    assert.equal(estimate.client,'C-1005');
  });
  test(`${lang} · refreshed template offers its latest price and preserves the working draft on cancel`,async t=>{
    const a=await scenario(t,lang,width),b=await a.tab();
    await a.quick('newEst');await a.fill('findClient','Ana Torres');
    await a.fill('title','Retained title');await a.fill('item','Keep');await a.fill('price','70');
    await a.$('.qe-templates summary').click();
    const template=a.$('[data-qcopy="E-1004"]');
    assert.match(await template.innerText(),/\$485\.00/);
    await b.go('estimates');await b.act('show:estimates:E-1004');await b.act('editEst:E-1004');
    await b.fill('price','65');await b.next();await b.next();await b.submit();
    await a.page.bringToFront();await a.$('.fin-notice').waitFor();
    assert.match(await template.innerText(),/\$535\.00/);
    await template.click();await a.act('no');
    assert.equal(await a.field('price').inputValue(),'70');
    await template.click();await a.act('yes');
    assert.equal(await a.field('findClient').inputValue(),'Ana Torres');
    assert.equal(await a.field('price').inputValue(),'65.00');
    await a.fits();await a.next();await a.next();
    assert.match(await a.$('.qe-check').innerText(),/\$535\.00/);
    assert.match(await a.$('.qe-check').innerText(),/Ana Torres/);
    assert.equal((await a.state()).estimates.length,4);
  });
}
// Chromium emulated touch with independent CSS viewport sizes. Not real hardware.
for(const [lang,width,height] of [['es',320,568],['en',844,390]]){
  test(`${lang} ${width}×${height} · touch emulation follows the overdue balance into paid`,async t=>{
    const a=await scenario(t,lang,width,height,true);
    assert.equal(await a.page.evaluate(()=>innerWidth),width);
    await a.go('invoices');await a.act('filter:overdue');await a.act('newPay:F-1002');
    await a.fill('value','280.01');await a.submit();
    assert.equal(await a.field('value').getAttribute('aria-invalid'),'true');
    await a.act('finAmount:other');await a.fill('value','100');
    await a.submit();await a.act('no');assert.equal((await a.state()).invoices[1].payments.length,0);
    await a.submit();await a.act('yes');
    assert.ok(await a.$('#dialog .invoice-status .overdue').isVisible());
    assert.ok(await a.$('#dialog .invoice-status .partial').isVisible());
    await a.fits();await a.act('close');
    assert.equal(await a.$('.fin-amount b').innerText(),'$820.00');
    for(const filter of ['open','partial','overdue']){
      await a.act('filter:'+filter);
      assert.equal(await a.$('#results [data-act="show:invoices:F-1002"]').count(),1);
    }
    await a.page.reload();await a.go('invoices');await a.act('filter:partial');
    await a.act('newPay:F-1002');assert.equal(await a.field('value').inputValue(),'180.00');
    await a.submit();await a.act('yes');await a.act('close');await a.act('filter:paid');
    assert.equal(await a.$('#results [data-act="show:invoices:F-1002"]').count(),1);
    assert.equal(await a.$('.fin-amount b').innerText(),'$640.00');
    await a.act('filter:overdue');assert.equal(await a.$('#results .row').count(),0);await a.fits();
    await a.act('clearResults');await a.go('finances');
    assert.equal(await a.$('.fin-amount b').innerText(),'$640.00');
    assert.equal(await a.$('.fin-summary .pair b').last().innerText(),'$2,315.00');
  });
}
test('en · a busy Web Lock times out without losing a contact, then retry saves once',async t=>{
  const a=await scenario(t,'en',1280),b=await a.tab(),before=await a.state();
  await a.quick('newClient');await a.fill('name','Review after busy tab');
  await b.page.evaluate(()=>new Promise(resolve=>{
    navigator.locks.request('luna.review.v2',()=>new Promise(release=>{
      window.releaseLock=release;resolve();
    }));
  }));
  try{
    await a.page.bringToFront();
    await a.$('#form [type=submit]').click();
    assert.equal(await a.$('#dialog').getAttribute('aria-busy'),'true');
    await a.$('.fin-notice').waitFor({timeout:12000});
    assert.match(await a.$('.fin-notice').innerText(),/busy/);
    assert.deepEqual(await a.state(),before);
    assert.equal(await a.field('name').inputValue(),'Review after busy tab');
    assert.ok(await a.field('name').isEditable());
  }finally{await b.page.evaluate(()=>window.releaseLock())}
  await a.submit();
  const after=await a.state();
  assert.equal(after.clients.length,before.clients.length+1);
  assert.equal(after.clients.at(-1).name,'Review after busy tab');
});
test('es · without Web Locks a single-tab recommendation accompanies the usable ledger',async t=>{
  const a=await scenario(t,'es',390);
  const before=await a.state();
  await a.page.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}));
  await a.page.reload();
  assert.match(await a.$('main .warning').first().innerText(),/una sola pestaña/);
  assert.deepEqual(await a.state(),before);
  await a.quick('newClient');await a.fill('name','Una pestaña');await a.submit();
  await a.page.reload();assert.equal((await a.state()).clients.at(-1).name,'Una pestaña');
});
for(const [lang,width] of [['es',320],['en',1280]]){
  test(`${lang} · selected filters stay legible while the pointer is over them`,async t=>{
    const a=await scenario(t,lang,width);
    const legible=async selected=>{
      await selected.hover();
      const samples=await selected.evaluate(async el=>{
        const luminance=rgb=>rgb.slice(0,3).reduce((total,value,i)=>{
          const s=value/255;
          return total+[0.2126,0.7152,0.0722][i]*(s<=0.04045?s/12.92:((s+0.055)/1.055)**2.4);
        },0);
        const parse=color=>color.match(/[\d.]+/g).map(Number);
        const ratios=[];
        for(let i=0;i<6;i++){
          const style=getComputedStyle(el);
          const bg=parse(style.backgroundColor),fg=parse(style.color);
          if(bg[3]===0)return [0];
          const a=luminance(bg),b=luminance(fg);
          ratios.push((Math.max(a,b)+0.05)/(Math.min(a,b)+0.05));
          await new Promise(resolve=>requestAnimationFrame(resolve));
        }
        return ratios;
      });
      assert.ok(samples.every(r=>r>=4.5),JSON.stringify(samples));
    };
    await a.go('invoices');await a.act('filter:partial');await legible(a.$('#app [data-act="filter:partial"]'));
    await a.go('calendar');await a.act('mode:month');await legible(a.$('#app [data-act="mode:month"]'));
    await legible(a.$('.month [aria-pressed=true]'));
    await a.go('finances');await a.act('range:7');await legible(a.$('#app [data-act="range:7"]'));
  });
}
