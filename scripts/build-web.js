const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'www');
const buildKnowledgeRuntime = require('./build-knowledge-runtime');
const knowledgeBundle = buildKnowledgeRuntime();
console.log(`Prepared in-house knowledge: ${knowledgeBundle.crops} crops, ${knowledgeBundle.domains} production domains`);
const entries = [
  'index.html',
  'style.css',
  'theme-adapter.js',
  'app.js',
  'khata.js',
  'bank-statement.js',
  'personal-expenses.js',
  'harvest-flow.js',
  'seed-grain.js',
  'engine.js',
  'price-book.js',
  'input-purchases.js',
  'partner-reconciliation.js',
  'farm-knowledge-data.js',
  'farm-knowledge.js',
  'climate-timing.js',
  'farm-operations.js',
  'livestock-core.js',
  'livestock-intelligence.js',
  'livestock.js',
  'farm-advisor.js',
  'ai-crop-engine.js',
  'crop-calendar.js',
  'crop-tracker.js',
  'plans-v2.js',
  'lazy-libs.js',
  'a11y.js',
  'settings.js',
  'units.js',
  'cloud-merge.js',
  'cloud-sync.js',
  'live-updates.js',
  'sw.js',
  'manifest.json',
  'knowledge/crop-intelligence-database/villicus-crop-knowledge.json',
  'knowledge/crop-intelligence-database/crop-operation-library.json',
  'geomeasure.html',
  'geomeasure-manifest.json',
  'icons',
  'vendor'
];

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const child of fs.readdirSync(src)) {
      copyRecursive(path.join(src, child), path.join(dest, child));
    }
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

for (const entry of entries) {
  const src = path.join(root, entry);
  if (fs.existsSync(src)) copyRecursive(src, path.join(outDir, entry));
}

for (const [source, destination] of [
  ['node_modules/@capacitor/core/dist/capacitor.js', 'vendor/capacitor.js'],
  ['node_modules/@capawesome/capacitor-live-update/dist/plugin.js', 'vendor/capacitor-live-update.js']
]) {
  const src = path.join(root, source);
  if (!fs.existsSync(src)) throw new Error(`Missing Capacitor update runtime: ${source}`);
  copyRecursive(src, path.join(outDir, destination));
}

const capacitorConfig = JSON.parse(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'));
const liveUpdatePublicKey = capacitorConfig.plugins && capacitorConfig.plugins.LiveUpdate && capacitorConfig.plugins.LiveUpdate.publicKey;
const liveUpdateConfigured = typeof liveUpdatePublicKey === 'string' && liveUpdatePublicKey.includes('BEGIN PUBLIC KEY');
fs.writeFileSync(
  path.join(outDir, 'live-update-config.js'),
  `window.AFMLiveUpdateConfig = Object.freeze({ signatureVerificationConfigured: ${liveUpdateConfigured}, publicKey: ${JSON.stringify(liveUpdateConfigured ? liveUpdatePublicKey : '')} });\n`
);

// Minify the app's own scripts in the BUILD OUTPUT only (the source files stay readable).
// Top-level names are not mangled, so inline onclick="..." handlers keep working; function names are kept.
// sw.js and the already-minified vendor/ libraries are left untouched. Skip with: node scripts/build-web.js --no-minify
const minifyTargets = [
  'app.js', 'theme-adapter.js', 'khata.js', 'bank-statement.js', 'personal-expenses.js', 'harvest-flow.js', 'seed-grain.js', 'engine.js', 'price-book.js', 'input-purchases.js', 'partner-reconciliation.js', 'farm-knowledge-data.js', 'farm-knowledge.js', 'climate-timing.js', 'farm-operations.js', 'livestock-core.js', 'livestock-intelligence.js', 'livestock.js', 'farm-advisor.js', 'ai-crop-engine.js',
  'crop-tracker.js', 'plans-v2.js', 'settings.js', 'cloud-merge.js', 'cloud-sync.js', 'lazy-libs.js', 'a11y.js'
];

async function minifyOutput() {
  if (process.argv.includes('--no-minify')) return console.log('Minification skipped (--no-minify)');
  const { minify } = require('terser');
  let before = 0, after = 0;
  for (const file of minifyTargets) {
    const target = path.join(outDir, file);
    if (!fs.existsSync(target)) continue;
    const code = fs.readFileSync(target, 'utf8');
    const result = await minify(code, {
      compress: { passes: 2 },
      mangle: { keep_fnames: true },
      format: { comments: false },
      keep_fnames: true
    });
    if (!result.code) throw new Error('Minifier produced no output for ' + file);
    fs.writeFileSync(target, result.code);
    before += Buffer.byteLength(code); after += Buffer.byteLength(result.code);
  }
  console.log(`Minified app scripts: ${(before / 1024).toFixed(0)} KB -> ${(after / 1024).toFixed(0)} KB`);
}

minifyOutput().then(() => {
  console.log(`Built Capacitor web assets in ${outDir}`);
}).catch(err => {
  console.error('Build failed:', err && err.message || err);
  process.exit(1);
});
