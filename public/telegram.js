const $=id=>document.getElementById(id);
let current=null,working=false,pairUrl=null;
const set=(id,text)=>{$(id).textContent=text;};
function notice(text,bad=false){set('notice',text);$('notice').classList.toggle('bad',bad);}
async function api(method='GET',body){
  const r=await fetch('/api/telegram',{method,headers:{'X-Oggy':'studio','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:AbortSignal.timeout(30000)});
  if(r.status===401){$('dashboard').hidden=true;$('guest').hidden=false;set('role','Sign-in required');return null;}
  const data=await r.json();
  if(!r.ok)throw Error(data.error||'Could not connect.');
  return data;
}
function render(data){
  if(!data)return;
  current=data;
  $('guest').hidden=true;$('dashboard').hidden=false;
  const admin=data.role==='Administrator',b=data.bot;
  set('role',data.role+' · Secure Telegram control');
  $('return').href=admin?'/admin':'/';
  $('admin-preview').hidden=$('bot-preview').hidden=!admin;
  $('bot-list').hidden=!admin;
  const badge=$('status');badge.className='tg-status'+(b.paired?' good':b.connected?' waiting':'');
  set('status',b.paired?'Paired':b.connected?'Awaiting pairing':'Not connected');
  set('status-detail',b.connected?'@'+b.username+' · ID '+b.telegramId+(b.error?' · '+b.error:''):'Your bot token is encrypted and never returned to the browser or Telegram chat.');
  $('warning').hidden=!data.temporary;
  if(data.temporary)set('warning','Temporary Render instance: restart or sleep can erase bot setup and interrupt polling. Attach persistent storage on a paid plan for long-running control.');
  $('connected').hidden=!b.connected;
  $('open-bot').hidden=!b.paired;
  if(b.paired){$('open-bot').href='https://t.me/'+b.username;pairUrl=null;$('pair').hidden=true;}
  else if(pairUrl){$('pair').hidden=false;$('pair-link').href=pairUrl;}
  else $('pair').hidden=true;
  if(b.connected&&!$('tgid').value)$('tgid').value=b.telegramId;
  const list=$('bots');list.replaceChildren();
  for(const item of data.bots||[]){
    const row=document.createElement('div');row.className='bot-row';
    const info=document.createElement('div'),name=document.createElement('strong'),sub=document.createElement('small'),badge=document.createElement('span');
    name.textContent='@'+item.username;sub.textContent=item.email+' · '+(item.error||'Dedicated bot');badge.className='tg-status'+(item.paired&&item.active?' good':' waiting');badge.textContent=!item.active?'Inactive':item.paired?'Paired':'Pending';
    info.append(name,sub);row.append(info,badge);list.append(row);
  }
  if(admin&&!data.bots?.length){const p=document.createElement('p');p.textContent='No connected bots yet.';list.append(p);}
}
async function refresh(){if(working)return;try{render(await api());}catch(e){notice(e.message,true);}}
$('connect').addEventListener('submit',async e=>{
  e.preventDefault();if(working)return;working=true;$('connect-button').disabled=true;notice('Verifying dedicated bot…');
  try{
    const result=await api('POST',{token:$('token').value,telegramId:$('tgid').value});
    if(result){pairUrl=result.pairLink;render(result);notice('Bot verified. Use the private pairing link.');}
  }catch(err){notice(err.message,true);}
  finally{$('token').value='';working=false;$('connect-button').disabled=false;}
});
$('disconnect').addEventListener('click',async()=>{
  if(working||!confirm('Disconnect this bot? Its token and pairing will be removed from this studio.'))return;
  working=true;try{const result=await api('DELETE');pairUrl=null;$('tgid').value='';render(result);notice('Bot disconnected.');}catch(e){notice(e.message,true);}finally{working=false;}
});
$('refresh').addEventListener('click',refresh);
refresh();setInterval(refresh,4000);
