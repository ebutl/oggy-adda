import { createHash,randomBytes,timingSafeEqual } from 'node:crypto';
import { check,Problem,title } from './store.js';

// Only dedicated bots, private chat and a paired numeric Telegram user ID are accepted.
const TOKEN=/^\d{5,16}:[A-Za-z0-9_-]{25,100}$/;
const TGID=/^[1-9]\d{0,15}$/;
const ID=/^[a-f0-9]{24}$/;
const hash=x=>createHash('sha256').update(x).digest('hex');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const button=(text,callback_data)=>({text:String(text).slice(0,60),callback_data});
const cap=x=>String(x??'').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,100);
const number=x=>x==null?'—':Number(x).toLocaleString('en-US');
const size=x=>((Number(x)||0)/1048576).toFixed(1)+' MiB';
const back=[button('🏠 Main menu','home')];
const PAGE=6;
const safeError=(e)=>e instanceof Problem?e.message:'Could not complete that operation. Open the web panel for details.';

export function createTelegram(store,auth,streams,library,report){
  const {config,get,all,run,seal,unlock,permission,slot,video,event}=store;
  const workers=new Map(), busy=new Set(), pending=new Map(), renameInputs=new Map();
  let closed=false, timer;
  const mode=owner=>owner==='admin'?'Administrator':'Member';
  const own=(owner)=>owner==='admin'?null:owner;
  const row=owner=>get('SELECT * FROM telegram_bots WHERE owner=?',owner);
  const publicRow=r=>r?{connected:true,username:r.username,telegramId:r.telegramId,paired:!!r.paired,
      expires:r.pairExpires,connectedAt:r.created,lastSeen:r.lastSeen,error:r.error,active:!!permission(r.owner)}:{connected:false};
  function status(owner){
    return {role:mode(owner),bot:publicRow(row(owner)),temporary:!!config.temporary,
      ...(owner==='admin'?{bots:all('SELECT owner,username,telegramId,paired,created,lastSeen,error,pairExpires FROM telegram_bots ORDER BY created DESC')
        .map(r=>({owner:r.owner,email:r.owner==='admin'?auth.address:get('SELECT email FROM members WHERE id=?',r.owner)?.email||'Unknown member',...publicRow(r)}))}:{})};
  }
  class TelegramProblem extends Error{
    constructor(code){super('Telegram request failed');this.code=code;}
  }
  async function call(token,method,body={},signal){
    // URL never reaches logs or responses; credentials never reach chat or browser after submit.
    if(config.telegramTransport)return config.telegramTransport(token,method,body,signal);
    try{
      const options={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
        redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(method==='getUpdates'?35000:12000)]):AbortSignal.timeout(12000)};
      const response=await fetch('https://api.telegram.org/bot'+token+'/'+method,options);
      const data=await response.json();
      if(!response.ok||!data.ok)throw new TelegramProblem(data.error_code||response.status);
      return data.result;
    }catch(e){if(e instanceof TelegramProblem)throw e;throw new TelegramProblem(0);}
  }
  function interrupt(owner){
    const w=workers.get(owner);if(w){clearTimeout(w.timer);workers.delete(owner);w.controller.abort();}
    for(const [key,p] of pending)if(p.owner===owner)pending.delete(key);
    renameInputs.delete(owner);
  }
  function disconnect(owner){
    check(!busy.has(owner),'Please wait for bot setup to finish.',409);
    interrupt(owner);run('DELETE FROM telegram_bots WHERE owner=?',owner);
    event('save','Telegram','Bot disconnected',owner);
    return status(owner);
  }
  async function configure(owner,body,valid=()=>true){
    check(permission(owner),'Access has expired.',403);
    check(!busy.has(owner),'A connection is already being configured.',409);
    const token=typeof body.token==='string'?body.token.trim():'';
    const telegramId=typeof body.telegramId==='string'?body.telegramId.trim():'';
    check(TOKEN.test(token),'Enter a valid BotFather bot token.');
    check(TGID.test(telegramId)&&Number.isSafeInteger(Number(telegramId)),'Enter your own positive numeric Telegram user ID.');
    check(row(owner)||get('SELECT count(*) AS n FROM telegram_bots').n<50,'Bot limit reached. Disconnect an unused bot first.',409);
    busy.add(owner);
    try{
      let me,webhook;
      try{[me,webhook]=await Promise.all([call(token,'getMe'),call(token,'getWebhookInfo')]);}
      catch{throw new Problem(400,'Telegram could not verify this bot. Check your token and network.');}
      check(me?.is_bot&&TGID.test(String(me.id))&&/^[A-Za-z0-9_]{5,32}$/.test(me.username),'A BotFather bot is required.');
      check(typeof webhook?.url==='string'&&!webhook.url,'This bot already has a webhook. Use a dedicated, unused bot.',409);
      check(!get('SELECT owner FROM telegram_bots WHERE botId=? AND owner!=?',String(me.id),owner),'This bot is already connected to another studio account.',409);
      check(valid()&&permission(owner)&&!closed,'Access changed. Sign in again.',401);
      check(row(owner)||get('SELECT count(*) AS n FROM telegram_bots').n<50,'Bot limit reached.',409);
      const code='pair_'+randomBytes(18).toString('base64url'),expires=Date.now()+10*60000,generation=randomBytes(12).toString('hex');
      interrupt(owner);
      run(`INSERT INTO telegram_bots(owner,botId,username,telegramId,sealed,generation,pairHash,pairExpires,paired,offset,created,lastSeen,error)
        VALUES(?,?,?,?,?,?,?,?,0,0,?,NULL,'')
        ON CONFLICT(owner) DO UPDATE SET botId=excluded.botId,username=excluded.username,telegramId=excluded.telegramId,
        sealed=excluded.sealed,generation=excluded.generation,pairHash=excluded.pairHash,pairExpires=excluded.pairExpires,
        paired=0,offset=0,created=excluded.created,lastSeen=NULL,error=''`,owner,String(me.id),me.username,telegramId,
        seal('telegram-bot:'+owner,token),generation,hash(code),expires,Date.now());
      event('save','Telegram','Dedicated bot connected: awaiting pairing',owner);
      return {...status(owner),pairLink:'https://t.me/'+me.username+'?start='+code,pairExpires:expires};
    }finally{busy.delete(owner);}
  }
  function active(w){if(closed||workers.get(w.owner)!==w)return false;const r=row(w.owner);return r?.generation===w.generation&&!!permission(w.owner);}
  function memberScope(owner,target){check(owner==='admin'||owner===target,'Access denied.',403);}
  const scopes=(owner)=>[own(owner),own(owner)];
  const slots=owner=>all('SELECT id,owner,name,status,started,startAt,endAt,yt,loop,video FROM slots WHERE (? IS NULL OR owner=?) ORDER BY updated DESC',...scopes(owner));
  const videos=owner=>all('SELECT id,owner,name,status,size,duration,sample FROM videos WHERE (? IS NULL OR owner=? OR sample=1) ORDER BY created DESC',...scopes(owner));
  const lists=owner=>all('SELECT id,owner,name,json_array_length(items) AS count FROM lists WHERE (? IS NULL OR owner=?) ORDER BY updated DESC',...scopes(owner));
  function label(owner,id){
    if(owner!=='admin')return '';
    return id==='admin'?' · Admin':' · '+cap(get('SELECT email FROM members WHERE id=?',id)?.email||'Member');
  }
  function pageRows(rows,offset,key,format){
    const page=Math.max(0,Math.min(Math.floor((rows.length-1)/PAGE),Number(offset)||0));
    const slice=rows.slice(page*PAGE,(page+1)*PAGE), keys=slice.map(r=>[button(format(r),key+':'+r.id)]);
    if(rows.length>PAGE){
      const nav=[];if(page>0)nav.push(button('◀ Previous',key+'p:'+(page-1)));
      if((page+1)*PAGE<rows.length)nav.push(button('Next ▶',key+'p:'+(page+1)));
      if(nav.length)keys.push(nav);
    }
    return {slice,keys,page};
  }
  function menu(owner){
    const rows=slots(owner), active=rows.filter(s=>['streaming','starting','reconnecting','scheduled','preparing'].includes(s.status)).length;
    const keyboard=[[button('📺 Streams','sp:0'),button('🎞 Videos','vp:0')],[button('📋 Playlists','lp:0'),button('📊 Analytics','stats')]];
    if(owner==='admin')keyboard.push([button('👥 Users','up:0'),button('🤖 Connected bots','bots')]);
    keyboard.push([button('🔄 Refresh','home')]);
    return {text:'✨ OGGY ADDA • '+mode(owner)+'\n━━━━━━━━━━━━━━━━\n📺 '+active+' active / '+rows.length+' streams\n🎞 '+videos(owner).length+' videos\n📋 '+lists(owner).length+' saved playlists\n\nChoose a section below. Secrets and uploads stay in the web panel.',keyboard};
  }
  function listMenu(owner,kind,page){
    const rows=kind==='s'?slots(owner):kind==='v'?videos(owner):kind==='l'?lists(owner):all('SELECT id,email,state,expires,cap FROM members ORDER BY created DESC');
    if(kind==='u')check(owner==='admin','Administrator access required.',403);
    const fmt=r=>kind==='s'?'📺 '+r.name+' · '+r.status:kind==='v'?'🎞 '+r.name:kind==='l'?'📋 '+r.name+' · '+r.count:'👤 '+r.email;
    const p=pageRows(rows,page,kind,fmt);
    return {text:({s:'📺 Streams & schedules',v:'🎞 Video library',l:'📋 Saved playlists',u:'👥 Members'})[kind]+'\n━━━━━━━━━━━━━━━━\n'+rows.length+' items'+(rows.length?' · page '+(p.page+1):'\nNo items yet.')+
      (p.slice.length?'\n\n'+p.slice.map((r,i)=>String(i+1)+'. '+cap(kind==='u'?r.email:r.name)+label(owner,r.owner||'admin')+' · '+cap(r.status||r.state||r.count||'')).join('\n'):''),keyboard:[...p.keys,back]};
  }
  function details(owner,kind,id){
    if(kind==='s'){
      const s=slot(id,own(owner));const a=streams.yt.describe(s.yt);streams.yt.poll();
      const status=s.status;
      const keys=[];
      if(['ready','ended','error'].includes(status))keys.push([button('▶ Start saved stream','ask:start:'+id)]);
      if(['streaming','starting','reconnecting','scheduled','preparing','stopping'].includes(status))keys.push([button('⏹ Stop / cancel','ask:stop:'+id)]);
      if(['ready','ended','error'].includes(status))keys.push([button('🗑 Delete saved slot','ask:dslot:'+id)]);
      keys.push([button('🔄 Refresh','s:'+id)],back);
      return {text:'📺 '+cap(s.name)+label(owner,s.owner)+'\n━━━━━━━━━━━━━━━━\nStatus: '+status+'\nLoop: '+(s.loop?'On':'Off')+
        '\n👁 Live viewers: '+number(a?.viewers)+'\n▶ Total views: '+number(a?.views)+'\n❤️ Likes: '+number(a?.likes)+'\n💬 Comments: '+number(a?.comments)+
        (a?.status==='disabled'?'\nSet the YouTube Data API key in the admin web panel.':'')+'\n'+(s.startAt?'Scheduled: '+new Date(s.startAt).toISOString()+'\n':'')+
        (s.note?cap(s.note):''),keyboard:keys};
    }
    if(kind==='v'){
      const v=video(id,own(owner));const keys=[];
      if(!v.sample)keys.push([button('✏ Rename','rename:'+id),button('🗑 Delete video','ask:dvideo:'+id)]);
      keys.push(back);return {text:'🎞 '+cap(v.name)+'\n━━━━━━━━━━━━━━━━\n'+cap(v.status)+' · '+size(v.size)+'\nDuration: '+Math.round(v.duration||0)+' sec\nUpload from the web studio.',keyboard:keys};
    }
    if(kind==='l'){
      const l=get('SELECT * FROM lists WHERE id=?',id);check(l,'Playlist not found.',404);memberScope(owner,l.owner);
      const names=JSON.parse(l.items).slice(0,12).map(i=>cap(video(i,l.owner).name));
      return {text:'📋 '+cap(l.name)+'\n━━━━━━━━━━━━━━━━\n'+JSON.parse(l.items).length+' clips\n'+names.map((v,i)=>(i+1)+'. '+v).join('\n')+'\nEdit the order in the web studio.',keyboard:[[button('🗑 Delete playlist','ask:dlist:'+id)],back]};
    }
    check(owner==='admin','Administrator access required.',403);
    const m=get('SELECT id,email,cap,state,expires,lastSeen FROM members WHERE id=?',id);check(m,'Member not found.',404);
    const keys=[];
    if(m.state==='enabled')keys.push([button('⏸ Suspend','ask:suspend:'+id)]);
    else if(m.state==='suspended')keys.push([button('✅ Enable','ask:enable:'+id)]);
    if(m.state!=='revoked')keys.push([button('🚫 Revoke key','ask:revoke:'+id)]);
    keys.push(back);
    return {text:'👤 '+cap(m.email)+'\n━━━━━━━━━━━━━━━━\nState: '+m.state+'\nStream slots: '+m.cap+'\nExpiry: '+(m.expires?new Date(m.expires).toISOString():'None')+'\nIssue or rotate keys and manage quotas in the web panel.',keyboard:keys};
  }
  function stats(owner){
    const rows=slots(owner), sums=get('SELECT COALESCE(SUM(seconds),0) AS seconds,COALESCE(SUM(bytes),0) AS bytes,COALESCE(SUM(starts),0) AS starts,COALESCE(SUM(failures),0) AS failures FROM usage WHERE (? IS NULL OR owner=?) AND day>=date(\'now\',\'-29 days\')',...scopes(owner));
    const s=store.storage(own(owner));
    const a=[...new Set(rows.map(r=>r.yt).filter(Boolean))].map(id=>streams.yt.describe(id)).filter(Boolean);streams.yt.poll();
    return {text:'📊 Analytics • rolling 30 days\n━━━━━━━━━━━━━━━━\n📺 Streams: '+rows.length+'\n⏱ Stream time: '+(sums.seconds/3600).toFixed(2)+' h\n📦 Sent: '+size(sums.bytes)+'\n▶ Starts: '+sums.starts+'\n⚠ Errors: '+sums.failures+'\n💾 Uploaded: '+size(s.used)+'\n👁 Live viewers (per linked video): '+(a.some(x=>x.viewers!=null)?number(a.reduce((n,x)=>n+(x.viewers||0),0)):'—')+
      '\nYouTube counts require the configured API key and linked public video IDs.',keyboard:[[button('🔄 Refresh','stats')],back]};
  }
  const mapping={start:'s',stop:'s',dslot:'s',dvideo:'v',dlist:'l',suspend:'u',enable:'u',revoke:'u'};
  function can(owner,action,id){
    const type=mapping[action];check(type,'Unsupported action.');check(ID.test(id),'Invalid selection.');
    if(type==='s'){const s=slot(id,own(owner));if(action==='start')check(permission(s.owner),'This account is inactive.',409);return {type,name:s.name};}
    if(type==='v'){const v=video(id,own(owner),true);check(!v.sample,'Sample media cannot be deleted.',409);return {type,name:v.name};}
    if(type==='l'){const l=get('SELECT * FROM lists WHERE id=?',id);check(l,'Playlist not found.',404);memberScope(owner,l.owner);return {type,name:l.name};}
    check(owner==='admin','Administrator access required.',403);const m=get('SELECT email FROM members WHERE id=?',id);check(m,'User not found.',404);return {type,name:m.email};
  }
  function apply(owner,action,id){
    const {name}=can(owner,action,id);
    if(action==='start'){const s=slot(id,own(owner));streams.startNow(id,s.owner);}
    else if(action==='stop')streams.stop(id,'Stopped from Telegram');
    else if(action==='dslot')streams.drop(id);
    else if(action==='dvideo'){const v=video(id,own(owner),true);library.drop(id,v.owner);}
    else if(action==='dlist'){const l=get('SELECT * FROM lists WHERE id=?',id);streams.playlists.removeList(owner==='admin'?'admin':l.owner,id);}
    else{const result=auth.manage(action,id,{});if(!permission(result.owner))streams.block(result.owner);else streams.playlists.kick();}
    event('save','Telegram',action+' confirmed for '+cap(name),owner);
    return {text:'✅ Action accepted: '+cap(name)+'\nCheck the Streams panel for final encoder status.',keyboard:[back]};
  }
  function action(owner,data){
    if(data==='home'){renameInputs.delete(owner);for(const [key,p] of pending)if(p.owner===owner)pending.delete(key);return menu(owner);}
    if(data==='stats')return stats(owner);
    if(data==='bots'){check(owner==='admin','Administrator access required.',403);const bots=all('SELECT username,paired,owner FROM telegram_bots ORDER BY created DESC LIMIT 25');return {text:'🤖 Connected bots\n━━━━━━━━━━━━━━━━\n'+(bots.map(b=>'@'+b.username+' · '+(b.paired?'Linked':'Pending')+label(owner,b.owner)).join('\n')||'No bots connected.'),keyboard:[back]};}
    const page=/^([svlu])p:(\d{1,4})$/.exec(data);if(page)return listMenu(owner,page[1],Number(page[2]));
    const detail=/^([svlu]):([a-f0-9]{24}|afterglow|aurora|drift)$/.exec(data);if(detail)return details(owner,detail[1],detail[2]);
    const rename=/^rename:([a-f0-9]{24})$/.exec(data);
    if(rename){const v=video(rename[1],own(owner),true);check(!v.sample,'Sample video cannot be renamed.',409);
      renameInputs.set(owner,{id:v.id,until:Date.now()+120000});
      return {text:'✏ Rename '+cap(v.name)+'\nSend the new video name within two minutes, or tap Cancel.',keyboard:[[button('Cancel','home')]]};}
    const request=/^ask:([a-z]+):([a-f0-9]{24})$/.exec(data);
    if(request){
      const selected=can(owner,request[1],request[2]);
      for(const [key,p] of pending)if(p.owner===owner)pending.delete(key);
      const nonce=randomBytes(12).toString('hex');
      pending.set(nonce,{owner,action:request[1],id:request[2],until:Date.now()+60000});
      return {text:'⚠ Confirm '+request[1]+'\n'+cap(selected.name)+(request[1]==='start'?'\nThis can broadcast to the saved YouTube destination.':'')+'\nConfirm within 60 seconds.',keyboard:[[button('Confirm','go:'+nonce),button('Cancel','home')]]};
    }
    const yes=/^go:([a-f0-9]{24})$/.exec(data);
    if(yes){const p=pending.get(yes[1]);check(p&&p.owner===owner&&p.until>Date.now(),'Confirmation expired. Open the menu and try again.',409);pending.delete(yes[1]);return apply(owner,p.action,p.id);}
    return menu(owner);
  }
  async function send(w,payload,messageId){
    if(!active(w))return;
    const body={chat_id:w.telegramId,text:String(payload.text).slice(0,3800),reply_markup:{inline_keyboard:payload.keyboard||[back]},link_preview_options:{is_disabled:true}};
    if(messageId){
      try{return await call(w.token,'editMessageText',{...body,message_id:messageId},w.controller.signal);}
      catch(e){if(!active(w))return;if(e?.code===400)return;} // An unchanged menu needs no duplicate.
    }
    if(active(w))return call(w.token,'sendMessage',body,w.controller.signal);
  }
  function matching(w,from,chat){return from&&!from.is_bot&&String(from.id)===w.telegramId&&chat?.type==='private'&&String(chat.id)===w.telegramId;}
  async function update(w,u){
    if(!active(w))return;
    const c=u.callback_query,m=u.message;
    if(c){
      if(!matching(w,c.from,c.message?.chat)||!row(w.owner)?.paired)return;
      if(c.message?.date && c.message.date*1000+1000<row(w.owner).created)return;
      await call(w.token,'answerCallbackQuery',{callback_query_id:String(c.id)},w.controller.signal).catch(()=>{});
      if(!active(w))return;
      let result;try{result=action(w.owner,typeof c.data==='string'?c.data:'home');}
      catch(e){result={text:'⚠ '+safeError(e),keyboard:[back]};}
      if(active(w))await send(w,result,c.message?.message_id);return;
    }
    if(!matching(w,m?.from,m?.chat)||typeof m.text!=='string')return;
    const r=row(w.owner);
    if(!r.paired){
      const match=/^\/start(?:@\w+)?\s+(pair_[A-Za-z0-9_-]+)$/.exec(m.text.trim());
      if(!match||Date.now()>r.pairExpires||!same(hash(match[1]),r.pairHash))return send(w,{text:'🔒 Open the pairing link from your signed-in OGGY ADDA web panel.',keyboard:[]});
      run('UPDATE telegram_bots SET paired=1,pairHash=NULL,pairExpires=NULL,lastSeen=?,error=\'\' WHERE owner=?',Date.now(),w.owner);
      event('save','Telegram','Private chat paired',w.owner);
    }
    if(active(w)){
      run('UPDATE telegram_bots SET lastSeen=? WHERE owner=?',Date.now(),w.owner);
      const rename=renameInputs.get(w.owner);
      if(rename&&!m.text.startsWith('/')&&rename.until>Date.now()){
        let result;
        try{
          const name=title(m.text),v=video(rename.id,own(w.owner),true);check(!v.sample,'Sample video cannot be renamed.',409);
          run('UPDATE videos SET name=?,updated=? WHERE id=?',name,Date.now(),v.id);
          event('video','Telegram','Renamed video to '+name,w.owner);
          result={text:'✅ Video renamed: '+cap(name),keyboard:[back]};renameInputs.delete(w.owner);
        }catch(e){result={text:'⚠ '+safeError(e),keyboard:[[button('Cancel','home')]]};}
        await send(w,result);return;
      }
      renameInputs.delete(w.owner);await send(w,menu(w.owner));
    }
  }
  async function poll(w){
    if(!active(w))return;
    let delay=50;
    try{
      const r=row(w.owner);
      if(!r.paired&&r.pairExpires<Date.now()){run("UPDATE telegram_bots SET error='Pairing expired. Connect again from the web.' WHERE owner=?",w.owner);interrupt(w.owner);return;}
      const updates=await call(w.token,'getUpdates',{offset:r.offset||0,limit:20,timeout:25,allowed_updates:['message','callback_query']},w.controller.signal);
      if(!active(w))return;
      check(Array.isArray(updates),'Invalid Telegram response.');
      run("UPDATE telegram_bots SET error='' WHERE owner=?",w.owner);
      for(const u of updates){
        if(!active(w))break;
        if(!Number.isSafeInteger(u.update_id)||u.update_id<row(w.owner).offset)continue;
        // Persist offset before dispatch: a restarted process must not repeat a destructive action.
        run('UPDATE telegram_bots SET offset=? WHERE owner=?',u.update_id+1,w.owner);
        try{await update(w,u);}catch{/* No token or remote payloads in logs. */}
      }
      if(!updates.length)delay=250;
    }catch(e){
      if(!active(w))return;
      if(e?.code===409){run("UPDATE telegram_bots SET error='Another service is polling this bot. Disconnect it there and reconnect here.' WHERE owner=?",w.owner);interrupt(w.owner);return;}
      if(e?.code===401||e?.code===403){run("UPDATE telegram_bots SET error='Bot credentials rejected. Reconnect with a fresh token.' WHERE owner=?",w.owner);interrupt(w.owner);return;}
      run("UPDATE telegram_bots SET error='Telegram temporarily unavailable; retrying.' WHERE owner=?",w.owner);delay=15000;
    }finally{if(active(w))w.timer=setTimeout(()=>{w.task=poll(w)},delay);}
  }
  function reconcile(){
    if(closed)return;
    for(const [owner,w] of workers)if(!active(w)){clearTimeout(w.timer);interrupt(owner);}
    for(const r of all('SELECT * FROM telegram_bots')){
      if(!permission(r.owner)||workers.has(r.owner)||(!r.paired&&r.pairExpires<Date.now())||r.error.startsWith('Another service')||r.error.startsWith('Bot credentials'))continue;
      try{
        const w={owner:r.owner,generation:r.generation,telegramId:r.telegramId,controller:new AbortController(),token:unlock({id:'telegram-bot:'+r.owner,sealed:r.sealed})};
        workers.set(r.owner,w);w.task=poll(w);
      }catch{run("UPDATE telegram_bots SET error='Unable to read bot token. Reconnect.' WHERE owner=?",r.owner);}
    }
    for(const [id,p] of pending)if(p.until<Date.now())pending.delete(id);
    for(const [id,p] of renameInputs)if(p.until<Date.now())renameInputs.delete(id);
  }
  function start(){if(!timer){timer=setInterval(reconcile,1000);timer.unref();reconcile();}}
  async function close(){closed=true;clearInterval(timer);const jobs=[...workers.values()];for(const w of jobs){clearTimeout(w.timer);w.controller.abort();}workers.clear();pending.clear();renameInputs.clear();await Promise.allSettled(jobs.map(w=>w.task));}
  return {status,configure,disconnect,start,close};
}
