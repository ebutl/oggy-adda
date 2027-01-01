import {icon as i} from './icons.js';
export const $=selector=>document.querySelector(selector);
export const esc=value=>String(value??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const studioLink='https://studio.youtube.com/';
export const busy=s=>s && ['preparing','starting','streaming','reconnecting','stopping'].includes(s.status);
export const active=s=>busy(s) || s?.status==='scheduled';
export const fmtSize=value=>value>=1024**3?(value/1024**3).toFixed(2)+' GB':value>=1024**2?(value/1024**2).toFixed(1)+' MB': Math.ceil(value/1024)+' KB';
export function duration(value,long=false){
  const n=Math.max(0,Math.floor(value||0));
  return [long||n>=3600?Math.floor(n/3600):null, Math.floor(n/60)%60,n%60].filter(v=>v!==null).map(n=>String(n).padStart(2,'0')).join(':');
}
export const date=value=>new Date(value).toLocaleString('en-GB',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',hour12:true});
export const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
export function local(value) {
  const d=new Date(value);
  return new Date(value-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
}
export const button=(act,text,icon='',cls='secondary',id='')=>`<button type="button" class="${cls}" data-act="${act}" data-id="${id}">${icon?i(icon):''}${text}</button>`;
export const small=(act,label,icon,id='')=>`<button type="button" title="${label}" aria-label="${label}" class="icon-button" data-act="${act}" data-id="${id}">${i(icon)}</button>`;
export const yt=`<a class="yt" href="${studioLink}" target="_blank" rel="noopener noreferrer">${i('youtube')}YouTube Studio ${i('external')}</a>`;
export const meta=v=>[Math.min(v.width,v.height)+'p',duration(v.duration),fmtSize(v.size)].join(' <span class="dot">·</span> ');
export const empty=(ico,title,detail,action='')=>`<div class="empty"><div class="softicon">${i(ico)}</div><h3>${title}</h3><p>${detail}</p>${action}</div>`;
export const statusNames={preparing:'Preparing',starting:'Connecting',reconnecting:'Retrying',streaming:'Sending',stopping:'Stopping',scheduled:'Scheduled',ready:'Saved',ended:'Ended',error:'Error'};
export const badge=s=>`<span class="badge ${s.status}">${statusNames[s.status]}</span>`;
export function videoCards(videos,chosen,showSelected) {
  if (!videos.length) return empty('library','No videos here','Upload a video or try another search.',button('upload','Upload video','upload','primary'));
  return videos.map(v=>{
    const ready=v.status==='ready',selected=showSelected && v.id===chosen;
    const status={failed:'Failed',uploading:'Uploading · '+Math.min(100,Math.floor(v.received/v.size*100))+'%',queued:'Queued',processing:'Preparing · '+v.progress+'%'};
    return `<article class="card video-card ${selected?'selected':''}">
       <button class="video-tile" data-act="${ready?'choose':'options'}" data-id="${v.id}" aria-label="${ready?'Select':'Manage'} ${esc(v.name)}">
         <div class="thumbnail">
           ${ready?`<img src="/media/${v.id}.jpg" loading="lazy" alt=""><span class="mini-play">${i('play')}</span><span class="duration">${duration(v.duration)}</span>`:`<div class="placeholder">${i(v.status==='failed'?'alert':'film')}${status[v.status]}</div>`}
           ${selected?`<span class="tick">${i('check')}</span>`:''}
         </div>
         <div class="tile-text"><b>${esc(v.name)}</b><small>${v.sample?'Sample &nbsp;·&nbsp; ':ready?'Ready &nbsp;·&nbsp; ':''}${ready?Math.min(v.width,v.height)+'p &nbsp;·&nbsp; '+fmtSize(v.size):esc(v.note||status[v.status])}</small></div>
       </button>
       ${small('options','Video options','more',v.id)}
    </article>`;
  }).join('');
}
export function player(v){
  if(!v) return empty('film','Choose a video','Your preview will appear here.',button('upload','Upload video','upload','primary'));
  return `<div class="player" id="player">
    <video id="screen" poster="/media/${v.id}.jpg" src="/media/${v.id}.mp4" preload="none" playsinline loop aria-label="Source preview"></video>
    <span class="play-label">${i('film')} Preview</span>
    <button class="big-play" data-act="play" aria-label="Play preview">${i('play')}</button>
    <div class="player-tools">
      <button class="icon-button" data-act="play" id="little-play" aria-label="Play or pause">${i('play')}</button>
      <span id="elapsed">00:00</span>
      <input type="range" id="seek" value="0" min="0" step="0.01" max="${v.duration}" aria-label="Video progress">
      <span>${duration(v.duration)}</span>
      ${small('sound','Mute or unmute','sound')}${small('expand','Full screen','expand')}
    </div>
    </div>
    <div class="preview-meta"><div><div class="video-name"><h2 id="preview-name">${esc(v.name)}</h2>${v.sample?'<span>Sample</span>':''}</div>
    <small>${meta(v)}</small></div>${button('change','Change video','switch','subtle')}</div>`;
}
export function editor(s,v) {
  return `<form id="setup">
    <div class="panel-heading"><h2>Stream setup</h2><span class="yt-label">${i('youtube')}YouTube</span></div>
    <div class="formrow">
      <label for="slotname">Slot name</label>
      <input id="slotname" placeholder="Name your stream" required maxlength="100" value="${esc(s?.name||v?.name||'')}" autocomplete="off">
    </div>
    <div class="formrow">
      <div class="between"><label for="key">Stream key</label><button class="text-action" type="button" data-act="keyhelp">Get key ${i('external')}</button></div>
      <div class="field">${i('key')}<input type="password" autocomplete="off" spellcheck="false" autocorrect="off" autocapitalize="none" id="key" ${s?'':'required'} placeholder="${s?'Saved ••••  ·  Paste to replace':'Paste YouTube stream key'}">
      <button type="button" class="icon-button" data-eye="key" aria-label="Show key">${i('eye')}</button></div>
    </div>
    <details class="yt-link" ${s?.yt?'open':''}><summary>${i('pulse')} YouTube stats <span>Optional</span></summary>
      <label for="watch">YouTube watch link</label>
      <input id="watch" autocomplete="off" value="${s?.yt?'https://youtu.be/'+esc(s.yt):''}" placeholder="https://youtu.be/…">
      <small>Paste the public watch/live link of this broadcast, not the stream key. Shows views, likes and public chat when the admin has enabled the API.</small>
    </details>
    <label class="looprow">${i('loop')} <span id="loop-label">Repeat same video</span><input type="checkbox" role="switch" id="loop" ${!s||s.loop?'checked':''}></label>
    <div class="transfer"><span>Estimated transfer</span><b id="hourly"></b></div>
    <div class="sub-actions">${button('metadata','Title & hashtags','edit','text-action')}</div>
    <div class="editor-actions">
      <div class="action-row"><button class="primary" type="submit" ${v?'':'disabled'}>${i('radio')} Start stream</button>
      ${button('schedule','Schedule','calendar')}</div>
      <div class="sub-actions">${button('save',s?'Save changes':'Save slot','bookmark','text-action')}${s?button('reset','Cancel edit','','text-action'):''}</div>
    </div>
  </form>`;
}
export function activeSettings(s) {
  const waiting=s.status==='scheduled',building=s.status==='preparing';
  return `<div class="live-view"><div class="panel-heading"><h2>Stream status</h2>${badge(s)}</div>
    <div class="live-main"><div class="softicon">${i(waiting?'calendar':'radio')}</div>
      <h3>${esc(s.name)}</h3>
      ${building?'<b>Preparing playlist</b>':waiting?`<b>${date(s.startAt)}</b>`:`<div class="timer" data-start="${s.started}">00:00:00</div>`}
      <p>${waiting?'Scheduled in '+esc(zone)+'.':esc(s.note)}${s.retryAt?' Retrying at '+date(s.retryAt)+'.':''}${s.endAt?' Ends '+date(s.endAt)+'.':''}</p>
      ${preparing(s)}${audience(s)}
      <div class="yt-actions">${yt} ${button('watchlink',s.yt?'Edit video link':'Add video link','pulse','text-action',s.id)}</div>
    </div>
    <div class="action-row">${button('stop',waiting?'Cancel schedule':'Stop stream',waiting?'close':'stop','danger',s.id)}${waiting?button('edit','Edit','edit','secondary',s.id):button('reset','New slot','plus')}</div>
  </div>`;
}
export function slotsMarkup(slots,videos){
  if (!slots.length) return empty('radio','No matching live slots','Create a slot to save a video, stream key and playback settings.',button('reset','New slot','plus','primary'));
  return slots.map(s=>{
    const v=videos.find(v=>v.id===(s.playlist.items[s.playlist.index]?.id||s.video)),planned=s.status==='scheduled';
    return `<article class="card slot">
      <button type="button" class="slot-thumb" data-act="inspect" data-id="${s.id}" aria-label="Open ${esc(s.name)}"><img alt="" src="/media/${v.id}.jpg"></button>
      <div class="slot-main">
        <div class="slot-title"><h3>${esc(s.name)}</h3>${badge(s)}</div>
        <small>${i('youtube')} ${s.playlist.items.length>1?(s.playlist.index+1)+'/'+s.playlist.items.length+' · ':''}${esc(v?.name)} · ${s.loop?'Loop':'Play once'}</small>
        <p>${planned?'Starts '+date(s.startAt):esc(s.note||'Ready to start')}${s.endAt?' · Ends '+date(s.endAt):''}</p>${preparing(s)}${audience(s)}
      </div>
      <div class="actions">
        ${active(s)?button('stop',planned?'Cancel schedule':'Stop stream',planned?'close':'stop','danger small-btn',s.id):button('start','Start','radio','primary small-btn',s.id)}
        ${!busy(s)?small('edit','Edit slot','edit',s.id):small('inspect','View stream','chevron',s.id)}
        ${!active(s)?small('deleteslot','Delete slot','trash',s.id):''}
      </div>
    </article>`
  }).join('');
}
export function eventsMarkup(events){
  if (!events.length) return empty('pulse','No activity yet','Video uploads and stream updates will appear here.');
  return `<div class="card feed">${events.map(e=>`<div class="event"><span class="softicon ${e.type}">${i(({video:'film',live:'radio',schedule:'calendar',retry:'clock',start:'play',stop:'stop',save:'bookmark',error:'alert'})[e.type])}</span>
    <div><b>${esc(e.name)}</b><p>${esc(e.message)}</p></div><time>${date(e.at)}</time></div>`).join('')}</div>`;
}
export function guide(keyOnly) {
  return `<div class="guide">
    <h3>${i('youtube')} Connect YouTube</h3>
    <ol><li>Open YouTube Studio and choose <b>Create → Go live</b>. Enable live streaming if prompted.</li>
    <li>Choose <b>Streaming software</b> and set up a stream. Set visibility to <b>Private</b> for a test.</li>
    <li>Copy the <b>Stream key</b> into OGGY ADDA. Keep it private. Each simultaneous stream needs its own key.</li></ol>
    ${yt}
    ${!keyOnly?`<h3>${i('library')} Prepare a video</h3>
      <p>Select multiple files for automatic play order or pick from the library. Use material you have permission to broadcast. Keep this page open until upload finishes. The server prepares the file for playback.</p>
      <h3>${i('radio')} Run the stream</h3>
      <p>Select one video or use <b>Build playlist</b> to arrange up to 250 items. Choose <b>Use playlist</b>, name the slot and choose whether to loop. Use <b>Start stream</b> for an immediate broadcast or <b>Schedule</b> to choose a start or end time.</p>
      <p><b>Sending</b> means the encoder is sending video. Verify your preview in YouTube Studio and click <b>Go live</b> if needed. For unattended streams, configure auto-start and auto-stop on YouTube.</p>
      <p>Use <b>Live slots</b> to stop a stream. Check that it has ended on YouTube. Closing this tab or signing out leaves the server running.</p>
      <h3>${i('drive')} Hosting</h3>
      <p>Use an always-on server and a persistent disk. Live video consumes outbound bandwidth, which your host may charge for. Use the end timer to limit runtime.</p>`:''}
  </div>`;
}


export function preparing(s){
  const mix=s.playlist?.mix;
  if(!mix || s.status==='error')return '';
  return `<div class="prep">${mix.rendering?'Converting · '+mix.percent+'%':'Waiting to prepare'} · ${mix.done}/${s.playlist.items.length} ready<br>${esc(mix.name)}</div>`;
}
export function audience(s){
  const a=s.audience;
  if(!s.yt || !a)return '';
  const msg=({disabled:'The administrator can enable the YouTube Data API.',pending:'Waiting for the next check.',
    unavailable:'Video unavailable. Check the link and visibility.',error:'Stats unavailable. Check API access and quota.'})[a.status];
  const nice=n=>n==null?'—':n.toLocaleString('en-US');
  return `<div class="audience">
    <a href="https://www.youtube.com/watch?v=${encodeURIComponent(s.yt)}" target="_blank" rel="noopener noreferrer">${i('youtube')} ${esc(a.title||'YouTube')} ${i('external')}</a>
    ${msg?`<small>${msg}</small>`:`<div class="audience-stats">${[['Watching',a.viewers],['Views',a.views],['Likes',a.likes],['Comments',a.comments]].map(([label,n])=>`<div><b>${nice(n)}</b><small>${label}</small></div>`).join('')}</div>
    <small>${esc(a.status)} · ${date(a.at)} · YouTube</small>`}</div>`;
}


export function monitorMarkup(result){
  if(!result)return '<div class="monitor-empty">Loading live monitor…</div>';
  const {slot:s,chat={},logs=[]}=result;
  const messages=chat.messages||[], current=s.playlist?.items[s.playlist.index];
  const labels={link:'Add this broadcast’s public YouTube watch link above.',disabled:'Admin must enable YouTube Data API v3 (Admin → Overview → YouTube statistics).',
    inactive:'Chat monitoring runs while the slot is active.',pending:'Waiting for YouTube. Public statistics may take a minute.',
    upcoming:'YouTube broadcast is not live yet.',video:'This link is not currently a live broadcast.',ended:'Live chat has ended.',
    unavailable:'No public live chat was returned. Check the link, visibility and chat settings.',restricted:'This chat requires channel authorization or API access.',
    error:'YouTube chat unavailable. Retrying after a delay.',quota:'Chat polling paused to protect API quota. Streaming is unaffected.',
    live:'Public chat · refreshes at YouTube’s permitted interval'};
  const time=t=>t?new Date(t).toLocaleTimeString([], {hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'}):'—';
  const kind=m=>m.amount?'PAID':m.gift?'GIFT':m.memberships?'MEMBERSHIP':m.type==='textMessageEvent'?'CHAT':'EVENT';
  const paid=m=>m.amount?esc(m.amount.display||m.amount.currency+' '+(Number(m.amount.micros)/1e6).toFixed(2)):m.gift?
    esc(m.gift.name||'Gift')+' · '+esc(String(m.gift.jewels??'—'))+' Jewels'+(m.gift.combo>1?' × '+m.gift.combo:''):
    m.memberships?m.memberships+' gifted memberships':'';
  const paidEvents=messages.filter(m=>m.amount||m.gift||m.memberships);
  const rows=messages.length?messages.slice().reverse().map(m=>`<div class="monitor-line ${kind(m)!=='CHAT'?'monitor-highlight':''}"><span>${time(m.at)} · ${kind(m)}</span><b>${esc(m.author)}${paid(m)?' · '+paid(m):''}</b><p>${esc(m.message)}</p></div>`).join(''):'<div class="monitor-empty">No public chat messages received yet.</div>';
  const stopped=['ended','error'].includes(s.status);
  const ytEnd=stopped?(s.audience?.status==='ended'
    ?'<div class="warning info">Encoder stopped · YouTube reports broadcast ended.</div>'
    :'<div class="warning">Encoder stopped. '+(s.audience?.status==='live'?'YouTube still reports LIVE.':'YouTube event end is not yet confirmed.')+' Open <a href="https://studio.youtube.com/" target="_blank" rel="noopener noreferrer">YouTube Studio → End stream ↗</a>. Enable Auto-stop in Stream settings next time.</div>'):'';
  return `<div class="monitor-wrap"><div class="panel-heading"><h2>Live Control Room</h2><span class="badge ${esc(s.status)}">${esc(statusNames[s.status]||s.status)}</span></div>
    ${ytEnd}
    <div class="monitor-stats"><div><small>Source</small><b>${esc(current?.name||'—')}</b></div><div><small>Playback</small><b>${s.loop?'Repeat · Until stopped':'Play once'}</b></div>
    <div><small>Encoder output</small><b>${duration(s.progress?.sent||0,true)}</b></div><div><small>Data sent</small><b>${fmtSize(s.progress?.bytes||0)}</b></div></div>
    ${audience(s)}
    <div class="monitor-columns"><section><h3>Stream logs <span>SERVER</span></h3><div class="monitor-scroll">${logs.length?logs.map(x=>`<div class="monitor-line"><span>${time(x.at)} · ${esc(x.type)}</span><b>${esc(x.message)}</b></div>`).join(''):'<div class="monitor-empty">No stream events recorded yet.</div>'}</div></section>
    <section><h3>Live chat <span>YOUTUBE</span></h3><small>${esc(labels[chat.status]||'Waiting for public data.')} ${chat.at?' · '+time(chat.at):''}</small><div class="monitor-scroll">${rows}</div></section></div>
    <div class="monitor-support"><h3>Paid support <span>RECENT EVENTS</span></h3>${paidEvents.length?paidEvents.slice(-10).reverse().map(m=>`<div class="monitor-line monitor-highlight"><span>${time(m.at)}</span><b>${esc(m.author)} · ${paid(m)}</b></div>`).join(''):'<small>No paid support seen in the recent chat window.</small>'}
    <p><b>Estimated earnings:</b> Not available from a public link. Amounts shown are viewer payments or gift units, not creator payouts. <a href="https://studio.youtube.com/" target="_blank" rel="noopener noreferrer">YouTube Studio → Analytics → Revenue ↗</a> for authorized earnings.</p></div></div>`;
}
