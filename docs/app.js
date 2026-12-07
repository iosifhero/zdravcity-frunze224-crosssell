const input = document.getElementById('product-input');
const suggestionsEl = document.getElementById('suggestions');
const spinner = document.getElementById('search-spinner');
const statusEl = document.getElementById('status');
const resultEl = document.getElementById('result');
const mainName = document.getElementById('main-name');
const mainCategory = document.getElementById('main-category');
const mainPrice = document.getElementById('main-price');
const mainStatus = document.getElementById('main-status');
const mainScenario = document.getElementById('main-scenario');
const mainProductsEl = document.getElementById('main-products');
const summaryText = document.getElementById('summary-text');
const rolesEl = document.getElementById('roles');
const pharmacyLabel = document.getElementById('pharmacy-label');

const state = {
  items: [],
  active: -1,
  query: '',
  abortSuggest: null,
  abortLoad: null,
};

const nf = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

function plural(n, one, few, many) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function highlight(text, query) {
  const safe = escapeHtml(text);
  const q = query.trim();
  if (!q) return safe;
  const i = safe.toLowerCase().indexOf(escapeHtml(q).toLowerCase());
  if (i === -1) return safe;
  const len = escapeHtml(q).length;
  return safe.slice(0, i) + '<mark>' + safe.slice(i, i + len) + '</mark>' + safe.slice(i + len);
}

function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

function showStatus(text, error = false) {
  statusEl.hidden = false;
  statusEl.className = 'status' + (error ? ' error' : '');
  statusEl.textContent = text;
}

function hideStatus() {
  statusEl.hidden = true;
}

function setSpinner(on) {
  spinner.hidden = !on;
}

function closeSuggestions() {
  suggestionsEl.hidden = true;
  input.setAttribute('aria-expanded', 'false');
  state.active = -1;
}

function openSuggestions() {
  if (!state.items.length) return;
  suggestionsEl.hidden = false;
  input.setAttribute('aria-expanded', 'true');
}

function renderSuggestions() {
  if (!state.items.length) {
    suggestionsEl.innerHTML = '<li class="suggestion-empty">Ничего не нашли. Попробуйте другое название.</li>';
    openSuggestions();
    return;
  }

  suggestionsEl.innerHTML = state.items.map((it, i) => `
    <li class="suggestion${i === state.active ? ' active' : ''}" role="option" data-index="${i}" aria-selected="${i === state.active}">
      <div>
        <div class="s-title">
          ${highlight(it.title, state.query)}
          <span class="s-type ${it.type}">${it.type === 'product' ? 'товар' : it.type === 'substance' ? 'вещество' : it.type === 'condition' ? 'запрос' : 'live'}</span>
        </div>
        <div class="s-meta">${escapeHtml(it.subtitle)}</div>
      </div>
      <span class="s-badge">${escapeHtml(it.badge)}</span>
    </li>
  `).join('');

  openSuggestions();
}

async function fetchSuggestions(q) {
  if (state.abortSuggest) state.abortSuggest.abort();
  const ctrl = new AbortController();
  state.abortSuggest = ctrl;
  setSpinner(true);

  try {
    const res = await fetch('/api/search?q=' + encodeURIComponent(q), { signal: ctrl.signal });
    const data = await res.json();
    if (ctrl.signal.aborted) return;
    state.items = data.items || [];
    state.active = state.items.length ? 0 : -1;
    renderSuggestions();
  } catch (e) {
    if (e.name === 'AbortError') return;
    state.items = [];
    renderSuggestions();
  } finally {
    if (!ctrl.signal.aborted) setSpinner(false);
  }
}

const onInput = debounce(() => {
  const q = input.value.trim();
  state.query = q;
  if (q.length < 2) {
    state.items = [];
    closeSuggestions();
    return;
  }
  fetchSuggestions(q);
}, 240);

input.addEventListener('input', () => {
  resultEl.hidden = true;
  hideStatus();
  onInput();
});

input.addEventListener('focus', () => {
  if (state.items.length && input.value.trim().length >= 2) openSuggestions();
});

document.addEventListener('click', (e) => {
  if (!document.getElementById('search').contains(e.target)) closeSuggestions();
});

input.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (!state.items.length) return;
    state.active = Math.min(state.active + 1, state.items.length - 1);
    renderSuggestions();
    suggestionsEl.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (!state.items.length) return;
    state.active = Math.max(state.active - 1, 0);
    renderSuggestions();
    suggestionsEl.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const item = state.items[state.active] || state.items[0];
    if (item) selectItem(item);
  } else if (e.key === 'Tab') {
    if (!state.items.length || suggestionsEl.hidden) return;
    e.preventDefault();
    const step = e.shiftKey ? -1 : 1;
    state.active = (state.active + step + state.items.length) % state.items.length;
    renderSuggestions();
    suggestionsEl.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Escape') {
    closeSuggestions();
  }
});

suggestionsEl.addEventListener('mousedown', (e) => {
  const li = e.target.closest('.suggestion');
  if (!li) return;
  e.preventDefault();
  const item = state.items[Number(li.dataset.index)];
  if (item) selectItem(item);
});

function selectItem(item) {
  if (item.type === 'live-product') selectLiveProduct(item);
  else if (item.type === 'product') selectProduct(item);
  else if (item.type === 'condition') selectCondition(item);
  else selectSubstance(item);
}

function selectProduct(item) {
  if (state.abortSuggest) state.abortSuggest.abort();
  setSpinner(false);
  const name = item.title || item.name || '';
  state.query = name;
  input.value = name;
  closeSuggestions();
  loadCrossSell(item.id);
}

function selectSubstance(item) {
  if (state.abortSuggest) state.abortSuggest.abort();
  setSpinner(false);
  state.query = item.title;
  input.value = item.title;
  closeSuggestions();
  loadSubstanceChain(item);
}

function selectLiveProduct(item) {
  if (state.abortSuggest) state.abortSuggest.abort();
  setSpinner(false);
  state.query = item.title;
  input.value = item.title;
  closeSuggestions();
  loadLiveProduct(item);
}

/* ---------- товар ---------- */

async function loadCrossSell(id) {
  if (state.abortLoad) state.abortLoad.abort();
  const ctrl = new AbortController();
  state.abortLoad = ctrl;

  resultEl.hidden = true;
  showStatus('Загружаем рекомендации…');

  try {
    const res = await fetch('/api/cross-sell?id=' + encodeURIComponent(id), { signal: ctrl.signal });
    const data = await res.json();
    if (ctrl.signal.aborted) return;
    if (!res.ok) throw new Error(data.error || 'Не удалось загрузить рекомендации');
    hideStatus();
    renderProduct(data);
  } catch (e) {
    if (e.name === 'AbortError') return;
    showStatus(e.message || 'Ошибка загрузки', true);
  }
}

function setStatus(status) {
  const dot = document.getElementById('status-dot');
  if (!status || status === 'none') {
    mainStatus.hidden = true;
    dot.hidden = true;
    mainStatus.textContent = '';
    return;
  }
  const text = status === 'pickup' ? 'самовывоз' : status === 'booking' ? 'под заказ' : status;
  mainStatus.textContent = text;
  mainStatus.dataset.status = status;
  mainStatus.hidden = false;
  dot.hidden = false;
}

function renderProduct(item) {
  mainProductsEl.hidden = true;
  mainProductsEl.innerHTML = '';
  mainName.textContent = item.name;
  mainCategory.textContent = item.mnn?.length
    ? `${item.category} · МНН: ${item.mnn.join(', ')}`
    : item.category;
  mainPrice.textContent = `${nf.format(item.price)} ₽`;
  mainScenario.textContent = item.scenario;
  setStatus(item.status);

  const groups = [];
  const byRole = new Map();
  for (const r of item.recommendations) {
    if (!byRole.has(r.role)) {
      const g = { role: r.role, why: r.why, items: [] };
      byRole.set(r.role, g);
      groups.push(g);
    }
    byRole.get(r.role).items.push(r);
  }

  renderGroups(groups, `<b>${groups.length}</b> ${plural(groups.length, 'роль', 'роли', 'ролей')} · <b>${item.recommendations.length}</b> ${plural(item.recommendations.length, 'товар', 'товара', 'товаров')} · сценарий «${escapeHtml(item.scenario)}»`);
}

/* ---------- live-товар ---------- */

async function loadLiveProduct(item) {
  if (state.abortLoad) state.abortLoad.abort();
  const ctrl = new AbortController();
  state.abortLoad = ctrl;

  resultEl.hidden = true;
  showStatus(`Ищем предварительные рекомендации для «${item.title}»…`);

  try {
    const res = await fetch('/api/live-chain?category=' + encodeURIComponent(item.category || '') + '&title=' + encodeURIComponent(item.title || ''), { signal: ctrl.signal });
    const data = await res.json();
    if (ctrl.signal.aborted) return;
    if (!res.ok) throw new Error(data.error || 'Не удалось получить рекомендации');
    hideStatus();
    renderLive(item, data);
  } catch (e) {
    if (e.name === 'AbortError') return;
    showStatus(e.message || 'Ошибка загрузки', true);
  }
}

function renderLive(item, data) {
  mainProductsEl.hidden = true;
  mainProductsEl.innerHTML = '';
  mainName.textContent = item.title;
  mainCategory.textContent = item.mnn?.length
    ? `${item.category} · МНН: ${item.mnn.join(', ')}`
    : item.category;
  mainPrice.textContent = `${nf.format(item.price)} ₽`;
  mainScenario.textContent = data.scenario || 'Вне набора';
  setStatus(item.status || '');

  if (!data.roles?.length) {
    summaryText.textContent = 'Товар есть в каталоге, но для его категории нет готового сценария.';
    rolesEl.innerHTML = '';
    resultEl.hidden = false;
    return;
  }

  const total = data.roles.reduce((n, r) => n + r.items.length, 0);
  const summary = `Предварительно · сценарий «${escapeHtml(data.scenario)}» · <b>${data.roles.length}</b> ${plural(data.roles.length, 'роль', 'роли', 'ролей')} · <b>${total}</b> ${plural(total, 'товар', 'товара', 'товаров')}`;
  renderGroups(data.roles, summary);
}

function selectCondition(item) {
  if (state.abortSuggest) state.abortSuggest.abort();
  setSpinner(false);
  state.query = item.title;
  input.value = item.title;
  closeSuggestions();
  loadConditionChain(item.title);
}

/* ---------- болезнь ---------- */

async function loadConditionChain(title) {
  if (state.abortLoad) state.abortLoad.abort();
  const ctrl = new AbortController();
  state.abortLoad = ctrl;

  resultEl.hidden = true;
  showStatus(`Собираем рекомендации для «${title}»…`);

  try {
    const res = await fetch('/api/condition-chain?name=' + encodeURIComponent(title), { signal: ctrl.signal });
    const data = await res.json();
    if (ctrl.signal.aborted) return;
    if (!res.ok) throw new Error(data.error || 'Не удалось загрузить цепочку');
    hideStatus();

    if (data.empty) {
      showStatus(`Для «${data.condition.title}» нет готовых рекомендаций.`, true);
      return;
    }
    renderCondition(data);
  } catch (e) {
    if (e.name === 'AbortError') return;
    showStatus(e.message || 'Ошибка загрузки', true);
  }
}

function renderCondition(data) {
  mainProductsEl.hidden = true;
  mainProductsEl.innerHTML = '';
  mainName.textContent = data.condition.title;
  mainCategory.textContent = data.condition.description || 'Запрос покупателя';
  mainPrice.textContent = `${data.sourceCount} ${plural(data.sourceCount, 'товар', 'товара', 'товаров')}`;
  mainScenario.textContent = data.scenario || data.condition.scenario || data.condition.title;
  setStatus('');

  const total = data.roles.reduce((n, r) => n + r.items.length, 0);
  renderGroups(data.roles, `Рекомендации · <b>${data.roles.length}</b> ${plural(data.roles.length, 'роль', 'роли', 'ролей')} · <b>${total}</b> ${plural(total, 'товар', 'товара', 'товаров')} · сценарий «${escapeHtml(mainScenario.textContent)}»`);
}

/* ---------- вещество ---------- */

async function loadSubstanceChain(item) {
  if (state.abortLoad) state.abortLoad.abort();
  const ctrl = new AbortController();
  state.abortLoad = ctrl;

  resultEl.hidden = true;
  showStatus(`Собираем рекомендации по веществу «${item.title}»…`);

  try {
    const res = await fetch('/api/substance-chain?id=' + encodeURIComponent(item.id) + '&title=' + encodeURIComponent(item.title), { signal: ctrl.signal });
    const data = await res.json();
    if (ctrl.signal.aborted) return;
    if (!res.ok) throw new Error(data.error || 'Не удалось загрузить рекомендации');
    hideStatus();

    if (data.empty) {
      showStatus(`Для «${data.substance.title}» нет готовых рекомендаций: в наборе нет товаров с этим веществом.`, true);
      return;
    }
    renderSubstance(data);
  } catch (e) {
    if (e.name === 'AbortError') return;
    showStatus(e.message || 'Ошибка загрузки', true);
  }
}

function renderSubstance(data) {
  mainName.textContent = data.substance.title;
  mainCategory.textContent = 'Действующее вещество';
  mainPrice.textContent = `${data.curatedCount} ${plural(data.curatedCount, 'препарат', 'препарата', 'препаратов')} с рекомендациями`;
  mainScenario.textContent = data.scenario || 'Общий сценарий';
  setStatus('');

  mainProductsEl.hidden = false;
  mainProductsEl.innerHTML = '<span class="main-products-label">Препараты:</span>' + data.mainProducts.map(p => `
    <button class="main-product" type="button" data-id="${escapeHtml(p.id)}" data-name="${escapeHtml(p.name)}">
      <span>${escapeHtml(p.name)}</span><b>${nf.format(p.price)} ₽</b>
    </button>
  `).join('');

  const total = data.roles.reduce((n, r) => n + r.items.length, 0);
  renderGroups(data.roles, `<b>${data.roles.length}</b> ${plural(data.roles.length, 'роль', 'роли', 'ролей')} · <b>${total}</b> ${plural(total, 'товар', 'товара', 'товаров')} · по <b>${data.curatedCount}</b> ${plural(data.curatedCount, 'препарату', 'препаратам', 'препаратам')} с этим веществом`);
}

/* ---------- общий рендер ролей ---------- */

function renderGroups(groups, summaryHtml) {
  summaryText.innerHTML = summaryHtml;
  rolesEl.innerHTML = groups.map((g, i) => `
    <section class="role-card">
      <div class="role-head">
        <div class="role-number">${i + 1}</div>
        <div>
          <div class="role-title">${escapeHtml(g.role)}</div>
          <div class="role-why">${escapeHtml(g.why)}</div>
        </div>
      </div>
      <div class="role-offers">
        ${g.items.map(r => `
          <div class="offer">
            <span class="offer-body">
              <span class="offer-name">${escapeHtml(r.name)}</span>
              <span class="offer-cat">${escapeHtml(r.category)}${r.hits > 1 ? ` · <span class="offer-hits">×${r.hits}</span>` : ''}</span>
            </span>
            <span class="offer-price">${nf.format(r.price)} ₽</span>
          </div>
        `).join('')}
      </div>
    </section>
  `).join('');

  resultEl.hidden = false;
  updateRoleArrows();
  requestAnimationFrame(updateRoleArrows);
}

function updateRoleArrows() {
  const cards = [...rolesEl.querySelectorAll('.role-card')];
  cards.forEach((card, i) => {
    const next = cards[i + 1];
    if (!next) {
      card.classList.add('no-arrow');
      return;
    }
    const a = card.getBoundingClientRect();
    const b = next.getBoundingClientRect();
    card.classList.toggle('no-arrow', Math.abs(a.top - b.top) > 4);
  });
}

window.addEventListener('resize', debounce(updateRoleArrows, 120));

mainProductsEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.main-product');
  if (!btn) return;
  const id = btn.dataset.id;
  const name = btn.dataset.name || '';
  input.value = name;
  state.query = name;
  state.items = [];
  closeSuggestions();
  loadCrossSell(id);
});

fetch('/api/health').then(r => r.json()).then(d => {
  if (d.pharmacy) pharmacyLabel.textContent = `${d.pharmacy.name}, ${d.pharmacy.address}`;
}).catch(() => {});
