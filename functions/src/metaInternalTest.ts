export interface InternalMetaTestInput {
  wabaId: string;
  phoneNumberId: string;
  testPhoneNumber: string;
  allowedRecipients: string[];
  graphApiVersion?: string;
}

export interface InternalMetaPhoneDetails {
  id: string;
  display_phone_number?: string;
  verified_name?: string;
}

export const INTERNAL_META_TEST_CONFIG_PATH = 'meta_internal_test_configs/current';
export const INTERNAL_META_TEST_INTEGRATION_ID = 'internal_meta_test';

export function internalMetaTestDocumentPaths(workspaceId: string, integrationId = INTERNAL_META_TEST_INTEGRATION_ID) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId) || !/^[A-Za-z0-9_-]{1,128}$/.test(integrationId)) {
    throw new Error('Invalid internal Meta workspace binding');
  }
  return {
    config: INTERNAL_META_TEST_CONFIG_PATH,
    integration: `workspaces/${workspaceId}/integrations/${integrationId}`,
    privateCredentials: `workspaces/${workspaceId}/private_credentials/${integrationId}`,
    templates: `workspaces/${workspaceId}/templates`,
    messages: `workspaces/${workspaceId}/messages`,
    conversations: `workspaces/${workspaceId}/conversations`,
    webhookEvents: `workspaces/${workspaceId}/meta_webhook_events`,
  };
}

export interface InternalMetaWorkspaceConfigRecord {
  workspaceId?: unknown;
  integrationId?: unknown;
  wabaId?: unknown;
  phoneNumberId?: unknown;
  connectionStatus?: unknown;
}

export interface InternalMetaIntegrationRecord {
  id?: unknown;
  workspaceId?: unknown;
  provider?: unknown;
  mode?: unknown;
  status?: unknown;
  healthStatus?: unknown;
  wabaId?: unknown;
  phoneNumberId?: unknown;
  internalTestAccount?: unknown;
  assetValidationStatus?: unknown;
}

export interface InternalMetaCredentialRecord {
  wabaId?: unknown;
  phoneNumberId?: unknown;
  internalTestAccount?: unknown;
  usesPlatformTestCredential?: unknown;
}

export interface InternalMetaWorkspaceRecord {
  id?: unknown;
  isReviewWorkspace?: unknown;
  environmentMode?: unknown;
  status?: unknown;
}

export type InternalMetaBindingResult =
  | { connected: true; workspaceId: string; integrationId: string; wabaId: string; phoneNumberId: string }
  | { connected: false; reason: 'configuration_missing' | 'workspace_mismatch' | 'integration_mismatch' | 'asset_mismatch' | 'credential_mismatch' | 'not_verified' };

/** Resolve the one server-configured test workspace. A review flag alone is never a connection. */
export function resolveVerifiedInternalMetaBinding(
  config: InternalMetaWorkspaceConfigRecord,
  workspace: InternalMetaWorkspaceRecord,
  integration: InternalMetaIntegrationRecord,
  credentials: InternalMetaCredentialRecord,
): InternalMetaBindingResult {
  const workspaceId = typeof config.workspaceId === 'string' ? config.workspaceId : '';
  const integrationId = typeof config.integrationId === 'string' ? config.integrationId : '';
  const wabaId = typeof config.wabaId === 'string' ? config.wabaId : '';
  const phoneNumberId = typeof config.phoneNumberId === 'string' ? config.phoneNumberId : '';
  if (!workspaceId || integrationId !== INTERNAL_META_TEST_INTEGRATION_ID || !/^\d{1,64}$/.test(wabaId) || !/^\d{1,64}$/.test(phoneNumberId)) {
    return { connected: false, reason: 'configuration_missing' };
  }
  if (workspace.id !== workspaceId || workspace.isReviewWorkspace !== true || workspace.environmentMode !== 'test' || workspace.status !== 'active') {
    return { connected: false, reason: 'workspace_mismatch' };
  }
  if (integration.id !== integrationId || integration.workspaceId !== workspaceId || integration.provider !== 'whatsapp' ||
      integration.mode !== 'test' || integration.status !== 'connected' || integration.healthStatus !== 'healthy' ||
      integration.internalTestAccount !== true || integration.assetValidationStatus !== 'verified') {
    return { connected: false, reason: 'integration_mismatch' };
  }
  if (integration.wabaId !== wabaId || integration.phoneNumberId !== phoneNumberId ||
      credentials.wabaId !== wabaId || credentials.phoneNumberId !== phoneNumberId) {
    return { connected: false, reason: 'asset_mismatch' };
  }
  if (credentials.internalTestAccount !== true || credentials.usesPlatformTestCredential !== true) {
    return { connected: false, reason: 'credential_mismatch' };
  }
  if (config.connectionStatus !== 'verified') return { connected: false, reason: 'not_verified' };
  return { connected: true, workspaceId, integrationId, wabaId, phoneNumberId };
}

export function isCanonicalInternalMetaTestAsset(
  config: InternalMetaWorkspaceConfigRecord,
  workspaceId: string,
  integrationId: string,
  wabaId: string,
  phoneNumberId: string,
): boolean {
  return config.workspaceId === workspaceId && config.integrationId === integrationId &&
    integrationId === INTERNAL_META_TEST_INTEGRATION_ID && config.wabaId === wabaId && config.phoneNumberId === phoneNumberId;
}

export function internalMetaConfigMatchesDocuments(
  config: InternalMetaWorkspaceConfigRecord,
  integration: InternalMetaIntegrationRecord,
  credentials: InternalMetaCredentialRecord,
): boolean {
  const workspaceId = typeof config.workspaceId === 'string' ? config.workspaceId : '';
  const integrationId = typeof config.integrationId === 'string' ? config.integrationId : '';
  const wabaId = typeof config.wabaId === 'string' ? config.wabaId : '';
  const phoneNumberId = typeof config.phoneNumberId === 'string' ? config.phoneNumberId : '';
  return Boolean(workspaceId && integrationId === INTERNAL_META_TEST_INTEGRATION_ID && wabaId && phoneNumberId &&
    integration.id === integrationId && integration.workspaceId === workspaceId && integration.provider === 'whatsapp' && integration.mode === 'test' &&
    integration.wabaId === wabaId && integration.phoneNumberId === phoneNumberId &&
    credentials.wabaId === wabaId && credentials.phoneNumberId === phoneNumberId &&
    credentials.internalTestAccount === true && credentials.usesPlatformTestCredential === true);
}

export function resolveInternalMetaWebhookTarget(
  config: InternalMetaWorkspaceConfigRecord,
  workspace: InternalMetaWorkspaceRecord,
  integration: InternalMetaIntegrationRecord,
  credentials: InternalMetaCredentialRecord,
  event: { wabaId: string; phoneNumberId: string },
): string | null {
  if (!isCanonicalInternalMetaTestAsset(config, String(config.workspaceId || ''), INTERNAL_META_TEST_INTEGRATION_ID, event.wabaId, event.phoneNumberId)) return null;
  const binding = resolveVerifiedInternalMetaBinding(config, workspace, integration, credentials);
  return binding.connected ? binding.workspaceId : null;
}

export function normalizeE164(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Phone number must be text');
  const normalized = value.trim().replace(/[ ()-]/g, '');
  if (!/^\+[1-9]\d{7,14}$/.test(normalized)) throw new Error('Use an international phone number in E.164 format');
  return normalized;
}

export function validateInternalMetaAssetMembership(
  expectedWabaId: string,
  requestedPhoneNumberId: string,
  returnedWabaId: unknown,
  phoneNumbers: InternalMetaPhoneDetails[],
): { verifiedPhoneNumber: string; verifiedPhoneName: string } {
  if (returnedWabaId !== expectedWabaId) {
    throw Object.assign(new Error('WABA mismatch'), { status: 400, metaCode: 'WABA_ID_MISMATCH' });
  }
  const phone = phoneNumbers.find((item) => item.id === requestedPhoneNumberId);
  if (!phone) throw Object.assign(new Error('Phone number mismatch'), { status: 400, metaCode: 'PHONE_NUMBER_NOT_IN_WABA' });
  const verifiedPhoneNumber = typeof phone.display_phone_number === 'string' ? normalizeE164(phone.display_phone_number) : '';
  if (!verifiedPhoneNumber) throw Object.assign(new Error('Meta did not return a sender number'), { status: 422, metaCode: 'SENDER_NUMBER_MISSING' });
  return { verifiedPhoneNumber, verifiedPhoneName: typeof phone.verified_name === 'string' ? phone.verified_name : '' };
}

export function validateInternalMetaTestInput(value: unknown): InternalMetaTestInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid internal Meta test configuration');
  const input = value as Record<string, unknown>;
  const wabaId = typeof input.wabaId === 'string' ? input.wabaId.trim() : '';
  const phoneNumberId = typeof input.phoneNumberId === 'string' ? input.phoneNumberId.trim() : '';
  const graphApiVersion = typeof input.graphApiVersion === 'string' ? input.graphApiVersion.trim() : 'v22.0';
  if (!/^\d{1,64}$/.test(wabaId) || !/^\d{1,64}$/.test(phoneNumberId)) throw new Error('WABA ID and phone number ID must be numeric Meta IDs');
  if (!/^v\d+\.\d+$/.test(graphApiVersion)) throw new Error('Graph API version is invalid');
  if (!Array.isArray(input.allowedRecipients) || input.allowedRecipients.length < 1 || input.allowedRecipients.length > 20) {
    throw new Error('Add between one and twenty authorized test recipients');
  }
  const allowedRecipients = [...new Set(input.allowedRecipients.map(normalizeE164))];
  if (allowedRecipients.length !== input.allowedRecipients.length) throw new Error('Authorized test recipients must be unique');
  return {
    wabaId,
    phoneNumberId,
    testPhoneNumber: normalizeE164(input.testPhoneNumber),
    allowedRecipients,
    graphApiVersion,
  };
}

export interface SanitizedMetaError {
  httpStatus: number | null;
  metaCode: string | null;
  metaSubcode: string | null;
  errorType: string | null;
  category: string;
  stage: string | null;
  message: string;
}

export function sanitizeMetaError(error: unknown, sensitiveValues: string[] = []): SanitizedMetaError {
  const source = error && typeof error === 'object' ? error as Record<string, unknown> : {};
  const status = Number(source.status);
  const rawCode = source.metaCode;
  const metaCode = typeof rawCode === 'number' && Number.isFinite(rawCode)
    ? String(rawCode)
    : typeof rawCode === 'string' && /^[A-Z0-9_-]{1,40}$/i.test(rawCode) ? rawCode : null;
  const rawSubcode = source.metaSubcode;
  const metaSubcode = typeof rawSubcode === 'number' && Number.isFinite(rawSubcode)
    ? String(rawSubcode)
    : typeof rawSubcode === 'string' && /^\d{1,12}$/.test(rawSubcode) ? rawSubcode : null;
  const rawType = source.metaType;
  const errorType = typeof rawType === 'string' && /^[A-Za-z0-9_ -]{1,60}$/.test(rawType) ? rawType : null;
  const stage = typeof source.metaStage === 'string' && /^[a-z0-9_-]{1,60}$/i.test(source.metaStage) ? source.metaStage : null;
  const numericCode = Number(metaCode);
  let category = 'meta_api_error';
  if (metaCode === 'WABA_ID_MISMATCH' || metaCode === 'PHONE_NUMBER_NOT_IN_WABA' || metaCode === 'TEST_PHONE_NUMBER_MISMATCH') {
    category = 'asset_mismatch';
  } else if (metaCode === 'MISSING_WHATSAPP_PERMISSION') {
    category = 'insufficient_permissions';
  } else if (numericCode === 190 && metaSubcode === '463') {
    category = 'credential_expired';
  } else if (numericCode === 190) {
    category = 'authentication_failed';
  } else if (numericCode === 10 || numericCode === 200 || status === 403) {
    category = 'insufficient_permissions';
  } else if (numericCode === 100 || numericCode === 803) {
    category = 'asset_invalid_or_inaccessible';
  } else if (status >= 500 && status <= 599) {
    category = 'meta_service_error';
  } else if (!metaCode && !Number.isInteger(status)) {
    category = 'network_error';
  }
  let message = typeof source.message === 'string' ? source.message : 'Meta API request failed.';
  for (const value of sensitiveValues) {
    if (value.length >= 6) message = message.replaceAll(value, '[redacted]');
  }
  message = message
    .replace(/\b((?:access_token|appsecret_proof|client_secret|client_access_token))\s*[:=]\s*[^\s&,;]+/gi, '$1=[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [redacted]')
    .replace(/\bEAA[A-Za-z0-9_-]{20,}\b/g, '[redacted token]')
    .replace(/([?&](?:access_token|appsecret_proof|client_secret)=)[^&\s]+/gi, '$1[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 500) || 'Meta API request failed.';
  return {
    httpStatus: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
    metaCode,
    metaSubcode,
    errorType,
    category,
    stage,
    message,
  };
}

export function extractGrantedPermissions(value: unknown): string[] {
  if (!value || typeof value !== 'object' || !Array.isArray((value as Record<string, unknown>).data)) return [];
  const allowed = new Set(['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging']);
  return [...new Set(((value as { data: unknown[] }).data).flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const item = entry as Record<string, unknown>;
    return typeof item.permission === 'string' && allowed.has(item.permission) && item.status === 'granted' ? [item.permission] : [];
  }))].sort();
}

export function maskE164(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.length < 5 ? '••••' : `+••••••${digits.slice(-4)}`;
}
