"""Place illustrative roadside trees in open verges in the finished OSM map."""

from collections import defaultdict
import gzip
import json
import math
import random

from shapely.geometry import LineString, Point, Polygon
from shapely.strtree import STRtree


def verge_trees(output, keys, tile_size):
    footprints, obstacles, lawns, roads = [], [], [], []
    for key in sorted(keys):
        with gzip.open(output / "tiles" / (key + ".json.gz")) as source:
            tile = json.load(source)
        footprints.extend(
            Polygon(b["rings"][0], b["rings"][1:])
            for b in tile["buildings"]
            if b["base"] < 8
        )
        obstacles.extend(Point(p) for p in tile["trees"])
        obstacles.extend(Point(m["p"]) for m in tile["markers"])
        for surface in tile["surfaces"]:
            if surface["kind"] in ("yard", "grass"):
                lawns.extend(
                    Polygon(rings[0], rings[1:]) for rings in surface["polygons"]
                )
        roads.extend(
            r
            for r in tile["roads"]
            if r.get("name")
            and r["type"] in ("primary", "secondary", "tertiary", "residential")
        )
    walls, existing, ground = STRtree(footprints), STRtree(obstacles), STRtree(lawns)
    occupied = defaultdict(list)
    result = defaultdict(list)
    for road in roads:
        rng = random.Random(road["id"])
        if road["type"] == "residential" and rng.random() < 0.66:
            continue
        line = LineString(road["points"])
        for side in (-1, 1):
            along = rng.uniform(7, 17)
            while along < line.length - 3:
                p = line.interpolate(along)
                ahead = line.interpolate(along + 1)
                dx, dz = ahead.x - p.x, ahead.y - p.y
                length = math.hypot(dx, dz)
                setback = rng.uniform(2.5, 4.3)
                along += rng.uniform(16, 29)
                if length < 0.01:
                    continue
                for extra in (0, 4, 8, 13):
                    offset = side * (road["width"] / 2 + setback + extra)
                    x = round(p.x - dz / length * offset, 1)
                    z = round(p.y + dx / length * offset, 1)
                    pos = Point(x, z)
                    # A full clear root bed excludes roads, footpaths, and tile edges.
                    hit = ground.query(pos, predicate="within")
                    if not any(lawns[i].boundary.distance(pos) >= 1.2 for i in hit):
                        continue
                    if len(walls.query(pos, predicate="dwithin", distance=3.8)) or len(
                        existing.query(pos, predicate="dwithin", distance=5.5)
                    ):
                        continue
                    cx, cz = math.floor(x / 9), math.floor(z / 9)
                    if any(
                        math.hypot(a - x, b - z) < 9
                        for ix in range(cx - 1, cx + 2)
                        for iz in range(cz - 1, cz + 2)
                        for a, b in occupied.get((ix, iz), [])
                    ):
                        continue
                    occupied[cx, cz].append((x, z))
                    result[
                        f"{math.floor(x / tile_size)}_{math.floor(z / tile_size)}"
                    ].append([x, z])
                    break
    return dict(result)
