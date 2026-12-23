import { panelHeight, towerHeight as getTowerHeight } from './reachInHeights.js';
import { hasPantryParts } from './pantry.js';
import { adjustableShelfCount } from './shelfCounts.js';
import { buildPickList } from './pickList.js';

export const towerNames = {
  PN2D: 'Pantry & 2 Slim Drawers',
  PN: 'Pantry',
  FR: 'Frame Only',
  LH: 'Long Hang',
  DH: 'Double Hang',
  HS: 'Hang & Shelves',
  S3D: 'Shelves & 3 Drawer',
  H3D: 'Hang & 3 Drawer',
  S2D: 'Shelves & 2 Drawer',
  S7: '7-Shelf',
  S8: '8-Shelf',
};

export const wallLabels = {
  back: 'Back wall',
  left: 'Left wall',
  right: 'Right wall',
  leftReturn: 'Left return wall',
  rightReturn: 'Right return wall',
};

export const planWalls = ['back', 'left', 'right', 'leftReturn', 'rightReturn'];

const wallHeightKeys = {
  back: 'backHeight',
  left: 'leftHeight',
  right: 'rightHeight',
  leftReturn: 'leftHeight',
  rightReturn: 'rightHeight',
};

export function getShelfCodeForHeight(height) {
  if (Number(height) === 72) return 'PN';
  return Number(height) >= 96 ? 'S8' : 'S7';
}

export function getLayoutCode(module = {}, height = 84) {
  return module.code === 'SHELF' ? getShelfCodeForHeight(height) : String(module.code || '').toUpperCase();
}

function numberValue(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function addPart(parts, sku, name, quantity = 1, details = '', category = 'Parts') {
  if (!quantity) return;
  const key = `${category}|${sku}|${name}|${details}`;
  const current = parts.get(key);
  parts.set(key, {
    category,
    sku,
    name,
    details,
    quantity: (current?.quantity || 0) + quantity,
  });
}

function getModulePartCounts(code, towerHeight, module, width) {
  const counts = getTowerPartCounts(code, towerHeight, module.pantry, width);
  if (module.additions) {
    counts.adjustableShelves += module.additions.shelves;
    counts.smallDrawers += module.additions.drawers.filter(h => h === 6).length;
    counts.largeDrawers += module.additions.drawers.filter(h => h === 10).length;
  }
  return counts;
}

export function getTowerPartCounts(code, height = 84, pantry, width) {
  const normalized = getLayoutCode({ code }, height);
  const adjustableShelves = adjustableShelfCount(normalized, height);
  if (normalized === 'PN' && hasPantryParts(pantry,width)) {
    return { fixedShelves:2, adjustableShelves:Math.max(2,pantry.shelves), rods:0,
      smallDrawers:pantry.drawers.filter(h=>h===6).length, largeDrawers:pantry.drawers.filter(h=>h===10).length };
  }
  if (normalized === 'PN2D') return { fixedShelves: 2, adjustableShelves, rods: 0, smallDrawers: 2, largeDrawers: 0 };

  if (normalized === 'LH') return { fixedShelves: 2, adjustableShelves, rods: 1, smallDrawers: 0, largeDrawers: 0 };
  if (normalized === 'DH') return { fixedShelves: 2, adjustableShelves, rods: 2, smallDrawers: 0, largeDrawers: 0 };
  if (normalized === 'HS') return { fixedShelves: 2, adjustableShelves, rods: 1, smallDrawers: 0, largeDrawers: 0 };
  if (normalized === 'S2D') return { fixedShelves: 2, adjustableShelves, rods: 0, smallDrawers: 2, largeDrawers: 0 };
  if (normalized === 'S3D') return { fixedShelves: 2, adjustableShelves, rods: 0, smallDrawers: 2, largeDrawers: 1 };
  if (normalized === 'H3D') return { fixedShelves: 2, adjustableShelves, rods: 1, smallDrawers: 2, largeDrawers: 1 };

  return { fixedShelves: 2, adjustableShelves, rods: 0, smallDrawers: 0, largeDrawers: 0 };
}

export function buildDetailedReachInParts(modules = [], height = 84) {
  const parts = new Map();
  const towerHeight = Number(height) || 84;

  if (!modules.length) return [];

  for (let index = 0; index <= modules.length; index++) {
    const h = panelHeight(modules, index, towerHeight);
    const side = h === 72 ? 'VD' : index === 0 ? 'VL' : index === modules.length ? 'VR' : 'VD';
    const name = h === 72 ? 'Pantry divider' : {VL:'Left vertical', VR:'Right vertical', VD:'Shared divider'}[side];
    const note = h === 72 ? 'Divider panels on all sides, including outer ends.' : side === 'VD' ? 'One shared divider at each tower joint.' : side === 'VL' ? 'Outer left side panel.' : 'Outer right side panel.';
    addPart(parts, `${side}-14-${h}-W`, `${name} panel 14" x ${h}"`, 1, note, 'Panels');
  }

  let towerCount = 0;
  modules.forEach((module) => {
    const towerHeight = getTowerHeight(module, height);
    const code = getLayoutCode(module, towerHeight);
    const width = numberValue(module.width);
    const counts = getModulePartCounts(code, towerHeight, module, width);
    towerCount += 1;

    addPart(parts, `FS-${width}-14-W`, `Fixed shelf ${width}" x 14"`, counts.fixedShelves, code === 'HS' ? `Fixed shelves for ${width}" HS bays: top frame and shelf directly below the hanging section.` : `Fixed shelves for ${width}" bays.`, 'Shelves');
    addPart(parts, `SH-${width}-14-W`, `Adjustable shelf ${width}" x 14"`, counts.adjustableShelves, code === 'HS' ? `Adjustable shelves for ${width}" HS bays: lower shelves including the bottom shelf above the toe kick.` : `Adjustable shelves for ${width}" bays.`, 'Shelves');
    addPart(parts, `TKK-${width}-5-W`, `Toe-kick kit ${width}" x 5"`, 1, 'Toe-kick kit for this tower bay.', 'Kits');
    addPart(parts, `RK-${width}-S`, `Rod kit ${width}"`, counts.rods, 'Complete hanging rod kit with one rod and one pair of rod brackets.', 'Kits');
    addPart(parts, `DRK-${width}-5-13-W`, code === "PN" ? `Slim drawer kit ${width}" x 5" x 13"` : `Small drawer kit ${width}" x 5" x 13"`, counts.smallDrawers, 'Complete drawer kit with panels, rails, screws, and centered bar pull.', 'Kits');
    addPart(parts, `DRK-${width}-10-13-W`, `${code === "PN" ? "Deep" : "Large"} drawer kit ${width}" x 10" x 13"`, counts.largeDrawers, 'Complete drawer kit with panels, rails, screws, and centered bar pull.', 'Kits');
  });

  addPart(parts, 'WLB-S-1', 'Wall bracket kit', towerCount * 2, 'Includes one L-bracket and one closet-connection screw. Wall fastener or anchor is not included; use the appropriate fastener for the wall type. Two kits per tower section.', 'Kits');
  addPart(parts, 'CAMKIT-10-W', 'Camfix and cam-screw kit, 10 pairs', Math.ceil((towerCount * 9) / 10), `${towerCount * 2 * 4} connector pairs required for ${towerCount * 2} fixed shelves, plus ${towerCount} spare pairs (one per tower).`, 'Hardware');

  return buildPickList([...parts.values()], towerCount);
}

export function buildDetailedWalkInParts(room = {}, runs = {}) {
  const parts = new Map();
  let towerCount = 0;

  planWalls.forEach((wall) => {
    const modules = Array.isArray(runs[wall]) ? runs[wall] : [];
    const heightKey = wallHeightKeys[wall];
    const height = Number(room[heightKey] || room.height || 96);
    const towerHeight = [72, 84, 96].includes(height) ? height : 96;

    if (!modules.length) return;

    towerCount += modules.length;
    if (towerHeight === 72) {
      addPart(parts, 'VD-14-72-W', 'Pantry divider panel 14" x 72"', modules.length + 1, 'Divider panels on all sides, including outer ends.', 'Panels');
    } else {
      addPart(parts, `VL-14-${towerHeight}-W`, `Left vertical panel 14" x ${towerHeight}"`, 1, `${wallLabels[wall]} outer left side panel.`, 'Panels');
      addPart(parts, `VR-14-${towerHeight}-W`, `Right vertical panel 14" x ${towerHeight}"`, 1, `${wallLabels[wall]} outer right side panel.`, 'Panels');
      addPart(parts, `VD-14-${towerHeight}-W`, `Shared divider panel 14" x ${towerHeight}"`, Math.max(0, modules.length - 1), `${wallLabels[wall]} shared dividers between connected towers.`, 'Panels');
    }

    modules.forEach((module) => {
      const code = getLayoutCode(module, towerHeight);
      const width = numberValue(module.width);
      const counts = getModulePartCounts(code, towerHeight, module, width);

      addPart(parts, `FS-${width}-14-W`, `Fixed shelf ${width}" x 14"`, counts.fixedShelves, code === 'HS' ? `Fixed shelves for ${width}" HS bays: top frame and shelf directly below the hanging section.` : `Fixed shelves for ${width}" bays.`, 'Shelves');
      addPart(parts, `SH-${width}-14-W`, `Adjustable shelf ${width}" x 14"`, counts.adjustableShelves, code === 'HS' ? `Adjustable shelves for ${width}" HS bays: lower shelves including the bottom shelf above the toe kick.` : `Adjustable shelves for ${width}" bays.`, 'Shelves');
      addPart(parts, `TKK-${width}-5-W`, `Toe-kick kit ${width}" x 5"`, 1, `Toe-kick kit for the ${wallLabels[wall].toLowerCase()} run.`, 'Kits');
      addPart(parts, `RK-${width}-S`, `Rod kit ${width}"`, counts.rods, `${wallLabels[wall]} complete hanging rod kit with one rod and one pair of rod brackets.`, 'Kits');
      addPart(parts, `DRK-${width}-5-13-W`, code === "PN" ? `Slim drawer kit ${width}" x 5" x 13"` : `Small drawer kit ${width}" x 5" x 13"`, counts.smallDrawers, 'Complete drawer kit with panels, rails, screws, and centered bar pull.', 'Kits');
      addPart(parts, `DRK-${width}-10-13-W`, `${code === "PN" ? "Deep" : "Large"} drawer kit ${width}" x 10" x 13"`, counts.largeDrawers, 'Complete drawer kit with panels, rails, screws, and centered bar pull.', 'Kits');
    });
  });

  addPart(parts, 'WLB-S-1', 'Wall bracket kit', towerCount * 2, 'Includes one L-bracket and one closet-connection screw. Wall fastener or anchor is not included; use the appropriate fastener for the wall type. Two kits per tower section.', 'Kits');
  addPart(parts, 'CAMKIT-10-W', 'Camfix and cam-screw kit, 10 pairs', Math.ceil((towerCount * 9) / 10), `${towerCount * 2 * 4} connector pairs required for ${towerCount * 2} fixed shelves, plus ${towerCount} spare pairs (one per tower).`, 'Hardware');

  return buildPickList([...parts.values()], towerCount);
}
