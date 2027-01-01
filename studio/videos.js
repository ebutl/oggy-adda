import { existsSync, rmSync, renameSync, statSync, openSync, closeSync, readSync, writeFileSync, truncateSync, fsyncSync } from 'node:fs';
import {createHash} from 'node:crypto';
import {open} from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { check, uid, MiB, title, Problem } from './store.js';
import { mediaProcess, terminate } from './tools.js';

const execute = promisify(execFile);
const probeOptions = { timeout:180000, maxBuffer:512*1024, env:{ PATH:process.env.PATH, LANG:'C' } };

async function probe(path, format) {
  const result = await execute('ffprobe', ['-v','error','-protocol_whitelist','file','-f',format,
    '-show_data_hash','sha256','-show_entries','format=duration:stream=index,codec_type,codec_name,width,height,pix_fmt,r_frame_rate,time_base,sample_rate,channels,extradata_hash:stream_disposition=attached_pic:stream_side_data=rotation','-of','json',path], probeOptions);
  const {streams,format:info} = JSON.parse(result.stdout);
  const video = streams.find(v => v.codec_type==='video' && !v.disposition?.attached_pic);
  const duration = Number(info.duration);
  check(video?.height && video?.width && video.width*video.height<=4096*2304,
    'Choose a video up to 4K resolution.');
  check(Number.isFinite(duration) && duration>=1, 'Choose a video that is at least one second long.');
  const turn = video.side_data_list?.find(d => d.rotation)?.rotation || 0;
  const vertical = Math.abs(turn)%180 === 90 ? video.width>video.height : video.height>video.width;
  const audio=streams.find(s=>s.codec_type==='audio');
  const direct=format==='mov' && video.codec_name==='h264' && audio?.codec_name==='aac' && !turn &&
    ['yuv420p','yuvj420p'].includes(video.pix_fmt) && streams.find(s=>s.codec_type==='video')===video;
  // Stream copy across files requires matching codec setup and stream time bases.
  const compat=direct && streams.length===2 && video.index===0 && audio.index===1 && streams.every(s=>s.extradata_hash)
    ?createHash('sha256').update(JSON.stringify(streams)).digest('hex'):'';
  return {audio:!!audio,direct,compat,width:video.width,height:video.height,duration,vertical,index:video.index};
}
function inputFormat(path) {
  const fd = openSync(path, 'r');
  const header = Buffer.alloc(4);
  try { readSync(fd,header,0,4,0); } finally { closeSync(fd); }
  return header.toString('hex') === '1a45dfa3' ? 'matroska' : 'mov';
}

export {probe};
export function createLibrary(store) {
  const { db, file, run, all, get, storage, video, event, config } = store;
  const reserved=config.reserve||128*MiB;
  const pendingWrites=new Map();
  let current = null, closing = false, task = null;
  function removeFiles(v) {
    if (!v.sample) for (const ext of ['part','mp4','jpg','temp.mp4']) rmSync(file(v,ext), {force:true});
  }
  function begin(body,owner) {
    const size = body.size, id = uid(), now = Date.now();
    const filename = String(body.name || '');
    check(/\.(mp4|mov|m4v|webm|mkv)$/i.test(filename), 'Select an MP4, MOV, M4V, WebM or MKV file.');
    const name = title(filename.replace(/\.[^.]*$/, '').slice(0,100) || 'Video');
    check(Number.isSafeInteger(size) && size>0 && (!config.uploadLimit || size<=config.uploadLimit),'This file exceeds the configured upload limit.',413);
    check([-1,0,720,1080].includes(body.height),'Choose Auto, Original, 720p or 1080p.');
    const fingerprint=typeof body.fingerprint==='string' && /^[0-9a-f]{64}$/.test(body.fingerprint)?body.fingerprint:'';
    if (fingerprint) {
      const same=get("SELECT * FROM videos WHERE owner=? AND status='uploading' AND size=? AND height=? AND fingerprint=?",owner,size,body.height,fingerprint);
      if(same) {
        check(!pendingWrites.has(same.id),'This video is still receiving a chunk. Wait a moment and try again.',409);
        const path=file(same,'part');
        if(!existsSync(path))writeFileSync(path,'',{flag:'wx'});
        const offset=Math.min(same.received,statSync(path).size);
        if (statSync(path).size!==offset)truncateSync(path,offset);
        run('UPDATE videos SET received=?,updated=? WHERE id=?',offset,now,same.id);
        return {id:same.id,offset};
      }
    }
    const pool=storage(owner);
    check(pool.remaining>=size,'This file exceeds your remaining storage allowance. Remove a video or contact the administrator.',413);
    check(pool.available>=size,'Not enough unreserved disk space. Free space or extend the disk.',507);
    check(get("SELECT count(*) AS n FROM videos WHERE owner=? AND status IN ('uploading','queued','processing')",owner).n<250,
      'Finish or cancel pending uploads first.',409);
    writeFileSync(file({id},'part'),'',{flag:'wx'});
    run("INSERT INTO videos(id,name,size,height,status,created,updated,owner,fingerprint,original) VALUES(?,?,?,?,'uploading',?,?,?,?,?)",
      id,name,size,body.height,now,now,owner,fingerprint,+(body.height===0));
    return { id, offset:0 };
  }
  async function append(id,offset,bytes,owner) {
    const row = video(id,owner,true);
    check(!row.sample && Number.isSafeInteger(offset) && offset>=0 && bytes.length>0 && Number.isSafeInteger(offset+bytes.length),
      'Invalid upload range.');
    // A delayed retry can arrive after conversion. The original byte count stays
    // in received, whereas size now describes the (often smaller) encoded file.
    if (offset + bytes.length <= row.received) return { offset:row.received };
    check(offset+bytes.length<=row.size && row.status==='uploading','Invalid upload range.');
    check(row.status==='uploading' && row.received===offset, 'Upload has changed. Please upload the file again.',409);
    const source = file(row,'part');
    check(storage().free>bytes.length+reserved, 'The server disk is full.',507);
    const handle=await open(source,'r+');
    try {
      let written=0;
      while(written<bytes.length) {
        const {bytesWritten}=await handle.write(bytes,written,bytes.length-written,offset+written);
        check(bytesWritten>0,'Unable to write this file.',507);
        written+=bytesWritten;
      }
      await handle.datasync();
    } finally {await handle.close();}
    check(store.permission(owner),'Access is no longer active.',403);
    check(get("SELECT 1 FROM videos WHERE id=? AND status='uploading'",id),'Upload cancelled.',409);
    const next = offset+bytes.length;
    run('UPDATE videos SET received=?,status=?,updated=? WHERE id=?', next,next===row.size?'queued':'uploading',Date.now(),id);
    if (next===row.size) kick();
    return { offset:next };
  }
  async function chunk(id,offset,bytes,owner) {
    check(!closing && !pendingWrites.has(id),'Another chunk is being saved. Retry shortly.',409);
    const pending=append(id,offset,bytes,owner);
    pendingWrites.set(id,pending);
    try {return await pending;} finally {pendingWrites.delete(id);}
  }
  function drop(id,owner) {
    const row=video(id,owner,true);
    check(!pendingWrites.has(id),'A chunk is still saving. Wait a moment before removing this video.',409);
    check(!get('SELECT slot FROM playlist_items WHERE video=?',id) && !get('SELECT id FROM slots WHERE video=?',id), 'This video belongs to a live slot. Change or delete the slot first.',409);
    check(!get('SELECT lists.id FROM lists,json_each(lists.items) j WHERE j.value=? LIMIT 1',id),'Remove this video from any saved playlists first.',409);
    if (current?.id===id) { current.cancel=true; terminate(current.child); }
    run('DELETE FROM videos WHERE id=?',id);
    removeFiles(row);
    if (row.status==='ready') event('video',row.name,'Video removed',row.owner);
  }
  async function convert(row, job) {
    const source = file(row,'part'), dest=file(row,'temp.mp4');
    const format = inputFormat(source);
    const info = await probe(source,format);
    if (closing || job.cancel) return;
    if (row.height===-1) {
      // Auto can keep the source file in place or reuse this upload to convert it.
      row.original=Number(info.direct);
      if(!row.original)row.height=720;
      run('UPDATE videos SET original=? WHERE id=?',row.original,row.id);
    }
    if (row.original) {
      check(info.direct,'Original requires a non-rotated H.264 MP4 with AAC sound. Upload in 720p or 1080p mode to convert it.');
      await finalize(row,job,source,info,info.width,info.height);
      return;
    }
    const isHD = row.height===1080, short = row.height, long = isHD?1920:1280;
    const [w,h] = info.vertical ? [short,long] : [long,short];
    const peak = isHD ? 8000 : 4000;
    const vf = 'scale='+w+':'+h+':force_original_aspect_ratio=decrease:force_divisible_by=2,pad='+w+':'+h+':(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p';
    const encode = mediaProcess([
      '-y','-filter_threads','1','-threads','2','-protocol_whitelist','file','-f',format,'-i',source,
      ...(!info.audio?['-f','lavfi','-i','anullsrc=r=44100:cl=stereo']:[]),
      '-map','0:'+info.index,'-map',info.audio?'0:a:0':'1:a:0','-map_metadata','-1','-map_chapters','-1',
      '-vf',vf,'-c:v','libx264','-preset','veryfast','-threads',String(config.threads||2),'-crf','21',
      '-maxrate',peak+'k','-bufsize',peak*2+'k','-g','60','-keyint_min','60','-sc_threshold','0',
      '-c:a','aac','-ar','44100','-ac','2','-b:a','128k','-af','aresample=async=1:first_pts=0,apad',
      '-shortest','-t',String(info.duration),'-movflags','+faststart',dest
    ], seconds => {
      job.last = Date.now();
      job.percent = Math.max(0,Math.min(99,Math.floor(seconds*100/info.duration)));
    });
    job.child=encode;
    job.last=Date.now();
    const guard = setInterval(() => {
      if (existsSync(dest)) {
        const stamp=statSync(dest).mtimeMs;
        if(stamp>job.last)job.last=stamp;
      }
      if (storage().available<8*MiB || Date.now()-job.last>600000) {
        job.reason = storage().available<8*MiB ? 'Not enough disk space to prepare this video.' : 'Preparation stalled. Try a smaller video.';
        terminate(encode);
      }
    },1200);
    const code = await new Promise(resolve => encode.once('close',resolve));
    clearInterval(guard);
    if (closing || job.cancel) return;
    check(code===0,job.reason || 'The video could not be processed. Try an H.264 MP4.');
    const result = await probe(dest,'mov');
    check(result.audio && result.duration >= info.duration*.92, 'The upload was incomplete or corrupt.');
    await finalize(row,job,dest,result,w,h);
  }
  async function finalize(row,job,dest,result,w,h) {
    if (closing || job.cancel) return;
    await execute('ffmpeg',['-nostdin','-y','-v','error','-threads','1','-ss',String(Math.min(2,result.duration*.2)),
      '-protocol_whitelist','file','-f','mov','-i',dest,'-vf','scale=720:405:force_original_aspect_ratio=decrease','-frames:v','1','-q:v','3',file(row,'jpg')],probeOptions);
    if (closing || job.cancel) return;
    check(existsSync(file(row,'jpg')),'Could not generate a video preview.');
    check(statSync(dest).size-row.size<=storage(row.owner).remaining,'The prepared video would exceed your storage allowance. Try Original mode or ask for more space.',413);
    const fd=openSync(dest,'r');
    try { fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(dest,file(row));
    const dir=openSync(store.data,'r');
    try { fsyncSync(dir); } finally { closeSync(dir); }
    run("UPDATE videos SET status='ready',size=?,duration=?,height=?,width=?,compat=?,updated=? WHERE id=?",
      statSync(file(row)).size,result.duration,h,w,result.compat,Date.now(),row.id);
    if(!row.original)rmSync(file(row,'part'),{force:true});
    event('video',row.name,'Video ready',row.owner);
  }
  function kick() {
    if (current || closing) return;
    const row = get("SELECT * FROM videos WHERE status='queued' ORDER BY created LIMIT 1");
    if (!row) return;
    run("UPDATE videos SET status='processing' WHERE id=?",row.id);
    const job = current = { id:row.id, percent:0 };
    task = convert(row,job).catch(error => {
      if (closing || job.cancel) return;
      const msg = error instanceof Problem ? error.message : 'Unsupported or damaged video. Try an MP4 with H.264 video.';
      run("UPDATE videos SET status='failed',note=?,updated=? WHERE id=?",msg,Date.now(),row.id);
      event('error',row.name,msg,row.owner);
      removeFiles(row);
    }).finally(() => {
      if (job.cancel) removeFiles(row);
      current=null; task=null;
      if (!closing) setImmediate(kick);
    });
  }
  function clean() {
    for (const row of all("SELECT * FROM videos WHERE status='uploading' AND updated<?", Date.now()-30*86400000)) drop(row.id,row.owner);
  }
  function start() {
    db.exec("UPDATE videos SET status='queued' WHERE status='processing'");
    for(const v of all("SELECT * FROM videos WHERE status='queued'")){
      if(v.original && !existsSync(file(v,'part')) && existsSync(file(v)))renameSync(file(v),file(v,'part'));
    }
    for(const v of all("SELECT * FROM videos WHERE sample=0 AND status='ready'")){
      if(existsSync(file(v))) { rmSync(file(v,'part'),{force:true}); rmSync(file(v,'temp.mp4'),{force:true}); }
    }
    clean(); kick();
  }
  async function close() {
    closing=true;
    terminate(current?.child);
    await Promise.allSettled([...pendingWrites.values()]);
    await task;
  }
  return { begin, chunk, drop, clean, start, close, progress:id=>current?.id===id?current.percent:0 };
}
