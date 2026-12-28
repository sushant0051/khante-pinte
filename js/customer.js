/* ==========================================================================
   KHANTE PINTE — Production Customer Storefront (index.html + Supabase)
   Real Google Auth & Email OTP, Real Leaflet/OSM GPS Maps, Rs. 150 Delivery,
   Live Supabase Order Tracking & Realtime Updates
   ========================================================================== */

const MENU_CACHE_KEY = 'kp_cached_menu_v4';
const SETTINGS_CACHE_KEY = 'kp_cached_settings_v1';
const ZONES_CACHE_KEY = 'kp_cached_zones_v1';
const ACCOUNT_SUBTAB_KEY = 'kp_account_subtab_v1';
const CUSTOMER_VIEW_KEY = 'kp_customer_view_v1';
const VALID_ACCOUNT_SUBTABS = ['profile', 'edit', 'password', 'orders', 'addresses', 'rewards'];
const ALL_MENU_CATEGORY_PRIORITY = {
  momo: 1,
  khaja: 2,
  starter: 3,
  shitan: 4,
  bhojan: 5,
  curry: 6,
  pizza: 7,
  burger: 8,
  salad: 9,
  sweets: 10,
  beverages: 11,
  liquors: 12,
  party: 13,
  cigarettes: 14
};

let menuItems = loadLocalJson(MENU_CACHE_KEY, []);
let deliveryZones = loadLocalJson(ZONES_CACHE_KEY, []);
let storeSettings = loadLocalJson(SETTINGS_CACHE_KEY, {
  hours_override: 'auto',
  customer_ui_mode: 'v1',
  christmas_theme_enabled: false,
  delivery_fee: 150,
  short_delivery_fee: 100,
  long_delivery_fee: 150,
  short_ride_km: 3,
  kitchen_lat: 26.5294,
  kitchen_lng: 87.2799
});
let lastKnownStoreOpen = null;
let v2BannerIndex = 0;
let v2BannerTimer = null;
let v2BannerTotal = 0;
let publicGateways = [];
let currentUser = null;
let currentProfile = null;
let userOrders = [];

let cart = loadLocalJson(LOCAL_KEYS.CART, []);
let recentOrderCodes = loadLocalJson(LOCAL_KEYS.RECENT_ORDERS, []);

let currentView = 'menu';
let activeCategory = 'all';
let activeDiet = 'all';
let appliedVoucher = null;
let selectedTip = 0;
let redeemPointsEnabled = false;
let accountSubTab = (() => {
  try {
    const saved = localStorage.getItem(ACCOUNT_SUBTAB_KEY);
    return VALID_ACCOUNT_SUBTABS.includes(saved) ? saved : 'profile';
  } catch { return 'profile'; }
})(); // 'profile' | 'edit' | 'password' | 'orders' | 'addresses' | 'rewards'
let selectedPayment = 'esewa';
let authFromCheckout = false;
let authTabMode = 'signin';
let pendingOtpEmail = '';

// High-accuracy Leaflet checkout map state (auto-locks to user's own GPS first — never random)
let coMap = null;
let coMarker = null;
let coKitchenMarker = null;
let coRouteLine = null;
let coAccuracyCircle = null;
let coStreetLayer = null;
let coSatLayer = null;
let coMapIsSat = false;
let coSelectedLat = null;
let coSelectedLng = null;
let coSelectedAccuracy = null;
let coGpsWatchId = null;
let coGpsTimeoutId = null;
const LAST_GPS_KEY = 'kp_last_confirmed_gps_v1';

// Real Leaflet track-order map state
let trackMap = null;
let trackMarker = null;
let trackedOrder = null;
let trackedRider = null;
let trackedOrderPhone = '';
let trackPollTimer = null;
let trackEditMap = null;
let trackEditMarker = null;
let trackEditLat = null;
let trackEditLng = null;

/* ==========================================================================
   1. INITIAL DATA LOAD & REALTIME SUBSCRIPTIONS
   ========================================================================== */
async function loadMenuAndSettings() {
  // Apply cached UI mode, winter theme, menu & hours IMMEDIATELY (<10ms) before network completes
  applyCustomerUiMode();
  applyChristmasWinterTheme(Boolean(storeSettings?.christmas_theme_enabled));
  updateClockUI();
  if (menuItems.length > 0) {
    renderV2HomeWidgets();
    renderMenu();
    updateCartBadges();
  }

  try {
    const [menuRes, cfgRes, zonesRes, gwRes] = await Promise.all([
      sb.from('menu_items').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: false }),
      sb.from('store_settings').select('*').eq('id', 1).maybeSingle(),
      sb.from('delivery_zones').select('*').eq('is_active', true).order('charge', { ascending: true }).order('name', { ascending: true }),
      callKhanteApi({ action: 'get_public_payment_methods' }).catch(() => ({ gateways: [] }))
    ]);

    if (menuRes.data) {
      menuItems = menuRes.data;
      saveLocalJson(MENU_CACHE_KEY, menuItems);
    }
    if (cfgRes.data) {
      storeSettings = cfgRes.data;
      saveLocalJson(SETTINGS_CACHE_KEY, storeSettings);
    }
    if (zonesRes.data) {
      deliveryZones = zonesRes.data;
      saveLocalJson(ZONES_CACHE_KEY, deliveryZones);
    }
    if (gwRes && Array.isArray(gwRes.gateways)) {
      publicGateways = gwRes.gateways;
    }
  } catch (err) {
    // Keep silent on background load failure if cached menu exists
  }
  applyCustomerUiMode();
  applyChristmasWinterTheme(Boolean(storeSettings?.christmas_theme_enabled));
  updateClockUI();
  renderV2HomeWidgets();
  renderMenu();
  updateCartBadges();
}

async function loadCurrentUserOrders() {
  if (!currentUser) {
    userOrders = [];
    return;
  }
  const { data } = await sb
    .from('orders')
    .select('*')
    .eq('user_id', currentUser.id)
    .order('created_at', { ascending: false })
    .limit(20);
  userOrders = data || [];
}

let lastSettingsSyncAt = 0;
function applyFreshStoreSettings(fresh) {
  if (!fresh || typeof fresh !== 'object') return;
  const prevMode = storeSettings?.customer_ui_mode || 'v1';
  const prevHours = storeSettings?.hours_override || 'auto';
  const prevWinter = Boolean(storeSettings?.christmas_theme_enabled);
  const prevUpdated = storeSettings?.updated_at || '';
  const nextMode = ['v1', 'v2', 'v3'].includes(fresh.customer_ui_mode) ? fresh.customer_ui_mode : 'v1';
  const nextHours = fresh.hours_override || 'auto';
  const nextWinter = fresh.christmas_theme_enabled !== undefined
    ? Boolean(fresh.christmas_theme_enabled)
    : prevWinter;
  const changed = prevMode !== nextMode || prevHours !== nextHours || prevWinter !== nextWinter || prevUpdated !== (fresh.updated_at || '');

  storeSettings = {
    ...storeSettings,
    ...fresh,
    customer_ui_mode: nextMode,
    hours_override: nextHours,
    christmas_theme_enabled: nextWinter
  };
  saveLocalJson(SETTINGS_CACHE_KEY, storeSettings);

  applyCustomerUiMode();
  applyChristmasWinterTheme(nextWinter);
  applyDynamicStoreContactAndHours(storeSettings);
  updateClockUI();
  updateHeaderMenuUI();
  if (changed) {
    renderV2HomeWidgets();
    renderMenu();
    updateCartBadges();
    if (document.getElementById('cartModal')?.classList.contains('open')) renderCartModal();
    if (currentView === 'account') renderAccountView();
  }
}

async function refreshStoreSettingsLive(force = false) {
  const now = Date.now();
  if (!force && now - lastSettingsSyncAt < 3000) return;
  lastSettingsSyncAt = now;
  try {
    const { data } = await sb.from('store_settings').select('*').eq('id', 1).maybeSingle();
    if (data) applyFreshStoreSettings(data);
  } catch {}
}

async function refreshCustomerProfileLive() {
  if (!currentUser) return;
  try {
    const [{ data: prof }] = await Promise.all([
      sb.from('profiles').select('*').eq('id', currentUser.id).maybeSingle(),
      loadCurrentUserOrders()
    ]);
    if (prof) {
      currentProfile = prof;
      if (typeof prof.avatar_url === 'string') {
        saveUserPrefsLocal({ avatar_url: prof.avatar_url, avatar_removed: prof.avatar_url === '' });
      }
      updateAuthUI();
      checkAndCelebrateRewardTier();
    }
    if (currentView === 'account') renderAccountView();
    if (document.getElementById('cartModal')?.classList.contains('open')) updateCartSummaryOnly();
  } catch {}
}

function setupRealtime() {
  sb.channel('kp_customer_realtime')
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'store_settings' }, (payload) => {
      if (payload.new) {
        applyFreshStoreSettings(payload.new);
      }
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_items' }, async () => {
      const { data } = await sb.from('menu_items').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: false });
      if (data) {
        menuItems = data;
        saveLocalJson(MENU_CACHE_KEY, menuItems);
        renderV2HomeWidgets();
        renderMenu();
        updateCartBadges();
      }
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_zones' }, async () => {
      const { data } = await sb.from('delivery_zones').select('*').eq('is_active', true).order('charge', { ascending: true }).order('name', { ascending: true });
      if (data) {
        deliveryZones = data;
        saveLocalJson(ZONES_CACHE_KEY, deliveryZones);
        if (document.getElementById('cartModal')?.classList.contains('open')) {
          renderCheckoutDeliveryZoneChips();
          updateCartSummaryOnly();
        }
      }
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, async () => {
      if (currentUser) {
        await refreshCustomerProfileLive();
      }
      if (currentView === 'track' && trackedOrder) {
        await fetchTrackedOrder(trackedOrder.order_code, true);
      }
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles' }, async (payload) => {
      if (currentUser && payload?.new?.id === currentUser.id) {
        currentProfile = payload.new;
        if (typeof payload.new.avatar_url === 'string') {
          saveUserPrefsLocal({ avatar_url: payload.new.avatar_url, avatar_removed: payload.new.avatar_url === '' });
        }
        updateAuthUI();
        checkAndCelebrateRewardTier();
        if (currentView === 'account') renderAccountView();
        if (document.getElementById('cartModal')?.classList.contains('open')) updateCartSummaryOnly();
      }
    })
    .subscribe();

  // Instant cross-tab sync (when Owner changes settings in another tab on the same device)
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const syncCh = new BroadcastChannel(KP_SETTINGS_CHANNEL_NAME);
      syncCh.onmessage = (ev) => {
        if (ev?.data?.type === 'store_settings_updated' && ev.data.data) {
          applyFreshStoreSettings(ev.data.data);
        }
      };
    }
  } catch {}
  window.addEventListener('storage', (ev) => {
    if (ev.key === SETTINGS_CACHE_KEY || ev.key === 'kp_settings_sync_ping') {
      const fresh = loadLocalJson(SETTINGS_CACHE_KEY, null);
      if (fresh) applyFreshStoreSettings(fresh);
      refreshStoreSettingsLive(true);
    }
  });

  // Keep View 1/View 2, Force Open/Closed/Auto & Reward Points synced across all devices & mobile tab sleep
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      refreshStoreSettingsLive(true);
      if (currentUser) refreshCustomerProfileLive();
    }
  });
  window.addEventListener('focus', () => refreshStoreSettingsLive(true));
  window.addEventListener('online', () => refreshStoreSettingsLive(true));
  setInterval(() => {
    if (!document.hidden) refreshStoreSettingsLive(false);
  }, 8000);
}

function applyDynamicStoreContactAndHours(cfg = storeSettings) {
  const sched = getStoreScheduleLabels(cfg);
  const contact = getStoreContactConfig(cfg);

  document.querySelectorAll('[data-kp-hours-full]').forEach(el => { el.textContent = sched.rangeFull; });
  document.querySelectorAll('[data-kp-hours-notz]').forEach(el => { el.textContent = sched.rangeNoTz; });
  document.querySelectorAll('[data-kp-hours-short]').forEach(el => { el.textContent = sched.rangeShort; });
  document.querySelectorAll('[data-kp-brand-sub]').forEach(el => { el.textContent = `Biratnagar • ${sched.rangeFull}`; });
  document.querySelectorAll('[data-kp-cart-closed-hours]').forEach(el => { el.textContent = `Open ${sched.rangeFull}.`; });
  document.querySelectorAll('[data-kp-biz-addr]').forEach(el => { el.textContent = contact.address; });

  const supSub = document.getElementById('kpSupportHoursSub');
  if (supSub) {
    supSub.textContent = sched.is24h
      ? 'Need help with an order, payment, or delivery in Biratnagar? Reach our team anytime — we are open 24 hours.'
      : `Need help with an order, payment, or delivery in Biratnagar? Reach our team directly between ${sched.openLabel} and ${sched.closeLabel} Nepal Time.`;
  }

  document.querySelectorAll('[data-kp-wa-link]').forEach(el => { el.setAttribute('href', contact.whatsappHref); });
  document.querySelectorAll('[data-kp-wa-text]').forEach(el => { el.textContent = contact.whatsappNumber; });

  document.querySelectorAll('[data-kp-phone-primary-link]').forEach(el => { el.setAttribute('href', `tel:${contact.primaryPhone}`); });
  document.querySelectorAll('[data-kp-phone-primary-text]').forEach(el => { el.textContent = contact.primaryPhone; });
  document.querySelectorAll('[data-kp-phone-primary-label]').forEach(el => { el.textContent = contact.primaryLabel; });

  document.querySelectorAll('[data-kp-phone-secondary-link]').forEach(el => {
    if (contact.secondaryPhone) {
      el.classList.remove('hidden');
      el.setAttribute('href', `tel:${contact.secondaryPhone}`);
    } else {
      el.classList.add('hidden');
    }
  });
  document.querySelectorAll('[data-kp-phone-secondary-text]').forEach(el => { el.textContent = contact.secondaryPhone; });
  document.querySelectorAll('[data-kp-phone-secondary-label]').forEach(el => { el.textContent = contact.secondaryLabel; });
}

function isStoreCurrentlyOpen() {
  return getNepalTimeParts(storeSettings.hours_override || 'auto', storeSettings).effectiveOpen;
}

function updateClockUI() {
  const modeOverride = storeSettings.hours_override || 'auto';
  const npt = getNepalTimeParts(modeOverride, storeSettings);
  applyDynamicStoreContactAndHours(storeSettings);
  const badge = document.getElementById('heroStatusBadge');
  const dot = document.getElementById('heroStatusDot');
  const text = document.getElementById('heroStatusText');
  const countdown = document.getElementById('heroCountdown');
  const closedNotice = document.getElementById('cartClosedNotice');
  const menuClosedBanner = document.getElementById('menuClosedBanner');
  const menuClosedBannerSub = document.getElementById('menuClosedBannerSub');
  const v2ClosedBanner = document.getElementById('v2ClosedBanner');
  const v2ClosedBannerTitle = document.getElementById('v2ClosedBannerTitle');
  const v2ClosedBannerSub = document.getElementById('v2ClosedBannerSub');
  const coSubmitBtn = document.getElementById('coSubmitBtn');
  const heroDeliveryRate = document.getElementById('heroDeliveryRateText');
  const v2Dot = document.getElementById('v2StatusDot');
  const v2StatusLbl = document.getElementById('v2StatusLabel');
  const v2StatusChip = document.getElementById('v2StatusChip');
  const hmPill = document.getElementById('hmStoreStatusPill');
  const hmRates = document.getElementById('hmDeliveryRates');

  const sFee = Number(storeSettings.short_delivery_fee ?? 100);
  const lFee = Number(storeSettings.long_delivery_fee ?? storeSettings.delivery_fee ?? 150);
  if (heroDeliveryRate) {
    heroDeliveryRate.textContent = sFee === lFee
      ? `Delivery Rs. ${sFee}`
      : `Delivery Rs. ${Math.min(sFee, lFee)} – Rs. ${Math.max(sFee, lFee)}`;
  }
  if (hmRates) {
    hmRates.textContent = sFee === lFee
      ? `Flat Rs. ${sFee}`
      : `Short Rs. ${sFee} • Long Rs. ${lFee}`;
  }

  if (npt.effectiveOpen) {
    const v3Pill = document.getElementById('v3StatusDotPill');
    const v3Dot = document.getElementById('v3StatusDot');
    const v3Txt = document.getElementById('v3StatusText');
    const v3Closed = document.getElementById('v3ClosedBanner');
    if (v3Pill) { v3Pill.classList.add('is-open'); v3Pill.classList.remove('is-closed'); }
    if (v3Dot) v3Dot.className = 'status-dot open';
    if (v3Txt) v3Txt.textContent = modeOverride === 'open' && !npt.isScheduleOpen ? 'Open' : 'Open';
    if (v3Closed) v3Closed.classList.add('hidden');
    if (badge) badge.classList.add('is-open');
    if (dot) dot.className = 'status-dot open';
    if (v2Dot) v2Dot.className = 'status-dot open';
    if (v2StatusChip) v2StatusChip.classList.add('is-open');
    if (v2StatusLbl) v2StatusLbl.textContent = modeOverride === 'open' && !npt.isScheduleOpen ? 'Open Now' : 'Open';
    if (hmPill) {
      hmPill.className = 'hm-about-pill is-open';
      hmPill.textContent = modeOverride === 'open' && !npt.isScheduleOpen ? 'Open Now (Extended)' : 'Open Now';
    }
    if (text) text.textContent = npt.is24h
      ? `OPEN NOW${npt.overrideNote} • 24 Hours NPT`
      : `OPEN NOW${npt.overrideNote} • Until ${npt.closeLabel} NPT`;
    if (countdown) countdown.textContent = npt.isScheduleOpen
      ? (npt.is24h ? 'Open 24 Hours' : `Closes in ${npt.countdownStr}`)
      : 'Open by store override';
    if (closedNotice) closedNotice.classList.add('hidden');
    if (menuClosedBanner) menuClosedBanner.classList.add('hidden');
    if (v2ClosedBanner) v2ClosedBanner.classList.add('hidden');
    if (coSubmitBtn && !coSubmitBtn.dataset.submitting) {
      coSubmitBtn.disabled = false;
      const liveCart = typeof getCartTotals === 'function' ? getCartTotals() : null;
      coSubmitBtn.textContent = liveCart && liveCart.subtotal > 0
        ? `Place Order · ${formatRs(liveCart.total)}`
        : 'Place Order';
    }
  } else {
    if (badge) badge.classList.remove('is-open');
    if (dot) dot.className = 'status-dot';
    if (v2Dot) v2Dot.className = 'status-dot';
    if (v2StatusChip) v2StatusChip.classList.remove('is-open');
    if (v2StatusLbl) v2StatusLbl.textContent = modeOverride === 'closed' ? 'Closed' : `Closed · ${npt.openShort}`;
    if (hmPill) {
      hmPill.className = 'hm-about-pill is-closed';
      hmPill.textContent = modeOverride === 'closed' ? 'Temporarily Closed' : `Closed • Opens ${npt.openShort}`;
    }
    if (text) text.textContent = modeOverride === 'closed' ? 'CLOSED (Paused) • Ordering Disabled' : `CLOSED • Opens ${npt.openLabel} NPT`;
    if (countdown) countdown.textContent = modeOverride === 'closed' ? 'Temporarily paused by store' : `Opens in ${npt.countdownStr}`;
    if (closedNotice) closedNotice.classList.remove('hidden');
    if (menuClosedBanner) menuClosedBanner.classList.remove('hidden');
    if (v2ClosedBanner) v2ClosedBanner.classList.remove('hidden');
    const closedSubText = modeOverride === 'closed'
      ? 'Ordering is temporarily paused by management. Please check back shortly.'
      : `Ordering is disabled while closed. Opens in ${npt.countdownStr} (${npt.rangeFull}).`;
    if (menuClosedBannerSub) menuClosedBannerSub.textContent = closedSubText;
    if (v2ClosedBannerTitle) {
      v2ClosedBannerTitle.textContent = modeOverride === 'closed' ? 'Store Temporarily Closed' : 'Store is Currently Closed';
    }
    if (v2ClosedBannerSub) v2ClosedBannerSub.textContent = closedSubText;
    const v3Pill = document.getElementById('v3StatusDotPill');
    const v3Dot = document.getElementById('v3StatusDot');
    const v3Txt = document.getElementById('v3StatusText');
    const v3Closed = document.getElementById('v3ClosedBanner');
    const v3ClosedTitle = document.getElementById('v3ClosedBannerTitle');
    const v3ClosedSub = document.getElementById('v3ClosedBannerSub');
    if (v3Pill) { v3Pill.classList.remove('is-open'); v3Pill.classList.add('is-closed'); }
    if (v3Dot) v3Dot.className = 'status-dot';
    if (v3Txt) v3Txt.textContent = modeOverride === 'closed' ? 'Closed' : `Opens ${npt.openShort}`;
    if (v3Closed) v3Closed.classList.remove('hidden');
    if (v3ClosedTitle) v3ClosedTitle.textContent = modeOverride === 'closed' ? 'Store Temporarily Closed' : 'Store is Currently Closed';
    if (v3ClosedSub) v3ClosedSub.textContent = closedSubText;
    if (coSubmitBtn && !coSubmitBtn.dataset.submitting) {
      coSubmitBtn.disabled = true;
      coSubmitBtn.innerHTML = modeOverride === 'closed'
        ? '<i class="fa-solid fa-lock"></i> Store Temporarily Closed'
        : `<i class="fa-solid fa-lock"></i> Store Closed — Opens ${npt.openLabel} NPT`;
    }
  }

  if (lastKnownStoreOpen !== null && lastKnownStoreOpen !== npt.effectiveOpen) {
    renderMenu();
    renderV2OffersShowcase();
    if (document.getElementById('cartModal')?.classList.contains('open')) renderCartModal();
  }
  lastKnownStoreOpen = npt.effectiveOpen;
}

/* ==========================================================================
   2. REAL SUPABASE AUTH (Google OAuth + Real Email OTP, Zero Fake Accounts)
   ========================================================================== */
async function handleAuthSessionChange(session) {
  currentUser = session?.user || null;
  if (currentUser) {
    const { data } = await sb.from('profiles').select('*').eq('id', currentUser.id).maybeSingle();
    currentProfile = data || null;
    if (data && typeof data.avatar_url === 'string') {
      saveUserPrefsLocal({ avatar_url: data.avatar_url, avatar_removed: data.avatar_url === '' });
    }
    await loadCurrentUserOrders();
    checkAndCelebrateRewardTier();
  } else {
    currentProfile = null;
    userOrders = [];
  }

  updateAuthUI();
  updateTrackSecurityUI();
  if (currentView === 'account') renderAccountView();
  if (currentView === 'track') renderRecentTrackChips();
  if (document.getElementById('cartModal').classList.contains('open')) renderCartModal();
}

function updateAuthUI() {
  const heroAuthBtn = document.getElementById('heroAuthBtn');
  const dIcon = document.getElementById('desktopAuthIcon');
  const dText = document.getElementById('desktopAuthText');
  const hIcon = document.getElementById('headerUserIcon');
  const hLabel = document.getElementById('headerUserLabel');
  const mIcon = document.getElementById('mobileAuthIcon');
  const mLabel = document.getElementById('mobileAuthLabel');
  const fIcon = document.getElementById('footerAuthIcon');
  const fText = document.getElementById('footerAuthText');

  const hImg = document.getElementById('headerUserAvatar');
  const hBtn = document.getElementById('headerProfileBtn');
  const hTick = document.getElementById('headerVerifiedTick');
  const v2Hello = document.getElementById('v2HelloName');
  if (currentUser) {
    const displayName =
      currentProfile?.full_name ||
      currentUser.user_metadata?.full_name ||
      currentUser.user_metadata?.name ||
      (currentUser.email ? currentUser.email.split('@')[0] : 'Account');
    const first = displayName.split(' ')[0];
    const avatarUrl = getCustomerAvatarUrl();
    if (v2Hello) v2Hello.textContent = `Hello, ${first}!`;
    if (hBtn) {
      hBtn.classList.add('is-logged-in');
      hBtn.title = `${displayName} (Signed In)`;
    }
    if (hTick) hTick.classList.remove('hidden');

    // Hide Login/Sign Up button in middle hero card near Track Order once logged in!
    if (heroAuthBtn) heroAuthBtn.classList.add('hidden');

    if (dIcon) dIcon.className = 'fa-solid fa-circle-user';
    if (dText) dText.textContent = first;
    if (hIcon) hIcon.className = 'fa-solid fa-user';
    if (hLabel) hLabel.textContent = first;
    if (mIcon) mIcon.className = 'fa-solid fa-circle-user';
    if (mLabel) mLabel.textContent = 'Account';
    if (fIcon) fIcon.className = 'fa-solid fa-circle-user';
    if (fText) fText.textContent = 'My Account';

    if (hImg) {
      if (avatarUrl) {
        hImg.src = avatarUrl;
        hImg.classList.remove('hidden');
        if (hIcon) hIcon.classList.add('hidden');
        if (hBtn) hBtn.classList.add('has-avatar');
      } else {
        hImg.removeAttribute('src');
        hImg.classList.add('hidden');
        if (hIcon) hIcon.classList.remove('hidden');
        if (hBtn) hBtn.classList.remove('has-avatar');
      }
    }
    const v3Img = document.getElementById('v3UserAvatar');
    const v3Ic = document.getElementById('v3UserIcon');
    const v3Btn = document.getElementById('v3ProfileBtn');
    const v3Tick = document.getElementById('v3VerifiedTick');
    if (v3Btn) v3Btn.classList.add('is-logged-in');
    if (v3Tick) v3Tick.classList.remove('hidden');
    if (v3Img && v3Ic) {
      if (avatarUrl) {
        v3Img.src = avatarUrl;
        v3Img.classList.remove('hidden');
        v3Ic.classList.add('hidden');
        if (v3Btn) v3Btn.classList.add('has-avatar');
      } else {
        v3Img.classList.add('hidden');
        v3Ic.classList.remove('hidden');
        if (v3Btn) v3Btn.classList.remove('has-avatar');
      }
    }
  } else {
    const v3Img = document.getElementById('v3UserAvatar');
    const v3Ic = document.getElementById('v3UserIcon');
    const v3Btn = document.getElementById('v3ProfileBtn');
    const v3Tick = document.getElementById('v3VerifiedTick');
    if (v3Img) v3Img.classList.add('hidden');
    if (v3Ic) v3Ic.classList.remove('hidden');
    if (v3Btn) v3Btn.classList.remove('is-logged-in', 'has-avatar');
    if (v3Tick) v3Tick.classList.add('hidden');
    if (v2Hello) v2Hello.textContent = 'Hello, Guest!';
    if (hBtn) {
      hBtn.classList.remove('is-logged-in', 'has-avatar');
      hBtn.title = 'Login / Sign Up';
    }
    if (hTick) hTick.classList.add('hidden');
    if (heroAuthBtn) heroAuthBtn.classList.remove('hidden');
    if (hImg) hImg.classList.add('hidden');
    if (hIcon) hIcon.classList.remove('hidden');

    if (dIcon) dIcon.className = 'fa-solid fa-right-to-bracket';
    if (dText) dText.textContent = 'Login / Sign Up';
    if (hIcon) hIcon.className = 'fa-regular fa-circle-user';
    if (hLabel) hLabel.textContent = 'Login';
    if (mIcon) mIcon.className = 'fa-solid fa-right-to-bracket';
    if (mLabel) mLabel.textContent = 'Login';
    if (fIcon) fIcon.className = 'fa-solid fa-right-to-bracket';
    if (fText) fText.textContent = 'Login / Sign Up';
  }
  updateHeaderMenuUI();
}

/* ==========================================================================
   HEADER 3-DOT MENU (Profile / Login, Orders, Menu, Track, Address, Rewards, Offers, Support, About)
   ========================================================================== */
function updateHeaderMenuUI() {
  const nameEl = document.getElementById('hmUserName');
  const subEl = document.getElementById('hmUserSub');
  const authIcon = document.getElementById('hmAuthIcon');
  const authText = document.getElementById('hmAuthText');
  const avatarWrap = document.querySelector('#hmUserBlock .hm-user-avatar');
  const tierWrap = document.getElementById('hmUserTierWrap');
  const userArrow = document.getElementById('hmUserArrow');
  if (!nameEl || !subEl) return;

  if (currentUser) {
    const displayName =
      currentProfile?.full_name ||
      currentUser.user_metadata?.full_name ||
      currentUser.user_metadata?.name ||
      (currentUser.email ? currentUser.email.split('@')[0] : 'Member');
    const pts = Number(currentProfile?.reward_points || 0);
    const tierInfo = getCustomerRewardTier(pts, storeSettings);
    nameEl.textContent = displayName;
    subEl.textContent = `${tierInfo.current.name} · ${formatPoints(pts)} pts`;
    if (authIcon) authIcon.className = 'fa-regular fa-user';
    if (authText) authText.textContent = 'Account';
    const avatarUrl = getCustomerAvatarUrl();
    if (avatarWrap) {
      avatarWrap.innerHTML = avatarUrl
        ? `<img src="${escapeHtml(avatarUrl)}" alt="" />`
        : `<span>${escapeHtml(getInitials(displayName))}</span>`;
    }
    if (tierWrap) {
      tierWrap.innerHTML = renderRewardTierBadge(tierInfo.current, 'md');
      tierWrap.title = `${tierInfo.current.name} Tier`;
      tierWrap.classList.remove('hidden');
    }
    if (userArrow) userArrow.classList.add('hidden');
  } else {
    nameEl.textContent = 'Guest';
    subEl.textContent = 'Sign in to earn rewards';
    if (authIcon) authIcon.className = 'fa-regular fa-user';
    if (authText) authText.textContent = 'Sign In';
    if (avatarWrap) avatarWrap.innerHTML = '<i class="fa-regular fa-user"></i>';
    if (tierWrap) {
      tierWrap.innerHTML = '';
      tierWrap.classList.add('hidden');
    }
    if (userArrow) userArrow.classList.remove('hidden');
  }
}

function toggleHeaderMenu(e) {
  if (e) e.stopPropagation();
  const panel = document.getElementById('headerMenuPanel');
  const btn = document.getElementById('headerMenuBtn');
  if (!panel) return;
  const open = !panel.classList.contains('open');
  panel.classList.toggle('open', open);
  panel.setAttribute('aria-hidden', open ? 'false' : 'true');
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) {
    updateHeaderMenuUI();
    updateClockUI();
    document.body.style.overflow = 'hidden';
  } else if (!document.querySelector('.modal-backdrop.open')) {
    document.body.style.overflow = '';
  }
}

function closeHeaderMenu() {
  const panel = document.getElementById('headerMenuPanel');
  const btn = document.getElementById('headerMenuBtn');
  if (panel) { panel.classList.remove('open'); panel.setAttribute('aria-hidden', 'true'); }
  if (btn) btn.setAttribute('aria-expanded', 'false');
  if (!document.querySelector('.modal-backdrop.open')) {
    document.body.style.overflow = '';
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeHeaderMenu();
});

function openAccountTab(tab) {
  if (!currentUser) {
    openAuthModal(false);
    return;
  }
  accountSubTab = tab;
  try { localStorage.setItem(ACCOUNT_SUBTAB_KEY, tab); } catch {}
  switchCustomerView('account');
}

function hmGo(target) {
  closeHeaderMenu();
  switch (target) {
    case 'auth':
      if (currentUser) openAccountTab('profile'); else openAuthModal(false);
      break;
    case 'orders': openAccountTab('orders'); break;
    case 'addresses': openAccountTab('addresses'); break;
    case 'rewards': openAccountTab('rewards'); break;
    case 'menu':
      switchCustomerView('menu', true);
      setTimeout(() => document.getElementById('menuCatalog')?.scrollIntoView({ behavior: 'smooth' }), 60);
      break;
    case 'track': switchCustomerView('track'); break;
    case 'offers': {
      switchCustomerView('menu', true);
      setCategory('all', document.querySelector('#categoryTabs .cat-btn'));
      setTimeout(() => {
        const chip = document.getElementById('offersFilterChip');
        if (chip && !chip.classList.contains('hidden')) {
          setDietFilter('offers', chip, true);
          document.getElementById('menuCatalog')?.scrollIntoView({ behavior: 'smooth' });
        } else {
          document.getElementById('menuCatalog')?.scrollIntoView({ behavior: 'smooth' });
        }
      }, 120);
      break;
    }
    case 'support': openModal('supportModal'); break;
    case 'cart': openCartModal(); break;
  }
}

function openAuthModal(fromCheckout = false) {
  authFromCheckout = fromCheckout;
  const notice = document.getElementById('authHoldNotice');
  if (notice && !notice.classList.contains('is-locked')) {
    notice.classList.add('hidden');
    notice.innerHTML = '';
  }
  setAuthTabMode('signin');
  toggleCustomerOtpMode(false);
  openModal('authModal');
  kpRestorePortalHold(
    'customer',
    document.getElementById('authEmailInput')?.value || '',
    'authHoldNotice',
    'authPassSubmitBtn',
    'Sign In'
  );
}

function setAuthTabMode(mode) {
  authTabMode = mode;
  const isSignUp = mode === 'signup';
  document.getElementById('tabAuthSignIn')?.classList.toggle('active', !isSignUp);
  document.getElementById('tabAuthSignUp')?.classList.toggle('active', isSignUp);
  document.getElementById('authNameFieldGroup')?.classList.toggle('hidden', !isSignUp);
  document.getElementById('authPhoneFieldGroup')?.classList.toggle('hidden', !isSignUp);
  document.getElementById('authForgotRow')?.classList.toggle('hidden', isSignUp);
  document.getElementById('authOtpToggleBtn')?.classList.toggle('hidden', isSignUp);
  const titleEl = document.getElementById('authModalTitle');
  if (titleEl) {
    titleEl.textContent = isSignUp ? 'Create your account' : 'Welcome back';
  }
  const subEl = document.getElementById('authModalSub');
  if (subEl) {
    subEl.textContent = isSignUp
      ? 'Save delivery addresses and earn reward points on every order.'
      : 'Sign in to order fresh late-night food and track deliveries.';
  }
  const pwInput = document.getElementById('authPasswordInput');
  if (pwInput) {
    pwInput.setAttribute('autocomplete', isSignUp ? 'new-password' : 'current-password');
    pwInput.placeholder = isSignUp ? 'At least 6 characters' : 'Enter your password';
  }
  const gText = document.getElementById('googleAuthBtnText');
  if (gText) gText.textContent = isSignUp ? 'Sign up with Google' : 'Continue with Google';
  const btn = document.getElementById('authPassSubmitBtn');
  const notice = document.getElementById('authHoldNotice');
  if (isSignUp) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Create Account';
    }
    if (notice) notice.classList.add('hidden');
  } else {
    const activeHold = kpGetActivePortalHold('customer', document.getElementById('authEmailInput')?.value || '');
    if (activeHold > Date.now()) {
      kpStartHoldCountdown('customer', activeHold, 'authHoldNotice', 'authPassSubmitBtn', 'Sign In');
    } else if (btn) {
      btn.disabled = false;
      btn.textContent = 'Sign In';
    }
  }
}

function toggleCustomerOtpMode(useOtp) {
  pendingOtpEmail = '';
  document.getElementById('emailPasswordForm')?.classList.toggle('hidden', useOtp);
  document.getElementById('emailOtpRequestForm')?.classList.toggle('hidden', !useOtp);
  document.getElementById('emailOtpVerifyForm')?.classList.add('hidden');
  document.getElementById('authOtpToggleBtn')?.classList.toggle('hidden', useOtp || authTabMode === 'signup');
}

function resetOtpForm() {
  pendingOtpEmail = '';
  document.getElementById('emailOtpRequestForm')?.classList.remove('hidden');
  document.getElementById('emailOtpVerifyForm')?.classList.add('hidden');
}

async function signInWithRealGoogle() {
  await startGoogleOAuth('authEmailInput');
}

async function submitEmailPasswordAuth(e) {
  e.preventDefault();
  const fullName = (document.getElementById('authFullName')?.value || '').trim();
  const phone = (document.getElementById('authPhoneSignup')?.value || '').trim();
  const email = document.getElementById('authEmailInput').value.trim().toLowerCase();
  const password = document.getElementById('authPasswordInput').value;

  if (!isValidRealEmail(email)) return showToast('Please enter a valid email address.', 'error');
  if (password.length < 6) return showToast('Password must be at least 6 characters.', 'error');
  if (authTabMode === 'signup' && !fullName) return showToast('Please enter your full name.', 'error');

  const btn = document.getElementById('authPassSubmitBtn');
  btn.disabled = true;
  btn.innerHTML = authTabMode === 'signup'
    ? '<span class="spinner-inline"></span> Creating Account...'
    : '<span class="spinner-inline"></span> Signing In...';

  const idleBtnHtml = authTabMode === 'signup'
    ? 'Create Account'
    : 'Sign In';

  let isLockedHold = false;
  try {
    if (authTabMode === 'signup') {
      await callKhanteApi({
        action: 'register_customer',
        full_name: fullName,
        email,
        phone,
        password
      });
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      kpClearPortalHold('customer', 'authHoldNotice', 'authPassSubmitBtn', idleBtnHtml);
    } else {
      await kpSecurePasswordLogin('customer', email, password, 'authHoldNotice', 'authPassSubmitBtn', idleBtnHtml);
    }

    closeModal('authModal');
    showToast(
      authTabMode === 'signup' ? 'Welcome to Khante Pinte! Your account is ready.' : 'Welcome back! You are signed in.',
      'success',
      authTabMode === 'signup' ? 'Account Created' : 'Signed In'
    );
    if (authFromCheckout && cart.length > 0) openCartModal(true);
  } catch (err) {
    isLockedHold = Boolean(err?.locked);
    showToast(err.message || 'Incorrect email or password.', 'error', isLockedHold ? 'Login Temporarily Paused' : 'Incorrect Password');
  } finally {
    if (!isLockedHold) {
      btn.disabled = false;
      setAuthTabMode(authTabMode);
    }
  }
}

async function sendRealEmailOtp(e) {
  e.preventDefault();
  const email = document.getElementById('authOtpEmailInput').value.trim().toLowerCase();
  if (!isValidRealEmail(email)) return showToast('Please enter a valid email address.', 'error');

  const btn = document.getElementById('sendOtpBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-inline"></span> Sending OTP...';

  try {
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    if (error) throw error;

    pendingOtpEmail = email;
    document.getElementById('otpTargetEmail').textContent = email;
    document.getElementById('emailOtpRequestForm').classList.add('hidden');
    document.getElementById('emailOtpVerifyForm').classList.remove('hidden');
    showToast(`OTP sent to ${email}. Check your inbox.`, 'success');
  } catch (err) {
    const msg = String(err.message || '');
    if (msg.toLowerCase().includes('rate limit')) {
      showToast('Email OTP limit reached for this hour. Use Email & Password to Sign In or Sign Up instantly.', 'info');
      toggleCustomerOtpMode(false);
    } else {
      showToast(msg || 'Could not send OTP.', 'error');
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Send OTP';
  }
}

async function verifyRealEmailOtp(e) {
  e.preventDefault();
  const token = document.getElementById('authOtpToken').value.trim();
  if (!pendingOtpEmail || token.length < 6) {
    return showToast('Enter the 6-digit OTP code from your email.', 'error');
  }

  const btn = document.getElementById('verifyOtpBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-inline"></span> Verifying...';

  try {
    let { data, error } = await sb.auth.verifyOtp({ email: pendingOtpEmail, token, type: 'email' });
    if (error) {
      const retry = await sb.auth.verifyOtp({ email: pendingOtpEmail, token, type: 'signup' });
      data = retry.data;
      error = retry.error;
    }
    if (error || !data?.user) throw error || new Error('Invalid or expired OTP.');

    closeModal('authModal');
    showToast('Welcome back! You are signed in.', 'success', 'Signed In');
    if (authFromCheckout && cart.length > 0) openCartModal(true);
  } catch (err) {
    showToast(err.message || 'Invalid or expired OTP.', 'error', 'Verification Failed');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-check"></i> Verify &amp; Continue';
  }
}

function continueAsGuest() {
  closeModal('authModal');
  if (cart.length > 0 && !document.getElementById('cartModal').classList.contains('open')) {
    openCartModal();
  }
}

async function logoutCustomer() {
  try {
    localStorage.removeItem(ACCOUNT_SUBTAB_KEY);
    localStorage.setItem(CUSTOMER_VIEW_KEY, 'menu');
  } catch {}
  accountSubTab = 'profile';
  await sb.auth.signOut();
  switchCustomerView('menu');
}

/* ==========================================================================
   3. NAVIGATION
   ========================================================================== */
function switchCustomerView(view, skipScroll = false) {
  const wasMenu = currentView === 'menu';
  currentView = view;
  try { localStorage.setItem(CUSTOMER_VIEW_KEY, view); } catch {}
  document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
  const el = document.getElementById(`view-${view}`);
  if (el) el.classList.add('active');

  if (view === 'menu' && wasMenu && !skipScroll) {
    const hasSearch = Boolean((document.getElementById('menuSearchInput')?.value || '').trim());
    if (hasSearch || activeCategory !== 'all' || activeDiet !== 'all') {
      resetV2Filters();
    }
  }

  document.querySelectorAll('.nav-link, .bnav-btn').forEach(btn => {
    if (btn.dataset.view) btn.classList.toggle('active', btn.dataset.view === view);
  });

  if (trackPollTimer) {
    clearInterval(trackPollTimer);
    trackPollTimer = null;
  }

  if (view === 'track') {
    renderTrackView();
    trackPollTimer = setInterval(() => {
      if (trackedOrder && !['delivered', 'cancelled'].includes(trackedOrder.status)) {
        fetchTrackedOrder(trackedOrder.order_code, true);
      }
    }, 8000);
  }
  if (view === 'account') {
    renderAccountView();
    if (currentUser) refreshCustomerProfileLive();
  }
  if (!skipScroll) window.scrollTo({ top: 0, behavior: 'smooth' });
}

function handleAccountNav() {
  if (currentUser) switchCustomerView('account');
  else openAuthModal(false);
}

/* ==========================================================================
   4. MENU & CART (Flat Rs. 150 Delivery Fee)
   ========================================================================== */
function setCategory(cat, btn) {
  clearSearchInputsOnly();
  activeCategory = cat;
  document.querySelectorAll('.cat-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderMenu();
}

function setDietFilter(diet, btn, showOfferPopup = true) {
  clearSearchInputsOnly();
  const prevDiet = activeDiet;
  activeDiet = diet;
  document.querySelectorAll('#dietFilterTabs .chip').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderMenu();
  if (diet === 'offers' && showOfferPopup && prevDiet !== 'offers') {
    showOffersCelebrationModal();
  }
}

function renderMenu() {
  const grid = document.getElementById('menuGrid');
  if (!grid) return;
  const q = (document.getElementById('menuSearchInput')?.value || '').trim().toLowerCase();
  const storeOpen = isStoreCurrentlyOpen();

  const totalOffers = menuItems.filter(m => getOfferPercent(m) > 0 && m.available).length;
  const offersChip = document.getElementById('offersFilterChip');
  const offersCountBadge = document.getElementById('offersCountBadge');
  if (offersChip && offersCountBadge) {
    offersCountBadge.textContent = totalOffers;
    offersChip.classList.toggle('hidden', totalOffers === 0 && activeDiet !== 'offers');
  }
  const v2TabOff = document.getElementById('v2TabOffersCount');
  if (v2TabOff) {
    v2TabOff.textContent = totalOffers;
    v2TabOff.classList.toggle('hidden', totalOffers === 0);
  }
  updateV2SectionHeading();

  let items = menuItems.filter(m => {
    const okCat = activeCategory === 'all' || m.category === activeCategory;
    const okDiet = activeDiet === 'all'
      ? true
      : activeDiet === 'offers'
        ? getOfferPercent(m) > 0
        : (activeDiet === 'veg' ? !!m.is_veg : !m.is_veg);
    const desc = m.description || '';
    const okQ = !q || m.name.toLowerCase().includes(q) || desc.toLowerCase().includes(q) || (m.category || '').toLowerCase().includes(q);
    return okCat && okDiet && okQ;
  });

  // In "All" menu view, always show Momo & food items at the top (never Liquors at top)
  if (activeCategory === 'all') {
    items = [...items].sort((a, b) => {
      const pa = ALL_MENU_CATEGORY_PRIORITY[a.category] || 99;
      const pb = ALL_MENU_CATEGORY_PRIORITY[b.category] || 99;
      if (pa !== pb) return pa - pb;
      return Number(a.sort_order ?? 100) - Number(b.sort_order ?? 100);
    });
  }

  if (items.length === 0) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><i class="fa-solid fa-utensils"></i>${activeDiet === 'offers' ? 'No discounted offer items in this category right now.' : 'No menu items found.'}</div>`;
    renderV3Home();
    return;
  }

  grid.innerHTML = items.map(item => {
    const inCart = cart.find(c => c.id === item.id);
    const qty = inCart ? inCart.qty : 0;
    const imgUrl = resolveMenuImage(item);
    const effPrice = getEffectivePrice(item);
    const offPct = getOfferPercent(item);
    const savedRs = offPct > 0 ? Math.max(0, Number(item.price) - effPrice) : 0;
    return `
      <article class="menu-card ${item.available ? '' : 'sold-out'} ${offPct > 0 ? 'has-offer' : ''} ${qty > 0 ? 'in-cart' : ''}">
        <div class="menu-thumb">
          <img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(item.name)}" width="94" height="94" loading="lazy" decoding="async" onerror="this.style.display='none'; this.parentElement.innerHTML='<i class=\\'fa-solid ${CATEGORY_ICONS[item.category] || 'fa-utensils'}\\'></i>';" />
          ${offPct > 0 ? `<span class="menu-thumb-offer">-${offPct}%</span>` : ''}
        </div>
        <div class="menu-info">
          <div class="menu-top-line">
            <span class="veg-dot ${item.is_veg ? '' : 'nonveg'}" title="${item.is_veg ? 'Veg' : 'Non-Veg'}"></span>
            <span class="menu-tag">${escapeHtml(item.badge || item.category)}</span>
            ${offPct > 0 ? `<span class="offer-pill">-${offPct}% OFF</span>` : ''}
          </div>
          <h3 class="menu-name">${escapeHtml(item.name)}</h3>
          <p class="menu-desc">${escapeHtml(item.description || '')}</p>
          <div class="menu-bottom-line">
            <div class="menu-price-wrap">
              <span class="menu-price">${formatRs(effPrice)}</span>
              ${offPct > 0 ? `<span class="price-old">${formatRs(item.price)}</span><span class="menu-save-tag">Save ${formatRs(savedRs)}</span>` : ''}
            </div>
            ${!item.available
              ? `<span class="status-pill status-cancelled">Sold Out</span>`
              : !storeOpen
                ? `<span class="closed-item-pill" title="Store is currently closed (Open ${escapeHtml(getStoreScheduleLabels(storeSettings).rangeFull)})"><i class="fa-solid fa-lock"></i> Closed</span>`
                : qty > 0
                  ? `<div class="qty-control">
                       <button class="qty-btn" onclick="updateCartQty('${item.id}', -1)" aria-label="${qty === 1 ? 'Remove' : 'Decrease'}">${qty === 1
                         ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>'
                         : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"/></svg>'}</button>
                       <span class="qty-val">${qty}</span>
                       <button class="qty-btn" onclick="updateCartQty('${item.id}', 1)" aria-label="Increase"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
                     </div>`
                  : `<button class="btn btn-primary btn-sm menu-add-btn" onclick="updateCartQty('${item.id}', 1)"><i class="fa-solid fa-plus"></i> Add</button>`
            }
          </div>
        </div>
      </article>
    `;
  }).join('');
  renderV3Home();
}

let lastTouchedCartItemId = null;

function adjustFloatingCartQty(delta) {
  if (!cart.length) return;
  const target = cart.find(c => c.id === lastTouchedCartItemId) || cart[cart.length - 1];
  if (!target) return;
  updateCartQty(target.id, delta);
}

function updateCartQty(itemId, delta) {
  if (delta > 0 && !isStoreCurrentlyOpen()) return;
  const item = menuItems.find(m => m.id === itemId);
  if (!item || !item.available) return;
  const effPrice = getEffectivePrice(item);
  lastTouchedCartItemId = itemId;

  const existing = cart.find(c => c.id === itemId);
  if (existing) {
    existing.qty += delta;
    existing.price = effPrice;
    if (existing.qty <= 0) cart = cart.filter(c => c.id !== itemId);
  } else if (delta > 0) {
    cart.push({ id: item.id, name: item.name, price: effPrice, qty: 1 });
  }

  saveLocalJson(LOCAL_KEYS.CART, cart);
  renderMenu();
  renderV2OffersShowcase();
  updateCartBadges();
  if (document.getElementById('cartModal').classList.contains('open')) renderCartModal();
}

function getCartTotals() {
  // Keep cart prices synced with live menu offer prices
  let subtotal = 0;
  let count = 0;
  cart.forEach(c => {
    const live = menuItems.find(m => m.id === c.id);
    const unitPrice = live ? getEffectivePrice(live) : c.price;
    c.price = unitPrice;
    subtotal += unitPrice * c.qty;
    count += c.qty;
  });

  const shortKm = Number(storeSettings.short_ride_km ?? 3);
  const shortFee = Number(storeSettings.short_delivery_fee ?? 100);
  const longFee = Number(storeSettings.long_delivery_fee ?? storeSettings.delivery_fee ?? 150);
  const kLat = Number(storeSettings.kitchen_lat ?? 26.5294);
  const kLng = Number(storeSettings.kitchen_lng ?? 87.2799);

  const addrText = (document.getElementById('coAddress')?.value || '').trim();
  const landmarkText = (document.getElementById('coLandmark')?.value || '').trim();
  const matchedZone = matchDeliveryZoneClient(deliveryZones, addrText, landmarkText, coSelectedLat, coSelectedLng);

  let distKm = null;
  let rideType = 'long';
  let deliveryFee = 0;

  if (subtotal > 0) {
    if (coSelectedLat !== null && coSelectedLng !== null) {
      distKm = haversineKmClient(kLat, kLng, coSelectedLat, coSelectedLng);
    }
    const hasConfiguredZones = (deliveryZones || []).some(z => z && z.is_active !== false);
    if (matchedZone) {
      deliveryFee = Math.max(0, Math.round(Number(matchedZone.charge)));
      rideType = deliveryFee <= shortFee ? 'short' : 'long';
    } else if (!hasConfiguredZones && distKm !== null) {
      rideType = distKm <= shortKm ? 'short' : 'long';
      deliveryFee = rideType === 'short' ? shortFee : longFee;
    } else {
      // Not near any Rs. 100 delivery area -> default always Rs. 150
      rideType = 'long';
      deliveryFee = longFee;
    }
  }

  let discount = 0;
  let voucherValid = false;
  if (appliedVoucher && subtotal > 0) {
    const minOrd = Number(appliedVoucher.min_order || 0);
    if (subtotal >= minOrd) {
      voucherValid = true;
      if (appliedVoucher.discount_type === 'percent') {
        discount = Math.round(subtotal * (Number(appliedVoucher.discount_value) / 100));
        if (appliedVoucher.max_discount && Number(appliedVoucher.max_discount) > 0) {
          discount = Math.min(discount, Number(appliedVoucher.max_discount));
        }
      } else {
        discount = Math.min(subtotal, Math.round(Number(appliedVoucher.discount_value) || 0));
      }
    }
  }

  const afterVoucher = Math.max(0, subtotal - discount);
  const rewardCfg = getRewardConfig(storeSettings);
  const tierInfo = currentUser ? getCustomerRewardTier(currentProfile?.reward_points || 0, storeSettings) : null;
  let tierDiscount = 0;
  let tierName = '';
  if (currentUser && rewardCfg.enabled && tierInfo?.current) {
    tierName = tierInfo.current.name;
    if (tierInfo.current.discount_pct > 0 && afterVoucher > 0) {
      tierDiscount = Math.round((afterVoucher * tierInfo.current.discount_pct) / 100);
    }
    if (tierInfo.current.free_delivery && subtotal > 0) {
      deliveryFee = 0;
    }
  }

  const afterTier = Math.max(0, afterVoucher - tierDiscount);
  let pointsRedeemed = 0;
  let pointsDiscount = 0;
  const availablePts = Number(currentProfile?.reward_points || 0);
  if (currentUser && rewardCfg.enabled && redeemPointsEnabled && availablePts >= 1 && rewardCfg.pointValue > 0 && afterTier > 0) {
    const usableWholePts = Math.floor(Math.min(availablePts, Math.floor(afterTier / rewardCfg.pointValue)));
    if (usableWholePts >= 1) {
      pointsRedeemed = usableWholePts;
      pointsDiscount = Math.min(afterTier, usableWholePts * rewardCfg.pointValue);
    }
  }

  const eligibleAmount = Math.max(0, afterTier - pointsDiscount);
  const earnedPoints = calculateRewardPoints(eligibleAmount, storeSettings);
  const riderTip = subtotal === 0 ? 0 : Math.max(0, Math.round(Number(selectedTip) || 0));
  const total = Math.max(0, eligibleAmount + deliveryFee + riderTip);
  return {
    subtotal, count, deliveryFee, rideType, distKm, shortKm, matchedZone,
    discount, tierDiscount, tierName, tierPct: tierInfo?.current?.discount_pct || 0,
    tierFreeDelivery: Boolean(tierInfo?.current?.free_delivery),
    pointsRedeemed, pointsDiscount, earnedPoints, rewardCfg,
    voucherValid, riderTip, total
  };
}

function updateCartBadges() {
  const { count, subtotal } = getCartTotals();
  const hBadge = document.getElementById('headerCartBadge');
  const v2Badge = document.getElementById('v2HeaderCartBadge');
  const v3Badge = document.getElementById('v3TopCartBadge');
  const mBadge = document.getElementById('mobileCartBadge');
  const floatBar = document.getElementById('floatingCartBar');

  if (count > 0) {
    document.body.classList.add('has-floating-cart');
    if (hBadge) { hBadge.textContent = count; hBadge.classList.remove('hidden'); }
    if (v2Badge) { v2Badge.textContent = count; v2Badge.classList.remove('hidden'); }
    if (v3Badge) { v3Badge.textContent = count; v3Badge.classList.remove('hidden'); }
    if (mBadge) { mBadge.textContent = count; mBadge.classList.remove('hidden'); }
    if (floatBar) {
      floatBar.classList.remove('hidden');
      const countEl = document.getElementById('floatCartCount');
      const totalEl = document.getElementById('floatCartTotal');
      if (countEl) countEl.textContent = count;
      if (totalEl) totalEl.textContent = `NRS. ${Math.round(subtotal).toLocaleString('en-IN')}`;
      const lblEl = document.getElementById('floatCartItemLabel');
      const activeItem = cart.find(c => c.id === lastTouchedCartItemId) || cart[cart.length - 1];
      if (lblEl) {
        const extraTypes = Math.max(0, cart.length - 1);
        lblEl.textContent = activeItem
          ? `${activeItem.name}${extraTypes > 0 ? ` + ${extraTypes} more` : ''}`
          : `${count} ${count === 1 ? 'item' : 'items'}`;
      }
      const decBtn = document.getElementById('floatCartDecBtn');
      if (decBtn) {
        const isLastUnit = count <= 1 || (activeItem && activeItem.qty <= 1 && cart.length === 1);
        decBtn.innerHTML = isLastUnit
          ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>'
          : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"/></svg>';
        decBtn.setAttribute('aria-label', isLastUnit ? 'Remove item' : 'Decrease quantity');
      }
    }
    const headPill = document.getElementById('cartHeadCountPill');
    if (headPill) {
      headPill.textContent = `${count} ${count === 1 ? 'item' : 'items'}`;
      headPill.classList.remove('hidden');
    }
    const v3Bar = document.getElementById('v3StickyCartBar');
    if (v3Bar) {
      v3Bar.classList.remove('hidden');
      const v3Cnt = document.getElementById('v3StickyCartCount');
      const v3Tot = document.getElementById('v3StickyCartTotal');
      const v3Thumb = document.getElementById('v3StickyCartThumb');
      const latestItem = cart.find(c => c.id === lastTouchedCartItemId) || cart[cart.length - 1];
      if (v3Cnt) v3Cnt.textContent = `${count} ${count === 1 ? 'Item' : 'Items'} added`;
      if (v3Tot) v3Tot.textContent = formatRs(subtotal);
      if (v3Thumb && latestItem) {
        const mObj = menuItems.find(m => m.id === latestItem.id) || latestItem;
        v3Thumb.src = resolveMenuImage(mObj);
      }
    }
  } else {
    document.body.classList.remove('has-floating-cart');
    if (hBadge) hBadge.classList.add('hidden');
    if (v2Badge) v2Badge.classList.add('hidden');
    if (v3Badge) v3Badge.classList.add('hidden');
    if (mBadge) mBadge.classList.add('hidden');
    if (floatBar) floatBar.classList.add('hidden');
    const headPill = document.getElementById('cartHeadCountPill');
    if (headPill) headPill.classList.add('hidden');
    const v3Bar = document.getElementById('v3StickyCartBar');
    if (v3Bar) v3Bar.classList.add('hidden');
  }
}

let cartCheckoutExpanded = false;
let cartStoreCardCollapsed = false;
let coDeliveryDrawerOpen = false;
let coDeliveryZonesOpen = false;
let coGeoSearchTimer = null;
let coGeocodeReqId = 0;
let coGpsFallbackTimerId = null;

function toggleCartStoreCard() {
  cartStoreCardCollapsed = !cartStoreCardCollapsed;
  const list = document.getElementById('kpCartItemsInner');
  const chev = document.getElementById('kpCartStoreChev');
  if (list) list.classList.toggle('hidden', cartStoreCardCollapsed);
  if (chev) chev.classList.toggle('is-collapsed', cartStoreCardCollapsed);
}

function proceedToCartCheckout() {
  if (!cart.length) return;
  const bodyEl = document.getElementById('cartCheckoutBody');
  if (bodyEl) {
    bodyEl.classList.remove('hidden');
    bodyEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function updateDeliveryLocationSummaryUI() {
  const previewInp = document.getElementById('coLocationSearchPreview');
  const trailIcon = document.getElementById('coDeliveryLocTrailIcon');
  const feeBadge = document.getElementById('coMapFeeBadge');
  const doneBtn = document.getElementById('coMapDoneBtn');

  const addr = (document.getElementById('coAddress')?.value || '').trim();
  const landmark = (document.getElementById('coLandmark')?.value || '').trim();
  const hasPin = coSelectedLat !== null && coSelectedLng !== null;
  const hasLoc = hasPin && Boolean(addr);

  const { deliveryFee, tierFreeDelivery, matchedZone } = getCartTotals();
  const feeText = tierFreeDelivery ? 'Free delivery' : formatRs(deliveryFee);

  if (feeBadge) {
    feeBadge.textContent = matchedZone
      ? `${matchedZone.name} · ${feeText}`
      : `Delivery ${feeText}`;
  }

  if (doneBtn) {
    doneBtn.classList.toggle('is-ready', hasPin || Boolean(addr));
    doneBtn.textContent = 'Done';
  }

  if (previewInp) {
    if (hasLoc) {
      previewInp.value = landmark ? `${addr} (${landmark})` : addr;
      previewInp.classList.add('has-location');
    } else if (hasPin) {
      previewInp.value = 'Pinned on map';
      previewInp.classList.add('has-location');
    } else {
      previewInp.value = '';
      previewInp.classList.remove('has-location');
    }
  }

  if (trailIcon) {
    trailIcon.className = hasLoc
      ? 'fa-solid fa-location-dot is-set'
      : 'fa-solid fa-magnifying-glass';
  }
}

function toggleDeliveryLocationSection() {
  // Flat Delivery Location field is directly visible; tapping opens the separate map picker
  openLocationMapFromSearch();
}

function openLocationMapFromSearch(initialText = '') {
  if (document.getElementById('locationMapModal')?.classList.contains('open')) return;
  const previewInp = document.getElementById('coLocationSearchPreview');
  if (previewInp) previewInp.blur();
  const existingAddr = (document.getElementById('coAddress')?.value || '').trim();
  const seed = typeof initialText === 'string' && initialText.trim()
    ? initialText
    : existingAddr;
  openLocationMapModal({ focusSearch: !existingAddr, initialQuery: seed });
}

function openLocationMapWithGps() {
  // Open modal and start geolocation synchronously inside the tap gesture (required by iOS Safari & strict mobile browsers)
  openLocationMapModal({ autoGps: false });
  autoDetectGpsCheckout(true);
}

function openLocationMapModal({ focusSearch = false, autoGps = false, initialQuery = '' } = {}) {
  openModal('locationMapModal');

  const searchInp = document.getElementById('coGeoSearch');
  const clearBtn = document.getElementById('coGeoSearchClearBtn');
  if (searchInp && typeof initialQuery === 'string' && initialQuery.trim()) {
    searchInp.value = initialQuery;
    if (clearBtn) clearBtn.classList.remove('hidden');
  } else if (searchInp && clearBtn) {
    clearBtn.classList.toggle('hidden', !searchInp.value.trim());
  }

  const syncMapLayout = () => {
    initCheckoutLeafletMap();
    if (coMap) {
      coMap.invalidateSize(false);
      if (coSelectedLat !== null && coSelectedLng !== null) {
        coMap.setView([coSelectedLat, coSelectedLng], 17, { animate: false });
        if (!coMarker) {
          coMarker = L.marker([coSelectedLat, coSelectedLng], {
            draggable: true,
            icon: createKpPinIcon()
          }).addTo(coMap);
          coMarker.on('dragend', async () => {
            stopGpsWatch();
            const pos = coMarker.getLatLng();
            await setCheckoutPin(pos.lat, pos.lng, true, null);
          });
        } else {
          coMarker.setLatLng([coSelectedLat, coSelectedLng]);
        }
      }
    }
  };

  requestAnimationFrame(syncMapLayout);
  setTimeout(syncMapLayout, 180);
  setTimeout(() => { if (coMap) coMap.invalidateSize(false); }, 420);

  updateDeliveryLocationSummaryUI();

  if (autoGps) {
    autoDetectGpsCheckout(true);
  } else if (focusSearch && searchInp) {
    setTimeout(() => {
      searchInp.focus();
      if (initialQuery && initialQuery.trim().length >= 2) {
        searchCheckoutAddress();
      }
    }, 120);
  }
}

function closeLocationMapModal() {
  stopGpsWatch();
  if (coGeoSearchTimer) {
    clearTimeout(coGeoSearchTimer);
    coGeoSearchTimer = null;
  }
  const resultsBox = document.getElementById('coGeoResults');
  if (resultsBox) resultsBox.classList.add('hidden');
  closeModal('locationMapModal');
  updateDeliveryLocationSummaryUI();
}

function onLocationMapSearchInput(val) {
  const clearBtn = document.getElementById('coGeoSearchClearBtn');
  const trimmed = String(val || '').trim();
  if (clearBtn) clearBtn.classList.toggle('hidden', !trimmed);
  if (coGeoSearchTimer) clearTimeout(coGeoSearchTimer);
  if (!trimmed) {
    const box = document.getElementById('coGeoResults');
    if (box) box.classList.add('hidden');
    return;
  }
  if (trimmed.length >= 3) {
    coGeoSearchTimer = setTimeout(() => {
      searchCheckoutAddress();
    }, 450);
  }
}

function clearCheckoutGeoSearch() {
  const inp = document.getElementById('coGeoSearch');
  const clearBtn = document.getElementById('coGeoSearchClearBtn');
  const box = document.getElementById('coGeoResults');
  if (inp) {
    inp.value = '';
    inp.focus();
  }
  if (clearBtn) clearBtn.classList.add('hidden');
  if (box) box.classList.add('hidden');
}

async function confirmCheckoutLocationDone() {
  const addrEl = document.getElementById('coAddress');
  const searchEl = document.getElementById('coGeoSearch');
  let addr = (addrEl?.value || '').trim();
  const searchQuery = (searchEl?.value || '').trim();

  if (coSelectedLat === null || coSelectedLng === null) {
    if (searchQuery || addr) {
      const results = await searchAddressNepal(searchQuery || addr);
      if (results && results.length > 0) {
        const first = results[0];
        const shortLabel = (first.display_name || addr || searchQuery).split(',').slice(0, 3).join(', ').trim();
        await setCheckoutPin(Number(first.lat), Number(first.lon), false, null);
        if (addrEl && !addrEl.value.trim()) addrEl.value = shortLabel;
        addr = (addrEl?.value || shortLabel).trim();
        setCheckoutGpsPill('locked', addr);
      } else {
        showToast('Tap your location on the map or press Detect GPS so our rider knows where to deliver.', 'error', 'Pin Your Location');
        return;
      }
    } else {
      showToast('Search your area, tap Detect GPS, or tap the map to set your delivery pin.', 'error', 'Pin Your Location');
      return;
    }
  }

  if (!addr) {
    const resolved = await reverseGeocodeNepal(coSelectedLat, coSelectedLng);
    addr = resolved || 'Biratnagar, Nepal';
    if (addrEl) addrEl.value = addr;
  }

  updateCartSummaryOnly();
  updateCartBadges();
  renderCheckoutDeliveryZoneChips();
  updateDeliveryLocationSummaryUI();
  v3SyncHeaderLocation();
  closeLocationMapModal();
  showToast(`Delivery location set: ${addr}`, 'success', 'Location Confirmed');
}

let v3PaymentUserPicked = false;
function openCartModal() {
  cartStoreCardCollapsed = false;
  coDeliveryDrawerOpen = false;
  coDeliveryZonesOpen = false;
  if (getActiveCustomerUiMode() === 'v3' && !v3PaymentUserPicked) {
    selectedPayment = 'cod';
  }
  document.querySelectorAll('#coPaymentGrid .pay-card').forEach(el => {
    el.classList.toggle('selected', el.dataset.method === selectedPayment);
  });
  renderCartModal();
  updateDeliveryLocationSummaryUI();
  const savedDelivNote = (document.getElementById('coNote')?.value || '').trim();
  const dPrev = document.getElementById('coDeliveryNotePreview');
  const dAct = document.getElementById('coDeliveryNoteAction');
  if (dPrev) { dPrev.textContent = savedDelivNote || 'Instructions to reach location'; dPrev.classList.toggle('has-val', Boolean(savedDelivNote)); }
  if (dAct) dAct.textContent = savedDelivNote ? 'Edit' : 'Add';
  openModal('cartModal');
  if (currentUser) refreshCustomerProfileLive();
}

async function applyPromoCode() {
  const code = (document.getElementById('promoCodeInput').value || '').trim().toUpperCase();
  if (!code) return showToast('Enter a voucher code.', 'error');
  const { subtotal } = getCartTotals();

  const btn = document.getElementById('applyVoucherBtn');
  if (btn) { btn.disabled = true; btn.textContent = '...'; }
  try {
    const res = await callKhanteApi({ action: 'validate_voucher', code, subtotal });
    appliedVoucher = res.voucher;
    showToast(`Voucher ${appliedVoucher.code} saved you ${formatRs(res.discount)}!`, 'offer', 'Great Offer Applied!');
    updateCartSummaryOnly();
  } catch (err) {
    appliedVoucher = null;
    showToast(err.message || 'Invalid or expired voucher code.', 'error');
    updateCartSummaryOnly();
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Apply'; }
  }
}

function removeAppliedVoucher() {
  appliedVoucher = null;
  const inp = document.getElementById('promoCodeInput');
  if (inp) inp.value = '';
  updateCartSummaryOnly();
}

function toggleOrderNoteChip(btn) {
  const inp = document.getElementById('coOrderNote');
  if (!inp || !btn) return;
  const label = (btn.dataset.note || btn.textContent || '').trim();
  if (!label) return;
  const parts = inp.value
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const idx = parts.findIndex(p => p.toLowerCase() === label.toLowerCase());
  if (idx >= 0) {
    parts.splice(idx, 1);
  } else {
    parts.push(label);
  }
  inp.value = parts.join(', ');
  syncOrderNoteChips();
}

function syncOrderNoteChips() {
  const inp = document.getElementById('coOrderNote');
  const val = (inp?.value || '').toLowerCase();
  document.querySelectorAll('#coOrderNoteChips .chip').forEach(btn => {
    const label = (btn.dataset.note || btn.textContent || '').trim().toLowerCase();
    btn.classList.toggle('active', Boolean(label) && val.includes(label));
  });
}

function selectRiderTip(amount, btn) {
  selectedTip = Math.max(0, Math.round(Number(amount) || 0));
  document.querySelectorAll('#coTipRow .tip-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  const customIn = document.getElementById('coCustomTip');
  if (customIn) customIn.value = '';
  updateCartSummaryOnly();
  updateCartBadges();
}

function onCustomTipChange(val) {
  const num = Math.max(0, Math.min(10000, Math.round(Number(val) || 0)));
  selectedTip = num;
  document.querySelectorAll('#coTipRow .tip-btn').forEach(b => b.classList.toggle('active', num === 0 && b.dataset.tip === '0'));
  updateCartSummaryOnly();
  updateCartBadges();
}

function toggleRedeemPoints() {
  redeemPointsEnabled = !redeemPointsEnabled;
  updateCartSummaryOnly();
  updateCartBadges();
}

function updateCartSummaryOnly() {
  const sumEl = document.getElementById('cartSummaryBox');
  const vRow = document.getElementById('appliedVoucherRow');
  const vText = document.getElementById('appliedVoucherText');
  const rwEl = document.getElementById('checkoutRewardPreview');
  if (!sumEl) return;

  const {
    subtotal, deliveryFee, rideType, matchedZone, discount, tierDiscount, tierName, tierPct, tierFreeDelivery,
    pointsRedeemed, pointsDiscount, earnedPoints, rewardCfg, voucherValid, riderTip, total
  } = getCartTotals();

  if (vRow && vText) {
    if (appliedVoucher && voucherValid) {
      vRow.classList.remove('hidden');
      const vDesc = appliedVoucher.discount_type === 'percent' ? `${appliedVoucher.discount_value}% OFF` : `Rs. ${appliedVoucher.discount_value} OFF`;
      vText.innerHTML = `<i class="fa-solid fa-ticket"></i> <strong>${escapeHtml(appliedVoucher.code)}</strong> (${vDesc}) applied`;
    } else {
      vRow.classList.add('hidden');
    }
  }

  const rideLabel = tierFreeDelivery
    ? 'Delivery Charge (VIP Free)'
    : matchedZone
      ? `Delivery Charge (${escapeHtml(matchedZone.name)})`
      : `Delivery Charge (${rideType === 'short' ? 'Short Ride' : 'Long Ride'})`;

  sumEl.innerHTML = `
    <div class="sum-row"><span>Items Subtotal</span><span>${formatRs(subtotal)}</span></div>
    ${discount > 0 ? `<div class="sum-row" style="color:var(--open-text);"><span>Voucher (${escapeHtml(appliedVoucher.code)})</span><span>- ${formatRs(discount)}</span></div>` : ''}
    ${tierDiscount > 0 ? `<div class="sum-row" style="color:var(--open-text);"><span><i class="fa-solid fa-crown"></i> ${escapeHtml(tierName)} Tier (-${tierPct}%)</span><span>- ${formatRs(tierDiscount)}</span></div>` : ''}
    ${pointsDiscount > 0 ? `<div class="sum-row" style="color:var(--open-text);"><span><i class="fa-solid fa-award"></i> Reward Points Redeemed (${pointsRedeemed} pts)</span><span>- ${formatRs(pointsDiscount)}</span></div>` : ''}
    <div class="sum-row"><span>${rideLabel}</span><span>${deliveryFee === 0 && tierFreeDelivery ? 'FREE' : formatRs(deliveryFee)}</span></div>
    ${riderTip > 0 ? `<div class="sum-row" style="color:var(--crimson);"><span><i class="fa-solid fa-heart"></i> Rider Tip (100% to Rider)</span><span>+ ${formatRs(riderTip)}</span></div>` : ''}
    <div class="sum-row total"><span>Total Payable</span><span>${formatRs(total)}</span></div>
  `;

  const submitBtn = document.getElementById('coSubmitBtn');
  if (submitBtn && !submitBtn.disabled && isStoreCurrentlyOpen() && subtotal > 0) {
    submitBtn.textContent = `Place Order · ${formatRs(total)}`;
  }

  const modeSubEl = document.getElementById('checkoutModeSub');
  if (modeSubEl && !currentUser) {
    modeSubEl.textContent = rewardCfg.enabled && earnedPoints > 0
      ? `Sign in to earn +${formatPoints(earnedPoints)} reward pts`
      : 'Sign in to save addresses & earn rewards';
  }

  if (rwEl) {
    if (subtotal <= 0 || !rewardCfg.enabled || !currentUser) {
      rwEl.innerHTML = '';
    } else {
      const bal = Number(currentProfile?.reward_points || 0);
      const tInfo = getCustomerRewardTier(bal, storeSettings);
      rwEl.innerHTML = `
        <div class="kp-cart-reward-bar">
          <div class="kp-cart-reward-left">
            ${renderRewardTierBadge(tInfo.current, 'xs')}
            <span><strong>+${formatPoints(earnedPoints)} pts</strong> on delivery · ${formatPoints(bal)} pts available</span>
          </div>
          ${bal >= 1 && rewardCfg.pointValue > 0 ? `
            <button type="button" class="kp-cart-redeem-btn ${redeemPointsEnabled ? 'active' : ''}" onclick="toggleRedeemPoints()">
              ${redeemPointsEnabled ? `Using -${formatRs(pointsDiscount)}` : `Redeem (-${formatRs(Math.floor(bal) * rewardCfg.pointValue)})`}
            </button>
          ` : ''}
        </div>
      `;
    }
  }
}

function renderCartModal() {
  const listEl = document.getElementById('cartItemsList');
  const bodyEl = document.getElementById('cartCheckoutBody');

  const headClearBtn = document.getElementById('v3HeadClearCartBtn');
  const cartModalEl = document.getElementById('cartModal');
  if (cart.length === 0) {
    cartCheckoutExpanded = false;
    if (cartModalEl) cartModalEl.classList.add('is-cart-empty');
    if (headClearBtn) headClearBtn.classList.add('hidden');
    listEl.innerHTML = `
      <div class="kp-empty-cart">
        <div class="kp-empty-cart-ic"><i class="fa-solid fa-bag-shopping"></i></div>
        <h4>Your cart is empty</h4>
        <p>Add your favorite dishes or drinks from the menu to start your order.</p>
        <button type="button" class="btn btn-primary kp-empty-cart-btn" onclick="closeModal('cartModal')">
          <i class="fa-solid fa-utensils"></i> Browse Menu
        </button>
      </div>
    `;
    bodyEl.classList.add('hidden');
    return;
  }
  if (cartModalEl) cartModalEl.classList.remove('is-cart-empty');
  if (headClearBtn) headClearBtn.classList.toggle('hidden', getActiveCustomerUiMode() !== 'v3');

  const { subtotal, count } = getCartTotals();
  bodyEl.classList.remove('hidden');

  const isV3 = getActiveCustomerUiMode() === 'v3';
  const rowsHtml = cart.map(c => {
    const live = menuItems.find(m => m.id === c.id);
    const offPct = live ? getOfferPercent(live) : 0;
    const unitPrice = live ? getEffectivePrice(live) : c.price;
    const lineTotal = unitPrice * c.qty;
    const thumb = live ? resolveMenuImage(live) : 'assets/logo.jpg';
    return `
      <div class="kp-cart-item-row">
        <div class="kp-cart-item-left" style="${isV3 ? 'display:flex; align-items:center; gap:10px;' : ''}">
          ${isV3 ? `<img src="${escapeHtml(thumb)}" alt="" class="v3-cart-thumb" />` : ''}
          <div>
            <div class="kp-cart-item-name">
              <span>${escapeHtml(c.name)}</span>
              ${offPct > 0 ? `<span class="offer-pill">-${offPct}%</span>` : ''}
            </div>
            <div class="kp-cart-item-price">
              <span>${formatRs(lineTotal)}</span>
              ${offPct > 0 ? `<span class="price-old">${formatRs(live.price * c.qty)}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="kp-cart-pill-stepper">
          <button type="button" class="kp-cart-pill-btn" onclick="updateCartQty('${c.id}', -1)" aria-label="${c.qty === 1 ? 'Remove item' : 'Decrease quantity'}">
            ${c.qty === 1
              ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>'
              : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>'}
          </button>
          <span class="kp-cart-pill-val">${c.qty}</span>
          <button type="button" class="kp-cart-pill-btn" onclick="updateCartQty('${c.id}', 1)" aria-label="Increase quantity">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          </button>
        </div>
      </div>
    `;
  }).join('');

  listEl.innerHTML = `
    <div class="kp-cart-store-card">
      <div class="kp-cart-store-head-row">
        <span class="kp-cart-store-name">Khante Pinte <small class="kp-cart-count-inline">· ${count} ${count === 1 ? 'item' : 'items'}</small></span>
        <div style="display:flex; align-items:center; gap:8px;">
          ${isV3 ? `<button type="button" class="v3-clear-cart-pill" onclick="v3ClearCartQuick()"><i class="fa-regular fa-trash-can"></i> Clear cart</button>` : ''}
          <button type="button" class="kp-cart-add-inline" onclick="closeModal('cartModal')">+ Add more</button>
        </div>
      </div>

      <div id="kpCartItemsInner" class="kp-cart-items-inner">
        ${rowsHtml}
      </div>

      ${isV3 ? `
        <div class="v3-cart-quick-pills">
          <button type="button" class="v3-cart-mini-pill" onclick="closeModal('cartModal')"><i class="fa-solid fa-plus"></i> Add Items</button>
          <button type="button" class="v3-cart-mini-pill" onclick="document.getElementById('coOrderNote')?.focus()"><i class="fa-regular fa-pen-to-square"></i> Cooking Requests</button>
        </div>
      ` : ''}
    </div>
  `;

  updateCartSummaryOnly();

  const acctStrip = document.querySelector('#cartModal .cart-account-strip');
  const modeLabel = document.getElementById('checkoutModeLabel');
  const modeSub = document.getElementById('checkoutModeSub');
  const switchBtn = document.getElementById('checkoutSwitchAuthBtn');

  if (currentUser) {
    const fullName = currentProfile?.full_name || currentUser.user_metadata?.full_name || currentUser.email;
    if (acctStrip) acctStrip.classList.add('hidden');
    if (modeLabel) modeLabel.textContent = fullName;
    if (modeSub) modeSub.textContent = currentUser.email || 'Signed in';
    if (switchBtn) switchBtn.classList.add('hidden');
    const nameIn = document.getElementById('coName');
    const phoneIn = document.getElementById('coPhone');
    if (nameIn && !nameIn.value) nameIn.value = fullName || '';
    if (phoneIn && !phoneIn.value && currentProfile?.phone) phoneIn.value = currentProfile.phone;
  } else {
    if (acctStrip) acctStrip.classList.remove('hidden');
    if (modeLabel) modeLabel.textContent = 'Guest checkout';
    if (switchBtn) switchBtn.classList.remove('hidden');
  }

  renderCheckoutSavedAddressChips();
  renderCheckoutDeliveryZoneChips();
  updateDeliveryLocationSummaryUI();
  renderPaymentExtra();
  updateClockUI();
}

function onCheckoutAddressTyped() {
  updateCartSummaryOnly();
  updateCartBadges();
  renderCheckoutDeliveryZoneChips();
  updateDeliveryLocationSummaryUI();
}

function toggleDeliveryZonesList() {
  coDeliveryZonesOpen = !coDeliveryZonesOpen;
  renderCheckoutDeliveryZoneChips();
}

function renderCheckoutDeliveryZoneChips() {
  const wrap = document.getElementById('coDeliveryZoneChips');
  if (!wrap) return;
  const active = (deliveryZones || []).filter(z => z && z.is_active !== false);
  if (active.length === 0) {
    wrap.classList.add('hidden');
    wrap.innerHTML = '';
    return;
  }
  const { matchedZone, deliveryFee, tierFreeDelivery } = getCartTotals();
  const statusText = matchedZone
    ? `${matchedZone.name} · ${formatRs(matchedZone.charge)}`
    : (tierFreeDelivery ? 'Free delivery' : `Standard · ${formatRs(deliveryFee)}`);

  wrap.classList.remove('hidden');
  wrap.innerHTML = `
    <button type="button" class="kp-zones-toggle-row" onclick="toggleDeliveryZonesList()" aria-expanded="${coDeliveryZonesOpen ? 'true' : 'false'}">
      <span class="kp-zones-toggle-left">
        <span class="kp-zones-toggle-title">Delivery Areas</span>
        <span class="kp-zones-toggle-meta">${escapeHtml(statusText)}</span>
      </span>
      <span class="kp-zones-toggle-right">
        <span>${coDeliveryZonesOpen ? 'Hide' : 'Show'}</span>
        <i class="fa-solid fa-chevron-down ${coDeliveryZonesOpen ? 'is-open' : ''}"></i>
      </span>
    </button>
    <div class="chip-row kp-zones-chip-list ${coDeliveryZonesOpen ? '' : 'hidden'}">
      ${active.map(z => `
        <button type="button" class="chip ${matchedZone?.id === z.id ? 'active' : ''}" onclick="selectCheckoutDeliveryZone('${escapeHtml(z.id)}')">
          ${escapeHtml(z.name)} · <strong>${formatRs(z.charge)}</strong>
        </button>
      `).join('')}
    </div>
  `;
}

async function selectCheckoutDeliveryZone(zoneId) {
  const z = (deliveryZones || []).find(item => item.id === zoneId);
  if (!z) return;
  const addrEl = document.getElementById('coAddress');
  if (addrEl) {
    const cur = addrEl.value.trim();
    if (!cur || !cur.toLowerCase().includes(z.name.toLowerCase())) {
      addrEl.value = `${z.name}, Biratnagar`;
    }
  }
  let targetLat = (z.center_lat !== null && z.center_lat !== undefined && Number.isFinite(Number(z.center_lat))) ? Number(z.center_lat) : null;
  let targetLng = (z.center_lng !== null && z.center_lng !== undefined && Number.isFinite(Number(z.center_lng))) ? Number(z.center_lng) : null;
  if (targetLat === null || targetLng === null) {
    const fb = (typeof KP_FALLBACK_ZONE_COORDS !== 'undefined') ? KP_FALLBACK_ZONE_COORDS[String(z.name || '').trim().toLowerCase()] : null;
    if (fb) {
      targetLat = fb.lat;
      targetLng = fb.lng;
    }
  }
  coDeliveryZonesOpen = false;
  openLocationMapModal();
  if (targetLat !== null && targetLng !== null) {
    setTimeout(async () => {
      initCheckoutLeafletMap();
      await setCheckoutPin(targetLat, targetLng, false, null);
      setCheckoutMapNotice('');
      updateDeliveryLocationSummaryUI();
    }, 140);
  }
  updateCartSummaryOnly();
  updateCartBadges();
  renderCheckoutDeliveryZoneChips();
  updateDeliveryLocationSummaryUI();
}

function renderCheckoutSavedAddressChips() {
  const row = document.getElementById('coSavedAddrChips');
  if (!row) return;
  const list = getCustomerSavedAddresses();
  if (!currentUser || list.length === 0) {
    row.classList.add('hidden');
    row.innerHTML = '';
    return;
  }
  row.classList.remove('hidden');
  row.innerHTML = list.map((a, idx) => `
    <button type="button" class="chip" onclick="applySavedAddressToCheckout(${idx})">
      <i class="fa-solid ${a.label.toLowerCase().includes('work') || a.label.toLowerCase().includes('office') ? 'fa-briefcase' : 'fa-house'}"></i>
      ${escapeHtml(a.label)}
    </button>
  `).join('');
}

async function applySavedAddressToCheckout(idx) {
  const list = getCustomerSavedAddresses();
  const a = list[idx];
  if (!a) return;
  const addrEl = document.getElementById('coAddress');
  const lmEl = document.getElementById('coLandmark');
  const noteEl = document.getElementById('coLocationNote');
  if (addrEl) addrEl.value = a.address || '';
  if (lmEl && a.landmark) lmEl.value = a.landmark;
  if (noteEl && a.note) noteEl.value = a.note;
  if (Number.isFinite(Number(a.lat)) && Number.isFinite(Number(a.lng))) {
    coSelectedLat = Number(Number(a.lat).toFixed(6));
    coSelectedLng = Number(Number(a.lng).toFixed(6));
    saveLocalJson(LAST_GPS_KEY, { lat: coSelectedLat, lng: coSelectedLng });
    if (coMap) {
      await setCheckoutPin(coSelectedLat, coSelectedLng, false, null);
    }
    showToast(`Delivery address set to "${a.label}".`, 'success', 'Delivery Address Set');
  } else {
    openLocationMapModal({ focusSearch: true, initialQuery: a.address || '' });
  }
  updateCartSummaryOnly();
  updateCartBadges();
  renderCheckoutDeliveryZoneChips();
  updateDeliveryLocationSummaryUI();
}

/* ==========================================================================
   5. HIGH-ACCURACY AUTO-GPS & MODERN MAP PICKER (Checkout)
   ========================================================================== */
function createKpPinIcon() {
  return L.divIcon({
    className: '',
    html: '<div class="kp-pin-wrap"><span class="kp-pin-pulse"></span><div class="kp-pin-marker"><i class="fa-solid fa-house"></i></div></div>',
    iconSize: [38, 38],
    iconAnchor: [19, 36],
    popupAnchor: [0, -36]
  });
}

function createKitchenPinIcon() {
  return L.divIcon({
    className: '',
    html: '<div class="kp-kitchen-pin" title="Khante Pinte Kitchen"><i class="fa-solid fa-utensils"></i></div>',
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -16]
  });
}

function createModernTileLayers() {
  // High-definition Google Road Map + Hybrid Satellite tiles (detailed Nepali roads, chowks, landmarks, zero API key watermark)
  const street = L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
    subdomains: ['0', '1', '2', '3'],
    maxZoom: 20,
    attribution: '&copy; Google Maps'
  });
  const sat = L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
    subdomains: ['0', '1', '2', '3'],
    maxZoom: 20,
    attribution: '&copy; Google Satellite'
  });
  return { street, sat };
}

async function detectApproximateLocationViaIp() {
  try {
    const r = await fetch('https://ipwho.is/', { cache: 'no-store' });
    if (r.ok) {
      const d = await r.json();
      if (d && d.success && Number.isFinite(Number(d.latitude)) && Number.isFinite(Number(d.longitude))) {
        return {
          lat: Number(d.latitude),
          lng: Number(d.longitude),
          label: [d.city, d.region, d.country].filter(Boolean).join(', ')
        };
      }
    }
  } catch {}
  try {
    const r2 = await fetch('https://ipapi.co/json/', { cache: 'no-store' });
    if (r2.ok) {
      const d2 = await r2.json();
      if (d2 && Number.isFinite(Number(d2.latitude)) && Number.isFinite(Number(d2.longitude))) {
        return {
          lat: Number(d2.latitude),
          lng: Number(d2.longitude),
          label: [d2.city, d2.region, d2.country_name].filter(Boolean).join(', ')
        };
      }
    }
  } catch {}
  return null;
}

function setCheckoutMapStyle(mode) {
  if (!coMap || !coStreetLayer || !coSatLayer) return;
  const isSat = mode === 'sat';
  if (isSat && !coMapIsSat) {
    coMap.removeLayer(coStreetLayer);
    coSatLayer.addTo(coMap);
    coMapIsSat = true;
  } else if (!isSat && coMapIsSat) {
    coMap.removeLayer(coSatLayer);
    coStreetLayer.addTo(coMap);
    coMapIsSat = false;
  }
  const btn = document.getElementById('coMapStyleToggleBtn');
  const icon = document.getElementById('coMapStyleIcon');
  if (btn) {
    btn.classList.toggle('is-sat', coMapIsSat);
    const lbl = coMapIsSat ? 'Switch to Map View' : 'Switch to Satellite View';
    btn.title = lbl;
    btn.setAttribute('aria-label', lbl);
  }
  if (icon) {
    icon.className = coMapIsSat ? 'fa-solid fa-map' : 'fa-solid fa-earth-asia';
  }
}

function setCheckoutOverlay(visible, title = '', sub = '', showRetry = false) {
  const ov = document.getElementById('coMapOverlay');
  if (!ov) return;
  ov.classList.toggle('hidden', !visible);
  if (title) document.getElementById('coMapOverlayTitle').textContent = title;
  if (sub) document.getElementById('coMapOverlaySub').textContent = sub;
  const retryBtn = document.getElementById('coRetryGpsBtn');
  if (retryBtn) retryBtn.classList.toggle('hidden', !showRetry);
  const manualBtn = document.getElementById('coManualPinBtn');
  if (manualBtn) manualBtn.classList.toggle('hidden', !showRetry);
}

function setCheckoutGpsPill(state, text) {
  const pill = document.getElementById('coGpsStatusPill');
  if (!pill) return;
  pill.className = `map-gps-pill ${state}`;
  if (state === 'searching') {
    pill.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i><span>${escapeHtml(text)}</span>`;
  } else if (state === 'locked') {
    pill.innerHTML = `<i class="fa-solid fa-circle-check"></i><span>${escapeHtml(text)}</span>`;
  } else {
    pill.innerHTML = `<i class="fa-solid fa-location-dot" style="color:var(--crimson);"></i><span>${escapeHtml(text)}</span>`;
  }
}

function initCheckoutLeafletMap() {
  const mapEl = document.getElementById('coLeafletMap');
  if (!mapEl || typeof L === 'undefined') return;

  if (!coMap) {
    // Start at last confirmed GPS or Khante Pinte delivery zone at crisp street level (never whole-country zoom 7)
    const saved = loadLocalJson(LAST_GPS_KEY, null);
    const kLat = Number(storeSettings.kitchen_lat ?? 26.5294);
    const kLng = Number(storeSettings.kitchen_lng ?? 87.2799);
    const initLat = coSelectedLat ?? (saved ? saved.lat : kLat);
    const initLng = coSelectedLng ?? (saved ? saved.lng : kLng);
    const initZoom = (coSelectedLat !== null || saved) ? 16 : 15;

    coMap = L.map(mapEl, {
      zoomControl: false,
      attributionControl: false,
      dragging: true,
      touchZoom: true,
      scrollWheelZoom: true,
      doubleClickZoom: true
    }).setView([initLat, initLng], initZoom);
    const layers = createModernTileLayers();
    coStreetLayer = layers.street;
    coSatLayer = layers.sat;
    coStreetLayer.addTo(coMap);
    coMapIsSat = false;
    setCheckoutOverlay(false);

    coMap.on('click', async (e) => {
      stopGpsWatch();
      setCheckoutOverlay(false);
      setCheckoutMapNotice('');
      await setCheckoutPin(e.latlng.lat, e.latlng.lng, true, null);
    });
  } else {
    coMap.invalidateSize(false);
  }
}

function toggleCheckoutMapStyle() {
  setCheckoutMapStyle(coMapIsSat ? 'street' : 'sat');
}

function setCheckoutMapNotice(htmlText = '') {
  const readout = document.getElementById('coCoordReadout');
  if (!readout) return;
  if (!htmlText) {
    readout.innerHTML = '';
    readout.classList.add('hidden');
  } else {
    readout.innerHTML = htmlText;
    readout.classList.remove('hidden');
  }
}

function setGpsButtonBusy(isBusy) {
  const fab = document.getElementById('coLocateFab');
  const txt = document.getElementById('coLocateFabText');
  if (fab) fab.classList.toggle('locating', isBusy);
  if (txt) txt.textContent = isBusy ? 'Detecting...' : 'Detect GPS';
}

function stopGpsWatch() {
  if (coGpsWatchId !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(coGpsWatchId);
    coGpsWatchId = null;
  }
  if (coGpsTimeoutId !== null) {
    clearTimeout(coGpsTimeoutId);
    coGpsTimeoutId = null;
  }
  if (coGpsFallbackTimerId !== null) {
    clearTimeout(coGpsFallbackTimerId);
    coGpsFallbackTimerId = null;
  }
  setGpsButtonBusy(false);
}

async function setCheckoutPin(lat, lng, autoReverseGeocode = true, accuracyMeters = null) {
  coSelectedLat = Number(lat.toFixed(6));
  coSelectedLng = Number(lng.toFixed(6));
  coSelectedAccuracy = accuracyMeters ? Math.round(accuracyMeters) : null;

  saveLocalJson(LAST_GPS_KEY, { lat: coSelectedLat, lng: coSelectedLng });
  setCheckoutOverlay(false);

  if (coMap) {
    coMap.invalidateSize(false);
    coMap.setView([coSelectedLat, coSelectedLng], 17, { animate: true });
    if (!coMarker) {
      coMarker = L.marker([coSelectedLat, coSelectedLng], {
        draggable: true,
        icon: createKpPinIcon()
      }).addTo(coMap);
      coMarker.on('dragend', async () => {
        stopGpsWatch();
        setCheckoutMapNotice('');
        const pos = coMarker.getLatLng();
        await setCheckoutPin(pos.lat, pos.lng, true, null);
      });
    } else {
      coMarker.setLatLng([coSelectedLat, coSelectedLng]);
    }

    if (coAccuracyCircle) {
      coMap.removeLayer(coAccuracyCircle);
      coAccuracyCircle = null;
    }
    if (accuracyMeters && accuracyMeters <= 250) {
      coAccuracyCircle = L.circle([coSelectedLat, coSelectedLng], {
        radius: accuracyMeters,
        color: '#772728',
        fillColor: '#772728',
        fillOpacity: 0.10,
        weight: 1.5
      }).addTo(coMap);
    }
  }

  updateCartSummaryOnly();
  updateCartBadges();
  updateDeliveryLocationSummaryUI();

  if (autoReverseGeocode) {
    const reqId = ++coGeocodeReqId;
    const addrEl = document.getElementById('coAddress');
    const resolved = await reverseGeocodeNepal(coSelectedLat, coSelectedLng);
    if (reqId !== coGeocodeReqId) return;
    if (addrEl) addrEl.value = resolved;
    updateCartSummaryOnly();
    updateCartBadges();
    renderCheckoutDeliveryZoneChips();
    updateDeliveryLocationSummaryUI();
  }
}

function autoDetectGpsCheckout(forceRefresh = false) {
  setCheckoutOverlay(false);
  setCheckoutMapNotice('');

  if (!isGpsSecureOrigin()) {
    setGpsButtonBusy(false);
    setCheckoutMapNotice('<i class="fa-solid fa-location-dot" style="color:var(--crimson);"></i> Phone GPS requires HTTPS — tap the map or search your area above.');
    return;
  }
  if (!navigator.geolocation) {
    setGpsButtonBusy(false);
    setCheckoutMapNotice('<i class="fa-solid fa-location-dot" style="color:var(--crimson);"></i> GPS is unavailable in this browser — tap the map or search above.');
    return;
  }

  stopGpsWatch();
  setGpsButtonBusy(true);

  let bestFix = null;
  let permissionBlocked = false;
  let settled = false;

  const finalizeFix = async (fix, isFinal) => {
    if (permissionBlocked) return;
    const acc = Number(fix?.coords?.accuracy || 999);
    const lat = Number(fix?.coords?.latitude);
    const lng = Number(fix?.coords?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

    bestFix = fix;
    if (coGpsFallbackTimerId) {
      clearTimeout(coGpsFallbackTimerId);
      coGpsFallbackTimerId = null;
    }
    setCheckoutMapNotice('');
    initCheckoutLeafletMap();
    await setCheckoutPin(lat, lng, true, acc);
    if (isFinal) {
      settled = true;
      stopGpsWatch();
    }
  };

  const showPermissionHelp = () => {
    permissionBlocked = true;
    settled = true;
    stopGpsWatch();
    const isIOS = /iPad|iPhone|iPod/i.test(navigator.userAgent);
    setCheckoutMapNotice(isIOS
      ? '<i class="fa-solid fa-triangle-exclamation" style="color:var(--crimson);"></i> Location permission blocked. Allow Location in Safari Website Settings, or search / tap the map.'
      : '<i class="fa-solid fa-triangle-exclamation" style="color:var(--crimson);"></i> Location permission blocked. Allow Location in browser site permissions, or search / tap the map.'
    );
    showToast('Allow browser location access or tap directly on the map.', 'error', 'GPS Permission Blocked');
  };

  const showWeakSignalHelp = () => {
    if (bestFix || permissionBlocked) return;
    settled = true;
    stopGpsWatch();
    setCheckoutMapNotice('<i class="fa-solid fa-location-dot" style="color:var(--crimson);"></i> Could not lock GPS indoors — tap your location on the map or search above.');
    if (forceRefresh) {
      showToast('Could not detect GPS signal — tap your location on the map or search above.', 'info', 'GPS Unavailable');
    }
  };

  const startRefinementWatch = () => {
    if (settled || permissionBlocked) return;
    coGpsWatchId = navigator.geolocation.watchPosition(
      async (p2) => {
        const acc2 = Number(p2.coords.accuracy || 999);
        const prevAcc = Number(bestFix?.coords?.accuracy || 99999);
        if (!bestFix || acc2 < prevAcc) {
          await finalizeFix(p2, acc2 <= 30);
        }
      },
      () => {
        if (bestFix) stopGpsWatch();
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
    );
    coGpsTimeoutId = setTimeout(() => {
      if (bestFix) finalizeFix(bestFix, true);
      else showWeakSignalHelp();
    }, 5500);
  };

  // Fast indoor fallback if satellite GPS takes > 2.2s to get first lock
  coGpsFallbackTimerId = setTimeout(() => {
    if (bestFix || settled || permissionBlocked) return;
    navigator.geolocation.getCurrentPosition(
      async (posFast) => {
        if (settled || permissionBlocked) return;
        const prevAcc = Number(bestFix?.coords?.accuracy || 99999);
        const fastAcc = Number(posFast.coords.accuracy || 999);
        if (!bestFix || fastAcc < prevAcc) {
          await finalizeFix(posFast, false);
        }
      },
      () => {},
      { enableHighAccuracy: false, maximumAge: 60000, timeout: 7000 }
    );
  }, 2200);

  // Primary synchronous GPS request (must stay synchronous inside tap gesture for iOS Safari / Android Chrome)
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const acc = Number(pos.coords.accuracy || 999);
      await finalizeFix(pos, acc <= 30);
      if (acc > 30) startRefinementWatch();
    },
    (err) => {
      if (err && err.code === 1) {
        showPermissionHelp();
        return;
      }
      // Retry with Wi-Fi / cell triangulation if high-accuracy failed
      navigator.geolocation.getCurrentPosition(
        async (pos2) => {
          await finalizeFix(pos2, true);
        },
        (err2) => {
          if (err2 && err2.code === 1) {
            showPermissionHelp();
          } else {
            showWeakSignalHelp();
          }
        },
        { enableHighAccuracy: false, maximumAge: 60000, timeout: 8000 }
      );
    },
    { enableHighAccuracy: true, maximumAge: 15000, timeout: 10000 }
  );
}

function useRealGpsCheckout() {
  autoDetectGpsCheckout(true);
}

async function searchCheckoutAddress() {
  const q = (document.getElementById('coGeoSearch')?.value || '').trim();
  const box = document.getElementById('coGeoResults');
  if (!q || !box) return;

  box.classList.remove('hidden');
  box.innerHTML = `<div style="font-size:0.76rem; color:var(--text-muted); padding:6px;">Searching Nepal locations...</div>`;
  const results = await searchAddressNepal(q);
  if (!results.length) {
    box.innerHTML = `<div style="font-size:0.76rem; color:var(--text-muted); padding:6px;">No matching places found. Try a nearby chowk or main road.</div>`;
    return;
  }

  box.innerHTML = results.map((r, idx) => `
    <button type="button" class="geo-result-btn" onclick="pickSearchResult(${Number(r.lat)}, ${Number(r.lon)}, ${idx})">
      <i class="fa-solid fa-location-dot" style="color:var(--crimson);"></i> ${escapeHtml(r.display_name)}
    </button>
  `).join('');
  window._lastGeoResults = results;
}

async function pickSearchResult(lat, lng, idx) {
  const r = (window._lastGeoResults || [])[idx];
  const box = document.getElementById('coGeoResults');
  if (box) box.classList.add('hidden');
  stopGpsWatch();
  initCheckoutLeafletMap();
  const shortLabel = (r && r.display_name)
    ? r.display_name.split(',').slice(0, 3).join(', ').trim()
    : 'Selected Location';
  await setCheckoutPin(lat, lng, false, null);
  setCheckoutGpsPill('locked', shortLabel);
  document.getElementById('coAddress').value = shortLabel;
  const searchInp = document.getElementById('coGeoSearch');
  if (searchInp) searchInp.value = shortLabel;
  const clearBtn = document.getElementById('coGeoSearchClearBtn');
  if (clearBtn) clearBtn.classList.remove('hidden');
  setCheckoutMapNotice('');
  updateDeliveryLocationSummaryUI();
}

function toggleAdditionalLocation() {
  const box = document.getElementById('coAddLocBox');
  const icon = document.getElementById('coAddLocIcon');
  const isHidden = box.classList.contains('hidden');
  box.classList.toggle('hidden', !isHidden);
  icon.className = isHidden ? 'fa-solid fa-minus-circle' : 'fa-solid fa-plus-circle';
}

function selectPaymentMethod(method) {
  v3PaymentUserPicked = true;
  selectedPayment = method;
  document.querySelectorAll('#coPaymentGrid .pay-card').forEach(el => {
    el.classList.toggle('selected', el.dataset.method === method);
  });
  renderCheckoutSavedAddressChips();
  renderPaymentExtra();
}

function getPublicGateway(methodKey) {
  const map = { esewa: 'esewa', khalti: 'khalti', mobile_bank: 'fonepay' };
  const prov = map[methodKey];
  return publicGateways.find(g => g.provider === prov) || null;
}

function renderPaymentExtra() {
  const box = document.getElementById('coPaymentExtra');
  if (!box) return;

  // Hide disabled gateways cleanly if Owner disabled any
  ['esewa', 'khalti', 'mobile_bank'].forEach(m => {
    const gw = getPublicGateway(m);
    const card = document.querySelector(`#coPaymentGrid .pay-card[data-method="${m}"]`);
    if (card && gw) card.classList.toggle('hidden', !gw.is_enabled);
  });

  const activeGw = getPublicGateway(selectedPayment);
  const { total } = getCartTotals();

  const renderManualQrBlock = (title, logoSrc, colorVar, placeholder) => `
    <div class="qr-checkout-clean">
      <div class="qr-checkout-clean-head" style="color:${colorVar};">
        <img src="${logoSrc}" alt="" class="pay-logo-sm" style="margin:0;" />
        <span>Scan &amp; Pay ${formatRs(total)}${activeGw?.merchant_id ? ` · ${escapeHtml(activeGw.merchant_id)}` : ''}</span>
      </div>
      ${activeGw?.qr_image_url ? `<img src="${escapeHtml(activeGw.qr_image_url)}" alt="${title} QR" class="qr-checkout-clean-img" />` : ''}
      <span class="qr-checkout-clean-sub">Scan with ${title} app and enter transaction ID below</span>
      <input type="text" id="coPayRef" class="form-input" placeholder="${placeholder}" />
    </div>
  `;

  if (selectedPayment === 'esewa') {
    if (activeGw?.api_ready) {
      box.innerHTML = `
        <div class="pay-extra-note">
          <img src="assets/payments/esewa.webp" alt="eSewa" class="pay-logo-sm" style="margin:0;" />
          <span>Pay <strong>${formatRs(total)}</strong> securely via eSewa.</span>
        </div>
      `;
    } else {
      box.innerHTML = renderManualQrBlock('eSewa', 'assets/payments/esewa.webp', 'var(--esewa-text)', 'Transaction reference (optional)');
    }
  } else if (selectedPayment === 'khalti') {
    if (activeGw?.api_ready) {
      box.innerHTML = `
        <div class="pay-extra-note">
          <img src="assets/payments/khalti.webp" alt="Khalti" class="pay-logo-sm" style="margin:0;" />
          <span>Pay <strong>${formatRs(total)}</strong> securely via Khalti Wallet or QR.</span>
        </div>
      `;
    } else {
      box.innerHTML = renderManualQrBlock('Khalti', 'assets/payments/khalti.webp', 'var(--khalti-text)', 'Transaction reference (optional)');
    }
  } else if (selectedPayment === 'mobile_bank') {
    if (activeGw?.api_ready) {
      box.innerHTML = `
        <div class="pay-extra-note">
          <img src="assets/payments/fonepay.png" alt="Fonepay" class="pay-logo-sm" style="margin:0;" />
          <span>Scan Fonepay QR with any mobile banking app.</span>
        </div>
      `;
    } else {
      box.innerHTML = renderManualQrBlock('Fonepay', 'assets/payments/fonepay.png', 'var(--bank-text)', 'Reference ID (optional)');
    }
  } else {
    box.innerHTML = `
      <div class="pay-extra-note">
        <i class="fa-solid fa-money-bill-wave" style="color:var(--crimson);"></i>
        <span>Pay cash or scan rider QR at doorstep.</span>
      </div>
    `;
  }
}

function submitSignedGatewayForm(endpoint, fields) {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = endpoint;
  Object.entries(fields || {}).forEach(([k, v]) => {
    const inp = document.createElement('input');
    inp.type = 'hidden';
    inp.name = k;
    inp.value = String(v);
    form.appendChild(inp);
  });
  document.body.appendChild(form);
  form.submit();
}

async function submitCustomerOrder(e) {
  e.preventDefault();
  if (cart.length === 0) return;

  if (!isStoreCurrentlyOpen()) {
    showToast(`Orders cannot be placed while closed. We open ${getStoreScheduleLabels(storeSettings).rangeFull}.`, 'error', 'Store Currently Closed');
    return;
  }

  const name = document.getElementById('coName').value.trim();
  const phoneRaw = document.getElementById('coPhone').value.trim();
  const phone = normalizeNepalPhoneClient(phoneRaw);
  const address = document.getElementById('coAddress').value.trim();
  const landmark = (document.getElementById('coLandmark')?.value || '').trim();
  const rawLocationNote = (document.getElementById('coLocationNote')?.value || '').trim();
  const orderNote = (document.getElementById('coOrderNote')?.value || '').trim();
  const locationNote = [
    orderNote ? `Note: ${orderNote}` : '',
    rawLocationNote
  ].filter(Boolean).join(' · ');

  if (!name) return showToast('Enter your full name.', 'error', 'Missing Detail');
  if (!phone) return showToast('Enter a valid 10-digit Nepal mobile number (98/97XXXXXXXX).', 'error', 'Invalid Phone');
  if (coSelectedLat === null || coSelectedLng === null || !address) {
    const locInp = document.getElementById('coLocationSearchPreview');
    if (locInp) locInp.scrollIntoView({ behavior: 'smooth', block: 'center' });
    openLocationMapFromSearch();
    return showToast('Search your area, detect GPS, or tap the map to set your delivery location.', 'error', 'Set Delivery Location');
  }

  const refInput = (document.getElementById('coPayRef')?.value || '').trim();
  let paymentDetail = paymentLabel(selectedPayment);
  if (refInput && selectedPayment !== 'cod') {
    paymentDetail = `${paymentLabel(selectedPayment)} (#${refInput})`;
  }

  const btn = document.getElementById('coSubmitBtn');
  btn.dataset.submitting = '1';
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-inline"></span> Placing Order...';

  const activeGwBefore = getPublicGateway(selectedPayment);
  const willRedirectApi = Boolean(selectedPayment !== 'cod' && activeGwBefore?.api_ready);

  try {
    const res = await callKhanteApi({
      action: 'place_order',
      customer_name: name,
      customer_phone: phone,
      location_address: address,
      lat: coSelectedLat,
      lng: coSelectedLng,
      landmark,
      location_note: locationNote,
      payment_method: selectedPayment,
      payment_detail: paymentDetail,
      awaiting_api_redirect: willRedirectApi,
      promo_code: appliedVoucher?.code || '',
      redeem_points: Boolean(currentUser && redeemPointsEnabled),
      rider_tip: selectedTip || 0,
      items: cart.map(c => ({ id: c.id, qty: c.qty }))
    });

    const placed = res.order;
    saveRecentTrackedOrder(placed.order_code, placed.customer_phone || '');
    trackedOrderPhone = placed.customer_phone || '';

    cart = [];
    appliedVoucher = null;
    selectedTip = 0;
    redeemPointsEnabled = false;
    const customTipEl = document.getElementById('coCustomTip');
    if (customTipEl) customTipEl.value = '';
    const orderNoteEl = document.getElementById('coOrderNote');
    if (orderNoteEl) orderNoteEl.value = '';
    syncOrderNoteChips();
    document.querySelectorAll('#coTipRow .tip-btn').forEach(b => b.classList.toggle('active', b.dataset.tip === '0'));
    saveLocalJson(LOCAL_KEYS.CART, cart);
    renderMenu();
    updateCartBadges();
    closeModal('cartModal');

    if (currentUser) {
      const { data: prof } = await sb.from('profiles').select('*').eq('id', currentUser.id).maybeSingle();
      if (prof) currentProfile = prof;
      await loadCurrentUserOrders();
    }

    // If Owner configured API Secret Key for eSewa / Khalti / Fonepay, initiate server-signed checkout
    const activeGw = getPublicGateway(selectedPayment);
    if (selectedPayment !== 'cod' && activeGw?.api_ready) {
      try {
        const payRes = await callKhanteApi({
          action: 'initiate_payment',
          order_code: placed.order_code,
          return_url: getOAuthRedirectUrl()
        });
        if (payRes.mode === 'form_post' && payRes.endpoint) {
          showToast(`Redirecting to ${paymentLabel(selectedPayment)}...`, 'info');
          submitSignedGatewayForm(payRes.endpoint, payRes.fields);
          return;
        }
        if (payRes.mode === 'redirect' && payRes.payment_url) {
          showToast(`Redirecting to ${paymentLabel(selectedPayment)}...`, 'info');
          window.location.href = payRes.payment_url;
          return;
        }
      } catch (payErr) {
        showToast(payErr.message || 'Gateway redirect skipped — order recorded.', 'info');
      }
    }

    trackedOrder = placed;
    trackedRider = null;
    showToast(`Order ${formatOrderTitleCode(placed)} placed! Track your live delivery below.`, 'success', 'New Delivery Order');
    switchCustomerView('track');
    renderTrackedOrderResult();
  } catch (err) {
    showToast(err.message || 'Could not place order.', 'error', 'Order Failed');
  } finally {
    delete btn.dataset.submitting;
    updateClockUI();
  }
}

/* ==========================================================================
   6. LIVE ORDER TRACKING (Security: Guests verify Order ID + Order Phone)
   ========================================================================== */
function getRecentOrderEntries() {
  const list = Array.isArray(recentOrderCodes) ? recentOrderCodes : [];
  return list
    .map(item => {
      if (typeof item === 'string') return { code: item.trim().toUpperCase(), phone: '' };
      if (item && typeof item === 'object' && item.code) {
        return { code: String(item.code).trim().toUpperCase(), phone: String(item.phone || '').trim() };
      }
      return null;
    })
    .filter(Boolean);
}

function saveRecentTrackedOrder(code, phone = '') {
  const normCode = String(code || '').trim().toUpperCase();
  if (!normCode) return;
  const existing = getRecentOrderEntries();
  const prevMatch = existing.find(e => e.code === normCode);
  const savedPhone = String(phone || prevMatch?.phone || '').trim();
  const next = [{ code: normCode, phone: savedPhone }, ...existing.filter(e => e.code !== normCode)].slice(0, 8);
  recentOrderCodes = next;
  saveLocalJson(LOCAL_KEYS.RECENT_ORDERS, recentOrderCodes);
}

function getSavedPhoneForCode(code) {
  const normCode = String(code || '').trim().toUpperCase();
  if (!normCode) return '';
  const match = getRecentOrderEntries().find(e => e.code === normCode);
  return match?.phone || '';
}

function updateTrackSecurityUI() {
  const formEl = document.querySelector('#view-track .track-form');
  const phoneWrap = document.getElementById('trackPhoneWrap');
  const phoneLabel = document.getElementById('trackPhoneLabel');
  const phoneInput = document.getElementById('trackPhoneInput');
  const noteEl = document.getElementById('trackSecurityNote');
  const subEl = document.getElementById('trackSubtitle');

  if (currentUser) {
    if (formEl) formEl.classList.add('is-signed-in');
    if (phoneWrap) phoneWrap.classList.add('hidden');
    if (phoneInput) phoneInput.value = '';
    if (subEl) subEl.textContent = 'Enter your Order ID (e.g. KP-4821) to track your live delivery.';
    if (noteEl) {
      noteEl.innerHTML = `<i class="fa-solid fa-circle-check" style="color:var(--open-text);"></i><span>Signed in — enter your <strong>Order ID</strong> to track your order.</span>`;
    }
  } else {
    if (formEl) formEl.classList.remove('is-signed-in');
    if (phoneWrap) phoneWrap.classList.remove('hidden');
    if (phoneLabel) phoneLabel.innerHTML = 'Order Phone Number <span class="req">*</span>';
    if (phoneInput) phoneInput.placeholder = '98XXXXXXXX (same number used to order)';
    if (subEl) subEl.textContent = 'Enter your Order ID and the same phone number used when ordering.';
    if (noteEl) {
      noteEl.innerHTML = `<i class="fa-solid fa-shield-halved"></i><span>For your security, guests must enter both their <strong>Order ID</strong> and the <strong>same phone number</strong> used when ordering.</span>`;
    }
  }
}

function renderRecentTrackChips() {
  const chipsEl = document.getElementById('recentTrackChips');
  if (!chipsEl) return;

  const map = new Map();
  userOrders.forEach(o => {
    if (o?.order_code) map.set(o.order_code.toUpperCase(), { code: o.order_code.toUpperCase(), phone: o.customer_phone || '', own: true });
  });
  getRecentOrderEntries().forEach(e => {
    if (!map.has(e.code)) map.set(e.code, { code: e.code, phone: e.phone || '', own: false });
  });

  const list = Array.from(map.values()).slice(0, 8);
  if (list.length === 0) {
    chipsEl.innerHTML = '';
    return;
  }

  chipsEl.innerHTML = list.map(entry => `
    <button type="button" class="chip ${trackedOrder?.order_code === entry.code ? 'active' : ''}" onclick="selectRecentTrackChip('${escapeHtml(entry.code)}')">
      ${escapeHtml(entry.code)}
    </button>
  `).join('');
}

async function selectRecentTrackChip(code) {
  const normCode = String(code || '').trim().toUpperCase();
  const isOwn = userOrders.some(o => o.order_code?.toUpperCase() === normCode);
  const savedPhone = getSavedPhoneForCode(normCode);
  const codeIn = document.getElementById('trackSearchInput');
  const phoneIn = document.getElementById('trackPhoneInput');
  if (codeIn) codeIn.value = normCode;
  if (phoneIn && savedPhone) phoneIn.value = savedPhone.replace(/^\+977/, '');

  if (!currentUser && !savedPhone && !isOwn) {
    showToast(`Enter the phone number used for ${normCode} to track this order.`, 'info', 'Phone Verification Required');
    phoneIn?.focus();
    return;
  }
  await fetchTrackedOrder(normCode, false, savedPhone);
}

async function renderTrackView() {
  updateTrackSecurityUI();
  renderRecentTrackChips();
  if (trackedOrder) {
    renderTrackedOrderResult();
    return;
  }
  const ownFirst = userOrders[0]?.order_code || '';
  const recentFirst = getRecentOrderEntries().find(e => e.phone);
  if (ownFirst) {
    await fetchTrackedOrder(ownFirst);
  } else if (recentFirst) {
    const phoneIn = document.getElementById('trackPhoneInput');
    if (phoneIn && !phoneIn.value) phoneIn.value = recentFirst.phone.replace(/^\+977/, '');
    await fetchTrackedOrder(recentFirst.code, false, recentFirst.phone);
  } else {
    document.getElementById('trackerResultArea').innerHTML = `
      <div class="empty-state">
        <i class="fa-solid fa-shield-halved"></i>
        ${currentUser
          ? 'Enter your Order ID (e.g. KP-4821) above to track your delivery.'
          : 'Enter both your <strong>Order ID (e.g. KP-4821)</strong> and the <strong>phone number used to order</strong> above to track your delivery.'}
      </div>
    `;
  }
}

async function searchOrderToTrack() {
  const code = (document.getElementById('trackSearchInput')?.value || '').trim().toUpperCase();
  if (!code || !code.startsWith('KP-')) {
    document.getElementById('trackSearchInput')?.focus();
    return showToast('Enter a valid Order ID (e.g. KP-4821).', 'error', 'Order ID Required');
  }
  if (currentUser) {
    await fetchTrackedOrder(code, false, '');
    return;
  }
  const phone = (document.getElementById('trackPhoneInput')?.value || '').trim();
  const normPhone = normalizeNepalPhoneClient(phone);
  if (!normPhone) {
    document.getElementById('trackPhoneInput')?.focus();
    return showToast('For security, please enter the 10-digit phone number used to place this order.', 'error', 'Phone Verification Required');
  }
  await fetchTrackedOrder(code, false, phone);
}

async function fetchTrackedOrder(query, silent = false, phoneOverride = '') {
  const code = String(query || '').trim().toUpperCase();
  const area = document.getElementById('trackerResultArea');
  if (!silent && area) {
    area.innerHTML = `<div class="empty-state"><i class="fa-solid fa-spinner fa-spin"></i>Verifying &amp; fetching live order status...</div>`;
  }
  const phoneInputVal = currentUser ? '' : (document.getElementById('trackPhoneInput')?.value || '').trim();
  const savedForCode = currentUser ? '' : getSavedPhoneForCode(code);
  const phoneToSend = currentUser
    ? ''
    : String(
        phoneOverride ||
        (trackedOrder?.order_code === code ? trackedOrderPhone : '') ||
        phoneInputVal ||
        savedForCode ||
        ''
      ).trim();

  try {
    const res = await callKhanteApi({
      action: 'track_order',
      order_code: code,
      query: code,
      phone: phoneToSend
    });
    trackedOrder = res.order;
    trackedRider = res.rider || null;
    trackedOrderPhone = phoneToSend || trackedOrder.customer_phone || '';
    saveRecentTrackedOrder(trackedOrder.order_code, trackedOrderPhone);

    const input = document.getElementById('trackSearchInput');
    const phoneEl = document.getElementById('trackPhoneInput');
    if (input && !silent) input.value = trackedOrder.order_code;
    if (phoneEl && !silent && !currentUser && trackedOrderPhone) {
      phoneEl.value = trackedOrderPhone.replace(/^\+977/, '');
    }
    renderRecentTrackChips();
    renderTrackedOrderResult();
  } catch (err) {
    if (!silent) {
      trackedOrder = null;
      trackedRider = null;
      if (area) {
        area.innerHTML = `<div class="empty-state"><i class="fa-solid fa-shield-halved" style="color:var(--crimson);"></i>${escapeHtml(err.message)}</div>`;
      }
      if (!currentUser && String(err.message || '').toLowerCase().includes('phone')) {
        document.getElementById('trackPhoneInput')?.focus();
      }
    }
  }
}

function renderTrackedOrderResult() {
  const area = document.getElementById('trackerResultArea');
  if (!area || !trackedOrder) return;

  const order = trackedOrder;
  const rider = trackedRider;
  const currentIdx = ORDER_STATUSES.findIndex(s => s.key === order.status);
  const pct = order.status === 'cancelled' ? 0 : (ORDER_STATUSES[currentIdx]?.pct || 15);
  const canEditLocation = ['placed', 'confirmed', 'preparing', 'assigned'].includes(order.status);
  const gmapsUrl = `https://www.google.com/maps?q=${order.lat},${order.lng}`;

  area.innerHTML = `
    <div class="order-card">
      <div class="order-head">
        <div>
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            ${renderDailyOrderBadge(order)}
            <strong style="font-family:var(--font-display); font-size:1.35rem; color:var(--crimson);">${escapeHtml(order.order_code)}</strong>
            <span class="status-pill status-${order.status}">${order.status.replace(/_/g, ' ')}</span>
            ${order.is_preorder ? `<span class="origin-tag">Pre-Order 9 PM</span>` : ''}
          </div>
          <div style="font-size:0.76rem; color:var(--text-muted); margin-top:2px;">
            ${formatOrderTime(order.created_at)} • ETA: <strong style="color:var(--cream);">${escapeHtml(order.eta)}</strong>
          </div>
        </div>
        <div style="text-align:right;">
          <strong style="font-size:1.05rem; color:var(--amber);">${formatRs(order.total)}</strong>
          <div style="font-size:0.74rem; color:${order.payment_paid ? 'var(--open-text)' : (order.payment_status === 'failed' ? 'var(--closed)' : 'var(--amber)')}; font-weight:600;">
            ${order.payment_paid
              ? `<i class="fa-solid fa-circle-check"></i> Confirmed Paid • ${escapeHtml(order.payment_detail)}`
              : order.payment_method === 'cod'
                ? `<i class="fa-solid fa-money-bill-wave"></i> Cash on Delivery • ${escapeHtml(order.payment_detail)}`
                : order.payment_status === 'pending_verification'
                  ? `<i class="fa-solid fa-hourglass-half"></i> Pending Verification • ${escapeHtml(order.payment_detail)}`
                  : `<i class="fa-solid fa-circle-exclamation"></i> Unpaid • ${escapeHtml(order.payment_detail)}`
            }
          </div>
          ${Number(order.reward_points_earned || 0) > 0 ? `
            <div style="font-size:0.72rem; color:${order.status === 'delivered' ? 'var(--open-text)' : 'var(--amber)'}; font-weight:700; margin-top:2px;">
              <i class="fa-solid fa-award"></i> +${formatPoints(order.reward_points_earned)} Reward Pts ${order.status === 'delivered' ? '(Credited)' : '(Credited upon delivery)'}
            </div>
          ` : ''}
        </div>
      </div>

      ${order.status === 'cancelled'
        ? `<div class="note-box cancel-reason-box">
             <strong><i class="fa-solid fa-circle-xmark"></i> Order Cancelled</strong>
             ${order.cancel_reason ? `<div class="cancel-reason-text">Note from Restaurant: ${escapeHtml(order.cancel_reason)}</div>` : ''}
           </div>`
        : `
            <div class="steps-grid">
              ${ORDER_STATUSES.map((st, i) => {
                const cls = i < currentIdx ? 'done' : (i === currentIdx ? 'current' : '');
                return `
                  <div class="step-card ${cls}">
                    <div class="step-icon"><i class="fa-solid ${i < currentIdx ? 'fa-check' : st.icon}"></i></div>
                    <div class="step-label">${st.label}</div>
                  </div>
                `;
              }).join('')}
            </div>
          `
      }

      ${order.status === 'delivered' ? renderInlineOrderReviewCard(order) : ''}

      <!-- DELIVERY LOCATION SUMMARY (Map hidden after order is placed) -->
      ${canEditLocation ? `
        <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; padding:10px 12px; border:1px solid var(--border); border-radius:12px; background:var(--bg);">
          <strong style="font-size:0.8rem; color:var(--cream);">
            <i class="fa-solid fa-location-dot" style="color:var(--crimson);"></i> ${escapeHtml(order.location_address)}
          </strong>
          <button type="button" class="btn btn-outline btn-sm" onclick="toggleTrackLocationEditor()">
            <i class="fa-solid fa-location-crosshairs"></i> Update Location
          </button>
        </div>
      ` : ''}

      <!-- LOCATION UPDATE DRAWER -->
      <div id="trackEditLocationBox" class="location-box hidden">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
          <strong style="font-size:0.84rem;">Update Delivery Location</strong>
          <button type="button" class="btn btn-ghost btn-sm" onclick="useGpsForTrackUpdate()">
            <i class="fa-solid fa-location-crosshairs"></i> Use My GPS
          </button>
        </div>
        <div id="trackEditMapEl" class="leaflet-map-container"></div>
        <input type="text" id="teAddress" class="form-input" value="${escapeHtml(order.location_address)}" placeholder="Exact delivery address" />
        <input type="text" id="teLandmark" class="form-input" value="${escapeHtml(order.landmark || '')}" placeholder="Nearby landmark" />
        <input type="text" id="teNote" class="form-input" value="${escapeHtml(order.location_note || '')}" placeholder="Delivery instructions" />
        ${!currentUser ? `<input type="tel" id="teVerifyPhone" class="form-input" placeholder="Confirm order phone number to save change" />` : ''}
        <div style="display:flex; gap:8px;">
          <button type="button" class="btn btn-primary btn-sm" onclick="saveUpdatedTrackLocation()"><i class="fa-solid fa-check"></i> Save Location</button>
          <button type="button" class="btn btn-ghost btn-sm" onclick="toggleTrackLocationEditor()">Cancel</button>
        </div>
      </div>

      <!-- ASSIGNED RIDER -->
      <div class="rider-row" style="margin:0;">
        ${rider
          ? `
            <div style="display:flex; align-items:center; gap:10px;">
              <div class="avatar-circle"><i class="fa-solid fa-motorcycle"></i></div>
              <div>
                <div style="font-weight:700; font-size:0.88rem;">
                  ${escapeHtml(rider.full_name)}
                  ${rider.rating ? `<span class="rider-rating-badge"><i class="fa-solid fa-star"></i> ${Number(rider.rating).toFixed(1)}</span>` : ''}
                </div>
                <div style="font-size:0.76rem; color:var(--text-muted);">${escapeHtml(rider.vehicle)}</div>
              </div>
            </div>
            <a href="tel:${escapeHtml(rider.phone)}" class="btn btn-outline btn-sm">
              <i class="fa-solid fa-phone"></i> ${escapeHtml(rider.phone)}
            </a>
          `
          : order.delivered_by_owner
            ? `
              <div style="display:flex; align-items:center; gap:10px;">
                <div class="avatar-circle" style="background:var(--crimson); color:#fff;"><i class="fa-solid fa-crown"></i></div>
                <div>
                  <div style="font-weight:700;">${escapeHtml(order.delivered_by_name || 'Khante Pinte Owner')}</div>
                  <div style="font-size:0.75rem; color:var(--text-muted);">Owner Direct Delivery</div>
                </div>
              </div>
            `
            : `<div style="font-size:0.82rem; color:var(--text-muted);"><i class="fa-solid fa-motorcycle"></i> Waiting for Owner to assign delivery...</div>`
        }
      </div>

      <!-- ADDRESS & ITEMS -->
      <div class="meta-grid">
        <div>
          <strong style="font-size:0.74rem; color:var(--text-muted); text-transform:uppercase;">Delivery Details</strong>
          <div style="margin-top:4px;"><strong>${escapeHtml(order.customer_name)}</strong> (${escapeHtml(order.customer_phone)})</div>
          <div><i class="fa-solid fa-location-dot" style="color:var(--crimson);"></i> ${escapeHtml(order.location_address)}</div>
          ${(order.landmark || order.location_note) ? `
            <div class="note-box" style="margin-top:6px;">
              ${order.landmark ? `<strong>Landmark:</strong> ${escapeHtml(order.landmark)}<br/>` : ''}
              ${order.location_note ? `<strong>Note:</strong> ${escapeHtml(order.location_note)}` : ''}
            </div>
          ` : ''}
        </div>
        <div>
          <strong style="font-size:0.74rem; color:var(--text-muted); text-transform:uppercase;">
            Order Items • Delivery Charge: ${formatRs(order.delivery_fee)}
          </strong>
          <div style="margin-top:4px; display:flex; flex-direction:column; gap:3px;">
            ${(order.items || []).map(it => `<div style="display:flex; justify-content:space-between;"><span>${it.qty}× ${escapeHtml(it.name)}</span><span>${formatRs(it.price * it.qty)}</span></div>`).join('')}
            ${Number(order.discount || 0) > 0 ? `<div style="display:flex; justify-content:space-between; color:var(--open-text);"><span>Voucher${order.voucher_code ? ` (${escapeHtml(order.voucher_code)})` : ''}</span><span>- ${formatRs(order.discount)}</span></div>` : ''}
            ${Number(order.rider_tip || 0) > 0 ? `<div style="display:flex; justify-content:space-between; color:var(--crimson);"><span><i class="fa-solid fa-heart"></i> Tip to Rider</span><span>+ ${formatRs(order.rider_tip)}</span></div>` : ''}
          </div>
        </div>
      </div>
    </div>
  `;

  if (trackMap) {
    trackMap.remove();
    trackMap = null;
  }
}

function mountTrackedOrderMap(lat, lng, label) {
  const el = document.getElementById('trackLeafletMap');
  if (!el || typeof L === 'undefined') return;
  if (trackMap) {
    trackMap.remove();
    trackMap = null;
  }
  trackMap = L.map(el, {
    zoomControl: false,
    attributionControl: false,
    dragging: true,
    touchZoom: true,
    scrollWheelZoom: true,
    doubleClickZoom: true
  }).setView([lat, lng], 16);
  const { street } = createModernTileLayers();
  street.addTo(trackMap);

  trackMarker = L.marker([lat, lng], { icon: createKpPinIcon() }).addTo(trackMap);
}

function toggleTrackLocationEditor() {
  const box = document.getElementById('trackEditLocationBox');
  if (!box || !trackedOrder) return;
  const opening = box.classList.contains('hidden');
  box.classList.toggle('hidden', !opening);
  if (opening) {
    trackEditLat = trackedOrder.lat;
    trackEditLng = trackedOrder.lng;
    setTimeout(() => {
      const el = document.getElementById('trackEditMapEl');
      if (!el || typeof L === 'undefined') return;
      if (trackEditMap) { trackEditMap.remove(); trackEditMap = null; }
      trackEditMap = L.map(el, {
        zoomControl: false,
        attributionControl: false,
        dragging: true,
        touchZoom: true,
        scrollWheelZoom: true,
        doubleClickZoom: true
      }).setView([trackEditLat, trackEditLng], 16);
      const { street } = createModernTileLayers();
      street.addTo(trackEditMap);
      trackEditMarker = L.marker([trackEditLat, trackEditLng], { draggable: true, icon: createKpPinIcon() }).addTo(trackEditMap);
      trackEditMarker.on('dragend', async () => {
        const p = trackEditMarker.getLatLng();
        trackEditLat = Number(p.lat.toFixed(6));
        trackEditLng = Number(p.lng.toFixed(6));
        document.getElementById('teAddress').value = await reverseGeocodeNepal(trackEditLat, trackEditLng);
      });
      trackEditMap.on('click', async (ev) => {
        trackEditLat = Number(ev.latlng.lat.toFixed(6));
        trackEditLng = Number(ev.latlng.lng.toFixed(6));
        trackEditMarker.setLatLng([trackEditLat, trackEditLng]);
        document.getElementById('teAddress').value = await reverseGeocodeNepal(trackEditLat, trackEditLng);
      });
    }, 120);
  }
}

function useGpsForTrackUpdate() {
  if (!isGpsSecureOrigin() || !navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      trackEditLat = Number(pos.coords.latitude.toFixed(6));
      trackEditLng = Number(pos.coords.longitude.toFixed(6));
      if (trackEditMap && trackEditMarker) {
        trackEditMap.setView([trackEditLat, trackEditLng], 16);
        trackEditMarker.setLatLng([trackEditLat, trackEditLng]);
      }
      document.getElementById('teAddress').value = await reverseGeocodeNepal(trackEditLat, trackEditLng);
    },
    () => {},
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

async function saveUpdatedTrackLocation() {
  if (!trackedOrder) return;
  const address = document.getElementById('teAddress').value.trim();
  const landmark = document.getElementById('teLandmark').value.trim();
  const note = document.getElementById('teNote').value.trim();
  const verifyPhone = document.getElementById('teVerifyPhone')?.value.trim() || trackedOrder.customer_phone;

  try {
    const res = await callKhanteApi({
      action: 'update_order_location',
      order_code: trackedOrder.order_code,
      verify_phone: verifyPhone,
      location_address: address,
      lat: trackEditLat,
      lng: trackEditLng,
      landmark,
      location_note: note
    });
    trackedOrder = res.order;
    showToast('Your delivery location has been updated.', 'success', 'Delivery Address Updated');
    renderTrackedOrderResult();
  } catch (err) {
    showToast(err.message || 'Could not update location.', 'error', 'Address Update Failed');
  }
}

/* ==========================================================================
   7. CUSTOMER ACCOUNT VIEW
   ========================================================================== */
/* ==========================================================================
   7. CUSTOMER ACCOUNT, PROFILE SETTINGS, SAVED ADDRESSES & REWARD TIERS
   ========================================================================== */
function getUserPrefsLocal() {
  if (!currentUser) return {};
  return loadLocalJson(`kp_user_prefs_${currentUser.id}`, {});
}

function saveUserPrefsLocal(patch) {
  if (!currentUser) return;
  const cur = getUserPrefsLocal();
  saveLocalJson(`kp_user_prefs_${currentUser.id}`, { ...cur, ...patch });
}

function getCustomerAvatarUrl() {
  if (!currentUser) return '';
  // Supabase profile is the single cross-device source of truth once loaded
  if (currentProfile && typeof currentProfile.avatar_url === 'string') {
    return currentProfile.avatar_url;
  }
  const local = getUserPrefsLocal();
  if (local.avatar_removed) return '';
  return local.avatar_url || currentUser.user_metadata?.avatar_url || currentUser.user_metadata?.picture || '';
}

function getCustomerSavedAddresses() {
  if (!currentUser) return [];
  const local = getUserPrefsLocal();
  if (Array.isArray(currentProfile?.saved_addresses) && currentProfile.saved_addresses.length > 0) {
    return currentProfile.saved_addresses;
  }
  return Array.isArray(local.saved_addresses) ? local.saved_addresses : [];
}

function setAccountSubTab(tab) {
  if (!VALID_ACCOUNT_SUBTABS.includes(tab)) return;
  accountSubTab = tab;
  try { localStorage.setItem(ACCOUNT_SUBTAB_KEY, tab); } catch {}
  renderAccountView();
  if (currentUser && (tab === 'rewards' || tab === 'orders' || tab === 'profile')) {
    refreshCustomerProfileLive();
  }
}

async function handleCustomerAvatarUpload(input) {
  const file = input?.files?.[0];
  if (!file || !currentUser) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = async () => {
      const size = 240;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const minSide = Math.min(img.width, img.height);
      const sx = Math.floor((img.width - minSide) / 2);
      const sy = Math.floor((img.height - minSide) / 2);
      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);

      saveUserPrefsLocal({ avatar_url: dataUrl, avatar_removed: false });
      currentProfile = { ...(currentProfile || {}), id: currentUser.id, avatar_url: dataUrl };
      updateAuthUI();
      renderAccountView();

      const { data: savedProf, error } = await sb
        .from('profiles')
        .update({ avatar_url: dataUrl, updated_at: new Date().toISOString() })
        .eq('id', currentUser.id)
        .select('id, avatar_url')
        .maybeSingle();
      if (error) {
        console.warn('Could not save photo to server:', error.message);
      } else if (!savedProf) {
        await sb.from('profiles').upsert({
          id: currentUser.id,
          email: currentUser.email || null,
          full_name: currentUser.user_metadata?.full_name || currentUser.email?.split('@')[0] || 'Customer',
          avatar_url: dataUrl,
          updated_at: new Date().toISOString()
        });
      }
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
  if (input) input.value = '';
}

async function removeCustomerAvatar() {
  if (!currentUser) return;
  saveUserPrefsLocal({ avatar_url: '', avatar_removed: true });
  currentProfile = { ...(currentProfile || {}), id: currentUser.id, avatar_url: '' };
  updateAuthUI();
  renderAccountView();
  const { error } = await sb
    .from('profiles')
    .update({ avatar_url: '', updated_at: new Date().toISOString() })
    .eq('id', currentUser.id);
  if (error) console.warn('Could not remove photo on server:', error.message);
}

async function submitCustomerProfileEdit(e) {
  e.preventDefault();
  if (!currentUser) return;
  const fullName = document.getElementById('epFullName').value.trim();
  const phoneRaw = document.getElementById('epPhone').value.trim();
  const newEmail = document.getElementById('epEmail').value.trim().toLowerCase();

  if (!fullName || fullName.length < 2) return showToast('Enter your full name.', 'error');
  if (!isValidRealEmail(newEmail)) return showToast('Enter a valid email address.', 'error');
  let normPhone = '';
  if (phoneRaw) {
    normPhone = normalizeNepalPhoneClient(phoneRaw);
    if (!normPhone) return showToast('Enter a valid 10-digit Nepal phone number (e.g. 98XXXXXXXX).', 'error');
  }

  const btn = document.getElementById('epSaveBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Saving...'; }

  try {
    const res = await callKhanteApi({
      action: 'update_customer_profile',
      full_name: fullName,
      phone: normPhone,
      email: newEmail
    });

    if (res?.profile) {
      currentProfile = res.profile;
    } else {
      currentProfile = { ...(currentProfile || {}), full_name: fullName, phone: normPhone || null, email: newEmail };
    }
    if (res?.email) {
      currentUser = { ...currentUser, email: res.email };
    }

    // Refresh auth session so updated email/metadata stays synced immediately
    const { data: refreshed } = await sb.auth.refreshSession().catch(() => ({ data: null }));
    if (refreshed?.session?.user) {
      currentUser = refreshed.session.user;
    }

    updateAuthUI();
    renderAccountView();
    showToast(
      res?.email_changed
        ? `Profile & email (${newEmail}) updated successfully!`
        : 'Profile details updated successfully!',
      'success',
      'Profile Updated'
    );
  } catch (err) {
    showToast(err.message || 'Could not update profile.', 'error');
  } finally {
    const b = document.getElementById('epSaveBtn');
    if (b) { b.disabled = false; b.innerHTML = '<i class="fa-solid fa-check"></i> Save Changes'; }
  }
}

async function submitCustomerPasswordChange(e) {
  e.preventDefault();
  if (!currentUser) return;
  const oldPass = document.getElementById('cpOldPass')?.value || '';
  const p1 = document.getElementById('cpNewPass')?.value || '';
  const p2 = document.getElementById('cpConfirmPass')?.value || '';
  if (!oldPass) return showToast('Enter your current password first.', 'error');
  if (p1.length < 6) return showToast('New password must be at least 6 characters.', 'error');
  if (p1 !== p2) return showToast('New password and confirm password do not match.', 'error');
  if (p1 === oldPass) return showToast('New password must be different from your current password.', 'error');

  const idleHtml = '<i class="fa-solid fa-key"></i> Update Password';
  const normEmail = (currentUser.email || '').toLowerCase();
  const noticePre = document.getElementById('cpHoldNotice');
  if (noticePre && !noticePre.classList.contains('is-locked')) {
    noticePre.classList.add('hidden');
    noticePre.innerHTML = '';
  }

  const btn = document.getElementById('cpSaveBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Updating...'; }
  let isLockedHold = false;
  try {
    const res = await callKhanteApi({
      action: 'change_customer_password',
      current_password: oldPass,
      new_password: p1
    });

    kpClearPortalHold('pwchange', 'cpHoldNotice', 'cpSaveBtn', idleHtml);
    if (res?.session?.access_token && res?.session?.refresh_token) {
      await sb.auth.setSession({
        access_token: res.session.access_token,
        refresh_token: res.session.refresh_token
      }).catch(() => {});
    }

    ['cpOldPass', 'cpNewPass', 'cpConfirmPass'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    showToast('Your password has been updated.', 'success', 'Password Updated');
  } catch (err) {
    if (err?.data?.locked && (err?.data?.remaining_seconds || err?.data?.locked_until)) {
      isLockedHold = true;
      const ms = kpComputeHoldMs(err.data.remaining_seconds, err.data.locked_until);
      if (ms > Date.now()) {
        kpSetPortalHold('pwchange', normEmail, ms);
        kpStartHoldCountdown('pwchange', ms, 'cpHoldNotice', 'cpSaveBtn', idleHtml);
      }
    } else if (err?.data?.attempts_left !== undefined) {
      const notice = document.getElementById('cpHoldNotice');
      if (notice) {
        const left = Number(err.data.attempts_left);
        notice.classList.remove('hidden', 'is-locked');
        notice.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i><span>Incorrect current password. <strong>${left}</strong> attempt${left === 1 ? '' : 's'} remaining.</span>`;
      }
    }
    showToast(err.message || 'Could not update password.', 'error', isLockedHold ? 'Temporarily Paused' : 'Incorrect Password');
  } finally {
    const b = document.getElementById('cpSaveBtn');
    if (b && !isLockedHold) { b.disabled = false; b.innerHTML = idleHtml; }
  }
}

let tempAddrLat = null;
let tempAddrLng = null;

function captureGpsForNewSavedAddress() {
  if (!isGpsSecureOrigin() || !navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      tempAddrLat = Number(pos.coords.latitude.toFixed(6));
      tempAddrLng = Number(pos.coords.longitude.toFixed(6));
      const resolved = await reverseGeocodeNepal(tempAddrLat, tempAddrLng);
      const addrIn = document.getElementById('naAddress');
      if (addrIn) addrIn.value = resolved;
    },
    () => {},
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

async function persistSavedAddresses(list) {
  saveUserPrefsLocal({ saved_addresses: list });
  if (currentProfile) currentProfile.saved_addresses = list;
  await sb.from('profiles').update({ saved_addresses: list, updated_at: new Date().toISOString() }).eq('id', currentUser.id).then(() => {});
  renderAccountView();
}

async function submitAddNewSavedAddress(e) {
  e.preventDefault();
  if (!currentUser) return;
  const label = document.getElementById('naLabel').value.trim() || 'Home';
  const address = document.getElementById('naAddress').value.trim();
  const landmark = document.getElementById('naLandmark').value.trim();
  const note = document.getElementById('naNote').value.trim();
  if (!address) return showToast('Enter a delivery street address.', 'error');

  const existing = getCustomerSavedAddresses();
  const newItem = {
    id: `addr_${Date.now()}`,
    label,
    address,
    landmark,
    note,
    lat: tempAddrLat,
    lng: tempAddrLng,
    is_default: existing.length === 0
  };
  tempAddrLat = null;
  tempAddrLng = null;
  await persistSavedAddresses([newItem, ...existing]);
  showToast(`Saved "${label}" as a delivery address.`, 'success', 'Delivery Address Saved');
}

async function setDefaultSavedAddress(addrId) {
  const list = getCustomerSavedAddresses().map(a => ({ ...a, is_default: a.id === addrId }));
  await persistSavedAddresses(list);
  showToast('Your default delivery address has been set.', 'success', 'Default Address Set');
}

async function deleteSavedAddress(addrId) {
  const list = getCustomerSavedAddresses().filter(a => a.id !== addrId);
  await persistSavedAddresses(list);
}

/* ==========================================================================
   CELEBRATORY POPUPS (Reward Tier Milestone & Special Offers)
   ========================================================================== */
function checkAndCelebrateRewardTier() {
  if (!currentUser || !currentProfile) return;
  const pts = Number(currentProfile.reward_points || 0);
  const tierInfo = getCustomerRewardTier(pts, storeSettings);
  if (!tierInfo?.cfg?.enabled || !tierInfo?.current) return;
  // Celebrate when reaching Silver or any tier above the starter 0-pt tier
  if (Number(tierInfo.current.min || 0) <= 0) return;

  const storageKey = `kp_celebrated_tier_${currentUser.id}`;
  const prev = loadLocalJson(storageKey, { min: 0, name: '' });
  if (Number(prev?.min || 0) >= Number(tierInfo.current.min)) return;

  saveLocalJson(storageKey, { min: Number(tierInfo.current.min), name: tierInfo.current.name });
  showTierCelebrationModal(tierInfo, pts);
}

function showTierCelebrationModal(tierInfo, pts) {
  const body = document.getElementById('kpCelebrateBody');
  if (!body || !tierInfo?.current) return;
  const t = tierInfo.current;
  const next = tierInfo.next;
  body.innerHTML = `
    <div class="celebrate-card celebrate-tier">
      <button type="button" class="close-btn celebrate-close" onclick="closeModal('kpCelebrateModal')" aria-label="Close">
        <i class="fa-solid fa-xmark"></i>
      </button>
      <div class="celebrate-confetti" aria-hidden="true">
        <span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span>
      </div>
      <div class="celebrate-badge celebrate-badge-img">
        ${renderRewardTierBadge(t, 'xl')}
      </div>
      <div class="celebrate-kicker"><i class="fa-solid fa-star"></i> MILESTONE UNLOCKED</div>
      <h3 class="celebrate-title">CONGRATULATIONS!</h3>
      <p class="celebrate-sub">
        You have reached <strong style="color:${escapeHtml(t.color)};">${escapeHtml(t.name)} Level</strong> with <strong>${formatPoints(pts)} Reward Points</strong>!
      </p>
      <div class="celebrate-perk-box">
        <div class="celebrate-perk-title"><i class="fa-solid fa-gift"></i> Your Unlocked Benefit</div>
        <div class="celebrate-perk-val">${escapeHtml(t.perk)}</div>
        ${t.discount_pct > 0 ? `<div class="celebrate-perk-pill">${t.discount_pct}% Instant Discount${t.free_delivery ? ' + Free Delivery' : ''}</div>` : ''}
      </div>
      ${next ? `<div class="celebrate-next">Earn <strong>${formatPoints(tierInfo.ptsToNext)} more pts</strong> to unlock <strong>${escapeHtml(next.name)}</strong>!</div>` : `<div class="celebrate-next">You have reached our highest VIP Loyalty Tier!</div>`}
      <div class="celebrate-actions">
        <button type="button" class="btn btn-primary btn-block" onclick="closeModal('kpCelebrateModal')">
          <i class="fa-solid fa-champagne-glasses"></i> Awesome!
        </button>
        <button type="button" class="btn btn-outline btn-sm btn-block" onclick="closeModal('kpCelebrateModal'); openAccountTab('rewards');">
          <i class="fa-solid fa-award"></i> View My Rewards
        </button>
      </div>
    </div>
  `;
  openModal('kpCelebrateModal');
}

function showOffersCelebrationModal() {
  const body = document.getElementById('kpCelebrateBody');
  if (!body) return;
  const offerItems = menuItems
    .filter(m => m.available && getOfferPercent(m) > 0)
    .sort((a, b) => getOfferPercent(b) - getOfferPercent(a));
  if (offerItems.length === 0) return;

  const maxPct = getOfferPercent(offerItems[0]);
  const topDeals = offerItems.slice(0, 3);
  body.innerHTML = `
    <div class="celebrate-card celebrate-offer">
      <button type="button" class="close-btn celebrate-close" onclick="closeModal('kpCelebrateModal')" aria-label="Close">
        <i class="fa-solid fa-xmark"></i>
      </button>
      <div class="celebrate-confetti" aria-hidden="true">
        <span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span>
      </div>
      <div class="celebrate-badge" style="background-color:var(--crimson);">
        <i class="fa-solid fa-tags"></i>
      </div>
      <div class="celebrate-kicker"><i class="fa-solid fa-fire"></i> LIMITED TIME DEALS</div>
      <h3 class="celebrate-title">GREAT OFFERS LIVE!</h3>
      <p class="celebrate-sub">
        Save up to <strong>${maxPct}% OFF</strong> across <strong>${offerItems.length} item${offerItems.length > 1 ? 's' : ''}</strong> right now.
      </p>
      <div class="celebrate-deals-list">
        ${topDeals.map(item => {
          const eff = getEffectivePrice(item);
          const pct = getOfferPercent(item);
          return `
            <div class="celebrate-deal-row">
              <img src="${escapeHtml(resolveMenuImage(item))}" alt="" class="celebrate-deal-img" />
              <div class="celebrate-deal-info">
                <strong>${escapeHtml(item.name)}</strong>
                <div>
                  <span class="celebrate-deal-price">${formatRs(eff)}</span>
                  <span class="price-old">${formatRs(item.price)}</span>
                </div>
              </div>
              <span class="offer-pill">-${pct}%</span>
            </div>
          `;
        }).join('')}
      </div>
      <div class="celebrate-actions">
        <button type="button" class="btn btn-primary btn-block" onclick="closeModal('kpCelebrateModal'); document.getElementById('menuCatalog')?.scrollIntoView({behavior:'smooth'});">
          <i class="fa-solid fa-bag-shopping"></i> Explore All ${offerItems.length} Offer${offerItems.length > 1 ? 's' : ''}
        </button>
      </div>
    </div>
  `;
  openModal('kpCelebrateModal');
}

function renderAccountView() {
  const wrap = document.getElementById('accountContent');
  if (!wrap) return;

  if (!currentUser) {
    wrap.innerHTML = `
      <div class="acct-gate-clean">
        <div class="acct-gate-crest">
          <img src="assets/logo.jpg" alt="Khante Pinte" />
        </div>
        <h2 class="acct-gate-title">Sign in to your account</h2>
        <p class="acct-gate-sub">Save delivery addresses, track orders, and earn reward points on every meal.</p>
        <div class="acct-gate-actions">
          <button class="btn btn-primary btn-block" onclick="openAuthModal(false)">Sign In / Create Account</button>
          <button class="btn btn-ghost btn-block" onclick="switchCustomerView('menu')">Browse Menu</button>
        </div>
      </div>
    `;
    return;
  }

  const displayName = currentProfile?.full_name || currentUser.user_metadata?.full_name || currentUser.email || 'Member';
  const avatarUrl = getCustomerAvatarUrl();
  const savedAddrs = getCustomerSavedAddresses();
  const ptsBalance = Number(currentProfile?.reward_points || 0);
  const tierInfo = getCustomerRewardTier(ptsBalance, storeSettings);
  const rCfg = tierInfo.cfg;
  const isDark = getEffectiveTheme() === 'dark';
  const defaultAddr = (savedAddrs.find(a => a.is_default) || savedAddrs[0])?.address || 'Not saved yet';

  const navItems = [
    { id: 'profile',   icon: 'fa-regular fa-user',       label: 'Overview' },
    { id: 'edit',      icon: 'fa-solid fa-pen',          label: 'Edit' },
    { id: 'password',  icon: 'fa-solid fa-key',          label: 'Password' },
    { id: 'orders',    icon: 'fa-solid fa-receipt',      label: `Orders (${userOrders.length})` },
    { id: 'addresses', icon: 'fa-solid fa-location-dot', label: `Addresses (${savedAddrs.length})` },
    { id: 'rewards',   icon: 'fa-solid fa-award',        label: 'Rewards' }
  ];

  // V3 Clean Delivery App Profile Layout (Matches Your Profile design with maroon accents)
  if (getActiveCustomerUiMode() === 'v3' && accountSubTab === 'profile') {
    const hr = new Date().getHours();
    const greet = hr < 12 ? 'Good Morning,' : hr < 17 ? 'Good Afternoon,' : 'Good Evening,';
    wrap.innerHTML = `
      <div class="v3-prof-shell">
        <div class="v3-prof-topbar">
          <button type="button" class="v3-back-sq" onclick="switchCustomerView('menu')" aria-label="Back to Menu">
            <i class="fa-solid fa-chevron-left"></i>
          </button>
          <h2>Your Profile</h2>
        </div>

        <div class="v3-prof-card">
          <div class="v3-prof-user-row">
            <div class="v3-prof-av">
              ${avatarUrl
                ? `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(displayName)}" />`
                : `<span>${getInitials(displayName)}</span>`
              }
            </div>
            <div class="v3-prof-user-meta">
              <span class="v3-prof-greet">${greet}</span>
              <strong>${escapeHtml(displayName)}</strong>
              <span class="v3-prof-mail"><i class="fa-regular fa-envelope"></i> ${escapeHtml(currentUser.email || '')}</span>
            </div>
            <button type="button" class="v3-prof-view-link" onclick="setAccountSubTab('edit')">View Profile <i class="fa-solid fa-chevron-right"></i></button>
          </div>

          <div class="v3-prof-stats">
            <div class="v3-prof-stat" onclick="setAccountSubTab('orders')">
              <span class="v3-ps-lbl"><i class="fa-solid fa-bag-shopping" style="color:var(--crimson);"></i> ORDERS</span>
              <strong style="color:var(--crimson);">${userOrders.length}</strong>
            </div>
            <div class="v3-prof-stat" onclick="setAccountSubTab('rewards')">
              <span class="v3-ps-lbl"><i class="fa-solid fa-tag" style="color:#d97706;"></i> LOYALTY DISCOUNT</span>
              <strong style="color:#d97706;">${tierInfo.current.discount_pct}% off</strong>
            </div>
            <div class="v3-prof-stat" onclick="setAccountSubTab('rewards')">
              <span class="v3-ps-lbl"><i class="fa-solid fa-star" style="color:#eab308;"></i> POINTS</span>
              <strong>${formatPoints(ptsBalance)}</strong>
            </div>
          </div>
        </div>

        <div class="v3-prof-group-card">
          <div class="v3-prof-group-title">Account</div>
          <button type="button" class="v3-prof-row" onclick="setAccountSubTab('addresses')">
            <span><i class="fa-solid fa-location-dot"></i> Saved Address</span>
            <span class="v3-prof-row-r">${savedAddrs.length > 0 ? `${savedAddrs.length} saved` : 'Add'} <i class="fa-solid fa-chevron-right"></i></span>
          </button>
          <button type="button" class="v3-prof-row" onclick="setAccountSubTab('orders')">
            <span><i class="fa-regular fa-clock"></i> Order History</span>
            <span class="v3-prof-row-r">${userOrders.length} <i class="fa-solid fa-chevron-right"></i></span>
          </button>
          <button type="button" class="v3-prof-row" onclick="setAccountSubTab('password')">
            <span><i class="fa-solid fa-key"></i> Password &amp; Security</span>
            <span class="v3-prof-row-r"><i class="fa-solid fa-chevron-right"></i></span>
          </button>
        </div>

        <div class="v3-prof-group-card">
          <div class="v3-prof-group-title">Rewards</div>
          <button type="button" class="v3-prof-row" onclick="setAccountSubTab('rewards')">
            <span><i class="fa-solid fa-award"></i> Active Loyalty (${escapeHtml(tierInfo.current.name)})</span>
            <span class="v3-prof-row-r">${formatPoints(ptsBalance)} pts <i class="fa-solid fa-chevron-right"></i></span>
          </button>
          <button type="button" class="v3-prof-row" onclick="switchCustomerView('track')">
            <span><i class="fa-solid fa-motorcycle"></i> Track Active Order</span>
            <span class="v3-prof-row-r"><i class="fa-solid fa-chevron-right"></i></span>
          </button>
        </div>

        <div class="v3-prof-group-card">
          <div class="v3-prof-group-title">More</div>
          <button type="button" class="v3-prof-row" onclick="openModal('supportModal')">
            <span><i class="fa-solid fa-headset"></i> Support &amp; Contact</span>
            <span class="v3-prof-row-r"><i class="fa-solid fa-chevron-right"></i></span>
          </button>
          <button type="button" class="v3-prof-row" onclick="toggleThemeMode(); renderAccountView();">
            <span><i class="fa-solid ${isDark ? 'fa-sun' : 'fa-moon'}"></i> Appearance</span>
            <span class="v3-prof-row-r">${isDark ? 'Dark' : 'Light'} <i class="fa-solid fa-chevron-right"></i></span>
          </button>
          <button type="button" class="v3-prof-row danger" onclick="logoutCustomer()">
            <span><i class="fa-solid fa-right-from-bracket"></i> Sign Out</span>
            <span class="v3-prof-row-r"><i class="fa-solid fa-chevron-right"></i></span>
          </button>
        </div>
      </div>
    `;
    return;
  }

  wrap.innerHTML = `
    <div class="acct-shell">
      <!-- Compact Sleek Profile Header -->
      <div class="acct-hero-card">
        <div class="acct-hero-left">
          <div class="account-avatar-wrap">
            ${avatarUrl
              ? `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(displayName)}" class="account-avatar-img" />`
              : `<div class="avatar-circle" style="width:56px; height:56px; font-size:1.1rem; border:2px solid var(--crimson);">${getInitials(displayName)}</div>`
            }
            <label class="account-avatar-upload" title="Choose Profile Photo">
              <i class="fa-solid fa-camera"></i>
              <input type="file" accept="image/*" style="display:none;" onchange="handleCustomerAvatarUpload(this)" />
            </label>
          </div>
          <div class="acct-hero-info">
            <h2 class="acct-user-name">${escapeHtml(displayName)}</h2>
            <p class="acct-user-meta">${escapeHtml(currentUser.email || '')}</p>
            <div class="acct-tier-row">
              <span class="tier-badge-pill" style="color:${escapeHtml(tierInfo.current.color)};">
                ${renderRewardTierBadge(tierInfo.current, 'xs')}
                <span>${escapeHtml(tierInfo.current.name)}</span>
              </span>
              ${tierInfo.current.discount_pct > 0 ? `<span class="acct-perk-line"><i class="fa-solid fa-tag"></i> ${tierInfo.current.discount_pct}% Off</span>` : ''}
            </div>
          </div>
        </div>
        <div class="acct-hero-actions">
          <button type="button" class="acct-icon-act" onclick="toggleThemeMode(); renderAccountView();" title="${isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}" aria-label="Toggle theme">
            <i class="fa-solid ${isDark ? 'fa-sun' : 'fa-moon'}"></i>
          </button>
          <button type="button" class="acct-icon-act danger" onclick="logoutCustomer()" title="Sign Out" aria-label="Sign Out">
            <i class="fa-solid fa-right-from-bracket"></i>
          </button>
        </div>
      </div>

      <!-- Clean Horizontal Account Tabs -->
      <div class="acct-sub-nav" role="tablist">
        ${navItems.map(n => `
          <button type="button" data-acct-tab="${n.id}" aria-selected="${accountSubTab === n.id ? 'true' : 'false'}" class="acct-nav-pill ${accountSubTab === n.id ? 'active' : ''}" onclick="setAccountSubTab('${n.id}')">
            <i class="${n.icon}"></i>
            <span>${n.label}</span>
          </button>
        `).join('')}
      </div>

      <!-- TAB 1: COMPACT PROFILE OVERVIEW (Zero Redundant Big Cards) -->
      ${accountSubTab === 'profile' ? `
        <div class="acct-stat-strip">
          <button type="button" class="acct-stat-cell" onclick="setAccountSubTab('rewards')">
            <strong style="color:var(--open-text);">${formatPoints(ptsBalance)}</strong>
            <span>Points</span>
          </button>
          <button type="button" class="acct-stat-cell" onclick="setAccountSubTab('orders')">
            <strong>${userOrders.length}</strong>
            <span>Orders</span>
          </button>
          <button type="button" class="acct-stat-cell" onclick="setAccountSubTab('addresses')">
            <strong>${savedAddrs.length}</strong>
            <span>Addresses</span>
          </button>
        </div>

        <div class="acct-info-list">
          <div class="acct-info-row">
            <span class="acct-info-k"><i class="fa-solid fa-phone"></i> Phone</span>
            <strong class="acct-info-v">${escapeHtml(currentProfile?.phone || 'Not set')}</strong>
          </div>
          <div class="acct-info-row">
            <span class="acct-info-k"><i class="fa-solid fa-location-dot"></i> Address</span>
            <strong class="acct-info-v">${escapeHtml(defaultAddr)}</strong>
          </div>
          <div class="acct-info-row clickable" onclick="setAccountSubTab('edit')">
            <span class="acct-info-k"><i class="fa-solid fa-user-pen"></i> Edit Profile &amp; Photo</span>
            <i class="fa-solid fa-chevron-right hm-item-arrow"></i>
          </div>
          <div class="acct-info-row clickable" onclick="setAccountSubTab('rewards')">
            <span class="acct-info-k"><i class="fa-solid fa-award"></i> Loyalty Tiers &amp; Perks</span>
            <i class="fa-solid fa-chevron-right hm-item-arrow"></i>
          </div>
        </div>

      <!-- TAB 2: EDIT PROFILE (PHOTO, NAME, PHONE, EMAIL IN ONE COMPACT CARD) -->
      ` : accountSubTab === 'edit' ? `
        <div class="acct-card">
          <div class="acct-photo-row" style="padding-bottom:14px; margin-bottom:14px; border-bottom:1px solid var(--border);">
            ${avatarUrl
              ? `<img src="${escapeHtml(avatarUrl)}" alt="" class="account-avatar-img" />`
              : `<div class="avatar-circle" style="width:56px; height:56px; font-size:1.1rem; border:2px solid var(--crimson);">${getInitials(displayName)}</div>`
            }
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <label class="btn btn-primary btn-sm" style="cursor:pointer;">
                <i class="fa-solid fa-camera"></i> ${avatarUrl ? 'Change Photo' : 'Add Photo'}
                <input type="file" accept="image/*" style="display:none;" onchange="handleCustomerAvatarUpload(this)" />
              </label>
              ${avatarUrl ? `
                <button type="button" class="btn btn-outline btn-sm" onclick="removeCustomerAvatar()">
                  <i class="fa-solid fa-trash"></i> Remove
                </button>
              ` : ''}
            </div>
          </div>

          <form onsubmit="submitCustomerProfileEdit(event)" class="form-grid">
            <div class="form-grid two-col">
              <div class="form-group">
                <label class="form-label">Full Name <span class="req">*</span></label>
                <input type="text" id="epFullName" class="form-input" value="${escapeHtml(displayName)}" required />
              </div>
              <div class="form-group">
                <label class="form-label">Phone Number</label>
                <input type="tel" id="epPhone" class="form-input" value="${escapeHtml(currentProfile?.phone || '')}" placeholder="98XXXXXXXX" />
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Email Address <span class="req">*</span></label>
              <input type="email" id="epEmail" class="form-input" value="${escapeHtml(currentUser.email || '')}" required />
            </div>
            <button type="submit" id="epSaveBtn" class="btn btn-primary"><i class="fa-solid fa-check"></i> Save Changes</button>
          </form>
        </div>

      <!-- TAB 3: CHANGE PASSWORD -->
      ` : accountSubTab === 'password' ? `
        <div class="acct-card">
          <form onsubmit="submitCustomerPasswordChange(event)" class="form-grid" style="max-width:440px;">
            <div class="form-group">
              <label class="form-label">Current Password <span class="req">*</span></label>
              <div class="pw-input-wrap">
                <input type="password" id="cpOldPass" class="form-input" placeholder="Enter current password" autocomplete="current-password" required />
                <button type="button" class="pw-eye-btn" onmousedown="event.preventDefault()" onclick="kpTogglePasswordVisibility('cpOldPass', this)" title="Show password" aria-label="Show password" aria-pressed="false">${KP_EYE_SHOW_SVG}</button>
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">New Password <span class="req">*</span></label>
              <div class="pw-input-wrap">
                <input type="password" id="cpNewPass" class="form-input" placeholder="Minimum 6 characters" minlength="6" autocomplete="new-password" required />
                <button type="button" class="pw-eye-btn" onmousedown="event.preventDefault()" onclick="kpTogglePasswordVisibility('cpNewPass', this)" title="Show password" aria-label="Show password" aria-pressed="false">${KP_EYE_SHOW_SVG}</button>
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Confirm New Password <span class="req">*</span></label>
              <div class="pw-input-wrap">
                <input type="password" id="cpConfirmPass" class="form-input" placeholder="Re-enter new password" minlength="6" autocomplete="new-password" required />
                <button type="button" class="pw-eye-btn" onmousedown="event.preventDefault()" onclick="kpTogglePasswordVisibility('cpConfirmPass', this)" title="Show password" aria-label="Show password" aria-pressed="false">${KP_EYE_SHOW_SVG}</button>
              </div>
            </div>
            <div id="cpHoldNotice" class="auth-hold-notice hidden" role="alert"></div>
            <button type="submit" id="cpSaveBtn" class="btn btn-primary"><i class="fa-solid fa-key"></i> Update Password</button>
            <button type="button" class="toggle-link" onclick="openForgotPasswordModal(currentUser?.email || '')"><i class="fa-solid fa-circle-question"></i> Forgot password?</button>
          </form>
        </div>

      <!-- TAB 4: ORDER HISTORY -->
      ` : accountSubTab === 'orders' ? `
        ${userOrders.length === 0
          ? `<div class="empty-state"><i class="fa-solid fa-receipt"></i>No orders yet.</div>`
          : userOrders.map(o => `
              <div class="order-card">
                <div class="order-head">
                  <div>
                    ${renderDailyOrderBadge(o)}
                    <strong style="margin-left:${getOrderDailyNumber(o) ? '4px' : '0'};">${escapeHtml(o.order_code)}</strong> <span class="status-pill status-${o.status}" style="margin-left:6px;">${o.status.replace(/_/g, ' ')}</span>
                    ${Number(o.reward_points_earned || 0) > 0 ? `
                      <span class="pay-verify-pill ${o.status === 'delivered' ? 'verified' : 'pending'}" style="margin-left:6px;">
                        <i class="fa-solid fa-award"></i> +${formatPoints(o.reward_points_earned)} pts
                      </span>
                    ` : ''}
                    <div style="font-size:0.74rem; color:var(--text-muted); margin-top:2px;">${formatOrderTime(o.created_at)} • ${escapeHtml(o.location_address)}</div>
                  </div>
                  <div class="order-head-actions">
                    <strong style="color:var(--crimson);">${formatRs(o.total)}</strong>
                    ${o.status === 'delivered' && !o.review_rating
                      ? `<button type="button" class="btn btn-primary btn-sm" onclick="openOrderReviewModal('${escapeHtml(o.order_code)}')"><i class="fa-regular fa-star"></i> Rate</button>`
                      : ''}
                    <button class="btn btn-outline btn-sm" onclick="fetchTrackedOrder('${escapeHtml(o.order_code)}'); switchCustomerView('track');"><i class="fa-solid fa-location-dot"></i> Track</button>
                  </div>
                </div>
                <div style="font-size:0.8rem; color:var(--text-secondary);">${(o.items || []).map(i => `${i.qty}× ${escapeHtml(i.name)}`).join(', ')}</div>
                ${o.status === 'cancelled' && o.cancel_reason ? `
                  <div class="order-inline-cancel"><i class="fa-solid fa-circle-info"></i> <strong>Cancellation Note:</strong> ${escapeHtml(o.cancel_reason)}</div>
                ` : ''}
                ${o.review_rating ? `
                  <div class="order-review-summary">
                    <div class="order-review-summary-top">
                      ${renderReviewStarsHtml(o.review_rating)}
                      <span class="review-score-text">${o.review_rating}/5</span>
                    </div>
                    ${Array.isArray(o.review_tags) && o.review_tags.length ? `<div class="review-tags-row">${o.review_tags.map(t => `<span class="review-tag-pill">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
                    ${o.review_note ? `<div class="review-note-quote">"${escapeHtml(o.review_note)}"</div>` : ''}
                  </div>
                ` : ''}
              </div>
            `).join('')
        }

      <!-- TAB 5: MY ADDRESSES -->
      ` : accountSubTab === 'addresses' ? `
        <div class="form-grid two-col">
          <div class="acct-card" style="margin:0;">
            <div class="acct-card-title"><i class="fa-solid fa-plus-circle"></i> Add Address</div>
            <form onsubmit="submitAddNewSavedAddress(event)" class="form-grid">
              <div class="form-group">
                <label class="form-label">Label <span class="req">*</span></label>
                <input type="text" id="naLabel" class="form-input" placeholder="Home, Work..." value="Home" required />
              </div>
              <div class="form-group">
                <label class="form-label">
                  <span>Street / Tole <span class="req">*</span></span>
                  <button type="button" class="btn btn-ghost btn-sm" style="min-height:24px; padding:2px 8px; font-size:0.72rem;" onclick="captureGpsForNewSavedAddress()">
                    <i class="fa-solid fa-location-crosshairs"></i> GPS
                  </button>
                </label>
                <input type="text" id="naAddress" class="form-input" placeholder="e.g. Tankisinuwari Chowk" required />
              </div>
              <div class="form-group">
                <label class="form-label">Landmark</label>
                <input type="text" id="naLandmark" class="form-input" placeholder="Opposite temple, gate..." />
              </div>
              <div class="form-group">
                <label class="form-label">Note</label>
                <input type="text" id="naNote" class="form-input" placeholder="Call on arrival..." />
              </div>
              <button type="submit" class="btn btn-primary btn-block"><i class="fa-solid fa-bookmark"></i> Save Address</button>
            </form>
          </div>

          <div style="display:flex; flex-direction:column; gap:10px;">
            ${savedAddrs.length === 0
              ? `<div class="empty-state"><i class="fa-solid fa-house"></i>No saved addresses yet.</div>`
              : savedAddrs.map(a => `
                  <div class="saved-addr-card">
                    <div>
                      <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:4px;">
                        <span class="saved-addr-label"><i class="fa-solid ${a.label.toLowerCase().includes('work') ? 'fa-briefcase' : 'fa-house'}"></i> ${escapeHtml(a.label)}</span>
                        ${a.is_default ? `<span class="pay-verify-pill verified"><i class="fa-solid fa-circle-check"></i> Default</span>` : ''}
                      </div>
                      <div style="font-weight:700; font-size:0.86rem;">${escapeHtml(a.address)}</div>
                      ${(a.landmark || a.note) ? `<div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">${escapeHtml(a.landmark || '')} ${a.note ? `• ${escapeHtml(a.note)}` : ''}</div>` : ''}
                    </div>
                    <div class="saved-addr-actions">
                      ${!a.is_default ? `<button type="button" class="btn btn-outline btn-sm" onclick="setDefaultSavedAddress('${escapeHtml(a.id)}')"><i class="fa-solid fa-check"></i> Default</button>` : ''}
                      <button type="button" class="btn btn-danger btn-sm" onclick="deleteSavedAddress('${escapeHtml(a.id)}')" title="Delete"><i class="fa-solid fa-trash"></i></button>
                    </div>
                  </div>
                `).join('')
            }
          </div>
        </div>

      <!-- TAB 6: COMPACT REWARD POINTS & LOYALTY LEVELS -->
      ` : `
        <div class="reward-banner">
          <div class="reward-banner-emblem">
            ${renderRewardTierBadge(tierInfo.current, 'lg')}
          </div>
          <div style="flex:1; min-width:190px;">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
              <span class="tier-badge-pill" style="color:${escapeHtml(tierInfo.current.color)};">
                ${renderRewardTierBadge(tierInfo.current, 'xs')} ${escapeHtml(tierInfo.current.name)}
              </span>
              <span style="font-size:0.74rem; color:var(--open-text); font-weight:700;">
                Worth ${formatRs(Math.floor(ptsBalance) * rCfg.pointValue)}
              </span>
            </div>
            <div class="reward-points-val">${formatPoints(ptsBalance)} <span style="font-size:0.86rem; font-family:var(--font-sans); font-weight:600; color:var(--text-muted);">pts</span></div>
            <div class="bar-track" style="margin:6px 0; height:7px;">
              <div class="bar-fill" style="width:${tierInfo.progressPct}%; background-color:${escapeHtml(tierInfo.current.color)};"></div>
            </div>
            <div style="font-size:0.74rem; color:var(--text-muted);">
              ${tierInfo.next ? `${formatPoints(tierInfo.ptsToNext)} pts to ${escapeHtml(tierInfo.next.name)}` : 'Top Tier Unlocked'} · Rs. ${rCfg.spendPerPoint} = ${formatPoints(rCfg.pointsPerSpend)} pt · 1 pt = ${formatRs(rCfg.pointValue)}
            </div>
          </div>
        </div>

        <div class="tier-grid">
          ${tierInfo.tiers.map((t, idx) => {
            const isCurrent = idx === tierInfo.currentIdx;
            const isUnlocked = ptsBalance >= t.min;
            const rangeText = idx === tierInfo.tiers.length - 1 ? `${t.min}+ pts` : `${t.min}–${t.max} pts`;
            return `
              <div class="tier-row-card ${isCurrent ? 'current' : (isUnlocked ? 'unlocked' : '')}">
                <div style="display:flex; align-items:center; gap:10px; min-width:0;">
                  <div class="tier-badge-slot ${isUnlocked ? '' : 'is-locked'}">
                    ${renderRewardTierBadge(t, 'md')}
                  </div>
                  <div style="min-width:0;">
                    <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                      <strong>${escapeHtml(t.name)}</strong>
                      <span style="font-size:0.72rem; color:var(--text-muted); font-weight:600;">${rangeText}</span>
                    </div>
                    <div style="font-size:0.74rem; color:var(--text-secondary); margin-top:1px;">
                      ${escapeHtml(t.perk)}${t.discount_pct > 0 ? ` · ${t.discount_pct}% Off` : ''}${t.free_delivery ? ' · Free Delivery' : ''}
                    </div>
                  </div>
                </div>
                <span class="pay-verify-pill ${isCurrent || isUnlocked ? 'verified' : 'pending'}">
                  <i class="fa-solid ${isCurrent ? 'fa-circle-check' : (isUnlocked ? 'fa-check' : 'fa-lock')}"></i>
                  ${isCurrent ? 'Current' : (isUnlocked ? 'Unlocked' : `${t.min} pts`)}
                </span>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </div>
  `;
  if (accountSubTab === 'password') {
    kpRestorePortalHold('pwchange', currentUser?.email || '', 'cpHoldNotice', 'cpSaveBtn', '<i class="fa-solid fa-key"></i> Update Password');
  }
}

async function handlePaymentReturnCallback() {
  const params = new URLSearchParams(window.location.search);
  const payStatus = (params.get('pay_status') || '').toLowerCase();
  const orderCode = (params.get('order') || '').trim().toUpperCase();
  if (!payStatus || !orderCode) return;

  // Clean URL query params immediately so refresh won't re-trigger
  const cleanUrl = window.location.origin + window.location.pathname;
  window.history.replaceState({}, document.title, cleanUrl);

  if (payStatus === 'failed') {
    showToast(`Payment was cancelled or failed for ${orderCode}.`, 'error');
    switchCustomerView('track');
    await fetchTrackedOrder(orderCode);
    return;
  }

  if (['esewa', 'khalti', 'fonepay', 'success'].includes(payStatus)) {
    showToast(`Verifying payment for ${orderCode}...`, 'info');
    try {
      const payload = {
        action: 'verify_payment',
        provider: payStatus === 'success' ? 'esewa' : payStatus,
        order_code: orderCode,
        data: params.get('data') || '',
        pidx: params.get('pidx') || '',
        PRN: params.get('PRN') || '',
        BID: params.get('BID') || '',
        UID: params.get('UID') || '',
        PS: params.get('PS') || '',
        RC: params.get('RC') || '',
        BC: params.get('BC') || '',
        INI: params.get('INI') || '',
        P_AMT: params.get('P_AMT') || '',
        R_AMT: params.get('R_AMT') || '',
        DV: params.get('DV') || ''
      };
      const res = await callKhanteApi(payload);
      if (res.verified) {
        showToast(`Payment verified for ${orderCode} (Ref #${res.ref_id || 'OK'})!`, 'success');
      } else {
        showToast(`Could not verify payment for ${orderCode}.`, 'error');
      }
    } catch (err) {
      showToast(err.message || 'Payment verification failed.', 'error');
    }
    switchCustomerView('track');
    await fetchTrackedOrder(orderCode);
  }
}

/* ==========================================================================
   CUSTOMER POST-DELIVERY ORDER REVIEW SYSTEM (Stars + Quick Tags + Optional Note)
   ========================================================================== */
const REVIEW_QUICK_TAGS = ['Hot & Fresh', 'Fast Delivery', 'Great Taste', 'Polite Rider', 'Good Packaging'];
let activeReviewRating = 0;
let activeReviewTags = new Set();
let activeReviewOrderCode = '';

function renderInlineOrderReviewCard(order) {
  if (order.review_rating) {
    const tags = Array.isArray(order.review_tags) ? order.review_tags : [];
    return `
      <div class="review-box review-box-done">
        <div class="review-box-head">
          <div>
            <strong><i class="fa-solid fa-circle-check" style="color:var(--open);"></i> Thank you for your review!</strong>
            <div style="font-size:0.74rem; color:var(--text-muted); margin-top:2px;">Your feedback helps Khante Pinte &amp; our riders serve you better.</div>
          </div>
          <div style="display:flex; align-items:center; gap:6px;">
            ${renderReviewStarsHtml(order.review_rating)}
            <strong style="font-size:0.84rem;">${order.review_rating}/5</strong>
          </div>
        </div>
        ${tags.length ? `<div class="review-tags-row">${tags.map(t => `<span class="review-tag-pill">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
        ${order.review_note ? `<div class="review-note-quote">"${escapeHtml(order.review_note)}"</div>` : ''}
      </div>
    `;
  }

  activeReviewOrderCode = order.order_code;
  activeReviewRating = activeReviewRating || 5;
  return `
    <div class="review-box">
      <div class="review-box-head">
        <div>
          <strong><i class="fa-solid fa-star" style="color:#d97706;"></i> Rate Your Delivered Order</strong>
          <div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">How was the food &amp; delivery experience? Add an optional note if you'd like.</div>
        </div>
      </div>

      <div class="review-star-picker" id="inlineReviewStars" role="radiogroup" aria-label="Order Rating">
        ${[1, 2, 3, 4, 5].map(n => `
          <button type="button" class="review-star-btn ${n <= activeReviewRating ? 'active' : ''}" onclick="setReviewRating(${n}, 'inline')" aria-label="${n} stars">
            <i class="${n <= activeReviewRating ? 'fa-solid' : 'fa-regular'} fa-star"></i>
          </button>
        `).join('')}
        <span class="review-rating-caption" id="inlineReviewCaption">${getRatingCaption(activeReviewRating)}</span>
      </div>

      <div class="review-tags-picker" id="inlineReviewTags">
        ${REVIEW_QUICK_TAGS.map(t => `
          <button type="button" class="chip ${activeReviewTags.has(t) ? 'active' : ''}" onclick="toggleReviewTag('${escapeHtml(t)}', this)">${escapeHtml(t)}</button>
        `).join('')}
      </div>

      <textarea id="inlineReviewNote" class="form-textarea" rows="2" maxlength="500" placeholder="Optional note (e.g. Momo was piping hot, rider arrived right on time)..."></textarea>
      ${!currentUser ? `<input type="tel" id="inlineReviewPhone" class="form-input" value="${escapeHtml(order.customer_phone || '')}" placeholder="Confirm order phone number" />` : ''}

      <button type="button" id="inlineReviewSubmitBtn" class="btn btn-primary btn-sm" onclick="submitOrderReview('${escapeHtml(order.order_code)}', 'inline')">
        <i class="fa-solid fa-paper-plane"></i> Submit Review
      </button>
    </div>
  `;
}

function getRatingCaption(n) {
  const map = { 1: 'Poor', 2: 'Fair', 3: 'Good', 4: 'Very Good', 5: 'Excellent!' };
  return map[n] || 'Select rating';
}

function setReviewRating(num, scope) {
  activeReviewRating = num;
  const wrap = document.getElementById(scope === 'modal' ? 'modalReviewStars' : 'inlineReviewStars');
  const cap = document.getElementById(scope === 'modal' ? 'modalReviewCaption' : 'inlineReviewCaption');
  if (wrap) {
    wrap.querySelectorAll('.review-star-btn').forEach((btn, idx) => {
      const active = (idx + 1) <= num;
      btn.classList.toggle('active', active);
      const ic = btn.querySelector('i');
      if (ic) ic.className = `${active ? 'fa-solid' : 'fa-regular'} fa-star`;
    });
  }
  if (cap) cap.textContent = getRatingCaption(num);
}

function toggleReviewTag(tag, btn) {
  if (activeReviewTags.has(tag)) {
    activeReviewTags.delete(tag);
    btn?.classList.remove('active');
  } else {
    activeReviewTags.add(tag);
    btn?.classList.add('active');
  }
}

function ensureOrderReviewModal() {
  let m = document.getElementById('orderReviewModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'orderReviewModal';
  m.className = 'modal-backdrop';
  m.style.zIndex = '112';
  m.setAttribute('onclick', "if(event.target===this) closeModal('orderReviewModal')");
  m.innerHTML = `
    <div class="modal-sheet" style="max-width:440px;">
      <div class="sheet-handle"></div>
      <div class="modal-head">
        <h3 class="modal-title"><i class="fa-solid fa-star" style="color:#d97706;"></i> RATE YOUR ORDER</h3>
        <button type="button" class="close-btn" onclick="closeModal('orderReviewModal')" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div id="orderReviewModalBody"></div>
    </div>
  `;
  document.body.appendChild(m);
  return m;
}

function openOrderReviewModal(orderCode) {
  ensureOrderReviewModal();
  activeReviewOrderCode = orderCode;
  activeReviewRating = 5;
  activeReviewTags = new Set();

  const body = document.getElementById('orderReviewModalBody');
  if (!body) return;
  body.innerHTML = `
    <div class="form-grid">
      <p class="panel-sub" style="margin:0;">Order <strong>${escapeHtml(orderCode)}</strong> delivered! Share your rating and an optional note.</p>

      <div class="review-star-picker" id="modalReviewStars" role="radiogroup" aria-label="Order Rating">
        ${[1, 2, 3, 4, 5].map(n => `
          <button type="button" class="review-star-btn active" onclick="setReviewRating(${n}, 'modal')" aria-label="${n} stars">
            <i class="fa-solid fa-star"></i>
          </button>
        `).join('')}
        <span class="review-rating-caption" id="modalReviewCaption">Excellent!</span>
      </div>

      <div class="review-tags-picker">
        ${REVIEW_QUICK_TAGS.map(t => `
          <button type="button" class="chip" onclick="toggleReviewTag('${escapeHtml(t)}', this)">${escapeHtml(t)}</button>
        `).join('')}
      </div>

      <div class="form-group">
        <label class="form-label">Optional Note</label>
        <textarea id="modalReviewNote" class="form-textarea" rows="3" maxlength="500" placeholder="Tell us what you liked or what we can improve (optional)..."></textarea>
      </div>

      <button type="button" id="modalReviewSubmitBtn" class="btn btn-primary btn-block" onclick="submitOrderReview('${escapeHtml(orderCode)}', 'modal')">
        <i class="fa-solid fa-paper-plane"></i> Submit Review
      </button>
    </div>
  `;
  openModal('orderReviewModal');
}

async function submitOrderReview(orderCode, scope) {
  if (!activeReviewRating || activeReviewRating < 1 || activeReviewRating > 5) {
    return showToast('Please pick a star rating from 1 to 5.', 'error', 'Rating Required');
  }
  const noteEl = document.getElementById(scope === 'modal' ? 'modalReviewNote' : 'inlineReviewNote');
  const phoneEl = document.getElementById('inlineReviewPhone');
  const btn = document.getElementById(scope === 'modal' ? 'modalReviewSubmitBtn' : 'inlineReviewSubmitBtn');
  const note = (noteEl?.value || '').trim();
  const verifyPhone = (phoneEl?.value || trackedOrder?.customer_phone || '').trim();

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-inline"></span> Submitting...';
  }
  try {
    const res = await callKhanteApi({
      action: 'submit_order_review',
      order_code: orderCode,
      rating: activeReviewRating,
      note,
      tags: Array.from(activeReviewTags),
      verify_phone: verifyPhone
    });

    activeReviewTags = new Set();
    if (trackedOrder && trackedOrder.order_code === orderCode) {
      trackedOrder = res.order;
      renderTrackedOrderResult();
    }
    if (currentUser) {
      await loadCurrentUserOrders();
      if (currentView === 'account') renderAccountView();
    }
    if (scope === 'modal') closeModal('orderReviewModal');
    showToast('Thank you for reviewing your order!', 'success', 'Review Submitted');
  } catch (err) {
    showToast(err.message || 'Could not submit review.', 'error', 'Review Failed');
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Submit Review';
    }
  }
}

/* ==========================================================================
   8. 2ND CUSTOMER UI (MODERN APP VIEW) — Banner Slideshow, Quick Picks & Mind Grid
   ========================================================================== */
const V2_MIND_CATEGORIES = [
  { id: 'all',        label: 'All Menus',      img: 'assets/logo.jpg' },
  { id: 'momo',       label: 'Momo',           img: 'assets/menu/momo-steam.jpg' },
  { id: 'khaja',      label: 'Khaja',          img: 'assets/menu/chowmein.jpg' },
  { id: 'starter',    label: 'Starter',        img: 'assets/menu/lollipop.jpg' },
  { id: 'shitan',     label: 'Shitan',         img: 'assets/menu/sekuwa.jpg' },
  { id: 'bhojan',     label: 'Bhojan',         img: 'assets/menu/biryani.jpg' },
  { id: 'curry',      label: 'Curry & Gravy',  img: 'assets/menu/butter-chicken.jpg' },
  { id: 'pizza',      label: 'Pizza',          img: 'assets/menu/pizza.jpg' },
  { id: 'burger',     label: 'Burger',         img: 'assets/menu/burger.jpg' },
  { id: 'salad',      label: 'Salad',          img: 'assets/menu/salad.jpg' },
  { id: 'sweets',     label: 'Cakes & Sweets', img: 'assets/menu/cake.jpg' },
  { id: 'beverages',  label: 'Beverages',      img: 'assets/menu/coke.jpg' },
  { id: 'liquors',    label: 'Liquors',        img: 'assets/menu/old-durbar.jpg' },
  { id: 'party',      label: 'Party',          img: 'assets/menu/party-default.jpg' },
  { id: 'cigarettes', label: 'Cigarettes',     img: 'assets/menu/cigarette-default.jpg' }
];

const V2_CATEGORY_LABELS = {
  all: 'Menu',
  momo: 'Momo',
  khaja: 'Khaja & Chowmein',
  starter: 'Starters',
  shitan: 'Shitan & Sekuwa',
  bhojan: 'Bhojan & Biryani',
  curry: 'Curry & Gravy',
  pizza: 'Pizza',
  burger: 'Burger',
  salad: 'Salad',
  sweets: 'Cakes & Sweets',
  beverages: 'Beverages',
  liquors: 'Liquors',
  party: 'Party',
  cigarettes: 'Cigarettes'
};

function getActiveCustomerUiMode() {
  return ['v1', 'v2', 'v3'].includes(storeSettings?.customer_ui_mode) ? storeSettings.customer_ui_mode : 'v1';
}

function applyCustomerUiMode() {
  const mode = getActiveCustomerUiMode();
  document.documentElement.setAttribute('data-customer-ui', mode);
  if (mode === 'v2') {
    startV2BannerAutoplay();
  } else {
    stopV2BannerAutoplay();
  }
  if (mode === 'v3') {
    startV3SearchHintCycle();
    renderV3Home();
  } else {
    stopV3SearchHintCycle();
  }
}

function updateV2SectionHeading() {
  const heading = document.getElementById('menuSectionHeading');
  const resetBtn = document.getElementById('v2ActiveFilterReset');
  const q = (document.getElementById('menuSearchInput')?.value || '').trim();
  const isFiltered = activeCategory !== 'all' || activeDiet !== 'all' || Boolean(q);
  if (heading) {
    if (q) {
      heading.textContent = `Results for "${q}"`;
    } else if (activeDiet === 'offers') {
      heading.textContent = 'Offers';
    } else if (activeDiet === 'veg') {
      heading.textContent = activeCategory === 'all' ? 'Veg Menu' : `Veg ${V2_CATEGORY_LABELS[activeCategory] || activeCategory}`;
    } else if (activeDiet === 'nonveg') {
      heading.textContent = activeCategory === 'all' ? 'Non-Veg Menu' : `Non-Veg ${V2_CATEGORY_LABELS[activeCategory] || activeCategory}`;
    } else {
      heading.textContent = V2_CATEGORY_LABELS[activeCategory] || 'Menu';
    }
  }
  if (resetBtn) {
    resetBtn.classList.toggle('hidden', !isFiltered);
  }
}

function scrollToMenuSearchResults(source = 'v2') {
  const q = (document.getElementById('menuSearchInput')?.value || '').trim();
  if (!q) return;

  const isV2 = source === 'v2' || document.documentElement.dataset.customerUi === 'v2';
  const target = isV2
    ? document.getElementById('menuCatalog')
    : (document.getElementById('menuGrid') || document.getElementById('menuCatalog'));

  if (!target) return;

  const headerH = document.querySelector('.site-header')?.getBoundingClientRect().height || 64;
  const rect = target.getBoundingClientRect();
  const targetY = Math.max(0, window.scrollY + rect.top - headerH - 10);
  if (Math.abs(window.scrollY - targetY) < 24) return;
  window.scrollTo({ top: targetY, behavior: 'smooth' });
}

function onMenuSearchKeydown(event, source = 'v2') {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  const q = (document.getElementById('menuSearchInput')?.value || '').trim();
  if (q) {
    event.target?.blur?.();
    renderMenu();
    setTimeout(() => scrollToMenuSearchResults(source), 60);
  }
}

function onV1SearchInput(val) {
  const v2In = document.getElementById('v2MenuSearchInput');
  if (v2In && v2In.value !== val) v2In.value = val;
  const clearBtn = document.getElementById('v2SearchClearBtn');
  if (clearBtn) clearBtn.classList.toggle('hidden', !String(val || '').trim());
  renderMenu();
}

function onV2SearchInput(val) {
  const mainSearch = document.getElementById('menuSearchInput');
  if (mainSearch) mainSearch.value = val;
  const clearBtn = document.getElementById('v2SearchClearBtn');
  if (clearBtn) clearBtn.classList.toggle('hidden', !String(val || '').trim());
  renderMenu();
}

function clearSearchInputsOnly() {
  const v2In = document.getElementById('v2MenuSearchInput');
  const v3In = document.getElementById('v3MenuSearchInput');
  const mainIn = document.getElementById('menuSearchInput');
  if (v2In) v2In.value = '';
  if (v3In) v3In.value = '';
  if (mainIn) mainIn.value = '';
  document.getElementById('v2SearchClearBtn')?.classList.add('hidden');
  document.getElementById('v3SearchClearBtn')?.classList.add('hidden');
}

function clearV2Search() {
  clearSearchInputsOnly();
  renderMenu();
}

function syncV2TopTabHighlight(tabKey) {
  let activeBtn = null;
  document.querySelectorAll('#v2TopTabs .v2-utab').forEach(b => {
    const isAct = b.dataset.v2tab === tabKey;
    b.classList.toggle('active', isAct);
    if (isAct) activeBtn = b;
  });
  if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
    activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }
}

function setV2TopTab(tab, btn) {
  clearSearchInputsOnly();
  syncV2TopTabHighlight(tab);
  if (tab === 'home') {
    activeCategory = 'all';
    activeDiet = 'all';
    syncV1Controls();
    renderV2MindGrid();
    renderMenu();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } else if (tab === 'all') {
    activeCategory = 'all';
    activeDiet = 'all';
    syncV1Controls();
    renderV2MindGrid();
    renderMenu();
    document.getElementById('menuCatalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (tab === 'nonveg') {
    activeCategory = 'all';
    activeDiet = 'nonveg';
    syncV1Controls();
    renderV2MindGrid();
    renderMenu();
    document.getElementById('menuCatalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (tab === 'veg') {
    activeCategory = 'all';
    activeDiet = 'veg';
    syncV1Controls();
    renderV2MindGrid();
    renderMenu();
    document.getElementById('menuCatalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (tab === 'offers') {
    activeCategory = 'all';
    activeDiet = 'offers';
    syncV1Controls();
    renderV2MindGrid();
    renderMenu();
    showOffersCelebrationModal();
    document.getElementById('menuCatalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else {
    activeCategory = tab;
    activeDiet = 'all';
    syncV1Controls();
    renderV2MindGrid();
    renderMenu();
    document.getElementById('menuCatalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function syncV1Controls() {
  document.querySelectorAll('#categoryTabs .cat-btn').forEach(b => {
    const oc = b.getAttribute('onclick') || '';
    b.classList.toggle('active', oc.includes(`'${activeCategory}'`));
  });
  document.querySelectorAll('#dietFilterTabs .chip').forEach(b => {
    const oc = b.getAttribute('onclick') || '';
    b.classList.toggle('active', oc.includes(`'${activeDiet}'`));
  });
}

function setV2Category(cat) {
  clearSearchInputsOnly();
  activeCategory = cat;
  activeDiet = 'all';
  syncV1Controls();
  syncV2TopTabHighlight(cat === 'all' ? 'all' : cat);
  renderV2MindGrid();
  renderMenu();
  document.getElementById('menuCatalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function resetV2Filters() {
  activeCategory = 'all';
  activeDiet = 'all';
  clearV2Search();
  syncV1Controls();
  syncV2TopTabHighlight('home');
  renderV2MindGrid();
  renderMenu();
}

function v2PickFeaturedItem(itemName, cat) {
  activeCategory = cat || 'all';
  activeDiet = 'all';
  const v2In = document.getElementById('v2MenuSearchInput');
  const mainIn = document.getElementById('menuSearchInput');
  if (v2In) v2In.value = itemName || '';
  if (mainIn) mainIn.value = itemName || '';
  document.getElementById('v2SearchClearBtn')?.classList.toggle('hidden', !itemName);
  syncV1Controls();
  syncV2TopTabHighlight(cat === 'liquors' ? 'liquors' : 'home');
  renderV2MindGrid();
  renderMenu();
  document.getElementById('menuCatalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function v2BannerAction(actionType) {
  if (actionType === 'offers') {
    const hasOffers = menuItems.some(m => m.available && getOfferPercent(m) > 0);
    if (hasOffers) {
      setV2TopTab('offers');
    } else {
      setV2Category('momo');
    }
  } else if (actionType === 'top_menu') {
    setV2Category('momo');
  } else if (actionType === 'liquors') {
    setV2Category('liquors');
  } else if (actionType === 'rewards') {
    openAccountTab('rewards');
  }
}

function renderV2HomeWidgets() {
  renderV2BannerSlideshow();
  renderV2FeaturedStrip();
  renderV2MindGrid();
  renderV2OffersShowcase();
}

function renderV2BannerSlideshow() {
  const track = document.getElementById('v2BannerTrack');
  const dotsWrap = document.getElementById('v2BannerDots');
  if (!track || !dotsWrap) return;

  const offerItems = menuItems
    .filter(m => m.available && getOfferPercent(m) > 0)
    .sort((a, b) => getOfferPercent(b) - getOfferPercent(a));
  const topOffer = offerItems[0] || null;
  const topOfferPct = topOffer ? getOfferPercent(topOffer) : 0;

  const topMomo = menuItems.find(m => m.available && m.category === 'momo') || null;
  const topLiquor = menuItems.find(m => m.available && m.category === 'liquors' && /old durbar|red label|signature/i.test(m.name))
    || menuItems.find(m => m.available && m.category === 'liquors')
    || null;

  const sFee = Number(storeSettings.short_delivery_fee ?? 100);
  const lFee = Number(storeSettings.long_delivery_fee ?? 150);

  const slides = [
    topOffer ? {
      theme: 'offer',
      tag: `-${topOfferPct}% OFF`,
      title: topOffer.name,
      sub: `${offerItems.length} live deal${offerItems.length > 1 ? 's' : ''} tonight`,
      priceBadge: `${formatRs(getEffectivePrice(topOffer))}`,
      cta: 'Order',
      img: resolveMenuImage(topOffer),
      action: 'offers'
    } : {
      theme: 'offer',
      tag: 'Popular',
      title: 'Hot Momo & Sekuwa',
      sub: `Biratnagar · ${getStoreScheduleLabels(storeSettings).rangeShort}`,
      priceBadge: topMomo ? `From ${formatRs(getEffectivePrice(topMomo))}` : 'Fresh',
      cta: 'Order',
      img: 'assets/menu/sekuwa.jpg',
      action: 'top_menu'
    },
    {
      theme: 'topmenu',
      tag: 'Bestseller',
      title: 'Steam & Jhol Momo',
      sub: 'Steam, Fry, Kothey & Chili',
      priceBadge: topMomo ? `${formatRs(getEffectivePrice(topMomo))}` : 'Fresh Hot',
      cta: 'View',
      img: 'assets/menu/momo-steam.jpg',
      action: 'top_menu'
    },
    {
      theme: 'liquors',
      tag: 'Night Bar',
      title: 'Chilled Drinks',
      sub: 'Whisky, Beer, Wine & Mixers',
      priceBadge: topLiquor ? `${formatRs(getEffectivePrice(topLiquor))}+` : 'In Stock',
      cta: 'Browse',
      img: topLiquor ? resolveMenuImage(topLiquor) : 'assets/menu/old-durbar.jpg',
      action: 'liquors'
    },
    {
      theme: 'rewards',
      tag: 'Rewards',
      title: 'Earn Points',
      sub: 'Up to 15% off & free delivery',
      priceBadge: 'VIP Perks',
      cta: 'View',
      img: 'assets/menu/biryani.jpg',
      action: 'rewards'
    }
  ];

  v2BannerTotal = slides.length;
  track.innerHTML = slides.map(s => `
    <div class="v2-banner-slide v2-banner-${s.theme}" onclick="v2BannerAction('${s.action}')">
      <div class="v2-banner-content">
        <span class="v2-banner-tag">${escapeHtml(s.tag)}</span>
        <h3 class="v2-banner-title">${escapeHtml(s.title)}</h3>
        <p class="v2-banner-sub">${escapeHtml(s.sub)}</p>
        <div class="v2-banner-foot">
          <span class="v2-banner-cta">${escapeHtml(s.cta)}</span>
          <span class="v2-banner-price">${escapeHtml(s.priceBadge)}</span>
        </div>
      </div>
      <div class="v2-banner-art">
        <img src="${escapeHtml(s.img)}" alt="${escapeHtml(s.title)}" loading="eager" />
      </div>
    </div>
  `).join('');

  dotsWrap.innerHTML = slides.map((_, i) => `
    <button type="button" class="v2-banner-dot ${i === v2BannerIndex ? 'active' : ''}" onclick="goV2Banner(${i})" aria-label="Slide ${i + 1}"></button>
  `).join('');

  if (!track.dataset.v2Bound) {
    track.dataset.v2Bound = '1';
    let scrollDebounce = null;
    track.addEventListener('scroll', () => {
      clearTimeout(scrollDebounce);
      scrollDebounce = setTimeout(() => {
        const firstSlide = track.querySelector('.v2-banner-slide');
        if (!firstSlide) return;
        const gap = parseFloat(getComputedStyle(track).columnGap || '10') || 10;
        const stepW = firstSlide.offsetWidth + gap;
        if (stepW > 0) {
          v2BannerIndex = Math.max(0, Math.min(v2BannerTotal - 1, Math.round(track.scrollLeft / stepW)));
          updateV2BannerDots();
        }
      }, 80);
    }, { passive: true });
    track.addEventListener('mouseenter', stopV2BannerAutoplay);
    track.addEventListener('mouseleave', () => { if (getActiveCustomerUiMode() === 'v2') startV2BannerAutoplay(); });
    track.addEventListener('touchstart', stopV2BannerAutoplay, { passive: true });
    track.addEventListener('touchend', () => { if (getActiveCustomerUiMode() === 'v2') startV2BannerAutoplay(); }, { passive: true });
  }
}

function updateV2BannerDots() {
  document.querySelectorAll('#v2BannerDots .v2-banner-dot').forEach((d, idx) => {
    d.classList.toggle('active', idx === v2BannerIndex);
  });
}

function goV2Banner(idx) {
  const track = document.getElementById('v2BannerTrack');
  if (!track || v2BannerTotal <= 0) return;
  v2BannerIndex = ((idx % v2BannerTotal) + v2BannerTotal) % v2BannerTotal;
  const firstSlide = track.querySelector('.v2-banner-slide');
  const gap = parseFloat(getComputedStyle(track).columnGap || '10') || 10;
  const stepW = firstSlide ? (firstSlide.offsetWidth + gap) : track.clientWidth;
  track.scrollTo({ left: v2BannerIndex * stepW, behavior: 'smooth' });
  updateV2BannerDots();
}

function stepV2Banner(dir) {
  goV2Banner(v2BannerIndex + dir);
}

function startV2BannerAutoplay() {
  stopV2BannerAutoplay();
  v2BannerTimer = setInterval(() => {
    if (getActiveCustomerUiMode() !== 'v2' || currentView !== 'menu') return;
    if (document.querySelector('.modal-backdrop.open')) return;
    goV2Banner(v2BannerIndex + 1);
  }, 4500);
}

function stopV2BannerAutoplay() {
  if (v2BannerTimer) {
    clearInterval(v2BannerTimer);
    v2BannerTimer = null;
  }
}

function renderV2FeaturedStrip() {
  const strip = document.getElementById('v2FeaturedStrip');
  if (!strip) return;
  const preferredCats = ['momo', 'shitan', 'khaja', 'bhojan', 'pizza', 'sweets', 'liquors', 'beverages'];
  const picks = [];
  const usedIds = new Set();

  for (const cat of preferredCats) {
    const match = menuItems.find(m => m.available && m.category === cat && !usedIds.has(m.id));
    if (match) {
      picks.push(match);
      usedIds.add(match.id);
    }
  }
  if (picks.length === 0) {
    strip.innerHTML = '';
    return;
  }

  strip.innerHTML = picks.map(item => {
    const offPct = getOfferPercent(item);
    return `
      <button type="button" class="v2-feat-tile" onclick="v2PickFeaturedItem('${escapeHtml(item.name).replace(/'/g, '')}', '${escapeHtml(item.category)}')">
        <div class="v2-feat-img-box">
          <img src="${escapeHtml(resolveMenuImage(item))}" alt="${escapeHtml(item.name)}" loading="lazy" />
          ${offPct > 0 ? `<span class="v2-feat-off">-${offPct}%</span>` : ''}
        </div>
        <span class="v2-feat-name">${escapeHtml(item.name)}</span>
        <span class="v2-feat-price">${formatRs(getEffectivePrice(item))}</span>
      </button>
    `;
  }).join('');
}

function renderV2MindGrid() {
  const grid = document.getElementById('v2MindGrid');
  if (!grid) return;
  grid.innerHTML = V2_MIND_CATEGORIES.map(c => `
    <button type="button" class="v2-mind-card ${activeCategory === c.id && activeDiet === 'all' ? 'active' : ''}" onclick="setV2Category('${c.id}')">
      <span class="v2-mind-label">${escapeHtml(c.label)}</span>
      <div class="v2-mind-img-wrap">
        <img src="${escapeHtml(c.img)}" alt="${escapeHtml(c.label)}" loading="lazy" />
      </div>
    </button>
  `).join('');
}

function renderV2OffersShowcase() {
  const box = document.getElementById('v2OffersShowcase');
  if (!box) return;
  const offerItems = menuItems
    .filter(m => m.available && getOfferPercent(m) > 0)
    .sort((a, b) => getOfferPercent(b) - getOfferPercent(a));

  if (offerItems.length === 0) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  const storeOpen = isStoreCurrentlyOpen();
  box.classList.remove('hidden');
  box.innerHTML = `
    <div class="v2-sec-head">
      <h2 class="v2-sec-title v2-offers-title">Special Offers</h2>
      <button type="button" class="v2-sec-action" onclick="setV2TopTab('offers')">View All (${offerItems.length})</button>
    </div>
    <div class="v2-offers-rail">
      ${offerItems.slice(0, 8).map(item => {
        const eff = getEffectivePrice(item);
        const pct = getOfferPercent(item);
        const inCart = cart.find(c => c.id === item.id);
        const qty = inCart ? inCart.qty : 0;
        return `
          <div class="v2-offer-card">
            <div class="v2-offer-img">
              <img src="${escapeHtml(resolveMenuImage(item))}" alt="${escapeHtml(item.name)}" loading="lazy" />
              <span class="v2-offer-badge">-${pct}% OFF</span>
            </div>
            <div class="v2-offer-body">
              <div class="v2-offer-name">${escapeHtml(item.name)}</div>
              <div class="v2-offer-prices">
                <strong>${formatRs(eff)}</strong>
                <span class="price-old">${formatRs(item.price)}</span>
              </div>
              ${!storeOpen
                ? `<span class="closed-item-pill" style="width:100%; justify-content:center; margin-top:6px;"><i class="fa-solid fa-lock"></i> Closed</span>`
                : qty > 0
                  ? `<div class="qty-control" style="width:100%; justify-content:space-between; margin-top:6px;">
                       <button type="button" class="qty-btn" onclick="updateCartQty('${item.id}', -1)"><i class="fa-solid fa-minus"></i></button>
                       <span class="qty-val">${qty}</span>
                       <button type="button" class="qty-btn" onclick="updateCartQty('${item.id}', 1)"><i class="fa-solid fa-plus"></i></button>
                     </div>`
                  : `<button type="button" class="btn btn-primary btn-sm btn-block" style="margin-top:6px; min-height:32px;" onclick="updateCartQty('${item.id}', 1)"><i class="fa-solid fa-plus"></i> Add</button>`
              }
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

/* ==========================================================================
   8B. CHRISTMAS WINTER THEME (Realistic Multi-Layer Snowfall + Lights + Blocks)
   ========================================================================== */
let kpSnowRafId = null;
let kpSnowFlakes = [];
let kpSnowActive = false;
let kpSnowResizeBound = false;
let kpSnowWindPhase = 0;

function kpInitSnowFlakes(width, height) {
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const count = reduced ? 24 : (width < 768 ? 72 : 120);
  kpSnowFlakes = Array.from({ length: count }, () => {
    // Realistic multi-depth natural snow distribution (far mist -> mid powder -> soft foreground bokeh)
    const roll = Math.random();
    let layer = 1;
    if (roll < 0.36) layer = 0;       // Distant fine snow specks
    else if (roll < 0.74) layer = 1;  // Mid-distance soft flakes
    else if (roll < 0.92) layer = 2;  // Near organic powder flakes
    else layer = 3;                   // Close softly defocused foreground flakes

    const r = layer === 0
      ? (0.9 + Math.random() * 0.9)
      : layer === 1
        ? (1.7 + Math.random() * 1.1)
        : layer === 2
          ? (2.6 + Math.random() * 1.5)
          : (4.4 + Math.random() * 2.4);

    const vy = layer === 0
      ? (0.32 + Math.random() * 0.32)
      : layer === 1
        ? (0.62 + Math.random() * 0.45)
        : layer === 2
          ? (0.98 + Math.random() * 0.52)
          : (1.35 + Math.random() * 0.65);

    return {
      layer,
      x: Math.random() * width,
      y: Math.random() * height,
      r,
      oval: 0.74 + Math.random() * 0.26,
      vy,
      vx: (Math.random() - 0.42) * (0.14 + layer * 0.08),
      phase: Math.random() * Math.PI * 2,
      freq: 0.008 + Math.random() * 0.014,
      sway: (0.16 + Math.random() * 0.36) * (0.65 + layer * 0.35),
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.018,
      alpha: layer === 0
        ? (0.38 + Math.random() * 0.28)
        : layer === 1
          ? (0.58 + Math.random() * 0.32)
          : layer === 2
            ? (0.72 + Math.random() * 0.24)
            : (0.34 + Math.random() * 0.24)
    };
  });
}

function kpDrawRealSnowFlake(ctx, f, isDark) {
  const { x, y, r, oval, rot, alpha, layer } = f;

  if (layer === 0) {
    // Distant crisp snow dust
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = isDark
      ? `rgba(255, 255, 255, ${alpha.toFixed(2)})`
      : `rgba(176, 196, 214, ${(alpha * 0.72).toFixed(2)})`;
    ctx.fill();
    return;
  }

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(1, oval);

  const outerR = layer === 3 ? r * 1.45 : r * 1.25;
  const grad = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, outerR);

  if (isDark) {
    grad.addColorStop(0, `rgba(255, 255, 255, ${alpha.toFixed(2)})`);
    grad.addColorStop(0.55, `rgba(242, 248, 255, ${(alpha * 0.68).toFixed(2)})`);
    grad.addColorStop(1, 'rgba(242, 248, 255, 0)');
  } else {
    // Natural winter snow white core with delicate cool mist shadow so it reads cleanly on white without looking cartoony blue
    grad.addColorStop(0, `rgba(255, 255, 255, ${Math.min(0.98, alpha + 0.12).toFixed(2)})`);
    grad.addColorStop(0.52, `rgba(210, 224, 238, ${(alpha * 0.76).toFixed(2)})`);
    grad.addColorStop(0.84, `rgba(172, 194, 214, ${(alpha * 0.36).toFixed(2)})`);
    grad.addColorStop(1, 'rgba(172, 194, 214, 0)');
  }

  ctx.beginPath();
  ctx.arc(0, 0, outerR, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
}

function kpResizeSnowCanvas() {
  const canvas = document.getElementById('kpWinterSnowCanvas');
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext('2d');
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (kpSnowFlakes.length === 0) kpInitSnowFlakes(w, h);
}

function kpStartWinterSnow() {
  const canvas = document.getElementById('kpWinterSnowCanvas');
  if (!canvas) return;
  if (kpSnowActive && kpSnowRafId) return;
  kpSnowActive = true;
  kpResizeSnowCanvas();
  if (kpSnowFlakes.length === 0) {
    kpInitSnowFlakes(window.innerWidth, window.innerHeight);
  }
  if (!kpSnowResizeBound) {
    kpSnowResizeBound = true;
    window.addEventListener('resize', () => {
      if (kpSnowActive) kpResizeSnowCanvas();
    }, { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (!kpSnowActive) return;
      if (document.hidden && kpSnowRafId) {
        cancelAnimationFrame(kpSnowRafId);
        kpSnowRafId = null;
      } else if (!document.hidden && !kpSnowRafId) {
        kpSnowLoop();
      }
    });
  }
  kpSnowLoop();
}

function kpSnowLoop() {
  if (!kpSnowActive || document.hidden) return;
  const canvas = document.getElementById('kpWinterSnowCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = window.innerWidth;
  const h = window.innerHeight;
  ctx.clearRect(0, 0, w, h);

  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  kpSnowWindPhase += 0.0032;
  // Natural gentle breeze with subtle gusts
  const breeze = Math.sin(kpSnowWindPhase) * 0.36 + Math.sin(kpSnowWindPhase * 2.3) * 0.14;

  for (let i = 0; i < kpSnowFlakes.length; i++) {
    const f = kpSnowFlakes[i];
    f.phase += f.freq;
    f.rot += f.vrot;
    f.y += f.vy;
    f.x += f.vx + breeze * (0.5 + f.layer * 0.25) + Math.sin(f.phase) * f.sway;

    if (f.y > h + 16) {
      f.y = -12 - Math.random() * 14;
      f.x = Math.random() * (w + 40) - 20;
    }
    if (f.x < -20) f.x = w + 18;
    if (f.x > w + 20) f.x = -18;

    kpDrawRealSnowFlake(ctx, f, isDark);
  }

  kpSnowRafId = requestAnimationFrame(kpSnowLoop);
}

function kpStopWinterSnow() {
  kpSnowActive = false;
  if (kpSnowRafId) {
    cancelAnimationFrame(kpSnowRafId);
    kpSnowRafId = null;
  }
  const canvas = document.getElementById('kpWinterSnowCanvas');
  if (canvas) {
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
}

function applyChristmasWinterTheme(enabled) {
  const isOn = Boolean(enabled);
  document.documentElement.setAttribute('data-winter', isOn ? 'on' : 'off');
  document.body.classList.toggle('kp-winter-theme', isOn);

  const snowCanvas = document.getElementById('kpWinterSnowCanvas');
  const arcBar = document.getElementById('kpWinterArcBar');
  const groundSnow = document.getElementById('kpWinterGroundSnow');
  const santaBtn = document.getElementById('kpSantaWhatsappBtn');

  if (snowCanvas) snowCanvas.classList.toggle('hidden', !isOn);
  if (arcBar) arcBar.classList.toggle('hidden', !isOn);
  if (groundSnow) groundSnow.classList.toggle('hidden', !isOn);
  if (santaBtn) santaBtn.classList.toggle('hidden', !isOn);

  if (isOn) {
    kpStartWinterSnow();
  } else {
    kpStopWinterSnow();
  }
}

/* ==========================================================================
   8C. 3RD CUSTOMER UI — MAROON DELIVERY APP VIEW (Inspired by RestroX)
   ========================================================================== */
const V3_SEARCH_HINTS = ['Momo', 'Sekuwa', 'Biryani', 'Pizza', 'Chowmein', 'Soft Drinks'];
let v3SearchHintIdx = 0;
let v3SearchHintTimer = null;

function startV3SearchHintCycle() {
  if (v3SearchHintTimer) return;
  const tick = () => {
    const inp = document.getElementById('v3MenuSearchInput');
    if (inp && document.activeElement !== inp && !inp.value) {
      inp.placeholder = `Search "${V3_SEARCH_HINTS[v3SearchHintIdx % V3_SEARCH_HINTS.length]}"`;
      v3SearchHintIdx++;
    }
  };
  tick();
  v3SearchHintTimer = setInterval(tick, 3200);
}

function stopV3SearchHintCycle() {
  if (v3SearchHintTimer) {
    clearInterval(v3SearchHintTimer);
    v3SearchHintTimer = null;
  }
}

function v3SyncHeaderLocation() {
  const titleEl = document.getElementById('v3LocTitle');
  const subEl = document.getElementById('v3LocSubtitle');
  const addrVal = (document.getElementById('coAddress')?.value || '').trim();
  if (titleEl && subEl) {
    if (addrVal) {
      const parts = addrVal.split(',');
      titleEl.textContent = (parts[0] || 'Biratnagar').trim().slice(0, 26);
      subEl.textContent = addrVal.slice(0, 48);
    } else {
      titleEl.textContent = 'Select location';
      subEl.textContent = 'Set your delivery address · Biratnagar';
    }
  }
}

function v3OpenLocationPicker() {
  openLocationMapModal({ focusSearch: false, autoGps: false });
}

function onV3SearchInput(val) {
  const mainSearch = document.getElementById('menuSearchInput');
  if (mainSearch) mainSearch.value = val;
  const v2In = document.getElementById('v2MenuSearchInput');
  if (v2In && v2In.value !== val) v2In.value = val;
  const clearBtn = document.getElementById('v3SearchClearBtn');
  if (clearBtn) clearBtn.classList.toggle('hidden', !String(val || '').trim());
  renderMenu();
}

function clearV3Search() {
  clearSearchInputsOnly();
  renderMenu();
}

function setV3Category(cat) {
  clearSearchInputsOnly();
  activeCategory = cat;
  syncV1Controls();
  renderMenu();
  const activeBtn = document.querySelector(`#v3CategoryStrip .v3-cat-item[data-v3cat="${cat}"]`);
  if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
    try { activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (_) {}
  }
}

function setV3Diet(diet) {
  activeDiet = diet;
  syncV1Controls();
  renderMenu();
}

function v3ClearCartQuick() {
  if (!cart.length) return;
  if (!confirm('Clear all items from your cart?')) return;
  cart = [];
  saveCart();
  updateCartBadges();
  renderMenu();
}

function openV3CategoryJumpModal() {
  const listEl = document.getElementById('v3CatJumpList');
  if (!listEl) return;
  const counts = {};
  menuItems.forEach(m => { counts[m.category] = (counts[m.category] || 0) + 1; });
  const cats = Object.keys(V2_CATEGORY_LABELS).filter(k => k === 'all' || counts[k] > 0);
  listEl.innerHTML = cats.map(k => {
    const cnt = k === 'all' ? menuItems.length : (counts[k] || 0);
    const isAct = activeCategory === k;
    return `
      <button type="button" class="v3-cat-jump-row ${isAct ? 'active' : ''}" onclick="v3JumpToCategory('${k}')">
        <span><i class="fa-solid ${k === 'all' ? 'fa-border-all' : (CATEGORY_ICONS[k] || 'fa-utensils')}"></i> ${escapeHtml(V2_CATEGORY_LABELS[k] || k)}</span>
        <span class="v3-jump-cnt">${cnt}</span>
      </button>
    `;
  }).join('');
  openModal('v3CatJumpModal');
}

function v3JumpToCategory(cat) {
  closeModal('v3CatJumpModal');
  setV3Category(cat);
  document.getElementById('v3MenuSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderV3Home() {
  if (getActiveCustomerUiMode() !== 'v3') return;
  v3SyncHeaderLocation();

  const catStrip = document.getElementById('v3CategoryStrip');
  const recSec = document.getElementById('v3RecommendedSection');
  const recRail = document.getElementById('v3RecommendedRail');
  const menuHost = document.getElementById('v3MenuSectionsHost');
  const storeOpen = isStoreCurrentlyOpen();
  const q = (document.getElementById('menuSearchInput')?.value || '').trim().toLowerCase();

  // 1. Render Filter & All-Categories Pill Row (Diet filters + every active menu category)
  const totalOffers = menuItems.filter(m => getOfferPercent(m) > 0 && m.available).length;
  const v3Cats = [
    { id: 'all', label: 'All', img: 'assets/menu/momo-steam.jpg' },
    { id: 'momo', label: 'Momo', img: 'assets/menu/momo-steam.jpg' },
    { id: 'khaja', label: 'Khaja', img: 'assets/menu/egg-chowmein.jpg' },
    { id: 'starter', label: 'Starter', img: 'assets/menu/chicken-chatpate.jpg' },
    { id: 'shitan', label: 'Shitan', img: 'assets/menu/chicken-chili.jpg' },
    { id: 'bhojan', label: 'Bhojan', img: 'assets/menu/biryani.jpg' },
    { id: 'curry', label: 'Curry & Gravy', img: 'assets/menu/butter-chicken.jpg' },
    { id: 'pizza', label: 'Pizza', img: 'assets/menu/margherita-pizza.jpg' },
    { id: 'burger', label: 'Burger', img: 'assets/menu/crispy-chicken.jpg' },
    { id: 'salad', label: 'Salad', img: 'assets/menu/nepali-salad.jpg' },
    { id: 'beverages', label: 'Beverages', img: 'assets/menu/coke-bottle.jpg' },
    { id: 'liquors', label: 'Liquors', img: 'assets/menu/golden-oak.jpg' },
    { id: 'sweets', label: 'Cakes & Sweets', img: 'assets/menu/cake.jpg' },
    { id: 'party', label: 'Party', img: 'assets/menu/party-default.jpg' },
    { id: 'cigarettes', label: 'Cigarettes', img: 'assets/menu/party-default.jpg' }
  ].filter(c => c.id === 'all' || menuItems.some(m => m.category === c.id));

  const filterRow = document.getElementById('v3FilterRow');
  if (filterRow) {
    const isAllSelected = activeDiet === 'all' && activeCategory === 'all';
    const catPillsHtml = v3Cats
      .filter(c => c.id !== 'all')
      .map(c => `
        <button type="button" class="v3-filter-pill ${activeCategory === c.id ? 'active' : ''}" data-v3cat-pill="${c.id}" onclick="setV3Category('${c.id}')">
          ${escapeHtml(c.label)}
        </button>
      `).join('');

    filterRow.innerHTML = `
      <button type="button" class="v3-filter-pill ${isAllSelected ? 'active' : ''}" data-v3diet="all" onclick="activeCategory='all'; setV3Diet('all')">
        <i class="fa-solid fa-border-all"></i> All Menus
      </button>
      <button type="button" class="v3-filter-pill ${activeDiet === 'veg' ? 'active' : ''}" data-v3diet="veg" onclick="setV3Diet('veg')">
        <span class="v3-veg-sq veg"><i></i></span> Veg
      </button>
      <button type="button" class="v3-filter-pill ${activeDiet === 'nonveg' ? 'active' : ''}" data-v3diet="nonveg" onclick="setV3Diet('nonveg')">
        <span class="v3-veg-sq nonveg"><i></i></span> Non-Veg
      </button>
      <button type="button" class="v3-filter-pill ${activeDiet === 'offers' ? 'active' : ''}" data-v3diet="offers" onclick="setV3Diet('offers')">
        <i class="fa-solid fa-percent" style="color:var(--crimson);"></i> Offers ${totalOffers > 0 ? `<span class="v3-pill-cnt">${totalOffers}</span>` : ''}
      </button>
      ${catPillsHtml}
    `;
  }

  // 2. Render Photo Category Strip (with solid maroon active underline)
  if (catStrip) {
    catStrip.innerHTML = v3Cats.map(c => {
      const sample = c.id !== 'all' ? menuItems.find(m => m.category === c.id && m.image_url) : null;
      const thumb = sample ? resolveMenuImage(sample) : c.img;
      const shortLbl = c.label === 'Curry & Gravy' ? 'Curry' : c.label === 'Cakes & Sweets' ? 'Sweets' : c.label === 'Beverages' ? 'Drinks' : c.label;
      return `
        <button type="button" class="v3-cat-item ${activeCategory === c.id ? 'active' : ''}" data-v3cat="${c.id}" onclick="setV3Category('${c.id}')">
          <span class="v3-cat-thumb"><img src="${escapeHtml(thumb)}" alt="${escapeHtml(c.label)}" loading="lazy" /></span>
          <span class="v3-cat-lbl">${escapeHtml(shortLbl)}</span>
        </button>
      `;
    }).join('');
  }

  // 3. Render Recommended for You Rail (hidden while actively typing search query)
  if (recSec && recRail) {
    const showRec = !q && activeCategory === 'all' && activeDiet === 'all' && menuItems.length > 0;
    recSec.classList.toggle('hidden', !showRec);
    if (showRec) {
      const recItems = [...menuItems]
        .filter(m => m.available && !['cigarettes', 'party'].includes(m.category))
        .sort((a, b) => {
          const ao = getOfferPercent(a) > 0 ? 0 : 1;
          const bo = getOfferPercent(b) > 0 ? 0 : 1;
          if (ao !== bo) return ao - bo;
          const pa = ALL_MENU_CATEGORY_PRIORITY[a.category] || 99;
          const pb = ALL_MENU_CATEGORY_PRIORITY[b.category] || 99;
          return pa - pb;
        })
        .slice(0, 10);

      recRail.innerHTML = recItems.map(item => {
        const inCart = cart.find(c => c.id === item.id);
        const qty = inCart ? inCart.qty : 0;
        const eff = getEffectivePrice(item);
        const imgUrl = resolveMenuImage(item);
        return `
          <article class="v3-rec-card">
            <div class="v3-rec-img-box">
              <img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" />
              <span class="v3-veg-overlay"><span class="v3-veg-sq ${item.is_veg ? 'veg' : 'nonveg'}"><i></i></span></span>
              ${!storeOpen
                ? `<span class="v3-rec-closed">Closed</span>`
                : qty > 0
                  ? `<div class="v3-float-stepper">
                       <button type="button" onclick="updateCartQty('${item.id}', -1)" aria-label="Decrease">${qty === 1 ? '<i class="fa-regular fa-trash-can"></i>' : '<i class="fa-solid fa-minus"></i>'}</button>
                       <span>${qty}</span>
                       <button type="button" onclick="updateCartQty('${item.id}', 1)" aria-label="Increase"><i class="fa-solid fa-plus"></i></button>
                     </div>`
                  : `<button type="button" class="v3-float-plus" onclick="updateCartQty('${item.id}', 1)" aria-label="Add ${escapeHtml(item.name)}"><i class="fa-solid fa-plus"></i></button>`
              }
            </div>
            <h3 class="v3-rec-name">${escapeHtml(item.name)}</h3>
            <span class="v3-price-pill">Rs ${Math.round(eff).toLocaleString('en-IN')}</span>
            <span class="v3-rec-cat">${escapeHtml(V2_CATEGORY_LABELS[item.category] || item.category)}</span>
          </article>
        `;
      }).join('');
    }
  }

  // 4. Render 2-Column Clean Food Grid (grouped by category when All is active)
  if (!menuHost) return;
  let items = menuItems.filter(m => {
    const okCat = activeCategory === 'all' || m.category === activeCategory;
    const okDiet = activeDiet === 'all'
      ? true
      : activeDiet === 'offers'
        ? getOfferPercent(m) > 0
        : (activeDiet === 'veg' ? !!m.is_veg : !m.is_veg);
    const desc = m.description || '';
    const okQ = !q || m.name.toLowerCase().includes(q) || desc.toLowerCase().includes(q) || (m.category || '').toLowerCase().includes(q);
    return okCat && okDiet && okQ;
  });

  if (items.length === 0) {
    menuHost.innerHTML = `<div class="empty-state"><i class="fa-solid fa-utensils"></i>No menu items match your filter.</div>`;
    return;
  }

  const renderGridCard = (item) => {
    const inCart = cart.find(c => c.id === item.id);
    const qty = inCart ? inCart.qty : 0;
    const imgUrl = resolveMenuImage(item);
    const eff = getEffectivePrice(item);
    const offPct = getOfferPercent(item);
    return `
      <article class="v3-food-card ${item.available ? '' : 'sold-out'}">
        <div class="v3-food-img-wrap">
          <img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" decoding="async" />
          ${offPct > 0 ? `<span class="v3-side-tag">-${offPct}% OFF</span>` : ''}
        </div>
        <div class="v3-food-title-row">
          <span class="v3-veg-sq ${item.is_veg ? 'veg' : 'nonveg'}"><i></i></span>
          <h4 class="v3-food-name">${escapeHtml(item.name)}</h4>
        </div>
        <div class="v3-food-foot">
          <div class="v3-food-price-col">
            <strong class="v3-food-price">Rs ${Math.round(eff).toLocaleString('en-IN')}</strong>
            ${offPct > 0 ? `<span class="v3-food-old">Rs ${Math.round(Number(item.price)).toLocaleString('en-IN')}</span>` : ''}
          </div>
          ${!item.available
            ? `<span class="v3-soldout-lbl">Sold Out</span>`
            : !storeOpen
              ? `<span class="v3-soldout-lbl">Closed</span>`
              : qty > 0
                ? `<div class="v3-card-stepper">
                     <button type="button" onclick="updateCartQty('${item.id}', -1)" aria-label="Decrease">${qty === 1 ? '<i class="fa-regular fa-trash-can"></i>' : '<i class="fa-solid fa-minus"></i>'}</button>
                     <span>${qty}</span>
                     <button type="button" onclick="updateCartQty('${item.id}', 1)" aria-label="Increase"><i class="fa-solid fa-plus"></i></button>
                   </div>`
                : `<button type="button" class="v3-add-btn" onclick="updateCartQty('${item.id}', 1)">Add</button>`
          }
        </div>
      </article>
    `;
  };

  if (activeCategory === 'all' && !q) {
    const catOrder = Object.keys(ALL_MENU_CATEGORY_PRIORITY).sort((a, b) => ALL_MENU_CATEGORY_PRIORITY[a] - ALL_MENU_CATEGORY_PRIORITY[b]);
    const grouped = new Map();
    items.forEach(it => {
      const k = it.category || 'other';
      if (!grouped.has(k)) grouped.set(k, []);
      grouped.get(k).push(it);
    });
    const orderedKeys = [...catOrder.filter(k => grouped.has(k)), ...[...grouped.keys()].filter(k => !catOrder.includes(k))];
    menuHost.innerHTML = orderedKeys.map(k => {
      const list = grouped.get(k) || [];
      return `
        <div class="v3-cat-block">
          <div class="v3-cat-block-head">
            <h3>${escapeHtml(V2_CATEGORY_LABELS[k] || k)}</h3>
            <span>${list.length} items</span>
          </div>
          <div class="v3-food-grid">${list.map(renderGridCard).join('')}</div>
        </div>
      `;
    }).join('');
  } else {
    const title = q
      ? `Results for "${q}"`
      : (V2_CATEGORY_LABELS[activeCategory] || 'Menu');
    menuHost.innerHTML = `
      <div class="v3-cat-block">
        <div class="v3-cat-block-head">
          <h3>${escapeHtml(title)}</h3>
          <span>${items.length} items</span>
        </div>
        <div class="v3-food-grid">${items.map(renderGridCard).join('')}</div>
      </div>
    `;
  }
}

/* Delivery Notes Bottom Sheet (Works seamlessly across all views, styled for V3) */
function openDeliveryNotesModal() {
  const existingNote = (document.getElementById('coNote')?.value || '').trim();
  const ta = document.getElementById('v3DeliveryNotesTextarea');
  if (ta) ta.value = existingNote;
  updateV3DeliveryNoteCounter();
  syncV3DeliveryNotePresets();
  openModal('v3DeliveryNotesModal');
}

function updateV3DeliveryNoteCounter() {
  const ta = document.getElementById('v3DeliveryNotesTextarea');
  const cnt = document.getElementById('v3NotesCharCount');
  if (ta && cnt) cnt.textContent = String(ta.value.length);
}

function syncV3DeliveryNotePresets() {
  const ta = document.getElementById('v3DeliveryNotesTextarea');
  const cur = (ta?.value || '').toLowerCase();
  document.querySelectorAll('#v3DeliveryNotePresets .v3-note-preset-btn').forEach(btn => {
    const phrase = (btn.dataset.phrase || '').trim();
    const active = Boolean(phrase && cur.includes(phrase.toLowerCase()));
    btn.classList.toggle('is-active', active);
    const ic = btn.querySelector('i');
    if (ic) ic.className = active ? 'fa-solid fa-check' : 'fa-solid fa-plus';
  });
}

function appendV3DeliveryNote(phrase) {
  const ta = document.getElementById('v3DeliveryNotesTextarea');
  if (!ta) return;
  const parts = ta.value
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const idx = parts.findIndex(p => p.toLowerCase() === phrase.toLowerCase());
  if (idx >= 0) {
    parts.splice(idx, 1);
  } else {
    parts.push(phrase);
  }
  ta.value = parts.join(', ').slice(0, 200);
  updateV3DeliveryNoteCounter();
  syncV3DeliveryNotePresets();
}

function saveV3DeliveryNotes() {
  const ta = document.getElementById('v3DeliveryNotesTextarea');
  const val = (ta?.value || '').trim();
  const coNoteEl = document.getElementById('coNote');
  if (coNoteEl) coNoteEl.value = val;
  const prevEl = document.getElementById('coDeliveryNotePreview');
  const actEl = document.getElementById('coDeliveryNoteAction');
  if (prevEl) {
    prevEl.textContent = val || 'Instructions to reach location';
    prevEl.classList.toggle('has-val', Boolean(val));
  }
  if (actEl) actEl.textContent = val ? 'Edit' : 'Add';
  closeModal('v3DeliveryNotesModal');
}

/* ==========================================================================
   9. BOOTSTRAP
   ========================================================================== */
document.addEventListener('DOMContentLoaded', () => {
  // Restore last open customer view if returning (unless payment callback overrides it)
  try {
    const savedView = localStorage.getItem(CUSTOMER_VIEW_KEY);
    if (savedView && ['menu', 'track', 'account'].includes(savedView) && !new URLSearchParams(window.location.search).get('pay_status')) {
      switchCustomerView(savedView, true);
    }
  } catch {}

  // Run menu load & session check in parallel for instant startup
  loadMenuAndSettings();
  handlePaymentReturnCallback();
  sb.auth.getSession().then(({ data: { session } }) => handleAuthSessionChange(session));

  sb.auth.onAuthStateChange((_event, sess) => {
    handleAuthSessionChange(sess);
  });

  setupRealtime();
  setInterval(updateClockUI, 1000);
});
