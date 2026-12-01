export const maxExtraPartQuantity = 99;
export const bridgeBracketQuantity = 4;
export const bridgeBracketSku = 'WLB-S-1';
export const extraPartQuantityError = 'Extra-part quantities must be whole numbers from 1 to 99. Remove invalid added parts and add them again with a valid quantity.';

export function isPositiveWholeQuantity(value, existingQuantity = 0) {
  if (typeof value !== 'number' && typeof value !== 'string') return false;
  if (typeof value === 'string' && !value.trim()) return false;
  const quantity = Number(value);
  return Number.isSafeInteger(quantity) && quantity > 0 && quantity + existingQuantity <= maxExtraPartQuantity;
}

export function validateExtraPartQuantities(items = []) {
  return Array.isArray(items) && items.every(item => isPositiveWholeQuantity(item?.quantity))
    ? '' : extraPartQuantityError;
}
