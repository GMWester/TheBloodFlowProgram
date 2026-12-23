/*!
 * BloodCraft JVM flags: how much memory a setup gets and which flags its Java starts with, each with
 * the reason. Only flags that this Java knows and that change something. Checked against real Java 8,
 * 17, 21 and 25 by tests/flags-real.mjs. Licensed GPL-2.0-only.
 *
 *   Flags.make({ java, side: 'client' | 'server', memory (MB), cores, mods (how many), game (Versions.normal) }) ->
 *       { heap (MB), flags: [{ flag, why }], line, notes: [text] }
 */
(function (root) {
  'use strict';
  const GB = 1024, STEP = 512;
  const say = (mb) => (mb % GB ? (mb / GB).toFixed(1).replace(/\.0$/, '') : mb / GB) + ' GB';
  const size = (mb) => (mb % GB ? mb + 'M' : mb / GB + 'G');
  const step = (mb) => Math.floor(mb / STEP) * STEP;

  function make(o) {
    const java = o.java || 8, server = o.side === 'server', cores = o.cores || 4, mods = o.mods || 0, memory = o.memory > 0 ? o.memory : 8 * GB;
    const [major, minor, patch] = String(o.game || '').split(/[.-]/).map((x) => parseInt(x, 10) || 0), is = (a, b) => major === a && minor >= b;
    const flags = [], notes = [], add = (flag, why) => flags.push({ flag, why });

    // ---------------------------------------------------------------- memory
    const old = major === 1 && minor < 13; // the game itself needs less
    const wish = Math.round((Math.min(old ? 8 * GB : 10 * GB, (old ? 2 : 4) * GB + 20 * mods) + (server ? 2 * GB : 0)) / STEP) * STEP;
    const most = step(server ? memory * 3 / 4 : memory / 2);
    const strong = java >= 21 && cores >= 8;
    let heap = Math.max(GB, Math.min(wish, most));
    if (strong && most >= 8 * GB) heap = Math.max(heap, 6 * GB);
    const zgc = strong && heap >= 6 * GB;
    if (most < wish) notes.push(`This setup would be glad of ${say(wish)}, but ${say(heap)} is what this computer should give it: ${server ? 'the system needs' : 'the system and the driver of the graphics card need'} the rest.`);
    else if (most >= 2 * heap) notes.push('More memory than this does not make the game faster.');

    add('-Xms' + size(server ? heap : Math.max(GB, step(heap / 2))), server ? 'Takes all of its memory at the start' : 'Starts with this much, so that it seldom has to ask for more while you play');
    add('-Xmx' + size(heap), `The most memory it may use. ${server ? 'Three quarters' : 'Half'} of the computer's is the limit`);

    // ---------------------------------------------------------------- cleaning up
    if (zgc) {
      add('-XX:+UseZGC', 'Cleans up memory next to the game, with stops too short to notice. That takes cores and memory, and there is enough of both');
      if (java === 21 || java === 22) add('-XX:+ZGenerational', 'Lets it look at short-lived things first, which the game makes most of');
    } else {
      add('-XX:+UseG1GC', 'Cleans up memory in many small steps instead of one long stop');
      if (java < 17) add('-XX:+ParallelRefProcEnabled', 'Lets all cores help with the last part of cleaning up');
      add('-XX:MaxGCPauseMillis=' + (server ? 200 : 50), server ? 'Lets it do more at a time, which costs a server less in all' : 'Aims for stops of at most 50 ms, one tick of the game');
      add('-XX:+UnlockExperimentalVMOptions', 'Java takes the next two only with this');
      add('-XX:G1NewSizePercent=' + (server ? 30 : 20), 'The game makes very many short-lived things: with more room for them it cleans up less often');
      add('-XX:G1MaxNewSizePercent=40', 'Leaves enough room for what stays, such as the chunks around you');
      add('-XX:G1HeapRegionSize=8M', 'Large pieces, such as the data of chunks, then need no special treatment');
      add('-XX:G1ReservePercent=20', 'Keeps a reserve, so that loading a lot at once does not force a long stop');
      add('-XX:InitiatingHeapOccupancyPercent=15', 'Starts tidying lasting memory early, next to the game, instead of late and all at once');
      add('-XX:G1MixedGCCountTarget=4', 'Finishes that in fewer rounds');
      add('-XX:SurvivorRatio=32', 'Hardly any room in between: what outlives a clean-up mostly stays');
      add('-XX:MaxTenuringThreshold=1', 'What outlives one clean-up counts as lasting and is not copied again and again');
    }
    if (server) add('-XX:+DisableExplicitGC', 'No mod can order a clean-up that stops the server');
    else if (!zgc) add('-XX:+ExplicitGCInvokesConcurrent', 'When a mod orders a clean-up, it happens next to the game instead of stopping it');

    // ---------------------------------------------------------------- the rest
    if (java >= 25) add('-XX:+UseCompactObjectHeaders', 'Makes every object a little smaller; the game has millions of them');
    add('-XX:+PerfDisableSharedMem', 'Java writes no statistics about itself to the disk, which can make the game hang for a moment');
    if (server) {
      add('-XX:+AlwaysPreTouch', 'Really takes the memory at the start, so that nobody waits for it later');
      if (major === 1 && (minor === 17 || (minor === 18 && !patch))) add('-Dlog4j2.formatMsgNoLookups=true', 'Closes the dangerous Log4Shell hole of this version');
      else if (is(1, 7) && minor < 17) notes.push('Servers of 1.7 to 1.16.5 had a dangerous hole (Log4Shell). The newest builds of Fabric and, from 1.12.2 on, of Forge close it. For anything else follow Mojang\'s advice on minecraft.net before you let others in.');
    }
    return { heap, flags, line: flags.map((x) => x.flag).join(' '), notes };
  }

  root.Flags = { make };
})(typeof self !== 'undefined' ? self : globalThis);
