"""Prepare georeferenced pilot data. Requires rasterio, scipy, pyproj, Pillow and numpy.
Run with a local Copernicus DEM 30 GeoTIFF. Pass --satellite to sample Sentinel-2 as well.
"""
import argparse
import json
import math
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.windows import Window
from scipy.ndimage import gaussian_filter, map_coordinates, percentile_filter

ROOT = Path(__file__).resolve().parents[1]
WEST, NORTH, SIZE = -1280, 0, 2560
LAT, LON = 55.18708, 30.21654
phi = math.radians(LAT)
k = 1 - 0.00669437999014 * math.sin(phi) ** 2
east = math.pi / 180 * 6378137 * math.cos(phi) / math.sqrt(k)
south = math.pi / 180 * 6378137 * (1 - 0.00669437999014) / k**1.5


def raster_samples(path, x, z, bands, nearest=False):
    lon, lat = LON + x / east, LAT - z / south
    with rasterio.open(path) as src:
        mx, my = Transformer.from_crs('EPSG:4326', src.crs, always_xy=True).transform(lon, lat)
        col, row = (~src.transform) * (mx, my)
        cols, rows = np.floor(col).astype(int), np.floor(row).astype(int)
        left, top = int(cols.min()) - 2, int(rows.min()) - 2
        window = Window(left, top, int(cols.max()) - left + 3, int(rows.max()) - top + 3)
        data = src.read(bands, window=window).astype(float)
        return np.array([map_coordinates(band, [row-top-.5,col-left-.5],
                         order=0 if nearest else 1,mode='nearest') for band in data])


def elevation(dem):
    step = 40
    axis = np.arange(0, SIZE + 1, step)
    x, z = np.meshgrid(WEST+axis, NORTH+axis)
    raw = raster_samples(dem, x, z, [1])[0]
    if not np.all((raw > 60) & (raw < 400)):
        raise ValueError('Invalid DEM coverage')
    # Suppress rooftops/tree crowns, then smooth the road-scale profile.
    bare = gaussian_filter(percentile_filter(raw, 30, size=3), 1.05)
    datum = math.floor(bare.min()) - 1
    margin = np.minimum.reduce([x-WEST,WEST+SIZE-x,z-NORTH,NORTH+SIZE-z])
    fade = np.clip(margin/400,0,1)
    heights = np.rint((bare-datum)*100 * fade**2*(3-2*fade)).astype(int)
    out = dict(x=WEST,z=NORTH,step=step,count=len(axis),datum=datum,cm=heights.ravel().tolist())
    (ROOT/'src/data/route-height.json').write_text(json.dumps(out,separators=(',',':'))+'\n')
    print('Terrain datum, min and max in metres:',datum,bare.min(),bare.max())


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dem');args=parser.parse_args()
    elevation(args.dem)
