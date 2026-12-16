// ================================================================
// VILLICUS — settings.js
// Farm identity, region, currency, location, weather coordinates, and cloud sync
// All stored in localStorage under 'afm_settings' for installed-user compatibility.
// ================================================================

const FARM_SETTINGS = (() => {

  const STORAGE_KEY = 'afm_settings';
  const APP_BRAND = 'Villicus';
  const CURRENCIES = ['PKR','USD','INR','AED','SAR','QAR','KWD','BHD','OMR','GBP','EUR','CHF','CAD','AUD','NZD','BDT','LKR','JPY','CNY','SGD','HKD','THB','MYR','IDR','PHP','KRW','VND','ZAR','NGN','KES','GHS','EGP','TRY','BRL','MXN'];

  const DEFAULTS = {
    farmName:        'My Farm',
    farmSubtitle:    '',           // e.g. "North Block · Lahore"
    ownerName:       'Farm Owner',
    locationName:    '',           // Human-readable location label for weather display
    latitude:        null,
    longitude:       null,
    currency:        'PKR',
    agronomyRegion:  'south-punjab',
    knowledgeRegionId:'PK-PB-SP',
    waterMode:       '',
    marketCountry:   'Pakistan',
    marketRegion:    '',
    yieldUnit:       'Maund',
    salineWaterMode: false,        // Adds a water-quality review reminder; no blend rate is inferred
    season:          '',           // overrides S.season when set
    setupDone:       false,
  };

  function inferKnowledgeRegion(s) {
    if((s.agronomyRegion||'south-punjab')!=='other') return 'PK-PB-SP';
    const country=String(s.marketCountry||'Pakistan'), area=String(s.marketRegion||s.locationName||'').toLowerCase();
    if(country==='Pakistan') return /south\s*punjab|taunsa|dera ghazi khan|d\.?\s*g\.?\s*khan|multan|rajanpur|layyah|bahawalpur/.test(area)?'PK-PB-SP':'PK';
    if(country==='India') {
      if(/punjab/.test(area)) return 'IN-PB';
      if(/gujarat/.test(area)) return 'IN-GJ';
      if(/maharashtra|nashik/.test(area)) return 'IN-MH';
      if(/haryana|karnal/.test(area)) return 'IN-HR';
      if(/tamil/.test(area)) return 'IN-TN';
      return 'IN';
    }
    return 'global';
  }

  function regionChoices() {
    const rows=typeof FARM_KB!=='undefined'?(FARM_KB.DATA.regions||[]).filter(r=>r.id!=='region-template'):[];
    return rows.sort((a,b)=>Number(b.id==='PK-PB-SP')-Number(a.id==='PK-PB-SP'));
  }

  function removeLegacyAiKeys(value) {
    const clean=Object.assign({}, value||{});
    delete clean.aiApiKey;
    delete clean.anthropicKey;
    return clean;
  }

  function countryNameForCode(code) {
    return ({PK:'Pakistan',IN:'India',US:'United States',CA:'Canada',AU:'Australia',AE:'United Arab Emirates',GB:'United Kingdom'})[code]||'';
  }

  function onKnowledgeRegionChange() {
    const id=document.getElementById('st-agronomy-region')?.value;
    const region=regionChoices().find(r=>r.id===id);
    const name=countryNameForCode(region?.country);
    const country=document.getElementById('st-market-country');
    if(name&&country&&[...country.options].some(o=>o.value===name)) country.value=name;
    const note=document.getElementById('st-region-evidence-note');
    if(note) note.textContent=region?`${region.name} · ${String(region.status||'reference_only').replace(/_/g,' ')}. Regional references do not become local instructions without validation.`:'Select a region to scope available guidance.';
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const stored = JSON.parse(raw);
        const safeStored = removeLegacyAiKeys(stored);
        const merged = Object.assign({}, DEFAULTS, safeStored);
        if (merged.currency === 'Rs') merged.currency = 'PKR'; // Same stored values; update only the display label.
        if(!safeStored.knowledgeRegionId) merged.knowledgeRegionId=inferKnowledgeRegion(merged);
        if(Object.prototype.hasOwnProperty.call(stored,'aiApiKey')||Object.prototype.hasOwnProperty.call(stored,'anthropicKey')) {
          try { localStorage.setItem(STORAGE_KEY,JSON.stringify(merged)); } catch(e) { typeof afmLogHandled === 'function' && afmLogHandled('settings:remove-legacy-ai-keys', e); }
        }
        return merged;
      }
    } catch(e) { typeof afmLogHandled === 'function' && afmLogHandled('settings:load', e); }
    return Object.assign({}, DEFAULTS);
  }

  function save(settings) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(removeLegacyAiKeys(settings)));
    } catch(e) {
      console.warn('[settings] save failed:', e);
    }
  }

  let _settings = load();

  const APPEARANCE_KEY = 'villicus_appearance_v1';
  function loadAppearance() {
    try {
      const value = JSON.parse(localStorage.getItem(APPEARANCE_KEY) || '{}');
      return {
        theme: ['dark', 'light', 'system'].includes(value.theme) ? value.theme : 'dark',
        accent: ['field', 'sky', 'harvest'].includes(value.accent) ? value.accent : 'field'
      };
    } catch(e) { return { theme: 'dark', accent: 'field' }; }
  }
  let _appearance = loadAppearance();

  function persistAppearance() {
    try { localStorage.setItem(APPEARANCE_KEY, JSON.stringify(_appearance)); } catch(e) { /* non-critical: ignored */ }
  }

  function applyAppearance() {
    if(typeof document === 'undefined') return;
    const root = document.documentElement;
    const systemDark = !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const theme = _appearance.theme === 'system' ? (systemDark ? 'dark' : 'light') : _appearance.theme;
    root.dataset.themePreference = _appearance.theme;
    root.dataset.theme = theme;
    root.dataset.accent = _appearance.accent;
    root.style.colorScheme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if(meta) meta.content = theme === 'dark' ? '#071510' : '#eef4f0';
    const button = document.getElementById('theme-toggle');
    if(button) {
      const target = theme === 'dark' ? 'light' : 'dark';
      button.setAttribute('aria-label', `Switch to ${target} appearance`);
      button.title = `Switch to ${target} appearance`;
      button.innerHTML = theme === 'dark'
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.2A8.6 8.6 0 019.8 3.5 8.8 8.8 0 1020.5 14.2Z"/></svg>';
    }
    document.querySelectorAll('[data-appearance-theme]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.appearanceTheme === _appearance.theme)));
    document.querySelectorAll('[data-appearance-accent]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.appearanceAccent === _appearance.accent)));
    if(window.AFM_THEME_ADAPTER) window.AFM_THEME_ADAPTER.refresh();
  }

  function setThemePreference(theme) {
    if(!['dark', 'light', 'system'].includes(theme)) return;
    _appearance.theme = theme;
    persistAppearance();
    applyAppearance();
  }

  function toggleTheme() {
    const current = document.documentElement.dataset.theme || 'dark';
    setThemePreference(current === 'dark' ? 'light' : 'dark');
  }

  function setAccent(accent) {
    if(!['field', 'sky', 'harvest'].includes(accent)) return;
    _appearance.accent = accent;
    persistAppearance();
    applyAppearance();
  }

  if(typeof window !== 'undefined' && window.matchMedia) {
    const colorMode = window.matchMedia('(prefers-color-scheme: dark)');
    const updateSystemTheme = () => { if(_appearance.theme === 'system') applyAppearance(); };
    if(colorMode.addEventListener) colorMode.addEventListener('change', updateSystemTheme);
    else if(colorMode.addListener) colorMode.addListener(updateSystemTheme);
  }
  applyAppearance();

  function get(key) {
    return key ? _settings[key] : Object.assign({}, _settings);
  }

  function defaultWaterMode() {
    if(['irrigated','barani'].includes(_settings.waterMode)) return _settings.waterMode;
    return typeof S!=='undefined'&&S.advisor?.mode==='barani'?'barani':'irrigated';
  }

  function set(key, value) {
    _settings[key] = value;
    save(_settings);
    applyToDOM();
    notifySettingsChanged([key]);
  }

  function setAll(obj) {
    Object.assign(_settings, obj);
    save(_settings);
    applyToDOM();
    notifySettingsChanged(Object.keys(obj || {}));
  }

  function notifySettingsChanged(keys) {
    const relevant = ['farmName','farmSubtitle','ownerName','locationName','latitude','longitude','currency','season','agronomyRegion','knowledgeRegionId','marketCountry','marketRegion','waterMode'];
    if(!keys.some(k => relevant.includes(k))) return;
    if(typeof AFM_CLOUD !== 'undefined' && typeof S !== 'undefined') AFM_CLOUD.scheduleSync();
    if(keys.some(k => ['currency','marketCountry','marketRegion','agronomyRegion','knowledgeRegionId','locationName','waterMode'].includes(k))) {
      if(typeof MARKET_INTEL !== 'undefined') {
        MARKET_INTEL.invalidateCache();
        if(typeof renderDash === 'function') MARKET_INTEL.renderDashStrip();
        if(document.getElementById('page-market')?.classList.contains('active')) MARKET_INTEL.renderFullPage();
      }
      if(typeof renderCropSuggestions === 'function') renderCropSuggestions('kharif');
      if(typeof renderMandiPrices === 'function' && document.getElementById('mandi-list')) renderMandiPrices();
      if(typeof renderPlanner === 'function' && document.getElementById('planner-wrap')) renderPlanner();
      if(typeof renderDash === 'function') renderDash();
      if(typeof renderLedger === 'function' && document.getElementById('ledger-list')) renderLedger();
      if(typeof renderSettlementPage === 'function' && document.getElementById('settlement-page')) renderSettlementPage();
      if(typeof CROP_TRACKER !== 'undefined') {
        CROP_TRACKER.renderDashStrip();
        if(document.getElementById('page-tracker')?.classList.contains('active')) CROP_TRACKER.renderTrackerPage();
      }
      if(typeof FARM_ADVISOR!=='undefined') FARM_ADVISOR.renderIntelligencePage();
      if(typeof ENGINE!=='undefined') ENGINE.recompute();
      if(typeof renderCropCalendar==='function'&&document.getElementById('page-calendar')?.classList.contains('active')) renderCropCalendar();
    }
  }

  // ── Apply identity to visible DOM elements ──────────────────────
  function applyToDOM() {
    const name = _settings.farmName || 'My Farm';
    const sub  = _settings.farmSubtitle || _settings.locationName || name;

    // App title
    const appNameEl = document.querySelector('.app-name');
    if (appNameEl) appNameEl.innerHTML = 'Villi<span>cus</span>';

    // Header subtitle
    const subEl = document.querySelector('.hdr-sub');
    if (subEl) subEl.textContent = sub || 'My Farm';

    // Page title
    document.title = `${APP_BRAND} · ${name}`;

    // Install banner text
    const bannerText = document.getElementById('install-banner-text');
    if (bannerText) bannerText.textContent = '📲 Install ' + APP_BRAND + ' for offline use';

    // Weather location label
    const wxLocEl = document.getElementById('wx-location-label');
    if (wxLocEl) wxLocEl.textContent = _settings.locationName || 'Farm Location';

    const wxForecastTitle = document.querySelector('.wx-forecast-title');
    if (wxForecastTitle) wxForecastTitle.textContent = '7-Day Outlook — ' + (_settings.locationName || 'Farm Location');
    applyCurrencyLabelText(document.body);
    if(!window._fasorixCurrencyObserver && document.body) {
      window._fasorixCurrencyObserver = new MutationObserver(records => records.forEach(record => {
        record.addedNodes.forEach(node => applyCurrencyLabelText(node));
        if(record.type === 'characterData') applyCurrencyLabelText(record.target);
      }));
      window._fasorixCurrencyObserver.observe(document.body, {childList:true,subtree:true,characterData:true});
    }
  }

  function applyCurrencyLabelText(root) {
    if(!root) return;
    const label = String(_settings.currency || 'PKR');
    const labelSelector = 'label,th,.fl,.cdl,.fsl,.hr-stat-lbl,.settings-card-title,.stat-val,.dsr-amt,.hr-badge-cost,[data-currency-label]';
    if(root.nodeType === 3) {
      const parent = root.parentElement;
      if(parent && parent.closest(labelSelector) && !parent.closest('script,style,textarea,input,code,pre,[data-preserve-currency-label]')) {
        const source = root.__fasorixCurrencySource || root.nodeValue;
        if(/\bRs\b/.test(source)) {
          root.__fasorixCurrencySource = source;
          const next = source.replace(/\bRs\b/g,label);
          if(root.nodeValue !== next) root.nodeValue = next;
        } else if(root.__fasorixCurrencySource) {
          root.nodeValue = source;
          delete root.__fasorixCurrencySource;
        }
      }
      return;
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let node;
    while((node = walker.nextNode())) {
      const parent = node.parentElement;
      if(!parent || !parent.closest(labelSelector) || parent.closest('script,style,textarea,input,code,pre,[data-preserve-currency-label]')) continue;
      if(/\bRs\b/.test(node.__fasorixCurrencySource || node.nodeValue) || node.__fasorixCurrencySource) nodes.push(node);
    }
    nodes.forEach(n => {
      const source = n.__fasorixCurrencySource || n.nodeValue;
      if(/\bRs\b/.test(source)) {
        n.__fasorixCurrencySource = source;
        const next = source.replace(/\bRs\b/g,label);
        if(n.nodeValue !== next) n.nodeValue = next;
      } else if(n.__fasorixCurrencySource) {
        n.nodeValue = source;
        delete n.__fasorixCurrencySource;
      }
    });
    if(root.querySelectorAll) root.querySelectorAll('[placeholder],[title],[aria-label]').forEach(el => {
      if(el.closest('script,style,textarea,input,code,pre,[data-preserve-currency-label]')) return;
      el.__fasorixCurrencyAttrs = el.__fasorixCurrencyAttrs || {};
      ['placeholder','title','aria-label'].forEach(attr => {
        const current=el.getAttribute(attr);
        const source=el.__fasorixCurrencyAttrs[attr] || current;
        if(source && /\bRs\b/.test(source)) {
          el.__fasorixCurrencyAttrs[attr] = source;
          el.setAttribute(attr,source.replace(/\bRs\b/g,label));
        }
      });
    });
  }

  // ── Geocode a place name → {lat, lon, displayName} via Nominatim (free, no key) ──
  async function geocodeName(query) {
    try {
      const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=3&addressdetails=1`;
      const res = await fetch(url, { headers: { 'Accept-Language': 'en', 'User-Agent': 'FarmManagerPWA/1.0' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      return data.map(r => ({
        lat:         parseFloat(r.lat),
        lon:         parseFloat(r.lon),
        displayName: r.display_name.split(',').slice(0,3).join(', '),
      }));
    } catch(e) {
      console.warn('[settings] geocode failed:', e);
      return [];
    }
  }

  // ── Get device GPS coordinates ──────────────────────────────────
  function detectGPS() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) { reject(new Error('Geolocation not supported')); return; }
      navigator.geolocation.getCurrentPosition(
        pos => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
        err => reject(err),
        { enableHighAccuracy: false, timeout: 8000 }
      );
    });
  }

  // ── Reverse geocode lat/lon → place name ──────────────────────────
  async function reverseGeocode(lat, lon) {
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&zoom=10&addressdetails=1`;
      const res = await fetch(url, { headers: { 'Accept-Language': 'en', 'User-Agent': 'FarmManagerPWA/1.0' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const a = data.address || {};
      const name = a.village || a.town || a.city || a.county || a.state || 'Your Location';
      const state = a.state || '';
      return name + (state && state !== name ? ', ' + state : '');
    } catch(e) {
      return 'Farm Location';
    }
  }

  // ── Is setup complete? ──────────────────────────────────────────
  function isSetupDone() {
    return !!_settings.setupDone && hasCoordinates(_settings);
  }

  function hasCoordinates(settings) {
    if(!settings || settings.latitude === null || settings.latitude === '' || settings.longitude === null || settings.longitude === '') return false;
    const latitude = Number(settings.latitude), longitude = Number(settings.longitude);
    return Number.isFinite(latitude) && Number.isFinite(longitude)
      && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
  }

  // ── Build weather URL dynamically from settings ─────────────────
  function buildWeatherURL() {
    if(_settings.latitude===null||_settings.latitude===''||_settings.longitude===null||_settings.longitude==='') return '';
    const lat = Number(_settings.latitude), lon = Number(_settings.longitude);
    if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat < -90||lat > 90||lon < -180||lon > 180) return '';
    return `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&current=temperature_2m,relative_humidity_2m,apparent_temperature,` +
      `precipitation,weather_code,wind_speed_10m,wind_direction_10m,uv_index` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,` +
      `precipitation_sum,wind_speed_10m_max,uv_index_max,precipitation_probability_max` +
      `&timezone=auto&forecast_days=7`;
  }

  // ── Render settings page ────────────────────────────────────────
  function renderSettingsPage() {
    const el = document.getElementById('settings-page-body');
    if (!el) return;

    const s = _settings;
    const appearance = _appearance;
    const hasCoords = hasCoordinates(s);
    const waterMode = defaultWaterMode();

    el.innerHTML = `
      <div class="settings-card settings-navigation-card">
        <div class="settings-card-title">⚙️ All settings</div>
        <div style="font-size:12px;color:var(--g4);line-height:1.5;margin-bottom:10px">Farm profile, location, appearance and cloud configuration are here. Related data tools remain grouped in their work areas.</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn-s" onclick="showPage('datasync')">Backup &amp; Data Sync</button>
          <button class="btn-s" onclick="showPage('mgmt')">Farm Data &amp; Units</button>
          <button class="btn-s" onclick="showPage('bank-statement')">Bank Accounts</button>
        </div>
      </div>
      <div class="settings-card" id="st-app-updates">
        <div class="settings-card-title">⬆ App updates</div>
        <div style="font-size:12px;color:var(--g4);line-height:1.5;margin-bottom:10px">Check for signed web-layer updates. They install inside the app; native/plugin changes still require a new APK. Updates are optional and the app continues to work offline.</div>
        <div id="afm-app-update-controls"></div>
      </div>
      <!-- Appearance -->
      <div class="settings-card appearance-card" id="st-appearance">
        <div class="settings-card-title">✦ Appearance</div>
        <div class="appearance-label">Theme</div>
        <div class="appearance-choices" role="group" aria-label="App appearance">
          <button class="appearance-choice" data-appearance-theme="system" aria-pressed="${appearance.theme==='system'}" onclick="FARM_SETTINGS.setThemePreference('system')"><span class="appearance-choice-icon">◐</span>System</button>
          <button class="appearance-choice" data-appearance-theme="dark" aria-pressed="${appearance.theme==='dark'}" onclick="FARM_SETTINGS.setThemePreference('dark')"><span class="appearance-choice-icon">☾</span>Night</button>
          <button class="appearance-choice" data-appearance-theme="light" aria-pressed="${appearance.theme==='light'}" onclick="FARM_SETTINGS.setThemePreference('light')"><span class="appearance-choice-icon">☼</span>Day</button>
        </div>
        <div class="appearance-label" style="margin-top:14px">Accent color</div>
        <div class="accent-choices" role="group" aria-label="Accent color">
          <button class="accent-choice accent-field" data-appearance-accent="field" aria-pressed="${appearance.accent==='field'}" onclick="FARM_SETTINGS.setAccent('field')"><span></span>Field</button>
          <button class="accent-choice accent-sky" data-appearance-accent="sky" aria-pressed="${appearance.accent==='sky'}" onclick="FARM_SETTINGS.setAccent('sky')"><span></span>Sky</button>
          <button class="accent-choice accent-harvest" data-appearance-accent="harvest" aria-pressed="${appearance.accent==='harvest'}" onclick="FARM_SETTINGS.setAccent('harvest')"><span></span>Harvest</button>
        </div>
        <div class="appearance-note">Your visual preferences stay on this device and do not alter farm records.</div>
      </div>

      <!-- Farm Identity -->
      <div class="settings-card" id="st-identity">
        <div class="settings-card-title">🏡 Farm Identity</div>
        <div class="fg">
          <label class="fl">Farm Name</label>
          <input class="fi" id="st-farmname" value="${esc(s.farmName)}" placeholder="e.g. Khan Farms, Green Valley">
        </div>
        <div class="fg">
          <label class="fl">Location Label <span style="font-size:12px;color:var(--g4)">(shown in header)</span></label>
          <input class="fi" id="st-subtitle" value="${esc(s.farmSubtitle || s.locationName)}" placeholder="e.g. Town, region">
        </div>
        <div class="fg">
          <label class="fl">Your Name / Owner</label>
          <input class="fi" id="st-ownername" value="${esc(s.ownerName)}" placeholder="Your name">
        </div>
        <div class="fg">
          <label class="fl">Season Label <span style="font-size:12px;color:var(--g4)">(leave blank = automatic)</span></label>
          <input class="fi" id="st-season" value="${esc(s.season || '')}" placeholder="Automatic: ${esc(typeof afmDefaultSeason === 'function' ? afmDefaultSeason() : 'Kharif / Rabi')}">
        </div>
        <div class="fg">
          <label class="fl">Currency</label>
          <select class="fsel" id="st-currency">${CURRENCIES.map(c=>`<option value="${c}" ${s.currency===c?'selected':''}>${c}</option>`).join('')}${CURRENCIES.includes(s.currency)?'':`<option value="${esc(s.currency)}" selected>${esc(s.currency)}</option>`}</select>
          <div style="font-size:12px;color:var(--g4);margin-top:4px">This changes the label shown with amounts. Existing numbers are not converted.</div>
        </div>
        <div class="fg">
          <label class="fl">Agronomy Region</label>
          <select class="fsel" id="st-agronomy-region" onchange="FARM_SETTINGS.onKnowledgeRegionChange()">${regionChoices().map(r=>`<option value="${esc(r.id)}" ${s.knowledgeRegionId===r.id?'selected':''}>${esc(r.name)} · ${esc(String(r.status||'reference_only').replace(/_/g,' '))}</option>`).join('')}</select>
          <div id="st-region-evidence-note" style="font-size:12px;color:var(--g4);margin-top:4px">Guidance is filtered to this region; evidence status and transfer limits remain visible on each advisory.</div>
        </div>
        <div class="fg">
          <label class="fl" for="st-water-mode">Default water access for crop planning</label>
          <select class="fsel" id="st-water-mode"><option value="irrigated" ${waterMode==='irrigated'?'selected':''}>Irrigated · canal / tubewell</option><option value="barani" ${waterMode==='barani'?'selected':''}>Rain-fed</option></select>
          <div style="font-size:12px;color:var(--g4);margin-top:4px">Used by Farm Intelligence and crop planning. A crop plan still needs checking against this field’s actual water access.</div>
        </div>
        <div class="fg">
          <label class="fl">Market Country</label>
          <select class="fsel" id="st-market-country">${['Pakistan','India','United States','Canada','Australia','United Arab Emirates','United Kingdom','Other'].map(c=>`<option ${s.marketCountry===c?'selected':''}>${c}</option>`).join('')}</select>
        </div>
        <div class="fg">
          <label class="fl">Market Area</label>
          <input class="fi" id="st-market-region" value="${esc(s.marketRegion || s.locationName)}" placeholder="City, district, or market area">
        </div>
        <button class="btn-p mt8" onclick="FARM_SETTINGS.saveIdentity()">💾 Save Identity</button>
      </div>

      <!-- Location / Weather -->
      <div class="settings-card" id="st-location">
        <div class="settings-card-title">📍 Farm Location &amp; Weather</div>
        <div style="font-size:12px;color:var(--g4);margin-bottom:10px;line-height:1.5">
          Your coordinates are used for live weather from Open-Meteo (free, no account needed).
          Tip: GPS detect is fastest.
        </div>

        ${hasCoords ? `<div style="background:var(--gp);border-radius:8px;padding:9px 12px;margin-bottom:10px;font-size:12px;color:var(--gm);font-weight:600">
          ✅ Current: ${esc(s.locationName || 'Set')} (${Number(s.latitude).toFixed(4)}°, ${Number(s.longitude).toFixed(4)}°)
        </div>` : `<div style="background:var(--al);border-radius:8px;padding:9px 12px;margin-bottom:10px;font-size:12px;color:#856404">
          ⚠️ Location not set — weather will use default coordinates
        </div>`}

        <button class="btn-p" style="width:100%;margin-bottom:8px" onclick="FARM_SETTINGS.detectAndSetGPS()">
          📡 Auto-Detect GPS Location
        </button>

        <div style="font-size:12px;color:var(--g4);text-align:center;margin-bottom:8px">— or search manually —</div>

        <div style="display:flex;gap:8px;margin-bottom:8px">
          <input class="fi" id="st-location-search" placeholder="Type city / village name..." style="flex:1">
          <button class="btn-s" style="white-space:nowrap" onclick="FARM_SETTINGS.searchLocation()">Search</button>
        </div>
        <div id="st-location-results"></div>

        <div class="frow" style="margin-top:8px">
          <div class="fg"><label class="fl">Latitude</label><input class="fi" id="st-lat" type="number" step="0.0001" value="${s.latitude??''}" placeholder="e.g. 30.1234"></div>
          <div class="fg"><label class="fl">Longitude</label><input class="fi" id="st-lon" type="number" step="0.0001" value="${s.longitude??''}" placeholder="e.g. 71.1234"></div>
        </div>
        <div class="fg"><label class="fl">Location Name <span style="font-size:12px;color:var(--g4)">(for weather display)</span></label><input class="fi" id="st-locname" value="${esc(s.locationName)}" placeholder="e.g. Town, region"></div>

        <div class="fg" style="margin-top:6px">
          <label style="display:flex;align-items:center;gap:10px;cursor:pointer;font-size:13px">
            <input type="checkbox" id="st-saline" ${s.salineWaterMode?'checked':''} style="width:16px;height:16px;accent-color:var(--bl)">
            <span><strong>Flag irrigation-water quality for review</strong><br><span style="font-size:12px;color:var(--g4)">Shows a reminder to review current water tests and local guidance on rice cycles; it does not calculate a blending rate</span></span>
          </label>
        </div>

        <button class="btn-p mt8" onclick="FARM_SETTINGS.saveLocation()">💾 Save Location</button>
      </div>

      <!-- In-house intelligence -->
      <div class="settings-card" id="st-intelligence">
        <div class="settings-card-title">🧭 Farm Intelligence</div>
        <div style="font-size:12px;color:var(--g4);line-height:1.6">The advisor combines your crop cycles and field records with this region's sourced knowledge, soil texture and salinity notes, available weather, and prices you enter in Local Market. Evidence status and transfer limits stay visible. Use the selected field's actual soil and water tests for input decisions; the app does not infer a fertilizer recipe from a generic soil label.</div>
      </div>

      <!-- Farm Intelligence knowledge data -->
      <div class="settings-card" id="st-knowledge">
        <div class="settings-card-title">📚 Farm Intelligence knowledge data</div>
        <div style="font-size:12px;color:var(--g4);line-height:1.5;margin-bottom:10px">Check for a newer reference database or import a trusted JSON update. Your farm records are stored separately from this shared agronomy knowledge.</div>
        <div id="farm-knowledge-update-settings"></div>
        <div class="settings-card" style="margin:10px 0 0;padding:11px;background:var(--glass)">
          <div style="font-size:13px;font-weight:700;margin-bottom:5px">Priority-region source desk</div>
          <div style="font-size:12px;color:var(--g4);line-height:1.55;margin-bottom:9px">For South Punjab, look first for the crop, district, growth stage and publication date. The Department's province-wide feed and social channels can include advice for other districts. Video and social posts are discovery leads; confirm consequential decisions against a current official bulletin, research source or local extension officer.</div>
          <div style="display:flex;gap:7px;flex-wrap:wrap">
            <a class="btn-s" href="https://agripunjab.gov.pk/crop_advisory" target="_blank" rel="noopener">Punjab crop advisories</a>
            <a class="btn-s" href="https://agripunjab.gov.pk/pw_alerts" target="_blank" rel="noopener">Pest alerts</a>
            <a class="btn-s" href="https://agripunjab.gov.pk/pw_forecast" target="_blank" rel="noopener">Weekly pest forecasts</a>
            <a class="btn-s" href="https://agripunjab.gov.pk/press-releases" target="_blank" rel="noopener">Latest department releases</a>
            <a class="btn-s" href="https://agripunjab.gov.pk/agri-feature" target="_blank" rel="noopener">Dated crop features</a>
            <a class="btn-s" href="https://agriculturesouthpunjab.gop.pk/" target="_blank" rel="noopener">South Punjab Agriculture</a>
            <a class="btn-s" href="https://agripunjab.gov.pk/node/9347" target="_blank" rel="noopener">District pest-warning offices</a>
            <a class="btn-s" href="https://www.youtube.com/channel/UCC7bbbeK2lKUvhp8tGVU9MQ" target="_blank" rel="noopener">Zaratnama Punjab · YouTube</a>
            <a class="btn-s" href="https://agripunjab.punjab.gov.pk/dgai-services" target="_blank" rel="noopener">Official social &amp; WhatsApp channels</a>
          </div>
        </div>
      </div>

      <!-- Accounts and Cloud Sync -->
      <div class="settings-card" id="st-cloud">
        <div class="settings-card-title">☁️ Cloud Account &amp; Farms</div>
        <div class="cloud-settings-intro">Sign in to sync this device with a farm. Cloud connection details are managed by the app; never enter a Supabase admin or service-role key here. Local records remain available offline.</div>
        <div id="afm-cloud-status" class="cloud-status-message" aria-live="polite">Checking account…</div>
        <div class="cloud-auth-fields" id="afm-cloud-auth-fields">
          <div class="fg"><label class="fl" for="st-cloud-email">Email</label><input class="fi" type="email" id="st-cloud-email" placeholder="you@example.com" autocomplete="username"></div>
          <div class="fg"><label class="fl" for="st-cloud-password">Password</label><input class="fi" type="password" id="st-cloud-password" placeholder="Password" autocomplete="current-password"></div>
        </div>
        <div class="cloud-auth-actions">
          <button class="btn-p" id="afm-cloud-sign-in" onclick="AFM_CLOUD.signIn()">Sign in</button>
          <button class="btn-s" id="afm-cloud-sign-up" onclick="AFM_CLOUD.signUp()">Create account</button>
          <button class="btn-s" id="afm-cloud-sync-now" onclick="AFM_CLOUD.syncNow()">Sync now</button>
          <button class="btn-s" id="afm-cloud-sign-out" onclick="AFM_CLOUD.signOut()">Sign out</button>
        </div>
        <div id="afm-cloud-farms" style="margin-top:10px"></div>
        <div id="afm-cloud-conflict" style="margin-top:8px"></div>
      </div>

      <!-- Setup Status -->
      <div class="settings-card" id="st-status" style="background:${isSetupDone() ? 'var(--gp)' : 'var(--al)'}">
        <div style="font-size:14px;font-weight:700;color:${isSetupDone() ? 'var(--gm)' : '#856404'}">
          ${isSetupDone() ? '✅ Setup Complete' : '⚠️ Setup Incomplete'}
        </div>
        <div style="font-size:12px;margin-top:4px;color:${isSetupDone() ? 'var(--gd)' : '#a05e00'}">
          ${isSetupDone()
            ? `Farm: ${esc(s.farmName)} · Location: ${esc(s.locationName)} · Intelligence: in-house crop knowledge`
            : 'Set farm name and location to complete setup.'}
        </div>
      </div>
    `;

    if (typeof AFM_CLOUD !== 'undefined') AFM_CLOUD.renderControls();
    if (typeof FARM_ADVISOR !== 'undefined') FARM_ADVISOR.renderKnowledgeSettings();
    if (typeof FARM_APP_UPDATES !== 'undefined') FARM_APP_UPDATES.render();
  }

  function esc(str) {
    if (!str) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  }

  // ── Action: GPS detect ─────────────────────────────────────────
  async function detectAndSetGPS() {
    const btn = document.querySelector('[onclick="FARM_SETTINGS.detectAndSetGPS()"]');
    if (btn) btn.textContent = '📡 Detecting…';
    try {
      const pos = await detectGPS();
      const name = await reverseGeocode(pos.lat, pos.lon);

      // Fill in fields
      const latEl = document.getElementById('st-lat');
      const lonEl = document.getElementById('st-lon');
      const nameEl = document.getElementById('st-locname');
      const subEl = document.getElementById('st-subtitle');
      if (latEl) latEl.value = pos.lat.toFixed(6);
      if (lonEl) lonEl.value = pos.lon.toFixed(6);
      if (nameEl) nameEl.value = name;
      if (subEl && !subEl.value) subEl.value = name;

      if (btn) btn.textContent = '✅ Location Detected';
      if (typeof toast === 'function') toast('📍 Location detected: ' + name);
    } catch(e) {
      if (btn) btn.textContent = '📡 Auto-Detect GPS Location';
      if (typeof toast === 'function') toast('⚠️ GPS failed: ' + (e.message || 'Permission denied'));
    }
  }

  // ── Action: search location ─────────────────────────────────────
  async function searchLocation() {
    const query = document.getElementById('st-location-search')?.value?.trim();
    if (!query) { if (typeof toast === 'function') toast('⚠️ Enter a location name'); return; }
    if (typeof toast === 'function') toast('🔍 Searching…');
    const results = await geocodeName(query);
    const resEl = document.getElementById('st-location-results');
    if (!resEl) return;
    if (!results.length) {
      resEl.innerHTML = '<div style="font-size:12px;color:var(--rd);padding:6px 0">No results found. Try a different name.</div>';
      return;
    }
    resEl.innerHTML = results.map((r, i) => `
      <div style="display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--g1);cursor:pointer" onclick="FARM_SETTINGS.selectGeoResult(${Number(r.lat) || 0}, ${Number(r.lon) || 0}, ${jsq(r.displayName)})">
        <div style="font-size:20px">📍</div>
        <div>
          <div style="font-size:13px;font-weight:600">${esc(r.displayName)}</div>
          <div style="font-size:12px;color:var(--g4)">${r.lat.toFixed(4)}°N, ${r.lon.toFixed(4)}°E</div>
        </div>
      </div>`).join('');
  }

  function selectGeoResult(lat, lon, displayName) {
    const latEl = document.getElementById('st-lat');
    const lonEl = document.getElementById('st-lon');
    const nameEl = document.getElementById('st-locname');
    const subEl = document.getElementById('st-subtitle');
    if (latEl) latEl.value = lat;
    if (lonEl) lonEl.value = lon;
    if (nameEl) nameEl.value = displayName;
    if (subEl && !subEl.value) subEl.value = displayName;
    const resEl = document.getElementById('st-location-results');
    if (resEl) resEl.innerHTML = `<div style="background:var(--gp);border-radius:8px;padding:8px 12px;font-size:12px;color:var(--gm);margin-top:4px">✅ Selected: ${esc(displayName)}</div>`;
    if (typeof toast === 'function') toast('📍 Selected: ' + displayName);
  }

  // ── Action: save identity ───────────────────────────────────────
  function saveIdentity() {
    const farmName  = document.getElementById('st-farmname')?.value?.trim() || '';
    const sub       = document.getElementById('st-subtitle')?.value?.trim() || '';
    const ownerName = document.getElementById('st-ownername')?.value?.trim() || '';
    const season    = document.getElementById('st-season')?.value?.trim() || '';
    const currency  = document.getElementById('st-currency')?.value?.trim() || 'PKR';
    const knowledgeRegionId = document.getElementById('st-agronomy-region')?.value || 'PK-PB-SP';
    const agronomyRegion = knowledgeRegionId.startsWith('PK-PB-SP') ? 'south-punjab' : 'other';
    const marketCountry = document.getElementById('st-market-country')?.value || 'Pakistan';
    const marketRegion = document.getElementById('st-market-region')?.value?.trim() || '';

    if (!farmName) { if (typeof toast === 'function') toast('⚠️ Enter farm name'); return; }

    // A blank season clears any manual override, so the label follows the calendar again
    const waterMode = document.getElementById('st-water-mode')?.value === 'barani' ? 'barani' : 'irrigated';
    setAll({ farmName, farmSubtitle: sub, ownerName, season, currency, agronomyRegion, knowledgeRegionId, marketCountry, marketRegion, waterMode });

    if (typeof S !== 'undefined') S.season = season || (typeof afmDefaultSeason === 'function' ? afmDefaultSeason() : S.season);

    applyToDOM();
    if (typeof toast === 'function') toast('✅ Farm identity saved');
    renderSettingsPage();
  }

  // ── Action: save location ───────────────────────────────────────
  function saveLocation() {
    const lat = parseFloat(document.getElementById('st-lat')?.value);
    const lon = parseFloat(document.getElementById('st-lon')?.value);
    const locName = document.getElementById('st-locname')?.value?.trim() || '';
    const subtitle = document.getElementById('st-subtitle')?.value?.trim() || '';
    const saline = document.getElementById('st-saline')?.checked || false;

    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      if (typeof toast === 'function') toast('⚠️ Enter valid coordinates or use GPS detect');
      return;
    }

    setAll({
      latitude:        lat,
      longitude:       lon,
      locationName:    locName || subtitle,
      marketRegion:    _settings.marketRegion || locName || subtitle,
      farmSubtitle:    subtitle || locName,
      salineWaterMode: saline,
      setupDone:       true,
    });

    // Invalidate weather cache so new coords are used
    if (typeof window._wxCache !== 'undefined') window._wxCache = null;
    if (typeof window._wxCacheTime !== 'undefined') window._wxCacheTime = 0;

    applyToDOM();
    if (typeof toast === 'function') toast('✅ Location saved — weather will reload');
    renderSettingsPage();
  }

  // ── First-run setup prompt (shown if setup not done) ────────────
  function maybeShowSetupPrompt() {
    if (_settings.setupDone) return;
    // Show a gentle nudge after 2 seconds
    setTimeout(() => {
      const toast_fn = typeof toast === 'function' ? toast : () => {};
      toast_fn('👋 Welcome! Tap ⚙️ Settings to set your farm name and location.');
    }, 2000);
  }

  // Public API
  return {
    get,
    set,
    setAll,
    load,
    save: () => save(_settings),
    toggleTheme,
    setThemePreference,
    setAccent,
    getAppearance: () => Object.assign({}, _appearance),
    applyToDOM,
    buildWeatherURL,
    isSetupDone,
    hasCoordinates,
    detectAndSetGPS,
    searchLocation,
    selectGeoResult,
    saveIdentity,
    onKnowledgeRegionChange,
    saveLocation,
    renderSettingsPage,
    maybeShowSetupPrompt,
  };


})();
