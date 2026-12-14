// All timing and break-even inputs are embedded in this file.
const fmt=n=>n.toLocaleString('en-US');
const ms=n=>n.toLocaleString('en-US',{minimumFractionDigits:1,maximumFractionDigits:1})+' ms';
const sec=t=>(t/1000).toFixed(2)+' s';
const band=([a,b])=>sec(a).replace(' s','')+'–'+sec(b);
const seats=[8192,10000,12000,14000,16384], speeds=[15,25,50];
const names={tail:'primary propagation fit',count:'conservative propagation fit'}, fits=Object.keys(names);
const allPatterns=[1,2,4,8];
const title=fit=>names[fit][0].toUpperCase()+names[fit].slice(1);
const list=arr=>arr.length<3?arr.join(' and '):arr.slice(0,-1).join(', ')+' and '+arr[arr.length-1];
const patterns=ks=>list(ks.map(k=>k+'×'));
const at=t=>sec(t)==='3.00 s';
const style=vals=>vals.some(at)?'edge':Math.min(...vals)>=3000?'late':Math.max(...vals)>=3000?'straddle':'';
const cell=vals=>'<td class="'+style(vals)+'">'+(vals.length===1?sec(vals[0]):band(vals))+'</td>';
const copies=k=>k<=0?'None':k<1?'&lt;1×':k.toFixed(1)+'×';
const copyPair=(a,b)=>a<=0?'None':a<1&&b>0?'&lt;1×':copies(a)+' / '+copies(b);
const margin=t=>at(t)?'at deadline':(t>3000?'−':'+')+fmt(Math.round(Math.abs(3000-t)))+' ms';
function calculate(model,{up:u,percent:p,sign:x,verify:v,bytes:s,ks,size="both",catchPattern=2}){
  const view={};
  const label=patterns(ks);
  const active=model.rows.filter(r=>r.block_pct===p);
  const limits=model.limits[[p,x,v].join('/')];
  const total=r=>r.subtotal_ms+x+v*r.signatures/1000;
  const values=(n,speed,k,fit)=>active.filter(r=>r.kappa===k&&r.upload_mbps===speed&&r.attesters===n&&(!fit||r.fit===fit)).map(total);
  const limit=(n,fit,speed)=>limits[n][fit].map(t=>t*speed);
  const bothSizes=size==='both';
  const sizeName=bothSizes?'both signature sizes':fmt(+size)+' B';
  const include=r=>bothSizes||r.signature_bytes===+size;
  const cases=(n,speed,k,fit)=>active.filter(r=>r.kappa===k&&r.upload_mbps===speed&&r.attesters===n&&(!fit||r.fit===fit)&&include(r));
  const selectedTimes=(n,speed,k,fit)=>cases(n,speed,k,fit).map(total);
  const timeRange=(n,speed,k)=>{
    const times=selectedTimes(n,speed,k);
    return [Math.min(...times),Math.max(...times)];
  };
  const timingRows=(patterns,columns)=>seats.map(n=>patterns.map((k,i)=>
    '<tr class="'+(i?'subrow':'first')+([8192,16384].includes(n)?'':' intermediate')+'">'+
    (i?'':'<th scope="rowgroup" rowspan="'+patterns.length+'">'+fmt(n)+'</th>')+
    '<th scope="row">'+k+'×</th>'+columns(n,k)+'</tr>'
  ).join('')).join('');
  view.headlinebody=timingRows(allPatterns,(n,k)=>speeds.map(speed=>cell(timeRange(n,speed,k))).join(''));
  const before=t=>t<3000&&!at(t);
  const key=' Orange means all displayed estimates in a cell exceed 3 s. Underlining marks a range that crosses 3 s. Yellow marks the deadline at the displayed precision.';
  view.headlinekey=(bothSizes?'Each range spans both propagation fits and both signature sizes (1,894 and 2,200 B).':'Each range spans the two propagation fits with '+sizeName+' signatures.')+key;
  view.comparisonkey=bothSizes?'Each range runs from 1,894 to 2,200 B per signature.'+key:
    'Each cell shows the import time for '+sizeName+' signatures. Orange means over 3 s. Yellow means at the deadline.';
  const summary=n=>{
    const good=[],late=[],mixed=[];
    for(const k of allPatterns){
      const rows=cases(n,25,k);
      const passes=rows.filter(r=>before(total(r)));
      const misses=rows.filter(r=>total(r)>3000&&!at(total(r)));
      if(passes.length===rows.length){good.push(k);continue;}
      if(misses.length===rows.length){late.push(k);continue;}
      const lead='At '+k+'×, ';
      if(rows.some(r=>at(total(r)))){
        const r=rows.find(r=>at(total(r)));
        mixed.push(lead+'the '+names[r.fit]+' with '+fmt(r.signature_bytes)+' B is at the deadline.');
        continue;
      }
      const exceptional=passes.length===1?passes:misses.length===1?misses:passes;
      const first=exceptional[0];
      const sizes=new Set(exceptional.map(r=>r.signature_bytes));
      const sameFit=exceptional.every(r=>r.fit===first.fit);
      const who=sameFit?'the '+names[first.fit]+(bothSizes&&sizes.size===1?' with '+fmt(first.signature_bytes)+' B':''):
        'the '+fmt(first.signature_bytes)+' B signature size';
      const times=exceptional.map(total);
      const time=times.length===1?sec(times[0]):band([Math.min(...times),Math.max(...times)]);
      mixed.push(lead+'only '+who+(exceptional===misses?' exceeds':' stays below')+' 3 s ('+time+').');
    }
    const all=bothSizes?'All four estimates':'Both estimates';
    const sentences=[];
    if(good.length)sentences.push(all+' stay below 3 s at '+patterns(good)+'.');
    sentences.push(...mixed);
    if(late.length)sentences.push(all+' exceed 3 s at '+patterns(late)+'.');
    return '<p class="verdictrow"><strong>'+fmt(n)+' attesters</strong><span>'+sentences.join(' ')+'</span></p>';
  };
  view.verdict='<strong>Which blocks finish importing before 3 seconds at 25 Mbps?</strong>'+summary(8192)+summary(16384);
  view.copybody=seats.map(n=>fits.map((fit,i)=>
    '<tr class="'+(i?'second':'first')+([8192,16384].includes(n)?'':' intermediate')+'">'+
    (i?'':'<th scope="rowgroup" rowspan="2">'+fmt(n)+'</th>')+
    '<th scope="row" class="'+(fit==='tail'?'primary':'conservative')+'">'+title(fit)+'</th>'+
    speeds.map(speed=>{
      const [a,b]=limit(n,fit,speed);
      return '<td class="'+(a<1?'late':b<1?'straddle':'')+'">'+copyPair(a,b)+'</td>';
    }).join('')+'</tr>').join('')).join('');
  view.baseline='Sepolia p'+p+' first gossip and import gap · typical propagation · '+ms(x)+' extra proposer signing · '+v+' µs per check';
  const explain=(n,fit)=>{
    const [a,b]=limit(n,fit,25);
    if(a<=0) return 'the '+names[fit]+' leaves no time for extra upload';
    if(a<1) return 'the '+names[fit]+' cannot accommodate even one copy with either size';
    return 'the '+names[fit]+' allows about '+copies(a)+' with 1,894 B and '+copies(b)+' with 2,200 B';
  };
  view.copyexample='<strong>At 25 Mbps with 8,192 attesters,</strong> '+explain(8192,'count')+'. At 16,384, '+explain(16384,'count')+', while '+explain(16384,'tail')+'.';
  // One missed proposal. The 512-signature case has the same bytes and
  // verification work as an ordinary block at 16,384 seats.
  const coreRows=model.catchup.filter(r=>r.upload_mbps===u&&r.block_pct===p&&
    r.kappa===catchPattern&&include(r));
  const catchRows=fits.map(fit=>{
    const ordinary=selectedTimes(8192,u,catchPattern,fit);
    const full=cases(16384,u,catchPattern,fit);
    const reduced=full.map(r=>coreRows.find(c=>c.fit===fit&&c.signature_bytes===r.signature_bytes));
    return {ordinary,full:full.map(total),reduced:reduced.map(total),
      saved:full.map((r,i)=>total(r)-total(reduced[i]))};
  });
  const saveRange=xs=>[...new Set(xs.map(Math.round))].join('–')+' ms';
  const catchRow=(name,q,field)=>'<tr><th scope="row">'+name+'<small>'+q+' signatures</small></th>'+
    catchRows.map(r=>cell(r[field])).join('')+'</tr>';
  view.catchBody=catchRow('Ordinary block',256,'ordinary')+
    catchRow('Fresh + all older votes',512,'full')+catchRow('Fresh + older Core votes',448,'reduced')+
    '<tr class="saving"><th scope="row">Time saved after a miss</th>'+
    catchRows.map(r=>'<td>'+saveRange(r.saved)+'</td>').join('')+'</tr>';
  const result=i=>{
    const times=catchRows[i].reduced;
    if(times.some(at))return 'reaches the 3 s boundary';
    if(times.every(before))return 'stays under 3 s';
    if(times.every(t=>t>3000))return 'exceeds 3 s';
    return 'stays under 3 s only at 1,894 B';
  };
  const setting=u+' Mbps and '+catchPattern+'×';
  // The fixed-setting slope is shared by every observation, so the percentile
  // remains affine. Keep full precision even if both adjacent times round to 3.00 s.
  const budgetRows=(speed,k)=>fits.flatMap(fit=>{
    const full=cases(16384,speed,k,fit);
    return cases(8192,speed,k,fit).map(r=>{
      const paired=full.find(t=>t.signature_bytes===r.signature_bytes);
      const step=(total(paired)-total(r))/256;
      const atCount=n=>total(r)+(n-256)*step;
      const budget=deadline=>Math.min(1024,Math.max(0,Math.ceil((deadline-atCount(0))/step)-1));
      return {fit,sig:r.signature_bytes,atCount,n:budget(3000),reserve:budget(2850)};
    });
  });
  const uplinks=[...speeds,100];
  const grid=new Map(uplinks.map(speed=>[speed,new Map(allPatterns.map(k=>[k,budgetRows(speed,k)]))]));
  const capacities=grid.get(u).get(catchPattern);
  const signatures=capacities.filter(r=>r.fit==='tail').map(r=>r.sig);
  const capacityCell=(speed,k,sig)=>{
    const [primary,conservative]=grid.get(speed).get(k).filter(r=>r.sig===sig).map(r=>fmt(r.n));
    const selected=speed===u&&k===catchPattern;
    const name=fmt(sig)+' B, '+speed+' Mbps, '+k+'×. Primary '+primary+', conservative '+conservative;
    return '<td><button type="button" data-speed="'+speed+'" data-pattern="'+k+'" data-sig="'+sig+
      '" aria-pressed="'+selected+'" aria-label="'+name+'" aria-controls="capacityTable">'+
      '<b>'+primary+'</b> / '+conservative+'</button></td>';
  };
  view.capacityGrid=signatures.map(sig=>
    '<div class="tablewrap"><table><caption>'+fmt(sig)+' B per signature</caption>'+
    '<thead><tr><th scope="col">Mbps</th>'+allPatterns.map(k=>'<th scope="col">'+k+'×</th>').join('')+
    '</tr></thead><tbody>'+uplinks.map(speed=>'<tr><th scope="row">'+speed+'</th>'+
      allPatterns.map(k=>capacityCell(speed,k,sig)).join('')+'</tr>').join('')+'</tbody></table></div>'
  ).join('');
  view.capacitySetting='At '+setting+', each transfer gets '+(u/catchPattern)+' Mbps under equal sharing.';
  const remaining=n=>n<0?'<td class="late">'+fmt(-n)+' short</td>':'<td>'+fmt(n)+'</td>';
  view.capacityBody=capacities.map(({fit,sig,n,reserve})=>
    '<tr><th scope="row" class="'+fit+'">'+(fit==='tail'?'Primary':'Conservative')+'</th>'+
    '<td>'+fmt(sig)+' B</td><td><b>'+fmt(n)+'</b></td>'+remaining(n-256)+remaining(n-512)+
    '<td>'+fmt(reserve)+'</td></tr>').join('');
  const precise=t=>{
    const places=Math.abs(t-3000)<0.005?4:2;
    return t.toLocaleString('en-US',{minimumFractionDigits:places,maximumFractionDigits:places})+' ms';
  };
  // Explain both sizes when they are displayed together, including edges hidden by rounding.
  view.capacityExample=capacities.filter(r=>r.fit==='tail').map(({sig,n,atCount})=>{
    const boundary=n===1024?'The draft cap binds.':fmt(n+1)+' would take '+precise(atCount(n+1))+'.';
    const older=n<256?'An ordinary 8,192-seat block falls short by '+fmt(256-n)+' signatures.':
      n>=512?'All 512 votes after one miss fit at 8,192 seats.':
      'After one miss at 8,192 seats, '+fmt(n-256)+' older votes fit alongside 256 fresh votes.';
    return '<b>'+fmt(sig)+' B · Primary fit</b> · '+fmt(n)+' signatures take '+precise(atCount(n))+'. '+boundary+' '+older;
  }).join('<br>');
  view.capacityInputs=view.baseline+'. The figures use the same settings as the missed-block comparison.';
  view.capacityConclusion='<strong><a href="#capacity">Signature capacity</a> at '+u+' Mbps</strong> · '+
    signatures.map(bytes=>{
      const counts=allPatterns.map(k=>grid.get(u).get(k).find(r=>r.sig===bytes&&r.fit==='tail').n);
      return 'At '+fmt(bytes)+' B, the primary fit allows '+list(counts.map(fmt))+
        ' signatures at 1×, 2×, 4× and 8×, respectively.';
    }).join(' ');
  view.catchResult='With 448 signatures at '+setting+', the conservative propagation fit '+
    result(1)+' and the primary propagation fit '+result(0)+'.';
  view.catchInputs=(bothSizes?'Both signature sizes':sizeName+' signatures')+' · '+view.baseline+
    '. Savings compare 512 and 448 signatures at the same settings.';
  const showTimes=xs=>xs.length===1?sec(xs[0]):band(xs);
  const change=r=>showTimes(r.full)+' to '+showTimes(r.reduced);
  view.catchConclusion='<strong><a href="#catchup">After one missed block</a> · 8,192 attesters</strong> · At '+
    setting+', keeping only Core votes from the older slot reduces the conservative propagation fit estimate from '+
    change(catchRows[1])+'. The primary propagation fit estimate falls from '+change(catchRows[0])+'.';
  view.detailtitle='Ordinary blocks at '+u+' Mbps';
  view.timesbody=timingRows(ks,(n,k)=>values(n,u,k).map(t=>cell([t])).join(''));
  const take=k=>{
    const pair=values(8192,u,k,'count');
    const both=seats.filter(n=>values(n,u,k,'count').every(t=>t<3000&&!at(t)));
    const borderline=seats.filter(n=>values(n,u,k,'count').some(at));
    let msg;
    if(borderline.length) msg=fmt(borderline[0])+' is at the deadline for '+(at(values(borderline[0],u,k,'count')[0])?'1,894':'2,200')+' B';
    else if(pair[0]>=3000) msg='8,192 already exceeds 3 s with both signature sizes';
    else if(!both.length) msg='only 8,192 with 1,894 B fits';
    else if(both.length===seats.length) msg='all five counts fit with both signature sizes';
    else msg=(both.length===1?'only 8,192 fits':'tested counts through '+fmt(both[both.length-1])+' fit')+' with both signature sizes';
    return 'At '+k+'×, '+msg+'.';
  };
  view.take='Conservative propagation fit · '+ks.map(take).join(' ');
  view.inputs='Proposer upload at '+u+' Mbps · '+label+' · 32 KiB of other block data';
  const columns=[8192,16384].flatMap(n=>ks.map(k=>active.filter(r=>r.kappa===k&&r.upload_mbps===u&&r.attesters===n&&r.signature_bytes===s)));
  view.partshead='<tr><th rowspan="2" scope="col">Component</th>'+[8192,16384].map(n=>'<th colspan="'+ks.length+'" scope="colgroup">'+fmt(n)+' attesters</th>').join('')+'</tr>'+
    '<tr>'+columns.map(([r])=>'<th scope="col">'+r.kappa+'×</th>').join('')+'</tr>';
  const line=(title,fn,css='')=>'<tr class="'+css+'"><th scope="row">'+title+'</th>'+columns.map(([r,c])=>'<td>'+fn(r,c)+'</td>').join('')+'</tr>';
  view.partsbody=[
    line('Signatures in block',r=>fmt(r.signatures)),
    line('Compressed size',r=>fmt(r.block_kib)+' KiB'),
    line('Slot start to first gossip on Sepolia',r=>fmt(r.first_ms)+' ms'),
    line('Extra proposer signing',()=>ms(x)),
    line('Extra upload for the larger block',r=>ms(r.extra_transfer_ms)),
    line('Typical spread · primary propagation fit',(r)=>ms(r.spread_ms),'spread'),
    line('Typical spread · conservative propagation fit',(r,c)=>ms(c.spread_ms),'spread'),
    line('Sepolia gap from gossip to import',r=>fmt(r.import_gap_ms)+' ms'),
    line('Extra vote verification',r=>ms(r.signatures*v/1000)),
    line('Total · primary propagation fit',r=>sec(total(r)),'total'),
    line('Total · conservative propagation fit',(r,c)=>sec(total(c)),'total'),
    line('Time left · primary propagation fit',r=>margin(total(r))),
    line('Time left · conservative propagation fit',(r,c)=>margin(total(c)))
  ].join('');
  const refs=new Map();
  for(const [r] of columns.slice(0,ks.length)){
    if(!refs.has(r.reference_slot))refs.set(r.reference_slot,[]);
    refs.get(r.reference_slot).push(r.kappa);
  }
  view.ref='At '+u+' Mbps, the adjusted Sepolia p'+p+' uses '+list([...refs].map(([slot,group])=>'slot '+fmt(slot)+' at '+patterns(group)))+'. We rank the paired events again for each upload pattern.';
  view.comparisonbody=timingRows(allPatterns,(n,k)=>fits.map(fit=>speeds.map(speed=>cell(selectedTimes(n,speed,k,fit))).join('')).join(''));
  view.conclusionlabel='Conclusion / '+patterns(allPatterns);
  const describe=(n,fit)=>{
    const groups={all:[],one:[],edge:[]};
    for (const k of allPatterns){
      const pair=selectedTimes(n,25,k,fit);
      if(pair.some(at))groups.edge.push(k);
      else if(pair.every(before))groups.all.push(k);
      else if(before(pair[0]))groups.one.push(k);
    }
    const msg=[];
    if(groups.all.length)msg.push('fits with '+sizeName+' at '+patterns(groups.all));
    if(groups.one.length)msg.push('fits only with 1,894 B at '+patterns(groups.one));
    if(groups.edge.length)msg.push('is at the deadline '+(bothSizes?'for one signature size ':'')+'at '+patterns(groups.edge));
    return fmt(n)+' '+(msg.length?list(msg):'exceeds 3 s across all four upload patterns')+'.';
  };
  const takeaway=fit=>'<strong>'+title(fit)+' at 25 Mbps</strong> · '+describe(8192,fit)+' '+describe(16384,fit);
  view.decision=takeaway('count');
  view.primarydecision=takeaway('tail');
  view.conclusioninputs='Ordinary slots · '+view.baseline+'.';
  return view;
}
// Browser controls
const get=id=>document.getElementById(id);
const form=get('form');
const model=JSON.parse(get('timingData').textContent);
function render(){
  const f=new FormData(form);
  const choices=Array.from(get('patterns').querySelectorAll('input'));
  const ks=choices.filter(c=>c.checked).map(c=>+c.value);
  for(const c of choices)c.disabled=c.checked&&ks.length===1;
  const view=calculate(model,{up:+f.get('up'),percent:+f.get('percent'),sign:+f.get('sign'),
    verify:+f.get('verify'),bytes:+get('bytes').value,ks,size:get('headlineSize').value,
    catchPattern:+get('catchPattern').value});
  get('catchSpeed').value=get('capacitySpeed').value=f.get('up');
  get('capacityPattern').value=get('catchPattern').value;
  for(const [id,value] of Object.entries(view))get(id).innerHTML=value;
}
form.addEventListener('change',render);
for(const id of ['settingslink','catchSettings','capacitySettings']){
  get(id).addEventListener('click',()=>{get('settings').open=true;});
}
get('capacityGrid').addEventListener('click',event=>{
  const button=event.target.closest('button[data-speed]');
  if(!button)return;
  const {speed,pattern,sig}=button.dataset;
  get('detailSpeed').value=speed;
  get('catchPattern').value=pattern;
  render();
  // Keep the keyboard focus on the same cell across the re-render.
  get('capacityGrid').querySelector('button[data-speed="'+speed+'"][data-pattern="'+pattern+'"][data-sig="'+sig+'"]').focus({preventScroll:true});
});
for(const scope of ['catch','capacity']){
  get(scope+'Speed').addEventListener('change',()=>{
    get('detailSpeed').value=get(scope+'Speed').value;
    render();
  });
  get(scope+'Pattern').addEventListener('change',()=>{
    get('catchPattern').value=get(scope+'Pattern').value;
    render();
  });
}
get('bytes').addEventListener('change',render);
get('patterns').addEventListener('change',render);
for(const [toggle,table] of [['expand','headline'],['expandConclusion','comparison']]){
  const sync=()=>get(table).classList.toggle('expanded',get(toggle).checked);
  get(toggle).addEventListener('change',sync);
  sync();
}
const sizeControls=['headlineSize','catchSize','capacitySize','conclusionSize'];
for(const id of sizeControls){
  get(id).addEventListener('change',()=>{
    const size=get(id).value;
    for(const selector of sizeControls)get(selector).value=size;
    if(size!=='both')get('bytes').value=size;
    render();
  });
}
get('reset').addEventListener('click',()=>{
  form.reset();
  for(const c of get('patterns').querySelectorAll('input'))c.checked=true;
  for(const selector of sizeControls)get(selector).value='both';
  get('catchPattern').value='2';
  get('bytes').value='1894';
  render();
});
render();
