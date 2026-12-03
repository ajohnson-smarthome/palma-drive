"""Build the streamed Vitebsk map from an OSM PBF and city-boundary GeoJSON.

Requires Python 3.9+, osmium (pyosmium), numpy, and Shapely 2.x.
Use an osmium smart extract that includes complete multipolygons around the city.
"""
import argparse
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
import gzip
from hashlib import sha256
import json
import math
import multiprocessing
import os
from pathlib import Path
import re

from verge_trees import verge_trees

import numpy as np
import osmium
import shapely
from shapely.affinity import affine_transform
from shapely.geometry import LineString, Point, Polygon, box, shape
from shapely.ops import linemerge
from shapely.strtree import STRtree

LAT, LON = 55.18708, 30.21654
TILE = 640
BOUNDARY_ID = 6825777
SOURCE = "https://download.geofabrik.de/europe/belarus-261201.osm.pbf"
OUTPUT = Path(__file__).resolve().parents[1] / "public/maps/vitebsk"
ROAD_WIDTH = {
    "motorway": 8, "trunk": 8, "primary": 9, "secondary": 9, "tertiary": 7,
    "motorway_link": 5, "trunk_link": 5, "primary_link": 5, "secondary_link": 5,
    "tertiary_link": 5, "residential": 5.7, "living_street": 4.2,
    "unclassified": 5.5, "service": 3.7, "road": 5, "track": 3,
    "busway": 6, "bus_guideway": 6,
}
PATH_WIDTH = {"footway": 1.7, "path": 1.2, "steps": 1.6, "pedestrian": 3, "cycleway": 2, "bridleway": 2}
MAJOR = {"motorway", "trunk", "primary", "secondary", "tertiary", "busway"}
GREEN = {"grass", "grassland", "park", "meadow", "village_green", "recreation_ground",
         "allotments", "orchard", "garden", "cemetery", "heath", "farmland"}
WOOD = {"wood", "forest", "scrub"}
LOOSE = {"dirt", "unpaved", "ground", "sand", "gravel", "fine_gravel", "earth", "compacted", "mud"}
GROUND_ORDER = ["asphalt", "service", "gravel", "footpath", "parking", "pitch", "water", "wood", "grass", "yard"]
# WGS84 local tangent plane with +x east, +z south, in metres.
_phi = math.radians(LAT)
_k = 1 - 0.00669437999014 * math.sin(_phi) ** 2
_east = math.pi / 180 * 6378137 * math.cos(_phi) / math.sqrt(_k)
_south = math.pi / 180 * 6378137 * (1 - 0.00669437999014) / _k**1.5
MATRIX = [_east, 0, 0, -_south, -LON * _east, LAT * _south]
FACTORY = osmium.geom.WKBFactory()


def project_node(node):
    return Point((node.location.lon - LON) * _east, (LAT - node.location.lat) * _south)


def parts(geom, kind):
    if geom.is_empty:
        return
    if geom.geom_type == kind:
        yield geom
    elif hasattr(geom, "geoms"):
        for member in geom.geoms:
            yield from parts(member, kind)


def number(value, default):
    match = re.fullmatch(r"(\d+(?:[.,]\d+)?)(?:\s*m)?", value or "")
    return float(match[1].replace(",", ".")) if match else default


def xy(coord):
    return [round(coord[0], 2), round(coord[1], 2)]


def polygonal(geom):
    if geom.geom_type in ("Polygon", "MultiPolygon"):
        return geom
    # Precision reduction can leave isolated lines alongside polygons.
    return shapely.union_all(list(parts(geom, "Polygon")))


def place_name(tags):
    if (tags.get("place") == "square" or tags.get("railway") == "station"
            or (tags.get("tourism") == "attraction" and tags.get("wikidata"))):
        return tags.get("name:ru") or tags.get("name")
    return None


def line_coords(line):
    return [xy(coord) for coord in line.coords]


def rings(poly):
    return [[xy(coord) for coord in list(r.coords)[:-1]] for r in (poly.exterior, *poly.interiors)]


def load_boundary(path):
    source = json.loads(path.read_text())
    if source["type"] == "FeatureCollection":
        source = next(f for f in source["features"] if int(f["properties"]["osm_id"]) == BOUNDARY_ID)
    geo = source["geometry"] if source["type"] == "Feature" else source
    city = affine_transform(shape(geo), MATRIX)
    return shapely.set_precision(shapely.make_valid(city), .01)


def digest(path):
    value = sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(block)
    return value.hexdigest()


def land_kind(tags):
    natural, landuse, leisure = (tags.get(k) for k in ("natural", "landuse", "leisure"))
    if natural == "water" or tags.get("waterway") in ("riverbank", "dock") or landuse in ("reservoir", "basin"):
        return "water"
    if natural in WOOD or landuse in WOOD:
        return "wood"
    if leisure == "pitch":
        return "pitch"
    if tags.get("amenity") == "parking" and tags.get("parking") not in ("underground", "multi-storey"):
        return "parking"
    if tags.get("area:highway") in PATH_WIDTH or tags.get("highway") == "pedestrian":
        return "footpath"
    if tags.get("area:highway") in ROAD_WIDTH:
        return "asphalt"
    if natural in GREEN or landuse in GREEN or leisure in GREEN:
        return "grass"
    return None


def area_visible(geom):
    if not geom.is_valid:
        geom = shapely.make_valid(geom)
    return shapely.set_precision(geom, .01)


class Features(osmium.SimpleHandler):
    def __init__(self, city):
        super().__init__()
        self.city = city
        shapely.prepare(city)
        self.zones = defaultdict(list)
        self.buildings = []
        self.roads = []
        self.markers = []
        self.entrances = []
        self.trees = []
        self.tree_rows = []
        self.wooded = []
        self.passages = []
        self.bridges = set()
        self.places = {}
        self.bad_geometries = 0

    def clip(self, geom):
        if self.city.covers(geom):
            return geom
        return geom.intersection(self.city)

    def node(self, node):
        tags = node.tags
        kind = tags.get("highway")
        entrance, tree = tags.get("entrance"), tags.get("natural") == "tree"
        place = place_name(tags)
        if not (tree or entrance or place or kind in ("street_lamp", "crossing", "traffic_signals")):
            return
        p = project_node(node)
        if not self.city.covers(p):
            return
        if place:
            self.places[place] = xy(p.coords[0])
        if entrance and entrance != "no":
            self.entrances.append(p)
        if tree:
            self.trees.append(p)
        if kind in ("street_lamp", "traffic_signals") or (
            kind == "crossing" and tags.get("crossing") != "unmarked" and tags.get("crossing:markings") != "no"
        ):
            self.markers.append((kind, p))

    def geometry(self, item, factory):
        try:
            data = factory(item)
        except (RuntimeError, osmium.InvalidLocationError):
            self.bad_geometries += 1
            return Polygon()
        geom = shapely.from_wkb(bytes.fromhex(data))
        if isinstance(item, osmium.osm.Area) and item.id == 55800380:
            # Node 306314586 v6 gives this shed a 277 m spike across Stroiteley.
            # Restore v5 only on this footprint and only for that observed coordinate.
            def restore_corner(coords):
                displaced = np.all(np.abs(coords - [30.2447754, 55.1692327]) < 1e-8, axis=1)
                coords[displaced] = [30.2433597, 55.1668797]
                return coords
            geom = shapely.transform(geom, restore_corner)
        return affine_transform(geom, MATRIX)

    def area(self, area):
        tags = area.tags
        building = tags.get("building:part") or tags.get("building")
        kind = land_kind(tags)
        place = place_name(tags)
        if (not building or building == "no") and not kind and not place:
            return
        geom = self.geometry(area, FACTORY.create_multipolygon)
        if geom.is_empty or not self.city.intersects(geom):
            return
        geom = self.clip(area_visible(geom))
        if place and geom.area:
            self.places[place] = xy(geom.representative_point().coords[0])
        for poly in parts(geom, "Polygon"):
            if building and building != "no":
                self.buildings.append((area.id, dict(tags), poly))
            elif kind:
                self.zones[kind].append(poly)
                if kind == "wood" or tags.get("leisure") == "park":
                    self.wooded.append(poly)

    def way(self, way):
        tags = way.tags
        highway = tags.get("highway")
        water = tags.get("waterway")
        row = tags.get("natural") == "tree_row"
        if highway not in ROAD_WIDTH and highway not in PATH_WIDTH and water not in ("river", "stream", "canal", "ditch", "drain") and not row:
            return
        tunnel = tags.get("tunnel")
        if tags.get("area") == "yes" or (tunnel not in (None, "no", "building_passage") and highway not in ROAD_WIDTH):
            return
        original = self.geometry(way, FACTORY.create_linestring)
        if original.is_empty:
            return
        if row:
            self.tree_rows.extend(parts(self.clip(original), "LineString"))
        if water in ("river", "stream", "canal", "ditch", "drain") and tunnel in (None, "no"):
            width = number(tags.get("width"), {"river": 8, "canal": 5, "stream": 2.5, "ditch": 1.2, "drain": 1.2}[water])
            bank = self.clip(original.buffer(max(.3, min(width, 200) / 2), quad_segs=3))
            self.zones["water"].extend(parts(bank, "Polygon"))
        drive = highway in ROAD_WIDTH
        if not drive and highway not in PATH_WIDTH:
            return
        lanes = max(1, min(12, int(number(tags.get("lanes"), 2 if highway in MAJOR else 1))))
        widths = ROAD_WIDTH if drive else PATH_WIDTH
        width = number(tags.get("width"), lanes * 3.15 if tags.get("lanes") else widths[highway])
        width = round(max(.65, min(width, 42)), 2)
        kind = "footpath" if not drive else "service" if highway == "service" else "asphalt"
        if tags.get("surface") in LOOSE or (highway == "track" and not tags.get("surface")):
            kind = "gravel"
        surface = self.clip(original.buffer(width / 2, quad_segs=3))
        self.zones[kind].extend(parts(surface, "Polygon"))
        if tunnel == "building_passage" and drive and not surface.is_empty:
            self.passages.append(surface.buffer(.30))
        if drive:
            road = dict(id=way.id, type=highway, width=width, lanes=lanes,
                        oneway=tags.get("oneway") or ("yes" if tags.get("junction") == "roundabout" else "no"))
            name = tags.get("name:ru") or tags.get("name")
            if name:
                road["name"] = name
            for line in parts(self.clip(original), "LineString"):
                if line.length >= .15:
                    self.roads.append((road, line))
                    if tags.get("bridge") not in (None, "no"):
                        self.bridges.add(way.id)


def tile_index(p):
    return math.floor(p.x / TILE), math.floor(p.y / TILE)


def prepare_buildings(data, assigned):
    roof_parts = [p for _, t, p in data.buildings if t.get("building:part") not in (None, "no")]
    roof_index, tunnels, doors = STRtree(roof_parts), STRtree(data.passages), STRtree(data.entrances)
    footprints, ids = [], set()
    for ident, tags, geom in data.buildings:
        kind = tags.get("building") or tags.get("building:part", "yes")
        levels = number(tags.get("building:levels"), None)
        fallback = 3 if kind in ("garage", "garages", "service", "roof", "hut", "shed") else 15 if kind == "apartments" else 6
        base = number(tags.get("min_height"), number(tags.get("building:min_level"), 0) * 3)
        top = number(tags.get("height"), levels * 3 if levels else max(base + 3, fallback))
        if kind == "roof":
            base = max(base, top - .35)
        if tags.get("building:part") in (None, "no"):
            overlap = [roof_parts[i] for i in roof_index.query(geom, predicate="intersects")
                       if geom.intersection(roof_parts[i]).area > .6 * roof_parts[i].area]
            if overlap:
                geom = geom.difference(shapely.union_all(overlap))
        cuts = tunnels.query(geom, predicate="intersects")
        sections = [(geom, base)]
        if len(cuts):
            cut = shapely.union_all([data.passages[i] for i in cuts])
            sections = [(geom.difference(cut), base), (geom.intersection(cut), max(3.4, base))]
        for section, bottom in sections:
            if top <= bottom:
                continue
            for poly in parts(shapely.set_precision(section, .02), "Polygon"):
                if poly.area < .4:
                    continue
                item = dict(id=ident, kind=kind, base=round(bottom, 2), top=round(top, 2), rings=rings(poly))
                if levels:
                    item["levels"] = levels
                if tags.get("addr:housenumber"):
                    item["number"] = tags["addr:housenumber"]
                if bottom == 0:
                    entries = doors.query(poly.boundary, predicate="dwithin", distance=.10)
                    if len(entries):
                        item["doors"] = [xy(data.entrances[i].coords[0]) for i in sorted(entries)]
                # Select the owner from these exact rings without snapping its
                # representative point onto a grid seam when it is millimetres away.
                owner = shapely.set_precision(poly, 0).representative_point()
                assigned[tile_index(owner)]["buildings"].append(item)
                ids.add(ident)
                footprints.append(poly)
    return footprints, ids


def prepare_markings(data, assigned):
    roads = [line for _, line in data.roads]
    spatial = STRtree(roads)
    junctions, owners = [], {}
    for road, line in data.roads:
        for coord in line.coords:
            key = tuple(xy(coord))
            prev = owners.get(key)
            if prev is None:
                owners[key] = road["id"]
            elif prev != road["id"] and prev != -1:
                junctions.append(Point(key))
                owners[key] = -1
    count = 0
    for kind, p in data.markers:
        i = spatial.nearest(p)
        if i is None:
            continue
        road, line = data.roads[i]
        if kind != "street_lamp" and p.distance(line) > road["width"] / 2 + .3:
            continue
        d = line.project(p)
        a, b = line.interpolate(max(0, d - 2)), line.interpolate(min(line.length, d + 2))
        angle = math.atan2(b.y - a.y, b.x - a.x)
        assigned[tile_index(p)]["markers"].append(dict(type=kind, p=xy(p.coords[0]), angle=round(angle, 5), width=road["width"]))
        count += 1
        if kind == "crossing":
            junctions.append(p)
    blockers = STRtree(junctions)
    for road, line in data.roads:
        if road["lanes"] < 2 or road["type"] not in MAJOR:
            continue
        for lane in range(1, road["lanes"]):
            offset = road["width"] * (lane / road["lanes"] - .5)
            stripe = line.offset_curve(offset, join_style="round")
            for piece in parts(stripe, "LineString"):
                ds = np.arange(1, piece.length, 9)
                if not len(ds):
                    continue
                starts = shapely.line_interpolate_point(piece, ds)
                ends = shapely.line_interpolate_point(piece, np.minimum(ds + 3, piece.length))
                coords = np.stack([shapely.get_coordinates(starts), shapely.get_coordinates(ends)], axis=1)
                dashes = shapely.linestrings(coords)
                valid = (shapely.length(dashes) > .25) & shapely.covers(data.city, dashes)
                hits = blockers.query(dashes, predicate="dwithin", distance=4)
                valid[hits[0]] = False
                for pair in coords[valid]:
                    x, z = pair.mean(axis=0)
                    assigned[(math.floor(x / TILE), math.floor(z / TILE))]["paint"].append([xy(pair[0]), xy(pair[1])])
    return count


def cut_for_tile(geometry, bounds):
    piece = shapely.clip_by_rect(geometry, *bounds)
    if not piece.is_empty and not piece.is_valid:
        piece = shapely.make_valid(piece)
    return piece


def tile_payload(task):
    key, outline, layers, roads, trees, forest, tree_rows, footprints, extras = task
    ix, iz = key
    bounds = ix * TILE, iz * TILE, (ix + 1) * TILE, (iz + 1) * TILE
    buildings = extras.get("buildings", [])
    polygons = {}
    # Quantize before overlay, so the GPU triangles and holes use the same shared edges.
    for kind, items in layers.items():
        pieces = [cut_for_tile(geom, bounds) for geom in items]
        shapes = [p for geom in pieces for p in parts(geom, "Polygon")]
        if shapes:
            polygons[kind] = polygonal(shapely.union_all(shapes, grid_size=.1))
    polygons["yard"] = polygonal(shapely.set_precision(outline, .1))
    covered = Polygon()
    surfaces = []
    for kind in GROUND_ORDER:
        geom = polygons.get(kind)
        if geom is None:
            continue
        visible = shapely.difference(geom, covered, grid_size=.1)
        poly_rings = [rings(p) for p in parts(visible, "Polygon") if p.area > .03]
        if poly_rings:
            surfaces.append(dict(kind=kind, polygons=poly_rings))
        if kind != "yard":
            covered = polygonal(shapely.union(covered, geom, grid_size=.1))

    road_segments = []
    rect = box(*bounds)
    for road, geom in roads:
        # intersection preserves lines exactly along tile edges unlike clip_by_rect.
        for line in parts(rect.intersection(geom), "LineString"):
            if line.length >= .05:
                road_segments.append(dict(road, points=line_coords(line)))

    points = [xy(p.coords[0]) for p in trees if tile_index(p) == key]
    candidates = []
    for row in tree_rows:
        # Start the pattern at the first mapped node so it continues across tile seams.
        n = math.ceil(row.length / 9)
        candidates.extend(p for p in shapely.line_interpolate_point(row, (np.arange(n) + .5) * row.length / n)
                          if tile_index(p) == key)
    if forest:
        woods = shapely.union_all([cut_for_tile(g, bounds) for g in forest], grid_size=.1)
        rng = np.random.default_rng((ix + 2048) * 8192 + iz + 2048)
        p = shapely.points(rng.uniform(bounds[:2], bounds[2:], (round(TILE * TILE / 460), 2)))
        candidates.extend(p[shapely.contains(woods, p)])
    if candidates:
        hard = [polygons[k] for k in ("asphalt", "service", "gravel", "footpath", "parking", "water") if k in polygons]
        obstacles = STRtree([*hard, *footprints])
        keep = np.ones(len(candidates), dtype=bool)
        hit = obstacles.query(candidates, predicate="dwithin", distance=1.5)
        keep[hit[0]] = False
        points.extend(xy(candidates[i].coords[0]) for i in np.nonzero(keep)[0])
    return dict(roads=road_segments, buildings=buildings, surfaces=surfaces, paint=extras.get("paint", []),
                trees=points, markers=extras.get("markers", []))


def write_one(task):
    target, tile = task
    result = tile_payload(tile)
    payload = gzip.compress(json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode(), compresslevel=6, mtime=0)
    temp = target.with_suffix(".tmp")
    temp.write_bytes(payload)
    temp.replace(target)
    return len(result["trees"]), len(result["roads"]), len(result["buildings"]), len(result["paint"])


class Spatial:
    def __init__(self, items):
        self.items = items
        self.index = STRtree(items)

    def query(self, outline):
        return [self.items[i] for i in sorted(self.index.query(outline, predicate="intersects"))]


def build(pbf, boundary, output, source, workers):
    city = load_boundary(boundary)
    print("Reading OSM ways, nodes, and multipolygons", flush=True)
    data = Features(city)
    data.apply_file(str(pbf), locations=True)
    print(f"Clipped {len(data.roads)} road lines and {len(data.buildings)} building polygons", flush=True)
    assigned = defaultdict(lambda: defaultdict(list))
    footprints, building_ids = prepare_buildings(data, assigned)
    marker_count = prepare_markings(data, assigned)
    road_geoms = [line for _, line in data.roads]
    road_index = STRtree(road_geoms)
    layers = {k: Spatial(items) for k, items in data.zones.items()}
    extras = [Spatial(items) for items in (data.trees, data.wooded, data.tree_rows, footprints)]
    tiles = []
    xmin, zmin, xmax, zmax = city.bounds
    for iz in range(math.floor(zmin / TILE), math.ceil(zmax / TILE)):
        for ix in range(math.floor(xmin / TILE), math.ceil(xmax / TILE)):
            outline = box(ix * TILE, iz * TILE, (ix + 1) * TILE, (iz + 1) * TILE).intersection(city)
            if outline.area > 0:
                tiles.append(((ix, iz), outline))
    output.mkdir(exist_ok=True, parents=True)
    (output / "tiles").mkdir(exist_ok=True)

    def jobs():
        for key, outline in tiles:
            path = output / "tiles" / f"{key[0]}_{key[1]}.json.gz"
            layers_in = {k: spatial.query(outline) for k, spatial in layers.items()}
            roads_in = [data.roads[i] for i in sorted(road_index.query(outline, predicate="intersects"))]
            yield path, (key, outline, layers_in, roads_in, *(s.query(outline) for s in extras), assigned[key])

    print(f"Generating {len(tiles)} tiles", flush=True)
    totals = np.zeros(4, dtype=int)
    # Each worker only receives the ways, buildings, and areas touching its tile.
    with ProcessPoolExecutor(max_workers=workers, mp_context=multiprocessing.get_context("spawn")) as pool:
        for n, counts in enumerate(pool.map(write_one, jobs(), chunksize=2), 1):
            totals += counts
            if n % 100 == 0:
                print(f"  {n}/{len(tiles)}", flush=True)

    street_groups = defaultdict(list)
    for road, line in data.roads:
        if road.get("name"):
            street_groups[(road["name"], road["type"])].append(line)
    streets = []
    for (name, typ), lines in sorted(street_groups.items()):
        for line in parts(linemerge(lines), "LineString"):
            streets.append(dict(name=name, type=typ, points=line_coords(line.simplify(1.25))))

    water = shapely.union_all(data.zones["water"], grid_size=.1).simplify(2.0)
    stats = dict(areaKm2=round(city.area / 1_000_000, 2), tiles=len(tiles),
                 roadWays=len({r["id"] for r, _ in data.roads}), roadSegments=int(totals[1]),
                 roadKm=round(sum(l.length for _, l in data.roads) / 1000, 1),
                 namedStreets=len({name for name, typ in street_groups}), buildingFeatures=len(building_ids),
                 buildingSolids=int(totals[2]), bridgeWays=len(data.bridges), trees=int(totals[0]),
                 markers=marker_count, paint=int(totals[3]))
    index = dict(tileSize=TILE, tiles=[f"{ix}_{iz}" for (ix, iz), _ in tiles],
                 center=[LAT, LON], boundary=[rings(p) for p in parts(city, "Polygon")],
                 water=[rings(p) for p in parts(water, "Polygon") if p.area >= 180],
                 streets=streets, places=[dict(name=n, point=p) for n, p in sorted(data.places.items())],
                 stats=stats, source=source, boundaryRelation=BOUNDARY_ID,
                 extractSHA256=digest(pbf), boundarySHA256=digest(boundary),
                 attribution="© OpenStreetMap contributors", license="https://opendatacommons.org/licenses/odbl/1-0/")
    index["vergeTrees"] = verge_trees(output, index["tiles"], TILE)
    tmp = output / "index.tmp"
    tmp.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")) + "\n")
    tmp.replace(output / "index.json")
    print(json.dumps(stats, ensure_ascii=False), flush=True)
    if data.bad_geometries:
        print(f"Skipped {data.bad_geometries} empty or incomplete OSM geometries", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path, help="Complete OSM extract around Vitebsk")
    parser.add_argument("boundary", type=Path, help="GeoJSON of OSM relation 6825777")
    parser.add_argument("--source", default=SOURCE, help="Original OSM download URL recorded in the manifest")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--workers", type=int, default=min(6, os.cpu_count() or 1))
    args = parser.parse_args()
    build(args.pbf, args.boundary, args.output, args.source, args.workers)
