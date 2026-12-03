import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const WORKER_HEALTH_URL = 'http://127.0.0.1:5525/api/openapi.json';
const WORKER_READY_TIMEOUT_MS = 30_000;

const children = new Set<ChildProcess>();
let shuttingDown = false;

function pipeWithPrefix(
  stream: NodeJS.ReadableStream | null,
  prefix: string,
  target: NodeJS.WriteStream
) {
  if (!stream) return;
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      target.write(`${prefix} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) {
      target.write(`${prefix} ${buffer}\n`);
    }
  });
}

function killProcessTree(child: ChildProcess) {
  if (!child.pid || child.killed) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
      });
      return;
    } catch {
      // Process may have already exited.
    }
  }
  try {
    child.kill('SIGTERM');
  } catch {
    // Ignore errors during teardown.
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    killProcessTree(child);
  }
  process.exit(exitCode);
}

function startScript(label: string, script: string): ChildProcess {
  const child = spawn('npm', ['run', script], {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: true,
  });
  children.add(child);

  const prefix = `[${label}]`;
  pipeWithPrefix(child.stdout, prefix, process.stdout);
  pipeWithPrefix(child.stderr, prefix, process.stderr);

  child.on('exit', code => {
    children.delete(child);
    if (!shuttingDown) {
      console.error(`${prefix} exited with code ${code ?? 'null'}`);
      shutdown(code && code !== 0 ? code : 1);
    }
  });

  return child;
}

async function waitForWorkerReady(): Promise<boolean> {
  const deadline = Date.now() + WORKER_READY_TIMEOUT_MS;
  while (!shuttingDown && Date.now() < deadline) {
    try {
      const res = await fetch(WORKER_HEALTH_URL);
      if (res.ok) return true;
    } catch {
      // Worker is still starting up.
    }
    await delay(500);
  }
  return false;
}

async function main() {
  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));

  startScript('worker', 'functions:dev');
  startScript('web', 'dev:web');

  const ready = await waitForWorkerReady();
  if (shuttingDown) return;

  if (!ready) {
    console.warn(
      '[cron] Worker did not respond in time; starting local cron anyway.'
    );
  }
  startScript('cron', 'check:watch:all');
}

main().catch(err => {
  console.error(err);
  shutdown(1);
});
