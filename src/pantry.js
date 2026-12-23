// Empty customization is distinct from an older saved PN kit with no pantry field.
export const emptyPantry = () => ({ shelves: 2, drawers: [] });

// Pantry stores drawers from the floor up. Regular additions store them from the top down.
export function partsForTowerHeight(module, height) {
  if (height === 72) {
    const parts = module.additions;
    return { additions: undefined, pantry: {
      shelves: 2 + (parts?.shelves || 0),
      drawers: [...(parts?.drawers || [])].reverse(),
    }};
  }
  if (module.code === 'PN' && module.pantry) {
    return { pantry: undefined, additions: {
      shelves: Math.max(0, module.pantry.shelves - 2),
      drawers: [...module.pantry.drawers].reverse(),
    }};
  }
  return { pantry: undefined, additions: module.additions };
}

// Saved plans use 6 to identify a slim drawer. Its 5-inch kit has a 6.28-inch overlay front.
export const pantryFrontHeight = slot => slot === 6 ? 6.28 : 10;
const drawerGap = 0.125;

// Preserve the original BOM of saved plans even when newer clearance rules prevent re-saving.
export function hasPantryParts(pantry, width) {
  if (!pantry || !Number.isInteger(pantry.shelves) || pantry.shelves < 0 ||
      pantry.shelves > 99 || !Array.isArray(pantry.drawers) || pantry.drawers.length > 11 ||
      (pantry.drawers.length && ![24,30].includes(Number(width)))) return false;
  return pantry.drawers.every(slot=>slot===6 || slot===10);
}

export function pantryLayout(pantry, width) {
  if (!hasPantryParts(pantry,width)) return null;
  const thickness = .75;
  const middle = 36 - thickness / 2;
  const top = 72 - thickness;
  const bays = [
    { start: 5 + thickness, end: middle, count: 0 },
    { start: middle + thickness, end: top, count: 0 },
  ];
  const drawers = [];
  let bay = bays[0];
  for (const slot of pantry.drawers) {
    const height = pantryFrontHeight(slot);
    const fits = b => b.start + drawerGap + height + drawerGap <= b.end;
    if (!fits(bay)) bay = bays[1];
    if (!fits(bay)) return null;
    const bottom = bay.start + drawerGap;
    drawers.push({ centerY: bottom + height / 2, height, label: slot === 6 ? 'Slim drawer' : 'Deep drawer' });
    bay.start = bottom + height;
  }
  // The adjustable board over the toe kick uses the first included shelf.
  const gap = b => (b.end - b.start - thickness * b.count) / (b.count + 1);
  for (let i = 1; i < pantry.shelves; i++) {
    const target = gap(bays[0]) > gap(bays[1]) ? bays[0] : bays[1];
    target.count++;
    if (gap(target) + thickness < 32 / 25.4) return null;
  }
  const shelves = [{ y: 5, fixed: false }];
  for (const b of bays) {
    for (let i = 1; i <= b.count; i++) {
      shelves.push({ y: b.start + gap(b)*i + thickness*(i-1), fixed: false });
    }
    shelves.push({ y: b.end, fixed: true });
  }
  return { shelves, drawers, rods: [] };
}

export function fitPantry(space, left = 0, right = 0) {
  // Quarter-inch units include one shared divider per additional bay.
  const limit = Math.min(4000, Math.floor((Number(space) - .75) * 4));
  const choices = new Map([[0, []]]);
  let best = [], score = 0;
  for (let used = 0; used <= limit; used++) {
    const list = choices.get(used);
    if (!list) continue;
    const value = used - list.length * 6.4;
    if (value > score) { best = list; score = value; }
    for (const w of [30,24,21,18]) {
      const next = used + w*4 + 3;
      if (!choices.has(next) || choices.get(next).length > list.length + 1) choices.set(next,[...list,w]);
    }
  }
  const ordered = [];
  best.sort((a,b)=>b-a).forEach((w,i)=>{
    ordered[(i%2===0)===(left>=right) ? Math.floor(i/2) : best.length-1-Math.floor(i/2)] = w;
  });
  return ordered;
}

export function pantryParts(modules, records) {
  const rows = new Map();
  let ready = true;
  for (const {code, width, pantry, additions} of modules) {
    const parts = additions || pantry;
    if (!additions && (code !== 'PN' || !pantry)) continue;
    if (!additions && !pantryLayout(pantry,width)) { ready = false; continue; }
    for (const [sku, quantity, type, name] of [
      [`SH-${width}-14-W`, parts.shelves - (additions ? 0 : 2), 'shelf', 'Adjustable shelf'],
      [`DRK-${width}-5-13-W`, parts.drawers.filter(h=>h===6).length, 'smallDrawer', 'Slim drawer kit'],
      [`DRK-${width}-10-13-W`, parts.drawers.filter(h=>h===10).length, 'largeDrawer', 'Deep drawer kit'],
    ]) {
      if (quantity <= 0) continue;
      const record = records.find(r=>r.sku?.toUpperCase()===sku);
      if (!(Number(record?.price)>0)) { ready = false; continue; }
      rows.set(sku,{ sku, width, type, pantryAuto:true, quantity: quantity + (rows.get(sku)?.quantity || 0),
        price:Number(record.price), name: `${width}″ ${name}${type==='smallDrawer'?' (5″ kit, 6.28″ front)':type==='largeDrawer'?' (10″)':''}`,
        productUrl: record.shopifyActive === false ? '' : 'https://closetswarehouse.com/products/' + (record.shopifyHandle || sku).toLowerCase() });
    }
  }
  return { ready, rows:[...rows.values()] };
}
