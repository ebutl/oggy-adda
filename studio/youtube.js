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
  const cache=new Map();
  let lastCheck=0,task=null,version=0,closed=false;
  function configure(value){
    check(!config.youtubeKey,'Manage YOUTUBE_API_KEY in Render Environment.',409);
    check(typeof value==='string','Enter your YouTube Data API key.');
    const next=value.trim();
    check(!next || /^[A-Za-z0-9_-]{25,180}$/.test(next),'Check the YouTube Data API key from Google Cloud.');
    if(next)run('INSERT OR REPLACE INTO settings VALUES(?,?)',setting,seal(setting,next));
    else run('DELETE FROM settings WHERE key=?',setting);
    key=next;lastCheck=0;version++;cache.clear();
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
      url.searchParams.set('fields','items(id,snippet(title,liveBroadcastContent),statistics(viewCount,likeCount,commentCount),liveStreamingDetails(concurrentViewers,actualEndTime))');
      const response=await (config.youtubeFetch||fetch)(url,{headers:{'X-Goog-Api-Key':key},redirect:'error',signal:AbortSignal.timeout(9000)});
      if(!response.ok)throw Error('Data API request unavailable.');
      const {items}=await response.json();
      if(generation!==version || closed)return;
      const at=Date.now();
      for(const id of ids){
        const entry=items.find(v=>v.id===id);
        if(!entry){cache.set(id,{status:'unavailable',at});continue;}
        const {statistics:m={},liveStreamingDetails:live={},snippet={}}=entry;
        const status=live.actualEndTime?'ended':snippet.liveBroadcastContent==='live'?'live':snippet.liveBroadcastContent==='upcoming'?'upcoming':'video';
        cache.set(id,{at,status,title:String(snippet.title||''),viewers:count(live.concurrentViewers),
          views:count(m.viewCount),likes:count(m.likeCount),comments:count(m.commentCount)});
      }
    }catch{
      if(generation===version && !closed)for(const id of ids)cache.set(id,{status:'error',at:Date.now()});
    }
  }
  function poll(){
    if(!key||closed||task||Date.now()-lastCheck<60000)return;
    const records=all(`SELECT yt,MAX(status IN ('streaming','starting','reconnecting')) AS live FROM slots WHERE yt!='' GROUP BY yt`);
    const known=new Set(records.map(r=>r.yt));
    for(const id of cache.keys())if(!known.has(id))cache.delete(id);
    const time=id=>cache.get(id)?.at||0;
    const ids=records.filter(r=>Date.now()-time(r.yt)>=(r.live?55000:600000))
      .sort((a,b)=>time(a.yt)-time(b.yt)).slice(0,50).map(r=>r.yt);
    if(!ids.length)return;
    lastCheck=Date.now();
    task=update(ids,version).finally(()=>{task=null;});
  }
  function close(){closed=true;cache.clear();}
  return {configure,describe,poll,close,enabled:()=>!!key,managed:()=>!!config.youtubeKey};
}

