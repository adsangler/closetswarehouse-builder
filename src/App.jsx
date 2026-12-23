import { panelHeight, towerHeight as getTowerHeight } from './reachInHeights.js';
import { AvailableProducts, PantryOptions, PantryTowerParts, RoomDisclosure, PantryEditor, usePantryParts } from './PantryEditor.jsx';
import { fitPantry, emptyPantry } from './pantry.js';
import { addedPartsSummary } from './addedPartsSummary.js';
import { getReachInStart } from './wallAlignment.js';
import { startPlanSnapshot } from './planSnapshot.js';
import { bridgeBracketQuantity, bridgeBracketSku, isPositiveWholeQuantity, maxExtraPartQuantity, validateExtraPartQuantities } from './extraPartQuantities.js';
import PlanDetailsFields from './PlanDetailsFields';
import PriceValidity from './PriceValidity.jsx';
import { trackPlannerEvent } from './analytics.js';
import { captureQuoteUtm } from './quoteUtm.js';
import { buildTowerLayout } from './towerLayout.js';
import { aggregatePartsBySku, buildPickList, pickListGroups, comparePickParts } from './pickList.js';
import { buildDetailedReachInParts } from './partList.js';
import { encodePlanPayload, decodePlanPayload, persistSavedPlanReference } from './planUrls.js';
import { fitReachInCamera } from './reachInCamera.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { ContactShadows, Edges, OrbitControls, RoundedBox } from '@react-three/drei';
import { Pathtracer } from '@react-three/gpu-pathtracer';
import { ACESFilmicToneMapping, PCFSoftShadowMap, SRGBColorSpace, Shape } from 'three';
import { getPlannerContact, hasPlannerContact, rememberPlannerContact } from './contactSession';
import { reportUserVisibleError } from './userErrorLog';

const storefrontBaseUrl = 'https://closetswarehouse.com';
const consultationUrl = `${storefrontBaseUrl}/pages/free-closets-design-consultation`;
const contactUrl = `${storefrontBaseUrl}/pages/contact`;
const phoneDisplay = '(954) 247-8032';
const phoneHref = 'tel:+19542478032';

function getProductUrl(handle) {
  const shopifyHandle = String(handle || '').trim().toLowerCase();
  return shopifyHandle ? `${storefrontBaseUrl}/products/${shopifyHandle}` : '';
}

function ConsultationCta({ compact = false }) {
  return (
    <a
      href={consultationUrl}
      target="_top"
      className={`rounded bg-stone-950 px-3 py-2 text-sm font-bold text-white hover:bg-stone-800 ${compact ? 'text-xs sm:text-sm' : ''}`}
    >
      Need help? Schedule a free design consultation
    </a>
  );
}

function buildQuoteContactUrl(quoteId, intent = 'contact') {
  const url = new URL(contactUrl);
  const reference = String(quoteId || '').trim();

  if (reference) {
    url.searchParams.set('quote', reference);
    url.searchParams.set('plan_reference', reference);
    url.searchParams.set('contact[body]', `Plan reference: ${reference}`);
  }

  url.searchParams.set('contact_method', intent);
  return url.toString();
}

function SavedPlanActions({ quoteId, roomName, planType = 'Closet plan' }) {
  return (
    <div className="rounded border border-emerald-200 bg-emerald-50 p-3">
      <p className="text-sm font-bold text-emerald-800">
        Saved. Plan ID {quoteId}{roomName && ` — ${roomName}`}. Print this page for future reference, or reopen it later from the Your plans section using the email and phone you entered.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <button type="button" onClick={() => window.print()} className="rounded bg-emerald-700 px-3 py-2 text-center text-sm font-bold text-white hover:bg-emerald-800">
          Print reference
        </button>
        <a href={phoneHref} target="_top" className="rounded bg-stone-950 px-3 py-2 text-center text-sm font-bold text-white hover:bg-stone-800">
          Call To Purchase this plan {phoneDisplay}
        </a>
        <a href={buildQuoteContactUrl(quoteId, 'contact')} target="_top" className="rounded bg-brand-orange px-3 py-2 text-center text-sm font-bold text-white hover:bg-orange-700">
          Contact us about this plan
        </a>
      </div>
    </div>
  );
}

function PrintablePlanReference({ quoteId, roomName, planType = 'Closet plan' }) {
  if (!quoteId) {
    return null;
  }

  return (
    <section className="print-plan-reference rounded border border-stone-300 bg-white p-4">
      <p className="text-xs font-bold uppercase text-brand-orange">Closets Warehouse</p>
      <h2 className="mt-1 text-xl font-bold text-stone-950">{planType}</h2>
      <p className="mt-2 text-base font-bold text-stone-950">Plan ID: {quoteId}{roomName && ` — ${roomName}`}</p>
    </section>
  );
}

const fallbackKit = {
  source: 'fallback',
  handle: 'H3D-S8-51-96-14-W',
  title: 'K12-K14 Hang & Drawers + 8-Shelf',
  kitId: 'K12-K14',
  height: 96,
  assembledWidth: 50.25,
  requiredWidth: 52.25,
  price: 0,
  productUrl: getProductUrl('h3d-s8-51-96-14-w'),
  towerSpecs: [
    { code: 'H3D', width: 24, label: 'K12 H3D' },
    { code: 'S8', width: 24, label: 'K14 S8' },
  ],
};

const depth = 14;
const panelThickness = 0.75;
const toeKickHeight = 5;
const drawerSideOverlay = panelThickness / 2 - 1 / 16;
const drawerPullLength = 5;
const drawerPullHeight = 0.5;
const drawerPullProjection = 1.4;
const frontDrillLineZ = depth / 2 - 1.1;
const panelMaterial = {
  color: '#fffdf7',
  roughness: 0.68,
  metalness: 0,
};
const edgeMaterial = {
  color: '#f4f1e9',
  roughness: 0.78,
  metalness: 0,
};
const photoToeKickMaterial = {
  color: '#dedad0',
  roughness: 0.68,
  metalness: 0,
};
const photoPanelMaterial = {
  color: '#fbfaf4',
  roughness: 0.42,
  metalness: 0,
  clearcoat: 0.18,
  clearcoatRoughness: 0.7,
};
const photoDrawerMaterial = {
  color: '#fffdf7',
  roughness: 0.38,
  metalness: 0,
  clearcoat: 0.22,
  clearcoatRoughness: 0.62,
};

const towerNames = {
  PN2D: 'Pantry & 2 Slim Drawers',
  PN: 'Pantry',
  FR: 'Frame Only',
  LH: 'Long Hang',
  DH: 'Double Hang',
  HS: 'Hang & Shelves',
  S3D: 'Shelves & 3 Drawer',
  H3D: 'Hang & 3 Drawer',
  S2D: 'Shelves & 2 Drawer',
  S7: '7-Shelf',
  S8: '8-Shelf',
  S9: '8-Shelf',
};

const plannerConfigs = [
  { code: 'PN2D', title: 'Pantry + 2 Slim Drawers', note: '72-inch height, 24-inch bay, two included slim drawers' },
  { code: 'PN', title: 'Pantry', note: '72-inch height, two fixed and two adjustable shelves' },
  { code: 'LH', title: 'Long Hang', note: 'Dresses, coats, long hanging' },
  { code: 'DH', title: 'Double Hang', note: 'Two rods for shirts and pants' },
  { code: 'HS', title: 'Hang + Shelves', note: 'Hanging with lower shelves' },
  { code: 'S3D', title: 'Shelves + 3 Drawers', note: 'Drawers with shelf storage' },
  { code: 'H3D', title: 'Hang + 3 Drawers', note: 'Short hang over drawers' },
  { code: 'S2D', title: 'Shelves + 2 Drawers', note: 'Two drawers with shelves' },
  { code: 'SHELF', title: 'Shelf Tower', note: 'Even shelf levels' },
  { code: 'FR', title: 'Frame Only', note: 'Fixed top and center, adjustable bottom' },
];

const reachInDoorTypes = [
  { value: 'regular', label: 'No door / regular' },
  { value: 'bifold', label: 'Bi-fold' },
  { value: 'sliding', label: 'Sliding' },
];

const towerCodePattern = /^(PN2D|PN|FR|LH|DH|HS|S3D|3DS|H3D|3DH|S2D|2DS|S7|S8|S9)$/;
const widthTokenPattern = /^(18|21|24|30)$/;
const singleTowerWidthTokenMap = {
  20: 18,
  23: 21,
  26: 24,
  32: 30,
};

function normalizeHandle(value) {
  return String(value || '').toUpperCase();
}

function money(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? `$${number.toFixed(2)}` : '';
}

function normalizePrice(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function formatInches(value, precision = 2) {
  const number = Number(value) || 0;
  const decimals = number % 1 === 0 ? 0 : precision;
  return `${number.toFixed(decimals)}"`;
}

function getShopifyHandle(fields, sku) {
  return String(fields.shopify_handle || sku || '')
    .trim()
    .toLowerCase();
}

function getShelfCodeForHeight(height) {
  return Number(height) >= 96 ? 'S8' : 'S7';
}

function normalizeTowerCode(code) {
  const normalizedCode = String(code || '').toUpperCase();
  const aliases = {
    '3DS': 'S3D',
    '3DH': 'H3D',
    '2DS': 'S2D',
    S9: 'S8',
  };

  return aliases[normalizedCode] || normalizedCode;
}

function getPlannerCode(configCode, height) {
  return configCode === 'SHELF' ? getShelfCodeForHeight(height) : configCode;
}

function getWidthOptions(configCode) {
  if (['SHELF', 'S7', 'S8', 'PN'].includes(configCode)) return [18, 21, 24, 30];
  if (configCode === 'PN2D') return [24];
  return ['S3D', 'H3D', 'S2D'].includes(configCode) ? [24, 30] : [18, 24, 30];
}

function createPlannerModule(configCode, height, width = null) {
  const options = getWidthOptions(configCode);
  const nextWidth = width && options.includes(Number(width)) ? Number(width) : 24;
  const code = getPlannerCode(configCode, height);

  return {
    id: `${configCode}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    configCode,
    code,
    height: Number(height),
    width: nextWidth,
    label: `${towerNames[code] || code} ${nextWidth}"`,
  };
}

function getModuleToken(module) {
  return `${module.code}${module.width}`;
}

function buildMatchSignature(height, towerSpecs) {
  const counts = towerSpecs.reduce((map, tower) => {
    const code = normalizeTowerCode(tower.code);
    const token = `${code}${tower.width}`;
    map.set(token, (map.get(token) || 0) + 1);
    return map;
  }, new Map());

  const modules = [...counts.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([token, count]) => `${token}x${count}`)
    .join('+');

  return `${height}|${depth}|${modules}`;
}

function getAssembledWidth(towerSpecs) {
  return towerSpecs.reduce((total, tower) => total + tower.width, 0) + (towerSpecs.length + 1) * panelThickness;
}

function getRequiredWidth(assembledWidth) {
  return Number((assembledWidth + 2).toFixed(2));
}

function getModuleSegments(modules, start = 0) {
  let cursor = start + panelThickness;

  return modules.map((module) => {
    const length = Number(module.width) || 0;
    const segment = {
      module,
      start: cursor,
      length,
      center: cursor + length / 2,
    };

    cursor += length + panelThickness;
    return segment;
  });
}

function getSharedDividerCenters(modules, start = 0) {
  return getModuleSegments(modules, start)
    .slice(0, -1)
    .map((segment) => segment.start + segment.length + panelThickness / 2);
}

function formatTowerTitle(towerSpecs) {
  const systemType = towerSpecs.length === 1 ? 'Single Tower' : towerSpecs.length === 2 ? 'Double Tower' : `${towerSpecs.length}-Tower`;

  return `${towerSpecs
    .map((tower) => `${towerNames[tower.code] || tower.code}${tower.width === 24 ? '' : ` (${tower.width}")`}`)
    .join(' + ')} ${systemType}`;
}

function getNominalWidthFromSkuToken(token) {
  if (widthTokenPattern.test(token)) {
    return Number(token);
  }

  return singleTowerWidthTokenMap[token] || null;
}

function parseTowerSku(sku) {
  const tokens = normalizeHandle(sku).split('-');
  const dimensionStart = tokens.findIndex((token, index) => index > 0 && Number(token) >= 45);
  const configTokens = tokens.slice(0, dimensionStart > -1 ? dimensionStart : tokens.length);
  const towerSpecs = [];

  for (let index = 0; index < configTokens.length; index += 1) {
    const token = configTokens[index];

    if (!towerCodePattern.test(token)) {
      continue;
    }

    const nextToken = configTokens[index + 1];
    const parsedWidth = getNominalWidthFromSkuToken(nextToken);
    const width = parsedWidth || 24;
    if (width === 21 && !getWidthOptions(normalizeTowerCode(token)).includes(width)) return null;

    if (parsedWidth) {
      index += 1;
    }

    towerSpecs.push({
      code: normalizeTowerCode(token),
      sourceCode: token,
      width,
      label: `${token} ${width}"`,
    });
  }

  return towerSpecs.length >= 1 ? towerSpecs : null;
}

function kitRecordToDrawing(record) {
  const fields = record.fields;
  const sku = fields.shopify_sku || fields['Kit Name'];
  const towerSpecs = parseTowerSku(sku);

  if (!towerSpecs) {
    return null;
  }

  const height = Number(fields.Height) || (normalizeHandle(sku).includes('-96-') ? 96 : 84);
  const assembledWidth = Number(fields.Width) || getAssembledWidth(towerSpecs);
  const shopifyHandle = getShopifyHandle(fields, sku);
  const shopifyActive = fields.shopify_active === true;

  return {
    source: 'airtable',
    handle: sku,
    title: formatTowerTitle(towerSpecs),
    kitId: fields.KitID || record.id,
    height,
    assembledWidth,
    requiredWidth: Number(fields['Width Requirement']) || getRequiredWidth(assembledWidth),
    price: normalizePrice(fields.retail_price),
    productUrl: shopifyActive && !towerSpecs.some((tower) => tower.code === 'FR') ? getProductUrl(shopifyHandle) : '',
    plannerOnly: towerSpecs.some((tower) => tower.code === 'FR'),
    matchSignature: buildMatchSignature(height, towerSpecs),
    status: String(fields.Status || 'active').toLowerCase(),
    towerSpecs,
  };
}

function kitHandleToDrawing(handle) {
  const sku = normalizeHandle(handle);
  const towerSpecs = parseTowerSku(sku);

  if (!towerSpecs) {
    return null;
  }

  const height = sku.includes('-72-') ? 72 : sku.includes('-96-') ? 96 : 84;
  const assembledWidth = getAssembledWidth(towerSpecs);

  return {
    source: 'request',
    handle: sku,
    title: formatTowerTitle(towerSpecs),
    kitId: sku,
    height,
    assembledWidth,
    requiredWidth: getRequiredWidth(assembledWidth),
    price: 0,
    productUrl: towerSpecs.some((tower) => tower.code === 'FR') ? '' : getProductUrl(sku),
    matchSignature: buildMatchSignature(height, towerSpecs),
    status: 'active',
    towerSpecs,
  };
}

function getRequestedKitHandle() {
  if (typeof window === 'undefined') {
    return '';
  }

  return normalizeHandle(new URLSearchParams(window.location.search).get('kit'));
}

function shouldExposeCaptureData() {
  if (typeof window === 'undefined') {
    return false;
  }

  return new URLSearchParams(window.location.search).get('capture') === '1';
}

function shouldShowEstimatePage() {
  if (typeof window === 'undefined') {
    return false;
  }

  return new URLSearchParams(window.location.search).get('estimate') === '1';
}

function getRequestedMode() {
  if (typeof window === 'undefined') {
    return 'planner';
  }

  return new URLSearchParams(window.location.search).get('mode') === 'renderer' ? 'renderer' : 'planner';
}

function getRequestedReachInPlan() {
  if (typeof window === 'undefined') {
    return null;
  }

  const encodedPlan = new URLSearchParams(window.location.search).get('plan');

  if (!encodedPlan) {
    return null;
  }

  try {
    return decodePlanPayload(encodedPlan);
  } catch {
    return null;
  }
}

function buildReachInPlanUrl(planDetails, modules, extraParts = [], savedEstimate = null) {
  if (typeof window === 'undefined') {
    return '';
  }

  const url = new URL(window.location.href);
  url.searchParams.delete('kit');
  url.hash = '';
  url.searchParams.delete('estimate');
  url.searchParams.delete('quote');
  url.searchParams.set('plan', encodePlanPayload({ planDetails, modules, extraParts, ...(savedEstimate ? { savedEstimate } : {}) }));
  return url.toString();
}

function buildReachInEstimateUrl(planDetails, modules, extraParts = [], quoteId = '', savedEstimate = null) {
  const url = new URL(buildReachInPlanUrl(planDetails, modules, extraParts, savedEstimate));
  url.searchParams.set('estimate', '1');
  if (quoteId) {
    url.searchParams.set('quote', quoteId);
  }
  return url.toString();
}

function getSavedQuoteIdFromUrl() {
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.search).get('quote') || '';
}

function navigateInsideFrame(path) {
  if (typeof window === 'undefined') return;
  window.self.location.assign(new URL(path, window.self.location.href).toString());
}

function useParentFrameAutoHeight() {
  useEffect(() => {
    if (typeof window === 'undefined' || window.parent === window) {
      return undefined;
    }

    document.documentElement.dataset.embeddedPlanner = 'true';
    const recentPlanEmbed = new URLSearchParams(window.location.search).get('recentPlanEmbed') === '1';
    const root = document.getElementById('root');
    let frameId = 0;
    let lastHeight = 0;
    const sendHeight = () => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(() => {
        const height = Math.ceil(
          Math.max(
            recentPlanEmbed ? 0 : document.documentElement.scrollHeight,
            recentPlanEmbed ? 0 : document.body?.scrollHeight || 0,
            root?.scrollHeight || 0,
            root?.getBoundingClientRect().height || 0,
          ),
        );

        if (height === lastHeight || (!recentPlanEmbed && Math.abs(height - lastHeight) < 2)) {
          return;
        }

        lastHeight = height;
        window.parent.postMessage(
          {
            type: 'closetswarehouse:frame-height',
            height,
            path: window.location.pathname,
          },
          '*',
        );
      });
    };
    const sendWheelEscape = (event) => {
      const scrollingElement = document.scrollingElement || document.documentElement;
      const maxScrollTop = Math.max(0, scrollingElement.scrollHeight - scrollingElement.clientHeight);
      const atTop = scrollingElement.scrollTop <= 1;
      const atBottom = scrollingElement.scrollTop >= maxScrollTop - 1;
      const wantsUp = event.deltaY < 0;
      const wantsDown = event.deltaY > 0;

      if ((atTop && wantsUp) || (atBottom && wantsDown)) {
        window.parent.postMessage(
          {
            type: 'closetswarehouse:frame-wheel',
            deltaY: event.deltaY,
            path: window.location.pathname,
          },
          '*',
        );
      }
    };

    const observer = new ResizeObserver(sendHeight);
    observer.observe(document.documentElement);
    if (recentPlanEmbed && root) observer.observe(root);
    if (document.body) {
      observer.observe(document.body);
    }

    const mutationObserver = new MutationObserver(sendHeight);
    mutationObserver.observe(document.documentElement, {
      attributes: true,
      childList: true,
      subtree: true,
    });

    let ticks = 0;
    const intervalId = window.setInterval(() => {
      ticks += 1;
      sendHeight();
      if (ticks >= 20) {
        window.clearInterval(intervalId);
      }
    }, 500);

    sendHeight();
    window.addEventListener('load', sendHeight);
    window.addEventListener('resize', sendHeight);
    window.addEventListener('wheel', sendWheelEscape, { passive: true });
    window.visualViewport?.addEventListener('resize', sendHeight);

    return () => {
      delete document.documentElement.dataset.embeddedPlanner;
      cancelAnimationFrame(frameId);
      window.clearInterval(intervalId);
      observer.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener('load', sendHeight);
      window.removeEventListener('resize', sendHeight);
      window.removeEventListener('wheel', sendWheelEscape);
      window.visualViewport?.removeEventListener('resize', sendHeight);
    };
  }, []);
}

function createDrawing(baseDrawing) {
  const towers = [];
  let cursor = panelThickness;

  baseDrawing.towerSpecs.forEach((tower, index) => {
    towers.push({
      ...tower,
      id: `${tower.code}-${index}`,
      bayX: cursor,
    });
    cursor += tower.width + panelThickness;
  });

  return {
    ...baseDrawing,
    panelThickness,
    toeKickHeight,
    towers,
    panelXs: [0, ...towers.slice(1).map((tower) => tower.bayX - panelThickness), baseDrawing.assembledWidth - panelThickness],
    sceneCenterX: baseDrawing.assembledWidth / 2,
  };
}

function createPlannerDrawing(height, modules) {
  const towerSpecs = modules.map((module) => ({
    code: module.code,
    height: module.height || height,
    ...(module.code !== 'PN' && module.additions ? {additions:module.additions} : {}),
    ...(module.code === 'PN' && module.pantry ? {pantry:module.pantry} : {}),
    width: module.width,
    label: module.label,
  }));
  const assembledWidth = getAssembledWidth(towerSpecs);

  return {
    handle: towerSpecs.length ? `CUSTOM-${height}-${towerSpecs.map((tower) => `${tower.code}${tower.width}`).join('-')}` : `CUSTOM-${height}`,
    title: towerSpecs.length ? formatTowerTitle(towerSpecs) : `${height}" Closet Plan`,
    kitId: 'custom-plan',
    height,
    assembledWidth,
    requiredWidth: getRequiredWidth(assembledWidth),
    towerSpecs,
  };
}

export function ReachIn3DPreview({ modules, planDetails, thumbnail = false, capture = false }) {
  const drawing = useMemo(() => createDrawing(createPlannerDrawing(planDetails.height, modules)), [planDetails.height, modules]);
  return (
    <div className="relative h-full overflow-hidden rounded bg-white">
      {!thumbnail && <OrbitHintBadge />}
      <Canvas className="h-full w-full" camera={{ position: [0, 50, 105], fov: 34 }} dpr={capture ? 2 : thumbnail ? 1 : [1, 2]} gl={capture ? { preserveDrawingBuffer: true } : undefined} frameloop={thumbnail ? 'demand' : 'always'} shadows>
        <RenderScene drawing={drawing} photoMode={false} wallWidth={planDetails.wallWidth} reachInRoom={planDetails} />
      </Canvas>
    </div>
  );
}

function calculateCustomEstimate(modules, productCatalog, height) {
  const coverage = getLiveModuleProductCoverage(modules, productCatalog, height);

  if (coverage.missing.length > 0) {
    return 0;
  }

  const baseTotal = coverage.total;
  const sharedPanelCredit = Math.max(0, modules.length - 1) * 32;

  return Number(Math.max(0, baseTotal - sharedPanelCredit).toFixed(2));
}

function getLiveModuleProductCoverage(modules, productCatalog, height) {
  const singleProductsBySignature = new Map(
    productCatalog
      .filter((product) => product.towerSpecs.length === 1 && product.price > 0)
      .map((product) => [product.matchSignature, product]),
  );

  return modules.reduce((coverage, module) => {
    const singleSignature = buildMatchSignature(module.height || height, [{ code: module.code, width: module.width }]);
    const singleProduct = singleProductsBySignature.get(singleSignature);

    if (singleProduct) {
      coverage.total += singleProduct.price;
    } else {
      coverage.missing.push(`${towerNames[module.code] || module.code} ${module.width}" at ${module.height || height}"`);
    }

    return coverage;
  }, { total: 0, missing: [] });
}

function getCatalogWidthOptionsForCode(targetCode, widthOptions, height, productCatalog) {
  const liveWidths = new Set();

  productCatalog.forEach((product) => {
    if (Number(product.height) !== Number(height) || product.towerSpecs.length !== 1) {
      return;
    }

    const tower = product.towerSpecs[0];
    if (normalizeTowerCode(tower.code) === targetCode) {
      liveWidths.add(Number(tower.width));
    }
  });

  return widthOptions.filter((width) => liveWidths.has(Number(width)));
}

function getReachInSupportedWidthOptions(modules, moduleIndex, widthOptions, height, productBySignature, productCatalog, isCatalogReady) {
  return widthOptions;
}

function shouldPreferProductCandidate(candidate, existing) {
  if (!existing) {
    return true;
  }

  const candidateActive = candidate.status === 'active';
  const existingActive = existing.status === 'active';

  if (candidateActive !== existingActive) {
    return candidateActive;
  }

  const candidateHasPrice = candidate.price > 0;
  const existingHasPrice = existing.price > 0;

  if (candidateHasPrice !== existingHasPrice) {
    return candidateHasPrice;
  }

  const candidateIsConnected = candidate.towerSpecs.length > 1;
  const existingIsConnected = existing.towerSpecs.length > 1;

  if (candidateIsConnected !== existingIsConnected) {
    return candidateIsConnected;
  }

  return false;
}

function PartMaterial({ material, physical = false }) {
  return physical ? <meshPhysicalMaterial {...material} /> : <meshStandardMaterial {...material} />;
}

function BoxPart({ position, scale, material = panelMaterial, edge = true, bevel = 0, physical = false, castShadow = true }) {
  if (bevel > 0) {
    return (
      <RoundedBox position={position} args={scale} radius={bevel} smoothness={3} castShadow={castShadow} receiveShadow>
        <PartMaterial material={material} physical={physical} />
        {edge && <Edges color="#deded6" threshold={18} />}
      </RoundedBox>
    );
  }

  return (
    <mesh position={position} castShadow={castShadow} receiveShadow>
      <boxGeometry args={scale} />
      <PartMaterial material={material} physical={physical} />
      {edge && <Edges color="#deded6" threshold={18} />}
    </mesh>
  );
}

function VerticalPanel({ drawing, atX, photoMode = false }) {
  const pantry = drawing.towers.every(tower => ['PN', 'PN2D'].includes(tower.code));
  const pantryProfile = useMemo(() => {
    const shape = new Shape();
    shape.moveTo(-depth / 2 + 1, 0);
    shape.lineTo(depth / 2, 0);
    shape.lineTo(depth / 2, drawing.height);
    shape.lineTo(-depth / 2, drawing.height);
    shape.lineTo(-depth / 2, 5);
    shape.lineTo(-depth / 2 + 1, 5);
    shape.closePath();
    return shape;
  }, [drawing.height]);
  if (pantry) return (
    <mesh position={[atX + panelThickness - drawing.sceneCenterX, 0, 0]} rotation={[0, -Math.PI / 2, 0]} castShadow receiveShadow>
      <extrudeGeometry args={[pantryProfile, { depth: panelThickness, bevelEnabled: false }]} />
      <PartMaterial material={photoMode ? photoPanelMaterial : panelMaterial} physical={photoMode} />
      {!photoMode && <Edges />}
    </mesh>
  );
  return (
    <BoxPart
      position={[atX + panelThickness / 2 - drawing.sceneCenterX, drawing.height / 2, 0]}
      scale={[panelThickness, drawing.height, depth]}
      material={photoMode ? photoPanelMaterial : panelMaterial}
      bevel={photoMode ? 0.025 : 0}
      physical={photoMode}
      edge={!photoMode}
    />
  );
}

function Shelf3D({ drawing, tower, y, photoMode = false }) {
  return (
    <BoxPart
      position={[tower.bayX + tower.width / 2 - drawing.sceneCenterX, y + panelThickness / 2, 0]}
      scale={[tower.width, panelThickness, depth]}
      material={photoMode ? photoPanelMaterial : panelMaterial}
      bevel={photoMode ? 0.025 : 0}
      physical={photoMode}
      edge={!photoMode}
    />
  );
}

function ToeKick({ drawing, photoMode = false }) {
  const frontInset = 2.1;
  const toeKickPanelZ = depth / 2 - frontInset - panelThickness / 2;

  return (
    <>
      {drawing.towers.map((tower) => {
        const towerCenterX = tower.bayX + tower.width / 2 - drawing.sceneCenterX;

        return (
          <group key={`${tower.id}-toe`}>
            <BoxPart
              position={[towerCenterX, toeKickHeight / 2, toeKickPanelZ]}
              scale={[tower.width, toeKickHeight, panelThickness]}
              material={photoMode ? photoToeKickMaterial : edgeMaterial}
              bevel={photoMode ? 0.018 : 0}
              edge={!photoMode}
            />
          </group>
        );
      })}
    </>
  );
}

function Rod3D({ drawing, rod }) {
  const rodLength = rod.width - 2.4;
  const rodX = rod.bayX + rod.width / 2 - drawing.sceneCenterX;

  return (
    <group position={[rodX, rod.y, frontDrillLineZ]}>
      <mesh rotation={[0, 0, Math.PI / 2]} castShadow receiveShadow>
        <cylinderGeometry args={[0.34, 0.34, rodLength, 32]} />
        <meshStandardMaterial color="#b8b8b8" roughness={0.25} metalness={0.9} />
      </mesh>
      {[-rodLength / 2, rodLength / 2].map((bracketX) => (
        <group key={bracketX} position={[bracketX, 0, 0]}>
          <mesh castShadow receiveShadow>
            <sphereGeometry args={[0.58, 24, 16]} />
            <meshStandardMaterial color="#a6a6a6" roughness={0.35} metalness={0.85} />
          </mesh>
          <mesh position={[0, 0, -0.55]} rotation={[Math.PI / 2, 0, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.42, 0.42, 0.22, 24]} />
            <meshStandardMaterial color="#9f9f9f" roughness={0.35} metalness={0.85} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function Hanger({ xPosition, y, z, scale = 1 }) {
  const wood = { color: '#b07a3d', roughness: 0.58, metalness: 0 };
  const metal = { color: '#b7b7b7', roughness: 0.24, metalness: 0.9 };

  return (
    <group position={[xPosition, y, z]} scale={scale}>
      <mesh position={[0, -0.2, 0]} rotation={[0, 0, 0.82]} castShadow>
        <boxGeometry args={[0.28, 4.2, 0.34]} />
        <meshStandardMaterial {...wood} />
      </mesh>
      <mesh position={[0, -0.2, 0]} rotation={[0, 0, -0.82]} castShadow>
        <boxGeometry args={[0.28, 4.2, 0.34]} />
        <meshStandardMaterial {...wood} />
      </mesh>
      <mesh position={[0, -1.95, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <boxGeometry args={[0.22, 4.2, 0.3]} />
        <meshStandardMaterial {...wood} />
      </mesh>
      <mesh position={[0, 1.25, 0]} rotation={[0, 0, Math.PI / 2]}>
        <torusGeometry args={[0.48, 0.055, 10, 24, Math.PI * 1.25]} />
        <meshStandardMaterial {...metal} />
      </mesh>
    </group>
  );
}

function Hangers({ drawing, rod }) {
  const count = Math.max(4, Math.floor(rod.width / 4));
  const bayStart = rod.bayX - drawing.sceneCenterX + 4;
  const spacing = Math.min(3.2, (rod.width - 8) / Math.max(1, count - 1));
  const hangerPlaneZ = frontDrillLineZ - 0.2;

  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <Hanger
          key={`${rod.label}-${rod.bayX}-${index}`}
          xPosition={bayStart + index * spacing}
          y={rod.y - 1.5}
          z={hangerPlaneZ - index * 0.03}
          scale={0.9}
        />
      ))}
    </>
  );
}

function DrawerStack({ drawing, tower, drawers, photoMode = false }) {
  const frontZ = depth / 2 + 0.28;
  const drawerX = tower.bayX + tower.width / 2 - drawing.sceneCenterX;
  const drawerFaceWidth = tower.width + drawerSideOverlay * 2;
  const pullMaterial = { color: '#c7c5bf', roughness: 0.32, metalness: 0.82 };

  return (
    <>
      {drawers.map((drawer, index) => (
        <group key={`${tower.id}-${drawer.label}-${drawer.centerY}`}>
          <BoxPart
            position={[drawerX, drawer.centerY, frontZ]}
            scale={[drawerFaceWidth, drawer.height, 0.42]}
            material={photoMode ? photoDrawerMaterial : { color: '#f8f7f1', roughness: 0.74, metalness: 0 }}
            bevel={photoMode ? 0.045 : 0}
            physical={photoMode}
            edge={!photoMode}
          />
          <group position={[drawerX, drawer.centerY, frontZ + 0.58]}>
            <BoxPart
              position={[0, 0, drawerPullProjection / 2]}
              scale={[drawerPullLength, drawerPullHeight, 0.5]}
              material={pullMaterial}
              edge={false}
            />
            {[-1, 1].map((side) => (
              <BoxPart
                key={`${drawer.centerY}-pull-post-${side}`}
                position={[side * (drawerPullLength / 2 - 0.35), 0, 0.15]}
                scale={[0.42, drawerPullHeight, 0.7]}
                material={pullMaterial}
                edge={false}
              />
            ))}
          </group>
          {index < drawers.length - 1 && (
            <BoxPart
              position={[drawerX, drawer.centerY - drawer.height / 2 - 0.1, frontZ + 0.25]}
              scale={[drawerFaceWidth - 0.05, 0.04, 0.08]}
              material={{ color: '#cfcfc7', roughness: 0.82, metalness: 0 }}
              edge={false}
            />
          )}
        </group>
      ))}
    </>
  );
}

function ShelfPinRows({ drawing, tower }) {
  const pinYs = Array.from({ length: 40 }, (_, index) => 9 + index * 2.1).filter((pinY) => pinY < getTowerHeight(tower, drawing.height) - 6);
  const rowXs = [tower.bayX + 0.75 - drawing.sceneCenterX, tower.bayX + tower.width - 0.75 - drawing.sceneCenterX];

  return (
    <>
      {rowXs.map((pinX) =>
        pinYs.map((pinY) => (
          <mesh key={`${tower.id}-${pinX}-${pinY}`} position={[pinX, pinY, depth / 2 + 0.035]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.055, 0.055, 0.03, 10]} />
            <meshStandardMaterial color="#bfbfb8" roughness={0.5} metalness={0.45} />
          </mesh>
        )),
      )}
    </>
  );
}

function SunPatch({ position, scale, opacity = 0.22, rotation = [0, 0, 0] }) {
  return (
    <mesh position={position} rotation={rotation}>
      <planeGeometry args={scale} />
      <meshBasicMaterial color="#fff7df" transparent opacity={opacity} depthWrite={false} />
    </mesh>
  );
}

function WallWidthGuide({ drawing, wallWidth }) {
  const width = Number(wallWidth);

  if (!Number.isFinite(width) || width <= 0) {
    return null;
  }

  const guideHeight = drawing.height + 4;
  const halfWidth = width / 2;
  const segmentCount = 9;
  const segmentHeight = guideHeight / (segmentCount * 1.55);
  const guideColor = '#2563eb';
  const GuidePart = ({ position, scale, opacity }) => (
    <mesh position={position}>
      <boxGeometry args={scale} />
      <meshBasicMaterial color={guideColor} transparent opacity={opacity} depthWrite={false} depthTest={false} />
    </mesh>
  );

  return (
    <group position={[0, 0, -5.35]}>
      {[-halfWidth, halfWidth].flatMap((x) =>
        Array.from({ length: segmentCount }, (_, index) => (
          <GuidePart
            key={`wall-width-guide-${x}-${index}`}
            position={[x, 4 + index * (guideHeight / segmentCount), 0]}
            scale={[0.48, segmentHeight, 0.06]}
            opacity={0.72}
          />
        )),
      )}
      <GuidePart
        position={[0, drawing.height + 2, 0]}
        scale={[width, 0.28, 0.06]}
        opacity={0.42}
      />
      <GuidePart
        position={[0, 6, 0]}
        scale={[width, 0.22, 0.06]}
        opacity={0.34}
      />
    </group>
  );
}

function Room({ drawing, photoMode = false, wallWidth = null, reachInRoom = null }) {
  const wallColor = photoMode ? '#eee8df' : '#f1f0ea';
  const floorColor = photoMode ? '#d9bd82' : '#d9c19a';
  const baseboardColor = photoMode ? '#f7f4ee' : '#f8f7f2';
  const guideWidth = Number(wallWidth) || 0;
  const reachInWidth = Number(reachInRoom?.wallWidth) || 0;
  const reachInDepth = Math.max(depth, Number(reachInRoom?.roomDepth) || depth);
  const roomWidth = Math.max(photoMode ? 190 : 120, guideWidth + 24, reachInWidth + 24);
  const roomBackZ = -depth / 2 - 0.35;
  const roomFrontZ = -depth / 2 + reachInDepth;
  const roomCenterZ = (roomBackZ + roomFrontZ) / 2;
  const wallHeight = drawing.height + 8;
  const wallThickness = 0.42;
  const openingStart = Math.min(reachInWidth, Math.max(0, Number(reachInRoom?.openingLeft) || 0));
  const openingEnd = Math.min(reachInWidth, openingStart + Math.max(0, Number(reachInRoom?.openingWidth) || 0));
  const leftReturnWidth = openingStart;
  const rightReturnWidth = Math.max(0, reachInWidth - openingEnd);
  const leftEdgeX = -reachInWidth / 2;
  const rightEdgeX = reachInWidth / 2;
  const wallShellMaterial = { color: wallColor, roughness: 0.98, metalness: 0, transparent: true, opacity: photoMode ? 0.82 : 0.12, depthWrite: photoMode };
  const frontReturnMaterial = { color: photoMode ? '#e5ded4' : '#e8e5de', roughness: 0.96, metalness: 0, transparent: true, opacity: photoMode ? 0.8 : 0.12, depthWrite: photoMode };
  const hasReachInShell = Boolean(reachInRoom && reachInWidth > 0);
  const shellBackWallWidth = hasReachInShell ? reachInWidth : roomWidth;
  const shellFloorWidth = hasReachInShell ? reachInWidth + wallThickness : Math.max(photoMode ? 196 : 128, roomWidth);
  const shellFloorDepth = hasReachInShell ? reachInDepth + wallThickness : 82;

  return (
    <>
      <mesh position={[0, wallHeight / 2, roomBackZ]} receiveShadow>
        <boxGeometry args={[shellBackWallWidth, wallHeight, 0.4]} />
        <meshStandardMaterial color={wallColor} roughness={0.98} />
      </mesh>
      {hasReachInShell && (
        <>
          <BoxPart position={[leftEdgeX, wallHeight / 2, roomCenterZ]} scale={[wallThickness, wallHeight, reachInDepth]} material={wallShellMaterial} edge={false} castShadow={photoMode} />
          <BoxPart position={[rightEdgeX, wallHeight / 2, roomCenterZ]} scale={[wallThickness, wallHeight, reachInDepth]} material={wallShellMaterial} edge={false} castShadow={photoMode} />
          {leftReturnWidth > 0 && (
            <BoxPart
              position={[leftEdgeX + leftReturnWidth / 2, wallHeight / 2, roomFrontZ]}
              scale={[leftReturnWidth, wallHeight, wallThickness]}
              material={frontReturnMaterial}
              castShadow={photoMode}
              edge={false}
            />
          )}
          {rightReturnWidth > 0 && (
            <BoxPart
              position={[leftEdgeX + openingEnd + rightReturnWidth / 2, wallHeight / 2, roomFrontZ]}
              scale={[rightReturnWidth, wallHeight, wallThickness]}
              material={frontReturnMaterial}
              castShadow={photoMode}
              edge={false}
            />
          )}
          {reachInRoom?.doorType === 'sliding' && (
            <>
              <BoxPart
                position={[leftEdgeX + openingStart + (openingEnd - openingStart) / 4, wallHeight / 2, roomFrontZ - 0.25]}
                scale={[(openingEnd - openingStart) / 2, wallHeight * 0.92, 0.18]}
                material={{ color: '#d8d4cc', roughness: 0.92, metalness: 0, transparent: true, opacity: 0.45 }}
                edge={false}
              />
              <BoxPart
                position={[leftEdgeX + openingStart + ((openingEnd - openingStart) * 3) / 4, wallHeight / 2, roomFrontZ - 0.55]}
                scale={[(openingEnd - openingStart) / 2, wallHeight * 0.92, 0.18]}
                material={{ color: '#ece8df', roughness: 0.92, metalness: 0, transparent: true, opacity: 0.45 }}
                edge={false}
              />
            </>
          )}
        </>
      )}
      <mesh position={[0, -0.18, hasReachInShell ? roomCenterZ : 5]} receiveShadow rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[shellFloorWidth, shellFloorDepth]} />
        <meshStandardMaterial color={floorColor} roughness={0.58} />
      </mesh>
      {!hasReachInShell && Array.from({ length: 14 }, (_, index) => (
        <mesh key={`floor-${index}`} position={[-91 + index * 14, -0.16, 14]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.04, 76]} />
          <meshStandardMaterial color={photoMode ? '#b9965f' : '#b99b6c'} roughness={0.8} />
        </mesh>
      ))}
      {photoMode &&
        Array.from({ length: 4 }, (_, index) => (
          <mesh key={`floor-cross-${index}`} position={[0, -0.155, -5 + index * 12]} rotation={[-Math.PI / 2, 0, Math.PI / 2]}>
            <planeGeometry args={[0.035, 128]} />
            <meshStandardMaterial color="#bd9d69" roughness={0.82} />
          </mesh>
        ))}
      <BoxPart position={[0, 2.2, -6.65]} scale={[shellBackWallWidth, 3.2, 0.45]} material={{ color: baseboardColor, roughness: 0.86, metalness: 0 }} edge={false} />
      <BoxPart position={[0, 4.1, -6.42]} scale={[shellBackWallWidth, 0.28, 0.45]} material={{ color: '#e4e1d8', roughness: 0.86, metalness: 0 }} edge={false} />
      {photoMode && (
        <>
          <SunPatch position={[-44, 38, -6.12]} scale={[18, 30]} opacity={0.15} />
          <SunPatch position={[-42, 13, -6.1]} scale={[22, 10]} opacity={0.11} />
          <SunPatch position={[-34, 0.04, 12]} scale={[26, 16]} opacity={0.1} rotation={[-Math.PI / 2, 0, -0.15]} />
        </>
      )}
      {!hasReachInShell && <WallWidthGuide drawing={drawing} wallWidth={wallWidth} />}
    </>
  );
}

function ClosetSystem({ drawing, photoMode = false }) {
  return (
    <group>
      {drawing.towers.length>0 && drawing.panelXs.map((atX, index) => (
        <VerticalPanel key={`panel-${index}-${atX}`} drawing={{...drawing, height: panelHeight(drawing.towers, index, drawing.height)}} atX={atX} photoMode={photoMode} />
      ))}

      {drawing.towers.map((tower) => {
        const layout = buildTowerLayout(drawing, tower);

        return (
          <group key={tower.id}>
            {layout.shelves.map((shelf, index) => (
              <Shelf3D key={`${tower.id}-shelf-${shelf.y}-${index}`} drawing={drawing} tower={tower} y={shelf.y} photoMode={photoMode} />
            ))}
            {layout.drawers.length > 0 && <DrawerStack drawing={drawing} tower={tower} drawers={layout.drawers} photoMode={photoMode} />}
            {layout.rods.map((rod) => (
              <Rod3D key={`${tower.id}-${rod.label}`} drawing={drawing} rod={rod} />
            ))}
            {layout.rods.map((rod) => (
              <Hangers key={`${tower.id}-hangers-${rod.label}`} drawing={drawing} rod={rod} />
            ))}
            <ShelfPinRows drawing={drawing} tower={tower} />
          </group>
        );
      })}

      <ToeKick drawing={drawing} photoMode={photoMode} />
    </group>
  );
}

function ReachInCameraFit({ drawing, room }) {
  const { camera, controls, size, invalidate } = useThree();
  const width = Math.max(drawing.assembledWidth, Number(room.wallWidth) || 0);
  const roomDepth = Math.max(depth, Number(room.roomDepth) || depth);
  useEffect(() => {
    if (!size.width || !size.height) return;
    const fit = fitReachInCamera({ width, height: drawing.height, roomDepth, aspect: size.width / size.height });
    camera.position.set(...fit.position);
    camera.fov = fit.fov;
    camera.far = Math.max(1000, fit.distance * 4);
    camera.lookAt(...fit.target);
    camera.updateProjectionMatrix();
    if (controls) {
      controls.target.set(...fit.target);
      controls.maxDistance = Math.max(320, fit.distance * 3);
      controls.update();
    }
    invalidate();
  }, [camera, controls, size.width, size.height, width, drawing.height, roomDepth, invalidate]);
  return null;
}

function RenderScene({ drawing, photoMode = false, wallWidth = null, reachInRoom = null, pathTraced = false }) {
  return (
    <>
      <color attach="background" args={[photoMode ? '#f4efe7' : '#fbfaf6']} />
      {photoMode && <hemisphereLight args={['#fff8ea', '#b7a78e', 0.34]} />}
      <ambientLight intensity={photoMode ? 0.32 : 0.82} />
      <directionalLight
        position={photoMode ? [-48, 88, 70] : [-34, 78, 42]}
        intensity={photoMode ? 1.7 : 2.65}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-60}
        shadow-camera-right={60}
        shadow-camera-top={112}
        shadow-camera-bottom={-12}
      />
      <directionalLight position={[72, 64, 72]} intensity={photoMode ? 0.48 : 0.95} />
      <directionalLight position={[0, 54, -44]} intensity={photoMode ? 0.22 : 0.58} />
      {photoMode && <spotLight position={[34, 72, 98]} angle={0.42} penumbra={0.74} intensity={0.3} castShadow />}
      <Room drawing={drawing} photoMode={photoMode} wallWidth={wallWidth} reachInRoom={reachInRoom} />
      <group position={[reachInRoom ? getReachInStart(wallWidth, drawing.assembledWidth, reachInRoom.alignment) - getReachInStart(wallWidth, drawing.assembledWidth, 'center') : 0, 0, 0]}>
        <ClosetSystem drawing={drawing} photoMode={photoMode} />
      </group>
      {!pathTraced && <ContactShadows position={[0, 0.02, 4]} opacity={photoMode ? 0.28 : 0.24} scale={88} blur={photoMode ? 5.2 : 2.8} far={14} />}
      <OrbitControls makeDefault enableDamping target={[0, drawing.height / 2, 0]} minDistance={120} maxDistance={320} />
      {reachInRoom && !photoMode && <ReachInCameraFit drawing={drawing} room={reachInRoom} />}
    </>
  );
}

function PhotoCameraFit({ drawing }) {
  const { camera, size, invalidate } = useThree();
  useEffect(() => {
    if (!camera.isOrthographicCamera) return;
    camera.zoom = Math.min(size.height / (drawing.height * 1.22), size.width / ((drawing.assembledWidth + 28) * 1.22));
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, size.width, size.height, drawing.height, drawing.assembledWidth, invalidate]);
  return null;
}

function PathTracedPhotoScene({ drawing, wallWidth = null, reachInRoom = null }) {
  return (
    <Pathtracer minSamples={2} samples={72} bounces={5} tiles={2}>
      <PhotoCameraFit drawing={drawing} />
      <RenderScene drawing={drawing} photoMode wallWidth={wallWidth} reachInRoom={reachInRoom} pathTraced />
    </Pathtracer>
  );
}

function seoSlug(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function getPhotoExportPlan(drawing, installationType) {
  const handle = seoSlug(drawing.handle);
  const towerCount = drawing.towers?.length || drawing.towerSpecs?.length || 1;
  const walkInOnly = Number(drawing.height) >= 96;

  if (walkInOnly || installationType === 'walk-in') {
    return [
      {
        id: 'walk-in-hero',
        label: 'Walk-in hero',
        scene: 'walk-in',
        bifoldDoorSets: 0,
        filename: `${handle}-walk-in-hero.png`,
      },
    ];
  }

  const bifoldDoorSets = towerCount === 1 ? 1 : 2;

  return [
    {
      id: 'product-hero',
      label: 'Clean product hero',
      scene: 'product',
      bifoldDoorSets: 0,
      filename: `${handle}-product-hero.png`,
    },
    {
      id: 'reach-in-installed',
      label: `Reach-in installed · ${bifoldDoorSets} bi-fold ${bifoldDoorSets === 1 ? 'set' : 'sets'}`,
      scene: 'reach-in',
      bifoldDoorSets,
      filename: `${handle}-reach-in-installed-${bifoldDoorSets}-bifold.png`,
    },
  ];
}

function PhotoSetRules({ drawing, installationType, onChange }) {
  const shots = getPhotoExportPlan(drawing, installationType);
  const towerCount = drawing.towers?.length || drawing.towerSpecs?.length || 1;
  const bifoldDoorSets = towerCount === 1 ? 1 : 2;
  const walkInOnly = Number(drawing.height) >= 96;

  return (
    <div className="flex items-center gap-2 rounded border border-stone-200 bg-stone-50 px-2 py-1">
      <label className="text-xs font-bold text-stone-600" htmlFor="photo-installation-type">
        Scene rules
      </label>
      <select
        id="photo-installation-type"
        value={walkInOnly ? 'walk-in' : installationType}
        onChange={(event) => onChange(event.target.value)}
        disabled={walkInOnly}
        className="rounded border border-stone-300 bg-white px-2 py-1 text-xs font-semibold text-stone-800 disabled:cursor-not-allowed disabled:bg-stone-200"
      >
        <option value="reach-in">Reach-in · 2 images</option>
        <option value="walk-in">Walk-in · 1 image</option>
      </select>
      <span className="whitespace-nowrap text-[11px] font-semibold text-stone-500">
        {!walkInOnly && installationType === 'reach-in' ? `Product only + installed · ${bifoldDoorSets} bi-fold ${bifoldDoorSets === 1 ? 'set' : 'sets'}` : 'One walk-in hero'}
      </span>
    </div>
  );
}

function ExportButton({ drawing, installationType }) {
  const [status, setStatus] = useState('');
  const [downloadUrl, setDownloadUrl] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const shots = getPhotoExportPlan(drawing, installationType);
  const filename = `${seoSlug(drawing.handle)}-geometry-draft.png`;

  useEffect(() => () => {
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  }, [downloadUrl]);

  const exportRender = async () => {
    const canvas = document.querySelector('canvas');

    if (!canvas) {
      setStatus('No canvas found');
      return;
    }

    try {
      const dataUrl = canvas.toDataURL('image/png');
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('The render could not be captured. Please try again.');
      const url = URL.createObjectURL(blob);
      setDownloadUrl(url);
      setPreviewOpen(true);
      window.__closetExport = {
        handle: drawing.handle,
        dataUrl,
        installationType,
        shots,
      };

      if (shouldExposeCaptureData()) {
        setStatus('PNG ready');
        return;
      }

      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setStatus('PNG ready');
    } catch (error) {
      setStatus(`Export failed: ${error.message}`);
      console.error(error);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={exportRender}
        className="rounded border border-brand-orange px-3 py-1 text-sm font-semibold text-brand-orange transition hover:bg-brand-orange hover:text-white"
      >
        Export render PNG
      </button>
      {status && <span className="text-xs font-medium text-stone-500">{status}</span>}
      {downloadUrl && (
        <a className="text-xs font-semibold text-brand-orange underline" href={downloadUrl} download={filename}>
          Download ready
        </a>
      )}
      {previewOpen && downloadUrl && (
        <div role="dialog" aria-modal="true" aria-label="Export render preview" className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 overflow-auto bg-stone-950/90 p-4" onKeyDown={(event) => { if (event.key === 'Escape') setPreviewOpen(false); }}>
          <div className="flex flex-wrap items-center justify-center gap-4 rounded bg-white p-3 text-sm">
            <span>Render PNG ready. If the download did not start, use the link below.</span>
            <a className="font-bold text-brand-orange underline" href={downloadUrl} download={filename}>Download PNG</a>
            <button autoFocus type="button" onClick={() => setPreviewOpen(false)} className="rounded border px-3 py-1">Close preview</button>
          </div>
          <img src={downloadUrl} alt={`Export preview of ${drawing.title || drawing.handle}`} className="min-h-0 max-h-[75dvh] max-w-full object-contain" />
        </div>
      )}
    </div>
  );
}

function ReachInDoorOverlay({ room, x, y, scale, height }) {
  const left = Number(room.openingLeft);
  const opening = Number(room.openingWidth);
  const right = Number(room.openingRight);
  const start = x + left * scale;
  const end = start + opening * scale;
  const middle = (start + end) / 2;
  const sliding = room.doorType === 'sliding';
  const stripe = (at, width) => {
    if (!(width > 0)) return null;
    // Explicit lines also survive saved SVG export without external paint references.
    return <g>
      <rect x={at} y={y} width={width} height={height} fill="#92400e" opacity=".13" />
      {Array.from({length: Math.min(512, Math.ceil((height + width) / 12))}, (_, i) => {
        const d = i * 12;
        return <line key={i} x1={at + Math.max(0,d-height)} y1={y + Math.min(d,height)}
          x2={at + Math.min(width,d)} y2={y + Math.max(0,d-width)} stroke="#92400e" opacity=".4" strokeWidth="2" />;
      })}
    </g>;
  };
  return <g data-door-overlay="" pointerEvents="none">
    {stripe(x, left * scale)}
    {stripe(end, right * scale)}
    <path d={['M',start,y+height,'V',y,'H',end,'V',y+height].join(' ')} fill="none" stroke="#0f766e" strokeWidth="4" />
    {sliding && <line x1={middle} x2={middle} y1={y} y2={y+height} stroke="#0f766e" strokeWidth="3" strokeDasharray="9 6" />}
  </g>;
}

function ReachInWidthStatus({room}) {
  const over = room.remainingWidth < 0;
  const inches = n => formatInches(n).replace('"','″');
  return <div data-run-width="" role={over ? 'alert' : 'status'}
    className={'rounded border p-3 text-sm '+(over ? 'border-red-400 bg-red-50 text-red-900' : 'border-stone-200 bg-white text-stone-800')}>
    <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
      <span>{over ? 'Too wide by '+inches(-room.remainingWidth) : room.remainingWidth===0 ? 'Exact fit' : inches(room.remainingWidth)+' available'}</span>
      <span>{inches(room.requiredWidth)} needed · {inches(room.wallWidth)} wall</span>
    </div>
    <div className="my-2 h-2 overflow-hidden rounded bg-stone-200" aria-hidden="true">
      <div className={over ? 'h-full bg-red-600' : 'h-full bg-teal-700'} style={{width:Math.min(100,100*room.requiredWidth/Math.max(1,room.wallWidth))+'%'}} />
    </div>
    <p className="text-xs">{inches(room.assembledWidth)} assembled + 2″ installation clearance</p>
    {over && <p className="mt-1 font-semibold">Choose a narrower tower or remove one to fit this wall.</p>}
  </div>;
}

function RegularReachInFront({onPantry, drawerAllowed, heightSelector, drawing, room, modules, selected, select, onWidth, onType, onRemove, onMove}) {
  const index = Math.max(0, modules.findIndex(m => m.id === selected));
  const current = modules[index];
  const type = current && (current.configCode || (['S7','S8'].includes(current.code) ? 'SHELF' : current.code));
  const button = 'min-h-11 min-w-11 rounded border border-stone-300 px-2 font-bold disabled:opacity-35';
  const choice = button + ' aria-pressed:border-orange-700 aria-pressed:bg-orange-700 aria-pressed:text-white';
  return <section className="mx-auto max-w-2xl p-3 text-xs">
    <div className="mb-3 flex justify-between gap-1 text-center">
      <span>Left return <b className="block">{formatInches(room.openingLeft)}</b></span>
      <span className="font-bold text-teal-800">Door opening <b className="block">{formatInches(room.openingWidth)}</b></span>
      <span>Right return <b className="block">{formatInches(room.openingRight)}</b></span>
    </div>
    <TechnicalDrawing drawing={drawing} room={room} compact
      selection={{modules,index,select}} />
    <p className="mt-2 text-center text-stone-700">
      {(room.openingLeft>0 || room.openingRight>0) && 'Striped areas are side walls. '}
      {room.doorType==='sliding' ? 'Drawers must fit entirely on one side of the dashed line within the opening.' : 'Drawers must fit fully inside the door opening.'}
    </p>
    {current && <div className="mx-auto mt-3 max-w-xl rounded-lg border border-stone-200 bg-white p-3" data-tower-editor="">
      <div className="flex items-center justify-between gap-2">
        <div aria-live="polite">
          <strong className="text-sm">Tower {index+1} · {current.width}″ W × {current.height}″ H</strong>
          <p className="text-stone-600">{towerNames[current.code] || current.code}</p>
        </div>
        <div className="flex gap-1">
          <button type="button" className={button+' text-lg'} aria-label="Move tower left" disabled={!index} onClick={()=>onMove(index,-1)}>←</button>
          <button type="button" className={button+' text-lg'} aria-label="Move tower right" disabled={index===modules.length-1} onClick={()=>onMove(index,1)}>→</button>
        </div>
      </div>
      <p className="mt-1 text-stone-600">Select a tower above to edit it. Use the arrows to change its position.</p>
      <div className="mt-2 flex items-center justify-between border-t border-stone-200">
        <strong>Tower width</strong>
        <button type="button" className="min-h-11 font-bold text-red-700" onClick={()=>{
          select((modules[index+1] || modules[index-1])?.id ?? null);
          onRemove(current.id);
        }}>Remove tower</button>
      </div>
      <div role="group" aria-label="Tower width" className="flex gap-1">
        {getWidthOptions(type).map(w=><button key={w} type="button" className={choice+' flex-1'} aria-pressed={Number(current.width)===w} onClick={()=>onWidth(current.id,w)}>{w}″</button>)}
      </div>
      {room.remainingWidth < 0 && <p className="mt-2 rounded bg-red-50 p-2 text-sm font-bold text-red-800" data-width-warning="">
        Too wide by {formatInches(-room.remainingWidth)}. Reduce the width or remove a tower.
      </p>}
      {heightSelector}
      {<PantryTowerParts m={current} index={index}
        canDraw={current.width >= 24 && drawerAllowed(modules,index)}
        onChange={pantry => onPantry(current.id, pantry)} />}
      <h3 className="mb-2 mt-3 font-bold">Tower type</h3>
      <div role="group" aria-label="Tower type" className="grid grid-cols-2 gap-1">
        {plannerConfigs.filter(c=>(current.height===72) === ['PN','PN2D'].includes(c.code)).map(c=>
          <button type="button" className={choice} key={c.code} aria-pressed={type===c.code}
            disabled={!getWidthOptions(c.code).includes(Number(current.width))}
            onClick={()=>onType(current.id,c.code)}>{c.title}</button>)}
      </div>
      {Number(current.width)<24 && <p className="mt-2 text-stone-600">{Number(current.width)===21?'21″ towers are shelves only. ':''}Choose 24″ or 30″ for drawer options.</p>}
    </div>}
    {!drawing.towers.length && <p className="mt-2 text-center">Add a tower to see how it fits behind the opening.</p>}
    {room.drawerWarnings.map(message=><p key={message} className="mt-2 rounded bg-amber-50 p-2 text-amber-900">{message}</p>)}
  </section>;
}

function TechnicalDrawing({ drawing, room, compact = false, selection }) {
  const margin = 20;
  const scale = 6;
  const showDoor = room && Number(room.openingWidth)>0 && Math.abs(Number(room.openingLeft)+Number(room.openingWidth)+Number(room.openingRight)-Number(room.wallWidth))<0.01;
  const width = Math.max(drawing.assembledWidth, showDoor ? room.wallWidth : 0) * scale;
  const height = drawing.height * scale;
  const totalWidth = width + margin * 2 + 300;
  const totalHeight = height + margin * 2 + 100;
  const wallX = margin + 34;
  const left = wallX + (showDoor ? getReachInStart(room.wallWidth, drawing.assembledWidth, room.alignment)*scale : 0);
  const top = margin + 44;
  const toX = (value) => left + value * scale;
  const toY = (value) => top + (drawing.height - value) * scale;
  const inch = (value) => value * scale;
  const layouts = drawing.towers.map((tower) => ({ tower, layout: buildTowerLayout(drawing, tower) }));
  const legendX = wallX + width + 82;

  const Panel = ({ atX, label, h }) => (
    <g>
      <rect
        x={toX(atX)}
        y={toY(h)}
        width={inch(panelThickness)}
        height={inch(h)}
        className="fill-brand-panel stroke-stone-900"
      />
      {!room && <text x={toX(atX) + 2} y={toY(43)} className="drawing-label -rotate-90">
        {label}
      </text>}
    </g>
  );

  const Shelf = ({ tower, y, fixed = false }) => (
    <g>
    <rect
      x={toX(tower.bayX)}
      y={toY(y + panelThickness)}
      width={inch(tower.width)}
      height={inch(panelThickness)}
      className={fixed ? 'fill-stone-300 stroke-stone-900' : 'fill-white stroke-stone-600'}
    />
    {!compact && <text x={toX(tower.bayX) + 6} y={toY(y + panelThickness) - 4} fontSize="10" fontWeight="600" fill="#44403c">{fixed ? 'FS' : 'SH'}</text>}
    </g>
  );

  const Rod = ({ rod }) => (
    <g>
      <line
        x1={toX(rod.bayX + 2)}
        y1={toY(rod.y)}
        x2={toX(rod.bayX + rod.width - 2)}
        y2={toY(rod.y)}
        className="stroke-stone-500"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <circle cx={toX(rod.bayX + 1.2)} cy={toY(rod.y)} r="3" className="fill-stone-500" />
      <circle cx={toX(rod.bayX + rod.width - 1.2)} cy={toY(rod.y)} r="3" className="fill-stone-500" />
    </g>
  );

  const Drawer = ({ drawer, tower }) => {
    return (
      <g>
        <rect
          x={toX(tower.bayX - drawerSideOverlay)}
          y={toY(drawer.centerY + drawer.height / 2)}
          width={inch(tower.width + drawerSideOverlay * 2)}
          height={inch(drawer.height)}
          className="fill-brand-panel stroke-stone-700"
        />
        <rect
          x={toX(tower.bayX + tower.width / 2 - drawerPullLength / 2)}
          y={toY(drawer.centerY) - 2}
          width={inch(drawerPullLength)}
          height="4"
          rx="1"
          className="fill-stone-300 stroke-stone-500"
        />
      </g>
    );
  };

  const Dimension = ({ y, label }) => (
    <g>
      <line x1={toX(drawing.assembledWidth) + 8} y1={toY(y)} x2={toX(drawing.assembledWidth) + 20} y2={toY(y)} className="stroke-orange-700" />
      <text x={toX(drawing.assembledWidth) + 26} y={toY(y) + 4} className="drawing-dim">
        {label}
      </text>
    </g>
  );

  return (
    <svg viewBox={(compact ? [wallX-3,top-3,width+6,height+6] : [0,0,totalWidth,totalHeight]).join(' ')}
      className={compact ? 'w-full max-h-[60vh] bg-stone-50' : 'h-full w-full bg-white'}>
      {!compact && <>
      <text x={wallX} y="24" className="drawing-title">
        {drawing.title}
      </text>
      <text x={wallX} y="42" className="drawing-subtitle">
        {drawing.handle}
      </text>
      </>}

      <rect
        x={toX(0)}
        y={toY(toeKickHeight)}
        width={inch(drawing.assembledWidth)}
        height={inch(toeKickHeight)}
        className="fill-stone-200 stroke-stone-500"
      />

      {drawing.panelXs.map((atX, index) => (
        <Panel key={`drawing-panel-${index}-${atX}`} atX={atX} h={panelHeight(drawing.towers, index, drawing.height)} label={drawing.towers.every(tower => ['PN', 'PN2D'].includes(tower.code)) ? 'VD' : index === 0 ? 'VL' : index === drawing.panelXs.length - 1 ? 'VR' : 'VD shared'} />
      ))}

      {layouts.map(({ tower, layout }) => (
        <g key={tower.id}>
          {layout.shelves.map((shelf, index) => (
            <Shelf key={`${tower.id}-shelf-${shelf.y}-${index}`} tower={tower} y={shelf.y} fixed={shelf.fixed} />
          ))}
          {layout.drawers.map((drawer) => (
            <Drawer key={`${tower.id}-drawer-${drawer.centerY}`} drawer={drawer} tower={tower} />
          ))}
          {layout.rods.map((rod) => (
            <Rod key={`${tower.id}-rod-${rod.label}`} rod={rod} />
          ))}
        </g>
      ))}

      {showDoor && <ReachInDoorOverlay room={room} x={wallX} y={top} height={height} scale={scale} />}
      {selection && drawing.towers.map((tower,i)=>{
        const active = selection.index===i;
        const h = getTowerHeight(tower, drawing.height);
        const y = toY(h);
        const x = toX(tower.bayX);
        const w = inch(tower.width);
        const pick = () => selection.select(selection.modules[i].id);
        return <g key={selection.modules[i].id} role="button" tabIndex={0}
          aria-label={'Tower '+(i+1)+', '+tower.width+' inches'} aria-pressed={active}
          className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-800"
          onClick={pick} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick()}}}>
          <rect x={x} y={y} width={w} height={inch(h)} fill={active?'#ea580c':'transparent'}
            fillOpacity=".055" stroke={active?'#c2410c':'transparent'} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
          <rect x={x+w/2-42} y={y+6} rx="6" width="84" height="33" fill={active?'#c2410c':'#44403c'} />
          <text x={x+w/2} y={y+29} textAnchor="middle" fontSize="14" fontWeight="bold" fill="white">{i+1} · {tower.width}×{h}</text>
        </g>;
      })}
      {!compact && <>
      {showDoor && <g fontSize="14" fontWeight="bold" fill="#115e59">
        <text x={legendX} y={top-28}>Left return {formatInches(room.openingLeft)}</text>
        <text x={legendX} y={top-10}>Door opening {formatInches(room.openingWidth)}</text>
        <text x={legendX} y={top+8}>Right return {formatInches(room.openingRight)}</text>
      </g>}
      <g aria-label="Tower order from left to right">
        <text x={legendX} y={top + 54} className="drawing-title">Tower order</text>
        <text x={legendX} y={top + 72} className="drawing-subtitle">Left to right</text>
        {drawing.towers.map((tower, index) => (
          <text key={`tower-legend-${tower.id}`} x={legendX} y={top + 98 + index * 22} className="drawing-bay">
            {index + 1}. {towerNames[tower.code] || tower.code} / {tower.width}&quot; × {getTowerHeight(tower, drawing.height)}&quot;
          </text>
        ))}
      </g>

      <line x1={toX(0)} y1={toY(0)} x2={toX(drawing.assembledWidth)} y2={toY(0)} className="stroke-stone-950" strokeWidth="2" />


      <line x1={toX(0)} y1={toY(-3)} x2={toX(drawing.assembledWidth)} y2={toY(-3)} className="stroke-orange-700" />
      <line x1={toX(0)} y1={toY(-4)} x2={toX(0)} y2={toY(-2)} className="stroke-orange-700" />
      <line x1={toX(drawing.assembledWidth)} y1={toY(-4)} x2={toX(drawing.assembledWidth)} y2={toY(-2)} className="stroke-orange-700" />
      <text x={toX(16)} y={toY(-5)} className="drawing-dim">
        {drawing.assembledWidth} in assembled width
      </text>

      <line x1={toX(-4)} y1={toY(0)} x2={toX(-4)} y2={toY(drawing.height)} className="stroke-orange-700" />
      <line x1={toX(-5)} y1={toY(0)} x2={toX(-3)} y2={toY(0)} className="stroke-orange-700" />
      <line x1={toX(-5)} y1={toY(drawing.height)} x2={toX(-3)} y2={toY(drawing.height)} className="stroke-orange-700" />
      <text
        x={toX(-8)}
        y={toY(drawing.height / 2)}
        textAnchor="middle"
        className="drawing-dim"
        transform={`rotate(-90 ${toX(-8)} ${toY(drawing.height / 2)})`}
      >
        {drawing.height}&quot; actual height
      </text>

      <Dimension y={drawing.height - panelThickness} label="top shelf" />
      {drawing.height === 72 && <Dimension y={36} label="fixed shelf" />}
      <Dimension y={toeKickHeight} label={drawing.height === 72 ? 'adjustable shelf' : 'bottom shelf'} />
      </>}
    </svg>
  );
}

function KitSelector({ drawings, selectedHandle, onChange }) {
  const sortedDrawings = [...drawings].sort((left, right) =>
    String(left.handle || '').localeCompare(String(right.handle || ''), undefined, {
      numeric: true,
      sensitivity: 'base',
    }),
  );

  return (
    <select
      value={selectedHandle}
      onChange={(event) => onChange(event.target.value)}
      className="max-w-[330px] rounded border border-stone-300 bg-white px-2 py-1 text-sm font-semibold text-stone-700"
    >
      {sortedDrawings.map((option) => (
        <option key={option.handle} value={option.handle}>
          {option.handle}
        </option>
      ))}
    </select>
  );
}

function ViewModeToggle({ viewMode, onChange }) {
  return (
    <div className="flex rounded border border-stone-300 bg-white p-0.5 text-sm font-semibold">
      {['photo', 'drawing'].map((mode) => (
        <button
          key={mode}
          type="button"
          onClick={() => onChange(mode)}
          className={`rounded px-3 py-1 capitalize transition ${
            viewMode === mode ? 'bg-brand-orange text-white' : 'text-stone-600 hover:bg-stone-100'
          }`}
        >
          {mode}
        </button>
      ))}
    </div>
  );
}

function AppModeToggle({ appMode, onChange }) {
  return (
    <div className="flex rounded border border-stone-300 bg-white p-0.5 text-sm font-semibold">
      {[
        ['planner', 'Planner'],
        ['renderer', 'Renderer'],
      ].map(([mode, label]) => (
        <button
          key={mode}
          type="button"
          onClick={() => onChange(mode)}
          className={`rounded px-3 py-1 transition ${appMode === mode ? 'bg-brand-orange text-white' : 'text-stone-600 hover:bg-stone-100'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function HeightSelector({ height, index, ceiling, onChange }) {
  return (
    <fieldset id="tower-height" className="my-2 min-w-0 scroll-mt-4 text-xs">
      <legend className="mb-1 font-bold">{index < 0 ? 'New tower height' : 'Tower ' + (index + 1) + ' height'}</legend>
      <div className="grid grid-cols-3 gap-1.5">
        {[72, 84, 96].map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={Number(height) === option}
            disabled={option >= ceiling}
            onClick={() => onChange(option)}
            className={`min-h-11 disabled:opacity-40 rounded border px-2 py-1.5 text-xs font-bold transition ${
              height === option ? 'border-brand-orange bg-brand-orange text-white' : 'border-stone-300 bg-white text-stone-700 hover:border-brand-orange'
            }`}
          >
            {option}"
          </button>
        ))}
      </div>
      {height !== 72 && ceiling > 72 && <p className="mt-1 text-stone-600">72″ converts this tower to a pantry.</p>}
      {height >= ceiling && <p role="alert" className="mt-1 font-bold text-red-700">Choose a tower height below the {ceiling}" ceiling.</p>}
    </fieldset>
  );
}

function ModulePalette({ height, onAdd, productCatalog, isCatalogReady }) {
  const [dragCode, setDragCode] = useState('');
  const [selectedWidths, setSelectedWidths] = useState({});

  return (
    <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
      {plannerConfigs.filter(config => (Number(height) === 72) === (['PN', 'PN2D'].includes(config.code))).map((config) => {
        const code = getPlannerCode(config.code, height);
        const widthOptions = getWidthOptions(config.code);
        const selectedWidth = widthOptions.includes(Number(selectedWidths[config.code])) ? Number(selectedWidths[config.code]) : widthOptions[0];
        const tooltip = `${config.title}: ${config.note}. Width choices: ${widthOptions.join(' / ')}".`;

        return (
          <article
            key={config.code}
            draggable
            title={tooltip}
            onDragStart={(event) => {
              setDragCode(config.code);
              event.dataTransfer.setData('text/plain', config.code);
              event.dataTransfer.setData('application/closet-module-width', String(selectedWidth));
              event.dataTransfer.effectAllowed = 'copy';
            }}
            onDragEnd={() => setDragCode('')}
            className={`rounded border bg-white p-1.5 transition hover:border-brand-orange hover:shadow-sm ${
              dragCode === config.code ? 'border-brand-orange' : 'border-stone-200'
            }`}
          >
            <button type="button" onClick={() => onAdd(config.code, null, selectedWidth)} className="flex w-full items-center gap-1.5 text-left">
              <ConfigMiniIcon code={config.code} />
              <span className="min-w-0">
                <span className="block text-xs font-bold text-stone-900">{config.title}</span>
                <span className="mt-0.5 block text-[11px] font-semibold text-brand-orange">{code}</span>
              </span>
            </button>
            <select
              value={selectedWidth}
              onChange={(event) => setSelectedWidths((current) => ({ ...current, [config.code]: Number(event.target.value) }))}
              onClick={(event) => event.stopPropagation()}
              className="mt-1 w-full rounded border border-stone-300 bg-white px-1.5 py-1 text-xs font-bold text-stone-700"
              aria-label={`${config.title} width`}
            >
              {widthOptions.map((width) => (
                <option key={width} value={width}>
                  {width}" bay
                </option>
              ))}
            </select>
          </article>
        );
      })}
    </div>
  );
}
function ConfigMiniIcon({ code }) {
  const shelfRows = code === 'SHELF' ? [0, 1, 2, 3, 4, 5] : code === 'HS' ? [3, 4, 5] : code === 'S3D' ? [0, 1, 2] : code === 'S2D' ? [0, 1, 2, 3] : code === 'H3D' ? [0] : [];
  const drawerRows = code === 'S2D' ? [4, 5] : ['S3D', 'H3D'].includes(code) ? [3, 4, 5] : [];
  const rodRows = code === 'DH' ? [1, 3] : code === 'LH' ? [1] : code === 'HS' ? [0] : code === 'H3D' ? [1] : [];

  return (
    <span className="relative grid h-8 w-6 shrink-0 grid-rows-[repeat(6,1fr)] overflow-hidden rounded border border-stone-300 bg-white px-1 py-1 shadow-inner" aria-hidden="true">
      <span className="absolute inset-y-1 left-1 w-px bg-stone-300" />
      <span className="absolute inset-y-1 right-1 w-px bg-stone-300" />
      {code === 'FR' && <><span className="absolute inset-x-1 top-1 h-px bg-stone-500" /><span className="absolute inset-x-1 top-1/2 h-px bg-stone-500" /><span className="absolute inset-x-1 bottom-1.5 h-px bg-stone-500" /></>}
      {Array.from({ length: 6 }, (_, index) => {
        const showShelf = shelfRows.includes(index);
        const showDrawer = drawerRows.includes(index);
        const showRod = rodRows.includes(index);

        return (
          <span key={index} className="relative block">
            {showShelf && <span className="absolute inset-x-0 top-1/2 h-px bg-stone-500" />}
            {showDrawer && (
              <span className="absolute inset-x-0 top-0.5 h-1.5 rounded-sm bg-stone-300 ring-1 ring-stone-500">
                <span className="absolute left-1/2 top-1/2 h-0.5 w-2 -translate-x-1/2 -translate-y-1/2 rounded bg-stone-600" />
              </span>
            )}
            {showRod && (
              <>
                <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded bg-brand-orange" />
                <span className="absolute left-1.5 top-[calc(50%+2px)] h-2 w-px bg-brand-orange" />
                <span className="absolute right-1.5 top-[calc(50%+2px)] h-2 w-px bg-brand-orange" />
              </>
            )}
          </span>
        );
      })}
    </span>
  );
}

function PlannerWall({ modules, height, wallWidth, onDropModule, onRemove, onMove, onReorder, onWidthChange }) {
  const assembledWidth = modules.length ? getAssembledWidth(modules) : 0;
  const requiredWidth = modules.length ? getRequiredWidth(assembledWidth) : 0;
  const remainingWidth = Number((Number(wallWidth) - requiredWidth).toFixed(2));
  const fits = modules.length > 0 && remainingWidth >= 0;
  const handleDrop = (event, targetIndex = modules.length) => {
    event.preventDefault();
    const moduleId = event.dataTransfer.getData('application/closet-module-id');
    const configCode = event.dataTransfer.getData('text/plain');

    if (moduleId) {
      onReorder(moduleId, targetIndex);
      return;
    }

    if (configCode) {
      const width = Number(event.dataTransfer.getData('application/closet-module-width'));
      onDropModule(configCode, targetIndex, Number.isFinite(width) ? width : null);
    }
  };

  return (
    <section
      className="rounded border border-stone-200 bg-white p-3"
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(event) => handleDrop(event)}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-stone-950">Wall Plan</h2>
          <p className="text-xs font-semibold text-stone-500">Order controls the preview. Product matching ignores order.</p>
        </div>
        <span className={`rounded px-2 py-1 text-xs font-bold ${fits ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
          {modules.length ? (fits ? 'Fits wall' : 'Needs more width') : 'Drop modules here'}
        </span>
      </div>

      <div className="min-h-[150px] rounded border border-dashed border-stone-300 bg-stone-50 p-2">
        {modules.length === 0 ? (
          <div className="grid h-[130px] place-items-center text-center text-sm font-semibold text-stone-400">
            Drag one of the 7 configurations here
          </div>
        ) : (
          <div className="overflow-x-auto">
            <div className="relative mb-2 flex items-center pt-5">
              <div className="absolute left-0 top-0 text-xs font-bold uppercase tracking-wide text-stone-500">Move</div>
              {modules.map((module, index) => {
                const visualWidth = Math.max(86, module.width * 4.2);

                return (
                  <div
                    key={`move-${module.id}`}
                    className="grid shrink-0 grid-cols-2 items-center px-1"
                    style={{ width: `${visualWidth + (index === 0 ? 16 : 8)}px` }}
                  >
                    <button
                      type="button"
                      onClick={() => onMove(index, -1)}
                      disabled={index === 0}
                      className="grid h-7 w-7 place-items-center justify-self-start rounded border border-stone-300 bg-white text-sm font-bold text-stone-700 disabled:opacity-25"
                      title="Move tower left"
                    >
                      &lt;
                    </button>
                    <button
                      type="button"
                      onClick={() => onMove(index, 1)}
                      disabled={index === modules.length - 1}
                      className="grid h-7 w-7 place-items-center justify-self-end rounded border border-stone-300 bg-white text-sm font-bold text-stone-700 disabled:opacity-25"
                      title="Move tower right"
                    >
                      &gt;
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="flex min-h-[130px] items-stretch">
              {modules.map((module, index) => {
                const widthOptions = getWidthOptions(module.configCode);
                const visualWidth = Math.max(86, module.width * 4.2);

                return (
                  <div
                    key={module.id}
                    className="group flex shrink-0 items-stretch"
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData('application/closet-module-id', module.id);
                      event.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragOver={(event) => {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'move';
                    }}
                    onDrop={(event) => {
                      event.stopPropagation();
                      handleDrop(event, index);
                    }}
                  >
                    {index === 0 && <div className="w-2 rounded-l bg-stone-300" title="Left side panel" />}
                    <div
                      className="flex flex-col justify-between border-y border-stone-300 bg-white p-2"
                      style={{ width: `${visualWidth}px` }}
                      title={`${module.label}`}
                    >
                      <div>
                        <div className="truncate text-sm font-bold text-stone-900">{towerNames[module.code] || module.code}</div>
                        <div className="text-xs font-semibold text-stone-500">{module.code} · {height}"H</div>
                      </div>
                      <select
                        value={module.width}
                        onChange={(event) => onWidthChange(module.id, Number(event.target.value))}
                        className="mt-3 rounded border border-stone-300 bg-white px-1 py-1 text-xs font-bold text-stone-700"
                      >
                        {widthOptions.map((width) => (
                          <option key={width} value={width}>
                            {width}" bay
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => onRemove(module.id)}
                        className="mt-2 rounded border border-red-200 bg-red-50 px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-100"
                      >
                        Remove tower
                      </button>
                    </div>
                    <div className="w-2 bg-stone-300" title={index === modules.length - 1 ? 'Right side panel' : 'Shared divider panel'} />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="mt-2 grid grid-cols-4 gap-1.5 text-xs">
        <div className="rounded bg-stone-50 px-2 py-1.5">
          <div className="font-semibold text-stone-500">Total system size</div>
          <div className="text-sm font-bold text-stone-950">{modules.length ? `${assembledWidth.toFixed(2)}"` : '-'}</div>
        </div>
        <div className="rounded bg-stone-50 px-2 py-1.5">
          <div className="font-semibold text-stone-500">Wall needed</div>
          <div className="text-sm font-bold text-stone-950">{modules.length ? `${requiredWidth.toFixed(2)}"` : '-'}</div>
        </div>
        <div className="rounded bg-stone-50 px-2 py-1.5">
          <div className="font-semibold text-stone-500">Remaining</div>
          <div className={`text-sm font-bold ${fits ? 'text-emerald-700' : 'text-red-700'}`}>{modules.length ? `${remainingWidth.toFixed(2)}"` : '-'}</div>
        </div>
        <div className="rounded bg-stone-50 px-2 py-1.5">
          <div className="font-semibold text-stone-500">Towers</div>
          <div className="text-sm font-bold text-stone-950">{modules.length || '-'}</div>
        </div>
      </div>
    </section>
  );
}

export function ReachInPlanView({ modules, alignment, wallWidth, roomDepth, openingWidth, openingLeft, openingRight, doorType, height, onPickBay, drawerWarnings = [] }) {
  const backWidth = Math.max(1, Number(wallWidth) || 0);
  const reachDepth = Math.max(depth, Number(roomDepth) || depth);
  const doorWidth = Math.max(0, Number(openingWidth) || 0);
  const leftReturn = Math.max(0, Number(openingLeft) || 0);
  const rightReturn = Math.max(0, Number(openingRight) || 0);
  const remainingDepth = Math.max(0, reachDepth - depth);
  const assembledWidth = modules.length ? getAssembledWidth(modules) : 0;
  const requiredWidth = modules.length ? getRequiredWidth(assembledWidth) : 0;
  const openingTotal = leftReturn + doorWidth + rightReturn;
  const openingMatchesWall = Math.abs(openingTotal - backWidth) < 0.01;
  const openingStart = Math.min(backWidth, leftReturn);
  const openingEnd = Math.min(backWidth, leftReturn + doorWidth);
  const openingClear = doorWidth >= 24;
  const fitsWidth = modules.length > 0 && backWidth >= requiredWidth && openingMatchesWall && openingClear;
  const padding = 30;
  const viewWidth = 640;
  const viewHeight = 340;
  const wallPx = 7;
  const drawingWidth = Math.max(backWidth, assembledWidth);
  const scale = Math.min((viewWidth - padding * 2) / drawingWidth, (viewHeight - padding * 2) / reachDepth);
  const toX = (value) => padding + value * scale;
  const toY = (value) => padding + value * scale;
  const runStart = getReachInStart(backWidth, assembledWidth, alignment);
  const segments = getModuleSegments(modules, runStart);
  const sharedDividerCenters = getSharedDividerCenters(modules, runStart);
  const wallCenter = backWidth / 2;
  const slidingDividerAligned = doorType !== 'sliding' || sharedDividerCenters.some((dividerCenter) => Math.abs(dividerCenter - wallCenter) <= 0.5);
  const drawerAccessClear = drawerWarnings.length === 0;
  const planIsClear = fitsWidth && slidingDividerAligned && drawerAccessClear;

  return (
    <section className="rounded border border-stone-200 bg-white p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-stone-950">Reach-in Plan</h2>
          <p className="text-xs font-semibold text-stone-500">Back wall closet with side walls, front returns, opening, and 14" unit depth.</p>
        </div>
        {modules.length > 0 && (
          <span className={`rounded px-2 py-1 text-xs font-bold ${planIsClear ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
            {planIsClear ? 'Fits back wall' : 'Needs fixes'}
          </span>
        )}
      </div>
      {drawerWarnings.length > 0 && (
        <div className="mb-2 grid gap-1.5">
          {drawerWarnings.map((warning) => (
            <div key={warning} className="rounded bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
              {warning}
            </div>
          ))}
        </div>
      )}
      <svg viewBox={`0 0 ${viewWidth} ${viewHeight}`} className="h-[300px] w-full rounded bg-stone-50 sm:h-[340px] xl:h-[min(72vh,680px)]">
        <rect x={toX(0)} y={toY(0)} width={backWidth * scale} height={reachDepth * scale} className="fill-white stroke-stone-200" strokeWidth="1.5" />
        <rect x={toX(0)} y={toY(0) - wallPx / 2} width={backWidth * scale} height={wallPx} rx="1" className="fill-stone-600" />
        <rect x={toX(0) - wallPx / 2} y={toY(0)} width={wallPx} height={reachDepth * scale} rx="1" className="fill-stone-500" />
        <rect x={toX(backWidth) - wallPx / 2} y={toY(0)} width={wallPx} height={reachDepth * scale} rx="1" className="fill-stone-500" />
        {openingStart > 0 && <rect x={toX(0)} y={toY(reachDepth) - wallPx / 2} width={openingStart * scale} height={wallPx} rx="1" className="fill-stone-500" />}
        {backWidth - openingEnd > 0 && <rect x={toX(openingEnd)} y={toY(reachDepth) - wallPx / 2} width={(backWidth - openingEnd) * scale} height={wallPx} rx="1" className="fill-stone-500" />}
        <line x1={toX(openingStart)} y1={toY(reachDepth)} x2={toX(openingEnd)} y2={toY(reachDepth)} className="stroke-stone-400" strokeWidth="2" strokeDasharray="5 4" />
        <rect x={toX(runStart)} y={toY(0)} width={assembledWidth * scale} height={depth * scale} className="fill-brand-orange/70 stroke-orange-800" />
        {assembledWidth > backWidth && (
          <g>
            <rect x={toX(backWidth)} y={toY(0)} width={(assembledWidth - backWidth) * scale} height={depth * scale} className="fill-red-200/80 stroke-red-700" strokeDasharray="5 3" />
            <text x={toX(backWidth + (assembledWidth - backWidth) / 2)} y={toY(depth / 2) + 4} textAnchor="middle" className="fill-red-800 text-[10px] font-bold">
              {formatInches(assembledWidth - backWidth)} over wall
            </text>
          </g>
        )}
        {doorType === 'sliding' && (
          <g>
            <rect x={toX(openingStart)} y={toY(reachDepth) - 7} width={(doorWidth / 2) * scale} height="5" className="fill-stone-300/80 stroke-stone-600" />
            <rect x={toX(openingStart + doorWidth / 2)} y={toY(reachDepth) - 12} width={(doorWidth / 2) * scale} height="5" className="fill-stone-200/90 stroke-stone-600" />
            <line x1={toX(wallCenter)} y1={toY(0)} x2={toX(wallCenter)} y2={toY(reachDepth)} className={slidingDividerAligned ? 'stroke-emerald-600' : 'stroke-red-600'} strokeWidth="2" strokeDasharray="4 3" />
            <text x={toX(wallCenter)} y={toY(depth) + 14} textAnchor="middle" className={slidingDividerAligned ? 'fill-emerald-700 text-[10px] font-bold' : 'fill-red-700 text-[10px] font-bold'}>
              sliding centerline
            </text>
          </g>
        )}

        {segments.map(({ module, start, length, center }, index) => (
          <g key={'reach-plan-'+module.id} {...(onPickBay && {
            role:'button',tabIndex:0, className:'cursor-pointer', 'aria-label':'Edit tower '+(index+1),
            onClick:()=>onPickBay(module.id),
            onKeyDown:e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onPickBay(module.id)}}
          })}>
            <rect
              x={toX(start)}
              y={toY(1.4)}
              width={length * scale}
              height={(depth - 2.8) * scale}
              className={index % 2 ? 'fill-orange-200/75 stroke-orange-800' : 'fill-orange-100/75 stroke-orange-800'}
            />
            <text x={toX(center)} y={toY(depth / 2) + 3} textAnchor="middle" className="fill-stone-900 text-[10px] font-bold">
              {onPickBay ? index+1+" ·" : module.code} {module.width}"
            </text>
          </g>
        ))}

        {remainingDepth > 0 && (
          <g>
            <rect x={toX(0)} y={toY(depth)} width={backWidth * scale} height={remainingDepth * scale} className="fill-stone-200/45 stroke-stone-400" strokeDasharray="4 3" />
            <text x={toX(backWidth / 2)} y={toY(depth + remainingDepth / 2) + 4} textAnchor="middle" className="fill-stone-700 text-[11px] font-bold">
              {formatInches(remainingDepth)} clear depth beyond 14" unit
            </text>
          </g>
        )}

        <text x={toX(backWidth / 2)} y={toY(0) - 10} textAnchor="middle" className="fill-stone-700 text-[11px] font-bold">
          Back wall {formatInches(backWidth)}
        </text>
        <text x={toX(backWidth) - 8} y={toY(depth / 2)} textAnchor="end" className="fill-orange-800 text-[10px] font-bold">
          14" unit
        </text>
        <text x={toX(backWidth) - 8} y={toY(reachDepth / 2)} textAnchor="end" className="fill-stone-600 text-[10px] font-bold">
          Depth {formatInches(reachDepth)}
        </text>
        <text x={toX(leftReturn + doorWidth / 2)} y={toY(reachDepth) + 18} textAnchor="middle" className="fill-emerald-700 text-[10px] font-bold">
          Opening {formatInches(doorWidth)}
        </text>
        {leftReturn > 0 && (
          <text x={toX(leftReturn / 2)} y={toY(reachDepth) + 18} textAnchor="middle" className="fill-stone-500 text-[10px] font-bold">
            L {formatInches(leftReturn)}
          </text>
        )}
        {rightReturn > 0 && (
          <text x={toX(openingEnd + rightReturn / 2)} y={toY(reachDepth) + 18} textAnchor="middle" className="fill-stone-500 text-[10px] font-bold">
            R {formatInches(rightReturn)}
          </text>
        )}
      </svg>
    </section>
  );
}

function captureGenerationSource(canvas, maxDimension, square = false) {
  if (square) {
    const output = document.createElement('canvas');
    const outputSize = maxDimension || Math.min(canvas.width, canvas.height);
    const sourceSize = Math.min(canvas.width, canvas.height);
    const sourceX = Math.max(0, (canvas.width - sourceSize) / 2);
    const sourceY = Math.max(0, (canvas.height - sourceSize) / 2);
    output.width = outputSize;
    output.height = outputSize;
    output.getContext('2d').drawImage(canvas, sourceX, sourceY, sourceSize, sourceSize, 0, 0, outputSize, outputSize);
    return output.toDataURL('image/png');
  }

  if (!maxDimension || Math.max(canvas.width, canvas.height) <= maxDimension) return canvas.toDataURL('image/png');
  const scale = maxDimension / Math.max(canvas.width, canvas.height);
  const output = document.createElement('canvas');
  output.width = Math.max(1, Math.round(canvas.width * scale));
  output.height = Math.max(1, Math.round(canvas.height * scale));
  output.getContext('2d').drawImage(canvas, 0, 0, output.width, output.height);
  return output.toDataURL('image/png');
}

function GeneratePhotosButton({ drawing, installationType, onGenerated }) {
  const [status, setStatus] = useState('');
  const [statusType, setStatusType] = useState('idle');
  const [busy, setBusy] = useState(false);
  const [generationProfile, setGenerationProfile] = useState('draft');
  const shots = getPhotoExportPlan(drawing, installationType);
  const realPhotoShelfMethod = (drawing.towers || drawing.towerSpecs || [])
    .some((tower) => ['S7', 'S8'].includes(String(tower.code || '').toUpperCase()))
    && Number(drawing.height) >= 96;

  const generatePhotos = async () => {
    const canvas = document.querySelector('canvas');
    if (!canvas) {
      setStatus('Geometry canvas is not ready.');
      return;
    }

    setBusy(true);
    setStatusType('working');
    setStatus(realPhotoShelfMethod
      ? `Creating ${shots.length} real-photo-based ${shots.length === 1 ? 'draft' : 'drafts'} with geometry correction...`
      : `Generating ${shots.length} ${shots.length === 1 ? 'photo' : 'photos'}...`);

    try {
      const response = await fetch('/api/generate-photos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          handle: drawing.handle,
          height: drawing.height,
          assembledWidth: drawing.assembledWidth,
          towerSpecs: (drawing.towers || drawing.towerSpecs || []).map((tower) => ({ code: tower.code, width: tower.width })),
          installationType,
          shots,
          generationProfile,
          geometryDataUrl: captureGenerationSource(
            canvas,
            realPhotoShelfMethod || generationProfile === 'final' ? 2048 : 1024,
            realPhotoShelfMethod,
          ),
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Photo generation failed.');

      setStatus(payload.renderMode === 'real-photo-two-pass'
        ? `${payload.generated.length} real-photo-based ${payload.generated.length === 1 ? 'draft' : 'drafts'} saved after geometry correction.`
        : `${payload.generated.length} ${payload.generated.length === 1 ? 'photo' : 'photos'} generated.`);
      setStatusType('success');
      onGenerated?.();
    } catch (error) {
      setStatus(error.message);
      setStatusType('error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      {realPhotoShelfMethod && (
        <span className="rounded border border-sky-300 bg-sky-50 px-2 py-1.5 text-xs font-black text-sky-800">
          Real photo · 2-pass
        </span>
      )}
      <select
        value={generationProfile}
        onChange={(event) => setGenerationProfile(event.target.value)}
        disabled={busy}
        aria-label="Photo generation quality"
        className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs font-bold text-stone-700 disabled:opacity-60"
      >
        <option value="draft">Economy draft · 1024 low</option>
        <option value="final">Final quality · 2048 high</option>
      </select>
      <button
        type="button"
        onClick={generatePhotos}
        disabled={busy}
        className="rounded bg-brand-orange px-3 py-1.5 text-sm font-black text-white shadow-sm transition hover:bg-orange-700 disabled:cursor-wait disabled:opacity-60"
      >
        {busy
          ? (realPhotoShelfMethod ? 'Creating real photo...' : 'Generating...')
          : realPhotoShelfMethod
            ? `Create ${shots.length} real-photo ${shots.length === 1 ? 'draft' : 'drafts'}`
            : `Generate ${shots.length} ${generationProfile === 'draft' ? 'draft' : 'final'} ${shots.length === 1 ? 'photo' : 'photos'}`}
      </button>
      {status && (
        <span className={`max-w-md rounded px-2 py-1 text-xs font-bold ${statusType === 'error' ? 'bg-red-50 text-red-700' : statusType === 'success' ? 'bg-emerald-50 text-emerald-700' : 'text-stone-600'}`}>
          {status}
        </span>
      )}
    </div>
  );
}

function GeneratedPhotoGallery({ drawing, onSelectHandle, refreshToken }) {
  const [photos, setPhotos] = useState([]);
  const [status, setStatus] = useState('Loading generated drafts...');
  const [sceneFilter, setSceneFilter] = useState('all');
  const handleSlug = seoSlug(drawing.handle);

  useEffect(() => {
    let ignore = false;

    fetch('/api/photo-drafts')
      .then((response) => response.json())
      .then((payload) => {
        if (ignore) return;
        const allPhotos = Array.isArray(payload.photos) ? payload.photos : [];
        setPhotos(allPhotos);
        setStatus(allPhotos.length ? '' : 'No generated drafts have been saved yet.');
      })
      .catch((error) => {
        if (!ignore) setStatus(error.message);
      });

    return () => {
      ignore = true;
    };
  }, [refreshToken]);

  const matchingPhotos = photos.filter((photo) => photo.name.startsWith(`${handleSlug}-`));
  const displayedPhotos = matchingPhotos.filter((photo) => {
    if (sceneFilter === 'product') return photo.name.includes('-product-hero-');
    if (sceneFilter === 'reach-in') return photo.name.includes('-reach-in-installed-');
    if (sceneFilter === 'walk-in') return photo.name.includes('-walk-in-hero-');
    return true;
  });
  const availableHandles = [...new Set(photos.map((photo) => photo.name.split(/-(?:product-hero|reach-in-installed|walk-in-hero)-/)[0]).filter(Boolean))].sort();

  return (
    <section className="h-full overflow-y-auto bg-stone-100 p-4">
      <div className="mx-auto max-w-7xl">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand-orange">AI realistic drafts</p>
            <h2 className="mt-1 text-xl font-black text-stone-950">Generated Photos</h2>
            <p className="mt-1 text-sm text-stone-600">
              Saved under <code>assets/drafts/generated-photos</code>. These are drafts only and are never added to exports without approval.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {[
              ['all', 'All'],
              ['product', 'Product only'],
              ['reach-in', 'Installed reach-in'],
              ['walk-in', 'Walk-in'],
            ].map(([filter, label]) => (
              <button
                key={filter}
                type="button"
                onClick={() => setSceneFilter(filter)}
                className={`rounded-full px-3 py-1 text-xs font-bold shadow-sm ${sceneFilter === filter ? 'bg-brand-orange text-white' : 'bg-white text-stone-600 hover:bg-stone-200'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {status ? (
          <div className="rounded border border-dashed border-stone-300 bg-white p-8 text-center text-sm font-semibold text-stone-500">{status}</div>
        ) : matchingPhotos.length === 0 ? (
          <div className="rounded border border-dashed border-amber-300 bg-amber-50 p-8 text-center">
            <p className="text-base font-black text-stone-900">No generated photos for {drawing.handle}</p>
            <p className="mt-2 text-sm font-semibold text-stone-600">The gallery never substitutes photos from another SKU.</p>
            <p className="mt-4 text-xs font-bold uppercase tracking-wide text-stone-500">Choose a SKU with generated drafts</p>
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              {availableHandles.map((handle) => (
                <button
                  key={handle}
                  type="button"
                  onClick={() => onSelectHandle?.(handle.toUpperCase())}
                  className="rounded border border-brand-orange bg-white px-3 py-1.5 text-xs font-bold uppercase text-brand-orange hover:bg-brand-orange hover:text-white"
                >
                  {handle}
                </button>
              ))}
            </div>
          </div>
        ) : displayedPhotos.length === 0 ? (
          <div className="rounded border border-dashed border-stone-300 bg-white p-8 text-center text-sm font-semibold text-stone-500">
            No {sceneFilter.replace('-', ' ')} draft has been generated for {drawing.handle}.
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {displayedPhotos.map((photo) => (
              <article key={photo.name} className="overflow-hidden rounded-lg border border-stone-200 bg-white shadow-sm">
                <div className="aspect-square bg-stone-50">
                  <img src={photo.url} alt={photo.name.replace(/-/g, ' ')} className="h-full w-full object-contain" />
                </div>
                <div className="border-t border-stone-200 p-3">
                  <p className="break-all text-xs font-bold text-stone-800">{photo.name}</p>
                  <p className="mt-1 text-[11px] font-semibold text-amber-700">Draft · awaiting approval</p>
                  <a href={photo.url} download={photo.name} className="mt-2 inline-block text-sm font-bold text-brand-orange underline">Download photo</a>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function PartsList({ parts }) {
  const groups = pickListGroups;
  const aggregatedParts = aggregatePartsBySku(parts);

  return (
    <section className="min-w-0 rounded border border-stone-200 bg-white p-4">
      <h2 className="text-lg font-bold text-stone-950">Pick List</h2>
      <div className="mt-3 grid gap-4">
        {groups.map((group) => {
          const items = aggregatedParts
            .filter((part) => part.category === group)
            .sort(comparePickParts);

          if (!items.length) return null;

          return (
            <div key={group} className="min-w-0">
              <h3 className="text-sm font-bold uppercase text-brand-orange">{group}</h3>
              <div className="mt-2 w-full max-w-full overflow-x-auto rounded border border-stone-200">
                <table className="min-w-[620px] w-full text-left text-sm sm:min-w-[760px]">
                  <thead className="bg-stone-50 text-xs uppercase text-stone-500">
                    <tr>
                      <th className="px-3 py-2">Qty</th>
                      <th className="px-3 py-2">SKU</th>
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((part) => (
                      <tr key={`${part.category}-${part.sku}-${part.name}`} className="border-t border-stone-100">
                        <td className="px-3 py-2 font-bold text-stone-950">{part.quantity}</td>
                        <td className="px-3 py-2 font-bold text-stone-700">{part.sku}</td>
                        <td className="px-3 py-2 font-semibold text-stone-800">{part.name}</td>
                        <td className="px-3 py-2 text-stone-600">{part.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function AddedPartsSection({ items, plannedWidths }) {
  if (!items.length) return null;
  return (
    <section className="print-break-avoid min-w-0 rounded border border-orange-200 bg-orange-50 p-4">
      <h2 className="text-lg font-bold text-stone-950">Added Parts</h2>
      <p className="mt-1 text-sm font-semibold text-stone-600">Loose parts selected in addition to the closet kit.</p>
      <div className="mt-3 grid gap-2">
        {items.map((item) => <div key={`${item.sku}-${item.width}-${Boolean(item.pantryAuto)}`} className="rounded border border-orange-200 bg-white px-3 py-2 text-sm">
          <div className="flex flex-wrap justify-between gap-2"><span className="font-bold text-stone-950">{item.name || item.sku}{item.width ? ` · ${item.width}\"` : ''}</span><span className="font-bold text-stone-950">Qty {item.quantity} · {money(item.price * item.quantity)}</span></div>
          <div className="mt-1 text-xs font-semibold text-stone-600">{item.sku} · {money(item.price)} each</div>
          {item.width > 0 && !plannedWidths.includes(Number(item.width)) && <div className="mt-2 text-xs font-bold text-amber-800">Warning: no matching {item.width}&quot; tower bay exists in this plan.</div>}
        </div>)}
      </div>
    </section>
  );
}

function serializeSvgWithInlineStyles(svg) {
  const clone = svg.cloneNode(true);
  const sourceNodes = [svg, ...svg.querySelectorAll('*')];
  const cloneNodes = [clone, ...clone.querySelectorAll('*')];
  const properties = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline', 'opacity'];

  sourceNodes.forEach((node, index) => {
    const computed = window.getComputedStyle(node);
    properties.forEach((property) => cloneNodes[index]?.style.setProperty(property, computed.getPropertyValue(property)));
  });

  clone.removeAttribute('class');
  return new XMLSerializer().serializeToString(clone);
}

function isDrawerTower(module) {
  return Boolean(module.additions?.drawers?.length) || ['S3D', 'H3D', 'S2D'].includes(module.code) || (module.code === 'PN' && Boolean(module.pantry?.drawers?.length));
}

function SummaryMetricGrid({ items, layout = 'horizontal' }) {
  const metricClass = layout === 'rail' ? 'grid grid-cols-2 gap-2 text-xs' : 'grid grid-cols-4 gap-1.5 text-xs';

  return (
    <div className={metricClass}>
      {items.map(({ label, value, tone = 'text-stone-950' }) => (
        <div key={label} className="rounded bg-stone-50 px-2 py-1.5">
          <div className="font-semibold text-stone-500">{label}</div>
          <div className={`text-sm font-bold ${tone}`}>{value}</div>
        </div>
      ))}
    </div>
  );
}

function ReachInSpaceSummary({ planDetails, onEdit, children }) {
  const doorLabel = reachInDoorTypes.find((type) => type.value === planDetails.doorType)?.label || 'No door / regular';
  const items = [
    { label: 'Back wall', value: formatInches(planDetails.wallWidth || 0) },
    { label: 'Closet depth', value: formatInches(planDetails.roomDepthInput || planDetails.roomDepth || 0) },
    { label: 'Ceiling', value: formatInches(planDetails.ceilingHeight || 0), tone: planDetails.ceilingClear ? 'text-emerald-700' : 'text-red-700' },
    { label: 'Opening', value: formatInches(planDetails.openingWidth || 0), tone: planDetails.openingClear ? 'text-stone-950' : 'text-red-700' },
    { label: 'Return walls', value: `${formatInches(planDetails.openingLeft || 0)} / ${formatInches(planDetails.openingRight || 0)}` },
    { label: 'Open total', value: formatInches(planDetails.openingTotal || 0), tone: planDetails.openingMatchesWall ? 'text-emerald-700' : 'text-red-700' },
    { label: 'Total system size', value: planDetails.assembledWidth ? `${planDetails.assembledWidth.toFixed(2)}"` : 'Add towers to calculate' },
    { label: 'Door type', value: doorLabel },
    {
      label: 'Drawer access',
      value: planDetails.drawerAccessClear ? 'OK' : 'Blocked',
      tone: planDetails.drawerAccessClear ? 'text-emerald-700' : 'text-red-700',
    },
    {
      label: 'Sliding divider',
      value: planDetails.doorType === 'sliding' ? (planDetails.slidingDividerAligned ? 'Centered' : 'Off center') : 'N/A',
      tone: planDetails.slidingDividerAligned ? 'text-emerald-700' : 'text-red-700',
    },
  ];

  return (
    <section className="rounded border border-stone-200 bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-stone-950">Closet space summary</h2>
        <button type="button" onClick={onEdit} className="rounded border border-stone-300 px-2 py-1 text-xs font-bold text-stone-700 hover:border-brand-orange">
          Edit
        </button>
      </div>
      <div className="mt-3">
        <SummaryMetricGrid items={items} />
      </div>
      {planDetails.drawerWarnings?.length > 0 && (
        <div className="mt-3 grid gap-2">
          {planDetails.drawerWarnings.map((warning) => (
            <div key={warning} className="rounded bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
              {warning}
            </div>
          ))}
        </div>
      )}
      {children}
    </section>
  );
}

function ReachInClosetDetailsSummary({ planDetails, moduleCount, embedded = false }) {
  const details = [
    ['Tallest tower', formatInches(planDetails.height || 0)],
    ['Closet unit depth', formatInches(depth)],
    ['Assembled', moduleCount ? `${planDetails.assembledWidth.toFixed(2)}"` : '-'],
    ['Wall needed', moduleCount ? `${planDetails.requiredWidth.toFixed(2)}"` : '-'],
    ['Remaining', moduleCount ? `${planDetails.remainingWidth.toFixed(2)}"` : '-'],
    ['Towers', moduleCount || '-'],
    ['Clear depth', formatInches(planDetails.clearDepth || 0)],
    ['Fit', planDetails.fits ? 'Fits' : 'Needs adjustment'],
  ];

  const content = (
    <>
      <h3 className="text-sm font-bold text-stone-950">Closet details</h3>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        {details.map(([label, value]) => (
          <div key={label} className="rounded bg-stone-50 px-2 py-1.5">
            <dt className="font-semibold text-stone-500">{label}</dt>
            <dd className="mt-0.5 font-bold text-stone-950">{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );

  if (embedded) {
    return <div className="mt-3 border-t border-stone-200 pt-3">{content}</div>;
  }

  return (
    <section className="rounded border border-stone-200 bg-white p-3">
      {content}
    </section>
  );
}

function ModuleControlStrip({ onEditParts, modules, height, ceiling, onHeight, onRemove, onMove, onWidthChange, productBySignature, productCatalog, isCatalogReady }) {
  if (modules.length === 0) {
    return (
      <section className="min-w-0 border-b border-stone-200 bg-white p-3">
        <div className="rounded border border-dashed border-stone-300 bg-stone-50 p-4 text-center text-sm font-semibold text-stone-400">
          Build your closet by clicking or dragging any available configuration.
        </div>
      </section>
    );
  }

  return (
    <section className="min-w-0 border-b border-stone-200 bg-white p-3">
      <h2 className="mb-2 text-sm font-bold text-stone-950">Tower selected</h2>
      <div className="w-full overflow-x-auto pb-1">
        <div className="flex min-w-max items-start gap-2">
        {modules.map((module, index) => {
          const widthOptions = getWidthOptions(module.configCode);
          const supportedWidthOptions = getReachInSupportedWidthOptions(modules, index, widthOptions, height, productBySignature, productCatalog, isCatalogReady);

          return (
            <article key={module.id} className="w-[6.25rem] shrink-0 rounded border border-stone-200 bg-stone-50 p-2">
              <div className="min-w-0">
                <div className="line-clamp-2 min-h-8 text-xs font-bold leading-4 text-stone-950" title={towerNames[module.code] || module.code}>
                  {towerNames[module.code] || module.code}
                </div>
                <div className="text-[11px] font-semibold text-stone-500">{module.code} / {module.height}"H</div>
              </div>
              <div className="mt-2 grid items-center gap-1">
                <select
                  value={module.width}
                  onChange={(event) => onWidthChange(module.id, Number(event.target.value))}
                  className="min-w-0 rounded border border-stone-300 bg-white px-1.5 py-1 text-xs font-bold text-stone-700"
                >
                  {supportedWidthOptions.length === 0 ? (
                    <option value={module.width}>No width options</option>
                  ) : supportedWidthOptions.map((width) => (
                    <option key={width} value={width}>
                      {width}" bay
                    </option>
                  ))}
                </select>
                <button type="button" className="rounded bg-orange-700 px-1 py-2 text-xs font-bold text-white" onClick={() => onEditParts(module.id)}>Drawers and shelves</button>
                <select aria-label={'Tower ' + (index+1) + ' height'} value={module.height}
                  className="min-w-0 rounded border border-stone-300 bg-white px-1 py-1 text-xs font-bold"
                  onChange={event => onHeight(module.id, Number(event.target.value))}>
                  {[72,84,96].map(h => <option key={h} disabled={h >= ceiling} value={h}>{h}" high</option>)}
                </select>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={() => onMove(index, -1)}
                    disabled={index === 0}
                    className="grid h-7 place-items-center rounded border border-stone-300 bg-white text-sm font-bold text-stone-700 disabled:opacity-25"
                    title="Move tower left"
                    aria-label={`Move ${towerNames[module.code] || module.code} left`}
                  >
                    &lt;
                  </button>
                  <button
                    type="button"
                    onClick={() => onMove(index, 1)}
                    disabled={index === modules.length - 1}
                    className="grid h-7 place-items-center rounded border border-stone-300 bg-white text-sm font-bold text-stone-700 disabled:opacity-25"
                    title="Move tower right"
                    aria-label={`Move ${towerNames[module.code] || module.code} right`}
                  >
                    &gt;
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemove(module.id)}
                    className="grid h-7 place-items-center rounded border border-red-200 bg-white text-sm font-bold text-red-700 hover:bg-red-50"
                    title="Remove tower"
                    aria-label={`Remove ${towerNames[module.code] || module.code}`}
                  >
                    ×
                  </button>
                </div>
              </div>
            </article>
          );
        })}
        </div>
      </div>
    </section>
  );
}

function getReachInValidationMessages(planDetails) {
  if (!planDetails) return [];

  const messages = [];

  if (planDetails.requiredWidth > 0 && planDetails.wallWidth < planDetails.requiredWidth) {
    messages.push(`This closet configuration is too wide. It needs ${formatInches(planDetails.requiredWidth)} of wall space, but the closet wall is ${formatInches(planDetails.wallWidth)}.`);
  }

  if (!planDetails.openingMatchesWall) {
    messages.push('The opening and return wall dimensions need to add up to the full closet width.');
  }

  if (!planDetails.openingClear) {
    messages.push('The closet opening must be at least 24" wide.');
  }

  if (!planDetails.slidingDividerAligned) {
    messages.push('For sliding doors, a shared divider must be centered so each side can be reached when one door is closed.');
  }

  if (!planDetails.ceilingClear) {
    messages.push('The selected tower height must be lower than the ceiling height.');
  }

  return [...messages, ...(planDetails.drawerWarnings || [])];
}

function getExtraPartSku(type, width) {
  if (type === 'toeKick') return `TKK-${width}-5-W`;
  if (type === 'shelf') return `SH-${width}-14-W`;
  if (type === 'rod') return `RK-${width}-S`;
  if (type === 'filler84') return 'FI-3-84-W';
  if (type === 'filler96') return 'FI-3-96-W';
  if (type === 'bridge' || type === 'bridgeKit') return 'BR-12-14-W';
  if (type === 'bridgeKitBracket') return 'WLB-S-1';
  if (type === 'shelfPins') return 'PIN-20-S';
  if (type === 'rafix') return 'CAMKIT-10-W';
  if (type === 'smallDrawer') return `DRK-${width}-5-13-W`;
  return `DRK-${width}-10-13-W`;
}

function AddPartsCard({ items, onChange, plannedWidths }) {
  const options = {
    shelf: { label: 'Adjustable shelf', widths: [18, 21, 24, 30] },
    toeKick: { label: 'Extra toe kick kit', widths: [21] },
    rod: { label: 'Rod kit', widths: [18, 24, 30] },
    filler84: { label: 'Filler panel — 3″ wide × 84″ high', widths: [0] },
    filler96: { label: 'Filler panel — 3″ wide × 96″ high', widths: [0] },
    bridge: { label: 'Corner bridge — 12″ wide × 14″ deep', widths: [0] },
    bridgeKit: { label: 'Corner bridge + 4 brackets', widths: [0] },
    shelfPins: { label: 'Shelf pins — pack of 20', widths: [0] },
    rafix: { label: 'Rafix/cam-lock kit — pack of 10', widths: [0] },
    smallDrawer: { label: 'Small drawer kit', widths: [24, 30] },
    largeDrawer: { label: 'Large drawer kit', widths: [24, 30] },
  };
  const [open, setOpen] = useState(false);
  const [type, setType] = useState('rod');
  const [width, setWidth] = useState(24);
  const [quantity, setQuantity] = useState(1);
  const [catalog, setCatalog] = useState([]);
  const [catalogReady, setCatalogReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/planner-parts').then((response) => response.json()).then((payload) => {
      if (!cancelled) setCatalog(payload.records || []);
    }).catch(() => {}).finally(() => {
      if (!cancelled) setCatalogReady(true);
    });
    return () => { cancelled = true; };
  }, []);
  const selected = options[type];
  const isBridgeKit = type === 'bridgeKit';
  const quantityLimit = isBridgeKit ? Math.floor(maxExtraPartQuantity / bridgeBracketQuantity) : maxExtraPartQuantity;
  const existingQuantity = Number(items.find(item => item.type === type && item.width === width)?.quantity ?? 0);
  const validQuantity = isPositiveWholeQuantity(quantity, existingQuantity) && Number(quantity) + existingQuantity <= quantityLimit;
  const changeType = (nextType) => {
    setType(nextType);
    setWidth(options[nextType].widths.includes(width) ? width : options[nextType].widths[0]);
  };
  const selectedSku = getExtraPartSku(type, width);
  const selectedProduct = catalog.find((record) => record.sku.toUpperCase() === selectedSku);
  const bracket = isBridgeKit && catalog.find((record) => record.sku.toUpperCase() === bridgeBracketSku);
  const available = selectedProduct && (!isBridgeKit || bracket);
  const addItem = () => {
    if (!validQuantity || !available) return;
    const makeItem = (itemType, product, itemQuantity, fallbackName) => ({
      type: itemType,
      width,
      quantity: itemQuantity,
      sku: product.sku.toUpperCase(),
      name: product.name && product.name.toUpperCase() !== product.sku.toUpperCase() ? product.name : fallbackName,
      price: Number(product.price) || 0,
      productUrl: product.shopifyActive === false ? '' : getProductUrl(product.shopifyHandle || product.sku),
    });
    const additions = [makeItem(type, selectedProduct, Number(quantity), selected.label)];
    if (bracket) additions.push(makeItem('bridgeKitBracket', bracket, Number(quantity) * bridgeBracketQuantity, 'Wall L-bracket'));
    onChange((current) => {
      if (additions.some((addition) => !isPositiveWholeQuantity(addition.quantity, Number(current.find(
        (item) => item.type === addition.type && item.width === width
      )?.quantity ?? 0)))) return current;
      return additions.reduce((next, addition) => {
        const existing = next.find((item) => item.type === addition.type && item.width === width);
        return existing
          ? next.map((item) => item === existing ? { ...item, quantity: Number(item.quantity) + addition.quantity } : item)
          : [...next, addition];
      }, current);
    });
  };
  const usesWidth = selected.widths[0] !== 0;
  const widthMatchesPlan = !usesWidth || plannedWidths.includes(width);

  return (
    <section className="rounded border border-stone-200 bg-white p-3">
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="flex w-full items-center justify-between rounded bg-brand-orange px-3 py-2 text-left text-sm font-bold text-white">
        <span>Add Parts</span><span>{open ? '−' : '+'}</span>
      </button>
      {open && (
        <div className="mt-3 grid gap-3">
          <p className="text-xs font-semibold text-stone-600">Select a tower in Front view to add shelves or drawers.</p>
          <label className="grid gap-1 text-xs font-bold text-stone-600">Part
            <select value={type} onChange={(event) => changeType(event.target.value)} className="rounded border border-stone-300 bg-white px-2 py-2 text-sm text-stone-900">
              {Object.entries(options).filter(([value]) => !['bridge', 'shelf', 'smallDrawer', 'largeDrawer'].includes(value)).map(([value, option]) => <option key={value} value={value}>{option.label}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            {usesWidth ? <label className="grid gap-1 text-xs font-bold text-stone-600">Width
              <select value={width} onChange={(event) => setWidth(Number(event.target.value))} className="rounded border border-stone-300 bg-white px-2 py-2 text-sm text-stone-900">
                {selected.widths.map((value) => <option key={value} value={value}>{value}&quot;</option>)}
              </select>
            </label> : <div className="grid content-end text-xs font-bold text-stone-600"><span className="rounded border border-stone-200 bg-stone-50 px-2 py-2">{type.startsWith('filler') ? '3″ wide panel' : isBridgeKit ? '12″ × 14″ panel' : 'Standard pack'}</span></div>}
            <label className="grid gap-1 text-xs font-bold text-stone-600">Quantity
              <input type="number" min="1" max={Math.max(0, quantityLimit - existingQuantity)} step="1" required aria-invalid={!validQuantity} value={quantity} onChange={(event) => setQuantity(event.target.value)} className="rounded border border-stone-300 px-2 py-2 text-sm text-stone-900" />
            </label>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs font-bold text-stone-600"><span>{selectedSku}</span><span>{available ? 'Price included after plan save' : catalogReady ? 'Not available' : 'Checking availability...'}</span></div>
          {!widthMatchesPlan && <p className="rounded border border-amber-300 bg-amber-50 px-2 py-2 text-xs font-bold text-amber-800">Warning: this plan has no {width}&quot; tower bay. This part may not fit the planned closet; confirm the installation location before purchasing.</p>}
          {!validQuantity && <p role="alert" className="text-xs font-bold text-red-700">Enter a positive whole number. Each added part can have a total quantity of up to {quantityLimit}.</p>}
          <button type="button" onClick={addItem} disabled={!available || !validQuantity} className="rounded bg-stone-950 px-3 py-2 text-sm font-bold text-white disabled:bg-stone-300">Add to plan</button>
          {items.length > 0 && <div className="grid gap-1 border-t border-stone-200 pt-2">
            {items.filter((item) => item.type !== 'bridgeKitBracket').map((item) => <div key={`${item.type}-${item.width}`} className="flex flex-wrap items-center justify-between gap-2 rounded bg-stone-50 px-2 py-1.5 text-xs">
              <span className="font-semibold text-stone-700">{options[item.type].label}{item.width ? ` — ${item.width}\"` : ''}</span>
              <span className="font-bold text-stone-950">Qty {item.quantity}</span>
              <button type="button" onClick={() => onChange((current) => current.filter((candidate) => candidate !== item && !(item.type === 'bridgeKit' && candidate.type === 'bridgeKitBracket')))} className="font-bold text-red-700">Remove</button>
              {item.width > 0 && !plannedWidths.includes(item.width) && <span className="w-full text-[11px] font-bold text-amber-800">No matching {item.width}&quot; tower bay in this plan.</span>}
            </div>)}
          </div>}
        </div>
      )}
    </section>
  );
}

function MatchPanel({ setRoomName, evaluation, modules, planDetails, extraParts, onContinue, isCatalogReady }) {
  const [customer, setCustomer] = useState(getPlannerContact);
  const [leadStatus, setLeadStatus] = useState({ state: 'idle', message: '', quoteId: '' });
  const [hasSavedPlan, setHasSavedPlan] = useState(hasPlannerContact);
  const hasModules = modules.length > 0;
  const validationMessages = getReachInValidationMessages(planDetails);
  const catalogMessages = evaluation.catalogWarnings || [];
  const canVerifyEstimate = Boolean(planDetails?.fits && isCatalogReady && evaluation.catalogSupported);
  const priceUnlocked = leadStatus.state === 'success';
  const savedEstimate = {
    estimatedPrice: evaluation.displayPrice || evaluation.estimatedPrice,
  };
  const addedPartsSignature = extraParts
    .map((item) => `${item.sku}:${item.width}:${item.quantity}`)
    .sort()
    .join('|');

  useEffect(() => {
    setLeadStatus({ state: 'idle', message: '', quoteId: '' });
  }, [addedPartsSignature, evaluation.signature, planDetails]);

  useEffect(() => {
    catalogMessages.forEach((message) => reportUserVisibleError({ message, planner: 'reach-in', action: 'catalog availability' }));
  }, [catalogMessages]);

  const savePlanAndRevealPrice = async (event) => {
    event.preventDefault();
    const quantityError = validateExtraPartQuantities(extraParts);
    if (quantityError) {
      setLeadStatus({ state: 'error', message: quantityError });
      return;
    }

    if (!canVerifyEstimate) {
      setLeadStatus({ state: 'error', message: 'Please fix the closet configuration before saving this plan.', quoteId: '' });
      return;
    }

    setLeadStatus({ state: 'loading', message: 'Saving your plan...', quoteId: '' });

    try {
      const response = await fetch('/api/quote-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...planDetails,
          utmParameters: captureQuoteUtm(),
          customer,
          materials: [
            ...buildDetailedReachInParts(modules, planDetails.height),
            ...extraParts.filter(item=>!item.pantryAuto).map((item) => ({
              category: 'Added parts',
              sku: item.sku,
              name: item.name,
              quantity: item.quantity,
              details: `${item.width ? `${item.width}\" · ` : ''}${money(item.price)} each`,
            })),
          ],
          extraParts,
          planType: 'reach-in',
          planUrl: buildReachInEstimateUrl(planDetails, modules, extraParts, '', savedEstimate),
          modules: modules.map((module, index) => ({
            index,
            code: module.code,
            height: getTowerHeight(module, planDetails.height),
            ...(module.code !== 'PN' && module.additions ? {additions:module.additions} : {}),
    ...(module.code === 'PN' && module.pantry ? {pantry:module.pantry} : {}),
            width: module.width,
            label: module.label,
          })),
          estimatedPrice: evaluation.displayPrice || evaluation.estimatedPrice,
          signature: evaluation.signature,
          internalType: 'reach-in planner price reveal',
        }),
      });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.error || 'Unable to save this plan');
      }
      startPlanSnapshot(payload.preview);

      setLeadStatus({ state: 'success', message: '', quoteId: payload.quoteId });
      trackPlannerEvent('plan_saved');
      setHasSavedPlan(true);
      rememberPlannerContact(customer);
    } catch (error) {
      reportUserVisibleError({ message: error.message, planner: 'reach-in', action: 'save plan and reveal price' });
      setLeadStatus({ state: 'error', message: error.message, quoteId: '' });
    }
  };

  const priceCapture = (
    <form className="mt-3 rounded border border-stone-200 bg-white p-3" onSubmit={savePlanAndRevealPrice}>
      <h3 className="text-sm font-bold text-stone-950">{hasSavedPlan ? 'Your plan has changed' : 'Save your plan and see the price'}</h3>
      <p className="mt-1 text-xs font-semibold text-stone-600">
        {hasSavedPlan ? 'Save this revised design as a new copy to receive its updated price.' : 'Enter your details and we’ll save this design for follow-up.'}
      </p>
      <PlanDetailsFields customer={customer} setCustomer={setCustomer} hasKnownContact={hasSavedPlan} roomName={planDetails.roomName || ''} setRoomName={setRoomName} />
      <button type="submit" disabled={leadStatus.state === 'loading' || !canVerifyEstimate} className="mt-3 w-full rounded bg-brand-orange px-4 py-2 text-sm font-bold text-white transition hover:bg-orange-700 disabled:bg-stone-300">
        {leadStatus.state === 'loading' ? 'Saving plan...' : hasSavedPlan ? 'Save updated copy & see new price' : 'Save plan & see price'}
      </button>
      {!hasSavedPlan && <p className="mt-2 text-[11px] leading-4 text-stone-500">By submitting, you agree that Closets Warehouse may contact you about this plan. This does not subscribe you to marketing emails.</p>}
      {leadStatus.state === 'error' && <p className="mt-2 rounded bg-red-100 px-2 py-1.5 text-xs font-bold text-red-700">{leadStatus.message}</p>}
    </form>
  );

  if (!hasModules) {
    return (
      <section className="rounded border border-stone-200 bg-white p-3">
        <h2 className="text-base font-bold text-stone-950">Product Match</h2>
        <p className="mt-2 text-sm text-stone-500">Add modules to check whether the layout already exists as a product.</p>
      </section>
    );
  }

  if (evaluation.match) {
    return (
      <section className="rounded border border-emerald-200 bg-emerald-50 p-3">
        <div className="text-xs font-bold uppercase tracking-wide text-emerald-700">{evaluation.match.plannerOnly ? 'Available through the planner' : 'Existing product found'}</div>
        <h2 className="mt-1 text-base font-bold text-stone-950">{evaluation.match.title}</h2>
        <p className="mt-2 text-sm text-stone-700">
          {evaluation.match.plannerOnly
            ? 'Frame Only includes fixed top and center shelves, one adjustable bottom shelf, toe kick, vertical panels, assembly hardware and shelf pins. Save your plan for pricing and ordering assistance.'
            : 'This layout matches a standard product. Tower order is modular, so the page can be used even if the preview order is different.'}
        </p>
        {!priceUnlocked ? priceCapture : <div className="mt-3 flex flex-wrap items-center gap-2">
          {evaluation.displayPrice > 0 && (
            <span className="text-lg font-bold text-emerald-800">
              {money(evaluation.displayPrice)} <span className="text-xs font-bold uppercase tracking-wide text-emerald-700">estimated total</span>
            </span>
          )}
          {evaluation.match.productUrl ? (
            <a
              href={evaluation.match.productUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded bg-brand-orange px-3 py-2 text-sm font-bold text-white transition hover:bg-orange-700"
            >
              Buy This System
            </a>
          ) : (
            <span className={`rounded px-3 py-2 text-sm font-bold ${evaluation.match.plannerOnly ? 'bg-stone-100 text-stone-700' : 'bg-red-50 text-red-700'}`}>
              {evaluation.match.plannerOnly ? 'Contact us to order this saved plan.' : 'Product page is not connected yet.'}
            </span>
          )}
          {evaluation.extraPartsPrice > 0 && (
            <div className="w-full grid gap-1 rounded border border-emerald-200 bg-white p-2 text-xs font-bold text-emerald-900 sm:grid-cols-2">
              <span>Closet system: {money(evaluation.basePrice)}</span>
              <span>Added parts: {money(evaluation.extraPartsPrice)}</span>
            </div>
          )}
          {extraParts.length > 0 && (
            <div className="grid w-full gap-2">
              {extraParts.map((item) => (
                <div key={`${item.sku}-${item.width}-${Boolean(item.pantryAuto)}`} className="flex flex-wrap items-center justify-between gap-2 rounded border border-orange-200 bg-white p-2 text-sm">
                  <span className="font-semibold text-stone-700">{item.name || item.sku} · Qty {item.quantity} · {money(item.price * item.quantity)}</span>
                  {item.productUrl && <a href={item.productUrl} target="_blank" rel="noopener noreferrer" className="rounded border border-brand-orange bg-white px-3 py-1.5 font-bold text-brand-orange">Buy separately</a>}
                </div>
              ))}
            </div>
          )}
          <button type="button" onClick={() => onContinue(leadStatus.quoteId, savedEstimate)} className="rounded border border-emerald-700 bg-white px-3 py-2 text-sm font-bold text-emerald-800">View saved plan</button>
          <span className="w-full text-xs font-semibold text-emerald-800">Plan saved · Reference {leadStatus.quoteId}{planDetails.roomName && ` — ${planDetails.roomName}`}</span>
        </div>}
        {validationMessages.length > 0 && (
          <div className="mt-3 grid gap-2">
            {validationMessages.map((warning) => (
              <div key={warning} className="rounded bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
                {warning}
              </div>
            ))}
          </div>
        )}
        {catalogMessages.length > 0 && (
          <div className="mt-3 grid gap-2">
            {catalogMessages.map((warning, index) => (
              <div key={`${warning}-${index}`} className="rounded bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
                {warning}
              </div>
            ))}
          </div>
        )}
      </section>
    );
  }

  return (
      <section className="rounded border border-stone-200 bg-white p-3">
        <h2 className="text-base font-bold text-stone-950">Ready For Review</h2>
        <p className="mt-2 text-sm text-stone-700">
          {!isCatalogReady
            ? 'Checking availability before this layout can be quoted.'
            : evaluation.catalogSupported
            ? 'Review the material and order details before submitting for verification.'
            : 'This layout is not available for online quoting yet.'}
        </p>
      {!priceUnlocked ? priceCapture : <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-lg font-bold text-stone-950">{money(evaluation.estimatedPrice)} estimated</span>
        {evaluation.extraPartsPrice > 0 && (
          <div className="w-full grid gap-1 rounded border border-stone-200 bg-stone-50 p-2 text-xs font-bold text-stone-800 sm:grid-cols-2">
            <span>Closet system: {money(evaluation.basePrice)}</span>
            <span>Added parts: {money(evaluation.extraPartsPrice)}</span>
          </div>
        )}
        {extraParts.length > 0 && (
          <div className="grid w-full gap-2">
            {extraParts.map((item) => (
              <div key={`${item.sku}-${item.width}-${Boolean(item.pantryAuto)}`} className="flex flex-wrap items-center justify-between gap-2 rounded border border-orange-200 bg-white p-2 text-sm">
                <span className="font-semibold text-stone-700">{item.name || item.sku} · Qty {item.quantity} · {money(item.price * item.quantity)}</span>
                {item.productUrl && <a href={item.productUrl} target="_blank" rel="noopener noreferrer" className="rounded border border-brand-orange bg-white px-3 py-1.5 font-bold text-brand-orange">Buy separately</a>}
              </div>
            ))}
          </div>
        )}
        <button type="button" onClick={() => onContinue(leadStatus.quoteId, savedEstimate)} className="rounded bg-stone-950 px-3 py-2 text-sm font-bold text-white">View saved plan</button>
        <span className="w-full text-xs font-semibold text-emerald-800">Plan saved · Reference {leadStatus.quoteId}{planDetails.roomName && ` — ${planDetails.roomName}`}</span>
      </div>}
      {validationMessages.length > 0 && (
        <div className="mt-3 grid gap-2">
          {validationMessages.map((warning) => (
            <div key={warning} className="rounded bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
              {warning}
            </div>
          ))}
        </div>
      )}
      {catalogMessages.length > 0 && (
        <div className="mt-3 grid gap-2">
          {catalogMessages.map((warning, index) => (
            <div key={`${warning}-${index}`} className="rounded bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
              {warning}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function OrderReviewPanel({ setRoomName, evaluation, modules, planDetails, onBack }) {
  const [customer, setCustomer] = useState(getPlannerContact);
  const [submitStatus, setSubmitStatus] = useState({ state: 'idle', message: '' });
  const materials = useMemo(() => buildDetailedReachInParts(modules, planDetails.height), [modules, planDetails.height]);

  const submitForVerification = async (event) => {
    event.preventDefault();
    if (!evaluation.catalogSupported) {
      setSubmitStatus({ state: 'error', message: 'This layout is not available for online verification yet.' });
      return;
    }

    setSubmitStatus({ state: 'loading', message: 'Submitting for verification...' });

    try {
      const response = await fetch('/api/quote-requests', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...planDetails,
          utmParameters: captureQuoteUtm(),
          customer,
          materials,
          planType: 'reach-in',
          planUrl: buildReachInPlanUrl(planDetails, modules),
          modules: modules.map((module, index) => ({
            index,
            code: module.code,
            height: getTowerHeight(module, planDetails.height),
            ...(module.code !== 'PN' && module.additions ? {additions:module.additions} : {}),
    ...(module.code === 'PN' && module.pantry ? {pantry:module.pantry} : {}),
            width: module.width,
            label: module.label,
          })),
          estimatedPrice: evaluation.displayPrice || evaluation.estimatedPrice,
          signature: evaluation.signature,
          internalType: 'reach-in estimate verification',
        }),
      });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.error || 'Unable to submit verification request');
      }
      startPlanSnapshot(payload.preview);

      trackPlannerEvent('verification_requested');

      setSubmitStatus({
        state: 'success',
        message: '',
        quoteId: payload.quoteId,
      });
      rememberPlannerContact(customer);
    } catch (error) {
      reportUserVisibleError({ message: error.message, planner: 'reach-in', action: 'submit verification request' });
      setSubmitStatus({
        state: 'error',
        message: error.message,
      });
    }
  };

  return (
    <section className="bg-white p-5">
      <div className="mx-auto max-w-4xl">
        <button type="button" onClick={onBack} className="mb-4 rounded border border-stone-300 px-3 py-1.5 text-sm font-bold text-stone-700">
          Back to planner
        </button>
        <h2 className="text-xl font-bold text-stone-950">Order Verification Details</h2>
        <p className="mt-2 text-sm text-stone-600">
          To verify and confirm your order, please provide your information. We will send you a follow-up link to purchase once we verify the order.
        </p>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <section className="rounded border border-stone-200 p-3">
            <h3 className="text-sm font-bold text-stone-950">Order Details</h3>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
              <dt className="font-semibold text-stone-500">Height</dt>
              <dd className="font-bold text-stone-950">{planDetails.height}"</dd>
              <dt className="font-semibold text-stone-500">Wall width</dt>
              <dd className="font-bold text-stone-950">{planDetails.wallWidth}"</dd>
              <dt className="font-semibold text-stone-500">Closet depth</dt>
              <dd className="font-bold text-stone-950">{formatInches(planDetails.roomDepth || depth)}</dd>
              <dt className="font-semibold text-stone-500">Clear depth</dt>
              <dd className="font-bold text-stone-950">{formatInches(planDetails.clearDepth || 0)}</dd>
              <dt className="font-semibold text-stone-500">Opening</dt>
              <dd className="font-bold text-stone-950">{formatInches(planDetails.openingWidth || 0)}</dd>
              <dt className="font-semibold text-stone-500">Return walls</dt>
              <dd className="font-bold text-stone-950">{formatInches(planDetails.openingLeft || 0)} / {formatInches(planDetails.openingRight || 0)}</dd>
              <dt className="font-semibold text-stone-500">Door type</dt>
              <dd className="font-bold text-stone-950">{reachInDoorTypes.find((type) => type.value === planDetails.doorType)?.label || 'No door / regular'}</dd>
              <dt className="font-semibold text-stone-500">Sliding divider</dt>
              <dd className={`font-bold ${planDetails.slidingDividerAligned ? 'text-stone-950' : 'text-red-700'}`}>
                {planDetails.doorType === 'sliding' ? (planDetails.slidingDividerAligned ? 'Centered' : 'Off center') : 'N/A'}
              </dd>
              <dt className="font-semibold text-stone-500">Assembled</dt>
              <dd className="font-bold text-stone-950">{planDetails.assembledWidth.toFixed(2)}"</dd>
              <dt className="font-semibold text-stone-500">Needed wall</dt>
              <dd className="font-bold text-stone-950">{planDetails.requiredWidth.toFixed(2)}"</dd>
              <dt className="font-semibold text-stone-500">Estimated price</dt>
              <dd className="font-bold text-stone-950">{money(evaluation.displayPrice || evaluation.estimatedPrice)}</dd>
            </dl>
          </section>

          <section className="rounded border border-stone-200 p-3">
            <h3 className="text-sm font-bold text-stone-950">Towers</h3>
            <ul className="mt-2 space-y-1 text-sm font-semibold text-stone-700">
              {modules.map((module, index) => (
                <li key={module.id}>{index + 1}. {towerNames[module.code] || module.code} / {module.width}" W × {module.height}" H</li>
              ))}
            </ul>
          </section>

          <div className="md:col-span-2"><PartsList parts={materials} /></div>
        </div>

        <form className="mt-4 rounded border border-stone-200 p-3" onSubmit={submitForVerification}>
          <h3 className="text-sm font-bold text-stone-950">Contact Information</h3>
          {submitStatus.state === 'success' ? (
            <div className="mt-3">
              <SavedPlanActions roomName={planDetails.roomName} quoteId={submitStatus.quoteId} />
            </div>
          ) : (
            <>
              <PlanDetailsFields customer={customer} setCustomer={setCustomer} hasKnownContact={hasPlannerContact()} roomName={planDetails.roomName || ''} setRoomName={setRoomName} />
              <button type="submit" disabled={submitStatus.state === 'loading'} className="mt-3 rounded bg-stone-950 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                Verify estimate
              </button>
            </>
          )}
          {submitStatus.state === 'error' && submitStatus.message && (
            <p className={`mt-2 rounded px-2 py-1.5 text-xs font-bold ${submitStatus.state === 'error' ? 'bg-red-100 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>
              {submitStatus.message}
            </p>
          )}
        </form>
      </div>
    </section>
  );
}

function ReachInEstimatePage({ setRoomName, evaluation, modules, planDetails, drawing, extraParts, savedEstimate }) {
  const savedQuoteId = getSavedQuoteIdFromUrl();
  const [previewMode, setPreviewMode] = useState('plan');
  const planDrawingRef = useRef(null);
  const frontDrawingRef = useRef(null);
  const [customer, setCustomer] = useState(getPlannerContact);
  const [hasKnownContact, setHasKnownContact] = useState(hasPlannerContact);
  const [submitStatus, setSubmitStatus] = useState(() => savedQuoteId
    ? { state: 'success', message: '', quoteId: savedQuoteId }
    : { state: 'idle', message: '', quoteId: '' });
  const parts = useMemo(() => buildDetailedReachInParts(modules, planDetails.height), [modules, planDetails.height]);
  const addedPartRows = useMemo(() => extraParts.filter(item=>!item.pantryAuto).map((item) => ({ category: 'Added Parts', sku: item.sku, name: item.name || item.sku, quantity: item.quantity, details: `${item.width ? `${item.width}\" selection · ` : ''}${money(item.price)} each · ${money(item.price * item.quantity)} total` })), [extraParts]);
  const plannedWidths = useMemo(() => [...new Set(modules.map((module) => Number(module.width)))], [modules]);
  const planUrl = useMemo(() => buildReachInPlanUrl(planDetails, modules, extraParts), [extraParts, planDetails, modules]);
  const validationMessages = getReachInValidationMessages(planDetails);
  const catalogMessages = evaluation.catalogWarnings || [];
  const canSavePlan = Boolean(planDetails?.fits && evaluation.catalogSupported);
  const displayedPrice = Number(savedEstimate?.estimatedPrice) || evaluation.displayPrice || evaluation.estimatedPrice;
  const submitForVerification = async (event) => {
    event.preventDefault();
    const quantityError = validateExtraPartQuantities(extraParts);
    if (quantityError) {
      setSubmitStatus({ state: 'error', message: quantityError });
      return;
    }
    if (!canSavePlan) {
      setSubmitStatus({ state: 'error', message: evaluation.catalogSupported ? 'Please fix the closet configuration before saving this estimate.' : 'This layout is not available for online saving yet.' });
      return;
    }

    setSubmitStatus({ state: 'loading', message: 'Saving plan to your account...' });

    try {
      const savedDrawings = [
        ['Plan View', planDrawingRef.current?.querySelector('svg')],
        ['Front View', frontDrawingRef.current?.querySelector('svg')],
      ].filter(([, svg]) => svg).map(([title, svg]) => ({
        title,
        dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serializeSvgWithInlineStyles(svg))}`,
      }));
      const response = await fetch('/api/quote-requests', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...planDetails,
          utmParameters: captureQuoteUtm(),
          customer,
          materials: [...parts.map(({ category, sku, name, quantity, details }) => ({ category, sku, name, quantity, details })), ...extraParts.filter(item=>!item.pantryAuto).map((item) => ({ category: 'Added parts', sku: item.sku, name: item.name, quantity: item.quantity, details: `${item.width ? `${item.width}\" · ` : ''}${money(item.price)} each` }))],
          extraParts,
          drawings: savedDrawings,
          planType: 'reach-in',
          planUrl,
          modules: modules.map((module, index) => ({
            index,
            code: module.code,
            height: getTowerHeight(module, planDetails.height),
            ...(module.code !== 'PN' && module.additions ? {additions:module.additions} : {}),
    ...(module.code === 'PN' && module.pantry ? {pantry:module.pantry} : {}),
            width: module.width,
            label: module.label,
          })),
          estimatedPrice: evaluation.displayPrice || evaluation.estimatedPrice,
          signature: evaluation.signature,
          internalType: 'reach-in estimate verification',
        }),
      });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.error || 'Unable to save estimate');
      }
      startPlanSnapshot(payload.preview);

      setSubmitStatus({
        state: 'success',
        message: '',
        quoteId: payload.quoteId,
      });
      rememberPlannerContact(customer);
      setHasKnownContact(true);
      persistSavedPlanReference(buildReachInEstimateUrl(planDetails, modules, extraParts, payload.quoteId, {
        estimatedPrice: evaluation.displayPrice || evaluation.estimatedPrice,
      }), payload.quoteId);
    } catch (error) {
      reportUserVisibleError({ message: error.message, planner: 'reach-in', action: 'save estimate detail' });
      setSubmitStatus({
        state: 'error',
        message: error.message,
      });
    }
  };

  return (
    <main className="print-flow min-h-screen bg-brand-ui p-2 text-brand-black sm:p-4">
      <div className="mx-auto grid max-w-6xl gap-4">
        <PrintablePlanReference roomName={planDetails.roomName} quoteId={submitStatus.quoteId} planType="Reach-in saved plan" />
        <header className="rounded border border-stone-200 bg-white p-3 sm:p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase text-brand-orange">Closets Warehouse</p>
              <h1 className="text-xl font-bold text-stone-950 sm:text-2xl">Reach-in Estimate Detail</h1>
              <p className="mt-1 text-sm font-semibold text-stone-600">Saved plan, visual review, and exact build parts for verification.</p>
            </div>
            <div className="text-left sm:text-right">
              <div className="text-xs font-bold uppercase text-stone-500">Estimated price</div>
              <div className="text-2xl font-bold text-stone-950">{money(displayedPrice) || 'Not available yet'}</div>
              <PriceValidity estimate={savedEstimate} />
            </div>
          </div>
          {catalogMessages.length > 0 && (
            <div className="mt-3 grid gap-2">
              {catalogMessages.map((warning, index) => (
                <div key={`${warning}-${index}`} className="rounded bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
                  {warning}
                </div>
              ))}
            </div>
          )}
          <div className="print-hide mt-3 flex flex-wrap gap-2">
            <a href={planUrl} className="rounded bg-brand-orange px-3 py-2 text-sm font-bold text-white hover:bg-orange-700">Open editable plan</a>
            <a href="/" className="rounded border border-stone-300 px-3 py-2 text-sm font-bold text-stone-700 hover:bg-stone-50">Start new plan</a>
            <ConsultationCta />
          </div>
        </header>

        <section className="print-estimate-layout grid min-w-0 gap-4">
          <div className="print-estimate-content grid min-w-0 gap-4">
            <section className="min-w-0 rounded border border-stone-200 bg-white p-2 sm:p-3">
              <div className="print-hide mb-3 flex justify-end">
                <div className="flex rounded border border-stone-300 bg-white p-0.5 text-xs font-bold">
                  {[
                    ['plan', 'Plan'],
                    ['3d', '3D'],
                  ].map(([mode, label]) => (
                    <button key={mode} type="button" onClick={() => setPreviewMode(mode)} className={`rounded px-3 py-1.5 ${previewMode === mode ? 'bg-brand-orange text-white' : 'text-stone-600 hover:bg-stone-100'}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div ref={planDrawingRef} data-saved-plan-drawing="Plan View" className={previewMode === 'plan' ? '' : 'hidden'}>
                <ReachInPlanView
                  modules={modules}
                  alignment={planDetails.alignment}
                  wallWidth={planDetails.wallWidth}
                  roomDepth={planDetails.roomDepth}
                  openingWidth={planDetails.openingWidth}
                  openingLeft={planDetails.openingLeft}
                  openingRight={planDetails.openingRight}
                  doorType={planDetails.doorType}
                  height={planDetails.height}
                  drawerWarnings={planDetails.drawerWarnings}
                />
              </div>
              <div className={`print-hide ${previewMode === '3d' ? 'relative h-[520px] overflow-hidden rounded bg-white' : 'hidden'}`}>
                  <OrbitHintBadge />
                  <Canvas className="h-full w-full" camera={{ position: [0, 50, 105], fov: 34 }} dpr={[1, 2]} shadows>
                    <RenderScene drawing={drawing} photoMode={false} wallWidth={planDetails.wallWidth} reachInRoom={planDetails} />
                  </Canvas>
              </div>
            </section>
            <section className="print-reachin-front-view print-break-avoid min-w-0 rounded border border-stone-200 bg-white p-2 sm:p-3">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-base font-bold text-stone-950">Front View <span className="text-xs font-normal">SH = Adjustable Shelf; FS = Fixed Shelf</span></h2>
                <span className="text-xs font-semibold text-stone-500">Wall alignment · {planDetails.alignment}</span>
              </div>
              <div ref={frontDrawingRef} data-saved-plan-drawing="Front View" className="h-[430px] min-w-0 overflow-hidden rounded border border-stone-100 bg-white">
                <TechnicalDrawing drawing={drawing} room={Number(planDetails.height)===72 ? undefined : planDetails} />
              </div>
            </section>
            <AvailableProducts kits={[evaluation.match]} parts={extraParts} />
            <AddedPartsSection items={addedPartsSummary(extraParts)} plannedWidths={plannedWidths} />
            <PartsList parts={buildPickList([...parts, ...addedPartRows])} />
          </div>

          <aside className="order-first grid min-w-0 gap-3 self-start">
            <form className="print-hide rounded border border-stone-200 bg-white p-4" onSubmit={submitForVerification}>
              <h2 className="text-base font-bold text-stone-950">Save Plan</h2>
              {submitStatus.state === 'success' ? (
                <div className="mt-3">
                  <SavedPlanActions roomName={planDetails.roomName} quoteId={submitStatus.quoteId} />
                </div>
              ) : (
                <>
                  <p className="mt-1 text-sm font-semibold text-stone-600">Save this plan to your customer account so we can follow up about it.</p>
                  <PlanDetailsFields customer={customer} setCustomer={setCustomer} hasKnownContact={hasKnownContact} roomName={planDetails.roomName || ''} setRoomName={setRoomName} />
                  {validationMessages.length > 0 && (
                    <div className="mt-3 grid gap-2">
                      {validationMessages.map((warning) => (
                        <div key={warning} className="rounded bg-red-50 px-3 py-2 text-xs font-bold text-red-700">
                          {warning}
                        </div>
                      ))}
                    </div>
                  )}
                  <button type="submit" disabled={submitStatus.state === 'loading' || !canSavePlan} className="mt-3 w-full rounded bg-stone-950 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                    Save to account
                  </button>
                </>
              )}
              {submitStatus.state === 'error' && submitStatus.message && (
                <p className={`mt-2 rounded px-2 py-1.5 text-xs font-bold ${submitStatus.state === 'error' ? 'bg-red-100 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>
                  {submitStatus.message}
                </p>
              )}
            </form>
            <section className="rounded border border-stone-200 bg-white p-4">
              <h2 className="text-base font-bold text-stone-950">Plan Summary</h2>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <dt className="font-semibold text-stone-500">Height</dt>
                <dd className="text-right font-bold">{formatInches(planDetails.height)}</dd>
                <dt className="font-semibold text-stone-500">Wall width</dt>
                <dd className="text-right font-bold">{formatInches(planDetails.wallWidth)}</dd>
                <dt className="font-semibold text-stone-500">Assembled</dt>
                <dd className="text-right font-bold">{formatInches(planDetails.assembledWidth)}</dd>
                <dt className="font-semibold text-stone-500">Needed</dt>
                <dd className="text-right font-bold">{formatInches(planDetails.requiredWidth)}</dd>
                <dt className="font-semibold text-stone-500">Opening</dt>
                <dd className="text-right font-bold">{formatInches(planDetails.openingWidth)}</dd>
                <dt className="font-semibold text-stone-500">Door</dt>
                <dd className="text-right font-bold">{reachInDoorTypes.find((type) => type.value === planDetails.doorType)?.label || 'No door / regular'}</dd>
              </dl>
            </section>
            <section className="rounded border border-stone-200 bg-white p-4">
              <h2 className="text-base font-bold text-stone-950">Towers</h2>
              <ol className="mt-2 grid gap-1 text-sm font-semibold text-stone-700">
                {modules.map((module, index) => (
                  <li key={module.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>{index + 1}. {towerNames[module.code] || module.code} / {module.width}" W × {module.height || planDetails.height}" H</span>
                    <a className="print-hide rounded border px-2 py-2 font-bold text-orange-800"
                      aria-label={`Edit Tower ${index + 1} height`} href={planUrl + '#tower-height-' + (index+1)}>Edit height</a>
                  </li>
                ))}
              </ol>
            </section>
          </aside>
        </section>
      </div>
    </main>
  );
}

function OrbitHintBadge() {
  return (
    <div className="pointer-events-none absolute left-3 top-3 z-10 grid h-14 w-14 place-items-center rounded-full border border-stone-300 bg-white/85 shadow-sm" aria-hidden="true">
      <svg viewBox="0 0 64 64" className="h-11 w-11 text-stone-700">
        <path d="M12 32c0-9.9 7.4-18.1 17-19.4" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
        <path d="M29 6l8 6-9 5" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M52 32c0 9.9-7.4 18.1-17 19.4" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
        <path d="M35 58l-8-6 9-5" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        <text x="32" y="37" textAnchor="middle" className="fill-current text-[15px] font-bold">
          360
        </text>
      </svg>
    </div>
  );
}

function ReachInRoomSetup({
  title = 'Setup',
  ceilingHeight,
  onCeilingHeightChange,
  wallWidth,
  onWallWidthChange,
  reachInDepth,
  onDepthChange,
  doorType,
  onDoorTypeChange,
  openingWidth,
  onOpeningWidthChange,
  openingLeft,
  onOpeningLeftChange,
  openingRight,
  onOpeningRightChange,
  planDetails,
}) {
  const inputClass = 'w-20 flex-none rounded border border-stone-300 px-2 py-1.5 text-sm font-bold text-stone-950';

  return (
    <section className="rounded border border-stone-200 bg-white p-2.5">
      <h2 className="text-sm font-bold text-stone-950">{title}</h2>
      <div className="mt-2 grid gap-2">
        <div className="grid gap-2 rounded bg-stone-50 p-2 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-500" htmlFor="ceiling-height">
              Ceiling height
            </label>
            <div className="flex items-center gap-1">
              <input
                id="ceiling-height"
                type="number"
                min="0"
                max="144"
                step="0.25"
                value={ceilingHeight}
                onChange={(event) => onCeilingHeightChange(event.target.value)}
                className={inputClass}
              />
              <span className="text-xs font-bold text-stone-500">in</span>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-500" htmlFor="wall-width">
              Back wall
            </label>
            <div className="flex items-center gap-1">
              <input
                id="wall-width"
                type="number"
                min="18"
                max="240"
                step="0.25"
                value={wallWidth}
                onChange={(event) => onWallWidthChange(event.target.value)}
                className={inputClass}
              />
              <span className="text-xs font-bold text-stone-500">in</span>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-500" htmlFor="reach-in-depth">
              Closet depth
            </label>
            <div className="flex items-center gap-1">
              <input
                id="reach-in-depth"
                type="number"
                min={depth}
                max="120"
                step="0.25"
                value={reachInDepth}
                onChange={(event) => onDepthChange(event.target.value)}
                className={inputClass}
              />
              <span className="text-xs font-bold text-stone-500">in</span>
            </div>
          </div>
        </div>

        <div className="grid gap-2 rounded bg-stone-50 p-2 md:grid-cols-[repeat(3,minmax(0,1fr))_auto]">
          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-500" htmlFor="reach-in-opening">
              Opening width
            </label>
            <div className="flex items-center gap-1">
              <input
                id="reach-in-opening"
                type="number"
                min="0"
                max={Number(wallWidth) || 240}
                step="0.25"
                value={openingWidth}
                onChange={(event) => onOpeningWidthChange(event.target.value)}
                className={inputClass}
              />
              <span className="text-xs font-bold text-stone-500">in</span>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-500" htmlFor="reach-in-opening-left">
              Left return wall
            </label>
            <div className="flex items-center gap-1">
              <input
                id="reach-in-opening-left"
                type="number"
                min="0"
                max={Number(wallWidth) || 240}
                step="0.25"
                value={openingLeft}
                onChange={(event) => onOpeningLeftChange(event.target.value)}
                className={inputClass}
              />
              <span className="text-xs font-bold text-stone-500">in</span>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-500" htmlFor="reach-in-opening-right">
              Right return wall
            </label>
            <div className="flex items-center gap-1">
              <input
                id="reach-in-opening-right"
                type="number"
                min="0"
                max={Number(wallWidth) || 240}
                step="0.25"
                value={openingRight}
                onChange={(event) => onOpeningRightChange(event.target.value)}
                className={inputClass}
              />
              <span className="text-xs font-bold text-stone-500">in</span>
            </div>
          </div>
          <div className="flex flex-col justify-end gap-1">
            <div className={`whitespace-nowrap text-xs font-semibold ${planDetails.openingMatchesWall ? 'text-stone-500' : 'text-red-700'}`}>
              Total {formatInches(planDetails.openingTotal)} / {formatInches(planDetails.wallWidth)}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 rounded bg-stone-50 p-2">
          <div className="text-xs font-semibold text-stone-500">Door type</div>
          <div className="flex flex-wrap gap-1">
              {reachInDoorTypes.map((type) => (
                <button
                  key={type.value}
                  type="button"
                  onClick={() => onDoorTypeChange(type.value)}
                  className={`rounded border px-2 py-1 text-xs font-bold leading-none transition ${
                    doorType === type.value ? 'border-brand-orange bg-brand-orange text-white' : 'border-stone-300 bg-white text-stone-700 hover:border-brand-orange'
                  }`}
                >
                  {type.label}
                </button>
              ))}
          </div>
          <div className="ml-auto text-xs font-semibold text-stone-500">
            Clear past unit
            <div className="text-sm font-bold text-stone-950">{formatInches(planDetails.clearDepth)}</div>
          </div>
        </div>
      </div>
    </section>
  );
}

function MeasurementGuide({ compact = false }) {
  const guideContentRef = useRef(null);

  const printGuide = () => {
    const guideHtml = guideContentRef.current?.innerHTML;
    if (!guideHtml) return;

    const printWindow = window.open('', '_blank', 'width=720,height=900');
    if (!printWindow) {
      window.print();
      return;
    }

    printWindow.document.write(`<!doctype html>
      <html>
        <head>
          <title>How to properly measure your space</title>
          <style>
            body { color: #1c1917; font-family: Arial, sans-serif; line-height: 1.5; margin: 32px; }
            h1, h2, h3 { color: #1c1917; }
            h2 { font-size: 20px; margin: 0 0 8px; }
            h3 { font-size: 15px; margin: 20px 0 6px; }
            p { margin: 6px 0; }
            a { color: #c2410c; font-weight: 700; }
          </style>
        </head>
        <body>${guideHtml}</body>
      </html>`);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  };

  return (
    <details className={compact ? 'group relative' : 'mb-4 rounded border border-stone-200 bg-stone-50 p-4'}>
      <summary
        className={
          compact
            ? 'cursor-pointer list-none rounded border border-stone-300 bg-white px-3 py-2 text-xs font-bold text-brand-orange hover:border-brand-orange sm:text-sm [&::-webkit-details-marker]:hidden'
            : 'cursor-pointer text-sm font-bold text-brand-orange underline decoration-brand-orange/40 underline-offset-4'
        }
      >
        How to properly measure your space
      </summary>
      <div
        className={
          compact
            ? 'fixed left-3 right-3 top-20 z-50 max-h-[calc(100dvh-6rem)] overflow-y-auto rounded border border-stone-200 bg-white p-4 text-left text-sm font-semibold leading-6 text-stone-700 shadow-xl sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:max-h-[70vh] sm:w-[min(88vw,42rem)]'
            : 'mt-4 space-y-4 text-sm font-semibold leading-6 text-stone-700'
        }
      >
        <button
          type="button"
          onClick={printGuide}
          className="mb-4 rounded bg-stone-950 px-3 py-2 text-xs font-bold text-white hover:bg-stone-800"
        >
          Print instructions
        </button>
        <div ref={guideContentRef} className="space-y-4">
        <section>
          <h2 className="text-base font-bold text-stone-950">Measure Your Closet Before Using the Design Tool</h2>
          <p className="mt-1">Accurate measurements help the Closets Warehouse design tools identify the right closet configurations for your space.</p>
          <p className="mt-2">Use the <a className="font-bold text-brand-orange underline" href="https://closetswarehouse.com/pages/reach-in-closet-design-tool" target="_blank" rel="noreferrer">Reach-In Closet Design Tool</a> for one main closet wall.</p>
          <p className="mt-2">Use the <a className="font-bold text-brand-orange underline" href="https://closetswarehouse.com/pages/walk-in-closet-design-tool" target="_blank" rel="noreferrer">Walk-In Closet Design Tool</a> for a back wall and optional left and right walls.</p>
          <p className="mt-2 font-bold text-stone-950">Measure everything in inches.</p>
        </section>

        <section>
          <h3 className="font-bold text-stone-950">1. Sketch the Space</h3>
          <p>Draw a simple overhead view and mark walls and corners, doors and door swing, closet openings, windows, outlets and switches, vents and air returns, baseboards, soffits, columns, and angled walls.</p>
          <p className="mt-2">For a walk-in closet, label the Back, Left, and Right walls. Enter each wall separately into the <a className="font-bold text-brand-orange underline" href="https://closetswarehouse.com/pages/walk-in-closet-design-tool" target="_blank" rel="noreferrer">Walk-In Closet Design Tool</a>.</p>
        </section>

        <section>
          <h3 className="font-bold text-stone-950">2. Measure Every Wall</h3>
          <p>Measure each usable wall near the floor, in the middle, and near the ceiling. Use the smallest measurement and never round up.</p>
          <p className="mt-2">For a reach-in closet, enter the usable back-wall measurement into the <a className="font-bold text-brand-orange underline" href="https://closetswarehouse.com/pages/reach-in-closet-design-tool" target="_blank" rel="noreferrer">Reach-In Closet Design Tool</a>.</p>
        </section>

        <section>
          <h3 className="font-bold text-stone-950">3. Measure the Height</h3>
          <p>Measure from the finished floor to the ceiling in several locations and use the smallest measurement. Confirm there is enough room to bring the closet panels into the space and stand them upright during installation.</p>
        </section>

        <section>
          <h3 className="font-bold text-stone-950">4. Check Doors and Openings</h3>
          <p>Measure opening width and height, distance from the opening to the nearest corner, door trim, and direction the door opens. Make sure doors and drawers can open fully without hitting the closet system.</p>
        </section>

        <section>
          <h3 className="font-bold text-stone-950">5. Record All Obstructions</h3>
          <p>Measure the location, width, and height of outlets, switches, vents, windows, access panels, baseboards, soffits, and other obstructions. The design tool cannot detect items that are not included in your planning.</p>
        </section>

        <section>
          <h3 className="font-bold text-stone-950">6. Allow for Hangers and Clothing</h3>
          <p>Closets Warehouse systems are approximately 14 inches deep. Hangers and hanging clothes will normally extend approximately 10 to 12 inches beyond the front of the system. Plan for approximately 24 to 26 inches of total space from the wall, including the closet system, hangers, and clothing.</p>
          <p className="mt-2">For walk-in closets, check the remaining walkway after accounting for hanging clothes on both sides.</p>
        </section>

        <section>
          <h3 className="font-bold text-stone-950">7. Choose Your Storage Needs</h3>
          <p>Before selecting configurations, decide how much space you need for double hanging, long hanging, shelves, shoes, drawers, luggage, and accessories. Compare different layouts using the <a className="font-bold text-brand-orange underline" href="https://closetswarehouse.com/pages/reach-in-closet-design-tool" target="_blank" rel="noreferrer">Reach-In Closet Design Tool</a> or <a className="font-bold text-brand-orange underline" href="https://closetswarehouse.com/pages/walk-in-closet-design-tool" target="_blank" rel="noreferrer">Walk-In Closet Design Tool</a>.</p>
        </section>

        <section>
          <h3 className="font-bold text-stone-950">8. Check the Corners</h3>
          <p>Hanging sections usually work better near walk-in closet corners. Avoid placing drawers near corners unless they can open fully. Corner shelves often reduce usable space and increase cost.</p>
        </section>

        <section>
          <h3 className="font-bold text-stone-950">Before Submitting Your Design</h3>
          <p>Confirm every measurement was checked twice, the smallest measurements were used, every wall was entered correctly, doors and drawers can open fully, hanging clothing will not block the walkway, the 10-to-12-inch clothing extension was considered, baseboards and obstructions were included, and the complete room layout works.</p>
          <p className="mt-2">Take photos of every wall and obstruction. For unusual spaces or questions about the layout, schedule a free consultation before ordering.</p>
        </section>
        </div>
      </div>
    </details>
  );
}

function ClosetTypeStart({ onReachIn }) {
  return (
    <main className="grid min-h-screen place-items-center bg-brand-ui p-4 text-brand-black">
      <section className="w-full max-w-4xl rounded border border-stone-200 bg-white p-5 shadow-sm">
        <div className="mb-4">
          <h1 className="text-xl font-bold text-stone-950">Reach-in Closet Planner</h1>
          <p className="mt-1 text-sm font-semibold text-stone-500">Enter closet dimensions to start your reach-in design.</p>
        </div>
        <div className="mb-4 flex flex-wrap justify-start gap-2">
          <MeasurementGuide compact />
          <ConsultationCta />
        </div>
        <div>
          <button type="button" onClick={onReachIn} className="rounded border border-brand-orange bg-orange-50 p-4 text-left transition hover:bg-orange-100">
            <div className="text-lg font-bold text-stone-950">Start reach-in design</div>
            <div className="mt-1 text-sm font-semibold text-stone-600">One back wall with depth, opening, and door type.</div>
          </button>
          <details className="mt-3 rounded border border-brand-orange p-4">
            <summary className="cursor-pointer text-lg font-bold">Pantry / Short Closet</summary>
            <div className="mt-3 flex flex-wrap gap-3">
              <a className="rounded bg-brand-orange px-4 py-2 font-bold text-white" href="/?type=reach-in&pantry=1">Reach-in pantry</a>
              <a className="rounded bg-brand-orange px-4 py-2 font-bold text-white" href="/walkin.html?type=walk-in&pantry=1">Walk-in pantry</a>
            </div>
          </details>
        </div>
      </section>
    </main>
  );
}

function ReachInRoomCaptureStep({ setupProps, planDetails, onContinue, onBack }) {
  const blocking = [];

  if (planDetails.wallWidth <= 0 || planDetails.roomDepthInput <= 0 || planDetails.openingWidth <= 0) {
    blocking.push('Enter positive room and opening dimensions.');
  }

  for (const [label, value, limit] of [
    ['Ceiling height', planDetails.ceilingHeight, 144],
    ['Back wall', planDetails.wallWidth, 240],
    ['Closet depth', planDetails.roomDepthInput, 120],
  ]) {
    if (value > limit) blocking.push(`${label} must be ${limit} inches or less.`);
  }

  if (planDetails.roomDepthInput < depth) {
    blocking.push(`Reach-in depth must be at least ${formatInches(depth)}.`);
  }

  if (!planDetails.openingClear) {
    blocking.push('Opening should be at least 24" clear.');
  }

  if (!planDetails.openingMatchesWall) {
    blocking.push(`Opening wall math should equal the back wall: ${formatInches(planDetails.openingTotal)} entered vs ${formatInches(planDetails.wallWidth)} back wall.`);
  }

  if (!(planDetails.ceilingHeight > 72)) {
    blocking.push('Ceiling height must exceed 72 inches to fit the shortest system.');
  }

  return (
    <main data-planner-build="h3d-30-v2" className="min-h-screen bg-brand-ui text-brand-black">
      <header className="flex min-h-16 flex-col items-stretch justify-center gap-2 border-b border-stone-200 bg-white px-4 py-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-stone-950">{Number(planDetails.height) === 72 ? 'Reach-in Pantry / Short Closet' : 'Reach-in Closet Planner'}</h1>
          <p className="text-xs font-semibold text-stone-500">Step 1: closet dimensions and opening</p>
        </div>
        <div className="flex flex-wrap justify-start gap-2 sm:justify-end">
          <MeasurementGuide compact />
          <ConsultationCta compact />
        </div>
      </header>
      <section className="mx-auto grid max-w-6xl gap-3 p-3">
        <div className="space-y-3">
          <ReachInRoomSetup title="Closet Dimensions" {...setupProps} planDetails={planDetails} />
          <section className="rounded border border-stone-200 bg-white p-3">
            <h2 className="text-base font-bold text-stone-950">Validation</h2>
            <div className="mt-2 space-y-2 text-sm font-bold">
              {blocking.length === 0 ? (
                <div className="rounded bg-emerald-50 px-3 py-2 text-emerald-700">Dimensions are ready.</div>
              ) : (
                blocking.map((warning) => (
                  <div key={warning} className="rounded bg-amber-50 px-3 py-2 text-amber-700">
                    {warning}
                  </div>
                ))
              )}
            </div>
            <button
              type="button"
              disabled={blocking.length > 0}
              onClick={onContinue}
              className="mt-3 w-full rounded bg-stone-950 px-4 py-2 text-sm font-bold text-white disabled:bg-stone-300"
            >
              Continue to configurations
            </button>
          </section>
        </div>
        <ReachInPlanView
          modules={[]}
          alignment={planDetails.alignment}
          wallWidth={planDetails.wallWidth}
          roomDepth={planDetails.roomDepth}
          openingWidth={planDetails.openingWidth}
          openingLeft={planDetails.openingLeft}
          openingRight={planDetails.openingRight}
          doorType={planDetails.doorType}
          height={planDetails.height}
          drawerWarnings={planDetails.drawerWarnings}
        />
      </section>
    </main>
  );
}

export default function App({ internalRenderer = false }) {
  useParentFrameAutoHeight();
  const requestedKitHandle = useMemo(getRequestedKitHandle, []);
  const requestedFallbackKit = useMemo(() => kitHandleToDrawing(requestedKitHandle) || fallbackKit, [requestedKitHandle]);
  const exposeCaptureData = useMemo(shouldExposeCaptureData, []);
  const requestedMode = useMemo(() => {
    if (!internalRenderer) return 'planner';
    if (typeof window === 'undefined') return 'renderer';
    return new URLSearchParams(window.location.search).get('mode') === 'planner' ? 'planner' : 'renderer';
  }, [internalRenderer]);
  const requestedType = useMemo(() => (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('type')), []);
  const requestedReachInPlan = useMemo(getRequestedReachInPlan, []);
  const requestedEstimatePage = useMemo(shouldShowEstimatePage, []);
  const requestedPlanDetails = requestedReachInPlan?.planDetails || {};
  const [roomName, setRoomName] = useState(requestedPlanDetails.roomName || '');
  const requestedPlanModules = Array.isArray(requestedReachInPlan?.modules) ? requestedReachInPlan.modules : null;
  const [appMode, setAppMode] = useState(internalRenderer ? requestedMode : 'planner');
  const [airtableStatus, setAirtableStatus] = useState({
    state: 'loading',
    message: 'Checking availability...',
  });
  const startsInReachIn = internalRenderer || requestedType !== 'walk-in' || requestedMode === 'renderer' || Boolean(requestedReachInPlan);
  const [closetType, setClosetType] = useState(startsInReachIn ? 'reach-in' : '');
  const [reachInRoomCaptured, setReachInRoomCaptured] = useState(internalRenderer || requestedMode === 'renderer' || Boolean(requestedReachInPlan));
  const [kitOptions, setKitOptions] = useState([requestedFallbackKit]);
  const [selectedHandle, setSelectedHandle] = useState(requestedFallbackKit.handle);
  const [renderPlannerDesign, setRenderPlannerDesign] = useState(false);
  const [viewMode, setViewMode] = useState('photo');
  const [photoInstallationType, setPhotoInstallationType] = useState('reach-in');
  const [photoWorkspaceTab, setPhotoWorkspaceTab] = useState('generated');
  const [photoGalleryVersion, setPhotoGalleryVersion] = useState(0);
  const initialWallWidth = requestedPlanDetails.wallWidth || 96;
  const initialOpeningWidth = requestedPlanDetails.openingWidth || 70;
  const initialOpeningReturn = Number(Math.max(0, (Number(initialWallWidth) - Number(initialOpeningWidth)) / 2).toFixed(2));
  const [defaultHeight, setDefaultHeight] = useState(requestedPlanDetails.height || (new URLSearchParams(window.location.search).get('pantry') === '1' ? 72 : 84));
  const [ceilingHeight, setCeilingHeight] = useState(requestedPlanDetails.ceilingHeight || 108);
  const [wallWidth, setWallWidth] = useState(initialWallWidth);
  const [reachInDepth, setReachInDepth] = useState(requestedPlanDetails.roomDepthInput || requestedPlanDetails.roomDepth || 24);
  const [reachInOpeningWidth, setReachInOpeningWidth] = useState(initialOpeningWidth);
  const [reachInOpeningLeft, setReachInOpeningLeft] = useState(requestedPlanDetails.openingLeft ?? initialOpeningReturn);
  const [reachInOpeningRight, setReachInOpeningRight] = useState(requestedPlanDetails.openingRight ?? initialOpeningReturn);
  const [alignment, setAlignment] = useState(['left', 'right'].includes(requestedPlanDetails.alignment) ? requestedPlanDetails.alignment : 'center');
  const [reachInDoorType, setReachInDoorType] = useState(requestedPlanDetails.doorType || 'regular');
  const editTowerNumber = Number(/^#tower-height-(\d+)$/.exec(window.location.hash)?.[1]);
  const editTower = requestedPlanModules?.[editTowerNumber - 1];
  const initialBay = editTower ? editTower.id || 'saved-' + (editTowerNumber - 1) : null;
  const [pantryBay,setPantryBay] = useState(initialBay);
  const [regularBay, setRegularBay] = useState(initialBay);
  useEffect(() => {
    if (initialBay && !requestedEstimatePage) document.getElementById('tower-height')?.scrollIntoView({block:'center'});
  }, [initialBay, requestedEstimatePage]);
  const [plannerModules, setPlannerModules] = useState(() => (requestedPlanModules || []).map((m,i) => ({
    ...m, id: m.id || 'saved-' + i, height: getTowerHeight(m, defaultHeight),
  })));
  const plannerHeight = plannerModules.length ? Math.max(...plannerModules.map(m => m.height)) : Number(defaultHeight);
  const [plannerPreviewMode, setPlannerPreviewMode] = useState(plannerHeight===72 && !plannerModules.some(m => m.code === 'PN2D') ? 'plan' : 'front');
  const [manualParts, setExtraParts] = useState(() => Array.isArray(requestedReachInPlan?.extraParts) ? requestedReachInPlan.extraParts.filter(item=>!item.pantryAuto && !(item.sku==='TKK-21-5-W' && item.name==='21″ toe kick kit')) : []);
  const {extraParts, pantryReady} = usePantryParts(plannerModules,manualParts);
  const [plannerStep, setPlannerStep] = useState('design');

  useEffect(() => {
    if (internalRenderer || requestedType !== 'walk-in') return;

    const destination = new URL('/walkin.html', window.location.href);
    destination.search = window.location.search;
    window.location.replace(destination.toString());
  }, [internalRenderer, requestedType]);

  useEffect(() => {
    let ignore = false;

    async function loadKits() {
      try {
        const response = await fetch('/api/kits');
        const payload = await response.json();

        if (!response.ok) {
          throw new Error(payload.error || 'Unable to load Airtable kits');
        }

        const productDrawings = payload.records
          .map(kitRecordToDrawing)
          .filter(Boolean);
        const connectedTowerDrawings = productDrawings.filter((kit) => kit.towerSpecs.length >= 2);

        if (!ignore) {
          const fallbackOptions = requestedFallbackKit.handle === fallbackKit.handle ? [fallbackKit] : [requestedFallbackKit, fallbackKit];
          setKitOptions(productDrawings.length > 0 ? productDrawings : fallbackOptions);
          setSelectedHandle((currentHandle) => {
            if (productDrawings.some((kit) => kit.handle === currentHandle)) {
              return currentHandle;
            }

            return (
              productDrawings.find((kit) => kit.handle === requestedKitHandle)?.handle ||
              requestedFallbackKit.handle ||
              productDrawings.find((kit) => kit.handle === 'H3D-S8-51-96-14-W')?.handle ||
              productDrawings.find((kit) => kit.handle === 'H3D-S9-51-96-14-W')?.handle ||
              productDrawings[0]?.handle ||
              fallbackKit.handle
            );
          });
          setAirtableStatus({
            state: 'ready',
            message: `${connectedTowerDrawings.length} connected kits / ${productDrawings.length} products`,
          });
        }
      } catch (error) {
        if (!ignore) {
          reportUserVisibleError({ message: error.message, planner: 'reach-in', action: 'load product catalog' });
          const fallbackOptions = requestedFallbackKit.handle === fallbackKit.handle ? [fallbackKit] : [requestedFallbackKit, fallbackKit];
          setKitOptions(fallbackOptions);
          setSelectedHandle((currentHandle) => (fallbackOptions.some((kit) => kit.handle === currentHandle) ? currentHandle : requestedFallbackKit.handle));
          setAirtableStatus({
            state: 'error',
            message: error.message,
          });
        }
      }
    }

    loadKits();

    return () => {
      ignore = true;
    };
  }, [requestedFallbackKit, requestedKitHandle]);

  const productCatalog = useMemo(() => {
    const catalog = kitOptions.filter((product) => product.source === 'airtable');

    return catalog.filter((product) => product.matchSignature && product.status !== 'archived');
  }, [kitOptions]);

  const productBySignature = useMemo(() => {
    const map = new Map();

    productCatalog.forEach((product) => {
      const existing = map.get(product.matchSignature);
      if (shouldPreferProductCandidate(product, existing)) {
        map.set(product.matchSignature, product);
      }
    });

    return map;
  }, [productCatalog]);

  const plannerBaseDrawing = useMemo(() => createPlannerDrawing(plannerHeight, plannerModules), [plannerHeight, plannerModules]);
  const plannerEvaluation = useMemo(() => {
    if (plannerModules.length === 0) {
      return {
        signature: '',
        match: null,
        displayPrice: 0,
        estimatedPrice: 0,
        catalogSupported: false,
        catalogWarnings: [],
      };
    }

    const signature = plannerModules.some(m => m.height !== plannerHeight)
      ? 'mixed-' + plannerModules.map(m => getModuleToken(m) + '@' + m.height).join('-')
      : buildMatchSignature(plannerHeight, plannerModules);
    const match = productBySignature.get(signature) || null;
    const moduleCoverage = getLiveModuleProductCoverage(plannerModules, productCatalog, plannerHeight);
    const catalogSupported = pantryReady && Boolean(match || moduleCoverage.missing.length === 0);
    const catalogWarnings =
      airtableStatus.state === 'loading' || catalogSupported
        ? []
        : moduleCoverage.missing.map((moduleName) => `${moduleName} is not available for online quoting yet.`);
    if (!pantryReady) catalogWarnings.push('Check shelf and drawer fit and part pricing before saving.');
    const basePrice = match?.price || calculateCustomEstimate(plannerModules, productCatalog, plannerHeight);
    const extraPartsPrice = extraParts.reduce((total, item) => total + (Number(item.price) || 0) * (Number(item.quantity) || 0), 0);
    const calculatedPrice = Number((basePrice + extraPartsPrice).toFixed(2));

    return {
      signature,
      match,
      displayPrice: calculatedPrice,
      estimatedPrice: calculatedPrice,
      basePrice,
      extraPartsPrice,
      catalogSupported,
      catalogWarnings,
    };
  }, [pantryReady, airtableStatus.state, extraParts, plannerHeight, plannerModules, productBySignature, productCatalog]);
  const plannerPlanDetails = useMemo(() => {
    const assembledWidth = plannerModules.length ? getAssembledWidth(plannerModules) : 0;
    const requiredWidth = plannerModules.length ? getRequiredWidth(assembledWidth) : 0;
    const roomDepthInput = Number(reachInDepth) || 0;
    const roomDepth = Math.max(depth, roomDepthInput || depth);
    const openingWidth = Number(reachInOpeningWidth) || 0;
    const openingLeft = Number(reachInOpeningLeft) || 0;
    const openingRight = Number(reachInOpeningRight) || 0;
    const openingTotal = Number((openingLeft + openingWidth + openingRight).toFixed(2));
    const wallNumber = Number(wallWidth) || 0;
    const openingMatchesWall = Math.abs(openingTotal - wallNumber) < 0.01;
    const openingClear = openingWidth >= 24;
    const runStart = getReachInStart(wallNumber, assembledWidth, alignment);
    const moduleSegments = getModuleSegments(plannerModules, runStart);
    const sharedDividerCenters = plannerModules.length > 1 ? getSharedDividerCenters(plannerModules, runStart) : [];
    const wallCenter = wallNumber / 2;
    const slidingDividerAligned = reachInDoorType !== 'sliding' || sharedDividerCenters.some((dividerCenter) => Math.abs(dividerCenter - wallCenter) <= 0.5);
    const drawerAccessZones =
      reachInDoorType === 'sliding'
        ? [
            [openingLeft, openingLeft + openingWidth / 2],
            [openingLeft + openingWidth / 2, openingLeft + openingWidth],
          ]
        : [[openingLeft, openingLeft + openingWidth]];
    const drawerWarnings = moduleSegments
      .filter(({ module }) => isDrawerTower(module))
      .filter(({ start, length }) => {
        const end = start + length;
        return !drawerAccessZones.some(([zoneStart, zoneEnd]) => start >= zoneStart - 0.01 && end <= zoneEnd + 0.01);
      })
      .map(({ module }) =>
        reachInDoorType === 'sliding'
          ? `${towerNames[module.code] || module.code} drawers are not fully cleared by either sliding-door opening and may not open all the way.`
          : `${towerNames[module.code] || module.code} drawers are not fully cleared by the closet opening and may not open all the way.`,
      );

    return {
      roomName,
      height: plannerHeight,
      ceilingHeight: Number(ceilingHeight) || 0,
      depth,
      roomDepth,
      roomDepthInput,
      clearDepth: Number((roomDepth - depth).toFixed(2)),
      wallWidth: wallNumber,
      openingWidth,
      openingLeft,
      openingRight,
      openingTotal,
      openingMatchesWall,
      openingClear,
      alignment,
      doorType: reachInDoorType,
      slidingDividerAligned,
      drawerWarnings,
      wallCenter,
      sharedDividerCenters,
      assembledWidth,
      requiredWidth,
      remainingWidth: Number((wallNumber - requiredWidth).toFixed(2)),
      ceilingClear: (Number(ceilingHeight) || 0) > Number(plannerHeight),
      drawerAccessClear: drawerWarnings.length === 0,
      fits: plannerModules.length > 0 && wallNumber >= requiredWidth && openingMatchesWall && openingClear && drawerWarnings.length === 0 && (Number(ceilingHeight) || 0) > Number(plannerHeight),
      visualOrder: plannerModules.map((module) => `${module.code}${module.width}`),
    };
  }, [alignment, roomName, ceilingHeight, plannerHeight, plannerModules, reachInDepth, reachInDoorType, reachInOpeningLeft, reachInOpeningRight, reachInOpeningWidth, wallWidth]);

  const addPlannerModule = (configCode, targetIndex = null, width = null) => {
    setPlannerStep('design');
    const added = createPlannerModule(configCode, plannerHeight, width);
    setRegularBay(added.id);
    setPlannerModules((currentModules) => {
      const nextModules = [...currentModules];
      const insertAt = Number.isInteger(targetIndex) ? Math.max(0, Math.min(targetIndex, nextModules.length)) : nextModules.length;

      nextModules.splice(insertAt, 0, added);
      return nextModules;
    });
  };

  const changeTowerType = (id, configCode) => {
    setPlannerStep('design');
    setPlannerModules(list=>list.map(m=>{
      if (m.id!==id || !getWidthOptions(configCode).includes(Number(m.width))) return m;
      const code = getPlannerCode(configCode,m.height);
      return {...m, configCode, code, label:(towerNames[code] || code)+' '+m.width+'"'};
    }));
  };

  const removePlannerModule = (id) => {
    setPlannerStep('design');
    setPlannerModules((currentModules) => currentModules.filter((module) => module.id !== id));
  };

  const movePlannerModule = (index, direction) => {
    setPlannerStep('design');
    setPlannerModules((currentModules) => {
      const nextIndex = index + direction;
      if (nextIndex < 0 || nextIndex >= currentModules.length) {
        return currentModules;
      }

      const nextModules = [...currentModules];
      const [module] = nextModules.splice(index, 1);
      nextModules.splice(nextIndex, 0, module);
      return nextModules;
    });
  };

  const reorderPlannerModule = (moduleId, targetIndex) => {
    setPlannerStep('design');
    setPlannerModules((currentModules) => {
      const currentIndex = currentModules.findIndex((module) => module.id === moduleId);

      if (currentIndex === -1) {
        return currentModules;
      }

      const nextModules = [...currentModules];
      const [module] = nextModules.splice(currentIndex, 1);
      const adjustedTarget = currentIndex < targetIndex ? targetIndex - 1 : targetIndex;
      const insertAt = Math.max(0, Math.min(adjustedTarget, nextModules.length));

      nextModules.splice(insertAt, 0, module);
      return nextModules;
    });
  };

  const updatePlannerModuleWidth = (id, width) => {
    setPlannerStep('design');
    setPlannerModules((currentModules) =>
      currentModules.map((module) => {
        if (module.id !== id) {
          return module;
        }

        const widthOptions = getWidthOptions(module.configCode);
        const nextWidth = widthOptions.includes(Number(width)) ? Number(width) : widthOptions[0];

        return {
          ...module,
          width: nextWidth,
          label: `${towerNames[module.code] || module.code} ${nextWidth}"`,
        };
      }),
    );
  };

  const balanceOpeningReturns = (nextWallWidth = wallWidth, nextOpeningWidth = reachInOpeningWidth) => {
    const wallNumber = Number(nextWallWidth) || 0;
    const openingNumber = Number(nextOpeningWidth) || 0;
    const returnWidth = Math.max(0, (wallNumber - openingNumber) / 2);
    const balancedWidth = Number(returnWidth.toFixed(2));

    setReachInOpeningLeft(balancedWidth);
    setReachInOpeningRight(balancedWidth);
  };

  const updateReachInWallWidth = (value) => {
    setWallWidth(value);
    balanceOpeningReturns(value, reachInOpeningWidth);
  };

  const updateReachInOpeningWidth = (value) => {
    setReachInOpeningWidth(value);
    balanceOpeningReturns(wallWidth, value);
  };

  const updateReachInOpeningLeft = (value) => {
    const remainingWidth = Math.max(0, (Number(wallWidth) || 0) - (Number(reachInOpeningWidth) || 0));
    const nextLeft = Number(Math.min(Math.max(0, Number(value) || 0), remainingWidth).toFixed(2));
    const nextRight = Number(Math.max(0, remainingWidth - nextLeft).toFixed(2));

    setReachInOpeningLeft(nextLeft);
    setReachInOpeningRight(nextRight);
  };

  const updateReachInOpeningRight = (value) => {
    const remainingWidth = Math.max(0, (Number(wallWidth) || 0) - (Number(reachInOpeningWidth) || 0));
    const nextRight = Number(Math.min(Math.max(0, Number(value) || 0), remainingWidth).toFixed(2));
    const nextLeft = Number(Math.max(0, remainingWidth - nextRight).toFixed(2));

    setReachInOpeningLeft(nextLeft);
    setReachInOpeningRight(nextRight);
  };

  const selectReachIn = () => {
    setAppMode('planner');
    setClosetType('reach-in');
    setReachInRoomCaptured(false);
    setPlannerStep('design');
    setPlannerPreviewMode(Number(plannerHeight)===72 ? 'plan' : 'front');
  };

  const newPantry = width => ({...createPlannerModule('PN',72,width), pantry:emptyPantry()});
  const pantryDrawerAllowed = (list,i) => {
    const startX = getReachInStart(Number(wallWidth),getAssembledWidth(list),alignment);
    const {start,length} = getModuleSegments(list,startX)[i];
    const left=Number(reachInOpeningLeft), right=left+Number(reachInOpeningWidth);
    const center=(left+right)/2;
    return start>=left-.01 && start+length<=right+.01 &&
      (reachInDoorType!=='sliding' || start+length<=center+.01 || start>=center-.01);
  };
  const customizePantry = Number(plannerHeight)===72 && !plannerModules.some(m=>m.code==='PN2D');
  const pantryStarted = useRef(Boolean(requestedReachInPlan));
  const enterReachInConfiguration = () => {
    trackPlannerEvent('reach_configration');
    if (customizePantry && !pantryStarted.current && !plannerModules.length) {
      setPlannerModules(fitPantry(Number(wallWidth)-2,Number(reachInOpeningLeft),Number(reachInOpeningRight)).map(newPantry));
    }
    if (customizePantry) pantryStarted.current = true;
    setReachInRoomCaptured(true);
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  };

  const editReachInRoom = () => {
    setReachInRoomCaptured(false);
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  };

  const resetClosetType = () => {
    setClosetType('');
    setReachInRoomCaptured(false);
    setPlannerStep('design');
  };

  const changePlannerHeight = (id, height) => {
    setPlannerStep('design');
    if (!plannerModules.length) {
      setDefaultHeight(height);
      setPlannerPreviewMode(height === 72 ? 'plan' : 'front');
      return;
    }
    if (plannerModules.find(m => m.id === id)?.height === height) return;
    setRegularBay(id);
    setPantryBay(id);
    if (height === 72 && plannerModules.every(m => m.id === id || m.height === 72)) setPlannerPreviewMode('plan');
    else if (customizePantry) setPlannerPreviewMode('front');
    setPlannerModules((currentModules) =>
      currentModules.map((module) => {
        if (module.id !== id || module.height === height) return module;
        const current = module.configCode || (['S7', 'S8'].includes(module.code) ? 'SHELF' : module.code);
        const pantry = ['PN', 'PN2D'].includes(current);
        const previous = pantry ? module.previousConfig : current;
        // Pantry stores total shelves. Regular towers store only additions to the kit.
        const parts = pantry && module.pantry
          ? { shelves: Math.max(0, module.pantry.shelves - 2), drawers: module.pantry.drawers }
          : module.additions;
        const configCode = Number(height) === 72
          ? (current === 'PN2D' ? 'PN2D' : 'PN')
          : previous && getWidthOptions(previous).includes(Number(module.width)) ? previous : 'SHELF';
        const code = getPlannerCode(configCode, height);

        return {
          ...module,
          height,
          additions: height === 72 ? undefined : parts,
          pantry: height === 72 ? { shelves: 2 + (parts?.shelves || 0), drawers: parts?.drawers || [] } : undefined,
          previousConfig: Number(height) === 72 ? previous : undefined,
          configCode,
          code,
          label: `${towerNames[code] || code} ${module.width}"`,
        };
      }),
    );
  };

  const selectRendererKit = (handle) => {
    setRenderPlannerDesign(handle === plannerBaseDrawing.handle);
    setSelectedHandle(handle);
  };
  const createPlannerPhoto = () => {
    setRenderPlannerDesign(true);
    setViewMode('photo');
    setPhotoWorkspaceTab('geometry');
    setPhotoInstallationType(Number(plannerHeight) >= 96 ? 'walk-in' : 'reach-in');
    setAppMode('renderer');
  };
  const baseDrawing = appMode === 'planner' || renderPlannerDesign ? plannerBaseDrawing : kitOptions.find((kit) => kit.handle === selectedHandle) || kitOptions[0] || fallbackKit;
  const drawing = useMemo(() => createDrawing(baseDrawing), [baseDrawing]);
  const photoMode = viewMode === 'photo';
  const rendererPhotoMode = photoMode && appMode === 'renderer';
  const plannerCameraDistance = Math.max(250, drawing.assembledWidth * 2.75);
  const rendererPhotoCameraDistance = Math.max(360, drawing.height * 4);
  const rendererPhotoZoom = 8;
  const camera = photoMode
    ? {
        position: [appMode === 'planner' ? 52 : 42, drawing.height * 0.52, appMode === 'planner' ? plannerCameraDistance : rendererPhotoCameraDistance],
        fov: appMode === 'planner' ? 21 : 18,
        zoom: rendererPhotoMode ? rendererPhotoZoom : undefined,
        near: 0.1,
        far: 1000,
      }
    : { position: [78, 64, 250], fov: 24, near: 0.1, far: 1000 };

  useEffect(() => {
    if (!exposeCaptureData) {
      return undefined;
    }

    const timeoutId = window.setTimeout(() => {
      const canvas = document.querySelector('canvas');

      try {
        window.__closetExport = {
          handle: drawing.handle,
          dataUrl: canvas?.toDataURL('image/png') || '',
        };
      } catch (error) {
        window.__closetExport = {
          handle: drawing.handle,
          dataUrl: '',
          error: error.message,
        };
      }
    }, 1600);

    return () => window.clearTimeout(timeoutId);
  }, [drawing, exposeCaptureData, viewMode]);

  const selectedTower = plannerModules.find(m => m.id === (customizePantry ? pantryBay : regularBay))
    || (customizePantry && plannerModules.find((m,i) => m.width >= 24 && pantryDrawerAllowed(plannerModules,i)))
    || plannerModules[0];
  const heightSelector = <HeightSelector height={selectedTower?.height ?? plannerHeight}
    index={plannerModules.indexOf(selectedTower)} ceiling={plannerPlanDetails.ceilingHeight}
    onChange={height => changePlannerHeight(selectedTower?.id, height)} />;
  const reachInSetupProps = {
    ceilingHeight,
    onCeilingHeightChange: setCeilingHeight,
    wallWidth,
    onWallWidthChange: updateReachInWallWidth,
    reachInDepth,
    onDepthChange: setReachInDepth,
    doorType: reachInDoorType,
    onDoorTypeChange: setReachInDoorType,
    openingWidth: reachInOpeningWidth,
    onOpeningWidthChange: updateReachInOpeningWidth,
    openingLeft: reachInOpeningLeft,
    onOpeningLeftChange: updateReachInOpeningLeft,
    openingRight: reachInOpeningRight,
    onOpeningRightChange: updateReachInOpeningRight,
  };

  if (requestedEstimatePage && requestedReachInPlan) {
    return (
      <ReachInEstimatePage
        setRoomName={setRoomName}
        evaluation={plannerEvaluation}
        modules={plannerModules}
        planDetails={plannerPlanDetails}
        drawing={drawing}
        extraParts={extraParts}
        savedEstimate={requestedReachInPlan?.savedEstimate}
      />
    );
  }

  if (!internalRenderer && requestedType === 'walk-in') {
    return (
      <main className="grid min-h-screen place-items-center bg-brand-ui p-4 text-sm font-bold text-stone-700">
        Opening the walk-in planner…
      </main>
    );
  }

  if (appMode === 'planner' && !closetType) {
    return <ClosetTypeStart onReachIn={selectReachIn} />;
  }

  if (appMode === 'planner' && closetType === 'reach-in' && !reachInRoomCaptured) {
    return (
      <ReachInRoomCaptureStep
        setupProps={reachInSetupProps}
        planDetails={plannerPlanDetails}
        onContinue={enterReachInConfiguration}
        onBack={resetClosetType}
      />
    );
  }

  return (
    <main data-planner-build="h3d-30-v2" className={`app-shell bg-brand-ui text-brand-black ${internalRenderer ? 'internal-renderer-shell' : ''}`}>
      <header className="app-header flex flex-col items-stretch justify-center gap-2 border-b border-stone-200 bg-white px-4 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:py-0">
        <h1 className="hidden whitespace-nowrap text-base font-semibold leading-none sm:block">
          {internalRenderer ? 'Internal Image Renderer' : 'Reach-in Closet Planner'}
        </h1>
        <div className="flex min-w-0 flex-wrap items-center justify-start gap-2 sm:justify-end sm:gap-3">
          {!internalRenderer && appMode === 'planner' && <MeasurementGuide compact />}
          {!internalRenderer && appMode === 'planner' && <ConsultationCta compact />}
          {internalRenderer && (
            <>
              <a href="/internal-renderer-style-guide.md" target="_blank" className="whitespace-nowrap rounded border border-stone-300 px-3 py-2 text-sm font-bold text-stone-700">
                Style guide
              </a>
              <a href="/shopify-photo-workflow.md" target="_blank" className="whitespace-nowrap rounded border border-stone-300 px-3 py-2 text-sm font-bold text-stone-700">
                Photo workflow
              </a>
              <span
                className={`whitespace-nowrap text-xs font-semibold ${
                  airtableStatus.state === 'ready'
                    ? 'text-emerald-700'
                    : airtableStatus.state === 'error'
                      ? 'text-red-700'
                      : 'text-stone-500'
                }`}
                title={airtableStatus.message}
              >
                Airtable: {airtableStatus.message}
              </span>
              <AppModeToggle appMode={appMode} onChange={setAppMode} />
              <ViewModeToggle viewMode={viewMode} onChange={setViewMode} />
              {appMode === 'planner' && (
                <button
                  type="button"
                  disabled={plannerModules.length === 0}
                  onClick={createPlannerPhoto}
                  className="rounded bg-brand-orange px-3 py-1.5 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Create photo from this design
                </button>
              )}
              {appMode === 'renderer' && <KitSelector drawings={plannerModules.length ? [plannerBaseDrawing, ...kitOptions] : kitOptions} selectedHandle={drawing.handle} onChange={selectRendererKit} />}
              {appMode === 'renderer' && viewMode === 'photo' && (
                <>
                  <div className="flex rounded border border-stone-300 bg-white p-0.5 text-xs font-bold">
                    {[
                      ['generated', 'Generated photos'],
                      ['geometry', 'Geometry render'],
                    ].map(([tab, label]) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setPhotoWorkspaceTab(tab)}
                        className={`rounded px-2 py-1 ${photoWorkspaceTab === tab ? 'bg-brand-orange text-white' : 'text-stone-600 hover:bg-stone-100'}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <PhotoSetRules drawing={drawing} installationType={photoInstallationType} onChange={setPhotoInstallationType} />
                </>
              )}
              {appMode === 'renderer' && viewMode === 'photo' && photoWorkspaceTab === 'generated' && (
                <button
                  type="button"
                  onClick={() => setPhotoWorkspaceTab('geometry')}
                  className="rounded bg-brand-orange px-3 py-1.5 text-sm font-black text-white shadow-sm hover:bg-orange-700"
                >
                  Generate new photos
                </button>
              )}
              {appMode === 'renderer' && viewMode === 'photo' && photoWorkspaceTab === 'geometry' && (
                <GeneratePhotosButton
                  drawing={drawing}
                  installationType={photoInstallationType}
                  onGenerated={() => {
                    setPhotoGalleryVersion((version) => version + 1);
                    setPhotoWorkspaceTab('generated');
                  }}
                />
              )}
              {appMode === 'renderer' && !(viewMode === 'photo' && photoWorkspaceTab === 'generated') && <ExportButton key={`${drawing.handle}-${viewMode}`} drawing={drawing} installationType={photoInstallationType} />}
            </>
          )}
        </div>
      </header>
      {appMode === 'planner' ? (
        <section className="app-workspace mx-auto grid w-full max-w-7xl grid-cols-1 gap-0">
          {plannerStep === 'review' ? (
            <section className="bg-white">
              <OrderReviewPanel
        setRoomName={setRoomName}
                evaluation={plannerEvaluation}
                modules={plannerModules}
                planDetails={plannerPlanDetails}
                onBack={() => setPlannerStep('design')}
              />
            </section>
          ) : (
            <>
              <section
                className="grid min-w-0 bg-white"
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'copy';
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const configCode = event.dataTransfer.getData('text/plain');
                  if (configCode) {
                    const width = Number(event.dataTransfer.getData('application/closet-module-width'));
                    addPlannerModule(configCode, null, Number.isFinite(width) ? width : null);
                  }
                }}
              >
                <div className="grid min-w-0 gap-2 border-b border-stone-200 bg-stone-100 p-2">
                  {!internalRenderer && (
                    <RoomDisclosure active={customizePantry} summary={formatInches(plannerPlanDetails.wallWidth)+' wall · '+formatInches(plannerPlanDetails.openingWidth)+' opening'} onEdit={editReachInRoom}>
                    <ReachInSpaceSummary planDetails={plannerPlanDetails} onEdit={editReachInRoom}>
                      <ReachInClosetDetailsSummary planDetails={plannerPlanDetails} moduleCount={plannerModules.length} embedded />
                    </ReachInSpaceSummary>
                    </RoomDisclosure>
                  )}
                  {(customizePantry || !plannerModules.length) && (
                    <div className="rounded border border-stone-200 bg-white px-3">{heightSelector}</div>
                  )}
                  {!customizePantry && (
                  <section className="min-w-0 rounded border border-stone-200 bg-white p-2">
                    <h2 className="text-sm font-bold text-stone-950">Configure your closet</h2>
                    <p className="mb-1 mt-0.5 text-xs text-stone-500">Click or drag a configuration.</p>
                    <ModulePalette
                      height={plannerHeight}
                      onAdd={addPlannerModule}
                      productCatalog={productCatalog}
                      isCatalogReady={airtableStatus.state !== 'loading'}
                    />
                  </section>
                  )}
                  {!customizePantry && plannerModules.length>0 && <ReachInWidthStatus room={plannerPlanDetails} />}
                  <div role="group" aria-label="Reach-in wall alignment" className="flex flex-wrap items-center gap-1 rounded border border-stone-200 bg-white p-3 text-xs font-bold">
                    <span className="mr-auto pr-2 text-stone-700">Wall alignment</span>
                    {['left', 'center', 'right'].map((side) => (
                      <button key={side} type="button" aria-pressed={alignment === side} onClick={() => setAlignment(side)}
                        className={`rounded border px-3 py-2 ${alignment === side ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-100'}`}>
                        {side === 'center' ? 'Center' : `Align ${side}`}
                      </button>
                    ))}
                  </div>
                  {!customizePantry && plannerPreviewMode!=='front' && <ModuleControlStrip onEditParts={id => {setRegularBay(id); setPlannerPreviewMode('front')}} ceiling={plannerPlanDetails.ceilingHeight} onHeight={changePlannerHeight}
                    modules={plannerModules}
                    height={plannerHeight}
                    onRemove={removePlannerModule}
                    onMove={movePlannerModule}
                    onWidthChange={updatePlannerModuleWidth}
                    productBySignature={productBySignature}
                    productCatalog={productCatalog}
                    isCatalogReady={airtableStatus.state !== 'loading'}
                  />}
                  {internalRenderer ? (
                    <div>
                      <ReachInRoomSetup {...reachInSetupProps} planDetails={plannerPlanDetails} />
                    </div>
                  ) : null}
                </div>
                <section className="relative min-w-0 bg-white">
                  <div className={(customizePantry || plannerPreviewMode==='front'?'mx-auto mt-2':'sticky top-2 z-20 ml-auto mr-3 mt-3')+' flex w-fit rounded border border-stone-300 bg-white p-0.5 text-xs font-bold shadow-sm'}>
                    {[
                      ...(customizePantry ? [['plan','Front view'],['floor','Floor plan']] : [['front','Front view'],['plan','Plan']]),
                      ['3d', '3D'],
                    ].map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={plannerPreviewMode===mode} onClick={() => setPlannerPreviewMode(mode)}
                        className={`${customizePantry || plannerPreviewMode==='front'?'min-h-11':''} rounded px-3 py-1.5 transition ${plannerPreviewMode === mode ? 'bg-brand-orange text-white' : 'text-stone-600 hover:bg-stone-100'}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {customizePantry && <div hidden={plannerPreviewMode!=='plan'} className="px-2">
                    {plannerPlanDetails.drawerWarnings.map((message,k)=><p key={k} role="alert" className="text-sm text-red-700">{message}</p>)}
                    {plannerPlanDetails.requiredWidth>Number(wallWidth) && <p role="alert" className="text-sm text-red-700">Towers exceed wall space. Auto-fit or remove a tower.</p>}
                    <PantryEditor modules={plannerModules} space={Number(wallWidth)-2} alignment={alignment}
                      wallWidth={wallWidth} depth={reachInDepth} ceiling={ceilingHeight} opening={reachInOpeningWidth}
                      selected={pantryBay} select={setPantryBay}
                      left={Number(reachInOpeningLeft)} right={Number(reachInOpeningRight)} allowed={pantryDrawerAllowed} doorType={reachInDoorType}
                      create={newPantry} onChange={setPlannerModules} />
                  </div>}
                  {customizePantry && plannerPreviewMode==='plan' ? null : !customizePantry && plannerPreviewMode==='front' ? (
                    <RegularReachInFront drawerAllowed={pantryDrawerAllowed}
                      onPantry={(id, pantry) => setPlannerModules(list => list.map(m => m.id === id ? {...m, [m.code === "PN" ? "pantry" : "additions"]:pantry} : m))}
                      heightSelector={heightSelector} drawing={drawing} room={plannerPlanDetails} modules={plannerModules}
                      selected={regularBay} select={setRegularBay} onType={changeTowerType}
                      onWidth={updatePlannerModuleWidth} onMove={movePlannerModule} onRemove={removePlannerModule} />
                  ) : plannerPreviewMode !== '3d' ? (
                    <div className="min-w-0 bg-stone-50 p-2 pt-3 sm:p-4">
                      <ReachInPlanView
                        modules={plannerModules}
                        onPickBay={id => {if (customizePantry) {setPantryBay(id); setPlannerPreviewMode('plan')} else {setRegularBay(id); setPlannerPreviewMode('front')}}}
                        alignment={plannerPlanDetails.alignment}
                        wallWidth={plannerPlanDetails.wallWidth}
                        roomDepth={plannerPlanDetails.roomDepth}
                        openingWidth={plannerPlanDetails.openingWidth}
                        openingLeft={plannerPlanDetails.openingLeft}
                        openingRight={plannerPlanDetails.openingRight}
                        doorType={plannerPlanDetails.doorType}
                        height={plannerHeight}
                        drawerWarnings={plannerPlanDetails.drawerWarnings}
                      />
                    </div>
                  ) : (
                    <div className="relative h-[460px] bg-white sm:h-[620px]">
                      <OrbitHintBadge />
                      <Canvas
                        key={`${viewMode}-${drawing.handle}`}
                        className="h-full w-full"
                        orthographic={false}
                        camera={camera}
                        dpr={[1, 2]}
                        gl={{ antialias: true, preserveDrawingBuffer: true }}
                        shadows
                        onCreated={({ gl }) => {
                          gl.shadowMap.enabled = true;
                          gl.shadowMap.type = PCFSoftShadowMap;
                          gl.outputColorSpace = SRGBColorSpace;
                          gl.toneMapping = ACESFilmicToneMapping;
                          gl.toneMappingExposure = photoMode ? 0.95 : 1;
                        }}
                      >
                        <RenderScene drawing={drawing} photoMode={photoMode} wallWidth={plannerPlanDetails.wallWidth} reachInRoom={plannerPlanDetails} />
                      </Canvas>
                    </div>
                  )}
                </section>
              </section>
              <aside className="min-w-0 border-t border-stone-200 bg-stone-50 p-3">
                <div className="space-y-3">
                  {internalRenderer && (
                    <section className="rounded border border-stone-200 bg-white p-3">
                      <ReachInClosetDetailsSummary planDetails={plannerPlanDetails} moduleCount={plannerModules.length} embedded />
                    </section>
                  )}
                  {Number(plannerHeight)===72 ? <PantryOptions items={manualParts} onChange={setExtraParts} /> : <AddPartsCard items={manualParts} onChange={setExtraParts} plannedWidths={[...new Set(plannerModules.map((module) => Number(module.width)))]} />}
                  <MatchPanel
        setRoomName={setRoomName}
                    evaluation={plannerEvaluation}
                    modules={plannerModules}
                    planDetails={plannerPlanDetails}
                    extraParts={extraParts}
                    onContinue={(quoteId, savedEstimate) => navigateInsideFrame(buildReachInEstimateUrl(plannerPlanDetails, plannerModules, extraParts, quoteId, savedEstimate))}
                    isCatalogReady={airtableStatus.state !== 'loading'}
                  />

                </div>
              </aside>
            </>
          )}
        </section>
      ) : (
        <section
          className={`app-workspace renderer-workspace mx-auto w-full max-w-7xl ${photoMode ? '' : 'grid grid-cols-1'}`}
        >
          {photoMode && photoWorkspaceTab === 'generated' ? (
            <GeneratedPhotoGallery drawing={drawing} onSelectHandle={selectRendererKit} refreshToken={photoGalleryVersion} />
          ) : (
            <section className="renderer-viewport relative h-full min-h-0 bg-white">
              {photoMode && (
                <span className="absolute left-3 top-3 z-10 rounded bg-stone-950/80 px-3 py-1 text-xs font-bold text-white">
                  Ray-traced exact geometry · allow a few seconds to refine
                </span>
              )}
              <div className={photoMode ? 'renderer-canvas-frame' : 'h-full w-full'}>
                <Canvas
                  key={`${viewMode}-${drawing.handle}`}
                  className="h-full w-full"
                  orthographic={rendererPhotoMode}
                  camera={camera}
                  dpr={[1, 2]}
                  gl={{ antialias: true, preserveDrawingBuffer: true }}
                  shadows
                  onCreated={({ gl }) => {
                    gl.shadowMap.enabled = true;
                    gl.shadowMap.type = PCFSoftShadowMap;
                    gl.outputColorSpace = SRGBColorSpace;
                    gl.toneMapping = ACESFilmicToneMapping;
                    gl.toneMappingExposure = photoMode ? 0.95 : 1;
                  }}
                >
                  {photoMode
                    ? <PathTracedPhotoScene drawing={drawing} />
                    : <RenderScene drawing={drawing} photoMode={false} />}
                </Canvas>
              </div>
            </section>
          )}
          {!photoMode && (
            <section className="min-h-[420px] border-t border-stone-200 bg-white sm:min-h-[560px]">
              <TechnicalDrawing drawing={drawing} />
            </section>
          )}
        </section>
      )}
    </main>
  );
}

