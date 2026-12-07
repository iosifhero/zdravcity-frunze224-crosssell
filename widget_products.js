const H = { 'User-Agent': 'Mozilla/5.0 Chrome/131', Accept: 'application/json' };
async function gql(query, variables) {
  const u = new URL('https://zdravcity.ru/bff/query');
  u.searchParams.set('query', query);
  if (variables) u.searchParams.set('variables', JSON.stringify(variables));
  const r = await fetch(u, { headers: H });
  const t = await r.text();
  try { return { status: r.status, json: JSON.parse(t) }; } catch { return { status: r.status, text: t }; }
}
const PID = '3DEBA364-4CFA-3224-0E05-30100007F2D7'; // Нафтизин спрей
const PID2 = '5789ACA6-6345-E494-8E05-3E30A030A1AF'; // Нафтизин капли
(async () => {
  const variants = [
    ['productIDs', `[{ alias: PersonalRecommendations, productIDs: ["${PID}", "${PID2}"] }]`],
    ['products', `[{ alias: PersonalRecommendations, products: ["${PID}", "${PID2}"] }]`],
    ['categoryIDs', `[{ alias: PersonalRecommendations, categoryIDs: ["1570114"] }]`],
    ['categoryPath', `[{ alias: PersonalRecommendations, categoryPath: "lekarstvennye-preparaty/orvi-i-orz/lechenie-nasmorka" }]`],
    ['query', `[{ alias: PersonalRecommendations, query: "Нафтизин" }]`],
  ];
  for (const [name, item] of variants) {
    const q = '{ widgets(input: { regionID: "tomsk", items: ' + item + ' }) { items { alias items { id name price } } } }';
    const j = await gql(q);
    const w = j.json?.data?.widgets?.items?.[0];
    console.log('=== ' + name + ' ->', w ? w.items.length + ' items: ' + w.items.slice(0, 5).map(x => x.name).join(' | ') : JSON.stringify(j.json || j.text).slice(0, 300));
  }
})();
