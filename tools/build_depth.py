#!/usr/bin/env python3
"""
Bygger dybderutenett for ruteberegning fra Kartverkets «Sjøkart – Dybdedata» (GML, EUREF89 UTM32).

Bruk:
    python3 tools/build_depth.py <mappe-med-gml> data/depth-sunnhordland

Lager <ut>.bin.gz (én byte per celle, rad for rad fra nord, gzip) og <ut>.json (område og koding).

Koding per celle (minste dybde i cellen):
    0–250  minste dybde i desimeter (250 = 25 m eller mer)
    254    ukjent / utenfor data (regnes som stengt)
    255    land, kai, molo o.l.

Alt tegnes konservativt: grunnere verdier vinner der flater overlapper, og kystlinjer,
skjær og grunner tegnes oppå. Data: © Kartverket, CC BY 4.0.
"""
import glob
import json
import os
import sys

import numpy as np
from lxml import etree
from PIL import Image, ImageDraw
from pyproj import Transformer

GML = '{http://www.opengis.net/gml/3.2}'
APP = '{http://skjema.geonorge.no/SOSI/produktspesifikasjon/Dybdedata/20201001}'
CELL_M = 25.0
DLAT = CELL_M / 111320.0
LAND, UNKNOWN = 255, 254

tr = Transformer.from_crs('EPSG:25832', 'EPSG:4326', always_xy=True)


def enc(depth):
    if depth is None:
        return 0
    return int(max(0, min(250, round(depth * 10))))


def poslists(el, ring=None):
    """Alle koordinatlister under el. ring='exterior' gir bare ytre ringer."""
    out = []
    if ring == 'exterior':
        for ext in el.iter(GML + 'exterior'):
            for pl in ext.iter(GML + 'posList'):
                out.append(pl.text)
    else:
        for pl in el.iter(GML + 'posList'):
            out.append(pl.text)
    return [np.array(t.split(), dtype=float).reshape(-1, 2) for t in out if t]


def points(el):
    out = []
    for p in el.iter(GML + 'pos'):
        if p.text:
            out.append(np.array(p.text.split(), dtype=float)[:2])
    return out


def num(el, tag):
    v = el.find('.//' + APP + tag)
    try:
        return float(v.text) if v is not None and v.text else None
    except ValueError:
        return None


def main(src, out):
    files = sorted(glob.glob(os.path.join(src, '**', '*.gml'), recursive=True))
    if not files:
        sys.exit('Fant ingen GML-filer')

    # Samle geometri fra alle filer (i UTM)
    depth_areas, dry, land_polys, land_lines, coast, dryline, shoals, rocks = [], [], [], [], [], [], [], []
    env = [np.inf, np.inf, -np.inf, -np.inf]
    wanted = {APP + t for t in ['Dybdeareal', 'Tørrfall', 'Landareal', 'KaiBrygge', 'Molo', 'Utstikker', 'Pir', 'PirKant',
                                'BygningsmessigAnleggVann', 'Kystkontur', 'Tørrfallsgrense', 'Grunne', 'Skjær', 'Flytedokk', 'Tørrdokk']}
    for f in files:
        print('Leser', os.path.basename(f), flush=True)
        for _, el in etree.iterparse(f, events=('end',), tag=list(wanted)):
            tag = el.tag[len(APP):]
            if tag == 'Dybdeareal':
                d = num(el, 'minimumsdybde')
                for ring in poslists(el, 'exterior'):
                    depth_areas.append((d if d is not None else 0.0, ring))
            elif tag == 'Tørrfall':
                dry += poslists(el, 'exterior')
            elif tag in ('Landareal', 'Tørrdokk', 'Flytedokk'):
                land_polys += poslists(el, 'exterior')
            elif tag in ('KaiBrygge', 'Molo', 'Utstikker', 'Pir', 'PirKant', 'BygningsmessigAnleggVann'):
                ext = poslists(el, 'exterior')
                if ext:
                    land_polys += ext
                else:
                    land_lines += poslists(el)
            elif tag == 'Kystkontur':
                coast += poslists(el)
            elif tag == 'Tørrfallsgrense':
                dryline += poslists(el)
            elif tag == 'Grunne':
                d = num(el, 'dybde')
                for p in points(el):
                    shoals.append((d, p))
            elif tag == 'Skjær':
                for p in points(el):
                    rocks.append(p)
            el.clear()
            while el.getprevious() is not None:
                del el.getparent()[0]
        with open(f, 'rb') as fh:
            head = fh.read(4000).decode('utf-8', 'ignore')
        import re
        lc = re.search(r'<gml:lowerCorner>([\d.]+) ([\d.]+)</gml:lowerCorner>', head)
        uc = re.search(r'<gml:upperCorner>([\d.]+) ([\d.]+)</gml:upperCorner>', head)
        if lc and uc:
            env = [min(env[0], float(lc.group(1))), min(env[1], float(lc.group(2))),
                   max(env[2], float(uc.group(1))), max(env[3], float(uc.group(2)))]

    print(f'Dybdeareal {len(depth_areas)}, tørrfall {len(dry)}, land {len(land_polys)}, kystkontur {len(coast)}, grunner {len(shoals)}, skjær {len(rocks)}')

    # Rutenett i lengde/bredde
    xs = [env[0], env[2], env[0], env[2]]
    ys = [env[1], env[1], env[3], env[3]]
    lons, lats = tr.transform(xs, ys)
    lat0, lat1 = min(lats) - 0.002, max(lats) + 0.002
    lon0, lon1 = min(lons) - 0.004, max(lons) + 0.004
    dlon = CELL_M / (111320.0 * np.cos(np.radians((lat0 + lat1) / 2)))
    W = int(np.ceil((lon1 - lon0) / dlon))
    H = int(np.ceil((lat1 - lat0) / DLAT))
    print(f'Rutenett {W} x {H} celler ({W * H / 1e6:.1f} mill.), {lat0:.4f}–{lat1:.4f}N {lon0:.4f}–{lon1:.4f}Ø')

    def px(arr):
        lo, la = tr.transform(arr[:, 0], arr[:, 1])
        return list(zip(((np.asarray(lo) - lon0) / dlon).tolist(), ((lat1 - np.asarray(la)) / DLAT).tolist()))

    # 1) Dybdeflater: dypest først, grunnest sist (grunnest vinner)
    depth_img = Image.new('L', (W, H), UNKNOWN)
    dd = ImageDraw.Draw(depth_img)
    for d, ring in sorted(depth_areas, key=lambda x: -x[0]):
        if len(ring) >= 3:
            dd.polygon(px(ring), fill=enc(d))
    depth = np.array(depth_img, dtype=np.uint8)

    # 2) Tørrfall (0 m)
    m = Image.new('1', (W, H), 0)
    md = ImageDraw.Draw(m)
    for ring in dry:
        if len(ring) >= 3:
            md.polygon(px(ring), fill=1)
    for line in dryline:
        if len(line) >= 2:
            md.line(px(line), fill=1, width=1)
    dry_mask = np.array(m, dtype=bool)
    depth[dry_mask & (depth != LAND)] = 0

    # 3) Grunner og skjær
    def stamp(p, val):
        lo, la = tr.transform(p[0], p[1])
        cx, cy = int((lo - lon0) / dlon), int((lat1 - la) / DLAT)
        y0, y1, x0, x1 = max(0, cy - 1), min(H, cy + 2), max(0, cx - 1), min(W, cx + 2)
        if y0 < y1 and x0 < x1:
            sub = depth[y0:y1, x0:x1]
            np.minimum(sub, np.uint8(val), out=sub, where=sub != LAND)
    for d, p in shoals:
        stamp(p, enc(d))
    for p in rocks:
        stamp(p, 0)

    # 4) Land, kaier, moloer og kystlinje
    m = Image.new('1', (W, H), 0)
    md = ImageDraw.Draw(m)
    for ring in land_polys:
        if len(ring) >= 3:
            md.polygon(px(ring), fill=1)
    for line in land_lines + coast:
        if len(line) >= 2:
            md.line(px(line), fill=1, width=1)
    depth[np.array(m, dtype=bool)] = LAND

    import gzip
    with gzip.open(out + '.bin.gz', 'wb', compresslevel=9) as fh:
        fh.write(depth.tobytes())
    meta = {
        'file': os.path.basename(out) + '.bin.gz', 'format': 'uint8 rad for rad (nord→sør, vest→øst), gzip',
        'name': 'Sunnhordland', 'cellM': CELL_M, 'width': W, 'height': H,
        'lat0': lat0, 'lat1': lat1, 'lon0': lon0, 'lon1': lon1, 'dlat': DLAT, 'dlon': dlon,
        'encoding': {'depthDm': '0-250', 'unknown': UNKNOWN, 'land': LAND},
        'source': 'Kartverket, Sjøkart – Dybdedata (CC BY 4.0)',
        'files': [os.path.basename(f) for f in files],
    }
    with open(out + '.json', 'w') as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=1)
    print('Skrev', out + '.bin.gz', os.path.getsize(out + '.bin.gz') // 1024, 'KB')

    # Forhåndsvisning (kun for kontroll)
    if os.environ.get('PREVIEW'):
        rgb = np.zeros((H, W, 3), dtype=np.uint8)
        rgb[:] = (30, 90, 160)
        rgb[depth < 50] = (120, 180, 230)
        rgb[depth < 30] = (250, 200, 80)
        rgb[depth < 23] = (230, 80, 60)
        rgb[depth == UNKNOWN] = (60, 60, 60)
        rgb[depth == LAND] = (235, 230, 210)
        Image.fromarray(rgb).save(os.environ['PREVIEW'])


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
