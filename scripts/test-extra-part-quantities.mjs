import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { bridgeBracketQuantity, isPositiveWholeQuantity, validateExtraPartQuantities } from '../src/extraPartQuantities.js';
import { normalizeQuoteSubmission, validateNormalizedQuote } from '../api/_quote-normalize.js';
import { encodePlanPayload } from '../src/planUrls.js';

const invalid = [1.5, '2.25', 0, '0', -1, '-2', '', ' ', 'abc', 100, '100', null, undefined, true, [], Infinity, NaN];
const valid = [1, 2, 98, 99, '3'];

for (const [file, components] of [
  ['src/App.jsx', ['MatchPanel', 'ReachInEstimatePage']],
  ['src/walkin.jsx', ['SummaryPanel', 'WalkInEstimatePage']],
]) {
  const source = readFileSync(file, 'utf8');
  test(`${file}: Add rejects invalid input and preserves whole-number addition`, () => {
    const body = source.match(/const addItem = \(\) => \{([\s\S]*?)\n  \};/)[1];
    for (const quantity of [...invalid, ...valid]) {
      let items = [];
      const add = vm.runInNewContext(`(() => {${body}})`, {
        quantity, isPositiveWholeQuantity, type: 'shelf', width: 24,
        get validQuantity() { return isPositiveWholeQuantity(quantity, items[0]?.quantity ?? 0); },
        available: true, bracket: false, selectedProduct: { sku: 'SH-24', name: 'Shelf', price: 10 },
        selected: { label: 'Shelf' }, getProductUrl: () => '',
        onChange: fn => { items = fn(items); },
      });
      add();
      if (invalid.includes(quantity)) assert.equal(items.length, 0, String(quantity));
      else {
        assert.equal(items[0].quantity, Number(quantity));
        add();
        assert.equal(items[0].quantity, Number(quantity) * (Number(quantity) * 2 <= 99 ? 2 : 1));
      }
    }
    assert.match(source, /step="1" required aria-invalid=\{!validQuantity\}/);
    assert.match(source, /setQuantity\(event.target.value\)/);
  });
  test(`${file}: adding bridges adds exactly four priced brackets per bridge`, () => {
    const body = source.match(/const addItem = \(\) => \{([\s\S]*?)\n  \};/)[1];
    let items = [];
    const add = vm.runInNewContext(`(() => {${body}})`, {
      quantity: 12, type: 'bridgeKit', width: 0, validQuantity: true, available: true,
      selectedProduct: { sku: 'BR-12-14-W', price: 8 },
      bracket: { sku: 'WLB-S-1', price: 2, shopifyHandle: 'wlb-s-1' },
      selected: { label: 'Corner bridge' }, getProductUrl: handle => `/products/${handle}`,
      bridgeBracketQuantity, isPositiveWholeQuantity,
      onChange: fn => { items = fn(items); },
    });
    add();
    add();
    add();
    assert.equal(JSON.stringify(items.map(({ sku, quantity }) => [sku, quantity])),
      JSON.stringify([['BR-12-14-W', 24], ['WLB-S-1', 96]]));
    assert.equal(items.reduce((total, item) => total + item.quantity * item.price, 0), 384);
    assert.equal(items[1].productUrl, '/products/wlb-s-1');
  });
  for (const name of components) test(`${file}: ${name} blocks invalid restored extras before submission`, () => {
    const component = source.slice(source.indexOf(`function ${name}(`));
    const guard = component.slice(component.indexOf('event.preventDefault();'), component.indexOf('\n    if (', component.indexOf('return;') + 7));
    for (const quantity of invalid) {
      let status;
      vm.runInNewContext(`(() => {${guard}})()`, {
        event: { preventDefault() {} }, extraParts: [{ quantity }], validateExtraPartQuantities,
        setLeadStatus: value => { status = value; }, setSubmitStatus: value => { status = value; },
      });
      assert.equal(status?.state, 'error', String(quantity));
    }
  });
}

for (const planType of ['reach-in', 'walk-in']) test(`${planType}: save validation rejects invalid extras in every submitted representation`, () => {
  const base = { planType, customer: { email: 'test@example.com' }, modules: [{ code: 'DH', width: 24 }], estimatedPrice: 245 };
  for (const quantity of [...invalid, ...valid]) {
    for (const payload of [
      { extraParts: [{ quantity }] },
      { materials: [{ category: 'Added parts', quantity }] },
      { planUrl: `https://closetswarehouse.com/?plan=${encodeURIComponent(encodePlanPayload({ extraParts: [{ quantity }] }))}` },
    ]) {
      const error = validateNormalizedQuote(normalizeQuoteSubmission({ ...base, ...payload }));
      assert.equal(Boolean(error), invalid.includes(quantity), String(quantity));
    }
  }
  assert.equal(validateNormalizedQuote(normalizeQuoteSubmission(base)), '');
});
