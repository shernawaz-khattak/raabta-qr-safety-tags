const fs = require('node:fs');
fs.mkdirSync('public/assets', { recursive: true });
for (const file of ['index.html', 'privacy.html', 'assets/raabta.css', 'assets/raabta.js']) {
  fs.copyFileSync(file, 'public/' + file);
}
