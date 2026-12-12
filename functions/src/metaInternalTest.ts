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

export function sanitizeMetaError(error: unknown): { httpStatus: number | null; metaCode: string | null; message: string } {
  const source = error && typeof error === 'object' ? error as Record<string, unknown> : {};
  const status = Number(source.status);
  const rawCode = source.metaCode;
  const metaCode = typeof rawCode === 'number' && Number.isFinite(rawCode)
    ? String(rawCode)
    : typeof rawCode === 'string' && /^[A-Z0-9_-]{1,40}$/i.test(rawCode) ? rawCode : null;
  return {
    httpStatus: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
    metaCode,
    message: 'Meta API request failed. Review the connection, permissions, and test asset configuration.',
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
