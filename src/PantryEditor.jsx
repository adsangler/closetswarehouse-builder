import React, { useState, useMemo, useEffect } from 'react';
import { pantryLayout, pantryParts, fitPantry } from './pantry.js';

export function usePantryParts(modules, manual) {
  const [records,setRecords] = useState([]);
  const enabled = modules.some(m=>m.code==='PN' && m.pantry);
  useEffect(()=>{
    if (!enabled) return;
    const controller = new AbortController();
    fetch('/api/planner-parts',{signal:controller.signal}).then(r=>r.json())
      .then(data=>setRecords(data.records || [])).catch(()=>{});
    return ()=>controller.abort();
  },[enabled]);
  return useMemo(()=>{
    const {rows,ready} = pantryParts(modules,records);
    return {extraParts:[...manual,...rows], pantryReady:ready, toeKit:records.find(r=>r.sku==='TKK-21-5-W')};
  },[modules,records,manual]);
}

// Keep optional 21-inch kits and previously saved loose parts separate from tower quantities.
export function PantryOptions({items, onChange, modules, toeKit}) {
  const count = modules.filter(m=>m.code==='PN' && Number(m.width)===21).length;
  const isKick = item=>item.sku==='TKK-21-5-W';
  const qty = items.filter(isKick).reduce((n,item)=>n+Number(item.quantity),0);
  const other = items.filter(item=>!isKick(item));
  if (!count && !items.length) return null;
  function setQty(n) {
    if (!n) return onChange(other);
    const kit=items.find(isKick) || {
      type:'toeKick', width:21, sku:toeKit.sku, name:'21″ toe kick kit', price:Number(toeKit.price),
      productUrl:toeKit.shopifyActive===false?'':'https://closetswarehouse.com/products/'+(toeKit.shopifyHandle||toeKit.sku).toLowerCase(),
    };
    onChange([...other,{...kit,quantity:n}]);
  }
  const button='min-h-11 min-w-11 rounded border border-stone-300 px-2 font-bold disabled:opacity-30';
  return <div className="grid gap-2 rounded bg-white p-3 text-sm">
    {(count>0 || qty>0) && <div className="flex items-center justify-between gap-2">
      <span>Optional 21″ toe kick kit</span>
      <div className="flex items-center gap-2">
        <button type="button" className={button} aria-label="Remove toe kick kit" disabled={!qty} onClick={()=>setQty(qty-1)}>−</button>
        {qty}
        <button type="button" className={button} aria-label="Add toe kick kit" disabled={qty>=count || !(Number(toeKit?.price)>0)} onClick={()=>setQty(qty+1)}>+</button>
      </div>
    </div>}
    {qty>count && <p className="text-xs text-orange-800">More toe kick kits than 21″ towers are included in this plan.</p>}
    {other.map((item,k)=><div className="flex items-center justify-between gap-2" key={k}>
      <span>{item.quantity} × {item.name || item.sku}</span>
      <button type="button" className={button} onClick={()=>onChange(items.filter(part=>part!==item))}>Remove</button>
    </div>)}
  </div>;
}

const inches = value => Number(Number(value).toFixed(2))+'″';

function WallSpace({width, ceiling, depth, opening, used, space}) {
  const reserved = Math.max(0,width-space);
  const free = Number((space-used).toFixed(2));
  return <div data-wall-space="" className="mt-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-2 text-xs">
    <div className="grid grid-cols-3 divide-x divide-stone-200 text-center" aria-live="polite">
      {[['Wall width',width],['Used',used],[free<0?'Over by':'Available',Math.abs(free)]].map(([label,value],i)=>
        <div key={label} className={i!==2?'text-stone-700':free<0?'text-red-700':'text-emerald-800'}>
          {label}<b className="block text-base tabular-nums">{inches(value)}</b>
        </div>)}
    </div>
    <div aria-hidden="true" className="my-2 flex h-2 overflow-hidden rounded-full bg-emerald-200">
      <div className={free<0?'bg-red-600':'bg-orange-600'} style={{width:100*Math.min(used,space)/Math.max(1,width)+'%'}} />
      <div className="ml-auto bg-stone-400" style={{width:100*reserved/Math.max(1,width)+'%'}} />
    </div>
    <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-stone-700">
      {depth!=null && <span>Depth {inches(depth)}</span>}
      <span>Ceiling {inches(ceiling)}</span>
      <span>Opening {inches(opening)}</span>
    </div>
    {reserved>0 && <p className="mt-1 text-center text-stone-600">{inches(reserved)} reserved for {depth!=null?'installation':'corners'} · {inches(space)} usable</p>}
  </div>;
}

export function RoomDisclosure({active, summary, onEdit, children}) {
  const [expanded,setExpanded] = useState(false);
  if (!active) return children;
  return <div className="rounded border border-stone-200 bg-white">
    <div className="flex items-center justify-between gap-1 px-2 text-xs font-bold">
      <button type="button" className="min-h-11 text-left" aria-expanded={expanded}
        onClick={()=>setExpanded(!expanded)}>{expanded?'▾ Hide measurements':'▸ '+summary}</button>
      <button type="button" className="min-h-11 shrink-0 px-1 text-orange-800" onClick={onEdit}>Edit room</button>
    </div>
    {expanded && children}
  </div>;
}

export function PantryEditor({modules,space,wallWidth,ceiling,depth,opening,alignment="center",selected,select,onChange,create,doorType,allowed=()=>true,left=0,right=0}) {
  const viewport = React.useRef(null);
  const [previous,setPrevious] = useState(null);
  const [warning,warn] = useState('');
  let i = modules.findIndex(m=>m.id===selected);
  if(i<0)i=Math.max(0,modules.findIndex((m,k)=>m.width>=24 && allowed(modules,k)));
  const m=modules[i];
  useEffect(()=>{
    const track=viewport.current;
    const bay=track?.querySelector('[aria-pressed="true"]');
    if (!bay) return;
    const box=bay.getBoundingClientRect(), frame=track.getBoundingClientRect();
    if (box.left<frame.left || box.right>frame.right) track.scrollLeft+=box.left-frame.left+(box.width-frame.width)/2;
  },[i,modules.length,selected]);
  const current = m && (m.pantry || {shelves:2,drawers:[]});
  const used = list => list.length ? list.reduce((s,t)=>s+Number(t.width)+.75,.75) : 0;
  const button='min-h-11 min-w-11 rounded border border-stone-300 px-2 py-2 font-bold disabled:opacity-30';
  function commit(next,id=m?.id) {
    if(used(next)>space+.01 && used(next)>=used(modules) && next.length>modules.length) return warn('This tower exceeds the available space.');
    if(next.some((t,k)=>t.pantry?.drawers?.length && (t.width<24 || !allowed(next,k))) &&
       !next.every((t,k)=>t.id===modules[k]?.id && t.width===modules[k].width)) return warn('That change would block a drawer. Remove the drawer first.');
    setPrevious(modules);warn('');select(id);onChange(next);
  }
  function edit(changes){commit(modules.map((t,k)=>k===i?{...t,...changes}:t))}
  function move(d){const a=modules.slice();a.splice(i+d,0,...a.splice(i,1));commit(a)}
  function row(label,h){
    const {shelves,drawers}=current;
    const quantity=h?drawers.filter(v=>v===h).length:shelves;
    const more=h?{shelves,drawers:[...drawers,h]}:{shelves:shelves+1,drawers};
    const less=h?{shelves,drawers:drawers.filter((_,k)=>k!==drawers.lastIndexOf(h))}:{shelves:shelves-1,drawers};
    return <div className="flex items-center justify-between gap-1 py-1">
      <div className="font-bold">{label}<p className="text-xs font-normal text-stone-600">{h?h+'″ high':'First 2 included'}</p></div>
      <div className="flex items-center gap-2">
        <button type="button" aria-label={'Remove '+label} className={button} disabled={!quantity} onClick={()=>edit({pantry:less})}>−</button>
        <strong aria-live="polite" className="w-5 text-center">{quantity}</strong>
        <button type="button" aria-label={'Add '+label} className={button+' bg-orange-700 text-white'} disabled={(h>0 && !canDraw) || !pantryLayout(more,m.width)} onClick={()=>edit({pantry:more})}>+</button>
      </div>
    </div>
  }
  const showDoor = doorType != null && !!m;
  const span = Math.max(showDoor ? Number(wallWidth) : space, used(modules), 1);
  const sliding = doorType==='sliding';
  const canDraw=m && m.width>=24 && allowed(modules,i);
  const layout = current && pantryLayout(current,m.width);
  const fitsDrawer = h => pantryLayout({...current,drawers:[...current.drawers,h]},m.width);
  return <div className="min-w-0 bg-white p-1 text-sm sm:p-3" data-pantry-editor="">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <strong>72″ high · 14″ deep</strong>
      <div className="flex gap-2">
        {previous && <button type="button" className={button} onClick={()=>{onChange(previous);setPrevious(null);warn('')}}>Undo</button>}
        <button type="button" className={button} onClick={()=>commit(fitPantry(space,left,right).map(create),null)}>Auto-fit</button>
      </div>
    </div>
    <WallSpace width={Number(wallWidth)} space={Math.max(0,space)} used={used(modules)} ceiling={ceiling} depth={depth} opening={opening} />
    {showDoor && <div className="mx-auto mt-3 flex max-w-lg justify-between gap-1 text-center text-xs">
      <span>Left return <b className="block">{inches(left)}</b></span>
      <span className="font-bold text-teal-800">Door opening <b className="block">{inches(opening)}</b></span>
      <span>Right return <b className="block">{inches(right)}</b></span>
    </div>}
    <div className="pantry-viewport" style={{width:span*4.8+8,marginInline:"auto"}} ref={viewport}>
      <div className="relative" style={showDoor ? {minWidth:span*2.9,width:'calc(var(--wall-unit) * '+span+')','--wall-unit':'clamp(2.9px, calc(100cqw / '+span+'), 4.8px)'} : undefined}>
      {showDoor && <div aria-hidden="true" className="pantry-clearance" style={{gridTemplateColumns:[left,Number(opening),right].map(v=>v+'fr').join(' ')}}>
        <div className="pantry-return" />
        <div className="pantry-opening">{sliding && <div className="h-full w-1/2 border-r-2 border-dashed border-teal-800" />}</div>
        <div className="pantry-return" />
      </div>}
      {m ? <div className="pantry-front" style={{
        '--run':Math.max(used(modules),1), '--space':span,
        '--minimum':Math.ceil(used(modules)*2.9)+'px',
        marginLeft:alignment==='left'?0:'auto', marginRight:alignment==='right'?0:'auto'
      }}>
      {modules.map((t,k)=>{
        const layout=pantryLayout(t.pantry || {shelves:2,drawers:[]},t.width);
        return <button key={t.id} type="button" aria-label={'Tower '+(k+1)+', '+t.width+' inches'} aria-pressed={k===i} onClick={()=>{select(t.id);warn('')}} style={{flex:t.width}} className="pantry-bay">
          <span className="pantry-number">Tower {k+1}</span>
          <span className="pantry-case">
          {layout?.shelves.map(s=><span key={s.y} className={'absolute left-0 w-full shadow pantry-board '+(s.fixed?'h-1 bg-white':'h-0.5 bg-stone-500')} style={{bottom:s.y/72*100+'%'}}/>)}
          {layout?.drawers.map(d=><span key={d.centerY} className="absolute left-0 flex w-full items-center justify-center border border-stone-300 bg-white" style={{height:d.height/72*100+'%',bottom:(d.centerY-d.height/2)/72*100+'%'}}><span className="h-0.5 w-4 bg-stone-600"/></span>)}
          </span><span className="pantry-width">{t.width}″</span>
        </button>
      })}
      </div> : <p className="p-4 text-center">Add a tower or use Auto-fit to get started.</p>}
      </div>
    </div>
    {showDoor && <p className="mx-auto mb-3 max-w-lg text-center text-xs text-stone-700">
      {(left>0 || right>0) && 'Striped areas are side walls. '}
      {sliding ? 'Drawers must fit entirely on one side of the dashed line within the opening.' : 'Drawers must fit fully inside the door opening.'}
    </p>}
    <div className="mx-auto max-w-xl">
    {m && <>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <strong>Tower {i+1} · {m.width}″</strong>
        <div className="flex gap-1"><button type="button" className={button} disabled={!i} aria-label="Move tower left" onClick={()=>move(-1)}>←</button>
        <button type="button" className={button} disabled={i===modules.length-1} aria-label="Move tower right" onClick={()=>move(1)}>→</button></div>
      </div>
      <p className="mb-2 text-xs text-stone-600">Select a tower above. Use arrows to switch the order.</p>
      <div className="mb-2 border-y border-stone-200 pb-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold">Tower width</span>
          <button type="button" className="inline-flex min-h-11 items-center gap-1 px-1 text-sm font-bold text-red-700 hover:underline"
            onClick={()=>commit(modules.filter(t=>t!==m),null)}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>
            </svg>
            Remove tower
          </button>
        </div>
        <div role="group" aria-label="Tower width" className="grid grid-cols-4 gap-1.5">
          {[18,21,24,30].map(w=>{
            const active=w===Number(m.width);
            const blocked=(current.drawers.length>0 && w<24) || (w>m.width && used(modules)+w-m.width>space);
            return <button type="button" key={w} aria-pressed={active} disabled={blocked}
              className={button+(active?' border-orange-700 bg-orange-700 text-white':' bg-white enabled:hover:border-orange-700')}
              onClick={()=>{if(!active) edit({width:w,label:'Pantry '+w+'″'})}}>{w}″</button>
          })}
        </div>
      </div>
      {row('Adjustable shelf',0)}
      {(m.width>=24 || current.drawers.length>0) && <>{row('Slim drawer',6)}{row('Deep drawer',10)}</>}
      {!canDraw && <div role="status" className="my-2 rounded bg-amber-50 p-2 text-sm">
        {m.width<24 ? 'This tower is shelves only. Choose 24″ or 30″ for drawers.' : sliding ? 'This tower must fit inside one half of the sliding door opening to allow drawers.' : 'A side wall blocks this tower. Move it fully inside the opening to add drawers.'}
        {modules.map((t,k)=>t.width>=24 && allowed(modules,k) && <button key={t.id} type="button" className="block min-h-11 font-bold underline" onClick={()=>{select(t.id);warn('')}}>Add drawers in Tower {k+1}</button>)}
      </div>}
      {canDraw && <div aria-live="polite" className="text-xs font-bold">
        {layout?.bottomFixed && <p>The fixed shelf moved below the drawer stack.</p>}
        {!fitsDrawer(10) && <p>{fitsDrawer(6)?'Only a slim drawer fits now.':'No more drawers fit with this layout.'}</p>}
      </div>}
      <p className="my-2 rounded bg-stone-100 p-2 text-xs"><b>Heights are adjustable.</b> Drawers stack from the bottom. Shelves spread evenly through the open space. Adjust drawer and shelf heights during installation.</p>
      <p className="text-xs">Additional shelves and drawers are priced separately.</p>
    </>}
    <details open={!modules.length}><summary className="cursor-pointer font-bold">Add tower</summary>
      {[18,21,24,30].map(w=><button key={w} type="button" className={button} disabled={used(modules)+w+(modules.length ? .75 : 1.5)>space} onClick={()=>{const t=create(w);commit([...modules,t],t.id)}}>{w}″</button>)}
    </details>
    {warning && <p role="alert" className="text-red-700">{warning}</p>}
    </div>
  </div>
}

export function AvailableProducts({kits,parts}) {
  const links = new Map();
  for (const item of [...kits,...parts]) {
    if (/^https:\/\/(?:www\.)?closetswarehouse\.com\/products\/[\w-]+\/?$/i.test(item?.productUrl)) links.set(item.productUrl,item);
  }
  if (!links.size) return null;
  return <section className="print-hide rounded bg-white p-3">
    <h3 className="font-bold">Available products</h3>
    <p className="text-sm">Individual items only. Some parts of your plan may be unavailable online.</p>
    {[...links].map(([url,item])=><a key={url} href={url} target="_blank" rel="noopener noreferrer" className="inline-block min-h-11 p-2 font-bold underline">{item.sku || item.name || url.split('/').pop()}</a>)}
  </section>;
}
