import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';

const childEnv = { PATH: process.env.PATH, LANG:'C', LC_ALL:'C', AV_LOG_FORCE_NOCOLOR:'1' };
export function requireMediaTools() {
  for (const name of ['ffmpeg','ffprobe']) {
    const info = spawnSync(name, ['-version'], { env:childEnv, timeout:8000 });
    if (info.status !== 0) throw Error('Install FFmpeg including ffprobe before starting.');
  }
}
export function mediaProcess(args, onProgress, onErrorLine) {
  const child = spawn('ffmpeg', ['-hide_banner','-loglevel','error','-nostdin','-nostats',
    '-progress','pipe:1', ...args], { env:childEnv, stdio:['ignore','pipe','pipe'] });
  // Never forward raw FFmpeg diagnostics. They can contain the full output URL.
  createInterface({input:child.stderr}).on('line', line => onErrorLine?.(line));
  let size=0;
  createInterface({input:child.stdout}).on('line', line => {
    if (line.startsWith('total_size='))size=Number(line.slice(11))||0;
    if (line.startsWith('out_time_us=')) {
      const t = Number(line.slice(12));
      if (Number.isFinite(t)) onProgress?.(t / 1e6,size);
    }
  });
  child.on('error', () => {});
  return child;
}
export function terminate(p) {
  if (!p || p.exitCode !== null || p.signalCode !== null) return;
  p.kill('SIGTERM');
  const timeout = setTimeout(() => {
    if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL');
  }, 2700);
  timeout.unref();
  p.once('close', () => clearTimeout(timeout));
}
