import { towerHeight, panelHeight } from './reachInHeights.js';
import { buildTowerLayout } from './towerLayout.js';
import { AvailableProducts, PantryOptions, RoomDisclosure, TowerHeightField, PantryTowerParts, PantryEditor, usePantryParts } from './PantryEditor.jsx';
import { fitPantry, emptyPantry, pantryLayout, partsForTowerHeight } from './pantry.js';
import { addedPartsSummary } from './addedPartsSummary.js';
import { walkInEstimate, wallPricesFromSummaries } from './wallPrices.js';
import { getWallAlignment, getAlignedStart } from './wallAlignment.js';
import { bridgeBracketQuantity, bridgeBracketSku, isPositiveWholeQuantity, maxExtraPartQuantity, validateExtraPartQuantities } from './extraPartQuantities.js';
import PlanDetailsFields from './PlanDetailsFields';
import PriceValidity from './PriceValidity.jsx';
import { initAnalytics, trackPlannerEvent } from './analytics.js';
import { captureQuoteUtm, initQuoteUtm } from './quoteUtm.js';
import { adjustableShelfCount, shelfTowerFixedShelves } from './shelfCounts.js';
import { aggregatePartsBySku, buildPickList, pickListGroups, comparePickParts } from './pickList.js';
import { buildDetailedWalkInParts } from './partList.js';
import { encodePlanPayload, decodePlanPayload, persistSavedPlanReference } from './planUrls.js';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import PlannerSiteLayout from './PlannerSiteLayout.jsx';
import PublicPlanDrawing from './PublicPlanDrawing.jsx';
import { startPlanSnapshot } from './planSnapshot.js';
import { Canvas, useThree } from '@react-three/fiber';
import { ContactShadows, Edges, OrbitControls } from '@react-three/drei';
import './styles.css';
import { getPlannerContact, hasPlannerContact, rememberPlannerContact } from './contactSession';
import { reportUserVisibleError } from './userErrorLog';

const panelThickness = 0.75;
const closetDepth = 14;
const storefrontBaseUrl = 'https://www.closetswarehouse.com';
const consultationUrl = `${storefrontBaseUrl}/pages/free-closets-design-consultation`;
const contactUrl = `${storefrontBaseUrl}/pages/contact`;
const phoneDisplay = '(954) 247-8032';
const phoneHref = 'tel:+19542478032';
const cornerReachGap = 12;
const cornerStopDistance = closetDepth + cornerReachGap;
const closetHeights = [72, 84, 96];
const allowedModuleWidths = [18, 24, 30];
const toeKickHeight = 5;
const drawerSideOverlay = panelThickness / 2 - 1 / 16;
const drawerPullLength = 5;
const drawerPullHeight = 0.5;
const drawerPullProjection = 1.4;
const frontDrillLineZ = closetDepth / 2 - 1.1;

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

const pantryConfig = { code: 'PN', label: 'Pantry shelving', defaultWidth: 24 };
const moduleConfigs = [
  { code: 'LH', label: 'Long Hang', defaultWidth: 24 },
  { code: 'DH', label: 'Double Hang', defaultWidth: 24 },
  { code: 'HS', label: 'Hang + Shelves', defaultWidth: 24 },
  { code: 'S3D', label: 'Shelves + 3 Drawers', defaultWidth: 24 },
  { code: 'H3D', label: 'Hang + 3 Drawers', defaultWidth: 24 },
  { code: 'S2D', label: 'Shelves + 2 Drawers', defaultWidth: 24 },
  { code: 'SHELF', label: 'Shelf Tower', defaultWidth: 24 },
  { code: 'FR', label: 'Frame Only', defaultWidth: 24 },
];

const towerNames = {
  PN: 'Pantry shelving',
  FR: 'Frame Only',
  LH: 'Long Hang',
  DH: 'Double Hang',
  HS: 'Hang & Shelves',
  S3D: 'Shelves & 3 Drawers',
  H3D: 'Hang & 3 Drawers',
  S2D: 'Shelves & 2 Drawers',
  S7: '7-Shelf',
  S8: '8-Shelf',
  S9: '8-Shelf',
};

const towerCodePattern = /^(PN2D|PN|FR|LH|DH|HS|S3D|3DS|H3D|3DH|S2D|2DS|S7|S8|S9)$/;
const widthTokenPattern = /^(18|21|24|30)$/;
const singleTowerWidthTokenMap = {
  20: 18,
  23: 21,
  26: 24,
  32: 30,
};

const wallLabels = {
  back: 'Back wall',
  left: 'Left wall',
  right: 'Right wall',
  leftReturn: 'Left return wall',
  rightReturn: 'Right return wall',
};

const planWalls = ['back', 'left', 'right', 'leftReturn', 'rightReturn'];

const wallHeightKeys = {
  back: 'backHeight',
  left: 'leftHeight',
  right: 'rightHeight',
  leftReturn: 'leftHeight',
  rightReturn: 'rightHeight',
};

function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function numberValue(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function formatInches(value) {
  return `${Number(value || 0).toFixed(value % 1 ? 2 : 0)}"`;
}

function money(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? `$${number.toFixed(2)}` : '';
}

function normalizeHandle(value) {
  return String(value || '').toUpperCase();
}

function normalizePrice(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function getShopifyHandle(fields, sku) {
  return String(fields.shopify_handle || sku || '')
    .trim()
    .toLowerCase();
}

function getProductUrl(handle) {
  const shopifyHandle = String(handle || '').trim().toLowerCase();
  return shopifyHandle ? `${storefrontBaseUrl}/products/${shopifyHandle}` : '';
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

function getShelfCodeForHeight(height) {
  if (Number(height) === 72) return 'PN';
  return Number(height) >= 96 ? 'S8' : 'S7';
}

function getWalkInProductCode(module, height) {
  return ['SHELF','S7','S8'].includes(module.code) ? getShelfCodeForHeight(towerHeight(module,height)) : module.code;
}

function getWalkInWidthOptions(code) {
  if (['PN', 'SHELF', 'S7', 'S8'].includes(code)) return [18, 21, 24, 30];
  return ['S3D', 'H3D', 'S2D'].includes(code) ? [24, 30] : allowedModuleWidths;
}

function getNominalWidthFromSkuToken(token) {
  if (widthTokenPattern.test(token)) {
    return Number(token);
  }

  return singleTowerWidthTokenMap[token] || null;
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

  return `${height}|${closetDepth}|${modules}`;
}

function formatTowerTitle(towerSpecs) {
  const systemType = towerSpecs.length === 1 ? 'Single Tower' : towerSpecs.length === 2 ? 'Double Tower' : `${towerSpecs.length}-Tower`;

  return `${towerSpecs
    .map((tower) => `${towerNames[tower.code] || tower.code}${tower.width === 24 ? '' : ` (${tower.width}")`}`)
    .join(' + ')} ${systemType}`;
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
    if (width === 21 && !getWalkInWidthOptions(normalizeTowerCode(token)).includes(width)) return null;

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

function kitRecordToProduct(record) {
  const fields = record.fields;
  const sku = fields.shopify_sku || fields['Kit Name'];
  const towerSpecs = parseTowerSku(sku);

  if (!towerSpecs) {
    return null;
  }

  const height = Number(fields.Height) || (normalizeHandle(sku).includes('-72-') ? 72 : normalizeHandle(sku).includes('-96-') ? 96 : 84);
  const assembledWidth = Number(fields.Width) || getRunLength(towerSpecs);
  const shopifyHandle = getShopifyHandle(fields, sku);
  const shopifyActive = fields.shopify_active === true;

  return {
    handle: sku,
    title: formatTowerTitle(towerSpecs),
    kitId: fields.KitID || record.id,
    height,
    assembledWidth,
    requiredWidth: Number(fields['Width Requirement']) || assembledWidth + 2,
    price: normalizePrice(fields.retail_price),
    productUrl: shopifyActive && !towerSpecs.some((tower) => tower.code === 'FR') ? getProductUrl(shopifyHandle) : '',
    matchSignature: buildMatchSignature(height, towerSpecs),
    status: String(fields.Status || 'active').toLowerCase(),
    towerSpecs,
  };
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

function getWallTowerSpecs(room, wall, modules) {
  const height = getWallHeight(room, wall);

  return modules.map((module) => ({
    code: getWalkInProductCode(module, towerHeight(module,height)),
    width: numberValue(module.width),
    label: module.label,
  }));
}

function calculateWallEstimate(modules, height, productCatalog) {
  const coverage = getLiveWallProductCoverage(modules, height, productCatalog);

  if (coverage.missing.length > 0) {
    return 0;
  }

  const baseTotal = coverage.total;
  const sharedPanelCredit = Math.max(0, modules.length - 1) * 32;

  return Number(Math.max(0, baseTotal - sharedPanelCredit).toFixed(2));
}

function getLiveWallProductCoverage(modules, height, productCatalog) {
  const singleProductsBySignature = new Map(
    productCatalog
      .filter((product) => product.towerSpecs.length === 1 && product.price > 0)
      .map((product) => [product.matchSignature, product]),
  );

  return modules.reduce((coverage, module) => {
    const moduleHeight = towerHeight(module,height);
    const code = getWalkInProductCode(module, moduleHeight);
    const width = numberValue(module.width);
    const singleSignature = buildMatchSignature(moduleHeight, [{ code, width }]);
    const singleProduct = singleProductsBySignature.get(singleSignature);

    if (singleProduct) {
      coverage.total += singleProduct.price;
    } else {
      coverage.missing.push(`${towerNames[code] || code} ${width}" at ${moduleHeight}"`);
    }

    return coverage;
  }, { total: 0, missing: [] });
}

function getCatalogWidthOptionsForCode(targetCode, widthOptions, height, productCatalog) {
  const liveWidths = new Set();

  productCatalog.forEach((product) => {
    if (numberValue(product.height) !== numberValue(height) || product.towerSpecs.length !== 1) {
      return;
    }

    const tower = product.towerSpecs[0];
    if (normalizeTowerCode(tower.code) === targetCode) {
      liveWidths.add(numberValue(tower.width));
    }
  });

  return widthOptions.filter((width) => liveWidths.has(numberValue(width)));
}

function getWalkInSupportedWidthOptions(modules, moduleIndex, widthOptions, height, productBySignature, productCatalog, isCatalogReady) {
  return widthOptions;
}

function getWallHeight(room, wall) {
  const height = numberValue(room[wallHeightKeys[wall]]);
  return closetHeights.includes(height) ? height : 96;
}

function createModule(code) {
  const config = code === 'PN' ? pantryConfig : moduleConfigs.find((item) => item.code === code) || moduleConfigs[0];

  return {
    id: uid(),
    code: config.code,
    label: config.label,
    width: getWalkInWidthOptions(config.code).includes(config.defaultWidth) ? config.defaultWidth : 24,
  };
}

function getRunLength(modules) {
  if (!modules.length) {
    return 0;
  }

  return modules.reduce((total, module) => total + numberValue(module.width), 0) + (modules.length + 1) * panelThickness;
}

function getUsableLengths(room, corners) {
  const backWidth = numberValue(room.backWidth);
  const leftDepth = numberValue(room.leftDepth);
  const rightDepth = numberValue(room.rightDepth);

  return {
    back: Math.max(0, backWidth - (corners.backLeft === 'left' ? cornerStopDistance : 0) - (corners.backRight === 'right' ? cornerStopDistance : 0)),
    left: Math.max(0, leftDepth - (corners.backLeft === 'back' ? cornerStopDistance : 0) - (corners.entranceLeft === 'leftReturn' ? cornerStopDistance : 0)),
    right: Math.max(0, rightDepth - (corners.backRight === 'back' ? cornerStopDistance : 0) - (corners.entranceRight === 'rightReturn' ? cornerStopDistance : 0)),
    leftReturn: Math.max(0, numberValue(room.openingLeft) - (corners.entranceLeft === 'left' ? cornerStopDistance : 0)),
    rightReturn: Math.max(0, numberValue(room.openingRight) - (corners.entranceRight === 'right' ? cornerStopDistance : 0)),
  };
}

function getRunStarts(room, corners, runs) {
  const usable = getUsableLengths(room, corners);
  const reserved = {
    back: corners.backLeft === 'left',
    left: corners.backLeft === 'back',
    right: corners.backRight === 'back',
    leftReturn: corners.entranceLeft === 'left',
    rightReturn: corners.entranceRight === 'right',
  };
  return Object.fromEntries(planWalls.map((wall) => [
    wall, getAlignedStart(room, wall, reserved[wall] ? cornerStopDistance : 0, usable[wall], getRunLength(runs[wall] || [])),
  ]));
}

function isDrawerTower(module) {
  return Boolean(module.additions?.drawers?.length) || ['S3D', 'H3D', 'S2D'].includes(module.code) || (module.code === 'PN' && Boolean(module.pantry?.drawers?.length));
}

function rangesOverlap(start, end, zoneStart, zoneEnd) {
  return start < zoneEnd - 0.01 && end > zoneStart + 0.01;
}

function getWalkInDrawerWarnings(room, corners, runs) {
  const backWidth = numberValue(room.backWidth);
  const leftDepth = numberValue(room.leftDepth);
  const rightDepth = numberValue(room.rightDepth);
  const warnings = [];
  const wallZones = {
    back: [
      ...(corners.backLeft === 'left' ? [[closetDepth, closetDepth + cornerReachGap, 'back-left corner reach zone']] : []),
      ...(corners.backRight === 'right' ? [[backWidth - closetDepth - cornerReachGap, backWidth - closetDepth, 'back-right corner reach zone']] : []),
    ],
    left: corners.backLeft === 'back' ? [[closetDepth, closetDepth + cornerReachGap, 'back-left corner reach zone']] : [],
    right: corners.backRight === 'back' ? [[closetDepth, closetDepth + cornerReachGap, 'back-right corner reach zone']] : [],
  };

  const starts = getRunStarts(room, corners, runs);
  Object.keys(wallZones).forEach((wall) => {
    const startOffset = starts[wall];
    getModuleSegments(runs[wall] || [], startOffset).forEach(({ module, start, length }) => {
      if (!isDrawerTower(module)) {
        return;
      }

      const end = start + length;
      wallZones[wall].forEach(([zoneStart, zoneEnd, zoneLabel]) => {
        if (rangesOverlap(start, end, zoneStart, zoneEnd)) {
          warnings.push(`${wallLabels[wall]} ${module.label} drawers overlap the ${zoneLabel}; drawers may be hard to reach there.`);
        }
      });
    });
  });

  return warnings;
}

function evaluatePlan(room, corners, runs) {
  const backWidth = numberValue(room.backWidth);
  const leftDepth = numberValue(room.leftDepth);
  const rightDepth = numberValue(room.rightDepth);
  const openingWidth = numberValue(room.openingWidth);
  const openingLeft = numberValue(room.openingLeft);
  const openingRight = numberValue(room.openingRight);
  const ceilingHeight = numberValue(room.ceilingHeight);
  const selectedHeights = planWalls.flatMap(wall => [getWallHeight(room,wall), ...(runs[wall] || []).map(m=>towerHeight(m,getWallHeight(room,wall)))]);
  const usable = getUsableLengths(room, corners);
  const runLengths = {
    back: getRunLength(runs.back),
    left: getRunLength(runs.left),
    right: getRunLength(runs.right),
    leftReturn: getRunLength(runs.leftReturn || []),
    rightReturn: getRunLength(runs.rightReturn || []),
  };
  const warnings = [];
  const blocking = [];

  if (backWidth <= 0 || leftDepth <= 0 || rightDepth <= 0 || openingWidth <= 0) {
    blocking.push('Enter positive room and opening dimensions.');
  }

  const frontTotal = openingLeft + openingWidth + openingRight;
  if (backWidth > 0 && Math.abs(frontTotal - backWidth) > 1) {
    blocking.push(`Opening wall math should equal the back wall: ${formatInches(frontTotal)} entered vs ${formatInches(backWidth)} back wall.`);
  }

  if (openingWidth < 24) {
    blocking.push('Opening should be at least 24" clear.');
  }

  if (selectedHeights.some((height) => !closetHeights.includes(height))) {
    blocking.push('Closet height must be 72", 84" or 96" on every wall.');
  }

  if (ceilingHeight <= 0 || selectedHeights.some((height) => ceilingHeight <= height)) {
    blocking.push(`Room ceiling height ${formatInches(ceilingHeight)} must be higher than every selected closet height.`);
  }

  if (openingLeft > 0 && openingLeft < closetDepth && (runs.leftReturn || []).length > 0) {
    blocking.push(`Left return wall is only ${formatInches(openingLeft)}; keep at least ${formatInches(closetDepth)} for a return-wall closet.`);
  }

  if (openingRight > 0 && openingRight < closetDepth && (runs.rightReturn || []).length > 0) {
    blocking.push(`Right return wall is only ${formatInches(openingRight)}; keep at least ${formatInches(closetDepth)} for a return-wall closet.`);
  }

  Object.entries(runLengths).forEach(([wall, length]) => {
    if (length > usable[wall] + 0.01) {
      blocking.push(`${wallLabels[wall]} run is ${formatInches(length)} but usable length is ${formatInches(usable[wall])}.`);
    }
  });

  Object.values(runs)
    .flat()
    .forEach((module) => {
      const width = numberValue(module.width);
      const widthOptions = getWalkInWidthOptions(module.code);
      if (!widthOptions.includes(width)) {
        blocking.push(`${module.label} width must be ${widthOptions.map((option) => `${option}"`).join(' or ')}.`);
      }
    });

  getWalkInDrawerWarnings(room, corners, runs).forEach((warning) => warnings.push(warning));

  if (Object.values(runLengths).every((length) => length === 0)) {
    blocking.push('Add at least one tower to the design.');
  }

  warnings.push('Each inside corner keeps a 14" x 12" reach zone measured from the front line of the winning closet run; use it as blank space or a top shelf/bridge only.');

  return {
    blocking,
    warnings,
    runLengths,
    usable,
    complete: blocking.length === 0,
  };
}

function evaluateRoomStep(room) {
  const backWidth = numberValue(room.backWidth);
  const leftDepth = numberValue(room.leftDepth);
  const rightDepth = numberValue(room.rightDepth);
  const openingWidth = numberValue(room.openingWidth);
  const openingLeft = numberValue(room.openingLeft);
  const openingRight = numberValue(room.openingRight);
  const ceilingHeight = numberValue(room.ceilingHeight);
  const blocking = [];

  if (backWidth <= 0 || leftDepth <= 0 || rightDepth <= 0 || openingWidth <= 0) {
    blocking.push('Enter positive room and opening dimensions.');
  }

  const frontTotal = openingLeft + openingWidth + openingRight;
  if (backWidth > 0 && Math.abs(frontTotal - backWidth) > 1) {
    blocking.push(`Opening wall math should equal the back wall: ${formatInches(frontTotal)} entered vs ${formatInches(backWidth)} back wall.`);
  }

  if (openingWidth < 24) {
    blocking.push('Opening should be at least 24" clear.');
  }

  if (['back', 'left', 'right'].some((wall) => !closetHeights.includes(getWallHeight(room, wall)))) {
    blocking.push('Closet height must be 72", 84" or 96" on every wall.');
  }

  if (ceilingHeight <= 0 || ['back', 'left', 'right'].some((wall) => ceilingHeight <= getWallHeight(room, wall))) {
    blocking.push(`Room ceiling height ${formatInches(ceilingHeight)} must be higher than every selected closet height.`);
  }

  return {
    blocking,
    complete: blocking.length === 0,
  };
}

function RoomSetup({ room, setRoom, corners, setCorners, enabledWalls, onToggleWall }) {
  const getOpeningRemaining = (nextRoom) =>
    Math.max(0, (Number(nextRoom.backWidth) || 0) - (Number(nextRoom.openingWidth) || 0));

  const updateRoom = (key, value) => {
    setRoom((current) => {
      const nextRoom = { ...current, [key]: value };

      if (key === 'backWidth' || key === 'openingWidth') {
        const balancedReturn = Number((getOpeningRemaining(nextRoom) / 2).toFixed(2));
        return {
          ...nextRoom,
          openingLeft: balancedReturn,
          openingRight: balancedReturn,
        };
      }

      if (key === 'openingLeft') {
        const remainingWidth = getOpeningRemaining(nextRoom);
        const nextLeft = Number(Math.min(Math.max(0, Number(value) || 0), remainingWidth).toFixed(2));
        return {
          ...nextRoom,
          openingLeft: nextLeft,
          openingRight: Number(Math.max(0, remainingWidth - nextLeft).toFixed(2)),
        };
      }

      if (key === 'openingRight') {
        const remainingWidth = getOpeningRemaining(nextRoom);
        const nextRight = Number(Math.min(Math.max(0, Number(value) || 0), remainingWidth).toFixed(2));
        return {
          ...nextRoom,
          openingLeft: Number(Math.max(0, remainingWidth - nextRight).toFixed(2)),
          openingRight: nextRight,
        };
      }

      return nextRoom;
    });
  };
  const updateCorner = (key, value) => setCorners((current) => ({ ...current, [key]: value }));
  const updateHeight = (wall, height) => updateRoom(wallHeightKeys[wall], height);

  return (
    <section className="rounded border border-stone-200 bg-white p-3">
      <h2 className="text-base font-bold text-stone-950">Room Dimensions</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {[
          ['backWidth', 'Room back wall width'],
          ['leftDepth', 'Room left wall width'],
          ['rightDepth', 'Room right wall width'],
          ['ceilingHeight', 'Room ceiling height'],
          ['openingWidth', 'Entrance opening'],
          ['openingLeft', 'Left return wall'],
          ['openingRight', 'Right return wall'],
        ].map(([key, label]) => {
          const maximum = key === 'ceilingHeight'
            ? 144
            : ['openingWidth', 'openingLeft', 'openingRight'].includes(key)
              ? numberValue(room.backWidth)
              : 240;
          return (
          <label key={key} className="block">
            <span className="mb-1 block text-xs font-bold text-stone-500">{label}</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min="0"
                max={maximum}
                step="0.25"
                value={room[key]}
                onChange={(event) => updateRoom(key, event.target.value)}
                className="min-w-0 flex-1 rounded border border-stone-300 px-2 py-1.5 text-sm font-bold text-stone-950"
              />
              <span className="text-xs font-bold text-stone-500">in</span>
            </div>
          </label>
          );
        })}
      </div>

      <div className="mt-4 grid gap-2">
        <div>
          <h3 className="text-xs font-bold uppercase text-stone-500">Back Corner Choice</h3>
          <p className="mt-1 text-sm font-semibold text-stone-600">Choose whether the back run or side run wins each back corner.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <CornerToggle label="Back-left corner" value={corners.backLeft} sideLabel="Left wall continues" onChange={(value) => updateCorner('backLeft', value)} sideValue="left" />
          <CornerToggle label="Back-right corner" value={corners.backRight} sideLabel="Right wall continues" onChange={(value) => updateCorner('backRight', value)} sideValue="right" />
        </div>
      </div>

      <div className="mt-4 grid gap-2">
        <h3 className="text-xs font-bold uppercase text-stone-500">Closet System Height</h3>
        <p className="text-xs font-semibold text-stone-600">Choose 72″ for pantry shelving. Return walls use the height of the adjoining side wall.</p>
        {numberValue(room.ceilingHeight) <= Math.max(...['back', 'left', 'right'].map((wall) => getWallHeight(room, wall))) && (
          <div className="rounded bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
            Room ceiling must be higher than every selected closet system height.
          </div>
        )}
        <div className="grid gap-2 sm:grid-cols-3">
          {['back', 'left', 'right'].map((wall) => (
            <div key={wall} className="rounded border border-stone-200 p-2">
              <div className="mb-2 text-xs font-bold text-stone-600">{wallLabels[wall]}</div>
              <div role="group" aria-label={wallLabels[wall] + " height"} className="grid grid-cols-3 rounded border border-stone-300 bg-white p-0.5 text-xs font-bold">
                {closetHeights.map((height) => (
                  <button
                    key={height}
                    type="button"
                    aria-pressed={getWallHeight(room, wall) === height}
                    onClick={() => updateHeight(wall, height)}
                    className={`rounded px-2 py-1.5 ${getWallHeight(room, wall) === height ? 'bg-brand-orange text-white' : 'text-stone-600 hover:bg-stone-100'}`}
                  >
                    {height}"
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-4 grid gap-2">
        <div>
          <h3 className="text-xs font-bold uppercase text-stone-500">Return Wall Closets</h3>
          <p className="mt-1 text-sm font-semibold text-stone-600">
            Add either return-wall closet, then choose which run wins that inside corner. The losing run keeps 26" clear: 14" cabinet depth plus a 12" reach zone.
          </p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onToggleWall('leftReturn')}
            aria-pressed={enabledWalls.leftReturn}
            className={`rounded border px-3 py-2 text-sm font-bold ${enabledWalls.leftReturn ? 'border-brand-orange bg-orange-50 text-brand-orange' : 'border-stone-300 bg-white text-stone-700'}`}
          >
            {enabledWalls.leftReturn ? 'Remove left return wall closet' : 'Add left return wall closet'}
          </button>
          <button
            type="button"
            onClick={() => onToggleWall('rightReturn')}
            aria-pressed={enabledWalls.rightReturn}
            className={`rounded border px-3 py-2 text-sm font-bold ${enabledWalls.rightReturn ? 'border-brand-orange bg-orange-50 text-brand-orange' : 'border-stone-300 bg-white text-stone-700'}`}
          >
            {enabledWalls.rightReturn ? 'Remove right return wall closet' : 'Add right return wall closet'}
          </button>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {enabledWalls.leftReturn && <ReturnCornerToggle side="left" value={corners.entranceLeft} onChange={(value) => updateCorner('entranceLeft', value)} />}
          {enabledWalls.rightReturn && <ReturnCornerToggle side="right" value={corners.entranceRight} onChange={(value) => updateCorner('entranceRight', value)} />}
        </div>
      </div>
    </section>
  );
}

function CornerToggle({ label, value, onChange, sideLabel, sideValue }) {
  const backSelected = value === 'back';
  const selectedText = backSelected ? 'Back wall continues; side wall stops short.' : `${sideLabel}; back wall stops short.`;

  return (
    <div className="rounded border border-stone-200 bg-stone-50 p-2">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="text-xs font-bold text-stone-700">{label}</div>
        <span className="rounded bg-white px-2 py-1 text-[11px] font-bold text-stone-500">14" x 12" reach zone</span>
      </div>
      <div className="grid grid-cols-2 rounded border border-stone-300 bg-white p-0.5 text-xs font-bold">
        {[
          ['back', 'Back wall continues'],
          [sideValue, sideLabel],
        ].map(([option, optionLabel]) => (
          <button
            key={option}
            type="button"
            onClick={() => onChange(option)}
            className={`rounded px-2 py-1.5 ${value === option ? 'bg-brand-orange text-white' : 'text-stone-600 hover:bg-stone-100'}`}
          >
            {optionLabel}
          </button>
        ))}
      </div>
      <div className="mt-2 rounded bg-white px-2 py-1.5 text-xs font-semibold text-stone-600">
        {selectedText}
      </div>
    </div>
  );
}

function ReturnCornerToggle({ side, value, onChange }) {
  const sideWallValue = side;
  const returnValue = `${side}Return`;
  const sideName = side === 'left' ? 'Left' : 'Right';
  const sideSelected = value !== returnValue;

  return (
    <div className="rounded border border-stone-200 bg-stone-50 p-2">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="text-xs font-bold text-stone-700">{sideName} entrance corner</div>
        <span className="rounded bg-white px-2 py-1 text-[11px] font-bold text-stone-500">Additional 14" x 12" reach zone</span>
      </div>
      <div className="grid grid-cols-2 rounded border border-stone-300 bg-white p-0.5 text-xs font-bold">
        <button type="button" onClick={() => onChange(sideWallValue)} className={`rounded px-2 py-1.5 ${sideSelected ? 'bg-brand-orange text-white' : 'text-stone-600 hover:bg-stone-100'}`}>{sideName} side wins</button>
        <button type="button" onClick={() => onChange(returnValue)} className={`rounded px-2 py-1.5 ${!sideSelected ? 'bg-brand-orange text-white' : 'text-stone-600 hover:bg-stone-100'}`}>{sideName} return wins</button>
      </div>
      <div className="mt-2 rounded bg-white px-2 py-1.5 text-xs font-semibold text-stone-600">{sideSelected ? `${sideName} side continues; return stops short.` : `${sideName} return continues; side stops short.`}</div>
    </div>
  );
}

function WalkInRoomDiagram({ room, corners, enabledWalls, roomEvaluation }) {
  const backWidth = Math.max(1, numberValue(room.backWidth));
  const leftDepth = Math.max(1, numberValue(room.leftDepth));
  const rightDepth = Math.max(1, numberValue(room.rightDepth));
  const maxDepth = Math.max(leftDepth, rightDepth);
  const openingWidth = Math.max(0, numberValue(room.openingWidth));
  const openingLeft = Math.max(0, numberValue(room.openingLeft));
  const openingRight = Math.max(0, numberValue(room.openingRight));
  const openingStart = Math.min(backWidth, openingLeft);
  const openingEnd = Math.min(backWidth, openingLeft + openingWidth);
  const padding = 58;
  const viewWidth = 640;
  const viewHeight = 300;
  const wallPx = 7;
  const scale = Math.min((viewWidth - padding * 2) / backWidth, (viewHeight - padding * 2) / maxDepth);
  const toX = (value) => padding + value * scale;
  const toY = (value) => padding + value * scale;
  const roomOutline = [
    [0, 0], [backWidth, 0], [backWidth, rightDepth], [openingEnd, rightDepth],
    ...(rightDepth < maxDepth ? [[openingEnd, maxDepth]] : []),
    [openingStart, maxDepth],
    ...(leftDepth < maxDepth ? [[openingStart, leftDepth]] : []),
    [0, leftDepth],
  ].map(([x, y]) => `${toX(x)},${toY(y)}`).join(' ');
  const backLeftReach = corners.backLeft === 'back'
    ? { x: 0, y: closetDepth, width: closetDepth, depth: cornerReachGap }
    : { x: closetDepth, y: 0, width: cornerReachGap, depth: closetDepth };
  const backRightReach = corners.backRight === 'back'
    ? { x: backWidth - closetDepth, y: closetDepth, width: closetDepth, depth: cornerReachGap }
    : { x: backWidth - closetDepth - cornerReachGap, y: 0, width: cornerReachGap, depth: closetDepth };
  const entranceReachZones = [
    ...(enabledWalls?.leftReturn
      ? [corners.entranceLeft === 'left'
          ? { x: closetDepth, y: leftDepth - closetDepth, width: cornerReachGap, depth: closetDepth }
          : { x: 0, y: leftDepth - closetDepth - cornerReachGap, width: closetDepth, depth: cornerReachGap }]
      : []),
    ...(enabledWalls?.rightReturn
      ? [corners.entranceRight === 'right'
          ? { x: backWidth - closetDepth - cornerReachGap, y: rightDepth - closetDepth, width: cornerReachGap, depth: closetDepth }
          : { x: backWidth - closetDepth, y: rightDepth - closetDepth - cornerReachGap, width: closetDepth, depth: cornerReachGap }]
      : []),
  ];

  const renderReachZone = (zone, id) => (
    <g key={id}>
      <rect
        x={toX(zone.x)}
        y={toY(zone.y)}
        width={Math.max(0, zone.width * scale)}
        height={Math.max(0, zone.depth * scale)}
        className="fill-stone-300/55 stroke-stone-500"
        strokeDasharray="4 3"
      />
    </g>
  );

  return (
    <section className="rounded border border-stone-200 bg-white p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-stone-950">Walk-in Plan</h2>
          <p className="text-xs font-semibold text-stone-500">Left, back, right walls, entrance opening, and corner reach zones.</p>
        </div>
        <span className={`rounded px-2 py-1 text-xs font-bold ${roomEvaluation.complete ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
          {roomEvaluation.complete ? 'Room ready' : 'Needs dimensions'}
        </span>
      </div>
      <svg viewBox={`0 0 ${viewWidth} ${viewHeight}`} className="h-[250px] w-full rounded bg-stone-50">
        <polygon points={roomOutline} className="fill-white stroke-stone-200" strokeWidth="1.5" />
        <rect x={toX(0)} y={toY(0) - wallPx / 2} width={backWidth * scale} height={wallPx} rx="1" className="fill-stone-600" />
        <rect x={toX(0) - wallPx / 2} y={toY(0)} width={wallPx} height={leftDepth * scale} rx="1" className="fill-stone-500" />
        <rect x={toX(backWidth) - wallPx / 2} y={toY(0)} width={wallPx} height={rightDepth * scale} rx="1" className="fill-stone-500" />
        {openingStart > 0 && <line x1={toX(0)} y1={toY(leftDepth)} x2={toX(openingStart)} y2={toY(leftDepth)} className="stroke-stone-500" strokeWidth={wallPx} strokeLinecap="round" />}
        {leftDepth < maxDepth && <line x1={toX(openingStart)} y1={toY(leftDepth)} x2={toX(openingStart)} y2={toY(maxDepth)} className="stroke-stone-500" strokeWidth={wallPx} strokeLinecap="round" />}
        <line x1={toX(openingStart)} y1={toY(maxDepth)} x2={toX(openingEnd)} y2={toY(maxDepth)} className="stroke-stone-400" strokeWidth="2" strokeDasharray="5 4" />
        {rightDepth < maxDepth && <line x1={toX(openingEnd)} y1={toY(maxDepth)} x2={toX(openingEnd)} y2={toY(rightDepth)} className="stroke-stone-500" strokeWidth={wallPx} strokeLinecap="round" />}
        {backWidth - openingEnd > 0 && <line x1={toX(openingEnd)} y1={toY(rightDepth)} x2={toX(backWidth)} y2={toY(rightDepth)} className="stroke-stone-500" strokeWidth={wallPx} strokeLinecap="round" />}
        {[backLeftReach, backRightReach, ...entranceReachZones].map(renderReachZone)}
        <text x={toX(backWidth / 2)} y={toY(0) - 14} textAnchor="middle" className="fill-stone-700 text-[16px] font-bold">
          Back wall {formatInches(backWidth)}
        </text>
        <text x={toX(0) - 24} y={toY(leftDepth / 2)} textAnchor="middle" className="fill-stone-700 text-[16px] font-bold" transform={`rotate(-90 ${toX(0) - 24} ${toY(leftDepth / 2)})`}>
          Left {formatInches(leftDepth)}
        </text>
        <text x={toX(backWidth) + 24} y={toY(rightDepth / 2)} textAnchor="middle" className="fill-stone-700 text-[16px] font-bold" transform={`rotate(90 ${toX(backWidth) + 24} ${toY(rightDepth / 2)})`}>
          Right {formatInches(rightDepth)}
        </text>
        <text x={toX(openingLeft + openingWidth / 2)} y={toY(maxDepth) + 20} textAnchor="middle" className="fill-emerald-700 text-[13px] font-bold">
          Opening {formatInches(openingWidth)}
        </text>
        {openingLeft > 0 && (
          <text x={toX(openingLeft / 2)} y={toY(leftDepth) + 20} textAnchor="middle" className="fill-stone-500 text-[13px] font-bold">
            L {formatInches(openingLeft)}
          </text>
        )}
        {openingRight > 0 && (
          <text x={toX(openingEnd + openingRight / 2)} y={toY(rightDepth) + 20} textAnchor="middle" className="fill-stone-500 text-[13px] font-bold">
            R {formatInches(openingRight)}
          </text>
        )}
        <text x={toX(backWidth / 2)} y={toY(Math.min(maxDepth - 8, closetDepth + cornerReachGap + 8))} textAnchor="middle" className="fill-stone-600 text-[12px] font-bold">
          shaded areas are 14" x 12" corner reach zones
        </text>
      </svg>
      <div className="mt-2 grid gap-2 text-xs sm:grid-cols-4">
        <div className="rounded bg-stone-50 px-2 py-1.5">
          <div className="font-semibold text-stone-500">Back wall</div>
          <div className="text-sm font-bold text-stone-950">{formatInches(backWidth)}</div>
        </div>
        <div className="rounded bg-stone-50 px-2 py-1.5">
          <div className="font-semibold text-stone-500">Left / Right</div>
          <div className="text-sm font-bold text-stone-950">{formatInches(leftDepth)} / {formatInches(rightDepth)}</div>
        </div>
        <div className="rounded bg-stone-50 px-2 py-1.5">
          <div className="font-semibold text-stone-500">Ceiling</div>
          <div className={`text-sm font-bold ${roomEvaluation.complete ? 'text-emerald-700' : 'text-red-700'}`}>{formatInches(room.ceilingHeight)}</div>
        </div>
        <div className="rounded bg-stone-50 px-2 py-1.5">
          <div className="font-semibold text-stone-500">Opening</div>
          <div className="text-sm font-bold text-stone-950">{formatInches(openingWidth)}</div>
        </div>
        <div className="rounded bg-stone-50 px-2 py-1.5">
          <div className="font-semibold text-stone-500">Open math</div>
          <div className={`text-sm font-bold ${roomEvaluation.complete ? 'text-emerald-700' : 'text-red-700'}`}>{formatInches(openingLeft + openingWidth + openingRight)}</div>
        </div>
      </div>
    </section>
  );
}

function RoomCaptureStep({ room, setRoom, corners, setCorners, enabledWalls, onToggleWall, roomEvaluation, onContinue }) {
  return (
    <main className="app-shell bg-brand-ui text-brand-black">
      <header className="app-header flex flex-col items-stretch justify-center gap-2 border-b border-stone-200 bg-white px-4 py-2 sm:flex-row sm:items-center sm:justify-between sm:py-0">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-stone-950">{['left', 'back', 'right'].every(wall => getWallHeight(room, wall) === 72) ? 'Walk-in Pantry / Short Closet' : 'Walk-in Shape Planner'}</h1>
          <p className="text-xs font-semibold text-stone-500">Step 1: room dimensions</p>
        </div>
        <div className="flex flex-wrap justify-start gap-2 sm:justify-end">
          <MeasurementGuide compact />
          <ConsultationCta compact />
        </div>
      </header>
      <section className="app-workspace w-full">
        <div className="mx-auto grid max-w-5xl gap-4 p-4">
          <div className="grid gap-4">
            <RoomSetup room={room} setRoom={setRoom} corners={corners} setCorners={setCorners} enabledWalls={enabledWalls} onToggleWall={onToggleWall} />
            <WalkInRoomDiagram room={room} corners={corners} enabledWalls={enabledWalls} roomEvaluation={roomEvaluation} />
          </div>
          <aside className="rounded border border-stone-200 bg-white p-3">
            <h2 className="text-base font-bold text-stone-950">Step 2</h2>
            <p className="mt-2 text-sm font-semibold text-stone-600">After the room is captured, the planner opens a wider layout for configurations, wall runs, and 3D review.</p>
            <div className="mt-4 grid gap-2 text-sm font-semibold">
              {roomEvaluation.blocking.length === 0 ? (
                <div className="rounded bg-emerald-50 px-3 py-2 text-emerald-700">Room dimensions are ready.</div>
              ) : (
                roomEvaluation.blocking.map((warning) => (
                  <div key={warning} className="rounded bg-red-50 px-3 py-2 text-red-700">
                    {warning}
                  </div>
                ))
              )}
            </div>
            <button
              type="button"
              disabled={!roomEvaluation.complete}
              onClick={onContinue}
              className="mt-4 w-full rounded bg-stone-950 px-4 py-2 text-sm font-bold text-white disabled:bg-stone-300"
            >
              Continue to configurations
            </button>
          </aside>
        </div>
      </section>
    </main>
  );
}

function RoomSummaryBar({ room, corners, onEdit, compact = false }) {
  const values = [
    ['Back', formatInches(room.backWidth), formatInches(getWallHeight(room, 'back'))],
    ['Left', formatInches(room.leftDepth), formatInches(getWallHeight(room, 'left'))],
    ['Right', formatInches(room.rightDepth), formatInches(getWallHeight(room, 'right'))],
    ['Opening', formatInches(room.openingWidth), `${formatInches(room.openingLeft)} / ${formatInches(room.openingRight)}`],
  ];

  return (
    <section className="rounded border border-stone-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-stone-950">{compact ? 'Room' : 'Captured Room'}</h2>
          <p className="text-xs font-semibold text-stone-500">
            Back-left: {corners.backLeft === 'back' ? 'back wall wins' : 'left wall wins'} / Back-right: {corners.backRight === 'back' ? 'back wall wins' : 'right wall wins'}
          </p>
        </div>
        <button type="button" onClick={onEdit} className="rounded border border-stone-300 px-3 py-2 text-sm font-bold text-stone-700 hover:bg-stone-50">
          Edit room
        </button>
      </div>
      <dl className={`mt-3 grid gap-2 ${compact ? '' : 'sm:grid-cols-2 xl:grid-cols-4'}`}>
        {values.map(([label, primary, secondary]) => (
          <div key={label} className={`rounded border border-stone-200 bg-stone-50 ${compact ? 'px-2 py-1.5' : 'px-3 py-2'}`}>
            <dt className="text-xs font-bold uppercase text-stone-500">{label}</dt>
            <dd className={`${compact ? 'mt-0.5' : 'mt-1'} flex items-center justify-between gap-2 text-sm font-bold text-stone-950`}>
              <span>{primary}</span>
              <span className="text-xs text-stone-500">{label === 'Opening' ? 'L/R' : 'Height'} {secondary}</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function MeasurementGuide({ compact = false }) {
  const guideContentRef = React.useRef(null);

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
    <details className={compact ? 'group relative' : 'mt-5 rounded border border-stone-200 bg-stone-50 p-4'}>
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

function ClosetTypeStart({ onWalkIn }) {
  return (
    <main className="grid min-h-screen place-items-center bg-brand-ui p-6 text-brand-black">
      <section className="w-full max-w-4xl rounded border border-stone-200 bg-white p-6 shadow-sm">
        <p className="text-xs font-bold uppercase text-brand-orange">Closets Warehouse</p>
        <h1 className="mt-1 text-3xl font-bold text-stone-950">Walk-in Shape Planner</h1>
        <div className="mt-4 flex flex-wrap justify-start gap-2">
          <MeasurementGuide compact />
          <ConsultationCta />
        </div>
        <div className="mt-6">
          <button type="button" onClick={onWalkIn} className="rounded border border-brand-orange bg-orange-50 p-4 text-left transition hover:bg-orange-100">
            <div className="text-lg font-bold text-stone-950">Start walk-in design</div>
            <div className="mt-2 text-sm font-semibold text-stone-600">Plan left, back, and right wall runs with corner and entrance rules.</div>
          </button>
        </div>
      </section>
    </main>
  );
}

function TowerConfigIcon({ code, compact = false }) {
  const shelves = {
    FR: [50, 92],
    LH: [64],
    DH: [38, 72],
    HS: [42, 58, 74],
    S3D: [24, 38, 52],
    H3D: [28],
    S2D: [24, 38, 52],
    PN: [36, 64, 94],
    SHELF: [22, 34, 46, 58, 70, 82],
  }[code] || [34, 58, 82];
  const drawers = {
    S3D: [64, 76, 88],
    H3D: [58, 72, 86],
    S2D: [70, 84],
  }[code] || [];
  const rods = {
    LH: [26],
    DH: [26, 60],
    HS: [28],
    H3D: [30],
  }[code] || [];

  return (
    <svg viewBox="0 0 72 108" aria-hidden="true" className={`${compact ? 'h-10 w-8' : 'h-16 w-12'} text-stone-800`}>
      <rect x="10" y="8" width="52" height="92" rx="2" className="fill-white stroke-stone-700" strokeWidth="3" />
      <line x1="18" y1="8" x2="18" y2="100" className="stroke-stone-200" strokeWidth="2" />
      <line x1="54" y1="8" x2="54" y2="100" className="stroke-stone-200" strokeWidth="2" />
      {shelves.map((y) => (
        <line key={`shelf-${code}-${y}`} x1="13" y1={y} x2="59" y2={y} className="stroke-stone-500" strokeWidth="2" />
      ))}
      {rods.map((y) => (
        <g key={`rod-${code}-${y}`}>
          <line x1="22" y1={y} x2="50" y2={y} className="stroke-brand-orange" strokeWidth="4" strokeLinecap="round" />
          <path d={`M25 ${y + 4}c2 7 8 11 11 11s9-4 11-11`} fill="none" className="stroke-stone-500" strokeWidth="2" strokeLinecap="round" />
        </g>
      ))}
      {drawers.map((y) => (
        <g key={`drawer-${code}-${y}`}>
          <rect x="17" y={y - 7} width="38" height="12" rx="1.5" className="fill-orange-50 stroke-orange-700" strokeWidth="2" />
          <line x1="30" y1={y - 1} x2="42" y2={y - 1} className="stroke-orange-700" strokeWidth="2" strokeLinecap="round" />
        </g>
      ))}
    </svg>
  );
}

function InteractiveWall({room,corners,wall,height,facing,reversed,width,usable,runLength,selected,select}) {
  // Stored runs start at the back or outer corner. Mirror that origin for left-facing elevations.
  const alignment = getWallAlignment(room,wall);
  const slack = Math.max(0,usable-runLength);
  const offset = alignment==='right' ? slack : alignment==='center' ? slack/2 : 0;
  const storedStart = getRunStarts(room,corners,{[wall]:facing})[wall];
  const reserved = Math.max(0,width-usable);
  const storedInset = storedStart - (reversed ? slack-offset : offset);
  const before = Math.min(reserved,Math.max(0,reversed ? reserved-storedInset : storedInset));
  const after = reserved-before;
  const span = Math.max(1,width,reserved+runLength);
  const segments = getModuleSegments(facing);
  const scale = 5;
  const inch = n=>n*scale;
  const toX = n=>inch(before+offset+n);
  const toY = n=>inch(height-n);
  const track = useRef(null);
  useEffect(()=>{
    const el=track.current;
    const target=el?.querySelector('[aria-pressed="true"]');
    if(!target || !el.clientWidth) return;
    const box=target.getBoundingClientRect(), frame=el.getBoundingClientRect();
    if(box.left<frame.left || box.right>frame.right) el.scrollLeft+=box.left-frame.left+(box.width-frame.width)/2;
  },[selected?.id,selected?.width,storedStart,facing.length,wall]);
  return <div className="mx-auto max-w-2xl">
    <div className="mb-1 flex flex-wrap justify-between text-xs text-stone-600">
      <span>{formatInches(width)} wall · {formatInches(height)} high</span>
      {reserved>0 && <span>Gray areas reserve {formatInches(reserved)} for corners</span>}
    </div>
    {!selected ? <p className="rounded border border-dashed bg-stone-50 p-5 text-center text-sm text-stone-600">Choose a tower above to start this wall.</p> : <div ref={track} className="overflow-x-auto rounded bg-stone-100 p-1">
      <svg aria-label={wallLabels[wall]+' front view'} data-wall-elevation={wall}
        viewBox={[-2,-2,inch(span)+4,inch(height)+4].join(' ')}
        className="planner-front-elevation" style={{width:'100%',minWidth:span*2.6}}>
        <rect width={inch(span)} height={inch(height)} fill="#f9f8f6" />
        <rect width={inch(before)} height={inch(height)} fill="#d6d3d1"/>
        <rect x={inch(span-after)} width={inch(after)} height={inch(height)} fill="#d6d3d1"/>
        <WallElevation wall={wall} height={height} runLength={runLength} segments={segments}
          toX={toX} toY={toY} inch={inch} interactive/>
        {segments.map(({module,start,length,center},i)=>{
          const active=selected?.id===module.id;
          return <g key={module.id} role="button" tabIndex={0} aria-pressed={active}
            aria-label={'Tower '+(i+1)+', '+length+' inches'} className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-800"
            onClick={()=>select(module.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(module.id)}}}>
            <rect x={toX(start)} y={toY(module.height)} width={inch(length)} height={inch(module.height)} fill={active?'#ea580c':'transparent'} fillOpacity=".06"
              stroke={active?'#c2410c':'transparent'} strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
            <rect x={toX(center)-36} y={toY(module.height)+6} width="72" height="29" rx="5" fill={active?'#c2410c':'#44403c'}/>
            <text x={toX(center)} y={toY(module.height)+26} textAnchor="middle" fontSize="17" fontWeight="bold" fill="white">{i+1} · {length}″</text>
          </g>;
        })}
      </svg>
    </div>}
  </div>;
}

function WallRunEditor({ onHeight, corners, room, onType, ceiling,opening,selectedBay,selectBay,onPantry, wall, alignment, onAlign, wallHeight, usableLength, rawLength, modules, onAdd, onDropModule, onRemove, onMove, onWidthChange, productBySignature, productCatalog, isCatalogReady }) {
  const runLength = getRunLength(modules);
  const availableLength = Math.max(0, numberValue(usableLength));
  const reversed = wall === 'left' || wall === 'leftReturn';
  const facing = reversed ? [...modules].reverse() : modules;
  const index = Math.max(0, facing.findIndex(m=>m.id===selectedBay));
  const selected = facing[index];
  const storedIndex = reversed ? modules.length-1-index : index;
  const move = delta => onMove(wall,storedIndex,reversed ? -delta : delta);
  const button = 'min-h-11 min-w-11 rounded border border-stone-300 px-2 font-bold disabled:opacity-35';
  const choice = button+' aria-pressed:border-orange-700 aria-pressed:bg-orange-700 aria-pressed:text-white';
  const usageText = `${formatInches(runLength)} of ${formatInches(availableLength)} closet space`;
  const exceedsLength = runLength > availableLength + 0.01;
  const addConfiguration = (code) => onAdd(code, wall);

  return (
    <section
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const code = event.dataTransfer.getData('text/plain');
        if (code) {
          onDropModule(code, wall);
        }
      }}
      className={`min-w-0 rounded border bg-white p-3 ${exceedsLength ? 'border-red-300' : 'border-stone-200'}`}
    >
      <div className="mb-3 flex w-full flex-wrap items-center justify-between gap-2">
        <span>
          <span className="block text-base font-bold text-stone-950">{wallLabels[wall]}</span>
          <span className={`text-xs font-semibold ${exceedsLength ? 'text-red-700' : 'text-stone-500'}`}>
            {modules.length ? `${modules.length} tower${modules.length === 1 ? '' : 's'}` : '0 towers'}{wallHeight===72 ? '' : ' / '+usageText}
          </span>
        </span>
        <div role="group" aria-label={`Alignment for ${wallLabels[wall]}`} className="flex flex-wrap items-center gap-1 text-xs font-bold">
          <span className="mr-1 text-stone-600">Facing wall</span>
          {['left', 'center', 'right'].map((side) => (
            <button key={side} type="button" aria-pressed={alignment === side}
              onClick={() => onAlign(side)}
              className={`rounded border px-3 py-2 ${alignment === side ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-100'}`}>
              {side === 'center' ? 'Center' : `Align ${side}`}
            </button>
          ))}
        </div>
      </div>
      {exceedsLength && (
        <div role="alert" className="mb-3 rounded bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
          This wall exceeds the allowable closet space by {formatInches(runLength - availableLength)}.
        </div>
      )}

      {(modules.length ? modules.every(m=>m.height===72) : wallHeight===72) ? <PantryEditor onHeight={onHeight} modules={facing}
        space={availableLength} wallWidth={rawLength} ceiling={ceiling} opening={opening} alignment={alignment} selected={selectedBay} select={selectBay}
        create={newWalkPantry} onChange={next=>onPantry(reversed?[...next].reverse():next)} /> : <>
      <h3 className="mb-2 text-sm font-bold">Add a tower to this wall</h3>
      <div className="mb-3 grid grid-cols-4 gap-1 sm:grid-cols-8">
        {moduleConfigs.map(config=>
          <button type="button" key={config.code} onClick={()=>addConfiguration(config.code)}
            aria-label={'Add '+config.label+' to '+wallLabels[wall]}
            className="flex min-w-0 flex-col items-center gap-1 rounded border border-stone-200 p-1 text-[11px] font-semibold leading-tight hover:border-brand-orange">
            <TowerConfigIcon code={config.code} compact />
            {config.label}
          </button>)}
      </div>
      <div className="mb-2 grid grid-cols-3 text-center text-xs">
        <span>Usable width<b className="block">{formatInches(availableLength)}</b></span>
        <span>Used<b className="block">{formatInches(runLength)}</b></span>
        <span className={exceedsLength?'text-red-700':'text-teal-800'}>{exceedsLength?'Too wide by':'Available'}<b className="block">{formatInches(Math.abs(availableLength-runLength))}</b></span>
      </div>
      <InteractiveWall room={room} corners={corners} wall={wall} height={Math.max(...modules.map(m=>m.height),modules.length?0:wallHeight)} facing={facing} reversed={reversed}
        width={numberValue(rawLength)} usable={availableLength} runLength={runLength} selected={selected} select={selectBay}/>
      {selected && <div className="mx-auto mt-2 max-w-xl rounded-lg border border-stone-200 p-3 text-xs" data-tower-editor={wall}>
        <div className="flex items-center justify-between gap-1">
          <div aria-live="polite"><strong className="text-sm">Tower {index+1} · {formatInches(selected.width)}</strong>
            <p>{selected.label || towerNames[selected.code]}</p></div>
          <div className="flex gap-1">
            <button type="button" className={button+' text-lg'} disabled={!index} aria-label="Move tower left" onClick={()=>move(-1)}>←</button>
            <button type="button" className={button+' text-lg'} disabled={index===facing.length-1} aria-label="Move tower right" onClick={()=>move(1)}>→</button>
          </div>
        </div>
        <p className="my-1 text-stone-600">Select a tower above to edit it. Use the arrows to change its position.</p>
        <div className="flex items-center justify-between border-t">
          <strong>Tower width</strong>
          <button type="button" className="min-h-11 font-bold text-red-700" onClick={()=>{
            selectBay((facing[index+1] || facing[index-1])?.id ?? null);
            onRemove(wall,selected.id);
          }}>Remove tower</button>
        </div>
        <div className="grid grid-cols-[1fr_auto] items-end gap-2">
        <div className="flex gap-1" role="group" aria-label="Tower width">
          {getWalkInSupportedWidthOptions(modules,storedIndex,getWalkInWidthOptions(selected.code),wallHeight,productBySignature,productCatalog,isCatalogReady).map(w=>
            <button type="button" className={choice+' flex-1'} key={w} aria-pressed={Number(selected.width)===w}
              onClick={()=>onWidthChange(wall,selected.id,w)}>{w}″</button>)}
        </div>
        <TowerHeightField module={selected} index={index} ceiling={ceiling} onChange={onHeight} />
        </div>
        {exceedsLength && <p className="mt-2 rounded bg-red-50 p-2 font-bold text-red-800">Too wide by {formatInches(runLength-availableLength)}. Reduce the width or remove a tower.</p>}
        <PantryTowerParts m={selected} index={index} canDraw={Number(selected.width) >= 24}
          onChange={additions => onPantry(modules.map(m => m.id === selected.id ? {...m, [m.height===72 ? "pantry" : "additions"]: additions} : m))} />
        <h3 className="mb-2 mt-3 font-bold">Tower type</h3>
        <div className="grid grid-cols-2 gap-1" role="group" aria-label="Tower type">
          {moduleConfigs.map(c=><button type="button" key={c.code} className={choice}
            disabled={selected.height===72 || !getWalkInWidthOptions(c.code).includes(Number(selected.width))}
            aria-pressed={(['S7','S8'].includes(selected.code)?'SHELF':selected.code)===c.code}
            onClick={()=>onType(wall,selected.id,c)}>{c.label}</button>)}
        </div>
        {Number(selected.width)<24 && <p className="mt-2">{Number(selected.width)===21?'21″ towers are shelves only. ':''}Choose 24″ or 30″ for drawer options.</p>}
      </div>}
      </>}
    </section>
  );
}

function getModuleSegments(modules, start = 0) {
  let cursor = start + panelThickness;

  return modules.map((module) => {
    const segment = {
      module,
      start: cursor,
      length: numberValue(module.width),
      center: cursor + numberValue(module.width) / 2,
    };

    cursor += numberValue(module.width) + panelThickness;
    return segment;
  });
}

function getWalkInLayoutCode(module, height) {
  return ['SHELF','S7','S8'].includes(module.code) ? getShelfCodeForHeight(towerHeight(module,height)) : module.code;
}

function buildAdjustableShelves(height, count, bottom = toeKickHeight + panelThickness, top = height - panelThickness) {
  const gap = (top - bottom) / (count + 1);

  return Array.from({ length: count }, (_, index) => ({
    y: bottom + gap * (index + 1),
    fixed: false,
  }));
}

function buildDrawers(code) {
  if (code === 'S2D') {
    return [
      { label: 'Small drawer', centerY: 43.35, height: 5 },
      { label: 'Small drawer', centerY: 38.15, height: 5 },
    ];
  }

  return [
    { label: 'Small drawer', centerY: 43.35, height: 5 },
    { label: 'Small drawer', centerY: 38.15, height: 5 },
    { label: 'Large drawer', centerY: 30.55, height: 10 },
  ];
}

function getDrawerBounds(drawers) {
  return drawers.reduce(
    (bounds, drawer) => ({
      top: Math.max(bounds.top, drawer.centerY + drawer.height / 2),
      bottom: Math.min(bounds.bottom, drawer.centerY - drawer.height / 2),
    }),
    { top: -Infinity, bottom: Infinity },
  );
}

function buildWalkInTowerLayout(height, code, module) {
  if (height !== 72 && module?.additions) return buildTowerLayout({height}, {...module, height, code});
  if (height===72 && code==='PN') {
    const layout = pantryLayout(module?.pantry || {shelves:2, drawers:[]},module?.width);
    return layout || pantryLayout({shelves:2, drawers:[]}, 24);
  }
  const topShelf = height - panelThickness;
  const bottomShelf = toeKickHeight;
  const standardHeightTopShelf = 84 - panelThickness;
  const s2dDrawerTop = getDrawerBounds(buildDrawers('S2D')).top;
  const drawerDeck = code === 'S2D' ? s2dDrawerTop : 46;
  const longHangShelfY = 84 - 18;
  const rodDropBelowShelf = 4.5;
  const longHangRodY = longHangShelfY - rodDropBelowShelf;
  const hsLowerShelfTopY = height >= 96 ? 52 : 43;
  const hasTallHeight = height >= 96;
  const adjustableCount = adjustableShelfCount(code, height);
  const defaultShelves = [
    { y: bottomShelf, fixed: true },
    ...buildAdjustableShelves(height, adjustableCount),
    { y: topShelf, fixed: true },
  ];

  if (code === 'FR') {
    return {
      shelves: [
        { y: bottomShelf, fixed: false },
        { y: (bottomShelf + topShelf) / 2, fixed: true },
        { y: topShelf, fixed: true },
      ],
      rods: [], drawers: [],
    };
  }

  if (code === 'LH') {
    return {
      shelves: [
        { y: bottomShelf, fixed: false },
        { y: longHangShelfY, fixed: true },
        ...(hasTallHeight ? [{ y: standardHeightTopShelf, fixed: false }] : []),
        { y: topShelf, fixed: true },
      ],
      rods: [{ label: 'Long hang rod', y: longHangRodY }],
      drawers: [],
    };
  }

  if (code === 'HS') {
    return {
      shelves: [
        { y: bottomShelf, fixed: false },
        ...buildAdjustableShelves(height, adjustableCount, bottomShelf, hsLowerShelfTopY)
          .map((shelf, index) => ({ ...shelf, fixed: index === adjustableCount - 1 })),
        { y: topShelf, fixed: true },
      ],
      rods: [{ label: 'Hang rod', y: height - 8.5 }],
      drawers: [],
    };
  }

  if (code === 'H3D') {
    const lowerShelfYs = hasTallHeight
      ? buildAdjustableShelves(height, adjustableCount - 1, bottomShelf, getDrawerBounds(buildDrawers(code)).bottom)
      : [{ y: 14.35, fixed: false }];
    return {
      shelves: [
        { y: bottomShelf, fixed: false },
        ...lowerShelfYs,
        { y: drawerDeck, fixed: true },
        { y: topShelf, fixed: true },
      ],
      rods: [{ label: 'Hang rod', y: height - 7.5 }],
      drawers: buildDrawers(code),
    };
  }

  if (code === 'DH') {
    const middleShelfY = bottomShelf + (standardHeightTopShelf - bottomShelf) / 2;
    const upperRodShelfY = hasTallHeight ? standardHeightTopShelf : topShelf;

    return {
      shelves: [
        { y: bottomShelf, fixed: false },
        { y: middleShelfY, fixed: true },
        ...(hasTallHeight ? [{ y: standardHeightTopShelf, fixed: false }] : []),
        { y: topShelf, fixed: true },
      ],
      rods: [
        { label: 'Upper rod', y: upperRodShelfY - rodDropBelowShelf },
        { label: 'Lower rod', y: middleShelfY - rodDropBelowShelf },
      ],
      drawers: [],
    };
  }

  if (code === 'S3D' || code === 'S2D') {
    const drawerTowerDrawers = buildDrawers(code);
    const drawerBounds = getDrawerBounds(drawerTowerDrawers);
    const lowerShelfY = bottomShelf + (drawerBounds.bottom - bottomShelf) / 2;
    const upperShelfCount = adjustableCount - 2;

    return {
      shelves: [
        { y: bottomShelf, fixed: false },
        { y: lowerShelfY, fixed: false },
        { y: drawerDeck, fixed: true },
        ...buildAdjustableShelves(height, upperShelfCount, drawerDeck, topShelf),
        { y: topShelf, fixed: true },
      ],
      rods: [],
      drawers: drawerTowerDrawers,
    };
  }

  return {
    shelves: ['S7', 'S8', 'S9'].includes(code) ? shelfTowerFixedShelves(defaultShelves) : defaultShelves,
    rods: [],
    drawers: [],
  };
}

function WallElevation({wall, height, runLength, segments, toX, toY, inch, interactive=false}) {
  if (!segments.length) return null;
  const panelXs = [0, ...segments.slice(1).map((segment) => segment.start - panelThickness), runLength - panelThickness];
  return <>
  {<rect x={toX(0)} y={toY(toeKickHeight)} width={inch(runLength)} height={inch(toeKickHeight)} className="fill-stone-200 stroke-stone-500" />}
  {panelXs.map((x, index) => (
    <rect
      key={`${wall}-panel-${index}`}
      x={toX(x)}
      y={toY(panelHeight(segments.map(s=>s.module),index,height))}
      width={inch(panelThickness)}
      height={inch(panelHeight(segments.map(s=>s.module),index,height))}
      className="fill-brand-panel stroke-stone-900"
    />
  ))}
  {segments.map((segment, segmentIndex) => {
    const moduleHeight = towerHeight(segment.module,height);
    const code = getWalkInLayoutCode(segment.module, moduleHeight);
    const layout = buildWalkInTowerLayout(moduleHeight, code, segment.module);

    return (
      <g key={segment.module.id || `${wall}-segment-${segmentIndex}`}>
        {layout.shelves.map((shelf, shelfIndex) => (
          <g key={`${wall}-${segmentIndex}-shelf-${shelfIndex}`}>
          <rect
            key={`${wall}-${segmentIndex}-shelf-${shelfIndex}`}
            x={toX(segment.start)}
            y={toY(shelf.y + panelThickness)}
            width={inch(segment.length)}
            height={inch(panelThickness)}
            className={shelf.fixed ? 'fill-stone-300 stroke-stone-900' : 'fill-white stroke-stone-600'}
          />
          {!interactive && <text x={toX(segment.start) + 3} y={toY(shelf.y + panelThickness) - 3} fontSize="8" fontWeight="600" fill="#44403c">{shelf.fixed ? 'FS' : 'SH'}</text>}
          </g>
        ))}
        {layout.rods.map((rod, rodIndex) => (
          <g key={`${wall}-${segmentIndex}-rod-${rodIndex}`}>
            <line
              x1={toX(segment.start + 2)}
              y1={toY(rod.y)}
              x2={toX(segment.start + segment.length - 2)}
              y2={toY(rod.y)}
              className="stroke-stone-500"
              strokeWidth="4"
              strokeLinecap="round"
            />
            <circle cx={toX(segment.start + 1.2)} cy={toY(rod.y)} r="3" className="fill-stone-500" />
            <circle cx={toX(segment.start + segment.length - 1.2)} cy={toY(rod.y)} r="3" className="fill-stone-500" />
          </g>
        ))}
        {layout.drawers.map((drawer, drawerIndex) => (
          <g key={`${wall}-${segmentIndex}-drawer-${drawerIndex}`}>
            <rect
              x={toX(segment.start - drawerSideOverlay)}
              y={toY(drawer.centerY + drawer.height / 2)}
              width={inch(segment.length + drawerSideOverlay * 2)}
              height={inch(drawer.height)}
              className="fill-brand-panel stroke-stone-700"
            />
            <rect
              x={toX(segment.start + segment.length / 2 - drawerPullLength / 2)}
              y={toY(drawer.centerY) - 2}
              width={inch(drawerPullLength)}
              height="4"
              rx="1"
              className="fill-stone-300 stroke-stone-500"
            />
          </g>
        ))}
      </g>
    );
  })}
  <line x1={toX(0)} y1={toY(0)} x2={toX(runLength)} y2={toY(0)} className="stroke-stone-950" strokeWidth="2" />
  <line x1={toX(0)} y1={toY(height)} x2={toX(runLength)} y2={toY(height)} className="stroke-stone-950" strokeWidth="2" />
  </>;
}

function WalkInFrontViews({ room, runs, wallPrices }) {
  const wallEntries = planWalls
    .map((wall) => [wall, runs[wall] || []])
    .filter(([, modules]) => modules.length > 0);

  if (wallEntries.length === 0) {
    return null;
  }

  const renderWall = ([wall, modules]) => {
    // Elevations are shown as a customer would see them while standing inside
    // the room and facing the wall. The left-side and left-return sight lines
    // run opposite the planner's back-to-opening storage direction.
    const elevationModules = wall === 'left' || wall === 'leftReturn' ? [...modules].reverse() : modules;
    const height = Math.max(...modules.map(m=>towerHeight(m,getWallHeight(room,wall))));
    const runLength = getRunLength(elevationModules);
    const padding = 30;
    const drawingWidth = 500;
    const viewWidth = 760;
    const viewHeight = 330;
    const legendX = 535;
    const scale = Math.min((drawingWidth - padding * 2) / Math.max(1, runLength), (viewHeight - padding * 2) / Math.max(1, height));
    const toX = (value) => padding + value * scale;
    const toY = (value) => padding + (height - value) * scale;
    const inch = (value) => value * scale;
    const segments = getModuleSegments(elevationModules);


    return (
      <div key={wall} data-wall-view={wall} className="print-break-avoid min-w-0 rounded border border-stone-100 bg-white p-2">
        <div className="mb-1 flex items-center justify-between">
          <h3 className="text-sm font-bold text-stone-950">{wallLabels[wall]} Front View {wallPrices[wall] && <strong className="mx-2 inline-block whitespace-nowrap text-base text-emerald-800">{money(wallPrices[wall])}</strong>} <span className="text-xs font-normal">SH = Adjustable Shelf; FS = Fixed Shelf</span></h3>
          <span className="text-xs font-semibold text-stone-500">Aligned {getWallAlignment(room, wall)} · {formatInches(runLength)} wide x {formatInches(height)} high</span>
        </div>
        <div className="mb-1 text-[11px] font-semibold text-stone-500">Room-facing elevation — left and right match the view from inside the closet.</div>
        <svg data-drawing-title={`${wallLabels[wall]} Front View`} data-module-order={elevationModules.map((module) => module.id || `${module.code}-${module.width}`).join('|')} viewBox={`0 0 ${viewWidth} ${viewHeight}`} className="h-auto w-full bg-white">
          <WallElevation wall={wall} height={height} runLength={runLength} segments={segments} toX={toX} toY={toY} inch={inch} />
          <g aria-label="Tower order from left to right">
            <text x={legendX} y="42" className="drawing-title">Tower order</text>
            <text x={legendX} y="60" className="drawing-subtitle">Left to right</text>
            {elevationModules.map((module, index) => {
              const code = getWalkInLayoutCode(module, height);
              return (
                <text key={`${wall}-legend-${module.id || index}`} x={legendX} y={88 + index * 24} className="drawing-bay">
                  {index + 1}. {towerNames[code] || code} / {module.width}&quot; bay
                </text>
              );
            })}
          </g>
        </svg>
      </div>
    );
  };

  return (
    <section className="print-wall-views min-w-0 rounded border border-stone-200 bg-white p-2 sm:p-3">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-base font-bold text-stone-950">Front Views</h2>
        <span className="text-xs font-semibold text-stone-500">Elevations for plan review</span>
      </div>
      <div className="print-wall-view-list grid gap-3">{wallEntries.map(renderWall)}</div>
    </section>
  );
}

function TopDownPlan({ room, runs, corners, evaluation, onPickBay }) {
  const bayAction = (wall,module,index) => {
    if (!onPickBay) return {};
    const reversed=wall==='left'||wall==='leftReturn';
    const number=reversed ? runs[wall].length-index : index+1;
    const open=()=>onPickBay(wall,module.id);
    return {role:'button',tabIndex:0,className:'cursor-pointer','aria-label':'Edit '+wallLabels[wall]+' tower '+number,
      onClick:open,onKeyDown:e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open()}}};
  };
  const hasConfiguredTowers = Object.values(runs).some((wallRuns) => wallRuns.length > 0);
  const backWidth = Math.max(1, numberValue(room.backWidth));
  const leftDepth = Math.max(1, numberValue(room.leftDepth));
  const rightDepth = Math.max(1, numberValue(room.rightDepth));
  const maxDepth = Math.max(leftDepth, rightDepth);
  const padding = 54;
  const viewWidth = 560;
  const viewHeight = 300;
  const scale = Math.min((viewWidth - padding * 2) / backWidth, (viewHeight - padding * 2) / maxDepth);
  const toX = (value) => padding + value * scale;
  const toY = (value) => padding + value * scale;
  const run = evaluation.runLengths;
  const { back: backStart, left: leftStart, right: rightStart, leftReturn: leftReturnStart, rightReturn: rightReturnStart } = getRunStarts(room, corners, runs);
  const openingLeft = numberValue(room.openingLeft);
  const openingWidth = numberValue(room.openingWidth);
  const backSegments = getModuleSegments(runs.back, backStart);
  const leftSegments = getModuleSegments(runs.left, leftStart);
  const rightSegments = getModuleSegments(runs.right, rightStart);
  const leftReturnSegments = getModuleSegments(runs.leftReturn || [], leftReturnStart);
  const rightReturnSegments = getModuleSegments(runs.rightReturn || [], rightReturnStart);
  const reachZones = [
    corners.backLeft === 'back'
      ? { id: 'left-corner-reach', x: 0, y: closetDepth, width: closetDepth, height: cornerReachGap, labelX: closetDepth / 2, labelY: closetDepth + cornerReachGap / 2 }
      : { id: 'back-left-corner-reach', x: closetDepth, y: 0, width: cornerReachGap, height: closetDepth, labelX: closetDepth + cornerReachGap / 2, labelY: closetDepth / 2 },
    corners.backRight === 'back'
      ? {
          id: 'right-corner-reach',
          x: backWidth - closetDepth,
          y: closetDepth,
          width: closetDepth,
          height: cornerReachGap,
          labelX: backWidth - closetDepth / 2,
          labelY: closetDepth + cornerReachGap / 2,
        }
      : {
          id: 'back-right-corner-reach',
          x: backWidth - closetDepth - cornerReachGap,
          y: 0,
          width: cornerReachGap,
          height: closetDepth,
          labelX: backWidth - closetDepth - cornerReachGap / 2,
          labelY: closetDepth / 2,
        },
  ];
  if ((runs.leftReturn || []).length > 0) {
    reachZones.push(corners.entranceLeft === 'left'
      ? { id: 'left-return-reach', x: closetDepth, y: leftDepth - closetDepth, width: cornerReachGap, height: closetDepth, labelX: closetDepth + cornerReachGap / 2, labelY: leftDepth - closetDepth / 2 }
      : { id: 'left-side-entrance-reach', x: 0, y: leftDepth - closetDepth - cornerReachGap, width: closetDepth, height: cornerReachGap, labelX: closetDepth / 2, labelY: leftDepth - closetDepth - cornerReachGap / 2 });
  }
  if ((runs.rightReturn || []).length > 0) {
    reachZones.push(corners.entranceRight === 'right'
      ? { id: 'right-return-reach', x: backWidth - closetDepth - cornerReachGap, y: rightDepth - closetDepth, width: cornerReachGap, height: closetDepth, labelX: backWidth - closetDepth - cornerReachGap / 2, labelY: rightDepth - closetDepth / 2 }
      : { id: 'right-side-entrance-reach', x: backWidth - closetDepth, y: rightDepth - closetDepth - cornerReachGap, width: closetDepth, height: cornerReachGap, labelX: backWidth - closetDepth / 2, labelY: rightDepth - closetDepth - cornerReachGap / 2 });
  }

  return (
    <section className="rounded border border-stone-200 bg-white p-3">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-base font-bold text-stone-950">Room Plan</h2>
        <span className={`rounded px-2 py-1 text-xs font-bold ${evaluation.complete ? 'bg-emerald-50 text-emerald-700' : hasConfiguredTowers ? 'bg-red-50 text-red-700' : 'bg-stone-100 text-stone-600'}`}>
          {evaluation.complete ? 'Valid' : hasConfiguredTowers ? 'Needs fixes' : 'Add towers to begin'}
        </span>
      </div>
      <svg viewBox={`0 0 ${viewWidth} ${viewHeight}`} className="h-[300px] w-full rounded bg-stone-50">
        <line x1={toX(0)} y1={toY(0)} x2={toX(backWidth)} y2={toY(0)} className="stroke-stone-900" strokeWidth="3" />
        <line x1={toX(0)} y1={toY(0)} x2={toX(0)} y2={toY(leftDepth)} className="stroke-stone-900" strokeWidth="3" />
        <line x1={toX(backWidth)} y1={toY(0)} x2={toX(backWidth)} y2={toY(rightDepth)} className="stroke-stone-900" strokeWidth="3" />
        <line x1={toX(0)} y1={toY(leftDepth)} x2={toX(openingLeft)} y2={toY(leftDepth)} className="stroke-stone-400" strokeWidth="2" />
        {leftDepth < maxDepth && <line x1={toX(openingLeft)} y1={toY(leftDepth)} x2={toX(openingLeft)} y2={toY(maxDepth)} className="stroke-stone-400" strokeWidth="2" />}
        <line x1={toX(openingLeft)} y1={toY(maxDepth)} x2={toX(openingLeft + openingWidth)} y2={toY(maxDepth)} className="stroke-stone-400" strokeWidth="2" strokeDasharray="5 4" />
        {rightDepth < maxDepth && <line x1={toX(openingLeft + openingWidth)} y1={toY(maxDepth)} x2={toX(openingLeft + openingWidth)} y2={toY(rightDepth)} className="stroke-stone-400" strokeWidth="2" />}
        <line x1={toX(openingLeft + openingWidth)} y1={toY(rightDepth)} x2={toX(backWidth)} y2={toY(rightDepth)} className="stroke-stone-400" strokeWidth="2" />

        {run.back > 0 && <rect x={toX(backStart)} y={toY(0)} width={run.back * scale} height={closetDepth * scale} className="fill-brand-orange/70 stroke-orange-800" />}
        {run.left > 0 && <rect x={toX(0)} y={toY(leftStart)} width={closetDepth * scale} height={run.left * scale} className="fill-stone-300 stroke-stone-700" />}
        {run.right > 0 && <rect x={toX(backWidth - closetDepth)} y={toY(rightStart)} width={closetDepth * scale} height={run.right * scale} className="fill-stone-300 stroke-stone-700" />}

        {backSegments.map(({ module, start, length, center }, index) => (
          <g key={`back-segment-${module.id}`} {...bayAction("back",module,index)}>
            <rect x={toX(start)} y={toY(1.6)} width={length * scale} height={(closetDepth - 3.2) * scale} className={index % 2 ? 'fill-orange-200/75 stroke-orange-800' : 'fill-orange-100/75 stroke-orange-800'} />
            <text x={toX(center)} y={toY(closetDepth / 2) + 4} textAnchor="middle" className="fill-stone-900 text-[13px] font-bold">
              {formatInches(module.width)}
            </text>
          </g>
        ))}
        {leftSegments.map(({ module, start, length, center }, index) => (
          <g key={`left-segment-${module.id}`} {...bayAction("left",module,index)}>
            <rect x={toX(1.6)} y={toY(start)} width={(closetDepth - 3.2) * scale} height={length * scale} className={index % 2 ? 'fill-stone-200 stroke-stone-700' : 'fill-white stroke-stone-700'} />
            <text x={toX(closetDepth / 2)} y={toY(center) + 4} textAnchor="middle" className="fill-stone-900 text-[12px] font-bold" transform={`rotate(-90 ${toX(closetDepth / 2)} ${toY(center)})`}>
              {formatInches(module.width)}
            </text>
          </g>
        ))}
        {rightSegments.map(({ module, start, length, center }, index) => (
          <g key={`right-segment-${module.id}`} {...bayAction("right",module,index)}>
            <rect x={toX(backWidth - closetDepth + 1.6)} y={toY(start)} width={(closetDepth - 3.2) * scale} height={length * scale} className={index % 2 ? 'fill-stone-200 stroke-stone-700' : 'fill-white stroke-stone-700'} />
            <text x={toX(backWidth - closetDepth / 2)} y={toY(center) + 4} textAnchor="middle" className="fill-stone-900 text-[12px] font-bold" transform={`rotate(90 ${toX(backWidth - closetDepth / 2)} ${toY(center)})`}>
              {formatInches(module.width)}
            </text>
          </g>
        ))}
        {leftReturnSegments.map(({ module, start, length, center }, index) => (
          <g key={`left-return-segment-${module.id}`} {...bayAction("leftReturn",module,index)}>
            <rect x={toX(start)} y={toY(leftDepth - closetDepth)} width={length * scale} height={closetDepth * scale} className={index % 2 ? 'fill-orange-200 stroke-orange-800' : 'fill-orange-100 stroke-orange-800'} />
            <text x={toX(center)} y={toY(leftDepth - closetDepth / 2) + 4} textAnchor="middle" className="fill-stone-900 text-[11px] font-bold">{formatInches(module.width)}</text>
          </g>
        ))}
        {rightReturnSegments.map(({ module, start, length, center }, index) => (
          <g key={`right-return-segment-${module.id}`} {...bayAction("rightReturn",module,index)}>
            <rect x={toX(backWidth - start - length)} y={toY(rightDepth - closetDepth)} width={length * scale} height={closetDepth * scale} className={index % 2 ? 'fill-orange-200 stroke-orange-800' : 'fill-orange-100 stroke-orange-800'} />
            <text x={toX(backWidth - center)} y={toY(rightDepth - closetDepth / 2) + 4} textAnchor="middle" className="fill-stone-900 text-[11px] font-bold">{formatInches(module.width)}</text>
          </g>
        ))}

        {reachZones.filter((zone) => runs.back.length > 0 || zone.id.includes('return') || zone.id.includes('entrance')).map((zone) => (
          <g key={zone.id}>
            <rect
              x={toX(zone.x)}
              y={toY(zone.y)}
              width={zone.width * scale}
              height={zone.height * scale}
              className="fill-stone-400/50 stroke-stone-600"
              strokeDasharray="4 3"
            />
            <text
              x={toX(zone.labelX)}
              y={toY(zone.labelY) - 1}
              textAnchor="middle"
              className="fill-stone-700 text-[8px] font-bold"
              paintOrder="stroke"
              stroke="#f5f5f4"
              strokeWidth="3"
              strokeLinejoin="round"
            >
              <tspan x={toX(zone.labelX)}>14×12</tspan>
              <tspan x={toX(zone.labelX)} dy="9">reach</tspan>
            </text>
          </g>
        ))}

        <text x={toX(backWidth / 2)} y={toY(0) - 12} textAnchor="middle" className="fill-stone-700 text-[16px] font-bold">
          Back {formatInches(backWidth)}
        </text>
        <text x={toX(openingLeft + openingWidth / 2)} y={toY(maxDepth) + 20} textAnchor="middle" className="fill-stone-600 text-[14px] font-bold">
          Opening {formatInches(openingWidth)}
        </text>
        <text x={toX(0) - 22} y={toY(leftDepth / 2)} textAnchor="middle" className="fill-stone-700 text-[16px] font-bold" transform={`rotate(-90 ${toX(0) - 22} ${toY(leftDepth / 2)})`}>
          Left {formatInches(leftDepth)}
        </text>
        <text x={toX(backWidth) + 22} y={toY(rightDepth / 2)} textAnchor="middle" className="fill-stone-700 text-[16px] font-bold" transform={`rotate(90 ${toX(backWidth) + 22} ${toY(rightDepth / 2)})`}>
          Right {formatInches(rightDepth)}
        </text>
      </svg>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs font-bold text-stone-600">
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-3 w-5 rounded-sm bg-stone-400/50 ring-1 ring-stone-500" />
          14" x 12" reach zone measured from the closet face line: leave blank or cover with top shelf/bridge only
        </span>
      </div>
    </section>
  );
}

function WalkInBoxPart({ position, scale, material, edge = true }) {
  return (
    <mesh position={position} castShadow receiveShadow>
      <boxGeometry args={scale} />
      <meshStandardMaterial {...material} />
      {edge && <Edges color="#deded6" threshold={18} />}
    </mesh>
  );
}

function WalkInHanger({ xPosition, y, z, scale = 0.72 }) {
  return (
    <group position={[xPosition, y, z]} scale={scale}>
      <mesh position={[0, -0.2, 0]} rotation={[0, 0, 0.82]} castShadow>
        <boxGeometry args={[0.22, 3.5, 0.25]} />
        <meshStandardMaterial color="#b07a3d" roughness={0.58} metalness={0} />
      </mesh>
      <mesh position={[0, -0.2, 0]} rotation={[0, 0, -0.82]} castShadow>
        <boxGeometry args={[0.22, 3.5, 0.25]} />
        <meshStandardMaterial color="#b07a3d" roughness={0.58} metalness={0} />
      </mesh>
      <mesh position={[0, -1.65, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <boxGeometry args={[0.18, 3.4, 0.22]} />
        <meshStandardMaterial color="#b07a3d" roughness={0.58} metalness={0} />
      </mesh>
      <mesh position={[0, 1.05, 0]} rotation={[0, 0, Math.PI / 2]}>
        <torusGeometry args={[0.42, 0.045, 10, 24, Math.PI * 1.25]} />
        <meshStandardMaterial color="#b7b7b7" roughness={0.24} metalness={0.9} />
      </mesh>
    </group>
  );
}

function WalkInPanel({ x, height, material }) {
  if (height !== 72) {
    return <WalkInBoxPart position={[x, height / 2, 0]} scale={[panelThickness, height, closetDepth]} material={material} />;
  }
  // Pantry divider panels have a 5-inch by 1-inch rear baseboard notch.
  return <>
    <WalkInBoxPart position={[x, (height + 5) / 2, 0]} scale={[panelThickness, height - 5, closetDepth]} material={material} />
    <WalkInBoxPart position={[x, 2.5, 0.5]} scale={[panelThickness, 5, closetDepth - 1]} material={material} />
  </>;
}

function WalkInModule3D({ module, height }) {
  const code = getWalkInLayoutCode(module, height);
  const width = numberValue(module.width);
  const layout = buildWalkInTowerLayout(height, code, module);
  const panelMaterial = { color: '#fffdf7', roughness: 0.68, metalness: 0 };
  const edgeMaterial = { color: '#f4f1e9', roughness: 0.78, metalness: 0 };
  const drawerMaterial = { color: '#f8f7f1', roughness: 0.74, metalness: 0 };
  const pullMaterial = { color: '#c7c5bf', roughness: 0.32, metalness: 0.82 };
  const toeKickPanelZ = closetDepth / 2 - 2.1 - panelThickness / 2;
  const frontZ = closetDepth / 2 + 0.28;
  const drawerFaceWidth = width + drawerSideOverlay * 2;

  return (
    <group>
      <WalkInPanel x={-width / 2 - panelThickness / 2} height={height} material={panelMaterial} />
      <WalkInPanel x={width / 2 + panelThickness / 2} height={height} material={panelMaterial} />

      {layout.shelves.map((shelf, index) => (
        <WalkInBoxPart
          key={`shelf-${index}-${shelf.y}`}
          position={[0, shelf.y + panelThickness / 2, 0]}
          scale={[width, panelThickness, closetDepth]}
          material={panelMaterial}
        />
      ))}

      {<WalkInBoxPart position={[0, toeKickHeight / 2, toeKickPanelZ]} scale={[width, toeKickHeight, panelThickness]} material={edgeMaterial} />}

      {layout.rods.map((rod, rodIndex) => {
        const rodLength = Math.max(1, width - 2.4);

        return (
          <group key={`${rod.label}-${rod.y}`} position={[0, rod.y, frontDrillLineZ]}>
            <mesh rotation={[0, 0, Math.PI / 2]} castShadow receiveShadow>
              <cylinderGeometry args={[0.34, 0.34, rodLength, 32]} />
              <meshStandardMaterial color="#b8b8b8" roughness={0.25} metalness={0.9} />
            </mesh>
            {[-rodLength / 2, rodLength / 2].map((bracketX) => (
              <mesh key={`bracket-${bracketX}`} position={[bracketX, 0, -0.4]} castShadow receiveShadow>
                <sphereGeometry args={[0.48, 20, 14]} />
                <meshStandardMaterial color="#a6a6a6" roughness={0.35} metalness={0.85} />
              </mesh>
            ))}
            {Array.from({ length: Math.max(3, Math.floor(width / 6)) }, (_, index) => {
              const spacing = rodLength / (Math.max(3, Math.floor(width / 6)) + 1);
              return <WalkInHanger key={`hanger-${rodIndex}-${index}`} xPosition={-rodLength / 2 + spacing * (index + 1)} y={-1.4} z={-0.22 - index * 0.02} />;
            })}
          </group>
        );
      })}

      {layout.drawers.map((drawer, index) => (
        <group key={`${drawer.label}-${drawer.centerY}`}>
          <WalkInBoxPart position={[0, drawer.centerY, frontZ]} scale={[drawerFaceWidth, drawer.height, 0.42]} material={drawerMaterial} />
          <group position={[0, drawer.centerY, frontZ + 0.58]}>
            <WalkInBoxPart position={[0, 0, drawerPullProjection / 2]} scale={[drawerPullLength, drawerPullHeight, 0.5]} material={pullMaterial} edge={false} />
            {[-1, 1].map((side) => (
              <WalkInBoxPart
                key={`pull-post-${index}-${side}`}
                position={[side * (drawerPullLength / 2 - 0.35), 0, 0.15]}
                scale={[0.42, drawerPullHeight, 0.7]}
                material={pullMaterial}
                edge={false}
              />
            ))}
          </group>
        </group>
      ))}
    </group>
  );
}

function WalkInRun3D({ wall, room, runs, corners, backWidth, maxDepth }) {
  const wallHeight = getWallHeight(room, wall);
  const segments = getModuleSegments(runs[wall] || [], getRunStarts(room, corners, runs)[wall]);
  const centerX = backWidth / 2;
  const centerZ = maxDepth / 2;

  return (
    <>
      {segments.map(({ module, start, length }) => {
        const centerAlongWall = start + length / 2;
        const position =
          wall === 'back'
            ? [centerAlongWall - centerX, 0, closetDepth / 2 - centerZ]
            : wall === 'left'
              ? [closetDepth / 2 - centerX, 0, centerAlongWall - centerZ]
              : wall === 'right'
                ? [backWidth - closetDepth / 2 - centerX, 0, centerAlongWall - centerZ]
                : wall === 'leftReturn'
                  ? [centerAlongWall - centerX, 0, numberValue(room.leftDepth) - closetDepth / 2 - centerZ]
                  : [backWidth - centerAlongWall - centerX, 0, numberValue(room.rightDepth) - closetDepth / 2 - centerZ];
        const rotation = wall === 'back' ? [0, 0, 0] : wall === 'left' ? [0, Math.PI / 2, 0] : wall === 'right' ? [0, -Math.PI / 2, 0] : [0, Math.PI, 0];

        return (
          <group key={`three-${wall}-${module.id}`} position={position} rotation={rotation}>
            <WalkInModule3D module={{ ...module, width: length }} height={towerHeight(module,wallHeight)} />
          </group>
        );
      })}
    </>
  );
}

function WalkInRoom3D({ room, runs, corners }) {
  const backWidth = Math.max(1, numberValue(room.backWidth));
  const leftDepth = Math.max(1, numberValue(room.leftDepth));
  const rightDepth = Math.max(1, numberValue(room.rightDepth));
  const maxDepth = Math.max(leftDepth, rightDepth);
  const maxHeight = Math.max(...planWalls.filter(w=>!w.endsWith('Return') || runs[w]?.length).map(w=>getWallHeight(room,w)));
  const roomWallMaterial = { color: '#f2f0ea', roughness: 0.96, metalness: 0, transparent: true, opacity: 0.08, depthWrite: false };
  const floorMaterial = { color: '#d9c19a', roughness: 0.68, metalness: 0 };

  return (
    <group>
      <mesh position={[0, -0.18, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[backWidth + 20, maxDepth + 28]} />
        <meshStandardMaterial {...floorMaterial} />
      </mesh>
      <WalkInBoxPart position={[0, maxHeight / 2, -maxDepth / 2 - 0.2]} scale={[backWidth, maxHeight, 0.35]} material={roomWallMaterial} edge={false} />
      <WalkInBoxPart
        position={[-backWidth / 2 - 0.2, maxHeight / 2, -maxDepth / 2 + leftDepth / 2]}
        scale={[0.35, maxHeight, leftDepth]}
        material={roomWallMaterial}
        edge={false}
      />
      <WalkInBoxPart
        position={[backWidth / 2 + 0.2, maxHeight / 2, -maxDepth / 2 + rightDepth / 2]}
        scale={[0.35, maxHeight, rightDepth]}
        material={roomWallMaterial}
        edge={false}
      />
      <WalkInRun3D wall="back" room={room} runs={runs} corners={corners} backWidth={backWidth} maxDepth={maxDepth} />
      <WalkInRun3D wall="left" room={room} runs={runs} corners={corners} backWidth={backWidth} maxDepth={maxDepth} />
      <WalkInRun3D wall="right" room={room} runs={runs} corners={corners} backWidth={backWidth} maxDepth={maxDepth} />
      <WalkInRun3D wall="leftReturn" room={room} runs={runs} corners={corners} backWidth={backWidth} maxDepth={maxDepth} />
      <WalkInRun3D wall="rightReturn" room={room} runs={runs} corners={corners} backWidth={backWidth} maxDepth={maxDepth} />
      <ContactShadows position={[0, 0.02, 2]} opacity={0.24} scale={120} blur={3.5} far={18} />
    </group>
  );
}

function WalkInOrbitHintBadge() {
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

function FitWalkInCamera({width, height, depth}) {
  const {camera, controls, size, invalidate} = useThree();
  React.useLayoutEffect(() => {
    if (!controls || !size.width || !size.height) return;
    const target = controls.target.set(0,height/2,0);
    const view = camera.position.clone().set(.85,.25,.95).normalize();
    const right = view.clone().cross(camera.up).normalize();
    const up = right.clone().cross(view);
    const slope = Math.tan(camera.fov*Math.PI/360);
    // Project all eight room corners onto the two camera axes.
    let distance = 0;
    for (const x of [-width/2,width/2]) for (const y of [-height/2,height/2]) for (const z of [-depth/2,depth/2]) {
      const corner = view.clone().set(x,y,z);
      const extent = Math.max(Math.abs(corner.dot(right))*size.height/size.width, Math.abs(corner.dot(up)));
      distance = Math.max(distance, corner.dot(view)+1.1*extent/slope);
    }
    controls.maxDistance = distance*3;
    camera.far = Math.max(1200,distance*5);
    camera.position.copy(target).addScaledVector(view,distance);
    camera.updateProjectionMatrix();
    controls.update();
    invalidate();
  },[camera,controls,width,height,depth,size.width,size.height,invalidate]);
  return null;
}

function WalkIn3DPreview({ room, runs, corners, evaluation, compact = false, thumbnail = false, capture = false }) {
  const hasConfiguredTowers = Object.values(runs).some((wallRuns) => wallRuns.length > 0);
  const orbitBackWidth = Math.max(1, numberValue(room.backWidth));
  const orbitLeftDepth = Math.max(1, numberValue(room.leftDepth));
  const orbitRightDepth = Math.max(1, numberValue(room.rightDepth));
  const orbitMaxDepth = Math.max(orbitLeftDepth, orbitRightDepth);
  const orbitMaxHeight = Math.max(...planWalls.filter(w=>!w.endsWith('Return') || runs[w]?.length).map(w=>getWallHeight(room,w)));
  const orbitRoomRadius = Math.max(orbitBackWidth, orbitMaxDepth, orbitMaxHeight) * 1.35;
  const orbitCameraTarget = [0, orbitMaxHeight / 2, 0];

  return (
    <section className={compact ? 'h-full' : 'rounded border border-stone-200 bg-white p-3'}>
      {!compact && <div className="mb-2 flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold text-stone-950">3D View</h2>
          <p className="text-xs font-semibold text-stone-500">Drag to orbit 360, scroll to zoom</p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`rounded px-2 py-1 text-xs font-bold ${evaluation.complete ? 'bg-emerald-50 text-emerald-700' : hasConfiguredTowers ? 'bg-red-50 text-red-700' : 'bg-stone-100 text-stone-600'}`}>
            {evaluation.complete ? 'Valid' : hasConfiguredTowers ? 'Needs fixes' : 'Add towers to begin'}
          </span>
        </div>
      </div>}
      <div className={`relative w-full overflow-hidden rounded bg-stone-50 ${compact ? 'h-full' : 'h-[420px] sm:h-[560px]'}`}>
        {!thumbnail && <WalkInOrbitHintBadge />}
        <Canvas shadows frameloop={thumbnail ? 'demand' : 'always'} dpr={capture ? 2 : thumbnail ? 1 : [1, 2]} gl={capture ? { preserveDrawingBuffer: true } : undefined} camera={{ position: [orbitRoomRadius * 0.85, orbitMaxHeight * 0.72, orbitRoomRadius * 0.95], fov: 36, near: 0.1, far: 1200 }} style={{ width: '100%', height: '100%' }}>
          <color attach="background" args={['#fbfaf6']} />
          <hemisphereLight args={['#fff8ea', '#d3c2a1', 0.5]} />
          <ambientLight intensity={0.78} />
          <directionalLight
            position={[-48, 88, 70]}
            intensity={2.4}
            castShadow
            shadow-mapSize={[2048, 2048]}
            shadow-camera-left={-90}
            shadow-camera-right={90}
            shadow-camera-top={120}
            shadow-camera-bottom={-20}
          />
          <directionalLight position={[72, 64, 72]} intensity={0.95} />
          <directionalLight position={[0, 54, -44]} intensity={0.45} />
          <WalkInRoom3D room={room} runs={runs} corners={corners} />
          <OrbitControls
            makeDefault
            enableDamping
            enablePan
            target={orbitCameraTarget}
            minDistance={Math.max(72, orbitRoomRadius * 0.55)}

            maxPolarAngle={Math.PI * 0.49}
          />
          <FitWalkInCamera width={orbitBackWidth} height={orbitMaxHeight} depth={orbitMaxDepth} />
        </Canvas>
      </div>
    </section>
  );

  const backWidth = Math.max(1, numberValue(room.backWidth));
  const leftDepth = Math.max(1, numberValue(room.leftDepth));
  const rightDepth = Math.max(1, numberValue(room.rightDepth));
  const maxDepth = Math.max(leftDepth, rightDepth);
  const viewWidth = 760;
  const viewHeight = 380;
  const heightScale = 0.55;
  const getDisplayHeight = (wall) => getWallHeight(room, wall) * heightScale;
  const maxCabinetHeight = Math.max(...['back', 'left', 'right'].map((wall) => getDisplayHeight(wall)));
  const scale = Math.min(4, 650 / Math.max(backWidth + maxDepth, 1));
  const isoX = scale * 0.86;
  const isoY = scale * 0.36;
  const isoZ = scale * 0.52;
  const centerX = backWidth / 2;
  const centerY = maxDepth / 2;
  const rotation = (viewAngle * Math.PI) / 180;
  const rotatePoint = (x, y) => {
    const dx = x - centerX;
    const dy = y - centerY;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);

    return {
      x: centerX + dx * cos - dy * sin,
      y: centerY + dx * sin + dy * cos,
    };
  };
  const rawProject = (x, y, z = 0) => ({
    x: (rotatePoint(x, y).x - rotatePoint(x, y).y) * isoX,
    y: (rotatePoint(x, y).x + rotatePoint(x, y).y) * isoY - z * isoZ,
  });
  const boundsPoints = [
    [0, 0, 0],
    [backWidth, 0, 0],
    [backWidth, maxDepth, 0],
    [0, maxDepth, 0],
    [0, 0, maxCabinetHeight],
    [backWidth, 0, maxCabinetHeight],
    [backWidth, maxDepth, maxCabinetHeight],
    [0, maxDepth, maxCabinetHeight],
  ].map(([x, y, z]) => rawProject(x, y, z));
  const minX = Math.min(...boundsPoints.map((point) => point.x));
  const maxX = Math.max(...boundsPoints.map((point) => point.x));
  const minY = Math.min(...boundsPoints.map((point) => point.y));
  const maxY = Math.max(...boundsPoints.map((point) => point.y));
  const offsetX = (viewWidth - (maxX - minX)) / 2 - minX;
  const offsetY = (viewHeight - (maxY - minY)) / 2 - minY + 8;
  const project = (x, y, z = 0) => {
    const point = rawProject(x, y, z);
    return { x: point.x + offsetX, y: point.y + offsetY };
  };
  const points = (items) => items.map(([x, y, z = 0]) => {
    const point = project(x, y, z);
    return `${point.x},${point.y}`;
  }).join(' ');
  const { back: backStart, left: leftStart, right: rightStart } = getRunStarts(room, corners, runs);
  const backSegments = getModuleSegments(runs.back, backStart);
  const leftSegments = getModuleSegments(runs.left, leftStart);
  const rightSegments = getModuleSegments(runs.right, rightStart);
  const reachZones = [
    corners.backLeft === 'back'
      ? { id: 'left-reach-3d', x: 0, y: closetDepth, width: closetDepth, depth: cornerReachGap }
      : { id: 'back-left-reach-3d', x: closetDepth, y: 0, width: cornerReachGap, depth: closetDepth },
    corners.backRight === 'back'
      ? { id: 'right-reach-3d', x: backWidth - closetDepth, y: closetDepth, width: closetDepth, depth: cornerReachGap }
      : { id: 'back-right-reach-3d', x: backWidth - closetDepth - cornerReachGap, y: 0, width: cornerReachGap, depth: closetDepth },
  ];

  const renderFloorRect = ({ id, x, y, width, depth }) => (
    <g key={id}>
      <polygon
        points={points([
          [x, y, 0.2],
          [x + width, y, 0.2],
          [x + width, y + depth, 0.2],
          [x, y + depth, 0.2],
        ])}
        className="fill-stone-300/70 stroke-stone-600"
        strokeDasharray="4 3"
      />
    </g>
  );

  const renderCabinet = ({ id, x, y, width, depth, height, actualHeight, module, wall, label, color = 'orange' }) => {
    actualHeight = towerHeight(module,actualHeight);
    height = actualHeight * heightScale;
    const frontFill = color === 'orange' ? '#f6bf91' : '#f7f2eb';
    const sideFill = color === 'orange' ? '#e4a373' : '#ded8cf';
    const topFill = color === 'orange' ? '#ffe2c8' : '#ffffff';
    const labelPoint = project(x + width / 2, y + depth / 2, height + 4);
    const detailStroke = '#8b6b55';
    const hardwareStroke = '#77716a';
    const code = getWalkInLayoutCode(module, actualHeight);
    const layout = buildWalkInTowerLayout(actualHeight, code, module);
    const toDisplayY = (value) => (value / actualHeight) * height;
    const facePoint = (u, z) => {
      if (wall === 'left') {
        return project(x + width, y + depth * u, z);
      }
      if (wall === 'right') {
        return project(x, y + depth * (1 - u), z);
      }
      return project(x + width * u, y + depth, z);
    };
    const facePolygonPoints = () => {
      const a = facePoint(0, 0);
      const b = facePoint(1, 0);
      const c = facePoint(1, height);
      const d = facePoint(0, height);

      return `${a.x},${a.y} ${b.x},${b.y} ${c.x},${c.y} ${d.x},${d.y}`;
    };
    const faceLine = (u1, z1, u2, z2, stroke = detailStroke, strokeWidth = 1.2) => {
      const start = facePoint(u1, z1);
      const end = facePoint(u2, z2);

      return <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke={stroke} strokeWidth={strokeWidth} />;
    };
    const faceRect = (u1, z1, u2, z2, fill = '#fff8f0', stroke = detailStroke) => {
      const a = facePoint(u1, z1);
      const b = facePoint(u2, z1);
      const c = facePoint(u2, z2);
      const d = facePoint(u1, z2);

      return <polygon points={`${a.x},${a.y} ${b.x},${b.y} ${c.x},${c.y} ${d.x},${d.y}`} fill={fill} stroke={stroke} strokeWidth="1" />;
    };
    const shelfBoard = (shelf, index) => {
      const z = toDisplayY(shelf.y);
      const halfThickness = Math.max(0.5, toDisplayY(panelThickness) / 2);

      return <g key={`shelf-${index}`}>{faceRect(0.04, z - halfThickness, 0.96, z + halfThickness, shelf.fixed ? '#fffaf0' : '#fffdf7')}</g>;
    };
    const drawerPull = (z, drawerWidth = 24) => {
      const halfPull = Math.min(0.17, (drawerPullLength / drawerWidth) / 2);
      return faceLine(0.5 - halfPull, z, 0.5 + halfPull, z, hardwareStroke, 1.6);
    };
    const rod = (z, index) => {
      const hangerCount = 3;

      return (
        <g key={`rod-${index}`}>
          {faceLine(0.14, z, 0.86, z, hardwareStroke, 2.1)}
          {Array.from({ length: hangerCount }, (_, hangerIndex) => {
            const u = 0.26 + hangerIndex * 0.24;
            const hook = facePoint(u, z - height * 0.015);
            const left = facePoint(u - 0.035, z - height * 0.09);
            const right = facePoint(u + 0.035, z - height * 0.09);

            return <polyline key={`hanger-${hangerIndex}`} points={`${hook.x},${hook.y} ${left.x},${left.y} ${right.x},${right.y} ${hook.x},${hook.y}`} fill="none" stroke={hardwareStroke} strokeWidth="0.9" />;
          })}
        </g>
      );
    };
    const renderKitDetails = () => {
      const drawerWidth = numberValue(module.width) || 24;

      return (
        <g>
          {faceRect(0.04, 0, 0.96, toDisplayY(toeKickHeight), '#e8dfd2', '#9a6a4a')}
          {layout.shelves.map(shelfBoard)}
          {layout.rods.map((item, index) => rod(toDisplayY(item.y), index))}
          {layout.drawers.map((drawer, index) => {
            const drawerBottom = toDisplayY(drawer.centerY - drawer.height / 2);
            const drawerTop = toDisplayY(drawer.centerY + drawer.height / 2);
            const overlay = Math.min(0.025, drawerSideOverlay / drawerWidth);

            return (
              <g key={`drawer-${index}`}>
                {faceRect(0.08 - overlay, drawerBottom, 0.92 + overlay, drawerTop, '#fffaf2', '#8b6b55')}
                {drawerPull(toDisplayY(drawer.centerY), drawerWidth)}
              </g>
            );
          })}
        </g>
      );
    };

    return (
      <g key={id}>
        <polygon
          points={points([
            [x + width, y, 0],
            [x + width, y + depth, 0],
            [x + width, y + depth, height],
            [x + width, y, height],
          ])}
          fill={sideFill}
          stroke="#9a6a4a"
          strokeWidth="1"
        />
        <polygon
          points={points([
            [x, y + depth, 0],
            [x + width, y + depth, 0],
            [x + width, y + depth, height],
            [x, y + depth, height],
          ])}
          fill={frontFill}
          stroke="#9a6a4a"
          strokeWidth="1"
        />
        <polygon points={facePolygonPoints()} fill={frontFill} stroke="#9a6a4a" strokeWidth="1" />
        {renderKitDetails()}
        <polygon
          points={points([
            [x, y, height],
            [x + width, y, height],
            [x + width, y + depth, height],
            [x, y + depth, height],
          ])}
          fill={topFill}
          stroke="#9a6a4a"
          strokeWidth="1"
        />
        <text x={labelPoint.x} y={labelPoint.y} textAnchor="middle" className="fill-stone-900 text-[9px] font-bold">
          {label}
        </text>
      </g>
    );
  };

  return (
    <section className="rounded border border-stone-200 bg-white p-3">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-base font-bold text-stone-950">3D View</h2>
        <div className="flex items-center gap-2">
          <div className="grid grid-cols-3 rounded border border-stone-300 bg-white p-0.5 text-xs font-bold">
            <button type="button" onClick={() => onTurn?.(-90)} className="rounded px-2 py-1 text-stone-600 hover:bg-stone-100" title="Turn left">
              Left
            </button>
            <button type="button" onClick={() => onTurn?.(0, true)} className="rounded px-2 py-1 text-stone-600 hover:bg-stone-100" title="Reset view">
              Reset
            </button>
            <button type="button" onClick={() => onTurn?.(90)} className="rounded px-2 py-1 text-stone-600 hover:bg-stone-100" title="Turn right">
              Right
            </button>
          </div>
          <span className={`rounded px-2 py-1 text-xs font-bold ${evaluation.complete ? 'bg-emerald-50 text-emerald-700' : hasConfiguredTowers ? 'bg-red-50 text-red-700' : 'bg-stone-100 text-stone-600'}`}>
            {evaluation.complete ? 'Valid' : hasConfiguredTowers ? 'Needs fixes' : 'Add towers to begin'}
          </span>
        </div>
      </div>
      <svg viewBox={`0 0 ${viewWidth} ${viewHeight}`} className="h-[380px] w-full rounded bg-stone-50">
        <polygon
          points={points([
            [0, 0, 0],
            [backWidth, 0, 0],
            [backWidth, maxDepth, 0],
            [0, maxDepth, 0],
          ])}
          className="fill-stone-100 stroke-stone-300"
          strokeWidth="1"
        />
        <polygon
          points={points([
            [0, 0, 0],
            [backWidth, 0, 0],
            [backWidth, 0, maxCabinetHeight],
            [0, 0, maxCabinetHeight],
          ])}
          className="fill-white/75 stroke-stone-300"
          strokeWidth="1"
        />
        <polygon
          points={points([
            [0, 0, 0],
            [0, leftDepth, 0],
            [0, leftDepth, maxCabinetHeight],
            [0, 0, maxCabinetHeight],
          ])}
          className="fill-stone-100/75 stroke-stone-300"
          strokeWidth="1"
        />
        <polygon
          points={points([
            [backWidth, 0, 0],
            [backWidth, rightDepth, 0],
            [backWidth, rightDepth, maxCabinetHeight],
            [backWidth, 0, maxCabinetHeight],
          ])}
          className="fill-stone-100/75 stroke-stone-300"
          strokeWidth="1"
        />

        {runs.back.length > 0 && reachZones.map(renderFloorRect)}
        {leftSegments.map(({ module, start, length }) =>
          renderCabinet({
            id: `left-3d-${module.id}`,
            x: 0,
            y: start,
            width: closetDepth,
            depth: length,
            height: getDisplayHeight('left'),
            actualHeight: getWallHeight(room, 'left'),
            module,
            wall: 'left',
            label: `${module.label} ${formatInches(module.width)}`,
            color: 'stone',
          }),
        )}
        {rightSegments.map(({ module, start, length }) =>
          renderCabinet({
            id: `right-3d-${module.id}`,
            x: backWidth - closetDepth,
            y: start,
            width: closetDepth,
            depth: length,
            height: getDisplayHeight('right'),
            actualHeight: getWallHeight(room, 'right'),
            module,
            wall: 'right',
            label: `${module.label} ${formatInches(module.width)}`,
            color: 'stone',
          }),
        )}
        {backSegments.map(({ module, start, length }) =>
          renderCabinet({
            id: `back-3d-${module.id}`,
            x: start,
            y: 0,
            width: length,
            depth: closetDepth,
            height: getDisplayHeight('back'),
            actualHeight: getWallHeight(room, 'back'),
            module,
            wall: 'back',
            label: `${module.label} ${formatInches(module.width)}`,
          }),
        )}
      </svg>
      <div className="mt-2 text-xs font-bold text-stone-600">
        3D preview uses the same run lengths, corner offsets, and module order as the room plan.
      </div>
    </section>
  );
}

function ValidationPanel({ evaluation }) {
  return (
    <section className="rounded border border-stone-200 bg-white p-3">
      <h2 className="text-base font-bold text-stone-950">Validation</h2>
      <div className="mt-3 grid gap-2 text-sm font-semibold">
        {evaluation.blocking.length === 0 && <div className="rounded bg-emerald-50 px-3 py-2 text-emerald-700">All sizing and corner rules pass.</div>}
        {evaluation.blocking.map((warning) => (
          <div key={warning} className="rounded bg-red-50 px-3 py-2 text-red-700">
            {warning}
          </div>
        ))}
        {evaluation.warnings.map((warning) => (
          <div key={warning} className="rounded bg-amber-50 px-3 py-2 text-amber-700">
            {warning}
          </div>
        ))}
      </div>
    </section>
  );
}

function wallRunDimensions(room, wall, modules, length) {
  if (!modules?.length) return 'Empty';
  const facing = wall === 'left' || wall === 'leftReturn' ? [...modules].reverse() : modules;
  const heights = facing.map(module => towerHeight(module, getWallHeight(room, wall)));
  const width = formatInches(length) + ' wide';
  if (heights.every(height => height === heights[0])) return width + ' · ' + formatInches(heights[0]) + ' high';
  return width + ' · Tower heights (left to right): ' + heights.map(height => formatInches(height)).join(' / ');
}

function WallRunsSummary({ room, runs, evaluation }) {
  return (
    <section className="rounded border border-stone-200 bg-white p-3">
      <h2 className="text-base font-bold text-stone-950">Wall Run Dimensions</h2>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
        {Object.entries(evaluation.runLengths).map(([wall, length]) => (
          <React.Fragment key={wall}>
            <dt className="font-semibold text-stone-500">{wallLabels[wall]}</dt>
            <dd className="text-right font-bold text-stone-950">{wallRunDimensions(room, wall, runs[wall], length)}</dd>
          </React.Fragment>
        ))}
      </dl>
    </section>
  );
}

function buildWalkInMaterials(runs) {
  const allModules = Object.values(runs).flat();

  if (!allModules.length) {
    return [];
  }

  return [
    { label: 'Vertical panels', quantity: allModules.length + Object.values(runs).filter((modules) => modules.length > 0).length },
    { label: 'Toe kicks', quantity: allModules.length },
    { label: 'Wall runs', quantity: Object.values(runs).filter((modules) => modules.length > 0).length },
    { label: 'Towers', quantity: allModules.length },
  ];
}

function buildWalkInPlanUrl(room, corners, runs, extraParts = [], savedEstimate = null) {
  if (typeof window === 'undefined') {
    return '';
  }

  const url = new URL(window.location.href);
  url.searchParams.set('type', 'walk-in');
  url.searchParams.delete('estimate');
  url.searchParams.delete('quote');
  url.searchParams.set('plan', encodePlanPayload({ room, corners, runs, extraParts, ...(savedEstimate ? { savedEstimate } : {}) }));
  return url.toString();
}

function buildWalkInEstimateUrl(room, corners, runs, extraParts = [], savedEstimate = null, quoteId = '') {
  const url = new URL(buildWalkInPlanUrl(room, corners, runs, extraParts, savedEstimate));
  url.searchParams.set('estimate', '1');
  if (quoteId) url.searchParams.set('quote', quoteId);
  return url.toString();
}

function navigateInsideFrame(path) {
  if (typeof window === 'undefined') return;
  window.self.location.assign(new URL(path, window.self.location.href).toString());
}

function shouldShowEstimatePage() {
  if (typeof window === 'undefined') {
    return false;
  }

  return new URLSearchParams(window.location.search).get('estimate') === '1';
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

function getSavedQuoteIdFromUrl() {
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.search).get('quote') || '';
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

function getRequestedWalkInPlan() {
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

function WalkInEstimatePage({ setRoomName, room, corners, runs, evaluation, pricing, extraParts, savedEstimate }) {
  const [previewMode, setPreviewMode] = useState('plan');
  const planDrawingRef = useRef(null);
  const frontDrawingsRef = useRef(null);
  const [customer, setCustomer] = useState(getPlannerContact);
  const [hasKnownContact, setHasKnownContact] = useState(hasPlannerContact);
  const [submitStatus, setSubmitStatus] = useState(() => {
    const quoteId = getSavedQuoteIdFromUrl();
    return quoteId ? { state: 'success', message: '', quoteId } : { state: 'idle', message: '', quoteId: '' };
  });
  const parts = useMemo(() => buildDetailedWalkInParts(room, runs), [room, runs]);
  const addedPartRows = useMemo(() => extraParts.filter(item=>!item.pantryAuto).map((item) => ({ category: 'Added Parts', sku: item.sku, name: item.name || item.sku, quantity: item.quantity, details: `${item.width ? `${item.width}\" selection · ` : ''}${money(item.price)} each · ${money(item.price * item.quantity)} total` })), [extraParts]);
  const plannedWidths = useMemo(() => [...new Set(Object.values(runs).flat().map((module) => Number(module.width)))], [runs]);
  const planUrl = useMemo(() => buildWalkInPlanUrl(room, corners, runs, extraParts), [room, corners, runs, extraParts]);
  const catalogMessages = pricing.catalogWarnings || [];
  const displayedPrice = Number(savedEstimate?.estimatedPrice) || pricing.estimatedPrice;
  const wallPrices = savedEstimate?.wallPrices ??
    (displayedPrice === pricing.estimatedPrice ? wallPricesFromSummaries(pricing.wallSummaries) : {});
  useEffect(() => {
    catalogMessages.forEach((message) => reportUserVisibleError({ message, planner: 'walk-in', action: 'catalog availability' }));
  }, [catalogMessages]);
  const submitForVerification = async (event) => {
    event.preventDefault();
    const quantityError = validateExtraPartQuantities(extraParts);
    if (quantityError) {
      setSubmitStatus({ state: 'error', message: quantityError });
      return;
    }
    if (!pricing.catalogSupported) {
      setSubmitStatus({ state: 'error', message: 'This layout is not available for online saving yet.' });
      return;
    }

    setSubmitStatus({ state: 'loading', message: 'Saving plan to your account...' });

    try {
      const drawingEntries = [
        ['Plan View', planDrawingRef.current?.querySelector('svg')],
        ...[...(frontDrawingsRef.current?.querySelectorAll('svg') || [])].map((svg, index) => [svg.dataset.drawingTitle || `Wall Elevation ${index + 1}`, svg]),
      ];
      const savedDrawings = drawingEntries.filter(([, svg]) => svg).map(([title, svg]) => ({
        title,
        dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serializeSvgWithInlineStyles(svg))}`,
      }));
      const modules = Object.entries(runs).flatMap(([wall, wallModules]) =>
        wallModules.map((module, index) => ({
          wall,
          index,
          code: getWalkInProductCode(module, module.height),
          height: module.height,
          ...(module.additions ? {additions:module.additions} : {}),
          ...(module.code==='PN' && module.pantry ? {pantry:module.pantry} : {}),
          width: module.width,
          label: module.label,
        })),
      );
      const response = await fetch('/api/quote-requests', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          utmParameters: captureQuoteUtm(),
          planType: 'walk-in',
          customer,
          roomName: room.roomName || '',
          room,
          corners,
          runs,
          materials: [...parts.map(({ category, sku, name, quantity, details }) => ({ category, sku, name, quantity, details })), ...extraParts.filter(item=>!item.pantryAuto).map((item) => ({ category: 'Added parts', sku: item.sku, name: item.name, quantity: item.quantity, details: `${item.width ? `${item.width}\" · ` : ''}${money(item.price)} each` }))],
          extraParts,
          drawings: savedDrawings,
          modules,
          estimatedPrice: pricing.estimatedPrice,
          signature: pricing.signature,
          planUrl: buildWalkInPlanUrl(room, corners, runs, extraParts, walkInEstimate(pricing)),
          wallSummaries: pricing.wallSummaries,
          internalType: 'walk-in estimate verification',
        }),
      });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.error || 'Unable to save estimate');
      }
      startPlanSnapshot(payload.preview);

      trackPlannerEvent('plan_saved');

      setSubmitStatus({
        state: 'success',
        message: '',
        quoteId: payload.quoteId,
      });
      rememberPlannerContact(customer);
      setHasKnownContact(true);
      persistSavedPlanReference(buildWalkInEstimateUrl(room, corners, runs, extraParts, walkInEstimate(pricing)), payload.quoteId);
    } catch (error) {
      reportUserVisibleError({ message: error.message, planner: 'walk-in', action: 'save estimate detail' });
      setSubmitStatus({
        state: 'error',
        message: error.message,
      });
    }
  };

  return (
    <main className="print-flow min-h-screen bg-brand-ui p-2 text-brand-black sm:p-4">
      <div className="mx-auto grid max-w-6xl gap-4">
        <PrintablePlanReference roomName={room.roomName} quoteId={submitStatus.quoteId} planType="Walk-in saved plan" />
        <header className="rounded border border-stone-200 bg-white p-3 sm:p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase text-brand-orange">Closets Warehouse</p>
              <h1 className="text-xl font-bold text-stone-950 sm:text-2xl">Walk-in Estimate Detail</h1>
              <p className="mt-1 text-sm font-semibold text-stone-600">Saved room plan, visual review, and exact build parts for verification.</p>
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
            <a href="/walkin.html?type=walk-in" className="rounded border border-stone-300 px-3 py-2 text-sm font-bold text-stone-700 hover:bg-stone-50">Start new walk-in</a>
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
                <TopDownPlan room={room} runs={runs} corners={corners} evaluation={evaluation} />
              </div>
              <div className={`print-hide ${previewMode === '3d' ? '' : 'hidden'}`}>
                <WalkIn3DPreview room={room} runs={runs} corners={corners} evaluation={evaluation} />
              </div>
            </section>
            <div ref={frontDrawingsRef} data-saved-plan-drawing="Wall Elevations">
              <WalkInFrontViews room={room} runs={runs} wallPrices={wallPrices} />
            </div>
            <AvailableProducts kits={pricing.wallSummaries.map(s=>s.match)} parts={extraParts} />
            <AddedPartsSection items={addedPartsSummary(extraParts)} plannedWidths={plannedWidths} />
            <PartsList parts={buildPickList([...parts, ...addedPartRows])} />
          </div>

          <aside className="order-first grid min-w-0 gap-3 self-start">
            <form className="print-hide rounded border border-stone-200 bg-white p-4" onSubmit={submitForVerification}>
              <h2 className="text-base font-bold text-stone-950">Save Plan</h2>
              {submitStatus.state === 'success' ? (
                <div className="mt-3">
                  <SavedPlanActions roomName={room.roomName} quoteId={submitStatus.quoteId} />
                </div>
              ) : (
                <>
                  <p className="mt-1 text-sm font-semibold text-stone-600">Save this plan to your customer account for follow-up.</p>
                  <PlanDetailsFields customer={customer} setCustomer={setCustomer} hasKnownContact={hasKnownContact} roomName={room.roomName || ''} setRoomName={setRoomName} />
                  <button type="submit" disabled={submitStatus.state === 'loading'} className="mt-3 w-full rounded bg-stone-950 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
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
              <h2 className="text-base font-bold text-stone-950">Room</h2>
              <p className="mt-1 text-xs font-semibold text-stone-500">
                Back-left: {corners.backLeft === 'back' ? 'back wall wins' : 'left wall wins'} / Back-right: {corners.backRight === 'back' ? 'back wall wins' : 'right wall wins'}
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <dt className="font-semibold text-stone-500">Back</dt>
                <dd className="text-right font-bold">{formatInches(room.backWidth)}</dd>
                <dt className="font-semibold text-stone-500">Left</dt>
                <dd className="text-right font-bold">{formatInches(room.leftDepth)}</dd>
                <dt className="font-semibold text-stone-500">Right</dt>
                <dd className="text-right font-bold">{formatInches(room.rightDepth)}</dd>
                <dt className="font-semibold text-stone-500">Opening</dt>
                <dd className="text-right font-bold">{formatInches(room.openingWidth)}</dd>
              </dl>
            </section>
            <section className="rounded border border-stone-200 bg-white p-4">
              <h2 className="text-base font-bold text-stone-950">Wall Runs</h2>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                {Object.entries(evaluation.runLengths).map(([wall, length]) => (
                  <React.Fragment key={wall}>
                    <dt className="font-semibold text-stone-500">{wallLabels[wall]}</dt>
                    <dd className="text-right font-bold text-stone-950">{wallRunDimensions(room, wall, runs[wall], length)}</dd>
                  </React.Fragment>
                ))}
              </dl>
            </section>
            <section className="rounded border border-stone-200 bg-white p-4">
              <h2 className="text-base font-bold text-stone-950">Configurations</h2>
              <div className="mt-2 grid gap-2 text-sm font-semibold text-stone-700">
                {planWalls.map((wall) => (
                  <div key={wall} className="rounded bg-stone-50 px-2 py-1.5">
                    <div className="font-bold text-stone-950">{wallLabels[wall]}</div>
                    <div>{runs[wall].length ? (wall==='left'||wall==='leftReturn' ? [...runs[wall]].reverse() : runs[wall]).map((module) => `${getWalkInLayoutCode(module, getWallHeight(room, wall))} ${module.width}"`).join(', ') : '-'}</div>
                  </div>
                ))}
              </div>
            </section>
          </aside>
        </section>
      </div>
    </main>
  );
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

function AddPartsCard({ items, onChange, plannedWidths, priceUnlocked }) {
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
  const [type, setType] = useState('shelf');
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
  const unitPrice = (Number(selectedProduct?.price) || 0) + (bracket ? bridgeBracketQuantity * (Number(bracket.price) || 0) : 0);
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
    <section className="mt-3 rounded border border-stone-200 bg-white p-3">
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="flex w-full items-center justify-between rounded bg-brand-orange px-3 py-2 text-left text-sm font-bold text-white">
        <span>Add Parts</span><span>{open ? '−' : '+'}</span>
      </button>
      {open && <div className="mt-3 grid gap-3">
        <p className="text-xs font-semibold text-stone-600">Add loose shelves, rod kits, filler panels, corner bridges, shelf pins, Rafix hardware, or drawer kits without changing the tower layout.</p>
        <label className="grid gap-1 text-xs font-bold text-stone-600">Part
          <select value={type} onChange={(event) => changeType(event.target.value)} className="rounded border border-stone-300 bg-white px-2 py-2 text-sm text-stone-900">
            {Object.entries(options).filter(([value]) => value !== 'bridge').map(([value, option]) => <option key={value} value={value}>{option.label}</option>)}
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
        <div className="flex items-center justify-between gap-2 text-xs font-bold text-stone-600"><span>{selectedSku}</span><span>{available ? (priceUnlocked ? `${money(unitPrice)} each` : 'Price included after contact') : catalogReady ? 'Not available' : 'Checking availability...'}</span></div>
        {!widthMatchesPlan && <p className="rounded border border-amber-300 bg-amber-50 px-2 py-2 text-xs font-bold text-amber-800">Warning: this plan has no {width}&quot; tower bay. This part may not fit the planned closet; confirm the installation location before purchasing.</p>}
        {!validQuantity && <p role="alert" className="text-xs font-bold text-red-700">Enter a positive whole number. Each added part can have a total quantity of up to {quantityLimit}.</p>}
          <button type="button" onClick={addItem} disabled={!available || !validQuantity} className="rounded bg-stone-950 px-3 py-2 text-sm font-bold text-white disabled:bg-stone-300">Add to plan</button>
        {items.length > 0 && <div className="grid gap-1 border-t border-stone-200 pt-2">
          {items.filter((item) => item.type !== 'bridgeKitBracket').map((item) => <div key={`${item.type}-${item.width}`} className="flex flex-wrap items-center justify-between gap-2 rounded bg-stone-50 px-2 py-1.5 text-xs">
            <span className="font-semibold text-stone-700">{options[item.type].label}{item.width ? ` — ${item.width}\"` : ''}</span>
            <span className="font-bold text-stone-950">Qty {item.quantity}{priceUnlocked ? ` · ${money(item.price * item.quantity + (item.type === 'bridgeKit'
              ? items.filter((part) => part.type === 'bridgeKitBracket').reduce((total, part) => total + part.price * part.quantity, 0)
              : 0))}` : ''}</span>
            <button type="button" onClick={() => onChange((current) => current.filter((candidate) => candidate !== item && !(item.type === 'bridgeKit' && candidate.type === 'bridgeKitBracket')))} className="font-bold text-red-700">Remove</button>
            {item.width > 0 && !plannedWidths.includes(item.width) && <span className="w-full text-[11px] font-bold text-amber-800">No matching {item.width}&quot; tower bay in this plan.</span>}
          </div>)}
        </div>}
      </div>}
    </section>
  );
}

function SummaryPanel({ pantryOnly,manualParts, setRoomName, room, corners, runs, evaluation, pricing, extraParts, setExtraParts, isCatalogReady }) {
  const [customer, setCustomer] = useState(getPlannerContact);
  const [hasKnownContact, setHasKnownContact] = useState(hasPlannerContact);
  const [priceUnlocked, setPriceUnlocked] = useState(false);
  const [submitStatus, setSubmitStatus] = useState({ state: 'idle', message: '' });
  const planSignature = JSON.stringify({ room, corners, runs, extraParts });
  useEffect(() => {
    setPriceUnlocked(false);
    setSubmitStatus({ state: 'idle', message: '' });
  }, [planSignature]);
  const materials = useMemo(() => buildDetailedWalkInParts(room, runs), [room, runs]);
  const wallProductMatches = pricing.wallSummaries.filter((summary) => summary.match);
  const shouldShowProductLinks = evaluation.complete && pricing.allConfiguredWallsMatched;
  const catalogMessages = pricing.catalogWarnings || [];
  const canVerifyEstimate = Boolean(evaluation.complete && isCatalogReady && pricing.catalogSupported);
  const savedEstimate = walkInEstimate(pricing);
  useEffect(() => {
    catalogMessages.forEach((message) => reportUserVisibleError({ message, planner: 'walk-in', action: 'catalog availability' }));
  }, [catalogMessages]);

  const submitForVerification = async (event) => {
    event.preventDefault();
    const quantityError = validateExtraPartQuantities(extraParts);
    if (quantityError) {
      setSubmitStatus({ state: 'error', message: quantityError });
      return;
    }
    if (!pricing.catalogSupported) {
      setSubmitStatus({ state: 'error', message: 'This layout is not available for online verification yet.' });
      return;
    }

    setSubmitStatus({ state: 'loading', message: 'Submitting for verification...' });

    try {
      const modules = Object.entries(runs).flatMap(([wall, wallModules]) =>
        wallModules.map((module, index) => ({
          wall,
          index,
          code: getWalkInProductCode(module, module.height),
          height: module.height,
          ...(module.additions ? {additions:module.additions} : {}),
          ...(module.code==='PN' && module.pantry ? {pantry:module.pantry} : {}),
          width: module.width,
          label: module.label,
        })),
      );
      const response = await fetch('/api/quote-requests', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          utmParameters: captureQuoteUtm(),
          planType: 'walk-in',
          customer,
          roomName: room.roomName || '',
          room,
          corners,
          runs,
          materials: [...materials, ...extraParts.filter(item=>!item.pantryAuto).map((item) => ({ category: 'Added parts', sku: item.sku, name: item.name, quantity: item.quantity, details: `${item.width ? `${item.width}\" · ` : ''}${money(item.price)} each` }))],
          extraParts,
          modules,
          estimatedPrice: pricing.estimatedPrice,
          signature: pricing.signature,
          planUrl: buildWalkInEstimateUrl(room, corners, runs, extraParts, savedEstimate),
          wallSummaries: pricing.wallSummaries,
          internalType: 'walk-in estimate verification',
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
      setHasKnownContact(true);
      setPriceUnlocked(true);
    } catch (error) {
      reportUserVisibleError({ message: error.message, planner: 'walk-in', action: 'submit verification request' });
      setSubmitStatus({
        state: 'error',
        message: error.message,
      });
    }
  };

  return (
    <section className="rounded border border-stone-200 bg-white p-3">
      <h2 className="text-base font-bold text-stone-950">Price & Next Step</h2>

      {priceUnlocked && shouldShowProductLinks && (
        <div className="mt-3 rounded border border-emerald-200 bg-emerald-50 p-3">
          <div className="text-xs font-bold uppercase text-emerald-700">Existing products found</div>
          <p className="mt-1 text-sm font-semibold text-stone-700">Each configured wall run matches a standard product. Purchase the kit and any added parts separately below.</p>
          <p className="mt-2 text-lg font-bold text-emerald-800">{money(pricing.estimatedPrice)} estimated total</p>
          {pricing.extraPartsPrice > 0 && <p className="text-xs font-bold text-emerald-700">Kits {money(pricing.basePrice)} + parts {money(pricing.extraPartsPrice)}</p>}
          <div className="mt-3 grid gap-2">
            {wallProductMatches.map((summary) => (
              <a key={summary.wall} href={summary.match.productUrl} target="_blank" rel="noopener noreferrer" className="rounded bg-brand-orange px-3 py-2 text-sm font-bold text-white hover:bg-orange-700">
                {wallLabels[summary.wall]}: {summary.match.title} {summary.match.price > 0 ? `- ${money(summary.match.price)}` : ''}
              </a>
            ))}
            {extraParts.filter(item => item.productUrl).map((item) => (
              <a key={`${item.sku}-${item.width}-${Boolean(item.pantryAuto)}`} href={item.productUrl} target="_blank" rel="noopener noreferrer" className="rounded border border-brand-orange bg-white px-3 py-2 text-sm font-bold text-brand-orange">
                Part: {item.name || item.sku} - {money(item.price)}
              </a>
            ))}
            <button
              type="button"
              onClick={() => navigateInsideFrame(buildWalkInEstimateUrl(room, corners, runs, extraParts, savedEstimate, submitStatus.quoteId))}
              className="rounded bg-stone-950 px-3 py-2 text-sm font-bold text-white"
            >
              View saved plan
            </button>
          </div>
        </div>
      )}

      {priceUnlocked && !shouldShowProductLinks && <AvailableProducts kits={wallProductMatches.map(s=>s.match)} parts={extraParts} />}
      {priceUnlocked && !shouldShowProductLinks && (
        <div className="mt-3 rounded border border-stone-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold uppercase text-stone-500">Estimated walk-in price</div>
              <div className="text-xl font-bold text-stone-950">{!isCatalogReady ? 'Checking availability...' : pricing.catalogSupported && money(pricing.estimatedPrice) ? money(pricing.estimatedPrice) : 'Not available yet'}</div>
            </div>
            <button
              type="button"
              disabled={!canVerifyEstimate}
              onClick={() => navigateInsideFrame(buildWalkInEstimateUrl(room, corners, runs, extraParts, savedEstimate, submitStatus.quoteId))}
              className="rounded bg-stone-950 px-3 py-2 text-sm font-bold text-white disabled:bg-stone-300"
            >
              View saved plan
            </button>
          </div>
          <div className="mt-3 grid gap-1 text-xs">
            {pricing.wallSummaries.map((summary) => (
              <div key={summary.wall} className="flex justify-between rounded bg-stone-50 px-2 py-1.5">
                <span className="font-semibold text-stone-600">{wallLabels[summary.wall]}</span>
                <span className="font-bold text-stone-950">{summary.modules.length ? (summary.supported ? money(summary.estimate) : 'Not available yet') : '-'}</span>
              </div>
            ))}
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

        </div>
      )}
      {pantryOnly ? <PantryOptions items={manualParts} onChange={setExtraParts} /> : <AddPartsCard items={manualParts} onChange={setExtraParts} plannedWidths={[...new Set(Object.values(runs).flat().map((module) => Number(module.width)))]} priceUnlocked={priceUnlocked} />}
      {!priceUnlocked && (
        <form className="mt-3 rounded border border-stone-200 bg-white p-3" onSubmit={submitForVerification}>
          <h3 className="text-sm font-bold text-stone-950">Save your plan and see the price</h3>
          <p className="mt-1 text-xs font-semibold text-stone-600">Name this room and save your plan to see the price. Your contact details are reused for this browser session.</p>
                  <PlanDetailsFields customer={customer} setCustomer={setCustomer} hasKnownContact={hasKnownContact} roomName={room.roomName || ''} setRoomName={setRoomName} />
          <button type="submit" disabled={submitStatus.state === 'loading' || !canVerifyEstimate} className="mt-3 w-full rounded bg-brand-orange px-3 py-2 text-sm font-bold text-white disabled:bg-stone-300">
            {submitStatus.state === 'loading' ? 'Saving plan...' : 'Save plan & see price'}
          </button>
          {submitStatus.state === 'error' && <p className="mt-2 rounded bg-red-100 px-2 py-1.5 text-xs font-bold text-red-700">{submitStatus.message}</p>}
        </form>
      )}

    </section>
  );
}

// Derive the visible configuration without destroying the original when switching heights.
function modulesForHeight(modules, wallHeight) {
  return modules.map(stored => {
    const height = stored.heightOverride || wallHeight;
    const {pantry, additions, ...base} = stored;
    const module = {...base, height, ...(height === 72 ? {pantry} : {additions})};
    if (height === 72) return { ...module, code: 'PN', label: pantryConfig.label };
    if (module.code === 'PN' || !getWalkInWidthOptions(module.code).includes(Number(module.width))) {
      return { ...module, code: 'SHELF', label: 'Shelf Tower' };
    }
    return module;
  });
}

function newWalkPantry(width) {
  return {...createModule('PN'),width,pantry:emptyPantry()};
}

function WalkInPlanner() {
  const requestedPlan = useMemo(() => getRequestedWalkInPlan(), []);
  const initializedWalls = useRef(new Set(requestedPlan ? planWalls.filter(w=>!w.endsWith("Return") || requestedPlan.runs?.[w]?.length) : []));
  const requestedEstimatePage = useMemo(shouldShowEstimatePage, []);
  const initialHeight = !requestedPlan && new URLSearchParams(window.location.search).get('pantry') === '1' ? 72 : 96;
  const defaultRoom = {
    backWidth: 96,
    leftDepth: 72,
    rightDepth: 72,
    openingWidth: 30,
    openingLeft: 33,
    openingRight: 33,
    ceilingHeight: 108,
    backHeight: initialHeight,
    leftHeight: initialHeight,
    rightHeight: initialHeight,
  };
  const [room, setRoom] = useState({ ...defaultRoom, ...(requestedPlan?.room || {}) });
  const setRoomName = (roomName) => setRoom((current) => ({ ...current, roomName }));
  const [corners, setCorners] = useState({ backLeft: 'back', backRight: 'back', entranceLeft: 'left', entranceRight: 'right', ...(requestedPlan?.corners || {}) });
  const [focusedWall,setFocusedWall] = useState(() => ['back', ...planWalls].find(w => requestedPlan?.runs?.[w]?.length) || 'back');
  const [selectedBays,setSelectedBays] = useState({});
  const [viewMode, setViewMode] = useState('plan');
  const [roomCaptured, setRoomCaptured] = useState(Boolean(requestedPlan));
  const [rawRuns, setRuns] = useState({
    back: [],
    left: [],
    right: [],
    leftReturn: [],
    rightReturn: [],
    ...Object.fromEntries(Object.entries(requestedPlan?.runs || {}).map(([wall, modules]) =>
      [wall, modules.map((m, i) => ({...m, id: m.id || `saved-${wall}-${i}`}))])),
  });
  const runs = useMemo(() => Object.fromEntries(planWalls.map(wall =>
    [wall, modulesForHeight(rawRuns[wall] || [], getWallHeight(room, wall))]
  )), [room, rawRuns]);
  const [enabledWalls, setEnabledWalls] = useState({
    leftReturn: Boolean(requestedPlan?.runs?.leftReturn?.length),
    rightReturn: Boolean(requestedPlan?.runs?.rightReturn?.length),
  });
  const [productCatalog, setProductCatalog] = useState([]);
  const [manualParts, setExtraParts] = useState(() => Array.isArray(requestedPlan?.extraParts) ? requestedPlan.extraParts.filter(item=>!item.pantryAuto && !(item.sku==='TKK-21-5-W' && item.name==='21″ toe kick kit')) : []);
  const {extraParts, pantryReady} = usePantryParts(useMemo(()=>Object.values(runs).flat(),[runs]),manualParts);
  const [catalogReady, setCatalogReady] = useState(false);
  const evaluation = useMemo(() => evaluatePlan(room, corners, runs), [room, corners, runs]);
  const roomEvaluation = useMemo(() => evaluateRoomStep(room), [room]);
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
  const pricing = useMemo(() => {
    const wallSummaries = planWalls.map((wall) => {
      const modules = runs[wall] || [];
      const height = modules[0]?.height || getWallHeight(room, wall);
      const mixed = modules.some(m=>m.height!==height);
      const towerSpecs = getWallTowerSpecs(room, wall, modules);
      const signature = mixed ? modules.map(m=>m.code+m.width+'@'+m.height).join('-') : modules.length ? buildMatchSignature(height, towerSpecs) : '';
      const match = signature ? productBySignature.get(signature) || null : null;
      const coverage = getLiveWallProductCoverage(modules, height, productCatalog);
      const supported = Boolean(!modules.length || match || coverage.missing.length === 0);
      const estimate = match?.price || calculateWallEstimate(modules, height, productCatalog);

      return {
        wall,
        height,
        modules,
        towerSpecs,
        signature,
        match,
        estimate,
        supported,
        missingProducts: supported ? [] : coverage.missing,
      };
    });
    const configuredWalls = wallSummaries.filter((summary) => summary.modules.length > 0);
    const allConfiguredWallsMatched = configuredWalls.length > 0 && configuredWalls.every((summary) => summary.match?.productUrl);
    const catalogSupported = pantryReady && wallSummaries.every((summary) => summary.supported);
    const catalogWarnings =
      catalogReady && !catalogSupported
        ? wallSummaries.flatMap((summary) =>
            summary.missingProducts.map((moduleName) => `${wallLabels[summary.wall]} ${moduleName} is not available for online quoting yet.`),
          )
        : [];
    if (!pantryReady) catalogWarnings.push('Checking pantry part prices. If unavailable, refresh before saving.');
    const basePrice = wallSummaries.reduce((total, summary) => total + (summary.match?.price || summary.estimate || 0), 0);
    const extraPartsPrice = extraParts.reduce((total, item) => total + (Number(item.price) || 0) * (Number(item.quantity) || 0), 0);
    const estimatedPrice = catalogSupported ? Number((basePrice + extraPartsPrice).toFixed(2)) : 0;

    return {
      wallSummaries,
      allConfiguredWallsMatched,
      catalogSupported,
      catalogWarnings,
      estimatedPrice,
      basePrice,
      extraPartsPrice,
      signature: wallSummaries.map((summary) => `${summary.wall}:${summary.signature || 'empty'}`).join('|'),
    };
  }, [pantryReady, catalogReady, extraParts, productCatalog, productBySignature, room, runs]);

  useEffect(() => {
    let cancelled = false;

    async function loadCatalog() {
      try {
        const response = await fetch('/api/kits');
        const payload = await response.json();

        if (!response.ok) {
          throw new Error(payload.error || 'Unable to load product catalog');
        }

        const products = (payload.records || []).map(kitRecordToProduct).filter(Boolean);

        if (!cancelled) {
          setProductCatalog(products);
          setCatalogReady(true);
        }
      } catch {
        if (!cancelled) {
          reportUserVisibleError({ message: 'Unable to load product catalog', planner: 'walk-in', action: 'load product catalog' });
          setProductCatalog([]);
          setCatalogReady(true);
        }
      }
    }

    loadCatalog();

    return () => {
      cancelled = true;
    };
  }, []);

  if (requestedEstimatePage && requestedPlan) {
    return (
      <WalkInEstimatePage
        setRoomName={setRoomName}
        room={room}
        corners={corners}
        runs={runs}
        evaluation={evaluation}
        pricing={pricing}
        extraParts={extraParts}
        savedEstimate={requestedPlan?.savedEstimate}
      />
    );
  }

  const changeTowerHeight = (wall, id, height) => {
    const selected = runs[wall].find(m => m.id === id);
    if (!selected || selected.height === height || height >= room.ceilingHeight) return;
    setSelectedBays(current => ({...current, [wall]:id}));
    setRuns(current => ({...current, [wall]:current[wall].map(m => {
      if (m.id !== id) return m;
      const code = selected.code === 'PN' ? m.previousConfig || 'SHELF' : selected.code;
      return {...m, heightOverride:height, height, previousConfig:code, code:height===72?'PN':code,
        label:height===72 ? pantryConfig.label : towerNames[code] || 'Shelf Tower',
        ...partsForTowerHeight(selected, height)};
    })}));
  };

  const changeWallType = (wall,id,config) => {
    setRuns(current=>({...current,[wall]:current[wall].map(m=>
      m.id===id && getWalkInWidthOptions(config.code).includes(Number(m.width))
        ? {...m,code:config.code,label:config.label} : m)}));
  };

  const addModule = (code, wall = 'back') => {
    const choices = code === 'PN' ? [pantryConfig] : moduleConfigs;
    if (!choices.some(config => config.code === code)) return;
    if (wall === 'leftReturn' || wall === 'rightReturn') {
      setEnabledWalls((current) => ({ ...current, [wall]: true }));
    }
    const added=createModule(code);
    if (code!=='PN' && getWallHeight(room,wall)===72) added.heightOverride=runs[wall].find(m=>m.height>72)?.height || 84;
    setSelectedBays(prev=>({...prev,[wall]:added.id}));
    setRuns((current) => ({
      ...current,
      [wall]: [...current[wall], added],
    }));
  };

  const toggleReturnWall = (wall) => {
    setEnabledWalls((current) => ({ ...current, [wall]: !current[wall] }));
    if (enabledWalls[wall]) {
      setRuns((current) => ({ ...current, [wall]: [] }));
      setCorners((current) => ({
        ...current,
        ...(wall === 'leftReturn' ? { entranceLeft: 'left' } : { entranceRight: 'right' }),
      }));
    }
  };

  const removeModule = (wall, id) => {
    setRuns((current) => ({
      ...current,
      [wall]: current[wall].filter((module) => module.id !== id),
    }));
  };

  const updateWidth = (wall, id, width) => {
    setRuns((current) => ({
      ...current,
      [wall]: current[wall].map((module) => {
        if (module.id !== id) {
          return module;
        }

        const widthOptions = getWalkInWidthOptions(modulesForHeight([module], getWallHeight(room, wall))[0].code);
        const nextWidth = widthOptions.includes(Number(width)) ? Number(width) : widthOptions[0];
        return { ...module, width: nextWidth };
      }),
    }));
  };

  const moveModule = (wall, index, direction) => {
    setRuns((current) => {
      const nextIndex = index + direction;
      const wallModules = current[wall];

      if (nextIndex < 0 || nextIndex >= wallModules.length) {
        return current;
      }

      const nextWallModules = [...wallModules];
      const [module] = nextWallModules.splice(index, 1);
      nextWallModules.splice(nextIndex, 0, module);

      return {
        ...current,
        [wall]: nextWallModules,
      };
    });
  };

  const editRoom = () => {
    setRoomCaptured(false);
    window.requestAnimationFrame(() => window.scrollTo({top:0,behavior:'smooth'}));
  };
  const visibleWalls = planWalls.filter(wall=>!wall.endsWith('Return') || enabledWalls[wall]);
  const pantryWalls = visibleWalls.filter(wall=>getWallHeight(room,wall)===72);
  const hasPantry = pantryWalls.length>0;
  const currentWall = visibleWalls.includes(focusedWall) ? focusedWall : visibleWalls[0];
  const returnOptions = (
            <div className="mb-3 rounded border border-orange-200 bg-orange-50 p-3">
              <div className="text-xs font-bold uppercase text-stone-600">Return Wall Closets</div>
              <p className="mt-1 text-xs font-semibold text-stone-600">Enable a return run here at any time, then choose whether the side or return wins the entrance corner.</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => toggleReturnWall('leftReturn')}
                  aria-pressed={enabledWalls.leftReturn}
                  className={`rounded border px-3 py-2 text-sm font-bold ${enabledWalls.leftReturn ? 'border-brand-orange bg-white text-brand-orange' : 'border-stone-300 bg-white text-stone-700'}`}
                >
                  {enabledWalls.leftReturn ? 'Remove left return wall closet' : 'Add left return wall closet'}
                </button>
                <button
                  type="button"
                  onClick={() => toggleReturnWall('rightReturn')}
                  aria-pressed={enabledWalls.rightReturn}
                  className={`rounded border px-3 py-2 text-sm font-bold ${enabledWalls.rightReturn ? 'border-brand-orange bg-white text-brand-orange' : 'border-stone-300 bg-white text-stone-700'}`}
                >
                  {enabledWalls.rightReturn ? 'Remove right return wall closet' : 'Add right return wall closet'}
                </button>
              </div>
              {(enabledWalls.leftReturn || enabledWalls.rightReturn) && (
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {enabledWalls.leftReturn && <ReturnCornerToggle side="left" value={corners.entranceLeft} onChange={(value) => setCorners((current) => ({ ...current, entranceLeft: value }))} />}
                  {enabledWalls.rightReturn && <ReturnCornerToggle side="right" value={corners.entranceRight} onChange={(value) => setCorners((current) => ({ ...current, entranceRight: value }))} />}
                </div>
              )}
            </div>
  );
  if (!roomCaptured) {
    return (
      <RoomCaptureStep
        room={room}
        setRoom={setRoom}
        corners={corners}
        setCorners={setCorners}
        enabledWalls={enabledWalls}
        onToggleWall={toggleReturnWall}
        roomEvaluation={roomEvaluation}
        onContinue={() => {
          trackPlannerEvent('reach_configration');
          const pantryWalls = planWalls.filter(w => getWallHeight(room,w)===72 && (!w.endsWith('Return') || enabledWalls[w]));
          const fresh = pantryWalls.filter(w => !initializedWalls.current.has(w));
          fresh.forEach(w => initializedWalls.current.add(w));
          setRuns(current=>{
            const next={...current};
            const usable=getUsableLengths(room,corners);
            for(const wall of pantryWalls){
              if(fresh.includes(wall) && !current[wall].length) next[wall]=fitPantry(usable[wall]).map(newWalkPantry);
              else next[wall]=current[wall].map(m=>m.code==='PN'||m.pantry?m:{...m,pantry:emptyPantry()});
            }
            return next;
          });
          setViewMode('plan');
          setRoomCaptured(true);
          window.requestAnimationFrame(() => {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          });
        }}
      />
    );
  }

  return (
    <main className="app-shell bg-brand-ui text-brand-black">
      <header className="flex min-h-16 flex-col items-stretch justify-center gap-2 border-b border-stone-200 bg-white px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-4">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-stone-950">{['left', 'back', 'right'].every(wall => getWallHeight(room, wall) === 72) ? 'Walk-in Pantry / Short Closet' : 'Walk-in Shape Planner'}</h1>
          <p className="text-xs font-semibold text-stone-500">Left, back, and right wall layout</p>
        </div>
        <div className="flex flex-wrap justify-start gap-2 sm:justify-end">
          <MeasurementGuide compact />
          <ConsultationCta compact />
        </div>
      </header>
      <section className="app-workspace mx-auto grid w-full max-w-7xl min-w-0 gap-0">
        <section className="min-w-0 bg-white p-3 sm:p-4">
          <div className="mb-3">
            <RoomDisclosure active={hasPantry} summary={formatInches(room.backWidth)+' back · '+formatInches(room.openingWidth)+' opening'} onEdit={editRoom}>
              <RoomSummaryBar room={room} corners={corners} onEdit={editRoom} />
            </RoomDisclosure>
          </div>
          <div className="mb-3 flex flex-wrap items-center justify-center gap-1">
            {[
              ['plan','Front view'], ['floor','Floor plan'],
              ['3d', 'View in 3D'],
            ].map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                aria-pressed={viewMode === mode}
                className={`min-h-11 rounded border px-2 py-2 text-xs font-bold sm:text-sm ${
                  viewMode === mode ? 'border-brand-orange bg-orange-50 text-brand-orange' : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {viewMode==='plan' ? null : viewMode!=='3d' ? (
            <>
              <p className="mb-2 text-sm">Select a tower to edit its wall.</p>
              <TopDownPlan room={room} runs={runs} corners={corners} evaluation={evaluation}
                onPickBay={(wall,id)=>{
                  setFocusedWall(wall);
                  setSelectedBays(prev=>({...prev,[wall]:id}));
                  setViewMode('plan');
                }} />
            </>
          ) : (
            <WalkIn3DPreview room={room} runs={runs} corners={corners} evaluation={evaluation} />
          )}
          <section className="mt-2 min-w-0">
            {viewMode==='plan' && <div className="mb-2 flex flex-wrap justify-center gap-1" role="group" aria-label="Select wall">
              {visibleWalls.map(wall=><button key={wall} type="button" aria-pressed={wall===currentWall}
                onClick={()=>setFocusedWall(wall)} className={'min-h-11 rounded border px-3 text-xs font-bold '+(currentWall===wall?'bg-stone-900 text-white':'border-stone-300')}>{wallLabels[wall]}</button>)}
            </div>}
            <div className="grid gap-3">
              {visibleWalls.map((wall) => (
                <div key={wall} className="min-w-0" hidden={viewMode!=='plan'||currentWall!==wall}>
                <WallRunEditor onHeight={(id,height)=>changeTowerHeight(wall,id,height)}
                  ceiling={room.ceilingHeight} opening={room.openingWidth}
                  selectedBay={selectedBays[wall]} selectBay={id=>setSelectedBays(prev=>({...prev,[wall]:id}))}
                  wall={wall}
                  onPantry={next=>setRuns(current=>({...current,[wall]:next}))}
                  wallHeight={getWallHeight(room, wall)}
                  alignment={getWallAlignment(room, wall)}
                  onAlign={(side) => setRoom((current) => ({
                    ...current, wallAlignments: { ...current.wallAlignments, [wall]: side },
                  }))}
                  usableLength={evaluation.usable[wall]}
                  rawLength={wall === 'back' ? room.backWidth : wall === 'left' ? room.leftDepth : wall === 'right' ? room.rightDepth : wall === 'leftReturn' ? room.openingLeft : room.openingRight}
                  modules={runs[wall]}
                  room={room} corners={corners} onType={changeWallType}
                  onAdd={addModule}
                  onDropModule={addModule}
                  onRemove={removeModule}
                  onMove={moveModule}
                  onWidthChange={updateWidth}
                  productBySignature={productBySignature}
                  productCatalog={productCatalog}
                  isCatalogReady={catalogReady}
                />
                </div>
              ))}
            </div>
            {viewMode==='plan' && <details className="my-3"><summary className="cursor-pointer py-3 text-sm font-bold">Return wall options</summary>{returnOptions}</details>}
          </section>
        </section>
        <aside className="min-w-0 border-t border-stone-200 bg-stone-50 p-3">
          <div className="space-y-3">
            <WallRunsSummary room={room} runs={runs} evaluation={evaluation} />
            <ValidationPanel evaluation={evaluation} />
            <SummaryPanel pantryOnly={visibleWalls.every(wall=>getWallHeight(room,wall)===72)} manualParts={manualParts} setRoomName={setRoomName} room={room} corners={corners} runs={runs} evaluation={evaluation} pricing={pricing} extraParts={extraParts} setExtraParts={setExtraParts} isCatalogReady={catalogReady} />
          </div>
        </aside>
      </section>
    </main>
  );
}

function ShapePlannerApp() {
  useParentFrameAutoHeight();
  const requestedType = typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('type');
  const [closetType, setClosetType] = useState(requestedType === 'reach-in' ? '' : 'walk-in');

  if (closetType !== 'walk-in') {
    return <ClosetTypeStart onWalkIn={() => setClosetType('walk-in')} />;
  }

  return <WalkInPlanner />;
}

const root = createRoot(document.getElementById('root'));
if (new URLSearchParams(window.location.search).get('publicDrawing') === '1') {
  root.render(<PublicPlanDrawing render={({ room, runs, corners }) => (
    <TopDownPlan room={room} runs={runs} corners={corners} evaluation={evaluatePlan(room, corners, runs)} />
  )} render3D={(plan, thumbnail, capture) => <WalkIn3DPreview {...plan} compact thumbnail={thumbnail} capture={capture} />} />);
} else {
  initQuoteUtm();
initAnalytics();
  root.render(<React.StrictMode>
    <PlannerSiteLayout>
      <ShapePlannerApp />
    </PlannerSiteLayout>
  </React.StrictMode>);
}
