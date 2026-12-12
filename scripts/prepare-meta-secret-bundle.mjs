import { readFile, writeFile } from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { parse } from 'dotenv';

const repoRoot = path.resolve(import.meta.dirname, '..');
const projectId = process.argv[2] || 'bakayise-konnector';
const legacyEnvPath = path.join(repoRoot, 'functions', `.env.${projectId}`);
const bundlePath = path.join(repoRoot, 'functions', 'secrets.private.json');

let legacyValues;
try {
  legacyValues = parse(await readFile(legacyEnvPath));
} catch {
  console.error(`Could not read the ignored Functions env file for ${projectId}.`);
  process.exit(1);
}

let bundle = {};
try {
  bundle = JSON.parse(await readFile(bundlePath, 'utf8'));
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) throw new Error('Invalid secret JSON');
} catch (error) {
  if (error?.code !== 'ENOENT') {
    console.error('The private Secret Manager JSON bundle is invalid.');
    process.exit(1);
  }
}

const existingVerifyToken = legacyValues.META_WEBHOOK_VERIFY_TOKEN;
if (existingVerifyToken && !bundle.META_WEBHOOK_VERIFY_TOKEN) {
  bundle.META_WEBHOOK_VERIFY_TOKEN = existingVerifyToken;
}
for (const name of ['META_APP_SECRET', 'META_SYSTEM_USER_TOKEN', 'KONNECTOR_MASTER_KEY']) {
  if (typeof bundle[name] !== 'string') bundle[name] = '';
}
const generatedMasterKey = !bundle.KONNECTOR_MASTER_KEY;
if (generatedMasterKey) bundle.KONNECTOR_MASTER_KEY = crypto.randomBytes(32).toString('hex');

await writeFile(bundlePath, `${JSON.stringify(bundle, null, 2)}\n`, { mode: 0o600 });
console.log(`Prepared the ignored Secret Manager JSON file at functions/secrets.private.json.`);
console.log(existingVerifyToken
  ? 'The existing webhook verification token is included without displaying it.'
  : 'No legacy webhook verification token was found; add it to the private JSON before uploading.');
if (generatedMasterKey) console.log('A fresh random credential-encryption key was generated and saved in the ignored private JSON.');
