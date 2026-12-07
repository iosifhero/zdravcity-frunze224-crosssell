const H = { 'User-Agent': 'Mozilla/5.0 Chrome/131', Accept: 'application/json' };
async function gql(query, variables) {
  const u = new URL('https://zdravcity.ru/bff/query');
  u.searchParams.set('query', query);
  u.searchParams.set('variables', JSON.stringify(variables));
  const r = await fetch(u, { headers: H });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return { raw: t }; }
}
const P = 'query P($s: ProductSearch!) { products(search: $s) { total items { name category { name } } } }';
(async () => {
  for (const term of ['антисептик для горла', 'хлоргексидин', 'антисептик для рук', 'от изжоги', 'магний B6', 'омега-3', 'витамины для глаз', 'увлажняющие капли для глаз', 'глюкометр', 'тест-полоски', 'хондропротекторы', 'согревающая мазь', 'солнцезащитный крем']) {
    const j = await gql(P, { s: { regionID: 'tomsk', filters: { simple: [{ id: 'query', val: term }] }, paginator: { offset: 0, limit: 3 } } });
    const pr = j?.data?.products;
    console.log(term.padEnd(28), pr ? 'total=' + pr.total + ' :: ' + pr.items.map(x => x.name.slice(0, 30) + ' [' + x.category?.name + ']').join(' | ') : JSON.stringify(j).slice(0, 150));
  }
})();
