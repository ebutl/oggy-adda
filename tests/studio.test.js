import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createServer, connect } from 'node:net';
import { createServer as tlsServer } from 'node:tls';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createStudio } from '../studio/http.js';

const password=randomBytes(18).toString('hex'),secret=randomBytes(32).toString('hex');
const fake='unit-test-1234-abcd';
async function port() {
  const socket=createServer();
  socket.listen(0,'127.0.0.1');
  await once(socket,'listening');
  const {port}=socket.address();
  await new Promise(r=>socket.close(r));
  return port;
}
function sample(dir,silent=false) {
  const file=join(dir,'input.'+(silent?'webm':'mp4'));
  execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=25',
    ...(!silent?['-f','lavfi','-i','anullsrc=r=44100:cl=stereo','-c:a','aac']:[]),'-t','2',
    '-c:v',silent?'libvpx-vp9':'libx264','-threads','2',file]);
  return readFileSync(file);
}
async function fixture(t, secureReceiver=false, overrides={}) {
  const data=mkdtempSync(join(tmpdir(),'oggy-test-'));
  const target='rtmp://127.0.0.1:'+await port()+'/live2/';
  let studio,base,cookie='';
  const options={data,adminEmail:'admin@example.test',adminPin:password,secret,maxStreams:2,uploadLimit:10*1024*1024,secure:false,...overrides};
  let ingest=target;
  if (secureReceiver) {
    const key=join(data,'server.key'),cert=join(data,'server.crt');
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-keyout',key,'-out',cert,'-days','1','-nodes',
      '-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],{stdio:'ignore'});
    options.caFile=cert;
    const tunnel=tlsServer({key:readFileSync(key),cert:readFileSync(cert)},client=>{
      const destination=connect(Number(new URL(target).port),'127.0.0.1');
      client.on('error',()=>destination.destroy());
      destination.on('error',()=>client.destroy());
      client.on('close',()=>destination.destroy());
      destination.on('close',()=>client.destroy());
      client.pipe(destination).pipe(client);
    });
    tunnel.listen(0,'127.0.0.1');
    await once(tunnel,'listening');
    t.after(()=>tunnel.close());
    ingest='rtmps://127.0.0.1:'+tunnel.address().port+'/live2/';
  }
  async function boot() {
    studio=createStudio(options,ingest);
    studio.server.listen(0,'127.0.0.1');
    await once(studio.server,'listening');
    base='http://127.0.0.1:'+studio.server.address().port;
  }
  async function call(path,method='GET',body,expected=200,headers={}) {
    const response=await fetch(base+path,{method,headers:{cookie,'X-Oggy':'studio',origin:base,...headers},
      body:Buffer.isBuffer(body)?body:JSON.stringify(body)});
    const raw=await response.text();
    assert.equal(response.status,expected,path+' '+raw.slice(0,240));
    assert.ok(!raw.includes(fake));
    if(response.headers.has('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0];
    return JSON.parse(raw);
  }
  async function until(predicate,timeout=14000) {
    const end=Date.now()+timeout;
    let state;
    while(Date.now()<end) {
      state=await call('/api/state');
      if(predicate(state)) return state;
      await wait(180);
    }
    assert.fail('Timed out '+JSON.stringify({slots:state.slots,videos:state.videos.slice(0,1)}));
  }
  async function upload(bytes,name='Movie.mp4',height=720) {
    const {id}=await call('/api/uploads','POST',{name,size:bytes.length,height},201);
    const send=(start,end=bytes.length)=>call('/api/uploads/'+id,'PUT',bytes.subarray(start,end),200,{'x-offset':String(start)});
    const mid=Math.floor(bytes.length/2);
    await send(0,mid);
    await send(0,mid);
    await send(mid);
    const result=await until(s=>['ready','failed'].includes(s.videos.find(v=>v.id===id)?.status));
    return result.videos.find(v=>v.id===id);
  }
  async function login(){
    await call('/api/admin/login','POST',{email:'admin@example.test',key:password});
    return call('/api/state');
  }
  const range=async(url,range)=>fetch(base+url,{headers:{cookie,range}});
  const restart=async()=>{await studio.close(); await boot(); await login();};
  await boot();
  t.after(async()=>{await studio.close();rmSync(data,{recursive:true,force:true});});
  return { call,login,upload,until,restart,range,target,data,session:()=>cookie,base:()=>base };
}
function listen(t,dir,target) {
  const path=join(dir,'received.flv');
  const p=spawn('ffmpeg',['-v','error','-y','-listen','1','-timeout','15','-i',target+fake,'-c','copy','-f','flv',path],{stdio:'ignore'});
  const done=once(p,'close');
  t.after(()=>{if (p.exitCode===null) p.kill('SIGKILL');});
  return {path,done};
}
const defaults={name:'Test stream',video:'drift',loop:true,action:'save',key:fake};
test('private API, byte ranges, input checks and encrypted persistence',async t=>{
  const {call,login,range,restart,data}=await fixture(t);
  await call('/healthz');
  await call('/api/state','GET',undefined,401);
  await call('/media/drift.mp4','GET',undefined,401);
  await call('/api/login','POST',{password:'wrong'},401);
  await call('/api/login','POST',{password},403,{origin:'https://other.invalid'});
  const state=await login();
  assert.equal(state.videos.length,3);
  const part=await range('/media/drift.mp4','bytes=15-36');
  assert.equal(part.status,206);assert.equal((await part.arrayBuffer()).byteLength,22);
  assert.equal((await range('/media/drift.mp4','bytes=999999999-')).status,416);
  await call('/api/uploads','POST',{name:'video.php',size:12,height:720},400);
  await call('/api/uploads','POST',{name:'video.mp4',size:20000000,height:720},413);
  await call('/api/slots','POST',{...defaults,key:'rtmp://badhost.invalid/test'},400);
  await call('/api/slots','POST',{...defaults,action:'schedule',startAt:Date.now()-5},400);
  const {id}=await call('/api/slots','POST',defaults,201);
  await call('/api/videos/drift','DELETE',undefined,409);
  await restart();
  for (const name of readdirSync(data))assert.ok(!readFileSync(join(data,name)).includes(fake));
  await call('/api/slots/'+id,'PATCH',{...defaults,key:'',name:'Renamed'});
  assert.equal((await call('/api/state')).slots[0].name,'Renamed');
  await call('/api/slots/'+id,'DELETE');
  await call('/api/logout','POST');
  await call('/api/state','GET',undefined,401);
});
test('handles missing audio and invalid media, makes a preview, renames and deletes',async t=>{
  const {login,upload,call,data,range}=await fixture(t);
  await login();
  const broken=await upload(Buffer.from('not really a movie'));
  assert.equal(broken.status,'failed');
  const clip=await upload(sample(data,true),'Silent.webm',-1);
  assert.equal(clip.status,'ready',clip.note);
  const types=execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name','-of','csv',join(data,clip.id+'.mp4')]).toString();
  assert.match(types,/h264/);assert.match(types,/aac/);
  assert.equal((await range('/media/'+clip.id+'.jpg','bytes=0-100')).status,206);
  await call('/api/videos/'+clip.id,'PATCH',{name:'Renamed video'});
  await call('/api/videos/'+clip.id,'DELETE');
  assert.ok(!existsSync(join(data,clip.id+'.mp4')));
});
test('scheduled MP4 publishes several loops to a real local RTMP receiver, then auto-stops',{timeout:40000},async t=>{
  const {login,upload,call,data,until,target}=await fixture(t);
  await login();
  const clip=await upload(sample(data));
  assert.equal(clip.status,'ready',clip.note);
  const receiver=listen(t,data,target);
  const startAt=Date.now()+1300;
  const {slots}=await call('/api/slots','POST',{...defaults,action:'schedule',video:clip.id,startAt,endAt:startAt+6800},201);
  assert.equal(slots[0].status,'scheduled');
  await call('/api/slots','POST',{...defaults,action:'start'},409);
  await until(s=>s.slots[0].status==='streaming');
  await until(s=>s.slots[0].status==='ended');
  await receiver.done;
  const duration=Number(execFileSync('ffprobe',['-v','error','-of','csv=p=0','-show_entries','format=duration',receiver.path]));
  assert.ok(duration>clip.duration*2,'Two or more complete loops arrived');
});
test('connection failure, manual stop, scheduled cancellation, one-shot playback, restart',{timeout:40000},async t=>{
  const {login,call,data,until,target,restart,upload}=await fixture(t);
  await login();
  const {id}=await call('/api/slots','POST',{...defaults,action:'start'},201);
  const url='/api/slots/'+id;
  await until(s=>s.slots[0].status==='reconnecting');
  await call(url+'/stop','POST');
  await call(url,'PATCH',{...defaults,action:'schedule',startAt:Date.now()+60000});
  await restart();
  assert.equal((await call('/api/state')).slots[0].status,'scheduled');
  await call(url+'/stop','POST');
  const clip=await upload(sample(data));
  await call(url,'PATCH',{...defaults,key:'',video:clip.id,loop:false});
  const receiver=listen(t,data,target);
  await wait(420);
  await call(url+'/start','POST');
  await until(s=>s.slots[0].status==='streaming');
  const result=await until(s=>s.slots[0].status==='ended');
  assert.equal(result.slots[0].note,'Video finished');
  await receiver.done;
  const another=listen(t,data,target);
  await wait(400);
  await call(url,'PATCH',{...defaults,action:'start'});
  await until(s=>s.slots[0].status==='streaming');
  await call(url+'/stop','POST');
  await until(s=>s.slots[0].status==='ended');
  await another.done;
});
test('RTMPS with a trusted local certificate, browser logout and loop recovery after restart',{timeout:45000},async t=>{
  const {call,login,restart,target,data,until}=await fixture(t,true);
  await login();
  const receiver=listen(t,data,target);
  await wait(500);
  const {id}=await call('/api/slots','POST',{...defaults,action:'start'},201);
  await until(s=>s.slots[0].status==='streaming');
  await call('/api/logout','POST');
  await wait(1300);
  assert.equal((await login()).slots[0].status,'streaming');
  await restart();
  await receiver.done;
  assert.ok(existsSync(receiver.path) && readFileSync(receiver.path).length>1024);
  const second=listen(t,data,target);
  await until(s=>s.slots[0].status==='streaming');
  await wait(1800);
  await call('/api/slots/'+id+'/stop','POST');
  await until(s=>s.slots[0].status==='ended');
  await second.done;
  assert.ok(readFileSync(second.path).length>1024);
});

test('admin gate, optional new-device key, login throttle and user-only sign-in',async t=>{
  const deviceKey=randomBytes(28).toString('hex');
  const {call,base}=await fixture(t,false,{deviceKey});
  const email='admin@example.test',handle={email,key:password};
  const uri='/api/admin/login';
  await call('/api/login','POST',handle,401);
  await call(uri,'POST',{...handle,deviceKey,email:'wrong@example.test'},401);
  await call(uri,'POST',handle,401);
  assert.deepEqual(await call('/api/admin/session'),{signIn:true,device:true});
  const res=await fetch(base()+uri,{method:'POST',headers:{'X-Oggy':'studio'},body:JSON.stringify({...handle,deviceKey})});
  assert.equal(res.status,200);
  const trusted=res.headers.getSetCookie().find(h=>h.startsWith('oggyDevice=')).split(';')[0];
  assert.ok((await res.json()).deviceProtection);
  assert.deepEqual(await call('/api/admin/session','GET',undefined,200,{cookie:trusted}),{signIn:true,device:false});
  await call(uri,'POST',handle,200,{cookie:trusted});
  await call('/api/logout','POST');
  for(let i=0;i<5;i++)await call(uri,'POST',{email,key:'bad'},401);
  await call(uri,'POST',{...handle,deviceKey},429);
});

test('email-bound keys, private libraries, resumable upload and admin controls across restart',async t=>{
  const {call,session,restart,data,range,login,until}=await fixture(t);
  await login();
  const issue=email=>call('/api/admin/users','POST',{email},201);
  const a=await issue('FIRST@example.test'),b=await issue('second@example.test');
  const loginAs=(user,status=200)=>call('/api/login','POST',{email:user.email,key:user.key},status,{cookie:''});
  const as=(cookie)=>(uri,method='GET',body,code=200)=>call(uri,method,body,code,{cookie});
  const path='/api/admin/users/'+a.owner+'/';
  let admin=as(session());
  assert.equal(a.email,'first@example.test');
  await call('/api/admin/users','POST',{email:a.email},409);
  await call('/api/admin/users','POST',{email:'admin@example.test'},400);
  await call('/api/admin/users','POST',{email:'nobody@example.test',cap:3},400);
  assert.ok(!JSON.stringify(b.report).includes(a.key));
  await loginAs({...a,key:b.key},401);
  await loginAs({...a,key:a.key+'!'},401);
  assert.equal((await loginAs(a)).me.admin,false);
  await call('/api/admin/report','GET',undefined,403);
  await call('/api/admin/users','POST',{email:'intruder@example.test'},403);
  await call('/api/videos/drift','DELETE',undefined,404);
  const file=sample(data),mid=Math.floor(file.length/2);
  const payload={name:'One.mp4',size:file.length,height:-1,fingerprint:'e'.repeat(64),owner:b.owner};
  await admin(path+'settings','POST',{quota:file.length-1});
  await call('/api/uploads','POST',payload,413);
  await admin(path+'settings','POST',{quota:file.length});
  const up=await call('/api/uploads','POST',payload,201);
  assert.equal((await call('/api/state')).storage.max,0);
  await call('/api/uploads','POST',{...payload,name:'Other.mp4',fingerprint:'5'.repeat(64)},413);
  await call('/api/uploads/'+up.id,'PUT',file.subarray(0,mid),200,{'x-offset':'0'});
  const oldSession=session();
  await restart();
  admin=as(session());
  await as(oldSession)('/api/state','GET',undefined,401);
  await call('/api/login','POST',{email:a.email,key:a.key},200,{cookie:''});
  assert.deepEqual(await call('/api/uploads','POST',payload,201),{id:up.id,offset:mid});
  await call('/api/uploads/'+up.id,'PUT',file.subarray(mid),200,{'x-offset':String(mid)});
  const mine=await until(s=>s.videos.find(v=>v.id===up.id)?.status==='ready');
  assert.equal(mine.videos.find(v=>v.id===up.id).original,1);
  assert.deepEqual(readFileSync(join(data,up.id+'.mp4')),file);
  const plan={...defaults,action:'schedule',video:up.id,startAt:Date.now()+150000,owner:b.owner};
  const {id}=await call('/api/slots','POST',plan,201);
  await call('/api/slots','POST',{...plan,key:'another-local-token'},409);
  const uid='/api/slots/'+id;
  const before=session();
  await call('/api/login','POST',{email:b.email,key:b.key},200,{cookie:''});
  const other=await call('/api/state');
  assert.equal(other.slots.length,0);
  assert.ok(!JSON.stringify(other).includes(up.id));
  assert.ok(!JSON.stringify(other).includes(a.email));
  assert.equal((await range('/media/'+up.id+'.mp4','bytes=0-24')).status,404);
  await call('/api/videos/'+up.id,'PATCH',{name:'Bad'},404);
  await call('/api/videos/'+up.id,'DELETE',undefined,404);
  await call('/api/uploads/'+up.id,'PUT',Buffer.from('test'),404,{'x-offset':'0'});
  await call('/api/slots','POST',plan,404);
  await call(uid+'/stop','POST',undefined,404);
  await call(uid,'DELETE',undefined,404);
  await call('/api/admin/slots/'+id,'DELETE',undefined,403);
  const report=await admin('/api/admin/report');
  assert.equal(report.slots[0].owner,a.owner);
  assert.equal(report.videos[0].owner,a.owner);
  assert.ok(!JSON.stringify(report).includes(a.key));
  assert.ok(!JSON.stringify(report).includes('sealed'));
  assert.ok(!report.members.some(m=>'hash' in m));
  assert.equal(report.members.filter(m=>m.online).length,2);
  const fresh=await admin(path+'rotate','POST',{});
  await as(before)('/api/state','GET',undefined,401);
  await loginAs(a,401);
  assert.equal((await loginAs(fresh)).slots[0].status,'scheduled');
  await admin('/api/admin/slots/'+id,'DELETE',undefined,409);
  await admin('/api/admin/slots/'+id+'/stop','POST',{});
  assert.equal((await call('/api/state')).slots[0].status,'ready');
  await admin('/api/admin/slots/'+id,'DELETE');
  await admin('/api/admin/videos/'+up.id,'DELETE');
  assert.ok(!existsSync(join(data,up.id+'.mp4')));
  await admin(path+'suspend','POST',{});
  await call('/api/state','GET',undefined,401);
  await loginAs(fresh,401);
  await admin(path+'enable','POST',{});
  await loginAs(fresh);
  await admin(path+'settings','POST',{expires:Date.now()+400,cap:2});
  assert.equal((await call('/api/state')).maxStreams,2);
  await wait(520);
  await call('/api/state','GET',undefined,401);
  await loginAs(fresh,401);
  await admin(path+'settings','POST',{expires:null});
  await loginAs(fresh);
  await admin(path+'revoke','POST',{});
  await call('/api/state','GET',undefined,401);
  await loginAs(fresh,401);
  await admin(path+'enable','POST',{},409);
  const r=await admin(path+'rotate','POST',{});
  await loginAs(r);
  assert.notEqual(fresh.key,r.key);
});

test('admin can track output and revoke a broadcasting member while an RTMP receiver is connected',{timeout:25000},async t=>{
  const {call,session,login,target,data,until}=await fixture(t);
  await login();
  const cookie=session();
  const admin=(url,body)=>call('/api/admin/'+url,body?'POST':'GET',body,200,{cookie});
  const account=await call('/api/admin/users','POST',{email:'live@example.test'},201);
  await call('/api/login','POST',{email:account.email,key:account.key},200,{cookie:''});
  const receiver=listen(t,data,target);
  await wait(450);
  await call('/api/slots','POST',{...defaults,action:'start'},201);
  await until(state=>state.slots[0].status==='streaming');
  await wait(1600);
  const report=await admin('report');
  assert.equal(report.slots[0].status,'streaming');
  assert.ok(report.slots[0].progress.sent>0);
  assert.ok(report.slots[0].progress.bytes>0);
  const member='users/'+account.owner+'/';
  await admin(member+'rotate',{});
  await call('/api/state','GET',undefined,401);
  assert.equal((await admin('report')).slots[0].status,'streaming');
  await admin(member+'revoke',{});
  await receiver.done;
  await wait(250);
  const result=await admin('report');
  assert.equal(result.slots[0].status,'ended');
  assert.equal(result.members[0].state,'revoked');
  assert.ok(result.members[0].bytes>0);
  assert.ok(result.members[0].seconds>0);
  assert.equal(result.members[0].starts,1);
  assert.ok(result.daily.at(-1).starts>0);
});


function colorClip(dir,color,size='320x180',rate=25) {
  const out=join(dir,color+'.mp4');
  execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=c='+color+':size='+size+':rate='+rate,
    '-f','lavfi','-i','anullsrc=r=44100:cl=stereo','-c:a','aac','-t','2','-g','25',
    '-c:v','libx264','-pix_fmt','yuv420p','-threads','2',out]);
  return readFileSync(out);
}
function framesAt(path,seconds){
  return seconds.map(sec=>{
    const pixel=execFileSync('ffmpeg',['-v','error','-i',path,'-ss',String(sec),'-vframes','1','-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
    assert.equal(pixel.length,3,'Missing image at '+sec);
    const components=[...pixel];
    return ['red','green','blue'][components.indexOf(Math.max(...components))];
  });
}

test('playlist sends red, green, blue, then red on one RTMP connection, without rendering identical formats',{timeout:40000},async t=>{
  const {login,call,data,until,target,upload,restart}=await fixture(t);
  await login();
  const colors=['red','green','blue'];
  const ids=[];
  for(const name of colors){
    const c=await upload(colorClip(data,name),name+'.mp4',0);
    assert.equal(c.status,'ready',c.note);ids.push(c.id);
  }
  const {id:template}=await call('/api/lists','POST',{name:'Colors',items:ids},201);
  const slot=await call('/api/slots','POST',{...defaults,items:ids},201);
  await call('/api/lists/'+template,'PATCH',{name:'New order',items:ids.toReversed()});
  await restart();
  const saved=await call('/api/state');
  assert.deepEqual(saved.lists[0].items,ids.toReversed());
  assert.deepEqual(saved.slots[0].playlist.items.map(v=>v.id),ids);
  assert.equal(saved.slots[0].playlist.mix,null);
  assert.equal(saved.storage.cached,0);
  await call('/api/lists/'+template,'DELETE');
  await call('/api/videos/'+ids[1],'DELETE',undefined,409);
  await call('/api/slots','POST',{...defaults,items:[]},400);
  const receiver=listen(t,data,target);
  await wait(500);
  await call('/api/slots/'+slot.id+'/start','POST');
  await until(s=>s.slots[0].playlist.index===1);
  await until(s=>s.slots[0].playlist.index===2);
  await until(s=>s.slots[0].playlist.round===2);
  await wait(1500);
  await call('/api/slots/'+slot.id+'/stop','POST');
  await receiver.done;
  await until(s=>s.slots[0].status==='ended');
  assert.deepEqual(framesAt(receiver.path,[.8,2.8,4.8,6.8]),[...colors,'red']);
  const report=await call('/api/admin/report');
  assert.equal(report.daily.at(-1).starts,1);
  assert.equal(report.daily.at(-1).retries,0);
  await call('/api/slots/'+slot.id,'DELETE');
  await call('/api/videos/'+ids[1],'DELETE');
});
test('mixed frame rates and aspect ratios are prepared and sent in order exactly once',{timeout:45000},async t=>{
  const {login,call,data,until,target,upload}=await fixture(t);
  await login();
  const a=await upload(colorClip(data,'blue','320x180',30),'B.mp4',0);
  const b=await upload(colorClip(data,'red','180x320',25),'R.mp4',0);
  const items=[a.id,b.id];
  const {id}=await call('/api/slots','POST',{...defaults,loop:false,items},201);
  const state=await until(s=>!s.slots[0].playlist.mix,20000);
  assert.equal(state.slots[0].status,'ready');
  assert.ok(state.storage.cached>0);
  const receiver=listen(t,data,target);
  await wait(450);
  await call('/api/slots/'+id+'/start','POST');
  await until(s=>s.slots[0].status==='ended');
  await receiver.done;
  assert.deepEqual(framesAt(receiver.path,[.7,2.7]),['blue','red']);
  await call('/api/slots/'+id,'DELETE');
  assert.equal((await call('/api/state')).storage.cached,0);
  assert.ok(!readdirSync(data).some(f=>f.startsWith('mix-')||f.endsWith('.ffconcat')));
});
test('public YouTube counters are private per slot, batched, optional and do not expose API keys',async t=>{
  const apiKey=randomBytes(32).toString('hex'),videoId='Abcdefg-123';
  const requests=[];
  const {login,call,data,restart}=await fixture(t,false,{youtubeFetch:async(url,options)=>{
    requests.push({url,options});
    return Response.json({items:[{id:videoId,snippet:{liveBroadcastContent:'live',title:'My broadcast'},
      statistics:{viewCount:'89',likeCount:'7'},liveStreamingDetails:{concurrentViewers:'6'}}]});
  }});
  await login();
  const body={...defaults,youtube:'https://youtu.be/'+videoId};
  const {id}=await call('/api/slots','POST',body,201);
  assert.equal((await call('/api/state')).slots[0].audience.status,'disabled');
  await call('/api/slots/'+id+'/youtube','PATCH',{youtube:'https://other.invalid/watch?v='+videoId},400);
  const reply=await call('/api/admin/youtube','POST',{key:apiKey});
  assert.ok(!JSON.stringify(reply).includes(apiKey));
  await wait(100);
  const report=await call('/api/admin/report');
  assert.equal(report.slots[0].audience.viewers,6);
  assert.equal(report.slots[0].audience.comments,null);
  assert.equal(report.slots[0].audience.views,89);
  assert.equal(report.slots[0].audience.likes,7);
  assert.equal(requests.length,1);
  assert.equal(requests[0].url.origin,'https://www.googleapis.com');
  assert.equal(requests[0].options.headers['X-Goog-Api-Key'],apiKey);
  assert.ok(!requests[0].url.toString().includes(apiKey));
  await restart();
  await wait(100);
  assert.equal((await call('/api/state')).slots[0].audience.status,'live');
  for(const f of readdirSync(data))assert.ok(!readFileSync(join(data,f)).includes(apiKey));
  await call('/api/admin/youtube','POST',{key:''});
  assert.equal((await call('/api/state')).slots[0].audience.status,'disabled');
});


test('a retried final upload acknowledgement survives a smaller converted file',async t=>{
  const {call,login,upload,data}=await fixture(t);
  await login();
  // Real cameras can leave padding at the end of an MP4. Conversion drops it.
  const input=Buffer.concat([sample(data),Buffer.alloc(1024*1024)]);
  const clip=await upload(input);
  assert.equal(clip.status,'ready',clip.note);
  assert.ok(clip.size<input.length);
  const start=Math.floor(input.length/2);
  const ack=await call('/api/uploads/'+clip.id,'PUT',input.subarray(start),200,{'x-offset':String(start)});
  assert.equal(ack.offset,input.length);
  await call('/api/uploads/'+clip.id,'PUT',Buffer.of(1),400,{'x-offset':String(input.length)});
  assert.equal((await call('/api/state')).videos.filter(v=>v.id===clip.id).length,1);
});

test('on restart, a changed APP_SECRET cannot consume an existing schedule',async t=>{
  const data=mkdtempSync(join(tmpdir(),'oggy-keyguard-'));
  const settings={data,adminEmail:'admin@example.test',adminPin:password,secret,maxStreams:2,uploadLimit:0,secure:false};
  const local='rtmp://127.0.0.1:'+await port()+'/live2/';
  const {openStore}=await import('../studio/store.js');
  const {createStreams}=await import('../studio/streams.js');
  const old=openStore(settings);
  const start=Date.now()+900000;
  const id=createStreams(old,local).save({...defaults,action:'schedule',startAt:start},null,'admin');
  old.db.close();
  let unexpected;
  try{
    assert.throws(()=>{unexpected=createStudio({...settings,secret:randomBytes(32).toString('hex')},local);},/APP_SECRET/);
    const recovered=openStore(settings);
    const row=recovered.slot(id,'admin');
    assert.equal(row.status,'scheduled');
    assert.equal(row.startAt,start);
    assert.equal(recovered.unlock(row),fake);
    recovered.db.close();
  }finally{
    await unexpected?.close();
    rmSync(data,{recursive:true,force:true});
  }
});

test('a member cannot schedule a broadcast after their key expires',async t=>{
  const {login,call}=await fixture(t);
  await login();
  const expires=Date.now()+120000;
  const user=await call('/api/admin/users','POST',{email:'limited@example.test',expires},201);
  await call('/api/login','POST',{email:user.email,key:user.key});
  await call('/api/slots','POST',{...defaults,action:'schedule',startAt:expires+90000},409);
  const allowed=await call('/api/slots','POST',{...defaults,action:'schedule',startAt:expires-60000},201);
  assert.equal(allowed.slots.length,1);
  await call('/api/slots/'+allowed.id+'/stop','POST');
});


test('Secure cookies, https origin and new-device sign-in work behind the web proxy',async t=>{
  const deviceKey=randomBytes(32).toString('base64');
  const {base,call}=await fixture(t,false,{secure:true,deviceKey});
  const url=base(),origin=url.replace(/^http:/,'https:');
  const headers={origin,'X-Oggy':'studio','X-Forwarded-Proto':'https'};
  const creds={email:'admin@example.test',key:password,deviceKey};
  await call('/api/admin/login','POST',creds,403);
  const response=await fetch(url+'/api/admin/login',{method:'POST',headers,body:JSON.stringify(creds)});
  assert.equal(response.status,200);
  const pair=response.headers.getSetCookie();
  assert.equal(pair.length,2);
  for(const cookie of pair){
    assert.match(cookie,/^__Host-oggy(Session|Device)=/);
    assert.match(cookie,/Secure/);assert.match(cookie,/HttpOnly/);
    assert.match(cookie,/SameSite=Strict/);assert.match(cookie,/Path=\//);
    assert.ok(!cookie.includes(deviceKey));
  }
  const cookie=pair.map(v=>v.split(';')[0]).join('; ');
  const session=await call('/api/admin/report','GET',undefined,200,{cookie});
  assert.equal(session.deviceProtection,true);
  await call('/api/logout','POST',{},200,{cookie,origin});
  await call('/api/admin/report','GET',undefined,401,{cookie});
  const info=await call('/api/admin/session','GET',undefined,200,{cookie});
  assert.equal(info.device,false);
  assert.equal(info.signIn,true);
});

test('a scheduled multi-clip loop survives a server restart and honors its stop time',{timeout:35000},async t=>{
  const {login,call,until,data,target,restart}=await fixture(t);
  await login();
  const startAt=Date.now()+2600;
  const {id}=await call('/api/slots','POST',{...defaults,action:'schedule',items:['drift','aurora','afterglow'],startAt,endAt:startAt+4000},201);
  await restart();
  const scheduled=(await call('/api/state')).slots[0];
  assert.equal(scheduled.id,id);
  assert.deepEqual(scheduled.playlist.items.map(v=>v.id),['drift','aurora','afterglow']);
  const receiver=listen(t,data,target);
  await until(s=>s.slots[0].status==='streaming');
  const last=await until(s=>s.slots[0].status==='ended');
  await receiver.done;
  assert.ok(readFileSync(receiver.path).length>10000);
  assert.match(last.slots[0].note,/end time/);
  assert.ok(!readdirSync(data).some(f=>f.endsWith('.ffconcat')));
});

test('production boot blocks an unprotected initial PIN before opening a port',t=>{
  const dir=mkdtempSync(join(tmpdir(),'oggy-boot-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  assert.throws(()=>execFileSync(process.execPath,['server.js'],{timeout:6000,stdio:'pipe',
    env:{PATH:process.env.PATH,DATA_DIR:dir,APP_SECRET:secret,RENDER:'true'}}),
    err=>err.status===1 && err.stderr.toString().includes('ADMIN_DEVICE_KEY') && !err.stderr.toString().includes(secret));
  assert.equal(readdirSync(dir).length,0);
});


test('admin can remove built-in samples and member uploads remain saved after restart', {timeout:30000}, async t=>{
  const {login,call,restart,data,range,until,session}=await fixture(t);
  await login();
  const adminCookie=session();
  const member=await call('/api/admin/users','POST',{email:'uploader@example.test'},201);
  const report=await call('/api/admin/report');
  assert.equal(report.videos.filter(v=>v.sample===1).length,3);
  await call('/api/admin/videos/aurora','DELETE');
  await call('/api/login','POST',{email:member.email,key:member.key},200,{cookie:''});
  assert.ok(!(await call('/api/state')).videos.some(v=>v.id==='aurora'));
  await call('/api/videos/drift','DELETE',undefined,404);
  const bytes=sample(data);
  const {id}=await call('/api/uploads','POST',{name:'Saved.mp4',height:-1,size:bytes.length},201);
  await call('/api/uploads/'+id,'PUT',bytes,200,{'x-offset':'0'});
  // Restart even before waiting for preparation to complete.
  await restart();
  assert.ok(!(await call('/api/admin/report')).videos.some(v=>v.id==='aurora'));
  await call('/api/login','POST',{email:member.email,key:member.key},200,{cookie:''});
  const saved=await until(s=>s.videos.find(v=>v.id===id)?.status==='ready');
  assert.equal(saved.videos.find(v=>v.id===id).received,bytes.length);
  assert.deepEqual(readFileSync(join(data,id+'.mp4')),bytes);
  await restart();
  const after=await call('/api/admin/report');
  assert.equal(after.videos.find(v=>v.id===id).status,'ready');
  assert.equal(after.videos.find(v=>v.id===id).owner,member.owner);
  await call('/api/admin/videos/'+id,'DELETE');
  assert.ok(!existsSync(join(data,id+'.mp4')));
});

test('live monitor exposes only authorized slot, bounded public chat, paid events and server logs', {timeout:20000}, async t=>{
  const key=randomBytes(32).toString('hex'), videoId='Abcdefg-123', requests=[];
  const {login,call,data,session,target}=await fixture(t,false,{youtubeKey:key,youtubeFetch:async(url,options)=>{
    requests.push({url,options});
    assert.equal(options.headers['X-Goog-Api-Key'],key);
    assert.ok(!url.href.includes(key));
    if(url.pathname.endsWith('/videos'))return Response.json({items:[{id:videoId,snippet:{title:'Test live',liveBroadcastContent:'live'},statistics:{viewCount:'90',likeCount:'8',commentCount:'2'},liveStreamingDetails:{concurrentViewers:'7',activeLiveChatId:'test-chat'}}]});
    assert.equal(url.searchParams.get('liveChatId'),'test-chat');
    const publishedAt=new Date().toISOString();
    return Response.json({nextPageToken:'next',pollingIntervalMillis:10000,items:[
      {id:'hello',snippet:{publishedAt,type:'textMessageEvent',displayMessage:'Hello <script>alert(1)</script>'},authorDetails:{displayName:'Viewer'}},
      {id:'paid',snippet:{publishedAt,type:'superChatEvent',displayMessage:'Nice stream',superChatDetails:{amountMicros:'5000000',currency:'USD',amountDisplayString:'$5.00'}},authorDetails:{displayName:'Supporter'}},
      {id:'gift',snippet:{publishedAt,type:'giftEvent',giftDetails:{giftName:'Rose',jewelsAmount:10,comboCount:1}},authorDetails:{displayName:'Fan'}},
      {id:'gift',snippet:{publishedAt,type:'giftEvent',giftDetails:{giftName:'Rose',jewelsAmount:10,comboCount:2}},authorDetails:{displayName:'Fan'}},
      {id:'deleted',snippet:{publishedAt,type:'textMessageEvent',displayMessage:'Removed'},authorDetails:{displayName:'Fan'}},
      {id:'tomb',snippet:{publishedAt,type:'messageDeletedEvent',messageDeletedDetails:{deletedMessageId:'deleted'}}}
    ]});
  }});
  await login();
  const adminCookie=session();
  const member=await call('/api/admin/users','POST',{email:'host@example.test'},201);
  const other=await call('/api/admin/users','POST',{email:'other@example.test'},201);
  await call('/api/login','POST',{email:member.email,key:member.key},200,{cookie:''});
  const receiver=listen(t,data,target);
  await wait(400);
  const {id}=await call('/api/slots','POST',{...defaults,action:'start',youtube:videoId},201);
  const path='/api/slots/'+id+'/monitor';
  await wait(150);
  await call(path);
  await wait(150);
  const monitored=await call(path);
  assert.equal(monitored.chat.status,'live');
  assert.equal(monitored.chat.messages.length,3);
  assert.equal(monitored.chat.messages[1].amount.display,'$5.00');
  assert.equal(monitored.chat.messages[2].gift.combo,2);
  assert.ok(monitored.logs.some(l=>l.message==='Encoder starting'));
  assert.ok(!JSON.stringify(monitored).includes(key));
  assert.ok(!Object.hasOwn(monitored.slot,'sealed'));
  assert.ok(!JSON.stringify(monitored).includes('test-chat'));
  assert.equal(requests.filter(r=>r.url.pathname.endsWith('/messages')).length,1);
  const {monitorMarkup}=await import('../public/views.js');
  const markup=monitorMarkup(monitored);
  assert.ok(markup.includes('&lt;script&gt;'));
  assert.ok(!markup.includes('<script>alert'));
  assert.ok(markup.includes('$5.00'));
  await call('/api/login','POST',{email:other.email,key:other.key},200,{cookie:''});
  await call(path,'GET',undefined,404);
  assert.equal((await call(path,'GET',undefined,200,{cookie:adminCookie})).chat.messages.length,3);
  await call('/api/admin/slots/'+id+'/stop','POST',{},200,{cookie:adminCookie});
  await receiver.done;
});
