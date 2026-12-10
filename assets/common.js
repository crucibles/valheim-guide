/* Shared code for every page: lookups into the wiki data, the site header,
   and the fuzzy search box. Pages call VG.mountHeader(...) then VG.initSearch(...). */
(function(){
const VD = window.VD || {items:[], mobs:[], alias:{}};
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();

/* ---------- lookups ---------- */
const BIOMES = [
  ['Meadows','#b7d39a'],['Black Forest','#7a9a80'],['Swamp','#9a9a6a'],['Mountains','#c9d6e6'],['Plains','#e6c57a'],
  ['Mistlands','#a99bd0'],['Ashlands','#e0703c'],['Deep North','#e8f1fa'],['Ocean','#6fa8c9']
];
const BIOME_COLOR = Object.fromEntries(BIOMES);
const itemByName = new Map(VD.items.map(i => [norm(i.name), i]));
const mobByName  = new Map(VD.mobs.map(m => [norm(m.name), m]));
const itemById   = new Map(VD.items.map(i => [i.id, i]));
const mobById    = new Map(VD.mobs.map(m => [m.id, m]));
function variants(n){
  const k = norm(n).replace(/\s*\(.*?\)\s*/g,' ').trim(), out = [norm(n).trim(), k];
  if (VD.alias[k]) out.push(norm(VD.alias[k]));
  if (k.endsWith('ves')) out.push(k.slice(0,-3)+'f');
  if (k.endsWith('ies')) out.push(k.slice(0,-3)+'y');
  if (k.endsWith('es'))  out.push(k.slice(0,-2));
  if (k.endsWith('s'))   out.push(k.slice(0,-1));
  return out.flatMap(v => [v, norm(VD.alias[v] || '')]).filter(Boolean);
}
const lookup = map => n => { for (const v of variants(n)) { const x = map.get(v); if (x) return x; } return null; };
const findItem = lookup(itemByName), findMob = lookup(mobByName);
const itemUrl = i => `items.html?id=${encodeURIComponent(i.id)}`;
const mobUrl  = m => `creatures.html?id=${encodeURIComponent(m.id)}`;
const wikiUrl = page => `https://valheim.fandom.com/wiki/${encodeURIComponent(String(page).replace(/ /g,'_'))}`;

const GROUPS = ['Materials','Food','Meads','Weapons','Armor & shields','Ammo','Tools','Transport','Trinkets','Seeds','Trophies','Crafting stations','Furniture','Building'];
// boats, the cart, portals and mount saddles: anything that moves you or your cargo
const isTransport = i => /\b(sailing|transport)\b|teleports players/i.test(i.usage || '') || /saddle$/i.test(i.name);
// the wiki types these "Misc" or "Tool"; give them a type that says what they are
VD.items.forEach(i => { if (!isTransport(i)) return;
  const u = i.usage || '';
  i.type = /saddle$/i.test(i.name) ? 'Saddle' : /sailing/i.test(u) ? 'Boat' : /teleports/i.test(u) ? 'Portal' : 'Cart'; });
function itemGroup(i){
  const t = (i.type||'').toLowerCase(), k = i.kind;
  if (isTransport(i)) return 'Transport';
  if (k === 'structure') return t === 'crafting' ? 'Crafting stations' : t === 'furniture' || /^fire/i.test(i.stats?.comfort || '') ? 'Furniture' : 'Building';
  if (t === 'trophy') return 'Trophies';
  if (/mead/.test(t)) return 'Meads';
  if (/food|feast|fish/.test(t)) return 'Food';
  if (/arrow|bolt|ammo/.test(t)) return 'Ammo';
  if (/^(tool|pickaxe)$/.test(t)) return 'Tools';
  if (k === 'armor' || /head|body|chest|legs|cape|shield/.test(t)) return 'Armor & shields';
  if (k === 'weapon') return 'Weapons';
  if (k === 'trinket' || /trinket|accessory/.test(t)) return 'Trinkets';
  if (/seed/.test(t)) return 'Seeds';
  return 'Materials';
}
function icon(i, px){
  const g = esc((i && i.name || '?')[0]);
  return `<span class="ic" style="width:${px}px;height:${px}px">${i && i.icon
    ? `<img src="${esc(i.icon)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'gl',textContent:'${g}'}))">`
    : `<span class="gl">${g}</span>`}</span>`;
}
function portrait(m, cls=''){
  const g = esc((m && m.name || '?')[0]);
  return `<span class="pt ${cls}">${m && m.pic
    ? `<img src="${esc(m.pic)}" alt="${esc(m.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'gl',textContent:'${g}'}))">`
    : `<span class="gl">${g}</span>`}</span>`;
}
const mobBiome = m => (m.biomes||[]).find(b => BIOME_COLOR[b]) || 'Other';
const bossFirst = (a,b) => (+a.boss) - (+b.boss) || (parseFloat(a.hp?.[0])||0) - (parseFloat(b.hp?.[0])||0);

/* small inline "creature + loot icons" card used by the guide and creature pages */
function mobRow(m){
  const loot = (m.drops||[]).map(d => { const it = findItem(d.item); return it
      ? `<a href="${itemUrl(it)}" title="${esc(it.name)}${d.s0?` (${esc(d.s0)})`:''}">${icon(it,30)}</a>` : ''; }).join('');
  const bits = [m.hp?.[0] && `HP ${esc(m.hp[0])}`, m.weak && `weak to ${esc(m.weak.split(/[,\s]+/).filter(Boolean).join(', '))}`].filter(Boolean).join(' · ');
  return `<div class="mob"><a href="${mobUrl(m)}" aria-label="${esc(m.name)}">${portrait(m)}</a><div class="mb">
    <a class="mn" href="${mobUrl(m)}">${esc(m.name)}</a>${m.boss?'<span class="tagboss">Boss</span>':''}
    <div class="ms">${bits || '&nbsp;'}</div>${loot?`<div class="loot">${loot}</div>`:''}</div></div>`;
}

/* ---------- header ---------- */
function mountHeader({current, sub=''}){
  const h = document.getElementById('site');
  const L = [['index.html','Journey','journey'],['guide.html','Guide','guide'],['items.html','Items','items'],['creatures.html','Creatures','creatures'],['bosses.html','Bosses','bosses'],['gear.html','Gear','gear'],['farming.html','Farming','farming'],['base.html','Base','base'],['status.html','Status','status'],['guide.html#faq','FAQ','faq'],['guide.html#play','Play with us','play']];
  h.innerHTML = `<div class="wrap bar1">
      <a class="brand" href="index.html">ᚠ Valheim Guide</a>
      <nav class="mainlinks" aria-label="Site">${L.map(([href,t,k]) => `<a href="${href}"${k===current?' class="cur" aria-current="page"':''}>${t}</a>`).join('')}</nav>
      <div class="search" role="search">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input id="q" type="search" placeholder="Search items, creatures, bosses…" autocomplete="off" spellcheck="false" aria-label="Search" aria-controls="results" aria-expanded="false">
        <kbd>/</kbd><div class="results" id="results" role="listbox"></div>
      </div>
    </div>${sub ? `<div class="bar2"><div class="wrap">${sub}</div></div>` : ''}`;
  // keep the scroll offset equal to the real header height (it wraps on phones)
  const set = () => document.documentElement.style.setProperty('--navh', h.offsetHeight + 'px');
  set(); new ResizeObserver(set).observe(h);
}

/* Highlight the pill of the section in view. Scrolls ONLY the pill strip sideways:
   calling scrollIntoView() here would cancel the page's own smooth scroll. */
function trackSections(pillBox, sections){
  const pills = [...pillBox.querySelectorAll('a')];
  const obs = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    pills.forEach(p => {
      const on = p.getAttribute('href') === '#' + e.target.id;
      p.classList.toggle('active', on);
      if (on) pillBox.scrollTo({left: p.offsetLeft - pillBox.clientWidth/2 + p.offsetWidth/2, behavior:'smooth'});
    });
  }), {rootMargin:'-35% 0px -60% 0px'});
  sections.forEach(s => obs.observe(s));
}

/* ---------- fuzzy search ---------- */
function osa(a,b){
  const m=a.length,n=b.length; if(!m) return n; if(!n) return m;
  const d=Array.from({length:m+1},(_,i)=>{const r=new Array(n+1).fill(0); r[0]=i; return r;});
  for(let j=0;j<=n;j++) d[0][j]=j;
  for(let i=1;i<=m;i++) for(let j=1;j<=n;j++){
    const c=a[i-1]===b[j-1]?0:1;
    d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+c);
    if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1]) d[i][j]=Math.min(d[i][j],d[i-2][j-2]+1);
  }
  return d[m][n];
}
const isStart = (t,i) => i===0 || /[^a-z0-9]/.test(t[i-1]);
function fuzzy(q, t){
  const i=t.indexOf(q);
  if(i>=0) return { s: 100 + (isStart(t,i)?30:0) + (q.length===t.length?60:0) - i*0.3, idx:[...Array(q.length)].map((_,k)=>i+k) };
  if(q.length>=2){
    let idx=[], ti=0, s=0, prev=-2, ok=true;
    for(const c of q){ while(ti<t.length&&t[ti]!==c) ti++; if(ti>=t.length){ok=false;break;} s+=(ti===prev+1?6:1)+(isStart(t,ti)?5:0); idx.push(ti); prev=ti; ti++; }
    if(ok){ const span=idx[idx.length-1]-idx[0]+1; if(span<=q.length*2+2) return { s: 45 + s - (span-q.length), idx }; }
  }
  if(q.length>=3){
    const maxd = q.length<=4 ? 1 : q.length<=8 ? 2 : 3; let best=null;
    for(const m of t.matchAll(/[a-z0-9]+/g)){
      const w=m[0], d=Math.min(osa(q,w), osa(q,w.slice(0,q.length)));
      if(d<=maxd && (!best || d<best.d)) best={ d, s: 38 - d*9, idx:[...Array(Math.min(w.length,q.length))].map((_,k)=>m.index+k) };
    }
    if(best) return best;
  }
  return null;
}
function rank(entries, raw, limit=14){
  const q=norm(raw).trim(); if(!q) return [];
  const toks=q.split(/\s+/), res=[];
  for(const e of entries){
    let total=0, idx=new Set(), ok=true;
    for(const t of toks){
      const a=fuzzy(t,e.n);
      if(a){ total+=a.s; a.idx.forEach(x=>idx.add(x)); continue; }
      const c=e.hay.indexOf(t);
      if(c>=0){ total+=35 + (isStart(e.hay,c)?10:0); continue; }
      ok=false; break;
    }
    const whole = toks.length>1 && fuzzy(q,e.n);
    if(whole && whole.s+40 > (ok?total:0)){ ok=true; total=whole.s+40; idx=new Set(whole.idx); }
    if(ok) res.push({ e, total: total - e.name.length*0.15 + (e.boost||0), idx });
  }
  return res.sort((a,b)=>b.total-a.total).slice(0,limit);
}
function entry(o){ return Object.assign(o, { n: norm(o.name), hay: norm(`${o.kind} ${o.place||''} ${o.ctx||''}`) }); }
const ENTRIES = [];
function addEntries(list){ list.forEach(o => ENTRIES.push(entry(o))); }
addEntries(VD.items.map(i => ({ name:i.name, kind:i.type || itemGroup(i), place:itemGroup(i), ctx:i.desc, icon:i.icon, href:itemUrl(i), boost:3 })));
addEntries(VD.mobs.map(m => ({ name:m.name, kind:m.boss?'Boss':'Creature', place:(m.biomes||[]).join(', '), ctx:(m.drops||[]).map(d=>d.item).join(', '), icon:m.pic, href:mobUrl(m), boost:6 })));
// guide topics that live on their own pages, so every page's search can find them
addEntries([
  ['Taming animals','Farming','How to tame boars, wolves, lox and asksvin','farming.html#taming'],
  ['Tame a boar','Farming','Berries, mushrooms, carrots, turnips, onions','farming.html#boar'],
  ['Tame a wolf','Farming','Raw meat or fish; starred wolves at night','farming.html#wolf'],
  ['Tame a lox','Farming','Cloudberries, barley or flax; ride with a Lox saddle','farming.html#lox'],
  ['Chicken farm','Farming','Eggs from Haldor, hatch them by a fire','farming.html#hen'],
  ['Tame an asksvin','Farming','Smoke puffs, vineberries or fiddleheads','farming.html#asksvin'],
  ['Breeding animals','Farming','Love points, population caps, eggs','farming.html#breeding'],
  ['Gardening','Farming','Cultivator, tilled soil, open sky, spacing','farming.html#gardening'],
  ['Planting crops','Farming','Carrots, turnips, onions, barley, flax, magecaps','farming.html#crops'],
  ['Planting trees','Farming','Beech, birch, oak, pine and fir saplings','farming.html#trees'],
  ['Beekeeping','Farming','Queen bee, beehive, honey','farming.html#bees'],
  ['FAQ','Help','Frequently asked questions','guide.html#faq'],
  ['What to do next','Journey','Progress checklist: next goals, armor set and boss prep','index.html'],
  ['Base progression','Base','What to build in each biome: upgrades, comfort, looks','base.html#path'],
  ['Crafting station levels','Base','Workbench, Forge, Cauldron, Black forge and Galdr table upgrades','base.html#stations'],
  ['Comfort calculator','Base','Work out your comfort and Rested time','base.html#comfort'],
  ['Building styles','Base','Wood, stone, darkwood, black marble, Grausten, Ashwood','base.html#looks'],
  ['Boss summon items','Bosses','What every boss needs at its altar and how to get it','bosses.html#summary'],
  ['Summon Eikthyr','Bosses','2 Deer trophies from deer in the Meadows','bosses.html#eikthyr'],
  ['Summon The Elder','Bosses','3 Ancient seeds from Greydwarf nests and brutes','bosses.html#elder'],
  ['Summon Bonemass','Bosses','10 Withered bones from Sunken Crypts','bosses.html#bonemass'],
  ['Summon Moder','Bosses','3 Dragon eggs from Drake nests','bosses.html#moder'],
  ['Summon Yagluth','Bosses','5 Fuling totems from Fuling villages','bosses.html#yagluth'],
  ['Summon The Queen','Bosses','Sealbreaker from 9 fragments in Infested Mines','bosses.html#queen'],
  ['Summon Fader','Bosses','3 Bells from Bell fragments in Charred Fortresses','bosses.html#fader'],
  ['Summon Kall Fimbulbringer','Bosses','3 Malicious Blood from Jotun raids','bosses.html#kall'],
].map(([name,kind,ctx,href]) => ({ name, kind, place:'Guide', ctx, href, boost:4 })));
const known = name => !!(findItem(name) || findMob(name));

function hl(name, idx){ return [...name].map((ch,i)=>idx.has(i)?`<mark>${esc(ch)}</mark>`:esc(ch)).join(''); }
function initSearch(){
  const qEl=document.getElementById('q'), rEl=document.getElementById('results');
  let hits=[], sel=0;
  const draw = () => {
    const v=qEl.value.trim();
    if(!v){ rEl.classList.remove('open'); qEl.setAttribute('aria-expanded','false'); return; }
    hits=rank(ENTRIES, v); sel=0;
    rEl.innerHTML = hits.length ? hits.map((h,i)=>`<a class="r${i===sel?' sel':''}" role="option" data-i="${i}" href="${esc(h.e.href||'#')}">
        <span class="ri">${h.e.icon?`<img src="${esc(h.e.icon)}" alt="" referrerpolicy="no-referrer">`:`<i style="background:${h.e.color||'var(--gold)'}"></i>`}</span>
        <span class="rb"><div class="nm">${hl(h.e.name,h.idx)}</div>
        <div class="mt">${esc(h.e.kind)}${h.e.place&&h.e.place!==h.e.kind?` · ${esc(h.e.place)}`:''}</div>
        ${h.e.ctx?`<div class="cx">${esc(h.e.ctx)}</div>`:''}</span></a>`).join('')
      : `<div class="hint">Nothing matches “${esc(v)}”. Try fewer letters or another spelling.</div>`;
    rEl.classList.add('open'); qEl.setAttribute('aria-expanded','true');
  };
  const setSel = i => { const b=rEl.querySelectorAll('.r'); if(!b.length) return; sel=(i+b.length)%b.length; b.forEach((x,k)=>x.classList.toggle('sel',k===sel)); b[sel].scrollIntoView({block:'nearest'}); };
  const go = h => { rEl.classList.remove('open'); qEl.blur(); if(h.e.go) h.e.go(); else location.href = h.e.href; };
  qEl.addEventListener('input', draw);
  qEl.addEventListener('focus', () => { if(qEl.value.trim()) draw(); });
  qEl.addEventListener('keydown', e => {
    if(e.key==='ArrowDown'){ e.preventDefault(); setSel(sel+1); }
    else if(e.key==='ArrowUp'){ e.preventDefault(); setSel(sel-1); }
    else if(e.key==='Enter'){ e.preventDefault(); if(hits[sel]) go(hits[sel]); }
    else if(e.key==='Escape'){ qEl.value=''; draw(); qEl.blur(); }
  });
  rEl.addEventListener('click', e => { const a=e.target.closest('.r'); if(!a) return; const h=hits[+a.dataset.i]; if(h && h.e.go){ e.preventDefault(); go(h); } });
  document.addEventListener('click', e => { if(!e.target.closest('.search')) rEl.classList.remove('open'); });
  document.addEventListener('keydown', e => {
    if(e.key==='/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !document.body.classList.contains('lb-open')){ e.preventDefault(); qEl.focus(); qEl.select(); }
  });
}

/* ---------- what each crafting-station level lets you make ----------
   A recipe needs the station at its "crafting level"; each upgrade of the item needs one level more
   (Iron sword: Forge 2 to make, Forge 3/4/5 for item levels 2/3/4). */
const CRAFT = {};
VD.items.forEach(it => { if (it.kind === 'structure' || it.kind === 'stub') return;
  new Set((it.src || []).map(norm)).forEach(k => (CRAFT[k] ||= []).push(it)); });
const gOrder = it => { const g = GROUPS.indexOf(itemGroup(it)); return g < 0 ? 99 : g; };
const byGroup = (a, b) => gOrder(a[0] || a) - gOrder(b[0] || b) || (a[0] || a).name.localeCompare((b[0] || b).name);
function craftsAt(stName, maxLv){
  const list = CRAFT[norm(stName)] || [];
  const newAt = {}, upAt = {}, capped = new Set(), guessed = new Set();
  list.forEach(it => {
    const raw = parseInt(it.stats?.['crafting level']);
    if (!raw) guessed.add(it.name);
    const cl = Math.max(1, raw || 1);
    (newAt[cl] ||= []).push(it);
    for (let q = 2; q <= (it.maxq || 1); q++) {
      let need = cl + q - 1;
      if (need > maxLv) { need = maxLv; capped.add(it.name); }
      (upAt[need] ||= []).push([it, q]);
    }
  });
  Object.values(newAt).forEach(l => l.sort(byGroup));
  Object.values(upAt).forEach(l => l.sort(byGroup));
  const leveled = list.some(it => parseInt(it.stats?.['crafting level']) > 1);
  return {list, newAt, upAt, capped, guessed: leveled ? guessed : new Set(), leveled, maxLv};
}
const craftChip = (c, it, q) => { const g = c.guessed.has(it.name);
  return `<a class="ci${g ? ' guess' : ''}" href="${itemUrl(it)}" title="${esc(it.name)}${q ? ` to item level ${q}` : ''}${g ? ' (level not on the wiki)' : ''}">${icon(it,22)}${esc(it.name)}${q ? `<span class="q">→ ${q}</span>` : ''}</a>`; };
/* the block under one level: new recipes + upgrades it unlocks */
function craftLevel(c, lv, open = true){
  if (!c.leveled) return '';
  const a = c.newAt[lv] || [], u = c.upAt[lv] || [];
  if (!a.length && !u.length) return '';
  const sum = [a.length && `${a.length} new recipe${a.length > 1 ? 's' : ''}`, u.length && `${u.length} upgrade${u.length > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
  return `<details class="cr"${open ? ' open' : ''}><summary>Unlocks: ${sum}</summary>
    ${a.length ? `<div class="crl">${a.map(it => craftChip(c, it)).join('')}</div>` : ''}
    ${u.length ? `<div class="crh">Upgrades (→ item level)</div><div class="crl">${u.map(([it, q]) => craftChip(c, it, q)).join('')}</div>` : ''}</details>`;
}
/* notes + the flat list for stations whose recipes have no levels on the wiki (Cauldron) */
/* One whole armor set at item level 1 (no upgrades): its pieces and every material added up. */
function setOf(it){ return it && (VD.sets || []).find(s => s.pieces.length > 1 && s.pieces.some(p => norm(p) === norm(it.name))); }
function setCost(set){
  const pieces = set.pieces.map(p => typeof p === 'string' ? findItem(p) : p).filter(Boolean), tot = new Map();
  pieces.forEach(p => (p.mats || []).forEach(([n, q]) => { const k = findItem(n)?.name || n; tot.set(k, (tot.get(k) || 0) + q); }));
  return {pieces, mats: [...tot].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    armor: pieces.reduce((a, p) => a + (parseFloat(p.stats?.armor) || 0), 0)};
}
const costChips = (mats, px = 30) => `<div class="scm">${mats.map(([n, q]) => { const it = findItem(n);
  return `<a class="sc" href="${it ? itemUrl(it) : '#'}" title="${esc(n)}">${icon(it || {name:n}, px)}<span><b>${q}</b> ${esc(n)}</span></a>`; }).join('')}</div>`;
function craftFooter(c, stLabel){
  return `${!c.leveled && c.list.length ? `<details class="cr all" open><summary>Recipes made here: ${c.list.length}</summary><div class="crl">${[...c.list].sort(byGroup).map(it => craftChip(c, it)).join('')}</div>
      <p class="note">The wiki doesn't say which ${esc(stLabel)} level each of these needs.</p></details>` : ''}
    ${c.guessed.size ? `<p class="note">Dotted items (${c.guessed.size}): the wiki doesn't list the level they need, so they're shown at level 1.</p>` : ''}
    ${c.capped.size ? `<p class="note">${c.capped.size} items would need a level above ${c.maxLv} for their last upgrade, so those upgrades are shown at level ${c.maxLv}.</p>` : ''}`;
}

window.VG = { VD, esc, norm, BIOMES, BIOME_COLOR, GROUPS, itemGroup, findItem, findMob, itemById, mobById, itemUrl, mobUrl, wikiUrl,
  icon, portrait, mobRow, mobBiome, bossFirst, mountHeader, trackSections, initSearch, addEntries, rank, entry, known, craftsAt, craftLevel, craftFooter, setOf, setCost, costChips };
})();
