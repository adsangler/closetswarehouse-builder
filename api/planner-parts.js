import { fetchAirtableRecords, sendJson } from './_airtable.js';
import { fetchActiveShopifyProductHandles } from './_shopify.js';
import { buildResolvedParts } from './_part-pricing.js';

const allowedPatterns = [
  /^FI-3-(84|96)-W$/i,
  /^BR-12-14-W$/i,
  /^WLB-S-1$/i,
  /^SH-(18|21|24|30)-14-W$/i,
  /^TKK-21-5-W$/i,
  /^RK-(18|24|30)-S$/i,
  /^PIN-20-S$/i,
  /^CAMKIT-10-W$/i,
  /^DRK-(24|30)-5-13-W$/i,
  /^DRK-(24|30)-10-13-W$/i,
];

function textField(fields, names) {
  for (const name of names) {
    const value = fields?.[name];
    if (Array.isArray(value) ? value[0] : value) return String(Array.isArray(value) ? value[0] : value).trim();
  }
  return '';
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const [parts, components, partComponents, published] = await Promise.all([
      fetchAirtableRecords('parts'),
      fetchAirtableRecords('components'),
      fetchAirtableRecords('partComponents'),
      fetchActiveShopifyProductHandles().catch(() => null),
    ]);
    const records = buildResolvedParts({ parts, components, partComponents })
      .filter((record) => allowedPatterns.some((pattern) => pattern.test(record.resolved.sku)))
      .map((record) => ({
        id: record.id,
        sku: record.resolved.sku,
        name: record.resolved.name,
        price: record.resolved.price,
        shopifyHandle: textField(record.fields, ['shopify_handle', 'Shopify Handle']) || record.resolved.sku.toLowerCase(),
        status: textField(record.fields, ['Status']) || 'active',
      }));
    for (const part of records) {
      if (part.sku === 'SH-21-14-W' || part.sku === 'TKK-21-5-W') {
        part.shopifyActive = Boolean(published?.has(part.shopifyHandle.toLowerCase()));
      }
    }
    sendJson(res, 200, { records });
  } catch (error) {
    sendJson(res, 502, { error: error.message });
  }
}
