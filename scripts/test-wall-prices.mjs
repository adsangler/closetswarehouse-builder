import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPrintablePlan } from '../api/quote-print.js';
import { encodePlanPayload, decodePlanPayload } from '../src/planUrls.js';
import { walkInEstimate } from '../src/wallPrices.js';

const wallSummaries = [
  { wall: 'rightReturn', estimate: 199.95 },
  { wall: 'left', estimate: 341.25, match: { price: 325.15 } },
  { wall: 'back', estimate: 1250 },
  { wall: 'right', estimate: 50, supported: false },
  { wall: 'leftReturn', modules: [], estimate: 20 },
];
const titles = ['Plan View', 'Back wall Front View', 'Left wall Front View', 'Right return wall Front View'];
const quote = { internalType: 'walk-in', wallSummaries, drawings: titles.map(title => ({ title, dataUrl: 'data:image/svg+xml,test' })) };

test('stored wall captions use the saved price by wall, excluding the plan and extras', () => {
  const html = renderPrintablePlan({ record: { quote } });
  assert.match(html, /Back wall Front View<strong class="wall-price">\$1,250.00/);
  assert.match(html, /Left wall Front View<strong class="wall-price">\$325.15/);
  assert.match(html, /Right return wall Front View<strong class="wall-price">\$199.95/);
  assert.equal(html.match(/class="wall-price"/g).length, 3);
});

test('regenerated SVGs receive the same saved price map without embedded images', () => {
  const html = renderPrintablePlan({ record: { planUrl: '/walkin.html?plan=test', quote: { ...quote, drawings: [] } } });
  assert.deepEqual(JSON.parse(html.match(/const drawingPrices = (.*);/)[1]), {
    'Back wall Front View': '$1,250.00', 'Left wall Front View': '$325.15', 'Right return wall Front View': '$199.95',
  });
});

test('shared URLs retain only supported wall totals and keep added parts in the overall estimate', () => {
  const savedEstimate = walkInEstimate({ estimatedPrice: 1800, wallSummaries });
  savedEstimate.wallPrices.private = 234;
  assert.deepEqual(decodePlanPayload(encodePlanPayload({ savedEstimate })).savedEstimate,
    { estimatedPrice: 1800, wallPrices: { back: 1250, left: 325.15, rightReturn: 199.95 } });
});

test('reach-in and older plans without a breakdown omit wall prices', () => {
  for (const entry of [{ ...quote, internalType: 'reach-in' }, { ...quote, wallSummaries: undefined }]) {
    assert.doesNotMatch(renderPrintablePlan({ record: { quote: entry } }), /class="wall-price"/);
  }
});
