const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = 3000;
const PHARMACY = { name: 'Здравсити', address: 'Томск, проспект Фрунзе, 224' };
const SNAPSHOT = '07.12.2026';

const BFF = 'https://zdravcity.ru/bff/query';
const REGION = 'tomsk';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const dataPath = path.join(__dirname, 'data', 'cross_sell_by_product.json');
const DATA = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const byId = new Map(DATA.map(p => [p.id, p]));
const totalRecommendations = DATA.reduce((n, p) => n + p.recommendations.length, 0);
const scenarios = [...new Set(DATA.map(p => p.scenario))];
const scenarioCounts = new Map();
for (const p of DATA) {
  scenarioCounts.set(p.scenario, (scenarioCounts.get(p.scenario) || 0) + 1);
}

/* ---------- поиск по болезни / симптому ---------- */

const situationsPath = path.join(__dirname, 'data', 'situations.json');
const SITUATIONS = JSON.parse(fs.readFileSync(situationsPath, 'utf8'));
const conditionIndex = new Map();
for (const c of SITUATIONS) {
  conditionIndex.set(c.title, {
    title: c.title,
    scenario: c.scenario,
    description: c.description || '',
    aliases: [c.title, ...c.aliases],
    chain: Array.isArray(c.chain) ? c.chain : null,
  });
}

function normRu(s) {
  return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

function searchConditions(q, limit = 8) {
  const term = normRu(q);
  if (term.length < 2) return [];
  const scored = [];
  for (const c of conditionIndex.values()) {
    const title = normRu(c.title);
    let score = 3;
    if (title === term) score = 0;
    else if (title.startsWith(term)) score = 1;
    else if (title.includes(term)) score = 2;

    for (const aliasRaw of c.aliases) {
      const alias = normRu(aliasRaw);
      if (alias === term) { score = Math.min(score, 0); break; }
      if (alias.startsWith(term)) score = Math.min(score, 1);
      else if (alias.includes(term)) score = Math.min(score, 2);
    }

    if (score <= 2) {
      scored.push({
        score,
        title: c.title,
        scenario: c.scenario,
        count: scenarioCounts.get(c.scenario) || 0,
      });
    }
  }
  scored.sort((a, b) => a.score - b.score || b.count - a.count || a.title.localeCompare(b.title, 'ru'));
  return scored.slice(0, limit);
}

/* ---------- поиск по товару (готовый набор) ---------- */

function searchProducts(q, limit = 12) {
  const term = String(q || '').trim().toLowerCase();
  if (term.length < 2) return [];
  const scored = [];
  for (const p of DATA) {
    const name = p.name.toLowerCase();
    const cat = p.category.toLowerCase();
    let score = -1;
    if (name.startsWith(term)) score = 0;
    else if (name.includes(term)) score = 1;
    else if (cat.includes(term)) score = 2;
    if (score >= 0) scored.push({ score, p });
  }
  scored.sort((a, b) => a.score - b.score || a.p.name.localeCompare(b.p.name, 'ru'));
  return scored.slice(0, limit).map(x => ({
    id: x.p.id,
    name: x.p.name,
    category: x.p.category,
    price: x.p.price,
    scenario: x.p.scenario,
    mnn: x.p.mnn || [],
    mnnAliases: x.p.mnnAliases || [],
    recCount: x.p.recommendations.length,
    score: x.score,
  }));
}

const SCENARIO_RULES = [
  ['Насморк / ОРВИ', /насморк|ринит|уход за носовой полостью/i],
  ['Боль в горле', /горл|антисептические и дезинфицирующие|воспаление и инфекции полости рта/i],
  ['Кашель', /отхаркива|кашел|сухом кашле|дыхательных путей|астмы|бронх/i],
  ['Антибиотики', /антибиотик|противомикробн/i],
  ['Давление / сердце', /давлен|гипертенз|сердеч|сердц|сосуд|кардио|гиполипидем|антиагрегант|антикоагул|аритми|стенокард|диуретик|другие болезни сердца|ангиопротектор/i],
  ['Гастрит / ЖКТ', /гастрит|язв|желудк|кишеч|пищевар|антацид|изжог|слабитель|диаре|метеоризм|фермент|гепатопротектор|печен|желч|противодиарейн|тошнот|рвот|регидрат|энтеросорб|глист/i],
  ['Кишечник', /пробиотик|пребиотик|для кишечника/i],
  ['Расходники', /шприц|ланцет|спринцов/i],
  ['Жар / простуда', /жаропониж|простуд|противопростуд/i],
  ['Противовирусные', /противовирус|интерферон|иммуностимул|иммуномодул/i],
  ['Диабет', /гипогликем|диабет/i],
  ['Глазные капли', /глаз|офтальм/i],
  ['Раны / перевязка', /заживлен|ран|повязк|бинт|пластыр|салфетк|бактерицид|антисептик|йод|ожог|марл/i],
  ['Кожа / уход', /кож|акне|псориаз|экзем|атопич|эмолент|солнцезащит|лицо|волос|ногт|крем|маск|мазь|наружн|бальзам для губ|лосьон|сыворотк|шампун|гель для душа|омолаживающ|уход|шрам|рубец|увлажняющ/i],
  ['Боль / суставы', /сустав|кост|хрящ|спин|мыш|нпвс|обезболив|противовоспал|болеутоля|тейп|грелк/i],
  ['Анемия', /анеми|железо/i],
  ['Сон / нервная система', /сон|сна|успоко|седатив|снотворн|транквил|антидепресс|нейролепт|ноотроп|памят|нервн|эпилепт|мозгов/i],
  ['Аллергия', /аллерг/i],
  ['Витамины', /витамин|магний|кальций|омега|цинк|коллаген|аминокислот|моно- и поливитамины|комплексы|макро- и микроэлементы|антиоксидант|метаболическ|для энергии|для спорта/i],
  ['Геморрой', /геморро/i],
  ['Мочевыводящие пути', /мочев|почек|мочеполов/i],
  ['Щитовидная железа', /щитовид/i],
  ['Женское здоровье', /женск|менопауза|климакс|молочница|беременн|контрацептив|планировании беременности|молочных желез|репродуктивн/i],
  ['Мужское здоровье', /потенц|предстательн|мужск|спермограмм/i],
  ['Гигиена полости рта', /зубн|ополаскива|полости рта|лечение зубов/i],
  ['Термометр', /термометр/i],
  ['Тонометр', /тонометр/i],
  ['Глюкометр', /глюкометр/i],
  ['Ингалятор', /небулайзер|ингалятор/i],
  ['Питание / добавки', /гематоген|батончик|хлебц|чай|фиточай|диетич|рыбий жир|питание/i],
  ['Детские товары', /подгузник|пустышк|прорезывател|детск|для детей|детей/i],
  ['Защита', /маск|перчатк|санитайзер|антисептик/i],
  ['Гигиена', /мыло|дезодорант|прокладк|тампон|интимн|спринцов|клеенк/i],
  ['Косметика', /косметич|макияж|очищение|соль для ванны|маникюр/i],
  ['Спазмы / боль', /спазмолит|мышечн.*релакс|для желудка|колик|спазм/i],
  ['Ожирение / вес', /ожирен|снижени.*веса|для похуден|диетич/i],
  ['Гормоны / эндокринология', /гормональн|эндокрин/i],
  ['Ушные капли', /ушн.*капл|отит/i],
  ['Фитопрепараты', /фито|трав|сбор|сырь/i],
  ['Гомеопатия', /гомеопат/i],
  ['Контрацепция', /презерватив|контрацепт/i],
  ['От вредных привычек', /от вредных привычек|курени|алкогол/i],
  ['Репелленты', /комар|мошек|репеллент/i],
  ['Прочее / поддержка', /./],
];

function scenarioNameFor(category, name) {
  const text = `${category || ''} ${name || ''}`;
  for (const [scenario, test] of SCENARIO_RULES) if (test.test(text)) return scenario;
  return null;
}

const mnnIndex = new Map();
for (const p of DATA) {
  const titles = p.mnn || [];
  const aliases = p.mnnAliases || [];
  for (let i = 0; i < titles.length; i++) {
    const title = titles[i];
    if (!title) continue;
    const id = aliases[i] || title.toLowerCase();
    if (!mnnIndex.has(id)) mnnIndex.set(id, { id, title, products: [] });
    const entry = mnnIndex.get(id);
    if (!entry.products.includes(p)) entry.products.push(p);
  }
}

/* ---------- live BFF для действующего вещества ---------- */

const liveCache = new Map();
function cachedLive(key, ttlMs, fn) {
  const hit = liveCache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
  const promise = fn().catch(err => { liveCache.delete(key); throw err; });
  liveCache.set(key, { at: Date.now(), promise });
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
        lastErr = new Error('API временно ограничил запросы');
        await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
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

const Q_SUBSTANCES = `query Substances($regionID: ID!, $type: FiltersConfigType!, $categoryAlias: String, $query: String) {
  filtersConfig(regionID: $regionID, type: $type, categoryAlias: $categoryAlias, query: $query) {
    lists { id items { id title subtitle count } }
  }
}`;

const Q_MNN_PRODUCTS = `query P($search: ProductSearch!) {
  products(search: $search) {
    total
    items { id name alias price category { name } }
  }
}`;

async function getSubstances(q) {
  const data = await gql(Q_SUBSTANCES, {
    regionID: REGION,
    type: 'other',
    categoryAlias: 'lekarstvennye-preparaty',
    query: q,
  });
  const list = (data?.filtersConfig?.lists || []).find(l => l.id === 'dejstvujuschee-veschestvo');
  const qLower = q.trim().toLowerCase();
  const items = (list?.items || [])
    .filter(x => x && x.title)
    .map(x => ({ id: x.id, title: x.title, count: x.count || 0 }));

  items.sort((a, b) => {
    const at = a.title.toLowerCase();
    const bt = b.title.toLowerCase();
    const aExact = at === qLower;
    const bExact = bt === qLower;
    if (aExact !== bExact) return aExact ? -1 : 1;
    const aStarts = at.startsWith(qLower);
    const bStarts = bt.startsWith(qLower);
    if (aStarts !== bStarts) return aStarts ? -1 : 1;
    return (b.count || 0) - (a.count || 0);
  });

  return items.slice(0, 12);
}

async function getProductsByMnn(id) {
  const data = await gql(Q_MNN_PRODUCTS, {
    search: {
      regionID: REGION,
      query: ' ',
      filters: { simple: [{ id: 'mnn', val: id }] },
      paginator: { offset: 0, limit: 100 },
    },
  });
  return {
    total: data?.products?.total || 0,
    items: (data?.products?.items || []).map(p => ({
      id: p.id,
      name: p.name,
      alias: p.alias,
      price: p.price,
      category: p.category?.name || '',
    })),
  };
}

const Q_LIVE_PRODUCTS = `query P($search: ProductSearch!) {
  products(search: $search) {
    items { id name alias price category { name } mnns { title alias } }
  }
}`;

async function getLiveProducts(q) {
  const data = await gql(Q_LIVE_PRODUCTS, {
    search: {
      regionID: REGION,
      query: ' ',
      filters: { simple: [{ id: 'query', val: q }] },
      paginator: { offset: 0, limit: 5 },
    },
  });
  return (data?.products?.items || []).map(p => ({
    id: p.id,
    name: p.name,
    alias: p.alias,
    price: p.price,
    category: p.category?.name || '',
    mnn: (p.mnns || []).map(m => m.title).filter(Boolean),
    mnnAliases: (p.mnns || []).map(m => m.alias).filter(Boolean),
  }));
}

function aggregateRoles(entries) {
  const roleMap = new Map();
  for (const entry of entries) {
    for (const r of entry.recommendations || []) {
      if (!roleMap.has(r.role)) roleMap.set(r.role, { role: r.role, why: r.why, items: new Map() });
      const group = roleMap.get(r.role);
      const key = r.id || r.name;
      if (!group.items.has(key)) group.items.set(key, { ...r, hits: 0 });
      group.items.get(key).hits += 1;
    }
  }
  return [...roleMap.values()].map(g => ({
    role: g.role,
    why: g.why,
    items: [...g.items.values()]
      .sort((a, b) => b.hits - a.hits || (a.price || 0) - (b.price || 0))
      .slice(0, 3),
  })).filter(g => g.items.length);
}

async function getSubstanceChain(id, title) {
  const entry = mnnIndex.get(id) || [...mnnIndex.values()].find(s => s.title.toLowerCase() === title.toLowerCase());
  const curated = entry ? entry.products : [];

  if (!curated.length) {
    return {
      substance: { id, title },
      empty: true,
      liveCount: 0,
      curatedCount: 0,
      mainProducts: [],
      roles: [],
    };
  }

  const scenarioCounts = new Map();
  const roleMap = new Map();

  for (const entry of curated) {
    scenarioCounts.set(entry.scenario, (scenarioCounts.get(entry.scenario) || 0) + 1);
    for (const r of entry.recommendations) {
      if (!roleMap.has(r.role)) {
        roleMap.set(r.role, { role: r.role, why: r.why, items: new Map() });
      }
      const group = roleMap.get(r.role);
      const key = r.id || r.name;
      if (!group.items.has(key)) group.items.set(key, { ...r, hits: 0 });
      group.items.get(key).hits += 1;
    }
  }

  const scenario = [...scenarioCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const roles = [...roleMap.values()].map(g => ({
    role: g.role,
    why: g.why,
    items: [...g.items.values()]
      .sort((a, b) => b.hits - a.hits || (a.price || 0) - (b.price || 0))
      .slice(0, 3),
  }));

  return {
    substance: { id: entry.id, title: entry.title },
    scenario,
    empty: false,
    liveCount: curated.length,
    curatedCount: curated.length,
    mainProducts: curated.map(e => ({ id: e.id, name: e.name, category: e.category, price: e.price, mnn: e.mnn || [] })),
    roles,
  };
}

function rolesFromChain(chain) {
  const byId = new Map(DATA.map(p => [p.id, p]));
  return chain.map(g => ({
    role: g.role,
    why: g.why,
    items: (g.ids || [])
      .map(id => byId.get(id))
      .filter(Boolean)
      .map(p => ({
        id: p.id,
        name: p.name,
        category: p.category,
        price: p.price,
        pickup: p.pickup,
        booking: p.booking,
        status: p.status,
      })),
  })).filter(g => g.items.length);
}

function getConditionChain(name) {
  const title = String(name || '').trim();
  const condition = conditionIndex.get(title);
  const scenario = condition ? condition.scenario : title;

  if (condition && Array.isArray(condition.chain) && condition.chain.length) {
    const roles = rolesFromChain(condition.chain);
    const ids = new Set(condition.chain.flatMap(g => g.ids || []));
    return {
      condition: { title, scenario, description: condition.description || '' },
      empty: !roles.length,
      sourceCount: ids.size,
      scenario,
      roles,
    };
  }

  const pool = DATA.filter(p => p.scenario === scenario);

  if (!pool.length) {
    return {
      condition: { title, scenario },
      empty: true,
      sourceCount: 0,
      scenario,
      roles: [],
    };
  }

  return {
    condition: { title, scenario, description: condition?.description || '' },
    empty: false,
    sourceCount: pool.length,
    scenario,
    roles: aggregateRoles(pool),
  };
}

/* ---------- статика ---------- */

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
  const publicDir = path.join(__dirname, 'public');
  const full = path.normalize(path.join(publicDir, file));
  if (!full.startsWith(publicDir)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(full, (err, buf) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full)] || 'application/octet-stream',
      'Cache-Control': 'no-store, must-revalidate',
    });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  try {
    if (url.pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        pharmacy: PHARMACY,
        snapshot: SNAPSHOT,
        products: DATA.length,
        recommendations: totalRecommendations,
        scenarios: scenarios.length,
      });
    }

    if (url.pathname === '/api/search') {
      const q = (url.searchParams.get('q') || '').trim();
      if (q.length < 2) return sendJson(res, 200, { items: [] });

      const qLower = q.toLowerCase();
      const seenProducts = new Set();
      const productItems = searchProducts(q, 8)
        .filter(p => {
          const key = `${p.name}|${p.price}`;
          if (seenProducts.has(key)) return false;
          seenProducts.add(key);
          return true;
        })
        .slice(0, 5)
        .map(p => ({
          type: 'product',
          id: p.id,
          title: p.name,
          subtitle: `${p.category}${p.mnn?.length ? ' · МНН: ' + p.mnn.join(', ') : ''} · ${p.price} ₽ · ${p.scenario}`,
          badge: `${p.recCount} допродаж`,
          score: p.score,
        }));

      const conditionItems = searchConditions(q, 20).map(c => ({
        type: 'condition',
        id: c.scenario,
        title: c.title,
        subtitle: `готовые рекомендации · ${c.scenario}`,
        badge: `${c.count} тов.`,
        score: c.score,
        count: c.count,
      }));

      const substanceItems = [...mnnIndex.values()]
        .map(s => {
          const t = s.title.toLowerCase();
          const score = t === qLower ? 0 : t.startsWith(qLower) ? 1 : t.includes(qLower) ? 2 : 3;
          return {
            type: 'substance',
            id: s.id,
            title: s.title,
            subtitle: 'действующее вещество',
            badge: `${s.products.length} тов.`,
            score,
            count: s.products.length,
          };
        })
        .filter(x => x.score <= 2)
        .sort((a, b) => a.score - b.score || b.count - a.count || a.title.localeCompare(b.title, 'ru'))
        .slice(0, 5)
        .map(({ count, ...x }) => x);

      // Live-каталог отключён: весь ассортимент аптеки уже есть в локальном снимке.
      const liveItems = [];

      const items = [...productItems, ...conditionItems, ...substanceItems, ...liveItems]
        .sort((a, b) =>
          a.score - b.score ||
          (a.type === 'condition' ? -1 : a.type === 'substance' ? 1 : 0) - (b.type === 'condition' ? -1 : b.type === 'substance' ? 1 : 0) ||
          a.title.localeCompare(b.title, 'ru')
        )
        .slice(0, 20);

      return sendJson(res, 200, { items });
    }

    if (url.pathname === '/api/condition-chain') {
      const name = (url.searchParams.get('name') || '').trim();
      if (!name) return sendJson(res, 400, { error: 'name is required' });
      const data = getConditionChain(name);
      return sendJson(res, 200, data);
    }

    if (url.pathname === '/api/live-chain') {
      const category = url.searchParams.get('category') || '';
      const title = url.searchParams.get('title') || '';
      const scenario = scenarioNameFor(category, title);
      const pool = scenario ? DATA.filter(p => p.scenario === scenario) : [];
      return sendJson(res, 200, {
        scenario,
        preliminary: true,
        sourceCount: pool.length,
        roles: aggregateRoles(pool),
      });
    }

    if (url.pathname === '/api/products') {
      const q = url.searchParams.get('q') || '';
      return sendJson(res, 200, { items: searchProducts(q) });
    }

    if (url.pathname === '/api/substances') {
      const q = (url.searchParams.get('q') || '').trim();
      if (q.length < 2) return sendJson(res, 200, { items: [] });
      const items = await cachedLive('sub:' + q.toLowerCase(), 10 * 60 * 1000, () => getSubstances(q));
      return sendJson(res, 200, { items });
    }

    if (url.pathname === '/api/substance-chain') {
      const id = (url.searchParams.get('id') || '').trim();
      const title = (url.searchParams.get('title') || id).trim();
      if (!id) return sendJson(res, 400, { error: 'id is required' });
      const data = await cachedLive('chain:' + id + ':' + title, 10 * 60 * 1000, () => getSubstanceChain(id, title));
      return sendJson(res, 200, data);
    }

    if (url.pathname === '/api/cross-sell') {
      const id = url.searchParams.get('id') || '';
      const item = byId.get(id);
      if (!item) return sendJson(res, 404, { error: 'Товар не найден' });
      return sendJson(res, 200, item);
    }

    if (url.pathname === '/api/scenarios') {
      return sendJson(res, 200, { items: scenarios });
    }

    if (url.pathname === '/' || url.pathname === '/index.html') {
      return serveStatic(res, 'index.html');
    }

    return serveStatic(res, url.pathname.replace(/^\//, ''));
  } catch (e) {
    console.error(new Date().toISOString(), url.pathname, e.message);
    return sendJson(res, 502, { error: e.message || 'Ошибка API' });
  }
});

server.listen(PORT, () => {
  console.log(`Сайт: http://localhost:${PORT}`);
  console.log(`Аптека: ${PHARMACY.name}, ${PHARMACY.address}`);
  console.log(`Данные: ${DATA.length} товаров, ${totalRecommendations} рекомендаций, ${scenarios.length} сценариев`);
});
