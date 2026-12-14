import { createHmac, timingSafeEqual } from 'node:crypto';
import { getQuoteConfig } from './_airtable.js';

const tokenLifetimeMs = 60 * 60 * 1000;
export const maxSnapshotBytes = 600 * 1024;

export function snapshotImageField() {
  return process.env.AIRTABLE_PUBLIC_PLAN_IMAGE_FIELD || 'Public 3D Image';
}

function secret() {
  return process.env.PLAN_SNAPSHOT_SECRET || process.env.AIRTABLE_TOKEN || '';
}

function sign(message) {
  return createHmac('sha256', secret()).update(`plan-snapshot:${message}`).digest('base64url');
}

export function createSnapshotToken(recordId, quoteId, now = Date.now()) {
  if (!secret()) return '';
  return `${now}.${sign(`${recordId}:${quoteId}:${now}`)}`;
}

export function verifySnapshotToken(token, recordId, quoteId, now = Date.now()) {
  const [issuedText, signature = ''] = String(token || '').split('.');
  const issued = Number(issuedText);
  if (!secret() || !Number.isSafeInteger(issued) || now - issued > tokenLifetimeMs || issued - now > 60000) return false;
  const expected = Buffer.from(sign(`${recordId}:${quoteId}:${issued}`));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function snapshotContentType(buffer) {
  if (buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buffer.length > 8 && buffer[0] === 0x89 && buffer.toString('ascii', 1, 4) === 'PNG') return 'image/png';
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  return '';
}

export async function fetchQuoteRecordImage(recordId) {
  const config = getQuoteConfig();
  if (!config) throw new Error('Missing Airtable quote configuration');
  const url = new URL(`https://api.airtable.com/v0/${config.baseId}/${encodeURIComponent(config.tableName)}/${recordId}`);
  url.searchParams.append('fields[]', snapshotImageField());
  url.searchParams.append('fields[]', process.env.AIRTABLE_QUOTES_ID_FIELD || 'Quote ID');
  const response = await fetch(url, { headers: { Authorization: `Bearer ${config.token}` } });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(`Quote lookup returned ${response.status} ${detail?.error?.type || ''}`.trim());
  }
  const { fields = {} } = await response.json();
  return { quoteId: fields[process.env.AIRTABLE_QUOTES_ID_FIELD || 'Quote ID'], images: fields[snapshotImageField()] || [] };
}

export async function uploadSnapshotToAirtable(recordId, quoteId, buffer, contentType) {
  const config = getQuoteConfig();
  if (!config) throw new Error('Missing Airtable quote configuration');
  const extension = contentType.split('/')[1].replace('jpeg', 'jpg');
  const response = await fetch(`https://content.airtable.com/v0/${config.baseId}/${recordId}/${encodeURIComponent(snapshotImageField())}/uploadAttachment`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contentType, filename: `plan-${quoteId}.${extension}`, file: buffer.toString('base64') }),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(`Airtable image upload returned ${response.status} ${detail?.error?.type || ''}`.trim());
  }
}
