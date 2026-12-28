import { spawn } from 'node:child_process';

const mp = spawn(process.execPath, ['server.js'], {
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, PORT: '5178' },
});

const vite = spawn(process.execPath, ['./node_modules/vite/bin/vite.js', '--port', '5177', '--host'], {
  stdio: ['ignore', 'inherit', 'inherit'],
  env: process.env,
});

function shutdown() {
  mp.kill();
  vite.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
mp.on('exit', () => { vite.kill(); process.exit(0); });
vite.on('exit', () => { mp.kill(); process.exit(0); });
