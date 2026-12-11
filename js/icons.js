// BleedingMaps — icons for places on the map: what kind of place it is, from its tags.
// Each icon is a white symbol (24 × 24 units: f = filled, e = filled even-odd, s = drawn
// as a 2-unit line) on a disc in the colour of its group. GPL-2.0-only.
(function () {
  'use strict';
  const BM = (window.BM = window.BM || {});

  const GROUP = {
    food: '#e8590c', shop: '#7048e8', health: '#e03131', money: '#2b8a3e', transport: '#1c7ed6', car: '#1971c2',
    lodging: '#364fc7', education: '#a0522d', culture: '#0c8599', public: '#495057', leisure: '#2f9e44', worship: '#5f3dc4',
  };
  // symbol, group
  const G = {
    restaurant: [{ s: 'M8 4v16M6 4v4a2 2 0 0 0 4 0V4M16 20V4c-2.5 1.5-3 6-3 8h3' }, 'food'],
    fastfood: [{ f: 'M5 10.5a7 5.5 0 0 1 14 0zM4.5 12h15v2.2h-15zM5 15.8h14a2.4 2.4 0 0 1-2.4 3.2H7.4A2.4 2.4 0 0 1 5 15.8z' }, 'food'],
    cafe: [{ f: 'M5 8h10v5a5 5 0 0 1-10 0z', s: 'M15 9.5h1.5a2.5 2.5 0 0 1 0 5H15M8 3v2.5M11.5 3v2.5' }, 'food'],
    bar: [{ f: 'M4.5 5h15l-6.3 7.5V18h3.3v2h-9v-2h3.3v-5.5z' }, 'food'],
    pub: [{ f: 'M6 8h9v11a1.5 1.5 0 0 1-1.5 1.5h-6A1.5 1.5 0 0 1 6 19zM6 4.5h9V7H6z', s: 'M15 10.5h2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-2' }, 'food'],
    icecream: [{ f: 'M8 11.5l4 9.5 4-9.5zM12 3.5a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4z' }, 'food'],
    supermarket: [{ s: 'M3 5h3l2.2 10h10l2-7.5H6.8', f: 'M9.2 17.6a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zM16.8 17.6a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z' }, 'shop'],
    convenience: [{ f: 'M4 10h16l-2 9.5H6z', s: 'M8.5 10l3-5.5M15.5 10l-3-5.5' }, 'shop'],
    bakery: [{ f: 'M3.5 13.5a8.5 6.5 0 0 1 17 0V17a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17z' }, 'shop'],
    clothes: [{ f: 'M8.5 4L3 7.2l2.2 4.3 2.3-1.1V20h9V10.4l2.3 1.1L21 7.2 15.5 4c-.8 2-6.2 2-7 0z' }, 'shop'],
    electronics: [{ s: 'M4 5h16v10.5H4zM9 20h6M12 15.5V20' }, 'shop'],
    hairdresser: [{ s: 'M8.5 9.5L19 18M8.5 14.5L19 6', f: 'M6 5a2.8 2.8 0 1 0 0 5.6A2.8 2.8 0 0 0 6 5zM6 13.4A2.8 2.8 0 1 0 6 19a2.8 2.8 0 0 0 0-5.6z' }, 'shop'],
    books: [{ f: 'M3.5 5.5C6 4.5 9 4.5 11 6v13c-2-1.5-5-1.5-7.5-.5zM20.5 5.5C18 4.5 15 4.5 13 6v13c2-1.5 5-1.5 7.5-.5z' }, 'shop'],
    florist: [{ f: 'M12 4.5a2.6 2.6 0 0 1 2.6 2.6 2.6 2.6 0 1 1 0 5.2A2.6 2.6 0 1 1 12 14.9a2.6 2.6 0 1 1-2.6-2.6 2.6 2.6 0 1 1 0-5.2A2.6 2.6 0 0 1 12 4.5z', s: 'M12 14v6.5' }, 'shop'],
    jewelry: [{ f: 'M6.5 4.5h11l3.5 5-9 10.5L3 9.5z' }, 'shop'],
    optician: [{ s: 'M3 13a3.2 3.2 0 1 0 6.4 0A3.2 3.2 0 0 0 3 13zM14.6 13a3.2 3.2 0 1 0 6.4 0 3.2 3.2 0 0 0-6.4 0zM9.4 12.5c1.6-1 3.6-1 5.2 0' }, 'shop'],
    gift: [{ f: 'M4 9h16v4H4zM5 13.8h14V20H5z', s: 'M12 9v11M12 9c-2-4-6.5-2.5-4.2 0M12 9c2-4 6.5-2.5 4.2 0' }, 'shop'],
    alcohol: [{ f: 'M10 3h4v4.2l2 3.3V20a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-9.5l2-3.3z' }, 'shop'],
    hardware: [{ f: 'M15.5 3.5a4.5 4.5 0 0 0-4.3 5.8L3.5 17l3.5 3.5 7.7-7.7a4.5 4.5 0 0 0 5.8-4.3l-2.6 2.6-3-.8-.8-3z' }, 'shop'],
    bicycleshop: [{ s: 'M6 17.5a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM18 17.5a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM6 14.3l4-6.3h5.5L18 14.3M10 8l2.5 6.3H6M14 5.5h2.5' }, 'shop'],
    shop: [{ f: 'M5 8.5h14l-1 11.5H6z', s: 'M9 8.5V7a3 3 0 0 1 6 0v1.5' }, 'shop'],
    pharmacy: [{ f: 'M9.2 3.5h5.6v5.7h5.7v5.6h-5.7v5.7H9.2v-5.7H3.5V9.2h5.7z' }, 'health'],
    hospital: [{ f: 'M6 4h3.2v6.4h5.6V4H18v16h-3.2v-6.4H9.2V20H6z' }, 'health'],
    clinic: [{ f: 'M12 20.5l-7.2-7.2a4.6 4.6 0 0 1 7.2-5.7 4.6 4.6 0 0 1 7.2 5.7z' }, 'health'],
    dentist: [{ f: 'M7 4.2c2-1 3.2 0 5 0s3-1 5 0c2.2 1.2 2.2 5.2 0 8.3l-1 7.5h-2.2l-1-5h-1.6l-1 5H8l-1-7.5c-2.2-3.1-2.2-7.1 0-8.3z' }, 'health'],
    vet: [{ f: 'M12 12.5c3 0 5.5 3.2 5.5 5.2s-2.2 2.3-5.5 1.3c-3.3 1-5.5.7-5.5-1.3s2.5-5.2 5.5-5.2zM5.2 8.5a1.9 2.4 0 1 0 0 4.8 1.9 2.4 0 0 0 0-4.8zM18.8 8.5a1.9 2.4 0 1 0 0 4.8 1.9 2.4 0 0 0 0-4.8zM9.2 4.5a2 2.5 0 1 0 0 5 2 2.5 0 0 0 0-5zM14.8 4.5a2 2.5 0 1 0 0 5 2 2.5 0 0 0 0-5z' }, 'health'],
    bank: [{ f: 'M12 3l9 5H3zM5 9.8h2.4v7H5zM10.8 9.8h2.4v7h-2.4zM16.6 9.8H19v7h-2.4zM3 18h18v2.5H3z' }, 'money'],
    atm: [{ s: 'M3.5 6.5h17v11h-17zM3.5 10h17M6.5 14h4' }, 'money'],
    bus: [{ e: 'M6 3h12a2 2 0 0 1 2 2v11.3a2 2 0 0 1-1 1.7V20.5h-3V18H8v2.5H5V18a2 2 0 0 1-1-1.7V5a2 2 0 0 1 2-2zM6.5 6v5h11V6zM7 13.5a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4zM17 13.5a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z' }, 'transport'],
    train: [{ e: 'M7.5 3h9A3.5 3.5 0 0 1 20 6.5V15a3 3 0 0 1-2.4 2.9l2.1 3.1h-2.6l-2-3h-6.2l-2 3H4.3l2.1-3.1A3 3 0 0 1 4 15V6.5A3.5 3.5 0 0 1 7.5 3zM6.5 6.5v4.5h11V6.5zM7.6 13.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6zM16.4 13.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z' }, 'transport'],
    tram: [{ e: 'M7 7h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3l1.5 2h-2.4l-1.5-2H9.4l-1.5 2H5.5L7 19a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3zM6.5 10v3.5h11V10z', s: 'M8 3.5h8M12 3.5V7' }, 'transport'],
    subway: [{ f: 'M4 19.5v-15h3.2l4.8 7 4.8-7H20v15h-3.2v-9.3L12 17l-4.8-6.8v9.3z' }, 'transport'],
    parking: [{ e: 'M6 3h7.2a6 6 0 0 1 0 12H10v6H6zM10 7v4h3.2a2 2 0 0 0 0-4z' }, 'car'],
    fuel: [{ e: 'M4.5 3.5H14v17H4.5zM6.8 5.8v5h4.9v-5z', s: 'M14 8.5h2.2l2.3 2.3v7.7a1.6 1.6 0 0 0 3.2 0V9.5L19.5 7' }, 'car'],
    charging: [{ f: 'M13.5 2.5L5 14h6l-1.5 7.5L18 10h-6z' }, 'car'],
    car: [{ e: 'M5.2 11l2-5h9.6l2 5H20v7h-2.5v-2h-11v2H4v-7zM7.6 9l-.8 2h10.4l-.8-2zM7 12.5a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4zM17 12.5a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z' }, 'car'],
    bicycle: [{ s: 'M6 17.5a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM18 17.5a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM6 14.3l4-6.3h5.5L18 14.3M10 8l2.5 6.3H6M14 5.5h2.5' }, 'transport'],
    ferry: [{ f: 'M3 14.5l2 5.5h14l2-5.5zM6 13.5V8h12v5.5zM9.5 7V4.5h5V7z' }, 'transport'],
    plane: [{ f: 'M21 15.2v-2.1l-7.8-4.9V3.8a1.6 1.6 0 0 0-3.2 0v4.4L2.2 13.1v2.1l7.8-2.5v5.1l-2 1.5v1.6l4-1 4 1v-1.6l-2-1.5v-5.1z' }, 'transport'],
    hotel: [{ f: 'M3 6.5h2.2V13H19a2 2 0 0 1 2 2v4.5h-2.2v-2.2H5.2v2.2H3zM6.5 9h4.5v3.2H6.5z' }, 'lodging'],
    camp: [{ e: 'M12 3.5l9.5 16.5h-19zM12 12l-3.3 8h6.6z' }, 'lodging'],
    school: [{ f: 'M12 4l10 5-10 5L2 9z', s: 'M6 11.2v4.6c3.2 2.2 8.8 2.2 12 0v-4.6M20.5 9.5v5' }, 'education'],
    library: [{ f: 'M3.5 5.5C6 4.5 9 4.5 11 6v13c-2-1.5-5-1.5-7.5-.5zM20.5 5.5C18 4.5 15 4.5 13 6v13c2-1.5 5-1.5 7.5-.5z' }, 'education'],
    museum: [{ e: 'M4 5h16v14H4zM6 7v10h12V7z', f: 'M7.5 16l3.5-4.5 2.5 3 2-2 2 3.5z' }, 'culture'],
    attraction: [{ f: 'M12 3l2.6 5.7 6.2.7-4.6 4.2 1.3 6.1L12 16.6l-5.5 3.1 1.3-6.1-4.6-4.2 6.2-.7z' }, 'culture'],
    viewpoint: [{ e: 'M12 6c5.5 0 9.5 6 9.5 6s-4 6-9.5 6-9.5-6-9.5-6 4-6 9.5-6zM12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z' }, 'culture'],
    info: [{ f: 'M10.6 10h2.8v9h-2.8zM12 4.5a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6z' }, 'culture'],
    cinema: [{ e: 'M4 5h16v14H4zM6 7v2h2V7zM6 11v2h2v-2zM6 15v2h2v-2zM16 7v2h2V7zM16 11v2h2v-2zM16 15v2h2v-2z' }, 'culture'],
    theatre: [{ e: 'M4 4h11v7a5.5 5.5 0 0 1-11 0zM7 8a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM12 8a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM7 13c1.5 1.5 3.5 1.5 5 0z', s: 'M15.5 9.5H20v6a4.5 4.5 0 0 1-6.5 4' }, 'culture'],
    monument: [{ f: 'M10 19.5l.8-13.5L12 3l1.2 3 .8 13.5zM6.5 19.5h11V21h-11z' }, 'culture'],
    castle: [{ f: 'M4 20.5V8h3v2h2V8h2v2h2V8h2v2h2V8h3v12.5h-6v-4a2 2 0 0 0-4 0v4z' }, 'culture'],
    post: [{ s: 'M3.5 6.5h17v11h-17zM3.5 7l8.5 6.5 8.5-6.5' }, 'public'],
    police: [{ f: 'M12 3l8 3v5.2c0 5-3.5 8.6-8 10.3-4.5-1.7-8-5.3-8-10.3V6z' }, 'public'],
    fire: [{ f: 'M12 2.5c1.2 4.2 6.5 6 6.5 11.5a6.5 6.5 0 0 1-13 0c0-3.2 2-4.6 3.2-6.5 0 2.2 1 3.3 2.2 3.3 0-3.2-1-5.6 1.1-8.3z' }, 'public'],
    townhall: [{ f: 'M4 20.5V10l8-6 8 6v10.5h-5.2v-6.3H9.2v6.3z' }, 'public'],
    toilets: [{ f: 'M7 3.5a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4zM5.3 8h3.4l1.1 6.5H8.7V21H5.3v-6.5H4.2zM17 3.5a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4zM15.3 8h3.4l2.2 7.5h-2.1V21h-3.6v-5.5h-2.1z' }, 'public'],
    water: [{ f: 'M12 3c3.2 5 6.3 8 6.3 11.2a6.3 6.3 0 0 1-12.6 0C5.7 11 8.8 8 12 3z' }, 'public'],
    christian: [{ f: 'M10.8 2.5h2.4v5h5v2.4h-5V21.5h-2.4V9.9h-5V7.5h5z' }, 'worship'],
    muslim: [{ f: 'M14 3.5a8.5 8.5 0 1 0 6.3 14.2A7 7 0 1 1 14 3.5zM18.5 7.5l.8 1.7 1.9.2-1.4 1.3.4 1.8-1.7-1-1.7 1 .4-1.8-1.4-1.3 1.9-.2z' }, 'worship'],
    jewish: [{ s: 'M12 3.2l7.6 13.2H4.4zM12 20.8L4.4 7.6h15.2z' }, 'worship'],
    buddhist: [{ s: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM12 4v5.5M12 14.5V20M4 12h5.5M14.5 12H20M6.3 6.3l3.9 3.9M13.8 13.8l3.9 3.9M17.7 6.3l-3.9 3.9M10.2 13.8l-3.9 3.9' }, 'worship'],
    worship: [{ f: 'M12 2.5l2 3.5v2.5l5 3.5v9H5V12l5-3.5V6z' }, 'worship'],
    park: [{ f: 'M12 3l6 9h-3l4 6h-6v3.5h-2V18H5l4-6H6z' }, 'leisure'],
    playground: [{ s: 'M4 20.5V5h16v15.5M9 5v8.5M15 5v8.5M7.5 13.5h9' }, 'leisure'],
    sports: [{ s: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM4 9.5c3 1.5 6 4.5 7 10.5M20 9.5c-3 1.5-6 4.5-7 10.5M7 5c2.5 2 7.5 2 10 0' }, 'leisure'],
    fitness: [{ f: 'M2 10h2v4H2zM5 7.5h2.5v9H5zM8 11h8v2H8zM16.5 7.5H19v9h-2.5zM20 10h2v4h-2z' }, 'leisure'],
    swim: [{ s: 'M3 15c2-2 4-2 6 0s4 2 6 0 4-2 6 0M3 19.5c2-2 4-2 6 0s4 2 6 0 4-2 6 0', f: 'M16.5 5a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4zM6 11.8L11 7l2.5 3.5-2 2z' }, 'leisure'],
  };

  const AMENITY = {
    restaurant: 'restaurant', food_court: 'restaurant', fast_food: 'fastfood', cafe: 'cafe', bar: 'bar', nightclub: 'bar', pub: 'pub', biergarten: 'pub', ice_cream: 'icecream',
    pharmacy: 'pharmacy', hospital: 'hospital', clinic: 'clinic', doctors: 'clinic', dentist: 'dentist', veterinary: 'vet',
    bank: 'bank', atm: 'atm', bureau_de_change: 'atm', payment_terminal: 'atm',
    bus_station: 'bus', parking: 'parking', parking_entrance: 'parking', motorcycle_parking: 'parking', bicycle_parking: 'bicycle', bicycle_rental: 'bicycle',
    fuel: 'fuel', charging_station: 'charging', car_rental: 'car', car_sharing: 'car', car_wash: 'car', taxi: 'car', ferry_terminal: 'ferry',
    school: 'school', university: 'school', college: 'school', kindergarten: 'school', childcare: 'school', language_school: 'school', driving_school: 'school', library: 'library',
    post_office: 'post', post_box: 'post', parcel_locker: 'post', police: 'police', fire_station: 'fire', townhall: 'townhall', courthouse: 'townhall', community_centre: 'townhall', social_facility: 'townhall',
    toilets: 'toilets', drinking_water: 'water', water_point: 'water', place_of_worship: 'worship', cinema: 'cinema', theatre: 'theatre', arts_centre: 'theatre', marketplace: 'shop',
  };
  const SHOP = {
    supermarket: 'supermarket', wholesale: 'supermarket', convenience: 'convenience', kiosk: 'convenience', greengrocer: 'convenience', deli: 'convenience', butcher: 'convenience',
    bakery: 'bakery', pastry: 'bakery', confectionery: 'bakery', clothes: 'clothes', fashion: 'clothes', boutique: 'clothes', shoes: 'clothes', bag: 'clothes',
    electronics: 'electronics', computer: 'electronics', mobile_phone: 'electronics', hifi: 'electronics', appliance: 'electronics',
    hairdresser: 'hairdresser', beauty: 'hairdresser', cosmetics: 'hairdresser', books: 'books', stationery: 'books', newsagent: 'books',
    florist: 'florist', garden_centre: 'florist', jewelry: 'jewelry', watches: 'jewelry', optician: 'optician', gift: 'gift', toys: 'gift',
    alcohol: 'alcohol', wine: 'alcohol', beverages: 'alcohol', hardware: 'hardware', doityourself: 'hardware', trade: 'hardware',
    car: 'car', car_repair: 'car', car_parts: 'car', tyres: 'car', bicycle: 'bicycleshop', chemist: 'pharmacy',
  };
  const TOURISM = { hotel: 'hotel', hostel: 'hotel', guest_house: 'hotel', motel: 'hotel', apartment: 'hotel', chalet: 'hotel', camp_site: 'camp', caravan_site: 'camp',
    museum: 'museum', gallery: 'museum', artwork: 'museum', attraction: 'attraction', zoo: 'attraction', theme_park: 'attraction', aquarium: 'attraction', viewpoint: 'viewpoint', information: 'info', picnic_site: 'park' };
  const LEISURE = { park: 'park', garden: 'park', nature_reserve: 'park', playground: 'playground', sports_centre: 'sports', stadium: 'sports', pitch: 'sports', track: 'sports',
    fitness_centre: 'fitness', fitness_station: 'fitness', swimming_pool: 'swim', water_park: 'swim', marina: 'ferry' };
  const RELIGION = { christian: 'christian', muslim: 'muslim', jewish: 'jewish', buddhist: 'buddhist' };

  /** The icon for a place's tags: { key, glyph, color } (null: just a dot). */
  BM.poiIcon = function (t) {
    if (!t) return null;
    let k = null;
    if (t.amenity) k = t.amenity === 'place_of_worship' ? RELIGION[t.religion] || 'worship' : AMENITY[t.amenity];
    if (!k && t.shop) k = SHOP[t.shop] || 'shop';
    if (!k && t.tourism) k = TOURISM[t.tourism];
    if (!k && t.healthcare) k = t.healthcare === 'pharmacy' ? 'pharmacy' : t.healthcare === 'hospital' ? 'hospital' : t.healthcare === 'dentist' ? 'dentist' : 'clinic';
    if (!k && t.railway) k = t.railway === 'tram_stop' ? 'tram' : t.railway === 'subway_entrance' ? 'subway' : /^(station|halt)$/.test(t.railway) ? (t.station === 'subway' ? 'subway' : 'train') : null;
    if (!k && t.highway === 'bus_stop') k = 'bus';
    if (!k && t.public_transport) k = t.bus === 'yes' || t.highway === 'bus_stop' ? 'bus' : t.train === 'yes' || t.railway ? 'train' : t.tram === 'yes' ? 'tram' : 'bus';
    if (!k && t.aeroway) k = /^(aerodrome|terminal|helipad)$/.test(t.aeroway) ? 'plane' : null;
    if (!k && t.historic) k = t.historic === 'castle' || t.historic === 'fort' ? 'castle' : 'monument';
    if (!k && t.memorial) k = 'monument';
    if (!k && t.leisure) k = LEISURE[t.leisure];
    if (!k && t.emergency) k = t.emergency === 'defibrillator' ? 'clinic' : t.emergency === 'fire_hydrant' ? 'fire' : null;
    if (!k || !G[k]) return null;
    return { key: k, glyph: G[k][0], color: GROUP[G[k][1]] };
  };
  const cache = new Map();
  /** Path2D objects of a glyph (made once). */
  function paths(g) {
    let p = cache.get(g);
    if (!p) {
      p = {};
      for (const k of ['f', 'e', 's']) if (g[k]) p[k] = new Path2D(g[k]);
      cache.set(g, p);
    }
    return p;
  }
  /** Draw a place icon centred at (x, y) with radius r (CSS px); `halo` around it. */
  BM.drawPoiIcon = function (ctx, icon, x, y, r, halo) {
    ctx.beginPath();
    ctx.arc(x, y, r + 1.4, 0, Math.PI * 2);
    ctx.fillStyle = halo;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = icon.color;
    ctx.fill();
    if (r < 6) return; // too small for a symbol: the coloured dot says the group
    const p = paths(icon.glyph), s = (r * 1.25) / 24;
    ctx.save();
    ctx.translate(x - 12 * s, y - 12 * s);
    ctx.scale(s, s);
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (p.f) ctx.fill(p.f);
    if (p.e) ctx.fill(p.e, 'evenodd');
    if (p.s) ctx.stroke(p.s);
    ctx.restore();
  };
  BM.POI_KINDS = Object.keys(G);
})();
