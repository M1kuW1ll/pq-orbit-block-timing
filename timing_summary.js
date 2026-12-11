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
function calculate(model,{up:u,percent:p,sign:x,verify:v,bytes:s,ks,size="both"}){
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
  view.detailtitle='Time to import at '+u+' Mbps';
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
    verify:+f.get('verify'),bytes:+get('bytes').value,ks,size:get('headlineSize').value});
  for(const [id,value] of Object.entries(view))get(id).innerHTML=value;
}
form.addEventListener('change',render);
get('settingslink').addEventListener('click',()=>{get('settings').open=true;});
get('bytes').addEventListener('change',render);
get('patterns').addEventListener('change',render);
for(const [toggle,table] of [['expand','headline'],['expandConclusion','comparison']]){
  const sync=()=>get(table).classList.toggle('expanded',get(toggle).checked);
  get(toggle).addEventListener('change',sync);
  sync();
}
for(const id of ['headlineSize','conclusionSize']){
  get(id).addEventListener('change',()=>{
    const size=get(id).value;
    get('headlineSize').value=get('conclusionSize').value=size;
    if(size!=='both')get('bytes').value=size;
    render();
  });
}
get('reset').addEventListener('click',()=>{
  form.reset();
  for(const c of get('patterns').querySelectorAll('input'))c.checked=true;
  get('headlineSize').value=get('conclusionSize').value='both';
  get('bytes').value='1894';
  render();
});
render();
