import { applyAuthEmulatorPasswordPolicy } from './auth-emulator-password-policy';

applyAuthEmulatorPasswordPolicy().catch((error: unknown) => {
  const message =
    error instanceof Error ? error.message : 'The password policy could not be applied.';
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
