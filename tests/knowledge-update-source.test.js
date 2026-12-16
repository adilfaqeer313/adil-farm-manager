const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const runtime = fs.readFileSync(path.join(root, 'farm-knowledge.js'), 'utf8');
const builder = fs.readFileSync(path.join(root, 'scripts', 'build-knowledge-runtime.js'), 'utf8');

test('knowledge update endpoints use the current adilfaqeer313 repository', () => {
  const files = [runtime, builder];
  for (const source of files) {
    assert.match(source, /raw\.githubusercontent\.com\/adilfaqeer313\/adil-farm-manager\/main\/knowledge\/crop-intelligence-database\/villicus-crop-knowledge\.json/);
    assert.match(source, /raw\.githubusercontent\.com\/adilfaqeer313\/adil-farm-manager\/main\/knowledge\/crop-intelligence-database\/crop-operation-library\.json/);
    assert.doesNotMatch(source, /raw\.githubusercontent\.com\/adildasti\/adil-farm-manager/);
  }
});
