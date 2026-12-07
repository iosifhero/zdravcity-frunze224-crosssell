const H = { 'User-Agent': 'Mozilla/5.0 Chrome/131', Accept: 'application/json' };
async function gql(query, variables) {
  const u = new URL('https://zdravcity.ru/bff/query');
  u.searchParams.set('query', query);
  if (variables) u.searchParams.set('variables', JSON.stringify(variables));
  const r = await fetch(u, { headers: H });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return { raw: t }; }
}
(async () => {
  const p = await gql('query P($s: ProductSearch!) { products(search: $s) { items { id name alias category { name } } } }', { s: { regionID: 'tomsk', filters: { simple: [{ id: 'query', val: 'амоксициллин' }] }, paginator: { offset: 0, limit: 1 } } });
  const item = p?.data?.products?.items?.[0];
  console.log('product:', item);
  if (!item) return;

  for (const f of ['recipe', 'prescription', 'isPrescription', 'isRx', 'rx', 'otc', 'requiresPrescription', 'releaseType', 'drugType', 'badges { type title description }', 'warning', 'certs']) {
    const j = await gql('{ product(slug: "' + item.alias + '", regionID: "tomsk") { id ' + f + ' } }');
    console.log((j.errors ? 'no  ' : 'YES ') + f + ' :: ' + JSON.stringify(j).slice(0, 300));
  }

  const b = await gql('{ product(slug: "' + item.alias + '", regionID: "tomsk") { badges { type title description } } }');
  console.log('badges:', JSON.stringify(b).slice(0, 800));
})();
