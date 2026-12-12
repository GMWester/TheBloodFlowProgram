# BleedingMaps

Offline OpenStreetMap maps for [The BloodFlow Program](https://github.com/GMWester/TheBloodFlowProgram).

- **Countries and regions, like other offline map apps.** Maps → Download maps lists every
  country and region of the world (continents → countries → states and provinces), with their
  sizes. Big ones also come in parts (Sweden: 5 parts of 86–231 MB instead of 792 MB for the
  whole country), planned so cities are not cut in two. The map for the place you are looking
  at is offered right on the map. Downloads continue where they stopped after a lost
  connection (BloodFlow 1.2.2+) and can be stopped.
  - The maps are OpenStreetMap data prepared by the Mapsforge project (download.mapsforge.org,
    with a mirror as fallback), about once a month; BleedingMaps tells you when a newer map is
    available and downloads it while the old one stays usable.
  - They have every zoom level: from the whole country down to buildings, house numbers,
    shops and paths.
- **Detailed areas.** For a small area you choose (or "around me"), download every detail
  OpenStreetMap has, live from the Overpass API: roads, paths, public transport, water, land
  use, parks, buildings, addresses, amenities, shops, tourism, health, offices, boundaries,
  power lines, airports, barriers, or **everything**; with all tags (opening hours, phone
  numbers …) and updates of only the parts that changed.
- **Works offline.** The map, search and directions all run on your device once a map is
  downloaded.
- **Search** (the bar at the top, and the start and destination of directions) finds, as you type:
  - streets, places, shops, restaurants, stops and everything else with a name anywhere in your
    downloaded maps, nearest first (the names are gathered once, in the background, after a
    download; until then the places near the middle of the map and the towns are found)
  - addresses: a street and a house number, e.g. "Kungsgatan 12" or "12 Main Street"
  - your saved places, coordinates ("59.3293, 18.0686"), cities of the whole world, your maps,
    and every country and region of the map list (to see it, or to download its map)
  - and online with OpenStreetMap when you tap **Search online** (or press Enter)
  - every result is a **numbered pin on the map** with the same number as in the list. **Show on
    the map** fits them all on the screen; tap a pin to open that place, and step through the
    others with ‹ ›, so you can see which "Main Street" or "Casino" is the one you want. In
    Directions, tapping a pin makes it the start or destination. The pins stay until you clear
    the search or start a route.
  The arrow button of each result gives directions there at once.
- **Your location** and **which way you face.** GPS on phones and tablets, system location on computers. You can also long-press the map and choose "I'm here". The arrow at your location follows the phone's compass (tilt and landscape taken into account) and the GPS course while you drive or cycle (BloodFlow 1.2.3 lets modules read the compass; iPhone and iPad ask once).
- **Compass.** The rose on the map always points north and shows the way you face (e.g. 270° W). Tap it: the map turns the way you face and keeps turning with you; tap again: north up. Turn the map with two fingers (or Shift + mouse wheel); labels stay upright.
- **Icons for places.** Restaurants, cafés, fast food, bars, supermarkets, bakeries, clothes and other shops, pharmacies, hospitals, banks, cash machines, bus and train stops, parking, fuel and charging, hotels, schools, museums, sights, post, police, toilets, churches, mosques and more each have their own icon, coloured by group.
- **Smooth.** The map is drawn ahead into a picture that moves with your fingers; the detail is drawn again between frames when the map rests, so panning, zooming and turning stay smooth even on phones.
- **Saved places.** Star any place, or your own location, and get directions to it.
- **Directions** for walking, cycling, driving and wheelchair, from your location or any place
  you search for (on your maps, saved, or chosen on the map) to any other; the route is found as
  soon as both ends are known:
  - They are calculated on the device from the downloaded roads and paths (on country maps:
    every road near the start and the destination, and the main roads along the way between
    them, so longer trips by car work too).
  - They respect one-way streets, access rules, steps and speed limits.
  - They come with turn-by-turn steps and follow-along navigation that re-routes when you leave the route.
- **Everything about a place.** Tap anything on the map to see all of its OpenStreetMap data (every tag), opening hours, website and phone.
- **Map updates.** BleedingMaps asks OpenStreetMap whether anything changed in your areas (weekly, monthly or when you ask) and downloads again only the parts that changed.
- **Widget:** "Around you", a live map of where you are:
  - on BloodFlow's widget board and as a desktop widget
  - as a picture on the Android home screen, refreshed while BleedingMaps or its widget runs
- **Settings** (in BloodFlow's Settings page):
  - units, default way to travel, GPS precision, map labels
  - how often to check for updates, online search
  - map data server (including your own Overpass server), widget zoom

## Data and fair use

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the ODbL.
- Country and region maps are the free Mapsforge maps from download.mapsforge.org (or its
  mirror at ftp-stud.hs-esslingen.de), read by BleedingMaps' own reader of the published
  Mapsforge file format. A part of a map is downloaded as byte ranges of the same file.
- Detailed areas are downloaded from the public Overpass API in small parts, one at a time, with pauses. It waits and retries when the server is busy, following the Overpass usage policy.
- The online search (optional) uses OpenStreetMap Nominatim, only when you ask for it (the button or Enter), never as you type, following its usage policy.
- The world base map is from Natural Earth (public domain).

Licensed under the GNU GPL v2.0 (see `LICENSE`). Technical details for maintainers are in the Module catalog of `AI_GUIDE.md` on the `main` branch.
