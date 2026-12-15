import { planWalls } from './partList.js';

// Only customer-facing wall totals belong in shared plan links.
export function cleanWallPrices(prices) {
  return Object.fromEntries(planWalls.flatMap((wall) => {
    const value = prices?.[wall];
    return Number.isFinite(value) && value > 0 ? [[wall, Number(value.toFixed(2))]] : [];
  }));
}

export function wallPricesFromSummaries(summaries) {
  if (!Array.isArray(summaries)) return {};
  return cleanWallPrices(Object.fromEntries(summaries
    .filter((row) => row && row.supported !== false && row.modules?.length !== 0)
    .map((row) => [row.wall, Number(row.match?.price) || Number(row.estimate)])));
}

export function walkInEstimate(pricing) {
  return { estimatedPrice: pricing.estimatedPrice, wallPrices: wallPricesFromSummaries(pricing.wallSummaries) };
}
