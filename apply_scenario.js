const fs = require('fs');
let s = fs.readFileSync('server.js', 'utf8');
const a = s.indexOf('function getCrossSellRules');
const b = s.indexOf('async function getCrossSellProducts');
if (a < 0 || b < 0) throw new Error('markers not found');
const block = fs.readFileSync('scenario_block.txt', 'utf8');
s = s.slice(0, a) + block + s.slice(b);
fs.writeFileSync('server.js', s);
console.log('replaced', a, b);
