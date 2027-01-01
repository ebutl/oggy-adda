import {icon as i} from './icons.js';
import {$,esc,fmtSize,duration,small,button} from './views.js';

const itemText=v=>`<span class="clipcopy"><b>${esc(v.name)}</b><small>${duration(v.duration)} · ${v.sample?'Sample':fmtSize(v.size)}</small></span>`;
const still=v=>`<img loading="lazy" src="/media/${v.id}.jpg" alt="">`;
export function total(items){
  return items.reduce((t,v)=>({size:t.size+v.size,duration:t.duration+v.duration}),{size:0,duration:0});
}
export function bar(items,index,s,edit){
  if(!items.length)return '';
  const multi=items.length>1,stats=total(items);
  const n=s?.status==='streaming'?s.playlist.index:index;
  const next=items[n+1]||((s?.loop??$('#loop')?.checked)?items[0]:null);
  return `<div class="queue-top">
    <span class="mix-icon">${i('list')}</span>
    <div><b>${multi?items.length+' videos · '+duration(stats.duration,true):'Playlist'}</b>
    <small>${multi?(s?.status==='streaming'?'Playing '+(n+1)+' of '+items.length+' · Round '+s.playlist.round+' · ':'')+(next?'Next · '+esc(next.name):'Last video'):'Play several videos in order'}</small></div>
    ${edit?button('playlist',multi?'Edit playlist':'Build playlist',multi?'edit':'plus','subtle'):multi?button('viewlist','View order','list','subtle'):''}
  </div>${multi?`<div class="tracklist">${items.map((v,j)=>`<button type="button" data-act="track" data-id="${j}" class="${j===n?'selected':''}" title="Preview ${esc(v.name)}"><span>${j+1}</span>${still(v)}<b>${esc(v.name)}</b><small>${duration(v.duration)}</small></button>`).join('')}</div>`:''}`;
}
export function editList({lists,videos,ids,dialog,commit,apply,fail}){
  const ready=videos.filter(v=>v.status==='ready');
  const clips=new Map(ready.map(v=>[v.id,v]));
  let order=ids.filter(id=>clips.has(id)),selected='',working=false;
  dialog('Playlist builder',`<div id="builder">
    <div class="saved-head"><select aria-label="Load saved playlist" id="saved-list"></select>${small('new-list','New playlist','plus')}${small('trash-list','Delete saved playlist','trash')}</div>
    <input autocomplete="off" maxlength="100" id="mix-name" placeholder="Playlist name" aria-label="Playlist name">
    <div class="mix-columns">
      <section><div class="mix-label"><b>Play order</b><span><button type="button" data-mix="shuffle">Shuffle</button><button type="button" data-mix="clear">Clear</button></span></div>
        <div id="mix-order" class="mix-scroll"></div></section>
      <section><div class="mix-label"><b>Video library</b><button type="button" data-mix="all">Add all shown</button></div>
        <input id="mix-search" type="search" placeholder="Find a video" aria-label="Find a video">
        <div id="mix-library" class="mix-scroll"></div></section>
    </div>
    <div class="mix-foot"><div><b id="mix-total"></b><small id="mix-feedback" aria-live="polite">Add videos in the order you want.</small></div>
    <div class="mix-actions"><button type="button" class="secondary" data-mix="save">${i('bookmark')} Save list</button><button type="button" class="primary" data-mix="use">Use playlist ${i('arrow')}</button></div></div>
  </div>`);
  const builder=$('#builder'),name=$('#mix-name'),saved=$('#saved-list'),query=$('#mix-search'),feed=$('#mix-feedback');
  const setOptions=()=>{
    saved.innerHTML='<option value="">Choose a saved playlist</option>'+lists.map(l=>`<option value="${l.id}">${esc(l.name)} · ${l.items.length}</option>`).join('');
    saved.value=selected;
    $('[data-act="trash-list"]').disabled=!selected;
  };
  function draw(){
    const items=order.map(id=>clips.get(id));
    const {duration:seconds,size}=total(items);
    $('#mix-total').textContent=items.length+' video'+(items.length===1?'':'s')+' · '+duration(seconds,true)+' · '+fmtSize(size);
    $('#mix-order').innerHTML=items.map((v,j)=>`<div class="mix-item"><span class="seq">${j+1}</span>
      ${itemText(v)}<div class="order-controls">
      <button data-mix="up" aria-label="Move up" data-n="${j}" ${j===0?'disabled':''}>${i('up')}</button>
      <button data-mix="down" aria-label="Move down" data-n="${j}" ${j===items.length-1?'disabled':''}>${i('down')}</button>
      <button data-mix="remove" aria-label="Remove from order" data-n="${j}">${i('close')}</button></div></div>`).join('')||'<p class="empty-mix">Pick a video from the library. You can add it more than once.</p>';
    for(const act of ['use','save','clear','shuffle'])builder.querySelector('[data-mix="'+act+'"]').disabled=!items.length;
  }
  const shown=()=>ready.filter(v=>v.name.toLowerCase().includes(query.value.trim().toLowerCase()));
  function library(){
    $('#mix-library').innerHTML=shown().map(v=>`<button type="button" class="mix-item" data-mix="add" data-id="${v.id}" aria-label="Add ${esc(v.name)}">${still(v)}${itemText(v)}${i('plus')}</button>`).join('')||'<p class="empty-mix">No ready videos found.</p>';
  }
  function load(id){
    selected=id;
    const l=lists.find(l=>l.id===id);
    order=l?l.items.filter(v=>clips.has(v)):[];
    name.value=l?.name||'';
    feed.textContent=l?'Loaded · use this list or update its order.':'Add videos from the library.';
    setOptions();draw();
  }
  query.oninput=library;
  saved.onchange=()=>load(saved.value);
  builder.onclick=async e=>{
    const b=e.target.closest('button');
    if(!b)return;
    e.stopPropagation();if(working)return;
    const act=b.dataset.mix||b.dataset.act,n=Number(b.dataset.n);
    $('#dialog-error').textContent='';
    try{
      if(act==='new-list')return load('');
      if(act==='use')return apply([...order],name.value.trim());
      if(act==='save'||act==='trash-list'){
        if(act==='save'&&!name.value.trim()){name.focus();throw Error('Name the playlist to save it.');}
        if(act==='trash-list'&&!window.confirm('Remove this saved playlist? Existing slots and videos will stay intact.'))return;
        working=true;
        const result=await commit(selected,act==='save'?{name:name.value.trim(),items:[...order]}:null);
        if(!builder.isConnected)return;
        lists=result.lists;
        load(result.id||'');
        feed.textContent=act==='save'?'Saved. Use this list in any slot.':'Saved playlist removed.';
        return;
      }
      if(act==='shuffle')for(let k=order.length-1;k>0;k--){const j=Math.floor(Math.random()*(k+1));[order[k],order[j]]=[order[j],order[k]];}
      if(act==='clear')order=[];
      if(act==='up'||act==='down'){const k=n+(act==='up'?-1:1);[order[k],order[n]]=[order[n],order[k]];}
      if(act==='remove')order.splice(n,1);
      if(act==='add'||act==='all'){
        const added=act==='all'?shown().map(v=>v.id):[b.dataset.id];
        if(order.length+added.length>250)throw Error('You can use up to 250 items per playlist. Narrow the search or remove some items.');
        order.push(...added);
      }
      draw();
      const box=$('#mix-order');
      if(['add','all'].includes(act))box.scrollTop=box.scrollHeight;
      if(['up','down'].includes(act))box.children[n+(act==='up'?-1:1)]?.scrollIntoView({block:'nearest'});
      feed.textContent='Use this order now or save it for later.';
    }catch(e){fail(e);}
    finally{working=false;}
  };
  setOptions();draw();library();
}

