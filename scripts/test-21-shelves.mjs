import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import { buildDetailedReachInParts, buildDetailedWalkInParts } from '../src/partList.js';
import { normalizeQuoteSubmission, validateNormalizedQuote } from '../api/_quote-normalize.js';
import { renderPrintablePlan } from '../api/quote-print.js';
import { summarizePublishedPlan } from '../api/public-plans.js';
import { encodePlanPayload, decodePlanPayload } from '../src/planUrls.js';

const cases = [['PN', 72, 191.35, 2], ['S7', 84, 269.04, 6], ['S8', 96, 297.73, 7]];
const excluded = ['FR', 'LH', 'DH', 'HS', 'S2D', 'S3D', 'H3D', 'PN2D'];
const customer = { email: 'test@example.com' };

for (const walk of [false, true]) {
  const file = walk ? 'src/walkin.jsx' : 'src/App.jsx';
  const source = fs.readFileSync(file, 'utf8');
  const ctx = vm.createContext({ panelThickness: 0.75, depth: 14, closetDepth: 14 });
  const options = walk ? 'getWalkInWidthOptions' : 'getWidthOptions';
  const product = walk ? 'kitRecordToProduct' : 'kitRecordToDrawing';
  const functions = ['normalizeHandle', 'normalizeTowerCode', 'getNominalWidthFromSkuToken',
    'parseTowerSku', 'buildMatchSignature', 'getShopifyHandle', 'normalizePrice', 'formatTowerTitle',
    'getShelfCodeForHeight', product, options, ...(walk
      ? ['numberValue', 'getRunLength', 'getWalkInProductCode', 'calculateWallEstimate', 'getLiveWallProductCoverage']
      : ['getAssembledWidth', 'getRequiredWidth', 'getPlannerCode', 'createPlannerModule', 'calculateCustomEstimate', 'getLiveModuleProductCoverage'])];
  for (const name of ['towerCodePattern', 'widthTokenPattern', 'singleTowerWidthTokenMap', 'towerNames', ...(walk ? ['allowedModuleWidths'] : [])]) {
    const start = source.indexOf('const ' + name + ' =');
    assert.ok(start >= 0, name);
    vm.runInContext(source.slice(start, source.indexOf(';', start) + 1), ctx);
  }
  for (const name of functions) {
    const start = source.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name);
    vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), ctx);
  }

  test(file + ': drawer combination never replaces the single 24-inch pantry price', () => {
    const pair=ctx.parseTowerSku('PN2D-24-PN-24-51-72-14-W');
    assert.deepEqual(Array.from(pair,t=>t.code),['PN2D','PN']);
  });

  test(file + ': 21 is shelf-only for selections and catalog records', () => {
    for (const code of excluded) {
      assert.ok(!ctx[options](code).includes(21), code);
      assert.equal(ctx.parseTowerSku(code + '-23-84-14-W'), null);
    }
    assert.deepEqual(Array.from(ctx[options]('SHELF')), [18, 21, 24, 30]);
    const mixed = ctx.parseTowerSku('S7-21-DH-24-48-84-14-W');
    assert.deepEqual(Array.from(mixed, t => t.width), [21, 24]);
  });

  for (const [code, height, price, adjustable] of cases) {
    test(file + ': 21-inch ' + code + ' pricing, saved layout and parts', () => {
      const item = ctx[product]({ fields: { shopify_sku: code + '-23-' + height + '-14-W',
        Height: height, retail_price: price, Status: 'Active', shopify_active: false } });
      assert.equal(item.towerSpecs[0].width, 21);
      assert.equal(item.assembledWidth, 22.5);
      assert.equal(item.productUrl, '');
      const module = walk ? { code: 'SHELF', width: 21 } : ctx.createPlannerModule(height === 72 ? 'PN' : 'SHELF', height, 21);
      const estimate = modules => walk ? ctx.calculateWallEstimate(modules, height, [item]) : ctx.calculateCustomEstimate(modules, [item], height);
      assert.equal(estimate([module]), price);
      assert.equal(estimate([module, module]), Number((2 * price - 32).toFixed(2)));
      const layout = walk ? { room: { backHeight: height }, runs: { back: [module] } } : { planDetails: { height }, modules: [module] };
      const extraParts = [
        { type: 'shelf', sku: 'SH-21-14-W', width: 21, quantity: 1, price: 13.4 },
        { type: 'toeKick', sku: 'TKK-21-5-W', width: 21, quantity: 1, price: 11.07 },
      ];
      const plan = encodePlanPayload({ ...layout, extraParts });
      const saved = decodePlanPayload(plan);
      const parts = walk ? buildDetailedWalkInParts(saved.room, saved.runs) : buildDetailedReachInParts(saved.modules, height);
      const qty = sku => parts.find(p => p.sku === sku)?.quantity || 0;
      assert.equal(qty('FS-21-14-W'), 2);
      assert.equal(qty('SH-21-14-W'), adjustable);
      assert.equal(qty('TKK-21-5-W'), height === 72 ? 0 : 1);
      assert.ok(!parts.some(p => /^(RK|DRK)-/.test(p.sku)));
      const planUrl = 'https://closetswarehouse-builder.vercel.app/?plan=' + plan;
      const summary = summarizePublishedPlan({ id: '20261218-123', createdAt: '2026-12-18', planUrl });
      assert.equal(summary.length, 22.5);
      const reopened = decodePlanPayload(new URL(summary.plannerUrl).searchParams.get('plan'));
      assert.deepEqual(reopened.extraParts.map(part => part.sku), extraParts.map(part => part.sku));
      if (!walk) assert.equal(reopened.modules[0].configCode, module.configCode);
      const quote = normalizeQuoteSubmission({ ...layout, height, planUrl, planType: walk ? 'walk-in' : 'reach-in',
        modules: [{ code, width: 21, ...(walk ? { wall: 'back' } : {}) }], estimatedPrice: price, customer });
      assert.equal(validateNormalizedQuote(quote), '');
      assert.equal(quote.modules[0].width, 21);
      const html = renderPrintablePlan({ record: { quote, quoteId: '20261218-123' } });
      assert.match(html, /SH-21-14-W/);
      assert.match(html, /FS-21-14-W/);
    });
  }
}

test('reject unsupported 21-inch modules even in a mixed quote', () => {
  for (const code of excluded) {
    const quote = normalizeQuoteSubmission({ customer, estimatedPrice: 500,
      modules: [{ code: 'S7', width: 21 }, { code, width: 21 }] });
    assert.match(validateNormalizedQuote(quote), /shelving only/);
  }
});
