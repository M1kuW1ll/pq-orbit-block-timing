// Run with node test.js after building. No browser, credentials or network required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = path => fs.readFileSync(path, 'utf8');
const csv = path => {
  const [header,...lines] = read(path).trim().split(/\r?\n/);
  const keys = header.split(',');
  return lines.map(line => {
    const fields = line.split(',');
    assert.equal(fields.length,keys.length);
    return Object.fromEntries(keys.map((key,i)=>[key,fields[i]]));
  });
};
const html=read('index.html');
const script=read('timing_summary.js');
const model=JSON.parse(html.match(/id="timingData">(.+?)<\/script>/s)[1]);
const params=JSON.parse(read('data/parameters.json'));
const close=(x,y,eps=1e-7)=>assert(Math.abs(x-y)<eps,x+' vs '+y);
const speeds=[15,25,50,100], patterns=[1,2,4,5,8], fits=['tail','count'];
const counts=[192,352,384,576];
const catchup=csv('catchup_timings.csv');
const capacity=csv('signature_capacity.csv');
const slots=csv('data/sepolia_slots.csv').map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,+v])));
const readme=read('README.md');
const str=ms=>(ms/1000).toFixed(2)+' s';
const allCells=markup=>[...markup.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(m=>m[1].replace(/<[^>]+>/g,'').replace(/&nbsp;/g,' '));
const index=new Map(model.rows.map(r=>[[r.upload_mbps,r.kappa,r.signatures,r.fit,r.block_pct].join('/'),r]));
const fields=['ordinary_192_ms','one_miss_late_core_only_352_ms','one_miss_all_384_ms','two_misses_up_to_576_ms'];
assert.equal(model.rows.length,480);
assert.equal(index.size,480);
assert.equal(catchup.length,40);
assert.equal(capacity.length,40);
assert.equal(slots.length,45986);
assert.equal(model.sig,2264);
assert.equal(model.cap,576);
assert.equal(model.fresh,192);
assert.equal(model.coreOnly,352);
assert.equal(Object.keys(model.limits).length,27);
assert.equal(html.includes('<script>'+script+'</script>'),true);
assert(html.includes('<style>'+read('timing_summary.css')+'</style>'));
assert(!/NaN|undefined|\{\{|id="(?:headlineSize|catchSize|bytes|expand)"/.test(html));
assert(html.includes('6,144 attesters') && html.includes('2,264-byte XMSS signature'));
assert(html.includes('47.2%') && html.includes('0.719 Mbps'));
const ids=[...html.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
assert.equal(ids.length,new Set(ids).size);
for(const [,anchor] of html.matchAll(/href="#([^"]+)"/g))assert(ids.includes(anchor));
const calc=vm.runInNewContext(script.split('// Browser controls')[0]+'\ncalculate');
const defaults=calc(model,model.defaults);
for(const [id,value] of Object.entries(defaults)){
  const start=html.split('id="'+id+'"')[1];
  assert(start.slice(start.indexOf('>')+1).startsWith(value+'<'),id);
}
assert.equal(model.defaults.k,4);
assert.deepEqual(model.patterns,patterns);
assert.deepEqual(model.speeds,speeds);
assert(defaults.lead.includes('25 Mbps with 4×')&&defaults.lead.includes('2.46–2.76 s')&&defaults.lead.includes('3.28–4.16 s'));
assert.deepEqual(allCells(defaults.capacityBody),['318','224','283','204','126','32','126 of 192','32 of 192','2','6','0','64']);
assert.deepEqual(allCells(defaults.catchBody),['2.46 s','2.76 s','3.14 s','3.93 s','3.28 s','4.16 s','4.10 s','5.56 s']);
assert(defaults.catchResult.includes('136 ms') && defaults.catchResult.includes('233 ms'));
assert(defaults.decision.includes('1×, 2×, 4× and 5×'));
assert.equal(allCells(defaults.comparisonbody).length,20);
assert(defaults.decision.includes('exceeds 3 s for every upload pattern'));
const five=calc(model,{...model.defaults,k:5});
assert.deepEqual(allCells(five.capacityBody),['270','203','240','184','78','11','78 of 192','11 of 192','3','18','0','148']);
assert.deepEqual(allCells(five.catchBody),['2.61 s','2.91 s','3.41 s','4.19 s','3.57 s','4.45 s','4.53 s','5.98 s']);
assert(five.capacitySetting.includes('5 Mbps to the first peer'));
const two=calc(model,{...model.defaults,k:2});
assert.deepEqual(allCells(two.capacityBody),['489','284','436','258','297','92','192 of 192','92 of 192','1','3','0','0']);
assert.deepEqual(allCells(two.catchBody),['2.16 s','2.46 s','2.61 s','3.40 s','2.70 s','3.58 s','3.24 s','4.70 s']);
for(const id of ['catchPattern','capacityPattern']){
  const options=html.split('id="'+id+'">')[1].split('</select>')[0];
  assert.deepEqual([...options.matchAll(/<option value="(\d+)"/g)].map(m=>+m[1]),patterns);
  assert.deepEqual([...options.matchAll(/value="(\d+)" selected/g)].map(m=>+m[1]),[4]);
}
const clientSection=html.split('<section id="clients">')[1].split('</section>')[0];
assert(html.includes('href="#clients"')&&clientSection.includes('GossipSub'));
for(const [client,target,repo] of [['Lighthouse',5,'sigp/lighthouse'],['Prysm',8,'OffchainLabs/prysm'],
  ['Teku',8,'Consensys/teku'],['Lodestar',8,'ChainSafe/lodestar']]){
  const row=clientSection.split('<tr>').find(line=>line.includes('>'+client+'</a>')).split('</tr>')[0];
  assert(row.includes('github.com/'+repo+'/blob/'));
  assert(row.includes('>'+target+'</a>'));
  assert([...row.matchAll(/\/blob\/[a-f0-9]{40}\/[^"]+#L\d+-L\d+/g)].length>=3);
}
const short=calc(model,{...model.defaults,k:8});
assert.deepEqual(allCells(short.capacityBody).slice(-4),['Cannot clear','Cannot clear','—','—']);
const find=(data,u,k,label)=>data.find(r=>+r.upload_mbps===u&&+r.upload_multiplier===k&&r.propagation===label);

// Recompute each selected rank from the raw observation pairs using a full-sized block.
let checked=0, bounds=0;
for(const u of speeds) {
  const published=[];
  for(const k of patterns){
    const budgets=[];
    const ordered=slots.map(s=>({s,t:s.first_ms+s.rank_gap_ms+
          8*k*(32768+192*2264-s.size_bytes)/(1000*u)})).sort((a,b)=>a.t-b.t);
    for(const p of [90,95,99]){
      const {s}=ordered[Math.ceil(slots.length*p/100)-1];
      for(const sign of [0,params.crypto.prepared_key_signing_ms.p50_ms,params.crypto.prepared_key_signing_ms.p95_ms]){
        for(const verify of [0,26,43]){
          const view=calc(model,{up:u,k,percent:p,sign,verify,scenario:192});
          const displayed=allCells(view.capacityBody);
          const afterMiss=allCells(view.catchBody);
          assert.equal(displayed.length,12);
          assert.equal(afterMiss.length,8);
          assert(!/undefined|NaN/.test(Object.values(view).join('')));
          for(const [i,fit] of fits.entries()){
            const line=params.fits[fit+'_weighted/Local/p90'];
            const at=n=>{
              const bytes=32768+n*2264;
              return s.first_ms+s.rank_gap_ms+8*k*(bytes-s.size_bytes)/(1000*u)+
                line.intercept_ms+line.ms_per_kib*bytes/1024+sign+verify*n/1000;
            };
            for(const [j,n] of counts.entries()){
              const r=index.get([u,k,n,fit,p].join('/'));
              assert.equal(r.attesters,6144);
              assert.equal(r.signature_bytes,2264);
              assert.equal(r.block_kib,32+n*2264/1024);
              assert.equal(r.first_ms+r.import_gap_ms-8*k*r.sample_bytes/(1000*u),
                           s.first_ms+s.rank_gap_ms-8*k*s.size_bytes/(1000*u));
              close(r.subtotal_ms+sign+n*verify/1000,at(n));
              assert.equal(afterMiss[j*2+i],str(at(n)));
              checked++;
            }
            for(const [j,deadline] of [3000,2850].entries()){
              const n=+displayed[j*2+i];
              assert(Number.isInteger(n)&&n>=0&&n<=576);
              assert(at(n)<deadline);
              assert(n===576||at(n+1)>=deadline);
              bounds++;
            }
            const b=+displayed[i], spare=b-192;
            assert.equal(displayed[4+i],spare<0?-spare+' short':String(spare));
            assert.equal(displayed[6+i],Math.max(0,Math.min(spare,192))+' of 192');
            assert.equal(displayed[8+i],spare>0?String(Math.ceil(192/spare)):'Cannot clear');
            assert.equal(displayed[10+i],spare<0?'—':String(Math.max(0,192-4*spare)));
            if(p===95 && sign===model.defaults.sign && verify===43){
              budgets.push(b);
              const label=model.fits[fit];
              const c=find(catchup,u,k,label), d=find(capacity,u,k,label);
              assert.equal(+c.signature_bytes,2264);
              assert.equal(+d.signature_bytes,2264);
              counts.forEach((n,j)=>close(at(n),+c[fields[j]],0.000501));
              close(at(384)-at(352),+c.modeled_saving_ms,0.000501);
              const raw=+d.timing_only_max;
              assert(at(raw)<3000 && at(raw+1)>=3000);
              assert.equal(+d.max_signatures,b);
              assert.equal(+d.max_with_150ms_reserve,+displayed[2+i]);
              assert.equal(+d.spare_after_192,spare);
              assert.equal(+d.spare_after_384,b-384);
              assert.equal(d.blocks_to_clear_one_miss,spare>0?String(Math.ceil(192/spare)):'');
              assert.equal(d.min_older_votes_losing_source,spare<0?'':String(Math.max(0,192-4*spare)));
              close(at(b),+d.import_ms_at_max,0.000001);
              close(at(b+1),+d.import_ms_at_max_plus_one,0.000001);
            }
          }
        }
      }
    }
    published.push(budgets.join(' / '));
  }
  assert(readme.includes('| '+u+' Mbps | '+published.join(' | ')+' |'));
}
assert.equal(checked,4320);
assert.equal(bounds,2160);
for(const scenario of [192,384,576]){
  const view=calc(model,{...model.defaults,scenario});
  const visible=allCells(view.headlinebody);
  const grid=allCells(view.capacityGrid);
  let i=0;
  for(const k of patterns)for(const speed of speeds){
    const ts=fits.map(f=>+find(catchup,speed,k,model.fits[f])[fields[counts.indexOf(scenario)]]);
    const expected=str(Math.min(...ts)).slice(0,-2)+'–'+str(Math.max(...ts));
    assert.equal(visible[i++],expected);
  }
  assert.equal(visible.length,20);
  assert.equal(grid.length,20);
  i=0;
  for(const speed of speeds)for(const k of patterns){
    assert.equal(grid[i++],fits.map(f=>find(capacity,speed,k,model.fits[f]).max_signatures).join(' / '));
  }
}
for(const [i,field] of fields.entries()){
  const values=patterns.map(k=>{
    const times=fits.map(f=>+find(catchup,25,k,model.fits[f])[field]);
    return str(times[0]).slice(0,-2)+'–'+str(times[1]);
  });
  const row=readme.split('\n').find(line=>line.startsWith('| ')&&line.includes('| '+(i===3?'Up to ':'')+counts[i]+(i===1?' on average':'')+' |'));
  assert(row&&row.includes(values.join(' | ')),'README timings for '+counts[i]);
}
console.log('Passed '+checked+' timing cells, '+bounds+' strict deadline checks, both CSVs, the README grid and all three headline scenarios.');
