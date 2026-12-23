/*! BloodCraft start: the last setup and list first, then the lists of versions and loaders. Licensed GPL-2.0-only. */
(function (root) {
  'use strict';
  const A = root.App, U = root.UI, BF = root.BloodFlow, Source = root.Source, $ = (id) => document.getElementById(id);
  let go;
  A.started = new Promise((done) => { go = done; });

  const tabs = ['mods', 'perf', 'check'];
  tabs.forEach((t, i) => {
    $('tab-' + t).addEventListener('click', () => A.show(t));
    $('tab-' + t).addEventListener('keydown', (e) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      const next = tabs[(to + tabs.length) % tabs.length];
      A.show(next); $('tab-' + next).focus();
    });
  });

  (async function () {
    await A.init();
    for (const part of [root.UiSetup, root.UiMods, root.UiPerf, root.UiCheck]) part.init();
    A.setup = await A.list.restore();
    A.pack = (await A.store.get('pack')) || null;
    if (A.setup) A.emit('setup');
    A.show('mods');
    A.say('Loading the lists of versions and loaders…');
    await A.loadLists();
    if (A.setup) await A.changeSetup({}); else if (A.versions.length) await A.changeSetup({ game: A.releases()[0], loader: 'fabric' });
    A.say(A.trouble ? `${A.trouble}. Without a network your list still works.` : '');
    go();
    BF.files.onOpen((docs) => { A.openSources(docs.map((d) => Source.ofDoc(d))); });
  })().catch((e) => { console.error(e); A.say(`BloodCraft could not start: ${e.message}`); go(); });

  // Dropped files: inside the app they come through files.onOpen, in a browser from the page
  if (!BF.inApp) {
    const main = $('main');
    addEventListener('dragover', (e) => { e.preventDefault(); main.classList.add('drop'); });
    addEventListener('dragleave', (e) => { if (!e.relatedTarget) main.classList.remove('drop'); });
    addEventListener('drop', (e) => { e.preventDefault(); main.classList.remove('drop'); if (e.dataTransfer && e.dataTransfer.files.length) A.openSources(Array.from(e.dataTransfer.files).map((f) => Source.ofFile(f))); });
  }
  root.__bloodcraft = { App: A, UI: U }; // for the page check
})(typeof self !== 'undefined' ? self : globalThis);
