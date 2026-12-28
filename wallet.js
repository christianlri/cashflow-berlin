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
if(typeof module!=='undefined')module.exports={allocateWeek};

function showWallet(root,weeks,date,reload){
  const names=['Supermercado','Restaurantes','Delivery'];
  const paths=[
    'M3 4h3l3 12h10l2-9H7M10 20h.1M18 20h.1',
    'M4 3v6q0 3 3 3t3-3V3M7 3v18M19 21V3q-5 4-5 11h5',
    'M3 8h18v13H3zM8 10V7a4 4 0 0 1 8 0v3M9 15h6'
  ];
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
  function draw(){
    const w=weeks[select.selectedIndex], key='wallet:'+w.start;
    const future=w.start>date;
    let swaps={};
    try{swaps=JSON.parse(localStorage.getItem(key))||{}}catch{}
    const {passes,open,left,cap,spent,closed,reserve,extra}=allocateWeek(w,date,swaps);
    body.replaceChildren();
    const hero=node(body,'div','w-hero');
    node(hero,'div','w-caption',closed?'SEMANA CERRADA':future?'PRÓXIMA SEMANA':'DISPONIBLE ESTA SEMANA');
    node(hero,'div','w-total',money(Math.abs(left))+(left<0?' de exceso':closed?' de ahorro':''));
    node(hero,'div','',money(spent)+' de '+money(cap)+' usados');
    const bar=node(hero,'progress','');bar.max=cap;bar.value=spent;bar.setAttribute('aria-label','Presupuesto utilizado');
    if(!closed)node(hero,'div','w-summary',open.length+' cupones · '+(reserve<0?'Ajusta '+money(-reserve)+' entre ellos':'Ahorro provisional '+money(reserve)));
    const prior=weeks.filter(x=>x.end<date).reduce((s,x)=>s+allocateWeek(x,date).left,0);
    node(body,'div','w-saved',prior<0?'Exceso neto de semanas cerradas '+money(-prior):'Ahorro neto de semanas cerradas  '+money(prior));
    node(body,'h2','',closed?'Resumen de cupones':'Elige tu cupón');
    node(body,'small','',closed?'El saldo no pasa a la semana siguiente.':'Úsalos en cualquier orden. Toca uno para ver los detalles.');
    for(let i=0;i<3;i++){
      const list=passes.filter(p=>p.group===i);
      const card=node(body,'div','w-pass w-'+i+(!list.length?' empty':''));
      const head=node(card,'div','w-head');
      const icon=node(head,'span','w-icon');
      icon.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[i]+'"/></svg>';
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
    node(body,'small','w-foot','BigQuery · Una visita por comercio, tarjeta, categoría y día. Se usa el cupón más pequeño que cubra la compra o el mayor si ninguno alcanza. El ahorro es presupuesto sin gastar. El cierre se recalcula si llegan cargos atrasados.');
    if(w.start==='2026-12-28')node(body,'small','w-foot','La cena de madrugada ya se descontó al definir los 132 €.');
  }
  select.onchange=draw;draw();
}
