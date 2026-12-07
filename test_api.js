const base = 'http://localhost:3000';
async function j(path) {
  const r = await fetch(base + path);
  const t = await r.text();
  let d;
  try { d = JSON.parse(t); } catch { d = t.slice(0, 200); }
  return { status: r.status, d };
}
(async () => {
  console.log('health', await j('/api/health'));
  const subs = await j('/api/substances?q=' + encodeURIComponent('нафазолин'));
  console.log('substances', subs.status, JSON.stringify(subs.d).slice(0, 400));
  const chain = await j('/api/chain?id=nafazolin&title=' + encodeURIComponent('Нафазолин'));
  console.log('chain', chain.status);
  if (chain.d.steps) {
    console.log('substance', chain.d.substance, 'category', chain.d.category);
    for (const s of chain.d.steps) console.log(' step', s.key, 'items', s.items?.length, 'chips', s.chips?.length, '|', s.title, '|', s.subtitle);
    console.log(' first product', chain.d.steps[0]?.items?.[0]);
    console.log(' analogs', chain.d.steps.find(s => s.key === 'analogs')?.items?.slice(0, 3));
  } else console.log(JSON.stringify(chain.d).slice(0, 500));

  const html = await fetch(base + '/');
  console.log('html', html.status, (await html.text()).slice(0, 80));
})();
