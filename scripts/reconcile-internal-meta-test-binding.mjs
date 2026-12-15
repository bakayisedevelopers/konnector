import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const firebaseAuth = require('../node_modules/firebase-tools/lib/auth.js');
const projectId = 'bakayise-konnector';
const integrationId = 'internal_meta_test';
const apply = process.argv.includes('--apply');
const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
const headerPath = join(tmpdir(), `konnector-meta-auth-${randomUUID()}.txt`);
const scopes = [
  'https://www.googleapis.com/auth/userinfo.email',
  'openid',
  'https://www.googleapis.com/auth/cloudplatformprojects.readonly',
  'https://www.googleapis.com/auth/firebase',
  'https://www.googleapis.com/auth/cloud-platform',
];

function decode(value) {
  if (!value || typeof value !== 'object') return value;
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('timestampValue' in value) return value.timestampValue;
  if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields || {}).map(([key, item]) => [key, decode(item)]));
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decode);
  return null;
}

function fields(document) {
  return Object.fromEntries(Object.entries(document?.fields || {}).map(([key, value]) => [key, decode(value)]));
}

function request(method, url, body) {
  const args = ['--silent', '--show-error', '-X', method, '-H', `@${headerPath}`, '-w', '\n%{http_code}'];
  if (body !== undefined) args.push('-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body));
  args.push(url);
  const raw = execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
  const split = raw.lastIndexOf('\n');
  const status = Number(raw.slice(split + 1));
  const responseBody = raw.slice(0, split);
  if (status === 404) return null;
  if (status < 200 || status >= 300) throw new Error(`Firestore ${method} failed with HTTP ${status}`);
  return responseBody ? JSON.parse(responseBody) : {};
}

function doc(path) {
  return request('GET', `${base}/${path}`);
}

async function main() {
  const account = firebaseAuth.getGlobalDefaultAccount();
  if (!account?.tokens?.refresh_token) throw new Error('Run firebase login before this migration.');
  const token = await firebaseAuth.getAccessToken(account.tokens.refresh_token, scopes);
  writeFileSync(headerPath, `Authorization: Bearer ${token.access_token}\n`, { mode: 0o600 });
  chmodSync(headerPath, 0o600);

  const configPath = 'meta_internal_test_configs/current';
  const configDocument = doc(configPath);
  if (!configDocument) throw new Error(`Missing ${configPath}; no data was changed.`);
  const config = fields(configDocument);
  const workspaceId = String(config.workspaceId || '');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId) || config.integrationId !== integrationId) {
    throw new Error('The central config does not point to a valid internal test workspace; no data was changed.');
  }

  const workspacePath = `workspaces/${workspaceId}`;
  const integrationPath = `${workspacePath}/integrations/${integrationId}`;
  const credentialPath = `${workspacePath}/private_credentials/${integrationId}`;
  const memberPath = `${workspacePath}/members/${config.configuredByUid || ''}`;
  const [workspaceDocument, integrationDocument, credentialDocument, memberDocument] = [
    doc(workspacePath), doc(integrationPath), doc(credentialPath), doc(memberPath),
  ];
  const workspace = fields(workspaceDocument);
  const integration = fields(integrationDocument);
  const credentials = fields(credentialDocument);
  const member = fields(memberDocument);

  const validationTimestamp = Date.parse(String(config.lastConnectionCheckAt || ''));
  const validationAge = Date.now() - validationTimestamp;
  const templateCount = Number(config.templateCount || 0);
  const checks = {
    centralConnectionVerified: config.connectionStatus === 'verified',
    priorLiveCheckIsRecent: Number.isFinite(validationTimestamp) && validationAge >= 0 && validationAge <= 24 * 60 * 60 * 1000,
    workspaceActiveReviewTest: workspace.isReviewWorkspace === true && workspace.environmentMode === 'test' && workspace.status === 'active',
    integrationPathAndStateMatch: integration.id === integrationId && integration.workspaceId === workspaceId && integration.provider === 'whatsapp' && integration.mode === 'test' && integration.status === 'connected' && integration.healthStatus === 'healthy' && integration.hasStoredCredentials === true,
    configuredAssetsMatchIntegration: Boolean(config.wabaId && config.phoneNumberId && integration.wabaId === config.wabaId && integration.phoneNumberId === config.phoneNumberId),
    privateCredentialMetadataMatches: credentials.internalTestAccount === true && credentials.usesPlatformTestCredential === true && credentials.wabaId === config.wabaId && credentials.phoneNumberId === config.phoneNumberId,
    configuringAdminIsWorkspaceMember: Boolean(memberDocument && ['Owner', 'Administrator', 'Developer'].includes(String(member.role || ''))),
    validationMarkersAreSafeToBackfill: (integration.internalTestAccount === undefined || integration.internalTestAccount === true) && (integration.assetValidationStatus === undefined || integration.assetValidationStatus === 'verified'),
  };
  const failed = Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name);
  const plannedFields = {
    internalTestAccount: true,
    assetValidationStatus: 'verified',
    assetValidatedAt: new Date(validationTimestamp).toISOString(),
  };
  const alreadyReconciled = integration.internalTestAccount === true && integration.assetValidationStatus === 'verified' && Boolean(integration.assetValidatedAt);

  const report = {
    mode: apply ? 'apply' : 'dry-run',
    projectId,
    canonicalWorkspaceId: workspaceId,
    workspacePath,
    integrationPath,
    privateCredentialPath: credentialPath,
    existingWorkspaceName: workspace.name || null,
    configuredAssets: { wabaId: config.wabaId || null, phoneNumberId: config.phoneNumberId || null },
    privateCredentialValuesPrinted: false,
    checks,
    plannedFields,
    alreadyReconciled,
    writes: [],
  };

  if (failed.length) {
    process.stdout.write(`${JSON.stringify({ ...report, blockedChecks: failed }, null, 2)}\n`);
    process.exitCode = 2;
    return;
  }
  if (alreadyReconciled) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  report.writes = [`${integrationPath} (validation marker fields only)`];
  if (apply) {
    const params = new URLSearchParams();
    for (const fieldPath of ['internalTestAccount', 'assetValidationStatus', 'assetValidatedAt', 'updatedAt']) {
      params.append('updateMask.fieldPaths', fieldPath);
    }
    request('PATCH', `${base}/${integrationPath}?${params.toString()}`, {
      fields: {
        internalTestAccount: { booleanValue: true },
        assetValidationStatus: { stringValue: 'verified' },
        assetValidatedAt: { timestampValue: plannedFields.assetValidatedAt },
        updatedAt: { timestampValue: new Date().toISOString() },
      },
    });
    report.writesApplied = true;
  } else {
    report.writesApplied = false;
    report.applyCommand = 'node scripts/reconcile-internal-meta-test-binding.mjs --apply';
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main()
  .catch((error) => {
    process.stderr.write(`${error.message || 'Internal Meta binding reconciliation failed'}\n`);
    process.exitCode = 1;
  })
  .finally(() => {
    try { unlinkSync(headerPath); } catch { /* no temporary auth file remains */ }
  });
