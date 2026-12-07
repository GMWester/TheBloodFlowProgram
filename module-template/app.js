// BloodTemplate — module logic. GPL-2.0-only.
(async function () {
  await BloodFlow.ready();
  const opens = (await BloodFlow.storage.get('opens', 0)) + 1;
  await BloodFlow.storage.set('opens', opens);
  document.getElementById('count').textContent = opens;
  // Data for the Android home-screen version of the "hello" widget (no-op elsewhere).
  BloodFlow.widgets.update('hello', { title: 'BloodTemplate', value: String(opens), subtitle: 'times opened' });
  document.getElementById('hello').addEventListener('click', async () => {
    BloodFlow.toast(`${await BloodFlow.settings.get('greeting')} from BloodTemplate`);
  });
})();
