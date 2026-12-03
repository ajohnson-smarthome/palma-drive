"""Associate both sides of three complete streets with their OSM buildings and uses.

Run after import_vitebsk.py with the same city PBF. Distances are measured from the
edge of the carriageway. Tall or large addressed buildings also form the second row.
"""
import argparse
from collections import defaultdict
import gzip
import json
import math
from pathlib import Path

import osmium
import shapely
from shapely.geometry import LineString, Polygon
from shapely.ops import nearest_points

ROOT = Path(__file__).resolve().parents[1]
TILES = ROOT / "public/maps/vitebsk/tiles"
STREETS = ("проспект Строителей", "улица Чкалова", "Московский проспект")
LOCAL_NAMES = ("праспект Будаўнікоў", "вуліца Чкалава", "Маскоўскі праспект")


def read_tiles():
    for path in sorted(TILES.glob("*.json.gz")):
        with gzip.open(path) as source:
            yield path, json.load(source)


def road_network():
    lines, lanes = defaultdict(list), defaultdict(list)
    for _, tile in read_tiles():
        for road in tile["roads"]:
            street = road.get("name")
            if street in STREETS:
                line = LineString(road["points"])
                lines[street].append(line)
                lanes[street].append(line.buffer(road["width"] / 2, quad_segs=3))
    return {name: (shapely.union_all(lines[name]), shapely.union_all(lanes[name])) for name in STREETS}


class Uses(osmium.SimpleHandler):
    def __init__(self, ids):
        super().__init__()
        self.ids = ids
        self.tags = {}

    def way(self, w):
        if 2 * w.id in self.ids:
            self.tags[2 * w.id] = dict(w.tags)

    def relation(self, r):
        if 2 * r.id + 1 in self.ids:
            self.tags[2 * r.id + 1] = dict(r.tags)


def purpose(b, tags, area):
    kind, height = b["kind"], b["top"]
    if kind == "roof":
        return "canopy"
    if kind == "church" or tags.get("amenity") == "place_of_worship":
        return "church"
    if tags.get("tourism") == "hotel":
        return "hotel"
    if tags.get("amenity") == "parking" and height > 6:
        return "parking"
    if kind in ("service", "garages", "garage", "industrial", "warehouse", "construction"):
        return "garage" if kind in ("garages", "garage") else "works"
    if kind == "kiosk" or (tags.get("shop") and area < 65):
        return "kiosk"
    if kind in ("retail", "commercial") or tags.get("shop") or tags.get("amenity") in ("fast_food", "cafe", "restaurant", "bank"):
        return "retail"
    if kind in ("school", "university", "clinic", "hospital", "kindergarten", "office") or tags.get("sport") or tags.get("office"):
        return "public"
    if kind == "apartments" or height >= 15:
        return "highrise" if height >= 33 else "slab" if height >= 21 else "walkup"
    return "works" if area < 120 else "public"


def profiles(pbf):
    objects, parts = {}, defaultdict(list)
    for _, tile in read_tiles():
        for b in tile["buildings"]:
            objects[b["id"]] = b
            parts[b["id"]].append(Polygon(b["rings"][0], b["rings"][1:]))
    ids = list(parts)
    polygons = [shapely.union_all(parts[i]) if len(parts[i]) > 1 else parts[i][0] for i in ids]
    index = shapely.STRtree(polygons)
    network = road_network()
    candidates = defaultdict(list)
    for street, (line, lanes) in network.items():
        for ix in index.query(lanes, predicate="dwithin", distance=140):
            p = polygons[ix]
            center = p.representative_point()
            target = nearest_points(center, line)[1]
            heading = round(math.degrees(math.atan2(target.x - center.x, target.y - center.y))) % 360
            candidates[ids[ix]].append((street, p.distance(lanes), heading, p))
    uses = Uses(candidates)
    uses.apply_file(str(pbf))
    result = {}
    for ident in sorted(candidates):
        b = objects[ident]
        tags = uses.tags.get(ident, {})
        choices = []
        for name, gap, angle, p in candidates[ident]:
            addressed = tags.get("addr:street") in (name, LOCAL_NAMES[STREETS.index(name)])
            if gap <= 50 or (addressed and (b["top"] >= 15 or tags.get("name") or p.area >= 1000)):
                choices.append((gap, name, angle))
        if not choices:
            continue
        choices.sort()
        primary = STREETS.index(choices[0][1])
        item = dict(street=primary, directions=sorted({angle for _, _, angle in choices}),
                    kind=purpose(b, tags, p.area))
        name = tags.get("name:ru") or tags.get("name")
        if name and item["kind"] in ("hotel", "retail", "kiosk", "public"):
            item["sign"] = " ".join(name.split())
        if tags.get("roof:colour") == "red":
            item["roof"] = "#975348"
        result[ident] = item
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path)
    data = profiles(parser.parse_args().pbf)
    (ROOT / "src/data/street-frontages.json").write_text(
        "{\n" + ",\n".join(f'  "{i}": ' + json.dumps(v, ensure_ascii=False) for i, v in data.items()) + "\n}\n"
    )
    print(len(data), "unique building footprints and parts")
