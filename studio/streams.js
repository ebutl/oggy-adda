import { createPlaylists } from './playlists.js';
import { youtubeId, youtubeStats } from './youtube.js';
import { mediaProcess, terminate } from './tools.js';
import { check, uid, title, Problem } from './store.js';

export const youtube = 'rtmps://a.rtmps.youtube.com:443/live2/';
export const running = ['preparing','starting','streaming','reconnecting','stopping'];
const backoff = [5,15,30,60,120];
function timeOrNull(value) {
  if (value==null) return null;
  check(Number.isSafeInteger(value) && value>0 && value<8640000000000000, 'Enter a valid date and time.');
  return value;
}
export function createStreams(store, ingest = youtube) {
  const { all, run, get, slot, video, event, file, config, seal, unlock, permission, meter } = store;
  const processes = new Map();
  const playlists=createPlaylists(store,(s,msg)=>finish(s,'error',msg));
  const yt=youtubeStats(store);
  let timer, closing = false;
  const occupied = () => all("SELECT * FROM slots WHERE status IN ('preparing','starting','streaming','reconnecting','stopping','scheduled')");
  function change(id, status, note='', extra={}) {
    const fields = { status, note, updated:Date.now(), ...extra };
    run('UPDATE slots SET '+Object.keys(fields).map(k=>k+'=?').join(',')+' WHERE id=?',...Object.values(fields),id);
  }
  function finish(s, status, note) {
    change(s.id,status,note,{retryAt:null,startAt:null,endAt:null,attempts:0});
    if(status==='error')meter(s.owner,{failures:1});
    event(status==='error'?'error':'stop',s.name,note,s.owner,s.id);
  }
  function checkCapacity(s, key) {
    const other = occupied().filter(row=>row.id!==s.id);
    const now=Date.now();
    const range = row => {
      const from = row.status==='scheduled' ? row.startAt : row.started || now;
      const to = Math.min(row.endAt||Infinity,row.loop?Infinity:from+Math.ceil((row.length || playlists.describe(row).duration)*1000)+10000);
      return [from,to];
    };
    const [a,b] = range(s);
    const points = [[a,1,1],[b,-1,-1]],cap=permission(s.owner);
    check(cap,'This account is inactive.',403);
    for (const row of other) {
      const [l,r]=range(row);
      if (r<=a || l>=b) continue;
      check(unlock(row)!==key,'Another slot uses this key during that time.',409);
      const same=+(row.owner===s.owner);
      points.push([Math.max(l,a),1,same],[Math.min(r,b),-1,-same]);
    }
    let count=0,mine=0;
    for (const [,step,ownStep] of points.sort((x,y)=>x[0]-y[0]||x[1]-y[1])) {
      count+=step;
      mine+=ownStep;
      check(mine<=cap,'Your stream allowance is full for this time. Stop a stream or reschedule.',409);
      check(count<=config.maxStreams,'There are no free stream slots at this time. Stop a stream or choose another time.',409);
    }
  }
  function save(body,id,owner) {
    const old = id ? slot(id,owner) : null;
    check(!old || !running.includes(old.status),'Stop the stream before changing its settings.',409);
    const entries=playlists.plan(body.items??[body.video],owner);
    const clip=entries[0],length=entries.reduce((sum,v)=>sum+v.duration,0);
    const link=body.youtube===undefined?(old?.yt||''):youtubeId(body.youtube);
    const name = title(body.name), now=Date.now();
    check(['save','start','schedule'].includes(body.action),'Select how to run this stream.');
    const planned = body.action==='schedule', startAt = planned?timeOrNull(body.startAt):null;
    const endAt = body.action==='save'?null:timeOrNull(body.endAt);
    check(!planned || startAt>now,'Choose a future start time.');
    if(planned && owner!=='admin'){
      const expiry=get('SELECT expires FROM members WHERE id=?',owner)?.expires;
      check(!expiry || startAt<expiry,'Your access expires before this start time. Schedule earlier or ask your administrator to extend it.',409);
    }
    check(!endAt || endAt>(startAt||now),'End time must be after the start time.');
    check(typeof body.loop==='boolean','Choose whether to loop this stream.');
    const key = typeof body.key==='string' && body.key.trim() || (old && unlock(old));
    check(typeof key==='string' && /^[a-zA-Z0-9_-]{8,160}$/.test(key),'Paste only the YouTube stream key, without its URL.');
    check(!link || key!==link,"Use a public watch link for stats. Never paste the stream key there.");
    const status = planned?'scheduled':'ready';
    const s = { owner, id:id||uid(), video:clip.id, name, length, loop:+body.loop, startAt, endAt, status };
    if (body.action!=='save') checkCapacity(s,key);
    store.atomic(()=>{
      run(`INSERT INTO slots(id,name,video,sealed,loop,startAt,endAt,status,created,updated,owner,yt)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name,video=excluded.video,sealed=excluded.sealed,
         yt=excluded.yt,loop=excluded.loop,startAt=excluded.startAt,endAt=excluded.endAt,status=excluded.status,
         note='',started=NULL,wasLive=0,retryAt=NULL,attempts=0,updated=excluded.updated`,
        s.id,name,s.video,seal(s.id,key),s.loop,startAt,endAt,status,now,now,owner,link);
      playlists.replace(s,entries);
    });
    playlists.collect();
    if (body.action==='start') launch(slot(s.id));
    else event(planned?'schedule':'save',name,planned?'Stream scheduled':'Live slot saved',owner,s.id);
    playlists.kick();
    if(link)yt.poll();
    return s.id;
  }
  function flush(job) {
    const seconds=job.sent-job.billed;
    if(seconds<=0)return;
    meter(job.owner,{seconds,bytes:Math.max(0,job.bytes-job.recorded)});
    job.billed=job.sent;job.recorded=job.bytes;
  }
  function launch(s) {
    if (closing || processes.has(s.id)) return;
    let input, key;
    try {
      const cap=permission(s.owner);
      check(cap,'Account access is no longer active.',403);
      const clip=video(s.video,s.owner);
      check(clip.status==='ready','Source video is missing.',409);
      key=unlock(s);
      const others = occupied().filter(r=>r.id!==s.id && running.includes(r.status));
      check(others.length<config.maxStreams && others.filter(x=>x.owner===s.owner).length<cap && others.every(r=>unlock(r)!==key),
        'Another broadcast is using the key or all available slots.',409);
      input=playlists.source(s);
      if(!input){
        change(s.id,'preparing','Matching video formats before sending the playlist.',{retryAt:null,startAt:null,started:null});
        playlists.kick();
        return;
      }
    } catch(error) {
      finish(s,'error',error instanceof Problem?error.message:'Stream configuration error.');
      return;
    }
    const when=Date.now();
    change(s.id,'starting','Connecting to YouTube…',{started:s.started||when,retryAt:null,startAt:null});
    if (!s.attempts) event('start',s.name,'Encoder starting',s.owner,s.id);
    const job={ owner:s.owner, last:when, sent:0, bytes:0, billed:0, recorded:0, active:false, stop:null, reason:'Could not send video. Check the stream key and YouTube Studio.' };
    const args=['-re',...(s.loop?['-stream_loop','-1']:[]),...input,'-map','0:v:0','-map','0:a:0',
      '-c','copy','-map_metadata','-1','-rw_timeout','15000000',
      ...(ingest.startsWith('rtmps:')?['-tls_verify','1']:[]),
      ...(config.caFile?['-ca_file',config.caFile]:[]),'-f','flv','-flvflags','no_duration_filesize',ingest+key];
    job.child=mediaProcess(args,(seconds,bytes)=>{
      if (closing || job.stop || seconds<=job.sent) return;
      job.last=Date.now();
      job.sent=seconds;
      job.bytes=Math.max(job.bytes,bytes);
      if(seconds-job.billed>=5)flush(job);
      if (!job.active) {
        job.active=true;
        change(s.id,'streaming','Sending to YouTube. Check visibility in YouTube Studio.',{wasLive:1});
        meter(s.owner,{starts:1});
        event('live',s.name,'Sending video to YouTube',s.owner,s.id);
      }
    },line=>{
      if (/denied|invalid stream|authentication|badname|already publishing|not permitted/i.test(line))
        job.reason='YouTube rejected the stream. Check the key and channel access.';
      if (/connect|broken pipe|timed out|network|resolve hostname/i.test(line))
        job.reason='Connection lost. Check the server network and YouTube stream settings.';
    });
    processes.set(s.id,job);
    job.done = new Promise(resolve=>job.child.once('close',code=>{
      flush(job);
      processes.delete(s.id); playlists.unlink(s.id);
      if (!closing) {
        if (job.stop) finish(s,'ended',job.stop);
        else if (s.endAt && s.endAt<=Date.now()) finish(s,'ended','Scheduled end time reached');
        else if (code===0 && !s.loop && job.active) finish(s,'ended','Video finished');
        else if (!s.loop && job.active) finish(s,'error','Playback interrupted. Start again to replay this video.');
        else {
          const attempts=job.sent>=90 ? 0 : s.attempts;
          if (attempts>=backoff.length && !(s.loop && (s.wasLive||job.active) && !job.reason.includes('rejected'))) finish(s,'error',job.reason);
          else {
            const delay=(backoff[attempts]||300)*1000;
            change(s.id,'reconnecting',job.reason,{attempts:attempts+1,retryAt:Date.now()+delay});
            meter(s.owner,{retries:1});
            event('retry',s.name,'Reconnecting in '+delay/1000+' seconds',s.owner,s.id);
          }
        }
      }
      resolve();
    }));
  }
  function startNow(id,owner) {
    const s=slot(id,owner);
    check(['ready','ended','error'].includes(s.status),'This slot is already running or scheduled.',409);
    checkCapacity({...s,started:null},unlock(s));
    change(s.id,'ready','',{wasLive:0,attempts:0});
    launch({...s,started:null,attempts:0,wasLive:0});
  }
  function stop(id,note='Stream stopped') {
    const s=slot(id), job=processes.get(id);
    if (job) {
      if (job.stop) return;
      job.stop=note;
      change(id,'stopping','Stopping the encoder…');
      terminate(job.child);
    } else if (s.status==='scheduled') {
      change(id,'ready','',{startAt:null,endAt:null,started:null});
      event('stop',s.name,'Schedule cancelled',s.owner,s.id);
    } else if (running.includes(s.status)) finish(s,'ended',note);
    else check(false,'This slot is already stopped.',409);
  }
  function drop(id) {
    const s=slot(id);
    check(!running.includes(s.status) && s.status!=='scheduled','Stop the stream or cancel its schedule first.',409);
    run('DELETE FROM slots WHERE id=?',id);
    playlists.unlink(id);playlists.collect();
    event('stop',s.name,'Slot and saved key removed',s.owner,s.id);
  }
  function block(owner) {
    for(const row of occupied()) if(row.owner===owner)stop(row.id,'Account access ended');
  }
  function tick() {
    if (closing) return;
    const now=Date.now();
    for (const row of occupied()) {
      const job=processes.get(row.id);
      if(!permission(row.owner))stop(row.id,'Account access ended');
      else if (row.endAt && row.endAt<=now) {
        if (row.status==='scheduled') finish(row,'ended','Scheduled window expired');
        else stop(row.id,'Scheduled end time reached');
      } else if (row.status==='scheduled' && row.startAt<=now) {
        if (now-row.startAt>300000) finish(row,'error','Start missed while offline. Schedule a new time.');
        else launch(row);
      } else if(row.status==='preparing' && !playlists.sequence(row).some(v=>v.pending)){
        launch(row);
      } else if (row.status==='reconnecting' && row.retryAt<=now) launch(row);
      else if (job && !job.stop && now-job.last>35000) {
        job.last=now;
        terminate(job.child);
      }
    }
  }
  function start() {
    playlists.start();
    for (const s of occupied()) {
      if (['scheduled','preparing'].includes(s.status)) continue;
      if (s.status==='stopping') finish(s,'ended','Stream stopped');
      else if (!s.loop && s.status==='streaming') finish(s,'error','Server restarted. Start again to replay the video.');
      else change(s.id,'reconnecting','Resuming after a restart…',{ retryAt:Date.now()+1000, attempts:0 });
    }
    timer=setInterval(tick,500);
    tick();
  }
  async function close() {
    closing=true; clearInterval(timer);
    const jobs=[...processes.values()];
    for (const job of jobs) terminate(job.child);
    yt.close();await Promise.all([playlists.close(),...jobs.map(j=>j.done)]);
  }
  function progress(id) {
    const job=processes.get(id);
    return job?{sent:job.sent,bytes:job.bytes,heartbeat:job.last}:null;
  }
  function details(s){
    const p=progress(s.id);
    return {...s,progress:p,playlist:playlists.describe(s,p?.sent||0),audience:yt.describe(s.yt)};
  }
  function setLink(id,owner,link){
    const s=slot(id,owner),ytId=youtubeId(link);
    check(!ytId || ytId!==unlock(s),'Do not paste your stream key as a video link.');
    run('UPDATE slots SET yt=? WHERE id=?',ytId,id);
    if(ytId)yt.poll();
  }
  return { save, start, startNow, stop, drop, close, block, progress, playlists, details, yt, setLink };
}
