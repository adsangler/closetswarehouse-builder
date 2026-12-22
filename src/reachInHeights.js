export function towerHeight(module, fallback = 84) {
  const height = Number(module?.height);
  return [72, 84, 96].includes(height) ? height : Number(fallback) || 84;
}

export function panelHeight(towers, index, fallback) {
  return Math.max(...towers.slice(Math.max(0, index - 1), index + 1).map(t => towerHeight(t, fallback)), 0) || fallback;
}
