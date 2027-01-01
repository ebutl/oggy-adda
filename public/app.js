import {editList,bar,total} from './playlist.js';
import {icon as i} from './icons.js';
import {$,esc,fmtSize,duration,date,local,zone,active,busy,button,small,yt,videoCards,player,editor,activeSettings,slotsMarkup,eventsMarkup,guide,monitorMarkup} from './views.js';

document.querySelectorAll('[data-icon]').forEach(el=>el.outerHTML=i(el.dataset.icon));
const pages={dashboard:'Dashboard',slots:'Live slots',videos:'Video library',activity:'Activity'};
const modal=$('#modal');
let state=null,page='dashboard',picked='',slotId='',editing=false,playerId=null,formKey=null;
let alertTimer,epoch=0,polling=false,submitting=false,offset=0,uploading=null,confirmAction=null;
let selection=[],previewIndex=0,batch=null;
let monitoredId='',monitorBusy=false,importing=false;
const idsOf=s=>s?.playlist.items.map(v=>v.id)||[];
function selectOrder(ids,index=0){
  selection=[...ids];previewIndex=Math.min(Math.max(0,index),Math.max(0,ids.length-1));
  picked=ids[previewIndex]||'';
}
const tracks=()=>selection.map(clip).filter(Boolean);
const slot=id=>state.slots.find(s=>s.id===id);
const clip=id=>state.videos.find(v=>v.id===id);
const ready=()=>state.videos.filter(v=>v.status==='ready');
const set=(selector,value)=>{const el=$(selector);if(el.dataset.last!==value){el.innerHTML=value;el.dataset.last=value;}};
function toast(text,error=false){
  const node=$('#toast');
  node.textContent=text;node.classList.toggle('bad',error);node.hidden=false;
  clearTimeout(alertTimer);alertTimer=setTimeout(()=>{node.hidden=true;},error?6000:3200);
}
function showError(error){
  const message=error.message||'Something went wrong.';
  if (modal.open) $('#dialog-error').textContent=message;
  else toast(message,true);
}
function dialog(heading,content){
  confirmAction=null;
  modal.innerHTML=`<div class="modal-head"><h2 id="modal-title">${heading}</h2>${small('close','Close','close')}</div>
    ${content}<div id="dialog-error" class="form-error" role="alert"></div>`;
  if (!modal.open) modal.showModal();
  modal.scrollTop=0;
}
function confirm(heading,message,action,label,red=false) {
  dialog(heading,`<p class="dialog-copy">${message}</p><div class="dialog-actions">${button('close','Cancel')}${button('confirm',label,'',red?'danger':'primary')}</div>`);
  confirmAction=action;
}
function signedOut(){
  epoch++;
  if(uploading)uploading.cancelled=true;
  if(batch)batch.cancelled=true;
  batch=null;selectOrder([]);
  state=null;slotId='';picked='';editing=false;formKey=null;playerId=null;monitoredId='';
  if (modal.open) modal.close();
  $('#screen')?.pause();
  ['#settings','#preview','#slot-list','#allvideos','#recent','#events','#uploads','#storage','#notice','#slot-info','#batch','#queue','#live-monitor'].forEach(id=>{const el=$(id);el.replaceChildren();delete el.dataset.last;});
  $('#person').textContent='';$('#person').title='';$('#role').textContent='';$('.account .avatar').textContent='';
  $('#boot').hidden=true;$('#studio').hidden=true;$('#login').hidden=false;
  $('#email').value='';$('#search').value='';$('#password').value='';$('#password').type='password';
  $('[data-eye="password"]').innerHTML=i('eye');
  document.title='Sign in · OGGY ADDA';
}
async function request(path,method='GET',data=null,extra={}){
  const raw=data instanceof Blob;
  const response=await fetch(path,{method,headers:{'X-Oggy':'studio','Content-Type':raw?'application/octet-stream':'application/json',...extra},
    body:data===null?undefined:raw?data:JSON.stringify(data),cache:'no-store',signal:AbortSignal.timeout(raw?150000:20000)});
  if(response.status===401 && path!=='/api/login') signedOut();
  let result;
  try { result=await response.json(); } catch { throw Error('Server unavailable. Check your connection and try again.'); }
  if(!response.ok) {const err=Error(result.error);err.status=response.status;throw err;}
  return result;
}
function apply(next,first=false) {
  if(!state && !first) return;
  if(state && next.me.email!==state.me.email){location.reload();return;}
  state=next;
  $('#admin-link').hidden=!state.me.admin;
  $('#person').textContent=state.me.email;
  $('#person').title=state.me.email;
  $('.account .avatar').textContent=state.me.email.slice(0,2).toUpperCase();
  $('#role').textContent=state.me.admin?'Administrator':'Member';
  $('#connection').textContent='Server online';$('#connection').classList.remove('offline');
  offset=state.now-Date.now();
  if(first){
    $('#boot').hidden=true;$('#login').hidden=true;$('#studio').hidden=false;
    const live=state.slots.find(busy)||state.slots.find(active);
    slotId=live?.id||'';
    selectOrder(live?idsOf(live):ready().slice(0,1).map(v=>v.id),live?.playlist.index);
    navigate();
  }else render();
}
async function refresh(first=false){
  if(polling || (!state && !first)) return;
  polling=true;
  const stamp=epoch;
  try{
    const data=await request(first?'/api/session':'/api/state');
    if(data.signIn){signedOut();return;}
    if(stamp===epoch)apply(data,first);
    $('#connection').textContent='Server online';$('#connection').classList.remove('offline');
  }catch(error){
    $('#connection').textContent='Reconnecting';$('#connection').classList.add('offline');
    if(first && !$('#boot').hidden){signedOut();$('#loginerror').textContent='Server unavailable. Try signing in again.';}
  }finally{polling=false;}
}
$('#entry').addEventListener('submit',async e=>{
  e.preventDefault();
  const submit=$('#entry button[type=submit]');
  submit.disabled=true;$('#loginerror').textContent='';
  try{
    const data=await request('/api/login','POST',{email:$('#email').value,key:$('#password').value});
    $('#password').value='';apply(data,true);
  }catch(err){$('#loginerror').textContent=err.message;}
  finally{submit.disabled=false;}
});
function navigate(){
  if(!state)return;
  const selected=location.hash.slice(1);
  page=Object.hasOwn(pages,selected)?selected:'dashboard';
  document.title=pages[page]+' · OGGY ADDA';
  if(page!=='dashboard'){
    $('#screen')?.pause();
    if($('#key')){$('#key').type='password';$('[data-eye="key"]').innerHTML=i('eye');}
  }
  for(const el of document.querySelectorAll('.page'))el.hidden=el.id!==page;
  for(const el of document.querySelectorAll('[data-page]')){
    if(el.dataset.page===page)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
  }
  $('#page-heading').textContent=pages[page];
  $('.head-actions').innerHTML=page==='slots'?button('reset','New slot','plus','primary'):page==='activity'?button('refresh','Refresh','loop'):button('upload','Upload video','upload','primary');
  render();window.scrollTo(0,0);
}
window.addEventListener('hashchange',navigate);
function dashboard(){
  if(location.hash!=='#dashboard') location.hash='dashboard';
  else navigate();
}
function timers() {
  for(const el of document.querySelectorAll('[data-start]')) el.textContent=duration((Date.now()+offset-Number(el.dataset.start))/1000,true);
}
function render(){
  const {storage,slots,videos}=state;
  const activeCount=slots.filter(busy).length;
  $('#slotcount').hidden=activeCount===0;$('#slotcount').textContent=activeCount;
  const room=storage.quota?storage.remaining:storage.free, full=storage.quota||storage.total;
  set('#storage',`<div>${i('drive')}<b>Storage</b></div><div class="track"><span style="width:${Math.min(100,Math.max(0,100*(1-room/full)))}%"></span></div><small>${fmtSize(room)} free of ${fmtSize(full)}</small>`);
  let notice='';
  if(!state.temporary && page==='videos')notice='<div class="warning info">'+i('drive')+' Persistent server storage · Ready videos stay saved until you delete them.</div>';
  if(state.temporary)notice=`<div class="warning">${i('alert')} Temporary storage. Restarting this service can erase uploads and schedules.</div>`;
  if(activeCount && page==='dashboard' && !busy(slot(slotId)))notice+=`<a href="#slots" class="warning info">${i('radio')} ${activeCount} active · View live slots ${i('arrow')}</a>`;
  const selectedSlot=slot(slotId);
  if(page==='dashboard' && selectedSlot?.status==='error')notice+='<div class="warning">'+i('alert')+esc(selectedSlot.note)+'</div>';
  set('#notice',notice);
  paintBatch();
  const pending=videos.filter(v=>v.status!=='ready');
  set('#uploads',pending.map(v=>{
    const pct=v.status==='uploading'?Math.floor(v.received/v.size*100):v.progress;
    const lbl=({uploading:'Uploading '+pct+'%',queued:'Queued',processing:'Preparing '+pct+'%',failed:v.note})[v.status];
    const stalled=v.status==='uploading' && v.id!==uploading?.id;
    return `<div class="progress card"><div><b>${esc(v.name)}</b><small>${esc(stalled?'Paused. Upload the same file with the same quality to resume.':lbl)}</small></div><progress value="${pct}" max="100"></progress>${small('remove','Cancel or remove','close',v.id)}</div>`;
  }).join(''));
  if(slotId && !slot(slotId)){slotId='';editing=false;}
  if(busy(slot(slotId)) && $('#key')) {
    $('#key').value='';
    formKey=null;
  }
  if(page==='dashboard'){
    const s=slot(slotId);
    if(s && busy(s))editing=false;
    if(selection.some(id=>clip(id)?.status!=='ready'))selectOrder(selection.filter(id=>clip(id)?.status==='ready'));
    if(!selection.length)selectOrder(ready().slice(0,1).map(v=>v.id));
    const watching=s && active(s) && !editing;
    if(watching && (s.playlist.items[s.playlist.index]?.id!==picked || selection.join()!==idsOf(s).join()))selectOrder(idsOf(s),s.playlist.index);
    const v=clip(picked);
    if(playerId!==picked){
      $('#screen')?.pause();$('#preview').innerHTML=player(v);
      playerId=picked;
      if(v)wirePlayer();
    }else if(v)$('#preview-name').textContent=v.name;
    if(s && active(s) && !editing){
      const key=s.id+s.status+s.updated+JSON.stringify([s.playlist.mix,s.yt,s.audience]);
      if(formKey!==key){$('#settings').innerHTML=activeSettings(s);formKey=key;}
    }else{
      const key='edit:'+slotId+':'+!!v;
      if(formKey!==key){
        $('#settings').innerHTML=editor(s,v);formKey=key;
        $('#setup').onsubmit=e=>{e.preventDefault();try{prepare('start');}catch(error){showError(error);}};
      }
    }
    if($('#hourly')){
      const stats=total(tracks());
      $('#hourly').textContent=stats.duration ? fmtSize(stats.size*3600/stats.duration)+'/hour' : '—';
      $('#loop-label').textContent=(selection.length>1?'Loop playlist':'Repeat same video')+($('#loop').checked?' · Until stopped':' · Play once');
      $('#loop').onchange=render;
    }
    const source=$('#screen');
    if(source)source.loop=selection.length===1 && !!($('#loop')?.checked??selectedSlot?.loop??true);
    const lock=watching && selection.length>1;
    const chooser=$('#preview [data-act="change"]');
    if(chooser){
      chooser.hidden=!!watching || selection.length>1;
      if(!chooser.hidden)chooser.innerHTML=i('switch')+'Change video';
    }
    const old=$('#queue .tracklist')?.scrollTop;
    set('#queue',watching&&!lock?'':bar(tracks(),previewIndex,watching?s:null,!watching));
    if(old && $('#queue .tracklist'))$('#queue .tracklist').scrollTop=old;
    set('#recent',videoCards(videos.slice(0,3),picked,true));
  }else if(page==='videos')renderLibrary();
  else if(page==='slots')renderSlots();
  else if(page==='activity')set('#events',eventsMarkup(state.activity));
  const monitor=$('#live-monitor');
  const id=page==='dashboard'&&slotId&&slot(slotId)?slotId:'';
  if(monitor){monitor.hidden=!id;if(id!==monitoredId){monitoredId=id;delete monitor.dataset.last;monitor.innerHTML=id?monitorMarkup(null):'';if(id)void refreshMonitor();}}
  timers();
}
async function refreshMonitor(){
  if(!state||!monitoredId||monitorBusy||document.hidden)return;
  const id=monitoredId,stamp=epoch;monitorBusy=true;
  try{
    const payload=await request('/api/slots/'+id+'/monitor');
    if(stamp!==epoch||id!==monitoredId||!state)return;
    const target=$('#live-monitor');const scroll=[...target.querySelectorAll('.monitor-scroll')].map(e=>e.scrollTop);
    const markup=monitorMarkup(payload);
    if(target.dataset.last!==markup){target.innerHTML=markup;target.dataset.last=markup;target.querySelectorAll('.monitor-scroll').forEach((e,i)=>e.scrollTop=scroll[i]||0);}
  }catch(e){if(id===monitoredId&&state)$('#live-monitor').textContent='Monitor reconnecting. Stream runs independently.';}
  finally{monitorBusy=false;}
}
function renderLibrary(){
  const search=$('#search').value.trim().toLowerCase();
  const sort=$('#sort').value;
  const list=state.videos.filter(v=>v.name.toLowerCase().includes(search));
  if(sort==='name')list.sort((a,b)=>a.name.localeCompare(b.name));
  if(sort==='size'||sort==='duration')list.sort((a,b)=>b[sort]-a[sort]);
  set('#allvideos',videoCards(list,picked,false));
}
function renderSlots(){
  const f=$('#filter').value;
  const slots=state.slots.filter(s=>f==='all'||f===s.status||(f==='running'&&busy(s))||(f==='finished'&&['ended','error'].includes(s.status)));
  $('#slot-info').textContent=state.slots.filter(busy).length+' of '+state.maxStreams+' streams active';
  set('#slot-list',slotsMarkup(slots,state.videos));
}
$('#search').oninput=renderLibrary;$('#sort').onchange=renderLibrary;$('#filter').onchange=renderSlots;
function wirePlayer(){
  const v=$('#screen'), seek=$('#seek');
  v.ontimeupdate=()=>{
    if(!v.isConnected)return;
    seek.value=v.currentTime;
    seek.style.setProperty('--pct',(100*v.currentTime/Number(seek.max))+'%');
    $('#elapsed').textContent=duration(v.currentTime);
  };
  v.onplay=v.onpause=()=>{
    if(!v.isConnected)return;
    $('#player').classList.toggle('playing',!v.paused);
    $('#little-play').innerHTML=i(v.paused?'play':'pause');
  };
  v.onclick=()=>togglePlayback();
  v.onended=()=>{
    if(!v.isConnected||selection.length<2||busy(slot(slotId)))return;
    if(previewIndex+1>=selection.length && !($('#loop')?.checked??slot(slotId)?.loop))return;
    previewTrack((previewIndex+1)%selection.length,true);
  };
  v.onerror=()=>{if(v.isConnected)toast('Preview unavailable. Sign in again or use a browser with H.264 playback.',true);};
  seek.oninput=()=>{v.currentTime=Number(seek.value);};
}
async function togglePlayback(){
  const v=$('#screen');if(!v)return;
  try{if(v.paused) await v.play();else v.pause();}catch{toast('Could not play this preview in your browser.',true);}
}
function choose(id){
  const v=clip(id);
  if(!v || v.status!=='ready')return;
  if(modal.open)modal.close();
  if(active(slot(slotId)) && !editing && picked!==id){slotId='';editing=false;formKey=null;}
  if($('#slotname') && !slotId && ['' ,clip(picked)?.name].includes($('#slotname').value.trim()))$('#slotname').value=v.name;
  selectOrder([id]); dashboard();
}
function openSlot(id='',edit=false){
  if(modal.open)modal.close();
  slotId=id;editing=edit;formKey=null;
  const target=slot(id);
  selectOrder(target?idsOf(target):[picked||ready()[0]?.id].filter(Boolean),target?.playlist.index);
  dashboard();
}
function picker(){
  dialog('Choose a video',`<div class="choices">${ready().map(v=>`<button data-act="choose" data-id="${v.id}"><img src="/media/${v.id}.jpg" alt=""><span><b>${esc(v.name)}</b><small>${duration(v.duration)} · ${fmtSize(v.size)}</small></span>${v.id===picked?i('check'):''}</button>`).join('')}</div>${button('upload','Upload new video','upload','secondary wide')}`);
}
function valid(){
  if(!picked || !clip(picked)){toast('Upload a video first.',true);return false;}
  if(!$('#setup').reportValidity())return false;
  const input=$('#key'),value=input.value.trim();
  if((!slotId||value) && !/^[a-zA-Z0-9_-]{8,160}$/.test(value)){
    input.focus();toast('Paste only the stream key from YouTube Studio.',true);return false;
  }
  return true;
}
function prepare(mode){
  if(!valid())return;
  const s=slot(slotId),first=clip(selection[0]),loop=$('#loop').checked;
  const v={...first,...total(tracks())};
  const now=Date.now()+offset, future=mode==='schedule';
  if(mode==='save'){
    if(s?.status==='scheduled')return confirm('Save without schedule?','This keeps the slot and cancels its automatic start.',()=>submitSlot('save'),'Save slot');
    return submitSlot('save').catch(showError);
  }
  const startAt=s?.startAt>now?s.startAt:now+10*60000;
  const finish=s?.endAt>now?s.endAt:null;
  dialog(future?'Schedule stream':'Start stream?',`<div class="summary"><img alt="" src="/media/${v.id}.jpg"><div><b>${esc($('#slotname').value.trim())}</b><small>${i('youtube')}YouTube · ${selection.length} video${selection.length>1?'s':''} · ${loop?'Loop':'Play once'}</small></div></div>
    ${selection.length>1?`<p class="dialog-copy">One round · ${duration(v.duration,true)}. Mixed video formats are prepared before going live. Allow extra time and storage.</p>`:''}
    <form id="schedule-form">
    ${future?`<label for="starts">Start time</label><input required type="datetime-local" id="starts" value="${local(startAt)}">`:''}
    <label for="ends">End time <span class="muted">(optional)</span></label>
    <input type="datetime-local" id="ends" value="${finish?local(finish):''}">
    <small>Times in ${esc(zone)}.</small>
    <div class="hint">${i('clock')}<div id="estimate"></div></div>
    <p class="dialog-copy">Check privacy in YouTube Studio first. ${future?'Match this schedule on YouTube and enable auto-start for unattended streaming.':'Confirm Go live in YouTube Studio if prompted. Enable Auto-stop in Stream settings so the YouTube event ends after the encoder stops.'}</p>
    <div class="dialog-actions">${button('close','Cancel')}<button class="primary" type="submit">${i(future?'calendar':'radio')} ${future?'Schedule':'Start stream'}</button></div></form>`);
  const estimate=()=>{
    const start=future?new Date($('#starts').value).getTime():Date.now()+offset;
    const end=$('#ends').value?new Date($('#ends').value).getTime():null;
    const seconds=Math.min(end?(end-start)/1000:Infinity,loop?Infinity:v.duration);
    const limit=Number.isFinite(seconds);
    const volume=v.size/v.duration*(limit?seconds:3600);
    $('#estimate').textContent=seconds>0?(limit?'Up to '+duration(seconds,true)+' · about '+fmtSize(volume)+' outbound.':'Loops until stopped · about '+fmtSize(volume)+' per hour.')+' Hosting charges may apply.':'Choose an end time after the start.';
  };
  estimate();
  $('#schedule-form').oninput=estimate;
  $('#schedule-form').onsubmit=async e=>{
    e.preventDefault();
    const startAt=future?new Date($('#starts').value).getTime():null;
    const endAt=$('#ends').value?new Date($('#ends').value).getTime():null;
    if(future && startAt<=Date.now()+offset)return showError(Error('Choose a future start time.'));
    if(endAt && endAt<=(startAt||Date.now()+offset))return showError(Error('End time must follow the start.'));
    try{await submitSlot(mode,startAt,endAt);}catch(error){showError(error);}
  };
}
async function submitSlot(action,startAt=null,endAt=null){
  const body={action,name:$('#slotname').value,video:selection[0],items:selection,youtube:$('#watch').value.trim(),loop:$('#loop').checked,key:$('#key').value.trim(),startAt,endAt};
  await mutate(slotId?'/api/slots/'+slotId:'/api/slots',slotId?'PATCH':'POST',body,action==='save'?'Slot saved':action==='start'?'Starting encoder…':'Stream scheduled',next=>{
    slotId=next.id;editing=false;formKey=null;
  });
}
async function mutate(path,method,body,message,after){
  if(submitting)return;
  submitting=true;epoch++;
  try{
    const next=await request(path,method,body);
    epoch++;after?.(next);
    if(modal.open)modal.close();
    apply(next);
    if (message==='Starting encoder…' && page==='dashboard') $('#toast').hidden=true;
    else toast(message);
  }finally{submitting=false;}
}

function options(id){
  const v=clip(id);
  if(!v)return;
  if(v.sample && !state.me.admin) return dialog('Sample video',`<p class="dialog-copy">${esc(v.name)} · ${duration(v.duration)}</p>${button('choose','Use this video','play','primary wide',id)}`);
  dialog('Video details',`<div class="options">${v.status==='ready'?`<img class="option-pic" alt="" src="/media/${v.id}.jpg">
    <b>${esc(v.name)}</b><small>${v.width} × ${v.height} · ${duration(v.duration)} · ${fmtSize(v.size)}</small>
    ${button('choose','Use this video','radio','primary wide',id)}${button('rename','Rename video','edit','secondary wide',id)}`:`<p>${esc(v.note||v.status)}</p>`}
    ${button('remove',v.status==='ready'?'Remove video':'Cancel or remove','trash','secondary wide red',id)}</div>`);
}
function rename(id){
  dialog('Rename video',`<form id="rename"><label for="newname">Video name</label>
    <input id="newname" value="${esc(clip(id)?.name)}" required maxlength="100">
    <div class="dialog-actions">${button('close','Cancel')}<button class="primary" type="submit">Save name</button></div></form>`);
  $('#newname').select();
  $('#rename').onsubmit=e=>{e.preventDefault();mutate('/api/videos/'+id,'PATCH',{name:$('#newname').value},'Name saved').catch(showError);};
}
function uploader(){
  if(uploading||batch?.sending||importing)throw Error('Wait for this upload to finish.');
  dialog('Upload videos',`<form id="uploader">
    <label id="drop" for="file"><span class="softicon">${i('upload')}</span><b id="filename">Choose videos or drop them here</b><small>MP4, MOV, M4V, WebM, MKV · ${fmtSize(state.storage.max)} available for a new file</small>
      <input type="file" multiple id="file" accept=".mp4,.m4v,.mov,.webm,.mkv,video/mp4,video/webm,video/quicktime"></label>
    <div id="picked-files" class="picked-files"></div>
    <div class="import-actions">${button('import','Import my video link','external','secondary wide')}<a class="text-action" href="https://support.google.com/youtube/answer/56100" target="_blank" rel="noopener noreferrer">Download your own video from YouTube Studio ↗</a></div>
    <label for="quality">Stream quality</label>
    <select id="quality"><option value="-1" selected>Auto · Original or 720p</option><option value="0">Original MP4 · H.264 + AAC</option><option value="720">720p HD · 30 fps</option><option value="1080">1080p Full HD · 30 fps</option></select>
    <p class="dialog-copy">Auto keeps compatible H.264 / AAC MP4 files at full quality. Other files convert to 720p. Keep this page open until the upload is saved, then wait for Ready. To resume an interrupted upload, select the same file and quality.</p>
    <div class="dialog-actions">${button('close','Cancel')}<button type="submit" class="primary">${i('upload')} Upload</button></div>
  </form>`);
  const drop=$('#drop');
  let files=[];
  const select=list=>{
    if(!list?.length)return;
    $('#dialog-error').textContent='';
    files=Array.from(list);
    const size=files.reduce((n,f)=>n+f.size,0);
    $('#filename').textContent=(files.length===1?files[0].name:files.length+' videos')+' · '+fmtSize(size);
    $('#picked-files').innerHTML=files.length>1?`<div class="between"><b>Automatic playlist</b><button class="text-action" type="button" id="alphabet">Sort by name</button></div>
      <ol>${files.map(f=>'<li>'+esc(f.name)+'</li>').join('')}</ol><small>You can change the order before streaming.</small>`:'';
    if($('#alphabet'))$('#alphabet').onclick=()=>select(files.sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true})));
  };
  $('#file').onchange=e=>select(e.target.files);
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('over');};
  drop.ondragleave=()=>drop.classList.remove('over');
  drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');select(e.dataTransfer.files);};
  $('#uploader').onsubmit=e=>{
    e.preventDefault();
    if(!files.length)return showError(Error('Choose at least one video.'));
    if(files.length>250)return showError(Error('Select up to 250 videos per batch.'));
    if(state.storage.limit && files.some(f=>f.size>state.storage.limit))return showError(Error('A file is above the server limit.'));
    const height=Number($('#quality').value);
    modal.close();
    uploadBatch(files,height).catch(showError);
  };
}
async function fingerprint(file){
  // Sample the beginning, middle and end without reading the whole video into memory.
  const length=256*1024;
  const parts=[0,Math.max(0,Math.floor(file.size/2)-length/2),Math.max(0,file.size-length)].map(pos=>file.slice(pos,pos+length));
  const data=await new Blob([file.name+'|'+file.size+'|',...parts]).arrayBuffer();
  const hash=await crypto.subtle.digest('SHA-256',data);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}
async function upload(file,height){
  if(uploading)return;
  const job=uploading={id:'',cancelled:false};
  try{
    const sign=await fingerprint(file);
    const {id,offset:resume}=await request('/api/uploads','POST',{name:file.name,size:file.size,height,fingerprint:sign});job.id=id;
    if(resume)toast('Resuming at '+fmtSize(resume));
    await refresh();
    let n=resume,retries=0;
    while(n<file.size && !job.cancelled && state){
      const part=file.slice(n,n+4*1024**2);
      try{
        const result=await request('/api/uploads/'+id,'PUT',part,{'X-Offset':String(n)});
        n=result.offset;retries=0;
        if(state && clip(id)){clip(id).received=n;render();}
      }catch(error){
        if(job.cancelled || !state)return;
        if((error.status && error.status<500 && error.status!==409)||retries>=5)throw error;
        await new Promise(r=>setTimeout(r,1000*2**retries++));
      }
    }
    if(!job.cancelled && state && n===file.size) {
      // Confirm the final chunk reached the server and the durable record is visible.
      const saved=await request('/api/state');
      if(!saved.videos.some(v=>v.id===id && v.received>=file.size && v.status!=='uploading'))
        throw Error('Upload not confirmed. Select the same file and quality to resume.');
      apply(saved);
      return id;
    }
  }finally{uploading=null;await refresh();}
}
window.addEventListener('beforeunload',e=>{if(uploading||batch?.sending||importing){e.preventDefault();e.returnValue='';}});
document.addEventListener('click',async e=>{
  const eye=e.target.closest('[data-eye]');
  if(eye){
    const field=$('#'+eye.dataset.eye),show=field.type==='password';
    field.type=show?'text':'password';eye.innerHTML=i(show?'hide':'eye');
    eye.setAttribute('aria-label',show?'Hide value':'Show value');return;
  }
  const el=e.target.closest('[data-act]');
  if(!el)return;
  const {act,id}=el.dataset;
  try{
    switch(act){
      case 'confirm':
        if(!confirmAction || submitting)return;
        el.disabled=true;
        try{await confirmAction();}finally{el.disabled=false;}
        break;
      case 'close':modal.close();break;
      case 'menu':
        dialog('Studio menu',`<div class="mobile-links">${state.me.admin?'<a href="/admin" class="secondary wide">Admin panel</a>':''}${yt}${button('guide','Setup guide','help','secondary wide')}${button('logout','Sign out','logout','secondary wide')}<small>${fmtSize(state.storage.free)} free on the server</small></div>`);break;
      case 'logout':
        confirm('Sign out?',(uploading||batch?.sending)?'Signing out will interrupt your upload.':'Your streams will keep running on the server.',async()=>{
          await request('/api/logout','POST');signedOut();
        },'Sign out');break;
      case 'guide':case 'keyhelp':dialog(act==='guide'?'Setup guide':'Find your stream key',guide(act==='keyhelp'));break;
      case 'refresh':await refresh();break;
      case 'reset':openSlot();break;
      case 'upload':uploader();break;
      case 'import':importVideo();break;
      case 'metadata':metadata();break;
      case 'choose':choose(id);break;
      case 'options':options(id);break;
      case 'rename':rename(id);break;
      case 'remove':
        confirm('Remove video?',`Remove <b>${esc(clip(id)?.name)}</b> from this studio? This cannot be undone.`,async()=>{
          if(uploading?.id===id)uploading.cancelled=true;
          await mutate('/api/videos/'+id,'DELETE',null,'Video removed');
        },'Remove',true);break;
      case 'change':if(selection.length>1)builder();else picker();break;
      case 'playlist':builder();break;
      case 'track':if(busy(slot(slotId))){orderDetails();break;}previewTrack(Number(id),true);break;
      case 'viewlist':orderDetails();break;
      case 'watchlink':watchLink(id);break;
      case 'cancelbatch':if(batch){batch.cancelled=true;if(uploading)uploading.cancelled=true;render();}break;
      case 'dismissbatch':batch=null;render();break;
      case 'batch-play':applyBatch();break;
      case 'play':await togglePlayback();break;
      case 'sound':{
        const v=$('#screen');v.muted=!v.muted;el.innerHTML=i(v.muted?'mute':'sound');break;
      }
      case 'expand':{
        if(document.fullscreenElement)await document.exitFullscreen();
        else if($('#player').requestFullscreen)await $('#player').requestFullscreen();
        else $('#screen').webkitEnterFullscreen();
        break;
      }
      case 'save':case 'schedule':prepare(act);break;
      case 'edit':openSlot(id,true);break;
      case 'inspect':openSlot(id);break;
      case 'start':{
        const s=slot(id),v=s.playlist;
        confirm('Start stream?',`Send <b>${esc(s.name)}</b> to YouTube ${s.loop?'on a loop until stopped':'once'}? Check your channel visibility. Estimated outbound data is ${s.loop?fmtSize(v.size*3600/v.duration)+' per hour':fmtSize(v.size)}. Hosting charges may apply.`,
          ()=>mutate('/api/slots/'+id+'/start','POST',null,'Starting encoder…',()=>{slotId=id;selectOrder(idsOf(s));editing=false;formKey=null;}),'Start stream');
        break;
      }
      case 'stop':{
        const planned=slot(id)?.status==='scheduled';
        confirm(planned?'Cancel schedule?':'Stop stream?',planned?'This slot will stay saved without an automatic start.':'This stops the video feed. YouTube may still show LIVE until Auto-stop ends the event, or you click End stream in YouTube Studio.',
          ()=>mutate('/api/slots/'+id+'/stop','POST',null,planned?'Schedule cancelled':'Stopping encoder… Confirm End stream on YouTube.',()=>{if(slotId===id)formKey=null;}),
          planned?'Cancel schedule':'Stop stream',true);
        break;
      }
      case 'deleteslot':
        confirm('Delete live slot?','The saved stream key and settings for this slot will be removed. Your video stays in the library.',
          ()=>mutate('/api/slots/'+id,'DELETE',null,'Slot deleted'),'Delete slot',true);break;
    }
  }catch(error){showError(error);}
});
modal.addEventListener('close',()=>{if(!modal.open){confirmAction=null;modal.replaceChildren();}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden && state)refresh();});
setInterval(timers,1000);
setInterval(()=>{if(!document.hidden)void refreshMonitor();},4000);
setInterval(()=>{if(!document.hidden && !submitting)refresh();},3000);
refresh(true);


function previewTrack(n,play=false){
  if(!selection[n])return;
  selectOrder(selection,n);
  render();
  if(play && $('#screen')){
    const screen=$('#screen');
    screen.currentTime=0;
    screen.play().catch(()=>toast('Press play to preview this video.'));
  }
}
function useList(ids,name){
  if(!ids.length||ids.some(id=>clip(id)?.status!=='ready'))throw Error('Choose videos that are ready.');
  if(modal.open)modal.close();
  const current=slot(slotId);
  if(current && ((active(current)&&!editing)||page!=='dashboard')){
    slotId='';editing=false;formKey=null;
  }
  const input=$('#slotname');
  const replaceName=name || !input?.value || input.value===clip(selection[0])?.name;
  selectOrder(ids);
  const label=name||(ids.length>1?'Playlist · '+clip(ids[0]).name:clip(ids[0]).name);
  if(location.hash!=='#dashboard')location.hash='dashboard';
  navigate();
  if(replaceName && $('#slotname'))$('#slotname').value=label.slice(0,100);
  toast(ids.length>1?'Playlist ready · '+ids.length+' videos':'Video selected');
}
function builder(){
  const current=selection.length===1 && clip(picked)?.sample && !slotId?[]:selection;
  editList({
    lists:state.lists,videos:state.videos,ids:current,dialog,apply:useList,fail:showError,
    async commit(id,body){
      const next=await request('/api/lists'+(id?'/'+id:''),body?(id?'PATCH':'POST'):'DELETE',body);
      epoch++;apply(next);
      return next;
    }
  });
}
function orderDetails(){
  const s=slot(slotId);
  if(!s)return;
  dialog('Play order',`<p class="dialog-copy">${s.playlist.items.length} videos · ${duration(s.playlist.duration,true)} per round</p>
    <div class="mix-scroll">${s.playlist.items.map((v,j)=>`<div class="mix-item ${s.playlist.index===j?'playing-item':''}"><span class="seq">${j+1}</span>
    <span class="clipcopy"><b>${esc(v.name)}</b><small>${duration(v.duration)}</small></span>${j===s.playlist.index?i('play'):''}</div>`).join('')}</div>`);
}
function watchLink(id){
  const s=slot(id);
  dialog('YouTube statistics',`<form id="watch-form">
    <label for="watch-edit">Video or live event link</label>
    <input id="watch-edit" placeholder="https://www.youtube.com/watch?v=…" value="${s.yt?'https://youtu.be/'+esc(s.yt):''}">
    <p class="dialog-copy">Use a public watch link. Leave empty to disconnect. Your broadcast continues while statistics are updated.</p>
    ${state.youtubeEnabled?'':'<p class="dialog-copy">The administrator can enable public statistics in the admin panel.</p>'}
    <div class="dialog-actions">${button('close','Cancel')}<button class="primary" type="submit">Save link</button></div>
  </form>`);
  $('#watch-form').onsubmit=e=>{
    e.preventDefault();
    mutate('/api/slots/'+id+'/youtube','PATCH',{youtube:$('#watch-edit').value.trim()},'YouTube link updated',()=>formKey=null).catch(showError);
  };
}
async function uploadBatch(files,height){
  const group=batch={size:files.length,sending:true,ids:[],errors:[],cancelled:false,idx:0,name:''};
  for(const [index,file] of files.entries()){
    if(!state||group.cancelled||batch!==group)break;
    group.idx=index+1;group.name=file.name;render();
    try{
      const id=await upload(file,height);
      if(id)group.ids.push(id);
    }catch(error){
      if(!group.cancelled)group.errors.push(file.name+' · '+error.message);
    }
  }
  if(batch!==group || !state)return;
  group.sending=false;
  if(!group.cancelled && !group.errors.length && files.length===1){
    batch=null;
    toast('Upload saved on server. Wait for Ready before streaming.');
    location.hash='videos';
  }
  render();
  await refresh();
}
function applyBatch(){
  const ids=batch.ids.filter(id=>clip(id)?.status==='ready');
  if(!ids.length)return;
  batch=null;
  useList(ids,'');
}
function paintBatch(){
  const g=batch;
  if(!g){set('#batch','');return;}
  const loaded=g.ids.map(clip),ok=loaded.filter(v=>v?.status==='ready');
  const bad=g.errors.concat(loaded.filter(v=>v?.status==='failed').map(v=>v.name+' · '+v.note));
  const done=!g.sending&&loaded.every(v=>!v||['ready','failed'].includes(v.status));
  const complete=done&&!g.cancelled&&ok.length===g.size;
  if(complete && !slotId && !modal.open && page==='dashboard' && selection.length<=1 && !$('#key')?.value && !g.handled){
    g.handled=true;
    queueMicrotask(()=>{if(batch===g&&state&&!modal.open)applyBatch();});
  }
  const title=g.sending?'Uploading '+g.idx+' of '+g.size:g.cancelled?'Upload queue paused':done?(complete?'Playlist ready':'Batch finished'):'Preparing your playlist';
  const msg=g.sending?g.name:ok.length+' of '+g.size+' ready'+(g.cancelled?' · Choose the unfinished files again to resume.':'');
  set('#batch',`<div class="batch-bar card"><div><b>${esc(title)}</b><small>${esc(msg)}</small>
  ${bad.length?`<details><summary>${bad.length} file(s) need attention</summary>${bad.map(e=>`<p>${esc(e)}</p>`).join('')}</details>`:''}</div>
  ${g.sending?button('cancelbatch','Pause','pause','subtle'):`${done&&ok.length?button('batch-play',complete?'Use playlist':'Use ready videos','list','primary'):''}${small('dismissbatch','Dismiss','close')}`}</div>`);
}


function importVideo(){
  if(importing||uploading||batch?.sending)throw Error('Wait for the current upload.');
  dialog('Import your own video',`<form id="import-form">
    <label for="import-url">Direct HTTPS file link</label><input id="import-url" type="url" required placeholder="https://your-host.example/my-video.mp4">
    <label for="import-name">Video name</label><input id="import-name" maxlength="90" required placeholder="My video">
    <p class="dialog-copy">Use a direct downloadable video you own or have permission to broadcast (MP4, MOV or WebM, up to 100 MiB for link import). The host must allow browser downloads (CORS). Larger files: download and upload normally. YouTube watch links are not file links.</p>
    <p><a href="https://studio.youtube.com/" target="_blank" rel="noopener noreferrer">YouTube Studio → Content → Download your own video ↗</a></p>
    <label class="looprow"><span>I own or have permission to use this video and its audio.</span><input id="rights" type="checkbox" required></label>
    <div id="import-progress" role="status"></div>
    <div class="dialog-actions">${button('close','Cancel')}<button type="submit" class="primary">Import video</button></div></form>`);
  $('#import-form').onsubmit=async e=>{
    e.preventDefault();if(importing)return;
    const form=e.currentTarget,submit=form.querySelector('button[type=submit]'),epochAt=epoch;
    const limit=Math.min(100*1024**2,state.storage.max);
    let url,ext;
    try{
      url=new URL($('#import-url').value.trim());
      ext=url.pathname.match(/\.(mp4|mov|m4v|webm|mkv)$/i)?.[1].toLowerCase();
      if(url.protocol!=='https:'||url.username||url.password||!ext||!url.hostname.includes('.')||/^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|0\.)/i.test(url.hostname)||/^(?:www\.|m\.)?(youtube\.com|youtu\.be)$/i.test(url.hostname))
        throw Error('Enter a public HTTPS direct video file link, not a YouTube watch link.');
      if(!$('#rights').checked)throw Error('Confirm you have permission to use this video.');
      if(limit<=0)throw Error('No storage available.');
      const name=$('#import-name').value.trim();
      importing=true;submit.disabled=true;
      const message=$('#import-progress');
      message.textContent='Reading the authorized video…';
      const response=await fetch(url.href,{mode:'cors',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(120000)});
      if(!response.ok||!response.body)throw Error('The host did not provide a downloadable file. Use the normal upload.');
      const size=Number(response.headers.get('content-length'));
      if(size>limit)throw Error('This file exceeds the link-import limit. Download and upload it normally.');
      const reader=response.body.getReader(),parts=[];let total=0;
      try{
        while(true){
          const {done,value}=await reader.read();if(done)break;
          if(!state||epochAt!==epoch||!form.isConnected||!modal.open){await reader.cancel();return;}
          total+=value.byteLength;if(total>limit){await reader.cancel();throw Error('Link import limited to '+fmtSize(limit)+'. Upload from your device instead.');}
          parts.push(value);message.textContent='Downloaded '+fmtSize(total);
        }
      }finally{reader.releaseLock();}
      if(!total)throw Error('Empty video file.');
      const file=new File(parts,name+'.'+ext,{type:'video/'+(ext==='webm'?'webm':'mp4')});
      if(!state||epochAt!==epoch)return;
      modal.close();await uploadBatch([file],-1);
    }catch(error){if(form.isConnected&&modal.open)showError(Error(error instanceof TypeError?'Host blocked direct browser download (CORS). Use the normal upload.':error.message));else if(state)showError(error);}
    finally{importing=false;submit.disabled=false;}
  };
}
function metadata(){
  const source=($('#slotname')?.value||clip(picked)?.name||'My stream').trim();
  const categories={
    gaming:['Gaming replay · Live stream',['Gaming','Gameplay','GamingLive']],
    education:['Study session · Live stream',['Education','StudySession','Learning']],
    tech:['Tech showcase · Live stream',['Technology','Tech','TechLive']],
    entertainment:['Entertainment replay · Live stream',['Entertainment','LiveStream']],
    art:['Creative showcase · Live stream',['Art','Creative','LiveArt']],
    fitness:['Fitness session replay · Live stream',['Fitness','Workout','LiveStream']],
    music:['Authorized music showcase · Live stream',['Music','MusicLive']],
    other:['Live stream',['LiveStream','YouTubeLive']]
  };
  dialog('Stream title & hashtags',`<p class="dialog-copy">Choose the real category of your video. Titles and hashtags update automatically. For prerecorded clips, keep the replay label accurate.</p>
    <label for="stream-category">Video category</label><select id="stream-category"><option value="gaming">Gaming</option><option value="education">Education</option><option value="tech">Tech</option><option value="entertainment">Entertainment</option><option value="art">Art / Creative</option><option value="fitness">Fitness</option><option value="music">Owned / licensed music</option><option value="other" selected>Other</option></select>
    <label for="suggest-title">Title</label><input id="suggest-title" maxlength="100">
    <label for="suggest-tags">Hashtags</label><textarea id="suggest-tags" rows="3"></textarea>
    <button id="copy-meta" type="button" class="primary wide">Copy title and hashtags</button>
    <button id="apply-meta" type="button" class="secondary wide">Use title in OGGY slot</button>
    <p><a href="https://studio.youtube.com/" target="_blank" rel="noopener noreferrer">Open YouTube Studio ↗</a> · paste in stream title/description. Public link + API key alone cannot edit YouTube metadata.</p>`);
  const update=()=>{
    const [suffix,base]=categories[$('#stream-category').value];
    const words=(source.match(/[\p{L}\p{N}]+/gu)||[]).filter(w=>w.length>=3).map(w=>w.toLowerCase());
    $('#suggest-title').value=source.slice(0,Math.max(1,97-suffix.length))+' | '+suffix;
    $('#suggest-tags').value=[...new Set([...base.map(w=>w.toLowerCase()),...words.slice(0,4)])].map(w=>'#'+w.slice(0,24)).join(' ');
  };
  $('#stream-category').onchange=update;update();
  $('#copy-meta').onclick=async()=>{try{await navigator.clipboard.writeText($('#suggest-title').value+'\n\n'+$('#suggest-tags').value);toast('Copied');}catch{showError(Error('Copy the fields manually.'));}};
  $('#apply-meta').onclick=()=>{const field=$('#slotname');if(field){field.value=$('#suggest-title').value;modal.close();toast('Slot title updated');}};
}
