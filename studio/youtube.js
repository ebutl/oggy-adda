import {check} from './store.js';

export function youtubeId(value){
  if(!value)return '';
  const match=/^[A-Za-z0-9_-]{11}$/;
  const input=String(value).trim();
  if(match.test(input))return input;
  let id;
  try{
    const u=new URL(input);
    const host=u.hostname.replace(/^(www\.|m\.)/,'');
    if(u.protocol==='https:' && !u.username && !u.password){
      if(host==='youtu.be')id=u.pathname.split('/')[1];
      else if(host==='youtube.com')id=u.pathname==='/watch'?u.searchParams.get('v'):u.pathname.match(/^\/(?:live|shorts|embed)\/([^/]+)/)?.[1];
    }
  }catch{}
  check(id && match.test(id),'Paste a YouTube watch or live link, or its 11-character video ID.');
  return id;
}

// Read public metadata only. The API key stays on this server and never enters a URL.
export function youtubeStats(store){
  const {config,run,all,get,event,seal,unlock}=store;
  const setting='youtube-api-v3';
  let key=config.youtubeKey||'';
  const stored=get('SELECT value FROM settings WHERE key=?',setting);
  if(!key && stored)try{ key=unlock({id:setting,sealed:stored.value}); }catch{}
  const cache=new Map(), chats=new Map(), chatIds=new Map();
  let chatBlockedUntil=0;
  let lastCheck=0,task=null,version=0,closed=false;
  function configure(value){
    check(!config.youtubeKey,'Manage YOUTUBE_API_KEY in Render Environment.',409);
    check(typeof value==='string','Enter your YouTube Data API key.');
    const next=value.trim();
    check(!next || /^[A-Za-z0-9_-]{25,180}$/.test(next),'Check the YouTube Data API key from Google Cloud.');
    if(next)run('INSERT OR REPLACE INTO settings VALUES(?,?)',setting,seal(setting,next));
    else run('DELETE FROM settings WHERE key=?',setting);
    key=next;lastCheck=0;version++;cache.clear();chats.clear();chatIds.clear();chatBlockedUntil=0;
    event('save','YouTube statistics',next?'Data API key saved':'Data API key removed');
  }
  function describe(id){
    if(!id)return null;
    if(!key)return {status:'disabled'};
    return cache.get(id)||{status:'pending'};
  }
  const count=v=>v==null?null:String(v).match(/^\d+$/)?Number(v):null;
  async function update(ids,generation){
    try{
      const url=new URL('https://www.googleapis.com/youtube/v3/videos');
      url.searchParams.set('part','liveStreamingDetails,statistics,snippet');
      url.searchParams.set('id',ids.join(','));
      url.searchParams.set('fields','items(id,snippet(title,liveBroadcastContent),statistics(viewCount,likeCount,commentCount),liveStreamingDetails(concurrentViewers,actualEndTime,activeLiveChatId))');
      const response=await (config.youtubeFetch||fetch)(url,{headers:{'X-Goog-Api-Key':key},redirect:'error',signal:AbortSignal.timeout(9000)});
      if(!response.ok)throw Error('Data API request unavailable.');
      const {items}=await response.json();
      if(generation!==version || closed)return;
      const at=Date.now();
      for(const id of ids){
        const entry=items.find(v=>v.id===id);
        if(!entry){cache.set(id,{status:'unavailable',at});chatIds.delete(id);chats.delete(id);continue;}
        const {statistics:m={},liveStreamingDetails:live={},snippet={}}=entry;
        const status=live.actualEndTime?'ended':snippet.liveBroadcastContent==='live'?'live':snippet.liveBroadcastContent==='upcoming'?'upcoming':'video';
        if(status==='live' && typeof live.activeLiveChatId==='string')chatIds.set(id,live.activeLiveChatId);
        else { chatIds.delete(id);chats.delete(id); }
        cache.set(id,{at,status,title:String(snippet.title||''),viewers:count(live.concurrentViewers),
          views:count(m.viewCount),likes:count(m.likeCount),comments:count(m.commentCount)});
      }
    }catch{
      if(generation===version && !closed)for(const id of ids)cache.set(id,{status:'error',at:Date.now()});
    }
  }
  function poll(){
    if(!key||closed||task||Date.now()-lastCheck<60000)return;
    const records=all(`SELECT yt,MAX(status IN ('streaming','starting','reconnecting') OR (status IN ('ended','error','stopping') AND updated>?)) AS live FROM slots WHERE yt!='' GROUP BY yt`,Date.now()-10*60000);
    const known=new Set(records.map(r=>r.yt));
    for(const id of cache.keys())if(!known.has(id)){cache.delete(id);chatIds.delete(id);chats.delete(id);}
    const time=id=>cache.get(id)?.at||0;
    const ids=records.filter(r=>Date.now()-time(r.yt)>=(r.live?55000:600000))
      .sort((a,b)=>time(a.yt)-time(b.yt)).slice(0,50).map(r=>r.yt);
    if(!ids.length)return;
    lastCheck=Date.now();
    task=update(ids,version).finally(()=>{task=null;});
  }
  // Public chat is read on demand by an authorized studio user. Keep recent
  // messages in memory only, never store personal viewer data in SQLite.
  const cleanText=(value,n=500)=>String(value??'').slice(0,n);
  const number=value=>Number.isSafeInteger(Number(value))&&Number(value)>=0?Number(value):null;
  function record(m){
    const s=m?.snippet||{},type=s.type||'';
    if(!m?.id || ['tombstone','messageDeletedEvent','chatEndedEvent'].includes(type))return null;
    const paid=s.superChatDetails||s.superStickerDetails;
    const gift=s.giftDetails, membership=s.membershipGiftingDetails;
    const amount=paid&&/^[A-Z]{3}$/.test(paid.currency||'')&&/^\d+$/.test(String(paid.amountMicros))?
      {currency:paid.currency,micros:String(paid.amountMicros),display:cleanText(paid.amountDisplayString,80)}:null;
    return {id:cleanText(m.id,256),type:cleanText(type,60),
      at:Date.parse(s.publishedAt)||Date.now(),author:cleanText(m.authorDetails?.displayName||'YouTube',100),
      message:cleanText(s.displayMessage||s.textMessageDetails?.messageText||s.superChatDetails?.userComment||gift?.giftName||type),
      amount,gift:gift?{name:cleanText(gift.giftName,80),jewels:number(gift.jewelsAmount),combo:number(gift.comboCount)}:null,
      memberships:membership?number(membership.giftMembershipsCount):null};
  }
  function reserveChatQuota(){
    // Default project quota 10k units/day; each chat list costs 5.
    // Allocate at most 6k of these to chat requests across every member.
    const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const quota='youtube-chat-quota-v1';
    const previous=get('SELECT value FROM settings WHERE key=?',quota)?.value||'';
    const [date,raw]=previous.split('|'), n=date===day?Number(raw)||0:0;
    if(n>=1200)return false;
    run('INSERT OR REPLACE INTO settings VALUES(?,?)',quota,day+'|'+(n+1));
    return true;
  }
  async function updateChat(id,c,generation){
    try{
      const url=new URL('https://youtube.googleapis.com/youtube/v3/liveChat/messages');
      url.searchParams.set('liveChatId',c.chatId);
      url.searchParams.set('part','id,snippet,authorDetails');
      url.searchParams.set('maxResults','200');
      if(c.token)url.searchParams.set('pageToken',c.token);
      const response=await (config.youtubeFetch||fetch)(url,{headers:{'X-Goog-Api-Key':key},redirect:'error',signal:AbortSignal.timeout(9000)});
      const body=await response.json();
      if(generation!==version||closed||chats.get(id)!==c)return;
      c.at=Date.now();
      if(!response.ok){
        const reason=body?.error?.errors?.[0]?.reason;
        if(reason==='liveChatEnded'||reason==='liveChatDisabled'){c.status='ended';c.next=Date.now()+600000;}
        else if(reason==='quotaExceeded'||reason==='dailyLimitExceeded'){c.status='quota';chatBlockedUntil=Date.now()+1800000;c.next=chatBlockedUntil;}
        else {c.status=response.status===401||response.status===403?'restricted':'error';c.next=Date.now()+120000;}
        return;
      }
      const oldest=Date.now()-30*60000;
      for(const [k,m] of c.items)if(m.at<oldest)c.items.delete(k);
      for(const m of Array.isArray(body.items)?body.items:[]){
        const deleted=m.snippet?.messageDeletedDetails?.deletedMessageId||m.snippet?.messageDeletedDetails?.messageId;
        if(deleted)c.items.delete(deleted);
        if(m.snippet?.type==='tombstone'){c.items.delete(m.id);continue;}
        const entry=record(m);
        if(entry&&entry.at>=oldest)c.items.set(entry.id,entry);
      }
      // Stable recent order; a gift combo update replaces its prior entry.
      c.items=new Map([...c.items.values()].sort((a,b)=>a.at-b.at).slice(-100).map(m=>[m.id,m]));
      c.token=typeof body.nextPageToken==='string'?body.nextPageToken:'';
      c.status=body.offlineAt?'ended':'live';
      c.next=Date.now()+Math.max(30000,Number(body.pollingIntervalMillis)||0,body.offlineAt?600000:0);
    }catch{
      if(!closed && chats.get(id)===c){c.status='error';c.next=Date.now()+120000;}
    }finally{c.busy=false;}
  }
  function chat(id,active){
    const now=Date.now();
    for(const [k,c] of chats)if(now-c.seen>30*60000)chats.delete(k);
    if(!id)return {status:'link',messages:[]};
    if(!key)return {status:'disabled',messages:[]};
    if(!active)return {status:'inactive',messages:[]};
    const meta=describe(id);
    const chatId=chatIds.get(id);
    if(!chatId)return {status:meta?.status==='live'?'unavailable':meta?.status||'pending',messages:[]};
    let c=chats.get(id);
    if(!c||c.chatId!==chatId){c={chatId,items:new Map(),token:'',seen:now,next:0,at:null,status:'pending',busy:false};chats.set(id,c);}
    c.seen=now;
    if(!c.busy && now>=c.next){
      if(now<chatBlockedUntil || !reserveChatQuota()){c.status='quota';c.next=now+60000;}
      else {c.busy=true; c.next=now+30000;void updateChat(id,c,version);}
    }
    const messages=[...c.items.values()].filter(m=>m.at>=now-30*60000).slice(-40).map(({id,...m})=>m);
    return {status:c.status,at:c.at,next:c.next,messages};
  }
  const gc=setInterval(()=>{for(const [id,c] of chats)if(Date.now()-c.seen>30*60000)chats.delete(id);},60000);gc.unref();
  function close(){closed=true;clearInterval(gc);cache.clear();chats.clear();chatIds.clear();}
  return {configure,describe,poll,chat,close,enabled:()=>!!key,managed:()=>!!config.youtubeKey};
}

