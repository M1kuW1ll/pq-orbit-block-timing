// Run with node test.js after rebuilding. No browser or network is required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const data = html.match(/id="timingData">(.+?)<\/script>/s)[1];
const {rows, limits} = JSON.parse(data);
const script = fs.readFileSync('timing_summary.js', 'utf8');
assert(html.includes('<script>' + script + '</script>'));
assert(html.includes('<style>' + fs.readFileSync('timing_summary.css', 'utf8') + '</style>'));
assert.equal(rows.length, 960);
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
el.headlineSize.value = el.conclusionSize.value = 'both';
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
assert(el.verdict.innerHTML.includes('3.18 s'));
assert(el.verdict.innerHTML.includes('2.51–2.65 s'));
assert(el.verdict.innerHTML.includes('2.83 s'));
for(let mask=1;mask<16;mask++) {
  choices.forEach(c=>c.checked=Boolean(mask&c.value));
  el.patterns.change();
  assert.equal(cells(el.timesbody).length,20*choices.filter(c=>c.checked).length);
  assert.deepEqual(counts(),[8,8]);
}
console.log('Passed '+checks+' timing cell checks, signature selectors, independent row toggles and all 15 upload filters.');
