/* Loadouts: what to eat and carry in each biome and at each boss, and the best weapon against every
   creature with the gear you can have at that stage. Loaded after common.js; pages use window.VL. */
(function(){
const {VD, esc, norm, findItem, itemUrl, mobUrl, icon, portrait, BIOME_COLOR} = VG;
const ORDER = ['Meadows','Black Forest','Swamp','Mountains','Plains','Mistlands','Ashlands','Deep North'];
const ID = {'Meadows':'meadows','Black Forest':'blackforest','Swamp':'swamp','Mountains':'mountains','Plains':'plains',
            'Mistlands':'mistlands','Ashlands':'ashlands','Deep North':'deepnorth'};
// the ocean is first sailed with the Karve or Longship, so its creatures count as Swamp-stage
const biomeTier = b => b === 'Ocean' ? 2 : ORDER.indexOf(b);

/* ---------- tier of every craftable item ----------
   Raw materials get the biome they come from (seed list or the creatures that drop them);
   anything crafted takes the latest tier among its ingredients and the station it is made at. */
const SEED = [
 ['Wood','Stone','Flint','Resin','Raspberries','Mushroom','Dandelion','Honey','Queen bee','Feathers','Leather scraps','Deer hide'],
 ['Copper','Tin','Copper ore','Tin ore','Core wood','Fine wood','Blueberries','Thistle','Carrot','Carrot seeds','Ancient seed','Surtling core','Coal','Bronze','Troll hide','Bone fragments','Greydwarf eye'],
 ['Scrap iron','Iron','Ancient bark','Guck','Chain','Turnip','Turnip seeds','Bloodbag','Entrails','Ooze','Withered bone','Root','Iron nails'],
 ['Silver ore','Silver','Obsidian','Crystal','Onion','Onion seeds','Dragon egg','Freeze gland','Wolf pelt','Wolf fang','Fenris hair','Red jute'],
 ['Black metal scrap','Black metal','Barley','Barley flour','Flax','Linen thread','Cloudberries','Needle','Lox pelt','Tar'],
 ['Black marble','Yggdrasil wood','Sap','Soft tissue','Black core','Refined eitr','Carapace','Mandible','Scale hide','Magecap','Jotun puffs','Royal jelly','Blue jute','Bilebag'],
 ['Flametal ore','Flametal','Grausten','Ashwood','Sulfur stone','Proustite powder','Charred bone','Molten core','Celestial feather','Morgen sinew','Asksvin hide','Fiddlehead','Vineberry cluster','Smoke puff','Charcoal resin','Ceramic plate'],
 ['Bloodgold','Timberwood']
];
const TIER = new Map();
SEED.forEach((names,t) => names.forEach(n => { const it = findItem(n); if (it) TIER.set(it.id, t); }));
VD.mobs.forEach(m => { const t = Math.min(...(m.biomes||[]).map(b => { const x = biomeTier(b); return x < 0 ? 99 : x; })); if (t > 7) return;
  (m.drops||[]).forEach(d => { const it = findItem(d.item); if (it && !TIER.has(it.id) && !/coin|trophy/i.test(it.name)) TIER.set(it.id, t); }); });
const stationOf = i => { const st = (i.mats||[]).length && findItem((i.src||[])[0] || ''); return st && st.kind === 'structure' && st !== i ? st : null; };
for (let pass = 0; pass < 8; pass++) VD.items.forEach(i => {
  const ts = (i.mats||[]).map(([n]) => { const it = findItem(n); return it ? TIER.get(it.id) : undefined; }).filter(x => x !== undefined);
  const st = stationOf(i); if (st && TIER.has(st.id)) ts.push(TIER.get(st.id));
  if (ts.length) TIER.set(i.id, Math.max(TIER.get(i.id) ?? 0, ...ts));
});
// every ingredient has a known tier (otherwise the item's tier is only a guess)
const sure = i => (i.mats||[]).every(([n]) => { const it = findItem(n); return it && TIER.has(it.id); });
const tierOf = i => TIER.get(i.id);

/* ---------- damage maths ----------
   Each damage type is multiplied by the creature's modifier for it: very weak x2, weak x1.5,
   resistant x0.5, very resistant x0.25, immune x0. Chop and pickaxe only count where the wiki lists them. */
const MODS = [['vweak',2],['weak',1.5],['resist',0.5],['vresist',0.25],['immune',0]];
const DTYPES = ['slash','pierce','blunt','chop','pickaxe','fire','frost','lightning','poison','spirit'];
function mult(m, t){
  for (const [k, x] of MODS) if ((m.mods?.[k] || []).some(d => d.toLowerCase() === t)) return x;
  return (t === 'chop' || t === 'pickaxe') ? 0 : 1;
}
const dmgOf = it => DTYPES.map(t => [t, parseFloat(it.stats?.[t])]).filter(([, v]) => v > 0);
const effVs = (m, ...its) => its.reduce((a, it) => a + dmgOf(it).reduce((s, [t, v]) => s + v * mult(m, t), 0), 0);
const baseDmg = it => dmgOf(it).filter(([t]) => t !== 'chop' && t !== 'pickaxe').reduce((a, [, v]) => a + v, 0);
// what kind of weapon it is; null for things that aren't really fighting weapons (torch, tools, summons, the hook)
function kindOf(it){
  const t = (it.type || '').toLowerCase(), n = it.name.toLowerCase();
  if (/torch|tool|catapult|missile|blood magic/.test(t) || /^torch$|grappling|serving tray|missile/.test(n)) return null;
  if (/arrow|bolt/.test(t)) return /bolt/.test(n) || /bolt/.test(t) ? 'bolt' : 'arrow';
  if (/crossbow/.test(t)) return 'xbow';
  if (/bow/.test(t)) return 'bow';
  if (/magic|staff/.test(t)) return 'magic';
  if (/bomb/.test(t)) return null;
  return 'melee';
}
const WEAPONS = VD.items.filter(i => (i.kind === 'weapon' || /arrow|bolt/i.test(i.type || '')) && kindOf(i) && dmgOf(i).length
  && tierOf(i) !== undefined && sure(i) && !(i.src || []).some(x => /console/i.test(x)));
const upTo = (kind, tier) => WEAPONS.filter(w => kindOf(w) === kind && tierOf(w) <= tier);
const best = list => list.sort((a, b) => b.eff - a.eff || (tierOf(b.w) - tierOf(a.w)) || a.w.name.localeCompare(b.w.name));

/* The best weapons against creature m using only gear you can make by biome tier t:
   two melee weapons of different types, the best bow or crossbow with its best ammo, and a staff from the Mistlands on. */
function bestVs(m, t){
  const melee = best(upTo('melee', t).map(w => ({w, eff: effVs(m, w)})));
  const picks = [];
  for (const r of melee) { if (picks.length === 2) break; if (!picks.some(p => p.w.type === r.w.type)) picks.push(r); }
  const ranged = [];
  for (const [launcher, ammo] of [['bow','arrow'], ['xbow','bolt']]) {
    const shots = upTo(ammo, t);
    upTo(launcher, t).forEach(w => shots.forEach(a => ranged.push({w, ammo: a, eff: effVs(m, w, a)})));
  }
  const magic = best(upTo('magic', t).map(w => ({w, eff: effVs(m, w)})));
  return {melee: picks.filter(p => p.eff > 0), ranged: best(ranged)[0] || null, magic: magic[0] && magic[0].eff > 0 ? magic[0] : null};
}
const weakList = m => [...(m.mods?.vweak || []), ...(m.mods?.weak || [])];
const avoidList = m => [...(m.mods?.immune || []), ...(m.mods?.vresist || [])].filter(d => d !== 'Stagger');

/* ---------- what to eat and carry ----------
   Three food slots: health keeps you alive, stamina lets you swing, run and dodge, eitr powers staffs.
   eat: everyday set for exploring. bossEat: leans on health for the fight. mage: set for staff users.
   kit: item names; "set:<name>" is an armor set; "best:<kind>" picks the strongest one for that stage. */
const LOAD = {
 'Meadows': { boss:'Eikthyr',
   eat:['Cooked deer meat','Cooked boar meat','Honey'], eatNote:'Two meats for health, honey for stamina to run and chop.',
   kit:['set:Leather Armor','Flint spear','Crude bow','Flinthead arrow','Wood shield','Flint axe'],
   bossEat:['Cooked deer meat','Cooked boar meat','Grilled neck tail'], bossNote:'All health: he only has one big lightning hit to dodge.',
   bossKit:['set:Leather Armor','Crude bow','Flinthead arrow','Flint spear','Wood shield'] },
 'Black Forest': { boss:'The Elder',
   eat:['Deer stew','Boar jerky','Carrot soup'], eatNote:'Deer stew for health, jerky for both, carrot soup for stamina. Until you farm carrots, Queen\'s jam fills the stamina slot.',
   kit:['set:Bronze Armor','Bronze mace','Finewood Bow','Fire arrow','Bronze buckler','Bronze pickaxe','Minor healing mead'],
   bossEat:['Deer stew','Minced Meat Sauce','Boar jerky'], bossNote:'He hits hard with vines and stomps: stack health.',
   bossKit:['set:Bronze Armor','Finewood Bow','Fire arrow','Bronze axe','Bronze buckler','Minor healing mead'] },
 'Swamp': { boss:'Bonemass',
   eat:['Sausages','Black soup','Turnip stew'], eatNote:'Sausages and black soup for health, turnip stew for stamina.',
   kit:['set:Iron Armor','Iron mace','Huntsman bow','Ironhead arrow','Banded shield','Iron pickaxe','Poison resistance mead','Medium healing mead'],
   bossEat:['Serpent stew','Sausages','Black soup'], bossNote:'Three health foods: his poison clouds and swings drain you fast.',
   bossKit:['set:Iron Armor','Iron mace','Stagbreaker','Banded shield','Poison resistance mead','Medium healing mead'] },
 'Mountains': { boss:'Moder',
   eat:['Wolf skewer','Wolf jerky','Onion soup'], eatNote:'Skewer for health, jerky for both, onion soup for stamina on the climbs.',
   kit:['set:Wolf Armor','Frostner','Draugr Fang','Obsidian arrow','Silver shield','Frost Resistance Mead','Medium healing mead'],
   bossEat:['Wolf skewer','Serpent stew','Eyescream'], bossNote:'Health for her ice breath, Eyescream so you can keep drawing the bow.',
   bossKit:['set:Wolf Armor','Draugr Fang','Fire arrow','Silver shield','Frost Resistance Mead','Medium healing mead'] },
 'Plains': { boss:'Yagluth',
   eat:['Lox meat pie','Fish wraps','Bread'], eatNote:'Pie and wraps for health, bread for stamina.',
   kit:['set:Padded Armor','Black metal sword','Draugr Fang','Needle arrow','Black metal shield','Medium healing mead','Tasty mead'],
   bossEat:['Lox meat pie','Fish wraps','Blood pudding'], bossNote:'Two health foods and Blood pudding for stamina to keep strafing.',
   bossKit:['set:Padded Armor','Frostner','Black metal sword','Black metal shield','Fire resistance barley wine','Medium healing mead'] },
 'Mistlands': { boss:'The Queen',
   eat:['Misthare supreme','Meat platter','Mushroom omelette'], eatNote:'Two health foods and an omelette for stamina.',
   mage:['Yggdrasil porridge','Seeker aspic','Misthare supreme'],
   kit:['set:Carapace Armor','best:melee','Spinesnap','Carapace arrow','Carapace shield','Major healing mead','Lightfoot Mead'],
   bossEat:['Misthare supreme','Meat platter','Honey glazed chicken'], bossNote:'All health: she and her Seekers hit hard and often.',
   bossKit:['set:Carapace Armor','best:melee','Carapace shield','Major healing mead','Staff of Embers'] },
 'Ashlands': { boss:'Fader',
   eat:['Piquant Pie','Fiery Svinstew','Roasted Crust Pie'], eatNote:'Two health foods and Roasted crust pie for stamina.',
   mage:['Sparkling Shroomshake','Marinated Greens','Piquant Pie'],
   kit:['set:Flametal Armor','best:melee','Ash Fang','Charred arrow','Flametal Shield','Fire resistance barley wine','Lingering Healing Mead'],
   bossEat:['Piquant Pie','Mashed Meat','Fiery Svinstew'], bossNote:'Your three biggest health foods: the arena burns.',
   bossKit:['set:Flametal Armor','best:melee','Flametal Shield','Fire resistance barley wine','Lingering Healing Mead','Major healing mead'] },
 'Deep North': { boss:'Kall Fimbulbringer', soon:true,
   eat:['Piquant Pie','Mashed Meat','Kale Chips'], eatNote:'The wiki hasn\'t listed the new Deep North dishes yet: until it does, your best Ashlands health food plus Kale chips for stamina.',
   mage:['Oven Pancake','Baked Poteitr','Piquant Pie'],
   kit:['set:Flametal Armor','best:melee','Flametal Shield','Frost Resistance Mead','Lingering Healing Mead'],
   bossEat:['Piquant Pie','Mashed Meat','Fiery Svinstew'], bossNote:'Stack health and bring frost and lightning protection.',
   bossKit:['set:Flametal Armor','best:melee','Flametal Shield','Frost Resistance Mead','Lingering Healing Mead','Major healing mead'] },
};

/* ---------- pieces of HTML ---------- */
const n = v => parseFloat(v) || 0;
const fmt = v => Number.isInteger(v) ? v : v.toFixed(1).replace(/\.0$/, '');
const link = (it, px = 26) => `<a class="lo-it" href="${itemUrl(it)}">${icon(it, px)}<span>${esc(it.name)}</span></a>`;

function foodHTML(names){
  const foods = names.map(findItem).filter(Boolean);
  const tot = k => foods.reduce((a, f) => a + n(f.stats?.[k]), 0);
  const stat = f => [['health','hp'],['stamina','st'],['eitr','eitr']].filter(([k]) => n(f.stats?.[k])).map(([k, s]) => `<span class="${s}">${fmt(n(f.stats[k]))} ${s}</span>`).join('');
  return `<div class="lo-food">${foods.map(f => `<a class="lo-f" href="${itemUrl(f)}">${icon(f, 38)}<div><b>${esc(f.name)}</b><small>${stat(f)}</small></div></a>`).join('')}</div>
    <div class="lo-tot">Together: <b>${fmt(tot('health'))}</b> health · <b>${fmt(tot('stamina'))}</b> stamina${tot('eitr') ? ` · <b>${fmt(tot('eitr'))}</b> eitr` : ''}</div>`;
}
function kitItem(name, t){
  if (name.startsWith('set:')) {
    const st = (VD.sets || []).find(s => norm(s.name) === norm(name.slice(4)));
    const first = st && st.pieces.map(findItem).find(Boolean);
    return first ? `<a class="lo-it" href="gear.html#${ID[ORDER[t]]}">${icon(first, 26)}<span>${esc(st.name)}</span></a>` : '';
  }
  if (name.startsWith('best:')) {
    const w = upTo(name.slice(5), t).sort((a, b) => tierOf(b) - tierOf(a) || baseDmg(b) - baseDmg(a))[0];
    return w ? link(w) : '';
  }
  const it = findItem(name);
  return it ? link(it) : '';
}
const kitHTML = (names, t) => `<div class="lo-kit">${names.map(x => kitItem(x, t)).join('')}</div>`;

const wpn = (r, extra) => r ? `<span class="lo-w">${link(r.w, 22)}${extra || ''}<small>${fmt(r.eff)}</small></span>` : '<span class="lo-none">—</span>';
const ranged = r => r ? `<span class="lo-w">${link(r.w, 22)}<span class="plus">+</span>${link(r.ammo, 22)}<small>${fmt(r.eff)}</small></span>` : '<span class="lo-none">—</span>';
const dtags = (list, cls) => list.length ? `<span class="lo-d ${cls}">${list.map(esc).join(', ')}</span>` : '';

/* Table: every creature of a biome with the best weapons you can have there. */
function vsTable(biome){
  const t = biomeTier(biome);
  const mobs = VD.mobs.filter(m => (m.biomes || []).includes(biome)).sort(VG.bossFirst);
  if (!mobs.length || t < 0) return '';
  const showMagic = upTo('magic', t).length > 0;
  return `<div class="tablewrap"><table class="loot-t lo-vs"><thead><tr><th>Creature</th><th>Hit it with</th><th>Melee</th><th>Bow or crossbow</th>${showMagic ? '<th>Staff</th>' : ''}</tr></thead><tbody>${
    mobs.map(m => { const b = bestVs(m, t);
      return `<tr><td><a class="lo-m" href="${mobUrl(m)}">${portrait(m)}<span><b>${esc(m.name)}</b>${m.boss ? '<em>Boss</em>' : ''}</span></a></td>
        <td>${dtags(weakList(m), 'up') || '<span class="lo-none">No weakness</span>'}${avoidList(m).length ? `<br>${dtags(avoidList(m).map(x => 'not ' + x.toLowerCase()), 'down')}` : ''}</td>
        <td>${b.melee.map(r => wpn(r)).join('') || '<span class="lo-none">—</span>'}</td><td>${ranged(b.ranged)}</td>${showMagic ? `<td>${wpn(b.magic)}</td>` : ''}</tr>`; }).join('')}</tbody></table></div>
    <p class="note">Picked from the weapons you can craft by the ${esc(biome)}, ranked by base damage (quality 1) against each creature with its weaknesses and resistances applied: the number is that damage per hit. Bows add the arrow's damage; fire and poison count in full but are dealt over a few seconds.</p>`;
}

/* Card for one creature page: best weapons at each stage you meet it. */
function vsCard(m){
  const stages = [...new Set((m.biomes || []).map(biomeTier).filter(t => t >= 0))].sort((a, b) => a - b).slice(0, 3);
  if (!stages.length) return '';
  return `<div class="card lo-card"><h3>Best weapons at this stage</h3>${stages.map(t => { const b = bestVs(m, t), biome = ORDER[t];
    return `<div class="lo-stage"><div class="lo-sh"><i style="background:${BIOME_COLOR[biome]}"></i>With ${esc(biome)} gear</div>
      <dl class="facts"><dt>Melee</dt><dd>${b.melee.map(r => wpn(r)).join('') || '—'}</dd><dt>Ranged</dt><dd>${ranged(b.ranged)}</dd>${b.magic ? `<dt>Staff</dt><dd>${wpn(b.magic)}</dd>` : ''}</dl></div>`; }).join('')}
    <p class="note">The strongest weapons you can craft by then, by damage per hit against ${esc(m.name)} (quality 1). <a href="${mobUrl(m)}#vsdmg">Every weapon against ${esc(m.name)} →</a></p></div>`;
}

/* Loadout for a biome (exploring) and its boss fight. */
function loadoutHTML(biome, {explore = true, fight = true, carry = true} = {}){
  const L = LOAD[biome], t = biomeTier(biome);
  if (!L) return '';
  const col = (title, eat, note, kit, mage) => `<div class="lo-col"><h4>${title}</h4>
    <div class="lo-lbl">Eat</div>${foodHTML(eat)}<p class="note">${esc(note)}</p>
    ${mage ? `<div class="lo-lbl">Or, if you fight with staffs</div>${foodHTML(mage)}` : ''}
    ${carry ? `<div class="lo-lbl">Carry</div>${kitHTML(kit, t)}` : ''}</div>`;
  return `<div class="lo-cols">${explore ? col(`Exploring the ${esc(biome)}`, L.eat, L.eatNote, L.kit, L.mage) : ''}${fight ? col(`Fighting ${esc(L.boss)}`, L.bossEat, L.bossNote, L.bossKit) : ''}</div>`;
}

window.VL = { ORDER, ID, LOAD, biomeTier, tierOf, mult, dmgOf, effVs, kindOf, bestVs, foodHTML, kitHTML, vsTable, vsCard, loadoutHTML };
})();
