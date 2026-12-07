/* Собирает статическую версию сайта в docs/ для GitHub Pages. */
const fs = require('fs');
const path = require('path');

const root = __dirname;
const docs = path.join(root, 'docs');
const publicDir = path.join(root, 'public');
const dataDir = path.join(root, 'data');

const SNAPSHOT = '07.12.2026';
const VERSION = '20261207-19';

const products = JSON.parse(fs.readFileSync(path.join(dataDir, 'cross_sell_by_product.json'), 'utf8'));
const situations = JSON.parse(fs.readFileSync(path.join(dataDir, 'situations.json'), 'utf8'));

fs.rmSync(docs, { recursive: true, force: true });
fs.mkdirSync(path.join(docs, 'data'), { recursive: true });

fs.writeFileSync(
  path.join(docs, 'data', 'cross_sell_by_product.json'),
  JSON.stringify(products)
);
fs.writeFileSync(path.join(docs, 'data', 'situations.json'), JSON.stringify(situations));

const health = {
  ok: true,
  snapshot: SNAPSHOT,
  products: products.length,
  recommendations: products.reduce((n, p) => n + p.recommendations.length, 0),
  scenarios: new Set(products.map(p => p.scenario)).size,
};
fs.writeFileSync(path.join(docs, 'data', 'health.json'), JSON.stringify(health));

for (const file of ['styles.css', 'app.js', 'report.html']) {
  fs.copyFileSync(path.join(publicDir, file), path.join(docs, file));
}
fs.copyFileSync(path.join(root, 'static', 'static-api.js'), path.join(docs, 'static-api.js'));
fs.writeFileSync(path.join(docs, '.nojekyll'), '');

let html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
html = html
  .replace(/href="\//g, 'href="')
  .replace(/src="\//g, 'src="')
  .replace(/styles\.css\?v=[^"]+/, `styles.css?v=${VERSION}`)
  .replace(/app\.js\?v=[^"]+/, `app.js?v=${VERSION}`)
  .replace(
    '<script src="app.js',
    `<script src="static-api.js?v=${VERSION}"></script>\n  <script src="app.js`
  );

if (!html.includes('static-api.js')) throw new Error('static-api.js не подключён к index.html');
fs.writeFileSync(path.join(docs, 'index.html'), html);

console.log(`docs/ собрана: ${products.length} товаров, ${health.recommendations} рекомендаций`);
