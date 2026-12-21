const {randomBytes}=require('node:crypto');
const {sha}=require('./coach');
const cookie='__Host-cfDevice';
function read(req){
  return /(?:^|; )__Host-cfDevice=([\w-]{48})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
}
function issue(res,clear=false){
  const value=clear?'':randomBytes(36).toString('base64url');
  res.setHeader('Set-Cookie',cookie+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+(clear?0:7776000));
  return sha(value);
}
module.exports={read,issue};
module.exports.canView=async req=>{
  const key=read(req);
  if(!key)return false;
  try{return !!await require('./coach-store').device(key)}catch{return false}
};
