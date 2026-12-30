'use strict';
// Amounts stay in cents. Treat category swaps as a local preference, never a bank edit.
function walletSide(r){
  if(r.category==='Trip'||r.category==='Delivery'||/uber\s*eats/i.test(r.commerce))return '';
  if(/abono|suscrip|deutschlandticket/i.test([r.subcategory,r.detail,r.commerce].join(' ')))return '';
  const label=[r.subcategory,r.detail,r.commerce].join(' ');
  if(/\b(bares?|pubs?|bierhaus|kilkenny)\b/i.test(label))return 'bars';
  if(/\b(lime|micromovilidad|transporte variable|uber(?!\s*eats)|taxi|bolt)\b/i.test(label)||r.category==='Transport')return 'mobility';
  return '';
}
const sumCharges=rows=>(rows||[]).reduce((sum,r)=>sum+r.cents,0);
function transportBalance(w){
  const spent=sumCharges(w.mobility);
  const dec=w.start==='2026-12-28';
  const cap=dec?(w.ceiling>0?w.ceiling-13200-1818:null):w.transportCap;
  const other=sumCharges(w.other);
  return {cap,spent,other,left:cap==null?null:cap-spent-other};
}
function allocateWeek(w,date,swaps={}){
  const closed=date>w.end;
  const passes=w.items.flatMap((x,i)=>x.values.map((v,j)=>{
    const id=i+'-'+j, target=swaps[id];
    return {id,source:i,group:[0,1,2].includes(target)?target:i,value:Math.round(v*100)};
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
  const spent=w.items.reduce((s,x)=>s+x.spent,0)+sumCharges(w.bars);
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
  // The actual category never changes. Track every cent of the proposed coverage.
  const coverage=[];
  function cover(kind,amount,first){
    if(!amount)return;
    const sources=[],order=[...groups].sort((a,b)=>b.available-a.available);
    if(first===0||first===1)order.sort((a,b)=>Number(b.i===first)-Number(a.i===first));
    let rest=amount;
    for(const g of order){
      const take=Math.min(rest,g.available);
      if(take)sources.push({i:g.i,cents:take});
      rest-=take;g.available-=take;
    }
    coverage.push({kind,amount,sources,rest});
  }
  const requests={bars:sumCharges(w.bars),delivery:Math.max(0,-groups[2].remaining)};
  const order=w.funding?.delivery!=null&&w.funding?.bars==null?['delivery','bars']:['bars','delivery'];
  for(const kind of order)cover(kind,requests[kind],w.funding?.[kind]??1);
  for(const g of groups.slice(0,2))cover(g.i,Math.max(0,-g.remaining));
  for(const g of groups){
    const n=counts[g.i];
    const suggested=g.cap?Math.ceil(g.available*g.tickets.length/g.cap):0;
    const count=Math.min(g.available,Number.isInteger(n)&&n>=1&&n<=12?n:suggested);
    g.values=g.available===g.cap&&!n?g.tickets.map(p=>p.value):
      Array.from({length:count},(_,i)=>Math.floor(g.available/count)+(i<g.available%count?1:0));
  }
  return {...base,groups,coverage};
}
function prefs(key){
  try{return JSON.parse(localStorage.getItem(key))||{}}catch{return {}}
}
function amountsFor(w,date){
  const key='wallet:'+w.start;
  return flexible(w,date,prefs(key),prefs(key+':counts'));
}
if(typeof module!=='undefined')module.exports={allocateWeek,flexible,transportBalance,walletSide};
function showWallet(root,weeks,date,reload,fund){
  const names=['Supermercado','Restaurantes','Delivery'];
  const fmt=d=>new Date(d+'T12:00:00').toLocaleDateString('es',{day:'numeric',month:'short'});
  const money=n=>(n/100).toLocaleString('es-ES',{style:'currency',currency:'EUR',minimumFractionDigits:2});
  const node=(parent,tag,cls,label='')=>{const x=document.createElement(tag);x.className=cls;x.textContent=label;parent.append(x);return x};
  function button(parent,cls,label,fn){
    const b=node(parent,'button',cls,label);b.type='button';b.onclick=fn;return b;
  }
  const extras=document.getElementById('walletExtras');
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
  select.value=weeks.some(w=>w.start===previous)?previous:current.start;
  const refresh=button(root,'w-refresh','↻',reload);
  refresh.setAttribute('aria-label','Actualizar saldo');
  const body=node(root,'div','wallet-body');root.append(refresh);
  let classic=false;
  function draw(){
    const w=weeks[select.selectedIndex], key='wallet:'+w.start;
    const future=w.start>date;
    let swaps={};
    try{swaps=JSON.parse(localStorage.getItem(key))||{}}catch{}
    const {passes,open,left,cap,spent,closed,reserve,extra}=allocateWeek(w,date,swaps);
    body.replaceChildren();extras.replaceChildren();
    const hero=node(body,'div','w-hero');
    node(hero,'div','w-caption',left<0?'Exceso':closed?'Ahorro al cierre':future?'Comida y bares · Previsión semanal':'Comida y bares · Resto de la semana');
    node(hero,'div','w-total'+(left%100?' long':''),money(Math.abs(left)));
    node(hero,'div','w-spent',money(spent)+' de '+money(cap)+' usados en comida y bares');
    const meter=node(hero,'div','meter');
    const bar=node(meter,'progress','');
    node(meter,'span','',cap?Math.round(spent*100/cap)+'%':'—');bar.max=cap;bar.value=spent;bar.setAttribute('aria-label','Presupuesto utilizado');
    const prior=weeks.filter(x=>x.end<date).reduce((s,x)=>s+allocateWeek(x,date).left,0);
    const transport=transportBalance(w);
    const charges=(parent,rows)=>{
      for(const row of rows||[])node(parent,'div','charge',fmt(row.day)+' · '+row.name+' · '+(row.card||'')+' · '+money(row.cents));
    };
    const movement=node(body,'details','wallet-side ride');
    const dec=w.start==='2026-12-28';
    node(movement,'summary','',(dec?'Transporte y otros · 28–31 dic':'Transporte variable del mes')+' · '+(transport.left==null?money(transport.spent)+' usados':transport.left<0?'Exceso '+money(-transport.left):money(transport.left)+' restantes'));
    node(movement,'p','','Transporte variable · '+money(transport.spent));
    charges(movement,w.mobility);
    if(dec){
      node(movement,'p','','Otros · '+money(transport.other));
      charges(movement,w.other);
      node(movement,'small','','Bolsa estimada con los topes diarios menos 132 € de comida y 18,18 € de la cena ya prevista. No es saldo de tarjeta.');
    }else node(movement,'small','','Presupuesto mensual de ' + money(w.transportCap) + '. Se muestra el mismo saldo en todas las semanas.');
    const line=node(body,'div','w-figures');
    function figure(label,value){
      const cell=node(line,'div','');
      node(cell,'small','',label);
      node(cell,'strong','',money(Math.abs(value)));
    }
    const balance=closed?left:reserve;
    if(classic||closed)figure(balance<0?'Por compensar':closed?'Ahorro al cierre':'Ahorro provisional',balance);
    figure(prior<0?'Exceso acumulado':'Ahorro acumulado',prior);
    if(!closed)button(body,'w-mode',classic?'Ver reparto flexible':'Ver cupones originales y moverlos ›',()=>{classic=!classic;draw()});
    if(!closed&&!classic){
      const {groups}=amountsFor(w,date);
      node(body,'h2','','Tus cupones');
      const stack=node(body,'div','stack');
      const icons=[
        'M2 4h3l3 12h11l3-9H6M10 20a1 1 0 1 1-2 0 1 1 0 1 1 2 0M20 20a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
        'M4 3v6a3 3 0 0 0 6 0V3M7 3v18M19 21V3c-3 1-5 5-5 11h5',
        'M6 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M23 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M3 17h10l5-8M14 5h3l3 12M2 12h9l2 5M3 9h6V4H3Z'
      ];
      for(const g of groups){
        const i=g.i, item=w.items[i],n=g.values.length;
        const card=node(stack,'details','w-pass w-'+i);
        card.classList.add('w-expand');
        const head=node(card,'summary','w-head');
        const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
        icon.setAttribute('viewBox','-1 -1 26 26');icon.setAttribute('aria-hidden','true');
        const path=document.createElementNS(icon.namespaceURI,'path');
        path.setAttribute('d',icons[i]);icon.append(path);head.append(icon);
        const title=node(head,'span','category',names[i]);
        const unit=[['compra','compras'],['salida','salidas'],['pedido','pedidos']][i];
        node(title,'small','',n?n+' '+unit[n===1?0:1]+' '+(i===2?'sugerido':'sugerida')+(n===1?'':'s'):'Sin saldo');
        node(head,'span','w-amount',money(g.available));
        const detail=node(card,'div','pass-content');
        if(!g.available)node(detail,'div','','Presupuesto · '+money(g.cap)+' / Usado · '+money(item.spent));
        if(g.available){
          const grid=node(detail,'div','w-grid');
          const trial=node(detail,'div','w-trial');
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
          const controls=node(detail,'div','w-controls');
          function adjust(delta){
            const k=key+':counts';
            try{localStorage.setItem(k,JSON.stringify({...prefs(k),[i]:n+delta}))}
            catch{node(card,'small','','No se pudo guardar el reparto.');return}
            draw();body.querySelector('.w-'+i).open=true;
          }
          const minus=button(controls,'','−',()=>adjust(-1));
          minus.disabled=n<=1;minus.setAttribute('aria-label','Un cupón menos en '+names[i]);
          node(controls,'span','','Repartir en '+n+(n===1?' cupón':' cupones'));
          const plus=button(controls,'','+',()=>adjust(1));
          plus.disabled=n>=Math.min(g.available,12);plus.setAttribute('aria-label','Un cupón más en '+names[i]);
          const countKey=key+':counts';
          if(prefs(countKey)[i])button(detail,'w-auto','Restaurar reparto automático',()=>{
            const counts=prefs(countKey);delete counts[i];
            localStorage.setItem(countKey,JSON.stringify(counts));draw();
          });
        }
        if(g.remaining<0)node(detail,'div','w-extra','Exceso de '+money(-g.remaining));
        if(g.remaining>g.available)node(detail,'div','w-extra',money(g.remaining-g.available)+' cubren otras categorías.');
        if(item.visits.length){
          const list=node(detail,'details','w-visits');
          node(list,'summary','','Ver gastos · '+money(item.spent));
          for(const v of item.visits)node(list,'div','',fmt(v.day)+' · '+v.name+' · '+money(v.cents));
        }
      }
      extras.append(line);node(extras,'small','w-foot','Cada compra guardada descuenta su importe. Los cupones son sugerencias. Lo que sobre al cierre pasa al ahorro.');
    }else{
    const title=node(body,'h2','',closed?'Colección anterior':'Mis cupones');
    node(title,'span','',closed?'Cerrada':open.length+(open.length===1?' disponible':' disponibles'));
    for(let i=0;i<3;i++){
      const list=passes.filter(p=>p.group===i);
      const card=node(body,'div','w-pass w-'+i+(!list.length?' empty':''));
      const head=node(card,'div','w-head');
      node(head,'span','w-icon',['I','II','III'][i]);
      node(head,'span','',names[i]);
      node(head,'span','w-count',list.length?(closed?list.filter(p=>p.visit).length+' usados en comida y bares':open.filter(p=>p.group===i).length+' de '+list.length):'Sin cupones');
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
      for(const v of extra.filter(x=>x.group===i))node(detail,'div','w-extra','Sin cupón · '+v.name+' · '+money(v.cents));
    }
    }
    body.append(movement);
    // December has its own short envelope. Preview January separately.
    const period=dec?weeks.find(x=>x.start==='2027-01-01'):w;
    if(period?.monthCap)drawMonth(period,dec);
    function drawMonth(period,preview){
      const {monthCap,monthLimits={},goal,outlook}=period;
      const month=new Intl.DateTimeFormat('es',{month:'long',timeZone:'UTC'}).format(new Date(period.start));
      const cents=v=>Math.round(v*100);
      const total=values=>Object.values(values).reduce((n,v)=>n+cents(v),0);
      function panel(label,amount,hint){
        const box=node(body,'details','wallet-side budget-box');
        const summary=node(box,'summary','');
        const text=node(summary,'span','',label);
        if(hint)node(text,'small','',hint);
        node(summary,'strong','',amount);
        return box;
      }
      function row(box,label,value){
        const line=node(box,'div','charge split');
        node(line,'span','',label);
        node(line,'b','',money(value));
      }
      if(preview)node(body,'h2','','Próximo mes · '+month);
      const plan=panel('Tope de '+month,money(monthCap),'Incluye suscripciones');
      for(const [name,value] of Object.entries(monthLimits)){
        if(value>0)row(plan,name,cents(value));
      }
      if(goal&&cents(goal)<monthCap)row(plan,'Objetivo',cents(goal));
      node(plan,'small','','Sin asignar cubre gastos sin partida propia. Es parte del tope, no efectivo disponible.');
      node(body,'h2','','Compromisos de '+month);
      const fixed=outlook?.fixed;
      if(fixed){
        const bills=panel('Gastos fijos',money(total(fixed)),'Fuera del tope variable');
        for(const [label,value] of Object.entries(fixed))row(bills,label,cents(value));
        node(bills,'small','','Previsión del mes completo, incluidos pagos ya realizados.');
      }
      const sub=cents(monthLimits.Suscripciones||0);
      const stream=outlook?.streaming;
      const subs=panel('Suscripciones',money(sub),'Dentro de '+money(monthCap));
      if(stream){
        row(subs,'Streaming estimado',total(stream));
        for(const [label,value] of Object.entries(stream))row(subs,label,cents(value));
        row(subs,'Resto del tope',sub-total(stream));
        node(subs,'small','','Renovaciones por confirmar.');
      }else node(subs,'small','','Incluye streaming y servicios digitales. Desglose pendiente de confirmar.');
      node(body,'h2','','Salud financiera');
      if(fixed&&Number.isFinite(outlook.income)){
        const income=cents(outlook.income);
        const box=panel('Margen antes de deudas',money(income-total(fixed)-monthCap),'Proyección de '+month);
        row(box,'Ingreso estimado',income);
        row(box,'Gastos fijos',-total(fixed));
        row(box,'Variable al máximo',-monthCap);
        node(box,'small','','Falta descontar deudas y extraordinarios. Este margen no es un saldo bancario.');
      }else{
        const box=panel('Estimar margen','Calcular','Solo en esta vista');
        const fields=['Ingreso estimado (€)','Fijos fuera del tope (€)'].map(label=>{
          const field=node(box,'label','',label);
          const input=node(field,'input','');
          input.inputMode='decimal';input.autocomplete='off';
          return input;
        });
        const result=node(box,'p','','');
        result.setAttribute('aria-live','polite');
        box.oninput=()=>{
          const values=fields.map(f=>f.value.trim().replace(',','.'));
          result.textContent=values.every(v=>/^\d+([.]\d{1,2})?$/.test(v))?'Antes de deudas · '+money(cents(values[0])-cents(values[1])-monthCap):'Introduce ambos importes sin separador de miles.';
        };
        node(box,'small','','Se descuenta el tope variable completo de '+money(monthCap)+'.');
      }
      if(period.balances){
        const balances=panel('Últimos saldos','Ver detalle','Según el último registro de cada cuenta');
        for(const key of ['N26','Premia','Amex']){
          const item=period.balances[key];
          if(!item)continue;
          const line=node(balances,'div','charge split');
          node(line,'span','',key+(key==='N26'?' · Caja':' · Crédito disponible')+' · '+fmt(item.date)+' '+item.date.slice(0,4));
          node(line,'b','',item.amount.toLocaleString('es-PE',{style:'currency',currency:item.currency}));
        }
        node(balances,'small','','Las líneas de crédito se muestran por separado. Los saldos pueden haber cambiado desde la fecha indicada.');
      }
    }
    const {coverage}=amountsFor(w,date);
    for(const c of coverage){
      const label=c.kind==='bars'?'Bares':c.kind==='delivery'?'Delivery':names[c.kind];
      const box=node(body,'details','wallet-side');
      const breakdown=c.sources.map(s=>names[s.i]+' '+money(s.cents));
      if(c.rest)breakdown.push('Sin cubrir '+money(c.rest));
      node(box,'summary','',label+' · '+money(c.amount)+' · Ver reparto');
      node(box,'p','',breakdown.join(' · '));
      if(!closed&&typeof c.kind==='string')box.open=true;
      charges(box,c.kind==='bars'?w.bars:w.items[c.kind==='delivery'?2:c.kind].visits);
      if(!closed&&typeof c.kind==='string'){
        const chosen=w.funding?.[c.kind];
        const status=node(box,'small','',chosen==null?'¿Qué cupón usamos primero esta semana? El reparto es provisional hasta que elijas.':'Prioridad compartida · '+names[chosen]);
        status.setAttribute('role','status');
        for(const i of [1,0]){
          const pick=button(box,'fund',names[i],async()=>{
            const buttons=box.querySelectorAll('button');
            buttons.forEach(b=>b.disabled=true);
            try{
              await fund(w.start,c.kind,i);
              w.funding={...w.funding,[c.kind]:i};
              draw();
            }catch{
              status.textContent='No se pudo confirmar. Actualiza el saldo antes de reintentar.';
              buttons.forEach(b=>b.disabled=false);
            }
          });
          pick.setAttribute('aria-pressed',String(i===chosen));
        }
      }
    }
    if(!classic&&body.querySelector('.w-mode'))extras.append(body.querySelector('.w-mode'));
    const rules=node(extras,'details','w-rules');
    node(rules,'summary','','Cómo funciona la cartera');
    node(rules,'small','w-foot','Puedes usar los cupones en cualquier orden. El sobrante de cada semana se suma al ahorro acumulado y los excesos lo reducen. La semana siguiente empieza con su propio presupuesto.');
    node(rules,'small','w-foot','En el reparto flexible se resta el gasto real, incluidos pendientes. En la vista original se cuenta una visita por comercio, tarjeta, categoría y día. Se usa el cupón más pequeño que cubra la compra o el mayor si ninguno alcanza. El ahorro es presupuesto sin gastar. El cierre se recalcula si llegan cargos atrasados.');
    if(w.start==='2026-12-28')node(rules,'small','w-foot','La cena de madrugada ya se descontó al definir los 132 €.');
  }
  select.onchange=draw;draw();
}
