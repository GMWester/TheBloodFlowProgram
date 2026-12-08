// BleedingMaps — what can be downloaded, and how every OSM feature is drawn. GPL-2.0-only.
(function () {
  'use strict';
  const BM = (window.BM = window.BM || {});

  // ------------------------------------------------------------------ data you can download
  // `q` are Overpass QL selectors; `weight` is a rough data density used for size estimates
  // and tile size; `route` marks data needed for directions.
  BM.CATEGORIES = [
    { id: 'roads', label: 'Roads and streets', hint: 'Motorways to side streets, with names, speed limits and one-way rules. Needed for driving directions.', weight: 2, def: true, route: true,
      q: ['way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road|track|busway|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"]'] },
    { id: 'paths', label: 'Footpaths and cycleways', hint: 'Footways, cycle paths, steps and trails. Needed for walking and cycling directions.', weight: 2, def: true, route: true,
      q: ['way["highway"~"^(footway|path|cycleway|bridleway|steps|pedestrian|corridor|via_ferrata)$"]'] },
    { id: 'transit', label: 'Railways and public transport', hint: 'Railways, trams, metro, stations, stops and ferries.', weight: 1, def: true,
      q: ['way["railway"]', 'node["railway"~"^(station|halt|tram_stop|subway_entrance|platform)$"]', 'nwr["public_transport"]', 'node["highway"="bus_stop"]', 'way["route"="ferry"]'] },
    { id: 'water', label: 'Water', hint: 'Seas, lakes, rivers, streams and coastlines.', weight: 1, def: true,
      q: ['nwr["natural"~"^(water|bay|strait|spring|coastline)$"]', 'way["waterway"]', 'nwr["water"]', 'nwr["landuse"~"^(reservoir|basin)$"]'] },
    { id: 'landuse', label: 'Land use and nature', hint: 'Forests, fields, residential and industrial areas, beaches, wetlands, peaks.', weight: 2, def: true,
      q: ['nwr["landuse"]', 'nwr["natural"~"^(wood|scrub|heath|grassland|wetland|sand|beach|bare_rock|scree|glacier|shingle|fell|tree_row|cliff|peak|ridge|volcano|cave_entrance)$"]'] },
    { id: 'leisure', label: 'Parks, sports and leisure', hint: 'Parks, gardens, playgrounds, pitches, sports centres, nature reserves.', weight: 1, def: true, q: ['nwr["leisure"]'] },
    { id: 'buildings', label: 'Buildings', hint: 'Every building outline. The largest data type in cities.', weight: 6, def: true, q: ['nwr["building"]'] },
    { id: 'addresses', label: 'Addresses and house numbers', hint: 'Street addresses, for searching and showing house numbers.', weight: 4, def: false, q: ['nwr["addr:housenumber"]'] },
    { id: 'places', label: 'Place names', hint: 'Cities, towns, villages, districts, islands and squares.', weight: 0.2, def: true, q: ['node["place"]', 'nwr["place"~"^(island|islet|square|locality)$"]'] },
    { id: 'amenity', label: 'Amenities', hint: 'Restaurants, cafés, schools, banks, fuel, parking, toilets and more.', weight: 2, def: true, q: ['nwr["amenity"]'] },
    { id: 'shops', label: 'Shops', hint: 'Every kind of shop.', weight: 1, def: true, q: ['nwr["shop"]'] },
    { id: 'tourism', label: 'Tourism, culture and history', hint: 'Hotels, museums, viewpoints, monuments, memorials, ruins.', weight: 1, def: true, q: ['nwr["tourism"]', 'nwr["historic"]', 'nwr["memorial"]'] },
    { id: 'health', label: 'Health and emergency', hint: 'Doctors, pharmacies, defibrillators, fire hydrants, emergency phones.', weight: 0.5, def: true, q: ['nwr["healthcare"]', 'nwr["emergency"]'] },
    { id: 'offices', label: 'Offices and crafts', hint: 'Companies, government offices, workshops.', weight: 0.5, def: false, q: ['nwr["office"]', 'nwr["craft"]'] },
    { id: 'boundaries', label: 'Administrative boundaries', hint: 'Country, region, city and district borders.', weight: 1, def: false, clip: true, q: ['rel["boundary"="administrative"]["admin_level"~"^([2-9]|10)$"]'] },
    { id: 'utilities', label: 'Power lines and structures', hint: 'Power lines, towers, pipelines, masts, bridges and other man-made structures.', weight: 1, def: false, q: ['nwr["power"]', 'nwr["man_made"]', 'way["pipeline"]'] },
    { id: 'aeroways', label: 'Airports', hint: 'Airports, runways, taxiways and helipads.', weight: 0.3, def: false, q: ['nwr["aeroway"]'] },
    { id: 'barriers', label: 'Fences, walls and gates', hint: 'Fences, walls, hedges, gates and bollards.', weight: 2, def: false, q: ['nwr["barrier"]'] },
    { id: 'other', label: 'Everything else in OpenStreetMap', hint: 'All remaining tagged data, whatever it is. Much more data; choose a small area.', weight: 10, def: false, q: ['nwr[~"."~"."]'] },
  ];

  /** Degrees per download tile: smaller tiles for dense data so every request stays small. */
  BM.tileStep = (cats) => {
    const w = cats.reduce((s, id) => s + (BM.CATEGORIES.find((c) => c.id === id)?.weight || 0), 0);
    return w >= 12 ? 0.025 : w >= 6 ? 0.05 : w >= 2.5 ? 0.1 : 0.25;
  };

  // ------------------------------------------------------------------ feature classes
  // g: 'area' | 'line' | 'point'; z: lowest zoom it is drawn at; order: draw order.
  const C = [
    // areas
    ['land-residential', 'area', 12], ['land-commercial', 'area', 12], ['land-industrial', 'area', 12], ['land-farm', 'area', 10],
    ['land-grass', 'area', 11], ['land-forest', 'area', 9], ['land-sand', 'area', 10], ['land-wetland', 'area', 10], ['land-glacier', 'area', 8],
    ['land-other', 'area', 12], ['military', 'area', 11], ['cemetery', 'area', 13], ['park', 'area', 11], ['pitch', 'area', 14], ['water', 'area', 6],
    ['aeroway-area', 'area', 11], ['amenity-area', 'area', 15], ['building', 'area', 14],
    // lines
    ['coastline', 'line', 6], ['waterway-river', 'line', 9], ['waterway-stream', 'line', 13], ['boundary', 'line', 6], ['barrier', 'line', 17],
    ['power-line', 'line', 14], ['aeroway-line', 'line', 12], ['path-foot', 'line', 15], ['path-cycle', 'line', 14], ['path-other', 'line', 15], ['road-track', 'line', 14],
    ['road-service', 'line', 15], ['road-minor', 'line', 13], ['road-tertiary', 'line', 12], ['road-secondary', 'line', 10], ['road-primary', 'line', 9],
    ['road-trunk', 'line', 7], ['road-motorway', 'line', 6], ['rail', 'line', 11], ['line-other', 'line', 16],
    // points
    ['place-city', 'point', 6], ['place-town', 'point', 9], ['place-village', 'point', 12], ['place-suburb', 'point', 12], ['place-other', 'point', 14],
    ['poi-food', 'point', 16], ['poi-shop', 'point', 16], ['poi-transport', 'point', 15], ['poi-health', 'point', 15], ['poi-tourism', 'point', 15],
    ['poi-education', 'point', 16], ['poi-other', 'point', 17], ['address', 'point', 18], ['point-other', 'point', 18],
    // country maps (Mapsforge): the sea and the land on top of it, drawn before everything
    // else (added last so the numbers of the classes above stay the same in saved areas)
    ['sea', 'area', 0], ['nosea', 'area', 0],
  ];
  BM.CLASSES = C.map(([id, g, z], i) => ({ id, g, z, i }));
  /** Drawing order: sea and land first, then the classes as listed. */
  BM.DRAW_ORDER = [BM.CLASSES.find((c) => c.id === 'sea'), BM.CLASSES.find((c) => c.id === 'nosea')].concat(BM.CLASSES.filter((c) => c.id !== 'sea' && c.id !== 'nosea'));
  const byId = Object.fromEntries(BM.CLASSES.map((c) => [c.id, c.i]));
  BM.classId = (name) => byId[name];

  const ROAD = {
    motorway: 'road-motorway', motorway_link: 'road-motorway', trunk: 'road-trunk', trunk_link: 'road-trunk',
    primary: 'road-primary', primary_link: 'road-primary', secondary: 'road-secondary', secondary_link: 'road-secondary',
    tertiary: 'road-tertiary', tertiary_link: 'road-tertiary', unclassified: 'road-minor', residential: 'road-minor',
    living_street: 'road-minor', road: 'road-minor', busway: 'road-minor', service: 'road-service', track: 'road-track',
    footway: 'path-foot', pedestrian: 'path-foot', steps: 'path-foot', corridor: 'path-foot', cycleway: 'path-cycle',
    path: 'path-other', bridleway: 'path-other', via_ferrata: 'path-other',
  };
  const LAND = {
    residential: 'land-residential', commercial: 'land-commercial', retail: 'land-commercial', industrial: 'land-industrial',
    railway: 'land-industrial', construction: 'land-industrial', brownfield: 'land-industrial', quarry: 'land-industrial', landfill: 'land-industrial',
    farmland: 'land-farm', farmyard: 'land-farm', orchard: 'land-farm', vineyard: 'land-farm', allotments: 'land-farm', greenhouse_horticulture: 'land-farm',
    grass: 'land-grass', meadow: 'land-grass', village_green: 'land-grass', recreation_ground: 'park', forest: 'land-forest',
    cemetery: 'cemetery', military: 'military', reservoir: 'water', basin: 'water', salt_pond: 'water',
  };
  const NATURAL = {
    wood: 'land-forest', scrub: 'land-grass', heath: 'land-grass', grassland: 'land-grass', fell: 'land-grass', wetland: 'land-wetland',
    sand: 'land-sand', beach: 'land-sand', bare_rock: 'land-sand', scree: 'land-sand', shingle: 'land-sand', glacier: 'land-glacier',
    water: 'water', bay: 'water', strait: 'water',
  };
  const FOOD = /^(restaurant|cafe|fast_food|bar|pub|biergarten|food_court|ice_cream)$/;
  const TRANSPORT = /^(bus_station|ferry_terminal|parking|fuel|charging_station|bicycle_parking|bicycle_rental|car_rental|taxi|parking_entrance)$/;
  const HEALTH = /^(hospital|clinic|doctors|dentist|pharmacy|veterinary)$/;
  const EDU = /^(school|kindergarten|college|university|library)$/;
  const AREA_LINE_HIGHWAY = /^(pedestrian|footway|service)$/;

  function isAreaWay(t) {
    if (t.area === 'yes') return true;
    if (t.area === 'no') return false;
    if (t.highway || t.barrier || t.waterway || t.railway || t.power === 'line' || t.natural === 'coastline' || t.natural === 'tree_row' || t.natural === 'cliff' || t.natural === 'ridge' || t.man_made === 'pipeline' || t.route) return false;
    return true;
  }

  /** Class for a feature. g: 'point' (node) | 'line' (open way) | 'area' (closed way / multipolygon). */
  BM.classify = function (t, g) {
    if (g === 'point') {
      if (t.place) return byId[t.place === 'city' ? 'place-city' : t.place === 'town' ? 'place-town' : t.place === 'village' ? 'place-village' : /^(suburb|quarter|neighbourhood|borough)$/.test(t.place) ? 'place-suburb' : 'place-other'];
      if (t.amenity) return byId[FOOD.test(t.amenity) ? 'poi-food' : TRANSPORT.test(t.amenity) ? 'poi-transport' : HEALTH.test(t.amenity) ? 'poi-health' : EDU.test(t.amenity) ? 'poi-education' : 'poi-other'];
      if (t.shop) return byId['poi-shop'];
      if (t.railway || t.public_transport || t.highway === 'bus_stop' || t.aeroway) return byId['poi-transport'];
      if (t.healthcare || t.emergency) return byId['poi-health'];
      if (t.tourism || t.historic || t.memorial) return byId['poi-tourism'];
      if (t.leisure || t.office || t.craft || t.natural || t.man_made || t.power || t.sport) return byId['poi-other'];
      if (t['addr:housenumber']) return byId.address;
      return byId['point-other'];
    }
    if (g === 'line' || (g === 'area' && !isAreaWay(t))) {
      if (t.highway) return byId[(AREA_LINE_HIGHWAY.test(t.highway) && t.area === 'yes') ? 'amenity-area' : ROAD[t.highway] || 'line-other'];
      if (t.railway && !/^(abandoned|razed|dismantled)$/.test(t.railway)) return byId.rail;
      if (t.waterway) return byId[/^(river|canal|tidal_channel)$/.test(t.waterway) ? 'waterway-river' : 'waterway-stream'];
      if (t.natural === 'coastline') return byId.coastline;
      if (t.boundary === 'administrative') return byId.boundary;
      if (t.power === 'line' || t.power === 'minor_line' || t.power === 'cable') return byId['power-line'];
      if (t.aeroway) return byId['aeroway-line'];
      if (t.barrier || t.natural === 'tree_row' || t.natural === 'cliff') return byId.barrier;
      if (t.route === 'ferry') return byId['waterway-stream'];
      return byId['line-other'];
    }
    // areas
    if (t.building || t['building:part']) return byId.building;
    if (t.natural && NATURAL[t.natural]) return byId[NATURAL[t.natural]];
    if (t.water || t.waterway === 'riverbank' || t.waterway === 'dock') return byId.water;
    if (t.landuse && LAND[t.landuse]) return byId[LAND[t.landuse]];
    if (t.leisure) return byId[/^(pitch|track|sports_centre|stadium|swimming_pool)$/.test(t.leisure) ? 'pitch' : 'park'];
    if (t.amenity === 'grave_yard') return byId.cemetery;
    if (t.aeroway) return byId['aeroway-area'];
    if (t.landuse) return byId['land-other'];
    if (t.amenity || t.tourism || t.shop || t.healthcare || t.highway) return byId['amenity-area'];
    if (t.boundary) return byId.boundary;
    return byId['land-other'];
  };

  // ------------------------------------------------------------------ map styles (light / dark)
  // fill / stroke colours, w = line width in px at zoom 16, casing = darker outline for roads
  const LIGHT = {
    bg: '#f2efe9', ocean: '#aad3df', land: '#f2efe9', country: '#c3bdb5', region: '#b0b0b0',
    'land-residential': { fill: '#e8e3dd' }, 'land-commercial': { fill: '#f2dad9' }, 'land-industrial': { fill: '#ebdbe8' },
    'land-farm': { fill: '#eef0d5' }, 'land-grass': { fill: '#cdebb0' }, 'land-forest': { fill: '#add19e' }, 'land-sand': { fill: '#f5e9c6' },
    'land-wetland': { fill: '#d6e9de' }, 'land-glacier': { fill: '#ddecec' }, 'land-other': { fill: '#ece9e2' }, military: { fill: '#f3d3cf' },
    cemetery: { fill: '#c8dcc0' }, park: { fill: '#c8facc' }, pitch: { fill: '#aae0cb' }, water: { fill: '#aad3df' },
    sea: { fill: '#aad3df' }, nosea: { fill: '#f2efe9' },
    'aeroway-area': { fill: '#e9d1ff' }, 'amenity-area': { fill: '#ece5dc', stroke: '#d4cbbf' }, building: { fill: '#d9d0c9', stroke: '#c4b6ab' },
    coastline: { stroke: '#7eb8c9', w: 1.5 }, 'waterway-river': { stroke: '#aad3df', w: 6 }, 'waterway-stream': { stroke: '#aad3df', w: 2 },
    boundary: { stroke: '#a06bb0', w: 1.5, dash: [8, 5] }, barrier: { stroke: '#a09a92', w: 1 }, 'power-line': { stroke: '#9d9d9d', w: 1 },
    'aeroway-line': { stroke: '#bbbbcc', w: 12 }, 'path-foot': { stroke: '#fa8072', w: 1.6, dash: [4, 3] }, 'path-cycle': { stroke: '#2b6fd6', w: 1.6, dash: [4, 3] },
    'path-other': { stroke: '#8e6b3a', w: 1.4, dash: [5, 3] }, 'road-track': { stroke: '#a87b2c', w: 1.8, dash: [7, 3] },
    'road-service': { stroke: '#ffffff', casing: '#cfcac3', w: 3.5 }, 'road-minor': { stroke: '#ffffff', casing: '#c9c2b8', w: 6 },
    'road-tertiary': { stroke: '#ffffff', casing: '#b8b1a6', w: 8 }, 'road-secondary': { stroke: '#f7fabf', casing: '#b8be7c', w: 9 },
    'road-primary': { stroke: '#fcd6a4', casing: '#c89d65', w: 10 }, 'road-trunk': { stroke: '#f9b29c', casing: '#c4816c', w: 11 },
    'road-motorway': { stroke: '#e892a2', casing: '#c06275', w: 12 }, rail: { stroke: '#707070', w: 2, dash: [10, 6], casing: '#ffffff' },
    'line-other': { stroke: '#b5aea5', w: 1 },
    text: '#2b2b2b', halo: 'rgba(255,255,255,0.85)', poi: '#7a4b9c',
    'poi-food': '#c77400', 'poi-shop': '#ac39ac', 'poi-transport': '#0f6fb7', 'poi-health': '#d40000', 'poi-tourism': '#734a08', 'poi-education': '#6b5b00', 'poi-other': '#6d6d6d', address: '#666', 'point-other': '#8a8a8a',
  };
  const DARK = {
    bg: '#22252a', ocean: '#1c3a4a', land: '#2b2b2b', country: '#55504a', region: '#6a6a6a',
    'land-residential': { fill: '#30302f' }, 'land-commercial': { fill: '#3a2f30' }, 'land-industrial': { fill: '#352f37' },
    'land-farm': { fill: '#30332a' }, 'land-grass': { fill: '#2c3a28' }, 'land-forest': { fill: '#26381f' }, 'land-sand': { fill: '#3d3929' },
    'land-wetland': { fill: '#283632' }, 'land-glacier': { fill: '#3a4444' }, 'land-other': { fill: '#2f2e2c' }, military: { fill: '#3e2b2a' },
    cemetery: { fill: '#2d3a2b' }, park: { fill: '#26402a' }, pitch: { fill: '#24453b' }, water: { fill: '#1c3a4a' },
    sea: { fill: '#1c3a4a' }, nosea: { fill: '#2b2b2b' },
    'aeroway-area': { fill: '#352c40' }, 'amenity-area': { fill: '#34312d', stroke: '#45403a' }, building: { fill: '#45403b', stroke: '#575049' },
    coastline: { stroke: '#2f6378', w: 1.5 }, 'waterway-river': { stroke: '#1f4a5e', w: 6 }, 'waterway-stream': { stroke: '#1f4a5e', w: 2 },
    boundary: { stroke: '#9a6aa8', w: 1.5, dash: [8, 5] }, barrier: { stroke: '#6b665f', w: 1 }, 'power-line': { stroke: '#6e6e6e', w: 1 },
    'aeroway-line': { stroke: '#4a4a5c', w: 12 }, 'path-foot': { stroke: '#e07468', w: 1.6, dash: [4, 3] }, 'path-cycle': { stroke: '#5a9bff', w: 1.6, dash: [4, 3] },
    'path-other': { stroke: '#b08b55', w: 1.4, dash: [5, 3] }, 'road-track': { stroke: '#a3824a', w: 1.8, dash: [7, 3] },
    'road-service': { stroke: '#5a5752', casing: '#2a2826', w: 3.5 }, 'road-minor': { stroke: '#6b6862', casing: '#2a2826', w: 6 },
    'road-tertiary': { stroke: '#7d7a73', casing: '#2a2826', w: 8 }, 'road-secondary': { stroke: '#8a8a55', casing: '#2a2826', w: 9 },
    'road-primary': { stroke: '#9a7a4c', casing: '#2a2826', w: 10 }, 'road-trunk': { stroke: '#a3634f', casing: '#2a2826', w: 11 },
    'road-motorway': { stroke: '#a84b5c', casing: '#2a2826', w: 12 }, rail: { stroke: '#9a9a9a', w: 2, dash: [10, 6], casing: '#2b2b2b' },
    'line-other': { stroke: '#57534e', w: 1 },
    text: '#ececec', halo: 'rgba(20,20,20,0.85)', poi: '#c89be6',
    'poi-food': '#ffa53d', 'poi-shop': '#e07ae0', 'poi-transport': '#58a8ef', 'poi-health': '#ff5d5d', 'poi-tourism': '#d1a46a', 'poi-education': '#d6c35a', 'poi-other': '#a5a5a5', address: '#b0b0b0', 'point-other': '#8a8a8a',
  };
  BM.STYLES = { light: LIGHT, dark: DARK };

  // ------------------------------------------------------------------ human words for tags
  BM.describe = function (t) {
    const pick = ['amenity', 'shop', 'tourism', 'historic', 'leisure', 'healthcare', 'emergency', 'office', 'craft', 'railway', 'public_transport', 'aeroway', 'highway', 'building', 'landuse', 'natural', 'waterway', 'water', 'place', 'man_made', 'power', 'barrier', 'boundary', 'sport'];
    for (const k of pick) {
      if (t[k] && t[k] !== 'yes') return (t[k].replace(/_/g, ' ')) + (k === 'highway' && /^(primary|secondary|tertiary|residential|service|motorway|trunk|unclassified)/.test(t[k]) ? ' road' : '');
      if (t[k] === 'yes') return k.replace(/_/g, ' ');
    }
    if (t['addr:housenumber']) return 'address';
    return 'map feature';
  };
  BM.nameOf = (t) => t.name || t['name:en'] || t.ref || t.brand || t.operator || (t['addr:housenumber'] ? `${t['addr:street'] || ''} ${t['addr:housenumber']}`.trim() : '');
})();
