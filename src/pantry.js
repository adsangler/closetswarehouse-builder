// Empty customization is distinct from an older saved PN kit with no pantry field.
export const emptyPantry = () => ({ shelves: 0, drawers: [] });

export function pantryLayout(pantry, width) {
  if (!pantry || !Number.isInteger(pantry.shelves) || pantry.shelves < 0 ||
      pantry.shelves > 99 || !Array.isArray(pantry.drawers) || pantry.drawers.length > 11 ||
      (pantry.drawers.length && ![24,30].includes(Number(width)))) return null;
  if (pantry.drawers.some(slot=>slot!==6 && slot!==10)) return null;
  const stackHeight = pantry.drawers.reduce((sum,h)=>sum+h,0);
  const thickness = .75;
  const top = 72 - thickness;
  const middle = 36 - thickness / 2;
  const bottomFixed = stackHeight > middle;
  let base = bottomFixed ? thickness : 0;
  if (base + stackHeight > top) return null;
  const drawers = [];
  for (const slot of pantry.drawers) {
    drawers.push({ centerY: base + slot / 2, height: slot, label: slot === 6 ? 'Slim drawer' : 'Deep drawer' });
    base += slot;
  }
  const regions = bottomFixed
    ? [{ y: base, h: top-base, n: 0 }]
    : [{ y: base, h: middle-base, n: 0 }, { y: middle+thickness, h: top-middle-thickness, n: 0 }];
  const gap = r => (r.h - .75 * r.n) / (r.n + 1);
  for (let i = 0; i < pantry.shelves; i++) {
    const region = regions.reduce((a,b)=>gap(a)>gap(b)?a:b);
    region.n++;
    if (gap(region) + .75 < 32 / 25.4) return null;
  }
  const shelves = regions.flatMap(r => [
    ...Array.from({ length: r.n }, (_, i) => ({ y: r.y + gap(r) * (i+1) + i*.75, fixed: false })),
    { y: r.y + r.h, fixed: true },
  ]);
  if (bottomFixed) shelves.unshift({y:0,fixed:true});
  return { shelves, drawers, rods: [], bottomFixed };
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
  for (const {code, width, pantry} of modules) {
    if (code !== 'PN' || !pantry) continue;
    if (!pantryLayout(pantry,width)) { ready = false; continue; }
    for (const [sku, quantity, type, name] of [
      [`SH-${width}-14-W`, pantry.shelves-2, 'shelf', 'Adjustable shelf'],
      [`DRK-${width}-5-13-W`, pantry.drawers.filter(h=>h===6).length, 'smallDrawer', 'Slim drawer kit'],
      [`DRK-${width}-10-13-W`, pantry.drawers.filter(h=>h===10).length, 'largeDrawer', 'Deep drawer kit'],
    ]) {
      if (quantity <= 0) continue;
      const record = records.find(r=>r.sku?.toUpperCase()===sku);
      if (!(Number(record?.price)>0)) { ready = false; continue; }
      rows.set(sku,{ sku, width, type, pantryAuto:true, quantity: quantity + (rows.get(sku)?.quantity || 0),
        price:Number(record.price), name: `${width}″ ${name}${type==='smallDrawer'?' (6″)':type==='largeDrawer'?' (10″)':''}`,
        productUrl: record.shopifyActive === false ? '' : 'https://closetswarehouse.com/products/' + (record.shopifyHandle || sku).toLowerCase() });
    }
  }
  return { ready, rows:[...rows.values()] };
}
