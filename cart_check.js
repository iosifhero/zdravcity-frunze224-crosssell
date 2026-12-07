const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
async function post(body) {
  const r = await fetch('https://zdravcity.ru/bff/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const t = await r.text();
  console.log(r.status, t.slice(0, 200));
}
(async () => {
  await post({ query: 'mutation M($input: CartMiniInput!) { cart: cartMini(input: $input) { id } }', variables: { input: { regionId: 'tomsk' } } });
})();
