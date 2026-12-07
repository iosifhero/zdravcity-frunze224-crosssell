const H = { 'User-Agent': 'Mozilla/5.0 Chrome/131', Accept: 'application/json' };
async function gql(query, variables) {
  const u = new URL('https://zdravcity.ru/bff/query');
  u.searchParams.set('query', query);
  if (variables) u.searchParams.set('variables', JSON.stringify(variables));
  const r = await fetch(u, { headers: H });
  const t = await r.text();
  try { return { status: r.status, json: JSON.parse(t) }; } catch { return { status: r.status, text: t }; }
}
(async () => {
  const aliases = ['Recommendations', 'Personal', 'Cart', 'Product', 'Home', 'Bestseller', 'Popular', 'Cross', 'Upsell', 'Bought', 'Similar', 'Related'];
  for (const a of aliases) {
    const q = '{ widgets(input: { regionID: "tomsk", items: [{ alias: "' + a + '" }] }) { items { alias } } }';
    const j = await gql(q);
    console.log('=== "' + a + '" -> ' + JSON.stringify(j.json || j.text).slice(0, 400));
  }

  // WidgetInput fields
  for (const field of ['productID', 'productId', 'query', 'limit', 'categoryAlias', 'alias', 'items']) {
    const q = '{ widgets(input: { regionID: "tomsk", items: [{ alias: PersonalRecommendations, ' + field + ': "x" }] }) { items { alias } } }';
    const j = await gql(q);
    console.log('field ' + field + ' -> ' + JSON.stringify(j.json || j.text).slice(0, 250));
  }
})();
