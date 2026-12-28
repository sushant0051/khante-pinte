/* ==========================================================================
   KHANTE PINTE — Production Rider Business Delivery App (rider.html + Supabase)
   Clean Mobile-First Android & iPhone + Desktop Business UI
   Real Rider Auth, Live Assigned Parcels, GPS Navigation, Rider Credits,
   Customer Self Order & Transparent Salary/Commission Tracking
   ========================================================================== */

let currentUser = null;
let riderProfile = null;
let riderErrorMsg = '';
let assignedOrders = [];
let riderPayouts = [];
let menuItems = [];
let approvedCreditParties = [];
let riderCreditDueDays = 90;
let riderShortDeliveryFee = 100;
let riderLongDeliveryFee = 150;
let riderTab = 'parcels';
let riderParcelFilter = 'all';
let riderSelfCart = {};
let riderSelfSearch = '';
let riderSelfCategory = 'all';
let riderSelfStep = 'menu'; // 'menu' | 'details' (mobile 2-step; both visible on desktop)
let riderSelfDeliveryFeeVal = 0;
let riderSelfPayVal = 'cod';
let riderMenuLoaded = false;
let riderMenuLoading = false;
let riderMenuError = '';
let riderRtTimers = {};
let riderAuthMode = 'password'; // 'password' | 'otp'
let pendingRiderOtpEmail = '';

// Rider Incoming-Parcel Alarm Sound & Notification Engine
let riderAudioCtx = null;
let riderAlarmAudioEl = null;
let riderAlarmAudioUnlocked = false;
let riderAlarmEnabled = true;
let riderAlarmLoopId = null;
let riderRingingOrder = null;
let knownRiderOrderIds = new Set();
let riderAlarmedOrderIds = new Set();
let riderOrdersInitialized = false;
let riderPollId = null;

function buildRiderBellWavUrl() {
  try {
    const sampleRate = 22050;
    const durationSec = 1.4;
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
      { freq: 987.77, start: 0.00, dur: 0.22 },
      { freq: 1318.51, start: 0.20, dur: 0.24 },
      { freq: 1567.98, start: 0.42, dur: 0.36 },
      { freq: 1318.51, start: 0.84, dur: 0.20 },
      { freq: 1567.98, start: 1.02, dur: 0.36 }
    ];

    for (let i = 0; i < numSamples; i++) {
      const t = i / sampleRate;
      let sample = 0;
      for (let c = 0; c < chimes.length; c++) {
        const ch = chimes[c];
        const dt = t - ch.start;
        if (dt >= 0 && dt <= ch.dur) {
          const env = Math.min(1, dt / 0.012) * Math.exp(-dt * 6.5);
          const tone = 0.65 * Math.sin(2 * Math.PI * ch.freq * dt)
                     + 0.25 * Math.sin(2 * Math.PI * ch.freq * 1.5 * dt)
                     + 0.15 * Math.sin(2 * Math.PI * ch.freq * 2.0 * dt);
          sample += tone * env;
        }
      }
      const clamped = Math.max(-0.98, Math.min(0.98, sample * 0.92));
      view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
    }
    return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
  } catch (_) {
    return '';
  }
}

function ensureRiderAlarmAudioEl() {
  if (riderAlarmAudioEl) return riderAlarmAudioEl;
  const url = buildRiderBellWavUrl();
  if (!url) return null;
  const el = new Audio(url);
  el.preload = 'auto';
  el.volume = 1.0;
  riderAlarmAudioEl = el;
  return riderAlarmAudioEl;
}

function ensureRiderAudioContext() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!riderAudioCtx) riderAudioCtx = new Ctx();
  if (riderAudioCtx.state === 'suspended') riderAudioCtx.resume().catch(() => {});
  return riderAudioCtx;
}

function unlockRiderAlarmAudio() {
  const ctx = ensureRiderAudioContext();
  const el = ensureRiderAlarmAudioEl();
  if (el && !riderAlarmAudioUnlocked) {
    try {
      el.muted = true;
      const p = el.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          el.pause();
          el.currentTime = 0;
          el.muted = false;
          riderAlarmAudioUnlocked = true;
        }).catch(() => { el.muted = false; });
      }
    } catch (_) { el.muted = false; }
  }
  if (ctx && ctx.state === 'running' && riderAlarmAudioUnlocked) {
    window.removeEventListener('pointerdown', unlockRiderAlarmAudio);
    window.removeEventListener('touchstart', unlockRiderAlarmAudio);
    window.removeEventListener('keydown', unlockRiderAlarmAudio);
  }
}

async function playRiderLoudChime() {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try { navigator.vibrate([260, 120, 260, 120, 360]); } catch (_) {}
  }

  const el = ensureRiderAlarmAudioEl();
  if (el) {
    try {
      el.muted = false;
      el.volume = 1.0;
      el.currentTime = 0;
      await el.play();
      riderAlarmAudioUnlocked = true;
      return;
    } catch (_) {}
  }

  const ctx = ensureRiderAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') await ctx.resume();
  } catch (_) { return; }

  const now = ctx.currentTime + 0.02;
  const notes = [
    { freq: 987.77, start: 0.00, dur: 0.22 },
    { freq: 1318.51, start: 0.20, dur: 0.24 },
    { freq: 1567.98, start: 0.42, dur: 0.36 },
    { freq: 1318.51, start: 0.84, dur: 0.20 },
    { freq: 1567.98, start: 1.02, dur: 0.36 }
  ];
  notes.forEach(n => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(n.freq, now + n.start);
    gain.gain.setValueAtTime(0.001, now + n.start);
    gain.gain.linearRampToValueAtTime(0.92, now + n.start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.01, now + n.start + n.dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + n.start);
    osc.stop(now + n.start + n.dur + 0.03);
  });
}

function shouldRingRiderForOrder(order) {
  if (!order || !order.id) return false;
  if (riderAlarmedOrderIds.has(order.id)) return false;
  if (['delivered', 'cancelled'].includes(order.status)) return false;
  return true;
}

function triggerRiderParcelAlarm(order) {
  if (!order || !order.id) return;
  riderAlarmedOrderIds.add(order.id);
  riderRingingOrder = order;
  renderRiderAlarmBanner();

  if (riderAlarmEnabled) {
    playRiderLoudChime();
    if (riderAlarmLoopId) clearInterval(riderAlarmLoopId);
    let rings = 0;
    riderAlarmLoopId = setInterval(() => {
      rings += 1;
      if (!riderRingingOrder || rings >= 12) {
        clearInterval(riderAlarmLoopId);
        riderAlarmLoopId = null;
        return;
      }
      playRiderLoudChime();
    }, 2200);
  }

  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(`NEW PARCEL: ${formatOrderTitleCode(order)}`, {
        body: `${order.customer_name} • ${formatRs(order.total)} • ${order.location_address}`,
        icon: 'assets/icons/rider-192.png'
      });
    } catch (_) {}
  }
}

function stopRiderParcelAlarm() {
  riderRingingOrder = null;
  if (riderAlarmLoopId) {
    clearInterval(riderAlarmLoopId);
    riderAlarmLoopId = null;
  }
  if (riderAlarmAudioEl) {
    try { riderAlarmAudioEl.pause(); riderAlarmAudioEl.currentTime = 0; } catch (_) {}
  }
  renderRiderAlarmBanner();
}

function openRingingRiderParcel() {
  stopRiderParcelAlarm();
  riderTab = 'parcels';
  riderParcelFilter = 'all';
  renderRiderPortal();
}

function testRiderAlarmSound() {
  riderAlarmEnabled = true;
  unlockRiderAlarmAudio();
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
  playRiderLoudChime();
  showToast('Rider parcel alarm sound enabled & tested!', 'success');
}

function renderRiderAlarmBanner() {
  const host = document.getElementById('riderAlarmHost');
  if (!host) return;
  if (!riderRingingOrder) {
    host.innerHTML = '';
    return;
  }
  const o = riderRingingOrder;
  host.innerHTML = `
    <div class="new-order-alarm-banner" style="margin-bottom:12px;">
      <div>
        <div style="font-weight:800; font-size:0.96rem;">
          <i class="fa-solid fa-bell fa-shake"></i> NEW PARCEL ASSIGNED — ${escapeHtml(formatOrderTitleCode(o))} (${formatRs(o.total)})
        </div>
        <div style="font-size:0.8rem; opacity:0.95;">
          ${escapeHtml(o.customer_name)} • ${escapeHtml(o.customer_phone)} • ${escapeHtml(o.location_address)}
        </div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn btn-sm" style="background:#ffffff; color:#991b1b;" onclick="openRingingRiderParcel()">
          <i class="fa-solid fa-box-open"></i> View &amp; Stop Alarm
        </button>
        <button class="btn btn-sm" style="background:rgba(255,255,255,0.2); color:#ffffff; border:1px solid #ffffff;" onclick="stopRiderParcelAlarm()">
          Mute
        </button>
      </div>
    </div>
  `;
}

function getRiderInitials(name) {
  const parts = String(name || 'R').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || 'R').slice(0, 2).toUpperCase();
}

function syncRiderMenuThemeTag() {
  const tag = document.getElementById('rpMenuThemeTag');
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  if (tag) tag.textContent = isDark ? 'Dark' : 'Light';
}

function toggleRiderMenu(e) {
  if (e) e.stopPropagation();
  const panel = document.getElementById('riderHeaderMenuPanel');
  const btn = document.getElementById('riderMenuBtn');
  if (!panel) return;
  const opening = !panel.classList.contains('open');
  panel.classList.toggle('open', opening);
  panel.setAttribute('aria-hidden', opening ? 'false' : 'true');
  if (btn) btn.setAttribute('aria-expanded', opening ? 'true' : 'false');
  document.body.style.overflow = opening ? 'hidden' : '';
  if (opening) syncRiderMenuThemeTag();
}

function closeRiderMenu() {
  const panel = document.getElementById('riderHeaderMenuPanel');
  const btn = document.getElementById('riderMenuBtn');
  if (panel) {
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
  }
  if (btn) btn.setAttribute('aria-expanded', 'false');
  document.body.style.overflow = '';
}

function rpMenuGo(target) {
  closeRiderMenu();
  if (!riderProfile || !currentUser) return;
  if (target === 'payout_history') {
    setRiderTab('payouts');
    setTimeout(() => {
      document.getElementById('rpPayoutHistoryAnchor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
    return;
  }
  setRiderTab(target);
}

function syncRiderHeaderUI(activeCount = 0, creditsCount = 0) {
  const refreshBtn = document.getElementById('riderRefreshBtn');
  const alarmBtn = document.getElementById('riderAlarmBtn');
  const parcelsBadge = document.getElementById('rpBnavParcelsBadge');
  const creditsBadge = document.getElementById('rpBnavCreditsBadge');
  const mName = document.getElementById('rpMenuRiderName');
  const mSub = document.getElementById('rpMenuRiderSub');
  const mInit = document.getElementById('rpMenuRiderInitials');
  const mParcels = document.getElementById('rpMenuParcelsCnt');
  const mCredits = document.getElementById('rpMenuCreditsCnt');
  const mSignOut = document.getElementById('rpMenuSignOutBtn');

  if (riderProfile && currentUser) {
    if (refreshBtn) refreshBtn.classList.remove('hidden');
    if (alarmBtn) alarmBtn.classList.remove('hidden');
    if (mSignOut) mSignOut.classList.remove('hidden');
    if (mName) mName.textContent = riderProfile.full_name || 'Rider';
    if (mSub) mSub.textContent = `${riderProfile.vehicle || 'Delivery Partner'} · ${riderProfile.zone || 'Biratnagar'}`;
    if (mInit) mInit.textContent = getRiderInitials(riderProfile.full_name);
  } else {
    if (refreshBtn) refreshBtn.classList.add('hidden');
    if (alarmBtn) alarmBtn.classList.add('hidden');
    if (mSignOut) mSignOut.classList.add('hidden');
    if (mName) mName.textContent = 'Rider Partner';
    if (mSub) mSub.textContent = 'Sign in to view profile';
    if (mInit) mInit.textContent = 'R';
  }

  if (mParcels) {
    mParcels.textContent = activeCount > 99 ? '99+' : String(activeCount);
    mParcels.classList.toggle('hidden', activeCount <= 0);
  }
  if (mCredits) {
    mCredits.textContent = creditsCount > 99 ? '99+' : String(creditsCount);
    mCredits.classList.toggle('hidden', creditsCount <= 0);
  }
  syncRiderMenuThemeTag();

  if (parcelsBadge) {
    parcelsBadge.textContent = activeCount > 99 ? '99+' : String(activeCount);
    parcelsBadge.classList.toggle('hidden', activeCount <= 0);
  }
  if (creditsBadge) {
    creditsBadge.textContent = creditsCount > 99 ? '99+' : String(creditsCount);
    creditsBadge.classList.toggle('hidden', creditsCount <= 0);
  }
}

async function manualRefreshRiderData() {
  const btn = document.getElementById('riderRefreshBtn');
  if (btn) btn.classList.add('is-spinning');
  try {
    await loadRiderData(true);
    renderRiderPortal();
    showToast('Parcels, menu & earnings synced.', 'success');
  } catch (err) {
    showToast(err.message || 'Could not refresh right now.', 'error');
  } finally {
    if (btn) btn.classList.remove('is-spinning');
  }
}

async function initRiderAuth(session) {
  currentUser = session?.user || null;
  riderProfile = null;
  riderErrorMsg = '';

  if (!currentUser) {
    riderMenuLoaded = false;
    riderRealtimeSubscribed = false;
    renderRiderPortal();
    return;
  }

  try {
    // Fast-path direct RLS lookup (~40ms) before falling back to Edge Function email-linking
    const fastRes = await sb.from('riders').select('*').eq('user_id', currentUser.id).maybeSingle();
    if (fastRes?.data) {
      riderProfile = fastRes.data;
      await loadRiderData();
      setupRiderRealtime();
    } else {
      const res = await callKhanteApi({ action: 'check_rider_profile' });
      if (res.isRider && res.rider) {
        riderProfile = res.rider;
        await loadRiderData();
        setupRiderRealtime();
      } else {
        riderErrorMsg = res.error || 'No rider profile found for this email.';
      }
    }
  } catch (err) {
    riderErrorMsg = err.message || 'Could not load rider profile.';
  }
  renderRiderPortal();
}

function patchLocalRiderOrder(orderId, patchOrFull) {
  const idx = assignedOrders.findIndex(o => o.id === orderId);
  if (idx >= 0) assignedOrders[idx] = { ...assignedOrders[idx], ...patchOrFull };
  else if (patchOrFull && patchOrFull.id) assignedOrders.unshift(patchOrFull);
}

function scheduleRiderDebounced(key, fn, delayMs = 260) {
  if (riderRtTimers[key]) clearTimeout(riderRtTimers[key]);
  riderRtTimers[key] = setTimeout(() => {
    delete riderRtTimers[key];
    fn();
  }, delayMs);
}

async function refreshRiderOrdersOnly(detectNew = false) {
  if (!riderProfile) return;
  const { data } = await sb
    .from('orders')
    .select('*')
    .eq('rider_id', riderProfile.id)
    .order('created_at', { ascending: false })
    .limit(150);
  if (data) {
    if (riderOrdersInitialized && detectNew) {
      const brandNew = data.find(o => !knownRiderOrderIds.has(o.id) && shouldRingRiderForOrder(o));
      if (brandNew) triggerRiderParcelAlarm(brandNew);
    }
    assignedOrders = data;
    knownRiderOrderIds = new Set(assignedOrders.map(o => o.id));
    riderOrdersInitialized = true;
  }
}

async function loadRiderMenuItems(force = false) {
  if (riderMenuLoading && !force) return menuItems;
  if (riderMenuLoaded && menuItems.length > 0 && !force) return menuItems;
  riderMenuLoading = true;
  riderMenuError = '';
  if (riderTab === 'self_order') {
    const grid = document.getElementById('riderSelfMenuGrid');
    if (grid && menuItems.length === 0) grid.innerHTML = renderRiderSelfMenuCardsHtml();
  }
  try {
    let res = await sb
      .from('menu_items')
      .select('id, name, category, price, offer_price, description, available, sort_order, image_url, is_veg')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false });

    if (res.error) {
      res = await sb
        .from('menu_items')
        .select('*');
    }
    if (res.error) throw res.error;

    menuItems = Array.isArray(res.data) ? res.data : [];
    riderMenuLoaded = true;
    riderMenuError = '';
  } catch (err) {
    riderMenuError = err?.message || 'Could not load menu right now.';
  } finally {
    riderMenuLoading = false;
    if (riderTab === 'self_order') {
      refreshRiderSelfMenuUI();
    }
  }
  return menuItems;
}

function refreshRiderSelfMenuUI() {
  const catRow = document.getElementById('riderSelfCatRow');
  if (catRow) {
    const selfCats = getRiderSelfCategories();
    catRow.innerHTML = selfCats.map(c => `
      <button type="button" class="self-cat-pill ${riderSelfCategory === c.id ? 'active' : ''}" data-self-cat="${escapeHtml(c.id)}" onclick="setRiderSelfCategory('${escapeHtml(c.id)}')">
        <span>${escapeHtml(c.label)}</span>
        <span class="kp-so-cat-cnt">${c.count}</span>
      </button>
    `).join('');
  }
  const grid = document.getElementById('riderSelfMenuGrid');
  if (grid) grid.innerHTML = renderRiderSelfMenuCardsHtml();
  const countChip = document.getElementById('riderSelfMenuLoadedChip');
  if (countChip) {
    countChip.textContent = riderMenuLoading ? 'Loading...' : `${menuItems.length}`;
  }
  const stepMenuCnt = document.getElementById('riderStepMenuCnt');
  if (stepMenuCnt) stepMenuCnt.textContent = String(menuItems.length);
  renderRiderSelfCartSummaryDOM();
}

async function loadRiderData(forceMenu = false) {
  if (!riderProfile) return;
  const needMenu = forceMenu || !riderMenuLoaded || menuItems.length === 0;
  const queries = [
    sb.from('orders').select('*').eq('rider_id', riderProfile.id).order('created_at', { ascending: false }).limit(150),
    sb.from('riders').select('*').eq('id', riderProfile.id).maybeSingle(),
    sb.from('rider_payouts').select('*').eq('rider_id', riderProfile.id).order('paid_at', { ascending: false }).limit(30),
    sb.from('store_settings').select('rider_credit_due_days, short_delivery_fee, long_delivery_fee').eq('id', 1).maybeSingle(),
    sb.from('credit_parties').select('id, full_name, phone, address, credit_limit').eq('is_active', true).order('full_name', { ascending: true })
  ];
  if (needMenu) {
    queries.push(loadRiderMenuItems(forceMenu));
  }

  const results = await Promise.all(queries);
  const [ordRes, rRes, payRes, cfgRes, cpRes] = results;

  if (ordRes?.data) {
    assignedOrders = ordRes.data;
    knownRiderOrderIds = new Set(assignedOrders.map(o => o.id));
    riderOrdersInitialized = true;
  }
  if (rRes?.data) riderProfile = rRes.data;
  if (payRes?.data) riderPayouts = payRes.data;
  if (cfgRes?.data?.rider_credit_due_days) riderCreditDueDays = Math.max(1, Number(cfgRes.data.rider_credit_due_days));
  if (cfgRes?.data?.short_delivery_fee != null) riderShortDeliveryFee = Math.max(0, Number(cfgRes.data.short_delivery_fee));
  if (cfgRes?.data?.long_delivery_fee != null) riderLongDeliveryFee = Math.max(0, Number(cfgRes.data.long_delivery_fee));
  if (cpRes?.data) approvedCreditParties = cpRes.data;
}

let riderRealtimeSubscribed = false;
function setupRiderRealtime() {
  if (riderRealtimeSubscribed || !riderProfile) return;
  riderRealtimeSubscribed = true;
  const rid = riderProfile.id;
  sb.channel(`kp_rider_rt_${rid}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `rider_id=eq.${rid}` }, (payload) => {
      if (payload?.new?.id) {
        const isFresh = !knownRiderOrderIds.has(payload.new.id);
        patchLocalRiderOrder(payload.new.id, payload.new);
        knownRiderOrderIds.add(payload.new.id);
        if (isFresh && shouldRingRiderForOrder(payload.new)) {
          triggerRiderParcelAlarm(payload.new);
        }
        renderRiderPortal();
        return;
      }
      scheduleRiderDebounced('orders', async () => {
        await refreshRiderOrdersOnly(true);
        renderRiderPortal();
      });
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'riders', filter: `id=eq.${rid}` }, (payload) => {
      if (payload?.new?.id === rid) {
        riderProfile = { ...riderProfile, ...payload.new };
        renderRiderPortal();
      }
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'rider_payouts', filter: `rider_id=eq.${rid}` }, async (payload) => {
      if (payload?.new?.id) {
        riderPayouts = [payload.new, ...riderPayouts.filter(p => p.id !== payload.new.id)];
        showToast(`Payout of ${formatRs(payload.new.total_paid)} settled! New salary cycle started.`, 'success', 'Marked Paid');
      }
      await loadRiderData(false);
      renderRiderPortal();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_items' }, () => {
      scheduleRiderDebounced('menu', async () => {
        await loadRiderMenuItems(true);
      }, 350);
    })
    .subscribe();

  // Lightweight 12-second safety poll so newly assigned parcels always ring even on mobile background tabs
  if (!riderPollId) {
    riderPollId = setInterval(async () => {
      if (!riderProfile) return;
      const prevCount = assignedOrders.length;
      const prevTop = assignedOrders[0]?.id || '';
      await refreshRiderOrdersOnly(true);
      if (assignedOrders.length !== prevCount || (assignedOrders[0]?.id || '') !== prevTop) {
        renderRiderPortal();
      }
    }, 12000);
  }
}

/* ==========================================================================
   RIDER REAL AUTH (Google OAuth + Email & Password + Email OTP)
   ========================================================================== */
async function riderGoogleSignIn() {
  await startGoogleOAuth('riderPassEmail');
}

async function riderPasswordSignIn(e) {
  e.preventDefault();
  const email = document.getElementById('riderPassEmail').value.trim().toLowerCase();
  const password = document.getElementById('riderPassWord').value;
  if (!isValidRealEmail(email) || !password) return showToast('Enter your rider email and password.', 'error');

  const idleHtml = '<i class="fa-solid fa-right-to-bracket"></i> Sign In';
  const btn = document.getElementById('riderPassSubmitBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-inline"></span> Signing In...';
  let isLockedHold = false;
  try {
    await kpSecurePasswordLogin('rider', email, password, 'riderHoldNotice', 'riderPassSubmitBtn', idleHtml);
    showToast('Signed in to Rider App.', 'success');
  } catch (err) {
    isLockedHold = Boolean(err?.locked);
    showToast(err.message || 'Incorrect email or password.', 'error', isLockedHold ? 'Login Temporarily Paused' : 'Incorrect Password');
    if (!isLockedHold) {
      btn.disabled = false;
      btn.innerHTML = idleHtml;
    }
  }
}

async function riderSendOtp(e) {
  e.preventDefault();
  const email = document.getElementById('riderEmailIn').value.trim().toLowerCase();
  if (!isValidRealEmail(email)) return showToast('Enter your registered rider email.', 'error');

  const btn = document.getElementById('riderSendOtpBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-inline"></span> Sending OTP...';
  try {
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (error) throw error;
    pendingRiderOtpEmail = email;
    renderRiderPortal();
    showToast(`OTP sent to ${email}. Check your inbox.`, 'success');
  } catch (err) {
    showToast(err.message || 'Email not registered as a rider. Contact the Owner.', 'error');
    btn.disabled = false;
    btn.textContent = 'Send OTP';
  }
}

async function riderVerifyOtp(e) {
  e.preventDefault();
  const token = document.getElementById('riderOtpIn').value.trim();
  if (!pendingRiderOtpEmail || token.length < 6) return showToast('Enter the 6-digit OTP code.', 'error');

  try {
    let { error } = await sb.auth.verifyOtp({ email: pendingRiderOtpEmail, token, type: 'email' });
    if (error) {
      const retry = await sb.auth.verifyOtp({ email: pendingRiderOtpEmail, token, type: 'signup' });
      error = retry.error;
    }
    if (error) throw error;
    pendingRiderOtpEmail = '';
    showToast('Verified and signed in!', 'success');
  } catch (err) {
    showToast(err.message || 'Invalid or expired OTP.', 'error');
  }
}

async function logoutRider() {
  await sb.auth.signOut();
  pendingRiderOtpEmail = '';
  showToast('Signed out.', 'info');
}

/* ==========================================================================
   RENDER RIDER BUSINESS PORTAL
   ========================================================================== */
function renderRiderCycleCardHtml(pay, payLabel) {
  const remainingSales = Math.max(0, pay.targetSales - pay.monthlySales);
  return `
    <div class="rp-cycle-card">
      <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:8px; flex-wrap:wrap;">
        <div>
          <div style="font-family:var(--font-display); font-size:0.9rem; font-weight:800; color:var(--cream); display:flex; align-items:center; gap:6px;">
            <i class="fa-solid fa-calendar-check" style="color:var(--crimson);"></i>
            Current Unpaid Cycle (${pay.cycleDays}d)
          </div>
          <div style="font-size:0.74rem; color:var(--text-muted); margin-top:2px;">
            Since ${formatShortDate(pay.cycleStartIso)} · ${pay.lastPaidAt ? `Last paid ${formatShortDate(pay.lastPaidAt)} (${formatRs(pay.lastPaidAmount)})` : 'Not settled yet'}
          </div>
        </div>
        <span class="pay-type-pill">${escapeHtml(payLabel)}</span>
      </div>

      <div>
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px; font-size:0.78rem;">
          <span style="font-weight:700; color:var(--text-secondary);"><i class="fa-solid fa-award" style="color:var(--crimson);"></i> Sales Target (${pay.commissionRate}% Bonus)</span>
          <strong style="color:${pay.targetMet ? 'var(--open-text)' : 'var(--cream)'}; font-variant-numeric:tabular-nums;">
            ${formatRs(pay.monthlySales)} / ${formatRs(pay.targetSales)} (${pay.progressPct}%)
          </strong>
        </div>
        <div class="rp-progress-track">
          <div class="rp-progress-fill" style="width:${pay.progressPct}%; background:${pay.targetMet ? 'var(--open)' : 'var(--crimson)'};"></div>
        </div>
      </div>

      <div class="rp-breakdown-grid">
        ${pay.baseSalary > 0 ? `
          <div class="rp-breakdown-item">
            <span>Base Salary</span>
            <strong>${formatRs(pay.baseSalary)}</strong>
          </div>
        ` : ''}
        ${(pay.payType === 'commission' || pay.dropPay > 0) ? `
          <div class="rp-breakdown-item">
            <span>Drop Pay (${pay.monthlyDeliveries} × Rs. ${pay.perDeliveryRate})</span>
            <strong>${formatRs(pay.dropPay)}</strong>
          </div>
        ` : ''}
        <div class="rp-breakdown-item">
          <span>${pay.commissionRate}% Bonus</span>
          <strong style="color:${pay.targetMet ? 'var(--open-text)' : 'var(--text-muted)'};">
            ${pay.targetMet ? `${formatRs(pay.commissionBonus)}` : `${formatRs(remainingSales)} left`}
          </strong>
        </div>
        <div class="rp-breakdown-item">
          <span>Tips (100%)</span>
          <strong style="color:var(--open-text);">${formatRs(pay.tipsTotal)}</strong>
        </div>
        ${pay.payableAdjustment !== 0 ? `
          <div class="rp-breakdown-item">
            <span>Owner Adjustment</span>
            <strong style="color:${pay.payableAdjustment > 0 ? 'var(--open-text)' : 'var(--closed)'};">${pay.payableAdjustment > 0 ? '+' : ''}${formatRs(pay.payableAdjustment)}</strong>
          </div>
        ` : ''}
        ${pay.activeRiderCreditsCount > 0 ? `
          <div class="rp-breakdown-item">
            <span>Active Credits (${pay.activeRiderCreditsCount})</span>
            <strong style="color:#b45309;">${formatRs(pay.activeCreditTotal)}</strong>
          </div>
        ` : ''}
        ${pay.overdueCreditDeduction > 0 ? `
          <div class="rp-breakdown-item" style="border-color:var(--closed);">
            <span>Overdue Deduction</span>
            <strong style="color:var(--closed);">- ${formatRs(pay.overdueCreditDeduction)}</strong>
          </div>
        ` : ''}
        <div class="rp-breakdown-item highlight">
          <span>Total Money To Get Paid ${pay.hasCustomPayable ? '· Adjusted' : ''}</span>
          <strong>${formatRs(pay.totalPayout)}</strong>
        </div>
      </div>

      ${pay.payableNote ? `
        <div class="note-box" style="margin:0; font-size:0.76rem;">
          <i class="fa-solid fa-note-sticky" style="color:var(--crimson);"></i> <strong>Owner Note:</strong> ${escapeHtml(pay.payableNote)}
        </div>
      ` : ''}

      <div style="font-size:0.73rem; color:var(--text-muted); display:flex; align-items:flex-start; gap:6px;">
        <i class="fa-solid fa-circle-info" style="margin-top:2px; color:var(--text-muted);"></i>
        <span>Rider Credit orders do not count in commission or sales; unpaid credits older than <strong>${riderCreditDueDays} days</strong> are deducted from salary.</span>
      </div>
    </div>
  `;
}

function renderRiderPortal() {
  const wrap = document.getElementById('riderPortalContainer');
  const bnav = document.getElementById('riderBottomNav');
  if (!wrap) return;

  if (!currentUser) {
    syncRiderHeaderUI(0, 0);
    if (bnav) bnav.classList.add('hidden');
    wrap.innerHTML = `
      <div class="rp-login-wrap">
        <div class="rp-login-brand">
          <div class="rp-login-logo">
            <img src="assets/logo.jpg" alt="Khante Pinte" />
          </div>
          <h2 class="rp-login-title">Rider Business Portal</h2>
          <p class="rp-login-sub">Sign in with your registered Khante Pinte rider account</p>
        </div>

        <div class="seg-tabs">
          <button type="button" class="seg-tab ${riderAuthMode === 'password' ? 'active' : ''}" onclick="riderAuthMode='password'; renderRiderPortal()">Email &amp; Password</button>
          <button type="button" class="seg-tab ${riderAuthMode === 'otp' ? 'active' : ''}" onclick="riderAuthMode='otp'; renderRiderPortal()">Email OTP</button>
        </div>

        ${riderAuthMode === 'password' ? `
          <form onsubmit="riderPasswordSignIn(event)" class="form-grid" style="text-align:left;">
            <div class="form-group">
              <label class="form-label">Rider Email <span class="req">*</span></label>
              <input type="email" id="riderPassEmail" class="form-input" placeholder="rider@gmail.com" autocomplete="email" required />
            </div>
            <div class="form-group">
              <label class="form-label">Password <span class="req">*</span></label>
              <div class="pw-input-wrap">
                <input type="password" id="riderPassWord" class="form-input" placeholder="Enter password" autocomplete="current-password" required />
                <button type="button" class="pw-eye-btn" onmousedown="event.preventDefault()" onclick="kpTogglePasswordVisibility('riderPassWord', this)" title="Show password" aria-label="Show password" aria-pressed="false">${KP_EYE_SHOW_SVG}</button>
              </div>
            </div>
            <div id="riderHoldNotice" class="auth-hold-notice hidden" role="alert"></div>
            <button type="submit" id="riderPassSubmitBtn" class="btn btn-primary btn-block" style="min-height:46px; font-weight:700;">
              <i class="fa-solid fa-right-to-bracket"></i> Sign In
            </button>
          </form>
        ` : (pendingRiderOtpEmail ? `
          <form onsubmit="riderVerifyOtp(event)" class="form-grid" style="text-align:left;">
            <div class="note-box">Enter the 6-digit OTP sent to <strong>${escapeHtml(pendingRiderOtpEmail)}</strong>.</div>
            <input type="text" id="riderOtpIn" class="form-input" placeholder="6-digit OTP" inputmode="numeric" required />
            <button type="submit" class="btn btn-primary btn-block" style="min-height:46px;">Verify &amp; Sign In</button>
            <button type="button" class="btn btn-ghost btn-sm btn-block" onclick="pendingRiderOtpEmail=''; renderRiderPortal()">Change Email</button>
          </form>
        ` : `
          <form onsubmit="riderSendOtp(event)" class="form-grid" style="text-align:left;">
            <div class="form-group">
              <label class="form-label">Registered Rider Email <span class="req">*</span></label>
              <input type="email" id="riderEmailIn" class="form-input" placeholder="rider@gmail.com" autocomplete="email" required />
            </div>
            <button type="submit" id="riderSendOtpBtn" class="btn btn-primary btn-block" style="min-height:46px;">Send OTP</button>
          </form>
        `)}

        <div class="auth-divider">or</div>

        <button type="button" class="btn-google" style="min-height:44px;" onclick="riderGoogleSignIn()">
          <i class="fa-brands fa-google" style="color:#ea4335;"></i> Continue with Google
        </button>
      </div>
    `;
    if (riderAuthMode === 'password') {
      kpRestorePortalHold('rider', '', 'riderHoldNotice', 'riderPassSubmitBtn', '<i class="fa-solid fa-right-to-bracket"></i> Sign In');
    }
    return;
  }

  if (!riderProfile) {
    syncRiderHeaderUI(0, 0);
    if (bnav) bnav.classList.add('hidden');
    wrap.innerHTML = `
      <div class="rp-login-wrap" style="text-align:center;">
        <i class="fa-solid fa-user-xmark" style="font-size:2.2rem; color:var(--closed); margin-bottom:10px;"></i>
        <h2 class="rp-login-title">Rider Profile Not Found</h2>
        <p class="rp-login-sub" style="margin-bottom:16px;">${escapeHtml(riderErrorMsg)}</p>
        <button class="btn btn-ghost btn-block" style="min-height:44px;" onclick="logoutRider()">Sign Out</button>
      </div>
    `;
    return;
  }

  const assignedActive = assignedOrders.filter(o => !['delivered', 'cancelled'].includes(o.status));
  const assignedDone = assignedOrders.filter(o => o.status === 'delivered');
  const pay = computeRiderMonthlyPayroll(riderProfile, assignedOrders);
  const payLabelMap = {
    salary: 'Salary Based',
    commission: 'Commission Based',
    salary_commission: 'Salary + Commission'
  };
  const payLabel = payLabelMap[pay.payType] || 'Salary + Commission';
  const riderRatingVal = Number(riderProfile.rating || 0);
  const initials = getRiderInitials(riderProfile.full_name);

  syncRiderHeaderUI(assignedActive.length, pay.activeRiderCreditsCount);

  if (bnav) {
    bnav.classList.remove('hidden');
    const mobileActiveTab = riderTab === 'completed' ? 'payouts' : riderTab;
    bnav.querySelectorAll('.bnav-btn').forEach(b => b.classList.toggle('active', b.dataset.rtab === mobileActiveTab));
  }

  wrap.innerHTML = `
    <div class="rp-shell">
      <!-- Desktop / Tablet Business Sidebar -->
      <aside class="rp-sidebar" aria-label="Rider Sidebar">
        <div class="rp-side-profile">
          <div class="rp-avatar">${escapeHtml(initials)}</div>
          <div class="rp-side-meta">
            <strong>${escapeHtml(riderProfile.full_name)}</strong>
            <span>${escapeHtml(riderProfile.vehicle || 'Rider')} · ${escapeHtml(riderProfile.zone || 'Biratnagar')}</span>
          </div>
        </div>

        <div class="kb-nav-section">Deliveries</div>
        <button class="kb-nav-item ${riderTab === 'parcels' ? 'active' : ''}" onclick="setRiderTab('parcels')">
          <i class="fa-solid fa-box-open"></i>
          <span>Active Parcels</span>
          ${assignedActive.length > 0 ? `<span class="kb-nav-badge">${assignedActive.length}</span>` : `<span class="kb-nav-count">0</span>`}
        </button>
        <button class="kb-nav-item ${riderTab === 'self_order' ? 'active' : ''}" onclick="setRiderTab('self_order')">
          <i class="fa-solid fa-bag-shopping"></i>
          <span>Self Order</span>
        </button>
        <button class="kb-nav-item ${riderTab === 'completed' ? 'active' : ''}" onclick="setRiderTab('completed')">
          <i class="fa-solid fa-circle-check"></i>
          <span>Completed Trips</span>
          <span class="kb-nav-count">${assignedDone.length}</span>
        </button>

        <div class="kb-nav-section">Finance &amp; Credits</div>
        <button class="kb-nav-item ${riderTab === 'payouts' ? 'active' : ''}" onclick="setRiderTab('payouts')">
          <i class="fa-solid fa-wallet"></i>
          <span>Earnings &amp; Payouts</span>
          <span class="kb-nav-count">${riderPayouts.length}</span>
        </button>
        <button class="kb-nav-item ${riderTab === 'credits' ? 'active' : ''}" onclick="setRiderTab('credits')">
          <i class="fa-solid fa-hand-holding-dollar"></i>
          <span>My Credits</span>
          ${pay.activeRiderCreditsCount > 0 ? `<span class="kb-nav-badge warn">${pay.activeRiderCreditsCount}</span>` : `<span class="kb-nav-count">0</span>`}
        </button>

        <div class="kb-nav-section">Account</div>
        <button class="kb-nav-item ${riderTab === 'profile' ? 'active' : ''}" onclick="setRiderTab('profile')">
          <i class="fa-regular fa-user"></i>
          <span>Rider Profile</span>
        </button>
        <button class="kb-nav-item danger" onclick="logoutRider()">
          <i class="fa-solid fa-right-from-bracket"></i>
          <span>Sign Out</span>
        </button>
      </aside>

      <!-- Main Rider Business Content -->
      <section class="rp-content">
        ${riderTab === 'parcels' ? `
          <div class="rp-hero-card">
            <div class="rp-hero-top">
              <div class="rp-hero-id">
                <div class="rp-avatar">${escapeHtml(initials)}</div>
                <div style="min-width:0;">
                  <div class="rp-hero-name-row">
                    <span class="rp-hero-name">${escapeHtml(riderProfile.full_name)}</span>
                    ${riderRatingVal > 0 ? `<span class="rider-rating-badge"><i class="fa-solid fa-star"></i> ${riderRatingVal.toFixed(1)}</span>` : ''}
                  </div>
                  <div class="rp-hero-sub">${escapeHtml(riderProfile.vehicle || 'Delivery Partner')} · ${escapeHtml(riderProfile.zone || 'Biratnagar')}</div>
                </div>
              </div>
              <button type="button" class="rp-duty-toggle-wrap ${riderProfile.is_online ? 'is-online' : ''}" onclick="toggleMyOnline()" role="switch" aria-checked="${riderProfile.is_online ? 'true' : 'false'}">
                <span class="rp-duty-lbl">${riderProfile.is_online ? 'Online' : 'Offline'}</span>
                <span class="rp-duty-switch"><span></span></span>
              </button>
            </div>

            <div class="rp-payable-strip" onclick="setRiderTab('payouts')" role="button" tabindex="0">
              <div style="min-width:0;">
                <div class="rp-payable-lbl">Money To Get Paid ${pay.hasCustomPayable ? '· Adjusted' : ''}</div>
                <div class="rp-payable-sub">Cycle ${pay.cycleDays}d · ${pay.monthlyDeliveries} drops · ${escapeHtml(payLabel)}${pay.overdueCreditDeduction > 0 ? ` · -${formatRs(pay.overdueCreditDeduction)} overdue` : ''}</div>
              </div>
              <div class="rp-payable-right">
                <div class="rp-payable-val">${formatRs(pay.totalPayout)}</div>
                <i class="fa-solid fa-chevron-right rp-payable-chev"></i>
              </div>
            </div>

            <div class="rp-stat-row">
              <button type="button" class="rp-stat-tile" onclick="riderParcelFilter='all'; renderRiderPortal()">
                <span class="rp-stat-lbl"><i class="fa-solid fa-box-open"></i> Active</span>
                <strong>${assignedActive.length}</strong>
              </button>
              <button type="button" class="rp-stat-tile" onclick="setRiderTab('completed')">
                <span class="rp-stat-lbl"><i class="fa-solid fa-motorcycle"></i> Drops</span>
                <strong>${pay.monthlyDeliveries}</strong>
              </button>
              <button type="button" class="rp-stat-tile" onclick="setRiderTab('payouts')">
                <span class="rp-stat-lbl"><i class="fa-solid fa-coins"></i> Tips</span>
                <strong>${formatRs(pay.tipsTotal)}</strong>
              </button>
            </div>
          </div>
        ` : ''}

        <div id="riderTabBody"></div>
      </section>
    </div>
  `;

  renderRiderTabBody(assignedActive, assignedDone, pay, payLabel);
}

function setRiderTab(tab) {
  riderTab = tab;
  if (tab === 'self_order' && (!riderMenuLoaded || menuItems.length === 0)) {
    loadRiderMenuItems(true);
  }
  renderRiderPortal();
  try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) {}
}

function renderRiderTabBody(assignedActive, assignedDone, pay, payLabel) {
  const body = document.getElementById('riderTabBody');
  if (!body) return;

  if (riderTab === 'parcels') {
    const pickupList = assignedActive.filter(o => o.status !== 'out_for_delivery');
    const onwayList = assignedActive.filter(o => o.status === 'out_for_delivery');
    const visibleParcels = riderParcelFilter === 'pickup' ? pickupList : riderParcelFilter === 'onway' ? onwayList : assignedActive;

    const headerHtml = `
      <div class="rp-sec-bar" style="margin-bottom:8px;">
        <h3 class="rp-sec-title"><i class="fa-solid fa-box-open"></i> Assigned Parcels <span class="rp-count-chip">${assignedActive.length}</span></h3>
        <button type="button" class="btn btn-outline btn-sm" onclick="setRiderTab('self_order')"><i class="fa-solid fa-plus"></i> New Order</button>
      </div>
      ${assignedActive.length > 0 ? `
        <div class="chip-row" style="margin-bottom:10px;">
          <button class="chip ${riderParcelFilter === 'all' ? 'active' : ''}" onclick="riderParcelFilter='all'; renderRiderPortal()">All (${assignedActive.length})</button>
          <button class="chip ${riderParcelFilter === 'pickup' ? 'active' : ''}" onclick="riderParcelFilter='pickup'; renderRiderPortal()">To Pick Up (${pickupList.length})</button>
          <button class="chip ${riderParcelFilter === 'onway' ? 'active' : ''}" onclick="riderParcelFilter='onway'; renderRiderPortal()">On the Way (${onwayList.length})</button>
        </div>
      ` : ''}
    `;

    if (assignedActive.length === 0) {
      body.innerHTML = `
        ${headerHtml}
        <div class="rp-empty-card">
          <div class="rp-empty-ic ${riderProfile.is_online ? 'is-online' : ''}"><i class="fa-solid fa-motorcycle"></i></div>
          <h4>${riderProfile.is_online ? 'Ready for Next Delivery' : 'You are Currently Offline'}</h4>
          <p>${riderProfile.is_online ? 'New parcels assigned by the Owner will ring and appear here automatically.' : 'Go Online to start receiving delivery parcels from Khante Pinte.'}</p>
          <div class="rp-empty-actions">
            ${!riderProfile.is_online ? `<button class="btn btn-success" onclick="toggleMyOnline()"><i class="fa-solid fa-power-off"></i> Go Online</button>` : ''}
            <button class="btn btn-primary" onclick="setRiderTab('self_order')"><i class="fa-solid fa-bag-shopping"></i> Place Order</button>
          </div>
        </div>
      `;
      return;
    }

    if (visibleParcels.length === 0) {
      body.innerHTML = `
        ${headerHtml}
        <div class="rp-card-box" style="text-align:center; padding:22px 16px;">
          <div style="font-weight:700; font-size:0.88rem; color:var(--cream);">No parcels in this filter</div>
          <button type="button" class="btn btn-ghost btn-sm" style="margin-top:6px;" onclick="riderParcelFilter='all'; renderRiderPortal()">Show All Assigned</button>
        </div>
      `;
      return;
    }

    body.innerHTML = `
      ${headerHtml}
      <div class="rp-list-stack">
        ${visibleParcels.map(o => {
          const canCredit = !o.payment_paid && String(o.credit_type || 'none') === 'none';
          const isOut = o.status === 'out_for_delivery';
          const itemsSummary = (o.items || []).map(i => `${i.qty}× ${escapeHtml(i.name)}`).join(', ');
          return `
            <article class="rp-parcel-card ${isOut ? 'is-out' : 'is-assigned'}">
              <div class="rp-parcel-top">
                <div class="rp-parcel-code-group">
                  ${renderDailyOrderBadge(o)}
                  <span class="rp-parcel-code">${escapeHtml(o.order_code)}</span>
                  <span class="status-pill status-${o.status}">${o.status.replace(/_/g, ' ')}</span>
                  ${o.delivery_ride_type ? `<span class="origin-tag">${o.delivery_ride_type === 'short' ? 'Short Ride' : o.delivery_ride_type === 'pickup' ? 'Pickup' : 'Long Ride'}</span>` : ''}
                  ${Number(o.rider_tip || 0) > 0 ? `<span class="offer-pill"><i class="fa-solid fa-heart"></i> Tip ${formatRs(o.rider_tip)}</span>` : ''}
                </div>
                <span class="rp-pay-callout ${o.payment_paid ? 'paid' : 'cod'}">
                  ${o.payment_paid
                    ? `<i class="fa-solid fa-circle-check"></i> PAID · ${escapeHtml(o.payment_detail || 'Online')}`
                    : `<i class="fa-solid fa-money-bill-wave"></i> COLLECT ${formatRs(o.total)}`}
                </span>
              </div>

              <div class="rp-parcel-info">
                <div class="rp-info-row">
                  <i class="fa-solid fa-user"></i>
                  <div>
                    <strong>${escapeHtml(o.customer_name)}</strong>
                    <span class="rp-info-muted"> · ${escapeHtml(o.customer_phone)}</span>
                  </div>
                </div>
                <div class="rp-info-row">
                  <i class="fa-solid fa-location-dot"></i>
                  <div><strong>${escapeHtml(o.location_address)}</strong></div>
                </div>
              </div>

              <div class="rp-parcel-items">
                <strong>Items:</strong> ${itemsSummary || '—'}
              </div>

              ${(() => {
                const { kitchenNote, deliveryNote } = kpSplitOrderNotes(o);
                const dTxt = [o.landmark || '', deliveryNote || ''].filter(Boolean).join(' — ');
                if (!kitchenNote && !dTxt) return '';
                return `
                  <div class="note-box" style="margin:0; font-size:0.78rem;">
                    ${kitchenNote ? `<div><strong style="color:var(--crimson);"><i class="fa-solid fa-fire-flame-curved"></i> Kitchen Note:</strong> ${escapeHtml(kitchenNote)}</div>` : ''}
                    ${dTxt ? `<div><strong>Delivery Note:</strong> ${escapeHtml(dTxt)}</div>` : ''}
                  </div>
                `;
              })()}

              <div class="rp-parcel-actions">
                ${!isOut
                  ? `<button class="btn btn-primary rp-primary-cta" onclick="riderUpdateStatus('${o.id}', 'out_for_delivery')"><i class="fa-solid fa-route"></i> Picked Up &amp; Start Delivery</button>`
                  : `<button class="btn btn-success rp-primary-cta" onclick="riderUpdateStatus('${o.id}', 'delivered')"><i class="fa-solid fa-circle-check"></i> Mark Delivered</button>`
                }
                <div class="rp-quick-actions ${canCredit ? 'three-col' : ''}">
                  <a href="tel:${escapeHtml(o.customer_phone)}" class="rp-quick-btn call"><i class="fa-solid fa-phone"></i> Call</a>
                  <a href="https://www.google.com/maps?q=${o.lat},${o.lng}" target="_blank" rel="noopener" class="rp-quick-btn gps"><i class="fa-solid fa-location-arrow"></i> GPS Map</a>
                  ${canCredit
                    ? `<button type="button" class="rp-quick-btn credit" onclick="openRiderGiveCreditModal('${o.id}')"><i class="fa-solid fa-hand-holding-dollar"></i> Credit</button>`
                    : ''
                  }
                </div>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `;
  } else if (riderTab === 'credits') {
    const myCredits = assignedOrders.filter(o => o.status !== 'cancelled' && String(o.credit_type || 'none') === 'rider_credit');
    const pendingSum = myCredits.reduce((s, o) => s + getOrderCreditBalance(o), 0);
    const overdueSum = myCredits.filter(o => isCreditOverdue(o)).reduce((s, o) => s + getOrderCreditBalance(o), 0);

    body.innerHTML = `
      <div class="rp-sec-bar" style="margin-bottom:10px;">
        <h3 class="rp-sec-title"><i class="fa-solid fa-hand-holding-dollar"></i> My Rider Credits <span class="rp-count-chip">${myCredits.length}</span></h3>
      </div>

      <div class="kb-fin-grid" style="grid-template-columns:repeat(2, 1fr); margin-bottom:10px;">
        <div class="kb-fin-card amber">
          <span class="kb-fin-lbl">Pending Credits</span>
          <strong class="kb-fin-val">${formatRs(pendingSum)}</strong>
        </div>
        <div class="kb-fin-card red">
          <span class="kb-fin-lbl">Overdue (Deduct)</span>
          <strong class="kb-fin-val">${formatRs(overdueSum)}</strong>
        </div>
      </div>

      <div class="note-box" style="margin-bottom:12px; font-size:0.76rem;">
        <i class="fa-solid fa-shield-halved" style="color:var(--crimson);"></i>
        <strong>Policy:</strong> Rider Credits are visible to Owner and excluded from commission/sales. Unpaid credits past <strong>${riderCreditDueDays} days</strong> are deducted from salary.
      </div>

      ${myCredits.length === 0
        ? `<div class="rp-card-box" style="text-align:center; padding:26px 16px;">
            <i class="fa-solid fa-hand-holding-dollar" style="font-size:1.8rem; color:var(--text-muted); margin-bottom:6px;"></i>
            <div style="font-weight:700; font-size:0.9rem; color:var(--cream);">No Rider Credit Orders</div>
            <div style="font-size:0.78rem; color:var(--text-muted);">Any customer order you deliver on Rider Credit will appear here with its due countdown.</div>
          </div>`
        : `<div class="rp-list-stack">
            ${myCredits.map(o => {
              const bal = getOrderCreditBalance(o);
              const overdue = isCreditOverdue(o);
              const partyPhone = o.credit_party_phone || o.customer_phone || '';
                  const isSettled = bal <= 0;
                  const statusTone = isSettled ? 'border-left:4px solid var(--open);' : (overdue ? 'border-left:4px solid var(--closed);' : 'border-left:4px solid #d97706;');
                  return `
                <article class="rp-parcel-card" style="${statusTone}">
                  <div class="rp-parcel-top">
                    <div class="rp-parcel-code-group">
                      ${renderDailyOrderBadge(o)}
                      <span class="rp-parcel-code">${escapeHtml(o.order_code)}</span>
                      <span class="pay-verify-pill ${o.credit_status === 'paid' ? 'verified' : (overdue || o.credit_status === 'deducted_from_salary' ? 'unpaid' : 'pending')}">
                        ${o.credit_status === 'paid' ? 'Paid · Completed' : escapeHtml(formatCreditDueCountdown(o))}
                      </span>
                    </div>
                    <strong style="font-family:var(--font-display); font-size:0.96rem; font-variant-numeric:tabular-nums; color:${bal > 0 ? 'var(--closed)' : 'var(--open-text)'};">
                      ${bal > 0 ? `Due ${formatRs(bal)}` : (o.credit_status === 'deducted_from_salary' ? 'Deducted' : 'Paid &amp; Done')}
                    </strong>
                  </div>

                  <div class="rp-parcel-info">
                    <div class="rp-info-row">
                      <i class="fa-solid fa-user"></i>
                      <div><strong>${escapeHtml(o.credit_party_name || o.customer_name)}</strong> · <span class="rp-info-muted">${escapeHtml(partyPhone)}</span></div>
                    </div>
                    <div class="rp-info-row">
                      <i class="fa-regular fa-calendar"></i>
                      <div class="rp-info-muted">Given ${formatShortDate(o.created_at)} · Due <strong>${o.credit_due_at ? formatShortDate(o.credit_due_at) : '-'}</strong> · Total ${formatRs(o.total)} · Paid ${formatRs(o.credit_paid_amount || 0)}</div>
                    </div>
                  </div>

                  ${o.credit_note ? `<div style="font-size:0.76rem; color:var(--text-secondary);"><strong>Note:</strong> ${escapeHtml(o.credit_note)}</div>` : ''}

                  ${partyPhone ? `
                    <div class="rp-quick-actions" style="grid-template-columns:1fr;">
                      <a href="tel:${escapeHtml(partyPhone)}" class="rp-quick-btn call"><i class="fa-solid fa-phone"></i> Call Party (${escapeHtml(partyPhone)})</a>
                    </div>
                  ` : ''}
                </article>
              `;
            }).join('')}
          </div>`
      }
    `;
  } else if (riderTab === 'self_order') {
    const subtotal = calcRiderSelfTotal();
    const grandTotal = subtotal + riderSelfDeliveryFeeVal;
    const selCount = Object.values(riderSelfCart).reduce((s, q) => s + Number(q || 0), 0);
    const selfCats = getRiderSelfCategories();
    const isDetailsStep = riderSelfStep === 'details';

    body.innerHTML = `
      <div class="kp-so-page-head">
        <div>
          <h3 class="rp-sec-title"><i class="fa-solid fa-bag-shopping"></i> New Order</h3>
          <p class="kp-so-page-sub">All owner menu items &amp; categories · Instant dispatch</p>
        </div>
        <button type="button" class="btn btn-ghost btn-sm kp-so-sync-btn" onclick="loadRiderMenuItems(true)" title="Sync latest owner menu">
          <i class="fa-solid fa-rotate ${riderMenuLoading ? 'fa-spin' : ''}"></i> Sync
        </button>
      </div>

      <div class="kp-so-mobile-steps" role="tablist" aria-label="Order Steps">
        <button type="button" id="riderStepBtnMenu" class="kp-so-step-btn ${!isDetailsStep ? 'active' : ''}" onclick="setRiderSelfStep('menu')">
          <span class="kp-so-step-num">1</span>
          <span>Menu</span>
          <span id="riderStepMenuCnt" class="kp-so-step-badge">${menuItems.length}</span>
        </button>
        <button type="button" id="riderStepBtnDetails" class="kp-so-step-btn ${isDetailsStep ? 'active' : ''}" onclick="setRiderSelfStep('details')">
          <span class="kp-so-step-num">2</span>
          <span>Details &amp; Place</span>
          <span id="riderStepCartCnt" class="kp-so-step-badge ${selCount > 0 ? 'has-items' : ''}">${selCount}</span>
        </button>
      </div>

      <form onsubmit="submitRiderSelfOrder(event)" id="riderSelfOrderShell" class="kp-so-shell ${isDetailsStep ? 'is-checkout-step' : ''}">
        <!-- LEFT / STEP 1: MENU BROWSER -->
        <section class="kp-so-menu-pane">
          <div class="kp-so-sticky-bar">
            <div class="self-search-wrap kp-so-search-wrap">
              <i class="fa-solid fa-magnifying-glass"></i>
              <input type="search" id="riderSelfSearchInput" class="form-input" placeholder="Search momo, biryani, drinks..." value="${escapeHtml(riderSelfSearch)}" oninput="onRiderSelfSearch(this.value)" autocomplete="off" />
              <button type="button" id="riderSelfSearchClear" class="v2-search-clear ${riderSelfSearch ? '' : 'hidden'}" onclick="clearRiderSelfSearch()" aria-label="Clear search"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="self-cat-row kp-so-cat-rail" id="riderSelfCatRow">
              ${selfCats.map(c => `
                <button type="button" class="self-cat-pill ${riderSelfCategory === c.id ? 'active' : ''}" data-self-cat="${escapeHtml(c.id)}" onclick="setRiderSelfCategory('${escapeHtml(c.id)}')">
                  <span>${escapeHtml(c.label)}</span>
                  <span class="kp-so-cat-cnt">${c.count}</span>
                </button>
              `).join('')}
            </div>
          </div>

          <div class="kp-so-menu-grid" id="riderSelfMenuGrid">
            ${renderRiderSelfMenuCardsHtml()}
          </div>
        </section>

        <!-- RIGHT / STEP 2: SELECTED ITEMS + CUSTOMER & PAYMENT -->
        <section class="kp-so-checkout-pane">
          <div class="rp-card-box kp-so-card">
            <div class="kp-so-card-head">
              <span class="rp-form-section-title" style="padding:0;">
                <i class="fa-solid fa-basket-shopping"></i> Order Items
                <span id="riderSelfCountLabel" class="rp-count-chip">${selCount}</span>
              </span>
              <div style="display:flex; align-items:center; gap:6px;">
                <button type="button" class="btn btn-outline btn-sm kp-so-addmore-btn" onclick="setRiderSelfStep('menu')">
                  <i class="fa-solid fa-plus"></i> Add Items
                </button>
                <button type="button" id="riderSelfClearBtn" class="btn btn-ghost btn-sm ${selCount > 0 ? '' : 'hidden'}" style="padding:4px 9px; font-size:0.74rem; min-height:32px;" onclick="clearRiderSelfCart()">Clear</button>
              </div>
            </div>
            <div id="riderSelfCartList" class="kp-so-cart-list">
              ${renderRiderSelfCartSummaryHtml()}
            </div>
          </div>

          <div class="rp-card-box kp-so-card">
            <div class="kp-so-card-head">
              <span class="rp-form-section-title" style="padding:0;"><i class="fa-solid fa-address-card"></i> Customer &amp; Drop Location</span>
              <button type="button" class="btn btn-outline btn-sm" style="min-height:32px; padding:4px 10px; font-size:0.74rem;" onclick="fillRiderSelfOwnDetails()"><i class="fa-solid fa-user-check"></i> Fill Mine</button>
            </div>

            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Customer Full Name <span class="req">*</span></label>
                <input type="text" id="riderSelfName" class="form-input" placeholder="Enter customer full name" required />
              </div>
              <div class="form-group">
                <label class="form-label">Phone Number <span class="req">*</span></label>
                <input type="tel" id="riderSelfPhone" class="form-input" placeholder="98XXXXXXXX" inputmode="tel" required />
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Delivery Location / Area <span class="req">*</span></label>
              <input type="text" id="riderSelfAddress" class="form-input" placeholder="e.g. Shanti Chowk, Buspark, Biratnagar" required />
            </div>
          </div>

          <div class="rp-card-box kp-so-card">
            <span class="rp-form-section-title" style="padding:0;"><i class="fa-solid fa-wallet"></i> Delivery Charge &amp; Payment</span>

            <div class="form-group">
              <label class="form-label">Delivery Charge</label>
              <input type="hidden" id="riderSelfDeliveryFee" value="${riderSelfDeliveryFeeVal}" />
              <div class="rp-fee-chips" id="riderSelfFeeChips">
                <button type="button" class="rp-fee-chip ${riderSelfDeliveryFeeVal === 0 ? 'active' : ''}" data-fee="0" onclick="setRiderSelfDeliveryFee(0)">
                  <span>Free</span><small>Rs. 0</small>
                </button>
                <button type="button" class="rp-fee-chip ${riderSelfDeliveryFeeVal === riderShortDeliveryFee ? 'active' : ''}" data-fee="${riderShortDeliveryFee}" onclick="setRiderSelfDeliveryFee(${riderShortDeliveryFee})">
                  <span>Short Ride</span><small>${formatRs(riderShortDeliveryFee)}</small>
                </button>
                <button type="button" class="rp-fee-chip ${riderSelfDeliveryFeeVal === riderLongDeliveryFee ? 'active' : ''}" data-fee="${riderLongDeliveryFee}" onclick="setRiderSelfDeliveryFee(${riderLongDeliveryFee})">
                  <span>Long Ride</span><small>${formatRs(riderLongDeliveryFee)}</small>
                </button>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Payment Method <span class="req">*</span></label>
              <input type="hidden" id="riderSelfPay" value="${riderSelfPayVal}" />
              <div class="rp-fee-chips" id="riderSelfPayChips" style="grid-template-columns: repeat(2, 1fr);">
                <button type="button" class="rp-fee-chip ${riderSelfPayVal === 'cod' ? 'active' : ''}" data-pay="cod" onclick="setRiderSelfPay('cod')">
                  <span><i class="fa-solid fa-money-bill-wave"></i> Cash on Delivery</span><small>Collect cash on drop</small>
                </button>
                <button type="button" class="rp-fee-chip ${riderSelfPayVal === 'rider_credit' ? 'active' : ''}" data-pay="rider_credit" onclick="setRiderSelfPay('rider_credit')">
                  <span><i class="fa-solid fa-hand-holding-dollar"></i> Rider Credit</span><small>${riderCreditDueDays}d limit · Excl. sales</small>
                </button>
              </div>
            </div>

            <div id="riderSelfCreditPartyWrap" class="form-group ${riderSelfPayVal === 'rider_credit' && approvedCreditParties.length > 0 ? '' : 'hidden'}">
              <label class="form-label"><i class="fa-solid fa-address-book" style="color:var(--crimson);"></i> Approved Credit Party (Quick-Fill)</label>
              <select class="form-select" onchange="applyApprovedPartyToRiderSelf(this.value)">
                <option value="">-- Choose Approved Party (or type manually above) --</option>
                ${approvedCreditParties.map(p => `<option value="${p.id}">${escapeHtml(p.full_name)}${p.phone ? ` (${escapeHtml(p.phone)})` : ''}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="rp-card-box kp-so-card">
            <span class="rp-form-section-title" style="padding:0;"><i class="fa-solid fa-fire-flame-curved"></i> Kitchen &amp; Delivery Notes</span>

            <div class="form-group">
              <label class="form-label">Kitchen / Cooking Note <span style="font-size:0.72rem; color:var(--text-muted); font-weight:500;">(Printed on KOT)</span></label>
              <div class="chip-row" style="margin-bottom:6px;">
                ${KP_KITCHEN_NOTE_CHIPS.map(tag => `<button type="button" class="chip" onclick="kpToggleKitchenNoteChip('riderSelfKitchenNote', '${escapeHtml(tag)}', this)">${escapeHtml(tag)}</button>`).join('')}
              </div>
              <input type="text" id="riderSelfKitchenNote" class="form-input" placeholder="e.g. Extra spicy, hot &amp; crispy, less oil..." />
            </div>

            <div class="form-group">
              <label class="form-label">Landmark / Delivery Note</label>
              <input type="text" id="riderSelfNote" class="form-input" placeholder="Landmark, gate color, floor..." />
            </div>
          </div>

          <div class="rp-card-box kp-so-card kp-so-bill-card">
            <div class="kp-so-bill-row">
              <span>Items Subtotal</span>
              <strong id="riderSelfSubtotalLabel">${formatRs(subtotal)}</strong>
            </div>
            <div class="kp-so-bill-row">
              <span>Delivery Charge</span>
              <strong id="riderSelfFeeLabel">${formatRs(riderSelfDeliveryFeeVal)}</strong>
            </div>
            <div class="kp-so-bill-row total">
              <span>Grand Total</span>
              <strong id="riderSelfTotalLabel">${formatRs(grandTotal)}</strong>
            </div>
            <button type="submit" id="riderSelfSubmitBtn" class="btn btn-primary rp-submit-btn">
              <i class="fa-solid fa-paper-plane"></i> Place Order · ${formatRs(grandTotal)}
            </button>
          </div>
        </section>

        <!-- MOBILE FLOATING CONTINUE DOCK (Step 1 only) -->
        <div id="riderSelfMobileDock" class="kp-so-mobile-dock ${selCount > 0 ? '' : 'is-empty'}">
          <div class="kp-so-dock-meta">
            <span id="riderDockCount">${selCount} item${selCount === 1 ? '' : 's'}</span>
            <strong id="riderDockTotal">${formatRs(grandTotal)}</strong>
          </div>
          <button type="button" class="btn btn-primary kp-so-dock-cta" onclick="proceedRiderSelfToDetails()">
            <span>Continue</span> <i class="fa-solid fa-arrow-right"></i>
          </button>
        </div>
      </form>
    `;
  } else if (riderTab === 'payouts' || riderTab === 'completed') {
    const isCompleted = riderTab === 'completed';

    const switchBarHtml = `
      <div class="rp-sec-bar">
        <h3 class="rp-sec-title">
          <i class="fa-solid ${isCompleted ? 'fa-circle-check' : 'fa-wallet'}"></i>
          ${isCompleted ? 'Completed Trips' : 'Earnings & Payouts'}
        </h3>
        <div class="rp-seg-switch">
          <button type="button" class="rp-seg-btn ${!isCompleted ? 'active' : ''}" onclick="setRiderTab('payouts')">Payouts (${riderPayouts.length})</button>
          <button type="button" class="rp-seg-btn ${isCompleted ? 'active' : ''}" onclick="setRiderTab('completed')">Completed (${assignedDone.length})</button>
        </div>
      </div>
    `;

    if (!isCompleted) {
      const payoutsListHtml = riderPayouts.length === 0
        ? `<div class="rp-card-box" style="text-align:center; padding:24px 16px;">
            <i class="fa-solid fa-wallet" style="font-size:1.7rem; color:var(--text-muted); margin-bottom:6px;"></i>
            <div style="font-weight:700; font-size:0.9rem; color:var(--cream);">No Settled Payouts Yet</div>
            <div style="font-size:0.78rem; color:var(--text-muted);">Your current cycle earnings appear above. Once marked Paid by the Owner, payout receipts appear here.</div>
          </div>`
        : `<div class="rp-list-stack">
            ${riderPayouts.map(p => `
              <article class="rp-parcel-card" style="border-left:4px solid var(--open);">
                <div class="rp-parcel-top">
                  <div class="rp-parcel-code-group">
                    <strong style="font-family:var(--font-display); font-size:1.02rem; color:var(--open-text); font-variant-numeric:tabular-nums;">${formatRs(p.total_paid)}</strong>
                    <span class="status-pill status-delivered"><i class="fa-solid fa-circle-check"></i> PAID</span>
                    <span class="origin-tag">${p.deliveries_count} drops</span>
                  </div>
                  <span style="font-size:0.74rem; color:var(--text-muted);">${formatOrderTime(p.paid_at)}</span>
                </div>
                <div style="font-size:0.78rem; color:var(--text-secondary);">
                  Cycle: <strong>${formatShortDate(p.period_start || p.cycle_start)}</strong> – <strong>${formatShortDate(p.period_end || p.cycle_end)}</strong> · Sales: <strong>${formatRs(p.sales_total ?? p.cycle_sales ?? 0)}</strong>
                </div>
                <div style="display:flex; flex-wrap:wrap; gap:10px; font-size:0.75rem; color:var(--text-muted);">
                  ${Number(p.base_salary || 0) > 0 ? `<span>Base: <strong>${formatRs(p.base_salary)}</strong></span>` : ''}
                  ${Number(p.drop_commission ?? p.drop_pay ?? 0) > 0 ? `<span>Drop Pay: <strong>${formatRs(p.drop_commission ?? p.drop_pay)}</strong></span>` : ''}
                  ${Number(p.target_bonus ?? p.commission_bonus ?? 0) > 0 ? `<span>Bonus: <strong>${formatRs(p.target_bonus ?? p.commission_bonus)}</strong></span>` : ''}
                  ${Number(p.tips_total || 0) > 0 ? `<span>Tips: <strong>${formatRs(p.tips_total)}</strong></span>` : ''}
                  ${Number(p.credit_deduction || 0) > 0 ? `<span style="color:var(--closed);">Overdue Credit: <strong>-${formatRs(p.credit_deduction)}</strong></span>` : ''}
                </div>
                ${p.note ? `<div class="note-box" style="margin:0; font-size:0.76rem;"><strong>Owner Note:</strong> ${escapeHtml(p.note)}</div>` : ''}
              </article>
            `).join('')}
          </div>`;

      body.innerHTML = `
        <div class="rp-list-stack">
          ${switchBarHtml}
          ${renderRiderCycleCardHtml(pay, payLabel)}
          <div id="rpPayoutHistoryAnchor" class="rp-sec-bar" style="margin-top:2px;">
            <h4 class="rp-sec-title" style="font-size:0.9rem;"><i class="fa-solid fa-clock-rotate-left"></i> Payout History</h4>
          </div>
          ${payoutsListHtml}
        </div>
      `;
    } else {
      const doneListHtml = assignedDone.length === 0
        ? `<div class="rp-card-box" style="text-align:center; padding:26px 16px;">
            <i class="fa-solid fa-circle-check" style="font-size:1.7rem; color:var(--text-muted); margin-bottom:6px;"></i>
            <div style="font-weight:700; font-size:0.9rem; color:var(--cream);">No Completed Deliveries Yet</div>
            <div style="font-size:0.78rem; color:var(--text-muted);">Completed deliveries and customer reviews will be listed here.</div>
          </div>`
        : `<div class="rp-list-stack">
            ${assignedDone.map(o => {
              const tags = Array.isArray(o.review_tags) ? o.review_tags : [];
              return `
                <article class="rp-parcel-card">
                  <div class="rp-parcel-top">
                    <div class="rp-parcel-code-group">
                      ${renderDailyOrderBadge(o)}
                      <span class="rp-parcel-code">${escapeHtml(o.order_code)}</span>
                      <strong style="font-size:0.86rem; color:var(--cream);">${escapeHtml(o.customer_name)}</strong>
                      ${o.settled_payout_id
                        ? `<span class="origin-tag" style="background:var(--open-bg); color:var(--open-text); border-color:transparent;"><i class="fa-solid fa-check"></i> Paid</span>`
                        : `<span class="origin-tag"><i class="fa-regular fa-clock"></i> Current Cycle</span>`
                      }
                    </div>
                    <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                      ${Number(o.rider_tip || 0) > 0 ? `<span class="offer-pill">Tip ${formatRs(o.rider_tip)}</span>` : ''}
                      <span class="status-pill status-delivered">${formatRs(o.total)}</span>
                    </div>
                  </div>
                  <div style="font-size:0.78rem; color:var(--text-muted);">
                    <i class="fa-solid fa-location-dot" style="color:var(--crimson);"></i> ${escapeHtml(o.location_address)} · ${formatOrderTime(o.created_at)}
                  </div>
                  ${o.review_rating ? `
                    <div class="order-review-summary" style="margin-top:0;">
                      <div class="order-review-summary-top">
                        ${renderReviewStarsHtml(o.review_rating)}
                        <span class="review-score-text">${Number(o.review_rating)}/5 Customer Review</span>
                      </div>
                      ${tags.length ? `<div class="review-tags-row">${tags.map(t => `<span class="review-tag-pill">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
                      ${o.review_note ? `<p class="review-note-quote">“${escapeHtml(o.review_note)}”</p>` : ''}
                    </div>
                  ` : ''}
                </article>
              `;
            }).join('')}
          </div>`;

      body.innerHTML = `
        <div class="rp-list-stack">
          ${switchBarHtml}
          ${doneListHtml}
        </div>
      `;
    }
  } else if (riderTab === 'profile') {
    const payMap = { salary: 'Salary Only', commission: 'Commission Based', salary_commission: 'Salary + Target Commission' };
    const ratingVal = Number(riderProfile.rating || 0);
    body.innerHTML = `
      <div class="rp-list-stack">
        <div class="rp-sec-bar">
          <h3 class="rp-sec-title"><i class="fa-regular fa-id-badge"></i> Rider Business Profile</h3>
        </div>

        <div class="rp-card-box">
          <div class="rp-profile-header">
            <div class="rp-profile-id">
              <div class="rp-profile-avatar">${escapeHtml(getRiderInitials(riderProfile.full_name))}</div>
              <div style="min-width:0;">
                <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
                  <strong style="font-family:var(--font-display); font-size:1.06rem; color:var(--cream);">${escapeHtml(riderProfile.full_name)}</strong>
                  ${ratingVal > 0 ? `<span class="rider-rating-badge"><i class="fa-solid fa-star"></i> ${ratingVal.toFixed(1)}</span>` : ''}
                </div>
                <div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">${escapeHtml(riderProfile.email)}</div>
                <div style="font-size:0.78rem; color:var(--text-secondary); margin-top:1px;">${escapeHtml(riderProfile.phone)} · ${escapeHtml(riderProfile.zone || 'Biratnagar')}</div>
              </div>
            </div>
            <button class="btn btn-sm ${riderProfile.is_online ? 'btn-success' : 'btn-danger'}" style="min-height:38px;" onclick="toggleMyOnline()">
              <i class="fa-solid fa-circle"></i> ${riderProfile.is_online ? 'Online' : 'Offline'}
            </button>
          </div>

          <div class="kb-mini-stats">
            <div class="kb-mini-stat"><span>Vehicle</span><strong>${escapeHtml(riderProfile.vehicle || '-')}</strong></div>
            <div class="kb-mini-stat"><span>Pay Structure</span><strong>${escapeHtml(payMap[pay.payType] || pay.payType)}</strong></div>
            <div class="kb-mini-stat"><span>Monthly Salary</span><strong>${formatRs(riderProfile.monthly_salary || 0)}</strong></div>
            <div class="kb-mini-stat"><span>Sales Target (${pay.commissionRate}%)</span><strong>${formatRs(pay.targetSales)}</strong></div>
            <div class="kb-mini-stat"><span>Credit Pay Window</span><strong>${riderCreditDueDays} Days</strong></div>
            <div class="kb-mini-stat"><span>Completed Trips</span><strong>${assignedDone.length}</strong></div>
          </div>

          <div class="rp-profile-actions">
            <button type="button" class="btn btn-outline btn-sm" onclick="openForgotPasswordModal('${escapeHtml(riderProfile.email || '')}')"><i class="fa-solid fa-key"></i> Reset Password</button>
            <button type="button" class="btn btn-danger btn-sm" onclick="logoutRider()"><i class="fa-solid fa-right-from-bracket"></i> Sign Out</button>
          </div>
        </div>
      </div>
    `;
  }
}

function ensureRiderCreditModal() {
  let m = document.getElementById('riderCreditModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'riderCreditModal';
  m.className = 'modal-backdrop';
  m.style.zIndex = '115';
  m.setAttribute('onclick', "if(event.target===this) closeModal('riderCreditModal')");
  m.innerHTML = `
    <div class="modal-sheet" style="max-width:420px;">
      <div class="sheet-handle"></div>
      <div class="modal-head">
        <h3 class="modal-title"><i class="fa-solid fa-hand-holding-dollar" style="color:var(--crimson);"></i> Give Rider Credit</h3>
        <button type="button" class="close-btn" onclick="closeModal('riderCreditModal')" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div id="riderCreditModalBody"></div>
    </div>
  `;
  document.body.appendChild(m);
  return m;
}

function openRiderGiveCreditModal(orderId) {
  const o = assignedOrders.find(x => x.id === orderId);
  if (!o) return;
  ensureRiderCreditModal();
  const dueDateStr = new Date(Date.now() + riderCreditDueDays * 86400000).toLocaleDateString();
  document.getElementById('riderCreditModalBody').innerHTML = `
    <form onsubmit="submitRiderGiveCredit(event, '${o.id}')" class="form-grid">
      <div class="note-box" style="font-size:0.78rem; border-left-color:#d97706;">
        <strong>${escapeHtml(o.order_code)} · ${formatRs(o.total)}</strong><br/>
        • Visible to Owner immediately.<br/>
        • Does <strong>not</strong> count in commission or sales.<br/>
        • Must be paid by <strong>${escapeHtml(dueDateStr)}</strong> (${riderCreditDueDays} days) or deducted from your salary.
      </div>
      ${approvedCreditParties.length > 0 ? `
        <div class="form-group">
          <label class="form-label"><i class="fa-solid fa-address-book" style="color:var(--crimson);"></i> Approved Credit Party (Quick-Fill)</label>
          <select class="form-select" onchange="applyApprovedPartyToRiderCreditModal(this.value)">
            <option value="">-- Select Approved Party (or type below) --</option>
            ${approvedCreditParties.map(p => `<option value="${p.id}">${escapeHtml(p.full_name)}${p.phone ? ` (${escapeHtml(p.phone)})` : ''}</option>`).join('')}
          </select>
        </div>
      ` : ''}
      <div class="form-group">
        <label class="form-label">Customer / Party Name <span class="req">*</span></label>
        <input type="text" id="rcPartyName" class="form-input" value="${escapeHtml(o.customer_name || '')}" required />
      </div>
      <div class="form-group">
        <label class="form-label">Phone Number <span class="req">*</span></label>
        <input type="tel" id="rcPartyPhone" class="form-input" value="${escapeHtml(o.customer_phone || '')}" inputmode="tel" required />
      </div>
      <div class="form-group">
        <label class="form-label">Note (Optional)</label>
        <input type="text" id="rcNote" class="form-input" placeholder="e.g. Friend will pay next week" />
      </div>
      <button type="submit" id="rcSubmitBtn" class="btn btn-primary btn-block" style="min-height:46px;"><i class="fa-solid fa-check"></i> Confirm Rider Credit &amp; Deliver</button>
    </form>
  `;
  openModal('riderCreditModal');
}

async function submitRiderGiveCredit(e, orderId) {
  e.preventDefault();
  const btn = document.getElementById('rcSubmitBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
  try {
    const res = await callKhanteBusiness({
      action: 'rider_give_credit',
      order_id: orderId,
      party_name: document.getElementById('rcPartyName').value.trim(),
      party_phone: document.getElementById('rcPartyPhone').value.trim(),
      note: document.getElementById('rcNote').value.trim()
    });
    if (res?.order) patchLocalRiderOrder(orderId, res.order);
    closeModal('riderCreditModal');
    renderRiderPortal();
    showToast(`Delivered on Rider Credit (due within ${riderCreditDueDays} days).`, 'success');
  } catch (err) {
    showToast(err.message || 'Could not record rider credit.', 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Confirm Rider Credit & Deliver'; }
  }
}

async function toggleMyOnline() {
  if (!riderProfile) return;
  const next = !riderProfile.is_online;
  riderProfile.is_online = next;
  renderRiderPortal();
  const { error } = await sb.from('riders').update({ is_online: next }).eq('id', riderProfile.id);
  if (error) {
    riderProfile.is_online = !next;
    renderRiderPortal();
    return showToast(error.message, 'error');
  }
  showToast(next ? 'You are now Online and ready for parcels.' : 'You are now Offline.', next ? 'success' : 'info');
}

async function riderUpdateStatus(orderId, newStatus) {
  const existing = assignedOrders.find(o => o.id === orderId);
  const isUnpaidCredit = existing && String(existing.credit_type || 'none') !== 'none' && existing.credit_status !== 'paid';
  const patch = { status: newStatus, updated_at: new Date().toISOString() };
  if (newStatus === 'out_for_delivery') patch.eta = '10–15 mins';
  if (newStatus === 'delivered') {
    patch.eta = 'Delivered';
    if (!isUnpaidCredit) {
      patch.payment_paid = true;
      patch.payment_status = 'verified';
    }
  }

  patchLocalRiderOrder(orderId, patch);
  renderRiderPortal();

  const { error } = await sb.from('orders').update(patch).eq('id', orderId);
  if (error) {
    await refreshRiderOrdersOnly();
    renderRiderPortal();
    return showToast(error.message, 'error');
  }

  if (newStatus === 'delivered' && !isUnpaidCredit) {
    // Non-blocking background reward points award for instant rider UX
    callKhanteApi({ action: 'award_order_reward_points', order_id: orderId }).catch(() => {});
  }
  showToast(`Parcel updated to ${newStatus.replace(/_/g, ' ')}`, 'success');
}

const KP_RIDER_CAT_META = [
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

function formatRiderCategoryLabel(cat) {
  const key = String(cat || '').trim().toLowerCase();
  const known = KP_RIDER_CAT_META.find(c => c.id === key);
  if (known) return known.label;
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, ch => ch.toUpperCase()) || 'Other';
}

function getRiderSelfCategories() {
  const counts = {};
  for (const m of menuItems) {
    const key = String(m.category || '').trim().toLowerCase();
    if (!key) continue;
    counts[key] = (counts[key] || 0) + 1;
  }
  const list = [{ id: 'all', label: 'All', count: menuItems.length }];
  for (const meta of KP_RIDER_CAT_META) {
    if (meta.id !== 'all' && counts[meta.id] > 0) {
      list.push({ id: meta.id, label: meta.label, count: counts[meta.id] });
    }
  }
  for (const key of Object.keys(counts)) {
    if (!list.some(c => c.id === key)) {
      list.push({ id: key, label: formatRiderCategoryLabel(key), count: counts[key] });
    }
  }
  return list;
}

function renderRiderSelfMenuCardsHtml() {
  if (riderMenuLoading && menuItems.length === 0) {
    return `<div class="empty-state" style="grid-column:1/-1; padding:26px;"><i class="fa-solid fa-spinner fa-spin"></i> Loading all owner menu items...</div>`;
  }
  if (menuItems.length === 0) {
    return `
      <div class="empty-state" style="grid-column:1/-1; padding:22px;">
        <i class="fa-solid fa-utensils"></i>
        <div>${riderMenuError ? escapeHtml(riderMenuError) : 'Menu items could not be loaded yet.'}</div>
        <button type="button" class="btn btn-outline btn-sm" style="margin-top:8px;" onclick="loadRiderMenuItems(true)">
          <i class="fa-solid fa-rotate"></i> Reload Menu
        </button>
      </div>
    `;
  }
  const q = (riderSelfSearch || '').trim().toLowerCase();
  const filtered = menuItems.filter(m => {
    if (riderSelfCategory !== 'all' && String(m.category || '').trim().toLowerCase() !== riderSelfCategory) return false;
    if (!q) return true;
    return `${m.name || ''} ${m.category || ''} ${m.description || ''}`.toLowerCase().includes(q);
  });
  if (filtered.length === 0) {
    return `<div class="empty-state" style="grid-column:1/-1; padding:20px;"><i class="fa-solid fa-magnifying-glass"></i>No matching items found.</div>`;
  }
  return filtered.map(m => {
    const qty = riderSelfCart[m.id] || 0;
    const eff = getEffectivePrice(m);
    const pct = getOfferPercent(m);
    const catLabel = formatRiderCategoryLabel(m.category);
    return `
      <div class="mini-item kp-self-item ${qty > 0 ? 'is-selected' : ''} ${m.available === false ? 'is-soldout' : ''}" id="riderSelfCard_${m.id}">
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
        <div class="kp-self-ctrl" id="riderSelfCtrl_${m.id}">
          ${qty > 0 ? `
            <div class="qty-control">
              <button type="button" class="qty-btn" onclick="updateRiderSelfCart('${m.id}', -1)" aria-label="Decrease quantity"><i class="fa-solid fa-minus"></i></button>
              <span class="qty-val" id="riderSelfQty_${m.id}">${qty}</span>
              <button type="button" class="qty-btn" onclick="updateRiderSelfCart('${m.id}', 1)" aria-label="Increase quantity"><i class="fa-solid fa-plus"></i></button>
            </div>
          ` : `
            <button type="button" class="kp-self-add-btn" onclick="updateRiderSelfCart('${m.id}', 1)" aria-label="Add ${escapeHtml(m.name)}">
              <i class="fa-solid fa-plus"></i> Add
            </button>
          `}
        </div>
      </div>
    `;
  }).join('');
}

function renderRiderSelfCartSummaryHtml() {
  const entries = Object.entries(riderSelfCart).filter(([, q]) => Number(q) > 0);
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
          <button type="button" class="qty-btn" onclick="updateRiderSelfCart('${m.id}', -1)" aria-label="Decrease"><i class="fa-solid fa-minus"></i></button>
          <span class="qty-val">${qty}</span>
          <button type="button" class="qty-btn" onclick="updateRiderSelfCart('${m.id}', 1)" aria-label="Increase"><i class="fa-solid fa-plus"></i></button>
        </div>
      </div>
    `;
  }).join('');
}

function renderRiderSelfCartSummaryDOM() {
  const listEl = document.getElementById('riderSelfCartList');
  if (listEl) listEl.innerHTML = renderRiderSelfCartSummaryHtml();
}

function setRiderSelfStep(step) {
  riderSelfStep = step === 'details' ? 'details' : 'menu';
  const shell = document.getElementById('riderSelfOrderShell');
  if (shell) shell.classList.toggle('is-checkout-step', riderSelfStep === 'details');
  const bMenu = document.getElementById('riderStepBtnMenu');
  const bDet = document.getElementById('riderStepBtnDetails');
  if (bMenu) bMenu.classList.toggle('active', riderSelfStep === 'menu');
  if (bDet) bDet.classList.toggle('active', riderSelfStep === 'details');
  try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) {}
}

function proceedRiderSelfToDetails() {
  const selCount = Object.values(riderSelfCart).reduce((s, q) => s + Number(q || 0), 0);
  if (selCount <= 0) {
    showToast('Select at least 1 menu item first.', 'info');
    return;
  }
  setRiderSelfStep('details');
}

function clearRiderSelfCart() {
  const prevIds = Object.keys(riderSelfCart);
  riderSelfCart = {};
  for (const id of prevIds) {
    const ctrlEl = document.getElementById(`riderSelfCtrl_${id}`);
    if (ctrlEl) {
      ctrlEl.innerHTML = `<button type="button" class="kp-self-add-btn" onclick="updateRiderSelfCart('${id}', 1)" aria-label="Add item"><i class="fa-solid fa-plus"></i> Add</button>`;
    }
    const cardEl = document.getElementById(`riderSelfCard_${id}`);
    if (cardEl) cardEl.classList.remove('is-selected');
  }
  const clearBtn = document.getElementById('riderSelfClearBtn');
  if (clearBtn) clearBtn.classList.add('hidden');
  renderRiderSelfCartSummaryDOM();
  refreshRiderSelfTotalUI();
}

function onRiderSelfSearch(val) {
  riderSelfSearch = String(val || '');
  const clearBtn = document.getElementById('riderSelfSearchClear');
  if (clearBtn) clearBtn.classList.toggle('hidden', !riderSelfSearch.trim());
  const grid = document.getElementById('riderSelfMenuGrid');
  if (grid) grid.innerHTML = renderRiderSelfMenuCardsHtml();
}

function clearRiderSelfSearch() {
  riderSelfSearch = '';
  const inp = document.getElementById('riderSelfSearchInput');
  if (inp) { inp.value = ''; inp.focus(); }
  onRiderSelfSearch('');
}

function setRiderSelfCategory(cat) {
  riderSelfCategory = cat || 'all';
  document.querySelectorAll('#riderSelfCatRow .self-cat-pill').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.selfCat === riderSelfCategory);
  });
  const grid = document.getElementById('riderSelfMenuGrid');
  if (grid) grid.innerHTML = renderRiderSelfMenuCardsHtml();
}

function setRiderSelfDeliveryFee(fee) {
  riderSelfDeliveryFeeVal = Math.max(0, Number(fee || 0));
  const hiddenInput = document.getElementById('riderSelfDeliveryFee');
  if (hiddenInput) hiddenInput.value = String(riderSelfDeliveryFeeVal);
  document.querySelectorAll('#riderSelfFeeChips .rp-fee-chip').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.fee) === riderSelfDeliveryFeeVal);
  });
  refreshRiderSelfTotalUI();
}

function setRiderSelfPay(mode) {
  riderSelfPayVal = mode === 'rider_credit' ? 'rider_credit' : 'cod';
  const hiddenInput = document.getElementById('riderSelfPay');
  if (hiddenInput) hiddenInput.value = riderSelfPayVal;
  document.querySelectorAll('#riderSelfPayChips .rp-fee-chip').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.pay === riderSelfPayVal);
  });
  const wrap = document.getElementById('riderSelfCreditPartyWrap');
  if (wrap) wrap.classList.toggle('hidden', !(riderSelfPayVal === 'rider_credit' && approvedCreditParties.length > 0));
}

function applyApprovedPartyToRiderSelf(partyId) {
  const p = approvedCreditParties.find(x => x.id === partyId);
  if (!p) return;
  const n = document.getElementById('riderSelfName');
  const ph = document.getElementById('riderSelfPhone');
  const ad = document.getElementById('riderSelfAddress');
  if (n) n.value = p.full_name || '';
  if (ph && p.phone) ph.value = p.phone;
  if (ad && p.address) ad.value = p.address;
}

function applyApprovedPartyToRiderCreditModal(partyId) {
  const p = approvedCreditParties.find(x => x.id === partyId);
  if (!p) return;
  const n = document.getElementById('rcPartyName');
  const ph = document.getElementById('rcPartyPhone');
  if (n) n.value = p.full_name || '';
  if (ph && p.phone) ph.value = p.phone;
}

function calcRiderSelfTotal() {
  return Object.entries(riderSelfCart).reduce((s, [id, qty]) => {
    const m = menuItems.find(x => x.id === id);
    return s + (m ? getEffectivePrice(m) * qty : 0);
  }, 0);
}

function fillRiderSelfOwnDetails() {
  if (!riderProfile) return;
  const n = document.getElementById('riderSelfName');
  const p = document.getElementById('riderSelfPhone');
  const a = document.getElementById('riderSelfAddress');
  if (n) n.value = `${riderProfile.full_name} (Rider)`;
  if (p) p.value = riderProfile.phone || '';
  if (a) a.value = `Rider Counter • ${riderProfile.zone || 'Biratnagar'}`;
}

function getRiderSelfDeliveryFee() {
  return Math.max(0, Number(document.getElementById('riderSelfDeliveryFee')?.value ?? riderSelfDeliveryFeeVal ?? 0));
}

function refreshRiderSelfTotalUI() {
  const subtotal = calcRiderSelfTotal();
  const fee = getRiderSelfDeliveryFee();
  const grand = subtotal + fee;
  const selCount = Object.values(riderSelfCart).reduce((s, q) => s + Number(q || 0), 0);
  const cEl = document.getElementById('riderSelfCountLabel');
  if (cEl) cEl.textContent = String(selCount);
  const sEl = document.getElementById('riderSelfSubtotalLabel');
  if (sEl) sEl.textContent = formatRs(subtotal);
  const fEl = document.getElementById('riderSelfFeeLabel');
  if (fEl) fEl.textContent = formatRs(fee);
  const lEl = document.getElementById('riderSelfTotalLabel');
  if (lEl) lEl.textContent = formatRs(grand);
  const bEl = document.getElementById('riderSelfSubmitBtn');
  if (bEl) bEl.innerHTML = `<i class="fa-solid fa-paper-plane"></i> Place Order · ${formatRs(grand)}`;
  const stepCnt = document.getElementById('riderStepCartCnt');
  if (stepCnt) {
    stepCnt.textContent = String(selCount);
    stepCnt.classList.toggle('has-items', selCount > 0);
  }
  const dock = document.getElementById('riderSelfMobileDock');
  if (dock) dock.classList.toggle('is-empty', selCount <= 0);
  const dCnt = document.getElementById('riderDockCount');
  if (dCnt) dCnt.textContent = `${selCount} item${selCount === 1 ? '' : 's'}`;
  const dTot = document.getElementById('riderDockTotal');
  if (dTot) dTot.textContent = formatRs(grand);
}

function updateRiderSelfCart(itemId, delta) {
  const next = Math.max(0, (riderSelfCart[itemId] || 0) + delta);
  if (next <= 0) delete riderSelfCart[itemId];
  else riderSelfCart[itemId] = next;

  const ctrlEl = document.getElementById(`riderSelfCtrl_${itemId}`);
  if (ctrlEl) {
    if (next > 0) {
      ctrlEl.innerHTML = `
        <div class="qty-control">
          <button type="button" class="qty-btn" onclick="updateRiderSelfCart('${itemId}', -1)" aria-label="Decrease quantity"><i class="fa-solid fa-minus"></i></button>
          <span class="qty-val" id="riderSelfQty_${itemId}">${next}</span>
          <button type="button" class="qty-btn" onclick="updateRiderSelfCart('${itemId}', 1)" aria-label="Increase quantity"><i class="fa-solid fa-plus"></i></button>
        </div>
      `;
    } else {
      ctrlEl.innerHTML = `
        <button type="button" class="kp-self-add-btn" onclick="updateRiderSelfCart('${itemId}', 1)" aria-label="Add item">
          <i class="fa-solid fa-plus"></i> Add
        </button>
      `;
    }
  }
  const cardEl = document.getElementById(`riderSelfCard_${itemId}`);
  if (cardEl) cardEl.classList.toggle('is-selected', next > 0);
  const clearBtn = document.getElementById('riderSelfClearBtn');
  if (clearBtn) {
    const selCount = Object.values(riderSelfCart).reduce((s, q) => s + Number(q || 0), 0);
    clearBtn.classList.toggle('hidden', selCount <= 0);
  }
  renderRiderSelfCartSummaryDOM();
  refreshRiderSelfTotalUI();
}

async function submitRiderSelfOrder(e) {
  e.preventDefault();
  const entries = Object.entries(riderSelfCart);
  if (entries.length === 0) {
    setRiderSelfStep('menu');
    return showToast('Select at least 1 item.', 'error');
  }

  const btn = document.getElementById('riderSelfSubmitBtn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-inline"></span> Placing Order...';
  }

  try {
    const items = entries.map(([id, qty]) => {
      const m = menuItems.find(x => x.id === id);
      return { id: m.id, name: m.name, price: getEffectivePrice(m), qty };
    });
    const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
    const deliveryFee = getRiderSelfDeliveryFee();
    const grandTotal = subtotal + deliveryFee;
    const rawPay = document.getElementById('riderSelfPay')?.value || riderSelfPayVal || 'cod';
    const payMethod = rawPay === 'rider_credit' ? 'rider_credit' : 'cod';
    const isRiderCredit = payMethod === 'rider_credit';
    const orderCode = await kpGenerateOrderCode();
    const custName = document.getElementById('riderSelfName').value.trim();
    const custPhone = normalizeNepalPhoneClient(document.getElementById('riderSelfPhone').value.trim()) || document.getElementById('riderSelfPhone').value.trim() || riderProfile.phone;
    const kitchenNoteVal = (document.getElementById('riderSelfKitchenNote')?.value || '').trim();
    const noteVal = document.getElementById('riderSelfNote').value.trim();
    const combinedLocationNote = kpComposeOrderNotes(kitchenNoteVal, noteVal);
    const dueIso = isRiderCredit ? new Date(Date.now() + riderCreditDueDays * 86400000).toISOString() : null;

    const { data: insertedOrder, error } = await sb.from('orders').insert({
      order_code: orderCode,
      user_id: currentUser.id,
      source: 'rider_self',
      placed_by_label: isRiderCredit ? `Rider Credit (${riderProfile.full_name})` : `Rider Order (${riderProfile.full_name})`,
      customer_name: custName,
      customer_phone: custPhone,
      is_guest: false,
      location_address: document.getElementById('riderSelfAddress').value.trim(),
      lat: 26.5294,
      lng: 87.2799,
      landmark: '',
      location_note: combinedLocationNote,
      payment_method: payMethod,
      payment_detail: isRiderCredit ? `Rider Credit (${riderProfile.full_name})` : paymentLabel(payMethod),
      payment_paid: false,
      payment_status: isRiderCredit ? 'credit_unpaid' : 'cod',
      credit_type: isRiderCredit ? 'rider_credit' : 'none',
      credit_status: isRiderCredit ? 'unpaid' : 'none',
      credit_party_name: isRiderCredit ? custName : null,
      credit_party_phone: isRiderCredit ? custPhone : null,
      credit_paid_amount: 0,
      credit_due_at: dueIso,
      credit_note: isRiderCredit ? noteVal : null,
      items,
      subtotal,
      delivery_fee: deliveryFee,
      delivery_ride_type: deliveryFee >= 150 ? 'long' : 'short',
      discount: 0,
      total: grandTotal,
      status: isRiderCredit ? 'delivered' : 'assigned',
      rider_id: riderProfile.id,
      eta: isRiderCredit ? 'Delivered' : '20 mins',
      is_preorder: false
    }).select('*').single();

    if (error) throw error;
    if (insertedOrder) {
      knownRiderOrderIds.add(insertedOrder.id);
      riderAlarmedOrderIds.add(insertedOrder.id);
      patchLocalRiderOrder(insertedOrder.id, insertedOrder);
    }
    riderSelfCart = {};
    riderSelfStep = 'menu';
    riderSelfDeliveryFeeVal = 0;
    riderSelfPayVal = 'cod';
    riderTab = isRiderCredit ? 'credits' : 'parcels';
    renderRiderPortal();
    const createdOrderLabel = formatOrderTitleCode(insertedOrder || { order_code: orderCode });
    showToast(
      isRiderCredit
        ? `Rider Credit ${createdOrderLabel} recorded (visible to Owner, ${riderCreditDueDays}d limit).`
        : `Order ${createdOrderLabel} placed for ${custName}!`,
      'success'
    );
  } catch (err) {
    showToast(err.message || 'Could not place order.', 'error');
    if (btn) {
      btn.disabled = false;
      refreshRiderSelfTotalUI();
    }
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  window.addEventListener('pointerdown', unlockRiderAlarmAudio, { passive: true });
  window.addEventListener('touchstart', unlockRiderAlarmAudio, { passive: true });
  window.addEventListener('keydown', unlockRiderAlarmAudio, { passive: true });

  const { data: { session } } = await sb.auth.getSession();
  await initRiderAuth(session);
  sb.auth.onAuthStateChange((ev, sess) => {
    // Ignore background token refreshes & tab-focus re-emissions for the SAME already-verified rider!
    if (ev === 'TOKEN_REFRESHED' || ev === 'INITIAL_SESSION') {
      if (sess?.user) currentUser = sess.user;
      return;
    }
    if (ev === 'SIGNED_OUT') {
      stopRiderParcelAlarm();
      initRiderAuth(null);
      return;
    }
    if (sess?.user?.id && currentUser?.id === sess.user.id && riderProfile) {
      currentUser = sess.user;
      return;
    }
    initRiderAuth(sess);
  });

  // Gently sync rider parcels when returning from GPS Maps / phone calls — zero re-auth, zero logout!
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && riderProfile) {
      refreshRiderOrdersOnly(true).then(() => renderRiderPortal()).catch(() => {});
    }
  });
});
