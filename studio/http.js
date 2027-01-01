import { createServer } from 'node:http';
import { statSync, createReadStream, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { createAccess } from './access.js';
import { reporting } from './analytics.js';
import { openStore, MiB, ROOT, check, title, Problem } from './store.js';
import { requireMediaTools } from './tools.js';
import { createLibrary } from './videos.js';
import { createStreams } from './streams.js';
import { createTelegram } from './telegram.js';

const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.jpg':'image/jpeg', '.mp4':'video/mp4',
  '.ttf':'font/ttf', '.svg':'image/svg+xml' };
const toJSON = (res, data, status=200) => {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
};
async function readBody(req, max) {
  check(+(req.headers['content-length']||0)<=max,'Request too large.',413);
  let size=0;
  const chunks=[];
  for await (const chunk of req) {
    size+=chunk.length;
    check(size<=max,'Request too large.',413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function json(req) {
  const bytes=await readBody(req,32*1024);
  let obj;
  try { obj=JSON.parse(bytes.toString()); } catch { throw new Problem(400,'Invalid request.'); }
  check(obj && typeof obj==='object' && !Array.isArray(obj),'Invalid request.');
  return obj;
}
function serve(req,res,path,cache=false) {
  check(existsSync(path) && types[extname(path)],'Not found.',404);
  const {size}=statSync(path);
  let start=0,end=size-1, code=200;
  const headers={'Content-Type':types[extname(path)],'Accept-Ranges':'bytes'};
  if (cache) headers['Cache-Control']='public, max-age=86400';
  if (req.headers.range) {
    const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (m) {
      if (!m[1]) start=Math.max(0,size-Number(m[2]));
      else { start=Number(m[1]); if (m[2]) end=Math.min(Number(m[2]),size-1); }
    }
    if (!m || start<0 || start>=size || start>end) {
      res.writeHead(416,{'Content-Range':'bytes */'+size});res.end();return;
    }
    code=206;
    headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
  }
  res.writeHead(code,{...headers, 'Content-Length':end-start+1});
  if (req.method==='HEAD') return res.end();
  const source=createReadStream(path,{start,end});
  source.on('error',()=>res.destroy());
  res.on('close',()=>source.destroy());
  source.pipe(res);
}
export function createStudio(config, testIngest) {
  if(!config.secret || config.secret.length<32 || config.secret===config.adminPin)
    throw Error('Set a separate APP_SECRET with 32 or more random characters.');
  requireMediaTools();
  const store=openStore(config);
  const {db,all,run,file,video,storage}=store;
  const auth=createAccess(store);
  const library=createLibrary(store);
  const streams=createStreams(store,testIngest);
  const report=reporting(store,auth,streams,library);
  const telegram=createTelegram(store,auth,streams,library,report);
  function state(actor) {
    const owner=actor.id;
    streams.yt.poll();
    return {
      me:{email:actor.email,admin:owner==='admin'},
      videos:all(`SELECT id,name,size,received,height,width,duration,note,sample,original,status,created,updated
        FROM videos WHERE owner=? OR sample=1 ORDER BY created DESC`,owner)
        .map(v=>({...v,progress:library.progress(v.id)})),
      lists:streams.playlists.list(owner),youtubeEnabled:streams.yt.enabled(),
      slots:all('SELECT id,owner,name,video,loop,status,started,startAt,endAt,retryAt,note,updated,yt FROM slots WHERE owner=? ORDER BY updated DESC',owner).map(streams.details),
      activity:all('SELECT id,type,name,message,at FROM events WHERE owner=? ORDER BY id DESC LIMIT 100',owner),
      storage:storage(owner),now:Date.now(),maxStreams:store.permission(owner),temporary:!!config.temporary
    };
  }
  async function handle(req,res) {
    const method=req.method, path=new URL(req.url,'http://localhost').pathname;
    const read=['GET','HEAD'].includes(method);
    if (read) {
      if(path==='/healthz')return toJSON(res,{ok:true});
      if(path==='/')return serve(req,res,join(ROOT,'public','index.html'));
      if(path==='/admin' || path==='/admin/')return serve(req,res,join(ROOT,'public','admin.html'));
      if(path==='/telegram' || path==='/telegram/')return serve(req,res,join(ROOT,'public','telegram.html'));
      if(path==='/cover.jpg')return serve(req,res,join(ROOT,'clips','afterglow.jpg'),true);
      if(/^\/(?:[a-z-]+\.(?:js|css|svg)|fonts\/[A-Za-z0-9_]+\.ttf)$/.test(path))
        return serve(req,res,join(ROOT,'public',path),path.startsWith('/fonts/'));
    } else {
      check(req.headers['x-oggy']==='studio','Invalid request origin.',403);
      if (req.headers.origin) {
        const expected=(config.secure?'https':'http')+'://'+req.headers.host;
        check(req.headers.origin===expected,'Use the same site for all requests.',403);
      }
    }
    if(method==='POST' && (path==='/api/login'||path==='/api/admin/login')){
      const isAdmin=path==='/api/admin/login';
      const actor=await auth.login(req,res,await json(req),isAdmin);
      return toJSON(res,isAdmin?report():state(actor));
    }
    const actor=auth.session(req);
    if(read && path==='/api/session')return toJSON(res,actor?state(actor):{signIn:true});
    if(read && path==='/api/admin/session')return toJSON(res,actor?.id==='admin'?report():{signIn:true,device:auth.needsDevice(req)});
    check(actor,'Sign in to your studio.',401);
    const owner=actor.id;
    const recheck=()=>check(auth.session(req)===actor,'Access has changed. Sign in again.',401);
    async function payload(){const data=await json(req);recheck();return data;}
    if(method==='POST' && path==='/api/logout'){
      auth.logout(req,res);
      return toJSON(res,{ok:true});
    }
    if(path==='/api/telegram'){
      if(read)return toJSON(res,telegram.status(owner));
      if(method==='POST'){
        const body=await payload();
        return toJSON(res,await telegram.configure(owner,body,()=>auth.session(req)===actor));
      }
      if(method==='DELETE'){recheck();return toJSON(res,telegram.disconnect(owner));}
      throw new Problem(405,'Unsupported action.');
    }
    if(path.startsWith('/api/admin/')){
      check(owner==='admin','Administrator access required.',403);
      if(read && path==='/api/admin/report')return toJSON(res,report());
      if(method==='POST' && path==='/api/admin/youtube'){
        streams.yt.configure((await payload()).key);
        return toJSON(res,{report:report()});
      }
      const template=path.match(/^\/api\/admin\/lists\/([a-f0-9]{24})$/);
      if(template && method==='DELETE'){
        streams.playlists.removeList(owner,template[1]);
        return toJSON(res,{report:report()});
      }
      const memberPath=path.match(/^\/api\/admin\/users\/([a-f0-9]{24})\/(rotate|enable|suspend|revoke|settings)$/);
      if(method==='POST' && (path==='/api/admin/users'||memberPath)){
        const data=await payload();
        const result=auth.manage(memberPath?.[2]||'issue',memberPath?.[1],data);
        if(!store.permission(result.owner))streams.block(result.owner);
        else streams.playlists.kick();
        return toJSON(res,{...result,report:report()},memberPath?200:201);
      }
      const control=path.match(/^\/api\/admin\/slots\/([a-f0-9]{24})\/stop$/);
      if(control && method==='POST'){
        const s=store.slot(control[1]);
        streams.stop(s.id,'Stopped by administrator');
        store.event('stop',s.name,'Administrator stopped slot '+s.id.slice(-6));
        return toJSON(res,{report:report()});
      }
      const saved=path.match(/^\/api\/admin\/slots\/([a-f0-9]{24})$/);
      if(saved && method==='DELETE'){
        const s=store.slot(saved[1]);
        streams.drop(s.id);
        store.event('stop',s.name,'Administrator removed saved slot '+s.id.slice(-6));
        return toJSON(res,{report:report()});
      }
      const remove=path.match(/^\/api\/admin\/videos\/([a-z0-9]+)$/);
      if(remove && method==='DELETE'){
        const v=video(remove[1]);
        library.drop(v.id,v.owner);
        store.event('video',v.name,'Removed by administrator');
        return toJSON(res,{report:report()});
      }
      throw new Problem(404,'Not found.');
    }
    if(read && path==='/api/state')return toJSON(res,state(actor));
    let match=path.match(/^\/media\/([a-z0-9]+)\.(jpg|mp4)$/);
    if(match && read){
      const v=video(match[1],owner==='admin'?null:owner);
      check(v.status==='ready','Video is being prepared.',409);
      return serve(req,res,file(v,match[2]));
    }
    if(method==='POST' && path==='/api/uploads')return toJSON(res,library.begin(await payload(),owner),201);
    match=path.match(/^\/api\/uploads\/([a-f0-9]+)$/);
    if(match && method==='PUT'){
      video(match[1],owner,true);
      const offset=Number(req.headers['x-offset']), bytes=await readBody(req,4*MiB);
      recheck();
      return toJSON(res,await library.chunk(match[1],offset,bytes,owner));
    }
    match=path.match(/^\/api\/videos\/([a-z0-9]+)$/);
    if(match && method==='PATCH'){
      const name=title((await payload()).name),v=video(match[1],owner,true);
      run('UPDATE videos SET name=?,updated=? WHERE id=?',name,Date.now(),v.id);
      return toJSON(res,state(actor));
    }
    if(match && method==='DELETE'){library.drop(match[1],owner);return toJSON(res,state(actor));}
    const listId=path.match(/^\/api\/lists\/([a-f0-9]{24})$/)?.[1];
    if((path==='/api/lists' && method==='POST') || (listId && method==='PATCH')){
      const id=streams.playlists.saveList(owner,listId,await payload());
      return toJSON(res,{...state(actor),id},listId?200:201);
    }
    if(listId && method==='DELETE'){
      streams.playlists.removeList(owner,listId);
      return toJSON(res,state(actor));
    }
    const monitor=path.match(/^\/api\/slots\/([a-f0-9]{24})\/monitor$/);
    if(monitor && read){
      const s=store.slot(monitor[1],owner==='admin'?null:owner);
      streams.yt.poll();
      const {sealed,...safe}=s;
      const details=streams.details(safe);
      const active=['starting','streaming','reconnecting','preparing'].includes(s.status);
      const chat=streams.yt.chat(s.yt,active);
      const logs=all('SELECT type,message,at FROM events WHERE slot=? ORDER BY id DESC LIMIT 30',s.id);
      return toJSON(res,{slot:details,chat,logs,now:Date.now()});
    }
    const link=path.match(/^\/api\/slots\/([a-f0-9]{24})\/youtube$/);
    if(link && method==='PATCH'){
      streams.setLink(link[1],owner,(await payload()).youtube);
      return toJSON(res,state(actor));
    }
    if(path==='/api/slots' && method==='POST'){
      const id=streams.save(await payload(),null,owner);
      return toJSON(res,{...state(actor),id},201);
    }
    match=path.match(/^\/api\/slots\/([a-f0-9]+)(?:\/(start|stop))?$/);
    if(match){
      const [,id,action]=match;
      store.slot(id,owner);
      if(!action && method==='PATCH')streams.save(await payload(),id,owner);
      else if(!action && method==='DELETE')streams.drop(id);
      else if(action==='start' && method==='POST')streams.startNow(id,owner);
      else if(action==='stop' && method==='POST')streams.stop(id);
      else throw new Problem(405,'Unsupported action.');
      return toJSON(res,{...state(actor),id});
    }
    throw new Problem(404,'Not found.');
  }

  const server=createServer({requestTimeout:180000,headersTimeout:15000},(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self' https:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'");
    if (config.secure) res.setHeader('Strict-Transport-Security','max-age=31536000');
    handle(req,res).catch(error=>{
      if (res.headersSent || res.destroyed) return res.destroy();
      if (error instanceof Problem) return toJSON(res,{error:error.message},error.status);
      if (error?.code==='ENOSPC') return toJSON(res,{error:'Server disk full.'},507);
      console.error('Request error:',error.code || error.name);
      toJSON(res,{error:'Server error. Check the service and disk.'},500);
    });
  });
  library.start(); streams.start(); telegram.start();
  const cleaner=setInterval(()=>{auth.clean();library.clean();},60000);
  async function close() {
    clearInterval(cleaner);
    const done=new Promise(resolve=>server.close(resolve));
    server.closeAllConnections();
    await telegram.close();
    await Promise.all([library.close(),streams.close(),done]);
    db.close();
  }
  return {server,close};
}
