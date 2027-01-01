import {existsSync,rmSync,statSync,renameSync,writeFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {uid,check,title,Problem,MiB} from './store.js';
import {probe} from './videos.js';
import {mediaProcess,terminate} from './tools.js';

// A saved list is a reusable template. Each slot has its own ordered snapshot.
export function createPlaylists(store,failSlot) {
  const {get,run,all,video,data,file,config,permission,storage,event}=store;
  const mixPath=id=>join(data,'mix-'+id+'.mp4');
  const manifest=id=>join(data,'slot-'+id+'.ffconcat');
  let closing=false,work=null;

  function validate(ids,owner) {
    check(Array.isArray(ids) && ids.length>=1 && ids.length<=250,'Choose 1 to 250 videos for this playlist.');
    return ids.map(id=>{
      const v=video(id,owner);
      check(v.status==='ready','Wait for all selected videos to be ready.',409);
      return v;
    });
  }
  function list(owner){
    return all('SELECT * FROM lists WHERE owner=? ORDER BY updated DESC',owner).map(r=>({...r,items:JSON.parse(r.items)}));
  }
  function saveList(owner,id,body){
    if(id)check(get('SELECT id FROM lists WHERE owner=? AND id=?',owner,id),'Playlist not found.',404);
    const name=title(body.name);
    validate(body.items,owner);
    const key=id||uid();
    run('INSERT INTO lists VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,items=excluded.items,updated=excluded.updated',
      key,owner,name,JSON.stringify(body.items),Date.now());
    event('save',name,'Saved playlist with '+body.items.length+' videos',owner);
    return key;
  }
  function removeList(owner,id){
    const l=get('SELECT * FROM lists WHERE id=?',id);
    check(l && (l.owner===owner || owner==='admin'),'Playlist not found.',404);
    run('DELETE FROM lists WHERE id=?',id);
    event('save',l.name,'Playlist removed',l.owner);
  }
  function plan(ids,owner){
    const entries=validate(ids,owner),first=entries[0];
    const match=entries.every(v=>v.id===first.id || first.compat && v.compat===first.compat);
    const hd=Math.min(first.width,first.height)>=1080;
    const shape=(first.height>first.width?'p':'l')+(hd?'1080':'720');
    return entries.map(v=>({...v,variant:match?'':v.id+'-'+shape}));
  }
  function replace(s,entries){
    run('DELETE FROM playlist_items WHERE slot=?',s.id);
    if(entries.length>1)entries.forEach((e,i)=>run('INSERT INTO playlist_items VALUES(?,?,?,?)',s.id,i,e.id,e.variant));
  }
  function sequence(s){
    const rows=all(`SELECT v.id,v.name,v.sample,p.variant,coalesce(r.size,v.size) AS size,
      coalesce(r.duration,v.duration) AS duration,CASE WHEN p.variant!='' AND r.id IS NULL THEN 1 ELSE 0 END AS pending
      FROM playlist_items p JOIN videos v ON v.id=p.video LEFT JOIN renditions r ON p.variant=r.id
      WHERE p.slot=? ORDER BY p.ord`,s.id);
    return rows.length?rows:[video(s.video,s.owner)];
  }
  function describe(s,elapsed=0){
    const rows=sequence(s);
    const items=rows.map(({id,name,duration,size})=>({id,name,duration,size}));
    const duration=items.reduce((total,v)=>total+v.duration,0);
    const size=items.reduce((total,v)=>total+v.size,0);
    let index=0,pos=s.loop?elapsed%duration:Math.min(duration,elapsed);
    while(index+1<rows.length && pos>=rows[index].duration)pos-=rows[index++].duration;
    const todo=rows.filter(v=>v.pending);
    const rendering=work && todo.find(r=>r.variant===work.variant);
    const mix=todo.length?{count:todo.length,done:rows.length-todo.length,percent:rendering?work.pct:0,
      name:rendering?.name||todo[0].name,rendering:!!rendering}:null;
    return {items,duration,size,index,round:s.loop?Math.floor(elapsed/duration)+1:1,position:pos,mix};
  }

  // FFmpeg receives paths derived from local database IDs only. No client filenames or URLs.
  function source(s){
    const rows=sequence(s);
    if(rows.some(v=>v.pending))return null;
    const paths=rows.map(v=>v.variant?mixPath(v.variant):file(v));
    for(const path of paths)check(!/[\r\n]/.test(path) && existsSync(path),'Source video is missing.',409);
    if(paths.length===1)return ['-protocol_whitelist','file','-f','mov','-i',paths[0]];
    const content=paths.map((path,n)=>"file '"+path.replaceAll("'","'\\''")+"'\nduration "+rows[n].duration.toFixed(6)).join('\n');
    writeFileSync(manifest(s.id),'ffconcat version 1.0\n'+content+'\n',{mode:0o600});
    return ['-protocol_whitelist','file','-f','concat','-safe','0','-auto_convert','0','-i',manifest(s.id)];
  }
  function unlink(id){rmSync(manifest(id),{force:true});}
  function referenced(variant){return get('SELECT 1 FROM playlist_items WHERE variant=? LIMIT 1',variant);}
  function collect(){
    for(const r of all('SELECT id FROM renditions WHERE NOT EXISTS (SELECT 1 FROM playlist_items WHERE variant=renditions.id)')){
      rmSync(mixPath(r.id),{force:true});run('DELETE FROM renditions WHERE id=?',r.id);
    }
    if(work && !referenced(work.variant)){work.cancel=true;terminate(work.child);}
  }

  // Only mixed formats need re-encoding. Reuse each compatible rendition in every slot.
  async function convert(v,job){
    const height=v.variant.endsWith('1080')?1080:720;
    const side=height===1080?1920:1280;
    const [w,h]=v.variant.includes('-p')?[height,side]:[side,height];
    const peak=height===1080?8000:4000;
    const out=mixPath(v.variant);
    const temporary=out+'.work.mp4';
    const vf=`scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS`;
    let guard;
    try{
      check(storage().available>8*MiB,'Free some disk space to prepare this playlist.');
      const proc=job.child=mediaProcess([
        '-y','-filter_threads','1','-threads','2','-protocol_whitelist','file','-f','mov','-i',file(v),
        '-map','0:v:0','-map','0:a:0','-map_metadata','-1','-map_chapters','-1',
        '-vf',vf,'-c:v','libx264','-preset','veryfast','-threads',String(Math.min(config.threads||2,4)),
        '-crf','21','-bf','0','-g','60','-keyint_min','60','-sc_threshold','0','-video_track_timescale','90000',
        '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv',
        '-maxrate',peak+'k','-bufsize',2*peak+'k','-c:a','aac','-ar','44100','-ac','2','-b:a','128k',
        '-af','aresample=async=1:first_pts=0,apad','-shortest','-t',String(v.duration),temporary
      ],sec=>{job.last=Date.now();job.pct=Math.max(0,Math.min(99,Math.floor(sec*100/v.duration)));});
      guard=setInterval(()=>{
        const pool=storage(v.owner);
        if(pool.available<8*MiB || (existsSync(temporary) && statSync(temporary).size>pool.remaining))
          job.reason='Insufficient disk space or member storage for playlist preparation.';
        if(Date.now()-job.last>600000)job.reason='Playlist preparation stalled. Check this video.';
        if(job.reason)terminate(proc);
      },1200);
      const code=await new Promise(resolve=>proc.once('close',resolve));
      clearInterval(guard);
      if(closing||job.cancel)return;
      check(code===0 && !job.reason,job.reason||'Could not prepare '+v.name+'. Check the file and disk space.');
      const info=await probe(temporary,'mov');
      if(closing||job.cancel||!referenced(v.variant))return;
      const size=statSync(temporary).size;
      check(info.direct && info.duration>=v.duration*.92,'Incomplete playlist video. Re-upload '+v.name+'.');
      check(size<=storage(v.owner).remaining,'Allow more storage for playlist preparation.');
      renameSync(temporary,out);
      run('INSERT OR REPLACE INTO renditions VALUES(?,?,?,?)',v.variant,v.owner,size,info.duration);
    }finally{
      clearInterval(guard);
      rmSync(temporary,{force:true});
    }
  }
  function kick(){
    if(closing||work)return;
    const v=all(`SELECT v.*,p.variant,s.owner AS account FROM playlist_items p JOIN videos v ON v.id=p.video
      JOIN slots s ON s.id=p.slot LEFT JOIN renditions r ON p.variant=r.id
      WHERE p.variant!='' AND r.id IS NULL AND s.status IN ('ready','scheduled','preparing','reconnecting')
      ORDER BY CASE s.status WHEN 'preparing' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END,s.startAt,p.ord`)
      .find(r=>permission(r.account));
    if(!v)return;
    const job=work={variant:v.variant,last:Date.now(),pct:0};
    job.done=convert(v,job).catch(e=>{
      if(closing||job.cancel)return;
      const msg=e instanceof Problem?e.message:'Playlist preparation failed. Check your media and storage.';
      for(const s of all(`SELECT * FROM slots WHERE id IN (SELECT slot FROM playlist_items WHERE variant=?)
         AND status IN ('ready','scheduled','preparing','reconnecting')`,v.variant))failSlot(s,msg);
    }).finally(()=>{work=null;if(!closing)setImmediate(kick);});
  }
  function start(){
    for(const name of readdirSync(data)){
      if(/^slot-[a-f0-9]{24}\.ffconcat$/.test(name)||/^mix-[a-z0-9]+-[pl](720|1080)\.mp4\.work\.mp4$/.test(name))
        rmSync(join(data,name),{force:true});
    }
    for(const r of all('SELECT id FROM renditions'))if(!existsSync(mixPath(r.id)))run('DELETE FROM renditions WHERE id=?',r.id);
    collect();kick();
  }
  async function close(){closing=true;terminate(work?.child);await work?.done;}
  return {list,saveList,removeList,plan,replace,sequence,describe,source,unlink,collect,kick,start,close};
}

