/* ==========================================================================
   KHANTE PINTE — Professional Owner POS & Admin Portal (owner.html)
   - Loud New-Order Audio Alarm + Live Realtime Alerts
   - Thermal 80mm / A4 KOT & Customer Bill Printing
   - Analytics (Today, 7d, 1m, 3m, All, Custom + CSV Export)
   - Menu Offers, Price Editor, Delete Items & Short/Long Delivery Settings
   - Voucher Code Manager
   - Rider Creation, Salary / Commission Payroll (3 Lakh = 2% Bonus) & Tips
   - Payment Gateway API & Secret Key Vault (eSewa, Khalti, Fonepay)
   ========================================================================== */

let currentUser = null;
let ownerStatus = { isOwner: false, isPrimaryOwner: false, ownerLevel: 'co_owner', actorName: 'Owner', hasAnyOwner: true, email: '' };
let ownerAuthChecking = false;
let ownerAuthSeq = 0;
let coOwnersList = [];
let coOwnersLoaded = false;
let creditParties = [];
let ownerAuditLogs = [];
let ownerAuditFilter = 'all';
let ownerAuditSearch = '';
let ownerCreditSubView = 'ledger'; // 'ledger' | 'parties'

function isPrimaryOwner() {
  return Boolean(ownerStatus?.isOwner && ownerStatus?.isPrimaryOwner);
}

function requirePrimaryOwnerUi(actionName = 'perform this action') {
  if (isPrimaryOwner()) return true;
  showToast(`Authorized Co-Owners can view details & manage orders, but only the Primary Owner can ${actionName}.`, 'error', 'Primary Owner Only');
  return false;
}

async function logOwnerActivity(actionType, verb, targetLabel, details = '') {
  try {
    if (!currentUser || !ownerStatus?.isOwner) return;
    const entry = {
      actor_id: currentUser.id,
      actor_name: (ownerStatus.actorName || storeSettings.owner_display_name || currentUser.user_metadata?.full_name || 'Owner').slice(0, 80),
      actor_email: (currentUser.email || '').slice(0, 120),
      actor_role: isPrimaryOwner() ? 'primary_owner' : 'co_owner',
      action_type: String(actionType || 'activity').slice(0, 60),
      verb: String(verb || 'changed').slice(0, 24),
      target_label: String(targetLabel || '').slice(0, 140),
      details: String(details || '').slice(0, 400)
    };
    const { data } = await sb.from('owner_audit_logs').insert(entry).select('*').maybeSingle();
    if (isPrimaryOwner()) {
      ownerAuditLogs.unshift(data || { ...entry, id: `local_${Date.now()}`, created_at: new Date().toISOString() });
      if (ownerAuditLogs.length > 250) ownerAuditLogs.length = 250;
    }
  } catch (_) {}
}
let orders = [];
let riders = [];
let staffMembers = [];
let staffPayments = [];
let menuItems = [];
let vouchers = [];
let vendors = [];
let vendorPurchases = [];
let crGoodVendors = [];
let deliveryZones = [];
let riderPayouts = [];
let businessTransactions = [];
let paymentGateways = [];
let storeSettings = {
  hours_override: 'auto',
  auto_open_time: '21:00',
  auto_close_time: '04:00',
  customer_ui_mode: 'v1',
  christmas_theme_enabled: false,
  rider_credit_due_days: 90,
  owner_display_name: 'Owner',
  business_phone: '9822551213',
  secondary_phone: '9849073408',
  whatsapp_number: '9804364438',
  contact_label_primary: 'Kitchen Desk',
  contact_label_secondary: 'Delivery Support',
  business_address: 'Biratnagar, Morang, Nepal',
  delivery_fee: 150,
  short_delivery_fee: 100,
  long_delivery_fee: 150,
  short_ride_km: 3,
  kitchen_lat: 26.5294,
  kitchen_lng: 87.2799
};

let ownerTab = 'orders';
let ownerOrderFilter = 'all';
let ownerOrderSearch = '';
let ownerShowAddRiderForm = false;
let ownerStaffSubTab = 'team'; // 'team' | 'riders'
let ownerStaffRoleFilter = 'all';
let ownerStaffSearch = '';
let ownerCrGoodFilter = 'all'; // 'all' | 'unpaid' | 'paid' | 'overdue'
let ownerCrGoodSearch = '';
let ownerCreditFilter = 'all';
let ownerCreditRiderFilter = 'all';
let ownerCreditSearch = '';
let ownerFinanceFilter = 'all';
let ownerMenuSearch = '';
let ownerMenuSubTab = 'items';
let ownerMenuCatFilter = 'all';
let ownerShowAddDishForm = false;
let ownerShowBulkOfferForm = false;
let ownerEditingMenuId = '';
let ownerShowAddInvForm = false;
let ownerEditingInvId = '';
let ownerShowAddCrGoodForm = false;
let ownerExpandedStaffId = '';
let ownerMenuLoading = false;
let ownerMenuError = '';
let ownerZoneFilter = 'all';
let ownerZoneGpsLat = null;
let ownerZoneGpsLng = null;
let ownerInvSubTab = 'stock';
let ownerInvCatFilter = 'core';
let ownerInvSearch = '';
let ownerSelfCart = {};
let ownerSelfSearch = '';
let ownerSelfCategory = 'all';
let ownerSelfStep = 'menu'; // 'menu' | 'details' (mobile 2-step; side-by-side on desktop)
let ownerSelfDeliveryFeeVal = 0;
let ownerSelfPayVal = 'cod';
let ownerAuthMode = 'password';
let pendingOwnerOtpEmail = '';
let lastRiderOtpNote = '';

// Analytics state
let analyticsRange = '7d';
let customStartDate = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
let customEndDate = new Date().toISOString().slice(0, 10);

// Loud Order Alarm state
let audioCtx = null;
let alarmAudioEl = null;
let alarmAudioUnlocked = false;
let alarmEnabled = true;
let alarmLoopId = null;
let ringingOrder = null;
let knownOrderIds = new Set();
let alarmedOrderIds = new Set();
let ordersInitialized = false;
let ownerPollId = null;

/* ==========================================================================
   LOUD NEW-ORDER NOTIFICATION SOUND ENGINE (WAV <audio> + Web Audio Fallback)
   Works reliably on Mac, Windows, Android & iPhone even after tab idle/switch
   ========================================================================== */
function buildLoudKitchenBellWavUrl() {
  try {
    const sampleRate = 22050;
    const durationSec = 1.45;
    const numSamples = Math.floor(sampleRate * durationSec);
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);
    const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);

    const chimes = [
      { freq: 880, start: 0.00, dur: 0.24 },
      { freq: 1174.66, start: 0.20, dur: 0.24 },
      { freq: 1567.98, start: 0.40, dur: 0.38 },
      { freq: 1174.66, start: 0.82, dur: 0.22 },
      { freq: 1567.98, start: 1.02, dur: 0.42 }
    ];

    for (let i = 0; i < numSamples; i++) {
      const t = i / sampleRate;
      let sample = 0;
      for (let c = 0; c < chimes.length; c++) {
        const ch = chimes[c];
        const dt = t - ch.start;
        if (dt >= 0 && dt <= ch.dur) {
          const attack = Math.min(1, dt / 0.012);
          const decay = Math.exp(-dt * 6.5);
          const env = attack * decay;
          const tone = 0.65 * Math.sin(2 * Math.PI * ch.freq * dt)
                     + 0.25 * Math.sin(2 * Math.PI * ch.freq * 1.5 * dt)
                     + 0.15 * Math.sin(2 * Math.PI * ch.freq * 2.0 * dt);
          sample += tone * env;
        }
      }
      const clamped = Math.max(-0.98, Math.min(0.98, sample * 0.92));
      view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
    }

    const blob = new Blob([buffer], { type: 'audio/wav' });
    return URL.createObjectURL(blob);
  } catch (_) {
    return '';
  }
}

function ensureAlarmAudioElement() {
  if (alarmAudioEl) return alarmAudioEl;
  const url = buildLoudKitchenBellWavUrl();
  if (!url) return null;
  const el = new Audio(url);
  el.preload = 'auto';
  el.volume = 1.0;
  alarmAudioEl = el;
  return alarmAudioEl;
}

function ensureAudioContext() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}

function unlockOwnerAlarmAudio() {
  const ctx = ensureAudioContext();
  const el = ensureAlarmAudioElement();
  if (el && !alarmAudioUnlocked) {
    try {
      el.muted = true;
      const p = el.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          el.pause();
          el.currentTime = 0;
          el.muted = false;
          alarmAudioUnlocked = true;
        }).catch(() => { el.muted = false; });
      }
    } catch (_) { el.muted = false; }
  }
  if (ctx && ctx.state === 'running' && alarmAudioUnlocked) {
    window.removeEventListener('pointerdown', unlockOwnerAlarmAudio);
    window.removeEventListener('touchstart', unlockOwnerAlarmAudio);
    window.removeEventListener('keydown', unlockOwnerAlarmAudio);
  }
}

async function playSingleLoudChime() {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try { navigator.vibrate([260, 120, 260, 120, 360]); } catch (_) {}
  }

  let playedHtmlAudio = false;
  const el = ensureAlarmAudioElement();
  if (el) {
    try {
      el.muted = false;
      el.volume = 1.0;
      el.currentTime = 0;
      await el.play();
      playedHtmlAudio = true;
      alarmAudioUnlocked = true;
    } catch (_) {}
  }

  if (playedHtmlAudio) return;

  const ctx = ensureAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') await ctx.resume();
  } catch (_) { return; }

  const now = ctx.currentTime + 0.02;
  const notes = [
    { freq: 880, start: 0.00, dur: 0.22 },
    { freq: 1174.66, start: 0.20, dur: 0.22 },
    { freq: 1567.98, start: 0.40, dur: 0.38 },
    { freq: 1174.66, start: 0.85, dur: 0.20 },
    { freq: 1567.98, start: 1.05, dur: 0.45 }
  ];

  notes.forEach(n => {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();

    osc1.type = 'triangle';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(n.freq, now + n.start);
    osc2.frequency.setValueAtTime(n.freq * 1.5, now + n.start);

    gain.gain.setValueAtTime(0.001, now + n.start);
    gain.gain.linearRampToValueAtTime(0.95, now + n.start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.01, now + n.start + n.dur);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);

    osc1.start(now + n.start);
    osc2.start(now + n.start);
    osc1.stop(now + n.start + n.dur + 0.03);
    osc2.stop(now + n.start + n.dur + 0.03);
  });
}

function shouldRingForNewOrder(order) {
  if (!order || !order.id) return false;
  if (alarmedOrderIds.has(order.id)) return false;
  if (order.source === 'owner_self') return false;
  if (order.status === 'cancelled') return false;
  // Ring for EVERY new Rider Self Order (both COD and Rider Credit!) AND new Customer Orders
  if (order.source === 'rider_self') return true;
  if (order.status === 'delivered') return false;
  return order.status === 'placed';
}

function triggerNewOrderAlarm(order) {
  if (!order || !order.id) return;
  alarmedOrderIds.add(order.id);
  ringingOrder = order;
  renderAlarmBanner();

  if (alarmEnabled) {
    playSingleLoudChime();
    if (alarmLoopId) clearInterval(alarmLoopId);
    let rings = 0;
    alarmLoopId = setInterval(() => {
      rings += 1;
      if (!ringingOrder || rings >= 15) {
        clearInterval(alarmLoopId);
        alarmLoopId = null;
        return;
      }
      playSingleLoudChime();
    }, 2100);
  }

  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(`NEW ORDER: ${formatOrderTitleCode(order, orders)}`, {
        body: `${order.customer_name} • ${formatRs(order.total)} • ${order.location_address}`,
        icon: 'assets/icons/owner-192.png'
      });
    } catch (_) {}
  }
}

function stopOrderAlarm() {
  ringingOrder = null;
  if (alarmLoopId) {
    clearInterval(alarmLoopId);
    alarmLoopId = null;
  }
  if (alarmAudioEl) {
    try { alarmAudioEl.pause(); alarmAudioEl.currentTime = 0; } catch (_) {}
  }
  renderAlarmBanner();
}

function testLoudAlarmSound() {
  alarmEnabled = true;
  unlockOwnerAlarmAudio();
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
  playSingleLoudChime();
  showToast('Order alarm sound enabled & tested!', 'success');
}

function renderAlarmBanner() {
  const host = document.getElementById('ownerAlarmHost');
  if (!host) return;
  if (!ringingOrder) {
    host.innerHTML = '';
    return;
  }
  const o = ringingOrder;
  const isRiderOrder = o.source === 'rider_self';
  const orderTitle = escapeHtml(formatOrderTitleCode(o, orders));
  const headline = isRiderOrder
    ? `NEW RIDER ORDER — ${orderTitle} (${formatRs(o.total)})`
    : `NEW ORDER RECEIVED — ${orderTitle} (${formatRs(o.total)})`;
  host.innerHTML = `
    <div class="new-order-alarm-banner">
      <div>
        <div style="font-weight:800; font-size:1rem;">
          <i class="fa-solid fa-bell fa-shake"></i> ${headline}
        </div>
        <div style="font-size:0.82rem; opacity:0.95;">
          ${escapeHtml(o.customer_name)} • ${escapeHtml(o.customer_phone)} • ${escapeHtml(o.location_address)}${isRiderOrder && o.placed_by_label ? ` • ${escapeHtml(o.placed_by_label)}` : ''}
        </div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn btn-sm" style="background:#ffffff; color:#991b1b;" onclick="acceptRingingOrder('${o.id}')">
          <i class="fa-solid fa-check"></i> Accept &amp; Stop Alarm
        </button>
        <button class="btn btn-sm" style="background:#ffffff; color:#1a1513;" onclick="printOrderKOT('${o.id}')">
          <i class="fa-solid fa-receipt"></i> Print KOT
        </button>
        <button class="btn btn-sm" style="background:rgba(255,255,255,0.2); color:#ffffff; border:1px solid #ffffff;" onclick="stopOrderAlarm()">
          Mute
        </button>
      </div>
    </div>
  `;
}

async function acceptRingingOrder(orderId) {
  stopOrderAlarm();
  await ownerUpdateOrderStatus(orderId, 'confirmed');
}

/* ==========================================================================
   AUTH & DATA SYNC
   ========================================================================== */
async function ensureCoOwnersLoaded(force = false) {
  if (coOwnersLoaded && !force) return;
  try {
    const res = await callKhanteBusiness({ action: 'owner_list_co_owners' });
    if (Array.isArray(res?.owners)) {
      coOwnersList = res.owners;
      coOwnersLoaded = true;
    }
  } catch (_) {}
}

async function initOwnerAuth(session) {
  const seq = ++ownerAuthSeq;
  currentUser = session?.user || null;
  if (!currentUser) {
    ownerAuthChecking = false;
    coOwnersLoaded = false;
    coOwnersList = [];
    creditParties = [];
    ownerAuditLogs = [];
    ownerStatus = { isOwner: false, isPrimaryOwner: false, ownerLevel: 'co_owner', actorName: 'Owner', hasAnyOwner: true, email: '' };
    document.body.classList.remove('is-co-owner');
    renderOwnerPortal();
    return;
  }

  ownerAuthChecking = true;
  renderOwnerPortal();

  try {
    // Fast-path direct RLS role check (~40ms) before falling back to Edge Function
    const fastProf = await sb.from('profiles').select('role, email, full_name, owner_level').eq('id', currentUser.id).maybeSingle();
    if (seq !== ownerAuthSeq) return;
    if (fastProf?.data?.role === 'owner') {
      const level = fastProf.data.owner_level === 'primary' ? 'primary' : 'co_owner';
      ownerStatus = {
        isOwner: true,
        isPrimaryOwner: level === 'primary',
        ownerLevel: level,
        actorName: fastProf.data.full_name || currentUser.user_metadata?.full_name || 'Owner',
        hasAnyOwner: true,
        email: fastProf.data.email || currentUser.email || ''
      };
    } else {
      const apiRes = await callKhanteApi({ action: 'check_owner_status' });
      if (seq !== ownerAuthSeq) return;
      const isOw = Boolean(apiRes?.isOwner);
      ownerStatus = {
        ...(apiRes || { isOwner: false, hasAnyOwner: true, email: currentUser.email || '' }),
        isPrimaryOwner: false,
        ownerLevel: 'co_owner',
        actorName: apiRes?.name || currentUser.user_metadata?.full_name || 'Owner'
      };
      if (isOw) {
        const lvlRes = await sb.from('profiles').select('owner_level, full_name').eq('id', currentUser.id).maybeSingle();
        if (lvlRes?.data?.owner_level === 'primary') {
          ownerStatus.isPrimaryOwner = true;
          ownerStatus.ownerLevel = 'primary';
        }
        if (lvlRes?.data?.full_name) ownerStatus.actorName = lvlRes.data.full_name;
      }
    }
    document.body.classList.toggle('is-co-owner', ownerStatus.isOwner && !ownerStatus.isPrimaryOwner);
    if (ownerStatus.isOwner) {
      await loadAllOwnerData(false, false);
      if (seq !== ownerAuthSeq) return;
      setupOwnerRealtime();
    }
  } catch (err) {
    if (seq !== ownerAuthSeq) return;
    showToast(err.message || 'Could not verify owner access.', 'error');
  } finally {
    if (seq === ownerAuthSeq) {
      ownerAuthChecking = false;
      renderOwnerPortal();
    }
  }
}

let ownerGatewaysLoaded = false;
let ownerRtTimers = {};

function patchLocalOrder(orderId, patchOrFull) {
  const idx = orders.findIndex(o => o.id === orderId);
  if (idx >= 0) {
    orders[idx] = { ...orders[idx], ...patchOrFull };
  } else if (patchOrFull && patchOrFull.id) {
    orders.unshift(patchOrFull);
    knownOrderIds.add(patchOrFull.id);
  }
}

function patchLocalRider(riderId, patchOrFull) {
  const idx = riders.findIndex(r => r.id === riderId);
  if (idx >= 0) riders[idx] = { ...riders[idx], ...patchOrFull };
}

async function ensureOwnerGatewaysLoaded() {
  if (ownerGatewaysLoaded) return;
  try {
    const gwRes = await callKhanteApi({ action: 'owner_get_payment_gateways' });
    if (gwRes && Array.isArray(gwRes.gateways)) {
      paymentGateways = gwRes.gateways;
      ownerGatewaysLoaded = true;
    }
  } catch (_) {}
}

async function refreshOwnerOrdersOnly(detectNew = false) {
  const { data } = await sb.from('orders').select('*').order('created_at', { ascending: false }).limit(350);
  if (data) {
    if (ordersInitialized && detectNew) {
      const brandNew = data.find(o => !knownOrderIds.has(o.id) && shouldRingForNewOrder(o));
      if (brandNew) triggerNewOrderAlarm(brandNew);
    }
    orders = data;
    knownOrderIds = new Set(orders.map(o => o.id));
    ordersInitialized = true;
  }
}

async function refreshOwnerRidersOnly() {
  const [ridRes, payRes] = await Promise.all([
    sb.from('riders').select('*').order('created_at', { ascending: false }),
    sb.from('rider_payouts').select('*').order('paid_at', { ascending: false }).limit(120)
  ]);
  if (ridRes.data) riders = ridRes.data;
  if (payRes.data) riderPayouts = payRes.data;
}

async function refreshOwnerZonesOnly() {
  const { data } = await sb.from('delivery_zones').select('*').order('charge', { ascending: true }).order('name', { ascending: true });
  if (data) deliveryZones = data;
}

async function refreshOwnerFinanceOnly() {
  const { data } = await sb.from('business_transactions').select('*').order('tx_date', { ascending: false }).order('created_at', { ascending: false }).limit(300);
  if (data) businessTransactions = data;
}

async function refreshOwnerCreditPartiesOnly() {
  const { data } = await sb.from('credit_parties').select('*').order('is_active', { ascending: false }).order('full_name', { ascending: true });
  if (data) creditParties = data;
}

async function refreshOwnerAuditLogsOnly() {
  if (!isPrimaryOwner()) return;
  const { data } = await sb.from('owner_audit_logs').select('*').order('created_at', { ascending: false }).limit(250);
  if (data) ownerAuditLogs = data;
}

function scheduleOwnerDebounced(key, fn, delayMs = 280) {
  if (ownerRtTimers[key]) clearTimeout(ownerRtTimers[key]);
  ownerRtTimers[key] = setTimeout(() => {
    delete ownerRtTimers[key];
    fn();
  }, delayMs);
}

async function loadOwnerMenuItems(force = false) {
  if (ownerMenuLoading && !force) return menuItems;
  ownerMenuLoading = true;
  ownerMenuError = '';
  try {
    let res = await sb
      .from('menu_items')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false });
    if (res.error) {
      res = await sb.from('menu_items').select('*');
    }
    if (res.error) throw res.error;
    menuItems = Array.isArray(res.data) ? res.data : [];
    ownerMenuError = '';
  } catch (err) {
    ownerMenuError = err?.message || 'Could not load menu items.';
  } finally {
    ownerMenuLoading = false;
    if (ownerTab === 'menu' || ownerTab === 'inventory') {
      renderOwnerTabBody();
    } else if (ownerTab === 'self_order') {
      refreshOwnerSelfMenuUI();
    }
  }
  return menuItems;
}

function refreshOwnerSelfMenuUI() {
  const catRow = document.getElementById('ownerSelfCatRow');
  if (catRow) {
    const selfCats = getOwnerSelfCategories();
    catRow.innerHTML = selfCats.map(c => `
      <button type="button" class="self-cat-pill ${ownerSelfCategory === c.id ? 'active' : ''}" data-self-cat="${escapeHtml(c.id)}" onclick="setOwnerSelfCategory('${escapeHtml(c.id)}')">
        <span>${escapeHtml(c.label)}</span>
        <span class="kp-so-cat-cnt">${c.count}</span>
      </button>
    `).join('');
  }
  const grid = document.getElementById('ownerSelfMenuGrid');
  if (grid) grid.innerHTML = renderOwnerSelfMenuCardsHtml();
  const stepMenuCnt = document.getElementById('ownerStepMenuCnt');
  if (stepMenuCnt) stepMenuCnt.textContent = String(menuItems.length);
  renderOwnerSelfCartSummaryDOM();
}

async function refreshOwnerStaffOnly() {
  if (!isPrimaryOwner()) {
    staffMembers = [];
    staffPayments = [];
    return;
  }
  const [smRes, spRes] = await Promise.all([
    sb.from('staff_members').select('*').order('is_active', { ascending: false }).order('full_name', { ascending: true }),
    sb.from('staff_payments').select('*').order('paid_date', { ascending: false }).order('created_at', { ascending: false }).limit(300)
  ]);
  if (smRes.data) staffMembers = smRes.data;
  if (spRes.data) staffPayments = spRes.data;
}

async function refreshOwnerCrGoodOnly() {
  if (!isPrimaryOwner()) {
    crGoodVendors = [];
    return;
  }
  const { data } = await sb
    .from('cr_good_vendors')
    .select('*')
    .order('taken_date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(300);
  if (data) crGoodVendors = data;
}

async function loadAllOwnerData(detectNew = false, includeGateways = false) {
  const prim = isPrimaryOwner();
  const tasks = [
    sb.from('orders').select('*').order('created_at', { ascending: false }).limit(350),
    sb.from('riders').select('*').order('created_at', { ascending: false }),
    sb.from('menu_items').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: false }),
    sb.from('store_settings').select('*').eq('id', 1).maybeSingle(),
    sb.from('vouchers').select('*').order('created_at', { ascending: false }),
    prim ? sb.from('vendors').select('*').order('created_at', { ascending: false }) : Promise.resolve({ data: [] }),
    prim ? sb.from('vendor_purchases').select('*').order('purchased_at', { ascending: false }).limit(150) : Promise.resolve({ data: [] }),
    sb.from('delivery_zones').select('*').order('charge', { ascending: true }).order('name', { ascending: true }),
    prim ? sb.from('rider_payouts').select('*').order('paid_at', { ascending: false }).limit(120) : Promise.resolve({ data: [] }),
    sb.from('business_transactions').select('*').order('tx_date', { ascending: false }).order('created_at', { ascending: false }).limit(250),
    sb.from('credit_parties').select('*').order('is_active', { ascending: false }).order('full_name', { ascending: true }),
    prim ? sb.from('owner_audit_logs').select('*').order('created_at', { ascending: false }).limit(250) : Promise.resolve({ data: [] }),
    prim ? sb.from('staff_members').select('*').order('is_active', { ascending: false }).order('full_name', { ascending: true }) : Promise.resolve({ data: [] }),
    prim ? sb.from('staff_payments').select('*').order('paid_date', { ascending: false }).order('created_at', { ascending: false }).limit(300) : Promise.resolve({ data: [] }),
    prim ? sb.from('cr_good_vendors').select('*').order('taken_date', { ascending: false }).order('created_at', { ascending: false }).limit(300) : Promise.resolve({ data: [] })
  ];

  const [ordRes, ridRes, menuRes, cfgRes, vRes, vendRes, purRes, zoneRes, payRes, txRes, cpRes, auditRes, smRes, spRes, crgRes] = await Promise.all(tasks);

  if (ordRes.data) {
    if (ordersInitialized && detectNew) {
      const brandNew = ordRes.data.find(o => !knownOrderIds.has(o.id) && shouldRingForNewOrder(o));
      if (brandNew) triggerNewOrderAlarm(brandNew);
    }
    orders = ordRes.data;
    knownOrderIds = new Set(orders.map(o => o.id));
    ordersInitialized = true;
  }
  if (ridRes.data) riders = ridRes.data;
  if (menuRes?.data) {
    menuItems = menuRes.data;
    ownerMenuError = '';
  } else if (menuRes?.error) {
    await loadOwnerMenuItems(true);
  }
  if (cfgRes.data) storeSettings = { ...storeSettings, ...cfgRes.data };
  if (vRes.data) vouchers = vRes.data;
  vendors = prim && Array.isArray(vendRes?.data) ? vendRes.data : [];
  vendorPurchases = prim && Array.isArray(purRes?.data) ? purRes.data : [];
  crGoodVendors = prim && Array.isArray(crgRes?.data) ? crgRes.data : [];
  if (zoneRes.data) deliveryZones = zoneRes.data;
  riderPayouts = prim && Array.isArray(payRes?.data) ? payRes.data : [];
  if (txRes.data) businessTransactions = txRes.data;
  if (cpRes?.data) creditParties = cpRes.data;
  ownerAuditLogs = prim && Array.isArray(auditRes?.data) ? auditRes.data : [];
  staffMembers = prim && Array.isArray(smRes?.data) ? smRes.data : [];
  staffPayments = prim && Array.isArray(spRes?.data) ? spRes.data : [];

  if (includeGateways && isPrimaryOwner() && !ownerGatewaysLoaded) {
    ensureOwnerGatewaysLoaded().then(() => {
      if (ownerTab === 'payments') renderOwnerTabBody();
    });
  }
}

let ownerRealtimeSubscribed = false;
function setupOwnerRealtime() {
  if (ownerRealtimeSubscribed) return;
  ownerRealtimeSubscribed = true;
  sb.channel('kp_owner_realtime')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders' }, (payload) => {
      if (payload.new && payload.new.id) {
        const isFresh = !knownOrderIds.has(payload.new.id);
        patchLocalOrder(payload.new.id, payload.new);
        if (isFresh && shouldRingForNewOrder(payload.new)) triggerNewOrderAlarm(payload.new);
        renderOwnerPortal();
      }
      scheduleOwnerDebounced('orders', async () => {
        await refreshOwnerOrdersOnly(false);
        renderOwnerPortal();
      }, 350);
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders' }, (payload) => {
      if (payload.new && payload.new.id) {
        patchLocalOrder(payload.new.id, payload.new);
        renderOwnerPortal();
        return;
      }
      scheduleOwnerDebounced('orders', async () => {
        await refreshOwnerOrdersOnly(false);
        renderOwnerPortal();
      }, 350);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'riders' }, () => {
      scheduleOwnerDebounced('riders', async () => {
        await refreshOwnerRidersOnly();
        renderOwnerPortal();
      }, 300);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rider_payouts' }, () => {
      scheduleOwnerDebounced('riders', async () => {
        await refreshOwnerRidersOnly();
        if (ownerTab === 'riders') renderOwnerTabBody();
      }, 300);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_zones' }, () => {
      scheduleOwnerDebounced('zones', async () => {
        await refreshOwnerZonesOnly();
        if (ownerTab === 'menu') renderOwnerTabBody();
      }, 300);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'credit_parties' }, () => {
      scheduleOwnerDebounced('credit_parties', async () => {
        await refreshOwnerCreditPartiesOnly();
        if (ownerTab === 'credits' || ownerTab === 'self_order') renderOwnerTabBody();
      }, 300);
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'owner_audit_logs' }, (payload) => {
      if (isPrimaryOwner() && payload?.new?.id) {
        if (!ownerAuditLogs.some(l => l.id === payload.new.id)) {
          ownerAuditLogs.unshift(payload.new);
          if (ownerAuditLogs.length > 250) ownerAuditLogs.length = 250;
        }
        if (ownerTab === 'audit') renderOwnerTabBody();
      }
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_members' }, () => {
      scheduleOwnerDebounced('staff', async () => {
        await refreshOwnerStaffOnly();
        if (ownerTab === 'riders') renderOwnerTabBody();
      }, 300);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_payments' }, () => {
      scheduleOwnerDebounced('staff', async () => {
        await refreshOwnerStaffOnly();
        if (ownerTab === 'riders' || ownerTab === 'analytics') renderOwnerTabBody();
      }, 300);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'cr_good_vendors' }, () => {
      if (!isPrimaryOwner()) return;
      scheduleOwnerDebounced('cr_good_vendors', async () => {
        await refreshOwnerCrGoodOnly();
        if (ownerTab === 'vendors') renderOwnerTabBody();
      }, 300);
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'store_settings' }, (payload) => {
      if (payload?.new) {
        storeSettings = { ...storeSettings, ...payload.new };
        renderOwnerPortal();
      }
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_items' }, () => {
      scheduleOwnerDebounced('menu', async () => {
        await loadOwnerMenuItems(true);
      }, 350);
    })
    .subscribe();

  // Lightweight 12-second order-only poll (runs even in background tabs so new order alarm NEVER misses!)
  if (!ownerPollId) {
    ownerPollId = setInterval(async () => {
      if (!ownerStatus.isOwner) return;
      const prevTopId = orders[0]?.id || '';
      const prevCount = orders.length;
      await refreshOwnerOrdersOnly(true);
      if ((orders.length !== prevCount || (orders[0]?.id || '') !== prevTopId) && (ownerTab === 'orders' || ownerTab === 'credits')) {
        renderOwnerPortal();
      }
    }, 12000);
  }
}

async function ownerGoogleSignIn() { await startGoogleOAuth('ownerPassEmail'); }

async function ownerPasswordSignIn(e) {
  e.preventDefault();
  ensureAudioContext();
  const email = document.getElementById('ownerPassEmail').value.trim().toLowerCase();
  const password = document.getElementById('ownerPassWord').value;
  if (!isValidRealEmail(email) || !password) return showToast('Enter your Owner email and password.', 'error');

  const idleHtml = '<i class="fa-solid fa-right-to-bracket"></i> Sign In';
  const btn = document.getElementById('ownerPassSubmitBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-inline"></span> Signing In...';
  let isLockedHold = false;
  try {
    await kpSecurePasswordLogin('owner', email, password, 'ownerHoldNotice', 'ownerPassSubmitBtn', idleHtml);
    showToast('Signed in to Owner Dashboard.', 'success');
  } catch (err) {
    isLockedHold = Boolean(err?.locked);
    showToast(err.message || 'Incorrect email or password.', 'error', isLockedHold ? 'Login Temporarily Paused' : 'Incorrect Password');
    if (!isLockedHold) {
      btn.disabled = false;
      btn.innerHTML = idleHtml;
    }
  }
}

async function ownerSendEmailOtp(e) {
  e.preventDefault();
  const email = document.getElementById('ownerEmailIn').value.trim().toLowerCase();
  if (!isValidRealEmail(email)) return showToast('Enter a valid email address.', 'error');
  const btn = document.getElementById('ownerSendOtpBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-inline"></span> Sending OTP...';
  try {
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    if (error) throw error;
    pendingOwnerOtpEmail = email;
    renderOwnerPortal();
    showToast(`OTP sent to ${email}.`, 'success');
  } catch (err) {
    showToast(err.message || 'Could not send OTP.', 'error');
    btn.disabled = false;
    btn.textContent = 'Send OTP';
  }
}

async function ownerVerifyEmailOtp(e) {
  e.preventDefault();
  const token = document.getElementById('ownerOtpIn').value.trim();
  if (!pendingOwnerOtpEmail || token.length < 6) return showToast('Enter the 6-digit code.', 'error');
  try {
    let { error } = await sb.auth.verifyOtp({ email: pendingOwnerOtpEmail, token, type: 'email' });
    if (error) error = (await sb.auth.verifyOtp({ email: pendingOwnerOtpEmail, token, type: 'signup' })).error;
    if (error) throw error;
    pendingOwnerOtpEmail = '';
    showToast('Signed in.', 'success');
  } catch (err) {
    showToast(err.message || 'Invalid or expired OTP.', 'error');
  }
}

async function claimInitialOwnerAccount() {
  try {
    await callKhanteApi({ action: 'claim_initial_owner' });
    showToast('Owner account activated.', 'success');
    const { data: { session } } = await sb.auth.getSession();
    await initOwnerAuth(session);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function logoutOwner() {
  stopOrderAlarm();
  await sb.auth.signOut();
  pendingOwnerOtpEmail = '';
  showToast('Signed out.', 'info');
}

/* ==========================================================================
   DIRECT USB ESC/POS THERMAL PRINTER ENGINE (80mm POS80 — Zero Driver Needed!)
   Works natively in Chrome on MacBook M4 Pro / Intel Mac / Windows
   ========================================================================== */
const kpUsbPrinter = {
  device: null,
  interfaceNumber: 0,
  endpointOut: 1,
  name: ''
};
const KP_USB_COLS = 48; // Standard 80mm thermal receipt width (Font A = 48 chars)

function kpUsbAscii(str) {
  return String(str ?? '')
    .replace(/[•·]/g, '-')
    .replace(/[–—]/g, '-')
    .replace(/[×]/g, 'x')
    .replace(/[₹]/g, 'Rs.')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function kpEscPosBuilder() {
  const chunks = [];
  const enc = new TextEncoder();
  const pushBytes = (...b) => chunks.push(new Uint8Array(b));
  const pushText = (txt) => chunks.push(enc.encode(txt));

  return {
    init() { pushBytes(0x1B, 0x40); return this; },                     // ESC @
    align(mode) { pushBytes(0x1B, 0x61, mode); return this; },          // 0=left, 1=center, 2=right
    bold(on) { pushBytes(0x1B, 0x45, on ? 1 : 0); return this; },       // ESC E n
    size(w, h) {                                                         // GS ! n (w,h in 1..2)
      const val = ((Math.max(1, Math.min(2, w)) - 1) << 4) | (Math.max(1, Math.min(2, h)) - 1);
      pushBytes(0x1D, 0x21, val);
      return this;
    },
    invert(on) { pushBytes(0x1D, 0x42, on ? 1 : 0); return this; },     // GS B n (white on black badge)
    text(s = '') { pushText(kpUsbAscii(s) + '\n'); return this; },
    wrapText(prefix, body, cols = KP_USB_COLS) {
      const full = kpUsbAscii(prefix ? `${prefix}${body}` : body);
      let rem = full;
      while (rem.length > cols) {
        let cut = rem.lastIndexOf(' ', cols);
        if (cut < Math.floor(cols * 0.4)) cut = cols;
        pushText(rem.slice(0, cut).trim() + '\n');
        rem = rem.slice(cut).trim();
      }
      if (rem) pushText(rem + '\n');
      return this;
    },
    hr(ch = '-') { pushText(ch.repeat(KP_USB_COLS) + '\n'); return this; },
    row2(left, right, cols = KP_USB_COLS) {
      const l = kpUsbAscii(left);
      const r = kpUsbAscii(right);
      const space = Math.max(1, cols - l.length - r.length);
      if (l.length + r.length + 1 > cols) {
        const maxL = Math.max(8, cols - r.length - 1);
        pushText(l.slice(0, maxL) + ' ' + r + '\n');
      } else {
        pushText(l + ' '.repeat(space) + r + '\n');
      }
      return this;
    },
    feed(lines = 4) { pushBytes(0x1B, 0x64, lines); return this; },     // ESC d n
    cut() { pushBytes(0x1D, 0x56, 66, 0); return this; },               // GS V 66 0 (partial cut)
    toUint8Array() {
      const total = chunks.reduce((s, c) => s + c.length, 0);
      const out = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) { out.set(c, off); off += c.length; }
      return out;
    }
  };
}

function kpFindPrinterEndpoints(device) {
  const cfg = device.configuration || device.configurations?.[0];
  if (!cfg) return null;
  // Prefer USB Printer Class (7) interface with a bulk OUT endpoint
  for (const iface of cfg.interfaces || []) {
    for (const alt of iface.alternates || []) {
      if (alt.interfaceClass === 7) {
        const ep = (alt.endpoints || []).find(e => e.direction === 'out' && e.type === 'bulk');
        if (ep) return { interfaceNumber: iface.interfaceNumber, alternateSetting: alt.alternateSetting, endpointOut: ep.endpointNumber };
      }
    }
  }
  // Fallback: any interface with a bulk OUT endpoint (handles vendor-class POS80 firmware)
  for (const iface of cfg.interfaces || []) {
    for (const alt of iface.alternates || []) {
      const ep = (alt.endpoints || []).find(e => e.direction === 'out' && e.type === 'bulk');
      if (ep) return { interfaceNumber: iface.interfaceNumber, alternateSetting: alt.alternateSetting, endpointOut: ep.endpointNumber };
    }
  }
  return null;
}

async function kpOpenUsbPrinterDevice(device) {
  if (!device.opened) await device.open();
  if (!device.configuration && device.configurations?.length) {
    await device.selectConfiguration(device.configurations[0].configurationValue);
  }
  const epInfo = kpFindPrinterEndpoints(device);
  if (!epInfo) throw new Error('No bulk print endpoint found on this USB device.');
  await device.claimInterface(epInfo.interfaceNumber);
  if (epInfo.alternateSetting) {
    try { await device.selectAlternateInterface(epInfo.interfaceNumber, epInfo.alternateSetting); } catch {}
  }
  kpUsbPrinter.device = device;
  kpUsbPrinter.interfaceNumber = epInfo.interfaceNumber;
  kpUsbPrinter.endpointOut = epInfo.endpointOut;
  kpUsbPrinter.name = device.productName || device.manufacturerName || 'POS80 USB Printer';
  return kpUsbPrinter;
}

async function kpSendRawEscPos(bytes) {
  if (!kpUsbPrinter.device) throw new Error('USB printer not connected.');
  const dev = kpUsbPrinter.device;
  if (!dev.opened) await kpOpenUsbPrinterDevice(dev);
  // Send in clean 4KB chunks for rock-solid POS80 reliability
  const CHUNK = 4096;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    const res = await dev.transferOut(kpUsbPrinter.endpointOut, slice);
    if (res.status !== 'ok') {
      throw new Error(`USB transfer failed (${res.status})`);
    }
  }
}

async function connectThermalUsbPrinter() {
  if (!navigator.usb) {
    return showToast('Direct USB printing requires Google Chrome or Edge on desktop.', 'error');
  }
  try {
    const device = await navigator.usb.requestDevice({ filters: [] });
    await kpOpenUsbPrinterDevice(device);
    renderOwnerPortal();
    showToast(`Connected to ${kpUsbPrinter.name}! Print KOT & Bill now print directly with auto-cut.`, 'success', 'Thermal Printer Ready');
  } catch (err) {
    if (err?.name === 'NotFoundError') return; // User cancelled picker
    const msg = String(err?.message || '');
    if (/claim|busy|access|unable/i.test(msg)) {
      showToast('Printer is busy in macOS. Remove "POS80 Printer USB" from System Settings → Printers & Scanners, turn printer OFF & ON, then click Connect again.', 'error', 'Release macOS Print Queue');
    } else {
      showToast(msg || 'Could not connect to USB printer.', 'error');
    }
  }
}

async function disconnectThermalUsbPrinter() {
  try {
    if (kpUsbPrinter.device) {
      try { await kpUsbPrinter.device.releaseInterface(kpUsbPrinter.interfaceNumber); } catch {}
      try { await kpUsbPrinter.device.close(); } catch {}
    }
  } catch {}
  kpUsbPrinter.device = null;
  kpUsbPrinter.name = '';
  renderOwnerPortal();
  showToast('USB thermal printer disconnected.', 'info');
}

async function testThermalUsbPrinter() {
  if (!kpUsbPrinter.device) return connectThermalUsbPrinter();
  try {
    const b = kpEscPosBuilder()
      .init()
      .align(1).bold(true).size(2, 2).text('KHANTE PINTE')
      .size(1, 1).bold(false).text('Biratnagar - 80mm POS Thermal Test')
      .hr('=')
      .align(0)
      .row2('Printer:', kpUsbPrinter.name)
      .row2('Status:', 'CONNECTED OK')
      .row2('Time:', new Date().toLocaleTimeString())
      .hr('-')
      .align(1).bold(true).text('READY FOR KOT & BILL PRINTING!')
      .bold(false)
      .feed(4)
      .cut();
    await kpSendRawEscPos(b.toUint8Array());
    showToast('Test slip printed!', 'success');
  } catch (err) {
    showToast(err?.message || 'Test print failed. Check USB cable & power.', 'error');
  }
}

async function kpAutoReconnectUsbPrinter() {
  if (!navigator.usb) return;
  try {
    const devs = await navigator.usb.getDevices();
    for (const d of devs) {
      try {
        await kpOpenUsbPrinterDevice(d);
        if (ownerStatus?.isOwner) renderOwnerPortal();
        break;
      } catch {}
    }
  } catch {}
}

if (typeof navigator !== 'undefined' && navigator.usb) {
  navigator.usb.addEventListener('disconnect', (ev) => {
    if (kpUsbPrinter.device && ev.device === kpUsbPrinter.device) {
      kpUsbPrinter.device = null;
      kpUsbPrinter.name = '';
      if (ownerStatus?.isOwner) renderOwnerPortal();
    }
  });
  navigator.usb.addEventListener('connect', () => {
    if (!kpUsbPrinter.device) kpAutoReconnectUsbPrinter();
  });
  setTimeout(kpAutoReconnectUsbPrinter, 800);
}

function isDiningOrder(o) {
  return Boolean(o && (o.delivery_ride_type === 'dining' || String(o.delivered_by_name || '').toLowerCase().includes('dining')));
}

function kpBuildEscPosKOT(o, rider) {
  const dailyNo = getOrderDailyNumber(o, orders);
  const dining = isDiningOrder(o);
  const b = kpEscPosBuilder()
    .init()
    .align(1)
    .bold(true).size(2, 2).text('KHANTE PINTE')
    .size(1, 1).text('*** KITCHEN ORDER TICKET (KOT) ***');
  if (dining) {
    b.bold(true).invert(true).text('  DINING ORDER - KHANTE PINTE OFFICE  ').invert(false);
  }
  b.hr('-');
  if (dailyNo) {
    b.size(2, 2).text(`ORDER #${dailyNo}`)
      .size(1, 2).text(o.order_code || '');
  } else {
    b.size(2, 2).text(o.order_code || '');
  }
  b.size(1, 1).bold(false).text(new Date(o.created_at).toLocaleString())
    .hr('-')
    .align(0)
    .wrapText('Type: ', dining
      ? 'DINING ORDER (Khante Pinte Office)'
      : `${o.placed_by_label || 'Delivery'} (${o.delivery_ride_type === 'short' ? 'Short Ride' : 'Long Ride'})`)
    .wrapText('Customer: ', o.customer_name || (dining ? 'Dining Guest' : 'Guest'));
  if (dining) {
    b.wrapText('Service: ', o.location_address || 'Dining - Khante Pinte Office');
  } else if (rider) {
    b.wrapText('Rider: ', rider.full_name || '');
  }
  b.hr('=')
    .bold(true).text('QTY   ITEM').bold(false)
    .hr('-');

  for (const it of (o.items || [])) {
    b.bold(true).size(1, 2).wrapText(`${it.qty}x  `, it.name || '', 48).size(1, 1).bold(false);
  }

  const { kitchenNote, deliveryNote } = kpSplitOrderNotes(o);
  if (kitchenNote) {
    b.hr('-')
      .bold(true).size(1, 2)
      .wrapText('KITCHEN: ', kitchenNote, 48)
      .size(1, 1).bold(false);
  }
  if (o.landmark || deliveryNote) {
    b.hr('-')
      .bold(true)
      .wrapText('NOTE: ', `${o.landmark || ''}${o.landmark && deliveryNote ? ' - ' : ''}${deliveryNote || ''}`)
      .bold(false);
  }
  b.hr('=')
    .align(1).bold(true).text(dining ? 'PREPARE FRESH & SERVE HOT (DINING)' : 'PREPARE FRESH & PACK HOT').bold(false)
    .feed(4)
    .cut();
  return b.toUint8Array();
}

function kpBuildEscPosBill(o, rider) {
  const dailyNo = getOrderDailyNumber(o, orders);
  const dining = isDiningOrder(o);
  const sched = getStoreScheduleLabels(storeSettings);
  const contact = getStoreContactConfig(storeSettings);
  const b = kpEscPosBuilder()
    .init()
    .align(1)
    .bold(true).size(2, 2).text('KHANTE PINTE')
    .size(1, 1).bold(false)
    .text(`${contact.address} - ${sched.rangeNoTz}`)
    .text(`Tel: ${contact.telLine}`)
    .hr('-');
  if (dining) {
    b.align(1).bold(true).invert(true).text('  DINING ORDER - KHANTE PINTE OFFICE  ').invert(false).bold(false).hr('-');
  }
  if (dailyNo) {
    b.align(1).bold(true).size(1, 2).text(`ORDER NO: #${dailyNo}`).size(1, 1).bold(false).hr('-');
  }
  b.align(0)
    .row2(`Bill: ${o.order_code || ''}`, new Date(o.created_at).toLocaleDateString())
    .row2(`Name: ${o.customer_name || ''}`, new Date(o.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
    .wrapText('Phone: ', o.customer_phone || '');
  if (dining) {
    b.wrapText('Order Type: ', 'DINING ORDER (Khante Pinte Office)');
    if (o.location_address) b.wrapText('Table/Area: ', o.location_address);
  } else {
    b.wrapText('Addr: ', o.location_address || '');
    if (o.landmark) b.wrapText('Landmark: ', o.landmark);
    if (rider) b.wrapText('Rider: ', `${rider.full_name} (${rider.phone})`);
  }

  b.hr('=')
    .bold(true).row2('ITEM (QTY x RATE)', 'AMOUNT').bold(false)
    .hr('-');

  for (const it of (o.items || [])) {
    const amt = Number(it.price || 0) * Number(it.qty || 1);
    b.row2(`${it.name} (${it.qty}x${it.price})`, `Rs.${amt}`);
  }

  b.hr('-')
    .row2('Subtotal', `Rs. ${o.subtotal}`);
  if (Number(o.discount || 0) > 0) {
    b.row2(`Discount${o.voucher_code ? ' (' + o.voucher_code + ')' : ''}`, `-Rs. ${o.discount}`);
  }
  if (dining) {
    b.row2('Dining (Khante Pinte Office)', `Rs. ${Number(o.delivery_fee || 0)}`);
  } else {
    b.row2(`Delivery (${o.delivery_ride_type === 'short' ? 'Short' : 'Long'})`, `Rs. ${o.delivery_fee}`);
  }
  if (Number(o.rider_tip || 0) > 0) {
    b.row2(dining ? 'Service Tip' : 'Rider Tip', `Rs. ${o.rider_tip}`);
  }
  b.hr('=')
    .bold(true).size(1, 2).row2('GRAND TOTAL', `Rs. ${o.total}`).size(1, 1).bold(false)
    .hr('=')
    .align(1)
    .wrapText('Payment: ', o.payment_detail || '')
    .bold(true).invert(true).text(o.payment_paid ? '   PAID   ' : (dining ? '  PAY AT COUNTER (DINING)  ' : '  COLLECT CASH ON DELIVERY  ')).invert(false).bold(false)
    .hr('-')
    .text(dining ? 'Thank you for dining at Khante Pinte!' : 'Thank you for ordering from Khante Pinte!')
    .feed(4)
    .cut();
  return b.toUint8Array();
}

/* ==========================================================================
   PROFESSIONAL KOT & BILL PRINT ENGINE (Direct USB ESC/POS + Browser Fallback)
   ========================================================================== */
async function printOrderKOT(orderId) {
  const o = orders.find(x => x.id === orderId);
  if (!o) return;
  const dining = isDiningOrder(o);
  const rider = dining ? null : riders.find(r => r.id === o.rider_id);
  const dailyNo = getOrderDailyNumber(o, orders);

  // 1. Direct USB ESC/POS Thermal Print (Instant 1-click, zero drivers, auto-cut!)
  if (kpUsbPrinter.device) {
    try {
      await kpSendRawEscPos(kpBuildEscPosKOT(o, rider));
      showToast(`KOT ${formatOrderTitleCode(o, orders)} printed directly on ${kpUsbPrinter.name}!`, 'success');
      return;
    } catch (err) {
      showToast(`USB print error: ${err?.message || 'Check printer power/cable'}. Reconnect USB Printer at top.`, 'error');
      return;
    }
  }

  // 2. Fallback: Clean Browser Print Popup (for A4 / PDF / driver-installed printers)
  const w = window.open('', '_blank', 'width=380,height=640');
  if (!w) return showToast('Allow popups to print KOT.', 'error');

  w.document.write(`<!DOCTYPE html><html><head><title>KOT - ${dailyNo ? '#' + dailyNo + ' ' : ''}${escapeHtml(o.order_code)}</title>
  <style>
    @page { size: 80mm auto; margin: 4mm; }
    body { font-family: 'Courier New', monospace; width: 72mm; margin: 0 auto; color: #000; font-size: 12px; }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .big { font-size: 20px; font-weight: 800; letter-spacing: 1px; }
    .sub-code { font-size: 14px; font-weight: 700; letter-spacing: 0.6px; margin-top: 2px; }
    .dining-banner { background: #000; color: #fff; text-align: center; font-weight: 800; font-size: 12px; padding: 4px 6px; margin: 5px 0; letter-spacing: 0.5px; }
    .line { border-top: 1px dashed #000; margin: 7px 0; }
    table { width: 100%; border-collapse: collapse; }
    th, td { text-align: left; padding: 4px 0; vertical-align: top; }
    .qty { width: 34px; font-size: 15px; font-weight: 800; }
    .note { border: 1px solid #000; padding: 6px; margin-top: 8px; font-weight: 700; }
  </style></head><body>
    <div class="center bold" style="font-size:16px;">KHANTE PINTE</div>
    <div class="center bold">*** KITCHEN ORDER TICKET (KOT) ***</div>
    ${dining ? `<div class="dining-banner">DINING ORDER — KHANTE PINTE OFFICE</div>` : ''}
    <div class="line"></div>
    ${dailyNo ? `<div class="center big">ORDER #${dailyNo}</div><div class="center sub-code">${escapeHtml(o.order_code)}</div>` : `<div class="center big">${escapeHtml(o.order_code)}</div>`}
    <div class="center">${new Date(o.created_at).toLocaleString()}</div>
    <div class="line"></div>
    <div><strong>Type:</strong> ${dining ? 'DINING ORDER (Khante Pinte Office)' : `${escapeHtml(o.placed_by_label || 'Delivery')} (${o.delivery_ride_type === 'short' ? 'Short Ride' : 'Long Ride'})`}</div>
    <div><strong>Customer:</strong> ${escapeHtml(o.customer_name)}</div>
    ${dining ? `<div><strong>Dining Location:</strong> ${escapeHtml(o.location_address || 'Khante Pinte Office')}</div>` : (rider ? `<div><strong>Rider:</strong> ${escapeHtml(rider.full_name)}</div>` : '')}
    <div class="line"></div>
    <table>
      <thead><tr><th class="qty">QTY</th><th>ITEM</th></tr></thead>
      <tbody>
        ${(o.items || []).map(it => `
          <tr>
            <td class="qty">${it.qty}x</td>
            <td class="bold" style="font-size:14px;">${escapeHtml(it.name)}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
    ${(() => {
      const { kitchenNote, deliveryNote } = kpSplitOrderNotes(o);
      const kHtml = kitchenNote ? `<div class="note" style="font-size:14px; border-width:2px;">KITCHEN NOTE: ${escapeHtml(kitchenNote)}</div>` : '';
      const dTxt = [o.landmark || '', deliveryNote || ''].filter(Boolean).join(' — ');
      const dHtml = dTxt ? `<div class="note">NOTE: ${escapeHtml(dTxt)}</div>` : '';
      return kHtml + dHtml;
    })()}
    <div class="line"></div>
    <div class="center bold">${dining ? 'PREPARE FRESH &amp; SERVE HOT (DINING)' : 'PREPARE FRESH &amp; PACK HOT'}</div>
    <script>window.onload = function(){ window.print(); };</script>
  </body></html>`);
  w.document.close();
}

async function printOrderBill(orderId) {
  const o = orders.find(x => x.id === orderId);
  if (!o) return;
  const dining = isDiningOrder(o);
  const rider = dining ? null : riders.find(r => r.id === o.rider_id);
  const dailyNo = getOrderDailyNumber(o, orders);

  // 1. Direct USB ESC/POS Thermal Print (Instant 1-click, zero drivers, auto-cut!)
  if (kpUsbPrinter.device) {
    try {
      await kpSendRawEscPos(kpBuildEscPosBill(o, rider));
      showToast(`Bill ${formatOrderTitleCode(o, orders)} printed directly on ${kpUsbPrinter.name}!`, 'success');
      return;
    } catch (err) {
      showToast(`USB print error: ${err?.message || 'Check printer power/cable'}. Reconnect USB Printer at top.`, 'error');
      return;
    }
  }

  // 2. Fallback: Clean Browser Print Popup
  const w = window.open('', '_blank', 'width=420,height=720');
  if (!w) return showToast('Allow popups to print Bill.', 'error');

  const logoAbs = new URL('assets/logo.jpg', window.location.href).href;

  w.document.write(`<!DOCTYPE html><html><head><title>Bill - ${dailyNo ? '#' + dailyNo + ' ' : ''}${escapeHtml(o.order_code)}</title>
  <style>
    @page { size: 80mm auto; margin: 4mm; }
    body { font-family: Arial, Helvetica, sans-serif; width: 74mm; margin: 0 auto; color: #111; font-size: 12px; }
    .center { text-align: center; }
    .logo { width: 54px; height: 54px; border-radius: 50%; object-fit: contain; border: 1.5px solid #772728; margin: 0 auto 4px; display: block; }
    .brand { font-size: 17px; font-weight: 800; color: #772728; letter-spacing: 0.8px; }
    .sub { font-size: 10px; color: #444; }
    .day-no-box { text-align: center; font-size: 15px; font-weight: 800; letter-spacing: 0.6px; border: 1.5px solid #111; padding: 3px 6px; margin: 4px 0 7px; }
    .dining-box { text-align: center; font-size: 12px; font-weight: 800; background: #772728; color: #fff; padding: 4px 6px; margin: 5px 0 6px; letter-spacing: 0.5px; }
    .line { border-top: 1px dashed #333; margin: 8px 0; }
    table { width: 100%; border-collapse: collapse; }
    th { border-bottom: 1px solid #333; padding: 4px 0; font-size: 11px; text-align: left; }
    td { padding: 4px 0; font-size: 11.5px; vertical-align: top; }
    .num { text-align: right; white-space: nowrap; }
    .tot-row { display: flex; justify-content: space-between; margin: 3px 0; font-size: 12px; }
    .grand { font-size: 15px; font-weight: 800; border-top: 1.5px solid #111; border-bottom: 1.5px solid #111; padding: 5px 0; margin: 6px 0; }
    .badge { display: inline-block; padding: 2px 7px; border: 1px solid #111; font-weight: 700; font-size: 11px; margin-top: 4px; }
  </style></head><body>
    <img src="${logoAbs}" class="logo" alt="Khante Pinte" />
    <div class="center brand">KHANTE PINTE</div>
    <div class="center sub">${escapeHtml(getStoreContactConfig(storeSettings).address)} • ${escapeHtml(getStoreScheduleLabels(storeSettings).rangeFull)}</div>
    <div class="center sub">Tel: ${escapeHtml(getStoreContactConfig(storeSettings).telLine)}</div>
    <div class="line"></div>
    ${dining ? `<div class="dining-box">DINING ORDER — KHANTE PINTE OFFICE</div>` : ''}
    ${dailyNo ? `<div class="day-no-box">ORDER NO: #${dailyNo}</div>` : ''}
    <div class="tot-row"><span><strong>Bill No:</strong> ${escapeHtml(o.order_code)}</span><span>${new Date(o.created_at).toLocaleDateString()}</span></div>
    <div class="tot-row"><span><strong>Customer:</strong> ${escapeHtml(o.customer_name)}</span><span>${new Date(o.created_at).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}</span></div>
    <div><strong>Phone:</strong> ${escapeHtml(o.customer_phone)}</div>
    ${dining
      ? `<div><strong>Order Type:</strong> Dining Order (Khante Pinte Office)</div>
         ${o.location_address ? `<div><strong>Table / Area:</strong> ${escapeHtml(o.location_address)}</div>` : ''}`
      : `<div><strong>Address:</strong> ${escapeHtml(o.location_address)}</div>
         ${o.landmark ? `<div><strong>Landmark:</strong> ${escapeHtml(o.landmark)}</div>` : ''}
         ${rider ? `<div><strong>Rider:</strong> ${escapeHtml(rider.full_name)} (${escapeHtml(rider.phone)})</div>` : ''}`
    }
    <div class="line"></div>
    <table>
      <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amt</th></tr></thead>
      <tbody>
        ${(o.items || []).map(it => `
          <tr>
            <td>${escapeHtml(it.name)}</td>
            <td class="num">${it.qty}</td>
            <td class="num">${it.price}</td>
            <td class="num">${it.price * it.qty}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
    <div class="line"></div>
    <div class="tot-row"><span>Subtotal</span><span>Rs. ${o.subtotal}</span></div>
    ${o.discount > 0 ? `<div class="tot-row"><span>Voucher ${o.voucher_code ? '(' + escapeHtml(o.voucher_code) + ')' : ''}</span><span>- Rs. ${o.discount}</span></div>` : ''}
    ${dining
      ? `<div class="tot-row"><span>Dining Service (Khante Pinte Office)</span><span>Rs. ${Number(o.delivery_fee || 0)}</span></div>`
      : `<div class="tot-row"><span>Delivery (${o.delivery_ride_type === 'short' ? 'Short Ride' : 'Long Ride'}${o.distance_km ? ' • ' + o.distance_km + 'km' : ''})</span><span>Rs. ${o.delivery_fee}</span></div>`
    }
    ${o.rider_tip > 0 ? `<div class="tot-row"><span>${dining ? 'Service Tip' : 'Rider Tip'}</span><span>Rs. ${o.rider_tip}</span></div>` : ''}
    <div class="tot-row grand"><span>GRAND TOTAL</span><span>Rs. ${o.total}</span></div>
    <div class="center">
      <div><strong>Payment:</strong> ${escapeHtml(o.payment_detail)}</div>
      <div class="badge">${o.payment_paid ? 'PAID' : (dining ? 'PAY AT COUNTER (DINING)' : 'COLLECT CASH ON DELIVERY')}</div>
    </div>
    <div class="line"></div>
    <div class="center sub">${dining ? 'Thank you for dining at Khante Pinte!' : 'Thank you for ordering from Khante Pinte!'}</div>
    <script>window.onload = function(){ window.print(); };</script>
  </body></html>`);
  w.document.close();
}

/* ==========================================================================
   RENDER OWNER PORTAL
   ========================================================================== */
function renderOwnerPortal() {
  const wrap = document.getElementById('ownerPortalContainer');
  const bnav = document.getElementById('ownerBottomNav');
  const refreshBtn = document.getElementById('ownerRefreshBtn');
  if (!wrap) return;

  if (!currentUser) {
    if (bnav) bnav.classList.add('hidden');
    if (refreshBtn) refreshBtn.classList.add('hidden');
    wrap.innerHTML = `
      <div class="rp-login-wrap">
        <div class="rp-login-brand">
          <div class="rp-login-logo">
            <img src="assets/logo.jpg" alt="Khante Pinte" />
          </div>
          <h2 class="rp-login-title">Owner Business Portal</h2>
          <p class="rp-login-sub">Sign in to manage Khante Pinte POS, orders, credits &amp; payroll</p>
        </div>

        <div class="seg-tabs">
          <button type="button" class="seg-tab ${ownerAuthMode === 'password' ? 'active' : ''}" onclick="ownerAuthMode='password'; renderOwnerPortal()">Email &amp; Password</button>
          <button type="button" class="seg-tab ${ownerAuthMode === 'otp' ? 'active' : ''}" onclick="ownerAuthMode='otp'; renderOwnerPortal()">Email OTP</button>
        </div>

        ${ownerAuthMode === 'password' ? `
          <form onsubmit="ownerPasswordSignIn(event)" class="form-grid" style="text-align:left;">
            <div class="form-group">
              <label class="form-label">Admin Email <span class="req">*</span></label>
              <input type="email" id="ownerPassEmail" class="form-input" placeholder="admin@gmail.com" autocomplete="email" required />
            </div>
            <div class="form-group">
              <label class="form-label">Password <span class="req">*</span></label>
              <div class="pw-input-wrap">
                <input type="password" id="ownerPassWord" class="form-input" placeholder="Enter password" autocomplete="current-password" required />
                <button type="button" class="pw-eye-btn" onmousedown="event.preventDefault()" onclick="kpTogglePasswordVisibility('ownerPassWord', this)" title="Show password" aria-label="Show password" aria-pressed="false">${KP_EYE_SHOW_SVG}</button>
              </div>
            </div>
            <div id="ownerHoldNotice" class="auth-hold-notice hidden" role="alert"></div>
            <button type="submit" id="ownerPassSubmitBtn" class="btn btn-primary btn-block" style="min-height:46px; font-weight:700;">
              <i class="fa-solid fa-right-to-bracket"></i> Sign In
            </button>
            <button type="button" class="toggle-link" style="justify-content:center;" onclick="openForgotPasswordModal(document.getElementById('ownerPassEmail').value)">
              <i class="fa-solid fa-circle-question"></i> Forgot password?
            </button>
          </form>
        ` : (pendingOwnerOtpEmail ? `
          <form onsubmit="ownerVerifyEmailOtp(event)" class="form-grid" style="text-align:left;">
            <div class="note-box">Enter the 6-digit OTP sent to <strong>${escapeHtml(pendingOwnerOtpEmail)}</strong>.</div>
            <input type="text" id="ownerOtpIn" class="form-input" placeholder="6-digit OTP" inputmode="numeric" required />
            <button type="submit" class="btn btn-primary btn-block" style="min-height:46px;">Verify &amp; Sign In</button>
            <button type="button" class="btn btn-ghost btn-sm btn-block" onclick="pendingOwnerOtpEmail=''; renderOwnerPortal()">Change Email</button>
          </form>
        ` : `
          <form onsubmit="ownerSendEmailOtp(event)" class="form-grid" style="text-align:left;">
            <div class="form-group">
              <label class="form-label">Admin Email <span class="req">*</span></label>
              <input type="email" id="ownerEmailIn" class="form-input" placeholder="admin@gmail.com" autocomplete="email" required />
            </div>
            <button type="submit" id="ownerSendOtpBtn" class="btn btn-primary btn-block" style="min-height:46px;">Send OTP</button>
          </form>
        `)}

        <div class="auth-divider">or</div>
        <button type="button" class="btn-google" style="min-height:44px;" onclick="ownerGoogleSignIn()">
          <i class="fa-brands fa-google" style="color:#ea4335;"></i> Continue with Google
        </button>
      </div>
    `;
    if (ownerAuthMode === 'password') {
      kpRestorePortalHold('owner', '', 'ownerHoldNotice', 'ownerPassSubmitBtn', '<i class="fa-solid fa-right-to-bracket"></i> Sign In');
    }
    return;
  }

  if (ownerAuthChecking && currentUser) {
    if (bnav) bnav.classList.add('hidden');
    if (refreshBtn) refreshBtn.classList.add('hidden');
    wrap.innerHTML = `
      <div class="rp-login-wrap" style="text-align:center; padding:34px 22px;">
        <i class="fa-solid fa-spinner fa-spin" style="font-size:1.8rem; color:var(--crimson); margin-bottom:10px;"></i>
        <h2 class="rp-login-title">Verifying Owner Access...</h2>
        <p class="rp-login-sub">Signing in as <strong>${escapeHtml(currentUser.email || '')}</strong></p>
      </div>
    `;
    return;
  }

  if (!ownerStatus.isOwner) {
    if (bnav) bnav.classList.add('hidden');
    if (refreshBtn) refreshBtn.classList.add('hidden');
    wrap.innerHTML = `
      <div class="rp-login-wrap" style="text-align:center;">
        <div class="rp-login-logo" style="margin:0 auto 12px;">
          <img src="assets/logo.jpg" alt="Khante Pinte" />
        </div>
        <h2 class="rp-login-title">
          ${ownerStatus.hasAnyOwner ? 'Owner Access Required' : 'Initial Owner Setup'}
        </h2>
        <p class="rp-login-sub" style="margin-bottom:14px;">
          Signed in as <strong>${escapeHtml(currentUser.email || '')}</strong>.
          ${ownerStatus.hasAnyOwner
            ? '<br/>This email is not added as an Owner yet. Ask the main Owner to add your Gmail under <strong>Owner Profile → Authorized Owner Accounts</strong>, or switch to an Owner account.'
            : ''}
        </p>
        <div style="display:flex; flex-direction:column; gap:8px;">
          ${!ownerStatus.hasAnyOwner ? `<button class="btn btn-primary btn-block" style="min-height:44px;" onclick="claimInitialOwnerAccount()"><i class="fa-solid fa-crown"></i> Claim Owner Admin Account</button>` : ''}
          <button class="btn btn-primary btn-block" style="min-height:44px;" onclick="logoutOwner()"><i class="fa-solid fa-right-to-bracket"></i> Switch to Owner Gmail &amp; Password</button>
        </div>
      </div>
    `;
    return;
  }

  if (refreshBtn) refreshBtn.classList.remove('hidden');

  const ownerDisplayName = isPrimaryOwner()
    ? (storeSettings.owner_display_name || currentUser?.user_metadata?.full_name || 'Owner')
    : (ownerStatus.actorName || currentUser?.user_metadata?.full_name || 'Co-Owner');
  const primaryMode = isPrimaryOwner();
  const coOwnerAuditCount = primaryMode ? ownerAuditLogs.filter(l => l.actor_role === 'co_owner').length : 0;
  const hdrBtn = document.getElementById('ownerHeaderProfileBtn');
  const hdrInit = document.getElementById('ownerHeaderInitial');
  const hdrName = document.getElementById('ownerHeaderName');
  if (hdrBtn) {
    hdrBtn.classList.remove('hidden');
    hdrBtn.onclick = primaryMode ? () => setOwnerTab('profile') : () => setOwnerTab('orders');
    hdrBtn.title = primaryMode ? 'Owner Profile & Settings' : `${ownerDisplayName} (Authorized Co-Owner)`;
  }
  if (hdrInit) hdrInit.textContent = (ownerDisplayName || 'O').trim().charAt(0).toUpperCase();
  if (hdrName) hdrName.textContent = primaryMode ? ownerDisplayName : `${ownerDisplayName} (Co-Owner)`;

  // Ensure Co-Owners can never land on Owner-only tabs
  const ownerOnlyTabs = ['vendors', 'riders', 'inventory', 'payments', 'audit', 'profile'];
  if (!primaryMode && ownerOnlyTabs.includes(ownerTab)) {
    ownerTab = 'orders';
  }

  // Realized Sales strictly excludes unpaid Owner Credit AND all Rider Credit!
  const realizedSales = orders.reduce((s, o) => s + getOrderRealizedSales(o), 0);
  const pendingCreditTotal = orders.reduce((s, o) => s + getOrderCreditBalance(o), 0);
  const pendingCreditCount = orders.filter(o => getOrderCreditBalance(o) > 0).length;
  const activeCount = orders.filter(o => !['delivered', 'cancelled'].includes(o.status)).length;
  const onlineRiders = riders.filter(r => r.is_online).length;

  if (bnav) {
    bnav.classList.remove('hidden');
    bnav.querySelectorAll('.bnav-btn').forEach(b => {
      if (b.dataset.otab === 'riders') b.classList.toggle('hidden', !primaryMode);
      b.classList.toggle('active', b.dataset.otab === ownerTab);
    });
    const ob = document.getElementById('owBnavOrdersBadge');
    const cb = document.getElementById('owBnavCreditsBadge');
    if (ob) { ob.textContent = activeCount > 99 ? '99+' : String(activeCount); ob.classList.toggle('hidden', activeCount <= 0); }
    if (cb) { cb.textContent = pendingCreditCount > 99 ? '99+' : String(pendingCreditCount); cb.classList.toggle('hidden', pendingCreditCount <= 0); }
  }

  const pageTitles = {
    orders: { title: 'Orders' },
    credits: { title: 'Credits & Parties' },
    self_order: { title: 'New Bill' },
    finance: { title: 'Accounting' },
    analytics: { title: 'Dashboard' },
    riders: { title: 'Staff' },
    vendors: { title: 'CR Good Vendor' },
    inventory: { title: 'Stock Items' },
    menu: { title: 'Dishes' },
    vouchers: { title: 'Vouchers & Rewards' },
    payments: { title: 'Payments' },
    audit: { title: 'Activity Log' },
    profile: { title: 'Settings' }
  };
  const activeMeta = pageTitles[ownerTab] || pageTitles.orders;
  const schedLbl = getStoreScheduleLabels(storeSettings);
  const totalStaffCount = staffMembers.filter(s => s.is_active !== false).length + riders.length;
  const totalCrGoodDue = primaryMode ? computeTotalCrGoodDue() : 0;
  const openCrGoodCount = primaryMode ? crGoodVendors.filter(x => x.status !== 'paid').length : 0;

  wrap.innerHTML = `
    <div id="ownerAlarmHost"></div>

    <div class="kb-workspace">
      <!-- RESTROX-STYLE FULL-HEIGHT LEFT SIDEBAR (Desktop/Laptop) -->
      <aside class="kb-sidebar" aria-label="Owner Navigation">
        <div class="rx-side-brand-bar">
          <div class="rx-side-brand-left" onclick="setOwnerTab('orders')">
            <span class="rx-side-mark"><img src="assets/logo.jpg" alt="Khante Pinte" /></span>
            <strong class="rx-side-wordmark">Khante<span>Pinte</span></strong>
          </div>
          <div class="rx-side-brand-tools">
            <button type="button" class="rx-side-ic-btn" onclick="manualRefreshOwnerData()" title="Sync latest data" aria-label="Refresh">
              <i class="fa-solid fa-rotate"></i>
            </button>
            <button type="button" class="rx-side-ic-btn" onclick="toggleThemeMode()" title="Switch Light / Dark Mode" aria-label="Switch Theme">
              <i class="fa-regular fa-moon"></i>
            </button>
          </div>
        </div>

        <div class="kb-biz-card" ${primaryMode ? `onclick="setOwnerTab('profile')"` : `style="cursor:default;"`}>
          <div class="kb-biz-logo"><i class="fa-solid fa-store"></i></div>
          <div class="kb-biz-meta">
            <strong>Khante Pinte</strong>
            <span><i class="fa-solid fa-crown" style="color:#d97706; margin-right:3px;"></i>${primaryMode ? 'Primary Owner' : 'Authorized Co-Owner'}</span>
          </div>
          ${primaryMode ? `<i class="fa-solid fa-chevron-down rx-biz-chev"></i>` : ''}
        </div>

        <div class="rx-side-nav-scroll">
          <button class="kb-nav-item ${ownerTab === 'analytics' ? 'active' : ''}" onclick="setOwnerTab('analytics')">
            <i class="fa-solid fa-chart-pie"></i><span>Dashboard</span>
          </button>
          <button class="kb-nav-item ${ownerTab === 'orders' ? 'active' : ''}" onclick="setOwnerTab('orders')">
            <i class="fa-solid fa-receipt"></i><span>Orders &amp; KOT</span>
            ${activeCount > 0 ? `<span class="kb-nav-badge">${activeCount}</span>` : ''}
          </button>
          <button class="kb-nav-item ${ownerTab === 'self_order' ? 'active' : ''}" onclick="setOwnerTab('self_order')">
            <i class="fa-solid fa-file-invoice"></i><span>Self Order / Bill</span>
          </button>
          <button class="kb-nav-item ${ownerTab === 'menu' ? 'active' : ''}" onclick="setOwnerTab('menu')">
            <i class="fa-solid fa-utensils"></i><span>Menu &amp; Delivery</span>
          </button>
          <button class="kb-nav-item ${ownerTab === 'credits' ? 'active' : ''}" onclick="setOwnerTab('credits')">
            <i class="fa-solid fa-hand-holding-dollar"></i><span>Credit &amp; Parties</span>
            ${pendingCreditCount > 0 ? `<span class="kb-nav-badge warn">${pendingCreditCount}</span>` : ''}
          </button>
          <button class="kb-nav-item ${ownerTab === 'finance' ? 'active' : ''}" onclick="setOwnerTab('finance')">
            <i class="fa-solid fa-wallet"></i><span>Accounting</span>
          </button>
          <button class="kb-nav-item ${ownerTab === 'vouchers' ? 'active' : ''}" onclick="setOwnerTab('vouchers')">
            <i class="fa-solid fa-award"></i><span>Vouchers &amp; Rewards</span>
          </button>
          ${primaryMode ? `
            <div class="kb-nav-section">Management</div>
            <button class="kb-nav-item ${ownerTab === 'riders' ? 'active' : ''}" onclick="setOwnerTab('riders')">
              <i class="fa-solid fa-users"></i><span>Staff &amp; Payroll</span>
              <span class="kb-nav-count">${totalStaffCount}</span>
            </button>
            <button class="kb-nav-item ${ownerTab === 'inventory' ? 'active' : ''}" onclick="setOwnerTab('inventory')">
              <i class="fa-solid fa-boxes-stacked"></i><span>Inventory</span>
            </button>
            <button class="kb-nav-item ${ownerTab === 'vendors' ? 'active' : ''}" onclick="setOwnerTab('vendors')">
              <i class="fa-solid fa-truck-field"></i><span>CR Good Vendor</span>
              ${openCrGoodCount > 0 ? `<span class="kb-nav-badge warn">${openCrGoodCount}</span>` : `<span class="kb-nav-count">${crGoodVendors.length}</span>`}
            </button>
            <button class="kb-nav-item ${ownerTab === 'payments' ? 'active' : ''}" onclick="setOwnerTab('payments')">
              <i class="fa-solid fa-qrcode"></i><span>Payment API</span>
            </button>
            <button class="kb-nav-item ${ownerTab === 'audit' ? 'active' : ''}" onclick="setOwnerTab('audit')">
              <i class="fa-solid fa-shield-halved"></i><span>Activity Log</span>
              ${coOwnerAuditCount > 0 ? `<span class="kb-nav-badge warn">${coOwnerAuditCount}</span>` : `<span class="kb-nav-count">${ownerAuditLogs.length}</span>`}
            </button>
            <button class="kb-nav-item ${ownerTab === 'profile' ? 'active' : ''}" onclick="setOwnerTab('profile')">
              <i class="fa-solid fa-gear"></i><span>Settings</span>
            </button>
          ` : ''}
        </div>

        <div class="rx-side-footer">
          <div class="rx-side-user" ${primaryMode ? `onclick="setOwnerTab('profile')"` : ''}>
            <span class="rx-side-user-av">${escapeHtml((ownerDisplayName || 'O').trim().slice(0, 2).toUpperCase())}</span>
            <div class="rx-side-user-meta">
              <strong>${escapeHtml(ownerDisplayName)}</strong>
              <span>${escapeHtml(currentUser?.email || '')}</span>
            </div>
          </div>
          <button type="button" class="rx-side-logout-btn" onclick="logoutOwner()" title="Sign Out" aria-label="Sign Out">
            <i class="fa-solid fa-right-from-bracket"></i>
          </button>
        </div>
      </aside>

      <!-- MAIN CLEAN WORKSPACE -->
      <div class="kb-main">
        <div class="kb-topbar">
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; min-width:0;">
            <h2 class="kb-page-title">${escapeHtml(activeMeta.title)}</h2>
            ${!primaryMode
              ? `<span class="pay-verify-pill pending"><i class="fa-solid fa-shield-halved"></i> Co-Owner</span>`
              : (coOwnerAuditCount > 0 && ownerTab !== 'audit'
                  ? `<button type="button" class="kb-co-alert-pill" onclick="ownerAuditFilter='co_owner'; setOwnerTab('audit')" title="View Co-Owner activity"><i class="fa-solid fa-user-shield"></i> ${coOwnerAuditCount} Co-Owner Log${coOwnerAuditCount === 1 ? '' : 's'}</button>`
                  : '')
            }
          </div>
          <div class="kb-quick-controls">
            <button class="btn btn-outline btn-sm" onclick="testLoudAlarmSound()" title="Test Order Alarm">
              <i class="fa-solid fa-volume-high" style="color:var(--crimson);"></i>
            </button>
            ${kpUsbPrinter.device ? `
              <button class="owner-usb-btn connected" onclick="testThermalUsbPrinter()" title="Test Print on ${escapeHtml(kpUsbPrinter.name)}">
                <i class="fa-solid fa-print"></i> USB
              </button>
              <button class="btn btn-ghost btn-sm" onclick="disconnectThermalUsbPrinter()" title="Disconnect USB" style="padding:6px 8px;">
                <i class="fa-solid fa-plug-circle-xmark"></i>
              </button>
            ` : `
              <button class="owner-usb-btn" onclick="connectThermalUsbPrinter()" title="Connect 80mm POS USB Printer">
                <i class="fa-solid fa-print"></i> Printer
              </button>
            `}
            ${primaryMode ? `
              <button class="owner-winter-btn ${storeSettings.christmas_theme_enabled ? 'active' : ''}" onclick="changeChristmasTheme(${!storeSettings.christmas_theme_enabled})" title="Toggle Winter Theme">
                <i class="fa-regular fa-snowflake"></i>
              </button>
              <select class="form-select kb-mini-sel" onchange="changeCustomerUiMode(this.value)" aria-label="Customer UI View">
                <option value="v1" ${(storeSettings.customer_ui_mode || 'v1') === 'v1' ? 'selected' : ''}>1st View</option>
                <option value="v2" ${storeSettings.customer_ui_mode === 'v2' ? 'selected' : ''}>2nd View</option>
                <option value="v3" ${storeSettings.customer_ui_mode === 'v3' ? 'selected' : ''}>3rd View</option>
              </select>
              <select class="form-select kb-mini-sel" onchange="changeStoreOverride(this.value)" aria-label="Store Hours">
                <option value="auto" ${storeSettings.hours_override === 'auto' ? 'selected' : ''}>Auto (${escapeHtml(schedLbl.rangeShort)})</option>
                <option value="open" ${storeSettings.hours_override === 'open' ? 'selected' : ''}>Open</option>
                <option value="closed" ${storeSettings.hours_override === 'closed' ? 'selected' : ''}>Closed</option>
              </select>
            ` : ''}
          </div>
        </div>

        <!-- MOBILE HORIZONTAL TABS (Hidden on Desktop where Sidebar shows) -->
        <div class="tabs-bar kb-mobile-tabs">
          <button class="tab-btn ${ownerTab === 'orders' ? 'active' : ''}" onclick="setOwnerTab('orders')"><i class="fa-solid fa-box"></i> Orders (${orders.length})</button>
          <button class="tab-btn ${ownerTab === 'credits' ? 'active' : ''}" onclick="setOwnerTab('credits')"><i class="fa-solid fa-hand-holding-dollar"></i> Credits (${pendingCreditCount})</button>
          <button class="tab-btn ${ownerTab === 'self_order' ? 'active' : ''}" onclick="setOwnerTab('self_order')"><i class="fa-solid fa-file-invoice"></i> Self Order</button>
          <button class="tab-btn ${ownerTab === 'finance' ? 'active' : ''}" onclick="setOwnerTab('finance')"><i class="fa-solid fa-wallet"></i> Expenses</button>
          <button class="tab-btn ${ownerTab === 'analytics' ? 'active' : ''}" onclick="setOwnerTab('analytics')"><i class="fa-solid fa-chart-line"></i> Analytics</button>
          <button class="tab-btn ${ownerTab === 'menu' ? 'active' : ''}" onclick="setOwnerTab('menu')"><i class="fa-solid fa-utensils"></i> Menu</button>
          <button class="tab-btn ${ownerTab === 'vouchers' ? 'active' : ''}" onclick="setOwnerTab('vouchers')"><i class="fa-solid fa-award"></i> Vouchers</button>
          ${primaryMode ? `
            <button class="tab-btn ${ownerTab === 'riders' ? 'active' : ''}" onclick="setOwnerTab('riders')"><i class="fa-solid fa-users"></i> Staff (${totalStaffCount})</button>
            <button class="tab-btn ${ownerTab === 'vendors' ? 'active' : ''}" onclick="setOwnerTab('vendors')"><i class="fa-solid fa-receipt"></i> CR Good Vendor (${openCrGoodCount})</button>
            <button class="tab-btn ${ownerTab === 'inventory' ? 'active' : ''}" onclick="setOwnerTab('inventory')"><i class="fa-solid fa-boxes-stacked"></i> Stock</button>
            <button class="tab-btn ${ownerTab === 'payments' ? 'active' : ''}" onclick="setOwnerTab('payments')"><i class="fa-solid fa-key"></i> Payments</button>
            <button class="tab-btn ${ownerTab === 'audit' ? 'active' : ''}" onclick="setOwnerTab('audit')"><i class="fa-solid fa-shield-halved"></i> Activity (${ownerAuditLogs.length})</button>
            <button class="tab-btn ${ownerTab === 'profile' ? 'active' : ''}" onclick="setOwnerTab('profile')"><i class="fa-solid fa-sliders"></i> Settings</button>
          ` : ''}
        </div>

        <div id="ownerTabBody" class="kb-body"></div>
      </div>
    </div>
  `;

  renderAlarmBanner();
  renderOwnerTabBody();

  // Keep active mobile tab pill centered in view
  const activeMobileTab = wrap.querySelector('.kb-mobile-tabs .tab-btn.active');
  if (activeMobileTab && typeof activeMobileTab.scrollIntoView === 'function') {
    try { activeMobileTab.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'auto' }); } catch (_) {}
  }
}

function setOwnerTab(tab) {
  if (['payments', 'audit', 'vendors', 'riders', 'inventory', 'profile'].includes(tab) && !isPrimaryOwner()) {
    return requirePrimaryOwnerUi('access this section');
  }
  ownerTab = tab;
  if (['menu', 'inventory', 'self_order'].includes(tab) && menuItems.length === 0) {
    loadOwnerMenuItems(true);
  }
  if (tab === 'payments' && !ownerGatewaysLoaded) {
    ensureOwnerGatewaysLoaded().then(() => {
      if (ownerTab === 'payments') renderOwnerTabBody();
    });
  }
  if (tab === 'profile' && isPrimaryOwner() && !coOwnersLoaded) {
    ensureCoOwnersLoaded().then(() => {
      if (ownerTab === 'profile') renderOwnerTabBody();
    });
  }
  if (tab === 'audit' && isPrimaryOwner()) {
    refreshOwnerAuditLogsOnly().then(() => {
      if (ownerTab === 'audit') renderOwnerTabBody();
    });
  }
  renderOwnerPortal();
  try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) {}
}

async function manualRefreshOwnerData() {
  const btn = document.getElementById('ownerRefreshBtn');
  if (btn) btn.classList.add('is-spinning');
  try {
    await loadAllOwnerData();
    renderOwnerPortal();
    showToast('Dashboard synced with latest live data.', 'success');
  } catch (err) {
    showToast(err.message || 'Could not sync data.', 'error');
  } finally {
    if (btn) btn.classList.remove('is-spinning');
  }
}

function getNextOrderStepMeta(status, isDining = false) {
  if (status === 'placed') return { next: 'confirmed', label: isDining ? 'Accept Dining' : 'Accept Order', icon: 'fa-check', cls: 'btn-primary' };
  if (status === 'confirmed') return { next: 'preparing', label: 'Start Preparing', icon: 'fa-fire-burner', cls: 'btn-primary' };
  if (isDining && ['preparing', 'assigned', 'out_for_delivery'].includes(status)) {
    return { next: 'delivered', label: 'Mark Served', icon: 'fa-circle-check', cls: 'btn-success' };
  }
  if (status === 'preparing' || status === 'assigned') return { next: 'out_for_delivery', label: 'Out for Delivery', icon: 'fa-route', cls: 'btn-primary' };
  if (status === 'out_for_delivery') return { next: 'delivered', label: 'Mark Delivered', icon: 'fa-circle-check', cls: 'btn-success' };
  return null;
}

function onOwnerOrderSearchInput(val) {
  ownerOrderSearch = String(val || '');
  renderOwnerTabBody();
  const inp = document.getElementById('ownerOrderSearchInput');
  if (inp) {
    inp.focus();
    const len = inp.value.length;
    try { inp.setSelectionRange(len, len); } catch (_) {}
  }
}

function onOwnerCreditSearchInput(val) {
  ownerCreditSearch = String(val || '');
  renderOwnerTabBody();
  const inp = document.getElementById('ownerCreditSearchInput');
  if (inp) {
    inp.focus();
    const len = inp.value.length;
    try { inp.setSelectionRange(len, len); } catch (_) {}
  }
}

function onOwnerMenuSearchInput(val) {
  ownerMenuSearch = String(val || '');
  const wrap = document.getElementById('ownerMenuListWrap');
  if (wrap) {
    wrap.innerHTML = renderOwnerMenuItemsListHtml();
  } else {
    renderOwnerTabBody();
  }
  const clearBtn = document.getElementById('ownerMenuSearchClear');
  if (clearBtn) clearBtn.classList.toggle('hidden', !ownerMenuSearch.trim());
}

function clearOwnerMenuSearch() {
  ownerMenuSearch = '';
  const inp = document.getElementById('ownerMenuSearchInput');
  if (inp) { inp.value = ''; inp.focus(); }
  onOwnerMenuSearchInput('');
}

function onOwnerInvSearchInput(val) {
  ownerInvSearch = String(val || '');
  renderOwnerTabBody();
  const inp = document.getElementById('ownerInvSearchInput');
  if (inp) {
    inp.focus();
    const len = inp.value.length;
    try { inp.setSelectionRange(len, len); } catch (_) {}
  }
}

function renderOwnerMenuItemsListHtml() {
  if (ownerMenuLoading && menuItems.length === 0) {
    return `<div class="empty-state"><i class="fa-solid fa-spinner fa-spin"></i> Loading menu items...</div>`;
  }
  if (menuItems.length === 0) {
    return `
      <div class="empty-state">
        <i class="fa-solid fa-utensils"></i>
        <div>${ownerMenuError ? escapeHtml(ownerMenuError) : 'No menu items loaded yet.'}</div>
        <button type="button" class="btn btn-outline btn-sm" style="margin-top:8px;" onclick="loadOwnerMenuItems(true)">
          <i class="fa-solid fa-rotate"></i> Reload Menu
        </button>
      </div>
    `;
  }
  const q = ownerMenuSearch.trim().toLowerCase();
  const offerOnly = window.ownerMenuOfferFilter === 'offers';
  const catFilter = ownerMenuCatFilter || 'all';
  const list = menuItems.filter(m => {
    const okQ = !q || (m.name || '').toLowerCase().includes(q) || (m.category || '').toLowerCase().includes(q) || (m.description || '').toLowerCase().includes(q);
    const okOff = !offerOnly || getOfferPercent(m) > 0;
    const okCat = catFilter === 'all' || String(m.category || '').toLowerCase() === catFilter;
    return okQ && okOff && okCat;
  });
  if (list.length === 0) {
    return `
      <div class="rx-empty-table">
        <i class="fa-solid fa-utensils"></i>
        <strong>No dishes found</strong>
        <span>Try another search or category filter.</span>
      </div>
    `;
  }
  return `
    <div class="rx-table-scroll">
      <table class="rx-table">
        <thead>
          <tr>
            <th style="width:44px;">SN</th>
            <th>Dish Name</th>
            <th>Price</th>
            <th>Category</th>
            <th>Type</th>
            <th style="width:94px;">Available</th>
            <th style="width:96px; text-align:right;">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${list.map((m, idx) => {
            const pct = getOfferPercent(m);
            const eff = getEffectivePrice(m);
            const isEd = ownerEditingMenuId === m.id;
            return `
              <tr class="${isEd ? 'rx-row-editing' : ''}">
                <td class="rx-sn">${idx + 1}</td>
                <td>
                  <div class="rx-item-cell">
                    <img src="${escapeHtml(resolveMenuImage(m))}" alt="" class="rx-dish-thumb" loading="lazy" />
                    <div class="rx-item-txt">
                      <strong>${escapeHtml(m.name)}</strong>
                      ${pct > 0 ? `<span class="offer-pill" style="margin-left:4px;">-${pct}%</span>` : ''}
                    </div>
                  </div>
                </td>
                <td>
                  <span class="rx-price-green">${formatRs(eff)}</span>
                  ${pct > 0 ? `<span class="price-old" style="margin-left:4px;">${formatRs(m.price)}</span>` : ''}
                </td>
                <td class="rx-muted-cell" style="text-transform:capitalize;">${escapeHtml(m.category)}</td>
                <td>
                  <span class="rx-type-dot"><span class="kp-veg-dot ${m.is_veg ? 'veg' : 'nonveg'}"></span> ${m.is_veg ? 'Veg' : 'Non-Veg'}</span>
                </td>
                <td>
                  <button type="button" class="rx-toggle ${m.available ? 'is-on' : ''}" onclick="toggleDishAvailability('${m.id}', ${!m.available})" aria-label="Toggle availability" title="${m.available ? 'Available — Click to mark Sold Out' : 'Sold Out — Click to make Available'}">
                    <span></span>
                  </button>
                </td>
                <td>
                  <div class="rx-row-actions">
                    <button type="button" class="rx-act-btn ${isEd ? 'active' : ''}" onclick="ownerEditingMenuId = ownerEditingMenuId === '${m.id}' ? '' : '${m.id}'; renderOwnerTabBody()" title="Edit Price / Offer">
                      <i class="fa-solid ${isEd ? 'fa-xmark' : 'fa-pen'}"></i>
                    </button>
                    <button type="button" class="rx-act-btn danger" onclick="ownerDeleteMenuItem('${m.id}', '${escapeHtml(m.name).replace(/'/g, '')}')" title="Delete Dish">
                      <i class="fa-solid fa-trash"></i>
                    </button>
                  </div>
                </td>
              </tr>
              ${isEd ? `
                <tr class="rx-edit-drawer-row">
                  <td colspan="7">
                    <div class="rx-inline-editor">
                      <div class="owner-field-mini">
                        <label>Regular (Rs.)</label>
                        <input type="number" id="mpPrice_${m.id}" class="form-input ow-mini-input" value="${m.price}" min="1" oninput="ownerSyncItemOfferFromPct('${m.id}')" />
                      </div>
                      <div class="owner-field-mini">
                        <label>Offer (%)</label>
                        <input type="number" id="mpPct_${m.id}" class="form-input ow-mini-input" value="${pct > 0 ? pct : ''}" min="0" max="90" placeholder="0" oninput="ownerSyncItemOfferFromPct('${m.id}')" />
                      </div>
                      <div class="owner-field-mini">
                        <label>Offer (Rs.)</label>
                        <input type="number" id="mpOffer_${m.id}" class="form-input ow-mini-input" value="${m.offer_price || ''}" min="1" placeholder="None" oninput="ownerSyncItemPctFromOffer('${m.id}')" />
                      </div>
                      <div class="offer-quick-row">
                        ${[5, 10, 15, 20, 25].map(p => `
                          <button type="button" class="offer-quick-btn ${pct === p ? 'active' : ''}" onclick="ownerQuickSetItemPct('${m.id}', ${p})">-${p}%</button>
                        `).join('')}
                        ${pct > 0 ? `<button type="button" class="offer-quick-btn clear-btn" onclick="ownerQuickSetItemPct('${m.id}', 0)">Clear</button>` : ''}
                      </div>
                      <button class="btn btn-primary btn-sm" onclick="ownerUpdateItemPriceOffer('${m.id}')">
                        <i class="fa-solid fa-check"></i> Save
                      </button>
                    </div>
                  </td>
                </tr>
              ` : ''}
            `;
          }).join('')}
        </tbody>
      </table>
      <div class="rx-table-foot">Showing ${list.length} of ${menuItems.length} dishes</div>
    </div>
  `;
}

/* ==========================================================================
   ANALYTICS HELPERS
   ========================================================================== */
function getAnalyticsDateBounds() {
  const now = new Date();
  let startMs = 0;
  let endMs = now.getTime() + 86400000;
  if (analyticsRange === 'today') startMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  else if (analyticsRange === '7d') startMs = now.getTime() - 7 * 86400000;
  else if (analyticsRange === '1m') startMs = now.getTime() - 30 * 86400000;
  else if (analyticsRange === '3m') startMs = now.getTime() - 90 * 86400000;
  else if (analyticsRange === 'custom') {
    startMs = customStartDate ? new Date(`${customStartDate}T00:00:00`).getTime() : 0;
    endMs = customEndDate ? new Date(`${customEndDate}T23:59:59`).getTime() : endMs;
  }
  return { startMs, endMs };
}

function getFilteredAnalyticsOrders() {
  const { startMs, endMs } = getAnalyticsDateBounds();
  return orders.filter(o => {
    const ms = new Date(o.created_at).getTime();
    return ms >= startMs && ms <= endMs;
  });
}

function setAnalyticsRange(r) { analyticsRange = r; renderOwnerTabBody(); }

function applyCustomAnalyticsDates() {
  const s = document.getElementById('anStartDate')?.value;
  const e = document.getElementById('anEndDate')?.value;
  if (s) customStartDate = s;
  if (e) customEndDate = e;
  analyticsRange = 'custom';
  renderOwnerTabBody();
}

function exportAnalyticsCsv() {
  const list = getFilteredAnalyticsOrders();
  if (list.length === 0) return showToast('No orders in selected date range.', 'error');
  const headers = ['Daily No', 'Order Code', 'Date', 'Customer', 'Phone', 'Ride', 'Status', 'Payment', 'Subtotal', 'Voucher', 'Discount', 'Delivery Fee', 'Rider Tip', 'Total'];
  const rows = list.map(o => [
    getOrderDailyNumber(o, orders) || '', o.order_code, new Date(o.created_at).toLocaleString(), `"${String(o.customer_name || '').replace(/"/g, '""')}"`,
    o.customer_phone, o.delivery_ride_type || 'long', o.status, `"${String(o.payment_detail || '').replace(/"/g, '""')}"`,
    o.subtotal, o.voucher_code || '', o.discount, o.delivery_fee, o.rider_tip || 0, o.total
  ].join(','));
  const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `khante-pinte-sales-${analyticsRange}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Sales report exported.', 'success');
}

/* ==========================================================================
   OWNER TABS RENDERER
   ========================================================================== */
function renderOwnerTabBody() {
  _renderOwnerTabBodyCore();
}

function _renderOwnerTabBodyCore() {
  const body = document.getElementById('ownerTabBody');
  if (!body) return;

  // 1. ORDERS + KOT & BILL PRINT (With Owner Self Delivery, 1-Tap Flow, Search & Edit Sale)
  if (ownerTab === 'orders') {
    const ownerDisplayName = storeSettings.owner_display_name || currentUser?.user_metadata?.full_name || 'Owner';
    const todayKey = getNepalDateKey();
    const todayOrdersCount = orders.filter(x => (x.daily_order_date || getNepalDateKey(x.created_at)) === todayKey).length;
    const qOrd = (ownerOrderSearch || '').trim().toLowerCase();
    const filtered = orders.filter(o => {
      let okFilter = true;
      if (ownerOrderFilter === 'today') okFilter = (o.daily_order_date || getNepalDateKey(o.created_at)) === todayKey;
      else if (ownerOrderFilter === 'active') okFilter = !['delivered', 'cancelled'].includes(o.status);
      else if (ownerOrderFilter === 'dining') okFilter = isDiningOrder(o);
      else if (ownerOrderFilter === 'owner_delivery') okFilter = Boolean(o.delivered_by_owner) && !isDiningOrder(o);
      else if (ownerOrderFilter === 'credit') okFilter = String(o.credit_type || 'none') !== 'none';
      else if (ownerOrderFilter !== 'all') okFilter = o.status === ownerOrderFilter;
      if (!okFilter) return false;
      if (!qOrd) return true;
      const itemTxt = (o.items || []).map(i => i.name).join(' ');
      const dailyNo = getOrderDailyNumber(o, orders);
      const dailyTxt = dailyNo ? `#${dailyNo} ${dailyNo}` : '';
      return `${dailyTxt} ${o.order_code || ''} ${o.customer_name || ''} ${o.customer_phone || ''} ${o.location_address || ''} ${itemTxt}`.toLowerCase().includes(qOrd);
    });

    body.innerHTML = `
      <div class="ow-orders-toolbar">
        <div class="self-search-wrap ow-search-box">
          <i class="fa-solid fa-magnifying-glass"></i>
          <input type="text" id="ownerOrderSearchInput" class="form-input" placeholder="Search #no, order ID, customer, phone, area..." value="${escapeHtml(ownerOrderSearch)}" oninput="onOwnerOrderSearchInput(this.value)" />
          ${ownerOrderSearch ? `<button type="button" class="v2-search-clear" onclick="ownerOrderSearch=''; renderOwnerTabBody()" aria-label="Clear search"><i class="fa-solid fa-xmark"></i></button>` : ''}
        </div>
        <button type="button" class="btn btn-primary btn-sm" style="min-height:40px; white-space:nowrap;" onclick="setOwnerTab('self_order')">
          <i class="fa-solid fa-plus"></i> New Bill / Order
        </button>
      </div>

      <div class="chip-row" style="margin-bottom:12px;">
        <button class="chip ${ownerOrderFilter === 'all' ? 'active' : ''}" onclick="ownerOrderFilter='all'; renderOwnerTabBody()">All (${orders.length})</button>
        <button class="chip ${ownerOrderFilter === 'today' ? 'active' : ''}" onclick="ownerOrderFilter='today'; renderOwnerTabBody()">This Shift (${todayOrdersCount})</button>
        <button class="chip ${ownerOrderFilter === 'active' ? 'active' : ''}" onclick="ownerOrderFilter='active'; renderOwnerTabBody()">Active (${orders.filter(x => !['delivered','cancelled'].includes(x.status)).length})</button>
        <button class="chip ${ownerOrderFilter === 'placed' ? 'active' : ''}" onclick="ownerOrderFilter='placed'; renderOwnerTabBody()">New (${orders.filter(x => x.status === 'placed').length})</button>
        <button class="chip ${ownerOrderFilter === 'delivered' ? 'active' : ''}" onclick="ownerOrderFilter='delivered'; renderOwnerTabBody()">Delivered</button>
        <button class="chip ${ownerOrderFilter === 'dining' ? 'active' : ''}" onclick="ownerOrderFilter='dining'; renderOwnerTabBody()"><i class="fa-solid fa-utensils"></i> Dining (${orders.filter(isDiningOrder).length})</button>
        <button class="chip ${ownerOrderFilter === 'owner_delivery' ? 'active' : ''}" onclick="ownerOrderFilter='owner_delivery'; renderOwnerTabBody()"><i class="fa-solid fa-crown"></i> Owner Delivery</button>
        <button class="chip ${ownerOrderFilter === 'credit' ? 'active' : ''}" onclick="ownerOrderFilter='credit'; renderOwnerTabBody()"><i class="fa-solid fa-hand-holding-dollar"></i> Credit</button>
      </div>
      ${filtered.length === 0
        ? `<div class="empty-state"><i class="fa-solid fa-box-open"></i>No matching orders right now.</div>`
        : filtered.map(o => {
            const cType = String(o.credit_type || 'none');
            const cBal = getOrderCreditBalance(o);
            const isOverdue = isCreditOverdue(o);
            const dining = isDiningOrder(o);
            const assignedRiderObj = dining ? null : riders.find(r => r.id === o.rider_id);
            const nextStep = getNextOrderStepMeta(o.status, dining);
            return `
            <div class="order-card ow-order-card ${o.status === 'placed' ? 'is-new' : o.status === 'delivered' ? 'is-done' : ''}">
              <div class="order-head">
                <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
                  ${renderDailyOrderBadge(o, orders)}
                  <strong class="ow-order-code">${escapeHtml(o.order_code)}</strong>
                  <span class="status-pill status-${o.status}">${dining && o.status === 'delivered' ? 'served' : o.status.replace(/_/g, ' ')}</span>
                  ${dining
                    ? `<span class="kb-badge-dining"><i class="fa-solid fa-utensils"></i> Dining · Khante Pinte Office</span>`
                    : o.delivered_by_owner
                      ? `<span class="kb-badge-owner"><i class="fa-solid fa-crown"></i> Owner: ${escapeHtml(o.delivered_by_name || ownerDisplayName)}</span>`
                      : `<span class="origin-tag"><i class="fa-solid fa-motorcycle"></i> ${o.delivery_zone_name ? `${escapeHtml(o.delivery_zone_name)} (${formatRs(o.delivery_fee)})` : (o.delivery_ride_type === 'short' ? `Short Ride (${formatRs(o.delivery_fee)})` : `Long Ride (${formatRs(o.delivery_fee)})`)}</span>`
                  }
                  ${cType === 'owner_credit'
                    ? `<span class="pay-verify-pill ${o.credit_status === 'paid' ? 'verified' : (isOverdue ? 'unpaid' : 'pending')}"><i class="fa-solid fa-hand-holding-dollar"></i> Owner Credit · ${o.credit_status === 'paid' ? 'Paid' : `Due ${formatRs(cBal)} (${formatCreditDueCountdown(o)})`}</span>`
                    : cType === 'rider_credit'
                      ? `<span class="pay-verify-pill ${o.credit_status === 'paid' ? 'verified' : 'unpaid'}"><i class="fa-solid fa-motorcycle"></i> Rider Credit${assignedRiderObj ? ` (${escapeHtml(assignedRiderObj.full_name)})` : ''} · ${o.credit_status === 'paid' ? 'Paid (Excl. Sales)' : o.credit_status === 'deducted_from_salary' ? 'Deducted from Salary' : `Due ${formatRs(cBal)} (${formatCreditDueCountdown(o)})`}</span>`
                      : o.payment_paid
                        ? `<span class="pay-verify-pill verified"><i class="fa-solid fa-circle-check"></i> Paid${o.payment_ref_id ? ` • #${escapeHtml(o.payment_ref_id)}` : ''}</span>`
                        : o.payment_method === 'cod'
                          ? `<span class="pay-verify-pill pending"><i class="fa-solid fa-money-bill-wave"></i> COD (${formatRs(o.total)})</span>`
                          : o.payment_status === 'pending_verification'
                            ? `<span class="pay-verify-pill pending"><i class="fa-solid fa-hourglass-half"></i> Verify QR</span>`
                            : `<span class="pay-verify-pill unpaid"><i class="fa-solid fa-circle-exclamation"></i> Unpaid</span>`
                  }
                  ${o.rider_tip > 0 ? `<span class="verify-badge ok"><i class="fa-solid fa-hand-holding-heart"></i> Tip ${formatRs(o.rider_tip)}</span>` : ''}
                </div>
                <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                  <strong class="ow-order-total">${formatRs(o.total)}</strong>
                  ${o.status !== 'cancelled'
                    ? `<button class="btn btn-ghost btn-sm" onclick="openEditOrderSaleModal('${o.id}')" title="Edit Sale Total / Delivery / Discount"><i class="fa-solid fa-pen"></i> Edit Sale</button>`
                    : ''
                  }
                  ${cType !== 'none' && cBal > 0
                    ? `<button class="btn-confirm-paid" onclick="ownerQuickMarkCreditDone('${o.id}')" title="Mark Credit Paid &amp; Completed"><i class="fa-solid fa-circle-check"></i> Mark Paid</button>
                       <button class="btn btn-outline btn-sm" onclick="openRecordCreditPayModal('${o.id}')" title="Record partial or custom credit payment"><i class="fa-solid fa-money-bill-trend-up"></i> Partial</button>
                       <button class="btn btn-ghost btn-sm" onclick="openEditCreditModal('${o.id}')" title="Edit credit details"><i class="fa-solid fa-pen-to-square"></i> Edit Credit</button>`
                    : (cType !== 'none' && o.credit_status === 'paid'
                        ? `<button class="btn btn-ghost btn-sm" onclick="openEditCreditModal('${o.id}')" title="Edit credit details"><i class="fa-solid fa-pen-to-square"></i> Edit</button>
                           <button class="btn btn-ghost btn-sm" onclick="ownerUndoCreditSettlement('${o.id}')" title="Undo accidental credit settlement"><i class="fa-solid fa-rotate-left"></i> Undo Paid</button>`
                        : (!o.payment_paid && o.status !== 'cancelled'
                            ? `<button class="btn-confirm-paid" onclick="ownerConfirmOrderPaid('${o.id}', '${escapeHtml(o.order_code)}')"><i class="fa-solid fa-circle-check"></i> Paid</button>
                               <button class="btn btn-outline btn-sm" onclick="openConvertToCreditModal('${o.id}')" title="Move order to Credit (Udharo)"><i class="fa-solid fa-hand-holding-dollar"></i> Credit</button>`
                            : ''))
                  }
                  <button class="btn btn-outline btn-sm" onclick="printOrderKOT('${o.id}')"><i class="fa-solid fa-receipt"></i> KOT</button>
                  <button class="btn btn-primary btn-sm" onclick="printOrderBill('${o.id}')"><i class="fa-solid fa-print"></i> Bill</button>
                </div>
              </div>

              <div class="meta-grid">
                <div>
                  <i class="fa-regular fa-user" style="color:var(--crimson);"></i> <strong>${escapeHtml(o.customer_name)}</strong> •
                  <a href="tel:${escapeHtml(o.customer_phone)}" style="color:var(--crimson); font-weight:600;">${escapeHtml(o.customer_phone)}</a><br/>
                  ${dining
                    ? `<i class="fa-solid fa-utensils" style="color:var(--crimson);"></i> <strong>${escapeHtml(o.location_address || 'Dining — Khante Pinte Office')}</strong>`
                    : `<i class="fa-solid fa-location-dot" style="color:var(--crimson);"></i> ${escapeHtml(o.location_address)}
                       <a href="https://www.google.com/maps?q=${o.lat},${o.lng}" target="_blank" rel="noopener" style="margin-left:6px; color:var(--bank-text); font-weight:600;">[Map]</a>`
                  }
                  ${o.landmark ? `<br/><strong>Landmark:</strong> ${escapeHtml(o.landmark)}` : ''}
                  ${(() => {
                    const { kitchenNote, deliveryNote } = kpSplitOrderNotes(o);
                    return `${kitchenNote ? `<br/><span style="color:var(--crimson); font-weight:700;"><i class="fa-solid fa-fire-flame-curved"></i> Kitchen: ${escapeHtml(kitchenNote)}</span>` : ''}${deliveryNote ? `<br/><strong>Note:</strong> ${escapeHtml(deliveryNote)}` : ''}`;
                  })()}
                </div>
                <div>
                  <strong style="color:var(--cream);">${(o.items || []).map(i => `${i.qty}× ${escapeHtml(i.name)}`).join(', ')}</strong><br/>
                  <span style="font-size:0.74rem; color:var(--text-muted);">
                    ${formatOrderTime(o.created_at)} • ${escapeHtml(o.payment_detail)}
                    ${o.discount > 0 ? ` • Discount -${formatRs(o.discount)}` : ''}
                    ${o.voucher_code ? ` (${escapeHtml(o.voucher_code)})` : ''}
                  </span>
                </div>
              </div>

              ${o.status === 'cancelled' && o.cancel_reason ? `
                <div class="order-inline-cancel"><i class="fa-solid fa-ban"></i> <strong>Cancel Note:</strong> ${escapeHtml(o.cancel_reason)}</div>
              ` : ''}

              ${o.review_rating ? `
                <div class="order-review-summary">
                  <div class="order-review-summary-top">
                    ${renderReviewStarsHtml(o.review_rating)}
                    <span class="review-score-text">${o.review_rating}/5 • Customer Review</span>
                  </div>
                  ${Array.isArray(o.review_tags) && o.review_tags.length ? `<div class="review-tags-row">${o.review_tags.map(t => `<span class="review-tag-pill">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
                  ${o.review_note ? `<div class="review-note-quote">"${escapeHtml(o.review_note)}"</div>` : ''}
                </div>
              ` : ''}

              <div class="ow-order-controls">
                <select class="form-select ow-ctrl-sel" onchange="ownerAssignRider('${o.id}', this.value)">
                  <option value="" ${!o.rider_id && !o.delivered_by_owner && !dining ? 'selected' : ''}>-- Assign Rider / Dining / Owner --</option>
                  <option value="__DINING__" ${dining ? 'selected' : ''}>🍽️ Dining Order (Khante Pinte Office)</option>
                  <option value="__OWNER__" ${o.delivered_by_owner && !dining ? 'selected' : ''}>👑 Owner Self Delivery (${escapeHtml(o.delivered_by_name || ownerDisplayName)})</option>
                  ${riders.map(r => `<option value="${r.id}" ${o.rider_id === r.id && !o.delivered_by_owner && !dining ? 'selected' : ''}>${escapeHtml(r.full_name)} (${r.is_online ? 'Online' : 'Offline'})</option>`).join('')}
                </select>

                <select id="ordStatusSel_${o.id}" class="form-select ow-ctrl-sel" onchange="ownerHandleStatusSelect('${o.id}', this.value)">
                  ${ORDER_STATUSES.map(st => `<option value="${st.key}" ${o.status === st.key ? 'selected' : ''}>${st.label}</option>`).join('')}
                  <option value="cancelled" ${o.status === 'cancelled' ? 'selected' : ''}>Cancelled</option>
                </select>

                ${nextStep ? `
                  <button type="button" class="btn ${nextStep.cls} btn-sm ow-next-step-btn" onclick="ownerHandleStatusSelect('${o.id}', '${nextStep.next}')">
                    <i class="fa-solid ${nextStep.icon}"></i> ${nextStep.label}
                  </button>
                ` : ''}
              </div>
            </div>
          `;
          }).join('')
      }
    `;
  }

  // 2. INVENTORY & STOCK (Primary Owner ONLY — Hidden from Authorized Co-Owners)
  else if (ownerTab === 'inventory') {
    const primaryMode = isPrimaryOwner();
    if (!primaryMode) {
      body.innerHTML = `<div class="empty-state"><i class="fa-solid fa-lock"></i>Stock &amp; Pricing is restricted to the Primary Owner.</div>`;
      return;
    }
    const coreCats = new Set(['liquors', 'beverages', 'sweets', 'party', 'cigarettes']);
    const q = ownerInvSearch.trim().toLowerCase();
    const invItems = menuItems.filter(m => {
      const catOk = ownerInvCatFilter === 'all'
        ? true
        : ownerInvCatFilter === 'core'
          ? coreCats.has(m.category)
          : m.category === ownerInvCatFilter;
      const qOk = !q || m.name.toLowerCase().includes(q) || (m.category || '').toLowerCase().includes(q);
      return catOk && qOk;
    });
    const coreItems = menuItems.filter(m => coreCats.has(m.category));
    const lowStockCount = invItems.filter(m => Number(m.stock_qty || 0) <= 5).length;
    const totalCostValue = invItems.reduce((s, m) => s + (Number(m.cost_price || 0) * Number(m.stock_qty || 0)), 0);
    const activeOffersInv = invItems.filter(m => getOfferPercent(m) > 0).length;

    body.innerHTML = `
      ${primaryMode ? `
        <div class="seg-tabs" style="max-width:540px; margin-bottom:14px;">
          <button type="button" class="seg-tab ${ownerInvSubTab === 'stock' ? 'active' : ''}" onclick="ownerInvSubTab='stock'; renderOwnerTabBody()"><i class="fa-solid fa-boxes-stacked"></i> Stock &amp; Pricing</button>
          <button type="button" class="seg-tab ${ownerInvSubTab === 'vendors' ? 'active' : ''}" onclick="ownerInvSubTab='vendors'; renderOwnerTabBody()"><i class="fa-solid fa-truck-field"></i> Vendors (${vendors.length})</button>
          <button type="button" class="seg-tab ${ownerInvSubTab === 'purchases' ? 'active' : ''}" onclick="ownerInvSubTab='purchases'; renderOwnerTabBody()"><i class="fa-solid fa-file-invoice-dollar"></i> Vendor Purchases (${vendorPurchases.length})</button>
        </div>
      ` : `
        <div class="note-box" style="margin-bottom:12px; font-size:0.8rem;">
          <i class="fa-solid fa-boxes-stacked" style="color:var(--crimson);"></i>
          <strong>Stock View:</strong> Viewing live product stock &amp; selling prices. Supplier/vendor accounts are restricted to the Primary Owner.
        </div>
      `}

      ${ownerInvSubTab === 'stock' ? `
        <div class="rx-kpi-strip-3">
          <div class="kb-kpi-card rx-kpi-sky">
            <div class="rx-kpi-head">
              <span class="rx-kpi-ic ic-sky"><i class="fa-solid fa-dollar-sign"></i></span>
              <span class="kb-kpi-lbl">Total Stock Value</span>
            </div>
            <strong class="kb-kpi-val">${formatRs(totalCostValue)}</strong>
          </div>
          <div class="kb-kpi-card rx-kpi-amber">
            <div class="rx-kpi-head">
              <span class="rx-kpi-ic ic-amber"><i class="fa-solid fa-boxes-stacked"></i></span>
              <span class="kb-kpi-lbl">Inventory SKUs</span>
              <span class="rx-kpi-tag tag-green">${activeOffersInv} Offers</span>
            </div>
            <strong class="kb-kpi-val">${invItems.length} Items</strong>
          </div>
          <div class="kb-kpi-card rx-kpi-rose">
            <div class="rx-kpi-head">
              <span class="rx-kpi-ic ic-rose"><i class="fa-solid fa-circle-exclamation"></i></span>
              <span class="kb-kpi-lbl">Low Stock Items</span>
            </div>
            <strong class="kb-kpi-val">${lowStockCount} Items</strong>
          </div>
        </div>

        <div class="rx-toolbar-row">
          <div class="chip-row" style="margin:0;">
            <button class="chip ${ownerInvCatFilter === 'core' ? 'active' : ''}" onclick="ownerInvCatFilter='core'; renderOwnerTabBody()">Core (${coreItems.length})</button>
            <button class="chip ${ownerInvCatFilter === 'liquors' ? 'active' : ''}" onclick="ownerInvCatFilter='liquors'; renderOwnerTabBody()">Liquors</button>
            <button class="chip ${ownerInvCatFilter === 'beverages' ? 'active' : ''}" onclick="ownerInvCatFilter='beverages'; renderOwnerTabBody()">Beverages</button>
            <button class="chip ${ownerInvCatFilter === 'sweets' ? 'active' : ''}" onclick="ownerInvCatFilter='sweets'; renderOwnerTabBody()">Sweets</button>
            <button class="chip ${ownerInvCatFilter === 'party' ? 'active' : ''}" onclick="ownerInvCatFilter='party'; renderOwnerTabBody()">Party</button>
            <button class="chip ${ownerInvCatFilter === 'cigarettes' ? 'active' : ''}" onclick="ownerInvCatFilter='cigarettes'; renderOwnerTabBody()">Cigarettes</button>
            <button class="chip ${ownerInvCatFilter === 'all' ? 'active' : ''}" onclick="ownerInvCatFilter='all'; renderOwnerTabBody()">All (${menuItems.length})</button>
          </div>
          <div class="rx-toolbar-right">
            <div class="self-search-wrap rx-compact-search">
              <i class="fa-solid fa-magnifying-glass"></i>
              <input type="text" id="ownerInvSearchInput" class="form-input" value="${escapeHtml(ownerInvSearch)}" placeholder="Search..." oninput="onOwnerInvSearchInput(this.value)" />
              ${ownerInvSearch ? `<button type="button" class="v2-search-clear" onclick="ownerInvSearch=''; renderOwnerTabBody()" aria-label="Clear"><i class="fa-solid fa-xmark"></i></button>` : ''}
            </div>
            <button type="button" class="btn btn-primary btn-sm" onclick="ownerShowAddInvForm=!ownerShowAddInvForm; renderOwnerTabBody()">
              <i class="fa-solid ${ownerShowAddInvForm ? 'fa-xmark' : 'fa-plus'}"></i> ${ownerShowAddInvForm ? 'Close' : 'Add New'}
            </button>
          </div>
        </div>

        ${ownerShowAddInvForm ? `
        <div class="order-card" style="margin-bottom:14px;">
          <h3 style="font-size:0.92rem; color:var(--crimson); margin-bottom:10px;">Add Stock Item</h3>
          <form onsubmit="ownerAddInventoryItem(event)" class="form-grid two-col">
            <input type="text" id="invAddName" class="form-input" placeholder="Product Name (e.g. Signature Red Full)" required />
            <select id="invAddCat" class="form-select">
              <option value="liquors">Liquors</option><option value="beverages">Beverages</option>
              <option value="sweets">Cakes &amp; Sweets</option><option value="party">Party Supplies</option><option value="cigarettes">Cigarettes</option>
              <option value="momo">Momo</option><option value="khaja">Khaja</option><option value="starter">Starter</option>
              <option value="shitan">Shitan</option><option value="bhojan">Bhojan</option><option value="curry">Curry &amp; Gravy</option>
              <option value="pizza">Pizza</option><option value="burger">Burger</option><option value="salad">Salad</option>
            </select>
            <input type="number" id="invAddCost" class="form-input" placeholder="Purchase Cost (Rs.)" min="0" step="1" />
            <input type="number" id="invAddPrice" class="form-input" placeholder="Selling Price (Rs.)" min="1" required oninput="syncInvAddFromPct()" />
            <input type="number" id="invAddPct" class="form-input" placeholder="Discount % (optional)" min="0" max="90" oninput="syncInvAddFromPct()" />
            <input type="number" id="invAddOffer" class="form-input" placeholder="Offer Price (Rs., optional)" min="1" />
            <input type="number" id="invAddStock" class="form-input" placeholder="Opening Stock Qty" min="0" value="10" />
            <select id="invAddVendor" class="form-select">
              <option value="">-- Supplier (Optional) --</option>
              ${vendors.map(v => `<option value="${v.id}">${escapeHtml(v.name)}</option>`).join('')}
            </select>
            <input type="text" id="invAddImg" class="form-input" placeholder="Image URL (optional)" />
            <input type="text" id="invAddDesc" class="form-input" placeholder="Short description (optional)" />
            <button type="submit" class="btn btn-primary" style="grid-column:1/-1;"><i class="fa-solid fa-plus"></i> Save Item</button>
          </form>
        </div>
        ` : ''}

        <div class="ow-list-scroll">
          ${invItems.length === 0
            ? `<div class="rx-empty-table">
                 <i class="fa-solid fa-boxes-stacked"></i>
                 <strong>No stock item found</strong>
                 <span>Create a new stock item or switch categories above.</span>
                 <button type="button" class="btn btn-primary btn-sm" style="margin-top:8px;" onclick="ownerShowAddInvForm=true; renderOwnerTabBody()"><i class="fa-solid fa-plus"></i> Add New Item</button>
               </div>`
            : `<div class="rx-table-scroll">
                <table class="rx-table">
                  <thead>
                    <tr>
                      <th style="width:44px;">SN</th>
                      <th>Stock Item</th>
                      <th>Group</th>
                      <th>Cost</th>
                      <th>Price</th>
                      <th>Stock</th>
                      <th>Supplier</th>
                      <th style="width:86px;">Status</th>
                      <th style="width:88px; text-align:right;">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${invItems.map((m, idx) => {
                      const pct = getOfferPercent(m);
                      const eff = getEffectivePrice(m);
                      const cost = Number(m.cost_price || 0);
                      const stk = Number(m.stock_qty || 0);
                      const vend = vendors.find(v => v.id === m.vendor_id);
                      const stkCls = stk <= 0 ? 'zero' : (stk <= 5 ? 'low' : '');
                      const isEd = ownerEditingInvId === m.id;
                      return `
                        <tr class="${isEd ? 'rx-row-editing' : ''}">
                          <td class="rx-sn">${idx + 1}</td>
                          <td>
                            <div class="rx-item-cell">
                              <img src="${escapeHtml(resolveMenuImage(m))}" alt="" class="rx-dish-thumb" loading="lazy" />
                              <div class="rx-item-txt">
                                <strong>${escapeHtml(m.name)}</strong>
                                ${pct > 0 ? `<span class="offer-pill" style="margin-left:4px;">-${pct}%</span>` : ''}
                              </div>
                            </div>
                          </td>
                          <td class="rx-muted-cell" style="text-transform:capitalize;">${escapeHtml(m.category)}</td>
                          <td class="rx-muted-cell">${cost > 0 ? formatRs(cost) : '-'}</td>
                          <td><span class="rx-price-green">${formatRs(eff)}</span></td>
                          <td><span class="stock-pill ${stkCls}">${stk}</span></td>
                          <td class="rx-muted-cell">${vend ? escapeHtml(vend.name) : '-'}</td>
                          <td>
                            <button type="button" class="rx-toggle ${m.available ? 'is-on' : ''}" onclick="toggleDishAvailability('${m.id}', ${!m.available})" aria-label="Toggle availability">
                              <span></span>
                            </button>
                          </td>
                          <td>
                            <div class="rx-row-actions">
                              <button type="button" class="rx-act-btn ${isEd ? 'active' : ''}" onclick="ownerEditingInvId = ownerEditingInvId === '${m.id}' ? '' : '${m.id}'; renderOwnerTabBody()" title="Edit Stock & Price">
                                <i class="fa-solid ${isEd ? 'fa-xmark' : 'fa-pen'}"></i>
                              </button>
                              <button type="button" class="rx-act-btn danger" onclick="ownerDeleteMenuItem('${m.id}', '${escapeHtml(m.name).replace(/'/g, '')}')" title="Delete">
                                <i class="fa-solid fa-trash"></i>
                              </button>
                            </div>
                          </td>
                        </tr>
                        ${isEd ? `
                          <tr class="rx-edit-drawer-row">
                            <td colspan="9">
                              <div class="rx-inline-editor">
                                <div class="owner-field-mini"><label>Cost</label><input type="number" id="invCost_${m.id}" class="form-input ow-mini-input" value="${cost}" min="0" /></div>
                                <div class="owner-field-mini"><label>Stock</label><input type="number" id="invStk_${m.id}" class="form-input ow-mini-input" value="${stk}" min="0" /></div>
                                <div class="owner-field-mini"><label>Sell</label><input type="number" id="invPrice_${m.id}" class="form-input ow-mini-input" value="${m.price}" min="1" oninput="syncInvRowFromPct('${m.id}')" /></div>
                                <div class="owner-field-mini"><label>Offer %</label><input type="number" id="invPct_${m.id}" class="form-input ow-mini-input" value="${pct > 0 ? pct : ''}" min="0" max="90" placeholder="0" oninput="syncInvRowFromPct('${m.id}')" /></div>
                                <div class="owner-field-mini"><label>Offer Rs.</label><input type="number" id="invOffer_${m.id}" class="form-input ow-mini-input" value="${m.offer_price || ''}" min="1" placeholder="None" /></div>
                                <button class="btn btn-primary btn-sm" onclick="ownerSaveInventoryRow('${m.id}')"><i class="fa-solid fa-check"></i> Save</button>
                              </div>
                            </td>
                          </tr>
                        ` : ''}
                      `;
                    }).join('')}
                  </tbody>
                </table>
                <div class="rx-table-foot">Showing ${invItems.length} item${invItems.length === 1 ? '' : 's'}</div>
              </div>`
          }
        </div>
      ` : ownerInvSubTab === 'vendors' ? `
        <div class="form-grid two-col">
          <div class="order-card" style="margin:0;">
            <h3 style="font-size:0.95rem; color:var(--crimson);"><i class="fa-solid fa-truck-field"></i> Add New Vendor</h3>
            <form onsubmit="ownerCreateVendor(event)" class="form-grid">
              <div class="form-group">
                <label class="form-label">Vendor / Supplier Name <span class="req">*</span></label>
                <input type="text" id="vendName" class="form-input" placeholder="e.g. Biratnagar Liquor & Beverage Supply" required />
              </div>
              <div class="form-grid two-col">
                <div class="form-group">
                  <label class="form-label">Phone Number</label>
                  <input type="tel" id="vendPhone" class="form-input" placeholder="98XXXXXXXX" />
                </div>
                <div class="form-group">
                  <label class="form-label">Supply Category</label>
                  <select id="vendCat" class="form-select">
                    <option value="liquors">Liquors</option>
                    <option value="beverages">Beverages</option>
                    <option value="sweets">Cakes &amp; Bakery</option>
                    <option value="party">Party Supplies</option>
                    <option value="cigarettes">Cigarettes</option>
                    <option value="general">General / Kitchen</option>
                  </select>
                </div>
              </div>
              <div class="form-group">
                <label class="form-label">Address / Area</label>
                <input type="text" id="vendAddress" class="form-input" placeholder="e.g. Main Road, Biratnagar" />
              </div>
              <div class="form-group">
                <label class="form-label">Notes</label>
                <input type="text" id="vendNotes" class="form-input" placeholder="Credit days, contact person, etc." />
              </div>
              <button type="submit" class="btn btn-primary btn-block"><i class="fa-solid fa-plus"></i> Save Vendor</button>
            </form>
          </div>

          <div>
            <h3 style="font-size:0.95rem; color:var(--crimson); margin-bottom:10px;"><i class="fa-solid fa-address-book"></i> Registered Vendors (${vendors.length})</h3>
            ${vendors.length === 0
              ? `<div class="empty-state"><i class="fa-solid fa-truck-field"></i>No vendors added yet. Add your Liquor, Beverage, Cake, Party &amp; Cigarette suppliers on the left.</div>`
              : vendors.map(v => {
                  const vp = vendorPurchases.filter(p => p.vendor_id === v.id);
                  const totalSpent = vp.reduce((s, p) => s + Number(p.total_cost || 0), 0);
                  return `
                    <div class="rider-row" style="margin-bottom:8px;">
                      <div>
                        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                          <strong>${escapeHtml(v.name)}</strong>
                          <span class="pay-type-pill">${escapeHtml(v.category || 'general')}</span>
                        </div>
                        <div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">
                          ${v.phone ? `<i class="fa-solid fa-phone"></i> <a href="tel:${escapeHtml(v.phone)}">${escapeHtml(v.phone)}</a> • ` : ''}
                          ${escapeHtml(v.address || 'Biratnagar')}
                          ${v.notes ? ` • ${escapeHtml(v.notes)}` : ''}
                        </div>
                        <div style="font-size:0.74rem; color:var(--crimson); font-weight:700; margin-top:2px;">
                          Purchases: ${vp.length} entries • Total Purchased: ${formatRs(totalSpent)}
                        </div>
                      </div>
                      <button class="btn btn-danger btn-sm" onclick="ownerDeleteVendor('${v.id}', '${escapeHtml(v.name).replace(/'/g, '')}')"><i class="fa-solid fa-trash"></i></button>
                    </div>
                  `;
                }).join('')
            }
          </div>
        </div>
      ` : `
        <div class="form-grid two-col">
          <div class="order-card" style="margin:0;">
            <h3 style="font-size:0.95rem; color:var(--crimson);"><i class="fa-solid fa-file-invoice-dollar"></i> Record Vendor Purchase &amp; Cost Price</h3>
            <form onsubmit="ownerRecordVendorPurchase(event)" class="form-grid">
              <div class="form-group">
                <label class="form-label">Select Vendor <span class="req">*</span></label>
                <select id="purVendorId" class="form-select" required>
                  <option value="">-- Choose Vendor --</option>
                  ${vendors.map(v => `<option value="${v.id}">${escapeHtml(v.name)} (${escapeHtml(v.category)})</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">Link Inventory Product</label>
                <select id="purMenuItemId" class="form-select" onchange="onPurchaseItemSelect(this.value)">
                  <option value="">-- Select Product (or enter custom below) --</option>
                  ${menuItems.map(m => `<option value="${m.id}">[${escapeHtml(m.category)}] ${escapeHtml(m.name)} (Sell: Rs. ${m.price})</option>`).join('')}
                </select>
              </div>
              <div class="form-grid two-col">
                <div class="form-group">
                  <label class="form-label">Item Name <span class="req">*</span></label>
                  <input type="text" id="purItemName" class="form-input" placeholder="e.g. Signature Red Full" required />
                </div>
                <div class="form-group">
                  <label class="form-label">Category</label>
                  <select id="purCategory" class="form-select">
                    <option value="liquors">Liquors</option>
                    <option value="beverages">Beverages</option>
                    <option value="sweets">Cakes &amp; Sweets</option>
                    <option value="party">Party Supplies</option>
                    <option value="cigarettes">Cigarettes</option>
                    <option value="general">General</option>
                  </select>
                </div>
              </div>
              <div class="form-grid two-col">
                <div class="form-group">
                  <label class="form-label">Unit Purchase Price (Rs.) <span class="req">*</span></label>
                  <input type="number" id="purUnitCost" class="form-input" placeholder="e.g. 2850" min="1" step="0.5" required oninput="updatePurTotalPreview()" />
                </div>
                <div class="form-group">
                  <label class="form-label">Quantity Bought <span class="req">*</span></label>
                  <input type="number" id="purQty" class="form-input" value="1" min="1" required oninput="updatePurTotalPreview()" />
                </div>
              </div>
              <div class="form-grid two-col">
                <div class="form-group">
                  <label class="form-label">Bill / Invoice No.</label>
                  <input type="text" id="purInvoice" class="form-input" placeholder="Optional" />
                </div>
                <div class="form-group">
                  <label class="form-label">Notes</label>
                  <input type="text" id="purNotes" class="form-input" placeholder="Cash / Credit / Batch note" />
                </div>
              </div>
              <div class="note-box">
                <strong>Total Purchase Amount:</strong> <span id="purTotalPreview" style="color:var(--crimson); font-weight:800;">Rs. 0</span>
                <div style="font-size:0.72rem; color:var(--text-muted);">Saving updates this product's purchase cost &amp; adds quantity to your stock automatically.</div>
              </div>
              <button type="submit" class="btn btn-primary btn-block"><i class="fa-solid fa-check"></i> Save Purchase Entry</button>
            </form>
          </div>

          <div>
            <h3 style="font-size:0.95rem; color:var(--crimson); margin-bottom:10px;"><i class="fa-solid fa-clock-rotate-left"></i> Purchase History (${vendorPurchases.length})</h3>
            ${vendorPurchases.length === 0
              ? `<div class="empty-state"><i class="fa-solid fa-file-invoice-dollar"></i>No vendor purchases recorded yet.</div>`
              : `<div style="display:flex; flex-direction:column; gap:8px; max-height:540px; overflow-y:auto;">
                  ${vendorPurchases.map(p => {
                    const vend = vendors.find(v => v.id === p.vendor_id);
                    return `
                      <div class="rider-row" style="margin:0;">
                        <div>
                          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                            <strong>${escapeHtml(p.item_name)}</strong>
                            <span class="pay-type-pill">${escapeHtml(p.category || 'stock')}</span>
                          </div>
                          <div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">
                            Vendor: <strong>${escapeHtml(vend?.name || 'Unknown')}</strong> • ${formatOrderTime(p.purchased_at)}
                            ${p.invoice_no ? ` • Inv #${escapeHtml(p.invoice_no)}` : ''}
                          </div>
                          <div style="font-size:0.78rem; margin-top:3px;">
                            ${p.quantity} × ${formatRs(p.unit_cost)} = <strong style="color:var(--crimson);">${formatRs(p.total_cost)}</strong>
                            ${p.notes ? `<span style="color:var(--text-muted);"> (${escapeHtml(p.notes)})</span>` : ''}
                          </div>
                        </div>
                        <button class="btn btn-danger btn-sm" onclick="ownerDeletePurchase('${p.id}')"><i class="fa-solid fa-trash"></i></button>
                      </div>
                    `;
                  }).join('')}
                </div>`
            }
          </div>
        </div>
      `}
    `;
  }

  // 2B. CR GOOD VENDOR — Separate Simple Credit Taken Ledger (Primary Owner ONLY — Hidden from Co-Owners)
  else if (ownerTab === 'vendors') {
    if (!isPrimaryOwner()) {
      body.innerHTML = `<div class="empty-state"><i class="fa-solid fa-lock"></i>CR Good Vendor is restricted to the Primary Owner.</div>`;
      return;
    }

    const totalDue = computeTotalCrGoodDue();
    const totalPaid = crGoodVendors.reduce((s, e) => s + Math.min(Number(e.amount || 0), Number(e.paid_amount || 0)), 0);
    const openCount = crGoodVendors.filter(e => e.status !== 'paid').length;
    const overdueCount = crGoodVendors.filter(e => isCrGoodOverdue(e)).length;
    const todayStr = new Date().toISOString().slice(0, 10);
    const uniqueNames = [...new Set(crGoodVendors.map(e => (e.vendor_name || '').trim()).filter(Boolean))];

    const qc = (ownerCrGoodSearch || '').trim().toLowerCase();
    const filteredList = crGoodVendors.filter(e => {
      if (ownerCrGoodFilter === 'unpaid' && e.status === 'paid') return false;
      if (ownerCrGoodFilter === 'paid' && e.status !== 'paid') return false;
      if (ownerCrGoodFilter === 'overdue' && !isCrGoodOverdue(e)) return false;
      if (qc) {
        const hay = `${e.vendor_name || ''} ${e.item_details || ''} ${e.phone || ''} ${e.note || ''}`.toLowerCase();
        if (!hay.includes(qc)) return false;
      }
      return true;
    });

    body.innerHTML = `
      <div class="rx-kpi-strip-3">
        <div class="kb-kpi-card rx-kpi-rose">
          <div class="rx-kpi-head">
            <span class="rx-kpi-ic ic-rose"><i class="fa-solid fa-arrow-up-right-from-square"></i></span>
            <span class="kb-kpi-lbl">To Pay (Due)</span>
            <span class="rx-kpi-tag">${openCount} Open</span>
          </div>
          <strong class="kb-kpi-val">${formatRs(totalDue)}</strong>
        </div>
        <div class="kb-kpi-card rx-kpi-mint">
          <div class="rx-kpi-head">
            <span class="rx-kpi-ic ic-mint"><i class="fa-solid fa-check"></i></span>
            <span class="kb-kpi-lbl">Paid / Cleared</span>
          </div>
          <strong class="kb-kpi-val">${formatRs(totalPaid)}</strong>
        </div>
        <div class="kb-kpi-card rx-kpi-sky">
          <div class="rx-kpi-head">
            <span class="rx-kpi-ic ic-sky"><i class="fa-solid fa-receipt"></i></span>
            <span class="kb-kpi-lbl">Total Entries</span>
            ${overdueCount > 0 ? `<span class="rx-kpi-tag" style="background:#fee2e2; color:#b91c1c;">${overdueCount} Overdue</span>` : ''}
          </div>
          <strong class="kb-kpi-val">${crGoodVendors.length}</strong>
        </div>
      </div>

      <div class="rx-toolbar-row">
        <div class="chip-row" style="margin:0;">
          <button class="chip ${ownerCrGoodFilter === 'all' ? 'active' : ''}" onclick="ownerCrGoodFilter='all'; renderOwnerTabBody()">All (${crGoodVendors.length})</button>
          <button class="chip ${ownerCrGoodFilter === 'unpaid' ? 'active' : ''}" onclick="ownerCrGoodFilter='unpaid'; renderOwnerTabBody()">Pending (${openCount})</button>
          <button class="chip ${ownerCrGoodFilter === 'paid' ? 'active' : ''}" onclick="ownerCrGoodFilter='paid'; renderOwnerTabBody()">Paid</button>
          <button class="chip ${ownerCrGoodFilter === 'overdue' ? 'active' : ''}" onclick="ownerCrGoodFilter='overdue'; renderOwnerTabBody()">Overdue (${overdueCount})</button>
        </div>
        <div class="rx-toolbar-right">
          <div class="self-search-wrap rx-compact-search">
            <i class="fa-solid fa-magnifying-glass"></i>
            <input type="text" id="ownerCrGoodSearchInput" class="form-input" placeholder="Search..." value="${escapeHtml(ownerCrGoodSearch)}" oninput="onOwnerCrGoodSearchInput(this.value)" />
          </div>
          <button type="button" class="btn btn-primary btn-sm" onclick="ownerShowAddCrGoodForm=!ownerShowAddCrGoodForm; renderOwnerTabBody()">
            <i class="fa-solid ${ownerShowAddCrGoodForm ? 'fa-xmark' : 'fa-plus'}"></i> ${ownerShowAddCrGoodForm ? 'Close' : 'Add New'}
          </button>
        </div>
      </div>

      ${ownerShowAddCrGoodForm ? `
        <div class="order-card" style="margin-bottom:14px;">
          <h3 style="font-size:0.92rem; color:var(--crimson); margin-bottom:10px;">Add CR Good Vendor Entry</h3>
          <form onsubmit="ownerAddCrGoodEntry(event)" class="form-grid two-col">
            <div class="form-group">
              <label class="form-label">Name / From Whom <span class="req">*</span></label>
              <input type="text" id="crgNameIn" class="form-input" list="crgVendorNamesList" placeholder="e.g. Ramesh Wholesale, Meat Pasal" required />
              <datalist id="crgVendorNamesList">${uniqueNames.map(n => `<option value="${escapeHtml(n)}"></option>`).join('')}</datalist>
            </div>
            <div class="form-group">
              <label class="form-label">Goods / What Taken <span class="req">*</span></label>
              <input type="text" id="crgItemIn" class="form-input" placeholder="e.g. Chicken 15kg, Gas, Groceries" required />
            </div>
            <div class="form-group">
              <label class="form-label">Amount (Rs.) <span class="req">*</span></label>
              <input type="number" id="crgAmtIn" class="form-input" min="1" placeholder="5000" required />
            </div>
            <div class="form-group">
              <label class="form-label">Phone (Optional)</label>
              <input type="tel" id="crgPhoneIn" class="form-input" placeholder="98XXXXXXXX" />
            </div>
            <div class="form-group">
              <label class="form-label">Taken Date</label>
              <input type="date" id="crgTakenDateIn" class="form-input" value="${todayStr}" required />
            </div>
            <div class="form-group">
              <label class="form-label">Due Date (Optional)</label>
              <input type="date" id="crgDueDateIn" class="form-input" />
            </div>
            <div class="form-group" style="grid-column:1/-1;">
              <label class="form-label">Note (Optional)</label>
              <input type="text" id="crgNoteIn" class="form-input" placeholder="Optional note" />
            </div>
            <button type="submit" id="crgAddBtn" class="btn btn-primary" style="grid-column:1/-1;"><i class="fa-solid fa-check"></i> Save Entry</button>
          </form>
        </div>
      ` : ''}

      <div class="ow-list-scroll">
        ${filteredList.length === 0
          ? `<div class="rx-empty-table">
               <i class="fa-solid fa-receipt"></i>
               <strong>No credit entries found</strong>
               <span>Add an entry whenever goods are taken on credit.</span>
               <button type="button" class="btn btn-primary btn-sm" style="margin-top:8px;" onclick="ownerShowAddCrGoodForm=true; renderOwnerTabBody()"><i class="fa-solid fa-plus"></i> Add New Entry</button>
             </div>`
          : `<div class="rx-table-scroll">
              <table class="rx-table">
                <thead>
                  <tr>
                    <th style="width:44px;">SN</th>
                    <th>Vendor / Name</th>
                    <th>Goods / Item</th>
                    <th>Amount</th>
                    <th>Balance</th>
                    <th>Date / Due</th>
                    <th>Status</th>
                    <th style="text-align:right;">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${filteredList.map((e, idx) => {
                    const paidAmt = Math.min(Number(e.amount || 0), Number(e.paid_amount || 0));
                    const rem = Math.max(0, Number(e.amount || 0) - paidAmt);
                    const overdue = isCrGoodOverdue(e);
                    return `
                      <tr>
                        <td class="rx-sn">${idx + 1}</td>
                        <td>
                          <strong>${escapeHtml(e.vendor_name)}</strong>
                          ${e.phone ? `<div class="rx-sub-line">${escapeHtml(e.phone)}</div>` : ''}
                        </td>
                        <td>
                          <span>${escapeHtml(e.item_details)}</span>
                          ${e.note ? `<div class="rx-sub-line">${escapeHtml(e.note)}</div>` : ''}
                        </td>
                        <td class="rx-muted-cell">${formatRs(e.amount)}</td>
                        <td><strong style="color:${rem > 0 ? '#b91c1c' : '#15803d'};">${rem > 0 ? formatRs(rem) : 'Rs. 0'}</strong></td>
                        <td class="rx-muted-cell">
                          ${escapeHtml(e.taken_date || '')}
                          ${e.due_date ? `<div class="rx-sub-line" style="color:${overdue ? '#b91c1c' : 'inherit'};">Due: ${escapeHtml(e.due_date)}</div>` : ''}
                        </td>
                        <td>
                          <span class="pay-verify-pill ${e.status === 'paid' ? 'verified' : (overdue ? 'unpaid' : 'pending')}">
                            ${e.status === 'paid' ? 'Paid' : overdue ? 'Overdue' : e.status === 'partial' ? 'Partial' : 'Unpaid'}
                          </span>
                        </td>
                        <td>
                          <div class="rx-row-actions">
                            ${rem > 0 ? `
                              <button type="button" class="btn-confirm-paid" style="padding:4px 9px; font-size:0.74rem;" onclick="ownerMarkCrGoodPaid('${e.id}')">Paid</button>
                              <button type="button" class="rx-act-btn" onclick="openCrGoodPartialPayModal('${e.id}')" title="Partial Pay"><i class="fa-solid fa-coins"></i></button>
                            ` : ''}
                            <button type="button" class="rx-act-btn" onclick="openEditCrGoodModal('${e.id}')" title="Edit"><i class="fa-solid fa-pen"></i></button>
                            <button type="button" class="rx-act-btn danger" onclick="ownerDeleteCrGoodEntry('${e.id}')" title="Delete"><i class="fa-solid fa-trash"></i></button>
                          </div>
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
              <div class="rx-table-foot">Showing ${filteredList.length} of ${crGoodVendors.length} entries</div>
            </div>`
        }
      </div>
    `;
  }

  // 3. ANALYTICS & PROFIT REPORTS (Karobar-Grade Financial Clarity)
  else if (ownerTab === 'analytics') {
    const periodOrders = getFilteredAnalyticsOrders();
    const validOrders = periodOrders.filter(o => o.status !== 'cancelled');
    const deliveredOrders = validOrders.filter(o => o.status === 'delivered');

    // STRICT ACCOUNTING: Realized sales exclude unpaid Owner Credit & ALL Rider Credit
    const periodRevenue = validOrders.reduce((s, o) => s + getOrderRealizedSales(o), 0);
    const ownerPendingCredit = validOrders
      .filter(o => String(o.credit_type || 'none') === 'owner_credit')
      .reduce((s, o) => s + getOrderCreditBalance(o), 0);
    const riderPendingCredit = validOrders
      .filter(o => String(o.credit_type || 'none') === 'rider_credit')
      .reduce((s, o) => s + getOrderCreditBalance(o), 0);
    const riderCreditExcludedCount = validOrders.filter(o => String(o.credit_type || 'none') === 'rider_credit').length;

    const rangeBounds = getAnalyticsDateBounds();
    const periodTx = businessTransactions.filter(tx => {
      const ms = new Date(`${tx.tx_date}T12:00:00`).getTime();
      return ms >= rangeBounds.startMs && ms <= rangeBounds.endMs;
    });
    const periodExpenses = periodTx.filter(t => t.tx_type === 'expense').reduce((s, t) => s + Number(t.amount || 0), 0);
    const periodOtherIncome = periodTx.filter(t => t.tx_type === 'other_income').reduce((s, t) => s + Number(t.amount || 0), 0);
    const periodPurchases = isPrimaryOwner() ? vendorPurchases.filter(p => {
      const ms = new Date(p.purchased_at || p.created_at).getTime();
      return ms >= rangeBounds.startMs && ms <= rangeBounds.endMs;
    }).reduce((s, p) => s + Number(p.total_cost || 0), 0) : 0;
    const periodStaffPay = staffPayments.filter(sp => {
      const ms = new Date(`${sp.paid_date || (sp.created_at || '').slice(0, 10)}T12:00:00`).getTime();
      return ms >= rangeBounds.startMs && ms <= rangeBounds.endMs;
    }).reduce((s, sp) => s + Number(sp.amount || 0), 0);

    const totalOutflow = periodExpenses + periodPurchases + periodStaffPay;
    const netProfit = periodRevenue + periodOtherIncome - totalOutflow;

    const realizedOrders = validOrders.filter(o => getOrderRealizedSales(o) > 0);
    const deliveryRevenue = realizedOrders.reduce((s, o) => s + Number(o.delivery_fee || 0), 0);
    const tipsTotal = realizedOrders.reduce((s, o) => s + Number(o.rider_tip || 0), 0);
    const avgOrder = realizedOrders.length ? Math.round(periodRevenue / realizedOrders.length) : 0;
    const completionRate = validOrders.length ? Math.round((deliveredOrders.length / validOrders.length) * 100) : 0;

    // Payment Mode Breakdown (Realized Sales)
    const payBuckets = { Cash: 0, eSewa: 0, Khalti: 0, Fonepay: 0, 'Credit Paid': 0, Other: 0 };
    realizedOrders.forEach(o => {
      const amt = getOrderRealizedSales(o);
      if (String(o.credit_type || 'none') === 'owner_credit') payBuckets['Credit Paid'] += amt;
      else if (o.payment_method === 'esewa') payBuckets.eSewa += amt;
      else if (o.payment_method === 'khalti') payBuckets.Khalti += amt;
      else if (o.payment_method === 'mobile_bank') payBuckets.Fonepay += amt;
      else if (o.payment_method === 'cod') payBuckets.Cash += amt;
      else payBuckets.Other += amt;
    });
    const payRows = Object.entries(payBuckets).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);

    // Delivery Mix
    const ownerDelCount = validOrders.filter(o => Boolean(o.delivered_by_owner)).length;
    const riderDelCount = validOrders.filter(o => !o.delivered_by_owner && o.rider_id).length;
    const shortRideCount = validOrders.filter(o => o.delivery_ride_type === 'short').length;
    const longRideCount = validOrders.length - shortRideCount;

    const itemMap = {};
    realizedOrders.forEach(o => (o.items || []).forEach(it => {
      const k = it.name || 'Item';
      if (!itemMap[k]) itemMap[k] = { name: k, qty: 0, sales: 0 };
      itemMap[k].qty += Number(it.qty || 1);
      itemMap[k].sales += Number(it.price || 0) * Number(it.qty || 1);
    }));
    const topItems = Object.values(itemMap).sort((a, b) => b.sales - a.sales).slice(0, 8);
    const maxItemSales = topItems[0]?.sales || 1;

    // Top Riders strictly exclude rider_credit orders
    const riderStats = riders.map(r => {
      const del = validOrders.filter(o => o.rider_id === r.id && o.status === 'delivered' && String(o.credit_type || 'none') !== 'rider_credit');
      return {
        name: r.full_name, online: r.is_online,
        deliveries: del.length,
        revenue: del.reduce((s, o) => s + Number(o.total || 0), 0),
        tips: del.reduce((s, o) => s + Number(o.rider_tip || 0), 0)
      };
    }).sort((a, b) => (b.revenue - a.revenue) || (b.deliveries - a.deliveries));
    const maxRiderDel = Math.max(1, riderStats[0]?.deliveries || 1);

    const dayMap = {};
    realizedOrders.forEach(o => {
      const dk = new Date(o.created_at).toISOString().slice(0, 10);
      if (!dayMap[dk]) dayMap[dk] = { sales: 0, count: 0 };
      dayMap[dk].sales += getOrderRealizedSales(o);
      dayMap[dk].count += 1;
    });
    const dayKeys = Object.keys(dayMap).sort().slice(-14);
    const maxDayVal = Math.max(1, ...dayKeys.map(k => dayMap[k].sales));
    const dailyAvg = dayKeys.length ? Math.round(dayKeys.reduce((s, k) => s + dayMap[k].sales, 0) / dayKeys.length) : 0;
    const bestDayKey = dayKeys.length ? dayKeys.reduce((best, k) => (dayMap[k].sales > dayMap[best].sales ? k : best), dayKeys[0]) : null;
    const formatChartDay = (isoDate) => {
      const d = new Date(`${isoDate}T12:00:00`);
      const wd = d.toLocaleDateString('en-US', { weekday: 'short' });
      const md = d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
      return { wd, md };
    };
    const formatShortRs = (n) => n >= 100000 ? `${(n / 100000).toFixed(1)}L` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(Math.round(n));

    const rangeMap = { today: 'Today', '7d': 'Last 7 Days', '1m': 'Last 30 Days', '3m': 'Last 3 Months', all: 'All Time', custom: `${customStartDate} to ${customEndDate}` };

    body.innerHTML = `
      <div class="analytics-filter-bar">
        <div class="chip-row">
          <button class="chip ${analyticsRange === 'today' ? 'active' : ''}" onclick="setAnalyticsRange('today')">Today</button>
          <button class="chip ${analyticsRange === '7d' ? 'active' : ''}" onclick="setAnalyticsRange('7d')">7 Days</button>
          <button class="chip ${analyticsRange === '1m' ? 'active' : ''}" onclick="setAnalyticsRange('1m')">30 Days</button>
          <button class="chip ${analyticsRange === '3m' ? 'active' : ''}" onclick="setAnalyticsRange('3m')">3 Months</button>
          <button class="chip ${analyticsRange === 'all' ? 'active' : ''}" onclick="setAnalyticsRange('all')">All Time</button>
          <button class="chip ${analyticsRange === 'custom' ? 'active' : ''}" onclick="setAnalyticsRange('custom')">Custom</button>
        </div>
        <div class="custom-date-row">
          ${analyticsRange === 'custom' ? `
            <input type="date" id="anStartDate" class="form-input" value="${customStartDate}" />
            <span style="font-size:0.78rem;">to</span>
            <input type="date" id="anEndDate" class="form-input" value="${customEndDate}" />
            <button type="button" class="btn btn-primary btn-sm" onclick="applyCustomAnalyticsDates()">Apply</button>
          ` : ''}
          <button type="button" class="btn btn-outline btn-sm" onclick="exportAnalyticsCsv()"><i class="fa-solid fa-file-csv"></i> Export CSV</button>
        </div>
      </div>

      <div class="kb-fin-grid">
        <div class="kb-fin-card green">
          <span class="kb-fin-lbl"><i class="fa-solid fa-arrow-trend-up"></i> Realized Sales (${escapeHtml(rangeMap[analyticsRange])})</span>
          <strong class="kb-fin-val">${formatRs(periodRevenue)}</strong>
          <small>${realizedOrders.length} paid/active orders · Avg ${formatRs(avgOrder)}</small>
        </div>
        <div class="kb-fin-card amber">
          <span class="kb-fin-lbl"><i class="fa-solid fa-hand-holding-dollar"></i> Pending Credit (To Receive)</span>
          <strong class="kb-fin-val">${formatRs(ownerPendingCredit + riderPendingCredit)}</strong>
          <small>Owner: ${formatRs(ownerPendingCredit)} · Rider: ${formatRs(riderPendingCredit)}</small>
        </div>
        <div class="kb-fin-card red">
          <span class="kb-fin-lbl"><i class="fa-solid fa-receipt"></i> ${isPrimaryOwner() ? 'Expenses, Stock &amp; Staff' : 'Total Expenses'}</span>
          <strong class="kb-fin-val">${formatRs(totalOutflow)}</strong>
          <small>Exp: ${formatRs(periodExpenses)}${isPrimaryOwner() ? ` · Stock: ${formatRs(periodPurchases)} · Staff: ${formatRs(periodStaffPay)}` : ''}</small>
        </div>
        <div class="kb-fin-card ${netProfit >= 0 ? 'blue' : 'red'}">
          <span class="kb-fin-lbl"><i class="fa-solid fa-scale-balanced"></i> Net Cash Flow / Profit</span>
          <strong class="kb-fin-val">${netProfit < 0 ? '-' : ''}${formatRs(Math.abs(netProfit))}</strong>
          <small>${periodOtherIncome > 0 ? `+${formatRs(periodOtherIncome)} Other Income · ` : ''}${completionRate}% delivered</small>
        </div>
      </div>

      <div class="note-box" style="margin-bottom:14px; font-size:0.78rem;">
        <i class="fa-solid fa-circle-info" style="color:var(--crimson);"></i>
        <strong>Accounting Rules Active:</strong> Unpaid <strong>Owner Credits</strong> (${formatRs(ownerPendingCredit)}) stay out of Sales until collected.
        All <strong>Rider Credits</strong> (${riderCreditExcludedCount} orders in period) are excluded from both Sales and Rider Commission (paid or unpaid).
      </div>

      <div class="analytics-card kb-trend-card">
        <div class="analytics-card-title">
          <span><i class="fa-solid fa-chart-column"></i> Daily Realized Sales Trend</span>
          <span class="kb-trend-legend">
            <span>Delivery: <strong>${formatRs(deliveryRevenue)}</strong></span>
            <span>Tips: <strong>${formatRs(tipsTotal)}</strong></span>
          </span>
        </div>
        ${dayKeys.length === 0 ? `<div class="empty-state" style="padding:20px;">No realized sales in this range yet.</div>` : `
          <div class="kb-trend-summary">
            <div class="kb-ts-pill"><span>Period Total</span><strong>${formatRs(periodRevenue)}</strong></div>
            <div class="kb-ts-pill"><span>Daily Average</span><strong>${formatRs(dailyAvg)}/day</strong></div>
            <div class="kb-ts-pill"><span>Best Day</span><strong>${bestDayKey ? `${formatChartDay(bestDayKey).md} (${formatRs(dayMap[bestDayKey].sales)})` : '-'}</strong></div>
            <div class="kb-ts-pill"><span>Paid Orders</span><strong>${realizedOrders.length} orders</strong></div>
          </div>

          <div class="kb-chart-shell">
            <div class="kb-chart-yaxis" aria-hidden="true">
              <span>${formatShortRs(maxDayVal)}</span>
              <span>${formatShortRs(Math.round(maxDayVal / 2))}</span>
              <span>0</span>
            </div>
            <div class="kb-chart-plot">
              <div class="kb-chart-gridlines" aria-hidden="true"><span></span><span></span><span></span></div>
              <div class="kb-chart-bars">
                ${dayKeys.map(k => {
                  const row = dayMap[k];
                  const pct = Math.max(8, Math.round((row.sales / maxDayVal) * 100));
                  const lbl = formatChartDay(k);
                  const isBest = k === bestDayKey;
                  return `
                    <div class="kb-bar-col ${isBest ? 'is-best' : ''}" title="${lbl.wd}, ${lbl.md}: ${formatRs(row.sales)} from ${row.count} order${row.count > 1 ? 's' : ''}">
                      <span class="kb-bar-amt">${formatRs(row.sales)}</span>
                      <div class="kb-bar-track">
                        <div class="kb-bar-fill" style="height:${pct}%;"></div>
                      </div>
                      <span class="kb-bar-ord">${row.count} ord</span>
                      <span class="kb-bar-day">${lbl.wd}</span>
                      <span class="kb-bar-date">${lbl.md}</span>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>
          </div>
        `}
      </div>

      <div class="analytics-grid" style="margin-bottom:14px;">
        <div class="analytics-card">
          <div class="analytics-card-title"><span><i class="fa-solid fa-credit-card"></i> Payment Mode Split</span></div>
          ${payRows.length === 0 ? `<div class="empty-state" style="padding:16px;">No payment data yet.</div>` : payRows.map(([lbl, val]) => {
            const pct = periodRevenue > 0 ? Math.round((val / periodRevenue) * 100) : 0;
            return `
              <div class="rank-row">
                <div class="rank-row-top">
                  <strong>${escapeHtml(lbl)}</strong>
                  <span style="font-weight:700; color:var(--crimson);">${formatRs(val)} <small style="color:var(--text-muted);">(${pct}%)</small></span>
                </div>
                <div class="bar-track"><div class="bar-fill" style="width:${Math.max(4, pct)}%;"></div></div>
              </div>
            `;
          }).join('')}
        </div>

        <div class="analytics-card">
          <div class="analytics-card-title"><span><i class="fa-solid fa-truck-fast"></i> Delivery Breakdown</span></div>
          <div class="kb-mini-stats">
            <div class="kb-mini-stat"><span>Owner Self Delivery</span><strong>${ownerDelCount} orders</strong></div>
            <div class="kb-mini-stat"><span>Rider Delivery</span><strong>${riderDelCount} orders</strong></div>
            <div class="kb-mini-stat"><span>Short Ride (≤${storeSettings.short_ride_km ?? 3}km)</span><strong>${shortRideCount}</strong></div>
            <div class="kb-mini-stat"><span>Long Ride</span><strong>${longRideCount}</strong></div>
          </div>
        </div>
      </div>

      <div class="analytics-grid">
        <div class="analytics-card">
          <div class="analytics-card-title"><span><i class="fa-solid fa-trophy"></i> Top Selling Items</span></div>
          ${topItems.length === 0 ? `<div class="empty-state" style="padding:18px;">No item sales yet.</div>` : topItems.map((it, idx) => `
            <div class="rank-row">
              <div class="rank-row-top">
                <div><span class="rank-num">#${idx + 1}</span><strong>${escapeHtml(it.name)}</strong></div>
                <span style="font-weight:700; color:var(--crimson);">${formatRs(it.sales)} <small style="color:var(--text-muted);">(${it.qty})</small></span>
              </div>
              <div class="bar-track"><div class="bar-fill" style="width:${Math.max(6, Math.round((it.sales / maxItemSales) * 100))}%;"></div></div>
            </div>
          `).join('')}
        </div>

        <div class="analytics-card">
          <div class="analytics-card-title"><span><i class="fa-solid fa-motorcycle"></i> Top Riders (Excl. Rider Credit)</span></div>
          ${riderStats.length === 0 ? `<div class="empty-state" style="padding:18px;">No riders yet.</div>` : riderStats.map((r, idx) => `
            <div class="rank-row">
              <div class="rank-row-top">
                <div><span class="rank-num">#${idx + 1}</span><strong>${escapeHtml(r.name)}</strong></div>
                <span style="font-weight:700; color:var(--crimson);">${r.deliveries} drops • ${formatRs(r.revenue)}</span>
              </div>
              <div class="bar-track"><div class="bar-fill" style="width:${r.deliveries > 0 ? Math.max(8, Math.round((r.deliveries / maxRiderDel) * 100)) : 0}%;"></div></div>
            </div>
          `).join('')}
        </div>
      </div>

      ${(() => {
        const reviewed = orders.filter(o => o.review_rating).slice(0, 8);
        const avgRev = reviewed.length ? (reviewed.reduce((s, o) => s + Number(o.review_rating || 0), 0) / reviewed.length).toFixed(1) : null;
        return `
          <div class="analytics-card" style="margin-top:14px;">
            <div class="analytics-card-title">
              <span><i class="fa-solid fa-star" style="color:#d97706;"></i> Customer Delivery Reviews (${reviewed.length})</span>
              ${avgRev ? `<span class="verify-badge ok"><i class="fa-solid fa-star"></i> ${avgRev} / 5 Avg</span>` : ''}
            </div>
            ${reviewed.length === 0
              ? `<div class="empty-state" style="padding:16px;">No customer reviews submitted yet.</div>`
              : `<div style="display:flex; flex-direction:column; gap:8px;">
                  ${reviewed.map(o => `
                    <div class="order-review-summary">
                      <div class="order-review-summary-top" style="justify-content:space-between;">
                        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                          ${renderDailyOrderBadge(o, orders)}
                          <strong>${escapeHtml(o.order_code)}</strong>
                          <span style="font-size:0.76rem; color:var(--text-muted);">${escapeHtml(o.customer_name)}</span>
                        </div>
                        <div style="display:flex; align-items:center; gap:5px;">
                          ${renderReviewStarsHtml(o.review_rating)}
                          <strong style="font-size:0.78rem;">${o.review_rating}/5</strong>
                        </div>
                      </div>
                      ${Array.isArray(o.review_tags) && o.review_tags.length ? `<div class="review-tags-row">${o.review_tags.map(t => `<span class="review-tag-pill">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
                      ${o.review_note ? `<div class="review-note-quote">"${escapeHtml(o.review_note)}"</div>` : ''}
                    </div>
                  `).join('')}
                </div>`
            }
          </div>
        `;
      })()}
    `;
  }

  // 3B. CREDIT & PARTIES LEDGER (Owner Udharo + Rider Credit + Configurable 3-Month Rule)
  else if (ownerTab === 'credits') {
    const dueDays = Math.max(1, Number(storeSettings.rider_credit_due_days ?? 90));
    const allCredits = orders.filter(o => o.status !== 'cancelled' && String(o.credit_type || 'none') !== 'none');
    const ownerPending = allCredits.filter(o => o.credit_type === 'owner_credit').reduce((s, o) => s + getOrderCreditBalance(o), 0);
    const riderPending = allCredits.filter(o => o.credit_type === 'rider_credit').reduce((s, o) => s + getOrderCreditBalance(o), 0);
    const overdueRiderTotal = allCredits.filter(o => o.credit_type === 'rider_credit' && isCreditOverdue(o)).reduce((s, o) => s + getOrderCreditBalance(o), 0);
    const ownerCollected = allCredits.filter(o => o.credit_type === 'owner_credit').reduce((s, o) => s + Math.min(Number(o.total || 0), Number(o.credit_paid_amount || 0)), 0);

    const q = (ownerCreditSearch || '').trim().toLowerCase();
    // Rider-wise Credit Summary (shows clearly WHICH rider gave how much credit)
    const riderCreditSummary = riders.map(r => {
      const rCreds = allCredits.filter(o => o.credit_type === 'rider_credit' && o.rider_id === r.id);
      const pending = rCreds.reduce((s, o) => s + getOrderCreditBalance(o), 0);
      const overdue = rCreds.filter(o => isCreditOverdue(o)).reduce((s, o) => s + getOrderCreditBalance(o), 0);
      return { rider: r, count: rCreds.length, pending, overdue };
    }).filter(x => x.count > 0);

    const list = allCredits.filter(o => {
      if (ownerCreditFilter === 'owner' && o.credit_type !== 'owner_credit') return false;
      if (ownerCreditFilter === 'rider' && o.credit_type !== 'rider_credit') return false;
      if (ownerCreditFilter === 'overdue' && !isCreditOverdue(o)) return false;
      if (ownerCreditFilter === 'settled' && !['paid', 'deducted_from_salary'].includes(o.credit_status)) return false;
      if (ownerCreditRiderFilter !== 'all' && o.rider_id !== ownerCreditRiderFilter) return false;
      if (q) {
        const riderObj = riders.find(r => r.id === o.rider_id);
        const dailyNo = getOrderDailyNumber(o, orders);
        const hay = `${dailyNo ? `#${dailyNo} ${dailyNo}` : ''} ${o.order_code} ${o.credit_party_name || ''} ${o.customer_name || ''} ${o.credit_party_phone || ''} ${o.customer_phone || ''} ${riderObj?.full_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const primaryMode = isPrimaryOwner();
    const activePartiesCount = creditParties.filter(p => p.is_active).length;

    const subViewBar = `
      <div class="rp-sec-bar" style="margin-bottom:14px;">
        <div class="rp-seg-switch">
          <button type="button" class="rp-seg-btn ${ownerCreditSubView === 'ledger' ? 'active' : ''}" onclick="ownerCreditSubView='ledger'; renderOwnerTabBody()">
            <i class="fa-solid fa-hand-holding-dollar"></i> Credit Ledger (${allCredits.length})
          </button>
          <button type="button" class="rp-seg-btn ${ownerCreditSubView === 'parties' ? 'active' : ''}" onclick="ownerCreditSubView='parties'; renderOwnerTabBody()">
            <i class="fa-solid fa-address-book"></i> Credit Parties (${activePartiesCount}/${creditParties.length})
          </button>
        </div>
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          ${!primaryMode ? `<span class="origin-tag" style="background:#fef3c7; color:#92400e; border-color:#fcd34d;"><i class="fa-solid fa-user-shield"></i> Co-Owner · Edits Logged to Owner</span>` : ''}
          <button type="button" class="btn btn-primary btn-sm" style="min-height:38px;" onclick="openCreditPartyModal()">
            <i class="fa-solid fa-user-plus"></i> Add Credit Party
          </button>
        </div>
      </div>
    `;

    if (ownerCreditSubView === 'parties') {
      const partyCards = creditParties.map(p => {
        const pNameLow = (p.full_name || '').trim().toLowerCase();
        const pPhoneDigits = String(p.phone || '').replace(/\D/g, '').slice(-10);
        const matchingOrders = allCredits.filter(o => {
          const oName = String(o.credit_party_name || o.customer_name || '').trim().toLowerCase();
          const oPhone = String(o.credit_party_phone || o.customer_phone || '').replace(/\D/g, '').slice(-10);
          return (pPhoneDigits && oPhone && oPhone === pPhoneDigits) || (pNameLow && oName === pNameLow);
        });
        const pendingBal = matchingOrders.reduce((s, o) => s + getOrderCreditBalance(o), 0);
        const overLimit = Number(p.credit_limit || 0) > 0 && pendingBal > Number(p.credit_limit);
        return `
          <div class="order-card" style="margin-bottom:10px; ${!p.is_active ? 'opacity:0.75;' : ''} ${overLimit ? 'border-color:var(--closed);' : ''}">
            <div class="order-head">
              <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
                <strong style="font-family:var(--font-display); font-size:0.98rem; color:var(--cream);">${escapeHtml(p.full_name)}</strong>
                <span class="verify-badge ${p.is_active ? 'ok' : 'pending'}">
                  <i class="fa-solid ${p.is_active ? 'fa-circle-check' : 'fa-pause'}"></i> ${p.is_active ? 'Available for Credit' : 'Credit Paused'}
                </span>
                ${overLimit ? `<span class="pay-verify-pill unpaid"><i class="fa-solid fa-triangle-exclamation"></i> Over Limit</span>` : ''}
              </div>
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <button type="button" class="btn btn-outline btn-sm" onclick="openCreditPartyModal('${p.id}')"><i class="fa-solid fa-pen"></i> Edit</button>
                <button type="button" class="btn btn-ghost btn-sm" onclick="ownerToggleCreditPartyActive('${p.id}', ${!p.is_active})">${p.is_active ? 'Pause' : 'Enable'}</button>
                <button type="button" class="btn btn-danger btn-sm" onclick="ownerDeleteCreditParty('${p.id}', '${escapeHtml(p.full_name)}')" aria-label="Delete party"><i class="fa-solid fa-trash"></i></button>
              </div>
            </div>
            <div class="meta-grid">
              <div>
                ${p.phone ? `<i class="fa-solid fa-phone" style="color:var(--crimson);"></i> <a href="tel:${escapeHtml(p.phone)}" style="color:var(--crimson); font-weight:600;">${escapeHtml(p.phone)}</a>` : '<span style="color:var(--text-muted);">No phone saved</span>'}
                ${p.address ? `<br/><i class="fa-solid fa-location-dot" style="color:var(--crimson);"></i> ${escapeHtml(p.address)}` : ''}
                ${p.note ? `<div style="font-size:0.75rem; color:var(--text-secondary); margin-top:3px;"><i class="fa-regular fa-note-sticky"></i> ${escapeHtml(p.note)}</div>` : ''}
              </div>
              <div style="text-align:right;">
                <div style="font-size:0.76rem; color:var(--text-muted);">
                  Limit: <strong>${Number(p.credit_limit || 0) > 0 ? formatRs(p.credit_limit) : 'No Limit'}</strong> · Orders: <strong>${matchingOrders.length}</strong>
                </div>
                <div style="font-size:0.96rem; font-weight:800; color:${pendingBal > 0 ? 'var(--closed)' : 'var(--open-text)'}; margin-top:2px;">
                  ${pendingBal > 0 ? `Pending Due: ${formatRs(pendingBal)}` : 'Clear (Rs. 0 Due)'}
                </div>
              </div>
            </div>
          </div>
        `;
      }).join('');

      body.innerHTML = `
        ${subViewBar}
        <div class="note-box" style="margin-bottom:12px; font-size:0.78rem;">
          <i class="fa-solid fa-address-book" style="color:var(--crimson);"></i>
          <strong>Approved Credit Parties:</strong> Add trusted customers or regular parties who are allowed to buy on credit.
          They appear as 1-tap quick picks in <strong>Owner Self Order</strong>, <strong>Convert to Credit</strong>, and <strong>Rider Self Order</strong>.
        </div>
        ${creditParties.length === 0
          ? `<div class="empty-state"><i class="fa-solid fa-address-book"></i>No credit parties added yet.${primaryMode ? ' Click <strong>Add Credit Party</strong> above to add people approved for credit.' : ''}</div>`
          : partyCards
        }
      `;
      return;
    }

    body.innerHTML = `
      ${subViewBar}
      <div class="kb-fin-grid">
        <div class="kb-fin-card amber">
          <span class="kb-fin-lbl">Owner Credit Pending</span>
          <strong class="kb-fin-val">${formatRs(ownerPending)}</strong>
          <small>Not added to Sales until paid</small>
        </div>
        <div class="kb-fin-card blue">
          <span class="kb-fin-lbl">Rider Credit Pending</span>
          <strong class="kb-fin-val">${formatRs(riderPending)}</strong>
          <small>Excluded from Sales &amp; Commission</small>
        </div>
        <div class="kb-fin-card red">
          <span class="kb-fin-lbl">Overdue Rider Credit</span>
          <strong class="kb-fin-val">${formatRs(overdueRiderTotal)}</strong>
          <small>Auto-deducted from Rider Salary</small>
        </div>
        <div class="kb-fin-card green">
          <span class="kb-fin-lbl">Owner Credit Collected</span>
          <strong class="kb-fin-val">${formatRs(ownerCollected)}</strong>
          <small>Counted in Realized Sales</small>
        </div>
      </div>

      ${primaryMode ? `
        <!-- Configurable Default Rider Credit Time Window (Primary Owner Only) -->
        <div class="order-card" style="margin-bottom:14px;">
          <div class="order-head" style="margin-bottom:8px;">
            <div>
              <strong style="font-size:0.9rem; color:var(--crimson);"><i class="fa-regular fa-clock"></i> Rider Credit Payment Deadline (Salary Deduction Rule)</strong>
              <div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">If a rider's credit order is unpaid past this period, the remaining amount is automatically deducted from that rider's salary.</div>
            </div>
            <span class="pay-verify-pill pending">${dueDays} days (${(dueDays / 30).toFixed(1).replace(/\.0$/, '')} mo)</span>
          </div>
          <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px;">
            ${[30, 60, 90, 120].map(d => `
              <button type="button" class="offer-quick-btn ${dueDays === d ? 'active' : ''}" onclick="ownerSaveRiderCreditDays(${d})">${d / 30} Month${d > 30 ? 's' : ''} (${d}d)</button>
            `).join('')}
            <div style="display:inline-flex; align-items:center; gap:6px; margin-left:auto;">
              <input type="number" id="customCreditDaysIn" class="form-input" style="width:90px; padding:6px 8px; font-size:0.8rem;" value="${dueDays}" min="1" max="730" />
              <button type="button" class="btn btn-primary btn-sm" onclick="ownerSaveRiderCreditDays(Number(document.getElementById('customCreditDaysIn').value))">Save Days</button>
            </div>
          </div>
        </div>
      ` : ''}

      ${riderCreditSummary.length > 0 ? `
        <div class="order-card" style="margin-bottom:14px;">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
            <strong style="font-size:0.86rem; color:var(--cream);"><i class="fa-solid fa-motorcycle" style="color:var(--crimson);"></i> Rider-Wise Credit Orders (Click a rider to filter)</strong>
            ${ownerCreditRiderFilter !== 'all' ? `<button type="button" class="btn btn-ghost btn-sm" onclick="ownerCreditRiderFilter='all'; renderOwnerTabBody()">Show All Riders</button>` : ''}
          </div>
          <div class="kb-rider-credit-strip">
            ${riderCreditSummary.map(item => `
              <button type="button" class="kb-rc-chip ${ownerCreditRiderFilter === item.rider.id ? 'active' : ''}" onclick="ownerCreditRiderFilter = ownerCreditRiderFilter === '${item.rider.id}' ? 'all' : '${item.rider.id}'; ownerCreditFilter='rider'; renderOwnerTabBody()">
                <div class="kb-rc-top">
                  <strong>${escapeHtml(item.rider.full_name)}</strong>
                  <span>${item.count} order${item.count > 1 ? 's' : ''}</span>
                </div>
                <div class="kb-rc-sub">
                  Pending: <strong style="color:${item.pending > 0 ? '#b45309' : 'var(--open-text)'};">${formatRs(item.pending)}</strong>
                  ${item.overdue > 0 ? ` · <span style="color:var(--closed); font-weight:700;">Overdue: ${formatRs(item.overdue)}</span>` : ''}
                </div>
              </button>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-bottom:12px;">
        <div class="chip-row" style="margin:0;">
          <button class="chip ${ownerCreditFilter === 'all' && ownerCreditRiderFilter === 'all' ? 'active' : ''}" onclick="ownerCreditFilter='all'; ownerCreditRiderFilter='all'; renderOwnerTabBody()">All (${allCredits.length})</button>
          <button class="chip ${ownerCreditFilter === 'owner' ? 'active' : ''}" onclick="ownerCreditFilter='owner'; ownerCreditRiderFilter='all'; renderOwnerTabBody()">Owner Credit</button>
          <button class="chip ${ownerCreditFilter === 'rider' ? 'active' : ''}" onclick="ownerCreditFilter='rider'; renderOwnerTabBody()">Rider Credit</button>
          <button class="chip ${ownerCreditFilter === 'overdue' ? 'active' : ''}" onclick="ownerCreditFilter='overdue'; renderOwnerTabBody()">Overdue</button>
          <button class="chip ${ownerCreditFilter === 'settled' ? 'active' : ''}" onclick="ownerCreditFilter='settled'; renderOwnerTabBody()">Settled</button>
        </div>
        <div class="self-search-wrap" style="min-width:220px; flex:1; max-width:300px;">
          <i class="fa-solid fa-magnifying-glass"></i>
          <input type="text" id="ownerCreditSearchInput" class="form-input" style="padding-top:7px; padding-bottom:7px; font-size:0.82rem;" placeholder="Search party, phone, rider..." value="${escapeHtml(ownerCreditSearch)}" oninput="onOwnerCreditSearchInput(this.value)" />
        </div>
      </div>

      ${list.length === 0
        ? `<div class="empty-state"><i class="fa-solid fa-hand-holding-dollar"></i>No credit records match this filter. Create a credit invoice in <strong>Self Order / Bill</strong> or click <strong>Credit</strong> on any unpaid order.</div>`
        : list.map(o => {
            const bal = getOrderCreditBalance(o);
            const paidAmt = Math.min(Number(o.total || 0), Number(o.credit_paid_amount || 0));
            const overdue = isCreditOverdue(o);
            const riderObj = riders.find(r => r.id === o.rider_id);
            const isRiderCred = o.credit_type === 'rider_credit';
            const ownerName = storeSettings.owner_display_name || currentUser?.user_metadata?.full_name || 'Owner';
            return `
              <div class="order-card" style="margin-bottom:10px; ${overdue ? 'border-color:var(--closed);' : ''}">
                <div class="order-head">
                  <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
                    ${renderDailyOrderBadge(o, orders)}
                    <strong style="color:var(--crimson);">${escapeHtml(o.order_code)}</strong>
                    <span class="pay-verify-pill ${isRiderCred ? 'unpaid' : 'pending'}">
                      <i class="fa-solid ${isRiderCred ? 'fa-motorcycle' : 'fa-crown'}"></i>
                      ${isRiderCred ? `Rider Credit` : 'Owner Credit (Udharo)'}
                    </span>
                    <span class="kb-given-by-pill">
                      <i class="fa-solid ${isRiderCred ? 'fa-id-badge' : 'fa-user-tie'}"></i>
                      Given by: <strong>${escapeHtml(isRiderCred ? (riderObj ? riderObj.full_name : 'Assigned Rider') : ownerName)}</strong>${isRiderCred && riderObj?.phone ? ` (${escapeHtml(riderObj.phone)})` : ''}
                    </span>
                    <span class="pay-verify-pill ${o.credit_status === 'paid' ? 'verified' : (overdue ? 'unpaid' : 'pending')}">
                      ${escapeHtml(formatCreditDueCountdown(o))}
                    </span>
                  </div>
                  <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                    ${bal > 0 ? `
                      <button type="button" class="btn-confirm-paid" onclick="ownerQuickMarkCreditDone('${o.id}')" title="Mark full credit paid &amp; completed">
                        <i class="fa-solid fa-circle-check"></i> Mark Paid (Done)
                      </button>
                      <button type="button" class="btn btn-outline btn-sm" onclick="openRecordCreditPayModal('${o.id}')">
                        <i class="fa-solid fa-money-bill-trend-up"></i> Partial Pay
                      </button>
                      <button type="button" class="btn btn-outline btn-sm" onclick="openEditCreditModal('${o.id}')" title="Edit party name, amount, paid status, due date or note">
                        <i class="fa-solid fa-pen"></i> Edit
                      </button>
                      ${paidAmt > 0 ? `
                        <button type="button" class="btn btn-danger btn-sm" onclick="ownerUndoCreditSettlement('${o.id}')" title="Cancel recorded payment and restore full credit due">
                          <i class="fa-solid fa-rotate-left"></i> Cancel Paid
                        </button>
                      ` : ''}
                      <button type="button" class="btn btn-ghost btn-sm" onclick="openEditCreditDueModal('${o.id}')">
                        <i class="fa-regular fa-calendar"></i> Due
                      </button>
                    ` : `
                      <span class="status-pill status-delivered"><i class="fa-solid fa-circle-check"></i> ${o.credit_status === 'deducted_from_salary' ? 'Deducted' : 'Done &amp; Paid'}</span>
                      ${o.credit_status !== 'deducted_from_salary' ? `
                        <button type="button" class="btn btn-outline btn-sm" onclick="openEditCreditModal('${o.id}')" title="Edit credit record">
                          <i class="fa-solid fa-pen"></i> Edit
                        </button>
                        <button type="button" class="btn btn-outline btn-sm" onclick="ownerUndoCreditSettlement('${o.id}')" title="Cancel settlement if marked paid by mistake">
                          <i class="fa-solid fa-rotate-left"></i> Cancel Settled
                        </button>
                      ` : ''}
                    `}
                  </div>
                </div>
                <div class="meta-grid">
                  <div>
                    <strong>Party:</strong> ${escapeHtml(o.credit_party_name || o.customer_name)} ·
                    <a href="tel:${escapeHtml(o.credit_party_phone || o.customer_phone)}" style="color:var(--crimson);">${escapeHtml(o.credit_party_phone || o.customer_phone)}</a><br/>
                    <span style="font-size:0.75rem; color:var(--text-muted);">
                      Order Date: ${formatShortDate(o.created_at)} · Due: <strong>${o.credit_due_at ? formatShortDate(o.credit_due_at) : 'Not set'}</strong>
                    </span>
                    ${o.credit_note ? `<div style="font-size:0.75rem; color:var(--text-secondary); margin-top:3px;"><i class="fa-regular fa-note-sticky"></i> ${escapeHtml(o.credit_note)}</div>` : ''}
                  </div>
                  <div style="text-align:right;">
                    <div style="font-size:0.78rem; color:var(--text-muted);">Total: <strong>${formatRs(o.total)}</strong> · Paid: <strong style="color:var(--open-text);">${formatRs(paidAmt)}</strong></div>
                    <div style="font-size:0.96rem; font-weight:800; color:${bal > 0 ? 'var(--closed)' : 'var(--open-text)'}; margin-top:2px;">
                      ${bal > 0 ? `Remaining: ${formatRs(bal)}` : (o.credit_status === 'deducted_from_salary' ? 'Deducted from Rider Salary' : 'Fully Paid')}
                    </div>
                  </div>
                </div>
              </div>
            `;
          }).join('')
      }
    `;
  }

  // 3C. EXPENSES & OTHER INCOME (Full Control for Owner & Authorized Co-Owner; Audited)
  else if (ownerTab === 'finance') {
    const expTotal = businessTransactions.filter(t => t.tx_type === 'expense').reduce((s, t) => s + Number(t.amount || 0), 0);
    const incTotal = businessTransactions.filter(t => t.tx_type === 'other_income').reduce((s, t) => s + Number(t.amount || 0), 0);
    const list = businessTransactions.filter(t => ownerFinanceFilter === 'all' ? true : t.tx_type === ownerFinanceFilter);
    const todayStr = new Date().toISOString().slice(0, 10);

    body.innerHTML = `
      <div class="ow-split-panel">
        <div class="order-card ow-sticky-panel" style="margin:0;">
          <h3 style="font-size:0.95rem; color:var(--crimson); margin-bottom:10px;"><i class="fa-solid fa-plus-circle"></i> Record Expense / Other Income</h3>
          <form onsubmit="ownerAddBusinessTx(event)" class="form-grid">
            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Type</label>
                <select id="txTypeIn" class="form-select">
                  <option value="expense">Expense (Money Out)</option>
                  <option value="other_income">Other Income (Money In)</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">Category</label>
                <select id="txCatIn" class="form-select">
                  <option value="Kitchen Supplies">Kitchen Supplies</option>
                  <option value="Gas & Fuel">Gas &amp; Fuel</option>
                  <option value="Packaging">Packaging</option>
                  <option value="Rent & Utilities">Rent &amp; Utilities</option>
                  <option value="Staff & Misc">Staff &amp; Misc</option>
                  <option value="Other Income">Other Income</option>
                </select>
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Title / Description <span class="req">*</span></label>
              <input type="text" id="txTitleIn" class="form-input" placeholder="e.g. LPG Gas Cylinder, Vegetables, Petrol" required />
            </div>
            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Amount (Rs.) <span class="req">*</span></label>
                <input type="number" id="txAmtIn" class="form-input" min="1" placeholder="500" required />
              </div>
              <div class="form-group">
                <label class="form-label">Payment Mode</label>
                <select id="txPayIn" class="form-select">
                  <option value="Cash">Cash</option>
                  <option value="eSewa">eSewa</option>
                  <option value="Khalti">Khalti</option>
                  <option value="Bank / Fonepay">Bank / Fonepay</option>
                </select>
              </div>
            </div>
            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Date</label>
                <input type="date" id="txDateIn" class="form-input" value="${todayStr}" required />
              </div>
              <div class="form-group">
                <label class="form-label">Party / Note</label>
                <input type="text" id="txNoteIn" class="form-input" placeholder="Optional note" />
              </div>
            </div>
            <button type="submit" class="btn btn-primary btn-block"><i class="fa-solid fa-check"></i> Save Entry</button>
          </form>
        </div>

        <div>
          <div class="kb-fin-grid" style="grid-template-columns:repeat(2,1fr); margin-bottom:12px;">
            <div class="kb-fin-card red"><span class="kb-fin-lbl">Total Expenses</span><strong class="kb-fin-val">${formatRs(expTotal)}</strong></div>
            <div class="kb-fin-card green"><span class="kb-fin-lbl">Other Income</span><strong class="kb-fin-val">${formatRs(incTotal)}</strong></div>
          </div>
          <div class="chip-row" style="margin-bottom:10px;">
            <button class="chip ${ownerFinanceFilter === 'all' ? 'active' : ''}" onclick="ownerFinanceFilter='all'; renderOwnerTabBody()">All (${businessTransactions.length})</button>
            <button class="chip ${ownerFinanceFilter === 'expense' ? 'active' : ''}" onclick="ownerFinanceFilter='expense'; renderOwnerTabBody()">Expenses</button>
            <button class="chip ${ownerFinanceFilter === 'other_income' ? 'active' : ''}" onclick="ownerFinanceFilter='other_income'; renderOwnerTabBody()">Other Income</button>
          </div>
          ${list.length === 0
            ? `<div class="empty-state"><i class="fa-solid fa-wallet"></i>No expense or income entries yet.</div>`
            : list.map(t => `
                <div class="order-card" style="margin-bottom:8px; padding:11px 13px;">
                  <div class="order-head" style="margin-bottom:4px;">
                    <div>
                      <strong>${escapeHtml(t.title)}</strong>
                      <span class="origin-tag" style="margin-left:6px;">${escapeHtml(t.category)}</span>
                      <div style="font-size:0.74rem; color:var(--text-muted); margin-top:2px;">${escapeHtml(t.tx_date)} · ${escapeHtml(t.payment_mode)}${t.note ? ` · ${escapeHtml(t.note)}` : ''}</div>
                    </div>
                    <div style="display:flex; align-items:center; gap:8px;">
                      <strong style="color:${t.tx_type === 'expense' ? 'var(--closed)' : 'var(--open-text)'};">${t.tx_type === 'expense' ? '-' : '+'}${formatRs(t.amount)}</strong>
                      <button type="button" class="btn btn-ghost btn-sm" style="padding:4px 7px; color:var(--closed);" onclick="ownerDeleteBusinessTx('${t.id}')" title="Delete"><i class="fa-solid fa-trash"></i></button>
                    </div>
                  </div>
                </div>
              `).join('')
          }
        </div>
      </div>
    `;
  }

  // 3E. SECURITY ACTIVITY AUDIT LOG (Primary Owner Only — Full Visibility into All Owner & Co-Owner Actions)
  else if (ownerTab === 'audit') {
    if (!isPrimaryOwner()) {
      body.innerHTML = `<div class="empty-state"><i class="fa-solid fa-shield-halved"></i>Only the Primary Owner can view the Security Activity Log.</div>`;
      return;
    }
    const qAudit = (ownerAuditSearch || '').trim().toLowerCase();
    const coActions = ownerAuditLogs.filter(l => l.actor_role === 'co_owner').length;
    const orderActions = ownerAuditLogs.filter(l => ['accepted', 'declined', 'paid'].includes(l.verb) || String(l.action_type || '').startsWith('order_')).length;
    const changeDelActions = ownerAuditLogs.filter(l => ['added', 'changed', 'deleted'].includes(l.verb)).length;

    const filteredLogs = ownerAuditLogs.filter(l => {
      if (ownerAuditFilter === 'co_owner' && l.actor_role !== 'co_owner') return false;
      if (ownerAuditFilter === 'added' && l.verb !== 'added') return false;
      if (ownerAuditFilter === 'changed' && l.verb !== 'changed') return false;
      if (ownerAuditFilter === 'deleted' && l.verb !== 'deleted') return false;
      if (ownerAuditFilter === 'orders' && !(['accepted', 'declined', 'paid'].includes(l.verb) || String(l.action_type || '').startsWith('order_'))) return false;
      if (qAudit) {
        const hay = `${l.actor_name} ${l.actor_email} ${l.verb} ${l.target_label} ${l.details}`.toLowerCase();
        if (!hay.includes(qAudit)) return false;
      }
      return true;
    });

    const verbMeta = {
      added: { cls: 'verified', icon: 'fa-plus', label: 'ADDED' },
      changed: { cls: 'pending', icon: 'fa-pen', label: 'CHANGED' },
      deleted: { cls: 'unpaid', icon: 'fa-trash', label: 'DELETED' },
      accepted: { cls: 'verified', icon: 'fa-check', label: 'ACCEPTED' },
      declined: { cls: 'unpaid', icon: 'fa-ban', label: 'DECLINED' },
      paid: { cls: 'verified', icon: 'fa-money-bill-wave', label: 'PAID' }
    };

    body.innerHTML = `
      <div class="kb-fin-grid">
        <div class="kb-fin-card"><span class="kb-fin-lbl">Total Logged Events</span><strong class="kb-fin-val">${ownerAuditLogs.length}</strong><small>Immutable security trail</small></div>
        <div class="kb-fin-card amber"><span class="kb-fin-lbl">Co-Owner Actions</span><strong class="kb-fin-val">${coActions}</strong><small>Monitored staff activity</small></div>
        <div class="kb-fin-card green"><span class="kb-fin-lbl">Orders &amp; Collections</span><strong class="kb-fin-val">${orderActions}</strong><small>Accept, decline, deliver, paid</small></div>
        <div class="kb-fin-card blue"><span class="kb-fin-lbl">Adds / Edits / Deletes</span><strong class="kb-fin-val">${changeDelActions}</strong><small>Tracked across POS</small></div>
      </div>

      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-bottom:12px;">
        <div class="chip-row" style="margin:0;">
          <button class="chip ${ownerAuditFilter === 'all' ? 'active' : ''}" onclick="ownerAuditFilter='all'; renderOwnerTabBody()">All (${ownerAuditLogs.length})</button>
          <button class="chip ${ownerAuditFilter === 'co_owner' ? 'active' : ''}" onclick="ownerAuditFilter='co_owner'; renderOwnerTabBody()">Co-Owner Only (${coActions})</button>
          <button class="chip ${ownerAuditFilter === 'orders' ? 'active' : ''}" onclick="ownerAuditFilter='orders'; renderOwnerTabBody()">Orders &amp; Paid</button>
          <button class="chip ${ownerAuditFilter === 'added' ? 'active' : ''}" onclick="ownerAuditFilter='added'; renderOwnerTabBody()">Added</button>
          <button class="chip ${ownerAuditFilter === 'changed' ? 'active' : ''}" onclick="ownerAuditFilter='changed'; renderOwnerTabBody()">Changed</button>
          <button class="chip ${ownerAuditFilter === 'deleted' ? 'active' : ''}" onclick="ownerAuditFilter='deleted'; renderOwnerTabBody()">Deleted</button>
        </div>
        <div style="display:flex; gap:8px; align-items:center; flex:1; max-width:340px;">
          <div class="self-search-wrap" style="flex:1;">
            <i class="fa-solid fa-magnifying-glass"></i>
            <input type="text" id="ownerAuditSearchInput" class="form-input" style="padding-top:7px; padding-bottom:7px; font-size:0.82rem;" placeholder="Search person, order, action..." value="${escapeHtml(ownerAuditSearch)}" oninput="onOwnerAuditSearchInput(this.value)" />
          </div>
          <button type="button" class="btn btn-outline btn-sm" onclick="refreshOwnerAuditLogsOnly().then(() => renderOwnerTabBody())"><i class="fa-solid fa-rotate"></i></button>
        </div>
      </div>

      ${filteredLogs.length === 0
        ? `<div class="empty-state"><i class="fa-solid fa-shield-halved"></i>No activity logged for this filter yet. Every order accept/decline, payment, edit, add, or delete appears here automatically.</div>`
        : filteredLogs.map(l => {
            const vm = verbMeta[l.verb] || { cls: 'pending', icon: 'fa-circle-info', label: String(l.verb || 'EVENT').toUpperCase() };
            const isCo = l.actor_role === 'co_owner';
            return `
              <div class="order-card" style="margin-bottom:8px; padding:12px 14px; ${isCo ? 'border-left:4px solid #d97706;' : 'border-left:4px solid var(--crimson);'}">
                <div class="order-head" style="margin-bottom:4px;">
                  <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
                    <span class="pay-verify-pill ${vm.cls}"><i class="fa-solid ${vm.icon}"></i> ${vm.label}</span>
                    <strong style="font-size:0.88rem; color:var(--cream);">${escapeHtml(l.target_label || l.action_type)}</strong>
                    <span class="origin-tag" style="${isCo ? 'background:#fef3c7; color:#92400e; border-color:#fcd34d;' : ''}">
                      <i class="fa-solid ${isCo ? 'fa-user-shield' : 'fa-crown'}"></i>
                      ${isCo ? 'Co-Owner' : 'Primary Owner'}: ${escapeHtml(l.actor_name || 'Owner')} (${escapeHtml(l.actor_email || '')})
                    </span>
                  </div>
                  <span style="font-size:0.74rem; color:var(--text-muted); white-space:nowrap;">${formatOrderTime(l.created_at)}</span>
                </div>
                ${l.details ? `<div style="font-size:0.8rem; color:var(--text-secondary);">${escapeHtml(l.details)}</div>` : ''}
              </div>
            `;
          }).join('')
      }
    `;
  }

  // 3D. OWNER PROFILE & STORE SETTINGS (Primary Owner ONLY)
  else if (ownerTab === 'profile') {
    const primaryMode = isPrimaryOwner();
    if (!primaryMode) {
      body.innerHTML = `<div class="empty-state"><i class="fa-solid fa-lock"></i>Owner Settings are restricted to the Primary Owner.</div>`;
      return;
    }
    const ownerName = storeSettings.owner_display_name || currentUser?.user_metadata?.full_name || 'Owner';
    const dueDays = Math.max(1, Number(storeSettings.rider_credit_due_days ?? 90));
    const sched = getStoreScheduleLabels(storeSettings);
    const contact = getStoreContactConfig(storeSettings);
    body.innerHTML = `
      ${!primaryMode ? `
        <div class="note-box" style="margin-bottom:14px; border-left-color:#d97706;">
          <i class="fa-solid fa-user-shield" style="color:#d97706;"></i>
          <strong>Authorized Co-Owner Account:</strong> You can view orders, edit sales, accept/decline/deliver orders, print KOT &amp; Bills, place Self Orders, and <strong>make / edit paid &amp; credit entries</strong>.
          You <strong>cannot see Vendors</strong>, delete records, or change store settings/salaries — and every edit or action you make is visible in the Primary Owner's Activity Log.
        </div>
      ` : ''}
      <div class="form-grid two-col" style="align-items:start;">
        <div class="order-card" style="margin:0;">
          <h3 style="font-size:0.96rem; color:var(--crimson); margin-bottom:10px;"><i class="fa-solid fa-store"></i> Store Profile, Auto Hours &amp; Contact Settings</h3>
          <form onsubmit="ownerSaveBusinessProfile(event)" class="form-grid">
            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Owner Name <span class="req">*</span></label>
                <input type="text" id="profOwnerName" class="form-input" value="${escapeHtml(ownerName)}" ${primaryMode ? 'required' : 'disabled'} />
              </div>
              <div class="form-group">
                <label class="form-label">Signed-In Email</label>
                <input type="email" class="form-input" value="${escapeHtml(currentUser?.email || '')}" disabled />
              </div>
            </div>

            <div class="ow-settings-subbox">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
                <strong style="font-size:0.84rem; color:var(--cream);"><i class="fa-regular fa-clock" style="color:var(--crimson);"></i> Auto Open / Close Schedule (Nepal Time)</strong>
                <span id="profSchedulePreview" class="pay-verify-pill verified">${escapeHtml(sched.rangeFull)}</span>
              </div>
              <div class="form-grid two-col">
                <div class="form-group">
                  <label class="form-label">Auto Open Time</label>
                  <input type="time" id="profAutoOpen" class="form-input" value="${escapeHtml(sched.openTime)}" ${primaryMode ? 'oninput="updateStoreSchedulePreview()" required' : 'disabled'} />
                </div>
                <div class="form-group">
                  <label class="form-label">Auto Close Time</label>
                  <input type="time" id="profAutoClose" class="form-input" value="${escapeHtml(sched.closeTime)}" ${primaryMode ? 'oninput="updateStoreSchedulePreview()" required' : 'disabled'} />
                </div>
              </div>
              ${primaryMode ? `
                <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;">
                  <button type="button" class="offer-quick-btn" onclick="applyStoreSchedulePreset('21:00','04:00')">9 PM – 4 AM</button>
                  <button type="button" class="offer-quick-btn" onclick="applyStoreSchedulePreset('18:00','02:00')">6 PM – 2 AM</button>
                  <button type="button" class="offer-quick-btn" onclick="applyStoreSchedulePreset('10:00','22:00')">10 AM – 10 PM</button>
                  <button type="button" class="offer-quick-btn" onclick="applyStoreSchedulePreset('00:00','00:00')">24 Hours</button>
                </div>
              ` : ''}
            </div>

            <div class="ow-settings-subbox">
              <strong style="font-size:0.84rem; color:var(--cream); display:block; margin-bottom:8px;"><i class="fa-brands fa-whatsapp" style="color:#16a34a;"></i> WhatsApp &amp; Contact Numbers (Live on Website &amp; Bills)</strong>
              <div class="form-group">
                <label class="form-label">WhatsApp Number</label>
                <input type="tel" id="profWhatsappNo" class="form-input" value="${escapeHtml(contact.whatsappNumber)}" placeholder="e.g. 9804364438" ${primaryMode ? '' : 'disabled'} />
              </div>
              <div class="form-grid two-col" style="margin-top:8px;">
                <div class="form-group">
                  <label class="form-label">Primary Contact Number</label>
                  <input type="tel" id="profBizPhone" class="form-input" value="${escapeHtml(contact.primaryPhone)}" placeholder="98XXXXXXXX" ${primaryMode ? '' : 'disabled'} />
                </div>
                <div class="form-group">
                  <label class="form-label">Primary Contact Type / Label</label>
                  <input type="text" id="profPrimaryLabel" class="form-input" value="${escapeHtml(contact.primaryLabel)}" placeholder="e.g. Kitchen Desk" ${primaryMode ? '' : 'disabled'} />
                </div>
              </div>
              <div class="form-grid two-col" style="margin-top:8px;">
                <div class="form-group">
                  <label class="form-label">Secondary Contact Number</label>
                  <input type="tel" id="profSecondaryPhone" class="form-input" value="${escapeHtml(contact.secondaryPhone)}" placeholder="Optional second number" ${primaryMode ? '' : 'disabled'} />
                </div>
                <div class="form-group">
                  <label class="form-label">Secondary Contact Type / Label</label>
                  <input type="text" id="profSecondaryLabel" class="form-input" value="${escapeHtml(contact.secondaryLabel)}" placeholder="e.g. Delivery Support" ${primaryMode ? '' : 'disabled'} />
                </div>
              </div>
            </div>

            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Business Address</label>
                <input type="text" id="profBizAddr" class="form-input" value="${escapeHtml(contact.address)}" ${primaryMode ? '' : 'disabled'} />
              </div>
              <div class="form-group">
                <label class="form-label">Rider Credit Due Period (Days)</label>
                <input type="number" id="profCreditDays" class="form-input" value="${dueDays}" min="1" max="730" ${primaryMode ? 'required' : 'disabled'} />
              </div>
            </div>
            ${primaryMode ? `<button type="submit" id="profSaveBtn" class="btn btn-primary btn-block"><i class="fa-solid fa-check"></i> Save Store Profile, Hours &amp; Contacts</button>` : ''}
          </form>
        </div>

        <div class="order-card" style="margin:0;">
          <h3 style="font-size:0.96rem; color:var(--crimson); margin-bottom:10px;"><i class="fa-solid fa-shield-halved"></i> Active Store &amp; Security Rules</h3>
          <div class="kb-mini-stats" style="grid-template-columns:1fr;">
            <div class="kb-mini-stat"><span>Your Access Level</span><strong>${primaryMode ? 'Primary Owner (Full Control)' : 'Authorized Co-Owner (Orders & Credits)'}</strong></div>
            <div class="kb-mini-stat"><span>Auto Schedule (NPT)</span><strong>${escapeHtml(sched.rangeFull)}</strong></div>
            <div class="kb-mini-stat"><span>WhatsApp Support</span><strong>${escapeHtml(contact.whatsappNumber)}</strong></div>
            <div class="kb-mini-stat"><span>Contact Numbers</span><strong>${escapeHtml(contact.telLine)}</strong></div>
            <div class="kb-mini-stat"><span>Default Rider Credit Limit</span><strong>${dueDays} Days (${(dueDays / 30).toFixed(1).replace(/\.0$/, '')} Months)</strong></div>
            <div class="kb-mini-stat"><span>Vendor Visibility</span><strong>Primary Owner Only (Hidden from Co-Owners)</strong></div>
          </div>
          <div style="margin-top:14px; display:flex; gap:8px; flex-wrap:wrap;">
            ${primaryMode ? `<button type="button" class="btn btn-primary btn-sm" onclick="setOwnerTab('audit')"><i class="fa-solid fa-shield-halved"></i> View Security Activity Log</button>` : ''}
            <button type="button" class="btn btn-outline btn-sm" onclick="openForgotPasswordModal('${escapeHtml(currentUser?.email || '')}')"><i class="fa-solid fa-key"></i> Reset Password</button>
            <button type="button" class="btn btn-danger btn-sm" onclick="logoutOwner()"><i class="fa-solid fa-right-from-bracket"></i> Sign Out</button>
          </div>
        </div>
      </div>

      ${primaryMode ? `
      <!-- MULTI-OWNER / CO-OWNER ACCESS MANAGEMENT (Primary Owner Only) -->
      <div class="order-card" style="margin-top:14px;">
        <div class="order-head" style="margin-bottom:8px;">
          <div>
            <h3 style="font-size:0.96rem; color:var(--crimson);"><i class="fa-solid fa-user-shield"></i> Authorized Co-Owner Accounts (Monitored)</h3>
            <p class="panel-sub">Authorized Co-Owners can manage orders, make/edit paid &amp; credit entries, and edit sales — but <strong>cannot see Vendors</strong>, delete records, or edit settings/salaries. Every edit or action appears in your Activity Log.</p>
          </div>
          <span class="origin-tag">${coOwnersList.length || 1} Authorized</span>
        </div>

        <div class="form-grid two-col" style="align-items:start;">
          <form onsubmit="ownerAddCoOwnerSubmit(event)" class="form-grid">
            <div class="form-group">
              <label class="form-label">Person Name <span class="req">*</span></label>
              <input type="text" id="coOwnerNameIn" class="form-input" placeholder="e.g. Manager / Cashier Name" required />
            </div>
            <div class="form-group">
              <label class="form-label">Gmail / Email <span class="req">*</span></label>
              <input type="email" id="coOwnerEmailIn" class="form-input" placeholder="person@gmail.com" required />
            </div>
            <div class="form-group">
              <label class="form-label">Login Password <span style="font-size:0.72rem; color:var(--text-muted);">(Required for new Gmail; optional to keep existing password)</span></label>
              <div class="pw-input-wrap">
                <input type="password" id="coOwnerPassIn" class="form-input" placeholder="Min 6 characters" minlength="6" />
                <button type="button" class="pw-eye-btn" onmousedown="event.preventDefault()" onclick="kpTogglePasswordVisibility('coOwnerPassIn', this)" title="Show password" aria-label="Show password" aria-pressed="false">${KP_EYE_SHOW_SVG}</button>
              </div>
            </div>
            <button type="submit" id="coOwnerAddBtn" class="btn btn-primary btn-block">
              <i class="fa-solid fa-user-plus"></i> Grant Co-Owner Access
            </button>
          </form>

          <div>
            <div style="font-size:0.78rem; font-weight:700; color:var(--text-secondary); margin-bottom:8px;">Authorized Accounts</div>
            ${!coOwnersLoaded
              ? `<div class="note-box" style="font-size:0.78rem;"><i class="fa-solid fa-spinner fa-spin"></i> Loading authorized owners...</div>`
              : coOwnersList.length === 0
                ? `<div class="note-box" style="font-size:0.78rem;">Signed in as <strong>${escapeHtml(currentUser?.email || '')}</strong>.</div>`
                : coOwnersList.map(ow => {
                    const isSelf = ow.id === currentUser?.id;
                    const isPrim = ow.owner_level === 'primary';
                    return `
                      <div class="payout-history-row" style="padding:10px 12px; border:1px solid var(--border); border-radius:11px; margin-bottom:8px; background:var(--bg);">
                        <div style="min-width:0;">
                          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                            <strong style="font-size:0.86rem;">${escapeHtml(ow.full_name || 'Owner')}</strong>
                            ${isPrim
                              ? `<span class="verify-badge ok" style="font-size:0.66rem;"><i class="fa-solid fa-crown"></i> Primary Owner</span>`
                              : `<span class="pay-verify-pill pending" style="font-size:0.66rem; padding:2px 7px;">Co-Owner (Limited)</span>`
                            }
                            ${isSelf ? `<span class="origin-tag" style="font-size:0.66rem;">You</span>` : ''}
                          </div>
                          <div style="font-size:0.76rem; color:var(--text-muted); margin-top:2px;">${escapeHtml(ow.email || '')}</div>
                        </div>
                        ${!isSelf && !isPrim
                          ? `<button type="button" class="btn btn-danger btn-sm" onclick="ownerRemoveCoOwner('${ow.id}', '${escapeHtml(ow.email || '')}')"><i class="fa-solid fa-user-minus"></i> Remove</button>`
                          : ''
                        }
                      </div>
                    `;
                  }).join('')
            }
          </div>
        </div>
      </div>
      ` : ''}
    `;
  }

  // 3. STAFF & PAYROLL (Primary Owner ONLY — Hidden from Authorized Co-Owners)
  else if (ownerTab === 'riders') {
    const primaryMode = isPrimaryOwner();
    if (!primaryMode) {
      body.innerHTML = `<div class="empty-state"><i class="fa-solid fa-lock"></i>Staff &amp; Payroll is restricted to the Primary Owner.</div>`;
      return;
    }
    const activeStaff = staffMembers.filter(s => s.is_active !== false);
    const cooksCount = activeStaff.filter(s => String(s.role || '').toLowerCase() === 'cook').length;
    const staffRidersCount = activeStaff.filter(s => String(s.role || '').toLowerCase() === 'rider').length;
    const monthPrefix = new Date().toISOString().slice(0, 7);
    const monthStaffPaidTotal = staffPayments
      .filter(p => String(p.paid_date || (p.created_at || '').slice(0, 10)).startsWith(monthPrefix))
      .reduce((s, p) => s + Number(p.amount || 0), 0);

    const subBarHtml = `
      <div class="rp-sec-bar" style="margin-bottom:14px;">
        <div class="rp-seg-switch">
          <button type="button" class="rp-seg-btn ${ownerStaffSubTab === 'team' ? 'active' : ''}" onclick="ownerStaffSubTab='team'; renderOwnerTabBody()">
            <i class="fa-solid fa-users"></i> Staff (Cooks, Riders &amp; Team) (${staffMembers.length})
          </button>
          <button type="button" class="rp-seg-btn ${ownerStaffSubTab === 'riders' ? 'active' : ''}" onclick="ownerStaffSubTab='riders'; renderOwnerTabBody()">
            <i class="fa-solid fa-motorcycle"></i> Delivery Riders App (${riders.length})
          </button>
        </div>
        ${primaryMode && ownerStaffSubTab === 'team' ? `
          <button type="button" class="btn btn-primary btn-sm" style="min-height:38px;" onclick="openStaffMemberModal()">
            <i class="fa-solid fa-user-plus"></i> Add Staff
          </button>
        ` : ''}
      </div>
    `;

    if (ownerStaffSubTab === 'team') {
      const qs = (ownerStaffSearch || '').trim().toLowerCase();
      const filteredStaff = staffMembers.filter(st => {
        const rLow = String(st.role || 'cook').toLowerCase();
        if (ownerStaffRoleFilter === 'cook' && rLow !== 'cook') return false;
        if (ownerStaffRoleFilter === 'rider' && rLow !== 'rider') return false;
        if (ownerStaffRoleFilter === 'other' && (rLow === 'cook' || rLow === 'rider')) return false;
        if (ownerStaffRoleFilter === 'inactive' && st.is_active !== false) return false;
        if (ownerStaffRoleFilter !== 'inactive' && st.is_active === false && ownerStaffRoleFilter !== 'all') return false;
        if (qs) {
          const hay = `${st.full_name} ${st.role} ${st.phone || ''} ${st.note || ''}`.toLowerCase();
          if (!hay.includes(qs)) return false;
        }
        return true;
      });

      const payTypeLabels = { monthly: 'Monthly Salary', daily: 'Daily Wage', weekly: 'Weekly Wage', custom: 'Custom / Shift' };
      const payKindLabels = { salary: 'Salary', advance: 'Advance', bonus: 'Bonus', wage: 'Wage', other: 'Allowance' };

      body.innerHTML = `
        ${!primaryMode ? `<div class="note-box" style="margin-bottom:12px; font-size:0.8rem;"><i class="fa-solid fa-lock" style="color:var(--crimson);"></i> <strong>Co-Owner View Only:</strong> You can view staff roster &amp; payout records, but only the Primary Owner can add/edit/delete staff or give salary/money.</div>` : ''}
        ${subBarHtml}

        <div class="kb-fin-grid" style="margin-bottom:14px;">
          <div class="kb-fin-card">
            <span class="kb-fin-lbl"><i class="fa-solid fa-users"></i> Active Staff</span>
            <strong class="kb-fin-val">${activeStaff.length}</strong>
            <small>${staffMembers.length} total in roster</small>
          </div>
          <div class="kb-fin-card amber">
            <span class="kb-fin-lbl"><i class="fa-solid fa-kitchen-set"></i> Cooks</span>
            <strong class="kb-fin-val">${cooksCount}</strong>
            <small>Kitchen team</small>
          </div>
          <div class="kb-fin-card blue">
            <span class="kb-fin-lbl"><i class="fa-solid fa-motorcycle"></i> Riders</span>
            <strong class="kb-fin-val">${staffRidersCount} <small style="font-weight:600; font-size:0.74rem; color:var(--text-muted);">+ ${riders.length} app</small></strong>
            <small>Delivery fleet</small>
          </div>
          <div class="kb-fin-card green">
            <span class="kb-fin-lbl"><i class="fa-solid fa-money-bill-wave"></i> Paid This Month</span>
            <strong class="kb-fin-val">${formatRs(monthStaffPaidTotal)}</strong>
            <small>Salaries, advances &amp; bonuses</small>
          </div>
        </div>

        <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-bottom:12px;">
          <div class="chip-row" style="margin:0;">
            <button class="chip ${ownerStaffRoleFilter === 'all' ? 'active' : ''}" onclick="ownerStaffRoleFilter='all'; renderOwnerTabBody()">All (${staffMembers.length})</button>
            <button class="chip ${ownerStaffRoleFilter === 'cook' ? 'active' : ''}" onclick="ownerStaffRoleFilter='cook'; renderOwnerTabBody()"><i class="fa-solid fa-kitchen-set"></i> Cooks (${cooksCount})</button>
            <button class="chip ${ownerStaffRoleFilter === 'rider' ? 'active' : ''}" onclick="ownerStaffRoleFilter='rider'; renderOwnerTabBody()"><i class="fa-solid fa-motorcycle"></i> Riders (${staffRidersCount})</button>
            <button class="chip ${ownerStaffRoleFilter === 'other' ? 'active' : ''}" onclick="ownerStaffRoleFilter='other'; renderOwnerTabBody()">Helpers &amp; Others</button>
            <button class="chip ${ownerStaffRoleFilter === 'inactive' ? 'active' : ''}" onclick="ownerStaffRoleFilter='inactive'; renderOwnerTabBody()">Inactive</button>
          </div>
          <div class="self-search-wrap" style="min-width:210px; flex:1; max-width:300px;">
            <i class="fa-solid fa-magnifying-glass"></i>
            <input type="text" id="ownerStaffSearchInput" class="form-input" style="padding-top:7px; padding-bottom:7px; font-size:0.82rem;" placeholder="Search staff name, role, phone..." value="${escapeHtml(ownerStaffSearch)}" oninput="onOwnerStaffSearchInput(this.value)" />
            ${ownerStaffSearch ? `<button type="button" class="v2-search-clear" onclick="ownerStaffSearch=''; renderOwnerTabBody()" aria-label="Clear search"><i class="fa-solid fa-xmark"></i></button>` : ''}
          </div>
        </div>

        <div class="ow-list-scroll">
          ${filteredStaff.length === 0
            ? `<div class="rx-empty-table">
                 <i class="fa-solid fa-users"></i>
                 <strong>No staff found</strong>
                 <span>Add cooks, riders, or helpers to track salaries and payouts.</span>
                 ${primaryMode ? `<button type="button" class="btn btn-primary btn-sm" style="margin-top:8px;" onclick="openStaffMemberModal()"><i class="fa-solid fa-user-plus"></i> Add Staff</button>` : ''}
               </div>`
            : `<div class="rx-table-scroll">
                <table class="rx-table">
                  <thead>
                    <tr>
                      <th style="width:44px;">SN</th>
                      <th>Staff Member</th>
                      <th>Role</th>
                      <th>Pay Rate</th>
                      <th>This Month</th>
                      <th>Total Given</th>
                      <th style="text-align:right;">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${filteredStaff.map((st, idx) => {
                      const meta = getStaffRoleMeta(st.role);
                      const stats = computeStaffMonthSummary(st);
                      const initials = String(st.full_name || 'S').trim().split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase();
                      const baseAmt = Number(st.base_salary || 0);
                      const isExp = ownerExpandedStaffId === st.id;
                      return `
                        <tr class="${isExp ? 'rx-row-editing' : ''}" style="${st.is_active === false ? 'opacity:0.65;' : ''}">
                          <td class="rx-sn">${idx + 1}</td>
                          <td>
                            <div class="rx-item-cell">
                              <span class="rx-staff-av">${escapeHtml(initials)}</span>
                              <div class="rx-item-txt">
                                <strong>${escapeHtml(st.full_name)}</strong>
                                ${st.phone ? `<div class="rx-sub-line">${escapeHtml(st.phone)}</div>` : ''}
                              </div>
                            </div>
                          </td>
                          <td><span class="pay-type-pill" style="background:${meta.bg}; color:${meta.color};"><i class="fa-solid ${meta.icon}"></i> ${escapeHtml(meta.label)}</span></td>
                          <td>
                            <strong>${formatRs(baseAmt)}</strong>
                            <div class="rx-sub-line">${escapeHtml(payTypeLabels[st.pay_type] || st.pay_type)}</div>
                          </td>
                          <td><span class="rx-price-green">${formatRs(stats.monthPaid)}</span></td>
                          <td class="rx-muted-cell">${formatRs(stats.allTimePaid)}</td>
                          <td>
                            <div class="rx-row-actions">
                              ${primaryMode ? `<button type="button" class="btn-confirm-paid" style="padding:4px 9px; font-size:0.74rem;" onclick="openGiveStaffMoneyModal('${st.id}')">Give Pay</button>` : ''}
                              ${stats.totalCount > 0 ? `<button type="button" class="rx-act-btn ${isExp ? 'active' : ''}" onclick="ownerExpandedStaffId = ownerExpandedStaffId === '${st.id}' ? '' : '${st.id}'; renderOwnerTabBody()" title="Payment History (${stats.totalCount})"><i class="fa-solid fa-clock-rotate-left"></i></button>` : ''}
                              ${primaryMode ? `
                                <button type="button" class="rx-act-btn" onclick="openStaffMemberModal('${st.id}')" title="Edit Staff"><i class="fa-solid fa-pen"></i></button>
                                <button type="button" class="rx-act-btn danger" onclick="ownerDeleteStaffMember('${st.id}', '${escapeHtml(st.full_name).replace(/'/g, '')}')" title="Delete Staff"><i class="fa-solid fa-trash"></i></button>
                              ` : ''}
                            </div>
                          </td>
                        </tr>
                        ${isExp && stats.recentPayments.length > 0 ? `
                          <tr class="rx-edit-drawer-row">
                            <td colspan="7">
                              <div class="payout-history-box" style="margin:0;">
                                <div class="payout-history-title"><i class="fa-solid fa-clock-rotate-left"></i> Payment History (${stats.totalCount})</div>
                                ${stats.recentPayments.slice(0, 8).map(sp => `
                                  <div class="payout-history-row">
                                    <div>
                                      <span class="pay-verify-pill verified" style="padding:2px 7px; font-size:0.66rem;">${escapeHtml(payKindLabels[sp.payment_type] || sp.payment_type)}</span>
                                      <strong style="margin-left:5px;">${formatRs(sp.amount)}</strong>
                                      <span class="rx-sub-line" style="display:inline; margin-left:4px;">· ${escapeHtml(sp.payment_mode || 'Cash')} · ${escapeHtml(sp.paid_date || '')}${sp.note ? ' · ' + escapeHtml(sp.note) : ''}</span>
                                    </div>
                                    ${primaryMode ? `
                                      <div class="rx-row-actions">
                                        <button type="button" class="rx-act-btn" onclick="openGiveStaffMoneyModal('${st.id}', '${sp.id}')" title="Edit"><i class="fa-solid fa-pen"></i></button>
                                        <button type="button" class="rx-act-btn danger" onclick="ownerDeleteStaffPayment('${sp.id}', '${escapeHtml(st.full_name).replace(/'/g, '')}')" title="Delete"><i class="fa-solid fa-trash"></i></button>
                                      </div>
                                    ` : ''}
                                  </div>
                                `).join('')}
                              </div>
                            </td>
                          </tr>
                        ` : ''}
                      `;
                    }).join('')}
                  </tbody>
                </table>
                <div class="rx-table-foot">Showing ${filteredStaff.length} of ${staffMembers.length} staff</div>
              </div>`
          }
        </div>
      `;
      return;
    }

    const showAddForm = primaryMode && (ownerShowAddRiderForm || riders.length === 0);
    const totalPayableAll = riders.reduce((s, r) => s + computeRiderMonthlyPayroll(r, orders).totalPayout, 0);
    const totalOnline = riders.filter(r => r.is_online).length;

    body.innerHTML = `
      ${!primaryMode ? `<div class="note-box" style="margin-bottom:12px; font-size:0.8rem;"><i class="fa-solid fa-lock" style="color:var(--crimson);"></i> <strong>Co-Owner View Only:</strong> You can view all rider details and payroll summaries, but only the Primary Owner can add, edit, pay, or delete riders.</div>` : ''}
      ${subBarHtml}
      <div class="ow-riders-top">
        <div class="kb-fin-grid" style="grid-template-columns:repeat(3, 1fr); margin-bottom:0; flex:1;">
          <div class="kb-fin-card">
            <span class="kb-fin-lbl">Total Riders</span>
            <strong class="kb-fin-val">${riders.length} <small style="font-weight:600; color:var(--open-text);">(${totalOnline} online)</small></strong>
          </div>
          <div class="kb-fin-card green">
            <span class="kb-fin-lbl">Total Payable Now</span>
            <strong class="kb-fin-val">${formatRs(totalPayableAll)}</strong>
          </div>
          <div class="kb-fin-card amber">
            <span class="kb-fin-lbl">Credit Limit Window</span>
            <strong class="kb-fin-val">${storeSettings.rider_credit_due_days || 90}d</strong>
          </div>
        </div>
        ${primaryMode ? `
          <button type="button" class="btn ${showAddForm ? 'btn-outline' : 'btn-primary'} btn-sm" style="min-height:42px; white-space:nowrap;" onclick="ownerShowAddRiderForm = !ownerShowAddRiderForm; renderOwnerTabBody()">
            <i class="fa-solid ${showAddForm ? 'fa-chevron-up' : 'fa-user-plus'}"></i> ${showAddForm ? 'Hide Add Rider' : 'Add New Rider'}
          </button>
        ` : ''}
      </div>

      ${showAddForm ? `
        <div class="order-card" style="margin:12px 0 16px;">
          <h3 style="font-size:0.95rem; color:var(--crimson); margin-bottom:4px;"><i class="fa-solid fa-user-plus"></i> Create Rider Profile &amp; Payroll</h3>
          <form onsubmit="ownerCreateRider(event)" class="form-grid">
            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Rider Full Name <span class="req">*</span></label>
                <input type="text" id="newRiderName" class="form-input" placeholder="e.g. Dipesh Gurung" required />
              </div>
              <div class="form-group">
                <label class="form-label">Vehicle &amp; Plate <span class="req">*</span></label>
                <input type="text" id="newRiderVehicle" class="form-input" placeholder="Pulsar 150 • Ba 92 Pa 4412" required />
              </div>
            </div>
            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Email <span class="req">*</span></label>
                <input type="email" id="newRiderEmail" class="form-input" placeholder="rider@gmail.com" required />
              </div>
              <div class="form-group">
                <label class="form-label">Phone <span class="req">*</span></label>
                <input type="tel" id="newRiderPhone" class="form-input" placeholder="98XXXXXXXX" required />
              </div>
            </div>
            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Login Password <span class="req">*</span></label>
                <div class="pw-input-wrap">
                  <input type="password" id="newRiderPassword" class="form-input" placeholder="Min 6 chars" minlength="6" required />
                  <button type="button" class="pw-eye-btn" onmousedown="event.preventDefault()" onclick="kpTogglePasswordVisibility('newRiderPassword', this)" title="Show password" aria-label="Show password" aria-pressed="false">${KP_EYE_SHOW_SVG}</button>
                </div>
              </div>
              <div class="form-group">
                <label class="form-label">Pay Model</label>
                <select id="newRiderPayType" class="form-select">
                  <option value="salary_commission">Salary + Monthly Target Commission</option>
                  <option value="salary">Salary Based Only</option>
                  <option value="commission">Commission Based (Per Drop + Target Bonus)</option>
                </select>
              </div>
            </div>
            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Monthly Salary (Rs.)</label>
                <input type="number" id="newRiderSalary" class="form-input" value="15000" min="0" />
              </div>
              <div class="form-group">
                <label class="form-label">Per-Drop Commission (Rs.)</label>
                <input type="number" id="newRiderDropRate" class="form-input" value="50" min="0" />
              </div>
            </div>
            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Sales Target (Rs.)</label>
                <input type="number" id="newRiderTarget" class="form-input" value="300000" min="0" />
              </div>
              <div class="form-group">
                <label class="form-label">Target Commission (%)</label>
                <input type="number" id="newRiderCommPct" class="form-input" value="2" step="0.5" min="0" />
              </div>
            </div>
            <input type="hidden" id="newRiderZone" value="Local Delivery Zone" />
            <button type="submit" id="createRiderBtn" class="btn btn-primary btn-block">
              <i class="fa-solid fa-user-plus"></i> Create Rider Profile
            </button>
          </form>
          ${lastRiderOtpNote ? `<div class="note-box">${escapeHtml(lastRiderOtpNote)}</div>` : ''}
        </div>
      ` : ''}

      <div style="margin-top:12px;">
        ${riders.length === 0
          ? `<div class="empty-state"><i class="fa-solid fa-motorcycle"></i>No riders created yet.</div>`
          : riders.map(r => {
              const pay = computeRiderMonthlyPayroll(r, orders);
              const payLabels = { salary: 'Salary Only', commission: 'Commission Based', salary_commission: 'Salary + Commission' };
              const rHistory = riderPayouts.filter(p => p.rider_id === r.id);
              const initials = String(r.full_name || 'R').trim().split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase();
              return `
                <div class="order-card ow-rider-card" style="margin-bottom:14px;">
                  <div class="order-head">
                    <div style="display:flex; align-items:center; gap:10px; min-width:0;">
                      <div class="rp-avatar">${escapeHtml(initials)}</div>
                      <div style="min-width:0;">
                        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                          <strong style="font-family:var(--font-display); font-size:0.98rem;">${escapeHtml(r.full_name)}</strong>
                          ${r.rating ? `<span class="rider-rating-badge"><i class="fa-solid fa-star"></i> ${Number(r.rating).toFixed(1)}</span>` : ''}
                          <span class="pay-type-pill">${payLabels[pay.payType] || pay.payType}</span>
                          <span class="verify-badge ${r.is_online ? 'ok' : 'pending'}">${r.is_online ? 'Online' : 'Offline'}</span>
                        </div>
                        <div style="font-size:0.76rem; color:var(--text-muted); margin-top:2px;">
                          ${escapeHtml(r.email)} · ${escapeHtml(r.phone)} · ${escapeHtml(r.vehicle)}
                        </div>
                      </div>
                    </div>
                    ${primaryMode ? `
                    <div style="display:flex; gap:6px; flex-wrap:wrap;">
                      <button type="button" class="btn btn-outline btn-sm" onclick="openEditRiderPayrollModal('${r.id}')">
                        <i class="fa-solid fa-sliders"></i> Edit Salary &amp; Payable
                      </button>
                      <button type="button" class="btn btn-success btn-sm" onclick="openMarkRiderPaidModal('${r.id}')">
                        <i class="fa-solid fa-money-check-dollar"></i> Mark Paid
                      </button>
                      <button class="btn btn-ghost btn-sm" onclick="ownerToggleRiderOnline('${r.id}', ${!r.is_online})">${r.is_online ? 'Set Offline' : 'Set Online'}</button>
                      <button class="btn btn-danger btn-sm" onclick="ownerDeleteRider('${r.id}')" aria-label="Delete rider"><i class="fa-solid fa-trash"></i></button>
                    </div>
                    ` : ''}
                  </div>

                  <!-- Running Unpaid Payroll Cycle -->
                  <div class="payroll-cycle-box">
                    <div class="payroll-cycle-head">
                      <span class="payroll-cycle-tag">
                        <i class="fa-regular fa-clock"></i> Cycle Since <strong>${formatShortDate(pay.cycleStartIso)}</strong> (${pay.cycleDays}d)
                      </span>
                      <span class="payroll-last-paid">
                        ${pay.lastPaidAt ? `Last Paid: ${formatShortDate(pay.lastPaidAt)} (${formatRs(pay.lastPaidAmount)})` : 'First unpaid cycle'}
                      </span>
                    </div>

                    <div style="display:flex; justify-content:space-between; font-size:0.78rem; margin:8px 0 4px; gap:8px; flex-wrap:wrap;">
                      <span><strong>Cycle Sales (${pay.deliveriesCount} drops):</strong> ${formatRs(pay.cycleSales)} / ${formatRs(pay.target)}</span>
                      <span style="font-weight:700; color:${pay.unlockedBonus ? 'var(--open-text)' : 'var(--crimson)'};">
                        ${pay.unlockedBonus ? `${pay.commRate}% Bonus Unlocked (+${formatRs(pay.commissionBonus)})` : `${pay.progressPct}% of Target`}
                      </span>
                    </div>
                    <div class="bar-track" style="margin-bottom:10px;"><div class="bar-fill" style="width:${pay.progressPct}%; background:${pay.unlockedBonus ? 'var(--open)' : 'var(--crimson)'};"></div></div>

                    <div class="payroll-breakdown-grid">
                      ${pay.baseSalary > 0 ? `<div class="payroll-metric"><span>Monthly Salary</span><strong>${formatRs(pay.baseSalary)}</strong></div>` : ''}
                      ${pay.payType === 'commission' ? `<div class="payroll-metric"><span>Drop Pay (${pay.deliveriesCount} × Rs. ${pay.perDeliveryRate})</span><strong>${formatRs(pay.perDropPay)}</strong></div>` : ''}
                      <div class="payroll-metric"><span>Sales Bonus (${pay.commRate}%)</span><strong>${formatRs(pay.commissionBonus)}</strong></div>
                      <div class="payroll-metric"><span>Tips (100%)</span><strong style="color:var(--open-text);">${formatRs(pay.monthlyTips)}</strong></div>
                      ${pay.payableAdjustment !== 0 ? `<div class="payroll-metric"><span>Owner Adjustment</span><strong style="color:${pay.payableAdjustment > 0 ? 'var(--open-text)' : 'var(--closed)'};">${pay.payableAdjustment > 0 ? '+' : ''}${formatRs(pay.payableAdjustment)}</strong></div>` : ''}
                      ${pay.activeRiderCreditsCount > 0 ? `<div class="payroll-metric"><span>Active Credits (${pay.activeRiderCreditsCount})</span><strong style="color:#b45309;">${formatRs(pay.activeCreditTotal)}</strong></div>` : ''}
                      ${pay.overdueCreditDeduction > 0 ? `<div class="payroll-metric" style="border-color:var(--closed);"><span>Overdue Deduction</span><strong style="color:var(--closed);">- ${formatRs(pay.overdueCreditDeduction)}</strong></div>` : ''}
                      <div class="payroll-metric highlight" ${primaryMode ? `style="cursor:pointer;" onclick="openEditRiderPayrollModal('${r.id}')" title="Click to edit salary, commission, target, or payable amount"` : ''}>
                        <span>Net Payable Now ${pay.hasCustomPayable ? '· Edited' : ''}</span>
                        <strong>${formatRs(pay.totalPayout)}</strong>
                      </div>
                    </div>
                    ${pay.payableNote ? `<div style="font-size:0.74rem; color:var(--text-secondary); margin-top:7px;"><i class="fa-solid fa-note-sticky" style="color:var(--crimson);"></i> <strong>Payable Note:</strong> ${escapeHtml(pay.payableNote)}</div>` : ''}
                  </div>

                  <!-- Rider Settlement History -->
                  ${rHistory.length > 0 ? `
                    <div class="payout-history-box">
                      <div class="payout-history-title"><i class="fa-solid fa-clock-rotate-left"></i> Paid Settlement History (${rHistory.length})</div>
                      ${rHistory.slice(0, 4).map(p => `
                        <div class="payout-history-row">
                          <div>
                            <span class="pay-verify-pill verified" style="padding:2px 7px; font-size:0.66rem;"><i class="fa-solid fa-check"></i> PAID</span>
                            <strong style="margin-left:5px;">${formatRs(p.total_paid)}</strong>
                            <span style="font-size:0.72rem; color:var(--text-muted); margin-left:4px;">(${p.deliveries_count} drops • ${formatShortDate(p.period_start)} – ${formatShortDate(p.period_end)})</span>
                            ${p.note ? `<div style="font-size:0.72rem; color:var(--text-secondary); margin-top:2px;">Note: ${escapeHtml(p.note)}</div>` : ''}
                          </div>
                          <span style="font-size:0.71rem; color:var(--text-muted); white-space:nowrap;">${formatShortDate(p.paid_at)}</span>
                        </div>
                      `).join('')}
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')
        }
      </div>
    `;
  }

  // 4. MENU MANAGER (Segmented Mobile-First: Menu Items | Delivery Charges | Storefront & Theme)
  else if (ownerTab === 'menu') {
    const offerOnly = window.ownerMenuOfferFilter === 'offers';
    const activeOffersCount = menuItems.filter(m => getOfferPercent(m) > 0).length;
    const inStockCount = menuItems.filter(m => m.available).length;
    const menuCats = getOwnerSelfCategories();

    const z100Count = deliveryZones.filter(z => Number(z.charge) === 100).length;
    const z150Count = deliveryZones.filter(z => Number(z.charge) === 150).length;
    const zCustomCount = deliveryZones.filter(z => Number(z.charge) !== 100 && Number(z.charge) !== 150).length;
    const filteredZones = deliveryZones.filter(z => {
      if (ownerZoneFilter === '100') return Number(z.charge) === 100;
      if (ownerZoneFilter === '150') return Number(z.charge) === 150;
      if (ownerZoneFilter === 'custom') return Number(z.charge) !== 100 && Number(z.charge) !== 150;
      return true;
    });

    const activeUiMode = ['v1', 'v2', 'v3'].includes(storeSettings.customer_ui_mode) ? storeSettings.customer_ui_mode : 'v1';
    const winterOn = Boolean(storeSettings.christmas_theme_enabled);
    const subTab = ownerMenuSubTab || 'items';

    body.innerHTML = `
      <div class="seg-tabs ow-menu-subtabs" style="margin-bottom:14px;">
        <button type="button" class="seg-tab ${subTab === 'items' ? 'active' : ''}" onclick="ownerMenuSubTab='items'; renderOwnerTabBody()">
          <i class="fa-solid fa-utensils"></i> Menu (${menuItems.length})
        </button>
        <button type="button" class="seg-tab ${subTab === 'delivery' ? 'active' : ''}" onclick="ownerMenuSubTab='delivery'; renderOwnerTabBody()">
          <i class="fa-solid fa-map-location-dot"></i> Delivery (${deliveryZones.length})
        </button>
        <button type="button" class="seg-tab ${subTab === 'storefront' ? 'active' : ''}" onclick="ownerMenuSubTab='storefront'; renderOwnerTabBody()">
          <i class="fa-solid fa-mobile-screen-button"></i> Storefront
        </button>
      </div>

      ${subTab === 'items' ? `
      <div class="rx-kpi-strip-3" style="grid-template-columns:repeat(2, minmax(0, 260px));">
        <div class="kb-kpi-card rx-kpi-mint">
          <div class="rx-kpi-head">
            <span class="rx-kpi-ic ic-mint"><i class="fa-solid fa-utensils"></i></span>
            <span class="kb-kpi-lbl">Total Dishes</span>
            <span class="rx-kpi-tag tag-green">${inStockCount} Active</span>
          </div>
          <strong class="kb-kpi-val">${menuItems.length}</strong>
        </div>
        <div class="kb-kpi-card rx-kpi-rose">
          <div class="rx-kpi-head">
            <span class="rx-kpi-ic ic-rose"><i class="fa-solid fa-percent"></i></span>
            <span class="kb-kpi-lbl">Active Offers</span>
          </div>
          <strong class="kb-kpi-val">${activeOffersCount}</strong>
        </div>
      </div>

      <div class="rx-toolbar-row">
        <div class="self-search-wrap rx-compact-search" style="max-width:340px;">
          <i class="fa-solid fa-magnifying-glass"></i>
          <input type="text" id="ownerMenuSearchInput" class="form-input" value="${escapeHtml(ownerMenuSearch)}" placeholder="Search dishes..." oninput="onOwnerMenuSearchInput(this.value)" />
          <button type="button" id="ownerMenuSearchClear" class="v2-search-clear ${ownerMenuSearch ? '' : 'hidden'}" onclick="clearOwnerMenuSearch()" aria-label="Clear search"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div class="rx-toolbar-right">
          <button class="chip ${!offerOnly ? 'active' : ''}" onclick="window.ownerMenuOfferFilter='all'; renderOwnerTabBody()">All</button>
          <button class="chip ${offerOnly ? 'active' : ''}" onclick="window.ownerMenuOfferFilter='offers'; renderOwnerTabBody()">Offers (${activeOffersCount})</button>
          <button type="button" class="btn ${ownerShowBulkOfferForm ? 'btn-primary' : 'btn-outline'} btn-sm" onclick="ownerShowBulkOfferForm=!ownerShowBulkOfferForm; ownerShowAddDishForm=false; renderOwnerTabBody()">
            <i class="fa-solid fa-percent"></i> Bulk Offer
          </button>
          <button type="button" class="btn btn-primary btn-sm" onclick="ownerShowAddDishForm=!ownerShowAddDishForm; ownerShowBulkOfferForm=false; renderOwnerTabBody()">
            <i class="fa-solid ${ownerShowAddDishForm ? 'fa-xmark' : 'fa-plus'}"></i> ${ownerShowAddDishForm ? 'Close' : 'Add New'}
          </button>
        </div>
      </div>

        ${ownerShowBulkOfferForm ? `
          <div class="order-card" style="margin-bottom:14px;">
            <h3 style="font-size:0.95rem; color:var(--crimson); margin-bottom:8px;"><i class="fa-solid fa-percent"></i> Quick Bulk Category Offer</h3>
            <div class="ow-bulk-offer-grid">
              <div class="form-group">
                <label class="form-label">Category</label>
                <select id="bulkOfferCat" class="form-select">
                  <option value="all">All Menu Items</option>
                  <option value="liquors">Liquors</option><option value="beverages">Beverages</option>
                  <option value="sweets">Cakes &amp; Sweets</option><option value="party">Party</option><option value="cigarettes">Cigarettes</option>
                  <option value="momo">Momo</option><option value="khaja">Khaja</option><option value="starter">Starter</option>
                  <option value="shitan">Shitan</option><option value="bhojan">Bhojan</option><option value="curry">Curry &amp; Gravy</option>
                  <option value="pizza">Pizza</option><option value="burger">Burger</option><option value="salad">Salad</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">Discount (%)</label>
                <input type="number" id="bulkOfferPct" class="form-input" placeholder="e.g. 10" min="1" max="80" value="10" />
              </div>
              <div class="ow-bulk-offer-btns">
                <button type="button" class="btn btn-primary btn-sm" style="min-height:42px; flex:1;" onclick="ownerApplyBulkOffer()">
                  <i class="fa-solid fa-tag"></i> Apply -% Offer
                </button>
                <button type="button" class="btn btn-ghost btn-sm" style="min-height:42px;" onclick="ownerClearBulkOffer()">
                  <i class="fa-solid fa-xmark"></i> Clear
                </button>
              </div>
            </div>
          </div>
        ` : ''}

        ${ownerShowAddDishForm ? `
          <div class="order-card" style="margin-bottom:14px;">
            <h3 style="font-size:0.95rem; color:var(--crimson); margin-bottom:8px;"><i class="fa-solid fa-plus"></i> Add New Menu Item</h3>
            <form onsubmit="ownerAddMenuItem(event)" class="form-grid two-col">
              <input type="text" id="addDishName" class="form-input" placeholder="Item Name" required />
              <input type="number" id="addDishPrice" class="form-input" placeholder="Regular Price (Rs.)" min="10" required oninput="syncAddDishOfferFromPct()" />
              <input type="number" id="addDishOfferPct" class="form-input" placeholder="Offer % (e.g. 10 for -10%)" min="0" max="90" oninput="syncAddDishOfferFromPct()" />
              <input type="number" id="addDishOffer" class="form-input" placeholder="Offer Price (Rs., auto or custom)" min="1" oninput="syncAddDishPctFromOffer()" />
              <select id="addDishCat" class="form-select">
                <option value="liquors">Liquors</option><option value="beverages">Beverages</option>
                <option value="sweets">Cakes &amp; Sweets</option><option value="party">Party</option><option value="cigarettes">Cigarettes</option>
                <option value="momo">Momo</option><option value="khaja">Khaja</option><option value="starter">Starter</option>
                <option value="shitan">Shitan</option><option value="bhojan">Bhojan</option><option value="curry">Curry &amp; Gravy</option>
                <option value="pizza">Pizza</option><option value="burger">Burger</option><option value="salad">Salad</option>
              </select>
              <select id="addDishVeg" class="form-select">
                <option value="false">Non-Veg</option><option value="true">Veg</option>
              </select>
              <input type="text" id="addDishImg" class="form-input" style="grid-column:1/-1;" placeholder="Image URL (optional)" />
              <input type="text" id="addDishDesc" class="form-input" style="grid-column:1/-1;" placeholder="Short description" required />
              <button type="submit" class="btn btn-primary" style="grid-column:1/-1; min-height:44px;">Add Item to Menu</button>
            </form>
          </div>
        ` : ''}

        <div class="self-cat-row" style="margin-bottom:12px;">
          ${menuCats.map(c => `
            <button type="button" class="self-cat-pill ${ownerMenuCatFilter === c.id ? 'active' : ''}" onclick="ownerMenuCatFilter='${escapeHtml(c.id)}'; renderOwnerTabBody()">
              ${escapeHtml(c.label)}
            </button>
          `).join('')}
        </div>

        <div id="ownerMenuListWrap" class="ow-list-scroll">
          ${renderOwnerMenuItemsListHtml()}
        </div>
      ` : subTab === 'delivery' ? `
        <div class="delivery-mgr-grid">
          <!-- PART 1: SHORT RIDE & LONG RIDE BASE CHARGES -->
          <div class="order-card delivery-mgr-card" style="margin:0;">
            <div class="order-head">
              <div>
                <h3 style="font-size:0.95rem; color:var(--crimson);"><i class="fa-solid fa-motorcycle"></i> Short Ride &amp; Long Ride Charges</h3>
                <p class="panel-sub">Automatic distance-based delivery charge from your kitchen.</p>
              </div>
              <button type="button" class="btn btn-outline btn-sm" onclick="ownerSetKitchenGps()"><i class="fa-solid fa-location-crosshairs"></i> Set Kitchen GPS</button>
            </div>

            <div class="delivery-rate-summary">
              <div class="delivery-rate-pill short">
                <span>Short Ride (≤ ${storeSettings.short_ride_km ?? 3} km)</span>
                <strong>${formatRs(storeSettings.short_delivery_fee ?? 100)}</strong>
              </div>
              <div class="delivery-rate-pill long">
                <span>Long Ride (&gt; ${storeSettings.short_ride_km ?? 3} km)</span>
                <strong>${formatRs(storeSettings.long_delivery_fee ?? 150)}</strong>
              </div>
            </div>

            <form onsubmit="updateDeliverySettings(event)" class="form-grid">
              <div class="form-grid two-col">
                <div class="form-group">
                  <label class="form-label">Short Ride Charge (Rs.)</label>
                  <input type="number" id="setShortFee" class="form-input" value="${storeSettings.short_delivery_fee ?? 100}" min="0" required />
                  <div class="preset-btn-row">
                    ${[80, 100, 120].map(v => `<button type="button" class="offer-quick-btn ${Number(storeSettings.short_delivery_fee ?? 100) === v ? 'active' : ''}" onclick="ownerSetRidePreset('setShortFee', ${v})">Rs. ${v}</button>`).join('')}
                  </div>
                </div>
                <div class="form-group">
                  <label class="form-label">Long Ride Charge (Rs.)</label>
                  <input type="number" id="setLongFee" class="form-input" value="${storeSettings.long_delivery_fee ?? 150}" min="0" required />
                  <div class="preset-btn-row">
                    ${[150, 180, 200].map(v => `<button type="button" class="offer-quick-btn ${Number(storeSettings.long_delivery_fee ?? 150) === v ? 'active' : ''}" onclick="ownerSetRidePreset('setLongFee', ${v})">Rs. ${v}</button>`).join('')}
                  </div>
                </div>
              </div>
              <div class="form-grid two-col">
                <div class="form-group">
                  <label class="form-label">Short Ride Max Distance (km)</label>
                  <input type="number" id="setShortKm" class="form-input" value="${storeSettings.short_ride_km ?? 3}" step="0.5" min="0.5" required />
                </div>
                <div class="form-group" style="justify-content:flex-end;">
                  <button type="submit" class="btn btn-primary btn-block"><i class="fa-solid fa-floppy-disk"></i> Save Ride Charges</button>
                </div>
              </div>
            </form>
          </div>

          <!-- PART 2: SPECIFIC LOCATION CHARGES (Rs. 100 / Rs. 150 ZONES) -->
          <div class="order-card delivery-mgr-card" style="margin:0;">
            <div class="order-head">
              <div>
                <h3 style="font-size:0.95rem; color:var(--crimson);"><i class="fa-solid fa-map-location-dot"></i> Specific Location Delivery Charges</h3>
                <p class="panel-sub">Assign fixed Rs. 100, Rs. 150, or custom charges to specific areas/chowks.</p>
              </div>
              <span class="origin-tag">${deliveryZones.length} Location${deliveryZones.length === 1 ? '' : 's'}</span>
            </div>

            <form onsubmit="ownerAddDeliveryZone(event)" class="form-grid">
              <div class="form-grid two-col">
                <div class="form-group">
                  <label class="form-label">Location / Area Name <span class="req">*</span></label>
                  <input type="text" id="zoneAddName" class="form-input" placeholder="e.g. Main Road, Tankisinuwari, Duhabi" required />
                </div>
                <div class="form-group">
                  <label class="form-label">Delivery Charge (Rs.) <span class="req">*</span></label>
                  <div style="display:flex; gap:6px; align-items:center;">
                    <button type="button" id="zonePreset100" class="zone-preset-btn active" onclick="ownerSetZoneChargePreset(100)">Rs. 100</button>
                    <button type="button" id="zonePreset150" class="zone-preset-btn" onclick="ownerSetZoneChargePreset(150)">Rs. 150</button>
                    <input type="number" id="zoneAddCharge" class="form-input" value="100" min="0" style="padding:8px 10px; min-width:74px;" required oninput="syncZonePresetButtons()" />
                  </div>
                </div>
              </div>

              <div class="form-grid two-col">
                <div class="form-group">
                  <label class="form-label">Keywords / Nearby Chowks (Optional)</label>
                  <input type="text" id="zoneAddKeywords" class="form-input" placeholder="e.g. buspark, hospital chowk, ward 4" />
                </div>
                <div class="form-group">
                  <label class="form-label">
                    <span>GPS Radius (Optional)</span>
                    <button type="button" class="toggle-link" style="font-size:0.72rem; padding:0;" onclick="ownerCaptureZoneGps()">
                      <i class="fa-solid fa-location-crosshairs"></i> Use Current GPS
                    </button>
                  </label>
                  <div style="display:flex; gap:6px; align-items:center;">
                    <input type="number" id="zoneAddRadius" class="form-input" placeholder="Radius km (e.g. 1.5)" step="0.5" min="0.5" />
                    <button type="submit" class="btn btn-primary btn-sm" style="min-height:42px; white-space:nowrap;">
                      <i class="fa-solid fa-plus"></i> Add
                    </button>
                  </div>
                  <div id="zoneGpsReadout" style="font-size:0.72rem; color:var(--open-text); display:${ownerZoneGpsLat ? 'block' : 'none'};">
                    ${ownerZoneGpsLat ? `GPS pinned: ${ownerZoneGpsLat}, ${ownerZoneGpsLng}` : ''}
                  </div>
                </div>
              </div>
            </form>

            <div class="chip-row" style="padding-top:4px; border-top:1px solid var(--border);">
              <button type="button" class="chip ${ownerZoneFilter === 'all' ? 'active' : ''}" onclick="ownerZoneFilter='all'; renderOwnerTabBody()">All (${deliveryZones.length})</button>
              <button type="button" class="chip ${ownerZoneFilter === '100' ? 'active' : ''}" onclick="ownerZoneFilter='100'; renderOwnerTabBody()">Rs. 100 (${z100Count})</button>
              <button type="button" class="chip ${ownerZoneFilter === '150' ? 'active' : ''}" onclick="ownerZoneFilter='150'; renderOwnerTabBody()">Rs. 150 (${z150Count})</button>
              ${zCustomCount > 0 ? `<button type="button" class="chip ${ownerZoneFilter === 'custom' ? 'active' : ''}" onclick="ownerZoneFilter='custom'; renderOwnerTabBody()">Custom (${zCustomCount})</button>` : ''}
            </div>

            <div class="zone-list-scroll">
              ${filteredZones.length === 0
                ? `<div class="empty-state" style="padding:18px 10px;"><i class="fa-solid fa-map-pin"></i>No specific locations added yet. Add Biratnagar areas above for Rs. 100 or Rs. 150 delivery.</div>`
                : filteredZones.map(z => `
                    <div class="zone-row-card ${z.is_active ? '' : 'is-paused'}">
                      <div style="min-width:0; flex:1;">
                        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                          <strong>${escapeHtml(z.name)}</strong>
                          <span class="zone-charge-pill ${Number(z.charge) <= 100 ? 'short' : 'long'}">${formatRs(z.charge)}</span>
                          ${!z.is_active ? `<span class="verify-badge pending">Paused</span>` : ''}
                        </div>
                        <div style="font-size:0.73rem; color:var(--text-muted); margin-top:2px;">
                          ${z.keywords ? `Keywords: ${escapeHtml(z.keywords)}` : 'Matches location name automatically'}
                          ${z.center_lat && z.radius_km ? ` • GPS ${z.radius_km} km` : ''}
                        </div>
                      </div>
                      <div class="zone-row-actions">
                        <button type="button" class="offer-quick-btn ${Number(z.charge) === 100 ? 'active' : ''}" onclick="ownerQuickSetZoneCharge('${z.id}', 100)">Rs. 100</button>
                        <button type="button" class="offer-quick-btn ${Number(z.charge) === 150 ? 'active' : ''}" onclick="ownerQuickSetZoneCharge('${z.id}', 150)">Rs. 150</button>
                        <input type="number" id="zoneFee_${z.id}" class="form-input" value="${z.charge}" min="0" style="width:74px; padding:4px 7px; font-size:0.78rem; min-height:34px;" title="Custom Charge Rs." />
                        <button type="button" class="btn btn-outline btn-sm" style="min-height:34px; padding:3px 9px;" onclick="ownerSaveZoneCharge('${z.id}')" title="Save Custom Amount"><i class="fa-solid fa-check"></i></button>
                        <button type="button" class="btn btn-ghost btn-sm" style="min-height:34px; padding:3px 9px;" onclick="ownerToggleZoneActive('${z.id}', ${!z.is_active})">${z.is_active ? 'Pause' : 'Enable'}</button>
                        <button type="button" class="btn btn-danger btn-sm" style="min-height:34px; padding:3px 9px;" onclick="ownerDeleteDeliveryZone('${z.id}', '${escapeHtml(z.name).replace(/'/g, '')}')" title="Delete Location"><i class="fa-solid fa-trash"></i></button>
                      </div>
                    </div>
                  `).join('')
              }
            </div>
          </div>
        </div>
      ` : `
        <div class="order-card" style="margin-bottom:14px;">
          <div class="order-head">
            <div>
              <h3 style="font-size:0.95rem; color:var(--crimson);"><i class="fa-solid fa-mobile-screen-button"></i> Customer Storefront Layout (1st, 2nd &amp; 3rd View)</h3>
              <p class="panel-sub">Switch live between Classic, Modern App, and the new Maroon Delivery App (3rd View).</p>
            </div>
            <span class="pay-verify-pill verified"><i class="fa-solid fa-circle-check"></i> ${activeUiMode === 'v3' ? '3rd View Active' : activeUiMode === 'v2' ? '2nd View Active' : '1st View Active'}</span>
          </div>
          <div class="ui-mode-grid">
            <button type="button" class="ui-mode-card ${activeUiMode === 'v1' ? 'active' : ''}" onclick="changeCustomerUiMode('v1')">
              <div class="ui-mode-top">
                <strong><i class="fa-solid fa-store"></i> 1st View — Classic Storefront</strong>
                <span class="ui-mode-badge">${activeUiMode === 'v1' ? 'Active' : 'Select'}</span>
              </div>
              <p>Original Khante Pinte view with hero status card, delivery info strip, and category tabs.</p>
            </button>
            <button type="button" class="ui-mode-card ${activeUiMode === 'v2' ? 'active' : ''}" onclick="changeCustomerUiMode('v2')">
              <div class="ui-mode-top">
                <strong><i class="fa-solid fa-wand-magic-sparkles"></i> 2nd View — Modern App UI</strong>
                <span class="ui-mode-badge">${activeUiMode === 'v2' ? 'Active' : 'Select'}</span>
              </div>
              <p>App greeting header, search bar, Offer / Top Menu / Liquors banner slideshow &amp; "What's on your mind?" visual grid.</p>
            </button>
            <button type="button" class="ui-mode-card ${activeUiMode === 'v3' ? 'active' : ''}" onclick="changeCustomerUiMode('v3')">
              <div class="ui-mode-top">
                <strong><i class="fa-solid fa-utensils"></i> 3rd View — Delivery App UI (Maroon)</strong>
                <span class="ui-mode-badge">${activeUiMode === 'v3' ? 'Active' : 'Select'}</span>
              </div>
              <p>Clean delivery-first app UI with warm hero banner, photo category bar, Recommended rail, 2-column food grid, sticky cart bar &amp; delivery notes.</p>
            </button>
          </div>
        </div>

        <div class="order-card" style="margin-bottom:0;">
          <div class="order-head">
            <div>
              <h3 style="font-size:0.95rem; color:var(--crimson);"><i class="fa-regular fa-snowflake"></i> Christmas Winter Theme (Customer UI)</h3>
              <p class="panel-sub">Turn on snowfall, Winter Arc header UI, and Santa holding the WhatsApp button in customer view.</p>
            </div>
            <span class="pay-verify-pill ${winterOn ? 'verified' : ''}"><i class="fa-regular fa-snowflake"></i> ${winterOn ? 'Winter Theme ON' : 'OFF'}</span>
          </div>
          <div class="ui-mode-grid">
            <button type="button" class="ui-mode-card ${!winterOn ? 'active' : ''}" onclick="changeChristmasTheme(false)">
              <div class="ui-mode-top">
                <strong><i class="fa-regular fa-circle"></i> Standard Theme (OFF)</strong>
                <span class="ui-mode-badge">${!winterOn ? 'Active' : 'Turn Off'}</span>
              </div>
              <p>Clean year-round Khante Pinte storefront without snowfall or seasonal overlays.</p>
            </button>
            <button type="button" class="ui-mode-card ${winterOn ? 'active' : ''}" onclick="changeChristmasTheme(true)">
              <div class="ui-mode-top">
                <strong><i class="fa-regular fa-snowflake"></i> Christmas Winter Theme (ON)</strong>
                <span class="ui-mode-badge">${winterOn ? 'Active' : 'Turn On'}</span>
              </div>
              <p>Smooth snowfall animation, Winter Arc header strip, and Santa holding the WhatsApp shortcut.</p>
            </button>
          </div>
        </div>
      `}
    `;
  }

  // 5. VOUCHERS & REWARD POINTS / LOYALTY TIERS MANAGER
  else if (ownerTab === 'vouchers') {
    const rCfg = getRewardConfig(storeSettings);
    const editTiers = Array.isArray(window._ownerDraftTiers) ? window._ownerDraftTiers : rCfg.tiers;
    window._ownerDraftTiers = editTiers.map(t => ({ ...t }));

    body.innerHTML = `
      <div class="order-card" style="margin-bottom:16px;">
        <div class="order-head">
          <h3 style="font-size:0.95rem; color:var(--crimson);"><i class="fa-solid fa-award"></i> Customer Reward Points &amp; Loyalty Tiers Manager</h3>
          <label style="display:inline-flex; align-items:center; gap:6px; font-size:0.82rem; font-weight:700;">
            <input type="checkbox" id="rwEnabled" ${rCfg.enabled ? 'checked' : ''} /> Program Active
          </label>
        </div>

        <form onsubmit="ownerSaveRewardSystem(event)" class="form-grid">
          <div class="form-grid two-col">
            <div class="form-group">
              <label class="form-label">Spend Amount (Rs.) for Base Points</label>
              <input type="number" id="rwSpendPerPt" class="form-input" value="${rCfg.spendPerPoint}" min="1" step="1" required />
            </div>
            <div class="form-group">
              <label class="form-label">Points Earned per ${formatRs(rCfg.spendPerPoint)}</label>
              <input type="number" id="rwPtsPerSpend" class="form-input" value="${rCfg.pointsPerSpend}" min="0.1" step="0.1" required />
            </div>
          </div>
          <div class="form-grid two-col">
            <div class="form-group">
              <label class="form-label">1 Point Redeem Discount Value (Rs.)</label>
              <input type="number" id="rwPtValue" class="form-input" value="${rCfg.pointValue}" min="0" step="1" required />
            </div>
            <div class="form-group" style="justify-content:flex-end;">
              <div class="note-box" style="margin:0; font-size:0.75rem;">
                Proportional across all amounts: e.g. Rs. 100 = <strong>${formatPoints(calculateRewardPoints(100, rCfg))} pts</strong> • Rs. 700 = <strong>${formatPoints(calculateRewardPoints(700, rCfg))} pts</strong> (credited after order is delivered).
              </div>
            </div>
          </div>

          <div>
            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px; flex-wrap:wrap;">
              <strong style="font-size:0.84rem;"><i class="fa-solid fa-layer-group" style="color:var(--crimson);"></i> Loyalty Tiers (Min – Max Points, Discount % &amp; Perks)</strong>
              <div style="display:flex; gap:6px;">
                <button type="button" class="btn btn-outline btn-sm" onclick="ownerAddRewardTierRow()"><i class="fa-solid fa-plus"></i> Add Level</button>
                <button type="button" class="btn btn-ghost btn-sm" onclick="ownerResetRewardTiers()">Reset Defaults</button>
              </div>
            </div>

            <div style="display:flex; flex-direction:column; gap:6px;" id="ownerTiersList">
              ${window._ownerDraftTiers.map((t, idx) => `
                <div class="owner-tier-row">
                  <div class="owner-field-mini">
                    <label>Level Name</label>
                    <div style="display:flex; align-items:center; gap:6px;">
                      ${renderRewardTierBadge(t, 'sm')}
                      <input type="text" class="form-input" style="padding:6px 8px; font-size:0.8rem;" value="${escapeHtml(t.name)}" oninput="window._ownerDraftTiers[${idx}].name=this.value" required />
                    </div>
                  </div>
                  <div class="owner-field-mini">
                    <label>Min Pts</label>
                    <input type="number" class="form-input" style="padding:6px 8px; font-size:0.8rem;" value="${t.min}" min="0" oninput="window._ownerDraftTiers[${idx}].min=Number(this.value)" required />
                  </div>
                  <div class="owner-field-mini">
                    <label>Max Pts</label>
                    <input type="number" class="form-input" style="padding:6px 8px; font-size:0.8rem;" value="${t.max}" min="1" oninput="window._ownerDraftTiers[${idx}].max=Number(this.value)" required />
                  </div>
                  <div class="owner-field-mini">
                    <label>Discount %</label>
                    <input type="number" class="form-input" style="padding:6px 8px; font-size:0.8rem;" value="${t.discount_pct}" min="0" max="80" oninput="window._ownerDraftTiers[${idx}].discount_pct=Number(this.value)" />
                  </div>
                  <div class="owner-field-mini">
                    <label>Offer / Perk Text</label>
                    <input type="text" class="form-input" style="padding:6px 8px; font-size:0.8rem;" value="${escapeHtml(t.perk)}" oninput="window._ownerDraftTiers[${idx}].perk=this.value" />
                  </div>
                  <div style="display:flex; align-items:center; gap:6px;">
                    <label style="font-size:0.72rem; font-weight:700; white-space:nowrap;" title="Free Delivery">
                      <input type="checkbox" ${t.free_delivery ? 'checked' : ''} onchange="window._ownerDraftTiers[${idx}].free_delivery=this.checked" /> Free Del
                    </label>
                    <button type="button" class="btn btn-danger btn-sm" onclick="ownerRemoveRewardTierRow(${idx})"><i class="fa-solid fa-trash"></i></button>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>

          <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> Save Reward System &amp; Tiers</button>
        </form>
      </div>

      <div class="form-grid two-col">
        <div class="order-card" style="margin:0;">
          <h3 style="font-size:0.95rem; color:var(--crimson);"><i class="fa-solid fa-ticket"></i> Create Voucher / Promo Code</h3>
          <form onsubmit="ownerCreateVoucher(event)" class="form-grid">
            <div class="form-group">
              <label class="form-label">Voucher Code <span class="req">*</span></label>
              <input type="text" id="vCode" class="form-input" placeholder="e.g. KHANTE20 or SAVE100" style="text-transform:uppercase;" required />
            </div>
            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Discount Type</label>
                <select id="vType" class="form-select">
                  <option value="percent">Percentage (%)</option>
                  <option value="flat">Flat Amount (Rs.)</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">Discount Value <span class="req">*</span></label>
                <input type="number" id="vValue" class="form-input" placeholder="e.g. 15 or 100" min="1" required />
              </div>
            </div>
            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Min Order (Rs.)</label>
                <input type="number" id="vMinOrder" class="form-input" value="0" min="0" />
              </div>
              <div class="form-group">
                <label class="form-label">Max Discount Cap (Rs.)</label>
                <input type="number" id="vMaxDisc" class="form-input" placeholder="Optional" min="1" />
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Expiry Date (Optional)</label>
              <input type="date" id="vExpiry" class="form-input" />
            </div>
            <button type="submit" class="btn btn-primary btn-block"><i class="fa-solid fa-plus"></i> Create Voucher Code</button>
          </form>
        </div>

        <div>
          <h3 style="font-size:0.95rem; color:var(--crimson); margin-bottom:10px;"><i class="fa-solid fa-tags"></i> Active &amp; Saved Vouchers (${vouchers.length})</h3>
          ${vouchers.length === 0
            ? `<div class="empty-state">No voucher codes created yet.</div>`
            : vouchers.map(v => `
                <div class="rider-row">
                  <div>
                    <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                      <strong style="color:var(--crimson); font-size:0.95rem;">${escapeHtml(v.code)}</strong>
                      <span class="offer-pill">${v.discount_type === 'percent' ? `${v.discount_value}% OFF` : `${formatRs(v.discount_value)} OFF`}</span>
                      <span class="verify-badge ${v.is_active ? 'ok' : 'pending'}">${v.is_active ? 'Active' : 'Paused'}</span>
                    </div>
                    <div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">
                      Min Order: ${formatRs(v.min_order)}${v.max_discount ? ` • Max Off: ${formatRs(v.max_discount)}` : ''} • Used: <strong>${v.used_count || 0}×</strong>
                      ${v.expires_at ? ` • Expires: ${new Date(v.expires_at).toLocaleDateString()}` : ''}
                    </div>
                  </div>
                  <div style="display:flex; gap:6px;">
                    <button class="btn btn-ghost btn-sm" onclick="ownerToggleVoucher('${v.id}', ${!v.is_active})">${v.is_active ? 'Pause' : 'Enable'}</button>
                    <button class="btn btn-danger btn-sm" onclick="ownerDeleteVoucher('${v.id}')"><i class="fa-solid fa-trash"></i></button>
                  </div>
                </div>
              `).join('')
          }
        </div>
      </div>
    `;
  }

  // 6. OWNER SELF ORDER (Mobile 2-Step POS / Desktop 2-Column Split POS)
  else if (ownerTab === 'self_order') {
    const shortFee = Math.max(0, Number(storeSettings.short_delivery_fee ?? 100));
    const longFee = Math.max(0, Number(storeSettings.long_delivery_fee ?? 150));
    const subtotal = calcOwnerSelfTotal();
    const grandTotal = subtotal + ownerSelfDeliveryFeeVal;
    const selCount = Object.values(ownerSelfCart).reduce((s, q) => s + Number(q || 0), 0);
    const selfCats = getOwnerSelfCategories();
    const isDetailsStep = ownerSelfStep === 'details';
    const isCreditSelected = ownerSelfPayVal === 'owner_credit';
    const ownerPayOptions = [
      { id: 'cod', label: 'Cash (COD)', icon: 'fa-money-bill-wave' },
      { id: 'owner_credit', label: 'Owner Credit', icon: 'fa-hand-holding-dollar' },
      { id: 'mobile_bank', label: 'Fonepay', icon: 'fa-qrcode' },
      { id: 'esewa', label: 'eSewa', icon: 'fa-wallet' },
      { id: 'khalti', label: 'Khalti', icon: 'fa-wallet' },
      { id: 'owner_comp', label: 'Owner Comp', icon: 'fa-crown' }
    ];

    body.innerHTML = `
      <div class="kp-so-page-head">
        <div>
          <h3 class="rp-sec-title"><i class="fa-solid fa-file-invoice"></i> Self Order / Sales Bill</h3>
          <p class="kp-so-page-sub">Dining (Khante Pinte Office), walk-in, phone, or credit order · Instant KOT &amp; Bill</p>
        </div>
        <button type="button" class="btn btn-ghost btn-sm kp-so-sync-btn" onclick="loadOwnerMenuItems(true)" title="Sync latest menu">
          <i class="fa-solid fa-rotate ${ownerMenuLoading ? 'fa-spin' : ''}"></i> Sync
        </button>
      </div>

      <div class="kp-so-mobile-steps" role="tablist" aria-label="Order Steps">
        <button type="button" id="ownerStepBtnMenu" class="kp-so-step-btn ${!isDetailsStep ? 'active' : ''}" onclick="setOwnerSelfStep('menu')">
          <span class="kp-so-step-num">1</span>
          <span>Menu</span>
          <span id="ownerStepMenuCnt" class="kp-so-step-badge">${menuItems.length}</span>
        </button>
        <button type="button" id="ownerStepBtnDetails" class="kp-so-step-btn ${isDetailsStep ? 'active' : ''}" onclick="setOwnerSelfStep('details')">
          <span class="kp-so-step-num">2</span>
          <span>Bill &amp; Details</span>
          <span id="ownerStepCartCnt" class="kp-so-step-badge ${selCount > 0 ? 'has-items' : ''}">${selCount}</span>
        </button>
      </div>

      <form onsubmit="submitOwnerSelfOrder(event)" id="ownerSelfOrderShell" class="kp-so-shell ${isDetailsStep ? 'is-checkout-step' : ''}">
        <!-- LEFT / STEP 1: MENU BROWSER -->
        <section class="kp-so-menu-pane">
          <div class="kp-so-sticky-bar">
            <div class="self-search-wrap kp-so-search-wrap">
              <i class="fa-solid fa-magnifying-glass"></i>
              <input type="search" id="ownerSelfSearchInput" class="form-input" placeholder="Search momo, biryani, whisky, coke..." value="${escapeHtml(ownerSelfSearch)}" oninput="onOwnerSelfSearch(this.value)" autocomplete="off" />
              <button type="button" id="ownerSelfSearchClear" class="v2-search-clear ${ownerSelfSearch ? '' : 'hidden'}" onclick="clearOwnerSelfSearch()" aria-label="Clear search"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="self-cat-row kp-so-cat-rail" id="ownerSelfCatRow">
              ${selfCats.map(c => `
                <button type="button" class="self-cat-pill ${ownerSelfCategory === c.id ? 'active' : ''}" data-self-cat="${escapeHtml(c.id)}" onclick="setOwnerSelfCategory('${escapeHtml(c.id)}')">
                  <span>${escapeHtml(c.label)}</span>
                  <span class="kp-so-cat-cnt">${c.count}</span>
                </button>
              `).join('')}
            </div>
          </div>

          <div class="kp-so-menu-grid" id="ownerSelfMenuGrid">
            ${renderOwnerSelfMenuCardsHtml()}
          </div>
        </section>

        <!-- RIGHT / STEP 2: SELECTED ITEMS + CUSTOMER, PAYMENT & BILL -->
        <section class="kp-so-checkout-pane">
          <div class="rp-card-box kp-so-card">
            <div class="kp-so-card-head">
              <span class="rp-form-section-title" style="padding:0;">
                <i class="fa-solid fa-basket-shopping"></i> Order Items
                <span id="ownerSelfCountLabel" class="rp-count-chip">${selCount}</span>
              </span>
              <div style="display:flex; align-items:center; gap:6px;">
                <button type="button" class="btn btn-outline btn-sm kp-so-addmore-btn" onclick="setOwnerSelfStep('menu')">
                  <i class="fa-solid fa-plus"></i> Add Items
                </button>
                <button type="button" id="ownerSelfClearBtn" class="btn btn-ghost btn-sm ${selCount > 0 ? '' : 'hidden'}" style="padding:4px 9px; font-size:0.74rem; min-height:32px;" onclick="clearOwnerSelfCart()">Clear</button>
              </div>
            </div>
            <div id="ownerSelfCartList" class="kp-so-cart-list">
              ${renderOwnerSelfCartSummaryHtml()}
            </div>
          </div>

          <div class="rp-card-box kp-so-card">
            <div class="kp-so-card-head">
              <span class="rp-form-section-title" style="padding:0;"><i class="fa-solid fa-address-card"></i> Customer Details</span>
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <button type="button" class="btn btn-primary btn-sm" style="min-height:32px; padding:4px 10px; font-size:0.74rem;" onclick="fillOwnerDiningDetails()"><i class="fa-solid fa-utensils"></i> Dining Order</button>
                <button type="button" class="btn btn-outline btn-sm" style="min-height:32px; padding:4px 10px; font-size:0.74rem;" onclick="fillOwnerWalkinDetails()"><i class="fa-solid fa-store"></i> Walk-in</button>
              </div>
            </div>

            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Customer Full Name <span class="req">*</span></label>
                <input type="text" id="ownerSelfName" class="form-input" placeholder="Enter customer full name" required />
              </div>
              <div class="form-group">
                <label class="form-label">Phone Number <span class="req">*</span></label>
                <input type="tel" id="ownerSelfPhone" class="form-input" placeholder="98XXXXXXXX" inputmode="tel" required />
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Delivery Location / Area <span class="req">*</span></label>
              <input type="text" id="ownerSelfAddress" class="form-input" placeholder="e.g. Buspark, Janapath, Biratnagar" required />
            </div>
          </div>

          <div class="rp-card-box kp-so-card">
            <span class="rp-form-section-title" style="padding:0;"><i class="fa-solid fa-wallet"></i> Delivery, Payment &amp; Rider</span>

            <div class="form-group">
              <label class="form-label">Delivery Charge</label>
              <input type="hidden" id="ownerSelfDeliveryFee" value="${ownerSelfDeliveryFeeVal}" />
              <div class="rp-fee-chips" id="ownerSelfFeeChips">
                <button type="button" class="rp-fee-chip ${ownerSelfDeliveryFeeVal === 0 ? 'active' : ''}" data-fee="0" onclick="setOwnerSelfDeliveryFee(0)">
                  <span>Free / Walk-in</span><small>Rs. 0</small>
                </button>
                <button type="button" class="rp-fee-chip ${ownerSelfDeliveryFeeVal === shortFee ? 'active' : ''}" data-fee="${shortFee}" onclick="setOwnerSelfDeliveryFee(${shortFee})">
                  <span>Short Ride</span><small>${formatRs(shortFee)}</small>
                </button>
                <button type="button" class="rp-fee-chip ${ownerSelfDeliveryFeeVal === longFee ? 'active' : ''}" data-fee="${longFee}" onclick="setOwnerSelfDeliveryFee(${longFee})">
                  <span>Long Ride</span><small>${formatRs(longFee)}</small>
                </button>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Payment Method <span class="req">*</span></label>
              <input type="hidden" id="ownerSelfPay" value="${escapeHtml(ownerSelfPayVal)}" />
              <div class="kp-so-pay-grid" id="ownerSelfPayChips">
                ${ownerPayOptions.map(opt => `
                  <button type="button" class="rp-fee-chip kp-so-pay-chip ${ownerSelfPayVal === opt.id ? 'active' : ''}" data-pay="${opt.id}" onclick="setOwnerSelfPay('${opt.id}')">
                    <span><i class="fa-solid ${opt.icon}"></i> ${opt.label}</span>
                  </button>
                `).join('')}
              </div>
            </div>

            <div id="ownerSelfCreditPartyWrap" class="form-group ${isCreditSelected ? '' : 'hidden'}">
              <label class="form-label"><i class="fa-solid fa-address-book" style="color:var(--crimson);"></i> Approved Credit Party (Optional Quick-Fill)</label>
              <select id="ownerSelfCreditPartySel" class="form-select" onchange="applyCreditPartyToSelfOrder(this.value)">
                <option value="">-- Select Approved Credit Party (or type manually above) --</option>
                ${creditParties.filter(p => p.is_active).map(p => `<option value="${p.id}">${escapeHtml(p.full_name)}${p.phone ? ` (${escapeHtml(p.phone)})` : ''}${Number(p.credit_limit || 0) > 0 ? ` · Limit ${formatRs(p.credit_limit)}` : ''}</option>`).join('')}
              </select>
            </div>

            <div id="ownerSelfCreditDueWrap" class="form-group ${isCreditSelected ? '' : 'hidden'}">
              <label class="form-label">Credit Due Date (Optional)</label>
              <input type="date" id="ownerSelfCreditDue" class="form-input" value="${new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)}" />
            </div>

            <div class="form-group">
              <label class="form-label">Delivery / Service Assignment</label>
              <select id="ownerSelfRider" class="form-select" onchange="onOwnerSelfRiderChange(this.value)">
                <option value="__OWNER__">👑 Owner Self Delivery (${escapeHtml(storeSettings.owner_display_name || 'Owner')})</option>
                <option value="__DINING__">🍽️ Dining Order (Khante Pinte Office)</option>
                <option value="">-- Assign Later --</option>
                ${riders.map(r => `<option value="${r.id}">${escapeHtml(r.full_name)} (${r.is_online ? 'Online' : 'Offline'})</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="rp-card-box kp-so-card">
            <span class="rp-form-section-title" style="padding:0;"><i class="fa-solid fa-fire-flame-curved"></i> Kitchen &amp; Delivery Notes</span>

            <div class="form-group">
              <label class="form-label">Kitchen / Cooking Note <span style="font-size:0.72rem; color:var(--text-muted); font-weight:500;">(Printed on KOT)</span></label>
              <div class="chip-row" style="margin-bottom:6px;">
                ${KP_KITCHEN_NOTE_CHIPS.map(tag => `<button type="button" class="chip" onclick="kpToggleKitchenNoteChip('ownerSelfKitchenNote', '${escapeHtml(tag)}', this)">${escapeHtml(tag)}</button>`).join('')}
              </div>
              <input type="text" id="ownerSelfKitchenNote" class="form-input" placeholder="e.g. Extra spicy, hot &amp; crispy, less oil, no onion..." />
            </div>

            <div class="form-group">
              <label class="form-label">Landmark / Delivery Note</label>
              <input type="text" id="ownerSelfNote" class="form-input" placeholder="Landmark, floor, or credit note" />
            </div>
          </div>

          <div class="rp-card-box kp-so-card kp-so-bill-card">
            <div class="kp-so-bill-row">
              <span>Items Subtotal</span>
              <strong id="ownerSelfSubtotalLabel">${formatRs(subtotal)}</strong>
            </div>
            <div class="kp-so-bill-row">
              <span>Delivery Charge</span>
              <strong id="ownerSelfFeeLabel">${formatRs(ownerSelfDeliveryFeeVal)}</strong>
            </div>
            <div class="kp-so-bill-row total">
              <span>Grand Total</span>
              <strong id="ownerSelfTotalLabel">${formatRs(grandTotal)}</strong>
            </div>
            <button type="submit" id="ownerSelfSubmitBtn" class="btn btn-primary rp-submit-btn">
              <i class="fa-solid fa-paper-plane"></i> Place Order · ${formatRs(grandTotal)}
            </button>
          </div>
        </section>

        <!-- MOBILE FLOATING CONTINUE DOCK (Step 1 only) -->
        <div id="ownerSelfMobileDock" class="kp-so-mobile-dock ${selCount > 0 ? '' : 'is-empty'}">
          <div class="kp-so-dock-meta">
            <span id="ownerDockCount">${selCount} item${selCount === 1 ? '' : 's'}</span>
            <strong id="ownerDockTotal">${formatRs(grandTotal)}</strong>
          </div>
          <button type="button" class="btn btn-primary kp-so-dock-cta" onclick="proceedOwnerSelfToDetails()">
            <span>Continue</span> <i class="fa-solid fa-arrow-right"></i>
          </button>
        </div>
      </form>
    `;
  }

  // 7. PAYMENT API KEYS & MERCHANT QR CODES
  else if (ownerTab === 'payments') {
    const orderList = ['esewa', 'khalti', 'fonepay'];
    const meta = {
      esewa: { title: 'eSewa ePay v2', logo: 'assets/payments/esewa.webp', merchantLabel: 'Merchant / Product Code', merchantPh: 'EPAYTEST or live code', publicLabel: 'Merchant Label (Optional)', publicPh: 'Khante Pinte', secretLabel: 'eSewa Secret Key (HMAC-SHA256)' },
      khalti: { title: 'Khalti ePayment v2', logo: 'assets/payments/khalti.webp', merchantLabel: 'Merchant Name (Optional)', merchantPh: 'Khante Pinte', publicLabel: 'Khalti Public Key', publicPh: 'live_public_key_...', secretLabel: 'Khalti Secret Key' },
      fonepay: { title: 'Fonepay (Any Mobile Banking)', logo: 'assets/payments/fonepay.png', merchantLabel: 'Fonepay Merchant Code (PID)', merchantPh: 'Your Fonepay PID', publicLabel: 'Sub-ID (Optional)', publicPh: 'Optional', secretLabel: 'Fonepay Secret Key (HMAC-SHA512)' }
    };
    body.innerHTML = `
      <div class="note-box" style="margin-bottom:14px;">
        <i class="fa-solid fa-shield-halved" style="color:var(--crimson);"></i>
        <strong>2 Ways to Accept Payments (100% Real Verification):</strong><br/>
        • <strong>Mode 1 — Official API Secret Key:</strong> Customer is redirected to official eSewa / Khalti / Fonepay (which shows live QR &amp; wallet login). When paid, our server verifies the gateway API automatically and marks the order <strong>VERIFIED PAID</strong> with Transaction Ref ID.<br/>
        • <strong>Mode 2 — Merchant QR Upload (No API Key Needed):</strong> Upload your Merchant QR image below. Customers scan &amp; pay right in checkout and enter their reference. Order arrives as <strong>VERIFY QR PAYMENT</strong> until you check your phone SMS/app and tap <strong>Confirm Paid</strong>.
      </div>
      <div class="form-grid" style="gap:14px;">
        ${orderList.map(prov => {
          const gw = paymentGateways.find(g => g.provider === prov) || { provider: prov, is_enabled: true, environment: 'sandbox', merchant_id: '', public_key: '', qr_image_url: '', has_secret_key: false, secret_key_masked: '' };
          const m = meta[prov];
          const modeBadge = gw.has_secret_key
            ? `<span class="verify-badge ok"><i class="fa-solid fa-bolt"></i> Auto API Verification Active</span>`
            : (gw.qr_image_url
              ? `<span class="verify-badge ok"><i class="fa-solid fa-qrcode"></i> Static Merchant QR Active</span>`
              : `<span class="verify-badge pending">Not Configured</span>`);
          return `
            <div class="order-card" style="margin:0;">
              <div class="order-head">
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <img src="${m.logo}" alt="${m.title}" class="pay-logo" />
                  <strong>${m.title}</strong>
                  ${modeBadge}
                </div>
                <label style="display:inline-flex; align-items:center; gap:6px; font-size:0.8rem; font-weight:700;"><input type="checkbox" id="gwEnabled_${prov}" ${gw.is_enabled ? 'checked' : ''} /> Enabled</label>
              </div>
              <form onsubmit="ownerSaveGateway(event, '${prov}')" class="form-grid two-col">
                <select id="gwEnv_${prov}" class="form-select"><option value="sandbox" ${gw.environment !== 'live' ? 'selected' : ''}>Sandbox (Test)</option><option value="live" ${gw.environment === 'live' ? 'selected' : ''}>Live (Production)</option></select>
                <input type="text" id="gwMerchant_${prov}" class="form-input" value="${escapeHtml(gw.merchant_id || '')}" placeholder="${m.merchantPh}" />
                <input type="text" id="gwPublic_${prov}" class="form-input" value="${escapeHtml(gw.public_key || '')}" placeholder="${m.publicPh}" />
                <div class="pw-input-wrap">
                  <input type="password" id="gwSecret_${prov}" class="form-input" autocomplete="new-password" placeholder="${gw.has_secret_key ? 'Saved: ' + gw.secret_key_masked : m.secretLabel}" />
                  <button type="button" class="pw-eye-btn" onmousedown="event.preventDefault()" onclick="kpTogglePasswordVisibility('gwSecret_${prov}', this)" title="Show secret" aria-label="Show secret" aria-pressed="false">${KP_EYE_SHOW_SVG}</button>
                </div>

                <!-- Merchant QR Upload -->
                <div style="grid-column:1/-1; background:var(--surface); border:1px solid var(--border); border-radius:var(--radius-sm); padding:10px; display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
                  <div style="display:flex; align-items:center; gap:10px;">
                    ${gw.qr_image_url ? `<img src="${escapeHtml(gw.qr_image_url)}" alt="QR" class="qr-owner-preview" />` : `<div class="qr-owner-preview" style="display:flex; align-items:center; justify-content:center; color:var(--text-muted); font-size:1.5rem;"><i class="fa-solid fa-qrcode"></i></div>`}
                    <div>
                      <strong style="font-size:0.82rem;">Merchant QR Code Image (Optional)</strong>
                      <div style="font-size:0.73rem; color:var(--text-muted);">Shown to customers in checkout if API Secret Key is not set.</div>
                      <input type="file" id="gwQrFile_${prov}" accept="image/*" style="margin-top:6px; font-size:0.76rem;" onchange="ownerUploadGatewayQr('${prov}', this)" />
                    </div>
                  </div>
                  ${gw.qr_image_url ? `<button type="button" class="btn btn-ghost btn-sm" onclick="ownerClearGatewayQr('${prov}')"><i class="fa-solid fa-trash"></i> Remove QR</button>` : ''}
                </div>

                <div style="grid-column:1/-1; display:flex; gap:8px; justify-content:flex-end;">
                  ${gw.has_secret_key ? `<button type="button" class="btn btn-danger btn-sm" onclick="ownerClearGatewaySecret('${prov}')">Clear Secret</button>` : ''}
                  <button type="submit" id="gwSaveBtn_${prov}" class="btn btn-primary btn-sm"><i class="fa-solid fa-floppy-disk"></i> Save ${prov.toUpperCase()}</button>
                </div>
              </form>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }
}

/* ==========================================================================
   OWNER DATABASE MUTATIONS
   ========================================================================== */
async function changeStoreOverride(val) {
  const allowed = ['auto', 'open', 'closed'];
  const next = allowed.includes(val) ? val : 'auto';
  try {
    const res = await callKhanteBusiness({ action: 'owner_update_store_settings', hours_override: next });
    if (!res?.settings) throw new Error('Could not save store hours.');
    storeSettings = res.settings;
    broadcastStoreSettingsUpdate(storeSettings);
    renderOwnerPortal();
    const labelMap = {
      auto: `Auto Schedule (${getStoreScheduleLabels(storeSettings).rangeFull})`,
      open: 'Force Open (Accepting Orders Now)',
      closed: 'Force Closed (Ordering Paused)'
    };
    showToast(`Store hours updated to ${labelMap[next]}.`, 'success', 'Store Hours Updated');
  } catch (err) {
    showToast(err?.message || 'Could not update store hours. Please sign in to Owner Portal.', 'error');
    renderOwnerPortal();
  }
}

async function changeCustomerUiMode(mode) {
  const next = ['v1', 'v2', 'v3'].includes(mode) ? mode : 'v1';
  try {
    const res = await callKhanteBusiness({ action: 'owner_update_store_settings', customer_ui_mode: next });
    if (!res?.settings) throw new Error('Could not switch storefront view.');
    storeSettings = { ...storeSettings, ...res.settings };
    broadcastStoreSettingsUpdate(storeSettings);
    renderOwnerPortal();
    const labelMap = {
      v1: 'Customer Storefront switched to 1st View (Classic UI).',
      v2: 'Customer Storefront switched to 2nd View (Modern App UI)!',
      v3: 'Customer Storefront switched to 3rd View (Maroon Delivery App UI)!'
    };
    showToast(labelMap[next], 'success', 'Storefront View Updated');
  } catch (err) {
    showToast(err?.message || 'Could not switch storefront view. Please sign in to Owner Portal.', 'error');
    renderOwnerPortal();
  }
}

async function changeChristmasTheme(enabled) {
  const next = Boolean(enabled);
  try {
    const res = await callKhanteBusiness({ action: 'owner_update_store_settings', christmas_theme_enabled: next });
    if (!res?.settings) throw new Error('Could not update Winter Theme.');
    storeSettings = res.settings;
    broadcastStoreSettingsUpdate(storeSettings);
    renderOwnerPortal();
    showToast(
      next
        ? 'Christmas Winter Theme is now ON in Customer UI!'
        : 'Christmas Winter Theme turned OFF.',
      'success',
      'Winter Theme Updated'
    );
  } catch (err) {
    showToast(err?.message || 'Could not update Winter Theme. Please sign in to Owner Portal.', 'error');
    renderOwnerPortal();
  }
}

async function updateDeliverySettings(e) {
  e.preventDefault();
  const shortFee = Math.max(0, Number(document.getElementById('setShortFee').value));
  const longFee = Math.max(0, Number(document.getElementById('setLongFee').value));
  const shortKm = Math.max(0.5, Number(document.getElementById('setShortKm').value));
  const { error } = await sb.from('store_settings').update({
    short_delivery_fee: shortFee, long_delivery_fee: longFee, delivery_fee: longFee, short_ride_km: shortKm, updated_at: new Date().toISOString()
  }).eq('id', 1);
  if (error) return showToast(error.message, 'error');
  await loadAllOwnerData();
  renderOwnerPortal();
  showToast(`Delivery fees saved: Short Rs.${shortFee} (≤${shortKm}km), Long Rs.${longFee}.`, 'success');
}

function ownerSetRidePreset(inputId, val) {
  const el = document.getElementById(inputId);
  if (el) el.value = val;
}

function ownerSetZoneChargePreset(val) {
  const el = document.getElementById('zoneAddCharge');
  if (el) el.value = val;
  syncZonePresetButtons();
}

function syncZonePresetButtons() {
  const val = Number(document.getElementById('zoneAddCharge')?.value || 0);
  document.getElementById('zonePreset100')?.classList.toggle('active', val === 100);
  document.getElementById('zonePreset150')?.classList.toggle('active', val === 150);
}

function ownerCaptureZoneGps() {
  if (!isGpsSecureOrigin()) return showToast('GPS requires HTTPS on a live domain (or localhost).', 'info');
  if (!navigator.geolocation) return showToast('GPS unavailable on this browser.', 'error');
  navigator.geolocation.getCurrentPosition(pos => {
    ownerZoneGpsLat = Number(pos.coords.latitude.toFixed(6));
    ownerZoneGpsLng = Number(pos.coords.longitude.toFixed(6));
    const el = document.getElementById('zoneGpsReadout');
    if (el) {
      el.style.display = 'block';
      el.textContent = `GPS pinned: ${ownerZoneGpsLat}, ${ownerZoneGpsLng}`;
    }
    const radEl = document.getElementById('zoneAddRadius');
    if (radEl && !radEl.value) radEl.value = '1.5';
    showToast('Location GPS captured for this delivery area!', 'success');
  }, () => showToast('Location permission denied.', 'error'), { enableHighAccuracy: true });
}

async function ownerAddDeliveryZone(e) {
  e.preventDefault();
  const name = (document.getElementById('zoneAddName')?.value || '').trim();
  const charge = Math.max(0, Math.round(Number(document.getElementById('zoneAddCharge')?.value || 0)));
  const keywords = (document.getElementById('zoneAddKeywords')?.value || '').trim();
  const rawRad = (document.getElementById('zoneAddRadius')?.value || '').trim();
  const radius_km = rawRad && Number(rawRad) > 0 ? Number(rawRad) : null;

  if (!name) return showToast('Enter a location / area name.', 'error');
  const { error } = await sb.from('delivery_zones').insert({
    name,
    charge,
    keywords,
    center_lat: ownerZoneGpsLat,
    center_lng: ownerZoneGpsLng,
    radius_km: ownerZoneGpsLat ? (radius_km || 1.5) : null,
    is_active: true
  });
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('zone_add', 'added', `Delivery Zone: ${name}`, `Charge: ${formatRs(charge)}`);
  ownerZoneGpsLat = null;
  ownerZoneGpsLng = null;
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast(`Added "${name}" delivery charge (${formatRs(charge)}).`, 'success');
}

async function ownerQuickSetZoneCharge(id, charge) {
  const z = deliveryZones.find(x => x.id === id);
  const { error } = await sb.from('delivery_zones').update({ charge: Math.max(0, Math.round(Number(charge))) }).eq('id', id);
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('zone_edit', 'changed', `Delivery Zone: ${z?.name || id}`, `Charge: ${formatRs(z?.charge || 0)} → ${formatRs(charge)}`);
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast(`Location charge updated to ${formatRs(charge)}.`, 'success');
}

async function ownerSaveZoneCharge(id) {
  const z = deliveryZones.find(x => x.id === id);
  const charge = Math.max(0, Math.round(Number(document.getElementById(`zoneFee_${id}`)?.value || 0)));
  const { error } = await sb.from('delivery_zones').update({ charge }).eq('id', id);
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('zone_edit', 'changed', `Delivery Zone: ${z?.name || id}`, `Charge: ${formatRs(z?.charge || 0)} → ${formatRs(charge)}`);
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast(`Location charge saved (${formatRs(charge)}).`, 'success');
}

async function ownerToggleZoneActive(id, isActive) {
  const z = deliveryZones.find(x => x.id === id);
  const { error } = await sb.from('delivery_zones').update({ is_active: isActive }).eq('id', id);
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('zone_toggle', 'changed', `Delivery Zone: ${z?.name || id}`, isActive ? 'Enabled delivery zone' : 'Paused delivery zone');
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast(isActive ? 'Delivery location enabled.' : 'Delivery location paused.', 'info');
}

async function ownerDeleteDeliveryZone(id, name) {
  if (!confirm(`Delete delivery location "${name}"?`)) return;
  const { error } = await sb.from('delivery_zones').delete().eq('id', id);
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('zone_delete', 'deleted', `Delivery Zone: ${name}`, 'Deleted delivery zone');
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast(`Removed "${name}".`, 'info');
}

function ownerSetKitchenGps() {
  if (!isGpsSecureOrigin()) return showToast('GPS requires HTTPS on a live public domain (or localhost).', 'info');
  if (!navigator.geolocation) return showToast('GPS unavailable on this browser.', 'error');
  navigator.geolocation.getCurrentPosition(async pos => {
    const lat = Number(pos.coords.latitude.toFixed(6));
    const lng = Number(pos.coords.longitude.toFixed(6));
    const { error } = await sb.from('store_settings').update({ kitchen_lat: lat, kitchen_lng: lng, updated_at: new Date().toISOString() }).eq('id', 1);
    if (error) return showToast(error.message, 'error');
    storeSettings.kitchen_lat = lat;
    storeSettings.kitchen_lng = lng;
    showToast(`Kitchen GPS saved (${lat}, ${lng}) for Short/Long ride distance calculation!`, 'success');
  }, () => showToast('Location permission denied.', 'error'), { enableHighAccuracy: true });
}

async function ownerAssignRider(orderId, riderId) {
  const order = orders.find(o => o.id === orderId);
  const ownerDisplayName = storeSettings.owner_display_name || currentUser?.user_metadata?.full_name || 'Owner';
  const isDiningSel = riderId === '__DINING__';
  const isOwnerDelivery = riderId === '__OWNER__';
  const wasDining = isDiningOrder(order);

  const nextStatus = isDiningSel
    ? (order && ['placed', 'confirmed'].includes(order.status) ? 'preparing' : order?.status)
    : ((isOwnerDelivery || riderId) && order && ['placed', 'confirmed', 'preparing'].includes(order.status)
        ? (isOwnerDelivery ? 'out_for_delivery' : 'assigned')
        : order?.status);

  const patch = {
    rider_id: (isOwnerDelivery || isDiningSel) ? null : (riderId || null),
    delivered_by_owner: isOwnerDelivery,
    delivered_by_name: isDiningSel ? 'Dining — Khante Pinte Office' : (isOwnerDelivery ? ownerDisplayName : null),
    status: nextStatus,
    updated_at: new Date().toISOString()
  };

  if (isDiningSel) {
    patch.delivery_ride_type = 'dining';
    patch.delivery_fee = 0;
    patch.eta = 'Dining — Khante Pinte Office';
    if (order) {
      patch.total = Math.max(0, Number(order.subtotal || 0) - Number(order.discount || 0) + Number(order.rider_tip || 0));
      if (!String(order.location_address || '').trim()) {
        patch.location_address = 'Dining — Khante Pinte Office';
      }
    }
  } else if (wasDining) {
    const fee = Number(order?.delivery_fee || 0);
    patch.delivery_ride_type = fee >= Number(storeSettings.long_delivery_fee ?? 150) ? 'long' : 'short';
    patch.eta = '30-40 mins';
  }

  patchLocalOrder(orderId, patch);
  renderOwnerPortal();
  const { error } = await sb.from('orders').update(patch).eq('id', orderId);
  if (error) {
    await refreshOwnerOrdersOnly(false);
    renderOwnerPortal();
    return showToast(error.message, 'error');
  }
  const assignedLabel = isDiningSel
    ? 'Dining Order (Khante Pinte Office)'
    : isOwnerDelivery
      ? `Owner Self Delivery (${ownerDisplayName})`
      : (riderId ? (riders.find(r => r.id === riderId)?.full_name || 'Rider') : 'Unassigned');
  logOwnerActivity('order_assign', 'changed', `Order ${order?.order_code || orderId}`, `Assigned to: ${assignedLabel}`);
  showToast(
    isDiningSel
      ? 'Set to Dining Order (Khante Pinte Office) — Rs. 0 delivery!'
      : isOwnerDelivery
        ? `Assigned to Owner Self Delivery (${ownerDisplayName})!`
        : (riderId ? 'Rider assigned!' : 'Assignment cleared.'),
    'success'
  );
}

function ownerHandleStatusSelect(orderId, newStatus) {
  if (newStatus === 'cancelled') {
    openOwnerCancelModal(orderId);
    return;
  }
  ownerUpdateOrderStatus(orderId, newStatus);
}

const OWNER_CANCEL_PRESETS = [
  'Item out of stock',
  'Customer requested cancellation',
  'Unreachable phone number',
  'Outside delivery area',
  'Kitchen busy / closed'
];
let pendingCancelOrderId = '';

function ensureOwnerCancelModal() {
  let m = document.getElementById('ownerCancelModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'ownerCancelModal';
  m.className = 'modal-backdrop';
  m.style.zIndex = '115';
  m.setAttribute('onclick', "if(event.target===this) closeOwnerCancelModal()");
  m.innerHTML = `
    <div class="modal-sheet" style="max-width:440px;">
      <div class="sheet-handle"></div>
      <div class="modal-head">
        <h3 class="modal-title"><i class="fa-solid fa-ban" style="color:var(--closed);"></i> CANCEL ORDER</h3>
        <button type="button" class="close-btn" onclick="closeOwnerCancelModal()" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div id="ownerCancelModalBody"></div>
    </div>
  `;
  document.body.appendChild(m);
  return m;
}

function openOwnerCancelModal(orderId) {
  const o = orders.find(x => x.id === orderId);
  if (!o) return;
  pendingCancelOrderId = orderId;
  ensureOwnerCancelModal();
  const body = document.getElementById('ownerCancelModalBody');
  if (!body) return;
  body.innerHTML = `
    <div class="form-grid">
      <div class="note-box" style="border-left-color:var(--closed);">
        Cancelling order <strong>${escapeHtml(formatOrderTitleCode(o, orders))}</strong> for <strong>${escapeHtml(o.customer_name)}</strong> (${formatRs(o.total)}).
      </div>
      <div>
        <label class="form-label" style="margin-bottom:6px;">Quick Reason (Optional)</label>
        <div class="chip-row">
          ${OWNER_CANCEL_PRESETS.map(txt => `
            <button type="button" class="chip" onclick="document.getElementById('ownerCancelNoteIn').value='${escapeHtml(txt)}'">${escapeHtml(txt)}</button>
          `).join('')}
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Optional Cancellation Note (visible to customer)</label>
        <textarea id="ownerCancelNoteIn" class="form-textarea" rows="3" maxlength="300" placeholder="Add an optional note explaining why this order was cancelled (or leave blank)...">${escapeHtml(o.cancel_reason || '')}</textarea>
      </div>
      <div style="display:flex; gap:8px;">
        <button type="button" class="btn btn-ghost btn-block" onclick="closeOwnerCancelModal()">Back</button>
        <button type="button" id="ownerConfirmCancelBtn" class="btn btn-danger btn-block" onclick="confirmOwnerCancelOrder()">
          <i class="fa-solid fa-ban"></i> Confirm Cancel
        </button>
      </div>
    </div>
  `;
  openModal('ownerCancelModal');
}

function closeOwnerCancelModal() {
  if (pendingCancelOrderId) {
    const o = orders.find(x => x.id === pendingCancelOrderId);
    const sel = document.getElementById(`ordStatusSel_${pendingCancelOrderId}`);
    if (sel && o) sel.value = o.status;
  }
  pendingCancelOrderId = '';
  closeModal('ownerCancelModal');
}

async function confirmOwnerCancelOrder() {
  const orderId = pendingCancelOrderId;
  if (!orderId) return;
  const existing = orders.find(o => o.id === orderId);
  const wasAwardedPts = existing?.reward_points_awarded ? Number(existing.reward_points_earned || 0) : 0;
  const reason = (document.getElementById('ownerCancelNoteIn')?.value || '').trim().slice(0, 300);
  const btn = document.getElementById('ownerConfirmCancelBtn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-inline"></span> Cancelling...';
  }
  const nowIso = new Date().toISOString();
  const patch = {
    status: 'cancelled',
    eta: 'Cancelled',
    cancel_reason: reason,
    cancelled_at: nowIso,
    updated_at: nowIso
  };
  if (existing?.payment_method === 'cod') {
    patch.payment_paid = false;
    patch.payment_status = 'cancelled';
  }
  const { error } = await sb.from('orders').update(patch).eq('id', orderId);
  if (error) {
    showToast(error.message, 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-ban"></i> Confirm Cancel'; }
    return;
  }
  patchLocalOrder(orderId, patch);
  pendingCancelOrderId = '';
  closeModal('ownerCancelModal');
  renderOwnerPortal();
  logOwnerActivity('order_decline', 'declined', `Order ${existing?.order_code || orderId} (${existing?.customer_name || ''})`, reason ? `Declined / Cancelled order — Note: ${reason}` : 'Declined / Cancelled order');
  const ptsNote = wasAwardedPts > 0 ? ` • ${formatPoints(wasAwardedPts)} reward pts reversed` : '';
  showToast(reason ? `Order cancelled ("${reason}")${ptsNote}.` : `Order cancelled${ptsNote}.`, 'info', 'Order Cancelled');
}

async function ownerUpdateOrderStatus(orderId, newStatus) {
  const existing = orders.find(o => o.id === orderId);
  const isUnpaidCredit = existing && String(existing.credit_type || 'none') !== 'none' && existing.credit_status !== 'paid';
  const wasAwardedPts = (existing?.reward_points_awarded && newStatus !== 'delivered')
    ? Number(existing.reward_points_earned || 0)
    : 0;
  const patch = { status: newStatus, updated_at: new Date().toISOString() };
  if (newStatus === 'out_for_delivery') patch.eta = '10–15 mins';
  if (newStatus === 'delivered') {
    patch.eta = 'Delivered';
    if (!isUnpaidCredit) {
      patch.payment_paid = true;
      patch.payment_status = 'verified';
    }
  } else if (existing?.status === 'delivered') {
    patch.eta = newStatus === 'out_for_delivery' ? '10–15 mins' : '25–35 mins';
    if (existing.payment_method === 'cod') {
      patch.payment_paid = false;
      patch.payment_status = 'unpaid';
    }
  }
  patchLocalOrder(orderId, patch);
  renderOwnerPortal();
  const { error } = await sb.from('orders').update(patch).eq('id', orderId);
  if (error) {
    await refreshOwnerOrdersOnly(false);
    renderOwnerPortal();
    return showToast(error.message, 'error');
  }
  if (newStatus === 'delivered' && !isUnpaidCredit) {
    // Non-blocking background reward points award so UI responds instantaneously
    callKhanteApi({ action: 'award_order_reward_points', order_id: orderId }).catch(() => {});
  }
  const verbVal = newStatus === 'confirmed' ? 'accepted' : 'changed';
  logOwnerActivity(
    newStatus === 'confirmed' ? 'order_accept' : 'order_status',
    verbVal,
    `Order ${existing?.order_code || orderId} (${existing?.customer_name || ''})`,
    `Status changed: ${existing?.status || '-'} → ${newStatus}`
  );
  showToast(
    wasAwardedPts > 0
      ? `Order status updated (${formatPoints(wasAwardedPts)} reward pts reversed).`
      : 'Order status updated.',
    'success'
  );
}

function ownerAddRewardTierRow() {
  if (!Array.isArray(window._ownerDraftTiers)) window._ownerDraftTiers = [...DEFAULT_REWARD_TIERS];
  const last = window._ownerDraftTiers[window._ownerDraftTiers.length - 1];
  const nextMin = last ? Number(last.max || 150) : 0;
  window._ownerDraftTiers.push({
    name: `VIP ${window._ownerDraftTiers.length + 1}`,
    min: nextMin,
    max: nextMin + 25,
    discount_pct: 10,
    free_delivery: false,
    icon: 'fa-crown',
    color: '#772728',
    perk: 'Special VIP Discount'
  });
  renderOwnerTabBody();
}

function ownerRemoveRewardTierRow(idx) {
  if (!Array.isArray(window._ownerDraftTiers) || window._ownerDraftTiers.length <= 1) {
    return showToast('At least 1 reward tier must remain.', 'error');
  }
  window._ownerDraftTiers.splice(idx, 1);
  renderOwnerTabBody();
}

function ownerResetRewardTiers() {
  window._ownerDraftTiers = DEFAULT_REWARD_TIERS.map(t => ({ ...t }));
  renderOwnerTabBody();
  showToast('Reset to default 7 tiers. Click Save to apply.', 'info');
}

async function ownerSaveRewardSystem(e) {
  e.preventDefault();
  const rewards_enabled = Boolean(document.getElementById('rwEnabled')?.checked);
  const reward_spend_per_point = Math.max(1, Number(document.getElementById('rwSpendPerPt').value || 500));
  const reward_points_per_spend = Math.max(0.01, Number(document.getElementById('rwPtsPerSpend').value || 1));
  const reward_point_value = Math.max(0, Number(document.getElementById('rwPtValue').value || 10));
  const reward_tiers = (window._ownerDraftTiers || DEFAULT_REWARD_TIERS).map(t => ({ ...t }));

  const { error } = await sb.from('store_settings').update({
    rewards_enabled,
    reward_spend_per_point,
    reward_points_per_spend,
    reward_point_value,
    reward_tiers,
    updated_at: new Date().toISOString()
  }).eq('id', 1);
  if (error) return showToast(error.message, 'error');
  window._ownerDraftTiers = null;
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast('Reward Points & Loyalty Tiers saved!', 'success');
}

async function ownerCreateRider(e) {
  e.preventDefault();
  const btn = document.getElementById('createRiderBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-inline"></span> Creating...';
  try {
    const res = await callKhanteApi({
      action: 'create_rider',
      full_name: document.getElementById('newRiderName').value.trim(),
      email: document.getElementById('newRiderEmail').value.trim().toLowerCase(),
      phone: document.getElementById('newRiderPhone').value.trim(),
      password: document.getElementById('newRiderPassword').value,
      vehicle: document.getElementById('newRiderVehicle').value.trim(),
      zone: document.getElementById('newRiderZone').value.trim(),
      pay_type: document.getElementById('newRiderPayType').value,
      monthly_salary: Number(document.getElementById('newRiderSalary').value || 0),
      per_delivery_rate: Number(document.getElementById('newRiderDropRate').value || 50),
      monthly_sales_target: Number(document.getElementById('newRiderTarget').value || 300000),
      commission_rate: Number(document.getElementById('newRiderCommPct').value || 2),
      send_otp: false
    });
    lastRiderOtpNote = `Rider ${res.rider.full_name} created and ready to sign in on Rider App.`;
    await loadAllOwnerData();
    renderOwnerPortal();
    showToast(`Rider ${res.rider.full_name} created.`, 'success');
  } catch (err) {
    showToast(err.message || 'Could not create rider.', 'error');
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-user-plus"></i> Create Rider Profile';
  }
}

function ensureEditRiderPayrollModal() {
  let m = document.getElementById('ownerEditRiderPayrollModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'ownerEditRiderPayrollModal';
  m.className = 'modal-backdrop';
  m.style.zIndex = '116';
  m.setAttribute('onclick', "if(event.target===this) closeModal('ownerEditRiderPayrollModal')");
  m.innerHTML = `
    <div class="modal-sheet" style="max-width:480px;">
      <div class="sheet-handle"></div>
      <div class="modal-head">
        <h3 class="modal-title"><i class="fa-solid fa-sliders" style="color:var(--crimson);"></i> Edit Salary, Commission &amp; Payable</h3>
        <button type="button" class="close-btn" onclick="closeModal('ownerEditRiderPayrollModal')" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div id="ownerEditRiderPayrollBody"></div>
    </div>
  `;
  document.body.appendChild(m);
  return m;
}

function openEditRiderPayrollModal(riderId) {
  if (!requirePrimaryOwnerUi('edit rider salary, commission, or payable amount')) return;
  const r = riders.find(x => x.id === riderId);
  if (!r) return;
  ensureEditRiderPayrollModal();
  const pay = computeRiderMonthlyPayroll(r, orders);
  const body = document.getElementById('ownerEditRiderPayrollBody');
  if (!body) return;

  body.innerHTML = `
    <form onsubmit="submitEditRiderPayroll(event, '${r.id}')" class="form-grid">
      <div class="note-box" style="margin:0; font-size:0.78rem;">
        <strong>${escapeHtml(r.full_name)}</strong> · Current cycle: <strong>${pay.deliveriesCount} drops</strong> · Sales: <strong>${formatRs(pay.cycleSales)}</strong> · Auto calculated payable: <strong id="epAutoPreview">${formatRs(pay.calculatedPayout)}</strong>
      </div>

      <div class="form-group">
        <label class="form-label">Pay Model</label>
        <select id="epPayType" class="form-select" onchange="previewEditRiderPayroll('${r.id}')">
          <option value="salary_commission" ${(r.pay_type || 'salary_commission') === 'salary_commission' ? 'selected' : ''}>Salary + Sales Target Commission</option>
          <option value="salary" ${r.pay_type === 'salary' ? 'selected' : ''}>Salary Only</option>
          <option value="commission" ${r.pay_type === 'commission' ? 'selected' : ''}>Commission Only (Per-Drop + Bonus)</option>
        </select>
      </div>

      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Monthly Salary (Rs.)</label>
          <input type="number" id="epSalary" class="form-input" value="${r.monthly_salary ?? 15000}" min="0" oninput="previewEditRiderPayroll('${r.id}')" />
        </div>
        <div class="form-group">
          <label class="form-label">Per-Drop Commission (Rs.)</label>
          <input type="number" id="epDropRate" class="form-input" value="${r.per_delivery_rate ?? 50}" min="0" oninput="previewEditRiderPayroll('${r.id}')" />
        </div>
      </div>

      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Sales Target (Rs.)</label>
          <input type="number" id="epSalesTarget" class="form-input" value="${r.monthly_sales_target ?? 300000}" min="0" oninput="previewEditRiderPayroll('${r.id}')" />
        </div>
        <div class="form-group">
          <label class="form-label">Target Commission (%)</label>
          <input type="number" id="epCommRate" class="form-input" value="${r.commission_rate ?? 2}" step="0.5" min="0" oninput="previewEditRiderPayroll('${r.id}')" />
        </div>
      </div>

      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Bonus / Advance Adj. (± Rs.)</label>
          <input type="number" id="epAdjustment" class="form-input" value="${r.payable_adjustment ?? 0}" placeholder="e.g. 500 or -1000" oninput="previewEditRiderPayroll('${r.id}')" />
        </div>
        <div class="form-group">
          <label class="form-label">Custom Payable Override (Rs.)</label>
          <div style="display:flex; gap:6px;">
            <input type="number" id="epCustomPayable" class="form-input" value="${r.custom_payable_amount !== null && r.custom_payable_amount !== undefined ? r.custom_payable_amount : ''}" min="0" placeholder="Auto" oninput="previewEditRiderPayroll('${r.id}')" />
            <button type="button" class="btn btn-ghost btn-sm" onclick="document.getElementById('epCustomPayable').value=''; previewEditRiderPayroll('${r.id}')" title="Use auto calculation">Auto</button>
          </div>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">Payable Note (Visible to Rider)</label>
        <input type="text" id="epPayableNote" class="form-input" maxlength="200" value="${escapeHtml(r.payable_note || '')}" placeholder="e.g. Includes festival bonus / Advance deducted" />
      </div>

      <div class="payroll-metric highlight" style="flex-direction:row; align-items:center; justify-content:space-between; padding:11px 13px;">
        <span style="font-size:0.8rem;">Live Net Payable Shown to Rider</span>
        <strong id="epFinalPreview" style="font-size:1.08rem;">${formatRs(pay.totalPayout)}</strong>
      </div>

      <div style="display:flex; gap:8px;">
        <button type="button" class="btn btn-ghost btn-block" onclick="closeModal('ownerEditRiderPayrollModal')">Cancel</button>
        <button type="submit" id="epSaveBtn" class="btn btn-primary btn-block"><i class="fa-solid fa-check"></i> Save Changes</button>
      </div>
    </form>
  `;
  openModal('ownerEditRiderPayrollModal');
}

function previewEditRiderPayroll(riderId) {
  const r = riders.find(x => x.id === riderId);
  if (!r) return;
  const customRaw = (document.getElementById('epCustomPayable')?.value ?? '').trim();
  const simulated = {
    ...r,
    pay_type: document.getElementById('epPayType')?.value || r.pay_type,
    monthly_salary: Math.max(0, Number(document.getElementById('epSalary')?.value || 0)),
    per_delivery_rate: Math.max(0, Number(document.getElementById('epDropRate')?.value || 0)),
    monthly_sales_target: Math.max(0, Number(document.getElementById('epSalesTarget')?.value || 0)),
    commission_rate: Math.max(0, Number(document.getElementById('epCommRate')?.value || 0)),
    payable_adjustment: Math.round(Number(document.getElementById('epAdjustment')?.value || 0)),
    custom_payable_amount: customRaw === '' ? null : Math.max(0, Math.round(Number(customRaw) || 0))
  };
  const nextPay = computeRiderMonthlyPayroll(simulated, orders);
  const autoEl = document.getElementById('epAutoPreview');
  const finEl = document.getElementById('epFinalPreview');
  if (autoEl) autoEl.textContent = formatRs(nextPay.calculatedPayout);
  if (finEl) finEl.textContent = formatRs(nextPay.totalPayout);
}

async function submitEditRiderPayroll(e, riderId) {
  e.preventDefault();
  const btn = document.getElementById('epSaveBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Saving...'; }
  try {
    const customRaw = (document.getElementById('epCustomPayable')?.value ?? '').trim();
    const patch = {
      pay_type: document.getElementById('epPayType').value,
      monthly_salary: Math.max(0, Math.round(Number(document.getElementById('epSalary').value || 0))),
      per_delivery_rate: Math.max(0, Math.round(Number(document.getElementById('epDropRate').value || 0))),
      monthly_sales_target: Math.max(0, Math.round(Number(document.getElementById('epSalesTarget').value || 0))),
      commission_rate: Math.max(0, Number(document.getElementById('epCommRate').value || 0)),
      payable_adjustment: Math.round(Number(document.getElementById('epAdjustment').value || 0)),
      custom_payable_amount: customRaw === '' ? null : Math.max(0, Math.round(Number(customRaw) || 0)),
      payable_note: (document.getElementById('epPayableNote')?.value || '').trim().slice(0, 200),
      updated_at: new Date().toISOString()
    };
    const { error } = await sb.from('riders').update(patch).eq('id', riderId);
    if (error) throw error;
    patchLocalRider(riderId, patch);
    const rObj = riders.find(x => x.id === riderId);
    logOwnerActivity('rider_payroll_edit', 'changed', `Rider: ${rObj?.full_name || riderId}`, `Salary Rs.${patch.monthly_salary}, Target Rs.${patch.monthly_sales_target}, Comm ${patch.commission_rate}%${patch.custom_payable_amount !== null ? `, Custom Payable Rs.${patch.custom_payable_amount}` : ''}`);
    closeModal('ownerEditRiderPayrollModal');
    renderOwnerPortal();
    showToast('Rider salary, commission & payable amount updated.', 'success');
  } catch (err) {
    showToast(err.message || 'Could not update rider payroll.', 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-check"></i> Save Changes'; }
  }
}

function ensureEditOrderSaleModal() {
  let m = document.getElementById('ownerEditSaleModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'ownerEditSaleModal';
  m.className = 'modal-backdrop';
  m.style.zIndex = '116';
  m.setAttribute('onclick', "if(event.target===this) closeModal('ownerEditSaleModal')");
  m.innerHTML = `
    <div class="modal-sheet" style="max-width:440px;">
      <div class="sheet-handle"></div>
      <div class="modal-head">
        <h3 class="modal-title"><i class="fa-solid fa-pen-to-square" style="color:var(--crimson);"></i> Edit Sale Amount</h3>
        <button type="button" class="close-btn" onclick="closeModal('ownerEditSaleModal')" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div id="ownerEditSaleBody"></div>
    </div>
  `;
  document.body.appendChild(m);
  return m;
}

function openEditOrderSaleModal(orderId) {
  const o = orders.find(x => x.id === orderId);
  if (!o) return;
  ensureEditOrderSaleModal();
  const body = document.getElementById('ownerEditSaleBody');
  if (!body) return;

  body.innerHTML = `
    <form onsubmit="submitEditOrderSale(event, '${o.id}')" class="form-grid">
      <div class="note-box" style="margin:0; font-size:0.78rem;">
        <strong>${escapeHtml(formatOrderTitleCode(o, orders))}</strong> · ${escapeHtml(o.customer_name)} · ${(o.items || []).map(i => `${i.qty}× ${escapeHtml(i.name)}`).join(', ')}
      </div>

      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Items Subtotal (Rs.)</label>
          <input type="number" id="esSubtotal" class="form-input" value="${Number(o.subtotal || 0)}" min="0" oninput="recalcEditSaleTotal()" required />
        </div>
        <div class="form-group">
          <label class="form-label">Delivery Fee (Rs.)</label>
          <input type="number" id="esDelivery" class="form-input" value="${Number(o.delivery_fee || 0)}" min="0" oninput="recalcEditSaleTotal()" required />
        </div>
      </div>

      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Discount (Rs.)</label>
          <input type="number" id="esDiscount" class="form-input" value="${Number(o.discount || 0)}" min="0" oninput="recalcEditSaleTotal()" required />
        </div>
        <div class="form-group">
          <label class="form-label">Rider Tip (Rs.)</label>
          <input type="number" id="esTip" class="form-input" value="${Number(o.rider_tip || 0)}" min="0" oninput="recalcEditSaleTotal()" required />
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">Final Sale Total (Rs.) <span class="req">*</span></label>
        <input type="number" id="esTotal" class="form-input" value="${Number(o.total || 0)}" min="0" required />
      </div>

      <div style="display:flex; gap:8px;">
        <button type="button" class="btn btn-ghost btn-block" onclick="closeModal('ownerEditSaleModal')">Cancel</button>
        <button type="submit" id="esSaveBtn" class="btn btn-primary btn-block"><i class="fa-solid fa-check"></i> Save Sale</button>
      </div>
    </form>
  `;
  openModal('ownerEditSaleModal');
}

function recalcEditSaleTotal() {
  const sub = Math.max(0, Number(document.getElementById('esSubtotal')?.value || 0));
  const del = Math.max(0, Number(document.getElementById('esDelivery')?.value || 0));
  const disc = Math.max(0, Number(document.getElementById('esDiscount')?.value || 0));
  const tip = Math.max(0, Number(document.getElementById('esTip')?.value || 0));
  const totEl = document.getElementById('esTotal');
  if (totEl) totEl.value = String(Math.max(0, Math.round(sub + del - disc + tip)));
}

async function submitEditOrderSale(e, orderId) {
  e.preventDefault();
  const btn = document.getElementById('esSaveBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Saving...'; }
  try {
    const subtotal = Math.max(0, Math.round(Number(document.getElementById('esSubtotal').value || 0)));
    const delivery_fee = Math.max(0, Math.round(Number(document.getElementById('esDelivery').value || 0)));
    const discount = Math.max(0, Math.round(Number(document.getElementById('esDiscount').value || 0)));
    const rider_tip = Math.max(0, Math.round(Number(document.getElementById('esTip').value || 0)));
    const total = Math.max(0, Math.round(Number(document.getElementById('esTotal').value || 0)));
    const patch = {
      subtotal,
      delivery_fee,
      discount,
      rider_tip,
      total,
      updated_at: new Date().toISOString()
    };
    const { error } = await sb.from('orders').update(patch).eq('id', orderId);
    if (error) throw error;
    const prevOrd = orders.find(x => x.id === orderId);
    patchLocalOrder(orderId, patch);
    logOwnerActivity('sale_edit', 'changed', `Order ${prevOrd?.order_code || orderId}`, `Sale Total: ${formatRs(prevOrd?.total || 0)} → ${formatRs(total)} (Sub ${formatRs(subtotal)}, Del ${formatRs(delivery_fee)}, Disc ${formatRs(discount)})`);
    closeModal('ownerEditSaleModal');
    renderOwnerPortal();
    showToast(`Sale updated to ${formatRs(total)}.`, 'success');
  } catch (err) {
    showToast(err.message || 'Could not update sale.', 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-check"></i> Save Sale'; }
  }
}

async function ownerSaveRiderPayroll(riderId) {
  openEditRiderPayrollModal(riderId);
}

function ensureRiderPayModal() {
  let m = document.getElementById('ownerRiderPayModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'ownerRiderPayModal';
  m.className = 'modal-backdrop';
  m.style.zIndex = '115';
  m.setAttribute('onclick', "if(event.target===this) closeModal('ownerRiderPayModal')");
  m.innerHTML = `
    <div class="modal-sheet" style="max-width:460px;">
      <div class="sheet-handle"></div>
      <div class="modal-head">
        <h3 class="modal-title"><i class="fa-solid fa-money-check-dollar" style="color:var(--open);"></i> MARK RIDER PAID</h3>
        <button type="button" class="close-btn" onclick="closeModal('ownerRiderPayModal')" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div id="ownerRiderPayModalBody"></div>
    </div>
  `;
  document.body.appendChild(m);
  return m;
}

function openMarkRiderPaidModal(riderId) {
  const r = riders.find(x => x.id === riderId);
  if (!r) return;
  ensureRiderPayModal();
  const pay = computeRiderMonthlyPayroll(r, orders);
  const payLabels = { salary: 'Salary Based', commission: 'Commission Based', salary_commission: 'Salary + Commission' };
  const body = document.getElementById('ownerRiderPayModalBody');
  if (!body) return;

  body.innerHTML = `
    <form onsubmit="submitMarkRiderPaid(event, '${r.id}')" class="form-grid">
      <div class="payroll-cycle-box" style="margin:0;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
          <strong>${escapeHtml(r.full_name)}</strong>
          <span class="pay-type-pill">${payLabels[pay.payType] || pay.payType}</span>
        </div>
        <div style="font-size:0.76rem; color:var(--text-muted); margin-bottom:8px;">
          Cycle: <strong>${formatShortDate(pay.cycleStartIso)}</strong> → <strong>Today</strong> (${pay.cycleDays} days • ${pay.deliveriesCount} unpaid deliveries)
        </div>
        <div class="sum-row"><span>Unpaid Eligible Sales (Excl. Rider Credit)</span><span>${formatRs(pay.cycleSales)}</span></div>
        ${pay.baseSalary > 0 ? `<div class="sum-row"><span>Base Monthly Salary</span><span>${formatRs(pay.baseSalary)}</span></div>` : ''}
        ${pay.payType === 'commission' ? `<div class="sum-row"><span>Per-Drop Pay (${pay.deliveriesCount} × Rs. ${pay.perDeliveryRate})</span><span>${formatRs(pay.perDropPay)}</span></div>` : ''}
        <div class="sum-row"><span>Target Commission Bonus (${pay.commRate}%)</span><span>${formatRs(pay.commissionBonus)}</span></div>
        <div class="sum-row"><span>Customer Tips (100% to Rider)</span><span>${formatRs(pay.monthlyTips)}</span></div>
        ${pay.payableAdjustment !== 0 ? `<div class="sum-row"><span>Owner Adjustment</span><span style="color:${pay.payableAdjustment > 0 ? 'var(--open-text)' : 'var(--closed)'};">${pay.payableAdjustment > 0 ? '+' : ''}${formatRs(pay.payableAdjustment)}</span></div>` : ''}
        ${pay.overdueCreditDeduction > 0 ? `<div class="sum-row" style="color:var(--closed); font-weight:700;"><span>Overdue Rider Credit Deduction (${pay.overdueRiderCreditsCount} orders)</span><span>- ${formatRs(pay.overdueCreditDeduction)}</span></div>` : ''}
        <div class="sum-row total"><span>Net Payable ${pay.hasCustomPayable ? '(Owner Edited)' : ''}</span><span>${formatRs(pay.totalPayout)}</span></div>
      </div>

      <div class="form-group">
        <label class="form-label">Final Amount Paid (Rs.) <span class="req">*</span></label>
        <input type="number" id="riderPayAmountIn" class="form-input" value="${pay.totalPayout}" min="0" required />
      </div>

      <div class="form-group">
        <label class="form-label">Optional Payout Note</label>
        <input type="text" id="riderPayNoteIn" class="form-input" maxlength="250" value="${escapeHtml(pay.payableNote || '')}" placeholder="e.g. Paid via eSewa / Cash handed over / Full settlement" />
      </div>

      <div class="note-box" style="border-left-color:var(--open); font-size:0.76rem;">
        <i class="fa-solid fa-rotate"></i> Confirming marks this cycle <strong>PAID</strong>, saves a receipt in history, and starts a <strong>new 0-delivery salary/commission journey</strong> for ${escapeHtml(r.full_name)}.
      </div>

      <div style="display:flex; gap:8px;">
        <button type="button" class="btn btn-ghost btn-block" onclick="closeModal('ownerRiderPayModal')">Cancel</button>
        <button type="submit" id="confirmRiderPaidBtn" class="btn btn-success btn-block">
          <i class="fa-solid fa-circle-check"></i> Confirm Paid &amp; Reset Cycle
        </button>
      </div>
    </form>
  `;
  openModal('ownerRiderPayModal');
}

async function submitMarkRiderPaid(e, riderId) {
  e.preventDefault();
  const amt = Number(document.getElementById('riderPayAmountIn')?.value || 0);
  const note = (document.getElementById('riderPayNoteIn')?.value || '').trim();
  const btn = document.getElementById('confirmRiderPaidBtn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-inline"></span> Settling...';
  }
  try {
    const res = await callKhanteBusiness({
      action: 'owner_mark_rider_paid_v2',
      rider_id: riderId,
      custom_total_paid: amt,
      note
    });
    closeModal('ownerRiderPayModal');
    if (res?.rider) patchLocalRider(riderId, res.rider);
    if (res?.payout) riderPayouts.unshift(res.payout);
    await Promise.all([refreshOwnerOrdersOnly(false), refreshOwnerRidersOnly()]);
    renderOwnerPortal();
    const dedTxt = Number(res.credit_deduction || 0) > 0 ? ` (Deducted ${formatRs(res.credit_deduction)} overdue rider credit)` : '';
    showToast(`Marked PAID (${formatRs(res.payout?.total_paid ?? amt)})${dedTxt}. New cycle started!`, 'success', 'Rider Paid');
  } catch (err) {
    showToast(err.message || 'Could not settle rider payout.', 'error');
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-circle-check"></i> Confirm Paid &amp; Reset Cycle';
    }
  }
}

async function ownerToggleRiderOnline(id, online) {
  if (!requirePrimaryOwnerUi('change rider online status')) return;
  patchLocalRider(id, { is_online: online });
  renderOwnerPortal();
  const { error } = await sb.from('riders').update({ is_online: online }).eq('id', id);
  if (error) {
    await refreshOwnerRidersOnly();
    renderOwnerPortal();
    return showToast(error.message, 'error');
  }
  const rObj = riders.find(x => x.id === id);
  logOwnerActivity('rider_status', 'changed', `Rider: ${rObj?.full_name || id}`, `Set ${online ? 'Online' : 'Offline'}`);
}

async function ownerDeleteRider(id) {
  if (!requirePrimaryOwnerUi('delete a rider')) return;
  const rObj = riders.find(x => x.id === id);
  if (!confirm(`Delete rider profile ${rObj?.full_name || ''}?`)) return;
  const { error } = await sb.from('riders').delete().eq('id', id);
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('rider_deleted', 'deleted', `Rider: ${rObj?.full_name || id}`, `Deleted rider (${rObj?.email || ''})`);
  await refreshOwnerRidersOnly();
  renderOwnerPortal();
  showToast('Rider removed.', 'info');
}

async function ownerAddMenuItem(e) {
  e.preventDefault();
  const cat = document.getElementById('addDishCat').value;
  const price = Number(document.getElementById('addDishPrice').value);
  const rawOffer = document.getElementById('addDishOffer').value.trim();
  const offer_price = rawOffer ? Number(rawOffer) : null;
  if (offer_price && offer_price >= price) return showToast('Offer price must be lower than regular price.', 'error');

  const dishName = document.getElementById('addDishName').value.trim();
  const { error } = await sb.from('menu_items').insert({
    name: dishName,
    price,
    offer_price,
    category: cat,
    icon: CATEGORY_ICONS[cat] || 'fa-utensils',
    image_url: document.getElementById('addDishImg').value.trim() || CATEGORY_DEFAULT_IMAGES[cat] || 'assets/menu/momo-steam.jpg',
    badge: offer_price ? 'Offer' : 'New',
    is_veg: document.getElementById('addDishVeg').value === 'true',
    available: true,
    description: document.getElementById('addDishDesc').value.trim(),
    sort_order: cat === 'liquors' ? 250 : (cat === 'party' ? 300 : (cat === 'cigarettes' ? 350 : (cat === 'momo' ? 10 : 50)))
  });
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('menu_add', 'added', `Menu Item: ${dishName}`, `Category: ${cat} · Price: ${formatRs(price)}${offer_price ? ` · Offer: ${formatRs(offer_price)}` : ''}`);
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast('Item added to menu.', 'success');
}

function syncAddDishOfferFromPct() {
  const price = Number(document.getElementById('addDishPrice')?.value || 0);
  const pctRaw = (document.getElementById('addDishOfferPct')?.value || '').trim();
  const offerEl = document.getElementById('addDishOffer');
  if (!offerEl) return;
  if (!pctRaw || Number(pctRaw) <= 0 || price <= 0) {
    if (!pctRaw) offerEl.value = '';
    return;
  }
  const pct = Math.min(90, Math.max(1, Number(pctRaw)));
  offerEl.value = Math.max(1, Math.round(price * (1 - pct / 100)));
}

function syncAddDishPctFromOffer() {
  const price = Number(document.getElementById('addDishPrice')?.value || 0);
  const offer = Number(document.getElementById('addDishOffer')?.value || 0);
  const pctEl = document.getElementById('addDishOfferPct');
  if (!pctEl) return;
  if (price > 0 && offer > 0 && offer < price) {
    pctEl.value = Math.round(((price - offer) / price) * 100);
  } else {
    pctEl.value = '';
  }
}

function ownerSyncItemOfferFromPct(id) {
  const price = Number(document.getElementById(`mpPrice_${id}`)?.value || 0);
  const pctRaw = (document.getElementById(`mpPct_${id}`)?.value || '').trim();
  const offerEl = document.getElementById(`mpOffer_${id}`);
  if (!offerEl) return;
  if (!pctRaw || Number(pctRaw) <= 0) {
    offerEl.value = '';
    return;
  }
  if (price <= 0) return;
  const pct = Math.min(90, Math.max(1, Number(pctRaw)));
  offerEl.value = Math.max(1, Math.round(price * (1 - pct / 100)));
}

function ownerSyncItemPctFromOffer(id) {
  const price = Number(document.getElementById(`mpPrice_${id}`)?.value || 0);
  const offer = Number(document.getElementById(`mpOffer_${id}`)?.value || 0);
  const pctEl = document.getElementById(`mpPct_${id}`);
  if (!pctEl) return;
  if (price > 0 && offer > 0 && offer < price) {
    pctEl.value = Math.round(((price - offer) / price) * 100);
  } else {
    pctEl.value = '';
  }
}

async function ownerQuickSetItemPct(id, pct) {
  const item = menuItems.find(m => m.id === id);
  if (!item) return;
  const price = Number(document.getElementById(`mpPrice_${id}`)?.value || item.price);
  if (!price || price <= 0) return showToast('Enter a valid regular price first.', 'error');

  const offer_price = pct > 0 ? Math.max(1, Math.round(price * (1 - pct / 100))) : null;
  const { error } = await sb.from('menu_items').update({ price, offer_price }).eq('id', id);
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('menu_edit', 'changed', `Menu Item: ${item.name}`, offer_price ? `Set -${pct}% offer (${formatRs(offer_price)}, regular ${formatRs(price)})` : `Cleared offer (${formatRs(price)})`);
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast(
    offer_price
      ? `${item.name}: -${pct}% offer set (${formatRs(offer_price)}, was ${formatRs(price)})`
      : `${item.name}: offer cleared (${formatRs(price)})`,
    'success'
  );
}

async function ownerApplyBulkOffer() {
  const cat = document.getElementById('bulkOfferCat')?.value || 'all';
  const pct = Number(document.getElementById('bulkOfferPct')?.value || 0);
  if (!pct || pct <= 0 || pct > 80) return showToast('Enter a valid percentage between 1% and 80%.', 'error');

  const targets = menuItems.filter(m => cat === 'all' || m.category === cat);
  if (targets.length === 0) return showToast('No items in selected category.', 'error');
  const label = cat === 'all' ? 'ALL menu items' : `all ${cat.toUpperCase()} items`;
  if (!confirm(`Apply -${pct}% discount to ${targets.length} items (${label})?`)) return;

  await Promise.all(targets.map(m => {
    const offer_price = Math.max(1, Math.round(Number(m.price) * (1 - pct / 100)));
    return sb.from('menu_items').update({ offer_price }).eq('id', m.id);
  }));
  logOwnerActivity('menu_bulk_offer', 'changed', `Bulk Offer (${cat})`, `Applied -${pct}% discount to ${targets.length} menu items`);
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast(`-${pct}% offer applied to ${targets.length} items!`, 'success');
}

async function ownerClearBulkOffer() {
  const cat = document.getElementById('bulkOfferCat')?.value || 'all';
  const targets = menuItems.filter(m => (cat === 'all' || m.category === cat) && m.offer_price !== null);
  if (targets.length === 0) return showToast('No active offers to clear in this category.', 'info');
  if (!confirm(`Remove offers from ${targets.length} items?`)) return;

  let q = sb.from('menu_items').update({ offer_price: null });
  q = cat === 'all' ? q.not('offer_price', 'is', null) : q.eq('category', cat);
  const { error } = await q;
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('menu_bulk_offer', 'changed', `Clear Bulk Offer (${cat})`, `Cleared offers from ${targets.length} menu items`);
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast(`Cleared offers from ${targets.length} items.`, 'info');
}

async function ownerUpdateItemPriceOffer(id) {
  const item = menuItems.find(m => m.id === id);
  const price = Number(document.getElementById(`mpPrice_${id}`).value);
  const rawPct = (document.getElementById(`mpPct_${id}`)?.value || '').trim();
  const rawOffer = document.getElementById(`mpOffer_${id}`).value.trim();
  let offer_price = rawOffer ? Number(rawOffer) : null;
  if (!offer_price && rawPct && Number(rawPct) > 0 && Number(rawPct) < 100) {
    offer_price = Math.max(1, Math.round(price * (1 - Number(rawPct) / 100)));
  }
  if (!price || price <= 0) return showToast('Enter a valid regular price.', 'error');
  if (offer_price !== null && (offer_price <= 0 || offer_price >= price)) {
    return showToast('Offer price must be less than the regular price (or leave blank to remove offer).', 'error');
  }
  const { error } = await sb.from('menu_items').update({ price, offer_price }).eq('id', id);
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('menu_edit', 'changed', `Menu Item: ${item?.name || id}`, `Price: ${formatRs(item?.price || 0)} → ${formatRs(price)}${offer_price ? ` · Offer: ${formatRs(offer_price)}` : ' · No Offer'}`);
  ownerEditingMenuId = '';
  await loadAllOwnerData();
  renderOwnerTabBody();
  const pct = offer_price ? Math.round(((price - offer_price) / price) * 100) : 0;
  showToast(offer_price ? `-${pct}% offer saved: ${formatRs(offer_price)} (was ${formatRs(price)})` : `Price updated to ${formatRs(price)}`, 'success');
}

async function toggleDishAvailability(id, available) {
  const item = menuItems.find(m => m.id === id);
  const { error } = await sb.from('menu_items').update({ available }).eq('id', id);
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('menu_availability', 'changed', `Menu Item: ${item?.name || id}`, available ? 'Marked In Stock / Available' : 'Marked Sold Out');
  await loadAllOwnerData();
  renderOwnerTabBody();
}

async function ownerDeleteMenuItem(id, name) {
  if (!confirm(`Delete "${name}" from the menu permanently?`)) return;
  const { error } = await sb.from('menu_items').delete().eq('id', id);
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('menu_delete', 'deleted', `Menu Item: ${name}`, 'Deleted menu item permanently');
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast(`Deleted "${name}" from menu.`, 'info');
}

async function ownerCreateVoucher(e) {
  e.preventDefault();
  const code = document.getElementById('vCode').value.trim().toUpperCase().replace(/\s+/g, '');
  const discount_type = document.getElementById('vType').value;
  const discount_value = Number(document.getElementById('vValue').value);
  const min_order = Math.max(0, Number(document.getElementById('vMinOrder').value || 0));
  const rawMax = document.getElementById('vMaxDisc').value.trim();
  const max_discount = rawMax ? Number(rawMax) : null;
  const rawExp = document.getElementById('vExpiry').value;
  const expires_at = rawExp ? new Date(`${rawExp}T23:59:59`).toISOString() : null;

  if (!code || discount_value <= 0) return showToast('Enter a valid voucher code and discount.', 'error');
  const { error } = await sb.from('vouchers').insert({ code, discount_type, discount_value, min_order, max_discount, expires_at, is_active: true });
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('voucher_add', 'added', `Voucher: ${code}`, `${discount_type === 'percent' ? `${discount_value}%` : formatRs(discount_value)} off (min ${formatRs(min_order)})`);
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast(`Voucher ${code} created!`, 'success');
}

async function ownerToggleVoucher(id, active) {
  const v = vouchers.find(x => x.id === id);
  const { error } = await sb.from('vouchers').update({ is_active: active }).eq('id', id);
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('voucher_toggle', 'changed', `Voucher: ${v?.code || id}`, active ? 'Activated voucher' : 'Paused voucher');
  await loadAllOwnerData();
  renderOwnerTabBody();
}

async function ownerDeleteVoucher(id) {
  const v = vouchers.find(x => x.id === id);
  if (!confirm(`Delete voucher code "${v?.code || ''}"?`)) return;
  const { error } = await sb.from('vouchers').delete().eq('id', id);
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('voucher_delete', 'deleted', `Voucher: ${v?.code || id}`, 'Deleted voucher code');
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast('Voucher deleted.', 'info');
}

const KP_SELF_ORDER_CAT_META = [
  { id: 'all', label: 'All' },
  { id: 'momo', label: 'Momo' },
  { id: 'khaja', label: 'Khaja' },
  { id: 'starter', label: 'Starter' },
  { id: 'shitan', label: 'Shitan' },
  { id: 'bhojan', label: 'Bhojan' },
  { id: 'curry', label: 'Curry & Gravy' },
  { id: 'pizza', label: 'Pizza' },
  { id: 'burger', label: 'Burger' },
  { id: 'salad', label: 'Salad' },
  { id: 'liquors', label: 'Liquors' },
  { id: 'beverages', label: 'Beverages' },
  { id: 'sweets', label: 'Cakes & Sweets' },
  { id: 'party', label: 'Party' },
  { id: 'cigarettes', label: 'Cigarettes' }
];

function formatOwnerCategoryLabel(cat) {
  const key = String(cat || '').trim().toLowerCase();
  const known = KP_SELF_ORDER_CAT_META.find(c => c.id === key);
  if (known) return known.label;
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, ch => ch.toUpperCase()) || 'Other';
}

function getOwnerSelfCategories() {
  const counts = {};
  for (const m of menuItems) {
    const key = String(m.category || '').trim().toLowerCase();
    if (!key) continue;
    counts[key] = (counts[key] || 0) + 1;
  }
  const list = [{ id: 'all', label: 'All', count: menuItems.length }];
  for (const meta of KP_SELF_ORDER_CAT_META) {
    if (meta.id !== 'all' && counts[meta.id] > 0) {
      list.push({ id: meta.id, label: meta.label, count: counts[meta.id] });
    }
  }
  for (const key of Object.keys(counts)) {
    if (!list.some(c => c.id === key)) {
      list.push({ id: key, label: formatOwnerCategoryLabel(key), count: counts[key] });
    }
  }
  return list;
}

function renderOwnerSelfMenuCardsHtml() {
  if (ownerMenuLoading && menuItems.length === 0) {
    return `<div class="empty-state" style="grid-column:1/-1; padding:26px;"><i class="fa-solid fa-spinner fa-spin"></i> Loading live menu items...</div>`;
  }
  if (menuItems.length === 0) {
    return `
      <div class="empty-state" style="grid-column:1/-1; padding:22px;">
        <i class="fa-solid fa-utensils"></i>
        <div>${ownerMenuError ? escapeHtml(ownerMenuError) : 'No menu items loaded yet.'}</div>
        <button type="button" class="btn btn-outline btn-sm" style="margin-top:8px;" onclick="loadOwnerMenuItems(true)">
          <i class="fa-solid fa-rotate"></i> Reload Menu
        </button>
      </div>
    `;
  }
  const q = (ownerSelfSearch || '').trim().toLowerCase();
  const filtered = menuItems.filter(m => {
    if (ownerSelfCategory !== 'all' && String(m.category || '').trim().toLowerCase() !== ownerSelfCategory) return false;
    if (!q) return true;
    return `${m.name || ''} ${m.category || ''} ${m.description || ''}`.toLowerCase().includes(q);
  });
  if (filtered.length === 0) {
    return `<div class="empty-state" style="grid-column:1/-1; padding:20px;"><i class="fa-solid fa-magnifying-glass"></i>No matching items found.</div>`;
  }
  return filtered.map(m => {
    const qty = ownerSelfCart[m.id] || 0;
    const eff = getEffectivePrice(m);
    const pct = getOfferPercent(m);
    const catLabel = formatOwnerCategoryLabel(m.category);
    return `
      <div class="mini-item kp-self-item ${qty > 0 ? 'is-selected' : ''} ${m.available === false ? 'is-soldout' : ''}" id="ownerSelfCard_${m.id}">
        <div class="kp-self-item-left">
          <img class="kp-self-thumb" src="${escapeHtml(resolveMenuImage(m))}" alt="" loading="lazy" />
          <div class="kp-self-item-info">
            <div class="kp-self-item-title-row">
              <span class="kp-veg-dot ${m.is_veg ? 'veg' : 'nonveg'}" title="${m.is_veg ? 'Veg' : 'Non-Veg'}"></span>
              <strong class="kp-self-item-name">${escapeHtml(m.name)}</strong>
              ${m.available === false ? `<span class="verify-badge pending" style="font-size:0.6rem; padding:1px 5px;">Sold Out</span>` : ''}
            </div>
            <div class="kp-self-item-meta">
              <span class="kp-self-price">${formatRs(eff)}</span>
              ${eff < m.price ? `<span class="price-old">${formatRs(m.price)}</span>` : ''}
              ${pct > 0 ? `<span class="offer-pill" style="font-size:0.62rem; padding:1px 5px;">-${pct}%</span>` : ''}
              ${catLabel ? `<span class="kp-self-cat-tag">${escapeHtml(catLabel)}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="kp-self-ctrl" id="ownerSelfCtrl_${m.id}">
          ${qty > 0 ? `
            <div class="qty-control">
              <button type="button" class="qty-btn" onclick="updateOwnerSelfCart('${m.id}', -1)" aria-label="Decrease quantity"><i class="fa-solid fa-minus"></i></button>
              <span class="qty-val" id="ownerSelfQty_${m.id}">${qty}</span>
              <button type="button" class="qty-btn" onclick="updateOwnerSelfCart('${m.id}', 1)" aria-label="Increase quantity"><i class="fa-solid fa-plus"></i></button>
            </div>
          ` : `
            <button type="button" class="kp-self-add-btn" onclick="updateOwnerSelfCart('${m.id}', 1)" aria-label="Add ${escapeHtml(m.name)}">
              <i class="fa-solid fa-plus"></i> Add
            </button>
          `}
        </div>
      </div>
    `;
  }).join('');
}

function renderOwnerSelfCartSummaryHtml() {
  const entries = Object.entries(ownerSelfCart).filter(([, q]) => Number(q) > 0);
  if (entries.length === 0) {
    return `
      <div class="kp-so-cart-empty">
        <i class="fa-solid fa-basket-shopping"></i>
        <span>No items added yet. Tap <strong>+ Add</strong> from the menu.</span>
      </div>
    `;
  }
  return entries.map(([id, qty]) => {
    const m = menuItems.find(x => x.id === id);
    if (!m) return '';
    const eff = getEffectivePrice(m);
    const lineTotal = eff * Number(qty);
    return `
      <div class="kp-so-cart-row">
        <div class="kp-so-cart-info">
          <strong>${escapeHtml(m.name)}</strong>
          <span>${formatRs(eff)} × ${qty} = <b>${formatRs(lineTotal)}</b></span>
        </div>
        <div class="qty-control">
          <button type="button" class="qty-btn" onclick="updateOwnerSelfCart('${m.id}', -1)" aria-label="Decrease"><i class="fa-solid fa-minus"></i></button>
          <span class="qty-val">${qty}</span>
          <button type="button" class="qty-btn" onclick="updateOwnerSelfCart('${m.id}', 1)" aria-label="Increase"><i class="fa-solid fa-plus"></i></button>
        </div>
      </div>
    `;
  }).join('');
}

function renderOwnerSelfCartSummaryDOM() {
  const listEl = document.getElementById('ownerSelfCartList');
  if (listEl) listEl.innerHTML = renderOwnerSelfCartSummaryHtml();
}

function setOwnerSelfStep(step) {
  ownerSelfStep = step === 'details' ? 'details' : 'menu';
  const shell = document.getElementById('ownerSelfOrderShell');
  if (shell) shell.classList.toggle('is-checkout-step', ownerSelfStep === 'details');
  const bMenu = document.getElementById('ownerStepBtnMenu');
  const bDet = document.getElementById('ownerStepBtnDetails');
  if (bMenu) bMenu.classList.toggle('active', ownerSelfStep === 'menu');
  if (bDet) bDet.classList.toggle('active', ownerSelfStep === 'details');
  try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) {}
}

function proceedOwnerSelfToDetails() {
  const selCount = Object.values(ownerSelfCart).reduce((s, q) => s + Number(q || 0), 0);
  if (selCount <= 0) {
    showToast('Select at least 1 menu item first.', 'info');
    return;
  }
  setOwnerSelfStep('details');
}

function setOwnerSelfDeliveryFee(fee) {
  ownerSelfDeliveryFeeVal = Math.max(0, Number(fee || 0));
  const hiddenInput = document.getElementById('ownerSelfDeliveryFee');
  if (hiddenInput) hiddenInput.value = String(ownerSelfDeliveryFeeVal);
  document.querySelectorAll('#ownerSelfFeeChips .rp-fee-chip').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.fee) === ownerSelfDeliveryFeeVal);
  });
  refreshOwnerSelfTotalUI();
}

function setOwnerSelfPay(mode) {
  ownerSelfPayVal = mode || 'cod';
  const hiddenInput = document.getElementById('ownerSelfPay');
  if (hiddenInput) hiddenInput.value = ownerSelfPayVal;
  document.querySelectorAll('#ownerSelfPayChips .kp-so-pay-chip').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.pay === ownerSelfPayVal);
  });
  onOwnerSelfPayChange(ownerSelfPayVal);
}

function clearOwnerSelfCart() {
  const prevIds = Object.keys(ownerSelfCart);
  ownerSelfCart = {};
  for (const id of prevIds) {
    const ctrlEl = document.getElementById(`ownerSelfCtrl_${id}`);
    if (ctrlEl) {
      ctrlEl.innerHTML = `<button type="button" class="kp-self-add-btn" onclick="updateOwnerSelfCart('${id}', 1)" aria-label="Add item"><i class="fa-solid fa-plus"></i> Add</button>`;
    }
    const cardEl = document.getElementById(`ownerSelfCard_${id}`);
    if (cardEl) cardEl.classList.remove('is-selected');
  }
  const clearBtn = document.getElementById('ownerSelfClearBtn');
  if (clearBtn) clearBtn.classList.add('hidden');
  renderOwnerSelfCartSummaryDOM();
  refreshOwnerSelfTotalUI();
}

function onOwnerSelfSearch(val) {
  ownerSelfSearch = String(val || '');
  const clearBtn = document.getElementById('ownerSelfSearchClear');
  if (clearBtn) clearBtn.classList.toggle('hidden', !ownerSelfSearch.trim());
  const grid = document.getElementById('ownerSelfMenuGrid');
  if (grid) grid.innerHTML = renderOwnerSelfMenuCardsHtml();
}

function clearOwnerSelfSearch() {
  ownerSelfSearch = '';
  const inp = document.getElementById('ownerSelfSearchInput');
  if (inp) { inp.value = ''; inp.focus(); }
  onOwnerSelfSearch('');
}

function setOwnerSelfCategory(cat) {
  ownerSelfCategory = cat || 'all';
  document.querySelectorAll('#ownerSelfCatRow .self-cat-pill').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.selfCat === ownerSelfCategory);
  });
  const grid = document.getElementById('ownerSelfMenuGrid');
  if (grid) grid.innerHTML = renderOwnerSelfMenuCardsHtml();
}

function calcOwnerSelfTotal() {
  return Object.entries(ownerSelfCart).reduce((s, [id, qty]) => {
    const m = menuItems.find(x => x.id === id);
    return s + (m ? getEffectivePrice(m) * qty : 0);
  }, 0);
}

function fillOwnerWalkinDetails() {
  const n = document.getElementById('ownerSelfName');
  const p = document.getElementById('ownerSelfPhone');
  const a = document.getElementById('ownerSelfAddress');
  if (n) n.value = 'Walk-in Customer';
  if (p && !p.value.trim()) p.value = storeSettings.business_phone || '9822551213';
  if (a) a.value = 'Khante Pinte Counter, Biratnagar';
}

function fillOwnerDiningDetails() {
  const n = document.getElementById('ownerSelfName');
  const p = document.getElementById('ownerSelfPhone');
  const a = document.getElementById('ownerSelfAddress');
  const r = document.getElementById('ownerSelfRider');
  if (n && !n.value.trim()) n.value = 'Dining Guest';
  if (p && !p.value.trim()) p.value = storeSettings.business_phone || '9822551213';
  if (a) a.value = 'Dining — Khante Pinte Office';
  if (r) r.value = '__DINING__';
  if (typeof setOwnerSelfDeliveryFee === 'function') setOwnerSelfDeliveryFee(0);
  showToast('Dining Order (Khante Pinte Office) selected — Rs. 0 delivery.', 'info');
}

function onOwnerSelfRiderChange(val) {
  if (val === '__DINING__') {
    const a = document.getElementById('ownerSelfAddress');
    if (a && (!a.value.trim() || a.value.trim() === 'Khante Pinte Counter, Biratnagar')) {
      a.value = 'Dining — Khante Pinte Office';
    }
    if (typeof setOwnerSelfDeliveryFee === 'function') setOwnerSelfDeliveryFee(0);
  }
}

function getOwnerSelfDeliveryFee() {
  return Math.max(0, Number(document.getElementById('ownerSelfDeliveryFee')?.value ?? ownerSelfDeliveryFeeVal ?? 0));
}

function refreshOwnerSelfTotalUI() {
  const subtotal = calcOwnerSelfTotal();
  const fee = getOwnerSelfDeliveryFee();
  const grand = subtotal + fee;
  const selCount = Object.values(ownerSelfCart).reduce((s, q) => s + Number(q || 0), 0);
  const cEl = document.getElementById('ownerSelfCountLabel');
  if (cEl) cEl.textContent = String(selCount);
  const sEl = document.getElementById('ownerSelfSubtotalLabel');
  if (sEl) sEl.textContent = formatRs(subtotal);
  const fEl = document.getElementById('ownerSelfFeeLabel');
  if (fEl) fEl.textContent = formatRs(fee);
  const lEl = document.getElementById('ownerSelfTotalLabel');
  if (lEl) lEl.textContent = formatRs(grand);
  const bEl = document.getElementById('ownerSelfSubmitBtn');
  if (bEl) bEl.innerHTML = `<i class="fa-solid fa-paper-plane"></i> Place Order · ${formatRs(grand)}`;
  const stepCnt = document.getElementById('ownerStepCartCnt');
  if (stepCnt) {
    stepCnt.textContent = String(selCount);
    stepCnt.classList.toggle('has-items', selCount > 0);
  }
  const dock = document.getElementById('ownerSelfMobileDock');
  if (dock) dock.classList.toggle('is-empty', selCount <= 0);
  const dCnt = document.getElementById('ownerDockCount');
  if (dCnt) dCnt.textContent = `${selCount} item${selCount === 1 ? '' : 's'}`;
  const dTot = document.getElementById('ownerDockTotal');
  if (dTot) dTot.textContent = formatRs(grand);
}

function updateOwnerSelfCart(itemId, delta) {
  const next = Math.max(0, (ownerSelfCart[itemId] || 0) + delta);
  if (next <= 0) delete ownerSelfCart[itemId];
  else ownerSelfCart[itemId] = next;

  const ctrlEl = document.getElementById(`ownerSelfCtrl_${itemId}`);
  if (ctrlEl) {
    if (next > 0) {
      ctrlEl.innerHTML = `
        <div class="qty-control">
          <button type="button" class="qty-btn" onclick="updateOwnerSelfCart('${itemId}', -1)" aria-label="Decrease quantity"><i class="fa-solid fa-minus"></i></button>
          <span class="qty-val" id="ownerSelfQty_${itemId}">${next}</span>
          <button type="button" class="qty-btn" onclick="updateOwnerSelfCart('${itemId}', 1)" aria-label="Increase quantity"><i class="fa-solid fa-plus"></i></button>
        </div>
      `;
    } else {
      ctrlEl.innerHTML = `
        <button type="button" class="kp-self-add-btn" onclick="updateOwnerSelfCart('${itemId}', 1)" aria-label="Add item">
          <i class="fa-solid fa-plus"></i> Add
        </button>
      `;
    }
  }
  const cardEl = document.getElementById(`ownerSelfCard_${itemId}`);
  if (cardEl) cardEl.classList.toggle('is-selected', next > 0);
  const clearBtn = document.getElementById('ownerSelfClearBtn');
  if (clearBtn) {
    const selCount = Object.values(ownerSelfCart).reduce((s, q) => s + Number(q || 0), 0);
    clearBtn.classList.toggle('hidden', selCount <= 0);
  }
  renderOwnerSelfCartSummaryDOM();
  refreshOwnerSelfTotalUI();
}

async function submitOwnerSelfOrder(e) {
  e.preventDefault();
  const entries = Object.entries(ownerSelfCart);
  if (entries.length === 0) {
    setOwnerSelfStep('menu');
    return showToast('Select at least 1 item.', 'error');
  }
  const items = entries.map(([id, qty]) => {
    const m = menuItems.find(x => x.id === id);
    return { id: m.id, name: m.name, price: getEffectivePrice(m), qty };
  });
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const deliveryFee = getOwnerSelfDeliveryFee();
  const grandTotal = subtotal + deliveryFee;
  const payMethod = document.getElementById('ownerSelfPay').value;
  const rawRiderVal = document.getElementById('ownerSelfRider').value || '';
  const isDiningOrderSel = rawRiderVal === '__DINING__';
  const isOwnerDelivery = rawRiderVal === '__OWNER__';
  const riderId = (isOwnerDelivery || isDiningOrderSel) ? null : (rawRiderVal || null);
  const effectiveDeliveryFee = isDiningOrderSel ? 0 : deliveryFee;
  const effectiveGrandTotal = subtotal + effectiveDeliveryFee;
  const ownerDisplayName = storeSettings.owner_display_name || currentUser?.user_metadata?.full_name || 'Owner';
  const isOwnerCredit = payMethod === 'owner_credit';
  const creditDueVal = document.getElementById('ownerSelfCreditDue')?.value || '';
  const creditDueIso = isOwnerCredit
    ? (creditDueVal ? new Date(`${creditDueVal}T23:59:59`).toISOString() : new Date(Date.now() + 30 * 86400000).toISOString())
    : null;
  const custName = document.getElementById('ownerSelfName').value.trim();
  const custPhone = normalizeNepalPhoneClient(document.getElementById('ownerSelfPhone').value.trim()) || document.getElementById('ownerSelfPhone').value.trim();
  const kitchenNoteVal = (document.getElementById('ownerSelfKitchenNote')?.value || '').trim();
  const noteVal = document.getElementById('ownerSelfNote').value.trim();
  const combinedLocationNote = kpComposeOrderNotes(kitchenNoteVal, noteVal);
  const orderCode = await kpGenerateOrderCode();

  const btn = document.getElementById('ownerSelfSubmitBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Saving...'; }
  const isImmediateDone = (!isDiningOrderSel && isOwnerDelivery) || (isOwnerCredit && !riderId && !isDiningOrderSel);
  const addressVal = document.getElementById('ownerSelfAddress').value.trim() || (isDiningOrderSel ? 'Dining — Khante Pinte Office' : '');
  const { data: insertedOrder, error } = await sb.from('orders').insert({
    order_code: orderCode,
    user_id: currentUser.id,
    source: 'owner_self',
    placed_by_label: isDiningOrderSel
      ? (isOwnerCredit ? 'Dining Credit (Khante Pinte Office)' : 'Dining Order (Khante Pinte Office)')
      : (isOwnerCredit ? 'Owner Credit Invoice' : 'Owner Order'),
    customer_name: custName,
    customer_phone: custPhone,
    is_guest: false,
    location_address: addressVal,
    lat: storeSettings.kitchen_lat ?? 26.5294,
    lng: storeSettings.kitchen_lng ?? 87.2799,
    landmark: '',
    location_note: combinedLocationNote,
    payment_method: payMethod,
    payment_detail: paymentLabel(payMethod),
    payment_paid: !isOwnerCredit && payMethod !== 'cod',
    payment_status: isOwnerCredit ? 'credit_unpaid' : (payMethod === 'cod' ? 'cod' : 'verified'),
    credit_type: isOwnerCredit ? 'owner_credit' : 'none',
    credit_status: isOwnerCredit ? 'unpaid' : 'none',
    credit_party_name: isOwnerCredit ? custName : null,
    credit_party_phone: isOwnerCredit ? custPhone : null,
    credit_paid_amount: 0,
    credit_due_at: creditDueIso,
    credit_note: isOwnerCredit ? noteVal : null,
    delivered_by_owner: !isDiningOrderSel && (isOwnerDelivery || (isOwnerCredit && !riderId)),
    delivered_by_name: isDiningOrderSel
      ? 'Dining — Khante Pinte Office'
      : ((isOwnerDelivery || (isOwnerCredit && !riderId)) ? ownerDisplayName : null),
    items, subtotal, delivery_fee: effectiveDeliveryFee,
    delivery_ride_type: isDiningOrderSel ? 'dining' : (effectiveDeliveryFee >= Number(storeSettings.long_delivery_fee ?? 150) ? 'long' : 'short'),
    discount: 0, rider_tip: 0, total: effectiveGrandTotal,
    status: isDiningOrderSel ? (isOwnerCredit ? 'delivered' : 'preparing') : (isImmediateDone ? 'delivered' : (riderId ? 'assigned' : 'confirmed')),
    rider_id: riderId,
    eta: isDiningOrderSel ? 'Dining — Khante Pinte Office' : (isImmediateDone ? 'Delivered' : '20 mins'),
    is_preorder: false
  }).select('*').single();
  if (error) {
    if (btn) { btn.disabled = false; refreshOwnerSelfTotalUI(); }
    return showToast(error.message, 'error');
  }
  if (insertedOrder) patchLocalOrder(insertedOrder.id, insertedOrder);
  const createdOrderLabel = formatOrderTitleCode(insertedOrder || { order_code: orderCode }, orders);
  logOwnerActivity(
    isOwnerCredit ? 'credit_created' : 'order_created',
    'added',
    `Order ${createdOrderLabel} (${custName})`,
    `Created ${isDiningOrderSel ? 'Dining Order (Khante Pinte Office) · ' : ''}${isOwnerCredit ? 'Owner Credit' : paymentLabel(payMethod)} order for ${formatRs(effectiveGrandTotal)}`
  );
  ownerSelfCart = {};
  ownerSelfStep = 'menu';
  ownerSelfDeliveryFeeVal = 0;
  ownerSelfPayVal = 'cod';
  ownerTab = isOwnerCredit ? 'credits' : 'orders';
  renderOwnerPortal();
  showToast(
    isOwnerCredit
      ? `${isDiningOrderSel ? 'Dining Credit' : 'Owner Credit'} ${createdOrderLabel} saved & completed (excluded from Sales until paid).`
      : isDiningOrderSel
        ? `Dining Order ${createdOrderLabel} (Khante Pinte Office) placed — ready to print KOT & Bill!`
        : `Order ${createdOrderLabel} placed for ${custName}!`,
    'success'
  );
}

/* ==========================================================================
   OWNER CREDIT LEDGER, EXPENSES/INCOME & PROFILE HANDLERS
   ========================================================================== */
function ensureOwnerCreditModal() {
  let m = document.getElementById('ownerCreditModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'ownerCreditModal';
  m.className = 'modal-backdrop';
  m.style.zIndex = '118';
  m.setAttribute('onclick', "if(event.target===this) closeModal('ownerCreditModal')");
  m.innerHTML = `
    <div class="modal-sheet" style="max-width:440px;">
      <div class="sheet-handle"></div>
      <div class="modal-head">
        <h3 id="ownerCreditModalTitle" class="modal-title">Credit Management</h3>
        <button type="button" class="close-btn" onclick="closeModal('ownerCreditModal')" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div id="ownerCreditModalBody"></div>
    </div>
  `;
  document.body.appendChild(m);
  return m;
}

function onOwnerAuditSearchInput(val) {
  ownerAuditSearch = String(val || '');
  renderOwnerTabBody();
  const inp = document.getElementById('ownerAuditSearchInput');
  if (inp) {
    inp.focus();
    const len = inp.value.length;
    try { inp.setSelectionRange(len, len); } catch (_) {}
  }
}

function onOwnerSelfPayChange(val) {
  const isCred = val === 'owner_credit';
  document.getElementById('ownerSelfCreditDueWrap')?.classList.toggle('hidden', !isCred);
  document.getElementById('ownerSelfCreditPartyWrap')?.classList.toggle('hidden', !isCred);
}

function applyCreditPartyToSelfOrder(partyId) {
  if (!partyId) return;
  const p = creditParties.find(x => x.id === partyId);
  if (!p) return;
  const nEl = document.getElementById('ownerSelfName');
  const pEl = document.getElementById('ownerSelfPhone');
  const aEl = document.getElementById('ownerSelfAddress');
  if (nEl) nEl.value = p.full_name || '';
  if (pEl && p.phone) pEl.value = p.phone;
  if (aEl && p.address) aEl.value = p.address;
}

function applyCreditPartyToConvertModal(partyId) {
  if (!partyId) return;
  const p = creditParties.find(x => x.id === partyId);
  if (!p) return;
  const nEl = document.getElementById('convCredParty');
  const pEl = document.getElementById('convCredPhone');
  if (nEl) nEl.value = p.full_name || '';
  if (pEl && p.phone) pEl.value = p.phone;
}

function ensureCreditPartyModal() {
  let m = document.getElementById('ownerCreditPartyModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'ownerCreditPartyModal';
  m.className = 'modal-backdrop';
  m.style.zIndex = '119';
  m.setAttribute('onclick', "if(event.target===this) closeModal('ownerCreditPartyModal')");
  m.innerHTML = `
    <div class="modal-sheet" style="max-width:450px;">
      <div class="sheet-handle"></div>
      <div class="modal-head">
        <h3 id="ownerCreditPartyModalTitle" class="modal-title"><i class="fa-solid fa-address-book" style="color:var(--crimson);"></i> Credit Party</h3>
        <button type="button" class="close-btn" onclick="closeModal('ownerCreditPartyModal')" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div id="ownerCreditPartyModalBody"></div>
    </div>
  `;
  document.body.appendChild(m);
  return m;
}

function openCreditPartyModal(partyId = '') {
  const existing = partyId ? creditParties.find(x => x.id === partyId) : null;
  ensureCreditPartyModal();
  const titleEl = document.getElementById('ownerCreditPartyModalTitle');
  if (titleEl) {
    titleEl.innerHTML = `<i class="fa-solid ${existing ? 'fa-pen' : 'fa-user-plus'}" style="color:var(--crimson);"></i> ${existing ? 'Edit Credit Party' : 'Add Credit Party'}`;
  }
  document.getElementById('ownerCreditPartyModalBody').innerHTML = `
    <form onsubmit="submitCreditPartyForm(event, '${existing ? existing.id : ''}')" class="form-grid">
      <div class="form-group">
        <label class="form-label">Party Full Name <span class="req">*</span></label>
        <input type="text" id="cpNameIn" class="form-input" value="${escapeHtml(existing?.full_name || '')}" placeholder="e.g. Ramesh Adhikari" required />
      </div>
      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Phone Number</label>
          <input type="tel" id="cpPhoneIn" class="form-input" value="${escapeHtml(existing?.phone || '')}" placeholder="98XXXXXXXX" />
        </div>
        <div class="form-group">
          <label class="form-label">Credit Limit (Rs. · 0 = Unlimited)</label>
          <input type="number" id="cpLimitIn" class="form-input" value="${Number(existing?.credit_limit || 0)}" min="0" />
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Address / Area</label>
        <input type="text" id="cpAddressIn" class="form-input" value="${escapeHtml(existing?.address || '')}" placeholder="e.g. Buspark, Biratnagar" />
      </div>
      <div class="form-group">
        <label class="form-label">Note (Optional)</label>
        <input type="text" id="cpNoteIn" class="form-input" value="${escapeHtml(existing?.note || '')}" placeholder="e.g. Regular customer, settles monthly" />
      </div>
      <label style="display:flex; align-items:center; gap:8px; font-size:0.84rem; font-weight:600; cursor:pointer;">
        <input type="checkbox" id="cpActiveIn" ${existing ? (existing.is_active ? 'checked' : '') : 'checked'} />
        Available for Credit (show in Credit Party quick-pick list)
      </label>
      <div style="display:flex; gap:8px;">
        <button type="button" class="btn btn-ghost btn-block" onclick="closeModal('ownerCreditPartyModal')">Cancel</button>
        <button type="submit" id="cpSaveBtn" class="btn btn-primary btn-block"><i class="fa-solid fa-check"></i> ${existing ? 'Update Party' : 'Add Party'}</button>
      </div>
    </form>
  `;
  openModal('ownerCreditPartyModal');
}

async function submitCreditPartyForm(e, partyId = '') {
  e.preventDefault();
  const btn = document.getElementById('cpSaveBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Saving...'; }
  const payload = {
    full_name: document.getElementById('cpNameIn').value.trim(),
    phone: document.getElementById('cpPhoneIn').value.trim(),
    address: document.getElementById('cpAddressIn').value.trim(),
    credit_limit: Math.max(0, Math.round(Number(document.getElementById('cpLimitIn').value || 0))),
    note: document.getElementById('cpNoteIn').value.trim(),
    is_active: Boolean(document.getElementById('cpActiveIn')?.checked),
    updated_at: new Date().toISOString()
  };
  try {
    if (partyId) {
      const { data, error } = await sb.from('credit_parties').update(payload).eq('id', partyId).select('*').single();
      if (error) throw error;
      const idx = creditParties.findIndex(x => x.id === partyId);
      if (idx >= 0 && data) creditParties[idx] = data;
      logOwnerActivity('credit_party_edit', 'changed', `Credit Party: ${payload.full_name}`, `Updated phone: ${payload.phone || '-'}, limit: ${payload.credit_limit > 0 ? formatRs(payload.credit_limit) : 'Unlimited'}, ${payload.is_active ? 'Available' : 'Paused'}`);
      showToast(`Updated credit party "${payload.full_name}".`, 'success');
    } else {
      const { data, error } = await sb.from('credit_parties').insert({ ...payload, created_by: currentUser?.id || null }).select('*').single();
      if (error) throw error;
      if (data) creditParties.unshift(data);
      logOwnerActivity('credit_party_add', 'added', `Credit Party: ${payload.full_name}`, `Added approved credit party (${payload.phone || 'no phone'}, limit: ${payload.credit_limit > 0 ? formatRs(payload.credit_limit) : 'Unlimited'})`);
      showToast(`Added credit party "${payload.full_name}".`, 'success');
    }
    closeModal('ownerCreditPartyModal');
    renderOwnerTabBody();
  } catch (err) {
    showToast(err.message || 'Could not save credit party.', 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = `<i class="fa-solid fa-check"></i> ${partyId ? 'Update Party' : 'Add Party'}`; }
  }
}

async function ownerToggleCreditPartyActive(partyId, nextActive) {
  const p = creditParties.find(x => x.id === partyId);
  if (!p) return;
  p.is_active = nextActive;
  renderOwnerTabBody();
  const { error } = await sb.from('credit_parties').update({ is_active: nextActive, updated_at: new Date().toISOString() }).eq('id', partyId);
  if (error) {
    await refreshOwnerCreditPartiesOnly();
    renderOwnerTabBody();
    return showToast(error.message, 'error');
  }
  logOwnerActivity('credit_party_edit', 'changed', `Credit Party: ${p.full_name}`, nextActive ? 'Enabled for Credit' : 'Paused Credit availability');
  showToast(nextActive ? `"${p.full_name}" enabled for credit.` : `"${p.full_name}" paused for credit.`, 'info');
}

async function ownerDeleteCreditParty(partyId, name) {
  if (!confirm(`Delete credit party "${name}"? Existing credit orders will remain in the ledger.`)) return;
  creditParties = creditParties.filter(x => x.id !== partyId);
  renderOwnerTabBody();
  const { error } = await sb.from('credit_parties').delete().eq('id', partyId);
  if (error) {
    await refreshOwnerCreditPartiesOnly();
    renderOwnerTabBody();
    return showToast(error.message, 'error');
  }
  logOwnerActivity('credit_party_delete', 'deleted', `Credit Party: ${name}`, 'Deleted from Approved Credit Parties directory');
  showToast(`Deleted credit party "${name}".`, 'info');
}

function openConvertToCreditModal(orderId) {
  const o = orders.find(x => x.id === orderId);
  if (!o) return;
  ensureOwnerCreditModal();
  const dueDays = Math.max(1, Number(storeSettings.rider_credit_due_days ?? 90));
  const defaultDue = new Date(Date.now() + dueDays * 86400000).toISOString().slice(0, 10);
  const activeParties = creditParties.filter(p => p.is_active);
  document.getElementById('ownerCreditModalTitle').innerHTML = `<i class="fa-solid fa-hand-holding-dollar" style="color:var(--crimson);"></i> Give Order on Credit`;
  document.getElementById('ownerCreditModalBody').innerHTML = `
    <form onsubmit="submitConvertToCredit(event, '${o.id}')" class="form-grid">
      <div class="note-box" style="font-size:0.78rem;">
        <strong>${escapeHtml(o.order_code)}</strong> · Total: <strong>${formatRs(o.total)}</strong><br/>
        • <strong>Owner Credit:</strong> Not added to Sales until paid.<br/>
        • <strong>Rider Credit:</strong> Never in Sales or Commission; deducted from rider salary if unpaid past due date.
      </div>
      ${activeParties.length > 0 ? `
        <div class="form-group">
          <label class="form-label"><i class="fa-solid fa-address-book" style="color:var(--crimson);"></i> Approved Credit Party (Quick-Fill)</label>
          <select class="form-select" onchange="applyCreditPartyToConvertModal(this.value)">
            <option value="">-- Choose Approved Party (or type below) --</option>
            ${activeParties.map(p => `<option value="${p.id}">${escapeHtml(p.full_name)}${p.phone ? ` (${escapeHtml(p.phone)})` : ''}</option>`).join('')}
          </select>
        </div>
      ` : ''}
      <div class="form-group">
        <label class="form-label">Credit Type</label>
        <select id="convCredType" class="form-select" onchange="document.getElementById('convCredRiderWrap')?.classList.toggle('hidden', this.value !== 'rider_credit')">
          <option value="owner_credit">Owner Credit (Udharo)</option>
          ${riders.length > 0 ? `<option value="rider_credit">Rider Credit (Assign Responsible Rider)</option>` : ''}
        </select>
      </div>
      <div id="convCredRiderWrap" class="form-group hidden">
        <label class="form-label">Which Rider Gave This Credit? <span class="req">*</span></label>
        <select id="convCredRiderId" class="form-select">
          ${riders.map(r => `<option value="${r.id}" ${o.rider_id === r.id ? 'selected' : ''}>${escapeHtml(r.full_name)} (${escapeHtml(r.phone)})</option>`).join('')}
        </select>
      </div>
      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Party Name</label>
          <input type="text" id="convCredParty" class="form-input" value="${escapeHtml(o.customer_name || '')}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Phone</label>
          <input type="tel" id="convCredPhone" class="form-input" value="${escapeHtml(o.customer_phone || '')}" />
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Due Date</label>
        <input type="date" id="convCredDue" class="form-input" value="${defaultDue}" required />
      </div>
      <div class="form-group">
        <label class="form-label">Credit Note (Optional)</label>
        <input type="text" id="convCredNote" class="form-input" placeholder="e.g. Regular customer, will pay next week" />
      </div>
      <button type="submit" id="convCredBtn" class="btn btn-primary btn-block"><i class="fa-solid fa-check"></i> Save as Credit</button>
    </form>
  `;
  openModal('ownerCreditModal');
}

async function submitConvertToCredit(e, orderId) {
  e.preventDefault();
  const btn = document.getElementById('convCredBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
  try {
    const cType = document.getElementById('convCredType').value;
    const res = await callKhanteBusiness({
      action: 'owner_manage_credit',
      sub_action: 'convert_to_credit',
      order_id: orderId,
      credit_type: cType,
      rider_id: cType === 'rider_credit' ? (document.getElementById('convCredRiderId')?.value || '') : '',
      party_name: document.getElementById('convCredParty').value.trim(),
      party_phone: document.getElementById('convCredPhone').value.trim(),
      credit_due_at: `${document.getElementById('convCredDue').value}T23:59:59`,
      note: document.getElementById('convCredNote').value.trim()
    });
    if (res?.order) patchLocalOrder(orderId, res.order);
    closeModal('ownerCreditModal');
    renderOwnerPortal();
    showToast('Order moved to Credit Ledger & marked Delivered (excluded from sales until paid).', 'success');
  } catch (err) {
    showToast(err.message || 'Could not save credit.', 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Save as Credit'; }
  }
}

function openRecordCreditPayModal(orderId) {
  const o = orders.find(x => x.id === orderId);
  if (!o) return;
  const bal = getOrderCreditBalance(o);
  ensureOwnerCreditModal();
  document.getElementById('ownerCreditModalTitle').innerHTML = `<i class="fa-solid fa-money-bill-trend-up" style="color:var(--open);"></i> Record Credit Payment In`;
  document.getElementById('ownerCreditModalBody').innerHTML = `
    <form onsubmit="submitRecordCreditPay(event, '${o.id}')" class="form-grid">
      <div class="note-box" style="font-size:0.78rem;">
        <strong>${escapeHtml(o.order_code)}</strong> · Party: <strong>${escapeHtml(o.credit_party_name || o.customer_name)}</strong><br/>
        Total: ${formatRs(o.total)} · Already Paid: ${formatRs(o.credit_paid_amount || 0)} · <strong>Remaining: ${formatRs(bal)}</strong>
      </div>
      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Amount Received (Rs.) <span class="req">*</span></label>
          <input type="number" id="recPayAmt" class="form-input" value="${bal}" min="1" max="${bal}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Payment Mode</label>
          <select id="recPayMode" class="form-select">
            <option value="Cash">Cash</option>
            <option value="eSewa">eSewa</option>
            <option value="Khalti">Khalti</option>
            <option value="Fonepay">Fonepay / Bank</option>
          </select>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Note (Optional)</label>
        <input type="text" id="recPayNote" class="form-input" placeholder="e.g. Received in cash / eSewa ref" />
      </div>
      <button type="submit" id="recPayBtn" class="btn btn-primary btn-block"><i class="fa-solid fa-circle-check"></i> Confirm Payment Received</button>
    </form>
  `;
  openModal('ownerCreditModal');
}

async function ownerQuickMarkCreditDone(orderId) {
  const o = orders.find(x => x.id === orderId);
  if (!o) return;
  const bal = getOrderCreditBalance(o);
  if (bal <= 0) return;
  const label = o.credit_type === 'rider_credit' ? 'Rider Credit' : 'Owner Credit';
  if (!confirm(`Mark ${label} ${o.order_code} (${formatRs(bal)} remaining) as PAID & COMPLETED?`)) return;
  const nowIso = new Date().toISOString();
  patchLocalOrder(orderId, {
    credit_paid_amount: Number(o.total || 0),
    credit_status: 'paid',
    credit_paid_at: nowIso,
    payment_paid: true,
    payment_status: 'verified',
    payment_verified_at: nowIso,
    status: o.status === 'cancelled' ? 'cancelled' : 'delivered',
    eta: o.status === 'cancelled' ? 'Cancelled' : 'Delivered'
  });
  renderOwnerPortal();
  try {
    const res = await callKhanteBusiness({
      action: 'owner_manage_credit',
      sub_action: 'record_payment',
      order_id: orderId,
      amount: bal,
      mark_full: true,
      payment_mode: 'Cash',
      note: 'Marked Paid & Completed'
    });
    if (res?.order) {
      patchLocalOrder(orderId, res.order);
      renderOwnerPortal();
    }
    showToast(`${label} ${o.order_code} marked PAID & COMPLETED!`, 'success');
  } catch (err) {
    await refreshOwnerOrdersOnly(false);
    renderOwnerPortal();
    showToast(err.message || 'Could not mark credit paid.', 'error');
  }
}

async function ownerUndoCreditSettlement(orderId) {
  const o = orders.find(x => x.id === orderId);
  if (!o) return;
  const label = o.credit_type === 'rider_credit' ? 'Rider Credit' : 'Owner Credit';
  if (!confirm(`Cancel settlement for ${label} ${o.order_code} (${formatRs(o.total)}) and move it back to Unpaid Credit?`)) return;
  const restoredDetail = o.credit_type === 'rider_credit' ? 'Rider Credit' : 'Owner Credit (Udharo)';
  patchLocalOrder(orderId, {
    credit_paid_amount: 0,
    credit_status: 'unpaid',
    credit_paid_at: null,
    payment_paid: false,
    payment_status: 'credit_unpaid',
    payment_verified_at: null,
    payment_detail: restoredDetail
  });
  renderOwnerPortal();
  try {
    const res = await callKhanteBusiness({
      action: 'owner_manage_credit',
      sub_action: 'undo_settlement',
      order_id: orderId
    });
    if (res?.order) {
      patchLocalOrder(orderId, res.order);
      renderOwnerPortal();
    }
    showToast(`${label} ${o.order_code} settlement cancelled — restored to Unpaid Credit.`, 'info');
  } catch (err) {
    await refreshOwnerOrdersOnly(false);
    renderOwnerPortal();
    showToast(err.message || 'Could not cancel credit settlement.', 'error');
  }
}

async function submitRecordCreditPay(e, orderId) {
  e.preventDefault();
  const btn = document.getElementById('recPayBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
  try {
    const res = await callKhanteBusiness({
      action: 'owner_manage_credit',
      sub_action: 'record_payment',
      order_id: orderId,
      amount: Number(document.getElementById('recPayAmt').value || 0),
      payment_mode: document.getElementById('recPayMode').value,
      note: document.getElementById('recPayNote').value.trim()
    });
    if (res?.order) patchLocalOrder(orderId, res.order);
    closeModal('ownerCreditModal');
    renderOwnerPortal();
    showToast(res?.fully_paid ? 'Credit fully PAID & order marked COMPLETED!' : 'Partial credit payment recorded!', 'success');
  } catch (err) {
    showToast(err.message || 'Could not record payment.', 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Confirm Payment Received'; }
  }
}

function openEditCreditDueModal(orderId) {
  const o = orders.find(x => x.id === orderId);
  if (!o) return;
  const curDate = o.credit_due_at ? new Date(o.credit_due_at).toISOString().slice(0, 10) : new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
  ensureOwnerCreditModal();
  document.getElementById('ownerCreditModalTitle').innerHTML = `<i class="fa-regular fa-calendar" style="color:var(--crimson);"></i> Change Credit Due Date`;
  document.getElementById('ownerCreditModalBody').innerHTML = `
    <form onsubmit="submitEditCreditDue(event, '${o.id}')" class="form-grid">
      <div class="note-box" style="font-size:0.78rem;">
        Update payment deadline for <strong>${escapeHtml(o.order_code)}</strong> (${escapeHtml(o.credit_party_name || o.customer_name)}).
      </div>
      <div class="form-group">
        <label class="form-label">New Due Date <span class="req">*</span></label>
        <input type="date" id="editCredDueIn" class="form-input" value="${curDate}" required />
      </div>
      <button type="submit" id="editCredDueBtn" class="btn btn-primary btn-block"><i class="fa-solid fa-check"></i> Update Due Date</button>
    </form>
  `;
  openModal('ownerCreditModal');
}

async function submitEditCreditDue(e, orderId) {
  e.preventDefault();
  const btn = document.getElementById('editCredDueBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Updating...'; }
  try {
    const res = await callKhanteBusiness({
      action: 'owner_manage_credit',
      sub_action: 'update_due_date',
      order_id: orderId,
      credit_due_at: `${document.getElementById('editCredDueIn').value}T23:59:59`
    });
    if (res?.order) patchLocalOrder(orderId, res.order);
    closeModal('ownerCreditModal');
    renderOwnerPortal();
    showToast('Credit due date updated!', 'success');
  } catch (err) {
    showToast(err.message || 'Could not update due date.', 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Update Due Date'; }
  }
}

async function ownerSaveRiderCreditDays(days) {
  const clean = Math.max(1, Math.min(730, Math.round(Number(days) || 90)));
  try {
    const res = await callKhanteBusiness({
      action: 'owner_update_business_profile',
      rider_credit_due_days: clean
    });
    if (res?.settings) storeSettings = res.settings;
    renderOwnerPortal();
    showToast(`Default rider credit period updated to ${clean} days.`, 'success');
  } catch (err) {
    showToast(err.message || 'Could not update credit period.', 'error');
  }
}

async function ownerSaveBusinessProfile(e) {
  e.preventDefault();
  if (!requirePrimaryOwnerUi('change store settings')) return;
  const btn = document.getElementById('profSaveBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
  try {
    const res = await callKhanteBusiness({
      action: 'owner_update_business_profile',
      owner_display_name: document.getElementById('profOwnerName').value.trim(),
      business_phone: document.getElementById('profBizPhone').value.trim(),
      secondary_phone: (document.getElementById('profSecondaryPhone')?.value || '').trim(),
      whatsapp_number: (document.getElementById('profWhatsappNo')?.value || '').trim(),
      contact_label_primary: (document.getElementById('profPrimaryLabel')?.value || 'Kitchen Desk').trim(),
      contact_label_secondary: (document.getElementById('profSecondaryLabel')?.value || 'Delivery Support').trim(),
      business_address: document.getElementById('profBizAddr').value.trim(),
      auto_open_time: document.getElementById('profAutoOpen')?.value || '21:00',
      auto_close_time: document.getElementById('profAutoClose')?.value || '04:00',
      rider_credit_due_days: Number(document.getElementById('profCreditDays').value || 90)
    });
    if (res?.settings) {
      storeSettings = { ...storeSettings, ...res.settings };
      broadcastStoreSettingsUpdate(storeSettings);
    }
    renderOwnerPortal();
    showToast('Store profile, auto hours, WhatsApp & contacts saved live!', 'success');
  } catch (err) {
    showToast(err.message || 'Could not save profile.', 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-check"></i> Save Store Profile, Hours &amp; Contacts'; }
  }
}

async function ownerAddCoOwnerSubmit(e) {
  e.preventDefault();
  const btn = document.getElementById('coOwnerAddBtn');
  const fullName = (document.getElementById('coOwnerNameIn')?.value || '').trim();
  const email = (document.getElementById('coOwnerEmailIn')?.value || '').trim().toLowerCase();
  const password = (document.getElementById('coOwnerPassIn')?.value || '').trim();
  if (!isValidRealEmail(email)) return showToast('Enter a valid Gmail / email address.', 'error');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Saving...'; }
  try {
    const res = await callKhanteBusiness({
      action: 'owner_add_co_owner',
      full_name: fullName,
      email,
      password
    });
    if (Array.isArray(res?.owners)) {
      coOwnersList = res.owners;
      coOwnersLoaded = true;
    }
    renderOwnerTabBody();
    showToast(`Owner access granted to ${email}! They can now sign in with their Gmail & password.`, 'success');
  } catch (err) {
    showToast(err.message || 'Could not add co-owner.', 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-user-plus"></i> Grant Owner Access'; }
  }
}

async function ownerRemoveCoOwner(userId, email) {
  if (!confirm(`Remove Owner Portal access from ${email}?`)) return;
  try {
    const res = await callKhanteBusiness({
      action: 'owner_remove_co_owner',
      user_id: userId
    });
    if (Array.isArray(res?.owners)) {
      coOwnersList = res.owners;
      coOwnersLoaded = true;
    }
    renderOwnerTabBody();
    showToast(`Removed Owner access from ${email}.`, 'info');
  } catch (err) {
    showToast(err.message || 'Could not remove co-owner.', 'error');
  }
}

async function ownerAddBusinessTx(e) {
  e.preventDefault();
  const payload = {
    tx_type: document.getElementById('txTypeIn').value,
    category: document.getElementById('txCatIn').value,
    title: document.getElementById('txTitleIn').value.trim(),
    amount: Math.max(1, Math.round(Number(document.getElementById('txAmtIn').value || 0))),
    payment_mode: document.getElementById('txPayIn').value,
    tx_date: document.getElementById('txDateIn').value || new Date().toISOString().slice(0, 10),
    note: document.getElementById('txNoteIn').value.trim(),
    created_by: currentUser?.id || null
  };
  const { data: insertedTx, error } = await sb.from('business_transactions').insert(payload).select('*').single();
  if (error) return showToast(error.message, 'error');
  if (insertedTx) businessTransactions.unshift(insertedTx);
  else await refreshOwnerFinanceOnly();
  logOwnerActivity('expense_add', 'added', `${payload.tx_type === 'expense' ? 'Expense' : 'Income'}: ${payload.title}`, `${formatRs(payload.amount)} (${payload.category} · ${payload.payment_mode})`);
  renderOwnerPortal();
  showToast(payload.tx_type === 'expense' ? 'Expense recorded!' : 'Income recorded!', 'success');
}

async function ownerDeleteBusinessTx(id) {
  const existing = businessTransactions.find(t => t.id === id);
  if (!confirm(`Delete entry "${existing?.title || ''}"?`)) return;
  businessTransactions = businessTransactions.filter(t => t.id !== id);
  renderOwnerPortal();
  const { error } = await sb.from('business_transactions').delete().eq('id', id);
  if (error) {
    await refreshOwnerFinanceOnly();
    renderOwnerPortal();
    return showToast(error.message, 'error');
  }
  logOwnerActivity('expense_delete', 'deleted', `Entry: ${existing?.title || id}`, `Deleted ${formatRs(existing?.amount || 0)}`);
  showToast('Entry deleted.', 'info');
}

function toggleSecretVisibility(inputId, btn) {
  kpTogglePasswordVisibility(inputId, btn);
}

async function ownerSaveGateway(e, provider) {
  e.preventDefault();
  const btn = document.getElementById(`gwSaveBtn_${provider}`);
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Saving...'; }
  try {
    const res = await callKhanteApi({
      action: 'owner_save_payment_gateway',
      provider,
      is_enabled: document.getElementById(`gwEnabled_${provider}`)?.checked ?? true,
      environment: document.getElementById(`gwEnv_${provider}`)?.value || 'sandbox',
      merchant_id: document.getElementById(`gwMerchant_${provider}`)?.value.trim() || '',
      public_key: document.getElementById(`gwPublic_${provider}`)?.value.trim() || '',
      secret_key: document.getElementById(`gwSecret_${provider}`)?.value.trim() || ''
    });
    const idx = paymentGateways.findIndex(g => g.provider === provider);
    if (idx >= 0) paymentGateways[idx] = res.gateway;
    else paymentGateways.push(res.gateway);
    renderOwnerTabBody();
    showToast(`${res.gateway.display_name} keys saved.`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Save ${provider.toUpperCase()}`; }
  }
}

async function ownerConfirmOrderPaid(orderId, orderCode) {
  const existing = orders.find(o => o.id === orderId);
  if (existing && String(existing.credit_type || 'none') !== 'none' && getOrderCreditBalance(existing) > 0) {
    return ownerQuickMarkCreditDone(orderId);
  }
  if (!confirm(`Confirm that you received payment for ${orderCode}?`)) return;
  const nowIso = new Date().toISOString();
  const patch = {
    payment_paid: true,
    payment_status: 'verified',
    payment_verified_at: nowIso,
    updated_at: nowIso
  };
  patchLocalOrder(orderId, patch);
  renderOwnerPortal();
  const { error } = await sb.from('orders').update(patch).eq('id', orderId);
  if (error) {
    await refreshOwnerOrdersOnly(false);
    renderOwnerPortal();
    return showToast(error.message, 'error');
  }
  logOwnerActivity('order_paid', 'paid', `Order ${orderCode}`, `Confirmed payment PAID (${formatRs(existing?.total || 0)})`);
  showToast(`Payment confirmed as PAID for ${orderCode}.`, 'success');
}

function ownerUploadGatewayQr(provider, input) {
  const file = input?.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = async () => {
      const maxDim = 420;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      try {
        const gw = paymentGateways.find(g => g.provider === provider);
        const res = await callKhanteApi({
          action: 'owner_save_payment_gateway',
          provider,
          is_enabled: gw?.is_enabled ?? true,
          environment: gw?.environment || 'sandbox',
          merchant_id: gw?.merchant_id || '',
          public_key: gw?.public_key || '',
          qr_image_url: dataUrl
        });
        const idx = paymentGateways.findIndex(g => g.provider === provider);
        if (idx >= 0) paymentGateways[idx] = res.gateway;
        else paymentGateways.push(res.gateway);
        renderOwnerTabBody();
        showToast(`${res.gateway.display_name} QR code uploaded & active!`, 'success');
      } catch (err) {
        showToast(err.message || 'Could not upload QR image.', 'error');
      }
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

async function ownerClearGatewayQr(provider) {
  try {
    const gw = paymentGateways.find(g => g.provider === provider);
    const res = await callKhanteApi({
      action: 'owner_save_payment_gateway',
      provider,
      is_enabled: gw?.is_enabled ?? true,
      environment: gw?.environment || 'sandbox',
      merchant_id: gw?.merchant_id || '',
      public_key: gw?.public_key || '',
      clear_qr: true
    });
    const idx = paymentGateways.findIndex(g => g.provider === provider);
    if (idx >= 0) paymentGateways[idx] = res.gateway;
    renderOwnerTabBody();
    showToast(`${provider.toUpperCase()} QR removed.`, 'info');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function ownerClearGatewaySecret(provider) {
  try {
    const gw = paymentGateways.find(g => g.provider === provider);
    const res = await callKhanteApi({
      action: 'owner_save_payment_gateway', provider, is_enabled: gw?.is_enabled ?? true,
      environment: gw?.environment || 'sandbox', merchant_id: gw?.merchant_id || '', public_key: gw?.public_key || '', clear_secret: true
    });
    const idx = paymentGateways.findIndex(g => g.provider === provider);
    if (idx >= 0) paymentGateways[idx] = res.gateway;
    renderOwnerTabBody();
    showToast(`${provider.toUpperCase()} secret cleared.`, 'info');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/* ==========================================================================
   INVENTORY & VENDORS MUTATIONS
   ========================================================================== */
function syncInvAddFromPct() {
  const price = Number(document.getElementById('invAddPrice')?.value || 0);
  const pctRaw = (document.getElementById('invAddPct')?.value || '').trim();
  const offerEl = document.getElementById('invAddOffer');
  if (!offerEl) return;
  if (!pctRaw || Number(pctRaw) <= 0 || price <= 0) {
    if (!pctRaw) offerEl.value = '';
    return;
  }
  const pct = Math.min(90, Math.max(1, Number(pctRaw)));
  offerEl.value = Math.max(1, Math.round(price * (1 - pct / 100)));
}

function syncInvRowFromPct(id) {
  const price = Number(document.getElementById(`invPrice_${id}`)?.value || 0);
  const pctRaw = (document.getElementById(`invPct_${id}`)?.value || '').trim();
  const offerEl = document.getElementById(`invOffer_${id}`);
  if (!offerEl) return;
  if (!pctRaw || Number(pctRaw) <= 0) {
    offerEl.value = '';
    return;
  }
  if (price <= 0) return;
  const pct = Math.min(90, Math.max(1, Number(pctRaw)));
  offerEl.value = Math.max(1, Math.round(price * (1 - pct / 100)));
}

async function ownerAddInventoryItem(e) {
  e.preventDefault();
  const cat = document.getElementById('invAddCat').value;
  const price = Number(document.getElementById('invAddPrice').value);
  const rawOffer = (document.getElementById('invAddOffer').value || '').trim();
  const offer_price = rawOffer ? Number(rawOffer) : null;
  if (offer_price && offer_price >= price) return showToast('Offer price must be lower than selling price.', 'error');

  const cost_price = Math.max(0, Number(document.getElementById('invAddCost').value || 0));
  const stock_qty = Math.max(0, Math.floor(Number(document.getElementById('invAddStock').value || 0)));
  const vendor_id = document.getElementById('invAddVendor').value || null;
  const name = document.getElementById('invAddName').value.trim();

  const { error } = await sb.from('menu_items').insert({
    name,
    price,
    offer_price,
    cost_price,
    stock_qty,
    vendor_id,
    category: cat,
    icon: CATEGORY_ICONS[cat] || 'fa-boxes-stacked',
    image_url: document.getElementById('invAddImg').value.trim() || CATEGORY_DEFAULT_IMAGES[cat] || 'assets/menu/liquor-default.jpg',
    badge: offer_price ? 'Offer' : cat.toUpperCase(),
    is_veg: !['liquors', 'momo', 'shitan', 'bhojan', 'curry', 'burger', 'pizza'].includes(cat),
    available: stock_qty > 0,
    description: document.getElementById('invAddDesc').value.trim() || `${cat.toUpperCase()} • Biratnagar Night Delivery`,
    sort_order: cat === 'liquors' ? 250 : (cat === 'party' ? 300 : (cat === 'cigarettes' ? 350 : (cat === 'momo' ? 10 : 50)))
  });
  if (error) return showToast(error.message, 'error');
  ownerShowAddInvForm = false;
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast(`Added "${name}" to Inventory & Menu.`, 'success');
}

async function ownerSaveInventoryRow(id) {
  const cost_price = Math.max(0, Number(document.getElementById(`invCost_${id}`)?.value || 0));
  const stock_qty = Math.max(0, Math.floor(Number(document.getElementById(`invStk_${id}`)?.value || 0)));
  const price = Number(document.getElementById(`invPrice_${id}`)?.value || 0);
  const rawPct = (document.getElementById(`invPct_${id}`)?.value || '').trim();
  const rawOffer = (document.getElementById(`invOffer_${id}`)?.value || '').trim();
  let offer_price = rawOffer ? Number(rawOffer) : null;
  if (!offer_price && rawPct && Number(rawPct) > 0 && Number(rawPct) < 100) {
    offer_price = Math.max(1, Math.round(price * (1 - Number(rawPct) / 100)));
  }
  if (!price || price <= 0) return showToast('Enter a valid selling price.', 'error');
  if (offer_price !== null && (offer_price <= 0 || offer_price >= price)) {
    return showToast('Offer price must be lower than selling price.', 'error');
  }

  const { error } = await sb.from('menu_items').update({
    cost_price,
    stock_qty,
    price,
    offer_price
  }).eq('id', id);
  if (error) return showToast(error.message, 'error');
  ownerEditingInvId = '';
  await loadAllOwnerData();
  renderOwnerTabBody();
  showToast('Inventory pricing & stock saved!', 'success');
}

async function ownerCreateVendor(e) {
  e.preventDefault();
  if (!requirePrimaryOwnerUi('add vendors')) return;
  const name = document.getElementById('vendName').value.trim();
  const phone = document.getElementById('vendPhone').value.trim();
  const category = document.getElementById('vendCat').value;
  const address = document.getElementById('vendAddress').value.trim() || 'Biratnagar';
  const notes = document.getElementById('vendNotes').value.trim();

  const { error } = await sb.from('vendors').insert({ name, phone, category, address, notes });
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('vendor_add', 'added', `Vendor: ${name}`, `Added ${category} vendor (${phone || 'no phone'})`);
  await loadAllOwnerData();
  renderOwnerPortal();
  showToast(`Vendor "${name}" added!`, 'success');
}

async function ownerDeleteVendor(id, name) {
  if (!requirePrimaryOwnerUi('delete vendors')) return;
  if (!confirm(`Delete vendor "${name}"?`)) return;
  const { error } = await sb.from('vendors').delete().eq('id', id);
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('vendor_delete', 'deleted', `Vendor: ${name}`, 'Deleted inventory vendor');
  await loadAllOwnerData();
  renderOwnerPortal();
  showToast('Vendor removed.', 'info');
}

function onPurchaseItemSelect(itemId) {
  const m = menuItems.find(x => x.id === itemId);
  if (!m) return;
  const nEl = document.getElementById('purItemName');
  const cEl = document.getElementById('purCategory');
  const uEl = document.getElementById('purUnitCost');
  if (nEl) nEl.value = m.name;
  if (cEl && [...cEl.options].some(o => o.value === m.category)) cEl.value = m.category;
  if (uEl && Number(m.cost_price) > 0) uEl.value = m.cost_price;
  updatePurTotalPreview();
}

function updatePurTotalPreview() {
  const unit = Number(document.getElementById('purUnitCost')?.value || 0);
  const qty = Number(document.getElementById('purQty')?.value || 0);
  const el = document.getElementById('purTotalPreview');
  if (el) el.textContent = formatRs(Math.round(unit * qty));
}

async function ownerRecordVendorPurchase(e) {
  e.preventDefault();
  if (!requirePrimaryOwnerUi('record vendor purchases')) return;
  const vendor_id = document.getElementById('purVendorId').value;
  const menu_item_id = document.getElementById('purMenuItemId').value || null;
  const item_name = document.getElementById('purItemName').value.trim();
  const category = document.getElementById('purCategory').value;
  const unit_cost = Number(document.getElementById('purUnitCost').value);
  const quantity = Math.max(1, Math.floor(Number(document.getElementById('purQty').value)));
  const total_cost = Math.round(unit_cost * quantity * 100) / 100;
  const invoice_no = document.getElementById('purInvoice').value.trim();
  const notes = document.getElementById('purNotes').value.trim();

  if (!vendor_id || !item_name || unit_cost <= 0) return showToast('Select a vendor and enter valid purchase details.', 'error');

  const { error: purErr } = await sb.from('vendor_purchases').insert({
    vendor_id,
    menu_item_id,
    item_name,
    category,
    quantity,
    unit_cost,
    total_cost,
    invoice_no,
    notes,
    created_by: currentUser.id
  });
  if (purErr) return showToast(purErr.message, 'error');

  // Auto-update linked item's purchase cost, vendor, and add stock quantity
  if (menu_item_id) {
    const existing = menuItems.find(m => m.id === menu_item_id);
    const nextStock = (Number(existing?.stock_qty) || 0) + quantity;
    await sb.from('menu_items').update({
      cost_price: unit_cost,
      stock_qty: nextStock,
      vendor_id,
      available: true
    }).eq('id', menu_item_id);
  }

  await loadAllOwnerData();
  renderOwnerPortal();
  showToast(`Saved vendor purchase: ${quantity}× ${item_name} @ ${formatRs(unit_cost)}`, 'success');
}

async function ownerDeletePurchase(id) {
  if (!requirePrimaryOwnerUi('delete vendor purchase records')) return;
  if (!confirm('Delete this purchase log entry?')) return;
  const { error } = await sb.from('vendor_purchases').delete().eq('id', id);
  if (error) return showToast(error.message, 'error');
  logOwnerActivity('vendor_purchase_delete', 'deleted', 'Vendor Purchase', `Deleted purchase entry ${id.slice(0, 8)}`);
  await loadAllOwnerData();
  renderOwnerPortal();
  showToast('Purchase record deleted.', 'info');
}

/* ==========================================================================
   AUTO SCHEDULE PRESETS & LIVE PREVIEW (Owner Store Settings)
   ========================================================================== */
function updateStoreSchedulePreview() {
  const openVal = document.getElementById('profAutoOpen')?.value || '21:00';
  const closeVal = document.getElementById('profAutoClose')?.value || '04:00';
  const el = document.getElementById('profSchedulePreview');
  if (el) {
    el.textContent = getStoreScheduleLabels({ auto_open_time: openVal, auto_close_time: closeVal }).rangeFull;
  }
}

function applyStoreSchedulePreset(openHHMM, closeHHMM) {
  const oEl = document.getElementById('profAutoOpen');
  const cEl = document.getElementById('profAutoClose');
  if (oEl) oEl.value = openHHMM;
  if (cEl) cEl.value = closeHHMM;
  updateStoreSchedulePreview();
}

/* ==========================================================================
   EDIT CREDIT RECORD MODAL (Allowed for Primary Owner + Authorized Co-Owner;
   Every change is logged to owner_audit_logs for Primary Owner review)
   ========================================================================== */
function openEditCreditModal(orderId) {
  const o = orders.find(x => x.id === orderId);
  if (!o) return;
  ensureOwnerCreditModal();
  const curDate = o.credit_due_at
    ? new Date(o.credit_due_at).toISOString().slice(0, 10)
    : new Date(Date.now() + Math.max(1, Number(storeSettings.rider_credit_due_days ?? 90)) * 86400000).toISOString().slice(0, 10);
  const activeParties = creditParties.filter(p => p.is_active);
  document.getElementById('ownerCreditModalTitle').innerHTML = `<i class="fa-solid fa-pen-to-square" style="color:var(--crimson);"></i> Edit Credit Record`;
  document.getElementById('ownerCreditModalBody').innerHTML = `
    <form onsubmit="submitEditCredit(event, '${o.id}')" class="form-grid">
      <div class="note-box" style="font-size:0.78rem;">
        <strong>${escapeHtml(formatOrderTitleCode(o, orders))}</strong> · ${o.credit_type === 'rider_credit' ? 'Rider Credit' : 'Owner Credit (Udharo)'}
        ${!isPrimaryOwner() ? '<br/><span style="color:#b45309;"><i class="fa-solid fa-shield-halved"></i> All edits are recorded in the Owner Activity Log.</span>' : ''}
      </div>
      ${activeParties.length > 0 ? `
        <div class="form-group">
          <label class="form-label">Quick-Fill Approved Party</label>
          <select class="form-select" onchange="const p=creditParties.find(x=>x.id===this.value); if(p){ document.getElementById('ecPartyName').value=p.full_name||''; if(p.phone) document.getElementById('ecPartyPhone').value=p.phone; }">
            <option value="">-- Keep current or pick party --</option>
            ${activeParties.map(p => `<option value="${p.id}">${escapeHtml(p.full_name)}${p.phone ? ` (${escapeHtml(p.phone)})` : ''}</option>`).join('')}
          </select>
        </div>
      ` : ''}
      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Party Name <span class="req">*</span></label>
          <input type="text" id="ecPartyName" class="form-input" value="${escapeHtml(o.credit_party_name || o.customer_name || '')}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Party Phone</label>
          <input type="tel" id="ecPartyPhone" class="form-input" value="${escapeHtml(o.credit_party_phone || o.customer_phone || '')}" />
        </div>
      </div>
      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Credit Total (Rs.) <span class="req">*</span></label>
          <input type="number" id="ecTotal" class="form-input" value="${Math.max(0, Math.round(Number(o.total || 0)))}" min="0" required />
        </div>
        <div class="form-group">
          <label class="form-label">Amount Paid (Rs.)</label>
          <input type="number" id="ecPaidAmt" class="form-input" value="${Math.max(0, Math.round(Number(o.credit_paid_amount || 0)))}" min="0" required />
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Due Date <span class="req">*</span></label>
        <input type="date" id="ecDueDate" class="form-input" value="${curDate}" required />
      </div>
      <div class="form-group">
        <label class="form-label">Credit Note</label>
        <input type="text" id="ecNote" class="form-input" value="${escapeHtml(o.credit_note || '')}" placeholder="Optional payment or edit note" />
      </div>
      <div style="display:flex; gap:8px;">
        <button type="button" class="btn btn-ghost btn-block" onclick="closeModal('ownerCreditModal')">Cancel</button>
        <button type="submit" id="ecSaveBtn" class="btn btn-primary btn-block"><i class="fa-solid fa-check"></i> Save Credit Changes</button>
      </div>
    </form>
  `;
  openModal('ownerCreditModal');
}

async function submitEditCredit(e, orderId) {
  e.preventDefault();
  const btn = document.getElementById('ecSaveBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Saving...'; }
  try {
    const res = await callKhanteBusiness({
      action: 'owner_manage_credit',
      sub_action: 'edit_credit',
      order_id: orderId,
      party_name: document.getElementById('ecPartyName').value.trim(),
      party_phone: document.getElementById('ecPartyPhone').value.trim(),
      total: Number(document.getElementById('ecTotal').value || 0),
      credit_paid_amount: Number(document.getElementById('ecPaidAmt').value || 0),
      credit_due_at: `${document.getElementById('ecDueDate').value}T23:59:59`,
      note: document.getElementById('ecNote').value.trim()
    });
    if (res?.order) patchLocalOrder(orderId, res.order);
    closeModal('ownerCreditModal');
    renderOwnerPortal();
    showToast('Credit record updated & logged!', 'success');
  } catch (err) {
    showToast(err.message || 'Could not update credit.', 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-check"></i> Save Credit Changes'; }
  }
}

/* ==========================================================================
   STAFF & SALARY MANAGEMENT (Cooks, Riders & Custom Team + Give Money/Salary)
   ========================================================================== */
function getStaffRoleMeta(role) {
  const r = String(role || 'cook').trim().toLowerCase();
  if (r === 'cook' || r === 'chef') return { label: 'Cook', icon: 'fa-kitchen-set', color: '#b45309', bg: 'rgba(245,158,11,0.14)' };
  if (r === 'rider' || r === 'delivery') return { label: 'Rider', icon: 'fa-motorcycle', color: '#0369a1', bg: 'rgba(14,165,233,0.14)' };
  if (r === 'helper' || r === 'kitchen helper') return { label: 'Kitchen Helper', icon: 'fa-utensils', color: '#7c3aed', bg: 'rgba(124,58,237,0.14)' };
  if (r === 'cashier' || r === 'manager') return { label: r.charAt(0).toUpperCase() + r.slice(1), icon: 'fa-user-tie', color: '#15803d', bg: 'rgba(22,163,74,0.14)' };
  if (r === 'cleaner') return { label: 'Cleaner', icon: 'fa-broom', color: '#475569', bg: 'rgba(100,116,139,0.14)' };
  const cleanLabel = String(role || 'Staff').trim();
  return { label: cleanLabel.charAt(0).toUpperCase() + cleanLabel.slice(1), icon: 'fa-id-badge', color: 'var(--crimson)', bg: 'rgba(119,39,40,0.12)' };
}

function computeStaffMonthSummary(st) {
  const list = staffPayments.filter(p => p.staff_id === st.id);
  const monthPrefix = new Date().toISOString().slice(0, 7);
  const monthPaid = list
    .filter(p => String(p.paid_date || (p.created_at || '').slice(0, 10)).startsWith(monthPrefix))
    .reduce((s, p) => s + Number(p.amount || 0), 0);
  const allTimePaid = list.reduce((s, p) => s + Number(p.amount || 0), 0);
  return { monthPaid, allTimePaid, totalCount: list.length, recentPayments: list };
}

function onOwnerStaffSearchInput(val) {
  ownerStaffSearch = String(val || '');
  renderOwnerTabBody();
  const inp = document.getElementById('ownerStaffSearchInput');
  if (inp) {
    inp.focus();
    const len = inp.value.length;
    try { inp.setSelectionRange(len, len); } catch (_) {}
  }
}

function ensureStaffModal() {
  let m = document.getElementById('ownerStaffModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'ownerStaffModal';
  m.className = 'modal-backdrop';
  m.style.zIndex = '120';
  m.setAttribute('onclick', "if(event.target===this) closeModal('ownerStaffModal')");
  m.innerHTML = `
    <div class="modal-sheet" style="max-width:480px;">
      <div class="sheet-handle"></div>
      <div class="modal-head">
        <h3 id="ownerStaffModalTitle" class="modal-title"><i class="fa-solid fa-users" style="color:var(--crimson);"></i> Staff</h3>
        <button type="button" class="close-btn" onclick="closeModal('ownerStaffModal')" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div id="ownerStaffModalBody"></div>
    </div>
  `;
  document.body.appendChild(m);
  return m;
}

function onStaffRoleSelectChange(val) {
  const customWrap = document.getElementById('stCustomRoleWrap');
  if (customWrap) customWrap.classList.toggle('hidden', val !== 'custom');
}

function openStaffMemberModal(staffId = '') {
  if (!requirePrimaryOwnerUi('add or edit staff members')) return;
  const existing = staffId ? staffMembers.find(x => x.id === staffId) : null;
  ensureStaffModal();
  const presetRoles = ['cook', 'rider', 'helper', 'cashier', 'manager', 'cleaner'];
  const curRole = String(existing?.role || 'cook').toLowerCase();
  const isCustomRole = existing && !presetRoles.includes(curRole);
  const todayStr = new Date().toISOString().slice(0, 10);

  document.getElementById('ownerStaffModalTitle').innerHTML = `<i class="fa-solid ${existing ? 'fa-pen' : 'fa-user-plus'}" style="color:var(--crimson);"></i> ${existing ? 'Edit Staff & Salary' : 'Add New Staff Member'}`;
  document.getElementById('ownerStaffModalBody').innerHTML = `
    <form onsubmit="submitStaffMemberForm(event, '${existing ? existing.id : ''}')" class="form-grid">
      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Staff Full Name <span class="req">*</span></label>
          <input type="text" id="stNameIn" class="form-input" value="${escapeHtml(existing?.full_name || '')}" placeholder="e.g. Hari Bahadur" required />
        </div>
        <div class="form-group">
          <label class="form-label">Phone Number</label>
          <input type="tel" id="stPhoneIn" class="form-input" value="${escapeHtml(existing?.phone || '')}" placeholder="98XXXXXXXX" />
        </div>
      </div>

      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Staff Role <span class="req">*</span></label>
          <select id="stRoleSel" class="form-select" onchange="onStaffRoleSelectChange(this.value)">
            <option value="cook" ${!isCustomRole && curRole === 'cook' ? 'selected' : ''}>Cook / Chef</option>
            <option value="rider" ${!isCustomRole && curRole === 'rider' ? 'selected' : ''}>Rider / Delivery</option>
            <option value="helper" ${!isCustomRole && curRole === 'helper' ? 'selected' : ''}>Kitchen Helper</option>
            <option value="cashier" ${!isCustomRole && curRole === 'cashier' ? 'selected' : ''}>Cashier</option>
            <option value="manager" ${!isCustomRole && curRole === 'manager' ? 'selected' : ''}>Manager</option>
            <option value="cleaner" ${!isCustomRole && curRole === 'cleaner' ? 'selected' : ''}>Cleaner</option>
            <option value="custom" ${isCustomRole ? 'selected' : ''}>Other / Custom Role</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Joined Date</label>
          <input type="date" id="stJoinDateIn" class="form-input" value="${escapeHtml(existing?.joined_date || todayStr)}" />
        </div>
      </div>

      <div id="stCustomRoleWrap" class="form-group ${isCustomRole ? '' : 'hidden'}">
        <label class="form-label">Custom Role Name</label>
        <input type="text" id="stCustomRoleIn" class="form-input" value="${isCustomRole ? escapeHtml(existing.role) : ''}" placeholder="e.g. Tandoor Master, Security" />
      </div>

      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Salary / Pay Type (Editable)</label>
          <select id="stPayTypeSel" class="form-select">
            <option value="monthly" ${(existing?.pay_type || 'monthly') === 'monthly' ? 'selected' : ''}>Monthly Salary</option>
            <option value="daily" ${existing?.pay_type === 'daily' ? 'selected' : ''}>Daily Wage</option>
            <option value="weekly" ${existing?.pay_type === 'weekly' ? 'selected' : ''}>Weekly Wage</option>
            <option value="custom" ${existing?.pay_type === 'custom' ? 'selected' : ''}>Custom / Per Shift</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Salary / Rate Amount (Rs.)</label>
          <input type="number" id="stBaseSalaryIn" class="form-input" value="${Number(existing?.base_salary || 0)}" min="0" placeholder="e.g. 18000" required />
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">Notes (Optional)</label>
        <input type="text" id="stNoteIn" class="form-input" value="${escapeHtml(existing?.note || '')}" placeholder="Shift, address, ID note..." />
      </div>

      <label style="display:flex; align-items:center; gap:8px; font-size:0.84rem; font-weight:600; cursor:pointer;">
        <input type="checkbox" id="stActiveIn" ${existing ? (existing.is_active !== false ? 'checked' : '') : 'checked'} />
        Active Staff Member
      </label>

      <div style="display:flex; gap:8px;">
        <button type="button" class="btn btn-ghost btn-block" onclick="closeModal('ownerStaffModal')">Cancel</button>
        <button type="submit" id="stSaveBtn" class="btn btn-primary btn-block"><i class="fa-solid fa-check"></i> ${existing ? 'Update Staff' : 'Add Staff'}</button>
      </div>
    </form>
  `;
  openModal('ownerStaffModal');
}

async function submitStaffMemberForm(e, staffId = '') {
  e.preventDefault();
  if (!requirePrimaryOwnerUi('save staff details')) return;
  const btn = document.getElementById('stSaveBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Saving...'; }

  const selRole = document.getElementById('stRoleSel').value;
  const customRole = (document.getElementById('stCustomRoleIn')?.value || '').trim();
  const role = (selRole === 'custom' ? (customRole || 'staff') : selRole).slice(0, 40);
  const payload = {
    full_name: document.getElementById('stNameIn').value.trim(),
    role,
    phone: document.getElementById('stPhoneIn').value.trim(),
    pay_type: document.getElementById('stPayTypeSel').value,
    base_salary: Math.max(0, Math.round(Number(document.getElementById('stBaseSalaryIn').value || 0))),
    joined_date: document.getElementById('stJoinDateIn').value || new Date().toISOString().slice(0, 10),
    note: document.getElementById('stNoteIn').value.trim(),
    is_active: Boolean(document.getElementById('stActiveIn')?.checked),
    updated_at: new Date().toISOString()
  };

  try {
    if (staffId) {
      const { data, error } = await sb.from('staff_members').update(payload).eq('id', staffId).select('*').single();
      if (error) throw error;
      const idx = staffMembers.findIndex(x => x.id === staffId);
      if (idx >= 0 && data) staffMembers[idx] = data;
      logOwnerActivity('staff_edit', 'changed', `Staff: ${payload.full_name}`, `Updated ${payload.role} · ${payload.pay_type} ${formatRs(payload.base_salary)}`);
      showToast(`Updated staff "${payload.full_name}".`, 'success');
    } else {
      const { data, error } = await sb.from('staff_members').insert({ ...payload, created_by: currentUser?.id || null }).select('*').single();
      if (error) throw error;
      if (data) staffMembers.unshift(data);
      logOwnerActivity('staff_add', 'added', `Staff: ${payload.full_name}`, `Added ${payload.role} · ${payload.pay_type} ${formatRs(payload.base_salary)}`);
      showToast(`Added ${payload.full_name} (${payload.role}) to Staff!`, 'success');
    }
    closeModal('ownerStaffModal');
    renderOwnerPortal();
  } catch (err) {
    showToast(err.message || 'Could not save staff member.', 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = `<i class="fa-solid fa-check"></i> ${staffId ? 'Update Staff' : 'Add Staff'}`; }
  }
}

async function ownerDeleteStaffMember(staffId, name) {
  if (!requirePrimaryOwnerUi('delete staff members')) return;
  if (!confirm(`Delete staff member "${name}" and their payment history?`)) return;
  const { error } = await sb.from('staff_members').delete().eq('id', staffId);
  if (error) return showToast(error.message, 'error');
  staffMembers = staffMembers.filter(x => x.id !== staffId);
  staffPayments = staffPayments.filter(x => x.staff_id !== staffId);
  logOwnerActivity('staff_delete', 'deleted', `Staff: ${name}`, 'Deleted staff member from roster');
  renderOwnerPortal();
  showToast(`Deleted "${name}" from Staff.`, 'info');
}

function openGiveStaffMoneyModal(staffId, paymentId = '') {
  if (!requirePrimaryOwnerUi('give salary or money to staff')) return;
  const st = staffMembers.find(x => x.id === staffId);
  if (!st) return;
  const existing = paymentId ? staffPayments.find(x => x.id === paymentId) : null;
  ensureStaffModal();
  const todayStr = new Date().toISOString().slice(0, 10);
  const stats = computeStaffMonthSummary(st);
  const suggestedAmt = existing ? Number(existing.amount || 0) : (st.pay_type === 'monthly' && Number(st.base_salary || 0) > 0 ? Math.max(500, Number(st.base_salary) - stats.monthPaid) : Number(st.base_salary || 0));

  document.getElementById('ownerStaffModalTitle').innerHTML = `<i class="fa-solid fa-hand-holding-dollar" style="color:var(--open);"></i> ${existing ? 'Edit Staff Payment' : 'Give Money / Salary'}`;
  document.getElementById('ownerStaffModalBody').innerHTML = `
    <form onsubmit="submitGiveStaffMoney(event, '${st.id}', '${existing ? existing.id : ''}')" class="form-grid">
      <div class="note-box" style="font-size:0.78rem;">
        <strong>${escapeHtml(st.full_name)}</strong> (${escapeHtml(getStaffRoleMeta(st.role).label)})<br/>
        Base Rate: <strong>${formatRs(st.base_salary || 0)}</strong> (${escapeHtml(st.pay_type || 'monthly')}) · Given This Month: <strong style="color:var(--open-text);">${formatRs(stats.monthPaid)}</strong>
      </div>

      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Payment Type <span class="req">*</span></label>
          <select id="spTypeSel" class="form-select">
            <option value="salary" ${(existing?.payment_type || 'salary') === 'salary' ? 'selected' : ''}>Salary</option>
            <option value="advance" ${existing?.payment_type === 'advance' ? 'selected' : ''}>Advance Money</option>
            <option value="wage" ${existing?.payment_type === 'wage' ? 'selected' : ''}>Daily / Weekly Wage</option>
            <option value="bonus" ${existing?.payment_type === 'bonus' ? 'selected' : ''}>Bonus / Tip</option>
            <option value="other" ${existing?.payment_type === 'other' ? 'selected' : ''}>Allowance / Other</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Amount Given (Rs.) <span class="req">*</span></label>
          <input type="number" id="spAmtIn" class="form-input" value="${suggestedAmt > 0 ? suggestedAmt : ''}" min="1" placeholder="e.g. 5000" required />
        </div>
      </div>

      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Payment Mode</label>
          <select id="spModeSel" class="form-select">
            <option value="Cash" ${(existing?.payment_mode || 'Cash') === 'Cash' ? 'selected' : ''}>Cash</option>
            <option value="eSewa" ${existing?.payment_mode === 'eSewa' ? 'selected' : ''}>eSewa</option>
            <option value="Khalti" ${existing?.payment_mode === 'Khalti' ? 'selected' : ''}>Khalti</option>
            <option value="Bank / Fonepay" ${existing?.payment_mode === 'Bank / Fonepay' ? 'selected' : ''}>Bank / Fonepay</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Date</label>
          <input type="date" id="spDateIn" class="form-input" value="${escapeHtml(existing?.paid_date || todayStr)}" required />
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">Note (Optional)</label>
        <input type="text" id="spNoteIn" class="form-input" value="${escapeHtml(existing?.note || '')}" placeholder="e.g. Monthly salary, Advance for home..." />
      </div>

      <div style="display:flex; gap:8px;">
        <button type="button" class="btn btn-ghost btn-block" onclick="closeModal('ownerStaffModal')">Cancel</button>
        <button type="submit" id="spSaveBtn" class="btn btn-success btn-block"><i class="fa-solid fa-check"></i> ${existing ? 'Update Payment' : 'Confirm Give Money'}</button>
      </div>
    </form>
  `;
  openModal('ownerStaffModal');
}

async function submitGiveStaffMoney(e, staffId, paymentId = '') {
  e.preventDefault();
  if (!requirePrimaryOwnerUi('record staff payments')) return;
  const st = staffMembers.find(x => x.id === staffId);
  const btn = document.getElementById('spSaveBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Saving...'; }

  const payload = {
    staff_id: staffId,
    payment_type: document.getElementById('spTypeSel').value,
    amount: Math.max(1, Math.round(Number(document.getElementById('spAmtIn').value || 0))),
    payment_mode: document.getElementById('spModeSel').value,
    paid_date: document.getElementById('spDateIn').value || new Date().toISOString().slice(0, 10),
    note: document.getElementById('spNoteIn').value.trim(),
    updated_at: new Date().toISOString()
  };

  try {
    if (paymentId) {
      const { data, error } = await sb.from('staff_payments').update(payload).eq('id', paymentId).select('*').single();
      if (error) throw error;
      const idx = staffPayments.findIndex(x => x.id === paymentId);
      if (idx >= 0 && data) staffPayments[idx] = data;
      logOwnerActivity('staff_payment_edit', 'changed', `Staff Pay: ${st?.full_name || 'Staff'}`, `Updated ${payload.payment_type}: ${formatRs(payload.amount)} (${payload.payment_mode})`);
      showToast(`Updated payment for ${st?.full_name || 'staff'}.`, 'success');
    } else {
      const { data, error } = await sb.from('staff_payments').insert({ ...payload, paid_by: currentUser?.id || null }).select('*').single();
      if (error) throw error;
      if (data) staffPayments.unshift(data);
      logOwnerActivity('staff_paid', 'paid', `Staff: ${st?.full_name || 'Staff'}`, `Gave ${formatRs(payload.amount)} (${payload.payment_type} · ${payload.payment_mode})${payload.note ? ` — ${payload.note}` : ''}`);
      showToast(`Recorded ${formatRs(payload.amount)} ${payload.payment_type} to ${st?.full_name || 'staff'}!`, 'success');
    }
    closeModal('ownerStaffModal');
    renderOwnerPortal();
  } catch (err) {
    showToast(err.message || 'Could not save staff payment.', 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = `<i class="fa-solid fa-check"></i> ${paymentId ? 'Update Payment' : 'Confirm Give Money'}`; }
  }
}

async function ownerDeleteStaffPayment(paymentId, staffName) {
  if (!requirePrimaryOwnerUi('delete staff payment entries')) return;
  if (!confirm(`Delete this payment record for "${staffName}"?`)) return;
  const { error } = await sb.from('staff_payments').delete().eq('id', paymentId);
  if (error) return showToast(error.message, 'error');
  staffPayments = staffPayments.filter(x => x.id !== paymentId);
  logOwnerActivity('staff_payment_delete', 'deleted', `Staff Pay: ${staffName}`, 'Deleted staff payment entry');
  renderOwnerPortal();
  showToast('Payment entry deleted.', 'info');
}

/* ==========================================================================
   CR GOOD VENDOR — Separate Standalone Credit Ledger (Primary Owner ONLY)
   ========================================================================== */
function isCrGoodOverdue(entry) {
  if (!entry || entry.status === 'paid' || !entry.due_date) return false;
  const dueMs = new Date(`${entry.due_date}T23:59:59`).getTime();
  return Number.isFinite(dueMs) && dueMs < Date.now();
}

function computeTotalCrGoodDue() {
  return crGoodVendors.reduce((sum, e) => {
    if (e.status === 'paid') return sum;
    return sum + Math.max(0, Number(e.amount || 0) - Number(e.paid_amount || 0));
  }, 0);
}

function onOwnerCrGoodSearchInput(val) {
  ownerCrGoodSearch = String(val || '');
  renderOwnerTabBody();
  const inp = document.getElementById('ownerCrGoodSearchInput');
  if (inp) {
    inp.focus();
    const len = inp.value.length;
    try { inp.setSelectionRange(len, len); } catch (_) {}
  }
}

function ensureCrGoodModal() {
  let m = document.getElementById('ownerCrGoodModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'ownerCrGoodModal';
  m.className = 'modal-backdrop';
  m.style.zIndex = '121';
  m.setAttribute('onclick', "if(event.target===this) closeModal('ownerCrGoodModal')");
  m.innerHTML = `
    <div class="modal-sheet" style="max-width:460px;">
      <div class="sheet-handle"></div>
      <div class="modal-head">
        <h3 id="ownerCrGoodModalTitle" class="modal-title"><i class="fa-solid fa-receipt" style="color:var(--crimson);"></i> CR Good Vendor</h3>
        <button type="button" class="close-btn" onclick="closeModal('ownerCrGoodModal')" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div id="ownerCrGoodModalBody"></div>
    </div>
  `;
  document.body.appendChild(m);
  return m;
}

async function ownerAddCrGoodEntry(e) {
  e.preventDefault();
  if (!requirePrimaryOwnerUi('add CR Good Vendor entries')) return;
  const btn = document.getElementById('crgAddBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Saving...'; }

  const payload = {
    vendor_name: document.getElementById('crgNameIn').value.trim(),
    item_details: document.getElementById('crgItemIn').value.trim(),
    amount: Math.max(1, Math.round(Number(document.getElementById('crgAmtIn').value || 0))),
    paid_amount: 0,
    status: 'unpaid',
    payment_mode: 'Credit',
    phone: (document.getElementById('crgPhoneIn')?.value || '').trim(),
    taken_date: document.getElementById('crgTakenDateIn')?.value || new Date().toISOString().slice(0, 10),
    due_date: (document.getElementById('crgDueDateIn')?.value || '').trim() || null,
    note: (document.getElementById('crgNoteIn')?.value || '').trim(),
    created_by: currentUser?.id || null
  };

  try {
    const { data, error } = await sb.from('cr_good_vendors').insert(payload).select('*').single();
    if (error) throw error;
    if (data) crGoodVendors.unshift(data);
    ownerShowAddCrGoodForm = false;
    logOwnerActivity('cr_good_add', 'added', `CR Good Vendor: ${payload.vendor_name}`, `Added ${formatRs(payload.amount)} — ${payload.item_details}`);
    renderOwnerPortal();
    showToast(`Saved CR Good Vendor entry for "${payload.vendor_name}"!`, 'success');
  } catch (err) {
    showToast(err.message || 'Could not save entry.', 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-check"></i> Save CR Good Entry'; }
  }
}

async function ownerMarkCrGoodPaid(entryId) {
  if (!requirePrimaryOwnerUi('mark CR Good Vendor entries paid')) return;
  const e = crGoodVendors.find(x => x.id === entryId);
  if (!e) return;
  const rem = Math.max(0, Number(e.amount || 0) - Number(e.paid_amount || 0));
  if (!confirm(`Mark "${e.vendor_name}" (${formatRs(rem)} remaining) as PAID?`)) return;

  const nowIso = new Date().toISOString();
  const { data, error } = await sb
    .from('cr_good_vendors')
    .update({ paid_amount: e.amount, status: 'paid', paid_at: nowIso, updated_at: nowIso })
    .eq('id', entryId)
    .select('*')
    .single();
  if (error) return showToast(error.message, 'error');
  const idx = crGoodVendors.findIndex(x => x.id === entryId);
  if (idx >= 0 && data) crGoodVendors[idx] = data;
  logOwnerActivity('cr_good_paid', 'paid', `CR Good Vendor: ${e.vendor_name}`, `Marked PAID: ${formatRs(e.amount)} (${e.item_details})`);
  renderOwnerPortal();
  showToast(`Marked "${e.vendor_name}" PAID!`, 'success');
}

function openCrGoodPartialPayModal(entryId) {
  if (!requirePrimaryOwnerUi('record partial payment')) return;
  const e = crGoodVendors.find(x => x.id === entryId);
  if (!e) return;
  const paidAmt = Math.min(Number(e.amount || 0), Number(e.paid_amount || 0));
  const rem = Math.max(0, Number(e.amount || 0) - paidAmt);
  ensureCrGoodModal();
  document.getElementById('ownerCrGoodModalTitle').innerHTML = `<i class="fa-solid fa-money-bill-wave" style="color:var(--open);"></i> Pay CR Good Vendor`;
  document.getElementById('ownerCrGoodModalBody').innerHTML = `
    <form onsubmit="submitCrGoodPartialPay(event, '${e.id}')" class="form-grid">
      <div class="note-box" style="font-size:0.78rem;">
        <strong>${escapeHtml(e.vendor_name)}</strong> · ${escapeHtml(e.item_details)}<br/>
        Total: ${formatRs(e.amount)} · Paid: ${formatRs(paidAmt)} · <strong>Remaining: ${formatRs(rem)}</strong>
      </div>
      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Amount Paid Now (Rs.) <span class="req">*</span></label>
          <input type="number" id="crgPayNowIn" class="form-input" value="${rem}" min="1" max="${rem}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Payment Mode</label>
          <select id="crgPayModeSel" class="form-select">
            <option value="Cash">Cash</option>
            <option value="eSewa">eSewa</option>
            <option value="Khalti">Khalti</option>
            <option value="Bank / Fonepay">Bank / Fonepay</option>
          </select>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Note (Optional)</label>
        <input type="text" id="crgPayNoteIn" class="form-input" placeholder="Optional payment note" />
      </div>
      <div style="display:flex; gap:8px;">
        <button type="button" class="btn btn-ghost btn-block" onclick="closeModal('ownerCrGoodModal')">Cancel</button>
        <button type="submit" id="crgPayBtn" class="btn btn-success btn-block"><i class="fa-solid fa-check"></i> Confirm Payment</button>
      </div>
    </form>
  `;
  openModal('ownerCrGoodModal');
}

async function submitCrGoodPartialPay(ev, entryId) {
  ev.preventDefault();
  const e = crGoodVendors.find(x => x.id === entryId);
  if (!e) return;
  const btn = document.getElementById('crgPayBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Saving...'; }

  const delta = Math.max(1, Math.round(Number(document.getElementById('crgPayNowIn').value || 0)));
  const mode = document.getElementById('crgPayModeSel').value;
  const extraNote = document.getElementById('crgPayNoteIn').value.trim();
  const nextPaid = Math.min(Number(e.amount || 0), Number(e.paid_amount || 0) + delta);
  const isFull = nextPaid >= Number(e.amount || 0);
  const notePart = extraNote ? `Paid Rs.${delta} (${mode}): ${extraNote}` : `Paid Rs.${delta} (${mode})`;
  const mergedNote = [e.note, notePart].filter(Boolean).join(' | ').slice(0, 400);
  const nowIso = new Date().toISOString();

  try {
    const { data, error } = await sb
      .from('cr_good_vendors')
      .update({
        paid_amount: nextPaid,
        status: isFull ? 'paid' : 'partial',
        payment_mode: mode,
        paid_at: isFull ? nowIso : e.paid_at,
        note: mergedNote,
        updated_at: nowIso
      })
      .eq('id', entryId)
      .select('*')
      .single();
    if (error) throw error;
    const idx = crGoodVendors.findIndex(x => x.id === entryId);
    if (idx >= 0 && data) crGoodVendors[idx] = data;
    logOwnerActivity('cr_good_paid', 'paid', `CR Good Vendor: ${e.vendor_name}`, `Paid ${formatRs(delta)} (${mode})${isFull ? ' — Fully Paid' : ''}`);
    closeModal('ownerCrGoodModal');
    renderOwnerPortal();
    showToast(isFull ? `Fully paid "${e.vendor_name}"!` : `Recorded ${formatRs(delta)} payment.`, 'success');
  } catch (err) {
    showToast(err.message || 'Could not record payment.', 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-check"></i> Confirm Payment'; }
  }
}

function openEditCrGoodModal(entryId) {
  if (!requirePrimaryOwnerUi('edit CR Good Vendor entries')) return;
  const e = crGoodVendors.find(x => x.id === entryId);
  if (!e) return;
  ensureCrGoodModal();
  document.getElementById('ownerCrGoodModalTitle').innerHTML = `<i class="fa-solid fa-pen" style="color:var(--crimson);"></i> Edit CR Good Entry`;
  document.getElementById('ownerCrGoodModalBody').innerHTML = `
    <form onsubmit="submitEditCrGood(event, '${e.id}')" class="form-grid">
      <div class="form-group">
        <label class="form-label">Name / From Whom <span class="req">*</span></label>
        <input type="text" id="ecrgName" class="form-input" value="${escapeHtml(e.vendor_name || '')}" required />
      </div>
      <div class="form-group">
        <label class="form-label">Goods / What Taken <span class="req">*</span></label>
        <input type="text" id="ecrgItem" class="form-input" value="${escapeHtml(e.item_details || '')}" required />
      </div>
      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Total Amount (Rs.) <span class="req">*</span></label>
          <input type="number" id="ecrgAmt" class="form-input" value="${Number(e.amount || 0)}" min="1" required />
        </div>
        <div class="form-group">
          <label class="form-label">Amount Paid (Rs.)</label>
          <input type="number" id="ecrgPaid" class="form-input" value="${Number(e.paid_amount || 0)}" min="0" required />
        </div>
      </div>
      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Taken Date</label>
          <input type="date" id="ecrgTaken" class="form-input" value="${escapeHtml(e.taken_date || '')}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Due Date (Optional)</label>
          <input type="date" id="ecrgDue" class="form-input" value="${escapeHtml(e.due_date || '')}" />
        </div>
      </div>
      <div class="form-grid two-col">
        <div class="form-group">
          <label class="form-label">Phone</label>
          <input type="tel" id="ecrgPhone" class="form-input" value="${escapeHtml(e.phone || '')}" />
        </div>
        <div class="form-group">
          <label class="form-label">Note</label>
          <input type="text" id="ecrgNote" class="form-input" value="${escapeHtml(e.note || '')}" />
        </div>
      </div>
      <div style="display:flex; gap:8px;">
        <button type="button" class="btn btn-ghost btn-block" onclick="closeModal('ownerCrGoodModal')">Cancel</button>
        <button type="submit" id="ecrgSaveBtn" class="btn btn-primary btn-block"><i class="fa-solid fa-check"></i> Save Changes</button>
      </div>
    </form>
  `;
  openModal('ownerCrGoodModal');
}

async function submitEditCrGood(ev, entryId) {
  ev.preventDefault();
  const btn = document.getElementById('ecrgSaveBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Saving...'; }

  const amount = Math.max(1, Math.round(Number(document.getElementById('ecrgAmt').value || 0)));
  const paid_amount = Math.min(amount, Math.max(0, Math.round(Number(document.getElementById('ecrgPaid').value || 0))));
  const status = paid_amount >= amount ? 'paid' : (paid_amount > 0 ? 'partial' : 'unpaid');
  const nowIso = new Date().toISOString();
  const payload = {
    vendor_name: document.getElementById('ecrgName').value.trim(),
    item_details: document.getElementById('ecrgItem').value.trim(),
    amount,
    paid_amount,
    status,
    taken_date: document.getElementById('ecrgTaken').value,
    due_date: document.getElementById('ecrgDue').value || null,
    phone: document.getElementById('ecrgPhone').value.trim(),
    note: document.getElementById('ecrgNote').value.trim(),
    paid_at: status === 'paid' ? nowIso : null,
    updated_at: nowIso
  };

  try {
    const { data, error } = await sb.from('cr_good_vendors').update(payload).eq('id', entryId).select('*').single();
    if (error) throw error;
    const idx = crGoodVendors.findIndex(x => x.id === entryId);
    if (idx >= 0 && data) crGoodVendors[idx] = data;
    logOwnerActivity('cr_good_edit', 'changed', `CR Good Vendor: ${payload.vendor_name}`, `Updated ${payload.item_details} (${formatRs(amount)}, Paid ${formatRs(paid_amount)})`);
    closeModal('ownerCrGoodModal');
    renderOwnerPortal();
    showToast('CR Good Vendor entry updated!', 'success');
  } catch (err) {
    showToast(err.message || 'Could not update entry.', 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-check"></i> Save Changes'; }
  }
}

async function ownerDeleteCrGoodEntry(entryId) {
  if (!requirePrimaryOwnerUi('delete CR Good Vendor entries')) return;
  const e = crGoodVendors.find(x => x.id === entryId);
  if (!confirm(`Delete CR Good Vendor entry "${e?.vendor_name || ''}" (${formatRs(e?.amount || 0)})?`)) return;
  const { error } = await sb.from('cr_good_vendors').delete().eq('id', entryId);
  if (error) return showToast(error.message, 'error');
  crGoodVendors = crGoodVendors.filter(x => x.id !== entryId);
  logOwnerActivity('cr_good_delete', 'deleted', `CR Good Vendor: ${e?.vendor_name || ''}`, `Deleted ${e?.item_details || ''}`);
  renderOwnerPortal();
  showToast('CR Good Vendor entry deleted.', 'info');
}

document.addEventListener('DOMContentLoaded', async () => {
  // Unlock both <audio> WAV bell and Web Audio on first user interaction so loud alarm always rings
  window.addEventListener('pointerdown', unlockOwnerAlarmAudio, { passive: true });
  window.addEventListener('touchstart', unlockOwnerAlarmAudio, { passive: true });
  window.addEventListener('keydown', unlockOwnerAlarmAudio, { passive: true });

  const { data: { session } } = await sb.auth.getSession();
  await initOwnerAuth(session);

  sb.auth.onAuthStateChange((ev, sess) => {
    // Ignore background token refreshes & tab-focus re-emissions for the SAME already-verified owner!
    if (ev === 'TOKEN_REFRESHED' || ev === 'INITIAL_SESSION') {
      if (sess?.user) currentUser = sess.user;
      return;
    }
    if (ev === 'SIGNED_OUT') {
      initOwnerAuth(null);
      return;
    }
    if (sess?.user?.id && currentUser?.id === sess.user.id && ownerStatus.isOwner) {
      currentUser = sess.user;
      return;
    }
    initOwnerAuth(sess);
  });

  // Gently check for new orders when returning to tab — zero re-auth, zero "Verifying..." flash!
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && ownerStatus.isOwner) {
      refreshOwnerOrdersOnly(true).then(() => {
        if (ownerTab === 'orders' || ownerTab === 'credits') renderOwnerPortal();
      }).catch(() => {});
    }
  });
});
