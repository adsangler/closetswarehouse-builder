import test from 'node:test';
import assert from 'node:assert/strict';
import {adjustableShelfCount} from '../src/shelfCounts.js';
import {buildDetailedReachInParts,getTowerPartCounts} from '../src/partList.js';
import {renderPrintablePlan} from '../api/quote-print.js';
test('pantry has exactly two fixed and two adjustable shelves only at 72 inches',()=>{
  assert.deepEqual(getTowerPartCounts('PN',72),{fixedShelves:2,adjustableShelves:2,rods:0,smallDrawers:0,largeDrawers:0});
  assert.throws(()=>adjustableShelfCount('PN',84));
  assert.throws(()=>adjustableShelfCount('S7',72));
});
for(const width of [18,21,24,30]) test(`${width}-inch pantry uses divider ends and eight pins`,()=>{
  const parts=buildDetailedReachInParts([{code:'PN',width}],72);
  assert.equal(parts.find(p=>p.sku==='VD-14-72-W').quantity,2);
  assert.ok(!parts.some(p=>/^V[LR]-/.test(p.sku)));
  assert.equal(parts.find(p=>p.sku==='TKK-'+width+'-5-W').quantity,1);
  assert.equal(parts.find(p=>p.sku===`FS-${width}-14-W`).quantity,2);
  assert.equal(parts.find(p=>p.sku===`SH-${width}-14-W`).quantity,2);
  assert.equal(parts.find(p=>p.sku==='PIN-20-S').quantity,1);
});
test('connected pantry run shares one divider per joint',()=>{
  const parts=buildDetailedReachInParts([{code:'PN',width:18},{code:'PN',width:30}],72);
  assert.equal(parts.find(p=>p.sku==='VD-14-72-W').quantity,3);
});
test('24+24 pantry with two slim drawers retains shelves and shares divider',()=>{
  const modules=[{code:'PN2D',width:24},{code:'PN',width:24}];
  assert.deepEqual(getTowerPartCounts('PN2D',72),{fixedShelves:2,adjustableShelves:2,rods:0,smallDrawers:2,largeDrawers:0});
  const parts=buildDetailedReachInParts(modules,72);
  for(const [sku,qty] of [['VD-14-72-W',3],['FS-24-14-W',4],['SH-24-14-W',4],['DRK-24-5-13-W',2],['PIN-20-S',1]])assert.equal(parts.find(p=>p.sku===sku)?.quantity,qty);
  assert.ok(!parts.some(p=>/^V[LR]-|^DRK-24-10/.test(p.sku)));
  const html=renderPrintablePlan({record:{quote:{height:72,modules,materials:parts},quoteId:'PN2D-TEST'}});
  assert.match(html,/DRK-24-5-13-W/);
  assert.match(html,/TKK-24-5-W/);
});
for(const widths of [[18,18],[18,18,18],[24,18,24],[24,24,24],[30,30]]) test(`connected pantry ${widths.join('+')} has shared panels, correct shelves, and pin packs`,()=>{
  const parts=buildDetailedReachInParts(widths.map(width=>({code:'PN',width})),72);
  assert.equal(parts.find(p=>p.sku==='VD-14-72-W').quantity,widths.length+1);
  assert.ok(!parts.some(p=>/^V[LR]-/.test(p.sku)));
  for(const width of new Set(widths)) for(const prefix of ['FS','SH']) {
    assert.equal(parts.find(p=>p.sku===`${prefix}-${width}-14-W`).quantity,widths.filter(w=>w===width).length*2);
  }
  assert.equal(parts.find(p=>p.sku==='PIN-20-S').quantity,Math.ceil(widths.length*8/20));
});
test('saved and reconstructed pantry pick lists retain divider ends and toe-kick hardware',()=>{
  const modules=[{code:'PN',width:24,label:'Pantry'}];
  for(const materials of [[],buildDetailedReachInParts(modules,72),buildDetailedReachInParts(modules,72).filter(p=>!p.sku.startsWith("TKK-"))]) {
    const html=renderPrintablePlan({record:{quote:{height:72,modules,materials},quoteId:'PANTRY-TEST'}});
    assert.match(html,/VD-14-72-W/);
    assert.match(html,/SH-24-14-W/);
    assert.doesNotMatch(html,/VL-14|VR-14/);
    assert.match(html,/TKK-24-5-W/);
  }
});

for (const walk of [false, true]) {
  test((walk ? 'walk-in' : 'reach-in') + ' pantry print counts hardware once including legacy optional kick', () => {
    const modules = [21,24,24].map((width,i)=>({code:'PN',width,pantry:{shelves:i ? 2 : 3,drawers:[]}}));
    const plan = walk
      ? { planType:'walk-in', room:{backHeight:72,leftHeight:72}, runs:{back:modules.slice(1),left:[modules[0]]} }
      : { planType:'reach-in',height:72,modules };
    const legacy = {category:'Added parts',sku:'TKK-21-5-W',name:'21″ toe kick kit',quantity:1};
    const old = buildDetailedReachInParts(modules,72).filter(p=>!p.sku.startsWith('TKK-'));
    for (const materials of [[],[...old,legacy]]) {
      const html = renderPrintablePlan({record:{quote:{...plan,materials,extraParts:[legacy]}}});
      const rows = [...html.matchAll(/<tr>\s*<td>(\d+)<\/td>\s*<td>([^<]*)<\/td>\s*<td>([^<]*)<\/td>/g)];
      for(const [key,qty] of Object.entries({
        'FS-21-14-W':2,'FS-24-14-W':4,'SH-21-14-W':3,'SH-24-14-W':4,
        'TKK-21-5-W':1,'TKK-24-5-W':2,'Rafix connector':27,'Rafix screw':27,
        'Toe-kick bracket':6,'Euro screw':24,'PIN-20-S':2,
      })) assert.deepEqual(rows.filter(r=>(r[2]||r[3])===key).map(r=>Number(r[1])),[qty],key);
      assert.match(html,/28 shelf pins required/);
    }
    const extra = {...legacy,name:'Extra toe kick kit'};
    const html = renderPrintablePlan({record:{quote:{...plan,extraParts:[extra]}}});
    assert.match(html,/Extra toe kick kit/);
  });
}
