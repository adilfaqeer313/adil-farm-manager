const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('style.css', 'utf8');
const document = new JSDOM(html).window.document;

function contrastRatio(hexA, hexB) {
  const luminance = hex => {
    const rgb = hex.match(/[\da-f]{2}/gi).map(value => parseInt(value, 16) / 255);
    const linear = rgb.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  };
  const a = luminance(hexA), b = luminance(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('static click-only elements expose keyboard button semantics', () => {
  const elements = [...document.querySelectorAll('[onclick]')].filter(el =>
    !['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY'].includes(el.tagName)
    && !(el.tagName === 'A' && el.hasAttribute('href'))
    && !el.classList.contains('modal-overlay') && !el.hasAttribute('data-modal-backdrop')
  );
  assert.ok(elements.length > 0, 'expected static click-only controls to audit');
  assert.deepEqual(elements.filter(el => el.getAttribute('role') !== 'button' || el.getAttribute('tabindex') !== '0'), []);
  const cropTrackerBackdrop = document.getElementById('ct-log-modal');
  assert.equal(cropTrackerBackdrop.hasAttribute('role'), false);
  assert.equal(cropTrackerBackdrop.hasAttribute('tabindex'), false);
});

test('every static form field has a programmatic accessible name', () => {
  const fields = [...document.querySelectorAll('input, select, textarea')].filter(el => el.type !== 'hidden');
  const unlabeled = fields.filter(el => !el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby')
    && !el.hasAttribute('title') && !(el.labels && el.labels.length));
  assert.deepEqual(unlabeled.map(el => el.id || el.outerHTML), []);
});

test('hub cards use the shared vector icon library and unique tools have a work-area home', () => {
  const cards = [...document.querySelectorAll('.erp-hub-card')];
  assert.ok(cards.length > 0);
  for (const card of cards) {
    const use = card.querySelector('.hub-icon use');
    assert.ok(use && document.getElementById(use.getAttribute('href').slice(1)), card.textContent.trim());
    assert.equal(card.querySelector('.hub-icon').getAttribute('aria-hidden'), 'true');
    assert.equal(card.querySelector('.hub-icon').getAttribute('viewBox'), '0 0 24 24');
  }
  assert.equal(document.querySelectorAll('.erp-hub-card[data-icon]').length, 0);
  assert.equal(document.querySelectorAll('#page-dash .dash-tools-disclosure').length, 0);
  assert.ok(document.querySelector('#page-operations [onclick*="openStandaloneMap"]'));
  assert.ok(document.querySelector('#page-operations [onclick*="showPage(\'nb\')"]'));
  assert.ok(document.querySelector('#page-finance [onclick*="cycle-cost-log"]'));
});

test('light Harvest primary button color meets normal-text contrast', () => {
  const match = css.match(/html\[data-theme="light"\]\[data-accent="harvest"\]\s*\{[^}]*--gm:\s*(#[\da-f]{6})/i);
  assert.ok(match, 'light Harvest primary color exists');
  assert.ok(contrastRatio('#ffffff', match[1]) >= 4.5, `white text on ${match[1]} is below 4.5:1`);
  const hoverColor = '#' + match[1].slice(1).match(/[\da-f]{2}/gi)
    .map(value => Math.min(255, Math.round(parseInt(value, 16) * 1.06)).toString(16).padStart(2, '0')).join('');
  assert.ok(contrastRatio('#ffffff', hoverColor) >= 4.5, `hover text on ${hoverColor} is below 4.5:1`);
});

test('legacy shell width and dashboard tool-grid rules are removed', () => {
  assert.doesNotMatch(css, /body\s*\{[^}]*max-width\s*:\s*480px/i);
  assert.doesNotMatch(css, /\.main\s*\{\s*padding-bottom\s*:\s*80px/i);
  assert.doesNotMatch(css, /\.tool-tile|\.tools-grid|\.dash-tools-disclosure/);
});

test('repeated generated styles use shared utility classes', () => {
  const repeated = [
    'font-size:12px;color:var(--g4)', 'margin-top:8px', 'margin-bottom:8px',
    'font-size:12px;color:var(--g4);margin-top:2px', 'color:var(--rd)',
    'font-size:12px;color:var(--g4);margin-top:3px', 'margin-top:6px', 'flex:1',
    'margin-top:7px', 'color:var(--g4)', 'font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:1px',
    'padding:6px 5px;text-align:right', 'margin-top:5px', 'text-align:right', 'font-size:12px',
    'display:flex;justify-content:space-between;gap:8px;align-items:flex-start', 'margin-top:4px',
    'text-align:right;padding:6px 4px;font-size:12px;color:var(--g4)',
    'display:flex;justify-content:space-between;gap:8px', 'color:var(--bl)',
    'font-size:13px;font-weight:600', 'width:18px;height:18px;accent-color:var(--gm)',
    'font-size:36px', 'font-size:14px;margin-top:8px', 'flex:1;min-width:0', 'margin-top:10px',
    'margin-bottom:5px', 'font-size:12px;color:var(--g4);padding:8px 0', 'color:var(--gm)'
  ];
  const sources = [html, ...fs.readdirSync('.').filter(file => file.endsWith('.js')).map(file => fs.readFileSync(file, 'utf8'))];
  for (const source of sources) for (const style of repeated) {
    assert.doesNotMatch(source, new RegExp(`\\bstyle=(['"\\x60])${style.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}\\1`));
  }
  for (const className of ['u-meta', 'u-mt-8', 'u-danger', 'u-row-between', 'u-cell-right']) assert.match(css, new RegExp(`\\.${className}\\s*\\{`));
});
