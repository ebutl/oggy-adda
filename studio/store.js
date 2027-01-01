import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, statSync, statfsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { createHash, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const MiB = 1024 ** 2;
export class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function check(ok, message, code = 400) {
  if (!ok) throw new Problem(code, message);
}
export function title(input) {
  check(typeof input === 'string', 'Enter a name.');
  const value = input.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  check(value.length && value.length <= 100, 'Use a name between 1 and 100 characters.');
  return value;
}
export const uid = () => randomBytes(12).toString('hex');
export function openStore(config) {
  const data = resolve(config.data);
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const secret = createHash('sha256').update('oggy-adda/slot-key/v1\0').update(config.secret).digest();
  const db = new DatabaseSync(join(data, 'studio.sqlite'));
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, sample INTEGER DEFAULT 0,
      status TEXT NOT NULL, size INTEGER DEFAULT 0, received INTEGER DEFAULT 0,
      height INTEGER, width INTEGER, duration REAL, note TEXT DEFAULT '',
      created INTEGER NOT NULL, updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS slots (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, video TEXT NOT NULL REFERENCES videos(id),
      sealed TEXT NOT NULL, loop INTEGER NOT NULL, startAt INTEGER, endAt INTEGER,
      status TEXT NOT NULL, note TEXT DEFAULT '', started INTEGER, retryAt INTEGER,
      attempts INTEGER DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY, type TEXT, name TEXT, message TEXT, at INTEGER
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
  `);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  // Version 1 data belongs to the owner. Keep the existing slot IDs and key encryption intact.
  db.exec('BEGIN IMMEDIATE');
  for (const [table,fields] of Object.entries({
    videos:{owner:"TEXT NOT NULL DEFAULT 'admin'",fingerprint:"TEXT DEFAULT ''",original:'INTEGER DEFAULT 0',compat:"TEXT DEFAULT ''"},
    slots:{owner:"TEXT NOT NULL DEFAULT 'admin'",wasLive:'INTEGER DEFAULT 0',yt:"TEXT DEFAULT ''"},
    events:{owner:"TEXT NOT NULL DEFAULT 'admin'",slot:"TEXT NOT NULL DEFAULT ''"}
  })) {
    const columns=all('PRAGMA table_info('+table+')').map(c=>c.name);
    for (const [key,type] of Object.entries(fields)) if (!columns.includes(key))
      db.exec('ALTER TABLE '+table+' ADD COLUMN '+key+' '+type);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS playlist_items(
      slot TEXT NOT NULL REFERENCES slots(id) ON DELETE CASCADE,
      ord INTEGER NOT NULL, video TEXT NOT NULL REFERENCES videos(id), variant TEXT NOT NULL DEFAULT '',
      PRIMARY KEY(slot,ord)
    );
    CREATE INDEX IF NOT EXISTS item_source ON playlist_items(video);
    CREATE INDEX IF NOT EXISTS item_mix ON playlist_items(variant);
    CREATE TABLE IF NOT EXISTS renditions(
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, size INTEGER, duration REAL
    );
    CREATE TABLE IF NOT EXISTS lists(
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, items TEXT NOT NULL, updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS lists_owner ON lists(owner,updated);
    CREATE TABLE IF NOT EXISTS members(
      id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,hash TEXT,tail TEXT,state TEXT NOT NULL,
      created INTEGER,issued INTEGER,expires INTEGER,lastLogin INTEGER,lastSeen INTEGER,logins INTEGER DEFAULT 0,
      cap INTEGER NOT NULL DEFAULT 1,quota INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS telegram_bots(
      owner TEXT PRIMARY KEY, botId TEXT NOT NULL UNIQUE, username TEXT NOT NULL,
      telegramId TEXT NOT NULL, sealed TEXT NOT NULL, generation TEXT NOT NULL,
      pairHash TEXT, pairExpires INTEGER, paired INTEGER NOT NULL DEFAULT 0,
      offset INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, lastSeen INTEGER,
      error TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS usage(
      day TEXT, owner TEXT, seconds REAL DEFAULT 0, bytes INTEGER DEFAULT 0,
      starts INTEGER DEFAULT 0, retries INTEGER DEFAULT 0, failures INTEGER DEFAULT 0,
      PRIMARY KEY(day,owner)
    );
    CREATE TABLE IF NOT EXISTS throttle(id TEXT PRIMARY KEY,attempts INTEGER,until INTEGER);
    CREATE INDEX IF NOT EXISTS videos_owner ON videos(owner,created);
    CREATE INDEX IF NOT EXISTS slots_status ON slots(status,owner);
    CREATE INDEX IF NOT EXISTS events_owner ON events(owner,id);
    CREATE INDEX IF NOT EXISTS members_status ON members(state,expires);
  `);
  if(!all('PRAGMA table_info(members)').some(c=>c.name==='quota'))
    db.exec('ALTER TABLE members ADD COLUMN quota INTEGER NOT NULL DEFAULT 0');
  db.exec('COMMIT');
  function event(type, name, message, owner='admin', slot='') {
    run('INSERT INTO events(type,name,message,owner,at,slot) VALUES(?,?,?,?,?,?)',type,name,message,owner,Date.now(),slot);
    run('DELETE FROM events WHERE id <= (SELECT max(id) FROM events)-10000');
  }
  function meter(owner,fields) {
    const {seconds=0,bytes=0,starts=0,retries=0,failures=0}=fields;
    const day=new Date().toISOString().slice(0,10);
    run(`INSERT INTO usage(day,owner,seconds,bytes,starts,retries,failures) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(day,owner) DO UPDATE SET seconds=seconds+excluded.seconds,bytes=bytes+excluded.bytes,
      starts=starts+excluded.starts,retries=retries+excluded.retries,failures=failures+excluded.failures`,
      day,owner,seconds,Math.round(bytes),starts,retries,failures);
  }
  function permission(owner) {
    if (owner==='admin') return config.maxStreams;
    const member=get('SELECT cap,state,expires FROM members WHERE id=?',owner);
    return member?.state==='enabled' && (!member.expires || member.expires>Date.now()) ? member.cap : 0;
  }
  function seal(id, key) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', secret, nonce);
    cipher.setAAD(Buffer.from(id));
    return Buffer.concat([nonce, cipher.update(key, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
  }
  function unlock(row) {
    try {
      const val = Buffer.from(row.sealed, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', secret, val.subarray(0, 12));
      decipher.setAAD(Buffer.from(row.id));
      decipher.setAuthTag(val.subarray(-16));
      return Buffer.concat([decipher.update(val.subarray(12, -16)), decipher.final()]).toString('utf8');
    } catch {
      throw new Problem(409, 'Re-enter the stream key. The server secret may have changed.');
    }
  }
  const file = (v, suffix = 'mp4') => join(v.sample ? join(ROOT, 'clips') : data, v.id + '.' + suffix);
  function video(id,owner,write=false) {
    check(typeof id === 'string', 'Select a video.');
    const row = get('SELECT * FROM videos WHERE id=?', id);
    check(row && (!owner || row.owner===owner || (!write && row.sample)), 'Video not found.', 404);
    return row;
  }
  function slot(id,owner) {
    const row = get('SELECT * FROM slots WHERE id=?', id);
    check(row && (!owner || row.owner===owner), 'Live slot not found.', 404);
    return row;
  }
  function storage(owner) {
    const fs = statfsSync(data);
    const used = get("SELECT coalesce(sum(size),0) AS n FROM videos WHERE sample=0 AND status='ready' AND (? IS NULL OR owner=?)",owner||null,owner||null).n;
    const pending=get("SELECT coalesce(sum(size-received),0) AS n FROM videos WHERE status='uploading'").n;
    const free=fs.bavail*fs.bsize;
    const available=Math.max(0,free-pending-(config.reserve||128*MiB));
    const quota=owner && owner!=='admin' ? get('SELECT quota FROM members WHERE id=?',owner)?.quota||0 : 0;
    const booked=quota?get("SELECT coalesce(sum(size),0) AS n FROM videos WHERE owner=? AND sample=0 AND status!='failed'",owner).n:0;
    const cached=get('SELECT coalesce(sum(size),0) AS n FROM renditions WHERE (? IS NULL OR owner=?)',owner||null,owner||null).n;
    const remaining=quota?Math.max(0,quota-booked-cached):Number.MAX_SAFE_INTEGER;
    return {used,cached,free,total:fs.blocks*fs.bsize,available,quota,remaining,max:Math.min(available,remaining,config.uploadLimit||Number.MAX_SAFE_INTEGER),limit:config.uploadLimit||0};
  }
  // Fail before workers can consume schedules with the wrong deployment secret.
  // For v1-v3 disks first verify a pre-existing encrypted record if available.
  const marker='deployment-secret-check';
  const current=get('SELECT value FROM settings WHERE key=?',marker);
  const savedSlot=get('SELECT id,sealed FROM slots LIMIT 1');
  const api=get("SELECT key AS id,value AS sealed FROM settings WHERE key='youtube-api-v3'");
  const savedBot=get("SELECT 'telegram-bot:'||owner AS id,sealed FROM telegram_bots LIMIT 1");
  const protectedData=savedSlot || api || savedBot || get('SELECT id FROM members WHERE hash IS NOT NULL LIMIT 1');
  if(protectedData){
    try {
      if(current)check(unlock({id:marker,sealed:current.value})==='oggy-adda','Secret mismatch.');
      else if(savedSlot||api||savedBot)unlock(savedSlot||api||savedBot);
    } catch {
      db.close();
      throw Error('APP_SECRET does not match this disk or the saved credentials are damaged. Restore the original APP_SECRET and check your backup. No stream workers were started.');
    }
  }
  if(!current || !protectedData){
    run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)',marker,seal(marker,'oggy-adda'));
  }
  if (!get("SELECT key FROM settings WHERE key='samples'")) {
    db.exec('BEGIN');
    let index = 0;
    for (const [id, name] of [['afterglow','Violet Lake'],['aurora','Northern Lights'],['drift','Desert Drift']]) {
      const size = statSync(file({sample:1,id})).size;
      run("INSERT OR IGNORE INTO videos(id,name,sample,status,size,width,height,duration,created,updated) VALUES(?,?,1,'ready',?,1280,720,12,?,?)",
        id, name, size, Date.now()-1000*(++index), Date.now());
    }
    run("INSERT INTO settings VALUES('samples','installed')");
    db.exec('COMMIT');
  }
  function atomic(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const result=fn();db.exec('COMMIT');return result;}
    catch(err){db.exec('ROLLBACK');throw err;}
  }
  run("UPDATE videos SET compat='bundled-v1' WHERE sample=1 AND compat=''");
  return { atomic, config, data, db, all, get, run, slot, video, file, event, storage, seal, unlock, meter, permission };
}
