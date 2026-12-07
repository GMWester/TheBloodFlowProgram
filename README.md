# BleedingMaps

Offline OpenStreetMap maps for [The BloodFlow Program](https://github.com/GMWester/TheBloodFlowProgram).

- **Download only what you need.** Choose an area on the map (or "around me"), then choose which OpenStreetMap data to download:
  - roads, paths, public transport, water, land use, parks, buildings, addresses and place names
  - amenities, shops, tourism, health, offices, boundaries, power lines, airports and barriers
  - or **everything** OpenStreetMap has there.
- **Works offline.** The map, search and directions all run on your device once an area is downloaded.
- **Your location.** GPS on phones and tablets, system location on computers. You can also long-press the map and choose "I'm here".
- **Saved places.** Star any place, or your own location, and get directions to it.
- **Directions** for walking, cycling, driving and wheelchair:
  - They are calculated on the device from the downloaded roads and paths.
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
- Data is downloaded from the public Overpass API in small parts, one at a time, with pauses. It waits and retries when the server is busy, following the Overpass usage policy.
- The online search (optional) uses OpenStreetMap Nominatim, only when you press Enter.
- The world base map is from Natural Earth (public domain).

Licensed under the GNU GPL v2.0 (see `LICENSE`). Technical details for maintainers are in the Module catalog of `AI_GUIDE.md` on the `main` branch.
