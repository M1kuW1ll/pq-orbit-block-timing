// Report calculations also run under Node at build time for offline and static readers.
const fmt=n=>n.toLocaleString('en-US');
const ms=n=>n.toLocaleString('en-US',{minimumFractionDigits:1,maximumFractionDigits:1})+' ms';
const sec=t=>(t/1000).toFixed(2)+' s';
const range=ts=>{
  const lo=sec(Math.min(...ts)), hi=sec(Math.max(...ts));
  return lo===hi?lo:lo.slice(0,-2)+'–'+hi;
};
const speeds=[15,25,50,100], patterns=[1,2,4,8];
const edge=t=>sec(t)==='3.00 s';
const color=ts=>ts.some(edge)?'edge':Math.min(...ts)>=3000?'late':Math.max(...ts)>=3000?'straddle':'';
const cell=ts=>'<td class="'+color(ts)+'">'+range(ts)+'</td>';
const limitText=n=>n<=0?'None':n<1?'&lt;1×':n.toFixed(1)+'×';
const margin=t=>edge(t)?'At deadline':(t>3000?'−':'+')+fmt(Math.round(Math.abs(3000-t)))+' ms';
function calculate(model,{up:u,k,percent:p,sign:x,verify:v,scenario:q}){
  const {fresh,coreOnly,cap,fits}=model;
  const names=Object.keys(fits);
  const full=fresh*2, double=fresh*3;
  const counts=[fresh,coreOnly,full,double];
  const labels=['Ordinary block','One miss · older Core only','One miss · all votes','Two misses · full block'];
  const limits=model.limits[[p,x,v].join('/')];
  const view={};
  const setting=u+' Mbps · '+k+'×';
  const active=model.rows.filter(r=>r.block_pct===p);
  const index=new Map(active.map(r=>[[r.upload_mbps,r.kappa,r.signatures,r.fit].join('/'),r]));
  const get=(n,fit,speed=u,pattern=k)=>index.get([speed,pattern,n,fit].join('/'));
  const total=r=>r.subtotal_ms+x+v*r.signatures/1000;
  const times=(n,speed=u,pattern=k)=>names.map(fit=>total(get(n,fit,speed,pattern)));
  const scenarioNames={[fresh]:'an ordinary block',[full]:'a block after one miss',[double]:'a full block after two misses'};
  const baseline='Sepolia p'+p+' for paired first gossip and import gap · typical propagation · '+
    ms(x)+' extra proposer signing · '+v+' µs per verification';
  const button=(speed,pattern,body,description,css='')=>{
    const selected=speed===u&&pattern===k;
    return '<td class="'+css+'"><button type="button" data-speed="'+speed+'" data-pattern="'+pattern+
      '" aria-pressed="'+selected+'" aria-label="'+speed+' Mbps, '+pattern+'×. '+description+'">'+body+'</button></td>';
  };
  const row=(label,values,css='')=>'<tr class="'+css+'"><th scope="row">'+label+'</th>'+
    values.map(t=>'<td>'+t+'</td>').join('')+'</tr>';
  const under=t=>t<3000&&!edge(t);
  const formatDecision=ts=>ts.some(edge)?'rounds to 3.00 s under one propagation fit':ts.every(under)?'is below 3 s under both propagation fits':
    ts.every(t=>t>3000)?'exceeds 3 s under both propagation fits':'is below 3 s only under the primary propagation fit';
  view.selectedCase=setting;
  view.lead='At <strong>'+u+' Mbps with '+k+'× upload</strong>, estimated import time rises from <strong>'+
    range(times(fresh))+'</strong> for an ordinary block to <strong>'+
    range(times(full))+'</strong> for a block carrying all 384 votes after a miss.';
  view.headlinebody=patterns.map(pattern=>'<tr><th scope="row">'+pattern+'×</th>'+speeds.map(speed=>{
    const ts=times(q,speed,pattern);
    return button(speed,pattern,range(ts).replace('–','–<wbr>').replace(' s','&nbsp;s'),range(ts)+' for '+scenarioNames[q],color(ts));
  }).join('')+'</tr>').join('');
  view.headlinekey=(q===fresh?'192 signatures':q===full?'384 signatures if all votes fit':'Up to 576 signatures if the Orbit limit permits')+
    ' · '+fmt(get(q,names[0]).block_kib)+' KiB · The range spans the primary propagation fit and the conservative propagation fit.';
  view.baseline=baseline;
  const selected=times(q);
  view.verdict='<strong>'+setting+'</strong> · The primary propagation fit gives <b>'+sec(selected[0])+
    '</b> and the conservative propagation fit gives <b>'+sec(selected[1])+'</b>.';
  const maxTime=Math.max(3500,Math.ceil(Math.max(...times(double))/500)*500);
  const bar=(t,i)=>'<td class="'+color([t])+'"><span class="bar-value">'+sec(t)+'</span>'+
    '<span class="track" aria-hidden="true" style="--deadline:'+(300000/maxTime).toFixed(3)+'%">'+
    '<i class="bar bar'+i+'" style="width:'+(100*t/maxTime).toFixed(3)+'%"></i></span></td>';
  view.catchBody=counts.map((n,i)=>'<tr><th scope="row">'+labels[i]+'<small>'+
    (n===double?'Up to ':n===coreOnly?'Average of ':'')+n+' signatures · '+fmt(get(n,names[0]).block_kib)+
    ' KiB</small></th>'+times(n).map(bar).join('')+'</tr>').join('');
  const saved=names.map(fit=>fmt(Math.round(total(get(full,fit))-total(get(coreOnly,fit)))));
  view.catchResult='Leaving out the older Orbit votes saves about <b>'+saved[0]+' ms</b> under the primary propagation fit and <b>'+
    saved[1]+' ms</b> under the conservative propagation fit. With '+coreOnly+' signatures, the estimated time '+
    formatDecision(times(coreOnly))+'.';
  view.catchInputs=setting+' · '+baseline+'.';
  // At fixed settings the ranked observation is independent of the number of signatures.
  function budget(speed,pattern,fit){
    const start=total(get(fresh,fit,speed,pattern));
    const step=(total(get(full,fit,speed,pattern))-start)/fresh;
    const intercept=start-fresh*step;
    const count=deadline=>Math.min(cap,Math.max(0,Math.ceil((deadline-intercept)/step)-1));
    const n=count(3000), spare=n-fresh;
    return {n,spare,reserve:count(2850),older:Math.max(0,Math.min(spare,fresh)),
      blocks:spare>0?Math.ceil(fresh/spare):null,
      lose:spare>=0?Math.max(0,fresh-4*spare):null};
  }
  const budgets=(speed,pattern)=>names.map(fit=>budget(speed,pattern,fit));
  const current=budgets(u,k);
  view.capacityGrid=speeds.map(speed=>'<tr><th scope="row">'+speed+' Mbps</th>'+patterns.map(pattern=>{
    const [a,b]=budgets(speed,pattern);
    return button(speed,pattern,'<b>'+a.n+'</b> / '+b.n,
      'Primary propagation fit '+a.n+', conservative propagation fit '+b.n);
  }).join('')+'</tr>').join('');
  view.capacitySetting=setting+' · '+(u/k)+' Mbps per transfer';
  const metric=(label,fn,css='')=>row(label,current.map(fn),css);
  view.capacityBody=metric('Maximum before 3 s',r=>'<strong>'+r.n+'</strong>','emph')+
    metric('Maximum with 150 ms reserve',r=>r.reserve)+
    metric('Places left after 192 fresh votes',r=>r.spare<0?'<span class="warn">'+(-r.spare)+' short</span>':r.spare)+
    metric('Older votes included after one miss',r=>r.older+' of '+fresh)+
    metric('Successful blocks to clear one miss',r=>r.blocks===null?'Cannot clear':r.blocks)+
    metric('Minimum older votes losing timely source',r=>r.lose===null?'—':r.lose);
  const recovery=r=>{
    if(r.spare<0)return 'leaves '+(-r.spare)+' fresh votes without room in an ordinary block';
    if(!r.spare)return 'leaves no room for older votes';
    if(r.blocks===1)return 'allows all '+full+' votes in the next block';
    return 'allows '+r.older+' older votes in the next block and needs at least '+r.blocks+' successful blocks to clear the backlog';
  };
  view.capacityExample='At '+u+' Mbps and '+k+'×, the conservative propagation fit '+recovery(current[1])+
    '. The primary propagation fit '+recovery(current[0])+'.';
  view.capacityInputs=baseline+'. Counts are capped at '+cap+' before applying the Orbit and attestation record limits.';
  view.partLabel=setting;
  const part=(label,fn,css='')=>row(label,counts.map(n=>fn(get(n,names[0]),get(n,names[1]))),css);
  view.partsbody=[
    part('Block size',r=>fmt(r.block_kib)+'&nbsp;KiB'),
    part('Slot start to first gossip',r=>fmt(r.first_ms)+' ms'),
    part('Extra proposer signing',()=>ms(x)),
    part('Extra proposer upload',r=>ms(r.extra_transfer_ms)),
    part('Spread · primary propagation fit',r=>ms(r.spread_ms),'primary'),
    part('Spread · conservative propagation fit',(_,r)=>ms(r.spread_ms),'conservative'),
    part('Sepolia import gap',r=>fmt(r.import_gap_ms)+' ms'),
    part('Extra signature checks',r=>ms(r.signatures*v/1000)),
    part('Total · primary propagation fit',r=>sec(total(r)),'primary emph'),
    part('Total · conservative propagation fit',(_,r)=>sec(total(r)),'conservative emph'),
    part('Time left · primary propagation fit',r=>margin(total(r))),
    part('Time left · conservative propagation fit',(_,r)=>margin(total(r)))
  ].join('');
  view.ref='At '+setting+', Sepolia slot '+fmt(get(fresh,names[0]).reference_slot)+' supplies the paired p'+p+
    ' observation after the upload adjustment. The same observation applies to all four sizes.';
  view.copyLabel='At '+u+' Mbps of proposer upload';
  view.copybody=counts.map((n,i)=>row(labels[i],names.map(fit=>limitText(limits[n][fit]*u)))).join('');
  view.conclusionlabel='Conclusion · '+u+' Mbps proposer upload';
  view.comparisonbody=[fresh,full].map(n=>names.map((fit,index)=>
    '<tr><th scope="row" class="'+(index?'conservative':'primary')+'">'+
    (n===fresh?'Ordinary block':'One miss')+'<small>'+fits[fit]+'</small></th>'+
    patterns.map(pattern=>cell([total(get(n,fit,u,pattern))])).join('')+'</tr>').join('')).join('');
  function decision(fit){
    const result=n=>{
      const good=patterns.filter(j=>under(total(get(n,fit,u,j))));
      const boundary=patterns.filter(j=>edge(total(get(n,fit,u,j))));
      const label=n===fresh?'An ordinary block':'A block with all 384 votes after one miss';
      const places=good.map(j=>j+'×');
      const list=places.length>1?places.slice(0,-1).join(', ')+' and '+places.at(-1):places[0];
      const phrase=good.length===4?'stays below 3 s at all four upload patterns':
        good.length?'stays below 3 s at '+list:
        boundary.length?'has no clear margin below 3 s':'exceeds 3 s at all four upload patterns';
      return label+' '+phrase+'.'+(boundary.length?' At '+boundary.map(j=>j+'×').join(', ')+', the estimate rounds to 3.00 s.':'');
    };
    return '<strong>'+fits[fit]+'</strong> · '+result(fresh)+' '+result(full);
  }
  view.decision=decision('count');
  view.primarydecision=decision('tail');
  view.conclusioninputs=baseline+'.';
  return view;
}

// Browser controls
const get=id=>document.getElementById(id);
const model=JSON.parse(get('timingData').textContent);
let state={...model.defaults};
const fields={up:['catchSpeed','capacitySpeed','conclusionSpeed'],k:['catchPattern','capacityPattern'],
  sign:['sign'],verify:['verify'],percent:['percent']};
function render(){
  const view=calculate(model,state);
  for(const [key,ids] of Object.entries(fields))for(const id of ids)get(id).value=String(state[key]);
  for(const el of get('scenarios').querySelectorAll('button'))el.setAttribute('aria-pressed',String(+el.dataset.scenario===state.scenario));
  for(const [id,value] of Object.entries(view))get(id).innerHTML=value;
}
for(const [key,ids] of Object.entries(fields))for(const id of ids){
  get(id).addEventListener('change',()=>{
    state[key]=+get(id).value;
    render();
  });
}
get('scenarios').addEventListener('click',event=>{
  const el=event.target.closest('button[data-scenario]');
  if(!el)return;
  state.scenario=+el.dataset.scenario;
  render();
});
for(const id of ['headlinebody','capacityGrid']){
  get(id).addEventListener('click',event=>{
    const button=event.target.closest('button[data-speed]');
    if(!button)return;
    const {speed,pattern}=button.dataset;
    state.up=+speed;
    state.k=+pattern;
    render();
    get(id).querySelector('button[data-speed="'+speed+'"][data-pattern="'+pattern+'"]').focus({preventScroll:true});
  });
}
for(const id of ['settingslink','catchSettings','capacitySettings']){
  get(id).addEventListener('click',()=>{get('settings').open=true;});
}
get('reset').addEventListener('click',()=>{state={...model.defaults};render();});
render();
