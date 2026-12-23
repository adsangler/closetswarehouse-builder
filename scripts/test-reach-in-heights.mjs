import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDetailedReachInParts } from '../src/partList.js';
import { buildTowerLayout } from '../src/towerLayout.js';
import { normalizeQuoteSubmission } from '../api/_quote-normalize.js';
import { encodePlanPayload, decodePlanPayload } from '../src/planUrls.js';
import { towerHeight } from '../src/reachInHeights.js';

const modules = ['S7','S8','PN'].map((code,i) => ({code, width:24, height:[84,96,72][i]}));

test('mixed towers retain individual top shelves, end panels and taller shared dividers', () => {
  for (const tower of modules) {
    const layout = buildTowerLayout({height:96}, {...tower,bayX:0});
    assert.equal(Math.max(...layout.shelves.map(s => s.y)), tower.height - 0.75);
  }
  const parts = buildDetailedReachInParts(modules,96);
  const qty = sku => parts.find(p => p.sku === sku)?.quantity;
  assert.equal(qty('VL-14-84-W'),1);
  assert.equal(qty('VD-14-96-W'),2);
  assert.equal(qty('VD-14-72-W'),1);
});

test('saved plans and quotes retain mixed heights and old plans inherit room height', () => {
  const plan = decodePlanPayload(encodePlanPayload({modules, height:96}));
  assert.deepEqual(normalizeQuoteSubmission(plan).modules.map(m => m.height),[84,96,72]);
  assert.equal(towerHeight({code:'LH'},96),96);
});

test('saved walk-in shelf codes use the matching shelf layout with tower additions', () => {
  for (const [height, code] of [[84, 'S7'], [96, 'S8']]) {
    const tower = {width:24, height, additions:{shelves:1, drawers:[6]}};
    assert.deepEqual(buildTowerLayout({height}, {...tower, code:'SHELF'}),
      buildTowerLayout({height}, {...tower, code}));
  }
});

test('drawer kits extend down in order and preserve their shelves above the stack', () => {
  for (const code of ['H3D', 'S3D', 'S2D']) for (const height of [84,96]) {
    const tower = {code, height, width:24};
    const original = buildTowerLayout({height}, tower);
    const layout = buildTowerLayout({height}, {...tower, additions:{drawers:[6,10], shelves:1}});
    assert.ok(!layout.overflow);
    assert.deepEqual(layout.drawers.slice(0,original.drawers.length), original.drawers);
    const sorted = layout.drawers.toSorted((a,b)=>b.centerY-a.centerY);
    assert.deepEqual(sorted.slice(-2).map(d=>d.height), [6.28,10]);
    assert.equal(layout.shelves.length,original.shelves.length+1);
    assert.ok(layout.shelves.every(s=>s.y===5 || s.y>=sorted[0].centerY+sorted[0].height/2));
    assert.ok(buildTowerLayout({height}, {...tower, additions:{drawers:Array(8).fill(10), shelves:0}}).overflow);
  }
});

test('crossing pantry height preserves front order in both directions and uniform-height edits preserve additions', async () => {
  const { partsForTowerHeight } = await import('../src/pantry.js');
  const tall = {code:'LH', height:84, width:24, additions:{drawers:[6,10], shelves:1}};
  const pantry = {...tall, code:'PN', height:72, ...partsForTowerHeight(tall,72)};
  const restored = {...tall, height:96, ...partsForTowerHeight(pantry,96)};
  const frontOrder = tower => buildTowerLayout({height:tower.height},tower).drawers
    .toSorted((a,b)=>b.centerY-a.centerY).map(drawer=>drawer.height);
  assert.deepEqual(frontOrder(tall), [6.28,10]);
  assert.deepEqual(frontOrder(pantry), frontOrder(tall));
  assert.deepEqual(frontOrder(restored), frontOrder(tall));
  assert.deepEqual(restored.additions,tall.additions);
  assert.deepEqual(partsForTowerHeight(tall,96).additions,tall.additions);
});
