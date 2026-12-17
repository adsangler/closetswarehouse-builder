import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addedPartsSummary } from '../src/addedPartsSummary.js';
import { buildPickList } from '../src/pickList.js';

test('two bridges appear once and all eight brackets remain priced and picked', () => {
  const items = [
    { type: 'bridgeKit', sku: 'BR-12-14-W', price: 10.15, quantity: 2 },
    { type: 'bridgeKitBracket', sku: 'WLB-S-1', price: 2, quantity: 8 },
  ];
  const summary = addedPartsSummary(items);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].name, 'Corner bridge');
  assert.equal(summary[0].quantity, 2);
  const total = rows => rows.reduce((sum, row) => sum + row.price * row.quantity, 0);
  assert.equal(total(summary), 36.30);
  assert.equal(total(items), 36.30);
  const pick = buildPickList(items.map(item => ({ ...item, category: 'Added parts' })), 9);
  assert.equal(pick.find(row => row.sku === 'WLB-S-1' && row.category === 'Hardware').quantity, 8);
  assert.deepEqual(pick.filter(row => row.category === 'Added parts').map(row => row.sku), ['BR-12-14-W']);
});
