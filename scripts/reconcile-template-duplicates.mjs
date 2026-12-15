import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const firebaseAuth = require('../node_modules/firebase-tools/lib/auth.js');
const projectId = process.env.FIREBASE_PROJECT_ID || 'bakayise-konnector';
const apply = process.argv.includes('--apply');
const verify = process.argv.includes('--verify');
const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
const resourcePrefix = `projects/${projectId}/databases/(default)/documents/`;
const headerPath = join(tmpdir(), `konnector-template-reconcile-${randomUUID()}.txt`);
const scopes = [
  'https://www.googleapis.com/auth/userinfo.email', 'openid',
  'https://www.googleapis.com/auth/cloudplatformprojects.readonly',
  'https://www.googleapis.com/auth/firebase', 'https://www.googleapis.com/auth/cloud-platform',
];

function decodeValue(value) {
  if (!value || typeof value !== 'object') return value;
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('timestampValue' in value) return value.timestampValue;
  if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields || {}).map(([key, item]) => [key, decodeValue(item)]));
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeValue);
  if ('nullValue' in value) return null;
  return null;
}

function encodeValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeValue) } };
  if (typeof value === 'object') {
    if (value instanceof Date) return { timestampValue: value.toISOString() };
    return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeValue(item)])) } };
  }
  return { nullValue: null };
}

function decodeDocument(document) {
  return Object.fromEntries(Object.entries(document?.fields || {}).map(([key, value]) => [key, decodeValue(value)]));
}

function request(method, url, body) {
  const args = ['--silent', '--show-error', '-X', method, '-H', `@${headerPath}`, '-w', '\n%{http_code}'];
  if (body !== undefined) args.push('-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body));
  args.push(url);
  const raw = execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 6 * 1024 * 1024 });
  const split = raw.lastIndexOf('\n');
  const status = Number(raw.slice(split + 1));
  const text = raw.slice(0, split);
  if (status === 404) return null;
  if (status < 200 || status >= 300) throw new Error(`Firestore ${method} failed with HTTP ${status}; no credentials or response body were printed.`);
  return text ? JSON.parse(text) : {};
}

function listCollection(path) {
  let url = `${base}/${path}?pageSize=1000`;
  const result = [];
  while (url) {
    const page = request('GET', url);
    for (const document of page.documents || []) {
      const name = document.name || '';
      result.push({ id: name.split('/').at(-1), path: name.startsWith(resourcePrefix) ? name.slice(resourcePrefix.length) : '', raw: document, data: decodeDocument(document) });
    }
    const token = page.nextPageToken;
    url = token ? `${base}/${path}?pageSize=1000&pageToken=${encodeURIComponent(token)}` : '';
  }
  return result;
}

function updateDocument(path, data, maskKeys) {
  const query = new URLSearchParams();
  for (const key of maskKeys) query.append('updateMask.fieldPaths', key);
  request('PATCH', `${base}/${path}?${query.toString()}`, { fields: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, encodeValue(value)])) });
}

function deleteDocument(path) {
  request('DELETE', `${base}/${path}`);
}

function safeId(value) {
  return createHash('sha256').update(value).digest('hex');
}

function currentRecordMatches(draft, meta, wabaId, wabaCount) {
  if (draft.id === meta.id || draft.data.source === 'meta' || draft.data.providerTemplateId) return false;
  if (draft.data.workspaceId !== meta.data.workspaceId || draft.data.name !== meta.data.name || draft.data.language !== meta.data.language) return false;
  if (draft.data.wabaId) return draft.data.wabaId === wabaId;
  return wabaCount === 1;
}

async function main() {
  const account = firebaseAuth.getGlobalDefaultAccount();
  if (!account?.tokens?.refresh_token) throw new Error('Firebase CLI authorization is unavailable; no Firestore data was changed.');
  const token = await firebaseAuth.getAccessToken(account.tokens.refresh_token, scopes);
  writeFileSync(headerPath, `Authorization: Bearer ${token.access_token}\n`, { mode: 0o600 });
  chmodSync(headerPath, 0o600);

  const workspaces = listCollection('workspaces');
  const actions = [];
  const skipped = [];
  for (const workspace of workspaces) {
    const workspaceId = workspace.id;
    const integrations = listCollection(`workspaces/${workspaceId}/integrations`)
      .filter((item) => item.data.provider === 'whatsapp' && typeof item.data.wabaId === 'string' && item.data.status !== 'disconnected');
    const wabas = [...new Set(integrations.map((item) => item.data.wabaId))];
    const templates = listCollection(`workspaces/${workspaceId}/templates`);
    for (const meta of templates.filter((item) => item.data.source === 'meta' && item.data.providerTemplateId && item.data.wabaId)) {
      const draftMatches = templates.filter((draft) => currentRecordMatches(draft, meta, meta.data.wabaId, wabas.length));
      if (draftMatches.length === 0) continue;
      if (draftMatches.length > 1) {
        skipped.push({ workspaceId, name: meta.data.name, language: meta.data.language, wabaId: meta.data.wabaId, reason: 'multiple matching local drafts', candidateDraftIds: draftMatches.map((draft) => draft.id) });
        continue;
      }
      const draft = draftMatches[0];
      actions.push({ workspaceId, workspaceName: workspace.data.name || '', wabaId: meta.data.wabaId, name: meta.data.name, language: meta.data.language, providerTemplateId: meta.data.providerTemplateId, canonicalDocumentId: draft.id, archivedDuplicateDocumentId: meta.id, draft, meta });
    }
  }

  const report = {
    mode: apply ? 'apply' : 'dry-run', projectId, workspacesScanned: workspaces.length,
    exactDuplicatePairs: actions.map(({ workspaceId, workspaceName, wabaId, name, language, providerTemplateId, canonicalDocumentId, archivedDuplicateDocumentId }) => ({ workspaceId, workspaceName, wabaId, name, language, providerTemplateId, canonicalDocumentId, archivedDuplicateDocumentId })),
    skippedAmbiguous: skipped,
    writesApplied: false,
  };

  if (apply) {
    for (const action of actions) {
      const { draft, meta, workspaceId, wabaId, providerTemplateId, name, language } = action;
      const currentLocal = request('GET', `${base}/${draft.path}`);
      const currentMeta = request('GET', `${base}/${meta.path}`);
      if (!currentLocal || !currentMeta) throw new Error(`A template changed after dry-run in workspace ${workspaceId}; stopped without applying the remaining changes.`);
      const local = decodeDocument(currentLocal);
      const remote = decodeDocument(currentMeta);
      if (local.source === 'meta' || local.name !== remote.name || local.language !== remote.language || remote.wabaId !== wabaId || remote.providerTemplateId !== providerTemplateId) {
        throw new Error(`The template identity changed after dry-run in workspace ${workspaceId}; stopped before modifying that pair.`);
      }
      const canonical = {
        id: draft.id, workspaceId, name, language,
        category: local.category || remote.category,
        bodyText: local.bodyText || remote.bodyText,
        headerText: local.headerText || remote.headerText || '',
        footerText: local.footerText || remote.footerText || '',
        status: remote.status || remote.providerApprovalStatus || 'PENDING',
        source: 'meta', wabaId, providerTemplateId,
        providerApprovalStatus: remote.providerApprovalStatus || remote.status || 'PENDING',
        rejectionReason: remote.rejectionReason || '',
        components: remote.components || [],
        createdBy: local.createdBy,
        createdAt: local.createdAt,
        updatedAt: new Date().toISOString(),
        bodyVariableExamples: local.bodyVariableExamples || remote.bodyVariableExamples || {},
        reconciledFromIds: [...new Set([...(Array.isArray(local.reconciledFromIds) ? local.reconciledFromIds : []), meta.id])].slice(-20),
      };
      const archiveId = safeId(`${workspaceId}:${wabaId}:${name}:${language}:${providerTemplateId}:${meta.id}`);
      request('PATCH', `${base}/workspaces/${workspaceId}/template_reconciliation_archives/${archiveId}`, {
        fields: {
          workspaceId: encodeValue(workspaceId), wabaId: encodeValue(wabaId), templateName: encodeValue(name), language: encodeValue(language),
          providerTemplateId: encodeValue(providerTemplateId), originalDocumentId: encodeValue(meta.id), canonicalDocumentId: encodeValue(draft.id),
          originalDocument: { mapValue: { fields: currentMeta.fields } }, archivedAt: encodeValue(new Date().toISOString()), reason: encodeValue('provider_template_reconciled'),
        },
      });
      updateDocument(draft.path, canonical, Object.keys(canonical));
      deleteDocument(meta.path);
    }
    report.writesApplied = actions.length > 0;
  } else {
    report.applyCommand = 'node scripts/reconcile-template-duplicates.mjs --apply';
  }

  if (verify) {
    const archiveChecks = [];
    const workspaceTemplateCounts = [];
    for (const workspace of workspaces) {
      const archives = listCollection(`workspaces/${workspace.id}/template_reconciliation_archives`);
      if (archives.length) {
        const templates = listCollection(`workspaces/${workspace.id}/templates`);
        workspaceTemplateCounts.push({
          workspaceId: workspace.id, workspaceName: workspace.data.name || '', totalTemplates: templates.length,
          metaTemplates: templates.filter((template) => template.data.source === 'meta').length,
          localDrafts: templates.filter((template) => template.data.source !== 'meta').length,
          metaTemplateIdentities: templates.filter((template) => template.data.source === 'meta').map((template) => ({
            documentId: template.id, name: template.data.name || '', language: template.data.language || '',
            status: template.data.status || '', providerTemplateIdPresent: Boolean(template.data.providerTemplateId),
          })),
        });
      }
      for (const archive of archives) {
        const canonicalId = String(archive.data.canonicalDocumentId || '');
        const originalId = String(archive.data.originalDocumentId || '');
        const canonical = canonicalId ? request('GET', `${base}/workspaces/${workspace.id}/templates/${canonicalId}`) : null;
        const original = originalId ? request('GET', `${base}/workspaces/${workspace.id}/templates/${originalId}`) : null;
        const canonicalData = decodeDocument(canonical);
        archiveChecks.push({
          workspaceId: workspace.id, archiveId: archive.id,
          canonicalDocumentId: canonicalId, originalDocumentId: originalId,
          canonicalIsMetaRecord: canonicalData.source === 'meta' && canonicalData.wabaId === archive.data.wabaId && canonicalData.providerTemplateId === archive.data.providerTemplateId,
          duplicateDocumentRemoved: original === null,
          originalSnapshotArchived: Boolean(archive.data.originalDocument),
        });
      }
    }
    report.archiveVerification = archiveChecks;
    report.archiveVerificationPassed = archiveChecks.every((item) => item.canonicalIsMetaRecord && item.duplicateDocumentRemoved && item.originalSnapshotArchived);
    report.workspaceTemplateCounts = workspaceTemplateCounts;
  }

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Template reconciliation failed.'}\n`);
  process.exitCode = 1;
}).finally(() => {
  try { unlinkSync(headerPath); } catch { /* token header file may not have been created */ }
});
