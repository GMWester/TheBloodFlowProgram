# BloodUnits

A unit and currency converter for [The BloodFlow Program](https://github.com/GMWester/TheBloodFlowProgram).

- **Every kind of unit.** 47 quantities, from length, area, volume, mass, time, temperature and
  speed to pressure, energy, power, torque, data and data rates, fuel economy, density, flow,
  electricity and magnetism, light, radioactivity and radiation dose, viscosity and more: about
  660 units, among them US customary and imperial units, cooking measures, nautical, astronomical
  and atomic units, Planck units, typography (points, picas, CSS pixels), and historical and
  regional units (Roman, Japanese shakkanhō, Chinese, Russian and Indian units, …).
- **Every prefix.** All 24 SI prefixes (quecto to quetta) work on every SI unit (`Mm`, `µg`, `ks`,
  `GWh`), and the binary prefixes on bits and bytes (`KiB`, `MiB`, `GiB`, …).
- **Compound units.** Type products and quotients: `kg·m/s²` (= N), `W/(m²·K)`, `J/kg`, `mi/gal`
  (works with L/100 km too: reciprocal units are converted the right way round).
- **Temperatures** in kelvin, Celsius, Fahrenheit, Rankine, Réaumur, Delisle, Newton and Rømer,
  with the formula shown (`°F = °C × 1.8 + 32`).
- **Convert anything** in the box at the top: `100 °F to °C`, `5 ft 11 in in cm`, `6'2" in cm`,
  `3/4 cup in mL`, `60 mph to km/h`, `2 MiB in kB`, `celsius to kelvin`, `20 EUR in USD`,
  `100 dollars in yen`. Numbers may use a decimal point or comma, fractions (`1 1/2`) and
  exponents (`2.5e3`); names, plurals and symbols all work. Without “to …” it shows the value
  in the main units of its kind.
- **Currencies with current rates.** 330+ currencies, cryptocurrencies and precious metals.
  Whenever the device is online, BloodUnits fetches the rates from several free sources at once
  and merges them: live market rates from Coinbase first, then the European Central Bank's
  reference rates (via Frankfurter), then ExchangeRate-API and fawazahmed0/exchange-api for every
  other currency, crypto and metals. The rates refresh by themselves while BloodUnits is open
  (every 15 minutes by default), when the connection comes back and when you return to it; the
  status line says how old the rate is and where it came from. The last rates are kept for
  offline use, and a snapshot ships with the module for the first start without internet.
- Two-way converter (type in either field), a searchable unit picker, and a table of the value in
  every unit of its kind (tap a row to convert to it).

**Settings** (BloodFlow's Settings page): significant digits, thousands grouping, and how often
exchange rates are updated.

Unit values follow NIST SP 811, the BIPM SI Brochure and CODATA 2018. Licence: GPL-2.0-only
(`LICENSE`); rate sources and data in `THIRD_PARTY.md`.
