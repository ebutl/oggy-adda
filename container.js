// Render mounts the disk at /var/data. Only the studio subdirectory needs write access.
import { mkdirSync, chownSync, chmodSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

if (process.getuid()===0) {
  const dir=resolve(process.env.DATA_DIR || '/var/data/oggy');
  if (dir!=='/var/data/oggy') throw Error('Use DATA_DIR=/var/data/oggy with the supplied image.');
  // On a diskless instance the parent may not exist. Allow traversal after dropping root.
  mkdirSync('/var/data',{recursive:true,mode:0o755});
  const parent=statSync('/var/data');
  if (parent.uid!==1000 && !(parent.mode & 0o001)) chmodSync('/var/data', (parent.mode & 0o777) | 0o011);
  mkdirSync(dir,{recursive:true,mode:0o700});
  chownSync(dir,1000,1000);
  chmodSync(dir,0o700);
  process.setgroups([]);
  process.setgid(1000);
  process.setuid(1000);
}
await import('./server.js');
