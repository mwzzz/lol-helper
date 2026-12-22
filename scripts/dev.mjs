import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const isWin = process.platform === 'win32';

const services = [
  { name: 'server', cmd: process.execPath, args: ['server/src/index.mjs'], color: '\x1b[36m' },
  { name: 'bridge', cmd: process.execPath, args: ['lcu-bridge/src/index.mjs'], color: '\x1b[33m' },
  isWin
    ? { name: 'web', cmd: 'cmd.exe', args: ['/d', '/s', '/c', 'npm --prefix web run dev'], color: '\x1b[32m' }
    : { name: 'web', cmd: 'npm', args: ['--prefix', 'web', 'run', 'dev'], color: '\x1b[32m' },
];

const reset = '\x1b[0m';
const children = [];

function prefixStream(stream, label, color) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length > 0) {
        process.stdout.write(`${color}[${label}]${reset} ${line}\n`);
      }
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) {
      process.stdout.write(`${color}[${label}]${reset} ${buffer}\n`);
    }
  });
}

for (const svc of services) {
  const child = spawn(svc.cmd, svc.args, {
    cwd: rootDir,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: Boolean(svc.shell),
  });
  prefixStream(child.stdout, svc.name, svc.color);
  prefixStream(child.stderr, svc.name, '\x1b[31m');
  child.on('exit', (code) => {
    process.stdout.write(`${svc.color}[${svc.name}]${reset} exited with code ${code}\n`);
  });
  children.push(child);
}

function shutdown() {
  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
  setTimeout(() => process.exit(0), 500);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
