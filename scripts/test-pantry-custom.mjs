import test from 'node:test';
import assert from 'node:assert/strict';
import { pantryLayout, fitPantry, pantryParts } from '../src/pantry.js';
import { buildTowerLayout } from '../src/towerLayout.js';
import { buildDetailedWalkInParts, buildDetailedReachInParts } from '../src/partList.js';
import { buildPickList } from '../src/pickList.js';
import { encodePlanPayload, decodePlanPayload } from '../src/planUrls.js';

const tower = (width, shelves=0, drawers=[])=>({code:'PN',width,pantry:{shelves,drawers}});
test('pantry fit uses shared dividers, prefers fewer bays, and puts wider bays on the return side',()=>{
  assert.deepEqual(fitPantry(88),[30,24,30]);
  assert.deepEqual(fitPantry(56,0,10),[21,30]);
  assert.deepEqual(fitPantry(56.25,0,10),[24,30]);
  for(let space=0;space<240;space++){
    const bays=fitPantry(space);
    if(bays.length)assert.ok(bays.reduce((s,w)=>s+w+.75,.75)<=space);
  }
});
test('pantries have a bottom adjustable board and fixed midpoint and top',()=>{
  for(const t of [{code:'PN',width:21},{code:'PN2D',width:24},tower(18,2),tower(30,2)]){
    const {shelves}=buildTowerLayout({height:72},t);
    assert.equal(shelves.length,4);
    assert.deepEqual(shelves[0],{y:5,fixed:false});
    assert.deepEqual(shelves.filter(s=>s.fixed).map(s=>s.y),[35.625,71.25]);
  }
  for(const w of [18,21])assert.equal(pantryLayout({shelves:2,drawers:[6]},w),null);
});
test('drawer stacks and adjustable shelves clear both fixed shelves',()=>{
  for(const width of [24,30]){
    for(const drawers of [Array(9).fill(6),Array(5).fill(10),[10,10,10,6],[10,6,6,6,6]]){
      const bay=tower(width,2,drawers);
      const layout=pantryLayout(bay.pantry,width);
      const intervals=[...layout.shelves.map(s=>[s.y,s.y+.75]),...layout.drawers.map(d=>[d.centerY-d.height/2,d.centerY+d.height/2])].sort((a,b)=>a[0]-b[0]);
      assert.equal(intervals.length,drawers.length+4);
      intervals.forEach(([start,end],i)=>assert.ok(start>=(i?intervals[i-1][1]:5) && end<=72));
      for(const parts of [buildDetailedReachInParts([bay],72),buildDetailedWalkInParts({backHeight:72},{back:[bay]})]){
        assert.equal(parts.find(p=>p.sku.startsWith('FS-')).quantity,2);
        assert.equal(parts.filter(p=>p.sku.startsWith('DRK-')).reduce((s,r)=>s+r.quantity,0),drawers.length);
      }
    }
    assert.equal(pantryLayout({shelves:2,drawers:Array(10).fill(6)},width),null);
  }
});
test('both pick lists and saved plans include two shelves per tower and only charge overage per tower',()=>{
  const modules=[tower(24,3,[6,10]),tower(24,0),tower(21,2)];
  const records=['SH-24-14-W','DRK-24-5-13-W','DRK-24-10-13-W'].map((sku,i)=>({sku,price:[15.31,61.51,72.93][i]}));
  assert.equal(pantryParts(modules,[]).ready,false);
  const {rows,ready}=pantryParts(modules,records);
  assert.ok(ready);
  assert.equal(rows.reduce((sum,r)=>sum+r.quantity*r.price,0).toFixed(2),'149.75');
  const restored=decodePlanPayload(encodePlanPayload({modules,extraParts:rows}));
  assert.deepEqual(pantryParts(restored.modules,records).rows,rows);
  for(const base of [buildDetailedReachInParts(modules,72),buildDetailedWalkInParts({backHeight:72},{back:modules})]){
    const picked=buildPickList(base,3);
    for(const name of ['Rafix connector','Rafix screw']) assert.equal(picked.find(p=>p.name===name).quantity,27);
    assert.equal(picked.find(p=>p.name==='Toe-kick bracket').quantity,6);
    const qty=sku=>picked.filter(p=>p.sku===sku).reduce((s,r)=>s+r.quantity,0);
    assert.equal(qty('SH-24-14-W'),5);
    assert.equal(qty('SH-21-14-W'),2);
    assert.equal(qty('FS-24-14-W'),4);
    assert.equal(qty('DRK-24-5-13-W'),1);
    assert.equal(qty('DRK-24-10-13-W'),1);
    assert.equal(qty('PIN-20-S'),2);
  }
});

import { normalizeQuoteSubmission } from '../api/_quote-normalize.js';
import { renderPrintablePlan } from '../api/quote-print.js';
import { summarizePublishedPlan } from '../api/public-plans.js';
test('custom pantry survives quote normalization, warehouse print and public layout',()=>{
  const modules=[tower(24,6,[6,10])];
  const planUrl='https://closetswarehouse-builder.vercel.app/?plan='+encodePlanPayload({modules,planDetails:{height:72}});
  const quote=normalizeQuoteSubmission({planUrl,planType:'reach-in',modules,height:72,materials:buildDetailedReachInParts(modules,72)});
  assert.deepEqual(quote.modules[0].pantry,modules[0].pantry);
  const html=renderPrintablePlan({record:{quoteId:'test',quote}});
  assert.match(html, /<td>6<\/td>\s*<td>SH-24-14-W<\/td>/);
  assert.match(html,/DRK-24-5-13-W/);
  const summary=summarizePublishedPlan({id:'20261221-101',createdAt:'2026-12-21',planUrl});
  const saved=decodePlanPayload(new URL(summary.plannerUrl).searchParams.get('plan'));
  assert.deepEqual(saved.modules[0].pantry,modules[0].pantry);
});

for (const width of [24,30]) for (const walk of [false,true]) {
  test((walk?'walk':'reach')+' pantry '+width+' mixed drawer clearance and printed mounting hardware',()=>{
    const modules=[tower(width,2,[10,6,10,6,10]),tower(24,2)];
    const room={backHeight:72,leftHeight:72};
    const runs={back:[modules[0]],left:[modules[1]]};
    const {drawers,shelves}=pantryLayout(modules[0].pantry,width);
    assert.deepEqual(drawers.map(d=>d.height),[10,6.28,10,6.28,10]);
    assert.equal(drawers.filter(d=>d.centerY<36).length,3);
    for (const d of drawers) {
      const lo=d.centerY-d.height/2, hi=d.centerY+d.height/2;
      for (const s of shelves) assert.ok(hi+.125<=s.y+1e-8 || lo>=s.y+.75+.125-1e-8);
      for (const other of drawers) if (d!==other)
        assert.ok(Math.abs(d.centerY-other.centerY)>=(d.height+other.height)/2+.125-1e-8);
    }
    const materials=walk?buildDetailedWalkInParts(room,runs):buildDetailedReachInParts(modules,72);
    const extraParts=materials.filter(p=>p.sku.startsWith('DRK-')).map(p=>({...p,pantryAuto:true}));
    for (const saved of [materials,[]]) {
      const quote=normalizeQuoteSubmission({modules,height:72,extraParts,materials:saved,
        ...(walk?{room,runs,planType:'walk-in'}:{planType:'reach-in'})});
      const html=renderPrintablePlan({record:{quote}});
      const rows=[...html.matchAll(/<tr>\s*<td>(\d+)<\/td>\s*<td>([^<]*)<\/td>\s*<td>([^<]*)<\/td>/g)];
      for (const [key,n] of [['DRK-'+width+'-5-13-W',2],['DRK-'+width+'-10-13-W',3],
        ['Left drawer track',5],['Right drawer track',5],['Euro screw',36]]) {
        assert.deepEqual(rows.filter(r=>(r[2]||r[3])===key).map(r=>Number(r[1])),[n]);
      }
      assert.match(html,/16 for toe kicks\. 20 for drawer tracks \(2 per track\)/);
      assert.doesNotMatch(html,/Slim drawer kit .*? x 6&quot;/);
    }
  });
}
