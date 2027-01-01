import { createStudio } from './studio/http.js';
import { MiB } from './studio/store.js';

process.umask(0o077);
function integer(value,fallback,min,max) {
  const number=Number(value||fallback);
  if (!Number.isSafeInteger(number) || number<min || number>max) throw Error('Check numeric environment variables in README.md.');
  return number;
}
const env=process.env;
const port=integer(env.PORT,10000,1,65535);
const production=env.RENDER==='true' || env.NODE_ENV==='production';
if(production && !env.ADMIN_DEVICE_KEY?.trim() && !env.ADMIN_PIN?.trim()) {
  throw Error('Configure ADMIN_DEVICE_KEY before using the default PIN on a public host, or set a unique ADMIN_PIN. Both Render Blueprints generate the device key.');
}
const studio=createStudio({
  data:env.DATA_DIR || './data',
  adminEmail:env.ADMIN_EMAIL || 'ebutlob@gmail.com',
  youtubeKey:env.YOUTUBE_API_KEY,
  adminPin:env.ADMIN_PIN?.trim(),
  deviceKey:env.ADMIN_DEVICE_KEY?.trim(),
  threads:integer(env.ENCODE_THREADS,8,1,32),
  reserve:integer(env.RESERVE_MB,512,64,102400)*MiB,
  secret:env.APP_SECRET,
  maxStreams:integer(env.MAX_STREAMS,12,1,256),
  uploadLimit:integer(env.MAX_UPLOAD_MB,0,0,8388608)*MiB,
  secure:env.RENDER==='true' || env.SECURE_COOKIES==='true',
  temporary:env.TEMPORARY_STORAGE==='true' || (env.RENDER==='true' && env.PERSISTENT_DISK!=='true')
});
studio.server.listen(port,'0.0.0.0',()=>console.log('OGGY ADDA listening on port '+port));
let closing=false;
async function shutdown(){
  if (closing) return;
  closing=true;
  await studio.close();
}
process.on('SIGTERM',shutdown);
process.on('SIGINT',shutdown);
