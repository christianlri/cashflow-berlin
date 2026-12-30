'use strict';
// Amounts stay in cents. Treat category swaps as shared weekly preferences, never a bank edit.
// A Berlin day is a budget period, not a financial category.
function berlinCategory(x){
  const rules=[
    [/bares|bierhaus|castle pub|irish pub|kilkenny|waterhuis|\bpubs?\b/i,'Bares'],
    [/supermercado|groceries|asia[- ]mekong|biomarkt|supermarket|kaufland|rewe|lidl|aldi|franprix|monoprix|albert heijn/i,'Supermercado'],
    [/uber eats|wolt|deliveroo|delivery/i,'Delivery'],
    [/micromovilidad|transporte|\b(transport|lime|bvg|uber|bolt|taxi|navigo)\b/i,'Transporte variable'],
    [/suscripci[oó]n|subscription|icloud|spotify|netflix|elevenlabs|amazon prime|prime video/i,'Suscripciones'],
    [/cafeter[ií]a|restaurante|comida r[aá]pida|starbucks|mcdonald|kfc|burger|kuchi|mostro|chartier|\bfood\b/i,'Restaurantes'],
    [/farmacia|apotheke|salud|health/i,'Salud y seguros'],
    [/entretenimiento|entertainment/i,'Entretenimiento'],
    [/ropa|clothing|zara|uniqlo|zalando/i,'Ropa'],
    [/urban sports|deporte/i,'Deporte'],
    [/amazon|temu|compras online/i,'Compras online']
  ];
  for(const field of [x.expenseDetail,x.merchant,x.expenseGroup,x.kind]){
    const match=rules.find(([re])=>re.test(field||''));
    if(match)return match[1];
  }
}
function walletSide(r){
  if(r.category==='Trip')return '';
  if([r.category,r.subcategory,r.detail,r.expenseGroup].some(x=>/^(subscription(s)?|suscripci[oó]n(es)?)$/i.test(x||''))||/^(icloud\+?|apple music|apple one)$/i.test(r.commerce||''))return 'subscription';
  if(r.category==='Delivery'||/uber\s*eats/i.test(r.commerce))return '';
  if(/abono|suscrip|deutschlandticket/i.test([r.subcategory,r.detail,r.commerce].join(' ')))return '';
  const label=[r.subcategory,r.detail,r.commerce].join(' ');
  if(/\b(bares?|pubs?|bierhaus|kilkenny)\b/i.test(label))return 'bars';
  if(/\b(lime|micromovilidad|transporte variable|uber(?!\s*eats)|taxi|bolt)\b/i.test(label)||r.category==='Transport')return 'mobility';
  return '';
}
const sumCharges=rows=>(rows||[]).reduce((sum,r)=>sum+r.cents,0);
// Transport and bars start early. All other allocations retain calendar boundaries.
function transportMonth(day){
  return day>='2026-12-28'&&day<'2027-01-01'?'2027-01':day.slice(0,7);
}
function transportBalance(w){
  const spent=sumCharges(w.mobility);
  const cap=w.transportCap;
  return {cap,spent,left:cap==null?null:cap-spent};
}
// Bars share one balance across the period. Earlier purchases use it first and
// only the excess reaches the weekly food coupons.
function barsBalance(w){
  const cap=w.barsCap||0,week=sumCharges(w.bars),before=w.barsBefore||0;
  const spent=before+week+(w.barsAfter||0);
  return {cap,spent,left:cap-spent,covered:Math.min(week,Math.max(0,cap-before))};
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
  const cap=passes.reduce((s,p)=>s+p.value,0)+barsBalance(w).covered;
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
  const requests={bars:sumCharges(w.bars)-barsBalance(w).covered,delivery:Math.max(0,-groups[2].remaining)};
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
  return flexible(w,date,w.swaps,w.counts);
}
if(typeof module!=='undefined')module.exports={allocateWeek,flexible,transportBalance,barsBalance,walletSide,transportMonth,berlinCategory};
function showWallet(root,weeks,date,reload,saveWeek){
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
    const swaps=w.swaps||{},counts=w.counts||{};
    async function persist(change,anchor){
      if(root.dataset.saving)return false;
      root.dataset.saving='1';
      const status=node(anchor,'div','save-status','Guardando para ambos…');
      status.setAttribute('role','status');
      body.inert=true;extras.inert=true;select.disabled=refresh.disabled=true;
      try{
        const result=await saveWeek({start:w.start,revision:w.revision||'',...change});
        if(!result?.saved||!result.revision)throw Error('Actualiza para verificar el reparto.');
        if(change.kind)w.funding={...w.funding,[change.kind]:change.source};
        else Object.assign(w,change);
        w.revision=result.revision;
      }catch(error){
        status.textContent=error.message;
        button(status,'fund','Actualizar',reload);
        return false;
      }finally{
        delete root.dataset.saving;
        body.inert=false;extras.inert=false;select.disabled=refresh.disabled=false;
      }
      if(!root.contains(body)){reload();return false}
      draw();
      return true;
    }
    const {passes,open,left,cap,spent,closed,reserve,extra}=allocateWeek(w,date,swaps);
    body.replaceChildren();extras.replaceChildren();
    const hero=node(body,'div','w-hero');
    node(hero,'div','w-caption',left<0?'Exceso':closed?'Ahorro al cierre':future?'Comida y bares · Previsión semanal':'Comida y bares · Resto de la semana');
    node(hero,'div','w-total'+(left%100?' long':''),money(Math.abs(left)));
    node(hero,'div','w-spent',money(spent)+' de '+money(cap)+' usados en comida y bares');
    const meter=node(hero,'div','meter');
    const bar=node(meter,'progress','');
    node(meter,'span','',cap?Math.round(spent*100/cap)+'%':'—');bar.max=cap;bar.value=spent;bar.setAttribute('aria-label','Presupuesto utilizado');
    if(left>0&&!closed&&!future){
      const days=Math.round((Date.parse(w.end)-Date.parse(date))/864e5)+1;
      const last=new Date(w.end+'T12:00:00').toLocaleDateString('es',{weekday:'long',day:'numeric',month:'short'});
      node(hero,'div','w-pace','Hasta el '+last+(days>1?' · unos '+money(Math.floor(left/days))+' al día':''));
    }
    const prior=weeks.filter(x=>x.end<date).reduce((s,x)=>s+allocateWeek(x,date,x.swaps).left,0);
    const transport=transportBalance(w);
    const charges=(parent,rows)=>{
      for(const row of rows||[])node(parent,'div','charge',[fmt(row.day),row.name,row.card,money(row.cents)].filter(Boolean).join(' · '));
    };
    const movement=node(body,'details','wallet-side ride');
    const dec=w.start==='2026-12-28';
    const ride=node(movement,'summary','');
    const periodKey=transportMonth(w.start),extended=periodKey==='2027-01';
    const last=new Date(Date.UTC(+periodKey.slice(0,4),+periodKey.slice(5,7),0)).toISOString().slice(0,10);
    node(ride,'span','','Transporte variable · '+(extended?'28 dic – 31 ene':'1–'+fmt(last)));
    const used=transport.spent;
    node(ride,'strong','',transport.left==null?money(used)+' usados':(transport.left<0?'Exceso ':'Quedan ')+money(Math.abs(transport.left)));
    node(ride,'small','',money(used)+' usados'+(transport.cap==null?'':' de '+money(transport.cap))+' · Ver gastos');
    if(transport.cap>0){
      const progress=node(ride,'progress','');
      progress.max=transport.cap;progress.value=used;progress.setAttribute('aria-label','Presupuesto consumido');
    }
    if(transport.cap!=null)node(movement,'p','','Inicio · '+money(transport.cap));
    let balance=transport.cap;
    const history=[...(w.mobility||[])].sort((a,b)=>a.day.localeCompare(b.day));
    if(!history.length)node(movement,'small','','Sin gastos registrados.');
    for(const entry of history){
      const row=node(movement,'div','charge');

      node(row,'b','',fmt(entry.day)+' · '+entry.name+' · −'+money(entry.cents));
      if(balance!=null)balance-=entry.cents;
      node(row,'small','',[entry.card,balance==null?'':'Saldo '+money(balance)].filter(Boolean).join(' · '));
    }
    node(movement,'small','',extended?'Un solo saldo desde el 28 de diciembre hasta el 31 de enero. El abono BVG va aparte.':'El saldo es mensual y se comparte entre semanas. BVG fijo va aparte.');
    const {groups,coverage}=amountsFor(w,date);
    const labelFor=k=>k==='bars'?'Bares':k==='delivery'?'Delivery':names[k];
    // Confirmations stay visible in actions while the rarely used controls fold away.
    const actions=node(body,'div','wallet-actions');
    const settings=node(actions,'details','wallet-side week-settings');
    node(settings,'summary','','Ajustes de la semana');
    function preview(parent,next){
      const after=flexible(next.week||w,date,next.swaps||swaps,counts);
      for(const g of groups){
        const value=after.groups[g.i].available;
        if(g.available!==value)node(parent,'div','charge',names[g.i]+' · '+money(g.available)+' → '+money(value));
      }
      node(parent,'small','','Total semanal sin cambios · '+money(left));
      return after;
    }
    function movePanel(parent,p){
      const trial=node(parent,'div','move-preview');
      for(let j=0;j<3;j++)if(j!==p.group)button(parent,'fund','A '+names[j],()=>{
        trial.replaceChildren();
        const next={...swaps,[p.id]:j};
        node(trial,'b','',names[p.group]+' → '+names[j]+' · '+money(p.value));
        preview(trial,{swaps:next});
        node(trial,'small','','El reparto cambia para ambos. Las compras conservan su categoría.');
        button(trial,'','Confirmar cambio',async()=>{
          if(!await persist({swaps:next,counts},trial))return;
          const msg=node(body.querySelector('.wallet-actions'),'div','wallet-side notice',money(p.value)+' de '+names[p.group]+' a '+names[j]+' · Guardado para ambos');
          button(msg,'fund','Deshacer',()=>persist({swaps,counts},msg));
        });
        button(trial,'fund','Cancelar',()=>trial.replaceChildren());
      });
      parent.append(trial);
    }
    if(!closed){
      const oldSwaps=prefs(key),oldCounts=prefs(key+':counts');
      if(!w.revision&&(Object.keys(oldSwaps).length||Object.keys(oldCounts).length)){
        const legacy=node(settings,'details','wallet-side legacy');
        node(legacy,'summary','','Revisar reparto anterior de este dispositivo');
        preview(legacy,{swaps:oldSwaps});
        for(const [i,n] of Object.entries(oldCounts))node(legacy,'small','',names[i]+' · '+n+' cupones');
        button(legacy,'fund','Compartir este reparto con ambos',()=>persist({swaps:oldSwaps,counts:oldCounts},legacy));
      }
      const moves=node(settings,'details','wallet-side moves');
      node(moves,'summary','','Mover un cupón entre categorías');
      node(moves,'small','','Elige el cupón de origen y luego el destino. Solo se mueven cupones originales sin utilizar.');
      if(!open.length)node(moves,'p','','No quedan cupones completos sin utilizar.');
      for(const p of open){
        const opt=node(moves,'details','charge');
        node(opt,'summary','',names[p.group]+' · '+money(p.value));
        movePanel(opt,p);
      }
    }
    const line=node(body,'div','w-figures');
    function figure(label,value){
      const cell=node(line,'div','');
      node(cell,'small','',label);
      node(cell,'strong','',money(Math.abs(value)));
    }
    const savedBalance=closed?left:reserve;
    if(classic||closed)figure(savedBalance<0?'Por compensar':closed?'Ahorro al cierre':'Ahorro provisional',savedBalance);
    figure(prior<0?'Exceso acumulado':'Ahorro acumulado',prior);
    if(!closed)button(body,'w-mode',classic?'Ver reparto flexible':'Ver cupones originales y moverlos ›',()=>{classic=!classic;draw()});
    if(!closed&&!classic){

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
        // The budget is spent by its own purchases or lent to cover another category.
        const lent=coverage.flatMap(c=>c.sources.filter(x=>x.i===i).map(x=>({kind:c.kind,cents:x.cents})));
        const lentTotal=sumCharges(lent),over=Math.max(0,-g.remaining);
        node(title,'small','',over?money(item.spent)+' de '+money(g.cap):lentTotal?money(lentTotal)+' para otros gastos':'de '+money(g.cap));
        const amount=node(head,'span','w-amount',over?'+'+money(over):money(g.available));
        node(amount,'small','',over?'De más':'Quedan');
        const split=node(head,'span','w-split');split.setAttribute('aria-hidden','true');
        for(const [cls,cents] of [['own',Math.min(item.spent,g.cap)],['lent',lentTotal],['free',g.available]])
          if(cents)node(split,'i',cls).style.flexGrow=cents;
        const detail=node(card,'div','pass-content');
        const sum=(label,cents)=>{
          const line=node(detail,'div','w-sum');
          node(line,'span','',label);node(line,'b','',cents);
        };
        sum('Presupuesto',money(g.cap));
        sum('Compras de '+names[i],'−'+money(item.spent));
        for(const c of coverage){
          const from=c.sources.find(x=>x.i===i);
          if(from)sum('Cubrió '+labelFor(c.kind),'−'+money(from.cents));
          if(c.kind===i||(c.kind==='delivery'&&i===2)){
            for(const source of c.sources)sum('Lo cubrió '+names[source.i],'+'+money(source.cents));
            if(c.rest)sum('Sin cubrir',money(c.rest));
          }
        }
        sum('Quedan',money(g.available));
        if(item.visits.length){
          const list=node(detail,'details','w-visits');list.open=true;
          node(list,'summary','','Compras · '+item.visits.length);
          charges(list,item.visits);
        }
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
          // Splitting a few euros is noise. Keep the control if a split is already saved.
          if(g.available<1000&&n<2&&!counts[i])continue;
          const controls=node(detail,'div','w-controls');
          async function adjust(delta){
            const next={...counts};
            if(delta===0)delete next[i];else next[i]=n+delta;
            if(await persist({swaps,counts:next},detail))body.querySelector('.w-'+i).open=true;
          }
          node(detail,'small','','Cambia la cantidad de cupones para ambos sin mover dinero.');
          const minus=button(controls,'','−',()=>adjust(-1));
          minus.disabled=n<=1;minus.setAttribute('aria-label','Un cupón menos en '+names[i]);
          node(controls,'span','','Dividir el saldo en '+n+(n===1?' cupón':' cupones'));
          const plus=button(controls,'','+',()=>adjust(1));
          plus.disabled=n>=Math.min(g.available,12);plus.setAttribute('aria-label','Un cupón más en '+names[i]);
          if(counts[i])button(detail,'w-auto','Restaurar reparto automático',()=>adjust(0));
        }
      }
      const pub=barsBalance(w);
      if(w.bars?.length||pub.cap){
        const cover=coverage.find(c=>c.kind==='bars')||{amount:0,sources:[],rest:0};
        const card=node(stack,'details','w-pass w-expand w-bars');
        const head=node(card,'summary','w-head');
        const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
        icon.setAttribute('viewBox','-1 -1 26 26');icon.setAttribute('aria-hidden','true');
        const path=document.createElementNS(icon.namespaceURI,'path');
        path.setAttribute('d','M5 8h11v12H5ZM16 11h3a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-3M8.500 12v4M12.500 12v4M5 8a3 3 0 0 1 3-4 4 4 0 0 1 7 1 2 2 0 0 1 1 3');
        icon.append(path);head.append(icon);
        const title=node(head,'span','category','Bares');
        const from=cover.sources.map(s=>names[s.i]).join(' y ');
        const over=Math.max(0,-pub.left);
        node(title,'small','',pub.cap?money(pub.spent)+' de '+money(pub.cap)+(extended?' hasta el 31 ene':' este mes'):from?'Sin cupones propios · cubre '+from:'Sin cupones ni saldo para cubrirlo');
        node(node(head,'span','w-amount',!pub.cap?money(cover.amount):over?'+'+money(over):money(pub.left)),'small','',!pub.cap?'Gastado':over?'De más':'Quedan');
        if(pub.cap){
          const split=node(head,'span','w-split');split.setAttribute('aria-hidden','true');
          for(const [cls,cents] of [['own',Math.min(pub.spent,pub.cap)],['free',Math.max(0,pub.left)]])
            if(cents)node(split,'i',cls).style.flexGrow=cents;
        }
        const detail=node(card,'div','pass-content');
        const lines=pub.cap?[['Presupuesto',pub.cap],['Gastos de bares',-pub.spent]]:[];
        lines.push(...cover.sources.map(s=>['Lo cubrió '+names[s.i],s.cents]));
        if(pub.cap&&over>cover.amount)lines.push(['Excesos de otras semanas',over-cover.amount]);
        if(cover.rest)lines.push(['Sin cubrir',cover.rest]);
        if(pub.cap)lines.push(['Quedan',Math.max(0,pub.left)]);
        for(const [label,cents] of lines){
          const line=node(detail,'div','w-sum');
          node(line,'span','',label);node(line,'b','',money(cents));
        }
        charges(detail,w.bars);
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
            movePanel(detail,p);
          }
        });
        b.setAttribute('aria-expanded','false');
        node(b,'span','',over?'Exceso':used?'✓ Usado':closed?'Sin usar':future?'Previsto':'Disponible');
      }
      for(const v of extra.filter(x=>x.group===i))node(detail,'div','w-extra','Sin cupón · '+v.name+' · '+money(v.cents));
    }
    }
    body.append(actions,movement);
    if(dec){
      for(const [name,rows] of [['Suscripciones',w.subscriptions],['Otros gastos',w.other]]){
        if(!rows?.length)continue;
        const box=node(body,'details','wallet-side');
        node(box,'summary','',name+' · 28–31 dic · '+money(sumCharges(rows)));
        charges(box,rows);
      }
    }
    // The New Year week starts in December. Any January week carries that month's budget.
    const period=dec?weeks.find(x=>x.start.startsWith('2027-01')):w;
    if(period?.monthCap)drawMonth(period,dec&&date<'2027-01-01');
    function drawMonth(period,preview){
      const {monthCap,monthLimits={},goal,outlook}=period;
      const month=new Intl.DateTimeFormat('es',{month:'long',timeZone:'UTC'}).format(new Date(period.start));
      const cents=v=>Math.round(v*100);
      const total=values=>Object.values(values).reduce((n,v)=>n+cents(v),0);
      function panel(label,amount,hint){
        const box=node(area,'details','wallet-side budget-box');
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
      const area=node(body,'details','wallet-side month-plan');
      const top=node(area,'summary','',(preview?'Próximo mes · ':'Plan de ')+month);
      node(top,'small','','Tope, gastos fijos y margen');
      const plan=panel('Tope de '+month,money(monthCap),'Incluye suscripciones');
      for(const [name,value] of Object.entries(monthLimits)){
        if(value>0)row(plan,name,cents(value));
      }
      if(goal&&cents(goal)<monthCap)row(plan,'Objetivo',cents(goal));
      node(plan,'small','','Sin asignar cubre gastos sin partida propia. Es parte del tope, no efectivo disponible.');
      node(area,'h2','','Compromisos de '+month);
      const fixed=outlook?.fixed;
      if(fixed){
        const bills=panel('Gastos fijos',money(total(fixed)),'Fuera del tope variable');
        for(const [label,value] of Object.entries(fixed))row(bills,label,cents(value));
        node(bills,'small','','Previsión del mes completo, incluidos pagos ya realizados.');
      }
      const sub=cents(monthLimits.Suscripciones||0);
      const stream=outlook?.streaming;
      const subs=panel('Suscripciones',money(sub),'Dentro de '+money(monthCap));
      if(period.subscriptions?.length){
        row(subs,'Registrado este mes',sumCharges(period.subscriptions));
        charges(subs,period.subscriptions);
        row(subs,'Saldo de suscripciones',sub-sumCharges(period.subscriptions));
      }
      if(stream){
        row(subs,'Streaming estimado',total(stream));
        for(const [label,value] of Object.entries(stream))row(subs,label,cents(value));
        row(subs,'Resto del tope',sub-total(stream));
        node(subs,'small','','Renovaciones por confirmar.');
      }else node(subs,'small','','Incluye streaming y servicios digitales. Desglose pendiente de confirmar.');
      node(area,'h2','','Salud financiera');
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

    for(const c of coverage){
      // The flexible cards already explain fixed coverage. Keep only choices here.
      if(typeof c.kind!=='string'&&!classic&&!closed)continue;
      const label=labelFor(c.kind);
      const box=node(settings,'details','wallet-side');
      const breakdown=c.sources.map(s=>names[s.i]+' '+money(s.cents));
      if(c.rest)breakdown.push('Sin cubrir '+money(c.rest));
      node(box,'summary','',label+' · '+money(c.amount)+' · De qué categoría sale');
      node(box,'p','',breakdown.join(' · '));

      charges(box,c.kind==='bars'?w.bars:w.items[c.kind==='delivery'?2:c.kind].visits);
      if(!closed&&typeof c.kind==='string'){
        const chosen=w.funding?.[c.kind];
        const status=node(box,'small','','Primero se usa '+names[chosen??1]+'. Si falta, se usa otra categoría. Elige otra prioridad para ver el efecto.');
        status.setAttribute('role','status');
        for(const i of [1,0]){
          const pick=button(box,'fund','Primero '+names[i],()=>{
            box.querySelector('.move-preview')?.remove();
            const trial=node(box,'div','move-preview');
            const change=preview(trial,{week:{...w,funding:{...w.funding,[c.kind]:i}}});
            const updated=change.coverage.find(x=>x.kind===c.kind);
            node(trial,'p','',updated.sources.map(x=>names[x.i]+' '+money(x.cents)).join(' · ')||'Sin saldo disponible');
            button(trial,'','Confirmar para ambos',async()=>{
              if(!await persist({kind:c.kind,source:i},trial))return;
              const msg=node(body.querySelector('.wallet-actions'),'div','wallet-side notice',label+' · Prioridad guardada para ambos en '+names[i]);
              msg.setAttribute('role','status');
            });
            button(trial,'fund','Cancelar',()=>trial.remove());
          });
          pick.setAttribute('aria-pressed',String(i===chosen));
        }
      }
    }
    if(!classic&&body.querySelector('.w-mode'))settings.append(body.querySelector('.w-mode'));
    settings.hidden=settings.childElementCount<2;
    const rules=node(extras,'details','w-rules');
    node(rules,'summary','','Cómo funciona la cartera');
    node(rules,'small','w-foot','Puedes usar los cupones en cualquier orden. El sobrante de cada semana se suma al ahorro acumulado y los excesos lo reducen. La semana siguiente empieza con su propio presupuesto.');
    node(rules,'small','w-foot','En el reparto flexible se resta el gasto real, incluidos pendientes. En la vista original se cuenta una visita por comercio, tarjeta, categoría y día. Se usa el cupón más pequeño que cubra la compra o el mayor si ninguno alcanza. El ahorro es presupuesto sin gastar. El cierre se recalcula si llegan cargos atrasados.');
    if(w.start==='2026-12-28')node(rules,'small','w-foot','La cena de madrugada ya se descontó al definir los 132 € del 28 al 31 de diciembre. A ese importe se suman los cupones del 1 al 3 de enero.');
  }
  select.onchange=draw;draw();
}
