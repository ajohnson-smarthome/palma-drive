"""Extract named passenger platforms beside the Stroiteley–Chkalova–Moskovsky drive."""

import argparse
import gzip
import math
import json
from pathlib import Path

import osmium
from shapely.ops import unary_union
from shapely.geometry import LineString, Point, Polygon, box

from import_vitebsk import LAT, LON, _east, _south

ROUTE = LineString([(-132, 1704), (-195, 1685), (-216, 1650), (-23, 765), (233, 846)])


class Platforms(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.stops = []
        self.shelters = []
        self.tracks = []

    def inspect(self, obj, kind):
        tags = obj.tags
        platform = (
            tags.get("public_transport") == "platform"
            or tags.get("highway") == "bus_stop"
        )
        shelter = (
            tags.get("amenity") == "shelter"
            and tags.get("shelter_type") == "public_transport"
        )
        if not (platform or shelter) or tags.get("public_transport") == "stop_position":
            return

        def point(loc):
            return ((loc.lon - LON) * _east, (LAT - loc.lat) * _south)

        if kind == "node":
            p = Point(point(obj.location))
        else:
            coords = [point(n.location) for n in obj.nodes]
            if len(coords) < 2:
                return
            p = (
                Polygon(coords)
                if len(coords) > 3 and coords[0] == coords[-1]
                else LineString(coords)
            ).centroid
        if ROUTE.distance(p) > 140:
            return
        if shelter:
            self.shelters.append(p)
        name = tags.get("name:ru", tags.get("name"))
        if platform and name:
            self.stops.append(
                dict(
                    name=name,
                    x=round(p.x, 2),
                    z=round(p.y, 2),
                    shelter=tags.get("shelter") == "yes",
                    bench=tags.get("bench") == "yes",
                    tram=tags.get("tram") == "yes",
                    source=f"{kind}/{obj.id}",
                )
            )

    def node(self, n):
        self.inspect(n, "node")

    def way(self, w):
        self.inspect(w, "way")
        if w.tags.get("railway") != "tram":
            return
        line = LineString(
            [
                ((n.location.lon - LON) * _east, (LAT - n.location.lat) * _south)
                for n in w.nodes
            ]
        )
        portion = line.intersection(box(-520, 540, 540, 1020))
        if portion.is_empty:
            return
        for part in getattr(portion, "geoms", [portion]):
            if part.geom_type == "LineString" and part.length > 1:
                self.tracks.append(
                    dict(
                        id=w.id,
                        gauge=w.tags.get("gauge"),
                        points=[[round(x, 2), round(z, 2)] for x, z in part.coords],
                    )
                )


def extract(pbf):
    data = Platforms()
    data.apply_file(str(pbf), locations=True)
    result = []
    for stop in sorted(data.stops, key=lambda s: s["source"]):
        p = Point(stop["x"], stop["z"])
        stop["shelter"] |= any(p.distance(s) < 9 for s in data.shelters)
        nearby = next(
            (
                s
                for s in result
                if s["name"] == stop["name"]
                and s["tram"] == stop["tram"]
                and p.distance(Point(s["x"], s["z"])) < 15
            ),
            None,
        )
        if nearby:
            nearby["shelter"] |= stop["shelter"]
            nearby["bench"] |= stop["bench"]
        else:
            result.append(stop)
    tiles = Path(__file__).resolve().parents[1] / "public/maps/vitebsk/tiles"
    hard = []
    walls = []
    roads = []
    for ix in (-1, 0):
        for iz in (0, 1, 2):
            with gzip.open(tiles / f"{ix}_{iz}.json.gz") as src:
                tile = json.load(src)
            for surface in tile["surfaces"]:
                if surface["kind"] in ("asphalt", "service"):
                    hard.extend(Polygon(r[0], r[1:]) for r in surface["polygons"])
            walls.extend(
                Polygon(b["rings"][0], b["rings"][1:])
                for b in tile["buildings"]
                if b["base"] < 3
            )
            roads.extend(
                LineString(r["points"])
                for r in tile["roads"]
                if r.get("name")
                in ("проспект Строителей", "улица Чкалова", "Московский проспект")
            )
    pavement = unary_union(hard)
    for st in result:
        pt = Point(st["x"], st["z"])
        road = min(roads, key=lambda l: l.distance(pt))
        target = road.interpolate(road.project(pt))
        yaw = math.atan2(target.x - pt.x, target.y - pt.y)
        st["yaw"] = round(yaw, 5)
        # Check the entire shelter pad or sign against imported roads and buildings.
        # Shift toward the back of its own platform if a mapped point is at the kerb.
        for shift in (0, 0.6, 1.2, 1.8, 2.4, 3):
            cx, cz = pt.x - math.sin(yaw) * shift, pt.y - math.cos(yaw) * shift
            width, depth = (2.15, 0.83) if st["shelter"] else (0.36, 0.25)
            pad = Polygon(
                [
                    (
                        cx + u * math.cos(yaw) + v * math.sin(yaw),
                        cz - u * math.sin(yaw) + v * math.cos(yaw),
                    )
                    for u, v in [
                        (-width, -depth),
                        (-width, depth),
                        (width, depth),
                        (width, -depth),
                    ]
                ]
            )
            if not pavement.intersects(pad) and not any(
                w.intersects(pad) for w in walls
            ):
                st.update(x=round(cx, 2), z=round(cz, 2))
                break
        else:
            st["mapOnly"] = True
    for track in data.tracks:
        clear = LineString(track["points"]).difference(pavement.buffer(1.45))
        track["ballast"] = [
            [[round(x, 2), round(z, 2)] for x, z in line.coords]
            for line in getattr(clear, "geoms", [clear])
            if line.geom_type == "LineString" and line.length > 1
        ]
    return dict(stops=result, tracks=data.tracks)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path)
    data = extract(parser.parse_args().pbf)
    out = Path(__file__).resolve().parents[1] / "src/data/route-transit.json"
    out.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    print(
        len(data["stops"]),
        "platforms,",
        len(data["tracks"]),
        "track ways; gauges:",
        set(t["gauge"] for t in data["tracks"]),
    )
