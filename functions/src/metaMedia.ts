export const MAX_WHATSAPP_MEDIA_BYTES = 10 * 1024 * 1024;

const MIME_BY_MESSAGE_TYPE: Record<string, Set<string>> = {
  image: new Set(['image/jpeg', 'image/png']),
  document: new Set(['application/pdf', 'text/plain', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']),
  audio: new Set(['audio/aac', 'audio/mp4', 'audio/mpeg', 'audio/amr', 'audio/ogg']),
  video: new Set(['video/mp4', 'video/3gpp']),
};

export function validateWhatsAppMedia(mimeType: string, size: number): string {
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_WHATSAPP_MEDIA_BYTES) throw new Error('Media must be between 1 byte and 10 MB.');
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  if (!Object.values(MIME_BY_MESSAGE_TYPE).some((types) => types.has(normalized))) throw new Error('This media type is not supported.');
  return normalized;
}

export function messageTypeForMime(mimeType: string): 'image' | 'audio' | 'video' | 'document' {
  const normalized = mimeType.toLowerCase();
  for (const [type, values] of Object.entries(MIME_BY_MESSAGE_TYPE)) if (values.has(normalized)) return type as 'image' | 'audio' | 'video' | 'document';
  throw new Error('Unsupported media type');
}

export function metaMediaPayload(type: string, mediaId: string, caption?: string) {
  if (!['image', 'audio', 'video', 'document'].includes(type) || !/^\d{1,128}$/.test(mediaId)) throw new Error('Invalid media payload');
  const asset: Record<string, string> = { id: mediaId };
  if (caption && (type === 'image' || type === 'video' || type === 'document')) asset.caption = caption.slice(0, 1024);
  return { [type]: asset };
}
