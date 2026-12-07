const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = 3000;
const REGION = 'tomsk';
const REGION_NAME = 'Томск';
const PHARMACY = { id: '8105788', name: 'Здравсити', address: 'Томск, проспект Фрунзе, 224' };
const BFF = 'https://zdravcity.ru/bff/query';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const cache = new Map();
function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
  const promise = fn().catch(err => { cache.delete(key); throw err; });
  cache.set(key, { at: Date.now(), promise });
  return promise;
}

async function gql(query, variables) {
  const url = new URL(BFF);
  url.searchParams.set('query', query);
  if (variables) url.searchParams.set('variables', JSON.stringify(variables));
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      const text = await res.text();
      if (res.status === 429) {
        lastErr = new Error('Слишком много запросов к API, попробуйте через минуту');
        await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
        continue;
      }
      let json;
      try { json = JSON.parse(text); } catch { throw new Error('API вернул не JSON'); }
      if (json.errors && json.errors.length) throw new Error(json.errors[0].message);
      return json.data;
    } catch (e) {
      lastErr = e;
      if (attempt < 2) await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function gqlPost(query, variables) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(BFF, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Accept: 'application/json' },
        body: JSON.stringify({ query, variables }),
      });
      const text = await res.text();
      if (res.status === 429) {
        lastErr = new Error('rate limit');
        await new Promise(r => setTimeout(r, 2000 * (attempt + 1)));
        continue;
      }
      let json;
      try { json = JSON.parse(text); } catch { throw new Error('API вернул не JSON'); }
      if (json.errors && json.errors.length) throw new Error(json.errors[0].message);
      return json.data;
    } catch (e) {
      lastErr = e;
      if (attempt < 3) await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

const Q_SUBSTANCES = `query Substances($regionID: ID!, $type: FiltersConfigType!, $categoryAlias: String, $query: String) {
  filtersConfig(regionID: $regionID, type: $type, categoryAlias: $categoryAlias, query: $query) {
    lists {
      id
      items { id title subtitle count }
    }
  }
}`;

const Q_PRODUCTS = `query Products($search: ProductSearch!) {
  products(search: $search) {
    total
    items {
      id name alias price priceOld priceTypeID image url rating
      producer
      badges { type title }
      mnns { title alias }
      category { id name alias }
    }
  }
}`;

const Q_ANALOGS = `query Analogs($slug: ID!, $regionID: ID!) {
  product(slug: $slug, regionID: $regionID) {
    name
    analogs(paginator: { page: 1, perPage: 10 }) {
      products {
        total
        items {
          id name alias price priceOld priceTypeID image url rating
          producer
          badges { type title }
          mnns { title alias }
          category { id name alias }
        }
      }
    }
  }
}`;

const Q_TAPS = `query Taps($regionID: ID!, $query: String!, $size: Int) {
  autocomplete(regionID: $regionID, query: $query, size: $size) {
    taps { tap relatedSearch }
  }
}`;

const Q_CART = `mutation CartMini($input: CartMiniInput!) {
  cart: cartMini(input: $input) { id }
}`;

const Q_PIN = `mutation Pin($input: CustomerLocationInput!) {
  cartCustomerLocation: setCustomerLocation(input: $input) {
    cartId
    location { type pharmacy { id name address } }
  }
}`;

const Q_AVAIL = `query Availability($regionID: ID!, $ids: [ID!]!, $cartId: ID!) {
  deliveryAvailability(regionID: $regionID, productIds: $ids, cartId: $cartId) {
    id
    prices { priceTypeID pickup booking }
  }
}`;

let pharmacyCart = null;

async function ensurePharmacyCart() {
  if (pharmacyCart && Date.now() - pharmacyCart.at < 6 * 60 * 60 * 1000) return pharmacyCart.id;
  const cart = await gqlPost(Q_CART, { input: { regionId: REGION } });
  const id = cart?.cart?.id;
  if (!id) throw new Error('Не удалось создать корзину');
  const pin = await gqlPost(Q_PIN, { input: { cartId: id, pharmacyID: PHARMACY.id, type: 'pickup' } });
  if (!pin?.cartCustomerLocation) throw new Error('Не удалось привязать аптеку');
  pharmacyCart = { id, at: Date.now() };
  console.log('Корзина для аптеки:', id, PHARMACY.address);
  return id;
}

const availCache = new Map();
const AVAIL_TTL = 5 * 60 * 1000;

async function getAvailability(ids) {
  if (!ids.length) return {};
  const now = Date.now();
  const map = {};
  const fresh = [];

  for (const id of ids) {
    const hit = availCache.get(id);
    if (hit && now - hit.at < AVAIL_TTL) {
      map[id] = { status: hit.status, pickup: hit.pickup, booking: hit.booking };
    } else {
      fresh.push(id);
    }
  }
  if (!fresh.length) return map;

  try {
    const cartId = await ensurePharmacyCart();
    const fetched = {};
    for (let i = 0; i < fresh.length; i += 100) {
      const data = await gql(Q_AVAIL, { regionID: REGION, ids: fresh.slice(i, i + 100), cartId });
      const list = data?.deliveryAvailability;
      if (!Array.isArray(list)) throw new Error('availability returned null');
      for (const a of list) {
        const pickup = a.prices?.find(p => p.pickup)?.pickup || '';
        const booking = a.prices?.find(p => p.booking)?.booking || '';
        fetched[a.id] = { status: pickup ? 'pickup' : booking ? 'booking' : 'none', pickup, booking };
      }
    }
    for (const id of fresh) {
      const rec = fetched[id] || { status: 'none', pickup: '', booking: '' };
      availCache.set(id, { ...rec, at: now });
      map[id] = { status: rec.status, pickup: rec.pickup, booking: rec.booking };
    }
    if (availCache.size > 6000) {
      for (const [k, v] of availCache) if (now - v.at > AVAIL_TTL) availCache.delete(k);
    }
    return map;
  } catch (e) {
    console.error('availability failed:', e.message);
    pharmacyCart = null;
    return null;
  }
}

async function attachAvailability(steps) {
  const items = steps.flatMap(s => s.items || []);
  if (!items.length) return null;
  const ids = [...new Set(items.map(p => p.id))];
  const map = await getAvailability(ids);
  if (!map) return null;
  for (const p of items) {
    p.availability = map[p.id] || { status: 'none', pickup: '', booking: '' };
  }
  for (const s of steps) {
    if (!s.items?.length) continue;
    const stats = { pickup: 0, booking: 0, none: 0 };
    for (const p of s.items) stats[p.availability.status] = (stats[p.availability.status] || 0) + 1;
    s.stats = stats;
    s.subtitle = `${s.subtitle} · в наличии: ${stats.pickup}`;
  }
  return map;
}

async function getSubstances(q) {
  const data = await gql(Q_SUBSTANCES, {
    regionID: REGION,
    type: 'other',
    categoryAlias: 'lekarstvennye-preparaty',
    query: q,
  });
  const list = (data?.filtersConfig?.lists || []).find(l => l.id === 'dejstvujuschee-veschestvo');
  return (list?.items || [])
    .filter(x => x && x.title)
    .slice(0, 12)
    .map(x => ({ id: x.id, title: x.title, count: x.count || 0 }));
}

function normalizeProduct(p) {
  return {
    id: p.id,
    name: p.name,
    alias: p.alias,
    price: p.price,
    priceOld: p.priceOld,
    priceTypeID: p.priceTypeID,
    image: p.image,
    url: p.url,
    rating: p.rating,
    producer: p.producer,
    prescription: (p.badges || []).some(b => b.type === 'prescription'),
    mnn: (p.mnns || []).map(m => m.title).filter(Boolean),
    mnnItems: (p.mnns || []).filter(m => m.title).map(m => ({ title: m.title, alias: m.alias || '' })),
    category: p.category?.name || '',
    categoryAlias: p.category?.alias || '',
  };
}

async function getProductsByMnn(id) {
  const data = await gql(Q_PRODUCTS, {
    search: {
      regionID: REGION,
      query: ' ',
      filters: { simple: [{ id: 'mnn', val: id }] },
      paginator: { offset: 0, limit: 12 },
    },
  });
  const items = (data?.products?.items || []).map(normalizeProduct);
  return { total: data?.products?.total || 0, items };
}

async function getAnalogs(slug) {
  const data = await gql(Q_ANALOGS, { slug, regionID: REGION });
  const products = data?.product?.analogs?.products;
  return {
    productName: data?.product?.name || '',
    total: products?.total || 0,
    items: (products?.items || []).map(normalizeProduct),
  };
}

function getScenario(category) {
  const c = (category || '').toLowerCase();
  const r = (title, query, reason, match) => ({ title, query, reason, match });

  if (/антибиотик|антибактериал/.test(c)) return {
    name: 'Антибиотики',
    roles: [
      r('Пробиотики', 'пробиотики', 'Защита микрофлоры при приёме антибиотиков', /пробиотик|микрофлор|кишеч/i),
      r('Витамины', 'витамины', 'Поддержка организма после курса', /витамин/i),
    ],
  };
  if (/давлен|гипертенз|сердеч|кардио/.test(c)) return {
    name: 'Давление / сердце',
    roles: [
      r('Тонометр', 'тонометр', 'Контроль давления дома', /тонометр/i),
      r('Магний B6', 'магний B6', 'Поддержка сердечно-сосудистой системы', /магний/i),
      r('Омега-3', 'омега-3', 'Поддержка сосудов и сердца', /омега/i),
    ],
  };
  if (/гастрит|язв|желудк|жкт/.test(c)) return {
    name: 'Гастрит / ЖКТ',
    roles: [
      r('Пробиотики', 'пробиотики', 'Поддержка микрофлоры ЖКТ', /пробиотик|микрофлор|кишеч/i),
      r('От изжоги', 'от изжоги', 'Дополнительное облегчение симптомов', /антацид|изжог|желуд/i),
    ],
  };
  if (/горл/.test(c)) return {
    name: 'Боль в горле',
    roles: [
      r('Антисептик для горла', 'антисептик для горла', 'Дополнительное обеззараживание слизистой', /антисепт|горл/i),
      r('Жаропонижающее', 'жаропонижающее', 'Если есть температура', /жаропониж|температур/i),
      r('Витамин C', 'витамин C', 'Поддержка иммунитета', /витамин/i),
    ],
  };
  if (/кашел/.test(c)) return {
    name: 'Кашель',
    roles: [
      r('Небулайзер', 'небулайзер', 'Для ингаляций и локального воздействия', /небулайзер|ингалятор/i),
      r('Антисептик для горла', 'антисептик для горла', 'Для комплексного лечения горла', /антисепт|горл/i),
      r('Витамин C', 'витамин C', 'Поддержка организма', /витамин/i),
    ],
  };
  if (/жаропониж|температур|простуд/.test(c)) return {
    name: 'Жар / простуда',
    roles: [
      r('Термометр', 'термометр', 'Контроль температуры', /термометр/i),
      r('Витамин C', 'витамин C', 'Поддержка иммунитета', /витамин/i),
      r('Антисептик для рук', 'антисептик для рук', 'Профилактика распространения инфекции', /антисепт|санитайзер/i),
    ],
  };
  if (/противовирус/.test(c)) return {
    name: 'Противовирусные',
    roles: [
      r('Витамин C', 'витамин C', 'Поддержка иммунитета', /витамин/i),
      r('Антисептик для рук', 'антисептик для рук', 'Профилактика распространения инфекции', /антисепт|санитайзер/i),
      r('Термометр', 'термометр', 'Контроль температуры', /термометр/i),
    ],
  };
  if (/насморк|ринит|заложенность носа|нос/.test(c)) return {
    name: 'Насморк / ОРВИ',
    roles: [
      r('Промывание носа', 'промывание носа', 'Промывание увлажняет слизистую и помогает каплям работать мягче', /промыв|орошен|нос/i),
      r('Противовирусные', 'противовирусные', 'Если насморк вызван ОРВИ', /противовирус|орви|иммун/i),
      r('Антисептик для горла', 'антисептик для горла', 'Если присоединилась боль в горле', /антисепт|горл/i),
      r('Жаропонижающее', 'жаропонижающее', 'Если есть температура', /жаропониж|температур/i),
      r('Витамин C', 'витамин C', 'Поддержка иммунитета', /витамин/i),
      r('Термометр', 'термометр', 'Контроль температуры дома', /термометр/i),
    ],
  };
  if (/глаз|офтальм/.test(c)) return {
    name: 'Глазные капли',
    roles: [
      r('Увлажняющие капли', 'увлажняющие капли для глаз', 'Увлажнение и комфорт для глаз', /увлажн|офтальм/i),
      r('Витамин C', 'витамин C', 'Поддержка организма', /витамин/i),
    ],
  };
  if (/диабет|глюкоз/.test(c)) return {
    name: 'Диабет',
    roles: [
      r('Глюкометр', 'глюкометр', 'Контроль сахара дома', /глюкометр/i),
      r('Витамины', 'витамины', 'Поддержка организма', /витамин/i),
    ],
  };
  if (/кож|дермат|лицо/.test(c)) return {
    name: 'Кожа',
    roles: [
      r('Солнцезащитный крем', 'солнцезащитный крем', 'Защита кожи от УФ', /солнцезащит/i),
      r('Уход за кожей', 'уход за кожей', 'Дополнительный уход', /уход|кож/i),
    ],
  };
  if (/сустав|кост|спин|мышц/.test(c)) return {
    name: 'Боль / суставы',
    roles: [
      r('Для суставов', 'для суставов', 'Поддержка суставов и связок', /сустав|кост/i),
      r('Витамин D', 'витамин D', 'Поддержка костей', /витамин/i),
    ],
  };
  if (/витамин/.test(c)) return {
    name: 'Витамины',
    roles: [
      r('Омега-3', 'омега-3', 'Поддержка сердца и сосудов', /омега/i),
      r('Магний B6', 'магний B6', 'Поддержка нервной системы', /магний/i),
    ],
  };
  return {
    name: 'Общий сценарий',
    roles: [
      r('Витамины', 'витамины', 'Поддержка организма', /витамин/i),
      r('Термометр', 'термометр', 'Контроль состояния', /термометр/i),
    ],
  };
}

async function getCrossSellProducts(term, excludeIds, mnnId, category, match) {
  const data = await gql(Q_PRODUCTS, {
    search: {
      regionID: REGION,
      filters: { simple: [{ id: 'query', val: term }] },
      paginator: { offset: 0, limit: 20 },
    },
  });
  const all = (data?.products?.items || []).map(normalizeProduct);
  const notSameMnn = all.filter(p => !(p.mnnItems || []).some(m => m.alias === mnnId) && !excludeIds.has(p.id));
  const matching = match ? notSameMnn.filter(p => match.test(p.category || '')) : notSameMnn;
  const preferred = matching.length >= 2 ? matching : notSameMnn;
  return preferred.slice(0, 6);
}

async function getTaps(query) {
  const data = await gql(Q_TAPS, { regionID: REGION, query, size: 8 });
  const taps = data?.autocomplete?.taps || [];
  const seen = new Set();
  return taps
    .map(t => t.relatedSearch || t.tap)
    .filter(x => x && !seen.has(x) && (seen.add(x), true))
    .slice(0, 6);
}

function dominantCategory(items) {
  const counts = new Map();
  for (const p of items) {
    if (!p.category) continue;
    counts.set(p.category, (counts.get(p.category) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}

async function buildChain(id, title) {
  const products = await getProductsByMnn(id);
  if (!products.items.length) {
    return { substance: { id, title }, steps: [], empty: true, pharmacy: PHARMACY };
  }

  const top = products.items[0];
  const [analogs, taps] = await Promise.all([
    getAnalogs(top.alias).catch(() => ({ productName: top.name, total: 0, items: [] })),
    getTaps(title).catch(() => []),
  ]);
  for (const p of analogs.items) p.why = 'Замена по тому же МНН — если нужного бренда нет';

  const category = dominantCategory(products.items);
  const exclude = new Set([...products.items, ...analogs.items].map(p => p.id));

  const scenario = getScenario(category);
  const crossSteps = [];
  for (const role of scenario.roles) {
    const items = await getCrossSellProducts(role.query, exclude, id, category, role.match).catch(() => []);
    if (!items.length) continue;
    for (const p of items) p.why = role.reason;
    for (const p of items.slice(0, 3)) exclude.add(p.id);
    crossSteps.push({
      key: 'cross-' + crossSteps.length,
      title: role.title,
      subtitle: role.reason,
      items: items.slice(0, 3),
      cross: true,
    });
  }

  const subCounts = new Map();
  for (const p of [...products.items, ...crossSteps.flatMap(s => s.items)]) {
    for (const m of p.mnnItems || []) {
      if (!m.title || !m.alias || m.alias === id) continue;
      if (!subCounts.has(m.alias)) subCounts.set(m.alias, { id: m.alias, title: m.title, count: 0 });
      subCounts.get(m.alias).count += 1;
    }
  }
  const otherSubstances = [...subCounts.values()].sort((a, b) => b.count - a.count).slice(0, 8);

  products.items[0].anchor = true;

  const steps = [
    {
      key: 'products',
      badge: '1',
      title: 'Препараты с этим веществом',
      subtitle: `Показано ${products.items.length} из ${products.total} предложений с МНН «${title}» · первый — основной`,
      items: products.items,
    },
    ...crossSteps,
    {
      key: 'analogs',
      badge: '2',
      title: 'Аналоги (замена)',
      subtitle: `Если нужного бренда нет · по МНН «${title}» · ${analogs.productName}`,
      items: analogs.items,
      source: top.alias,
    },
    {
      key: 'taps',
      badge: '4',
      title: 'Что ещё ищут',
      subtitle: 'Похожие запросы по веществу',
      chips: taps,
    },
    {
      key: 'substances',
      badge: '5',
      title: 'Другие вещества',
      subtitle: 'Нажмите, чтобы продолжить цепочку',
      substances: otherSubstances,
    },
  ].filter(s => (s.items && s.items.length) || (s.chips && s.chips.length) || (s.substances && s.substances.length));

  steps.forEach((s, i) => { s.badge = String(i + 1); });
  await attachAvailability(steps);

  const chainNodes = [
    products.items[0],
    ...crossSteps.map(s => s.items.find(p => p.availability?.status === 'pickup') || s.items[0]),
  ].filter(Boolean);
  const chainSummary = chainNodes.map(p => ({
    id: p.id, name: p.name, image: p.image, url: p.url, price: p.price, availability: p.availability,
  }));

  return {
    substance: { id, title },
    steps,
    empty: false,
    category,
    pharmacy: PHARMACY,
    scenario: { name: scenario.name, roles: crossSteps.length },
    chainSummary,
  };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function serveStatic(res, file) {
  const full = path.join(__dirname, 'public', file);
  const safe = path.normalize(full);
  if (!safe.startsWith(path.join(__dirname, 'public'))) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(safe, (err, buf) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(safe)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  try {
    if (url.pathname === '/api/substances') {
      const q = (url.searchParams.get('q') || '').trim();
      if (q.length < 2) return sendJson(res, 200, { items: [] });
      const items = await cached('sub:' + q.toLowerCase(), 10 * 60 * 1000, () => getSubstances(q));
      return sendJson(res, 200, { items });
    }

    if (url.pathname === '/api/chain') {
      const id = (url.searchParams.get('id') || '').trim();
      const title = (url.searchParams.get('title') || id).trim();
      if (!id) return sendJson(res, 400, { error: 'id is required' });
      const data = await cached('chain:' + id + ':' + title, 5 * 60 * 1000, () => buildChain(id, title));
      return sendJson(res, 200, data);
    }

    if (url.pathname === '/api/analogs') {
      const slug = (url.searchParams.get('slug') || '').trim();
      if (!slug) return sendJson(res, 400, { error: 'slug is required' });
      const data = await cached('analogs:' + slug, 5 * 60 * 1000, () => getAnalogs(slug));
      const items = data.items || [];
      const map = await getAvailability(items.map(p => p.id));
      for (const p of items) {
        p.why = 'Замена по тому же МНН — если нужного бренда нет';
        if (map) p.availability = map[p.id] || { status: 'none', pickup: '', booking: '' };
      }
      return sendJson(res, 200, { ...data, pharmacy: PHARMACY });
    }

    if (url.pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, region: REGION });
    }

    if (url.pathname === '/' || url.pathname === '/index.html') {
      return serveStatic(res, 'index.html');
    }

    return serveStatic(res, url.pathname.replace(/^\//, ''));
  } catch (e) {
    console.error(new Date().toISOString(), url.pathname, e.message);
    sendJson(res, 502, { error: e.message || 'API error' });
  }
});

server.listen(PORT, () => {
  console.log(`Сайт: http://localhost:${PORT} (регион: ${REGION_NAME})`);
  ensurePharmacyCart().catch(e => console.error('Не удалось подготовить корзину аптеки:', e.message));
});
