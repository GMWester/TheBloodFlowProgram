/*!
 * BloodCraft knowledge: conflicts many mods do not declare. What mods say themselves always counts first
 * (js/check.js); this list is only for what is known beyond that. Licensed GPL-2.0-only.
 *
 *   Known.conflicts = [{ mods: [ids], text, stop }]   two of them (or more) do not go together
 *   Known.byPackage = { package: id }                 files without a description of their own that are known by their classes
 *   Known.roles = [{ role, what, mods: [{ slug, project (Modrinth's id), id (the mod's), until }] }]
 *                     one mod for each job, the best first; until: the last version it is of use in
 *   Known.slugs = { id: address on Modrinth }        mods that others require and whose address is not like their id
 *   Known.connector = { Fabric id: Forge id }         names Sinytra Connector translates (ids with _ for -)
 */
(function (root) {
  'use strict';
  root.Known = {
    slugs: { fabric: 'fabric-api', 'cloth-config2': 'cloth-config', cloth_config: 'cloth-config', architectury: 'architectury-api', yet_another_config_lib_v3: 'yacl', 'yet-another-config-lib': 'yacl', bookshelf: 'bookshelf-lib', geckolib3: 'geckolib', supermartijn642configlib: 'supermartijn642s-config-lib', supermartijn642corelib: 'supermartijn642s-core-lib', 'balm-fabric': 'balm', owo: 'owo-lib', roughlyenoughitems: 'rei', athena: 'athena-ctm', structure_gel: 'structure-gel-api', octolib: 'shatterbyte-lib', voicechat: 'simple-voice-chat', fusion: 'fusion-connected-textures', prism: 'prism-lib', tacz: 'timeless-and-classics-zero', tconstruct: 'tinkers-construct', advanced_runtime_resource_pack: 'arrp', phantom: 'phantom-loader', ritchiesprojectilelib: 'rpl', azimuth: 'azimuth-api', forgeconfigapiport: 'forge-config-api-port', biomesoplenty: 'biomes-o-plenty', farmersdelight: 'farmers-delight', sodiumdynamiclights: 'sodium-dynamic-lights', isleofberk: 'isle-of-berk' },
    connector: { cloth_config2: 'cloth_config', playeranimator: 'player_animator' },
    byPackage: { 'net/optifine': 'optifine', optifine: 'optifine' },
    conflicts: [
      { mods: ['optifine', 'sodium', 'embeddium', 'rubidium', 'magnesium', 'vulkanmod', 'canvas', 'vintagium', 'celeritas', 'nothirium', 'angelica'], stop: true, text: 'Each of them replaces how the game draws the world, so only one can be there' },
      { mods: ['optifine', 'iris', 'oculus'], stop: true, text: 'Each of them brings its own shaders' },
      { mods: ['lithium', 'canary', 'radium'], stop: true, text: 'Canary and Radium are Lithium for Forge: they change the same code' },
      { mods: ['starlight', 'scalablelux', 'phosphor'], stop: true, text: 'Each of them replaces how the game computes light' },
      { mods: ['zfastnoise', 'noisium'], stop: true, text: 'Fast Noise is meant to take the place of Noisium' },
      // what the authors write on their pages
      { mods: ['optifine', 'immediatelyfast'], stop: false, text: 'ImmediatelyFast is not made to run with OptiFine' },
      { mods: ['optifine', 'vintagefix'], stop: false, text: 'VintageFix is not made to run with OptiFine' },
      { mods: ['optifine', 'asyncparticles'], stop: false, text: 'AsyncParticles is not made to run with OptiFine' },
      { mods: ['nothirium', 'littletiles'], stop: false, text: 'Nothirium is not made to run with LittleTiles' },
      { mods: ['nothirium', 'albedo'], stop: false, text: 'Nothirium is not made to run with Albedo' },
    ],
    // Modrinth's most used performance mods on 2026-12-23. Not here: those that change how the game plays, that are
    // for servers with many players, or that only add settings; the page shows them below the set.
    roles: [
      { role: 'draw', what: 'Draws the world faster', mods: [{ slug: 'sodium', project: 'AANobbMI', id: 'sodium' }, { slug: 'embeddium', project: 'sk9rgfiA', id: 'embeddium' }, { slug: 'rubidium', project: '4ZqxOvjD', id: 'rubidium' }, { slug: 'nothirium', project: 'IhV0znaZ', id: 'nothirium' }, { slug: 'angelica', project: 'XN5jnYB4', id: 'angelica' }, { slug: 'argentum', project: 'QRMV06RW', id: 'argentum' }] },
      { role: 'logic', what: 'Makes the game\'s own work faster: mobs, hoppers, collisions', mods: [{ slug: 'lithium', project: 'gvQqBUqZ', id: 'lithium' }, { slug: 'radium', project: '2gvRmQXx', id: 'radium' }, { slug: 'canary', project: 'qa2H4BS9', id: 'canary' }] },
      { role: 'memory', what: 'Needs less memory', mods: [{ slug: 'ferrite-core', project: 'uXXizFIs', id: 'ferritecore' }, { slug: 'vintagefix', project: 'e6vNsbAm', id: 'vintagefix' }, { slug: 'foamfix', project: 'jupr7Bf5', id: 'foamfix' }] },
      { role: 'start', what: 'Starts faster', mods: [{ slug: 'modernfix', project: 'nmDcB62a', id: 'modernfix' }, { slug: 'modernfix-mvus', project: 'TjSm1wrD', id: 'modernfix' }, { slug: 'lazydfu', project: 'hvFnDODi', id: 'lazydfu', until: '1.19.3' }] },
      { role: 'light', what: 'Computes light faster', mods: [{ slug: 'scalablelux', project: 'Ps1zyz6x', id: 'scalablelux' }, { slug: 'starlight', project: 'H8CaAYZC', id: 'starlight' }, { slug: 'starlight-forge', project: 'iRfIGC1s', id: 'starlight' }, { slug: 'phosphor', project: 'hEOCdOgW', id: 'phosphor' }, { slug: 'phosphorlegacyforge', project: 'oCBQFmrZ', id: 'phosphor-lighting' }, { slug: 'phosphor-legacy', project: 'fLCmgUPa', id: 'phosphor-legacy' }] },
      { role: 'old', what: 'Mends many slow spots of 1.7.10', mods: [{ slug: 'archaicfix', project: 'xTJanN3v', id: 'archaicfix' }, { slug: 'hodgepodge', project: '6QQe8Ldy', id: 'hodgepodge' }] },
      { role: 'hidden', what: 'Does not draw mobs and chests that nobody can see', mods: [{ slug: 'entityculling', project: 'NNAgCjsB', id: 'entityculling' }] },
      { role: 'sides', what: 'Does not draw the hidden sides of blocks and leaves', mods: [{ slug: 'moreculling', project: '51shyZVL', id: 'moreculling' }, { slug: 'cull-leaves', project: 'GNxdLCoP', id: 'cullleaves' }] },
      { role: 'screen', what: 'Draws mobs, texts and menus faster', mods: [{ slug: 'immediatelyfast', project: '5ZwdcRci', id: 'immediatelyfast' }] },
      { role: 'chests', what: 'Draws chests, beds and signs like ordinary blocks', mods: [{ slug: 'better-block-entities', project: 'ONZm0H7Y', id: 'betterblockentities' }, { slug: 'ebe', project: 'OVuFYfre', id: 'enhancedblockentities' }] },
      { role: 'particles', what: 'Draws particles faster', mods: [{ slug: 'particle-core', project: 'RSeLon5O', id: 'particle_core' }] },
      { role: 'small', what: 'Makes many small things besides drawing faster', mods: [{ slug: 'badoptimizations', project: 'g96Z4WVZ', id: 'badoptimizations' }] },
      { role: 'land', what: 'Makes new land faster', mods: [{ slug: 'zfastnoise', project: 'OnlVIpq5', id: 'zfastnoise' }, { slug: 'noisiumforked', project: 'hasdd01q', id: 'noisium' }, { slug: 'noisium', project: 'KuNKN7d2', id: 'noisium' }] },
      { role: 'structures', what: 'Places villages and other structures faster', mods: [{ slug: 'structure-layout-optimizer', project: 'ayPU0OHc', id: 'structure_layout_optimizer' }] },
      { role: 'enter', what: 'Enters a world faster', mods: [{ slug: 'ksyxis', project: '2ecVyZ49', id: 'ksyxis' }] },
      { role: 'minds', what: 'Lets mobs think with less effort', mods: [{ slug: 'ai-improvements', project: 'DSVgwcji', id: 'aiimprovements' }] },
      { role: 'orbs', what: 'Joins experience orbs that lie together', mods: [{ slug: 'clumps', project: 'Wnxd13zP', id: 'clumps' }] },
      { role: 'network', what: 'Sends data to servers and players faster', mods: [{ slug: 'krypton', project: 'fQEb0iXm', id: 'krypton' }, { slug: 'krypton-fnp', project: 'JkxWVYwU', id: 'kreno' }] },
      { role: 'leaks', what: 'Gives back memory the game forgets about', mods: [{ slug: 'memoryleakfix', project: 'NRjRiSSD', id: 'memoryleakfix' }] },
      { role: 'idle', what: 'Rests while the game is in the background', mods: [{ slug: 'dynamic-fps', project: 'LQ3K71Q1', id: 'dynamic_fps' }, { slug: 'fps-reducer', project: 'iZ10HXDj', id: 'fpsreducer' }] },
    ],
  };
})(typeof self !== 'undefined' ? self : globalThis);
