import { wallPricesFromSummaries } from '../src/wallPrices.js';
import { getWallAlignment } from '../src/wallAlignment.js';
import { priceValidity } from '../src/estimateValidity.js';
import { aggregatePartsBySku, buildPickList, pickListGroups, comparePickParts } from '../src/pickList.js';
import { wallLabels, buildDetailedReachInParts, buildDetailedWalkInParts, getTowerPartCounts } from '../src/partList.js';
import { fetchAirtableQuoteByReference, sendJson } from './_airtable.js';

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function titleCaseWords(value) {
  return String(value || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function sendHtml(res, statusCode, html) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.end(html);
}

function formatDate(value) {
  if (!value) {
    return '';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function formatMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    return '';
  }

  return number.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatNumber(value, digits = 2) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return '';
  }

  return number.toFixed(digits).replace(/\.?0+$/, '');
}

function formatInches(value) {
  const number = formatNumber(value);
  return number ? `${number}"` : '';
}

function getPosition(module = {}, fallbackIndex = 0) {
  const rawIndex = Number(module.index);
  return Number.isFinite(rawIndex) ? rawIndex + 1 : fallbackIndex + 1;
}

function getWalkInWallHeight(room = {}, wall = '') {
  const wallName = String(wall).replace(/Return$/, '');
  const height = Number(room[`${wallName}Height`] || room.height);
  return [72, 84, 96].includes(height) ? height : undefined;
}

function getPlanModules(quote = {}) {
  const runModules = quote.runs && typeof quote.runs === 'object'
    ? Object.entries(quote.runs).flatMap(([wall, modules]) => (
      Array.isArray(modules) ? modules.map((module, index) => ({
        ...module,
        wall,
        index,
        height: module.height || module.planHeight || module.towerHeight || getWalkInWallHeight(quote.room, wall),
      })) : []
    ))
    : [];
  return runModules.length ? runModules : (Array.isArray(quote.modules) ? quote.modules : []);
}

function normalizeStructuralHardware(materials = [], modules = [], defaultHeight = 84) {
  if (!Array.isArray(materials) || !modules.length) return materials;

  const shelfTargets = modules.reduce((targets, module) => {
    const width = Number(module.width);
    if (!Number.isFinite(width) || width <= 0) return targets;
    const height = Number(module.height || module.planHeight || module.towerHeight || defaultHeight || 84);
    const counts = getTowerPartCounts(module.code || module.configCode, height, module.pantry, width);
    const current = targets.get(width) || { fixed: 0, adjustable: 0 };
    current.fixed += counts.fixedShelves;
    current.adjustable += counts.adjustableShelves + (module.additions?.shelves || 0);
    targets.set(width, current);
    return targets;
  }, new Map());

  const fixedShelfCount = [...shelfTargets.values()].reduce((sum, target) => sum + target.fixed, 0);
  const camConnectorCount = fixedShelfCount * 4;
  const normalizedShelfSkus = new Set();

  const normalized = materials.map((part) => {
    const sku = String(part.sku || '').toUpperCase();
    const category = String(part.category || '').toLowerCase();
    const fixedMatch = sku.match(/^FS-(\d+)-14-W$/);
    const adjustableMatch = sku.match(/^SH-(\d+)-14-W$/);
    if (category === 'shelves' && fixedMatch) {
      const quantity = shelfTargets.get(Number(fixedMatch[1]))?.fixed;
      if (quantity == null) return { ...part, details: getCustomerFacingPartDetails(part) };
      if (normalizedShelfSkus.has(sku)) return { ...part, quantity: 0 };
      normalizedShelfSkus.add(sku);
      return { ...part, quantity, details: `Fixed shelves for ${fixedMatch[1]}" bays.` };
    }
    if (category === 'shelves' && adjustableMatch) {
      const quantity = shelfTargets.get(Number(adjustableMatch[1]))?.adjustable;
      if (quantity == null) return { ...part, details: getCustomerFacingPartDetails(part) };
      if (normalizedShelfSkus.has(sku)) return { ...part, quantity: 0 };
      normalizedShelfSkus.add(sku);
      return { ...part, quantity, details: `Adjustable shelves for ${adjustableMatch[1]}" bays.` };
    }
    if (sku === 'CAMKIT-10-W') {
      return {
        ...part,
        name: 'Camfix and cam-screw kit, 10 pairs',
        quantity: Math.ceil(camConnectorCount / 10),
        details: `${camConnectorCount} connector pairs required for ${fixedShelfCount} fixed shelves at four pairs per shelf.`,
      };
    }
    return part;
  });

  for (const [width, target] of shelfTargets) {
    const fixedSku = `FS-${width}-14-W`;
    const adjustableSku = `SH-${width}-14-W`;
    if (!normalizedShelfSkus.has(fixedSku)) {
      normalized.push({
        category: 'Shelves',
        sku: fixedSku,
        name: `Fixed shelf ${width}" x 14"`,
        quantity: target.fixed,
        details: `Fixed shelves for ${width}" bays.`,
      });
    }
    if (!normalizedShelfSkus.has(adjustableSku)) {
      normalized.push({
        category: 'Shelves',
        sku: adjustableSku,
        name: `Adjustable shelf ${width}" x 14"`,
        quantity: target.adjustable,
        details: `Adjustable shelves for ${width}" bays.`,
      });
    }
  }

  if (!normalized.some((part) => String(part.sku || '').toUpperCase() === 'CAMKIT-10-W')) {
    normalized.push({
      category: 'Hardware',
      sku: 'CAMKIT-10-W',
      name: 'Camfix and cam-screw kit, 10 pairs',
      quantity: Math.ceil(camConnectorCount / 10),
      details: `${camConnectorCount} connector pairs required for ${fixedShelfCount} fixed shelves at four pairs per shelf.`,
    });
  }

  return normalized;
}

function getPrintableMaterials(quote = {}, modules = [], isWalkIn = false) {
  // Before toe kicks became standard, the pantry editor offered this exact
  // add-on. Only credit matching 21-inch pantry bays, never loose extras.
  const includedKicks = modules.filter(m => Number(m.width) === 21 &&
    ['PN', 'PN2D'].includes(m.code || m.configCode)).length;
  function withoutLegacyKicks(rows, extras = false) {
    let remaining = includedKicks;
    return rows.flatMap(part => {
      if (!remaining || part.sku !== 'TKK-21-5-W' || part.name !== '21″ toe kick kit' ||
          (!extras && !/^added parts$/i.test(part.category))) return [part];
      const covered = Math.min(remaining, Number(part.quantity));
      remaining -= covered;
      return part.quantity > covered ? [{ ...part, quantity: part.quantity - covered }] : [];
    });
  }
  const savedMaterials = withoutLegacyKicks(Array.isArray(quote.materials) ? quote.materials : []);
  if (savedMaterials.length) {
    const normalized = normalizeStructuralHardware(savedMaterials, modules, quote.height || quote.planDetails?.height || quote.room?.height);
    const kicks = new Map();
    for (const module of modules) {
      if (!Number(module.width)) continue;
      const sku = 'TKK-' + Number(module.width) + '-5-W';
      kicks.set(sku, (kicks.get(sku) || 0) + 1);
    }
    for (const [sku, quantity] of kicks) {
      const board = normalized.find(p => p.sku === sku && !/^added parts$/i.test(p.category));
      if (board) board.quantity = quantity;
      else normalized.push({ sku, quantity, category: 'Toe kicks', name: 'Toe-kick board' });
    }
    return buildPickList(normalized, modules.length);
  }

  const materials = isWalkIn
    ? buildDetailedWalkInParts(quote.room, quote.runs)
    : buildDetailedReachInParts(modules, quote.height || quote.planDetails?.height || 84);
  const extraParts = withoutLegacyKicks(Array.isArray(quote.extraParts) ? quote.extraParts : [], true);
  return buildPickList([
    ...materials,
    ...extraParts.filter(item=>!item.pantryAuto).map(({ sku, name, quantity }) => ({
      category: 'Added parts', sku, name: name || sku, quantity,
    })),
  ]);
}

function getReachInDetails(quote = {}) {
  const details = { ...quote, ...(quote.planDetails || {}) };
  const doorLabels = {
    regular: 'No door / regular',
    bifold: 'Bi-fold',
    sliding: 'Sliding',
  };

  return [
    ['Height', formatInches(details.height || quote.height)],
    ['Wall alignment', ['left', 'right'].includes(details.alignment) ? titleCaseWords(details.alignment) : 'Center'],
    ['Wall width', formatInches(details.wallWidth || quote.wallWidth)],
    ['Room depth', formatInches(details.roomDepthInput || details.roomDepth)],
    ['Clear depth', formatInches(details.clearDepth)],
    ['Ceiling', formatInches(details.ceilingHeight)],
    ['Opening', formatInches(details.openingWidth)],
    ['Return walls', [formatInches(details.openingLeft), formatInches(details.openingRight)].filter(Boolean).join(' / ')],
    ['Door', doorLabels[details.doorType] || details.doorType || 'No door / regular'],
    ['Assembled width', formatInches(details.assembledWidth || quote.assembledWidth)],
    ['Required width', formatInches(details.requiredWidth || quote.requiredWidth)],
    ['Remaining width', formatInches(details.remainingWidth)],
  ].filter(([, value]) => value);
}

function getModuleDisplayName(module = {}) {
  const width = formatInches(module.width) || (module.width ? `${module.width}"` : '');
  const label = String(module.label || module.name || module.displayName || '')
    .replace(/\s*\/\s*\d+(?:\.\d+)?\"?\s*bay$/i, '')
    .replace(/\s+\d+(?:\.\d+)?\"?$/g, '')
    .trim();
  const cleanLabel = label || String(module.displayName || '').replace(/\s*\/.*$/g, '').trim();

  return [cleanLabel, width ? `${width} bay` : ''].filter(Boolean).join(' / ');
}

function getCustomerFacingPartDetails(part = {}) {
  return String(part.details || '')
    .replace(/;\s*no doubled side panels\.?/gi, '.')
    .replace(/\s*Round up to the next bag of 20 only when needed\.?/gi, '')
    .trim();
}

const printFooter = '<p class="footer">Use this saved plan reference for warehouse pickup quoting and support. Prices and availability are subject to confirmation by Closets Warehouse.</p>';

function renderMaterialsTable(materials = []) {
  if (!Array.isArray(materials) || !materials.length) {
    return printFooter;
  }

  const displayMaterials = aggregatePartsBySku(materials);
  const categoryOrder = pickListGroups;
  const categories = [...new Set(displayMaterials.map((part) => part.category || 'Parts'))]
    .sort((left, right) => {
      const leftIndex = categoryOrder.indexOf(left);
      const rightIndex = categoryOrder.indexOf(right);
      return (leftIndex < 0 ? categoryOrder.length : leftIndex) - (rightIndex < 0 ? categoryOrder.length : rightIndex)
        || String(left).localeCompare(String(right), undefined, { sensitivity: 'base' });
    });

  return `
    <section class="pick-list">
      <h2>Pick List</h2>
      ${categories.map((category, index) => {
        const categoryParts = displayMaterials
          .filter((part) => (part.category || 'Parts') === category)
          .sort(comparePickParts);
        return `
          <div class="part-category">
            <h3>${escapeHtml(category)}</h3>
            <table>
              <thead><tr><th>Qty</th><th>SKU</th><th>Part</th><th>Description</th></tr></thead>
              <tbody>${categoryParts.map((part) => `
                <tr>
                  <td>${escapeHtml(part.quantity || '')}</td>
                  <td>${escapeHtml(part.sku || '')}</td>
                  <td>${escapeHtml(part.name || part.label || '')}</td>
                  <td>${escapeHtml(getCustomerFacingPartDetails(part))}</td>
                </tr>
              `).join('')}</tbody>
            </table>
            ${index === categories.length - 1 ? printFooter : ''}
          </div>
        `;
      }).join('')}
    </section>
  `;
}

function renderDrawings(drawings, drawingPrices) {
  if (!Array.isArray(drawings) || !drawings.length) return '';

  return `
    <section class="drawings">
      <h2>Plan Drawings</h2>
      ${drawings.map((drawing) => `
        <figure class="${drawing.title === 'Plan View' ? 'plan-view-figure' : ''}">
          <figcaption>${escapeHtml(drawing.title || 'Plan drawing')}${Object.hasOwn(drawingPrices, drawing.title) ? '<strong class="wall-price">' + escapeHtml(drawingPrices[drawing.title]) + '</strong>' : ''}${/front|elevation/i.test(drawing.title || '') ? ' — SH = Adjustable Shelf; FS = Fixed Shelf' : ''}</figcaption>
          <img src="${escapeHtml(drawing.dataUrl || '')}" alt="${escapeHtml(drawing.title || 'Plan drawing')}">
        </figure>
      `).join('')}
    </section>
  `;
}

function getEstimatePlanPath(planUrl) {
  if (!planUrl) return '';

  try {
    // Saved plans may contain either an absolute storefront URL or an
    // application-relative planner URL. Both should load the current drawing
    // components instead of falling back to an older embedded SVG whose bay
    // labels can overlap.
    const url = new URL(planUrl, 'https://planner.local');
    url.searchParams.set('estimate', '1');
    return `${url.pathname}${url.search}`;
  } catch {
    return '';
  }
}

function renderLiveDrawingLoader(planPath, drawingPrices, savedDrawings = []) {
  if (!planPath) return '';

  const savedTitles = savedDrawings.map((drawing) => drawing.title || 'Plan drawing');

  return `
    <section class="drawings live-drawings" id="live-drawings">
      <h2>${savedTitles.length ? 'Additional Plan Drawings' : 'Plan Drawings'}</h2>
      <p class="muted" id="drawing-status">Checking plan drawings...</p>
      <div id="drawing-output"></div>
      <iframe class="drawing-source-frame" id="drawing-source" title="Saved plan drawing source" src="${escapeHtml(planPath)}"></iframe>
    </section>
    <script>
      (() => {
        const drawingPrices = ${JSON.stringify(drawingPrices)};
        const frame = document.getElementById('drawing-source');
        const section = document.getElementById('live-drawings');
        const output = document.getElementById('drawing-output');
        const status = document.getElementById('drawing-status');
        const savedTitles = new Set(${JSON.stringify(savedTitles)});
        if (!frame || !section || !output) return;

        const inlineSvgStyles = (source, clone) => {
          const sourceNodes = [source, ...source.querySelectorAll('*')];
          const cloneNodes = [clone, ...clone.querySelectorAll('*')];
          const properties = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline', 'opacity'];
          sourceNodes.forEach((node, index) => {
            const target = cloneNodes[index];
            if (!target) return;
            const computed = frame.contentWindow.getComputedStyle(node);
            properties.forEach((property) => target.style.setProperty(property, computed.getPropertyValue(property)));
          });
        };

        let drawingAttempts = 0;
        const loadDrawings = () => {
          try {
            const drawingGroups = [...frame.contentDocument.querySelectorAll('[data-saved-plan-drawing]')];
            const drawings = drawingGroups.flatMap((group) => [...group.querySelectorAll('svg')].map((svg) => ({
              title: svg.dataset.drawingTitle || group.dataset.savedPlanDrawing || 'Plan drawing',
              svg,
            })));
            if (!drawings.length && drawingAttempts++ < 60) {
              setTimeout(loadDrawings, 250);
              return;
            }
            if (!drawings.length) throw new Error('No drawings found');
            output.innerHTML = '';
            const titleCounts = {};
            drawings.forEach(({ title, svg }) => {
              if (savedTitles.has(title)) return;
              const figure = document.createElement('figure');
              const caption = document.createElement('figcaption');
              const clone = svg.cloneNode(true);
              titleCounts[title] = (titleCounts[title] || 0) + 1;
              const displayTitle = title === 'Wall Elevations' ? 'Wall Elevation ' + titleCounts[title] : title;
              inlineSvgStyles(svg, clone);
              clone.removeAttribute('class');
              clone.setAttribute('aria-label', displayTitle);
              if (displayTitle === 'Plan View') figure.className = 'plan-view-figure';
              caption.textContent = displayTitle;
              if (Object.hasOwn(drawingPrices, displayTitle)) {
                const price = document.createElement('strong');
                price.className = 'wall-price';
                price.textContent = drawingPrices[displayTitle];
                caption.append(price);
              }
              if (/front|elevation/i.test(displayTitle)) caption.append(' — SH = Adjustable Shelf; FS = Fixed Shelf');
              figure.append(caption, clone);
              output.appendChild(figure);
            });
            status.remove();
            section.hidden = output.children.length === 0;
            document.documentElement.dataset.drawingsReady = 'true';
            window.dispatchEvent(new Event('saved-plan-drawings-ready'));
          } catch {
            status.textContent = 'Open the editable planner to view this plan’s drawings.';
            section.hidden = false;
            document.documentElement.dataset.drawingsReady = 'unavailable';
            window.dispatchEvent(new Event('saved-plan-drawings-ready'));
          }
        };
        frame.addEventListener('load', loadDrawings);
        if (frame.contentDocument?.readyState === 'complete') loadDrawings();
      })();
    </script>
  `;
}

function renderDefinitionList(items = []) {
  if (!items.length) {
    return '';
  }

  return `
    <dl class="details">
      ${items.map(([label, value]) => `
        <div>
          <dt>${escapeHtml(label)}</dt>
          <dd>${escapeHtml(value)}</dd>
        </div>
      `).join('')}
    </dl>
  `;
}

function renderModulesTable(modules = []) {
  if (!modules.length) {
    return '<p class="muted">No module details were saved with this plan.</p>';
  }

  return `
    <table>
      <thead>
        <tr>
          <th>Position (left to right)</th>
          <th>Configuration</th>
          <th>Width</th>
          ${modules.some(m => m.height) ? '<th>Height</th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${modules.map((module, index) => `
          <tr>
            <td>${escapeHtml(getPosition(module, index))}</td>
            <td>${escapeHtml(getModuleDisplayName(module))}</td>
            <td>${escapeHtml(formatInches(module.width) || module.width || '')}</td>
            ${modules.some(m => m.height) ? `<td>${escapeHtml(formatInches(module.height))}</td>` : ''}
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderWalkInDetails(quote = {}) {
  const room = quote.room || {};
  const roomItems = [
    ['Back wall', formatInches(room.backWidth || room.width)],
    ['Left wall', formatInches(room.leftDepth || room.depth)],
    ['Right wall', formatInches(room.rightDepth || room.depth)],
    ['Ceiling', formatInches(room.ceilingHeight || room.height || quote.height)],
    ['Opening', formatInches(room.openingWidth)],
    ['Return walls', [formatInches(room.openingLeft), formatInches(room.openingRight)].filter(Boolean).join(' / ')],
  ].filter(([, value]) => value);

  const runEntries = Object.entries(quote.runs || {})
    .map(([wall, run]) => [wall, Array.isArray(run) ? run : (Array.isArray(run?.modules) ? run.modules : [])])
    .filter(([, modules]) => modules.length);

  return `
    ${renderDefinitionList(roomItems)}
    ${runEntries.length ? `
      <section class="subsection">
        <h2>Wall Runs</h2>
        ${runEntries.map(([wall, modules]) => `
          <div class="run">
            <h3>${escapeHtml(titleCaseWords(wall))} · Aligned ${getWallAlignment(room, wall)}</h3>
            ${renderModulesTable((wall === 'left' || wall === 'leftReturn' ? [...modules].reverse() : modules).map((module, index) => ({ ...module, index })))}
          </div>
        `).join('')}
      </section>
    ` : ''}
  `;
}

export function renderPrintablePlan({ record, autoPrint = false }) {
  const quote = record.quote || {};
  const quoteId = record.quoteId || quote.quoteId || '';
  const planType = record.planType || quote.planType || quote.internalType || 'Closet plan';
  const submittedAt = record.submittedAt || quote.submittedAt || '';
  const price = formatMoney(record.estimatedPrice || quote.estimatedPrice);
  const modules = getPlanModules(quote);
  const isWalkIn = String(quote.internalType || planType).toLowerCase().includes('walk');
  const wallPrices = isWalkIn ? wallPricesFromSummaries(quote.wallSummaries) : {};
  const drawingPrices = Object.fromEntries(Object.entries(wallPrices).map(([wall, amount]) =>
    [wallLabels[wall] + ' Front View', formatMoney(amount)]));
  const editablePlanUrl = record.planUrl || quote.planUrl || '';
  const estimatePlanPath = getEstimatePlanPath(editablePlanUrl);
  const materials = getPrintableMaterials(quote, modules, isWalkIn);
  const drawings = Array.isArray(quote.drawings) ? quote.drawings : [];

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(quoteId || 'Saved Plan')} - Closets Warehouse</title>
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; color: #1c1917; font-family: Arial, Helvetica, sans-serif; background: #f5f5f4; }
      .page { width: min(8.5in, calc(100vw - 24px)); margin: 24px auto; padding: 0.5in; background: #fff; box-shadow: 0 12px 30px rgb(28 25 23 / 12%); }
      .topbar { display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; border-bottom: 2px solid #1c1917; padding-bottom: 18px; }
      .brand { margin: 0 0 6px; font-size: 14px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: #d95d23; }
      h1 { margin: 0; font-size: 28px; line-height: 1.1; }
      h2 { margin: 28px 0 12px; font-size: 18px; line-height: 1.2; border-bottom: 1px solid #e7e5e4; padding-bottom: 8px; }
      h3 { margin: 14px 0 8px; font-size: 15px; }
      .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
      .button { display: inline-flex; min-height: 38px; align-items: center; justify-content: center; padding: 9px 12px; border: 0; border-radius: 6px; background: #d95d23; color: #fff; font: inherit; font-size: 13px; font-weight: 800; text-decoration: none; cursor: pointer; white-space: nowrap; }
      .button.secondary { background: #1c1917; }
      .summary { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 18px 0 0; }
      .summary-item, .details div { border: 1px solid #e7e5e4; border-radius: 6px; padding: 10px; }
      .label, dt { display: block; margin: 0 0 4px; color: #78716c; font-size: 11px; font-weight: 800; text-transform: uppercase; }
      .value, dd { margin: 0; color: #1c1917; font-size: 14px; font-weight: 700; }
      .details { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 0; }
      table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 13px; }
      th, td { border: 1px solid #e7e5e4; padding: 8px; text-align: left; vertical-align: top; }
      th { background: #f5f5f4; color: #44403c; font-size: 11px; text-transform: uppercase; }
      .muted { color: #57534e; font-size: 13px; font-weight: 600; }
      .footer { margin-top: 28px; padding-top: 12px; border-top: 1px solid #e7e5e4; color: #78716c; font-size: 12px; }
      .subsection, .run { break-inside: avoid; }
      .part-category { margin-top: 18px; break-inside: avoid-page; }
      figure { margin: 14px 0 22px; break-inside: avoid; }
      .wall-price { margin: 0 10px; font-size: 16px; white-space: nowrap; color: #065f46; }
      figcaption { margin-bottom: 8px; font-size: 14px; font-weight: 800; }
      figure img { display: block; width: 100%; max-height: 7.25in; margin: 0 auto; object-fit: contain; border: 1px solid #e7e5e4; background: #fff; }
      figure svg { display: block; width: 100%; height: auto; max-height: 7.25in; margin: 0 auto; border: 1px solid #e7e5e4; background: #fff; }
      .plan-view-figure { text-align: center; }
      .plan-view-figure img, .plan-view-figure svg { width: min(100%, 7.2in); }
      .drawing-source-frame { position: fixed; left: -10000px; top: 0; width: 1200px; height: 900px; visibility: hidden; pointer-events: none; }
      @media (max-width: 680px) {
        .page { width: 100%; margin: 0; padding: 20px; box-shadow: none; }
        .topbar, .summary, .details { display: grid; grid-template-columns: 1fr; }
        .actions { justify-content: stretch; }
        .button { width: 100%; }
      }
      @media print {
        @page { margin: 0.45in; }
        body { background: #fff; }
        .page { width: auto; margin: 0; padding: 0; box-shadow: none; }
        .screen-only { display: none !important; }
        h2, .summary-item, .details div, tr { break-inside: avoid; }
        h2, h3 { break-after: avoid-page; }
        .drawings, .pick-list { break-before: page; }
        .drawings > h2, .pick-list > h2 { margin-top: 0; }
        .pick-list th, .pick-list td { padding: 6px 8px; }
        .footer { margin-top: 16px; }
        figure { break-inside: avoid-page; page-break-inside: avoid; }
        .drawings figure + figure { break-before: page; page-break-before: always; }
        figure img, figure svg { max-height: 8.65in; }
      }
    </style>
  </head>
  <body>
    <main class="page">
      <header class="topbar">
        <div>
          <p class="brand">Closets Warehouse</p>
          <h1>Saved Plan Reference</h1>
          ${record.roomName || quote.roomName ? `<p class="muted">Room: ${escapeHtml(record.roomName || quote.roomName)}</p>` : ''}
          <p class="muted">Plan ID: ${escapeHtml(quoteId || 'Not available')}</p>
        </div>
        <div class="actions screen-only">
          <button class="button" type="button" onclick="window.print()">Print / Save PDF</button>
          ${editablePlanUrl ? `<a class="button secondary" href="${escapeHtml(editablePlanUrl)}">Open editable planner</a>` : ''}
        </div>
      </header>

      <section class="summary">
        <div class="summary-item"><span class="label">Plan type</span><span class="value">${escapeHtml(planType)}</span></div>
        <div class="summary-item"><span class="label">Saved</span><span class="value">${escapeHtml(formatDate(submittedAt) || 'Not available')}</span></div>
        <div class="summary-item"><span class="label">Estimated price</span><span class="value">${escapeHtml(price || 'Not available')}</span></div>
        <div class="summary-item"><span class="label">Price expiration</span><span class="value">${escapeHtml(priceValidity({ createdAt: submittedAt }, quoteId))}</span></div>
      </section>

      <section>
        <h2>Plan Details</h2>
        ${isWalkIn ? renderWalkInDetails(quote) : renderDefinitionList(getReachInDetails(quote))}
      </section>

      ${!isWalkIn ? `
        <section>
          <h2>Modules</h2>
          ${renderModulesTable(modules)}
        </section>
      ` : ''}

      ${estimatePlanPath ? '' : renderDrawings(drawings, drawingPrices)}
      ${renderLiveDrawingLoader(estimatePlanPath, drawingPrices)}

      ${renderMaterialsTable(materials)}

    </main>
    ${autoPrint ? `<script>
      window.addEventListener('load', () => {
        if (!document.getElementById('drawing-source')) setTimeout(() => window.print(), 250);
      });
      window.addEventListener('saved-plan-drawings-ready', () => setTimeout(() => window.print(), 250), { once: true });
    </script>` : ''}
  </body>
</html>`;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const requestUrl = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
    const quoteId = requestUrl.searchParams.get('quoteId') || '';
    const email = requestUrl.searchParams.get('email') || '';

    if (!quoteId || !email) {
      sendHtml(res, 400, renderPrintablePlan({
        record: {
          quoteId: quoteId || 'Missing plan ID',
          customer: { email },
          quote: { planType: 'Saved plan lookup' },
        },
      }));
      return;
    }

    const record = await fetchAirtableQuoteByReference({ quoteId, email });

    if (!record) {
      sendHtml(res, 404, renderPrintablePlan({
        record: {
          quoteId,
          customer: { email },
          quote: { planType: 'Saved plan not found' },
        },
      }));
      return;
    }

    sendHtml(res, 200, renderPrintablePlan({
      record,
      autoPrint: requestUrl.searchParams.get('print') === '1',
    }));
  } catch (error) {
    sendHtml(res, 500, renderPrintablePlan({
      record: {
        quoteId: 'Unable to load plan',
        quote: { planType: 'Saved plan reference' },
      },
    }));
  }
}
