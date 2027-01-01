import {icon as i} from './icons.js';
import {audience,preparing,monitorMarkup,$,esc,fmtSize,duration,date,local,zone,button as btn,small,badge,busy,active,empty} from './views.js';

document.querySelectorAll('[data-icon]').forEach(el=>el.outerHTML=i(el.dataset.icon));
const titles={overview:'Overview',users:'Users & keys',streams:'Streams',media:'Videos',activity:'Activity'};
const modal=$('#modal');
let data=null, page='overview', filter='all', memberFilter='', query='', windowDays=7;
let epoch=0,loading=false,pending=false,timeout,dialogAction=null,monitorBusy=false;
const human=s=>s<60?Math.round(s)+'s':s<3600?Math.floor(s/60)+'m '+Math.floor(s%60)+'s':Math.floor(s/3600)+'h '+Math.floor(s/60%60)+'m';
const bytes=n=>n>1024**4?(n/1024**4).toFixed(2)+' TB':fmtSize(n);
const getMember=id=>data.members.find(m=>m.id===id);
const email=id=>id==='admin'?data.email:getMember(id)?.email||'Unknown member';
const showDate=d=>d?date(d):'Never';
const userVideos=id=>data.videos.filter(v=>v.owner===id);
const userSlots=id=>data.slots.filter(s=>s.owner===id);
const sum=(rows,field)=>rows.reduce((a,b)=>a+Number(b[field]||0),0);
const avatar=address=>`<div class="avatar">${esc(address.slice(0,2).toUpperCase())}</div>`;
const userState=m=>`<span class="badge ${m.state}">${esc(m.state==='enabled'?'Active':m.state[0].toUpperCase()+m.state.slice(1))}</span>`;
const openStudio='<a class="secondary wide" href="/">Open my studio</a>';

function notify(message){
  const box=$('#toast');box.hidden=false;box.textContent=message;
  clearTimeout(timeout);timeout=setTimeout(()=>box.hidden=true,3800);
}
function error(e){
  if(modal.open)$('#problem').textContent=e.message;
  else notify(e.message);
}
function dialog(text,html){
  dialogAction=null;
  modal.innerHTML=`<div class="modal-head"><h2 id="modal-title">${esc(text)}</h2>${small('close','Close','close')}</div>${html}<div class="form-error" id="problem" role="alert"></div>`;
  if(!modal.open)modal.showModal();
  modal.scrollTop=0;
}
function confirm(title,body,label,fn,red=false){
  dialog(title,`<p class="dialog-copy">${body}</p><div class="dialog-actions">${btn('close','Cancel')}${btn('yes',label,'',red?'danger':'primary')}</div>`);
  dialogAction=fn;
}
modal.addEventListener('close',()=>{if(!modal.open){dialogAction=null;modal.replaceChildren();}});
function loggedOut(device=false){
  epoch++;data=null;
  if(modal.open)modal.close();
  $('#panel').replaceChildren();delete $('#panel').dataset.previous;
  $('#admin-bar').replaceChildren();$('#admin-email').textContent='';$('#admin-email').title='';
  $('#admin-notices').replaceChildren();
  $('#admin').hidden=true;$('#boot').hidden=true;$('#login').hidden=false;
  $('#device-prompt').hidden=!device;$('#device-key').required=device;
  $('#entry').reset();$('#password').type='password';$('[data-eye]').innerHTML=i('eye');
  $('#loginerror').textContent='';
  document.title='Admin sign-in · OGGY ADDA';
}
async function api(path,body=null,method=body===null?'GET':'POST'){
  const res=await fetch('/api/'+path,{method,body:body===null?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000),
    headers:{'Content-Type':'application/json','X-Oggy':'studio'},cache:'no-store'});
  if((res.status===401||res.status===403) && path!=='admin/login'){loggedOut();setTimeout(()=>refresh(true),0);}
  const reply=await res.json();
  if(!res.ok)throw Error(reply.error||'The server could not complete this request.');
  return reply;
}
function accept(next,first=false){
  data=next;
  $('#admin-email').textContent=data.email;
  $('#admin-email').title=data.email;
  $('#connection').classList.remove('offline');$('#connection').textContent='Server online';
  $('#login').hidden=true;$('#boot').hidden=true;$('#admin').hidden=false;
  $('#admin-notices').innerHTML=(data.temporary?'<div class="warning">Test service. Restarts can erase all access keys and uploads.</div>':'')+
    (data.initialPin && !data.deviceProtection?'<div class="warning">The initial PIN is active. Set a strong ADMIN_PIN or add ADMIN_DEVICE_KEY in Render before sharing access.</div>':'');
  if(first)navigate();else draw();
}
async function refresh(first=false){
  if((!data&&!first)||loading||pending)return;
  const stamp=epoch;loading=true;
  try{
    const state=await api(first?'admin/session':'admin/report');
    if(epoch!==stamp)return;
    if(state.signIn)loggedOut(state.device);
    else accept(state,first);
  }catch(err){
    if(first){loggedOut();$('#loginerror').textContent='Unable to reach the studio. Refresh to retry.';}
    $('#connection').classList.add('offline');$('#connection').textContent='Reconnecting';
  }finally{loading=false;}
}
$('#entry').onsubmit=async e=>{
  e.preventDefault();
  const submit=$('#entry button[type=submit]');
  submit.disabled=true;$('#loginerror').textContent='';
  try{
    const result=await api('admin/login',{email:$('#email').value,key:$('#password').value,deviceKey:$('#device-key').value});
    $('#entry').reset();accept(result,true);
  }catch(err){$('#loginerror').textContent=err.message;}
  finally{submit.disabled=false;}
};

const metrics=(rows,label)=>`<div class="count-group">${rows.map(([title,value,icon,detail])=>`<div class="metric card">
  <div><span>${title}</span>${i(icon)}</div><strong>${value}</strong><small>${detail}</small>
  </div>`).join('')}</div>`;
function overview(){
  const {members,slots,videos,host,storage,daily}=data;
  const sending=slots.filter(s=>s.status==='streaming'),planned=slots.filter(s=>s.status==='scheduled');
  const problems=slots.filter(s=>['error','reconnecting'].includes(s.status));
  const days=Array.from({length:windowDays},(_,idx)=>{
    const dt=new Date(data.now-(windowDays-idx-1)*86400000);
    const day=dt.toISOString().slice(0,10);
    return {seconds:0,bytes:0,starts:0,retries:0,failures:0,day,...daily.find(d=>d.day===day),label:dt.toLocaleDateString('en-GB',{timeZone:'UTC',month:'short',day:'numeric'})};
  });
  const max=Math.max(60,...days.map(d=>d.seconds));
  const total=sum(days,'seconds');
  const rows=slots.filter(active).sort((a,b)=>Number(b.status==='streaming')-Number(a.status==='streaming'));
  const stat=(name,number,pct)=>`<div class="resource"><div class="between"><b>${name}</b><span>${number}</span></div><div class="track"><span style="width:${Math.min(100,Math.max(0,pct))}%"></span></div></div>`;
  return metrics([
    ['Sending now',sending.length,'radio',slots.filter(busy).length+' of '+data.maxStreams+' slots in use'],
    ['Active keys',members.filter(m=>m.state==='enabled').length,'key',members.filter(m=>m.online).length+' online · '+members.length+' users'],
    ['Scheduled',planned.length,'calendar',problems.length+' failed or retrying'],
    ['Videos ready',videos.filter(v=>v.status==='ready').length,'library',bytes(storage.used)+' of uploads']
  ])+`<div class="analytics">
    <article class="card trend">
      <div class="between"><h2>Stream time</h2><div class="seg">${[7,30].map(n=>btn('period',n+'D','',n===windowDays?'chosen':'',n)).join('')}</div></div>
      <div class="trend-stat"><strong>${human(total)}</strong><small>${sum(days,'starts')} connections · ${bytes(sum(days,'bytes'))} sent</small></div>
      <div class="bars ${windowDays===30?'month':''}">${days.map((d,idx)=>`<button data-act="day" data-id="${d.day}" title="${d.label} · ${human(d.seconds)}" aria-label="${d.label} details">
        <div><span style="height:${d.seconds?Math.max(4,100*d.seconds/max):0}%"></span></div>
        <small>${windowDays===7?d.label.split(' ')[0]:idx===0||idx===29||idx%7===0?d.label.slice(0,2):''}</small>
        </button>`).join('')}</div>
      <div class="between chart-caption"><small>${days[0].label} – ${days.at(-1).label} · UTC</small><small>${sum(days,'retries')} retries · ${sum(days,'failures')} errors</small></div>
    </article>
    <article class="card resources">
      <div class="between"><h2>Server health</h2>${i('pulse')}</div>
      ${stat('CPU · '+host.cores+' cores',host.usage===null?'Sampling…':host.usage+'%',host.usage||0)}
      ${stat('Memory',bytes(host.used)+' / '+bytes(host.ram),host.used*100/host.ram)}
      ${stat('Disk',bytes(storage.free)+' free',100*(1-storage.free/storage.total))}
      <small>${i('clock')} Server uptime · ${human(host.uptime)}</small>
    </article>
    </div>
    <div class="yt-summary card"><div><b>${i('youtube')} YouTube statistics</b><small>${data.youtubeEnabled?'Enabled · '+slots.filter(s=>s.yt).length+' video links':'Optional · Views, likes and live viewers'}</small></div>
      ${btn('youtube-config',data.youtubeEnabled?'Manage':'Set up','pulse','secondary')}</div>
    <div class="section-title"><h2>Active streams</h2><a href="#streams">All streams ${i('arrow')}</a></div>
    ${rows.length?streamList(rows.slice(0,6)):empty('radio','No streams running','Streams in progress and upcoming schedules will appear here.','<a class="primary" href="/">Open my studio</a>')}
    <p class="explain">Based on encoder output across all accounts. Transfer excludes network overhead. Confirm audience and visibility in YouTube Studio.</p>`;
}
const personLink=id=>`<button class="owner-label" data-act="profile" data-id="${id}">${esc(email(id))}</button>`;
function streamList(rows){
  if(!rows.length)return empty('radio','No matching streams','Try another filter or create a slot in your studio.');
  return `<div class="record-list card">${rows.map(s=>`<article class="record stream-record">
    <button class="click-clip" data-act="source" data-id="${s.playlist.items[s.playlist.index].id}" aria-label="Preview video"><img loading="lazy" alt="" src="/media/${s.playlist.items[s.playlist.index].id}.jpg"></button>
    <div class="record-title"><b>${esc(s.name)}</b>${personLink(s.owner)}
      <small>${s.playlist.items.length>1?(s.playlist.index+1)+'/'+s.playlist.items.length+' · ':''}${esc(s.playlist.items[s.playlist.index].name)} · ${s.loop?'Loop':'Once'}${s.audience?.viewers!=null?' · '+s.audience.viewers+' watching':''}</small></div>
    <div class="state-cell">${badge(s)}<small>${s.startAt?date(s.startAt):s.progress?duration(s.progress.sent,true)+' · '+bytes(s.progress.bytes):showDate(s.updated)}</small></div>
    <div class="record-actions">${active(s)?btn('halt',s.status==='scheduled'?'Cancel':'Stop','','secondary red small-btn',s.id):''}${small('slot','Stream details','chevron',s.id)}</div>
  </article>`).join('')}</div>`;
}
function membersList(rows){
  if(!rows.length)return empty('key','No matching users','Generate an access key for a member or adjust the filters.',btn('issue','Generate key','plus','primary'));
  return `<div class="card record-list">${rows.map(m=>`<article class="record user-record">
    ${avatar(m.email)}
    <div class="record-title"><b>${esc(m.email)}</b><small>${m.tail?'OA_••••'+esc(m.tail):'Key removed'} · ${m.expires?'Expires '+date(m.expires):'No expiry'}</small></div>
    <div class="state-cell">${userState(m)}<small>${m.online?'Online':m.lastSeen?'Last seen '+date(m.lastSeen):'Never signed in'}</small></div>
    <div class="assigned"><b>${userSlots(m.id).filter(busy).length} / ${m.cap}</b><small>Active slots</small></div>
    <div class="record-actions">${btn('profile','Manage','','secondary small-btn',m.id)}</div></article>`).join('')}</div>`;
}
function mediaList(rows){
  if(!rows.length)return empty('library','No matching uploads','Uploaded videos and files in preparation appear here.');
  return `<div class="card record-list">${rows.map(v=>`<article class="record media-record">
    ${v.status==='ready'?`<button class="click-clip" data-act="source" data-id="${v.id}" aria-label="Preview video"><img alt="" src="/media/${v.id}.jpg"></button>`:`<div class="softicon">${i('film')}</div>`}
    <div class="record-title"><b>${esc(v.name)}</b>${personLink(v.owner)}<small>${v.sample?'Built-in sample · ':''}${v.duration?duration(v.duration)+' · ':''}${bytes(v.size)}</small></div>
    <div class="state-cell"><b>${esc(v.status)} ${v.status==='uploading'?Math.floor(v.received/v.size*100)+'%':v.status==='processing'?v.progress+'%':''}</b><small>${esc(v.note||date(v.created))}</small></div>
    <div class="record-actions">${small('deletevideo','Remove video','trash',v.id)}</div></article>`).join('')}</div>`;
}
function feed(rows){
  if(!rows.length)return empty('pulse','No events','Activity from your studio will appear here.');
  return `<div class="card feed">${rows.map(e=>`<div class="event">
    <span class="softicon ${e.type}">${i(({video:'film',live:'radio',schedule:'calendar',retry:'clock',start:'play',stop:'stop',save:'bookmark',error:'alert'})[e.type]||'pulse')}</span>
    <div><b>${esc(e.name)}</b><p>${esc(e.message)}</p>${personLink(e.owner)}</div><time>${date(e.at)}</time></div>`).join('')}</div>`;
}
function draw(){
  if(!data)return;
  let output;
  if(page==='overview')output=overview();
  else {
    const source=({users:data.members,streams:data.slots,media:data.videos,activity:data.events})[page];
    const rows=source.filter(r=>{
      if(memberFilter && memberFilter!==r.owner)return false;
      if(filter!=='all' && (filter==='online'?!r.online:filter==='active'?!busy(r):![r.state,r.status,r.type].includes(filter)))return false;
      return !query || [r.email,r.name,r.source,r.owner&&email(r.owner),r.message,r.tail].join(' ').toLowerCase().includes(query);
    });
    output=({users:membersList,streams:streamList,media:mediaList,activity:feed})[page](rows);
    if(page==='media' && filter==='all'){
      const templates=data.lists.filter(l=>(!memberFilter||memberFilter===l.owner)&&(!query||[l.name,email(l.owner)].join(' ').toLowerCase().includes(query)));
      if(templates.length)output+=`<div class="section-title"><h2>Saved playlists</h2></div><div class="card record-list">${templates.map(l=>`<div class="record"><span class="softicon">${i('list')}</span><div class="record-title"><b>${esc(l.name)}</b>${personLink(l.owner)}<small>${l.count} videos</small></div>${small('delete-list','Delete saved playlist','trash',l.id)}</div>`).join('')}</div>`;
    }
    $('#matches').textContent=rows.length+' of '+source.length;
  }
  if($('#panel').dataset.previous!==output){
    const focus=document.activeElement;
    const wasFocused=$('#panel').contains(focus);
    const contents=document.createElement('template');
    contents.innerHTML=output;
    const images=new Map();
    for(const img of $('#panel').querySelectorAll('img')){
      const src=img.getAttribute('src');
      if(!images.has(src)) images.set(src,[]);
      images.get(src).push(img);
    }
    for(const img of contents.content.querySelectorAll('img')){
      const existing=images.get(img.getAttribute('src'))?.pop();
      if(existing)img.replaceWith(existing);
    }
    $('#panel').replaceChildren(contents.content);
    $('#panel').dataset.previous=output;
    if(wasFocused && focus.dataset.act)Array.from($('#panel').querySelectorAll('[data-act]')).find(b=>b.dataset.act===focus.dataset.act && b.dataset.id===focus.dataset.id)?.focus({preventScroll:true});
  }
}
function navigate(){
  if(!data)return;
  const [view,id]=location.hash.slice(1).split('/');
  page=Object.hasOwn(titles,view)?view:'overview';
  filter='all';query='';memberFilter=page!=='users' && (id==='admin'||getMember(id))?id:'';
  document.title=titles[page]+' · OGGY ADDA';
  $('#heading').textContent=titles[page];
  document.querySelectorAll('nav a').forEach(a=>{
    if(a.hash==='#'+page)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  });
  const choices=({users:['enabled','online','suspended','expired','revoked'],streams:['active','preparing','streaming','scheduled','reconnecting','error','ready','ended'],
    media:['uploading','queued','processing','ready','failed'],activity:['save','live','video','retry','stop','error','schedule']})[page];
  const label=v=>({enabled:'Active',streaming:'Sending',ready:page==='streams'?'Saved':'Ready'})[v]||v[0].toUpperCase()+v.slice(1);
  $('#admin-bar').innerHTML=choices?`<div class="toolbar">
    <div class="field search">${i('search')}<input type="search" id="admin-query" placeholder="Search ${page==='users'?'email or key ending':'name or email'}" aria-label="Search"></div>
    <select id="admin-filter" aria-label="Status filter"><option value="all">All ${page==='activity'?'events':page==='media'?'videos':page}</option>${choices.map(v=>`<option value="${v}">${label(v)}</option>`).join('')}</select>
    <small id="matches"></small></div>${memberFilter?`<a class="filter-owner" href="#${page}">${esc(email(id))} ${i('close')}</a>`:''}`:'';
  if(choices){
    $('#admin-query').oninput=e=>{query=e.target.value.toLowerCase().trim();draw();};
    $('#admin-filter').onchange=e=>{filter=e.target.value;draw();};
  }
  draw();window.scrollTo(0,0);
}
window.onhashchange=navigate;

const row=(label,value)=>`<div class="datum"><small>${label}</small><b>${value}</b></div>`;
function profile(id){
  if(id==='admin'){
    dialog('Studio owner',`<p class="dialog-copy">${esc(data.email)}</p><div class="stack">${openStudio}${btn('view-streams','My streams','radio','secondary',id)}${btn('view-media','My uploads','library','secondary',id)}</div>`);
    return;
  }
  const m=getMember(id);
  if(!m)throw Error('This member could not be found.');
  const live=userSlots(id).filter(busy).length;
  const storage=sum(userVideos(id).filter(v=>v.status==='ready'),'size');
  const off=['revoked','expired'].includes(m.state);
  dialog('Manage user',`<div class="member-hero">${avatar(m.email)}<div><b>${esc(m.email)}</b><small>${m.online?'Online':'Offline'} · ${m.logins} logins</small></div>${userState(m)}</div>
    <div class="data-grid">
      ${row('Last seen',showDate(m.lastSeen))}${row('Access expires',showDate(m.expires))}
      ${row('Active slots',live+' of '+m.cap)}${row('Videos',userVideos(id).length+' · '+bytes(storage)+(m.quota?' of '+bytes(m.quota):''))}
      ${row('Stream time',human(m.seconds))}${row('Data sent',bytes(m.bytes))}
    </div>
    <div class="stack manage-actions">
      ${btn('view-streams','Streams','radio','secondary',id)}${btn('view-media','Videos','library','secondary',id)}
      ${m.state!=='revoked'?btn('settings','Edit limits','edit','secondary',id):''}
      ${btn('rotate',off?'Issue new key':'Rotate key','key','secondary',id)}
      ${!off?btn(m.state==='enabled'?'suspend':'enable',m.state==='enabled'?'Suspend':'Enable access','lock','secondary',id):''}
      ${m.state!=='revoked'?btn('revoke','Revoke key','close','secondary red',id):''}
    </div>`);
}
function details(id){
  const s=data.slots.find(x=>x.id===id);
  if(!s)throw Error('Slot no longer exists.');
  dialog('Stream details',`<div class="member-hero"><div><b>${esc(s.name)}</b><small>${esc(email(s.owner))}</small></div>${badge(s)}</div>
    <p class="dialog-copy">${esc(s.note||'Ready to start')}</p>
    <div class="data-grid">${row('Video',esc(s.playlist.items[s.playlist.index].name))}${row('Playback',s.loop?'Loop':'Once')}
      ${row(s.startAt?'Scheduled':'Started',s.startAt||s.started?date(s.startAt||s.started):'—')}${row('Ends',s.endAt?date(s.endAt):'No timer')}
      ${row('Current connection',s.progress?duration(s.progress.sent,true):'—')}${row('Sent this connection',bytes(s.progress?.bytes||0))}
      ${row('Source',s.width+' × '+s.height)}${row('Retry count',s.attempts)}
    </div>
    ${preparing(s)}${audience(s)}
    <div class="admin-live-monitor" data-monitor-id="${s.id}">${monitorMarkup(null)}</div>
    ${s.playlist.items.length>1?`<p class="dialog-copy">${s.playlist.items.length} videos · ${duration(s.playlist.duration,true)} per round · Round ${s.playlist.round}</p>
      <div class="mix-scroll">${s.playlist.items.map((v,n)=>`<button type="button" class="mix-item ${n===s.playlist.index?'playing-item':''}" data-act="source" data-id="${v.id}"><span class="seq">${n+1}</span><span class="clipcopy"><b>${esc(v.name)}</b><small>${duration(v.duration)}</small></span>${i('play')}</button>`).join('')}</div>`:''}
    <div class="stack">${btn('source','Preview source','play','secondary',s.playlist.items[s.playlist.index].id)}
    ${active(s)?btn('halt',s.status==='scheduled'?'Cancel schedule':'Stop stream','stop','danger',s.id):btn('dropslot','Delete saved slot','trash','secondary red',s.id)}</div>`);
  void refreshMonitor();
}
function issue(action,id){
  const m=id?getMember(id):null;
  const isNew=action==='issue', rotate=action==='rotate';
  const expiry=m?.expires>data.now?local(m.expires):'';
  dialog(isNew?'Generate access key':rotate?'Replace access key':'Edit limits',`<form id="member-form">
    <label for="user-email">Member email</label><input id="user-email" type="email" autocomplete="off" value="${esc(m?.email||'')}" placeholder="member@example.com" required maxlength="254" ${m?'readonly':''}>
    <label for="cap">Simultaneous streams</label><input type="number" id="cap" min="1" max="${data.maxStreams}" step="1" required value="${Math.min(m?.cap||1,data.maxStreams)}">
    <label for="quota">Storage limit in GiB <span class="muted">(optional)</span></label>
    <input type="number" id="quota" min="0" step="0.01" max="8388607" placeholder="Shared disk space" value="${m?.quota?(m.quota/1024**3).toFixed(2):''}">
    <label for="expiry">Access expiry <span class="muted">(optional)</span></label><input type="datetime-local" id="expiry" value="${expiry}">
    <small>${esc(zone)} · Leave blank for ongoing access.</small>
    <p class="dialog-copy">${rotate?'The previous key and sessions will stop working. Access will be enabled with the new key. Running streams will continue.':isNew?'The key will only work with this email. Copy it on the next screen and share it privately.':'The stream limit applies to future starts. When access expires, streams and scheduled starts stop.'}</p>
    <div class="dialog-actions">${btn('close','Cancel')}<button class="primary" type="submit">${isNew?'Generate key':rotate?'Replace key':'Save limits'}</button></div>
  </form>`);
  $('#member-form').onsubmit=e=>{
    e.preventDefault();
    const expires=$('#expiry').value?new Date($('#expiry').value).getTime():null;
    const body={email:$('#user-email').value,cap:Number($('#cap').value),quota:Math.round(Number($('#quota').value)*1024**3),expires};
    update('users'+(isNew?'':'/'+id+'/'+action),body,'Limits updated').catch(error);
  };
}
async function update(path,body,message,method='POST'){
  if(pending)return;
  pending=true;epoch++;
  const submit=modal.querySelector('[type=submit],[data-act=yes]');
  if(submit)submit.disabled=true;
  try{
    const result=await api('admin/'+path,body,method);
    accept(result.report);
    if(result.key){
      dialog('Access key ready',`<div class="member-hero">${avatar(result.email)}<div><b>${esc(result.email)}</b><small>Access enabled</small></div></div>
        <p class="dialog-copy">Copy the key now. You cannot view it again after closing this window.</p>
        <div class="key-output"><code id="generated">${esc(result.key)}</code></div>
        <div class="stack">${btn('copy','Copy key','key','primary wide')}${btn('invite','Copy sign-in details','arrow','secondary wide')}${btn('close','Done','','text-action wide')}</div>`);
      $('#generated').dataset.member=result.email;
    }else{modal.close();notify(message);}
  }finally{pending=false;if(submit)submit.disabled=false;}
}
async function copy(invite){
  const area=$('#generated');
  const text=invite?'OGGY ADDA\n'+location.origin+'/\nEmail  '+area.dataset.member+'\nAccess key  '+area.innerText:area.innerText;
  try{
    await navigator.clipboard.writeText(text);
    $('#problem').textContent='';
    const button=modal.querySelector('[data-act='+(invite?'invite':'copy')+']');
    button.innerHTML=i('check')+' Copied';
  }catch{
    const range=document.createRange();range.selectNodeContents(area);
    const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
    $('#problem').textContent='Key selected. Use Copy on your device.';
  }
}
document.addEventListener('click',async e=>{
  const eye=e.target.closest('[data-eye]');
  if(eye){
    const el=$('#password');el.type=el.type==='password'?'text':'password';
    eye.innerHTML=i(el.type==='password'?'eye':'hide');return;
  }
  const el=e.target.closest('[data-act]');
  if(!el||pending)return;
  const {act,id}=el.dataset;
  try{
    switch(act){
      case 'exit':await api('logout',{});loggedOut();await refresh(true);break;
      case 'close':modal.close();break;
      case 'yes':if(dialogAction)await dialogAction();break;
      case 'menu':dialog('Administrator',`<p class="dialog-copy">${esc(data.email)}</p><div class="stack">${openStudio}${btn('exit','Sign out','logout','secondary wide')}</div>`);break;
      case 'period':windowDays=Number(id);draw();break;
      case 'day':{
        const d=data.daily.find(d=>d.day===id)||{};
        dialog(id+' · UTC',`<div class="data-grid">${row('Stream time',human(d.seconds||0))}${row('Media sent',bytes(d.bytes||0))}${row('Connections',d.starts||0)}${row('Retries',d.retries||0)}${row('Errors',d.failures||0)}</div>`);break;
      }
      case 'youtube-config':configureYoutube();break;
      case 'remove-youtube':confirm('Disconnect YouTube stats?','The API key will be removed. Streaming continues.','Disconnect',()=>update('youtube',{key:''},'YouTube statistics disconnected'),true);break;
      case 'delete-list':{
        const list=data.lists.find(l=>l.id===id);
        confirm('Delete playlist?',`Remove ${esc(list.name)} for ${esc(email(list.owner))}? Videos and existing stream slots stay intact.`,'Delete',()=>update('lists/'+id,null,'Playlist removed','DELETE'),true);break;
      }
      case 'issue':case 'rotate':case 'settings':issue(act,id);break;
      case 'copy':case 'invite':await copy(act==='invite');break;
      case 'profile':profile(id);break;
      case 'view-media':case 'view-streams':modal.close();location.hash=act.slice(5)+'/'+id;break;
      case 'slot':details(id);break;
      case 'dropslot':{
        const s=data.slots.find(s=>s.id===id);
        confirm('Delete saved slot?',`Remove ${esc(s.name)} and its saved stream key for ${esc(email(s.owner))}? The video stays in their library.`,'Delete slot',()=>update('slots/'+id,null,'Slot removed','DELETE'),true);break;
      }
      case 'halt':{
        const s=data.slots.find(s=>s.id===id);
        const verb=s.status==='scheduled'?'Cancel schedule':'Stop stream';
        confirm(verb+'?',`${esc(s.name)} · ${esc(email(s.owner))}<br>The slot and video will stay saved.`,verb,()=>update('slots/'+id+'/stop',{},'Stop requested'),true);break;
      }
      case 'deletevideo':{
        const v=data.videos.find(v=>v.id===id);
        confirm('Delete video?',`Remove ${esc(v.name)} for ${esc(email(v.owner))}? ${v.sample?'This hides the sample from all studios permanently.':'This permanently removes the upload.'} Videos linked to slots or saved playlists are protected.`,'Delete',()=>update('videos/'+id,null,'Upload removed','DELETE'),true);break;
      }
      case 'source':{
        dialog('Source preview',`<video src="/media/${id}.mp4" poster="/media/${id}.jpg" class="option-pic" controls playsinline preload="metadata"></video><p class="dialog-copy">This plays the source video locally.</p>`);break;
      }
      case 'enable':case 'suspend':case 'revoke':{
        const m=getMember(id);
        const label={enable:'Enable access',suspend:'Suspend user',revoke:'Revoke key'}[act];
        const effect={enable:'Their existing key will work again. Stopped streams must be restarted.',suspend:'Their sessions, streams and scheduled starts will stop. You can restore access later.',revoke:'Their key is permanently invalidated. Their sessions, streams and scheduled starts will stop.'}[act];
        confirm(label+'?',`<b>${esc(m.email)}</b><br>${effect}`,label,()=>update('users/'+id+'/'+act,{},'Access updated'),act!=='enable');break;
      }
    }
  }catch(e){error(e);}
});
setInterval(()=>{if(!document.hidden){refresh();void refreshMonitor();}},4000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden && data)refresh();});
refresh(true);


function configureYoutube(){
  dialog('YouTube statistics',`<p class="dialog-copy">1. Open Google Cloud Console and select or create a project. 2. Enable YouTube Data API v3. 3. Credentials → Create credentials → API key. Restrict the key to YouTube Data API v3. 4. Save it below. Do not share the key. Streaming works without it.</p>
    <p class="dialog-copy"><a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener noreferrer">Enable API ↗</a> · <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer">Google Cloud credentials ↗</a></p>
    ${data.youtubeManaged?'<p class="dialog-copy">Your key is managed in Render as YOUTUBE_API_KEY.</p>':`<form id="yt-config">
      <label for="yt-api-key">${data.youtubeEnabled?'Replace API key':'YouTube Data API key'}</label>
      <input id="yt-api-key" type="password" required minlength="25" autocomplete="off" placeholder="Google Cloud API key">
      <div class="dialog-actions">${data.youtubeEnabled?btn('remove-youtube','Disconnect','','secondary red'):btn('close','Cancel')}<button type="submit" class="primary">Save API key</button></div>
    </form>`}
    <p class="dialog-copy">5. Start your broadcast on your eligible channel. Copy its public watch/live URL (not the stream key) and add it to the matching slot in Stream setup. Public counts and chat appear in Live Control Room when available. Chat is read-only, recent, quota-limited and only polls while a monitor is open. Private/restricted chat and actual earnings require channel authorization; see YouTube Studio → Analytics → Revenue. The API key alone cannot read those figures.</p>`);
  if($('#yt-config'))$('#yt-config').onsubmit=e=>{
    e.preventDefault();
    update('youtube',{key:$('#yt-api-key').value.trim()},'API key saved. Add the watch link in your slot.').catch(error);
  };
}


async function refreshMonitor(){
  const el=modal.querySelector('[data-monitor-id]');
  if(!data||!modal.open||!el||monitorBusy||document.hidden)return;
  monitorBusy=true;const id=el.dataset.monitorId;
  try{
    const result=await api('slots/'+id+'/monitor');
    if(!modal.open||!el.isConnected)return;
    const scroll=[...el.querySelectorAll('.monitor-scroll')].map(e=>e.scrollTop);
    const markup=monitorMarkup(result);if(el.dataset.last!==markup){el.innerHTML=markup;el.dataset.last=markup;el.querySelectorAll('.monitor-scroll').forEach((e,i)=>e.scrollTop=scroll[i]||0);}
  }catch(e){if(el.isConnected)el.textContent='Monitor reconnecting.';}
  finally{monitorBusy=false;}
}
