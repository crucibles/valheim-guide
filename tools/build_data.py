"""Build assets/data.js from the Valheim Fandom wiki (https://valheim.fandom.com, text CC BY-SA).

Pulls every page that uses the item / weapon / armor / trinket / creature infoboxes,
parses the infobox fields and drop tables, resolves icon URLs, and writes one JS file
the site loads as window.VD. Re-run it to refresh the data:

    python tools/build_data.py
"""
import json, re, sys, time, urllib.parse, urllib.request
from pathlib import Path

API = "https://valheim.fandom.com/api.php"
UA = "valheim-guide-builder/1.0 (fan guide data refresh)"
OUT = Path(__file__).resolve().parent.parent / "assets" / "data.js"
ITEM_TEMPLATES = ["Infobox item", "Infobox weapon", "Infobox armor", "Infobox trinket"]


def api(**params):
    params.update(format="json", formatversion="2")
    data = urllib.parse.urlencode(params).encode()
    for attempt in range(4):
        try:
            req = urllib.request.Request(API, data=data, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except Exception as e:  # network hiccup: back off and retry
            if attempt == 3:
                raise
            time.sleep(2 + attempt * 3)


def embedded_in(template):
    titles, cont = [], {}
    while True:
        d = api(action="query", list="embeddedin", eititle="Template:" + template, eilimit="500", einamespace="0", **cont)
        titles += [p["title"] for p in d["query"]["embeddedin"]]
        if "continue" not in d:
            return titles
        cont = d["continue"]


def chunks(seq, n=50):
    for i in range(0, len(seq), n):
        yield seq[i:i + n]


def page_contents(titles):
    out = {}
    for batch in chunks(sorted(set(titles))):
        d = api(action="query", prop="revisions|redirects", rvprop="content", rvslots="main", rdlimit="max", titles="|".join(batch))
        for p in d["query"]["pages"]:
            if "revisions" in p:
                out[p["title"]] = (p["revisions"][0]["slots"]["main"]["content"], [r["title"] for r in p.get("redirects", [])])
        time.sleep(0.3)
    return out


# ---------- tiny wikitext helpers ----------
def find_templates(text, name_re):
    """Yield (name, body) for every {{template}} whose name matches, with balanced braces."""
    for m in re.finditer(r"\{\{\s*(" + name_re + r")\s*(?=[|}\n])", text, re.I):
        depth, i = 0, m.start()
        while i < len(text):
            if text.startswith("{{", i):
                depth += 1; i += 2; continue
            if text.startswith("}}", i):
                depth -= 1; i += 2
                if depth == 0:
                    yield m.group(1), text[m.end():i - 2]
                    break
                continue
            i += 1


def split_params(body):
    parts, depth, sq, cur, i = [], 0, 0, "", 0
    while i < len(body):
        two = body[i:i + 2]
        if two == "{{": depth += 1; cur += two; i += 2; continue
        if two == "}}": depth -= 1; cur += two; i += 2; continue
        if two == "[[": sq += 1; cur += two; i += 2; continue
        if two == "]]": sq -= 1; cur += two; i += 2; continue
        if body[i] == "|" and depth == 0 and sq == 0:
            parts.append(cur); cur = ""; i += 1; continue
        cur += body[i]; i += 1
    parts.append(cur)
    params = {}
    for p in parts:
        if "=" in p:
            k, v = p.split("=", 1)
            params[k.strip().lower()] = v.strip()
    return params


def plain(s):
    s = re.sub(r"<ref.*?</ref>|<ref[^>]*/>", "", s or "", flags=re.S)
    s = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", s)
    s = re.sub(r"\{\{[^{}]*\}\}", "", s)
    s = re.sub(r"<br\s*/?>", "\n", s)
    s = re.sub(r"<[^>]+>|'''?", "", s)
    return re.sub(r"[ \t]+", " ", s).strip()


def links(s):
    return [l.split("|")[0].strip() for l in re.findall(r"\[\[([^\]]+)\]\]", s or "") if not l.lower().startswith(("file:", "category:"))]


def materials(s):
    """'* [[Wood]] x2' lines or '5 [[Troll hide]]<br>3 [[Bone]]' -> [[name, qty], ...]"""
    out = []
    for m in re.finditer(r"(\d+)\s*x?\s*\[\[([^\]|]+)(?:\|[^\]]*)?\]\]|\[\[([^\]|]+)(?:\|[^\]]*)?\]\]\s*[x×]\s*(\d+)", s or ""):
        if m.group(2):
            out.append([m.group(2).strip(), int(m.group(1))])
        else:
            out.append([m.group(3).strip(), int(m.group(4))])
    return out


def num(s):
    m = re.search(r"-?\d+(?:\.\d+)?", s or "")
    return float(m.group()) if m else None


def slug(s):
    s = s.lower().replace("ö", "o").replace("ä", "a").replace("å", "a").replace("ø", "o")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


STAT_KEYS = ["slash", "pierce", "blunt", "chop", "pickaxe", "fire", "frost", "lightning", "poison", "spirit",
             "armor", "block armor", "block force", "parry bonus", "backstab", "knockback", "stamina", "eitr",
             "durability", "movement speed", "health", "stamina", "duration", "healing", "eitr regen", "effect",
             "set effect", "set pieces", "crafting level", "repair level", "buy", "sell"]


DMG_TYPES = ["Blunt", "Slash", "Pierce", "Chop", "Pickaxe", "Fire", "Frost", "Lightning", "Poison", "Spirit", "Stagger", "Water"]


def dmg_list(raw):
    """'Blunt, Pierce<br>Fire' -> ['Blunt', 'Pierce', 'Fire'] (known damage types only, wiki order)."""
    out = []
    for w in re.split(r"[^A-Za-z]+", plain(raw or "")):
        t = next((d for d in DMG_TYPES if d.lower() == w.lower()), None)
        if t and t not in out:
            out.append(t)
    return out


def parse_item(params, page):
    name = plain(params.get("title") or "") or page
    mats = materials(params.get("materials") or params.get("materials 1") or "")
    stats = {}
    for k in STAT_KEYS:
        v = plain(params.get(k, ""))
        if v and v not in ("-", "—"):
            stats[k] = v
    return {
        "name": name[0].upper() + name[1:],
        "page": page,
        "img": (params.get("image") or "").split("|")[0].strip(),
        "desc": plain(params.get("description", "")),
        "type": plain(params.get("type", "")).split("\n")[0],
        "src": links(params.get("source", "")) or [plain(params.get("source", ""))] if params.get("source") else [],
        "usage": plain(params.get("usage", "")),
        "weight": num(params.get("weight")),
        "stack": num(params.get("stack")),
        "tp": plain(params.get("teleport", "")),
        "mats": mats,
        "stats": stats,
        # highest quality it can be upgraded to: one "materials N" list per level on the wiki
        "maxq": max([int(m.group(1)) for k in params for m in [re.fullmatch(r"materials (\d+)", k.strip())] if m] or [1]),
    }


def mask_pipes(s):
    """Hide the | inside {{templates}} and [[links]] so table cells can be split on the rest."""
    out, depth = [], 0
    i = 0
    while i < len(s):
        two = s[i:i + 2]
        if two in ("{{", "[["):
            depth += 1; out.append(two); i += 2; continue
        if two in ("}}", "]]"):
            depth = max(0, depth - 1); out.append(two); i += 2; continue
        out.append("\x00" if s[i] == "|" and depth else s[i]); i += 1
    return "".join(out)


ITEMLINK_MAT = re.compile(r"\{\{\s*item link\s*\|\s*([^|}]+?)\s*\|\s*(\d+)\s*[|}]", re.I)
ITEMLINK_X = re.compile(r"\{\{\s*item link\s*\|\s*([^|}]+?)\s*\}\}\s*[x×]\s*(\d+)", re.I)
STATION_NAMES = ["Workbench", "Stonecutter", "Black Forge", "Artisan Table", "Galdr Table", "Forge"]


def table_pieces(text, page, ptype):
    """Pieces listed in the wikitables of group pages (Chairs, Wood Structures…)."""
    low = text.lower()
    hits = sorted((low.find("[[" + s.lower()), s) for s in STATION_NAMES if ("[[" + s.lower()) in low)
    station = hits[0][1] if hits else ""
    out = []
    for table in re.findall(r"\{\|[\s\S]*?\n\|\}", text):
        head = table.split("\n|-")[0]
        cols = [plain(c).lower() for c in re.split(r"!!|\n!", mask_pipes(head)) if not c.lstrip().startswith(("{|", "|+"))]
        cols = [c for c in cols if c]
        for row in table.split("\n|-")[1:]:
            body = row.split("\n|}")[0].strip()
            m = re.match(r"\|\s*\{\{\s*item link\s*\|\s*([^|}]+)", body, re.I)
            if not m:
                continue
            name = m.group(1).strip()
            rest = body[m.end():]
            mats = materials(rest) + [[a.strip(), int(b)] for a, b in ITEMLINK_MAT.findall(rest)] + [[a.strip(), int(b)] for a, b in ITEMLINK_X.findall(rest)]
            if not mats:
                continue
            cells = [c.replace("\x00", "|") for c in re.split(r"\|\||\n\|", mask_pipes("\n" + body))]
            cells = [c for c in cells if c.strip() != ""]
            stats = {}
            if "comfort" in cols and len(cells) == len(cols):
                v = plain(cells[cols.index("comfort")])
                if v and v[0].isdigit():
                    stats["comfort"] = v.split()[0]
            out.append({"name": name[0].upper() + name[1:], "page": page, "img": name + ".png", "desc": "", "type": ptype,
                        "src": [station] if station else [], "usage": "", "weight": None, "stack": None, "tp": "",
                        "mats": mats, "stats": stats, "kind": "structure", "about": ""})
    return out


def upgrade_order(text):
    """Linked names in a station page's == Upgrades == section, in order."""
    m = re.search(r"==\s*Upgrades\s*==([\s\S]*?)(?:\n==[^=]|$)", text)
    seen = []
    for l in links(m.group(1) if m else ""):
        if l not in seen:
            seen.append(l)
    return seen


def parse_creature(params, text, page):
    drops = []
    for _, body in find_templates(text, r"drop[ _]row"):
        p = split_params(body)
        it = plain(p.get("item", ""))
        if it:
            drops.append({"item": it, "s0": plain(p.get("0star", "")), "s1": plain(p.get("1star", "")), "s2": plain(p.get("2star", ""))})
    if not drops:
        drops = [{"item": l, "s0": "", "s1": "", "s2": ""} for l in links(params.get("drops", ""))]
    hp = [plain(params.get(k, "")) for k in ("health 0star", "health 1star", "health 2star")]
    if not hp[0]:
        hp = [plain(params.get("health", ""))]
    intro = re.sub(r"\{\{[\s\S]*?\}\}\n", "", text.split("==")[0], count=0)
    intro = plain(re.sub(r"\{\{infobox[ _]creature[\s\S]*", "", intro, flags=re.I)) if "{{" not in intro else plain(intro)
    return {
        "name": page,
        "page": page,
        "img": (params.get("image 0star") or params.get("image") or "").split("|")[0].strip(),
        "biomes": links(params.get("location", "")) or [plain(params.get("location", ""))],
        "faction": plain(params.get("faction", "")),
        "tame": plain(params.get("tameable", "")),
        "hp": [h for h in hp if h],
        # damage modifiers, kept per tier so the site can work out damage (x2 / x1.5 / x0.5 / x0.25 / x0)
        "mods": {k: dmg_list(params.get(f, "")) for k, f in
                 (("vweak", "veryweak"), ("weak", "weak"), ("resist", "resistant"), ("vresist", "veryresistant"),
                  ("immune", "immune"), ("wpweak", "wp weak"))},
        "weak": ", ".join(dmg_list(params.get("veryweak", "")) + dmg_list(params.get("weak", ""))),
        "resist": ", ".join(dmg_list(params.get("resistant", "")) + dmg_list(params.get("veryresistant", ""))),
        "immune": ", ".join(dmg_list(params.get("immune", ""))),
        "stagger": plain(params.get("stagger", "")),
        "weakpoint": plain(params.get("weak point", "")),
        "drops": drops,
        "intro": "",
    }


def first_paragraph(text):
    body = text
    for _, b in find_templates(text, r"infobox[^|}\n]*|InfoboxTabber"):
        body = body.replace(b, "")
    body = re.sub(r"\{\{[^{}]*\}\}", "", body)
    for para in body.split("\n"):
        t = plain(para)
        if len(t) > 40 and not t.startswith(("|", "{", "=", "*", "!")):
            return t[:420]
    return ""


def gallery_first(text):
    """First picture of the page's ==Gallery== section (armor pages show the full set there)."""
    m = re.search(r"<gallery[^>]*>\s*(?:File:)?([^|\n]+?\.(?:png|jpe?g))", text, re.I)
    return m.group(1).strip() if m else ""


def parse_comfort(text):
    """Rows of the Comfort page table -> [{cat, value, pieces:[names]}]"""
    out, cat = [], ""
    table = text[text.find("{|"):text.find("|}", text.find("{|"))]
    for row in table.split("\n|-")[1:]:
        cells = [c.strip() for c in re.split(r"\n\s*\|(?!\})", "\n" + row.strip()) if c.strip()]
        cells = [re.sub(r'^(?:rowspan|colspan|style|width)="[^"]*"\s*\|\s*', "", c) for c in cells]
        idx = next((i for i, c in enumerate(cells) if re.search(r"\{\{\s*item link", c, re.I)), None)
        if idx is None:
            continue
        if idx > 0:
            cat = plain(cells[0])
        names = [n.strip() for n in re.findall(r"\{\{\s*item link\s*\|([^}|]+)", cells[idx], re.I)]
        val = num(cells[idx + 1]) if idx + 1 < len(cells) else None
        if names and val is not None:
            out.append({"cat": cat, "value": int(val), "pieces": names})
    return out


def image_urls(files, width):
    out = {}
    files = sorted({f for f in files if f})
    for batch in chunks(files):
        d = api(action="query", prop="imageinfo", iiprop="url", iiurlwidth=str(width), titles="|".join("File:" + f for f in batch))
        norm = {n["to"]: n["from"] for n in d["query"].get("normalized", [])}
        for p in d["query"]["pages"]:
            ii = p.get("imageinfo")
            if ii:
                key = norm.get(p["title"], p["title"])[5:]
                out[key] = ii[0].get("thumburl") or ii[0]["url"]
        time.sleep(0.3)
    return out


def main():
    print("listing pages…", file=sys.stderr)
    item_pages = sorted({t for tpl in ITEM_TEMPLATES for t in embedded_in(tpl)})
    mob_pages = embedded_in("Infobox creature")
    bosses = set(t for t in api(action="query", list="categorymembers", cmtitle="Category:Bosses", cmlimit="500")["query"]["categorymembers"] for t in [t["title"]])
    print(f"{len(item_pages)} item pages, {len(mob_pages)} creature pages", file=sys.stderr)

    # building pieces: single pages with an infobox, plus group pages that list pieces in tables
    struct_pages = embedded_in("Infobox structure")
    def members(cat):
        return [m["title"] for m in api(action="query", list="categorymembers", cmtitle="Category:" + cat, cmlimit="500")["query"]["categorymembers"]]
    furniture_cats = ["Furniture", "Grants Comfort", "Storage", "Seasonal Furniture", "Beds", "Fires"]
    furniture = {t for c in furniture_cats for t in members(c)}
    group_pages = sorted({t for c in furniture_cats + ["Building structures", "Roofs"] for t in members(c)
                          if not t.startswith(("Category:", "User:")) and t not in struct_pages})
    print(f"{len(struct_pages)} structure pages, {len(group_pages)} group pages", file=sys.stderr)

    contents = page_contents(item_pages + mob_pages + struct_pages + group_pages + ["Comfort", "Building"])
    items, mobs, alias, sets = [], [], {}, []

    for page in item_pages:
        if page not in contents:
            continue
        text, redirects = contents[page]
        found = list(find_templates(text, r"infobox[ _](?:item|weapon|armor|trinket)"))
        for kind, body in found:
            it = parse_item(split_params(body), page)
            it["kind"] = re.split(r"[ _]", kind)[-1].lower()
            if len(found) == 1:
                it["about"] = first_paragraph(text)
                for r in redirects:
                    alias.setdefault(r.lower(), it["name"].lower())
            items.append(it)
        armor = [plain(split_params(b).get("title", "")) or page for k, b in found if k.lower().endswith("armor")]
        if armor:
            sets.append({"name": page, "look": gallery_first(text), "pieces": armor})

    # building pieces (skip any whose name an inventory item already uses, and world objects you can't build)
    item_names = {i["name"].lower() for i in items}
    pieces = []
    for page in struct_pages:
        if page not in contents:
            continue
        text, redirects = contents[page]
        found = list(find_templates(text, r"infobox[ _]structure"))
        for _, body in found:
            p = split_params(body)
            it = parse_item(p, page)
            it["kind"] = "structure"
            if plain(p.get("comfort", "")):
                it["stats"]["comfort"] = plain(p.get("comfort", ""))
            it["about"] = first_paragraph(text) if len(found) == 1 else ""
            pieces.append(it)
            if len(found) == 1:
                for r in redirects:
                    alias.setdefault(r.lower(), it["name"].lower())
    for page in group_pages:
        if page in contents:
            pieces += table_pieces(contents[page][0], page, "Furniture" if page in furniture else "Building")
    seen_piece = set()
    for it in pieces:
        k = it["name"].lower()
        if it["mats"] and k not in item_names and k not in seen_piece:
            seen_piece.add(k); items.append(it)
    stations = []
    for st in ["Workbench", "Forge", "Black Forge", "Galdr Table", "Cauldron"]:
        if st in contents:
            ext = [n for n in upgrade_order(contents[st][0]) if n.lower() in seen_piece]
            stations.append({"name": st, "ext": ext})

    for page in mob_pages:
        if page not in contents:
            continue
        text, redirects = contents[page]
        boxes = list(find_templates(text, r"infobox[ _]creature"))
        if not boxes:
            continue
        m = parse_creature(split_params(boxes[0][1]), text, page)
        m["boss"] = page in bosses
        m["about"] = first_paragraph(text)
        if re.search(r"\bonly\b[^.]*\bconsole commands?\b", m["about"], re.I):
            continue  # cut content you can only spawn with console commands (Hive, Riktig fuling…)
        for r in redirects:
            alias.setdefault(r.lower(), m["name"].lower())
        mobs.append(m)

    # de-duplicate items by name (some pages repeat one), keep the richest entry
    by_name = {}
    for it in items:
        k = it["name"].lower()
        if k not in by_name or len(json.dumps(it)) > len(json.dumps(by_name[k])):
            by_name[k] = it
    items = sorted(by_name.values(), key=lambda x: x["name"])
    mobs = sorted({m["name"].lower(): m for m in mobs}.values(), key=lambda x: x["name"])

    # biome names as the guide uses them; dungeons map to the biome they sit in
    BIOME_FIX = {"Mountain": "Mountains", "Frost Cave": "Mountains", "Howling Caverns": "Mountains",
                 "Smouldering Tombs": "Ashlands", "Sealed tower": "Ashlands", "Burial Chambers": "Black Forest",
                 "Troll Cave": "Black Forest", "Sunken Crypt": "Swamp", "Infested Mine": "Mistlands"}
    for m in mobs:
        m["biomes"] = [BIOME_FIX.get(b, b) for b in m["biomes"] if b]

    # stub items for things creatures drop or recipes need that have no item page (mostly trophies)
    known = {i["name"].lower() for i in items}
    def resolves(n):
        k = n.lower(); k = alias.get(k, k)
        return k in known or k.rstrip("s") in known
    wanted = [d["item"] for m in mobs for d in m["drops"]] + [n for i in items for n, _ in i["mats"]]
    for n in sorted(set(wanted)):
        clean = re.sub(r"\s*\(item\)$", "", n).strip()
        if n.upper() == "TBA" or resolves(n) or resolves(clean):
            if clean != n and resolves(clean):
                alias[n.lower()] = alias.get(clean.lower(), clean.lower())
            continue
        items.append({"name": clean[0].upper() + clean[1:], "page": n, "img": "", "desc": "", "kind": "stub",
                      "type": "Trophy" if clean.lower().endswith("trophy") else "Material", "src": [], "usage": "",
                      "weight": None, "stack": None, "tp": "", "mats": [], "stats": {}, "about": ""})
        known.add(clean.lower())
        if clean != n:
            alias[n.lower()] = clean.lower()
    items.sort(key=lambda x: x["name"])

    print("resolving images…", file=sys.stderr)
    def with_fallback(objs, width):
        named = image_urls([o["img"] for o in objs], width)
        # pages without an image field: try the usual "<Name>.png" file names
        cands = {}
        for o in objs:
            if not named.get(o["img"]):
                for c in (o["name"], o["page"], o["name"].capitalize(), o["page"].capitalize()):
                    cands.setdefault(o["name"], []).append(c[0].upper() + c[1:] + ".png")
        found = image_urls([f for fs in cands.values() for f in fs], width)
        for o in objs:
            url = named.get(o["img"]) or next((found[f] for f in cands.get(o["name"], []) if f in found), "")
            o["img"] = url
    with_fallback(items, 96)
    with_fallback(mobs, 420)
    looks = image_urls([st["look"] for st in sets], 420)
    for st in sets:
        st["look"] = looks.get(st["look"], "")
    comfort = parse_comfort(contents["Comfort"][0]) if "Comfort" in contents else []
    cand = {n: [n[0].upper() + n[1:] + ".png", n.title() + ".png"] for row in comfort for n in row["pieces"]}
    found = image_urls([f for fs in cand.values() for f in fs], 160)
    for row in comfort:
        row["pieces"] = [{"name": n[0].upper() + n[1:], "img": next((found[f] for f in cand[n] if f in found), "")} for n in row["pieces"]]
    shots = image_urls(["Building screenshot.jpg", "Comfy room.png", "Mordheim server - Guild Castle.jpg"], 1280)
    icons = {i["img"]: i["img"] for i in items}
    pics = {m["img"]: m["img"] for m in mobs}

    used = set()
    def uid(name):
        s = slug(name) or "x"
        base, n = s, 2
        while s in used:
            s = f"{base}-{n}"; n += 1
        used.add(s)
        return s

    for it in items:
        it["id"] = uid(it["name"]); it["icon"] = icons.get(it.pop("img"), "")
    for m in mobs:
        m["id"] = uid(m["name"]); m["pic"] = pics.get(m.pop("img"), "")

    payload = {"built": time.strftime("%Y-%m-%d"), "source": "https://valheim.fandom.com", "items": items, "mobs": mobs, "alias": alias,
               "sets": sets, "comfort": comfort, "baseShots": shots, "stations": stations}
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text("/* Generated by tools/build_data.py from the Valheim Fandom wiki (CC BY-SA). Do not edit by hand. */\nwindow.VD=" +
                   json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    print(f"wrote {OUT} — {len(items)} items, {len(mobs)} creatures, "
          f"{sum(1 for i in items if i['icon'])} icons, {sum(1 for m in mobs if m['pic'])} creature pictures, "
          f"{len(sets)} armor pages ({sum(1 for x in sets if x['look'])} with set pictures), {len(comfort)} comfort rows, {len(shots)} base shots", file=sys.stderr)


if __name__ == "__main__":
    main()
