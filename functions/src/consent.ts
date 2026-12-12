function consentTimestamp(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') return Date.parse(value);
  if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    const date = value.toDate();
    return date instanceof Date ? date.getTime() : Number.NaN;
  }
  return Number.NaN;
}

export function hasCurrentWhatsAppConsent(contact: Record<string, unknown>, now = Date.now()): boolean {
  const timestamp = consentTimestamp(contact.consentAt);
  return contact.optInStatus === 'opted_in' && contact.consentStatus === 'opted_in' &&
    Number.isFinite(timestamp) && timestamp <= now &&
    typeof contact.consentSource === 'string' && contact.consentSource.trim().length >= 2 &&
    typeof contact.consentPurpose === 'string' && contact.consentPurpose.trim().length >= 2 &&
    typeof contact.consentEvidenceReference === 'string' && contact.consentEvidenceReference.trim().length >= 2 &&
    typeof contact.consentRecordedByUid === 'string' && contact.consentRecordedByUid.length >= 1 &&
    !contact.consentWithdrawnAt;
}
