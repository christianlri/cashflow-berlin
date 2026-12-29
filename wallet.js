'use strict';
// Amounts stay in cents. Treat category swaps as a local preference, never a bank edit.
function allocateWeek(w,date,swaps={}){
  const closed=date>w.end;
  const passes=w.items.flatMap((x,i)=>x.values.map((v,j)=>{
    const id=i+'-'+j, target=swaps[id];
    return {id,source:i,group:[0,1,2].includes(target)?target:i,value:v*100};
  }));
  const extra=[];
  w.items.forEach((item,i)=>{
    for(const visit of item.visits){
      const pool=passes.filter(p=>p.group===i&&!p.visit).sort((a,b)=>a.value-b.value);
      const match=pool.find(p=>p.value>=visit.cents)||pool.at(-1);
      if(match)match.visit=visit;
      else extra.push({...visit,group:i});
    }
  });
  const cap=passes.reduce((s,p)=>s+p.value,0);
  const spent=w.items.reduce((s,x)=>s+x.spent,0);
  const left=cap-spent;
  const open=closed?[]:passes.filter(p=>!p.visit);
  const reserve=left-open.reduce((s,p)=>s+p.value,0);
  return {passes,extra,cap,spent,left,open,reserve,closed};
}
// Plan the remaining money independently of how many transactions paid for food.
function flexible(w,date,swaps={},counts={}){
  const base=allocateWeek(w,date,swaps);
  const groups=w.items.map((item,i)=>{
    const tickets=base.passes.filter(p=>p.group===i);
    const cap=tickets.reduce((n,p)=>n+p.value,0);
    const remaining=cap-item.spent;
    return {i,tickets,cap,remaining,available:Math.max(0,remaining)};
  });
  // Cover overspending from the largest remaining envelopes first.
  let short=groups.reduce((n,g)=>n+Math.max(0,-g.remaining),0);
  for(const g of [...groups].sort((a,b)=>b.available-a.available)){
    const take=Math.min(short,g.available);
    short-=take;g.available-=take;
  }
  for(const g of groups){
    const n=counts[g.i];
    const suggested=g.cap?Math.ceil(g.available*g.tickets.length/g.cap):0;
    const count=Math.min(g.available,Number.isInteger(n)&&n>=1&&n<=12?n:suggested);
    g.values=g.available===g.cap&&!n?g.tickets.map(p=>p.value):
      Array.from({length:count},(_,i)=>Math.floor(g.available/count)+(i<g.available%count?1:0));
  }
  return {...base,groups};
}
function prefs(key){
  try{return JSON.parse(localStorage.getItem(key))||{}}catch{return {}}
}
function amountsFor(w,date){
  const key='wallet:'+w.start;
  return flexible(w,date,prefs(key),prefs(key+':counts'));
}
if(typeof module!=='undefined')module.exports={allocateWeek,flexible};
function showWallet(root,weeks,date,reload){
  const names=['Supermercado','Restaurantes','Delivery'];
  const fmt=d=>new Date(d+'T12:00:00').toLocaleDateString('es',{day:'numeric',month:'short'});
  const money=n=>(n/100).toLocaleString('es-ES',{style:'currency',currency:'EUR',minimumFractionDigits:n%100?2:0});
  const node=(parent,tag,cls,label='')=>{const x=document.createElement(tag);x.className=cls;x.textContent=label;parent.append(x);return x};
  function button(parent,cls,label,fn){
    const b=node(parent,'button',cls,label);b.type='button';b.onclick=fn;return b;
  }
  const previous=root.dataset.today===date?root.querySelector('select')?.value:null;
  root.dataset.today=date;
  root.replaceChildren();
  const nav=node(root,'div','w-nav');
  const select=node(nav,'select','');
  select.setAttribute('aria-label','Semana de la billetera');
  const current=weeks.find(w=>date<=w.end)||weeks.at(-1);
  for(const w of weeks){
    const option=node(select,'option','',fmt(w.start)+' – '+fmt(w.end));
    option.value=w.start;
  }
  select.value=previous||current.start;
  const refresh=button(nav,'w-refresh','↻',reload);
  refresh.setAttribute('aria-label','Actualizar desde BigQuery');
  const body=node(root,'div','');
  let classic=false;
  function draw(){
    const w=weeks[select.selectedIndex], key='wallet:'+w.start;
    const future=w.start>date;
    let swaps={};
    try{swaps=JSON.parse(localStorage.getItem(key))||{}}catch{}
    const {passes,open,left,cap,spent,closed,reserve,extra}=allocateWeek(w,date,swaps);
    body.replaceChildren();
    const hero=node(body,'div','w-hero');
    node(hero,'div','w-caption',left<0?'Exceso':closed?'Ahorro al cierre':future?'Previsión':'Disponible');
    node(hero,'div','w-total'+(left%100?' long':''),money(Math.abs(left)));
    node(hero,'div','w-spent',money(spent)+' de '+money(cap)+' usados');
    const bar=node(hero,'progress','');bar.max=cap;bar.value=spent;bar.setAttribute('aria-label','Presupuesto utilizado');
    const prior=weeks.filter(x=>x.end<date).reduce((s,x)=>s+allocateWeek(x,date).left,0);
    const line=node(body,'div','w-figures');
    function figure(label,value){
      const cell=node(line,'div','');
      node(cell,'small','',label);
      node(cell,'strong','',money(Math.abs(value)));
    }
    const balance=closed?left:reserve;
    if(classic||closed)figure(balance<0?'Por compensar':closed?'Ahorro al cierre':'Ahorro provisional',balance);
    figure(prior<0?'Exceso acumulado':'Ahorro acumulado',prior);
    const tools=node(body,'div','w-tools');
    button(tools,'','＋ Texto',()=>{document.getElementById('expenseNote').focus()});
    button(tools,'','Audio',()=>{
      const mic=document.getElementById('mic');mic.scrollIntoView({block:'center'});mic.click();
    });
    button(tools,'','Captura',()=>document.getElementById('upload').click());
    node(body,'small','w-hint','La captura se lee con Gemini al elegirla. Revisa antes de guardar.');
    if(!closed)button(body,'w-mode',classic?'Ver reparto flexible':'Ver cupones originales y moverlos ›',()=>{classic=!classic;draw()});
    if(!closed&&!classic){
      const {groups}=amountsFor(w,date);
      node(body,'h2','','Lo que queda');
      for(const g of groups){
        const i=g.i, item=w.items[i],n=g.values.length;
        const card=node(body,'div','w-pass w-'+i+(!g.available?' empty':''));
        const head=node(card,'div','w-head');
        node(head,'span','',names[i]);
        node(head,'span','w-amount',money(g.available));
        if(g.available){
          const grid=node(card,'div','w-grid');
          const trial=node(card,'div','w-trial');
          for(const value of g.values){
            const ticket=button(grid,'w-ticket',money(value),()=>{
              const active=ticket.getAttribute('aria-expanded')==='true';
              for(const t of grid.children)t.setAttribute('aria-expanded','false');
              trial.replaceChildren();
              if(active)return;
              ticket.setAttribute('aria-expanded','true');
              const label=node(trial,'label','','Probar un importe en euros · sin guardar');
              const price=node(label,'input','');
              price.inputMode='decimal';price.value=(value/100).toFixed(2).replace('.',',');
              const result=node(trial,'div','');result.setAttribute('aria-live','polite');
              price.oninput=()=>{
                const raw=price.value.trim().replace(',','.');
                if(!/^\d+(?:\.\d{0,2})?$/.test(raw)){result.textContent='Escribe un importe, por ejemplo 7,50.';return}
                const delta=Math.round(Number(raw)*100);
                const copy=JSON.parse(JSON.stringify(w));
                copy.items[i].spent+=delta;
                const change=amountsFor(copy,date);
                result.textContent=names[i]+' · '+money(change.groups[i].available)+' restantes. Semana · '+money(change.left)+'.';
              };
              price.oninput();price.focus();price.select();
            });
            ticket.setAttribute('aria-expanded','false');
            node(ticket,'span','','Simular ›');
          }
          const controls=node(card,'div','w-controls');
          function adjust(delta){
            const k=key+':counts';
            try{localStorage.setItem(k,JSON.stringify({...prefs(k),[i]:n+delta}))}
            catch{node(card,'small','','No se pudo guardar el reparto.');return}
            draw();
          }
          const minus=button(controls,'','−',()=>adjust(-1));
          minus.disabled=n<=1;minus.setAttribute('aria-label','Un cupón menos en '+names[i]);
          node(controls,'span','','Repartir en '+n+(n===1?' cupón':' cupones'));
          const plus=button(controls,'','+',()=>adjust(1));
          plus.disabled=n>=Math.min(g.available,12);plus.setAttribute('aria-label','Un cupón más en '+names[i]);
          const countKey=key+':counts';
          if(prefs(countKey)[i])button(card,'w-auto','Restaurar reparto automático',()=>{
            const counts=prefs(countKey);delete counts[i];
            localStorage.setItem(countKey,JSON.stringify(counts));draw();
          });
        }
        if(g.remaining<0)node(card,'div','w-extra','Exceso de '+money(-g.remaining));
        if(g.remaining>g.available)node(card,'div','w-extra',money(g.remaining-g.available)+' cubren otras categorías.');
        if(item.visits.length){
          const list=node(card,'details','w-visits');
          node(list,'summary','','Ver gastos · '+money(item.spent));
          for(const v of item.visits)node(list,'div','',fmt(v.day)+' · '+v.name+' · '+money(v.cents));
        }
      }
      node(body,'small','w-foot','Usa − y + para repartir el saldo en menos o más compras. El reparto se guarda en este navegador. Al cierre, el sobrante pasa al ahorro.');
    }else{
    const title=node(body,'h2','',closed?'Colección anterior':'Mis cupones');
    node(title,'span','',closed?'Cerrada':open.length+(open.length===1?' disponible':' disponibles'));
    for(let i=0;i<3;i++){
      const list=passes.filter(p=>p.group===i);
      const card=node(body,'div','w-pass w-'+i+(!list.length?' empty':''));
      const head=node(card,'div','w-head');
      node(head,'span','w-icon',['I','II','III'][i]);
      node(head,'span','',names[i]);
      node(head,'span','w-count',list.length?(closed?list.filter(p=>p.visit).length+' usados':open.filter(p=>p.group===i).length+' de '+list.length):'Sin cupones');
      const grid=node(card,'div','w-grid');
      const detail=node(card,'div','w-detail');
      for(const p of list){
        const used=p.visit,over=used&&used.cents>p.value;
        const b=button(grid,'w-ticket'+(over?' high':used||closed?' done':''),money(p.value),()=>{
          const active=b.getAttribute('aria-expanded')==='true';
          detail.replaceChildren();
          for(const old of grid.children)old.setAttribute('aria-expanded','false');
          if(active)return;
          b.setAttribute('aria-expanded','true');
          if(used){
            const diff=p.value-used.cents;
            node(detail,'div','',used.name+' · '+fmt(used.day)+' · '+money(used.cents));
            node(detail,'div','',over?'Exceso '+money(-diff):'Ahorro '+money(diff));
          }else if(closed)node(detail,'div','','Sin utilizar al cierre.');
          else{
            node(detail,'div','',money(p.value)+' · '+names[i]+(p.source!==i?' · Antes en '+names[p.source]:''));
            node(detail,'small','','Se descuenta al registrar la compra. Cambiar categoría solo afecta esta billetera en este navegador.');
            for(let j=0;j<3;j++)if(j!==i)button(detail,'w-move','Mover a '+names[j],()=>{
              try{localStorage.setItem(key,JSON.stringify({...swaps,[p.id]:j}))}
              catch{node(detail,'small','','No se pudo guardar el cambio.');return}
              draw();
            });
          }
        });
        b.setAttribute('aria-expanded','false');
        node(b,'span','',over?'Exceso':used?'✓ Usado':closed?'Sin usar':future?'Previsto':'Disponible');
      }
      for(const v of extra.filter(x=>x.group===i))node(card,'div','w-extra','Sin cupón · '+v.name+' · '+money(v.cents));
    }
    }
    const rules=node(body,'details','w-rules');
    node(rules,'summary','','Cómo funciona la cartera');
    node(rules,'small','w-foot','Puedes usar los cupones en cualquier orden. El sobrante de cada semana se suma al ahorro acumulado y los excesos lo reducen. La semana siguiente empieza con su propio presupuesto.');
    node(rules,'small','w-foot','En el reparto flexible se resta el gasto real, incluidos pendientes. En la vista original se cuenta una visita por comercio, tarjeta, categoría y día. Se usa el cupón más pequeño que cubra la compra o el mayor si ninguno alcanza. El ahorro es presupuesto sin gastar. El cierre se recalcula si llegan cargos atrasados.');
    if(w.start==='2026-12-28')node(rules,'small','w-foot','La cena de madrugada ya se descontó al definir los 132 €.');
  }
  select.onchange=draw;draw();
}
