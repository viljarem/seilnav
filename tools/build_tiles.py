#!/usr/bin/env python3
"""
Bygger flisdelte dybderutenett for ruteberegning fra Kartverkets «Sjøkart – Dybdedata»
(GML, EUREF89 UTM32), én kommune om gangen.

Bruk:
    python3 tools/build_tiles.py add <mappe-med-gml> <arbeidsmappe>   # legg til en kommune
    python3 tools/build_tiles.py finish <arbeidsmappe> data/depth       # skriv fliser og indeks

Rutenettet er felles for hele landet: celler på 0,2°/896 i bredde og 0,4°/944 i lengde
(ca. 25 m nord–sør, 21–25 m øst–vest på Vestlandet). Hver flis er 0,2° × 0,4°
(896 × 944 celler). Bare fliser med farbart vann skrives.

Fin flis (data/depth/f/<rad>_<kol>.bin.gz), én byte per celle, rad for rad fra nord:
    0–250  minste dybde i desimeter (250 = 25 m eller mer)
    254    ukjent / utenfor data (regnes som stengt)
    255    land, kai, molo o.l.
Grov flis (data/depth/c/<rad>_<kol>.bin.gz): 4 × 4 fine celler i én (ca. 100 m), minste dybde
der land og ukjent teller som 0. Brukes for lange turer; trange sund blir da stengt.

Alt tegnes konservativt: grunnere verdier vinner, skjær, grunner og land tegnes oppå.
Data: © Kartverket, CC BY 4.0.
"""
import glob
import gzip
import json
import os
import re
import sys

import numpy as np
from lxml import etree
from PIL import Image, ImageDraw
from pyproj import Transformer

GML = '{http://www.opengis.net/gml/3.2}'
APP = '{http://skjema.geonorge.no/SOSI/produktspesifikasjon/Dybdedata/20201001}'
LAND, UNKNOWN = 255, 254

LAT_TOP, LON_LEFT = 72.0, 4.0          # rutenettets nordvestre hjørne
TILE_DLAT, TILE_DLON = 0.2, 0.4
TH, TW = 896, 944
DLAT, DLON = TILE_DLAT / TH, TILE_DLON / TW
COARSE = 4

tr = Transformer.from_crs('EPSG:25832', 'EPSG:4326', always_xy=True)


def enc(depth):
    if depth is None:
        return 0
    return int(max(0, min(250, round(depth * 10))))


def poslists(el, ring=None):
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
    return [np.array(p.text.split(), dtype=float)[:2] for p in el.iter(GML + 'pos') if p.text]


def num(el, tag):
    v = el.find('.//' + APP + tag)
    try:
        return float(v.text) if v is not None and v.text else None
    except ValueError:
        return None


def lonlat(arr):
    lo, la = tr.transform(arr[:, 0], arr[:, 1])
    return np.column_stack([lo, la])


def parse(files):
    g = {k: [] for k in ['depth', 'dry', 'land', 'lines', 'coast', 'dryline', 'shoals', 'rocks']}
    wanted = {APP + t for t in ['Dybdeareal', 'Tørrfall', 'Landareal', 'KaiBrygge', 'Molo', 'Utstikker', 'Pir', 'PirKant',
                                'BygningsmessigAnleggVann', 'Kystkontur', 'Tørrfallsgrense', 'Grunne', 'Skjær', 'Flytedokk', 'Tørrdokk']}
    for f in files:
        for _, el in etree.iterparse(f, events=('end',), tag=list(wanted), huge_tree=True):
            tag = el.tag[len(APP):]
            if tag == 'Dybdeareal':
                d = num(el, 'minimumsdybde')
                for ring in poslists(el, 'exterior'):
                    g['depth'].append((d if d is not None else 0.0, lonlat(ring)))
            elif tag == 'Tørrfall':
                g['dry'] += [lonlat(r) for r in poslists(el, 'exterior')]
            elif tag in ('Landareal', 'Tørrdokk', 'Flytedokk'):
                g['land'] += [lonlat(r) for r in poslists(el, 'exterior')]
            elif tag in ('KaiBrygge', 'Molo', 'Utstikker', 'Pir', 'PirKant', 'BygningsmessigAnleggVann'):
                ext = poslists(el, 'exterior')
                if ext:
                    g['land'] += [lonlat(r) for r in ext]
                else:
                    g['lines'] += [lonlat(r) for r in poslists(el)]
            elif tag == 'Kystkontur':
                g['coast'] += [lonlat(r) for r in poslists(el)]
            elif tag == 'Tørrfallsgrense':
                g['dryline'] += [lonlat(r) for r in poslists(el)]
            elif tag == 'Grunne':
                d = num(el, 'dybde')
                for p in points(el):
                    g['shoals'].append((d, lonlat(p.reshape(1, 2))[0]))
            elif tag == 'Skjær':
                for p in points(el):
                    g['rocks'].append(lonlat(p.reshape(1, 2))[0])
            el.clear()
            while el.getprevious() is not None:
                del el.getparent()[0]
    return g


def bbox(arr):
    return arr[:, 0].min(), arr[:, 1].min(), arr[:, 0].max(), arr[:, 1].max()


def tile_of(lon, lat):
    return int((LAT_TOP - lat) // TILE_DLAT), int((lon - LON_LEFT) // TILE_DLON)


def add(src, work):
    files = sorted(glob.glob(os.path.join(src, '**', '*.gml'), recursive=True))
    if not files:
        print('Ingen GML i', src)
        return
    g = parse(files)
    allpts = [a for _, a in g['depth']] + g['dry'] + g['land'] + g['lines'] + g['coast'] + g['dryline']
    if not allpts:
        print('Ingen geometri i', src)
        return
    lo0 = min(a[:, 0].min() for a in allpts); la0 = min(a[:, 1].min() for a in allpts)
    lo1 = max(a[:, 0].max() for a in allpts); la1 = max(a[:, 1].max() for a in allpts)
    r0, c0 = tile_of(lo0, la1)
    r1, c1 = tile_of(lo1, la0)
    print(f'{os.path.basename(src)}: dybdeareal {len(g["depth"])}, land {len(g["land"])}, fliser r{r0}-{r1} k{c0}-{c1}', flush=True)

    # Forhåndsregn bokser så hver flis bare tegner det som overlapper
    def boxed(items, key=lambda x: x):
        return [(bbox(key(it)), it) for it in items if len(key(it)) >= 1]
    depth_b = boxed(sorted(g['depth'], key=lambda x: -x[0]), key=lambda x: x[1])
    dry_b, land_b = boxed(g['dry']), boxed(g['land'])
    lines_b = boxed(g['lines'] + g['coast'])
    dryline_b = boxed(g['dryline'])

    for r in range(r0, r1 + 1):
        for c in range(c0, c1 + 1):
            tlat1 = LAT_TOP - r * TILE_DLAT
            tlon0 = LON_LEFT + c * TILE_DLON
            tb = (tlon0 - 0.001, tlat1 - TILE_DLAT - 0.001, tlon0 + TILE_DLON + 0.001, tlat1 + 0.001)
            hit = lambda b: not (b[2] < tb[0] or b[0] > tb[2] or b[3] < tb[1] or b[1] > tb[3])

            def px(arr):
                return list(zip(((arr[:, 0] - tlon0) / DLON).tolist(), ((tlat1 - arr[:, 1]) / DLAT).tolist()))

            img = Image.new('L', (TW, TH), UNKNOWN)
            dd = ImageDraw.Draw(img)
            n = 0
            for b, (d, ring) in depth_b:
                if hit(b) and len(ring) >= 3:
                    dd.polygon(px(ring), fill=enc(d)); n += 1
            depth = np.array(img, dtype=np.uint8)

            m = Image.new('1', (TW, TH), 0)
            md = ImageDraw.Draw(m)
            for b, ring in dry_b:
                if hit(b) and len(ring) >= 3:
                    md.polygon(px(ring), fill=1); n += 1
            for b, line in dryline_b:
                if hit(b) and len(line) >= 2:
                    md.line(px(line), fill=1, width=1)
            depth[np.array(m, dtype=bool)] = 0

            for d, p in g['shoals'] + [(0.0, p) for p in g['rocks']]:
                if not (tb[0] <= p[0] <= tb[2] and tb[1] <= p[1] <= tb[3]):
                    continue
                cx, cy = int((p[0] - tlon0) / DLON), int((tlat1 - p[1]) / DLAT)
                y0, y1, x0, x1 = max(0, cy - 1), min(TH, cy + 2), max(0, cx - 1), min(TW, cx + 2)
                if y0 < y1 and x0 < x1:
                    sub = depth[y0:y1, x0:x1]
                    np.minimum(sub, np.uint8(enc(d)), out=sub)
                    n += 1

            m = Image.new('1', (TW, TH), 0)
            md = ImageDraw.Draw(m)
            for b, ring in land_b:
                if hit(b) and len(ring) >= 3:
                    md.polygon(px(ring), fill=1); n += 1
            for b, line in lines_b:
                if hit(b) and len(line) >= 2:
                    md.line(px(line), fill=1, width=1); n += 1
            land = np.array(m, dtype=bool)
            if not n:
                continue

            fd, fl = os.path.join(work, f'{r}_{c}.depth.npy'), os.path.join(work, f'{r}_{c}.land.npy')
            if os.path.exists(fd):
                depth = np.minimum(np.load(fd), depth)
                land = np.load(fl) | land
            np.save(fd, depth)
            np.save(fl, land)


def shift(a, dy, dx, fill):
    """a forskjøvet slik at o[y, x] = a[y + dy, x + dx] (fill utenfor)."""
    o = np.full_like(a, fill)
    H, W = a.shape
    o[max(-dy, 0):H - max(dy, 0), max(-dx, 0):W - max(dx, 0)] = a[max(dy, 0):H + min(dy, 0), max(dx, 0):W + min(dx, 0)]
    return o


def fill_seams(depth):
    """Tetter smale striper av ukjent mellom kommunenes data ute i sjøen (opptil ca. 5 celler).
    En ukjent celle med vann på begge sider (nord/sør eller øst/vest) får den grunneste av dybdene."""
    for d in (1, 2, 3):
        unk = depth == UNKNOWN
        if not unk.any():
            return
        for (dy, dx) in ((d, 0), (0, d)):
            a, b = shift(depth, dy, dx, UNKNOWN), shift(depth, -dy, -dx, UNKNOWN)
            ok = unk & (a <= 250) & (b <= 250)
            depth[ok] = np.minimum(a, b)[ok]
            unk &= ~ok


def finish(work, out):
    os.makedirs(os.path.join(out, 'f'), exist_ok=True)
    os.makedirs(os.path.join(out, 'c'), exist_ok=True)
    tiles, total = [], 0
    for fd in sorted(glob.glob(os.path.join(work, '*.depth.npy'))):
        key = os.path.basename(fd).split('.')[0]
        depth = np.load(fd)
        depth[np.load(fd.replace('.depth.', '.land.'))] = LAND
        fill_seams(depth)
        if not (depth <= 250).any():
            continue
        with gzip.open(os.path.join(out, 'f', key + '.bin.gz'), 'wb', compresslevel=9) as fh:
            fh.write(depth.tobytes())
        cz = depth.copy()
        cz[cz >= UNKNOWN] = 0
        coarse = cz.reshape(TH // COARSE, COARSE, TW // COARSE, COARSE).min(axis=(1, 3)).astype(np.uint8)
        with gzip.open(os.path.join(out, 'c', key + '.bin.gz'), 'wb', compresslevel=9) as fh:
            fh.write(coarse.tobytes())
        tiles.append(key)
        total += os.path.getsize(os.path.join(out, 'f', key + '.bin.gz')) + os.path.getsize(os.path.join(out, 'c', key + '.bin.gz'))
    rows = [int(k.split('_')[0]) for k in tiles]
    cols = [int(k.split('_')[1]) for k in tiles]
    meta = {
        'version': 1, 'name': 'Vestlandet', 'cellM': 25, 'lat1': LAT_TOP, 'lon0': LON_LEFT,
        'dlat': DLAT, 'dlon': DLON, 'tileH': TH, 'tileW': TW, 'coarse': COARSE,
        'bounds': {'lat0': LAT_TOP - (max(rows) + 1) * TILE_DLAT, 'lat1': LAT_TOP - min(rows) * TILE_DLAT,
                   'lon0': LON_LEFT + min(cols) * TILE_DLON, 'lon1': LON_LEFT + (max(cols) + 1) * TILE_DLON},
        'encoding': {'depthDm': '0-250', 'unknown': UNKNOWN, 'land': LAND},
        'source': 'Kartverket, Sjøkart – Dybdedata (CC BY 4.0)',
        'tiles': tiles,
    }
    with open(os.path.join(out, 'index.json'), 'w') as fh:
        json.dump(meta, fh, ensure_ascii=False, separators=(',', ':'))
    print(f'{len(tiles)} fliser, {total / 1e6:.1f} MB')


if __name__ == '__main__':
    if sys.argv[1] == 'add':
        add(sys.argv[2], sys.argv[3])
    elif sys.argv[1] == 'finish':
        finish(sys.argv[2], sys.argv[3])
