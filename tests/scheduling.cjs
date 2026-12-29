// Run node --test tests/scheduling.cjs with jsdom@25 available. No network or real records.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM, VirtualConsole} = require('jsdom');
const html = require('node:fs').readFileSync(require.resolve('../index.html'), 'utf8');
const key = 'luna.review.v2';
function setup(t, lang, saved) {
  const errors = [];
  const log = new VirtualConsole().on('jsdomError',e=>errors.push(e.message)).on('error',e=>errors.push(String(e)));
  const {window:w} = new JSDOM(html, {
    url:'https://demo.invalid/', runScripts:'dangerously', virtualConsole:log,
    beforeParse(w) {
      w.structuredClone=structuredClone;
      w.scrollTo=w.HTMLElement.prototype.scrollIntoView=()=>{};
      w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
      w.HTMLDialogElement.prototype.close=function(){this.open=false};
      w.HTMLCanvasElement.prototype.getContext=()=>null;
      if (saved) w.localStorage.setItem(key,saved);
    }
  });
  t.after(()=>{w.close();assert.deepEqual(errors,[])});
  const $=s=>w.document.querySelector(s);
  const state=()=>w.localStorage.getItem(key);
  const db=()=>JSON.parse(state());
  const field=k=>$('#form').elements[k];
  function click(a) {
    const root=$('#confirm').open?'#confirm':$('#dialog').open?'#dialog':'#app';
    const el=$(root+' [data-act="'+a+'"]');
    assert.ok(el,'Missing '+a);
    el.click();
  }
  function fill(k,v) {
    const input=field(k);
    assert.ok(!input.disabled,'Inactive field '+k);
    input.value=v;
    input.dispatchEvent(new w.Event('input',{bubbles:true}));
  }
  function submit(){ $('#form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true})) }
  if(lang!==db().lang){click('settings');click('lang');click('close')}
  function start(type, select=true) {
    const job=type==='jobs', ref=db()[type].find(x=>x.id===(job?'J-1005':'A-1001'));
    const contact=db().clients.find(c=>c.id===ref.client);
    click('quick');click(job?'newJob':'newVisit');
    fill('findClient',contact.name);
    if(select)$('[data-pick="0"]').click();
    fill('title',ref.title[lang]);fill('date',ref.date);fill('time',ref.time);
    fill('notes','Draft · café');fill('minutes',25);
    if(job)fill('price','567.23');
    return {ref,contact};
  }
  return {w,$,state,db,field,click,fill,submit,start};
}
const conflict=/Possible scheduling conflict|Posible cruce de horario/i;
const duplicate=/already has this service|Ya existe este servicio/i;
for(const lang of ['en','es']) {
  for(const type of ['jobs','visits']) {
    const label=lang+' '+type+' · ';
    test(label+'only the active contact determines the warning, cancellation writes nothing',t=>{
      const {w,$,state,db,field,click,fill,submit,start}=setup(t,lang);
      const before=state(), prior=db();
      const {ref,contact}=start(type);
      const message=()=>$('[data-planner] .dc-alert').textContent;
      assert.match(message(),duplicate);
      submit();assert.ok(!$('#confirm').open);
      click('inline');fill('inlineName','Test new customer');fill('inlineAddress','Sample street');
      assert.match(message(),conflict);
      assert.ok(message().includes(ref.id));
      assert.ok(field('findClient').disabled && field('client').disabled);
      assert.ok(field('findClient').closest('[hidden]'));
      assert.equal(new w.FormData($('#form')).has('client'),false);
      assert.equal($('#error').textContent,'');
      click('inline:existing');
      assert.equal(field('client').value,contact.id);
      assert.equal(field('findClient').value,contact.name);
      assert.ok(field('inlineName').disabled);
      assert.match(message(),duplicate);
      submit();assert.ok(!$('#confirm').open);
      click('inline');
      assert.equal(field('inlineAddress').value,'Sample street');
      assert.equal(field('title').value,ref.title[lang]);
      assert.equal(field('time').value,ref.time);
      assert.equal(field('notes').value,'Draft · café');
      if(type==='jobs')assert.equal(field('price').value,'567.23');
      submit();assert.ok($('#confirm').open);
      assert.match($('#confirm').textContent,conflict);
      click('no');assert.equal(state(),before);
      assert.equal(field('inlineName').value,'Test new customer');
      submit();click('yes');
      assert.equal(db().clients.length,prior.clients.length+1);
      assert.equal(db()[type].length,prior[type].length+1);
      const saved=setup(t,lang,state()).db();
      assert.equal(saved[type].at(-1).client,saved.clients.at(-1).id);
      assert.equal(saved.clients.at(-1).name,'Test new customer');
      assert.equal(saved[type].at(-1).notes,'Draft · café');
    });

    test(label+'unique exact typed name agrees with submit and typing a partial name clears it',t=>{
      const {$,state,fill,submit,start}=setup(t,lang);
      const before=state(),{contact}=start(type,false);
      assert.match($('.dc-alert').textContent,duplicate);
      assert.ok($('#selection').textContent.includes(contact.id));
      submit();assert.equal(state(),before);assert.ok(!$('#confirm').open);
      fill('findClient',contact.name.slice(0,4));
      assert.match($('.dc-alert').textContent,conflict);
      submit();assert.ok(!$('#confirm').open);
      assert.equal(state(),before);
    });

    test(label+'use an existing match from New without leaving the editor or creating a contact',t=>{
      const {w,$,state,field,click,fill,submit,start,db}=setup(t,lang);
      const before=state(),prior=db();
      start(type);
      click('inline');fill('inlineName','Clara');
      const choice=$('[data-pick="0"]');
      assert.match(choice.textContent,lang==='es'?/Usar este cliente/:/Use this customer/);
      if(lang==='en')choice.click();
      else for(const key of ['ArrowDown','Enter'])field('inlineName').dispatchEvent(new w.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
      assert.equal(state(),before);assert.ok(!$('#confirm').open);
      assert.equal(field('client').value,'C-1009');
      assert.ok(!field('client').disabled&&field('inlineName').disabled);
      assert.equal(field('notes').value,'Draft · café');
      assert.match($('.dc-alert').textContent,conflict);
      submit();click('yes');
      assert.equal(db().clients.length,prior.clients.length);
      assert.equal(db()[type].at(-1).client,'C-1009');
    });

    test(label+'an exact inline duplicate offers a safe in-place recovery',t=>{
      const {$,state,field,click,fill,submit,start}=setup(t,lang);
      const before=state(),{contact}=start(type);
      click('inline');fill('inlineName',contact.name);
      submit();assert.equal(state(),before);assert.ok(!$('#confirm').open);
      assert.ok($('#error').textContent.includes(contact.id));
      click('useCustomer:'+contact.id);
      assert.equal(field('client').value,contact.id);
      assert.match($('.dc-alert').textContent,duplicate);
      assert.equal($('#error').textContent,'');
      assert.equal(state(),before);
      click('close');click('yes');assert.equal(state(),before);
    });
  }
  test(lang+' · a later recurring conflict is preserved across switches',t=>{
    const {state,$,field,db,click,fill,submit,start}=setup(t,lang);
    const before=state(),prior=db(),{ref}=start('jobs');
    const earlier=new Date(ref.date+'T12:00:00Z');
    earlier.setUTCDate(earlier.getUTCDate()-14);
    fill('date',earlier.toISOString().slice(0,10));fill('repeat',14);fill('count',2);
    assert.match($('.dc-alert').textContent,duplicate);
    click('inline');fill('inlineName','Sample recurring');
    assert.match($('.dc-alert').textContent,conflict);
    submit();click('no');assert.equal(state(),before);
    assert.equal(field('count').value,'2');
    submit();click('yes');
    const after=db();
    assert.equal(after.clients.length,prior.clients.length+1);
    assert.equal(after.jobs.length,prior.jobs.length+2);
    assert.ok(after.jobs.slice(-2).every(j=>j.client===after.clients.at(-1).id));
    assert.equal(after.jobs.at(-1).date,ref.date);
  });

  test(lang+' · ambiguous names are never chosen automatically',t=>{
    const data=setup(t,lang).db();
    const first=data.clients.find(c=>c.id==='C-1001');
    data.clients.push({...first,id:'C-1011',address:'Another sample street'});
    const {$,state,field,start,submit}=setup(t,lang,JSON.stringify(data));
    const before=state();
    start('jobs',false);
    assert.equal(field('client').value,'');assert.match($('.dc-alert').textContent,conflict);
    submit();assert.ok(!$('#confirm').open);assert.equal(state(),before);
    assert.match($('#error').textContent,/Select a customer|Selecciona un cliente/);
  });
}

for(const lang of ['en','es']){
  test(lang+' · a phone match can be reused and a typed contact can be recovered later',t=>{
    const {state,field,click,fill,submit,start,db,$}=setup(t,lang);
    const before=state(),contact=db().clients.find(c=>c.id==='C-1009');
    start('visits');
    click('inline');fill('inlineName','A draft name');fill('inlinePhone',contact.phone.replace(/\D/g,''));
    submit();
    assert.equal(state(),before);
    click('useCustomer:'+contact.id);
    assert.equal(field('client').value,contact.id);
    assert.equal(field('findClient').value,contact.name);
    assert.equal($('[data-act="inline:existing"]').getAttribute('aria-pressed'),'true');
    click('inline');
    assert.equal(field('inlineName').value,'A draft name');
    assert.equal(field('inlinePhone').value,contact.phone.replace(/\D/g,''));
    assert.equal($('[data-act="inline"]').getAttribute('aria-pressed'),'true');
    click('close');click('no');
    assert.equal(field('notes').value,'Draft · café');
    click('close');click('yes');
    assert.equal(state(),before);
  });

  test(lang+' · same crew overlaps, adjacent slots and a different crew stay available',t=>{
    const data=setup(t,lang).db();
    Object.assign(data.jobs.find(x=>x.id==='J-1005'),{crew:'North',minutes:60});
    const {$,click,fill,start}=setup(t,lang,JSON.stringify(data));
    start('jobs');
    click('inline');fill('inlineName','Another customer');fill('crew','North');
    fill('time','08:30');assert.match($('.dc-alert').textContent,conflict);
    fill('time','09:00');assert.equal($('.dc-alert'),null);
    fill('time','08:30');fill('crew','South');assert.equal($('.dc-alert'),null);
    click('inline:existing');fill('time','08:00');assert.match($('.dc-alert').textContent,duplicate);
    $('button[data-slot]').click();assert.equal($('.dc-alert'),null);
  });

  test(lang+' · opening a job from a contact keeps that selection across customer changes',t=>{
    const {click,field,fill,submit,state,$}=setup(t,lang);
    const before=state();
    click('go:clients');click('show:clients:C-1001');click('newJob:C-1001');
    assert.equal(field('client').value,'C-1001');
    assert.match($('#selection').textContent,/C-1001/);
    click('inline');fill('inlineName','Sample');
    click('inline:existing');
    assert.equal(field('client').value,'C-1001');
    fill('findClient','');fill('title','Sample job');fill('price','135');
    submit();assert.equal(state(),before);
    assert.equal(field('client').value,'');
    assert.ok(field('findClient').getAttribute('aria-invalid'));
  });
}

for(const lang of ['en','es']){
  test(lang+' · show every conflicting contact with its match reason before choosing',t=>{
    const {click,fill,field,start,state,$,db,submit}=setup(t,lang);
    const before=state();
    start('jobs');click('inline');
    fill('inlineName','Daniel Rivera');
    fill('inlinePhone',db().clients.find(c=>c.id==='C-1001').phone);
    submit();
    const msg=$('#error').textContent;
    for(const part of ['Elena Morales','Daniel Rivera','C-1001','C-1002','555-0100'])assert.ok(msg.includes(part),part);
    assert.match(msg,lang==='es'?/nombre/i:/name/i);
    assert.match(msg,lang==='es'?/teléfono/i:/phone/i);
    assert.equal($('#error').querySelectorAll('button').length,2);
    assert.equal(state(),before);
    click('useCustomer:C-1002');
    assert.equal(field('client').value,'C-1002');
    assert.equal(field('findClient').value,'Daniel Rivera');
    assert.equal(field('notes').value,'Draft · café');
    assert.equal(state(),before);
  });

  test(lang+' · switching modes alone does not mark a blank draft as changed',t=>{
    const {click,state,$}=setup(t,lang);
    const before=state();
    click('quick');click('newJob');
    click('inline');click('inline:existing');click('close');
    assert.ok(!$('#confirm').open);
    assert.ok(!$('#dialog').open);
    assert.equal(state(),before);
  });
}
