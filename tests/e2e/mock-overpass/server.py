# Minimal Overpass API stand-in for testing BleedingMaps offline.
# Supports the query shapes BleedingMaps sends: global [bbox:...], tag selectors
# (["k"], ["k"="v"], ["k"~"re"], [~"."~"."]), node/way/rel/nwr, out / out geom / out count
# and (newer:"ts"). Serves real OSM data from a JSON store made by convert.py.
import json, re, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

DB = json.load(open(sys.argv[1]))
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8899
NODES = {int(k): v for k, v in DB['nodes'].items()}
WAYS = {int(k): v for k, v in DB['ways'].items()}
RELS = {int(k): v for k, v in DB['rels'].items()}
MAXTS = max([v[3] for v in NODES.values()] + [v[2] for v in WAYS.values()])
LOG = []

def way_geom(wid):
    return [{'lat': NODES[n][0], 'lon': NODES[n][1]} for n in WAYS[wid][0] if n in NODES]

def in_bbox(lat, lon, b):
    s, w, n, e = b
    return s <= lat <= n and w <= lon <= e

def way_in(wid, b):
    return any(n in NODES and in_bbox(NODES[n][0], NODES[n][1], b) for n in WAYS[wid][0])

def rel_in(rid, b, depth=0):
    for t, ref, role in RELS[rid][0]:
        if t == 'n' and ref in NODES and in_bbox(NODES[ref][0], NODES[ref][1], b): return True
        if t == 'w' and ref in WAYS and way_in(ref, b): return True
    return False

SEL = re.compile(r'^\s*(node|way|rel|nwr)((?:\[[^\]]*\])*)\s*;', re.M)
FILT = re.compile(r'\[(~?)"([^"]*)"(?:(=|~)"([^"]*)")?\]')

def parse_selectors(block):
    out = []
    for m in SEL.finditer(block):
        typ, filters = m.group(1), m.group(2)
        fs = []
        for f in FILT.finditer(filters):
            fs.append((f.group(1) == '~', f.group(2), f.group(3), f.group(4)))
        out.append((typ, fs))
    return out

def match(tags, fs):
    for keyre, k, op, v in fs:
        if keyre:
            if not any(re.search(k, kk) and re.search(v or '.', vv) for kk, vv in tags.items()): return False
        elif op is None:
            if k not in tags: return False
        elif op == '=':
            if tags.get(k) != v: return False
        elif op == '~':
            if k not in tags or not re.search(v, tags[k]): return False
    return True

def run(q):
    bm = re.search(r'\[bbox:([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\]', q)
    b = tuple(float(x) for x in bm.groups()) if bm else (-90, -180, 90, 180)
    if 'out count' in q:
        ts = re.search(r'newer:"([^"]+)"', q)
        since = ts.group(1) if ts else ''
        n = sum(1 for v in NODES.values() if v[3] > since and in_bbox(v[0], v[1], b))
        w = sum(1 for k, v in WAYS.items() if v[2] > since and way_in(k, b))
        r = sum(1 for k, v in RELS.items() if v[2] > since and rel_in(k, b))
        import os
        if os.path.exists(sys.argv[1] + '.changed'): n += 5  # simulate edits on OpenStreetMap
        return {'version': 0.6, 'osm3s': {'timestamp_osm_base': MAXTS}, 'elements': [{'type': 'count', 'id': 0, 'tags': {'nodes': str(n), 'ways': str(w), 'relations': str(r), 'total': str(n + w + r)}}]}
    sels = parse_selectors(q)
    elements, seen = [], set()
    def want(typ, tags):
        return any((t == typ or t == 'nwr') and match(tags, fs) for t, fs in sels)
    for k, (lat, lon, tags, ts) in NODES.items():
        if tags and in_bbox(lat, lon, b) and want('node', tags):
            elements.append({'type': 'node', 'id': k, 'lat': lat, 'lon': lon, 'tags': tags})
    for k, (nds, tags, ts) in WAYS.items():
        if want('way', tags) and way_in(k, b):
            g = way_geom(k)
            elements.append({'type': 'way', 'id': k, 'geometry': g, 'tags': tags})
    for k, (mem, tags, ts) in RELS.items():
        if want('rel', tags) and rel_in(k, b):
            members = []
            for t, ref, role in mem:
                if t == 'w' and ref in WAYS: members.append({'type': 'way', 'ref': ref, 'role': role, 'geometry': way_geom(ref)})
                elif t == 'n' and ref in NODES: members.append({'type': 'node', 'ref': ref, 'role': role, 'lat': NODES[ref][0], 'lon': NODES[ref][1]})
            elements.append({'type': 'relation', 'id': k, 'members': members, 'tags': tags})
    res = {'version': 0.6, 'generator': 'mock-overpass', 'osm3s': {'timestamp_osm_base': MAXTS}, 'elements': elements}
    if len(elements) > 6000:
        # like the real server running out of memory on big requests: tests tile splitting
        res = {'version': 0.6, 'osm3s': {'timestamp_osm_base': MAXTS}, 'elements': [], 'remark': 'runtime error: Query run out of memory using about 2048 MB of RAM.'}
    return res

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        self.send_response(200); self.send_header('Content-Type', 'text/plain'); self.end_headers(); self.wfile.write(b'Connected as: mock\nRate limit: 0\n')
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get('Content-Length', 0))).decode()
        q = parse_qs(body).get('data', [''])[0]
        res = run(q)
        LOG.append({'ua': self.headers.get('User-Agent'), 'elements': len(res['elements']), 'remark': res.get('remark'), 'q': q[:200]})
        with open(sys.argv[1] + '.log', 'w') as f: json.dump(LOG, f, indent=1)
        data = json.dumps(res).encode()
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Access-Control-Allow-Origin', '*'); self.end_headers(); self.wfile.write(data)

ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
