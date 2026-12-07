/* Статическая версия API для GitHub Pages.
   Перехватывает запросы приложения к /api/* и отвечает из локального JSON. */
(() => {
  if (window.__STATIC_API__) return;
  window.__STATIC_API__ = true;

  const BASE = new URL('./', document.baseURI);
  const nativeFetch = window.fetch.bind(window);
  const ASSET_VERSION = (() => {
    try {
      const src = document.currentScript && document.currentScript.src;
      return src ? new URL(src).searchParams.get('v') || '' : '';
    } catch {
      return '';
    }
  })();
  const PHARMACY = { name: 'Здравсити', address: 'Томск, проспект Фрунзе, 224' };

  const S = {
    data: null,
    dataPromise: null,
    situations: null,
    situationsPromise: null,
    health: null,
    healthPromise: null,
    conditionIndex: null,
    scenarioCounts: null,
    mnnIndex: null,
    chainCache: new Map(),
    substanceCache: new Map(),
  };

  function json(obj, status = 200) {
    return new Response(JSON.stringify(obj), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  async function getJson(rel) {
    const url = new URL(rel, BASE);
    if (ASSET_VERSION) url.searchParams.set('v', ASSET_VERSION);
    const res = await nativeFetch(url);
    if (!res.ok) throw new Error(`Не удалось загрузить ${rel} (${res.status})`);
    return res.json();
  }

  function loadHealth() {
    if (!S.healthPromise) S.healthPromise = getJson('data/health.json').then(h => (S.health = h));
    return S.healthPromise;
  }

  function loadSituations() {
    if (!S.situationsPromise) {
      S.situationsPromise = getJson('data/situations.json').then(list => {
        S.situations = list;
        S.conditionIndex = new Map();
        for (const c of list) {
          S.conditionIndex.set(c.title, {
            title: c.title,
            scenario: c.scenario,
            description: c.description || '',
            aliases: [c.title, ...(c.aliases || [])],
            chain: Array.isArray(c.chain) ? c.chain : null,
          });
        }
        return list;
      });
    }
    return S.situationsPromise;
  }

  function loadData() {
    if (S.data) return Promise.resolve(S.data);
    if (!S.dataPromise) {
      S.dataPromise = getJson('data/cross_sell_by_product.json')
        .then(data => {
          S.data = data;
          S.scenarioCounts = new Map();
          for (const p of data) {
            S.scenarioCounts.set(p.scenario, (S.scenarioCounts.get(p.scenario) || 0) + 1);
          }
          S.mnnIndex = new Map();
          for (const p of data) {
            const titles = p.mnn || [];
            const aliases = p.mnnAliases || [];
            for (let i = 0; i < titles.length; i++) {
              const title = titles[i];
              if (!title) continue;
              const id = aliases[i] || title.toLowerCase();
              if (!S.mnnIndex.has(id)) S.mnnIndex.set(id, { id, title, products: [] });
              const entry = S.mnnIndex.get(id);
              if (!entry.products.includes(p)) entry.products.push(p);
            }
          }
          return data;
        })
        .catch(err => {
          S.dataPromise = null;
          throw err;
        });
    }
    return S.dataPromise;
  }

  function normRu(s) {
    return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
  }

  function searchConditions(q, limit = 8) {
    const term = normRu(q);
    if (term.length < 2) return [];
    const scored = [];
    for (const c of S.conditionIndex.values()) {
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
          count: S.scenarioCounts.get(c.scenario) || 0,
        });
      }
    }
    scored.sort((a, b) => a.score - b.score || b.count - a.count || a.title.localeCompare(b.title, 'ru'));
    return scored.slice(0, limit);
  }

  function searchProducts(q, limit = 12) {
    const term = String(q || '').trim().toLowerCase();
    if (term.length < 2) return [];
    const scored = [];
    for (const p of S.data) {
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

  function rolesFromChain(chain) {
    const byId = new Map(S.data.map(p => [p.id, p]));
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

  function getConditionChain(title) {
    if (S.chainCache.has(title)) return S.chainCache.get(title);
    const condition = S.conditionIndex.get(title);
    const scenario = condition ? condition.scenario : title;

    if (condition && Array.isArray(condition.chain) && condition.chain.length) {
      const roles = rolesFromChain(condition.chain);
      const ids = new Set(condition.chain.flatMap(g => g.ids || []));
      const result = {
        condition: { title, scenario, description: condition.description || '' },
        empty: !roles.length,
        sourceCount: ids.size,
        scenario,
        roles,
      };
      S.chainCache.set(title, result);
      return result;
    }

    const pool = S.data.filter(p => p.scenario === scenario);

    let result;
    if (!pool.length) {
      result = {
        condition: { title, scenario },
        empty: true,
        sourceCount: 0,
        scenario,
        roles: [],
      };
    } else {
      result = {
        condition: { title, scenario, description: condition?.description || '' },
        empty: false,
        sourceCount: pool.length,
        scenario,
        roles: aggregateRoles(pool),
      };
    }
    S.chainCache.set(title, result);
    return result;
  }

  function getSubstanceChain(id, title) {
    const key = `${id}::${title}`;
    if (S.substanceCache.has(key)) return S.substanceCache.get(key);

    const entry = S.mnnIndex.get(id) ||
      [...S.mnnIndex.values()].find(s => s.title.toLowerCase() === title.toLowerCase());
    const curated = entry ? entry.products : [];

    let result;
    if (!curated.length) {
      result = {
        substance: { id, title },
        empty: true,
        liveCount: 0,
        curatedCount: 0,
        mainProducts: [],
        roles: [],
      };
    } else {
      const scenarioCounts = new Map();
      const roleMap = new Map();

      for (const product of curated) {
        scenarioCounts.set(product.scenario, (scenarioCounts.get(product.scenario) || 0) + 1);
        for (const r of product.recommendations) {
          if (!roleMap.has(r.role)) {
            roleMap.set(r.role, { role: r.role, why: r.why, items: new Map() });
          }
          const group = roleMap.get(r.role);
          const itemKey = r.id || r.name;
          if (!group.items.has(itemKey)) group.items.set(itemKey, { ...r, hits: 0 });
          group.items.get(itemKey).hits += 1;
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

      result = {
        substance: { id: entry.id, title: entry.title },
        scenario,
        empty: false,
        liveCount: curated.length,
        curatedCount: curated.length,
        mainProducts: curated.map(p => ({
          id: p.id,
          name: p.name,
          category: p.category,
          price: p.price,
          mnn: p.mnn || [],
        })),
        roles,
      };
    }
    S.substanceCache.set(key, result);
    return result;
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

  async function handleSearch(params) {
    const q = (params.get('q') || '').trim();
    if (q.length < 2) return json({ items: [] });
    await Promise.all([loadData(), loadSituations()]);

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

    const substanceItems = [...S.mnnIndex.values()]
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

    const items = [...productItems, ...conditionItems, ...substanceItems]
      .sort((a, b) =>
        a.score - b.score ||
        (a.type === 'condition' ? -1 : a.type === 'substance' ? 1 : 0) - (b.type === 'condition' ? -1 : b.type === 'substance' ? 1 : 0) ||
        a.title.localeCompare(b.title, 'ru'))
      .slice(0, 20);

    return json({ items });
  }

  async function handleApi(path, params) {
    if (path === '/api/health') {
      await loadHealth();
      return json({
        ok: true,
        pharmacy: PHARMACY,
        snapshot: S.health.snapshot,
        products: S.health.products,
        recommendations: S.health.recommendations,
        scenarios: S.health.scenarios,
      });
    }

    if (path === '/api/search') return handleSearch(params);

    if (path === '/api/condition-chain') {
      const name = (params.get('name') || '').trim();
      if (!name) return json({ error: 'name is required' }, 400);
      await Promise.all([loadData(), loadSituations()]);
      return json(getConditionChain(name));
    }

    if (path === '/api/live-chain') {
      const category = params.get('category') || '';
      const title = params.get('title') || '';
      await loadData();
      const scenario = scenarioNameFor(category, title);
      const pool = scenario ? S.data.filter(p => p.scenario === scenario) : [];
      return json({
        scenario,
        preliminary: true,
        sourceCount: pool.length,
        roles: aggregateRoles(pool),
      });
    }

    if (path === '/api/products') {
      await loadData();
      return json({ items: searchProducts(params.get('q') || '') });
    }

    if (path === '/api/substances') {
      const q = (params.get('q') || '').trim();
      if (q.length < 2) return json({ items: [] });
      await loadData();
      const qLower = q.toLowerCase();
      const items = [...S.mnnIndex.values()]
        .map(s => {
          const t = s.title.toLowerCase();
          const score = t === qLower ? 0 : t.startsWith(qLower) ? 1 : t.includes(qLower) ? 2 : 3;
          return { id: s.id, title: s.title, count: s.products.length, score };
        })
        .filter(x => x.score <= 2)
        .sort((a, b) => a.score - b.score || b.count - a.count || a.title.localeCompare(b.title, 'ru'))
        .slice(0, 12)
        .map(({ score, ...x }) => x);
      return json({ items });
    }

    if (path === '/api/substance-chain') {
      const id = (params.get('id') || '').trim();
      const title = (params.get('title') || id).trim();
      if (!id) return json({ error: 'id is required' }, 400);
      await loadData();
      return json(getSubstanceChain(id, title));
    }

    if (path === '/api/cross-sell') {
      const id = params.get('id') || '';
      await loadData();
      const item = S.data.find(p => p.id === id);
      if (!item) return json({ error: 'Товар не найден' }, 404);
      return json(item);
    }

    if (path === '/api/scenarios') {
      await loadData();
      return json({ items: [...S.scenarioCounts.keys()] });
    }

    return json({ error: 'Не найдено' }, 404);
  }

  window.fetch = function (input, init) {
    let url;
    try {
      url = input instanceof Request ? new URL(input.url) : new URL(String(input), document.baseURI);
    } catch {
      return nativeFetch(input, init);
    }

    const at = url.pathname.indexOf('/api/');
    if (at === -1) return nativeFetch(input, init);
    const path = url.pathname.slice(at);

    if (init && init.signal && init.signal.aborted) {
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }

    return handleApi(path, url.searchParams);
  };

  // Прогреваем данные, чтобы первый поиск отвечал быстрее.
  setTimeout(() => {
    loadSituations().catch(() => {});
    loadData().catch(() => {});
  }, 0);
})();
