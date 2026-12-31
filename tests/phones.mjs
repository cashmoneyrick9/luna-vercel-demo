// Run with node --test tests/phones.mjs. Uses Playwright and Chromium already used by everyday.mjs.
import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const {chromium}=createRequire(import.meta.url)('playwright');
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
let browser;
before(async()=>{browser=await chromium.launch({executablePath:process.env.LUNA_CHROMIUM||'/usr/bin/chromium'})});
after(()=>browser?.close());

// Every test uses a new local origin with Luna's synthetic demo records.
async function phone(t,width,height,lang='en'){
 const ctx=await browser.newContext({viewport:{width,height},isMobile:true,hasTouch:true,
   deviceScaleFactor:2,reducedMotion:'reduce',locale:lang+'-US'});
 const errors=[];
 t.after(async()=>{await ctx.close();assert.deepEqual(errors,[])});
 await ctx.route('**/*',r=>r.request().url()==='http://localhost/'?r.fulfill({body:html,contentType:'text/html'}):r.abort());
 const page=await ctx.newPage(),cdp=await ctx.newCDPSession(page);
 page.on('pageerror',err=>errors.push(err.message));
 page.setDefaultTimeout(7500);
 const $=s=>page.locator(s);
 const ready=()=>$('#app[aria-busy=true],#dialog[aria-busy=true]').waitFor({state:'detached'});
 const frames=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(done)))));
 async function tap(key){
   const root=await $('#confirm').isVisible()?'#confirm':await $('#dialog').isVisible()?'#dialog':'#app';
   await $(root+' [data-act="'+key+'"]:visible').first().tap();await ready()
 }
 const pins=()=>$('nav.mobile [data-act^="go:"]').evaluateAll(list=>list.map(e=>e.dataset.act.slice(3)));
 const state=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('luna.review.v2')));
 const prefs=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('luna.layout.2')));
 // clientWidth alone passes even when the browser is showing only part of the layout.
 async function visible(selector,insets={}){
   const results=await $(selector).evaluateAll((elements,safe)=>{
     const v=visualViewport;
     return elements.map(e=>{
       const r=e.getBoundingClientRect(),fail=r.left<v.offsetLeft+(safe.left||0)-1||r.top<v.offsetTop+(safe.top||0)-1||
        r.right>v.offsetLeft+v.width-(safe.right||0)+1||r.bottom>v.offsetTop+v.height-(safe.bottom||0)+1;
       const center=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
       return {control:e.dataset.act||e.name||e.id,fail:fail||!e.contains(center),width:r.width,height:r.height}
     })
   },insets);
   assert.ok(results.length,selector);
   for(const r of results)assert.ok(!r.fail&&r.height>=44&&r.width>=44,JSON.stringify(r))
 }
 await page.goto('http://localhost/');await $('main').waitFor();
 if(await $('html').getAttribute('lang')!==lang)await tap('lang');
 return {page,cdp,$,tap,frames,visible,ready,pins,prefs,state}
}

test('Zoomed phone menu keeps Close, shortcut editing and all destinations on screen',async t=>{
 const {cdp,tap,visible,frames,$}=await phone(t,430,932);
 await tap('settings');await tap('theme:dark');await tap('close');await tap('more');
 await cdp.send('Emulation.setPageScaleFactor',{pageScaleFactor:1.12});await frames();
 assert.ok(await $('#dialog').evaluate(el=>visualViewport.width<innerWidth&&el.scrollWidth<=el.clientWidth));
 await visible('#dialog button');
 await tap('close');await visible('header button:visible,nav.mobile button,.home-tools button');
 await tap('more');await tap('go:jobs');await $('main[data-page=jobs]').waitFor()
});

test('Spanish phone shortcuts can be swapped and replaced without reordering the desktop sidebar',async t=>{
 const {page,tap,pins,prefs,state,$}=await phone(t,320,568,'es');
 const initial=await $('aside nav button').evaluateAll(list=>list.map(e=>e.dataset.act.slice(3)));
 const before=await state(),start=await pins();
 await tap('more');await tap('pins');await tap('pins:slot:0');await tap('pinTo:'+start[3]+':0');
 assert.deepEqual(await pins(),[start[3],start[1],start[2],start[0]]);
 await tap('arrange');await tap('layout:area:nav');await tap('pins:slot:2');await tap('back');
 assert.equal(await $('[data-act="layout:area:nav"]').getAttribute('aria-pressed'),'true');
 await tap('pins:slot:2');await tap('pinTo:jobs:2');await page.reload();await $('main').waitFor();
 assert.deepEqual(await pins(),[start[3],start[1],'jobs',start[0]]);
 assert.deepEqual((await prefs()).nav,initial);
 assert.deepEqual(await state(),before);
 await tap('go:jobs');await $('main[data-page=jobs]').waitFor()
});


test('Small screen touch scrolling reaches the last menu item. Rotation keeps the same sheet and safe edges',async t=>{
 const {page,cdp,$,tap,frames,visible}=await phone(t,320,568,'es');
 await tap('more');
 const body=$('#dialog .body');
 await visible('#dialog button');
 await page.setViewportSize({width:320,height:480});await frames();
 assert.ok(await body.evaluate(el=>el.scrollHeight>el.clientHeight));
 for(let i=0;i<=10;i++){
   await cdp.send('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',touchPoints:[{x:120,y:460-i*22}]});
   await page.evaluate(()=>new Promise(requestAnimationFrame))
 }
 await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 await page.waitForFunction(()=>{const e=document.querySelector('#dialog .body');return e.scrollTop+e.clientHeight>=e.scrollHeight-2});
 await visible('#dialog [data-act=close],.nav-list .quick-grid button');
 await tap('settings');await tap('back');
 const safe={left:55,right:55,top:0,bottom:21};
 await page.setViewportSize({width:932,height:430});
 await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:safe});await frames();
 await visible('#dialog button',safe);
 await tap('close');
 assert.equal(await $('aside').isVisible(),false);
 await visible('header button:visible,nav.mobile button',safe);
 await tap('more');await tap('route');
 await visible('#dialog [data-act=close],#dialog [data-act=back],#dialog select',safe)
});


// Model a browser that only changes visualViewport while the keyboard is up.
// Other tests resize the real layout viewport and use Chromium touch input.
async function keyboard({page,frames},height,top=0){
 await page.evaluate(([height,top])=>{
   for(const [key,n] of Object.entries({height,offsetTop:top})){
     if(height)Object.defineProperty(visualViewport,key,{configurable:true,get:()=>n});
     else delete visualViewport[key]
   }
   visualViewport.dispatchEvent(new Event('resize'))
 },[height,top]);await frames()
}

for(const [w,h,available,offset] of [[320,568,285,0],[844,390,175,90]]){
 test(w+'px · first customer match, last form field and schedule action with a keyboard',async t=>{
   const a=await phone(t,w,h),{$,tap,visible,ready,state}=a;
   await tap('quick');await tap('newVisit');
   await $('[name=findClient]').tap();await keyboard(a,available,offset);
   await $('[name=findClient]').fill('Elena');
   await visible('[name=findClient],[data-pick="0"]');
   await $('[data-pick="0"]').tap();
   await $('[name=title]').fill('Synthetic phone appointment');
   await $('[name=notes]').tap();await $('[name=notes]').fill('Synthetic note');
   await visible('#dialog [data-act=close],[name=notes]');
   await keyboard(a,null);
   await $('[name=date]').fill('2031-07-09');await tap('duration:60');
   const slot=$('[data-slot]').first(),expected=await slot.getAttribute('data-slot');
   await slot.tap();await visible('#form button[type=submit]');
   await $('#form button[type=submit]').tap();await ready();
   const visit=(await state()).visits.find(v=>v.title==='Synthetic phone appointment');
   assert.ok(visit);assert.equal(visit.minutes,60);assert.equal(visit.date,'2031-07-09');assert.equal(visit.time,expected);
   assert.equal(visit.notes,'Synthetic note')
 })
}

test('Week, month and day keep the same selection and offer a route back to dates',async t=>{
 const {page,$,tap,visible}=await phone(t,390,844,'es');
 await tap('go:calendar');await tap('mode:week');
 const days=$('.date-strip.week button');
 assert.equal(await days.count(),7);
 assert.equal(await days.evaluateAll(es=>new Set(es.map(e=>e.getBoundingClientRect().top)).size),1);
 await visible('.date-strip.week button,.agenda-add button');
 const date=await days.last().getAttribute('data-act');await days.last().tap();
 const jump=$('#calendar-date');
 assert.equal(await jump.inputValue(),date.slice(5));
 await visible('.date-strip.week button,.agenda-add button');
 await tap('mode:month');await jump.fill('2030-06-12');await jump.blur();await tap('date:2030-06-15');
 await visible('[data-act=showDates]');await tap('showDates');
 assert.equal(await page.evaluate(()=>document.activeElement.dataset.act),'date:2030-06-15');
 await tap('mode:day');await tap('book:newJob');
 assert.equal(await $('[name=date]').inputValue(),'2030-06-15')
});

test('Document actions stay outside the scrolling invoice and estimate',async t=>{
 const {tap,$,visible,frames}=await phone(t,320,568,'es');
 for(const [kind,id] of [['invoices','F-1001'],['estimates','E-1003']]){
   await tap('more');await tap('go:'+kind);await tap('show:'+kind+':'+id);await tap('document:'+kind+':'+id);
   const body=$('#dialog .body');
   await visible('.doc-actions button');
   await body.evaluate(e=>e.scrollTop=e.scrollHeight);await frames();
   assert.ok(await body.evaluate(e=>e.scrollTop>0&&e.querySelector('.sheet').getBoundingClientRect().bottom<=e.getBoundingClientRect().bottom+1));
   await visible('.doc-actions button');await tap('close')
 }
});

test('Directory search key reaches results and preserves the query on return',async t=>{
 const {$,tap,page,frames}=await phone(t,360,740);
 await tap('more');await tap('go:jobs');
 await $('#query').fill('Elena');await $('#query').press('Enter');await frames();
 assert.ok(await $('#results .row').first().evaluate(e=>e===document.activeElement&&e.getBoundingClientRect().top>=document.querySelector('main').getBoundingClientRect().top));
 await page.keyboard.press('Enter');await $('#dialog[open]').waitFor();await tap('close');
 assert.equal(await $('#query').inputValue(),'Elena')
});


test('Keyboard and discard confirmation preserve a draft on a notched phone',async t=>{
 const a=await phone(t,390,844,'es'),{$,cdp,frames,visible,tap,state}=a;
 const insets={left:0,right:0,top:48,bottom:34};
 await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets});await frames();
 await visible('header button:visible,nav.mobile button',insets);
 const original=await state();
 await tap('quick');await tap('newClient');
 await $('[name=name]').fill('Synthetic Garden View');
 await keyboard(a,365,58);
 await visible('[name=name],#dialog [data-act=close],#form [type=submit]',insets);
 await tap('close');await visible('#confirm button',insets);
 await tap('no');await keyboard(a,null);
 assert.equal(await $('[name=name]').inputValue(),'Synthetic Garden View');
 await tap('close');await tap('yes');assert.deepEqual(await state(),original)
});

test('Pricing remains usable when rotating an active cost entry and transferring to an estimate',async t=>{
 const a=await phone(t,360,740),{page,$,visible,tap,frames,state}=a;
 const initial=await state();
 await tap('quick');await tap('calc');
 await $('[name=supplies]').fill('120.00');await tap('addPart');
 await $('[name=partName1]').fill('Synthetic material');
 await $('[name=partQty1]').fill('3');await $('[name=partUnit1]').fill('10');
 await page.setViewportSize({width:740,height:360});await frames();
 await visible('[name=partUnit1],.fin-use [data-act="finEstimate:target"],#dialog [data-act=close]');
 assert.equal(await $('[name=partUnit1]').inputValue(),'10');
 await tap('finEstimate:target');await page.setViewportSize({width:360,height:740});await frames();
 await visible('[data-qnext],#dialog [data-act=close]');
 assert.equal(await $('.qe-total').innerText(),'$200.00');
 assert.deepEqual(await state(),initial)
});

test('Photo viewer can rename a synthetic image under a landscape keyboard',async t=>{
 const a=await phone(t,667,375),{$,tap,page,frames,visible}=a;
 await tap('more');await tap('go:jobs');await tap('show:jobs:J-1001');
 await $('[data-images-add]:enabled').waitFor();
 const png=await page.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1]);
 await $('.mockups input[type=file]').setInputFiles({name:'Synthetic.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 await $('[data-image-index="0"]').tap();await $('.mockups-view img:visible').waitFor();
 await $('.mockups-controls .btn').first().tap();await $('.mockups-controls input').focus();
 await keyboard(a,180,80);await visible('.mockups-controls input');
 await $('.mockups-controls input').fill('Synthetic patio view');await keyboard(a,null);
 await $('.mockups-controls .primary').tap();await $('#mockups-name').filter({hasText:'Synthetic patio view'}).waitFor();
 await frames();await visible('.mockups-view [data-quit]');await $('.mockups-view [data-quit]').tap();
 assert.equal(await $('[data-image-index="0"]').innerText(),'Synthetic patio view')
});

test('Bigger text and less common shortcut combinations fit the phone width',async t=>{
 const {page,$,frames,visible,tap}=await phone(t,375,667,'es');
 await page.evaluate(()=>localStorage.setItem('luna.layout.2',JSON.stringify({pins:['estimates','calendar','clients','finances']})));
 await page.reload();await $('main').waitFor();
 await page.addStyleTag({content:'body *:not(svg,path){font-size:20px!important}'});await frames();
 await visible('nav.mobile button,header button:visible');await tap('more');
 for(const sel of ['#app','nav.mobile','#dialog','#dialog .body','.nav-list']){
   assert.ok(await $(sel).evaluate(e=>e.scrollWidth<=e.clientWidth+1),sel)
 }
 await visible('#dialog [data-act=close],#dialog [data-act=pins]');
 await tap('pins:finances');await tap('pinTo:finances:0');await visible('nav.mobile button')
});


for(const lang of ['en','es']){
 test(lang+' · pages and common forms fit after repeated portrait and landscape resizes',async t=>{
   const {$,page,tap,frames}=await phone(t,390,844,lang);
   if(lang==='es'){await tap('settings');await tap('theme:dark');await tap('close')}
   async function inspect(label){
     for(const [width,height] of [[320,568],[568,320],[375,667],[932,430],[390,844]]){
       await page.setViewportSize({width,height});await frames();
       const issues=await page.evaluate(()=>{
         const surface=document.querySelector('#dialog[open]')||document.querySelector('#app');
         const problems=[];
         for(const e of [surface,...surface.querySelectorAll('main,header,nav,.box,.body,.dialoghead,.foot,.fin-use,input,select,textarea,button')]){
           if(!e.getClientRects().length||e.closest('[hidden]'))continue;
           const rect=e.getBoundingClientRect();
           if(rect.left< -1||rect.right>visualViewport.width+1)problems.push('outside '+e.outerHTML.slice(0,68));
           if(e.matches('input,select,textarea')){
             if(parseFloat(getComputedStyle(e).fontSize)<16)problems.push('small field text '+e.name)
           }else if(e.scrollWidth>e.clientWidth+1)problems.push('clipped '+e.outerHTML.slice(0,68))
         }
         return problems
       });
       assert.deepEqual(issues,[],lang+' '+label+' '+width+' '+issues.join(', '))
     }
   }
   for(const [name,action] of Object.entries({home:'quick',calendar:'book:newVisit',clients:'newClient',estimates:'newEst',jobs:'newJob',invoices:'newPay',finances:'calc'})){
     await tap('more');await tap('go:'+name);await inspect(name);
     await tap(action);await inspect(action);await tap('close')
   }
   await tap('more');await tap('route');await inspect('route')
 })
}
