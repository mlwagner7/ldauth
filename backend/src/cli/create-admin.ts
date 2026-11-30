import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { resolve } from 'node:path';

import { config as loadDotenv } from 'dotenv';

import { createRuntime } from '../composition';
import { assertLocalEmulatorHost, loadConfig } from '../config/environment';
import { ApplicationError } from '../errors/application-error';

/** Example administrator used only with the local Auth emulator. */
const exampleAdministrator = {
  username: 'root.admin',
  email: 'root@example.com',
  password: 'Correct horse battery 1!',
};

loadDotenv({ path: resolve(__dirname, '../../../.env') });
loadDotenv({ path: resolve(__dirname, '../../.env') });

/**
 * Provisions the first administrator from an interactive terminal.
 * Passwords are not accepted as command arguments because those appear in process listings and shell history.
 */
async function main(): Promise<void> {
  if (process.argv[2] === 'example') {
    await seedExampleAdministrator();
    return;
  }

  if (!process.stdin.isTTY) {
    process.stderr.write(
      'Run this command in an interactive terminal. Passwords are not accepted as arguments.\n',
    );
    process.exitCode = 1;
    return;
  }

  const config = loadConfig();
  const runtime = await createRuntime(config);

  try {
    const username = await prompt('Username: ');
    const email = await prompt('Recovery email: ');
    const password = await promptHidden('Password: ');
    const confirmation = await promptHidden('Confirm password: ');

    if (password !== confirmation) {
      process.stderr.write('Passwords do not match.\n');
      process.exitCode = 1;
      return;
    }

    const administrator = await runtime.administration.provisionInitialAdministrator({
      username,
      email,
      password,
    });
    process.stdout.write(
      `Created administrator ${administrator.username} (${administrator.id}).\n`,
    );
  } catch (error) {
    const message =
      error instanceof ApplicationError ? error.message : 'The administrator could not be created.';
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  } finally {
    await runtime.close();
  }
}

/**
 * Creates the documented example administrator.
 * This runs only when the Auth emulator host is local. It does not run in production.
 */
async function seedExampleAdministrator(): Promise<void> {
  const config = loadConfig();
  if (config.environment === 'production' || !config.firebase.emulatorHost) {
    process.stderr.write(
      'The example administrator can be created only against the local Auth emulator.\n',
    );
    process.exitCode = 1;
    return;
  }

  assertLocalEmulatorHost(config.firebase.emulatorHost);
  const runtime = await createRuntime(config);
  try {
    const administrator =
      await runtime.administration.provisionInitialAdministrator(exampleAdministrator);
    process.stdout.write(
      `Created example administrator ${administrator.username} (${administrator.id}).\n`,
    );
  } catch (error) {
    const message =
      error instanceof ApplicationError ? error.message : 'The administrator could not be created.';
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  } finally {
    await runtime.close();
  }
}

/**
 * Reads one visible line from the terminal.
 *
 * @param label Prompt label.
 * @returns Trimmed answer. Usernames and emails may be trimmed. Passwords use {@link promptHidden}.
 */
function prompt(label: string): Promise<string> {
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolvePrompt) => {
    reader.question(label, (answer) => {
      reader.close();
      resolvePrompt(answer.trim());
    });
  });
}

/**
 * Reads a password without echoing it.
 * A stand-in output stream drops the typed characters. The prompt label is written directly to stdout.
 *
 * @param label Prompt label.
 * @returns The password exactly as typed, without trimming.
 */
function promptHidden(label: string): Promise<string> {
  const silentOutput = new Writable({
    write(chunk, _encoding, callback) {
      const text = chunk.toString();
      if (text.includes('\n') || text.includes('\r')) {
        process.stdout.write('\n');
      }
      callback();
    },
  });
  const reader = createInterface({ input: process.stdin, output: silentOutput, terminal: true });
  process.stdout.write(label);

  return new Promise((resolvePrompt) => {
    reader.question('', (answer) => {
      reader.close();
      resolvePrompt(answer);
    });
  });
}

void main();
