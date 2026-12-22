import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildResolvedParts} from '../api/_part-pricing.js';

test('Rafix component costs override stale direct cost without replacing explicit retail',()=>{
 const data={parts:[{id:'pack',fields:{'Item Code':'CAMKIT-10-W','Total Cost':0.05,retail_price:7.5}}],
 components:[{id:'housing',fields:{'Component Name':'housing',Cost:0.2697}},{id:'bolt',fields:{'Component Name':'bolt',Cost:0.1573}}],
 partComponents:['housing','bolt'].map(id=>({fields:{Part:['pack'],Component:[id],'Component Quantity':10}}))};
 const result=buildResolvedParts(data)[0].resolved;
 assert.equal(result.cost,4.27);
 assert.equal(result.costSource,'components');
 assert.equal(result.price,7.5);
 data.components[0].fields.Cost=0.3;
 assert.equal(buildResolvedParts(data)[0].resolved.cost,4.57);
});

test('toe-kick includes eight euro screws and preserves non-hardware pricing behavior',()=>{
 const data={parts:[{id:'toe',fields:{'Item Code':'TKK-24-5-W','Total Cost':5.3,retail_price:9.32}}],
 components:[{id:'board',fields:{Cost:3.98}},{id:'bracket',fields:{Cost:0.6}},{id:'screw',fields:{Cost:0.02}}],
 partComponents:[['board',1],['bracket',2],['screw',8]].map(([id,q])=>({fields:{Part:['toe'],Component:[id],'Component Quantity':q}}))};
 assert.equal(buildResolvedParts(data)[0].resolved.cost,5.34);
 data.parts[0].fields['Item Code']='OTHER';
 assert.equal(buildResolvedParts(data)[0].resolved.cost,5.3);
});

test('a shared screw row supplies four Euro screws per drawer at both widths',()=>{
  const parts=['24','30'].map(id=>({id,fields:{'Item Code':'DRK-'+id+'-5-13-W','Total Cost':20,retail_price:44}}));
  const components=[{id:'euro',fields:{'Component Name':'Euro Screw',Cost:0.02,Price:0.04}}];
  const partComponents=[{fields:{Part:['24','30'],Component:['euro'],'Component Quantity':4}}];
  for(const {resolved:r} of buildResolvedParts({parts,components,partComponents})){
    assert.equal(r.components.length,1);
    assert.equal(r.components[0].quantity,4);
    assert.equal(r.componentCost,0.08);
    assert.equal(r.componentPrice,0.16);
    assert.equal(r.cost,20);
    assert.equal(r.price,44);
  }
});
