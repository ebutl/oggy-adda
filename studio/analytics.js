import { readFileSync } from 'node:fs';
import { totalmem, freemem, availableParallelism, cpus } from 'node:os';

const read=path=>{try{return readFileSync('/sys/fs/cgroup/'+path,'utf8').trim();}catch{return '';}};
export function monitor(){
  const ram=Number(read('memory.max'));
  const [quota,period]=read('cpu.max').split(' ').map(Number);
  const cores=quota>0 && period>0?quota/period:availableParallelism();
  const take=()=>{
    const use=Number(read('cpu.stat').match(/usage_usec (\d+)/)?.[1]);
    if (Number.isFinite(use))return {use,total:performance.now()*1000*cores};
    let total=0,idle=0;
    for(const cpu of cpus()){
      total+=Object.values(cpu.times).reduce((a,b)=>a+b,0);idle+=cpu.times.idle;
    }
    return {total,use:total-idle};
  };
  let last=take(),usage=null,stamp=performance.now();
  return ()=>{
    const now=performance.now();
    if(now-stamp>=800){
      const next=take();
      usage=Math.max(0,Math.min(100,Math.round(100*(next.use-last.use)/Math.max(1,next.total-last.total))));
      stamp=now;last=next;
    }
    const footprint=Number(read('memory.current'));
    return {cores,usage,uptime:Math.floor(process.uptime()),
      ram:ram>0?ram:totalmem(),used:ram>0 && footprint>0?footprint:totalmem()-freemem()};
  };
}

export function reporting(store,access,streams,library) {
  const {all,storage,config}=store;
  const readHost=monitor();
  return ()=>{
    streams.yt.poll();
    const now=Date.now();
    const members=all(`SELECT m.id,m.email,m.tail,m.state,m.created,m.issued,m.expires,m.lastLogin,m.lastSeen,m.logins,m.cap,m.quota,
      coalesce(u.seconds,0) AS seconds,coalesce(u.bytes,0) AS bytes,coalesce(u.starts,0) AS starts
      FROM members m LEFT JOIN (SELECT owner,sum(seconds) seconds,sum(bytes) bytes,sum(starts) starts FROM usage GROUP BY owner) u
      ON m.id=u.owner ORDER BY m.created DESC`).map(m=>({...m,
        online:access.online(m.id),state:m.state==='enabled' && m.expires && now>=m.expires?'expired':m.state}));
    const slots=all(`SELECT s.id,s.yt,s.owner,s.name,s.video,s.status,s.loop,s.started,s.startAt,s.endAt,s.updated,
      s.attempts,s.retryAt,s.note,v.name AS source,v.size,v.duration,v.height,v.width
      FROM slots s JOIN videos v ON v.id=s.video ORDER BY s.updated DESC`)
      .map(streams.details);
    const videos=all('SELECT id,owner,name,size,received,created,status,note,height,width,duration,sample FROM videos ORDER BY sample ASC,created DESC')
      .map(v=>({...v,progress:library.progress(v.id)}));
    const daily=all(`SELECT day,sum(seconds) AS seconds,sum(bytes) AS bytes,sum(starts) AS starts,
       sum(retries) AS retries,sum(failures) AS failures FROM usage
       WHERE day>=date('now','-29 days') GROUP BY day ORDER BY day`);
    const events=all('SELECT * FROM events ORDER BY id DESC LIMIT 200');
    const lists=all('SELECT id,owner,name,json_array_length(items) AS count,updated FROM lists ORDER BY updated DESC');
    return {now,members,slots,videos,lists,daily,events,youtubeEnabled:streams.yt.enabled(),youtubeManaged:streams.yt.managed(),host:readHost(),storage:storage(),maxStreams:config.maxStreams,
      email:access.address,deviceProtection:!!config.deviceKey,initialPin:!config.adminPin,temporary:!!config.temporary};
  };
}

