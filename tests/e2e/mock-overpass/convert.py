# Converts an .osm.pbf into a JSON element store for the mock Overpass server.
import osmium, json, sys
src, out = sys.argv[1], sys.argv[2]
nodes, ways, rels = {}, {}, {}
class H(osmium.SimpleHandler):
    def node(self, n):
        nodes[n.id] = [n.location.lat, n.location.lon, dict(n.tags), n.timestamp.isoformat().replace('+00:00', 'Z')]
    def way(self, w):
        ways[w.id] = [[x.ref for x in w.nodes], dict(w.tags), w.timestamp.isoformat().replace('+00:00', 'Z')]
    def relation(self, r):
        rels[r.id] = [[[m.type, m.ref, m.role] for m in r.members], dict(r.tags), r.timestamp.isoformat().replace('+00:00', 'Z')]
H().apply_file(src)
lats = [v[0] for v in nodes.values()]; lons = [v[1] for v in nodes.values()]
json.dump({'nodes': nodes, 'ways': ways, 'rels': rels, 'bbox': [min(lons), min(lats), max(lons), max(lats)]}, open(out, 'w'))
print(len(nodes), 'nodes', len(ways), 'ways', len(rels), 'relations', 'bbox', [round(min(lons),4), round(min(lats),4), round(max(lons),4), round(max(lats),4)])
