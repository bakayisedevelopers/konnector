import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, constants, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const envPath = resolve(process.cwd(), '.env');
const token = randomBytes(32).toString('base64url');
const existing = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
const line = `META_WEBHOOK_VERIFY_TOKEN=${token}`;
const next = /^META_WEBHOOK_VERIFY_TOKEN=.*$/m.test(existing)
  ? existing.replace(/^META_WEBHOOK_VERIFY_TOKEN=.*$/m, line)
  : `${existing}${existing && !existing.endsWith('\n') ? '\n' : ''}${line}\n`;

const descriptor = openSync(envPath, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC, 0o600);
try {
  writeFileSync(descriptor, next, 'utf8');
} finally {
  closeSync(descriptor);
}
chmodSync(envPath, 0o600);
console.log(`Saved META_WEBHOOK_VERIFY_TOKEN to ${envPath} with owner-only permissions.`);
console.log('Retrieve it locally with: grep "^META_WEBHOOK_VERIFY_TOKEN=" .env');
console.log('Copy it to functions/.env.bakayise-konnector for Firebase Functions deployment.');
