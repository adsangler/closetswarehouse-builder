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
test('72 inch front and 3D layout keep legacy kits and give custom bays fixed middle and top',()=>{
  const render=t=>buildTowerLayout({height:72},t);
  assert.equal(render({code:'PN',width:21}).shelves.length,4);
  assert.deepEqual(render(tower(21)).shelves.map(s=>s.y),[35.625,71.25]);
  const layout=render(tower(24,4,[10,6,6,6,6]));
  assert.deepEqual(layout.drawers.map(d=>[d.centerY,d.height]),[[5,10],[13,6],[19,6],[25,6],[31,6]]);
  assert.equal(layout.shelves.length,6);
  assert.ok(layout.shelves.every(s=>s.y>=34));
  assert.equal(pantryLayout({shelves:0,drawers:Array(12).fill(6)},30),null);
  assert.equal(pantryLayout({shelves:0,drawers:Array(8).fill(10)},30),null);
  for(const w of [18,21])assert.equal(pantryLayout({shelves:0,drawers:[6]},w),null);
});
test('overflow moves one fixed shelf under the entire stack and returns it when drawers are removed',()=>{
  for(const width of [24,30]){
    for(const drawers of [Array(6).fill(6),Array(11).fill(6),Array(4).fill(10),Array(7).fill(10),[10,10,10,6]]){
      const bay=tower(width,0,drawers);
      const layout=buildTowerLayout({height:72},bay);
      assert.deepEqual(layout.shelves.map(s=>s.y),[0,71.25]);
      let y=.75;
      for(const d of layout.drawers){
        assert.equal(d.centerY-d.height/2,y);
        y+=d.height;
      }
      assert.ok(y<=71.25);
      for(const parts of [buildDetailedReachInParts([bay],72),buildDetailedWalkInParts({backHeight:72},{back:[bay]})]){
        assert.equal(parts.find(p=>p.sku.startsWith('FS-')).quantity,2);
        assert.equal(parts.filter(p=>p.sku.startsWith('DRK-')).reduce((s,r)=>s+r.quantity,0),drawers.length);
      }
    }
    const upper=pantryLayout({shelves:3,drawers:[10,10,10,6]},width);
    assert.ok(upper.shelves.filter(s=>!s.fixed).every(s=>s.y>36.75 && s.y+.75<71.25));
    assert.equal(pantryLayout({shelves:1,drawers:Array(7).fill(10)},width),null);
    assert.deepEqual(pantryLayout({shelves:0,drawers:[10,10,10]},width).shelves.map(s=>s.y),[35.625,71.25]);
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
    const picked=buildPickList(base,3,{pantry:true,toeKickCount:0});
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
