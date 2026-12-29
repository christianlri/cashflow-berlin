const {sha}=require('./coach');
function name(s){
  const n=s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
  if(/^(rewe|reve|rebe)/.test(n))return 'rewe';
  if(/^(kauflan|coflan|koflan)/.test(n))return 'kaufland';
  return n;
}
function card(s){
  const n=s.toLowerCase();
  return /amex|american express/.test(n)?'amex':n.includes('premia')?'premia':n.trim();
}
function reason(x,y){
  if(x.id===y.id)return 'Misma fecha, tarjeta, comercio, importe y referencia';
  if(Math.abs(Date.parse(x.date)-Date.parse(y.date))>86400000)return '';
  const a=name(x.merchant),b=name(y.merchant);
  const same=a===b||(Math.min(a.length,b.length)>=5&&(a.startsWith(b)||b.startsWith(a)));
  const account=card(x.account)===card(y.account);
  const diff=Math.abs(x.eur-y.eur);
  if(!account&&!same)return '';
  if(x.currency!==y.currency){
    if(diff<=Math.max(.25,x.eur*.16))return 'Importes cercanos en monedas distintas';
    if(account&&same)return 'Mismo comercio en otra moneda';
  }else if(Math.abs(x.amount-y.amount)<.005)return 'Importe igual en fecha cercana';
  else if(account&&same&&diff<=Math.max(.1,x.eur*.05))return 'Importe similar, posible ajuste';
  return '';
}
function review(items,existing){
  const seen=[...existing],accepted=[],checks=[];
  for(const [index,x] of items.entries()){
    const candidates=seen.filter(y=>reason(x,y)).sort((a,b)=>Number(b.id===x.id)-Number(a.id===x.id));
    const exact=candidates.find(y=>x.id===y.id);
    const settle=exact&&!exact.batchRow&&exact.status==='pending'&&x.status==='confirmed'&&
      (!x.payer||!exact.payer||x.payer===exact.payer);
    const token=sha(JSON.stringify([x.id,candidates.map(y=>y.id).sort()]));
    const separate=candidates.length&&x.separate===token&&!exact;
    const conflict=exact&&x.payer&&exact.payer&&x.payer!==exact.payer;
    const state=settle?'settle':conflict?'conflict':exact?'duplicate':!candidates.length||separate?'new':'review';
    const matches=candidates.slice(0,5).map(y=>({
      reason:reason(x,y),date:y.date,account:y.account,merchant:y.merchant,currency:y.currency,
      amount:y.amount,payer:y.payer,source:y.source,reference:y.reference,batchRow:y.batchRow,status:y.status
    }));
    checks.push({state,matches,token});
    if(state==='new'||settle){
      accepted.push({...x,distinctPurchase:!!separate});
      if(!settle)seen.push({...x,batchRow:index+1});
      else seen[seen.indexOf(exact)]={...exact,status:'confirmed'};
    }
  }
  return {checks,accepted};
}
module.exports={review,reason};
