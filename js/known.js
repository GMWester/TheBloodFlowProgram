/*!
 * BloodCraft knowledge: conflicts many mods do not declare. What mods say themselves always counts first
 * (js/check.js); this list is only for what is known beyond that. Licensed GPL-2.0-only.
 *
 *   Known.conflicts = [{ mods: [ids], text, stop }]   two of them (or more) do not go together
 *   Known.byPackage = { package: id }                 files without a description of their own that are known by their classes
 *   Known.connector = { Fabric id: Forge id }         names Sinytra Connector translates (ids with _ for -)
 */
(function (root) {
  'use strict';
  root.Known = {
    connector: { cloth_config2: 'cloth_config', playeranimator: 'player_animator' },
    byPackage: { 'net/optifine': 'optifine', optifine: 'optifine' },
    conflicts: [
      { mods: ['optifine', 'sodium', 'embeddium', 'rubidium', 'magnesium', 'vulkanmod', 'canvas', 'vintagium', 'celeritas', 'nothirium', 'angelica'], stop: true, text: 'Each of them replaces how the game draws the world, so only one can be there' },
      { mods: ['optifine', 'iris', 'oculus'], stop: true, text: 'Each of them brings its own shaders' },
      { mods: ['lithium', 'canary', 'radium'], stop: true, text: 'Canary and Radium are Lithium for Forge: they change the same code' },
      { mods: ['starlight', 'scalablelux', 'phosphor'], stop: true, text: 'Each of them replaces how the game computes light' },
    ],
  };
})(typeof self !== 'undefined' ? self : globalThis);
