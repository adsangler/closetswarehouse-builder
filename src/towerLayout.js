import { getLayoutCode } from './partList.js';
import { pantryFrontHeight, pantryLayout } from './pantry.js';
import { adjustableShelfCount, shelfTowerFixedShelves } from './shelfCounts.js';

const panelThickness = 0.75;
const toeKickHeight = 5;

function buildAdjustableShelves(drawing, count, bottom = toeKickHeight + panelThickness, top = drawing.height - panelThickness) {
  const gap = (top - bottom) / (count + 1);

  return Array.from({ length: count }, (_, index) => ({
    y: bottom + gap * (index + 1),
    fixed: false,
  }));
}

function buildDrawers(code) {
  if (code === 'S2D') {
    return [
      { label: 'Small drawer', centerY: 43.35, height: 5 },
      { label: 'Small drawer', centerY: 38.15, height: 5 },
    ];
  }

  return [
    { label: 'Small drawer', centerY: 43.35, height: 5 },
    { label: 'Small drawer', centerY: 38.15, height: 5 },
    { label: 'Large drawer', centerY: 30.55, height: 10 },
  ];
}

function getDrawerBounds(drawers) {
  return drawers.reduce(
    (bounds, drawer) => ({
      top: Math.max(bounds.top, drawer.centerY + drawer.height / 2),
      bottom: Math.min(bounds.bottom, drawer.centerY - drawer.height / 2),
    }),
    { top: -Infinity, bottom: Infinity },
  );
}

export function buildTowerLayout(drawing, tower) {
  if (tower.code === 'SHELF') tower = { ...tower, code: getLayoutCode(tower, tower.height || drawing.height) };
  const layout = baseTowerLayout(drawing, tower);
  const parts = tower.additions;
  if (!parts || tower.code === 'PN') return layout;
  if (tower.code === 'PN2D' && parts.drawers.length) {
    const pantry = pantryLayout({shelves:2 + parts.shelves, drawers:[...parts.drawers].reverse().concat([6,6])}, tower.width);
    return pantry || {...layout, overflow:true};
  }
  const extending = layout.drawers.length > 0 && parts.drawers.length > 0;
  let shelfCount = parts.shelves;
  const stack = getDrawerBounds(layout.drawers);
  if (extending) {
    if (Number(tower.width) < 24) return {...layout, overflow:true};
    // Keep the board over the toe kick. Relocate interior adjustable shelves.
    layout.shelves = layout.shelves.filter(shelf => {
      if (shelf.fixed || shelf.y <= toeKickHeight || shelf.y >= stack.bottom) return true;
      shelfCount++;
      return false;
    });
    let bottom = stack.bottom;
    for (const slot of parts.drawers) {
      const height = pantryFrontHeight(slot);
      bottom -= height + 0.125;
      if (bottom < toeKickHeight + panelThickness + 0.125) return {...layout, overflow:true};
      layout.drawers.push({height, centerY:bottom + height/2, label:slot === 6 ? 'Slim drawer' : 'Deep drawer'});
    }
  }
  const occupied = [
    ...layout.shelves.map(s => [s.y, s.y + panelThickness]),
    ...layout.drawers.map(d => [d.centerY - d.height / 2, d.centerY + d.height / 2]),
    ...layout.rods.map(r => [r.y - 1, r.y + 1]),
  ].sort((a,b) => a[0] - b[0]);
  const gaps = [];
  let bottom = toeKickHeight;
  for (const [start,end] of occupied) {
    const lowerBound = extending ? Math.max(bottom, stack.top) : bottom;
    if (start > lowerBound) gaps.push({bottom:lowerBound, top:start});
    bottom = Math.max(bottom,end);
  }
  if (!extending && parts.drawers.length) {
    const height = parts.drawers.reduce((sum, slot) => sum + pantryFrontHeight(slot) + 0.125, 0);
    const gap = gaps.find(g => g.top - g.bottom >= height + 0.125);
    if (!gap || tower.width < 24) return {...layout, overflow:true};
    // The first drawer occupies the top of a contiguous stack.
    for (const slot of [...parts.drawers].reverse()) {
      const front = pantryFrontHeight(slot);
      layout.drawers.push({height:front, centerY:gap.bottom + 0.125 + front/2, label:slot === 6 ? 'Slim drawer' : 'Deep drawer'});
      gap.bottom += front + 0.125;
    }
  }
  for (let i=0; i<shelfCount; i++) {
    gaps.sort((a,b) => (b.top-b.bottom) - (a.top-a.bottom));
    const gap = gaps.shift();
    if (!gap || gap.top-gap.bottom < 3.25) return {...layout, overflow:true};
    const y = (gap.top+gap.bottom-panelThickness)/2;
    layout.shelves.push({y, fixed:false});
    gaps.push({bottom:gap.bottom,top:y},{bottom:y+panelThickness,top:gap.top});
  }
  return layout;
}

function baseTowerLayout(drawing, tower) {
  if (tower.height) drawing = { ...drawing, height: Number(tower.height) };
  if (tower.code === 'PN' && drawing.height === 72) {
    const layout = pantryLayout(tower.pantry || {shelves:2, drawers:[]}, tower.width);
    return layout || pantryLayout({shelves:2, drawers:[]}, 24);
  }
  const topShelf = drawing.height - panelThickness;
  const bottomShelf = toeKickHeight;
  const standardHeightTopShelf = 84 - panelThickness;
  const s2dDrawerTop = getDrawerBounds(buildDrawers('S2D')).top;
  const drawerDeck = tower.code === 'S2D' ? s2dDrawerTop : 46;
  const longHangShelfY = 84 - 18;
  const rodDropBelowShelf = 4.5;
  const longHangRodY = longHangShelfY - rodDropBelowShelf;
  const hsLowerShelfTopY = drawing.height >= 96 ? 52 : 43;
  const hasTallHeight = drawing.height >= 96;
  const adjustableCount = drawing.height === 72 && (tower.code === 'PN' || tower.code === 'PN2D')
    ? 2
    : adjustableShelfCount(tower.code, drawing.height);

  const shelves = [
    { y: bottomShelf, fixed: true },
    ...buildAdjustableShelves(drawing, adjustableCount),
    { y: topShelf, fixed: true },
  ];
  const rods = [];
  const drawers = [];

  if (tower.code === 'PN2D') {
    const layout = pantryLayout({shelves:1, drawers:[6,6]}, 24);
    const last = layout.drawers.at(-1);
    const drawerDeck = last.centerY + last.height / 2 + 0.125;
    layout.shelves.splice(1, 0, {y:drawerDeck, fixed:false});
    return { ...layout, drawerDeck };
  }

  if (tower.code === 'FR') {
    return {
      shelves: [
        { y: bottomShelf, fixed: false },
        { y: (bottomShelf + topShelf) / 2, fixed: true },
        { y: topShelf, fixed: true },
      ],
      rods, drawers, drawerDeck,
    };
  }

  if (tower.code === 'LH') {
    return {
      shelves: [
        { y: bottomShelf, fixed: false },
        { y: longHangShelfY, fixed: true },
        ...(hasTallHeight ? [{ y: standardHeightTopShelf, fixed: false }] : []),
        { y: topShelf, fixed: true },
      ],
      rods: [{ label: 'Long hang rod', y: longHangRodY, bayX: tower.bayX, width: tower.width }],
      drawers,
      drawerDeck,
    };
  }

  if (tower.code === 'HS') {
    return {
      shelves: [
        { y: bottomShelf, fixed: false },
        ...buildAdjustableShelves(drawing, adjustableCount, bottomShelf, hsLowerShelfTopY)
          .map((shelf, index) => ({ ...shelf, fixed: index === adjustableCount - 1 })),
        { y: topShelf, fixed: true },
      ],
      rods: [{ label: 'Hang rod', y: drawing.height - 8.5, bayX: tower.bayX, width: tower.width }],
      drawers,
      drawerDeck,
    };
  }

  if (tower.code === 'H3D') {
    const lowerShelfYs = hasTallHeight
      ? buildAdjustableShelves(drawing, adjustableCount - 1, bottomShelf, getDrawerBounds(buildDrawers(tower.code)).bottom)
      : [{ y: 14.35, fixed: false }];
    return {
      shelves: [
        { y: bottomShelf, fixed: false },
        ...lowerShelfYs,
        { y: drawerDeck, fixed: true },
        { y: topShelf, fixed: true },
      ],
      rods: [{ label: 'Hang rod', y: drawing.height - 7.5, bayX: tower.bayX, width: tower.width }],
      drawers: buildDrawers(tower.code),
      drawerDeck,
    };
  }

  if (tower.code === 'DH') {
    const middleShelfY = bottomShelf + (standardHeightTopShelf - bottomShelf) / 2;
    const upperRodShelfY = hasTallHeight ? standardHeightTopShelf : topShelf;

    return {
      shelves: [
        { y: bottomShelf, fixed: false },
        { y: middleShelfY, fixed: true },
        ...(hasTallHeight ? [{ y: standardHeightTopShelf, fixed: false }] : []),
        { y: topShelf, fixed: true },
      ],
      rods: [
        { label: 'Upper rod', y: upperRodShelfY - rodDropBelowShelf, bayX: tower.bayX, width: tower.width },
        { label: 'Lower rod', y: middleShelfY - rodDropBelowShelf, bayX: tower.bayX, width: tower.width },
      ],
      drawers,
      drawerDeck,
    };
  }

  if (tower.code === 'S3D' || tower.code === 'S2D') {
    const drawerTowerDrawers = buildDrawers(tower.code);
    const drawerBounds = getDrawerBounds(drawerTowerDrawers);
    const lowerShelfY = bottomShelf + (drawerBounds.bottom - bottomShelf) / 2;
    const upperShelfCount = adjustableCount - 2;

    return {
      shelves: [
        { y: bottomShelf, fixed: false },
        { y: lowerShelfY, fixed: false },
        { y: drawerDeck, fixed: true },
        ...buildAdjustableShelves(drawing, upperShelfCount, drawerDeck, topShelf),
        { y: topShelf, fixed: true },
      ],
      rods,
      drawers: drawerTowerDrawers,
      drawerDeck,
    };
  }

  return {
    shelves: ['S7', 'S8', 'S9'].includes(tower.code) ? shelfTowerFixedShelves(shelves) : shelves,
    rods,
    drawers,
    drawerDeck,
  };
}
