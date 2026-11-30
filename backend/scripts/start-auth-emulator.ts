import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

import {
  applyAuthEmulatorPasswordPolicy,
  enableAuthEmulatorPasswordPolicy,
} from './auth-emulator-password-policy';

const backendRoot = resolve(__dirname, '..');
const firebaseBin = resolve(backendRoot, '../node_modules/firebase-tools/lib/bin/firebase.js');

enableAuthEmulatorPasswordPolicy(backendRoot);

const child = spawn(
  process.execPath,
  [firebaseBin, 'emulators:start', '--only', 'auth', '--project', 'ldauth-local'],
  { cwd: backendRoot, stdio: 'inherit' },
);

let stopped = false;

/**
 * Waits until the emulator answers, then copies the Firebase password policy onto it.
 */
async function applyWhenReady(): Promise<void> {
  for (let attempt = 0; attempt < 180 && !stopped; attempt += 1) {
    try {
      const response = await fetch('http://127.0.0.1:9099/');
      if (response.ok) {
        await applyAuthEmulatorPasswordPolicy();
        process.stdout.write('Auth emulator password policy matches the Firebase project.\n');
        return;
      }
    } catch {
      // The emulator is still starting.
    }

    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  }

  if (!stopped) {
    process.stderr.write('Could not apply the Auth emulator password policy.\n');
  }
}

void applyWhenReady();

child.on('exit', (code) => {
  stopped = true;
  process.exit(code ?? 0);
});

process.on('SIGINT', () => child.kill('SIGINT'));
process.on('SIGTERM', () => child.kill('SIGTERM'));
