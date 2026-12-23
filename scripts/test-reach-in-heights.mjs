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
