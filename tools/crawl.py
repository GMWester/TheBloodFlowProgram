# Lists every map on the Mapsforge download server with its size, date and area (first step
# of BleedingMaps' data/catalog.json, see catalog.cjs). GPL-2.0-only.
# usage: python3 tools/crawl.py raw.json
import re, sys, json, struct, urllib.request, concurrent.futures, time
BASE = 'https://download.mapsforge.org/maps/v5/'
UA = {'User-Agent': 'BleedingMaps-catalog/1.1'}
def get(url, rng=None):
    h = dict(UA)
    if rng: h['Range'] = rng
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=60) as r:
                return r.read(), r.headers
        except Exception as e:
            if attempt == 3: raise
            time.sleep(2 + attempt * 3)
def listing(path):
    body, _ = get(BASE + path)
    html = body.decode('utf8', 'replace')
    dirs, files = [], []
    for m in re.finditer(r'<a href="([^"?/][^"]*)">[^<]*</a>\s*</td><td align="right">([^<]*)</td><td align="right">\s*([^<]*)</td>', html):
        href, date, size = m.group(1), m.group(2).strip(), m.group(3).strip()
        if href.endswith('/'): dirs.append(href)
        elif href.endswith('.map'): files.append((href, date, size))
    return dirs, files
def header(path):
    body, h = get(BASE + path, 'bytes=0-63')
    total = int(h.get('Content-Range', '/0').split('/')[-1] or 0)
    assert body[:20] == b'mapsforge binary OSM', path
    hs, ver = struct.unpack('>ii', body[20:28])
    fsize, date = struct.unpack('>qq', body[28:44])
    minlat, minlon, maxlat, maxlon = struct.unpack('>iiii', body[44:60])
    return {'size': total or fsize, 'date': date // 1000, 'bbox': [minlon / 1e6, minlat / 1e6, maxlon / 1e6, maxlat / 1e6], 'version': ver}
paths = []
def walk(p):
    dirs, files = listing(p)
    for f, d, s in files: paths.append(p + f)
    for d in dirs: walk(p + d)
walk('')
print(len(paths), 'maps', file=sys.stderr)
out = {}
with concurrent.futures.ThreadPoolExecutor(6) as ex:
    for p, r in zip(paths, ex.map(header, paths)):
        out[p] = r
json.dump({'base': BASE, 'mirror': 'https://ftp-stud.hs-esslingen.de/pub/Mirrors/download.mapsforge.org/maps/v5/', 'made': int(time.time()), 'maps': out}, open(sys.argv[1], 'w'), indent=0, sort_keys=True)
print('done', file=sys.stderr)
