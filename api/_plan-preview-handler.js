import { fetchPublishedPlanRecords, sendJson } from './_airtable.js';
import { fetchQuoteRecordImage, maxSnapshotBytes, snapshotContentType, uploadSnapshotToAirtable, verifySnapshotToken } from './_plan-snapshot.js';

const planIdPattern = /^(?:CWQ-[A-Z0-9-]{6,40}|\d{8}-\d{3}|\d{6,20})$/;

async function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > limit) reject(new Error('too_large'));
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

async function saveSnapshot(req, res) {
  let input;
  try {
    input = JSON.parse(await readBody(req, Math.ceil(maxSnapshotBytes * 1.4) + 2000) || '{}');
  } catch {
    sendJson(res, 413, { error: 'Snapshot rejected' });
    return;
  }
  const { recordId, quoteId, token, image } = input || {};
  if (!/^rec[A-Za-z0-9]{14}$/.test(recordId || '') || !planIdPattern.test(quoteId || '') || !verifySnapshotToken(token, recordId, quoteId)) {
    sendJson(res, 403, { error: 'Snapshot not allowed' });
    return;
  }
  const buffer = Buffer.from(String(image || '').replace(/^data:[^,]*,/, ''), 'base64');
  const contentType = snapshotContentType(buffer);
  if (!contentType || buffer.length > maxSnapshotBytes) {
    sendJson(res, 400, { error: 'Snapshot must be a WebP, PNG or JPEG image under 600 KB' });
    return;
  }
  const record = await fetchQuoteRecordImage(recordId);
  if (record.quoteId !== quoteId) {
    sendJson(res, 403, { error: 'Snapshot not allowed' });
    return;
  }
  if (record.images.length) {
    sendJson(res, 200, { ok: true, skipped: 'already_saved' });
    return;
  }
  await uploadSnapshotToAirtable(recordId, quoteId, buffer, contentType);
  sendJson(res, 200, { ok: true });
}

async function serveSnapshot(req, res) {
  const id = new URL(req.url, 'http://localhost').searchParams.get('snapshot')?.toUpperCase() || '';
  const approvalField = process.env.AIRTABLE_PUBLIC_PLAN_APPROVAL_FIELD;
  const image = planIdPattern.test(id) && approvalField
    ? (await fetchPublishedPlanRecords({ approvalField, planId: id })).records[0]?.previewImage
    : null;
  if (!image?.url) {
    res.statusCode = 404;
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.end('Not found');
    return;
  }
  const upstream = await fetch(image.url);
  if (!upstream.ok) throw new Error(`Snapshot download returned ${upstream.status}`);
  const buffer = Buffer.from(await upstream.arrayBuffer());
  res.statusCode = 200;
  res.setHeader('Content-Type', snapshotContentType(buffer) || 'application/octet-stream');
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=31536000, immutable');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.end(buffer);
}

export default async function planSnapshotHandler(req, res) {
  try {
    if (req.method === 'POST') await saveSnapshot(req, res);
    else if (req.method === 'GET' || req.method === 'HEAD') await serveSnapshot(req, res);
    else sendJson(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    if (error.message === 'too_large') sendJson(res, 413, { error: 'Snapshot rejected' });
    else {
      console.error('Plan snapshot failed', error.message);
      sendJson(res, 502, { error: 'Snapshot unavailable', reason: /^(Quote lookup|Airtable image upload|Snapshot download|Missing Airtable)/.test(error.message) ? error.message : 'unexpected' });
    }
  }
}
