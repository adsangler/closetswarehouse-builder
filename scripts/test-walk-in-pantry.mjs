import { pantryLayout } from '../src/pantry.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buildDetailedWalkInParts } from '../src/partList.js';
import { renderPrintablePlan } from '../api/quote-print.js';
import { adjustableShelfCount } from '../src/shelfCounts.js';
import { encodePlanPayload, decodePlanPayload } from '../src/planUrls.js';
import { summarizePublishedPlan } from '../api/public-plans.js';

const room = { backHeight: 72, leftHeight: 72, rightHeight: 96 };
const pantry = width => ({ code: 'PN', width });
const runs = { back: [pantry(18), pantry(21)], left: [pantry(24)], leftReturn: [pantry(30)], right: [{ code: 'SHELF', width: 21 }] };
const materials = buildDetailedWalkInParts(room, runs);

test('mixed heights and return runs share pantry dividers and pack kick hardware for every bay', () => {
  const qty = sku => materials.find(p => p.sku === sku)?.quantity;
  assert.equal(qty('VD-14-72-W'), 7);
  assert.equal(qty('VL-14-96-W'), 1);
  assert.equal(qty('VR-14-96-W'), 1);
  assert.equal(qty('FS-21-14-W'), 4);
  assert.equal(qty('SH-21-14-W'), 9);
  assert.equal(qty('PIN-20-S'), 3);
  assert.equal(qty('TKK-21-5-W'), 2);
  assert.equal(materials.filter(p => p.sku?.startsWith('TKK-')).length, 4);
  assert.equal(materials.find(p => p.name === 'Toe-kick bracket').quantity, 10);
  assert.equal(materials.find(p => p.name === 'Euro screw').quantity, 40);
  assert.equal(materials.find(p => p.name === 'Wall bracket').quantity, 10);
  for (const parts of [materials, []]) {
    const html = renderPrintablePlan({ record: { quoteId: 'PN-WALK', quote: { planType: 'walk-in', room, runs, materials: parts } } });
    assert.match(html, /VD-14-72-W/);
    assert.doesNotMatch(html, /V[LR]-14-72-W/);
    assert.match(html,/TKK-30-5-W/);
    assert.match(html, /<td>10<\/td>\s*<td>[^<]*<\/td>\s*<td>Toe-kick bracket/);
  }
});

test('pantry-only runs have toe kicks without hanging hardware', () => {
  const parts = buildDetailedWalkInParts(room, { back: [pantry(21), pantry(21)] });
  assert.ok(!parts.some(p => /^(RK|DRK|VL|VR)-/.test(p.sku)));
  assert.equal(parts.find(p => p.sku === 'TKK-21-5-W').quantity, 2);
  assert.equal(parts.find(p => p.sku === 'VD-14-72-W').quantity, 3);
});

test('72-inch shared walk-in plan retains dimensions and pantry SKU codes', () => {
  const planUrl = 'https://closetswarehouse-builder.vercel.app/walkin.html?plan=' + encodePlanPayload({room, runs});
  const summary = summarizePublishedPlan({ id: '20261221-101', createdAt: '2026-12-21', planUrl });
  const plan = decodePlanPayload(new URL(summary.plannerUrl).searchParams.get('plan'));
  assert.equal(plan.room.backHeight, 72);
  assert.equal(plan.runs.leftReturn[0].code, 'PN');
  assert.equal(plan.runs.right[0].code, 'SHELF');
});

test('72-inch layout renders four boards with a toe kick and restores previous configurations', () => {
  const s = readFileSync('src/walkin.jsx','utf8');
  const ctx = vm.createContext({ pantryLayout, adjustableShelfCount, panelThickness:.75, toeKickHeight:5, pantryConfig:{label:'Pantry shelving'}, allowedModuleWidths:[18,24,30] });
  for (const fn of ['buildAdjustableShelves','getDrawerBounds','buildDrawers','buildWalkInTowerLayout','getWalkInWidthOptions','modulesForHeight']) {
    const i = s.indexOf('function ' + fn + '(');
    vm.runInContext(s.slice(i,s.indexOf('\n}',i)+2),ctx);
  }
  const layout = ctx.buildWalkInTowerLayout(72,'PN');
  assert.equal(layout.shelves.length, 4);
  assert.equal(layout.shelves.filter(s => s.fixed).length, 2);
  assert.deepEqual(layout.shelves[0], {y:5,fixed:false});
  assert.deepEqual(layout.shelves.filter(s=>s.fixed).map(s=>s.y), [35.625,71.25]);
  assert.equal(layout.rods.length + layout.drawers.length, 0);
  const original = [{code:'DH',width:24}];
  assert.equal(ctx.modulesForHeight(original,72)[0].code,'PN');
  assert.equal(ctx.modulesForHeight(original,84)[0].code,'DH');
});

test('pantry preset reaches the matching iframe only and preserves the normal route', () => {
  const script = readFileSync('public/shopify-planner-analytics.js','utf8');
  for (const type of ['walk-in','reach-in']) {
    const src = 'https://closetswarehouse-builder.vercel.app/' + (type === 'walk-in' ? 'walkin.html' : '') + '?type=' + type;
    for (const query of ['', '?pantry=1']) {
      const iframe = {src, contentWindow:{postMessage(){}}};
      vm.runInNewContext(script, { URL, URLSearchParams, window: { location: new URL('https://closetswarehouse.com/pages/'+type+'-closet-design-tool'+query), addEventListener(){} }, document: {querySelector:()=>iframe} });
      assert.equal(iframe.src,src+(query ? '&pantry=1' : ''));
    }
  }
});
