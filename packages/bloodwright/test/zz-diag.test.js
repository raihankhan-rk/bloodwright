import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { launchArgs } from '../launcher.js';

const edge = '/opt/microsoft/msedge/msedge';

test('diag msedge', { skip: !existsSync(edge), timeout: 200_000 }, async () => {
  const variants = {
    base: [], pipe: ['--remote-debugging-pipe'],
    playwright: ['--remote-debugging-pipe', '--password-store=basic', '--use-mock-keychain', '--no-service-autorun',
      '--disable-field-trial-config', '--disable-breakpad', '--disable-component-update', '--no-startup-window',
      '--disable-features=msForceBrowserSignIn,msEdgeUpdateLaunchServicesPreferredVersion'],
  };
  for (const [name, extra] of Object.entries(variants)) {
    for (const attempt of [1, 2]) {
      const flags = [...launchArgs('chromium', '/tmp/diag-' + name + attempt, { chromiumSandbox: false }), ...extra];
      const child = spawn(edge, flags, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], detached: true });
      const start = Date.now();
      let listening = 'never';
      let log = '';
      child.stderr.on('data', (chunk) => {
        log += chunk;
        if (listening === 'never' && log.includes('DevTools listening')) listening = Date.now() - start;
      });
      for (let i = 0; i < 250 && listening === 'never' && child.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
      console.error('DIAG', name, attempt, 'listening', listening, 'exit', child.exitCode, child.signalCode,
        'port file', existsSync('/tmp/diag-' + name + attempt + '/DevToolsActivePort'));
      if (listening === 'never') console.error(log.split('\n').filter(l => !/dbus/.test(l)).slice(0, 30).join('\n'));
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    }
  }
});
