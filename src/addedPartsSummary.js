// Only the customer summary groups components. The saved items stay itemized.
export function addedPartsSummary(items) {
  const bridge = items.find(item => item.type === 'bridgeKit');
  if (!bridge || !(bridge.quantity > 0)) return items;
  const brackets = items.filter(item => item.type === 'bridgeKitBracket');
  const hardware = brackets.reduce((sum, item) => sum + item.price * item.quantity, 0);
  return items.filter(item => item.type !== 'bridgeKitBracket').map(item =>
    item === bridge
      ? { ...item, name: 'Corner bridge', price: Number(item.price) + hardware / item.quantity }
      : item
  );
}
