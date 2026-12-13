// Run with node test.js after rebuilding. No browser or network is required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const data = html.match(/id="timingData">(.+?)<\/script>/s)[1];
const {rows, limits, catchup} = JSON.parse(data);
const script = fs.readFileSync('timing_summary.js', 'utf8');
assert(html.includes('<script>' + script + '</script>'));
assert(html.includes('<style>' + fs.readFileSync('timing_summary.css', 'utf8') + '</style>'));
assert.equal(rows.length, 960);
assert.equal(catchup.length, 192);
assert(catchup.every(r => r.attesters === 8192 && r.signatures === 448));
assert.equal(Object.keys(limits).length, 27);

// Supply just the form events and DOM properties used by the standalone report.
const elements = {};
for (const [,id] of html.matchAll(/ id="([^"]+)"/g)) {
  assert(!elements[id], 'Duplicate id ' + id);
  elements[id] = {
    addEventListener(type, listener) { this[type] = listener; },
    classList: { toggle(key, enabled) { this[key] = enabled; } },
    checked: false
  };
}
const patterns = [1,2,4,8];
const choices = patterns.map(value => ({value, checked:true}));
const initial = {up:25, sign:58.877604000000005, verify:43, percent:95};
let settings = {...initial};
const el = elements;
el.patterns.querySelectorAll = () => choices;
el.form.reset = () => { settings = {...initial}; };
el.timingData.textContent = data;
el.bytes.value = '1894';
el.headlineSize.value = el.conclusionSize.value = el.catchSize.value = 'both';
el.catchPattern.value = '2';
Object.defineProperty(el.detailSpeed,'value',{
  get:()=>String(settings.up), set:value=>{settings.up=+value;}
});
vm.runInNewContext(script, {
  document: {getElementById: id => el[id]},
  FormData: class {get(key) {return settings[key];}}
});

for (const [id,element] of Object.entries(el)) {
  if (element.innerHTML) {
    const start = html.split('id="' + id + '"')[1];
    assert(start.slice(start.indexOf('>')+1).startsWith(element.innerHTML + '<'), id);
  }
}
assert(html.includes(':is(#headline,#comparison):not(.expanded) .intermediate{display:none}'));
const visibleRows = (table,body) => [...body.innerHTML.matchAll(/<tr class="([^"]+)"/g)]
  .filter(([,cls]) => table.classList.expanded || !cls.includes('intermediate')).length;
const counts = () => [visibleRows(el.headline,el.headlinebody),visibleRows(el.comparison,el.comparisonbody)];
assert.deepEqual(counts(),[8,8]);
for(const [control,checked,expected] of [
  [el.expandConclusion,true,[8,20]], [el.expand,true,[20,20]],
  [el.expandConclusion,false,[20,8]], [el.expand,false,[8,8]]
]) {
  control.checked = checked;
  control.change();
  assert.deepEqual(counts(),expected);
}

const seats = [8192,10000,12000,14000,16384];
const speeds = [15,25,50];
const cells = element => [...element.innerHTML.matchAll(/<td class="[^"]*">([^<]*)<\/td>/g)].map(m => m[1]);
const seconds = t => (t/1000).toFixed(2);
const summary = times => times.length===1 ? seconds(times[0])+' s'
  : seconds(Math.min(...times))+'–'+seconds(Math.max(...times))+' s';

let checks=0;
for (const percent of [90,95,99]) for (const sign of [initial.sign,234.11485375,0]) for (const verify of [43,26,0]) {
  settings = {...settings,percent,sign,verify};
  const panel=rows.filter(r=>r.block_pct===percent);
  for (const size of ['1894','2200','both']) {
    const control = size==='1894' ? el.headlineSize : el.conclusionSize;
    control.value=size;
    control.change();
    assert.equal(el.headlineSize.value,size);
    assert.equal(el.conclusionSize.value,size);
    assert.equal(el.catchSize.value,size);
    assert.deepEqual(counts(),[8,8]);
    const headline=[], comparison=[];
    for (const n of seats) for (const k of patterns) {
      const atCount=panel.filter(r=>r.attesters===n && r.kappa===k && (size==='both'||r.signature_bytes===+size));
      const totals = (speed,fit) => atCount.filter(r=>r.upload_mbps===speed && (!fit||r.fit===fit))
        .map(r=>r.subtotal_ms+sign+verify*r.signatures/1000);
      for (const speed of speeds) headline.push(summary(totals(speed)));
      for (const fit of ['tail','count']) for (const speed of speeds) comparison.push(summary(totals(speed,fit)));
    }
    assert.deepEqual(cells(el.headlinebody),headline);
    assert.deepEqual(cells(el.comparisonbody),comparison);
    if(size!=='both') {
      const other=size==='1894'?'2,200 B':'1,894 B';
      for (const text of [el.verdict,el.decision,el.primarydecision]) assert(!text.innerHTML.includes(other));
    }
    checks+=headline.length+comparison.length;
  }
}
el.reset.click();
assert.equal(el.catchPattern.value,'2');
assert.equal(+el.catchSpeed.value,25);
assert.deepEqual(cells(el.catchBody),['2.23–2.32 s','2.59–2.79 s',
  '2.83–3.02 s','3.84–4.25 s','2.68–2.85 s','3.53–3.88 s']);
assert(el.catchBody.innerHTML.includes('151–175 ms'));
assert(el.catchBody.innerHTML.includes('313–363 ms'));
const csv=fs.readFileSync('catchup_timings.csv','utf8').trim().split(/\r?\n/).slice(1).map(line=>line.split(','));
assert.equal(csv.length,64);
const params=JSON.parse(fs.readFileSync('data/parameters.json','utf8'));
// Independently compute the time removed by omitting 64 older votes.
for(const up of [15,25,50,100])for(const k of patterns){
  el.catchSpeed.value=String(up);
  el.catchSpeed.change();
  assert.equal(+el.detailSpeed.value,up);
  el.catchPattern.value=String(k);
  el.catchPattern.change();
  for(const size of ['1894','2200','both']){
    el.catchSize.value=size;
    el.catchSize.change();
    const expected=[[],[],[]];
    for(const fit of ['tail','count']){
      const series=[[],[],[]];
      const slope=params.fits[fit+'_weighted/Local/p90'].ms_per_kib;
      for(const sig of [1894,2200]){
        if(size!=='both'&&+size!==sig)continue;
        const same=r=>r.upload_mbps===up && r.kappa===k && r.block_pct===95 && r.fit===fit && r.signature_bytes===sig;
        const ordinary=rows.find(r=>same(r)&&r.signatures===256);
        const full=rows.find(r=>same(r)&&r.signatures===512);
        const core=catchup.find(same);
        assert.equal(core.block_kib,32+448*sig/1024);
        assert.equal(core.reference_slot,full.reference_slot);
        const saved=64*(sig*(k*8/(1000*up)+slope/1024)+0.043);
        const time=r=>r.subtotal_ms+initial.sign+r.signatures*0.043;
        assert(Math.abs(time(full)-time(core)-saved)<1e-6);
        const times=[time(ordinary),time(full),time(core)];
        times.forEach((t,i)=>series[i].push(t));
        const label=fit==='tail'?'Primary propagation fit':'Conservative propagation fit';
        const entry=csv.find(([u,m,b,f])=>+u===up&&+m===k&&+b===sig&&f===label);
        [...times,saved].forEach((value,i)=>assert(Math.abs(value-entry[4+i])<0.000501));
      }
      series.forEach((values,i)=>expected[i].push(summary(values)));
    }
    assert.deepEqual(cells(el.catchBody),expected.flat());
    assert(el.catchConclusion.innerHTML.includes(up+' Mbps and '+k+'×'));
    checks+=6;
  }
}
settings={...settings,up:50,percent:90,verify:0,sign:0};
el.form.change();
assert.equal(+el.catchSpeed.value,50);
assert(el.catchInputs.innerHTML.includes('p90'));
assert(el.catchInputs.innerHTML.includes('0 µs per check'));
el.reset.click();
assert.equal(el.catchPattern.value,'2');
assert.equal(+el.catchSpeed.value,25);
assert(el.verdict.innerHTML.includes('3.18 s'));
assert(el.verdict.innerHTML.includes('2.51–2.65 s'));
assert(el.verdict.innerHTML.includes('2.83 s'));
for(let mask=1;mask<16;mask++) {
  choices.forEach(c=>c.checked=Boolean(mask&c.value));
  el.patterns.change();
  assert.equal(cells(el.timesbody).length,20*choices.filter(c=>c.checked).length);
  assert.deepEqual(counts(),[8,8]);
}
console.log('Passed '+checks+' timing cell checks, all 64 catch-up CSV rows, signature selectors, independent row toggles and all 15 upload filters.');
