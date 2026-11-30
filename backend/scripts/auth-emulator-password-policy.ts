import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Same password policy as the Firebase console for this project. */
export const authEmulatorPasswordPolicy = {
  passwordPolicyConfig: {
    passwordPolicyEnforcementState: 'ENFORCE',
    forceUpgradeOnSignin: false,
    passwordPolicyVersions: [
      {
        customStrengthOptions: {
          minPasswordLength: 12,
          containsLowercaseCharacter: true,
          containsUppercaseCharacter: true,
          containsNumericCharacter: true,
          containsNonAlphanumericCharacter: true,
        },
      },
    ],
  },
};

const signupCheck =
  '(0, errors_1.assert)(reqBody.password.length >= PASSWORD_MIN_LENGTH, `WEAK_PASSWORD : Password should be at least ${PASSWORD_MIN_LENGTH} characters`);';
const resetCheck =
  '(0, errors_1.assert)(reqBody.newPassword.length >= PASSWORD_MIN_LENGTH, `WEAK_PASSWORD : Password should be at least ${PASSWORD_MIN_LENGTH} characters`);';

const policyHelper = `
function assertEmulatorPasswordPolicy(state, password) {
    (0, errors_1.assert)(typeof password === "string" && password.length >= PASSWORD_MIN_LENGTH, \`WEAK_PASSWORD : Password should be at least \${PASSWORD_MIN_LENGTH} characters\`);
    const policy = state.config && state.config.passwordPolicyConfig;
    if (!policy || policy.passwordPolicyEnforcementState !== "ENFORCE") {
        return;
    }
    const options = (policy.passwordPolicyVersions && policy.passwordPolicyVersions[0] && policy.passwordPolicyVersions[0].customStrengthOptions) || {};
    const missing = [];
    if (typeof options.minPasswordLength === "number" && password.length < options.minPasswordLength) {
        missing.push("Password must be at least " + options.minPasswordLength + " characters");
    }
    if (typeof options.maxPasswordLength === "number" && password.length > options.maxPasswordLength) {
        missing.push("Password must be at most " + options.maxPasswordLength + " characters");
    }
    if (options.containsLowercaseCharacter && !/[a-z]/.test(password)) {
        missing.push("Password must contain a lower case character");
    }
    if (options.containsUppercaseCharacter && !/[A-Z]/.test(password)) {
        missing.push("Password must contain an upper case character");
    }
    if (options.containsNumericCharacter && !/[0-9]/.test(password)) {
        missing.push("Password must contain a numeric character");
    }
    if (options.containsNonAlphanumericCharacter && !/[\\^$*.\\[\\]{}()?"!@#%&/\\\\,><':;|_~]/.test(password)) {
        missing.push("Password must contain a non-alphanumeric character");
    }
    (0, errors_1.assert)(missing.length === 0, "PASSWORD_DOES_NOT_MEET_REQUIREMENTS : " + missing.join(", "));
}
`;

/**
 * Copies the Firebase console password policy onto a local Auth emulator.
 * The emulator forgets this when it stops.
 *
 * @param host Emulator origin.
 * @param projectId Emulator project id.
 */
export async function applyAuthEmulatorPasswordPolicy(
  host = 'http://127.0.0.1:9099',
  projectId = 'ldauth-local',
): Promise<void> {
  const response = await fetch(
    `${host}/identitytoolkit.googleapis.com/v2/projects/${projectId}/config?updateMask=passwordPolicyConfig`,
    {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer owner',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(authEmulatorPasswordPolicy),
    },
  );

  if (!response.ok) {
    throw new Error(`Auth emulator password policy update failed with status ${response.status}.`);
  }
}

/**
 * Teaches the local Auth emulator to enforce the password policy it stores.
 * The published emulator saves the policy and still accepts any password of six characters.
 *
 * @param backendRoot Backend package directory.
 */
export function enableAuthEmulatorPasswordPolicy(backendRoot = resolve(__dirname, '..')): void {
  const operationsPath = resolve(
    backendRoot,
    '../node_modules/firebase-tools/lib/emulator/auth/operations.js',
  );
  const source = readFileSync(operationsPath, 'utf8');
  if (source.includes('function assertEmulatorPasswordPolicy')) {
    return;
  }

  if (!source.includes(signupCheck) || !source.includes(resetCheck)) {
    throw new Error(
      'The Auth emulator password check changed. The console password policy cannot be enforced.',
    );
  }

  const updated = source
    .replace('const PASSWORD_MIN_LENGTH = 6;\n', `const PASSWORD_MIN_LENGTH = 6;\n${policyHelper}`)
    .replaceAll(signupCheck, 'assertEmulatorPasswordPolicy(state, reqBody.password);')
    .replace(resetCheck, 'assertEmulatorPasswordPolicy(state, reqBody.newPassword);');

  writeFileSync(operationsPath, updated);
}
