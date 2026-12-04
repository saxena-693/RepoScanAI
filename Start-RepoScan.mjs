import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';

const root = dirname(fileURLToPath(import.meta.url));
const app = 'http://127.0.0.1:8788/';
const health = 'http://127.0.0.1:5678/healthz';
const logs = join(tmpdir(), 'RepoScan');
const command = process.env.ComSpec || 'cmd.exe';

async function response(url) {
  try { return await fetch(url, { signal: AbortSignal.timeout(2000) }); }
  catch { return null; }
}

function launch(executable, args, log, env = process.env, visible = false) {
  const stdout = openSync(join(logs, log + '.out.log'), 'a');
  const stderr = openSync(join(logs, log + '.err.log'), 'a');
  let child;
  try {
    child = spawn(executable, args, {
      cwd: root, detached: true, windowsHide: !visible, env, stdio: ['ignore', stdout, stderr],
    });
    child.on('error', error => { child.launchError = error; });
    child.unref();
    return child;
  } finally {
    closeSync(stdout);
    closeSync(stderr);
  }
}

async function waitFor(url, child, name) {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if ((await response(url))?.ok) return;
    if (child.launchError || child.exitCode != null) break;
    await setTimeout(700);
  }
  throw new Error(name + ' did not start. Check ' + logs + ' for details.');
}

try {
  const checking = ['--check', '-CheckOnly'].includes(process.argv[2]);
  const workflowReady = Boolean((await response(health))?.ok);
  const existingPage = await response(app);
  const projectReady = Boolean(existingPage?.ok && (await existingPage.text()).includes('<title>RepoScan:'));
  if (checking) {
    console.log('n8n healthy:', workflowReady, '| RepoScan available:', projectReady);
    if (!workflowReady || !projectReady) process.exitCode = 1;
  } else {
    if (existingPage && !projectReady) throw new Error('Port 8788 is responding with another application.');
    if (!existsSync(join(root, '.env'))) throw new Error('Create .env from .env.example and configure the key locally.');
    mkdirSync(logs, { recursive: true });
    if (!workflowReady) {
      const n8n = launch(command, ['/d', '/c', 'npx.cmd', '--no-install', 'n8n'], 'n8n', {
        ...process.env, N8N_LISTEN_ADDRESS: '127.0.0.1',
      });
      await waitFor(health, n8n, 'n8n');
    }
    if (!projectReady) {
      const backend = launch(process.execPath, ['--env-file=.env', 'backend/server.mjs'], 'app');
      await waitFor(app, backend, 'RepoScan');
    }
    const browser = launch(command, ['/d', '/c', 'start', '""', app], 'browser', process.env, true);
    browser.ref();
    const result = await new Promise(resolve => {
      browser.once('error', () => resolve(1));
      browser.once('exit', resolve);
    });
    if (result !== 0) throw new Error('Open ' + app + ' in your browser.');
  }
} catch (error) {
  console.error('[RepoScan]', error.message);
  process.exitCode = 1;
}

