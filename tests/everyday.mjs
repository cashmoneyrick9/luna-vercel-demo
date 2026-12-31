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
test('M4 · migrate partial legacy settings, preserve ledger and change only phone pins',async t=>{
 const a=await scenario(t,'en',390,780,true),{page,$,act,state}=a,db=await state();
 const old={widgets:['summary','agenda','nextVisits','pendingTasks'],hidden:['nextVisits'],slim:true,nav:['jobs','calendar','invoices','home','clients','finances','estimates']};
 await page.evaluate(p=>localStorage.setItem('luna.layout.2',JSON.stringify(p)),old);
 await page.reload();
 const cards=()=> $('[data-home-card]').evaluateAll(es=>es.map(e=>e.dataset.homeCard));
 const pins=()=> $('nav.mobile [data-act^="go:"]').evaluateAll(es=>es.map(e=>e.dataset.act.slice(3)));
 assert.deepEqual(await cards(),['summary','agenda','pendingTasks']);assert.deepEqual(await pins(),old.nav.slice(0,4));
 await act('more');await act('pins:estimates');await act('pinTo:estimates:0');
 await act('settings');await act('theme:system');await page.emulateMedia({colorScheme:'dark'});await $('html[data-theme=dark]').waitFor();
 await act('calendarDefault:month');await act('close');await page.reload();
 assert.deepEqual(await pins(),['estimates','calendar','invoices','home']);
 const p=await page.evaluate(()=>JSON.parse(localStorage.getItem('luna.layout.2')));
 assert.deepEqual(p.nav,old.nav);assert.ok(p.slim);assert.deepEqual(await cards(),['summary','agenda','pendingTasks']);
 await act('go:calendar');assert.equal(await $('[data-act="mode:month"]').getAttribute('aria-pressed'),'true');
 await page.emulateMedia({colorScheme:'light'});await $('html[data-theme=light]').waitFor();
 assert.deepEqual(await state(),db)
});
test('M4 · native touch scroll, drag by grip, undo, keyboard move, hide, restore and normal card action',async t=>{
 const {page,$,act,fits}=await scenario(t,'en',390,844,true);
 const c=await page.context().newCDPSession(page);
 async function swipe(x,y,end){
   for(let i=0;i<=10;i++){
    await c.send('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',touchPoints:[{x,y:y+(end-y)*i/10}]});
    await page.evaluate(()=>new Promise(requestAnimationFrame))
   }
   if(end>y)await page.waitForFunction(()=>document.querySelector("[data-place='1'].drop-here"),null,{timeout:1800})
   await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
 }
 const cards=()=> $('[data-home-card]').evaluateAll(es=>es.map(e=>e.dataset.homeCard));
 const initial=await cards();
 await swipe(188,570,250);assert.ok(await $('main').evaluate(e=>e.scrollTop)>0);
 assert.deepEqual(await cards(),initial);
 await $('main').evaluate(e=>e.scrollTop=0);await act('homeEdit');
 await swipe(195,560,350);assert.ok(await $('main').evaluate(e=>e.scrollTop)>0);assert.deepEqual(await cards(),initial);
 await $('main').evaluate(e=>e.scrollTop=0);
 const handle=$('[data-grip="0"]');await handle.scrollIntoViewIfNeeded();
 const r=await handle.boundingBox(),dest=await $('[data-grip="1"]').boundingBox();
 await swipe(Math.round(r.x+15),Math.round(r.y+16),Math.round(Math.min(766,dest.y+26)));
 assert.equal((await cards())[0],'pendingTasks');await act('homeUndo');assert.deepEqual(await cards(),initial);
 await handle.press('ArrowDown');assert.equal((await cards())[0],'pendingTasks');
 await act('hideCard:agenda');await act('restoreCard:agenda');await act('homeEdit');await page.reload();
 assert.equal((await cards())[0],'pendingTasks');await fits();
 await act('go:estimates:pending');await $('main[data-page=estimates]').waitFor()
});
test('M4 · crew hours, fractional materials and private breakdown survive a single-price estimate and invoice',async t=>{
 const {page,quick,fill,act,state,$,field,next,submit,fits}=await scenario(t,'en',390,800,true);
 await quick('calc');await fill('workers','2');await fill('laborHours','3');await fill('cost','25');
 await fill('equipment','20');await fill('misc','10');await act('addPart');
 await fill('partName1','PRIVATE_MULCH');await fill('partQty1','2.5');await fill('partUnit1','28');
 assert.match(await $('#fin-target').innerText(),/333.33/);
 assert.match(await $('#preview').innerText(),/83.33/);await fill('testPrice','225');
 assert.match(await $('#compare .loss').innerText(),/25.00/);await fits();
 await $('.project-context summary').tap();await fill('project','Bed renewal');await field('buyer').selectOption('C-1001');
 await field('presentation').selectOption('single');await act('close');await page.reload();await quick('calc');
 assert.equal(await field('partQty1').inputValue(),'2.5');await act('finEstimate:target');
 assert.equal(await field('title').inputValue(),'Bed renewal');assert.equal(await field('findClient').inputValue(),'Elena Morales');
 await next();await next();assert.doesNotMatch(await $('.qe-check').innerText(),/PRIVATE|250.00|83.33/);await submit();
 const e=(await state()).estimates.at(-1);
 assert.equal(e.bundle,true);assert.equal(e.lines.reduce((n,l)=>n+l.cost,0),25000);
 assert.equal(e.lines.reduce((n,l)=>n+l.price,0),33333);
 await act('mark:accepted:'+e.id);await act('yes');await act('convert:'+e.id);await fill('time','17:31');await submit();
 const j=(await state()).jobs.at(-1);assert.equal(j.plan.other,3000);assert.equal(j.plan.materials,7000);assert.equal(j.plan.labor,15000);
 await act('finish:'+j.id);await act('copy');await field('draftInvoice').check();await submit();await act('yes');await submit();
 const inv=(await state()).invoices.at(-1);
 assert.deepEqual(inv.issuedItems,[{name:'Bed renewal',qty:100,price:33333}]);
 await act('document:invoices:'+inv.id);await fits();
 assert.doesNotMatch(await $('.sheet').innerText(),/PRIVATE|250.00|83.33/);
 assert.match(await $('.sheet').innerText(),/333.33/);
});
test('M4 · one-tap appointment for selected date, duration, and actionable suggestions',async t=>{
 const {go,act,$,field,fill,fits,page}=await scenario(t,'es',320,720,true);
 await go('calendar');await act('mode:month');await $('#calendar-date').fill('2029-03-11');await $('#calendar-date').blur();
 await act('date:2029-03-12');await act('book:newVisit');
 assert.equal(await field('date').inputValue(),'2029-03-12');
 await fill('findClient','Daniel Rivera');await act('duration:60');await fits();
 const b=$('[data-slot]').first(),slot=await b.getAttribute('data-slot');await b.tap();
 assert.equal(await field('minutes').inputValue(),'60');assert.equal(await field('time').inputValue(),slot);
 await page.keyboard.press('Escape');await act('yes')
});
test('M4 · route order and crew filter never move appointments or request external maps',async t=>{
 const {page,$,state,act,field,go,fits}=await scenario(t,'en',320,690,true);
 const fixture=await state(),today=fixture.visits[0].date;
 const jobs=fixture.jobs.filter(j=>j.date===today&&!j.done);
 jobs[0].crew='North';jobs[0].minutes=180;jobs[1].crew='North';
 fixture.clients.find(c=>c.id===jobs[1].client).address='';
 await page.evaluate(d=>localStorage.setItem('luna.review.v2',JSON.stringify(d)),fixture);
 await page.reload();await go('calendar');await act('route');
 assert.match(await $('#route-body').innerText(),/Overlapping stops/);await fits();
 const stops=()=> $('[data-stop]').evaluateAll(es=>es.map(e=>e.dataset.stop));
 const order=await stops();assert.equal(order.length,4);
 await act('later:'+order[0]);assert.equal((await stops())[0],order[1]);
 await act('routeReset');assert.deepEqual(await stops(),order);
 await field('routeCrew').selectOption(':North');assert.equal((await stops()).length,2);
 assert.equal(await $('[data-act="newClient:'+jobs[1].client+'"]').count(),1);
 await act('maps:'+jobs[0].client);
 const address=fixture.clients.find(c=>c.id===jobs[0].client).address;
 const hrefs=await $('#dialog a').evaluateAll(list=>list.map(a=>a.href));
 assert.equal(new URL(hrefs[0]).searchParams.get('destination'),address);
 assert.equal(new URL(hrefs[1]).searchParams.get('daddr'),address);
 await act('back');assert.equal((await stops()).length,2);await act('close');
 assert.deepEqual(await state(),fixture)
});
test('M4 · ID search, linked records and focused return after Back',async t=>{
 const {page,act,$,fits}=await scenario(t,'en',390,740,true);
 await act('find');await $('#find').fill('F1001');await $('#find').press('Enter');
 await $('#dialog[data-entity=invoices]').waitFor();
 await act('show:estimates:E-1002');await fits();await act('show:jobs:J-1001');
 await act('show:invoices:F-1001');await fits();
 for(let i=0;i<4;i++)await act('back');
 assert.equal(await $('#find').inputValue(),'F1001');await act('close')
});
test('M4 · flat labor, overhead and loss comparison with no write until explicit save',async t=>{
 const {quick,state,field,fill,$,act}=await scenario(t,'en',1280);
 const before=await state();await quick('calc');await field('basis').selectOption('flat');
 await fill('flatCost','150');await fill('overheadPct','10');await act('rate:25');
 assert.match(await $('#fin-target').innerText(),/220.00/);
 assert.match(await $('#preview').innerText(),/165.00/);
 await fill('testPrice','130');assert.match(await $('#compare .loss').innerText(),/35.00/);
 await act('finEstimate:test');assert.match(await $('.qe-total').innerText(),/130.00/);
 assert.deepEqual(await state(),before)
});
test('M4 · completed appointment reference survives revision and stays off the public sheet',async t=>{
 const {quick,act,fill,submit,next,$,state,go}=await scenario(t,'en',390);
 await quick('newVisit');await fill('findClient','Ana Torres');await fill('title','Review only');await fill('notes','PRIVATE_CONSULT');await fill('time','17:17');await submit();
 const v=(await state()).visits.at(-1);
 await act('finishVisit:'+v.id);await act('yes');await act('newEst:'+v.client+':'+v.id);
 await fill('title','Spring service');await fill('item','Cleanup');await fill('price','75');await next();await fill('cost','42');await next();await submit();
 const e=(await state()).estimates.at(-1);assert.equal(e.visit,v.id);
 await act('editEst:'+e.id);assert.match(await $('.source-visit').textContent(),/PRIVATE_CONSULT/);
 await fill('price','80');await next();await next();await submit();assert.equal((await state()).estimates.at(-1).visit,v.id);
 await act('show:visits:'+v.id);await act('show:estimates:'+e.id);await act('document:estimates:'+e.id);
 assert.doesNotMatch(await $('.sheet').innerText(),/PRIVATE_CONSULT|42.00|Review only/);
 await act('close');await go('estimates');await $('#query').fill('Spring service');assert.match(await $('[data-act="filter:pending"]').innerText(),/1$/)
});
test('M4 · estimate allocation and historic price comparison remain opt-in',async t=>{
 const {quick,act,fill,field,page,$,state}=await scenario(t,'en',390);
 const before=await state();
 await quick('calc');await fill('supplies','10');await $('.project-context summary').click();
 await field('buyer').selectOption('C-1001');assert.equal(await field('testPrice').inputValue(),'');
 await act('compareJob:J-1004');assert.equal(await field('testPrice').inputValue(),'75.00');
 assert.match(await $('#fin-target').innerText(),/13.33/);
 await act('addPart');await fill('partQty1','0.5');await fill('partUnit1','0.01');await fill('equipment','10');
 await act('finEstimate:target');
 assert.match(await $('.qe-total').innerText(),/26.68/);
 assert.deepEqual(await state(),before)
});
test('M4 · incomplete durations never claim travel time and repeated crew data requires selection',async t=>{
 const {page,quick,act,field,fill,state,$}=await scenario(t,'en',390);
 const d=await state();const j=d.jobs.find(x=>x.id==='J-1004');j.minutes=75;j.crew='Synthetic A';
 await page.evaluate(data=>localStorage.setItem('luna.review.v2',JSON.stringify(data)),d);await page.reload();
 await quick('newJob');await fill('findClient','Elena Morales');await fill('title','Lawn mowing');
 assert.equal(await field('minutes').inputValue(),'');assert.equal(await field('crew').inputValue(),'');
 await act('applyPrior:J-1004');
 assert.equal(await field('minutes').inputValue(),'75');assert.equal(await field('crew').inputValue(),j.crew);
 assert.match(await $('.dc-help').textContent(),/missing|duration|travel/i);assert.deepEqual(await state(),d)
});

test('M4 · changing a route date by keyboard keeps the active segment and leaves the calendar alone',async t=>{
 const {page,go,act,field,$}=await scenario(t,'en',1280);
 await go('calendar');
 const calendarDate=await $('#calendar-date').inputValue();
 await act('route');
 const date=field('routeDate');
 await date.fill('2027-01-05');await date.blur();await date.focus();await page.keyboard.press('Home');
 for(const k of '08172028')await page.keyboard.press(k);
 assert.equal(await date.inputValue(),'2028-08-17');
 await date.fill('');await date.blur();
 assert.equal(await date.inputValue(),'2028-08-17');
 await act('close');
 assert.equal(await $('#calendar-date').inputValue(),calendarDate)
});
