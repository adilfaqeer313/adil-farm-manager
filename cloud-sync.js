// Villicus shared farm workspaces. Auth tokens remain on this device and never enter backups.
const AFM_CLOUD = (() => {
  // ===== YOUR SUPABASE PROJECT (edit these two lines) =====
  // Both values are public by design (row-level security protects the data).
  // NEVER put the "secret" or "service_role" key here.
  const SUPABASE_URL = 'https://clvmxfruweftxtjsqdta.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_x5GDyCUVkaVPK-h6-Hn6kg_iWlZVcbc';
  // =========================================================
  const SESSION_KEY = 'agrivanta_cloud_session_v1';
  const PRIVATE_FINANCE_KEYS = ['bankAccounts','bankTransactions','bankReconciliations','khataParties','khataEntries','personalExpenses','personalExpenseCategories'];
  const MEMBER_CACHE_KEY = 'agrivanta_cloud_membership_v1';
  const LAST_MERGE_KEY = 'afm_last_cloud_merge_v1';
  const PRIVATE_AUDIT_ENTITIES = new Set(['bankAccount','bankTransaction','bankTransfer','bankReconciliation','khataParty','khataEntry','personalExpense']);
  let session = readSession();
  let syncTimer = null;
  let syncing = false;
  let switchingFarm = false;
  let resyncRequested = false;
  let applyingRemote = false;
  let conflictText = '';
  let pendingMerge = null;      // {farmId, choices, result, remoteMeta}: a merge waiting for the user to settle same-record edits
  let uploadConflict = false;   // the server refused the last upload because the cloud revision moved on
  let lastMerge = readLastMerge();
  let farms = [];
  let memberships = [];
  let farmsLoaded = false;
  let farmsPromise = null;
  let farmMembers = [];
  let membersFarmId = '';
  let membersPromise = null;
  { const cached = readMemberCache(session?.user?.id); if(cached) { farms = cached.farms || []; memberships = cached.memberships; } }

  // Membership is what unlocks the private tabs (Bank, Khata, Personal Expenses). It used to live only in memory, so every app
  // restart, OTA restart or failed network check left it empty and the tabs vanished until a manual sync. It is now cached per
  // signed-in user and re-checked in the background; the cache never leaves this device.
  function readMemberCache(userId) {
    try {
      const c = JSON.parse(localStorage.getItem(MEMBER_CACHE_KEY) || 'null');
      return c && userId && c.userId === userId && Array.isArray(c.memberships) ? c : null;
    } catch(_) { return null; }
  }
  function writeMemberCache() {
    try {
      if(session?.user?.id) localStorage.setItem(MEMBER_CACHE_KEY, JSON.stringify({userId:session.user.id, farms, memberships, savedAt:new Date().toISOString()}));
      else localStorage.removeItem(MEMBER_CACHE_KEY);
    } catch(_) { /* non-critical: ignored */ }
  }
  function readSession() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch(_) { return null; }
  }
  function writeSession(value) {
    const prevId = session?.user?.id;
    session = value || null;
    if(prevId && session?.user?.id && prevId !== session.user.id) { farms = []; memberships = []; farmsLoaded = false; }
    try { if(session) localStorage.setItem(SESSION_KEY, JSON.stringify(session)); else localStorage.removeItem(SESSION_KEY); } catch(_) { /* non-critical: ignored */ }
  }
  function config() {
    const s = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    const builtIn = !SUPABASE_URL.includes('YOUR-PROJECT-ID') && !SUPABASE_KEY.includes('YOUR_KEY_HERE');
    return builtIn
      ? {url:SUPABASE_URL.replace(/\/$/, ''), key:SUPABASE_KEY}
      : {url:String(s.supabaseUrl || '').replace(/\/$/, ''), key:String(s.supabaseAnonKey || '')};
  }
  function activeUser() { return session?.user || null; }
  function activeFarmId() { return String(FARM_SETTINGS.get().cloudFarmId || ''); }
  function canViewPrivateFinance() {
    return !activeFarmId() || (!!session?.user?.id && memberships.some(m => String(m.farm_id) === activeFarmId()));
  }
  function publicFarmCopy(farm) {
    const copy = JSON.parse(JSON.stringify(farm || {}));
    PRIVATE_FINANCE_KEYS.forEach(key => { delete copy[key]; });
    if(Array.isArray(copy.auditTrail)) copy.auditTrail = copy.auditTrail.filter(row => !PRIVATE_AUDIT_ENTITIES.has(row?.entity));
    return copy;
  }
  function privateFinanceCopy(farm) {
    const copy = {};
    PRIVATE_FINANCE_KEYS.forEach(key => { copy[key] = Array.isArray(farm?.[key]) ? farm[key] : []; });
    copy.auditTrail = Array.isArray(farm?.auditTrail) ? farm.auditTrail.filter(row => PRIVATE_AUDIT_ENTITIES.has(row?.entity)) : [];
    return copy;
  }
  function cloudStatusText() {
    const cfg = config();
    if(!cfg.url || !cfg.key) return 'Cloud sync is not set up yet. The app developer must configure its Supabase URL and publishable key.';
    if(!activeUser()) return 'Sign in or create an account to sync your farm across devices.';
    const farm = farms.find(f => f.id === activeFarmId());
    if(!farm) return `Signed in as ${activeUser().email || 'account'}. Choose a farm, create one, or join with an invitation code.`;
    const role = memberships.find(m => m.farm_id === farm.id)?.role || 'member';
    const lastSync = FARM_SETTINGS.get().cloudLastSyncedAt;
    const lastSyncText = lastSync && Number.isFinite(Date.parse(lastSync)) ? new Date(lastSync).toLocaleString() : 'not synced on this device yet';
    return `Signed in as ${activeUser().email || 'account'} · ${farm.name} (${role}) · Last synced: ${lastSyncText}.`;
  }
  function esc(value) { return String(value || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function setStatus(message, isError = false) {
    const el = document.getElementById('afm-cloud-status');
    if(el) { el.textContent = message; el.style.color = isError ? 'var(--rd)' : 'var(--g4)'; }
  }
  function friendlyCloudError(error) {
    const message = String(error?.message || error || 'Cloud operation failed.');
    if(error?.status === 401) return 'Your cloud session expired. Sign in again; local farm records remain on this device.';
    if(error?.status === 403 || error?.code === '42501') return 'This account does not have permission for that action. Check the selected farm and your access level.';
    if(error?.code === 'PGRST202' || /function .* not found|schema cache/i.test(message)) return 'The cloud database is missing an app update. Ask the project administrator to apply the latest Supabase migration.';
    if(/failed to fetch|networkerror|load failed/i.test(message)) return 'Could not reach the cloud service. Check your connection; local records remain on this device.';
    return message;
  }
  function renderControls() {
    const status = document.getElementById('afm-cloud-status');
    const conflict = document.getElementById('afm-cloud-conflict');
    const signedIn = !!activeUser();
    if(status) status.textContent = cloudStatusText();
    if(conflict && pendingMerge && conflictText) conflict.innerHTML = reviewHtml();
    else if(conflict) conflict.innerHTML = conflictText ? `<div style="background:var(--al);border-radius:8px;padding:10px;font-size:12px;color:#765500"><strong>Sync conflict</strong><div style="margin-top:5px">${esc(conflictText)}</div><div style="margin-top:5px">Your current device copy is kept locally before downloading. Replacing the cloud copy overwrites the newer shared version.</div><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:9px"><button class="btn-p" onclick="AFM_CLOUD.syncNow('download')">Use Cloud Copy</button><button class="btn-s" onclick="AFM_CLOUD.syncNow('upload')">Replace Cloud Copy</button><button class="btn-s" onclick="AFM_CLOUD.saveConflictCopy()">Keep Local as a New Farm</button></div></div>` : lastMergeHtml();
    const authFields = document.getElementById('afm-cloud-auth-fields');
    if(authFields) authFields.hidden = signedIn;
    for(const id of ['afm-cloud-sign-in','afm-cloud-sign-up']) {
      const button = document.getElementById(id);
      if(button) button.hidden = signedIn;
    }
    for(const id of ['afm-cloud-sync-now','afm-cloud-sign-out']) {
      const button = document.getElementById(id);
      if(button) button.hidden = !signedIn;
    }
    renderFarmControls();
    if(activeUser() && !farmsLoaded && !farmsPromise) refreshFarms().catch(e => setStatus(e.message, true));
  }
  function renderFarmControls() {
    const root = document.getElementById('afm-cloud-farms');
    if(!root) return;
    if(!activeUser()) { root.innerHTML = ''; return; }
    const expandedSections = new Set(Array.from(root.querySelectorAll('details[open]'), el => el.dataset.cloudSection));
    const previousJoinCode = root.querySelector('#afm-cloud-join-code')?.value || '';
    const selected = activeFarmId();
    const options = farms.map(f => {
      const role = memberships.find(m => m.farm_id === f.id)?.role || 'member';
      const label = role === 'owner' ? 'Owner' : role === 'editor' ? 'Editor' : role === 'viewer' ? 'Viewer' : 'Partner';
      return `<option value="${esc(f.id)}" ${f.id === selected ? 'selected' : ''}>${esc(f.name)} · ${label}</option>`;
    }).join('');
    const membership = memberships.find(m => m.farm_id === selected);
    const isOwner = membership?.role === 'owner';
    const isEditor = membership?.role === 'editor';
    const memberRows = isOwner && membersFarmId === selected
      ? farmMembers.map(member => {
        const isMemberOwner = member.role === 'owner';
        const roleLabel = isMemberOwner ? 'Owner' : member.role === 'editor' ? 'Editor' : 'Viewer';
        return `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:7px 0;border-bottom:1px solid var(--g1)"><div style="flex:1;min-width:130px"><strong>${esc(member.email || 'Account')}</strong><div style="font-size:11px;color:var(--g4)">${roleLabel}</div></div>${isMemberOwner ? '<span>Owner</span>' : `<select class="fi" style="width:auto;min-width:100px" aria-label="Access for ${esc(member.email)}" onchange="AFM_CLOUD.updateMemberRole(${jsq(member.user_id)},this.value)"><option value="editor" ${member.role === 'editor' ? 'selected' : ''}>Editor</option><option value="viewer" ${member.role === 'viewer' ? 'selected' : ''}>Viewer</option></select><button class="btn-s" onclick="AFM_CLOUD.transferOwnership(${jsq(member.user_id)})">Make owner</button><button class="btn-s" onclick="AFM_CLOUD.removeMember(${jsq(member.user_id)})">Remove</button>`}</div>`;
      }).join('')
      : '';
    root.innerHTML = `
      <div class="cloud-account-summary">${activeUser().email ? `Signed in as <strong>${esc(activeUser().email)}</strong>.` : 'Signed in.'} ${selected ? `Current access: <strong>${isOwner ? 'Owner' : isEditor ? 'Editor' : membership?.role === 'viewer' ? 'Viewer · read-only' : 'Not selected'}</strong>.` : 'Choose, create, or join a farm to sync.'}</div>
      ${farms.length ? `<div class="fg"><label class="fl" for="afm-cloud-farm-select">Selected farm</label><select class="fi" id="afm-cloud-farm-select" onchange="AFM_CLOUD.selectFarm(this.value)"><option value="">Choose a farm…</option>${options}</select></div>` : '<div class="cloud-empty-note">No farms are linked to this account yet.</div>'}
      <div class="cloud-join-row cloud-join-panel">
        <div class="fg"><label class="fl" for="afm-cloud-join-code">Invitation code</label><input class="fi" type="text" id="afm-cloud-join-code" value="${esc(previousJoinCode)}" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Paste the code from the farm owner"><div class="cloud-help">Paste the complete one-time code here. On a phone, press and hold the field to paste.</div></div>
        <button class="btn-p" onclick="AFM_CLOUD.acceptInvite()">Join farm</button>
      </div>
      <details class="cloud-section" data-cloud-section="farm-setup" ${expandedSections.has('farm-setup') || !selected ? 'open' : ''}>
        <summary>Create another farm</summary>
        <div class="cloud-section-body">
          <div class="fg"><label class="fl" for="afm-cloud-new-farm-name">New farm name</label><input class="fi" id="afm-cloud-new-farm-name" value="${esc(FARM_SETTINGS.get().farmName || 'My Farm')}" maxlength="120"></div>
          <div class="cloud-actions"><button class="btn-s" onclick="AFM_CLOUD.createFarmFromLocal()">Copy this device's records</button><button class="btn-s" onclick="AFM_CLOUD.createEmptyFarm()">Create empty farm</button></div>
        </div>
      </details>
      ${isOwner ? `
        <details class="cloud-section" data-cloud-section="invite" ${expandedSections.has('invite') ? 'open' : ''}>
          <summary>Invite a partner</summary>
          <div class="cloud-section-body">
            <p class="cloud-help">Viewers can see all farm records but cannot edit. Editors can change all farm records.</p>
            <div class="fg"><label class="fl" for="afm-cloud-invite-role">Access level</label><select class="fi" id="afm-cloud-invite-role"><option value="viewer" selected>Viewer · read-only (recommended)</option><option value="editor">Editor · full access</option></select></div>
            <div class="fg"><label class="fl" for="afm-cloud-invite-email">Restrict invitation to email (optional)</label><input class="fi" type="email" id="afm-cloud-invite-email" placeholder="partner@example.com"></div>
            <div class="cloud-actions"><button class="btn-p" onclick="AFM_CLOUD.createInvite()">Create share code</button><button class="btn-s" onclick="AFM_CLOUD.emailInvite()">Create email invitation</button></div>
            <div id="afm-cloud-invite-result" class="cloud-result"></div>
          </div>
        </details>
        <details class="cloud-section" data-cloud-section="members" ${expandedSections.has('members') ? 'open' : ''}>
          <summary>Manage members <span class="cloud-count">${membersFarmId === selected ? farmMembers.length : '…'}</span></summary>
          <div class="cloud-section-body"><div id="afm-cloud-members" class="cloud-member-list">${membersFarmId === selected ? memberRows || 'No other members.' : 'Loading members…'}</div></div>
        </details>
        <details class="cloud-section" data-cloud-section="recovery" ${expandedSections.has('recovery') ? 'open' : ''}>
          <summary>Activity &amp; recovery</summary>
          <div class="cloud-section-body"><p class="cloud-help">Review member activity and restore a previous farm snapshot.</p><button class="btn-s" onclick="AFM_CLOUD.showHistory()">Load activity &amp; versions</button><div id="afm-cloud-history" class="cloud-result"></div></div>
        </details>
        <details class="cloud-section cloud-danger-section" data-cloud-section="delete" ${expandedSections.has('delete') ? 'open' : ''}>
          <summary>Danger zone · delete farm</summary>
          <div class="cloud-section-body"><p class="cloud-help">Permanently deletes the shared farm and its recovery history. A local copy is saved first.</p><button class="btn-s cloud-danger-button" onclick="AFM_CLOUD.deleteFarm()">Delete this farm</button></div>
        </details>` : membership ? `
        <details class="cloud-section" data-cloud-section="recovery" ${expandedSections.has('recovery') ? 'open' : ''}>
          <summary>Activity &amp; recovery</summary>
          <div class="cloud-section-body"><p class="cloud-help">Review farm activity and recoverable versions.</p><button class="btn-s" onclick="AFM_CLOUD.showHistory()">Load activity &amp; versions</button><div id="afm-cloud-history" class="cloud-result"></div></div>
        </details>
        ${membership.role !== 'owner' ? '<button class="btn-s cloud-leave-button" onclick="AFM_CLOUD.leaveFarm()">Leave this farm</button>' : ''}` : ''}
      <div style="font-size:11px;margin-top:12px"><a href="mailto:adildasti@gmail.com?subject=Villicus%20account%20or%20farm%20data%20deletion">Request account or farm-data deletion</a></div>
    `;
    if(isOwner && membersFarmId !== selected) refreshFarmMembers(selected).catch(e => setStatus(friendlyCloudError(e), true));
  }

  async function refreshFarmMembers(farmId) {
    if(membersPromise) return membersPromise;
    membersPromise = (async () => {
      const rows = await api('/rest/v1/rpc/list_farm_workspace_members', {method:'POST',body:JSON.stringify({p_farm_id:farmId})});
      if(farmId !== activeFarmId()) return;
      farmMembers = Array.isArray(rows) ? rows : [];
      membersFarmId = farmId;
      renderFarmControls();
    })();
    try { await membersPromise; }
    finally { membersPromise = null; }
  }
  function requireConfig() {
    const cfg = config();
    if(!cfg.url || !cfg.key) throw new Error('Cloud sync is not configured in this app build.');
    return cfg;
  }
  async function api(path, options = {}, useAuth = true, retry = true) {
    const cfg = requireConfig();
    const headers = Object.assign({'Content-Type':'application/json','apikey':cfg.key}, options.headers || {});
    if(useAuth && session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
    const response = await fetch(cfg.url + path, Object.assign({}, options, {headers}));
    if(response.status === 401 && useAuth && retry && session?.refresh_token) {
      await refreshSession();
      return api(path, options, useAuth, false);
    }
    const raw = await response.text();
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch(_) { body = raw; }
    if(!response.ok) {
      const error = new Error(body?.msg || body?.message || body?.error_description || body?.error || `Cloud request failed (${response.status})`);
      error.status = response.status;
      error.code = body?.code || '';
      throw error;
    }
    return body;
  }
  async function refreshSession() {
    const result = await api('/auth/v1/token?grant_type=refresh_token', {method:'POST',body:JSON.stringify({refresh_token:session.refresh_token})}, false, false);
    writeSession(result);
    return result;
  }
  function emailAndPassword() {
    const email = document.getElementById('st-cloud-email')?.value?.trim() || '';
    const password = document.getElementById('st-cloud-password')?.value || '';
    if(!email || !password) throw new Error('Enter your email and password.');
    return {email,password};
  }
  async function signIn() {
    try {
      const result = await api('/auth/v1/token?grant_type=password', {method:'POST',body:JSON.stringify(emailAndPassword())}, false, false);
      writeSession(result); conflictText = '';
      farmsLoaded = false;
      await refreshFarms();
      renderControls();
      setStatus(`Signed in as ${result.user?.email || 'account'}. Choose a farm or create/join one.`);
      await acceptPendingInvite();
    } catch(e) { setStatus(e.message, true); }
  }
  async function signUp() {
    try {
      const result = await api('/auth/v1/signup', {method:'POST',body:JSON.stringify(emailAndPassword())}, false, false);
      if(result.access_token) {
        writeSession(result);
        farmsLoaded = false;
        await refreshFarms();
        setStatus(`Account created and signed in as ${result.user?.email || 'account'}. Create a farm or join an invitation.`);
        await acceptPendingInvite();
      } else setStatus('Account created. Confirm your email, then sign in here.');
      renderControls();
    } catch(e) { setStatus(e.message, true); }
  }
  async function signOut() {
    try { if(session?.access_token) await api('/auth/v1/logout', {method:'POST'}, true); } catch(_) { /* non-critical: ignored */ }
    writeSession(null); conflictText = ''; farms = []; memberships = []; farmsLoaded = true; writeMemberCache();
    FARM_SETTINGS.setAll({cloudUserId:'',cloudLastRevision:0,cloudLastSyncedAt:''});
    renderControls();
    if(typeof showPage === 'function') showPage('finance');
    if(typeof bankRenderDashboardBalance === 'function') bankRenderDashboardBalance();
    if(typeof toast === 'function') toast('Signed out of cloud account');
  }
  async function farmForUpload(farm) {
    const hasExternalPhotos = (farm?.activities || []).some(a => (a?.attachments || []).some(x => x && x.storeKey && !x.dataUrl));
    if(hasExternalPhotos && typeof afmStateWithInlineAttachments === 'function') return afmStateWithInlineAttachments(farm);
    return farm;
  }
  function snapshotEnvelope(farm = S, settingsOverride = null) {
    const s = settingsOverride || (typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {});
    let cropTracker = null;
    try {
      cropTracker = typeof CROP_TRACKER !== 'undefined' && CROP_TRACKER.getStateSnapshot
        ? CROP_TRACKER.getStateSnapshot()
        : JSON.parse(localStorage.getItem('afm_crop_tracker_v1') || 'null');
    } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('cloud-sync:snapshotEnvelope', _); }
    return {
      schema:'villicus-farm-v2',
      farm:publicFarmCopy(farm),
      cropTracker,
      settings:syncableSettings(s)
    };
  }
  function syncableSettings(s) {
    return {farmName:s.farmName,farmSubtitle:s.farmSubtitle,ownerName:s.ownerName,locationName:s.locationName,latitude:s.latitude,longitude:s.longitude,currency:s.currency,yieldUnit:s.yieldUnit,season:s.season,agronomyRegion:s.agronomyRegion,knowledgeRegionId:s.knowledgeRegionId,marketCountry:s.marketCountry,marketRegion:s.marketRegion};
  }
  function unpackSnapshot(value) {
    return ['villicus-farm-v2','fasorix-farm-v1','agrivanta-farm-v1'].includes(value?.schema) ? {farm:value.farm,settings:value.settings || {},cropTracker:value.cropTracker || null} : {farm:value,settings:{},cropTracker:null};
  }
  async function getRemote(farmId) {
    const rows = await api(`/rest/v1/farm_workspace_snapshots?select=revision,state,updated_at&farm_id=eq.${encodeURIComponent(farmId)}&limit=1`, {method:'GET'});
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  }
  async function refreshFarms() {
    if(!session?.access_token) { farms = []; memberships = []; farmsLoaded = true; return; }
    if(farmsPromise) return farmsPromise;
    const userId = session.user.id;
    farmsPromise = (async () => {
      const [farmRows, memberRows] = await Promise.all([
        api('/rest/v1/farm_workspaces?select=id,name,created_by,created_at&order=created_at.asc', {method:'GET'}),
        api(`/rest/v1/farm_workspace_members?select=farm_id,role&user_id=eq.${encodeURIComponent(userId)}`, {method:'GET'})
      ]);
      if(session?.user?.id !== userId) return;
      farms = Array.isArray(farmRows) ? farmRows : [];
      memberships = Array.isArray(memberRows) ? memberRows : [];
      farmsLoaded = true;
      writeMemberCache();
      renderControls();
      if(typeof renderFinanceHub === 'function' && document.getElementById('page-finance')?.classList.contains('active')) renderFinanceHub();
      if(typeof bankRenderDashboardBalance === 'function') bankRenderDashboardBalance();
    })();
    try { await farmsPromise; }
    finally { farmsPromise = null; }
  }
  function hasFarmData() {
    return ['fields','activities','cycles','khataEntries','bankTransactions','harvestDist','loans','receivables'].some(k => Array.isArray(S[k]) && S[k].length > 0)
      || (typeof CROP_TRACKER !== 'undefined' && (CROP_TRACKER.getAllTrackers?.() || []).length > 0);
  }
  async function keepLocalCopy() {
    const settings=typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get():{};
    const localState = canViewPrivateFinance() ? JSON.parse(JSON.stringify(S)) : publicFarmCopy(S);
    const copy = {at:new Date().toISOString(),state:localState,settings:syncableSettings(settings),cropTracker:typeof CROP_TRACKER !== 'undefined' ? CROP_TRACKER.getStateSnapshot?.() || null : null};
    try { if(typeof afmDbSet === 'function') { await afmDbSet('pre-cloud-download-' + Date.now() + '-' + Math.random().toString(36).slice(2), copy); return true; } } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('cloud-sync:keepLocalCopy', _); }
    try { localStorage.setItem('agrivanta_pre_cloud_download_v1', JSON.stringify(copy)); return true; } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('cloud-sync:keepLocalCopy', _); }
    return false;
  }
  async function useRemote(remote, farmId) {
    if(!remote?.state) throw new Error('The cloud farm copy is empty.');
    const unpacked = unpackSnapshot(remote.state);
    if(!unpacked.farm || typeof unpacked.farm !== 'object') throw new Error('The cloud farm snapshot is invalid.');
    const membership = memberships.find(m => String(m.farm_id) === String(farmId));
    if(!membership) throw new Error('Farm membership is required to load personal financial records.');
    const privateFinance = await api('/rest/v1/rpc/get_farm_workspace_private_finance', {method:'POST',body:JSON.stringify({p_farm_id:farmId})});
    if(!await keepLocalCopy()) throw new Error('Could not keep a local recovery copy. The selected farm was not loaded, so current records remain unchanged.');
    applyingRemote = true;
    try {
      S = typeof afmPrepareFarmState === 'function' ? afmPrepareFarmState(unpacked.farm) : unpacked.farm;
      PRIVATE_FINANCE_KEYS.forEach(key => {
        S[key] = Array.isArray(privateFinance?.state?.[key]) ? privateFinance.state[key] : [];
      });
      const privateAudit = Array.isArray(privateFinance?.state?.auditTrail) ? privateFinance.state.auditTrail : [];
      const auditById = new Map([...(S.auditTrail || []), ...privateAudit].map(row => [String(row.id || ''), row]));
      S.auditTrail = [...auditById.values()].sort((a,b) => String(b.at || '').localeCompare(String(a.at || '')));
      if(unpacked.settings && typeof FARM_SETTINGS !== 'undefined') FARM_SETTINGS.setAll(unpacked.settings);
      if(typeof runAfmMigrations === 'function') await runAfmMigrations();
      if(typeof CROP_TRACKER !== 'undefined' && CROP_TRACKER.replaceStateSnapshot) CROP_TRACKER.replaceStateSnapshot(unpacked.cropTracker);
      save();
      if(typeof _afmFlushPendingSave === 'function') await _afmFlushPendingSave();
    } finally { applyingRemote = false; }
    FARM_SETTINGS.setAll({cloudUserId:session.user.id,cloudFarmId:farmId,cloudLastRevision:Number(remote.revision),cloudPrivateFinanceRevision:Number(privateFinance?.revision) || 0,cloudLastSyncedAt:new Date().toISOString()});
    await saveBase(farmId, Number(remote.revision), snapshotEnvelope(S));
    conflictText = ''; pendingMerge = null;
    renderControls();
    if(typeof renderDash === 'function') renderDash();
    if(typeof toast === 'function') toast('Cloud farm copied to this device');
  }
  async function upload(local, farmId, expectedRevision) {
    uploadConflict = false;
    const farm = await farmForUpload(local);
    const payload = {
      p_farm_id:farmId,
      p_state:snapshotEnvelope(farm),
      p_private_finance:privateFinanceCopy(farm),
      p_expected_revision:expectedRevision,
      p_expected_private_revision:Number(FARM_SETTINGS.get().cloudPrivateFinanceRevision) || 0,
      p_change_kind:'edit'
    };
    const result = await api('/rest/v1/rpc/save_farm_workspace_with_private_finance', {method:'POST',body:JSON.stringify(payload)});
    const row = Array.isArray(result) ? result[0] : result;
    if(row?.status === 'private_conflict') {
      throw new Error(`Your personal finance copy changed in the cloud (revision ${row.private_revision}). Download the latest copy before continuing.`);
    }
    if(row?.status === 'conflict') {
      uploadConflict = true;
      conflictText = `The farm changed since this device last synced (cloud revision ${row.revision}). Choose which copy to keep.`;
      renderControls();
      return false;
    }
    if(row?.status !== 'saved' || !Number(row.revision)) throw new Error('The cloud service did not confirm the farm save. Apply the latest shared-farms and private-finance SQL migrations and try again.');
    FARM_SETTINGS.setAll({cloudUserId:session.user.id,cloudFarmId:farmId,cloudLastRevision:Number(row.revision),cloudPrivateFinanceRevision:Number(row.private_revision) || 0,cloudLastSyncedAt:new Date().toISOString()});
    await saveBase(farmId, Number(row.revision), payload.p_state);
    conflictText = ''; pendingMerge = null;
    renderControls();
    return true;
  }
  async function savePrivateFinance(local, farmId) {
    const result = await api('/rest/v1/rpc/save_farm_workspace_member_private_finance', {
      method:'POST',
      body:JSON.stringify({
        p_farm_id:farmId,
        p_private_finance:privateFinanceCopy(local),
        p_expected_revision:Number(FARM_SETTINGS.get().cloudPrivateFinanceRevision) || 0
      })
    });
    const row = Array.isArray(result) ? result[0] : result;
    if(row?.status === 'conflict') {
      throw new Error(`Your personal finance copy changed in the cloud (revision ${row.revision}). Download the latest copy before continuing.`);
    }
    if(row?.status !== 'saved' || !Number(row.revision)) throw new Error('The cloud service did not confirm your personal finance save.');
    FARM_SETTINGS.setAll({cloudPrivateFinanceRevision:Number(row.revision)});
    return true;
  }
  async function selectFarm(farmId, options = {}) {
    if(!farmId) return false;
    if(!farms.some(f => f.id === farmId)) { setStatus('That farm is not available to this account.', true); return false; }
    if(syncing || switchingFarm) { setStatus('Wait for the current cloud operation to finish before switching farms.', true); return false; }
    switchingFarm = true;
    clearTimeout(syncTimer);
    syncTimer = null;
    try {
      const current = FARM_SETTINGS.get();
      if(current.cloudFarmId && current.cloudFarmId !== farmId
        && current.cloudUserId === session?.user?.id && Number(current.cloudLastRevision)) {
        const currentMembership = memberships.find(m => m.farm_id === current.cloudFarmId);
        if(options.keepCurrentLocal || currentMembership?.role === 'viewer') {
          if(currentMembership && !await savePrivateFinance(S, current.cloudFarmId)) throw new Error('Your personal finance records could not be saved; farm switching was cancelled.');
          if(!await keepLocalCopy()) throw new Error('Could not keep a local recovery copy. The selected farm was not changed.');
        } else {
          const previous = await getRemote(current.cloudFarmId);
          if(!previous || Number(previous.revision) !== Number(current.cloudLastRevision)) {
            conflictText = 'The current farm changed in the cloud. Resolve its sync conflict before switching farms so local edits are not lost.';
            renderControls();
            throw new Error(conflictText);
          }
          if(!await upload(S, current.cloudFarmId, Number(previous.revision))) throw new Error('The current farm could not be saved; switching was cancelled.');
        }
      }
      setStatus('Loading selected farm…');
      const remote = await getRemote(farmId);
      if(!remote) throw new Error('The farm has no cloud snapshot yet.');
      await useRemote(remote, farmId);
      setStatus(`Using ${farms.find(f => f.id === farmId)?.name || 'selected farm'}.`);
      return true;
    } catch(e) { setStatus(friendlyCloudError(e), true); }
    finally { switchingFarm = false; }
    return false;
  }
  async function createFarm(name, farmState, confirmMessage, keepCurrentLocal = false) {
    try {
      if(!session?.access_token) throw new Error('Sign in before creating a farm.');
      name = String(name || '').trim();
      if(!name || name.length > 120) throw new Error('Enter a farm name between 1 and 120 characters.');
      if(!confirm(confirmMessage)) return;
      setStatus('Creating farm and uploading its first snapshot…');
      const farm = await farmForUpload(farmState);
      const profile = Object.assign({}, FARM_SETTINGS.get(), {farmName:name});
      const result = await api('/rest/v1/rpc/create_farm_workspace_with_private_finance', {method:'POST',body:JSON.stringify({p_name:name,p_state:snapshotEnvelope(farm, profile),p_private_finance:privateFinanceCopy(farm)})});
      const row = Array.isArray(result) ? result[0] : result;
      if(!row?.farm_id || !Number(row.revision)) throw new Error('The cloud service did not confirm farm creation.');
      await refreshFarms();
      if(!await selectFarm(row.farm_id, {keepCurrentLocal})) return;
      setStatus(`Created ${name} and synced this device.`);
    } catch(e) { setStatus(friendlyCloudError(e), true); }
  }
  async function createFarmFromLocal() {
    const name = document.getElementById('afm-cloud-new-farm-name')?.value || '';
    return createFarm(name, S, `Create "${String(name).trim()}" and upload all farm records currently on this device?`);
  }
  async function createEmptyFarm() {
    const name = document.getElementById('afm-cloud-new-farm-name')?.value || '';
    if(typeof defaultState !== 'function') { setStatus('Could not create an empty farm because the farm state schema is unavailable.', true); return; }
    return createFarm(name, defaultState(), `Create an empty farm named "${String(name).trim()}"? The farm currently open on this device will be kept in the local pre-switch recovery copy.`);
  }
  async function saveConflictCopy() {
    const currentName = String(FARM_SETTINGS.get().farmName || 'Farm').trim();
    const suggested = `${currentName} (local copy ${new Date().toLocaleDateString()})`.slice(0, 120);
    const name = prompt('Name the new farm that will preserve this device’s copy:', suggested);
    if(name === null) return;
    return createFarm(name, S, `Create "${String(name).trim()}" from this device's current records? The existing shared farm will not be overwritten.`, true);
  }
  async function invite(email = '', role = 'viewer') {
    if(!session?.access_token) throw new Error('Sign in before inviting a partner.');
    const farmId = activeFarmId();
    if(!memberships.some(m => m.farm_id === farmId && m.role === 'owner')) throw new Error('Only a farm owner can invite partners.');
    const bytes = new Uint8Array(32);
    if(!globalThis.crypto?.getRandomValues || !globalThis.crypto?.subtle) throw new Error('Secure invitation codes require a modern browser with Web Crypto.');
    globalThis.crypto.getRandomValues(bytes);
    const token = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    const tokenHash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if(normalizedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) throw new Error('Enter a valid partner email address.');
    if(!['viewer','editor'].includes(role)) throw new Error('Choose viewer or editor access.');
    await api('/rest/v1/rpc/create_farm_workspace_invite', {method:'POST',body:JSON.stringify({p_farm_id:farmId,p_token_hash:tokenHash,p_invited_email:normalizedEmail || null,p_role:role})});
    return {token,email:normalizedEmail,role};
  }
  async function createInvite() {
    const out = document.getElementById('afm-cloud-invite-result');
    try {
      const email = document.getElementById('afm-cloud-invite-email')?.value || '';
      const role = document.getElementById('afm-cloud-invite-role')?.value || 'viewer';
      const result = await invite(email, role);
      const roleLabel = result.role === 'viewer' ? 'read-only viewer' : 'editor with full read/write access';
      if(out) out.innerHTML = `One-time code for a ${roleLabel} (expires in 7 days):<br><code style="word-break:break-all">${esc(result.token)}</code>${result.email ? `<br>Restricted to ${esc(result.email)}.` : ''}<br>Send this code to the partner. They sign in, paste it under “Join with invitation code,” and get the selected access.`;
    } catch(e) { if(out) out.textContent = friendlyCloudError(e); else setStatus(friendlyCloudError(e), true); }
  }
  async function emailInvite() {
    const out = document.getElementById('afm-cloud-invite-result');
    try {
      const email = document.getElementById('afm-cloud-invite-email')?.value || '';
      if(!email.trim()) throw new Error('Enter the partner email address first.');
      const role = document.getElementById('afm-cloud-invite-role')?.value || 'viewer';
      const result = await invite(email, role);
      const farmName = farms.find(f => f.id === activeFarmId())?.name || 'a Villicus farm';
      const subject = encodeURIComponent(`Invitation to ${farmName}`);
      const roleLabel = result.role === 'viewer' ? 'read-only viewer' : 'editor with full read/write access';
      const body = encodeURIComponent(`You are invited to join ${farmName} in Villicus as a ${roleLabel}.\n\nOne-time invitation code (expires in 7 days): ${result.token}\n\nSign in or create your Villicus account using ${result.email}, then paste the code under Settings → Account & Cloud Sync → Join with invitation code.`);
      if(out) out.innerHTML = `Invitation prepared for ${esc(result.email)}. Your email app will open with the code and instructions. The invite is one-time and expires in 7 days.`;
      location.href = `mailto:${encodeURIComponent(result.email)}?subject=${subject}&body=${body}`;
    } catch(e) { if(out) out.textContent = friendlyCloudError(e); else setStatus(friendlyCloudError(e), true); }
  }
  async function acceptInvite() {
    const code = document.getElementById('afm-cloud-join-code')?.value?.replace(/\s+/g, '').toLowerCase() || '';
    try {
      if(!session?.access_token) throw new Error('Sign in before joining a farm.');
      if(!code) throw new Error('Paste the invitation code first.');
      if(!/^[a-f0-9]{64}$/.test(code)) throw new Error('Invitation codes are 64 characters. Paste the complete code only, without an invitation link or extra text.');
      const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
      const tokenHash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
      const result = await api('/rest/v1/rpc/accept_farm_workspace_invite', {method:'POST',body:JSON.stringify({p_token_hash:tokenHash})});
      const row = Array.isArray(result) ? result[0] : result;
      if(!row?.farm_id) throw new Error('The cloud service did not confirm the invitation.');
      const input = document.getElementById('afm-cloud-join-code');
      if(input) input.value = '';
      await refreshFarms();
      if(!await selectFarm(row.farm_id)) return;
      setStatus('Joined the farm and loaded its shared records.');
      return true;
    } catch(e) { setStatus(e.message, true); }
    return false;
  }
  async function acceptPendingInvite() {
    const token = new URLSearchParams(location.search || '').get('farm_invite');
    if(!token) return;
    const input = document.getElementById('afm-cloud-join-code');
    if(input) input.value = token;
    if(!await acceptInvite()) return;
    const url = new URL(location.href);
    url.searchParams.delete('farm_invite');
    history.replaceState({}, '', url.toString());
  }
  async function updateMemberRole(userId, role) {
    try {
      await api('/rest/v1/rpc/set_farm_workspace_member_role', {method:'POST',body:JSON.stringify({p_farm_id:activeFarmId(),p_user_id:userId,p_role:role})});
      await refreshFarmMembers(activeFarmId());
      setStatus(`Member access changed to ${role}.`);
    } catch(e) { setStatus(friendlyCloudError(e), true); await refreshFarmMembers(activeFarmId()).catch(() => {}); }
  }
  async function removeMember(userId) {
    const member = farmMembers.find(m => m.user_id === userId);
    if(!confirm(`Remove ${member?.email || 'this member'} from this farm? Their account and other farms will not be affected.`)) return;
    try {
      await api('/rest/v1/rpc/remove_farm_workspace_member', {method:'POST',body:JSON.stringify({p_farm_id:activeFarmId(),p_user_id:userId})});
      await refreshFarmMembers(activeFarmId());
      setStatus('Member removed. Their access to this farm has ended.');
    } catch(e) { setStatus(friendlyCloudError(e), true); }
  }
  async function transferOwnership(userId) {
    const member = farmMembers.find(m => m.user_id === userId);
    if(!confirm(`Transfer ownership to ${member?.email || 'this member'}? They will be able to manage members and delete this farm; your access will become editor.`)) return;
    try {
      await api('/rest/v1/rpc/transfer_farm_workspace_ownership', {method:'POST',body:JSON.stringify({p_farm_id:activeFarmId(),p_new_owner:userId})});
      await refreshFarms();
      await refreshFarmMembers(activeFarmId());
      renderControls();
      setStatus('Farm ownership transferred. Your access is now editor.');
    } catch(e) { setStatus(friendlyCloudError(e), true); }
  }
  async function leaveFarm() {
    const farm = farms.find(f => f.id === activeFarmId());
    if(!confirm(`Leave ${farm?.name || 'this farm'}? Your local copy remains on this device, but this account will lose access to the shared farm.`)) return;
    try {
      const farmId = activeFarmId();
      if(!await keepLocalCopy()) throw new Error('Could not save a local recovery copy. You have not left the farm.');
      await api('/rest/v1/rpc/leave_farm_workspace', {method:'POST',body:JSON.stringify({p_farm_id:farmId})});
      memberships = memberships.filter(m => m.farm_id !== farmId);
      farms = farms.filter(f => f.id !== farmId);
      writeMemberCache();
      membersFarmId = '';
      FARM_SETTINGS.setAll({cloudUserId:'',cloudFarmId:'',cloudLastRevision:0,cloudLastSyncedAt:''});
      renderControls();
      setStatus('You left the farm. This device’s records remain local.');
    } catch(e) { setStatus(friendlyCloudError(e), true); }
  }
  async function deleteFarm() {
    const farmId = activeFarmId();
    const farm = farms.find(f => f.id === farmId);
    if(!farm || !confirm(`Permanently delete "${farm.name}" and all its cloud records, members, and recovery versions? Download a backup first. This cannot be undone.`)) return;
    if(prompt(`Type the farm name exactly to confirm deletion: ${farm.name}`) !== farm.name) {
      setStatus('Farm deletion cancelled; the confirmation did not match.');
      return;
    }
    try {
      const latest = await getRemote(farmId);
      if(!latest) throw new Error('The shared farm could not be loaded. Nothing was deleted.');
      if(!await keepLocalCopy()) throw new Error('Could not keep a local recovery copy. Nothing was deleted.');
      await useRemote(latest, farmId);
      await api('/rest/v1/rpc/delete_farm_workspace', {method:'POST',body:JSON.stringify({p_farm_id:farmId})});
      farms = farms.filter(f => f.id !== farmId);
      memberships = memberships.filter(m => m.farm_id !== farmId);
      writeMemberCache();
      farmMembers = [];
      membersFarmId = '';
      FARM_SETTINGS.setAll({cloudUserId:'',cloudFarmId:'',cloudLastRevision:0,cloudLastSyncedAt:''});
      renderControls();
      setStatus('Farm and its cloud recovery history were deleted. A local copy remains on this device.');
    } catch(e) { setStatus(friendlyCloudError(e), true); }
  }
  async function showHistory() {
    const root = document.getElementById('afm-cloud-history');
    if(!root) return;
    root.textContent = 'Loading farm history…';
    try {
      const farmId = activeFarmId();
      const [historyRows, activityRows] = await Promise.all([
        api('/rest/v1/rpc/list_farm_workspace_history', {method:'POST',body:JSON.stringify({p_farm_id:farmId})}),
        api('/rest/v1/rpc/list_farm_workspace_activity', {method:'POST',body:JSON.stringify({p_farm_id:farmId})})
      ]);
      const history = Array.isArray(historyRows) ? historyRows : [];
      const activity = Array.isArray(activityRows) ? activityRows : [];
      const canRestore = memberships.some(m => m.farm_id === activeFarmId() && ['owner','editor'].includes(m.role));
      const versionsHtml = history.length
        ? `<div style="font-size:12px;font-weight:700;margin:10px 0 6px">Current version and up to 19 recoverable prior versions</div>` + history.map(item => `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:7px 0;border-bottom:1px solid var(--g1);font-size:12px"><div style="flex:1;min-width:170px"><strong>Revision ${Number(item.revision)}</strong> · ${esc(item.change_kind)}<div>${esc(new Date(item.updated_at).toLocaleString())} · ${esc(item.actor)} · ${esc((item.changed_sections || []).join(', ') || 'farm data')}</div></div>${item.recoverable && canRestore ? `<button class="btn-s" onclick="AFM_CLOUD.restoreVersion(${Number(item.revision)})">Restore</button>` : item.recoverable ? 'Viewer' : 'Current'}</div>`).join('')
        : '<div style="font-size:12px;color:var(--g4);margin-top:8px">No prior synced versions yet. Previous versions appear after synced edits.</div>';
      const activityHtml = activity.length
        ? `<div style="font-size:12px;font-weight:700;margin:12px 0 6px">Member activity</div>` + activity.slice(0, 30).map(item => `<div style="font-size:12px;padding:6px 0;border-bottom:1px solid var(--g1)">${esc(item.actor)} · ${esc(String(item.event_type).replace(/_/g,' '))}${item.target ? ` · ${esc(item.target)}` : ''}${item.details?.role ? ` · ${esc(item.details.role)}` : ''}<div style="color:var(--g4)">${esc(new Date(item.created_at).toLocaleString())}</div></div>`).join('')
        : '';
      root.innerHTML = `${versionsHtml}${activityHtml}`;
    } catch(e) { root.textContent = friendlyCloudError(e); }
  }
  async function restoreVersion(revision) {
    if(!confirm(`Restore revision ${revision}? The current farm will be retained as a recovery version first.`)) return;
    try {
      const farmId = activeFarmId();
      const result = await api('/rest/v1/rpc/restore_farm_workspace_snapshot', {method:'POST',body:JSON.stringify({p_farm_id:farmId,p_revision:revision})});
      const row = Array.isArray(result) ? result[0] : result;
      if(row?.status !== 'saved') throw new Error('The cloud did not confirm the restore.');
      const remote = await getRemote(farmId);
      await useRemote(remote, farmId);
      await showHistory();
      setStatus(`Restored revision ${revision}. The previous current version is retained in history.`);
    } catch(e) { setStatus(friendlyCloudError(e), true); }
  }

  // ===== Merge instead of "choose one whole copy" =====
  // The farm is still stored as one snapshot, but when this device and the cloud both moved on, the two copies are compared
  // record by record against the last state they agreed on (the "base"). Changes to different records combine automatically;
  // only a record edited on both sides (or edited on one and deleted on the other) needs a decision. See cloud-merge.js.
  function baseKey(farmId) { return 'cloud-sync-base-' + farmId; }
  async function saveBase(farmId, revision, envelope) {
    if(typeof afmDbSet !== 'function' || typeof AFM_MERGE === 'undefined' || !session?.user?.id || !Number.isFinite(revision)) return false;
    try {
      await afmDbSet(baseKey(farmId), {userId:session.user.id, revision, savedAt:new Date().toISOString(), state:AFM_MERGE.stripPhotoData(envelope)});
      return true;
    } catch(e) { typeof afmLogHandled === 'function' && afmLogHandled('cloud-sync:saveBase', e); return false; }
  }
  async function loadBase(farmId, knownRevision) {
    if(typeof afmDbGet !== 'function' || !session?.user?.id) return null;
    try {
      const rec = await afmDbGet(baseKey(farmId));
      return rec && rec.userId === session.user.id && Number(rec.revision) === Number(knownRevision) && rec.state ? rec : null;
    } catch(_) { return null; }
  }
  function prettyPath(path) {
    const name = String(path || '').replace(/^farm\./, '').replace(/^settings\./, 'Setting: ').replace(/^cropTracker.*/, 'Crop tracker');
    return name.charAt(0).toUpperCase() + name.slice(1).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\./g, ' › ');
  }
  async function describeRemote(farmId, revision) {
    try {
      const rows = await api('/rest/v1/rpc/list_farm_workspace_history', {method:'POST',body:JSON.stringify({p_farm_id:farmId})});
      const item = (Array.isArray(rows) ? rows : []).find(r => Number(r.revision) === Number(revision));
      return item ? {actor:String(item.actor || ''), at:item.updated_at || ''} : null;
    } catch(_) { return null; }
  }
  function remoteEnvelope(remote) {
    const unpacked = unpackSnapshot(remote.state);
    return {schema:'villicus-farm-v2', farm:publicFarmCopy(unpacked.farm), cropTracker:unpacked.cropTracker, settings:syncableSettings(unpacked.settings || {})};
  }
  async function applyMerged(merged) {
    if(!merged?.farm || typeof merged.farm !== 'object') throw new Error('The merged farm is invalid. Nothing was changed.');
    if(!await keepLocalCopy()) throw new Error('Could not keep a local recovery copy. Nothing was merged.');
    const keepPrivate = {};
    PRIVATE_FINANCE_KEYS.forEach(key => { keepPrivate[key] = Array.isArray(S[key]) ? S[key] : []; });
    const privateAudit = (Array.isArray(S.auditTrail) ? S.auditTrail : []).filter(row => PRIVATE_AUDIT_ENTITIES.has(row?.entity));
    applyingRemote = true;
    try {
      const next = JSON.parse(JSON.stringify(merged.farm));
      PRIVATE_FINANCE_KEYS.forEach(key => { next[key] = keepPrivate[key]; });
      const auditById = new Map([...(next.auditTrail || []), ...privateAudit].map(row => [String(row.id || ''), row]));
      next.auditTrail = [...auditById.values()].sort((a,b) => String(b.at || '').localeCompare(String(a.at || '')));
      S = typeof afmPrepareFarmState === 'function' ? afmPrepareFarmState(next) : next;
      if(merged.settings && typeof FARM_SETTINGS !== 'undefined') FARM_SETTINGS.setAll(merged.settings);
      if(typeof CROP_TRACKER !== 'undefined' && CROP_TRACKER.replaceStateSnapshot && merged.cropTracker !== undefined) CROP_TRACKER.replaceStateSnapshot(merged.cropTracker);
      save();
      if(typeof _afmFlushPendingSave === 'function') await _afmFlushPendingSave();
    } finally { applyingRemote = false; }
  }
  function readLastMerge() { try { return JSON.parse(localStorage.getItem(LAST_MERGE_KEY) || 'null'); } catch(_) { return null; } }
  function recordMerge(result, revision) {
    const items = result.changes.map(c => ({side:c.side, op:c.op, what:prettyPath(c.path), label:c.label}));
    if(!items.length) return;
    lastMerge = {at:new Date().toISOString(), revision, cloud:items.filter(i => i.side === 'cloud').length, device:items.filter(i => i.side === 'device').length, items:items.slice(0, 120), more:Math.max(0, items.length - 120)};
    try { localStorage.setItem(LAST_MERGE_KEY, JSON.stringify(lastMerge)); } catch(_) { /* non-critical: ignored */ }
    if(lastMerge.cloud && typeof toast === 'function') toast(`Merged ${lastMerge.cloud} change${lastMerge.cloud === 1 ? '' : 's'} from the cloud with your edits`);
  }
  function changeLines(items, limit = 40) {
    const rows = items.slice(0, limit).map(i => `<div style="padding:3px 0;border-bottom:1px solid var(--g1)"><strong>${esc(i.op)}</strong> · ${esc(i.what)}${i.label ? ' · ' + esc(i.label) : ''}</div>`).join('');
    return rows + (items.length > limit ? `<div style="padding:3px 0;color:var(--g4)">…and ${items.length - limit} more</div>` : '');
  }
  function lastMergeHtml() {
    if(!lastMerge || !lastMerge.items?.length) return '';
    const cloud = lastMerge.items.filter(i => i.side === 'cloud'), device = lastMerge.items.filter(i => i.side === 'device');
    return `<details style="background:var(--g1);border-radius:8px;padding:8px 10px;font-size:12px"><summary><strong>Last merge</strong> · ${esc(new Date(lastMerge.at).toLocaleString())} · ${lastMerge.cloud} from the cloud, ${lastMerge.device} from this device</summary><div style="margin-top:6px"><div style="font-weight:700">Added to this device from the cloud</div>${changeLines(cloud) || '<div style="color:var(--g4)">Nothing</div>'}<div style="font-weight:700;margin-top:8px">Sent from this device to the cloud</div>${changeLines(device) || '<div style="color:var(--g4)">Nothing</div>'}</div></details>`;
  }
  function reviewHtml() {
    const pm = pendingMerge, result = pm.result;
    const cloud = result.changes.filter(c => c.side === 'cloud').map(c => ({op:c.op, what:prettyPath(c.path), label:c.label}));
    const device = result.changes.filter(c => c.side === 'device').map(c => ({op:c.op, what:prettyPath(c.path), label:c.label}));
    const who = pm.remoteMeta ? `Cloud copy: revision ${pm.remoteRevision} saved by <strong>${esc(pm.remoteMeta.actor)}</strong>${pm.remoteMeta.at ? ' on ' + esc(new Date(pm.remoteMeta.at).toLocaleString()) : ''}.` : `Cloud copy: revision ${pm.remoteRevision}.`;
    const rows = result.conflicts.map((c, i) => {
      const choice = pm.choices[c.key];
      const lines = AFM_MERGE.describeDifference(c).map(l => `<div style="color:var(--g4)">${esc(l)}</div>`).join('');
      return `<div style="padding:8px 0;border-bottom:1px solid var(--g1)"><strong>${esc(prettyPath(c.path))}</strong> · ${esc(c.label)}<div style="color:var(--g4)">${esc(c.kind)}</div>${lines}<div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:6px"><label><input type="radio" name="afm-merge-${i}" ${choice === 'local' ? 'checked' : ''} onchange="AFM_CLOUD.chooseConflict(${i},'local')"> Keep mine</label><label><input type="radio" name="afm-merge-${i}" ${choice === 'remote' ? 'checked' : ''} onchange="AFM_CLOUD.chooseConflict(${i},'remote')"> Use the cloud's</label></div></div>`;
    }).join('');
    const open = result.unresolved.length;
    return `<div style="background:var(--al);border-radius:8px;padding:10px;font-size:12px;color:#765500"><strong>Review before syncing</strong><div style="margin-top:5px">${who} Changes to different records were combined automatically. ${open} record${open === 1 ? ' was' : 's were'} changed on both sides and need${open === 1 ? 's' : ''} your choice. Nothing is overwritten until you apply.</div>${result.noBase ? '<div style="margin-top:5px">This device has no earlier shared copy to compare with, so nothing is deleted this time; records that exist on either side are kept.</div>' : ''}<div style="margin-top:8px"><strong>Needs your choice (${result.conflicts.length})</strong>${rows}</div><details style="margin-top:8px"><summary>Will be added to this device from the cloud (${cloud.length})</summary>${changeLines(cloud)}</details><details style="margin-top:6px"><summary>Will be sent from this device (${device.length})</summary>${changeLines(device)}</details><div style="margin-top:10px"><button class="btn-p" onclick="AFM_CLOUD.applyMerge()">Apply merge and sync</button></div><details style="margin-top:10px"><summary>Other options: replace one whole copy</summary><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn-s" onclick="AFM_CLOUD.syncNow('download')">Use Cloud Copy</button><button class="btn-s" onclick="AFM_CLOUD.syncNow('upload')">Replace Cloud Copy</button><button class="btn-s" onclick="AFM_CLOUD.saveConflictCopy()">Keep Local as a New Farm</button></div></details></div>`;
  }
  function chooseConflict(index, side) {
    const c = pendingMerge?.result?.conflicts?.[index];
    if(!c || !['local','remote'].includes(side)) return;
    pendingMerge.choices[c.key] = side;
    pendingMerge.result.unresolved = pendingMerge.result.conflicts.filter(x => !pendingMerge.choices[x.key]);
  }
  // Compare this device with the cloud copy against the last agreed base. No conflicts: apply and upload without asking.
  // Conflicts: stop and show the review panel; nothing local or remote is touched until the user applies.
  async function reconcile(farmId, remote, knownRevision) {
    if(typeof AFM_MERGE === 'undefined') {
      conflictText = `The farm changed in the cloud (revision ${remote?.revision}). Choose which copy to keep.`;
      renderControls();
      return false;
    }
    for(let attempt = 0; attempt < 3 && remote; attempt++) {
      const base = await loadBase(farmId, knownRevision);
      const choices = pendingMerge && pendingMerge.farmId === farmId ? pendingMerge.choices : {};
      const result = AFM_MERGE.merge(base ? base.state : null, snapshotEnvelope(S), remoteEnvelope(remote), choices);
      if(result.unresolved.length) {
        const live = {}; result.conflicts.forEach(c => { if(choices[c.key]) live[c.key] = choices[c.key]; });
        const remoteMeta = pendingMerge && pendingMerge.remoteRevision === Number(remote.revision) ? pendingMerge.remoteMeta : await describeRemote(farmId, remote.revision);
        pendingMerge = {farmId, choices:live, result, remoteRevision:Number(remote.revision), remoteMeta};
        conflictText = `${result.unresolved.length} record${result.unresolved.length === 1 ? ' was' : 's were'} changed here and in the cloud. Review before syncing.`;
        renderControls();
        setStatus('Sync paused: review the records changed on both sides.', true);
        return false;
      }
      await applyMerged(result.merged);
      if(await upload(S, farmId, Number(remote.revision))) {
        recordMerge(result, Number(remote.revision));
        renderControls();
        setStatus(result.changes.length ? 'Merged the cloud changes with yours. This device is synced.' : 'This device is synced to the selected farm.');
        return true;
      }
      if(!uploadConflict) return false;
      remote = await getRemote(farmId);             // the cloud moved on again while merging: compare once more
    }
    conflictText = 'The cloud copy kept changing while merging. Sync again in a moment.';
    renderControls();
    return false;
  }
  async function applyMerge() {
    if(!pendingMerge) return;
    if(syncing || switchingFarm) { setStatus('Wait for the current cloud operation to finish.', true); return; }
    const open = pendingMerge.result.conflicts.filter(c => !pendingMerge.choices[c.key]).length;
    if(open) { setStatus(`Choose Keep mine or Use the cloud's for ${open} more record${open === 1 ? '' : 's'}.`, true); return; }
    syncing = true; setStatus('Merging…');
    try {
      const farmId = pendingMerge.farmId;
      const settings = FARM_SETTINGS.get();
      if(settings.cloudFarmId !== farmId) throw new Error('The selected farm changed. Start the sync again.');
      const remote = await getRemote(farmId);
      if(!remote) throw new Error('The cloud farm copy could not be loaded.');
      await reconcile(farmId, remote, Number(settings.cloudLastRevision));
    } catch(e) { setStatus(friendlyCloudError(e), true); }
    finally { syncing = false; }
  }
  async function syncNow(mode) {
    if(switchingFarm) { if(mode) setStatus('Wait for the farm switch to finish before syncing.', true); return; }
    if(syncing) { if(!mode) resyncRequested = true; return; }
    syncing = true; setStatus('Checking cloud account and farm revision…');
    try {
      if(!session?.access_token) throw new Error('Sign in to your cloud account first.');
      if(session.expires_at && Number(session.expires_at) * 1000 < Date.now() + 30000) await refreshSession();
      await refreshFarms();
      const farmId = activeFarmId();
      if(!farmId || !farms.some(f => f.id === farmId)) throw new Error('Choose a farm, create one from this device, or join with an invitation code.');
      const remote = await getRemote(farmId);
      if(!remote) throw new Error('This farm has no cloud snapshot. Create it from this device or contact its owner.');
      const membership = memberships.find(m => m.farm_id === farmId);
      if(membership?.role === 'viewer' && mode !== 'download') {
        await savePrivateFinance(S, farmId);
        setStatus('Your private financial records are synced. Shared farm records remain read-only for viewers.');
        return;
      }
      if(!membership) throw new Error('This account is no longer a member of the selected farm. Refresh your farm list or sign in again.');
      const settings = FARM_SETTINGS.get();
      const sameFarm = settings.cloudUserId === session.user.id && settings.cloudFarmId === farmId;
      const knownRevision = sameFarm ? Number(settings.cloudLastRevision) : 0;
      if(mode === 'download') {
        await useRemote(remote, farmId);
      } else if(mode === 'upload') {
        if(!confirm('Replace the shared farm with this device’s copy? Other members’ newer changes will be replaced, but the current cloud version will be saved in recovery history.')) return;
        if(await upload(S, farmId, Number(remote.revision))) setStatus('This device is synced to the selected farm.');
      } else if(!sameFarm) {
        pendingMerge = null;
        conflictText = `The selected farm is at cloud revision ${remote.revision}; this device last synced a different farm or account. Choose which copy to keep.`;
        renderControls();
      } else if(knownRevision !== Number(remote.revision)) {
        await reconcile(farmId, remote, knownRevision);
      } else {
        if(await upload(S, farmId, Number(remote.revision))) setStatus('This device is synced to the selected farm.');
        else if(uploadConflict) { const latest = await getRemote(farmId); if(latest) await reconcile(farmId, latest, knownRevision); }
      }
    } catch(e) { setStatus(friendlyCloudError(e), true); }
    finally {
      syncing = false;
      if(resyncRequested) { resyncRequested = false; scheduleSync(); }
    }
  }
  function scheduleSync() {
    if(applyingRemote || !session?.access_token) return;
    const settings = FARM_SETTINGS.get();
    if(settings.cloudUserId !== session.user.id || !settings.cloudFarmId || !Number(settings.cloudLastRevision)) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => syncNow().then(() => {}), 1800);
  }
  // Re-check membership quietly: shortly after launch and whenever the app returns to the foreground (at most every 10 minutes).
  let lastMemberCheck = 0;
  function quietMemberCheck() {
    if(!session?.access_token || farmsPromise || syncing) return;
    if(Date.now() - lastMemberCheck < 10 * 60 * 1000) return;
    lastMemberCheck = Date.now();
    refreshFarms().catch(() => { lastMemberCheck = Date.now() - 9 * 60 * 1000; /* offline or expired: keep the cached access, retry in ~1 min */ });
  }
  if(typeof window !== 'undefined') {
    window.addEventListener('load', () => setTimeout(quietMemberCheck, 800));
    document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible') quietMemberCheck(); });
  }
  return {renderControls,signIn,signUp,signOut,syncNow,scheduleSync,refreshFarms,selectFarm,createFarmFromLocal,createEmptyFarm,createInvite,emailInvite,acceptInvite,saveConflictCopy,updateMemberRole,removeMember,transferOwnership,leaveFarm,deleteFarm,showHistory,restoreVersion,canViewPrivateFinance,chooseConflict,applyMerge};
})();
