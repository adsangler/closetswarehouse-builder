import { pantryLayout } from '../src/pantry.js';
import { filterUtmParameters } from '../src/quoteUtm.js';
import { validateExtraPartQuantities } from '../src/extraPartQuantities.js';
import { publicEstimate, quoteCreatedAt } from '../src/estimateValidity.js';
import { encodePlanPayload, decodePlanPayload } from '../src/planUrls.js';
const fallbackByCode = {
  LH: 225,
  DH: 245,
  HS: 260,
  S3D: 545,
  H3D: 560,
  S2D: 450,
  S7: 275,
  S8: 315,
};

const allowedCodes = new Set([...Object.keys(fallbackByCode), 'FR', 'PN', 'PN2D']);
const allowedWidthsByCode = {
  FR: new Set([18, 24, 30]),
  LH: new Set([18, 24, 30]),
  DH: new Set([18, 24, 30]),
  HS: new Set([18, 24, 30]),
  S3D: new Set([24, 30]),
  H3D: new Set([24, 30]),
  S2D: new Set([24, 30]),
  PN: new Set([18, 21, 24, 30]),
  PN2D: new Set([24]),
  S7: new Set([18, 21, 24, 30]),
  S8: new Set([18, 21, 24, 30]),
};
const towerNames = {
  PN: 'Pantry',
  PN2D: 'Pantry & 2 Slim Drawers',
  FR: 'Frame Only',
  LH: 'Long Hang',
  DH: 'Double Hang',
  HS: 'Hang & Shelves',
  S3D: 'Shelves & 3 Drawers',
  H3D: 'Hang & 3 Drawers',
  S2D: 'Shelves & 2 Drawers',
  S7: '7-Shelf',
  S8: '8-Shelf',
};

function cleanText(value, maxLength = 120) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function cleanEmail(value) {
  return cleanText(value, 254).toLowerCase();
}

function cleanUrl(value) {
  const text = cleanText(value, 90000);

  if (!/^https?:\/\//i.test(text)) {
    return '';
  }

  try {
    const url = new URL(text);
    const allowedHosts = new Set([
      'localhost',
      '127.0.0.1',
      'closetswarehouse.com',
      'www.closetswarehouse.com',
      'closetswarehouse-builder.vercel.app',
    ]);

    return allowedHosts.has(url.hostname) ? text : '';
  } catch {
    return '';
  }
}

function cleanNumber(value) {
  const number = Number(value);

  return Number.isFinite(number) ? number : 0;
}

function getModuleLabel(code, rawLabel) {
  const label = cleanText(rawLabel, 80).replace(/\s+\d+(?:\.\d+)?\"?$/g, '');
  return towerNames[code] || (label && !/^[A-Z0-9]+$/.test(label) ? label : 'Closet tower');
}

function cleanModule(module = {}, index = 0) {
  const code = cleanText(module.code, 12).toUpperCase();
  const width = cleanNumber(module.width);
  const allowedWidths = allowedWidthsByCode[code];

  if (!allowedCodes.has(code) || !allowedWidths?.has(width)) {
    return null;
  }

  const label = getModuleLabel(code, module.label || module.name);

  return {
    ...(module.wall ? { wall: cleanText(module.wall, 20) } : {}),
    index: Number.isInteger(module.index) ? module.index : index,
    code,
    ...([72,84,96].includes(Number(module.height)) ? {height:Number(module.height)} : {}),
    width,
    label,
    ...(([84,96].includes(Number(module.height)) || code === 'PN2D') && Number.isInteger(module.additions?.shelves) &&
      module.additions.shelves >= 0 && module.additions.shelves <= 99 && Array.isArray(module.additions.drawers) &&
      module.additions.drawers.length <= 20 && module.additions.drawers.every(h => h === 6 || h === 10)
      ? {additions:{shelves:module.additions.shelves,drawers:module.additions.drawers}} : {}),
    ...(code==='PN' && pantryLayout(module.pantry,width) ? {pantry:{shelves:module.pantry.shelves, drawers:module.pantry.drawers}} : {}),
    displayName: `${label} / ${width}" bay`,
  };
}

function cleanDrawings(drawings) {
  if (!Array.isArray(drawings)) return [];

  return drawings.slice(0, 8).map((drawing) => {
    const dataUrl = String(drawing?.dataUrl || '');
    if (!dataUrl.startsWith('data:image/svg+xml;charset=utf-8,') || dataUrl.length > 150000) return null;
    return {
      title: cleanText(drawing?.title || 'Plan drawing', 80),
      dataUrl,
    };
  }).filter(Boolean);
}

function cleanMaterials(materials) {
  if (!Array.isArray(materials)) return [];

  return materials.slice(0, 200).map((part) => {
    const quantity = cleanNumber(part?.quantity);
    if (!(quantity > 0)) return null;

    return {
      category: cleanText(part?.category || 'Parts', 40),
      sku: cleanText(part?.sku, 80),
      name: cleanText(part?.name || part?.label || 'Part', 140),
      quantity,
      details: cleanText(part?.details, 300),
    };
  }).filter(Boolean);
}

function estimateModules(modules) {
  // Require catalog prices for bays without a matching fallback.
  if (modules.some((module) => module.width === 21 || !fallbackByCode[module.code])) return 0;
  const groups = new Map();

  modules.forEach((module) => {
    const key = module.wall || 'reach-in';
    const group = groups.get(key) || [];
    group.push(module);
    groups.set(key, group);
  });

  let total = 0;

  groups.forEach((group) => {
    const baseTotal = group.reduce((sum, module) => sum + (fallbackByCode[module.code] || 275), 0);
    const sharedPanelCredit = Math.max(0, group.length - 1) * 32;
    total += Math.max(0, baseTotal - sharedPanelCredit);
  });

  return Number(total.toFixed(2));
}

export function normalizeQuoteSubmission(rawQuote = {}, { quoteId, submittedAt } = {}) {
  const modules = (Array.isArray(rawQuote.modules) ? rawQuote.modules : [])
    .map(cleanModule)
    .filter(Boolean);
  const clientEstimatedPrice = cleanNumber(rawQuote.estimatedPrice);
  const serverEstimatedPrice = estimateModules(modules);
  const estimatedPrice = clientEstimatedPrice > 0 ? clientEstimatedPrice : serverEstimatedPrice;

  return {
    ...rawQuote,
    quoteId,
    submittedAt,
    utmParameters: filterUtmParameters(rawQuote.utmParameters),
    customer: {
      firstName: cleanText(rawQuote.customer?.firstName, 80),
      lastName: cleanText(rawQuote.customer?.lastName, 80),
      email: cleanEmail(rawQuote.customer?.email),
      phone: cleanText(rawQuote.customer?.phone, 40),
    },
    roomName: cleanText(rawQuote.roomName || rawQuote.room?.roomName, 120),
    marketingConsent: rawQuote.marketingConsent === true,
    planType: cleanText(rawQuote.planType || rawQuote.internalType || 'closet plan', 40),
    internalType: cleanText(rawQuote.internalType || rawQuote.planType || 'closet plan', 80),
    planUrl: cleanUrl(rawQuote.planUrl),
    drawings: cleanDrawings(rawQuote.drawings),
    modules,
    materials: cleanMaterials(rawQuote.materials),
    invalidShelfWidth: Array.isArray(rawQuote.modules) && rawQuote.modules.some(
      (module) => Number(module.width) === 21 && !allowedWidthsByCode[cleanText(module.code).toUpperCase()]?.has(21),
    ),
    extraPartQuantityValidationError: validateQuoteExtraParts(rawQuote),
    estimatedPrice,
    clientEstimatedPrice,
    serverEstimatedPrice,
    pricingSource: clientEstimatedPrice > 0 ? 'planner-estimate' : 'server-fallback',
    signature: cleanText(rawQuote.signature, 500),
  };
}

function validateQuoteExtraParts(quote) {
  const directError = validateExtraPartQuantities(quote.extraParts);
  if (directError) return directError;
  const materialError = validateExtraPartQuantities((Array.isArray(quote.materials) ? quote.materials : []).filter(part => /^added\s*parts$/i.test(String(part?.category || '').trim())));
  if (materialError) return materialError;
  try {
    const encoded = new URL(quote.planUrl).searchParams.get('plan');
    if (encoded) return validateExtraPartQuantities(decodePlanPayload(encoded).extraParts);
  } catch { /* Existing URL validation handles absent or malformed URLs. */ }
  return '';
}

export function validateNormalizedQuote(quote) {
  if (quote.invalidShelfWidth) return '21-inch bays are available for shelving only.';
  const quantityError = quote.extraPartQuantityValidationError || validateQuoteExtraParts(quote);
  if (quantityError) return quantityError;
  if (!quote.customer?.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(quote.customer.email)) {
    return 'A valid email is required.';
  }

  if (!quote.modules?.length) {
    return 'At least one closet tower is required.';
  }

  if (!(Number(quote.estimatedPrice) > 0)) {
    return 'We could not calculate this plan price from the live catalog. Please adjust the layout or try again.';
  }

  return '';
}

export function attachQuoteReferenceToPlanUrl(planUrl, quoteId) {
  if (!planUrl || !quoteId) return planUrl || '';

  try {
    const url = new URL(planUrl);
    url.searchParams.set('estimate', '1');
    url.searchParams.set('quote', quoteId);
    const encoded = url.searchParams.get('plan');
    if (encoded) {
      const plan = decodePlanPayload(encoded);
      if (plan.savedEstimate) {
        plan.savedEstimate = { ...publicEstimate(plan.savedEstimate), createdAt: quoteCreatedAt(quoteId) };
        url.searchParams.set('plan', encodePlanPayload(plan));
      }
    }
    return cleanUrl(url.toString());
  } catch {
    return planUrl;
  }
}
