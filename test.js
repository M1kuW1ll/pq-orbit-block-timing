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

// Verify the boundary independently from published coefficients, including
// the draft cap. The interactive code interpolates two unrounded time rows.
const capacityCsv=fs.readFileSync('signature_capacity.csv','utf8').trim().split(/\r?\n/).slice(1).map(l=>l.split(','));
assert.equal(capacityCsv.length,64);
el.reset.click();
let bounds=0;
for(const up of [15,25,50,100]) for(const k of patterns){
  el.capacitySpeed.value=String(up);
  el.capacitySpeed.change();
  el.capacityPattern.value=String(k);
  el.capacityPattern.change();
  assert.equal(+el.catchPattern.value,k);
  assert.equal(+el.catchSpeed.value,up);
  for(const percent of [90,95,99]) for(const sign of [initial.sign,234.11485375,0]) for(const verify of [43,26,0]){
    settings={up,percent,sign,verify};
    el.form.change();
    const active=rows.filter(r=>r.block_pct===percent&&r.upload_mbps===up&&r.kappa===k&&r.signatures===256);
    const display=[...el.capacityBody.innerHTML.matchAll(/<tr>(.*?)<\/tr>/g)].map(m=>
      [...m[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(v=>v[1].replace(/<[^>]+>|,| B/g,'')));
    assert.equal(display.length,4);
    active.forEach((r,i)=>{
      const [sig,n,left8,left16,reserve]=display[i];
      assert.equal(+sig,r.signature_bytes);
      const co=params.fits[r.fit+'_weighted/Local/p90'];
      const at=num=>{
        const bytes=32768+num*r.signature_bytes;
        return r.first_ms+r.import_gap_ms+sign+verify*num/1000+
          8*k*(bytes-r.sample_bytes)/(1000*up)+co.intercept_ms+co.ms_per_kib*bytes/1024;
      };
      for(const [b,goal] of [[+n,3000],[+reserve,2850]]){
        assert(Number.isInteger(b)&&b>=0&&b<=1024);
        assert(at(b)<goal);
        assert(b===1024||at(b+1)>=goal);
        bounds++;
      }
      const spare=x=>x<0?-x+' short':String(x);
      assert.equal(left8,spare(n-256));
      assert.equal(left16,spare(n-512));
      if(percent===95&&sign===initial.sign&&verify===43){
        const fit=r.fit==='tail'?'Primary':'Conservative';
        const entry=capacityCsv.find(row=>+row[0]===up&&+row[1]===k&&+row[2]===+sig&&row[3].startsWith(fit));
        assert(entry);
        const raw=+entry[4];
        assert(at(raw)<3000&&at(raw+1)>=3000);
        assert.equal(+entry[5],+n);
        assert(Math.abs(+entry[6]-at(+n))<0.000001&&Math.abs(+entry[7]-at(+n+1))<0.000001);
        assert.deepEqual(entry.slice(8).map(Number),[n-256,n-512,+reserve]);
      }
    });
  }
}
el.reset.click();
assert.equal(+el.capacitySpeed.value,25);
assert.equal(+el.capacityPattern.value,2);
assert(el.capacityExample.innerHTML.includes('2,998.49 ms'));
assert(el.capacityExample.innerHTML.includes('3,001.23 ms'));
for(const size of ['1894','2200','both']){
  el.capacitySize.value=size;
  el.capacitySize.change();
  assert.equal(el.catchSize.value,size);
  assert.equal(el.headlineSize.value,size);
  assert.equal(el.conclusionSize.value,size);
  assert.equal(el.capacityBody.innerHTML.match(/<tr>/g).length,size==='both'?4:2);
}
assert.equal(bounds,3456);
console.log('Passed '+bounds+' capacity checks, 64 default CSV rows and shared capacity controls.');

// The comparison grid, README and downloadable CSV should agree for every
// uplink and upload pattern, including the capped 100 Mbps case.
const readme=fs.readFileSync('README.md','utf8');
const grouped=new Map();
for(const [speed,k,sig,fit,,n] of capacityCsv){
  const key=[speed,k,sig].join('/');
  if(!grouped.has(key))grouped.set(key,{});
  grouped.get(key)[fit.split(' ')[0]]=Number(n).toLocaleString('en-US');
}
assert.equal(grouped.size,32);
const gridEntries=()=>[...el.capacityGrid.innerHTML.matchAll(
  /data-speed="(\d+)" data-pattern="(\d+)" data-sig="(\d+)" aria-pressed="(true|false)"[^>]+><b>([\d,]+)<\/b> \/ ([\d,]+)/g
)];
let focused;
el.capacityGrid.querySelector=selector=>({focus(){focused=selector;}});
el.reset.click();
assert.equal(gridEntries().length,32);
for(const sig of ['1894','2200'])for(const speed of ['15','25','50','100']){
  const row=[];
  for(const pattern of ['1','2','4','8']){
    const {Primary,Conservative}=grouped.get([speed,pattern,sig].join('/'));
    row.push(Primary+' / '+Conservative);
    const dataset={speed,pattern,sig};
    el.capacityGrid.click({target:{closest:()=>({dataset})}});
    assert.equal(+el.catchSpeed.value,+speed);
    assert.equal(+el.capacityPattern.value,+pattern);
    assert.equal(+el.catchPattern.value,+pattern);
    assert(el.capacitySetting.innerHTML.includes((speed/pattern)+' Mbps'));
    assert(focused.includes('data-speed="'+speed+'"')&&focused.includes('data-sig="'+sig+'"'));
    const picked=gridEntries().filter(r=>r[4]==='true');
    assert.equal(picked.length,2);
    const entry=picked.find(r=>r[1]===speed&&r[2]===pattern&&r[3]===sig);
    assert.deepEqual(entry.slice(5),[Primary,Conservative]);
  }
  assert(readme.includes('| '+Number(sig).toLocaleString('en-US')+' B | '+speed+' Mbps | '+row.join(' | ')+' |'));
}
for(const size of ['1894','2200']){
  el.capacitySize.value=size;
  el.capacitySize.change();
  assert.equal(gridEntries().length,16);
  assert(gridEntries().every(m=>m[3]===size));
}
el.reset.click();
assert(el.capacityGrid.innerHTML.includes('1,024'));
assert(el.capacityConclusion.innerHTML.includes('790, 583, 379 and 219'));
console.log('All 32 interactive speed and upload pairs match the README and both CSV fits.');
