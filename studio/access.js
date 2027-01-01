import { createHmac, randomBytes, timingSafeEqual, scrypt, scryptSync } from 'node:crypto';
import { promisify } from 'node:util';
import { check, uid, Problem } from './store.js';

const derive=promisify(scrypt);
const salt='OGGY-ADDA-admin-initial-v2';
const initial=Buffer.from('6e041ed3e6b3c1f7d7fe086770e3ecf0e9839abd58b8a66becaaf55d3d9b73e8','hex');
const equal=(a,b)=>a.length===b.length && timingSafeEqual(a,b);
const normalize=x=>typeof x==='string'?x.trim().toLowerCase():'';
const valid=x=>x.length<=254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x);
const secretText=()=>randomBytes(32).toString('base64url');

export function createAccess(store) {
  const {config,get,run,all,event,permission}=store;
  const address=normalize(config.adminEmail);
  if (!valid(address)) throw Error('Set ADMIN_EMAIL to your own email address in Environment.');
  if (config.adminPin && (config.adminPin.length<4 || config.adminPin.length>128)) throw Error('ADMIN_PIN must be 4–128 characters.');
  if (config.deviceKey && config.deviceKey.length<24) throw Error('Use a random ADMIN_DEVICE_KEY with at least 24 characters.');
  const adminHash=config.adminPin?scryptSync(config.adminPin,salt,32):initial;
  const sessions=new Map(), prefix=config.secure?'__Host-':'';
  const tag=(label,value)=>createHmac('sha256',config.secret).update(label+'\0'+value).digest('hex');
  const cookie=(name,token,age)=>prefix+name+'='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+age+(config.secure?'; Secure':'');
  const read=(req,name)=>(req.headers.cookie||'').split(/;\s*/).find(c=>c.startsWith(prefix+name+'='))?.split('=')[1]||'';
  const device=tag('trusted-browser',address+'\0'+(config.deviceKey||''));
  const needsDevice=req=>!!config.deviceKey && read(req,'oggyDevice')!==device;
  function account(id) {
    const row=get('SELECT * FROM members WHERE id=?',id);
    check(row,'No such user.',404);
    return row;
  }
  function expireSessions(id) {
    for (const [key,s] of sessions) if (s.id===id) sessions.delete(key);
  }
  function clean(){
    for(const [key,s] of sessions) if (s.until<=Date.now())sessions.delete(key);
    run('DELETE FROM throttle WHERE until<=?',Date.now());
  }
  function session(req){
    const token=read(req,'oggySession');
    const value=sessions.get(token);
    if (!value || value.until<=Date.now() || !permission(value.id)) {
      sessions.delete(token); return null;
    }
    if(value.id!=='admin' && Date.now()-value.seen>15000){
      value.seen=Date.now(); run('UPDATE members SET lastSeen=? WHERE id=?',value.seen,value.id);
    }
    return value;
  }
  function logout(req,res) {
    sessions.delete(read(req,'oggySession'));
    res.setHeader('Set-Cookie',cookie('oggySession','',0));
  }
  async function login(req,res,body,admin) {
    const email=normalize(body.email);
    const input=typeof body.key==='string' && body.key.length<=256?body.key.trim():'';
    const ip=config.secure ? (req.headers['x-forwarded-for']||'').split(',').at(-1).trim() || req.socket.remoteAddress :req.socket.remoteAddress;
    const now=Date.now();
    const ids=[tag('network',ip),tag(admin?'admin-account':'account',email)];
    for (const [idx,id] of ids.entries()){
      const item=get('SELECT * FROM throttle WHERE id=?',id);
      if (item && item.until>now && item.attempts>=(idx===0?18:admin?5:10))
        throw new Problem(429,'Too many attempts. Try again in 15 minutes.');
    }
    // Reserve the attempt before awaiting the PIN comparison.
    for (const id of ids)run(`INSERT INTO throttle VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET
      attempts=CASE WHEN until<=? THEN 1 ELSE attempts+1 END,
      until=CASE WHEN until<=? THEN excluded.until ELSE until END`,id,now+900000,now,now);
    let actor=null;
    const cookies=[];
    if (admin){
      const hash=await derive(input,salt,32);
      const proof=typeof body.deviceKey==='string'?body.deviceKey.trim():'';
      const deviceOK=!needsDevice(req) || (config.deviceKey && equal(Buffer.from(tag('proof',proof)),Buffer.from(tag('proof',config.deviceKey))));
      if (equal(hash,adminHash) && email===address && deviceOK) {
        actor={id:'admin',email:address};
        if (needsDevice(req))cookies.push(cookie('oggyDevice',device,7776000));
      }
    } else {
      const user=get('SELECT * FROM members WHERE email=?',email);
      if (equal(Buffer.from(tag('user-key',input)),Buffer.from(user?.hash||'0'.repeat(64))) && user && email!==address && permission(user.id)) {
        actor={id:user.id,email:user.email};
        run('UPDATE members SET lastLogin=?,lastSeen=?,logins=logins+1 WHERE id=?',now,now,user.id);
      }
    }
    check(actor,'Email or key is incorrect, inactive or expired.',401);
    run('DELETE FROM throttle WHERE id IN (?,?)',...ids);
    clean();
    const own=[...sessions.entries()].filter(([,s])=>s.id===actor.id);
    if (own.length>=8)sessions.delete(own[0][0]);
    const token=secretText(),life=admin?24*3600:7*86400;
    const item={...actor,seen:now,until:Math.min(now+life*1000,admin?Infinity:account(actor.id).expires||Infinity)};
    sessions.delete(read(req,'oggySession'));
    sessions.set(token,item);
    cookies.push(cookie('oggySession',token,life));
    res.setHeader('Set-Cookie',cookies);
    event('save',admin?'Administrator':'Studio access','Signed in',actor.id);
    return item;
  }
  function manage(action,id,body) {
    const now=Date.now();
    const user=action==='issue'?null:account(id);
    const email=user?.email||normalize(body.email);
    check(valid(email) && email!==address,'Use a valid member email different from your admin email.');
    if (!user)check(!get('SELECT id FROM members WHERE email=?',email),'This email already has an account. Rotate its key instead.',409);
    const cap=body.cap??Math.min(user?.cap||1,config.maxStreams);
    const quota=body.quota??user?.quota??0;
    check(Number.isSafeInteger(quota) && quota>=0,'Enter a valid storage allowance.');
    const expires=body.expires===undefined?user?.expires??null:body.expires;
    check(Number.isSafeInteger(cap) && cap>=1 && cap<=config.maxStreams,'Choose a slot limit within the server capacity.');
    if (['issue','settings','rotate','enable'].includes(action)){
      check(expires===null || (Number.isSafeInteger(expires) && expires>now && expires<8640000000000000),'Pick a future expiry date or leave it empty.');
    }
    let key,owner=user?.id||uid();
    if(action==='issue'||action==='rotate'){
      key='OA_'+secretText();
      run(`INSERT INTO members(id,email,hash,tail,state,created,issued,expires,cap,quota) VALUES(?,?,?,?,'enabled',?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET hash=excluded.hash,tail=excluded.tail,issued=excluded.issued,
        expires=excluded.expires,cap=excluded.cap,quota=excluded.quota,state='enabled'`,owner,email,tag('user-key',key),key.slice(-4),now,now,expires,cap,quota);
      expireSessions(owner);
      run('DELETE FROM throttle WHERE id=?',tag('account',email));
    }else if(action==='settings'){
      if (user.expires && user.expires<=now) expireSessions(owner);
      run('UPDATE members SET expires=?,cap=?,quota=? WHERE id=?',expires,cap,quota,owner);
    }else if(action==='enable'){
      check(user.hash,'Generate a replacement key to restore access.',409);
      run("UPDATE members SET state='enabled',expires=? WHERE id=?",expires,owner);
    }else if (action==='suspend'||action==='revoke'){
      if(action==='suspend'){
        check(user.hash,'This key is already revoked.',409);
        run("UPDATE members SET state='suspended' WHERE id=?",owner);
      }else run("UPDATE members SET state='revoked',hash=NULL,tail=NULL WHERE id=?",owner);
      expireSessions(owner);
    }else throw new Problem(400,'Unsupported action.');
    if(action==='rotate'||action==='revoke')run('DELETE FROM telegram_bots WHERE owner=?',owner);
    const message=({issue:'Access key issued',rotate:'Replacement key issued',enable:'Access restored',suspend:'User suspended',revoke:'Access revoked',settings:'Limits updated'})[action];
    event('save',email,message);
    return {owner,email,key};
  }
  function online(id){
    for(const s of sessions.values())if(s.id===id && s.until>Date.now() && Date.now()-s.seen<75000)return true;
    return false;
  }
  return {address,needsDevice,session,login,logout,manage,clean,online,expireSessions};
}

