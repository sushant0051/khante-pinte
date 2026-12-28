/* ==========================================================================
   KHANTE PINTE — Shared Supabase Client, API Helper, Nepal Time & Utilities
   ========================================================================== */

const SUPABASE_URL = 'https://edxvoeukhxcnrqqbfmaw.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_QXczNhoh88Cw0WdbYpuvbA_DfdzUKpx';
const KHANTE_API_URL = `${SUPABASE_URL}/functions/v1/khante-api`;

function getPortalAuthStorageKey() {
  const path = (window.location.pathname || '').toLowerCase();
  if (path.includes('owner')) return 'kp_auth_owner_v1';
  if (path.includes('rider')) return 'kp_auth_rider_v1';
  return 'kp_auth_customer_v1';
}

const KP_PORTAL_STORAGE_KEY = getPortalAuthStorageKey();

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    storageKey: KP_PORTAL_STORAGE_KEY,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true
  },
  global: {
    fetch: (url, opts = {}) => fetch(url, { ...opts, cache: 'no-store' })
  }
});

const KP_SETTINGS_CHANNEL_NAME = 'kp_store_settings_sync_v1';
function broadcastStoreSettingsUpdate(settingsObj) {
  if (!settingsObj || typeof settingsObj !== 'object') return;
  try {
    localStorage.setItem('kp_cached_settings_v1', JSON.stringify(settingsObj));
    localStorage.setItem('kp_settings_sync_ping', String(Date.now()));
  } catch {}
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(KP_SETTINGS_CHANNEL_NAME);
      ch.postMessage({ type: 'store_settings_updated', data: settingsObj });
      ch.close();
    }
  } catch {}
}

const LOCAL_KEYS = {
  CART: 'kp_cart_prod_v1',
  RECENT_ORDERS: 'kp_recent_order_codes_v1'
};

const ORDER_STATUSES = [
  { key: 'placed', label: 'Order Placed', icon: 'fa-receipt', pct: 12 },
  { key: 'confirmed', label: 'Confirmed', icon: 'fa-check', pct: 30 },
  { key: 'preparing', label: 'Preparing', icon: 'fa-fire-burner', pct: 50 },
  { key: 'assigned', label: 'Rider Assigned', icon: 'fa-motorcycle', pct: 68 },
  { key: 'out_for_delivery', label: 'On the Way', icon: 'fa-route', pct: 86 },
  { key: 'delivered', label: 'Delivered', icon: 'fa-circle-check', pct: 100 }
];

const CATEGORY_ICONS = {
  momo: 'fa-bowl-food',
  khaja: 'fa-utensils',
  starter: 'fa-fire-burner',
  shitan: 'fa-drumstick-bite',
  bhojan: 'fa-bowl-rice',
  curry: 'fa-plate-wheat',
  pizza: 'fa-pizza-slice',
  burger: 'fa-burger',
  salad: 'fa-leaf',
  sweets: 'fa-cake-candles',
  beverages: 'fa-bottle-droplet',
  liquors: 'fa-wine-bottle',
  party: 'fa-champagne-glasses',
  cigarettes: 'fa-smoking'
};

const CATEGORY_DEFAULT_IMAGES = {
  momo: 'assets/menu/momo-steam.jpg',
  khaja: 'assets/menu/chowmein.jpg',
  starter: 'assets/menu/chatpate.jpg',
  shitan: 'assets/menu/sekuwa.jpg',
  bhojan: 'assets/menu/biryani.jpg',
  curry: 'assets/menu/curry-meat.jpg',
  pizza: 'assets/menu/pizza.jpg',
  burger: 'assets/menu/burger.jpg',
  salad: 'assets/menu/salad.jpg',
  sweets: 'assets/menu/cake.jpg',
  beverages: 'assets/menu/coke.jpg',
  liquors: 'assets/menu/liquor-default.jpg',
  party: 'assets/menu/party-default.jpg',
  cigarettes: 'assets/menu/cigarette-default.jpg'
};

function resolveMenuImage(item) {
  if (!item) return 'assets/menu/momo-steam.jpg';
  if (item.name && item.name.toLowerCase().includes('ras malai')) return 'assets/menu/rasmalai.jpg';
  if (item.image_url) return item.image_url;
  return CATEGORY_DEFAULT_IMAGES[item.category] || 'assets/menu/momo-steam.jpg';
}

async function callKhanteApi(payload) {
  const { data: { session } } = await sb.auth.getSession();
  const headers = {
    'Content-Type': 'application/json',
    'apikey': SUPABASE_PUBLISHABLE_KEY
  };
  if (session?.access_token) {
    headers['Authorization'] = `Bearer ${session.access_token}`;
  }

  const res = await fetch(KHANTE_API_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

const KHANTE_BUSINESS_URL = `${SUPABASE_URL}/functions/v1/khante-business`;

async function callKhanteBusiness(payload) {
  const { data: { session } } = await sb.auth.getSession();
  const headers = {
    'Content-Type': 'application/json',
    'apikey': SUPABASE_PUBLISHABLE_KEY
  };
  if (session?.access_token) {
    headers['Authorization'] = `Bearer ${session.access_token}`;
  }

  const res = await fetch(KHANTE_BUSINESS_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* ==========================================================================
   UNIFIED SALES & CREDIT ACCOUNTING HELPERS (Owner Credit & Rider Credit Rules)
   - Owner Credit: NOT added to sales until paid (partial payments count only paid part)
   - Rider Credit: NEVER added to sales or rider commission (paid or unpaid);
     if unpaid past due date (default 90d / 3m, owner-editable), deducted from rider salary!
   ========================================================================== */
function getOrderRealizedSales(o) {
  if (!o || o.status === 'cancelled') return 0;
  const cType = String(o.credit_type || 'none');
  if (cType === 'rider_credit') return 0; // Never added to sales whether paid or unpaid
  if (cType === 'owner_credit') {
    if (o.credit_status === 'paid') return Math.max(0, Number(o.total || 0));
    if (o.credit_status === 'partial') return Math.min(Number(o.total || 0), Math.max(0, Number(o.credit_paid_amount || 0)));
    return 0; // Unpaid owner credit is NOT in sales until paid
  }
  return Math.max(0, Number(o.total || 0));
}

function getOrderCreditBalance(o) {
  if (!o || o.status === 'cancelled') return 0;
  const cType = String(o.credit_type || 'none');
  if (cType === 'none') return 0;
  if (o.credit_status === 'paid' || o.credit_status === 'deducted_from_salary') return 0;
  return Math.max(0, Number(o.total || 0) - Number(o.credit_paid_amount || 0));
}

function isCreditOverdue(o) {
  if (!o || o.status === 'cancelled') return false;
  if (String(o.credit_type || 'none') === 'none') return false;
  if (!['unpaid', 'partial'].includes(String(o.credit_status || ''))) return false;
  if (!o.credit_due_at) return false;
  return new Date(o.credit_due_at).getTime() <= Date.now();
}

function formatCreditDueCountdown(o) {
  if (!o || !o.credit_due_at) return 'No due date';
  if (o.credit_status === 'paid') return 'Settled Paid';
  if (o.credit_status === 'deducted_from_salary') return 'Deducted from Salary';
  const diffDays = Math.ceil((new Date(o.credit_due_at).getTime() - Date.now()) / 86400000);
  if (diffDays < 0) return `Overdue by ${Math.abs(diffDays)}d`;
  if (diffDays === 0) return 'Due today';
  return `${diffDays}d left`;
}

/* ==========================================================================
   SHOW / HIDE PASSWORD EYE ICON & 5-ATTEMPT / 2-MIN HOLD HELPERS
   ========================================================================== */
const KP_EYE_SHOW_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
const KP_EYE_HIDE_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6.4 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3.6 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/></svg>';

function kpTogglePasswordVisibility(inputId, btn) {
  const inp = document.getElementById(inputId);
  if (!inp) return;
  const showing = inp.type === 'text';
  inp.type = showing ? 'password' : 'text';
  const nextVisible = !showing;
  if (btn) {
    btn.innerHTML = nextVisible ? KP_EYE_HIDE_SVG : KP_EYE_SHOW_SVG;
    btn.classList.toggle('is-visible', nextVisible);
    const lbl = nextVisible ? 'Hide password' : 'Show password';
    btn.title = lbl;
    btn.setAttribute('aria-label', lbl);
    btn.setAttribute('aria-pressed', nextVisible ? 'true' : 'false');
  }
}

const _kpHoldTimers = {};
const _kpHoldState = {};
const KP_HOLD_PREFIX = 'kp_pw_hold_v2_';

function kpGetDeviceId() {
  const key = 'kp_device_id_v1';
  try {
    let id = localStorage.getItem(key);
    if (!id || id.length < 8) {
      const arr = new Uint32Array(4);
      if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(arr);
      else for (let i = 0; i < 4; i++) arr[i] = Math.floor(Math.random() * 0xffffffff);
      id = 'dev_' + Array.from(arr).map(n => n.toString(36)).join('');
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return 'dev_fallback';
  }
}

function kpFormatHoldTimer(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}m ${String(r).padStart(2, '0')}s` : `${r}s`;
}

// Clock-skew-proof expiry calculation using server remaining_seconds first
function kpComputeHoldMs(remainingSeconds, lockedUntilIso) {
  const rem = Number(remainingSeconds);
  if (Number.isFinite(rem) && rem > 0) {
    return Date.now() + Math.ceil(rem) * 1000;
  }
  if (lockedUntilIso) {
    const ms = typeof lockedUntilIso === 'number' ? lockedUntilIso : new Date(lockedUntilIso).getTime();
    if (Number.isFinite(ms) && ms > Date.now()) return ms;
  }
  return 0;
}

function kpGetLocalHoldUntil(key) {
  const fullKey = `${KP_HOLD_PREFIX}${key}`;
  let ms = 0;
  try { ms = Math.max(ms, Number(localStorage.getItem(fullKey) || 0)); } catch {}
  try { ms = Math.max(ms, Number(sessionStorage.getItem(fullKey) || 0)); } catch {}
  if (!Number.isFinite(ms) || ms <= Date.now()) {
    try { localStorage.removeItem(fullKey); } catch {}
    try { sessionStorage.removeItem(fullKey); } catch {}
    return 0;
  }
  return ms;
}

function kpSetLocalHoldUntil(key, holdUntilMs) {
  const fullKey = `${KP_HOLD_PREFIX}${key}`;
  const ms = Number(holdUntilMs);
  if (!Number.isFinite(ms) || ms <= Date.now()) {
    try { localStorage.removeItem(fullKey); } catch {}
    try { sessionStorage.removeItem(fullKey); } catch {}
    return 0;
  }
  try { localStorage.setItem(fullKey, String(ms)); } catch {}
  try { sessionStorage.setItem(fullKey, String(ms)); } catch {}
  return ms;
}

function kpGetActivePortalHold(portal, email = '') {
  const normEmail = String(email || '').trim().toLowerCase();
  const pHold = kpGetLocalHoldUntil(`portal_${portal}`);
  const eHold = normEmail ? kpGetLocalHoldUntil(`${portal}_${normEmail}`) : 0;
  return Math.max(pHold, eHold);
}

function kpSetPortalHold(portal, email, holdUntilMs) {
  const normEmail = String(email || '').trim().toLowerCase();
  const ms = kpSetLocalHoldUntil(`portal_${portal}`, holdUntilMs);
  if (normEmail) kpSetLocalHoldUntil(`${portal}_${normEmail}`, holdUntilMs);
  return ms;
}

function kpClearPortalHold(portal, noticeId, btnId, idleBtnHtml) {
  if (_kpHoldTimers[portal]) {
    clearInterval(_kpHoldTimers[portal]);
    delete _kpHoldTimers[portal];
  }
  delete _kpHoldState[portal];
  const prefixes = [`${KP_HOLD_PREFIX}portal_${portal}`, `${KP_HOLD_PREFIX}${portal}_`];
  [localStorage, sessionStorage].forEach((store) => {
    try {
      const toDel = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k && prefixes.some(p => k === p || k.startsWith(p))) toDel.push(k);
      }
      toDel.forEach(k => store.removeItem(k));
    } catch {}
  });
  const notice = noticeId ? document.getElementById(noticeId) : null;
  if (notice) { notice.classList.add('hidden'); notice.classList.remove('is-locked'); notice.innerHTML = ''; }
  const btn = btnId ? document.getElementById(btnId) : null;
  if (btn) { btn.disabled = false; if (idleBtnHtml) btn.innerHTML = idleBtnHtml; }
}

function kpStartHoldCountdown(portal, holdUntilMs, noticeId, btnId, idleBtnHtml) {
  if (_kpHoldTimers[portal]) {
    clearInterval(_kpHoldTimers[portal]);
    delete _kpHoldTimers[portal];
  }
  _kpHoldState[portal] = { holdUntilMs, noticeId, btnId, idleBtnHtml };
  const tick = () => {
    const remSec = Math.ceil((holdUntilMs - Date.now()) / 1000);
    const notice = noticeId ? document.getElementById(noticeId) : null;
    const btn = btnId ? document.getElementById(btnId) : null;
    if (remSec <= 0) {
      kpClearPortalHold(portal, noticeId, btnId, idleBtnHtml);
      return;
    }
    const label = kpFormatHoldTimer(remSec);
    if (notice) {
      notice.classList.remove('hidden');
      notice.classList.add('is-locked');
      notice.innerHTML = `<i class="fa-regular fa-clock"></i><span>Too many failed attempts. Please wait <strong>${label}</strong> before trying again.</span>`;
    }
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<i class="fa-regular fa-clock"></i> Try again in ${label}`;
    }
  };
  tick();
  _kpHoldTimers[portal] = setInterval(tick, 1000);
}

async function kpRestorePortalHold(portal, email, noticeId, btnId, idleBtnHtml) {
  const normEmail = String(email || '').trim().toLowerCase();
  const localHold = kpGetActivePortalHold(portal, normEmail);
  if (localHold > Date.now()) {
    kpStartHoldCountdown(portal, localHold, noticeId, btnId, idleBtnHtml);
  }
  // Always sync with authoritative server state so stale local locks never false-block
  try {
    const res = await callKhanteApi({
      action: 'check_login_hold',
      portal,
      email: normEmail,
      device_id: kpGetDeviceId()
    });
    if (res?.locked) {
      const ms = kpComputeHoldMs(res.remaining_seconds, res.locked_until);
      if (ms > Date.now()) {
        kpSetPortalHold(portal, normEmail, ms);
        kpStartHoldCountdown(portal, ms, noticeId, btnId, idleBtnHtml);
        return true;
      }
    }
    // Server says NOT locked -> clear any stale local hold immediately
    if (localHold > Date.now() || _kpHoldState[portal]) {
      kpClearPortalHold(portal, noticeId, btnId, idleBtnHtml);
    }
  } catch {}
  return false;
}

function kpSyncActiveHoldTimers() {
  Object.keys(_kpHoldState).forEach((portal) => {
    const st = _kpHoldState[portal];
    if (st && st.holdUntilMs > Date.now()) {
      kpStartHoldCountdown(portal, st.holdUntilMs, st.noticeId, st.btnId, st.idleBtnHtml);
    }
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('pageshow', kpSyncActiveHoldTimers);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) kpSyncActiveHoldTimers();
  });
}

async function kpSecurePasswordLogin(portal, email, password, noticeId, btnId, idleBtnHtml) {
  const normEmail = String(email || '').trim().toLowerCase();
  // Clear non-locked warning before submitting so a fresh try feels clean
  const noticePre = noticeId ? document.getElementById(noticeId) : null;
  if (noticePre && !noticePre.classList.contains('is-locked')) {
    noticePre.classList.add('hidden');
    noticePre.innerHTML = '';
  }

  try {
    const res = await callKhanteApi({
      action: 'secure_password_login',
      portal,
      email: normEmail,
      password,
      device_id: kpGetDeviceId()
    });
    kpClearPortalHold(portal, noticeId, btnId, idleBtnHtml);
    if (res?.session?.access_token && res?.session?.refresh_token) {
      const { error: setErr } = await sb.auth.setSession({
        access_token: res.session.access_token,
        refresh_token: res.session.refresh_token
      });
      if (setErr) throw setErr;
    }
    return res;
  } catch (err) {
    if (err?.data?.locked && (err?.data?.remaining_seconds || err?.data?.locked_until)) {
      const ms = kpComputeHoldMs(err.data.remaining_seconds, err.data.locked_until);
      if (ms > Date.now()) {
        kpSetPortalHold(portal, normEmail, ms);
        kpStartHoldCountdown(portal, ms, noticeId, btnId, idleBtnHtml);
      }
      err.locked = true;
    } else if (err?.data?.attempts_left !== undefined && noticeId) {
      const notice = document.getElementById(noticeId);
      if (notice) {
        const left = Number(err.data.attempts_left);
        notice.classList.remove('hidden', 'is-locked');
        notice.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i><span>Incorrect email or password. <strong>${left}</strong> attempt${left === 1 ? '' : 's'} remaining.</span>`;
      }
    }
    throw err;
  }
}

async function kpGenerateOrderCode() {
  try {
    const res = await callKhanteApi({ action: 'generate_order_code' });
    if (res?.order_code) return res.order_code;
  } catch {}
  return `KP-${Math.floor(100000 + Math.random() * 900000)}`;
}

/* ==========================================================================
   DAILY ORDER COUNTER HELPERS (1, 2, 3... per Restaurant Shift — Nepal Time)
   Shift runs 9:00 PM – 4:00 AM NPT; counter resets at 6:00 AM NPT so the whole
   night shift counts continuously and starts from #1 on the next day's shift.
   Keeps existing order_code (KP-xxxxxx) intact.
   ========================================================================== */
const KP_SHIFT_RESET_HOUR_NPT = 6;

function getNepalShiftDateKey(dateLike) {
  const d = dateLike ? new Date(dateLike) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  // Convert to Nepal Time (UTC+5:45) and subtract 6h shift cutoff
  const shiftMs = d.getTime() + (5 * 60 + 45 - KP_SHIFT_RESET_HOUR_NPT * 60) * 60 * 1000;
  const shifted = new Date(shiftMs);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getNepalDateKey(dateLike) {
  return getNepalShiftDateKey(dateLike);
}

function getOrderDailyNumber(order, allOrders = null) {
  if (!order) return null;
  const direct = Number(order.daily_order_number);
  if (Number.isInteger(direct) && direct > 0) return direct;
  if (!Array.isArray(allOrders) || allOrders.length === 0 || !order.created_at) return null;

  const dayKey = order.daily_order_date || getNepalShiftDateKey(order.created_at);
  if (!dayKey) return null;

  const sameDay = allOrders
    .filter(x => x && (x.daily_order_date || getNepalShiftDateKey(x.created_at)) === dayKey)
    .sort((a, b) => {
      const diff = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      if (diff !== 0) return diff;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });

  const idx = sameDay.findIndex(x =>
    (order.id && x.id === order.id) ||
    (order.order_code && x.order_code === order.order_code)
  );
  return idx >= 0 ? idx + 1 : null;
}

function renderDailyOrderBadge(order, allOrders = null, extraClass = '') {
  const num = getOrderDailyNumber(order, allOrders);
  if (!num) return '';
  return `<span class="daily-order-badge${extraClass ? ' ' + extraClass : ''}" title="Daily Order #${num}">#${num}</span>`;
}

function formatOrderTitleCode(order, allOrders = null) {
  if (!order) return '';
  const num = getOrderDailyNumber(order, allOrders);
  const code = order.order_code || '';
  if (num && code) return `#${num} (${code})`;
  if (num) return `#${num}`;
  return code;
}

/* ==========================================================================
   DYNAMIC STORE HOURS, WHATSAPP & CONTACT HELPERS (Owner-Editable in DB)
   ========================================================================== */
function parseStoreTimeMinutes(hhmm, fallbackMin) {
  const s = String(hhmm || '').trim();
  const m = s.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) return fallbackMin;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatStoreTime12h(hhmm, compact = false) {
  const totalMin = parseStoreTimeMinutes(hhmm, 21 * 60);
  const h24 = Math.floor(totalMin / 60) % 24;
  const min = totalMin % 60;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  if (compact && min === 0) return `${h12} ${ampm}`;
  return `${h12}:${String(min).padStart(2, '0')} ${ampm}`;
}

function getStoreScheduleLabels(settings = null) {
  const cfg = settings || (typeof storeSettings !== 'undefined' ? storeSettings : {}) || {};
  const openTime = String(cfg.auto_open_time || '21:00').trim() || '21:00';
  const closeTime = String(cfg.auto_close_time || '04:00').trim() || '04:00';
  const openMin = parseStoreTimeMinutes(openTime, 21 * 60);
  const closeMin = parseStoreTimeMinutes(closeTime, 4 * 60);
  const is24h = openMin === closeMin;
  const openLabel = formatStoreTime12h(openTime, false);
  const closeLabel = formatStoreTime12h(closeTime, false);
  const openShort = formatStoreTime12h(openTime, true);
  const closeShort = formatStoreTime12h(closeTime, true);
  return {
    openTime,
    closeTime,
    openMin,
    closeMin,
    is24h,
    openLabel,
    closeLabel,
    openShort,
    closeShort,
    rangeFull: is24h ? 'Open 24 Hours (NPT)' : `${openLabel} – ${closeLabel} NPT`,
    rangeNoTz: is24h ? 'Open 24 Hours' : `${openLabel} – ${closeLabel}`,
    rangeShort: is24h ? 'Open 24 Hours' : `${openShort} – ${closeShort}`
  };
}

function buildWhatsappHref(phone) {
  const digits = String(phone || '9804364438').replace(/\D/g, '');
  if (!digits) return 'https://wa.me/9779804364438';
  if (digits.length === 10 && digits.startsWith('9')) return `https://wa.me/977${digits}`;
  return `https://wa.me/${digits}`;
}

function getStoreContactConfig(settings = null) {
  const cfg = settings || (typeof storeSettings !== 'undefined' ? storeSettings : {}) || {};
  const primaryPhone = String(cfg.business_phone || '9822551213').trim() || '9822551213';
  const secondaryPhone = String(cfg.secondary_phone ?? '9849073408').trim();
  const whatsappNumber = String(cfg.whatsapp_number || '9804364438').trim() || '9804364438';
  const primaryLabel = String(cfg.contact_label_primary || 'Kitchen Desk').trim() || 'Kitchen Desk';
  const secondaryLabel = String(cfg.contact_label_secondary || 'Delivery Support').trim() || 'Delivery Support';
  const address = String(cfg.business_address || 'Biratnagar, Morang, Nepal').trim() || 'Biratnagar, Morang, Nepal';
  const telLine = [primaryPhone, secondaryPhone].filter(Boolean).join(' / ');
  return {
    primaryPhone,
    secondaryPhone,
    whatsappNumber,
    whatsappHref: buildWhatsappHref(whatsappNumber),
    primaryLabel,
    secondaryLabel,
    address,
    telLine
  };
}

/* ==========================================================================
   NEPAL TIME ENGINE (UTC+5:45 • Dynamic Owner-Configurable Auto Schedule)
   ========================================================================== */
function getNepalTimeParts(hoursOverride = 'auto', settings = null) {
  const sched = getStoreScheduleLabels(settings);
  const nptMs = Date.now() + (5 * 60 + 45) * 60 * 1000;
  const d = new Date(nptMs);
  const hours24 = d.getUTCHours();
  const minutes = d.getUTCMinutes();
  const seconds = d.getUTCSeconds();
  const pad = n => String(n).padStart(2, '0');

  const nowSec = hours24 * 3600 + minutes * 60 + seconds;
  const openSec = sched.openMin * 60;
  const closeSec = sched.closeMin * 60;
  const daySec = 24 * 3600;

  let isScheduleOpen = false;
  let diffSec = 0;

  if (sched.is24h) {
    isScheduleOpen = true;
    diffSec = 0;
  } else if (openSec < closeSec) {
    // Same-day schedule (e.g. 10:00 – 22:00)
    isScheduleOpen = nowSec >= openSec && nowSec < closeSec;
    if (isScheduleOpen) {
      diffSec = closeSec - nowSec;
    } else {
      diffSec = nowSec < openSec ? (openSec - nowSec) : (daySec - nowSec + openSec);
    }
  } else {
    // Overnight schedule (e.g. 21:00 – 04:00)
    isScheduleOpen = nowSec >= openSec || nowSec < closeSec;
    if (isScheduleOpen) {
      diffSec = nowSec >= openSec ? (daySec - nowSec + closeSec) : (closeSec - nowSec);
    } else {
      diffSec = openSec - nowSec;
    }
  }

  const ch = Math.floor(diffSec / 3600);
  const cm = Math.floor((diffSec % 3600) / 60);
  const cs = diffSec % 60;
  const countdownStr = sched.is24h ? '24 Hours' : `${ch}h ${pad(cm)}m ${pad(cs)}s`;

  let effectiveOpen = isScheduleOpen;
  let overrideNote = '';
  if (hoursOverride === 'open') {
    effectiveOpen = true;
    overrideNote = ' (Extended)';
  } else if (hoursOverride === 'closed') {
    effectiveOpen = false;
    overrideNote = ' (Paused)';
  }

  return {
    hours24,
    minutes,
    seconds,
    isScheduleOpen,
    effectiveOpen,
    overrideNote,
    countdownStr,
    ...sched
  };
}

/* ==========================================================================
   REAL OPENSTREETMAP GEOCODING (Nominatim)
   ========================================================================== */
async function kpFetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    return await fetch(url, ctrl ? { ...options, signal: ctrl.signal } : options);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function reverseGeocodeNepal(lat, lng) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`;
    const res = await kpFetchWithTimeout(url, { headers: { 'Accept-Language': 'en' } }, 5000);
    if (res.ok) {
      const data = await res.json();
      const a = data?.address || {};
      const parts = [
        a.road || a.pedestrian || a.neighbourhood || a.suburb || a.hamlet,
        a.village || a.town || a.city_district || a.municipality || a.city,
        a.county || a.state_district
      ].filter(Boolean);
      const unique = [];
      for (const p of parts) {
        if (!unique.some(u => u.toLowerCase() === p.toLowerCase())) unique.push(p);
      }
      if (unique.length >= 2) return unique.slice(0, 3).join(', ');
      if (data && data.display_name) {
        return data.display_name.split(',').slice(0, 3).join(', ').trim();
      }
    }
  } catch {}
  try {
    const bRes = await kpFetchWithTimeout(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lng)}&localityLanguage=en`, {}, 5000);
    if (bRes.ok) {
      const b = await bRes.json();
      const parts = [b.locality, b.city, b.principalSubdivision].filter(Boolean);
      if (parts.length) return [...new Set(parts)].slice(0, 3).join(', ');
    }
  } catch {}
  return 'Selected Delivery Location';
}

async function searchAddressNepal(query) {
  try {
    // Softly bias Nominatim toward Biratnagar (Morang) while still allowing any Nepal location
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=np&viewbox=87.20,26.56,87.36,26.37&limit=5&q=${encodeURIComponent(query)}`;
    const res = await kpFetchWithTimeout(url, { headers: { 'Accept-Language': 'en' } }, 6500);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

/* ==========================================================================
   UI & FORMAT HELPERS
   ========================================================================== */
function getEffectivePrice(item) {
  if (!item) return 0;
  if (item.offer_price && Number(item.offer_price) > 0 && Number(item.offer_price) < Number(item.price)) {
    return Number(item.offer_price);
  }
  return Number(item.price || 0);
}

function getOfferPercent(item) {
  if (!item || !item.offer_price || Number(item.offer_price) >= Number(item.price)) return 0;
  return Math.round(((Number(item.price) - Number(item.offer_price)) / Number(item.price)) * 100);
}

const DEFAULT_REWARD_TIERS = [
  { name: 'Bronze',    min: 0,   max: 25,  discount_pct: 0,  free_delivery: false, icon: 'fa-medal',         badge_img: 'assets/rewards/bronze.png',    color: '#b45309', perk: 'Starter tier — earn points on every delivered order' },
  { name: 'Silver',    min: 25,  max: 40,  discount_pct: 3,  free_delivery: false, icon: 'fa-award',         badge_img: 'assets/rewards/silver.png',    color: '#64748b', perk: '3% instant tier discount on orders' },
  { name: 'Gold',      min: 40,  max: 60,  discount_pct: 5,  free_delivery: false, icon: 'fa-crown',         badge_img: 'assets/rewards/gold.png',      color: '#d97706', perk: '5% instant tier discount on orders' },
  { name: 'Platinum',  min: 60,  max: 80,  discount_pct: 7,  free_delivery: false, icon: 'fa-shield-halved', badge_img: 'assets/rewards/platinum.png',  color: '#0ea5e9', perk: '7% instant tier discount + priority prep' },
  { name: 'Diamond',   min: 80,  max: 100, discount_pct: 10, free_delivery: false, icon: 'fa-gem',           badge_img: 'assets/rewards/diamond.png',   color: '#2563eb', perk: '10% instant tier discount on orders' },
  { name: 'Diamond 2', min: 100, max: 125, discount_pct: 12, free_delivery: false, icon: 'fa-gem',           badge_img: 'assets/rewards/diamond-2.png', color: '#7c3aed', perk: '12% instant tier discount on orders' },
  { name: 'Diamond 3', min: 125, max: 150, discount_pct: 15, free_delivery: true,  icon: 'fa-trophy',        badge_img: 'assets/rewards/diamond-3.png', color: '#772728', perk: '15% VIP discount + Free Delivery' }
];

const REWARD_BADGE_BY_NAME = {
  'bronze':    'assets/rewards/bronze.png',
  'silver':    'assets/rewards/silver.png',
  'gold':      'assets/rewards/gold.png',
  'platinum':  'assets/rewards/platinum.png',
  'diamond':   'assets/rewards/diamond.png',
  'diamond 1': 'assets/rewards/diamond.png',
  'diamond 2': 'assets/rewards/diamond-2.png',
  'diamond2':  'assets/rewards/diamond-2.png',
  'diamond 3': 'assets/rewards/diamond-3.png',
  'diamond3':  'assets/rewards/diamond-3.png'
};

function getRewardTierBadgeSrc(tierOrName) {
  if (!tierOrName) return '';
  if (typeof tierOrName === 'object' && tierOrName.badge_img) return String(tierOrName.badge_img);
  const rawName = typeof tierOrName === 'string' ? tierOrName : String(tierOrName.name || '');
  const key = rawName.trim().toLowerCase().replace(/\s+/g, ' ');
  return REWARD_BADGE_BY_NAME[key] || '';
}

function renderRewardTierBadge(tier, size = 'md', extraClass = '') {
  const src = getRewardTierBadgeSrc(tier);
  const name = escapeHtml(typeof tier === 'string' ? tier : (tier?.name || 'Tier'));
  if (src) {
    return `<img src="${escapeHtml(src)}" alt="${name} badge" class="reward-tier-badge-img reward-tier-${size} ${extraClass}" loading="lazy" />`;
  }
  const icon = escapeHtml(tier?.icon || 'fa-award');
  const color = escapeHtml(tier?.color || '#772728');
  return `<span class="reward-tier-fallback reward-tier-${size} ${extraClass}" style="color:${color};"><i class="fa-solid ${icon}"></i></span>`;
}

function getRewardConfig(settings) {
  const s = settings || {};
  const enabled = s.rewards_enabled !== false;
  const spendPerPoint = Math.max(1, Number(s.reward_spend_per_point ?? 500));
  const pointsPerSpend = Math.max(0.01, Number(s.reward_points_per_spend ?? 1));
  const pointValue = Math.max(0, Number(s.reward_point_value ?? 10));
  const tiersRaw = Array.isArray(s.reward_tiers) && s.reward_tiers.length > 0 ? s.reward_tiers : DEFAULT_REWARD_TIERS;
  const tiers = [...tiersRaw]
    .map((t, i) => ({
      name: String(t.name || `Tier ${i + 1}`),
      min: Number(t.min ?? 0),
      max: Number(t.max ?? 9999),
      discount_pct: Math.max(0, Math.min(80, Number(t.discount_pct ?? 0))),
      free_delivery: Boolean(t.free_delivery),
      icon: String(t.icon || 'fa-award'),
      badge_img: String(t.badge_img || getRewardTierBadgeSrc(t.name) || ''),
      color: String(t.color || '#772728'),
      perk: String(t.perk || (Number(t.discount_pct || 0) > 0 ? `${t.discount_pct}% tier discount` : 'Earn & redeem points'))
    }))
    .sort((a, b) => a.min - b.min);
  return { enabled, spendPerPoint, pointsPerSpend, pointValue, tiers };
}

// Reward Points: exact proportional calculation across ALL amounts (e.g. Rs. 100 -> 0.2, 500 -> 1, 700 -> 1.4, 900 -> 1.8)
function calculateRewardPoints(amountRs, settingsOrSpend = 500) {
  const amt = Math.max(0, Number(amountRs) || 0);
  if (amt <= 0) return 0;
  let spendPerPt = 500;
  let ptsPerSpend = 1;
  if (typeof settingsOrSpend === 'object' && settingsOrSpend !== null) {
    const cfg = getRewardConfig(settingsOrSpend);
    if (!cfg.enabled) return 0;
    spendPerPt = cfg.spendPerPoint;
    ptsPerSpend = cfg.pointsPerSpend;
  } else {
    spendPerPt = Math.max(1, Number(settingsOrSpend) || 500);
  }
  return Math.round(((amt / spendPerPt) * ptsPerSpend) * 100) / 100;
}

function getCustomerRewardTier(points, settings) {
  const cfg = getRewardConfig(settings);
  const pts = Math.max(0, Number(points) || 0);
  const tiers = cfg.tiers;
  let currentIdx = 0;
  for (let i = 0; i < tiers.length; i++) {
    if (pts >= tiers[i].min) currentIdx = i;
  }
  const current = tiers[currentIdx] || tiers[0];
  const next = tiers[currentIdx + 1] || null;
  const span = next ? Math.max(1, next.min - current.min) : Math.max(1, current.max - current.min);
  const progressPct = next
    ? Math.min(100, Math.max(0, Math.round(((pts - current.min) / span) * 100)))
    : 100;
  const ptsToNext = next ? Math.max(0, Math.round((next.min - pts) * 100) / 100) : 0;
  return { current, next, progressPct, ptsToNext, currentIdx, tiers, cfg };
}

function formatPoints(pts) {
  const n = Math.round((Number(pts) || 0) * 100) / 100;
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, '');
}

/* ==========================================================================
   LIGHT / DARK MODE THEME TOGGLE (Auto System Default + Live OS Sync + Manual Switch)
   ========================================================================== */
const THEME_STORAGE_KEY = 'kp_theme_mode_v1';

function getSystemPreferredTheme() {
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function getSavedThemeOverride() {
  let saved = '';
  try { saved = localStorage.getItem(THEME_STORAGE_KEY) || ''; } catch {}
  return (saved === 'dark' || saved === 'light') ? saved : '';
}

function getEffectiveTheme() {
  return getSavedThemeOverride() || getSystemPreferredTheme();
}

function applyThemeMode(mode) {
  const root = document.documentElement;
  if (mode === 'dark' || mode === 'light') {
    try { localStorage.setItem(THEME_STORAGE_KEY, mode); } catch {}
  } else if (mode === 'system') {
    try { localStorage.removeItem(THEME_STORAGE_KEY); } catch {}
  }

  const saved = getSavedThemeOverride();
  const active = saved || getSystemPreferredTheme();
  // Always set explicit data-theme so EVERY [data-theme="dark"] rule & snow canvas works in System Dark Mode too!
  root.setAttribute('data-theme', active);
  root.setAttribute('data-theme-source', saved ? 'manual' : 'system');

  const iconEl = document.getElementById('themeToggleIcon');
  const btnEl = document.getElementById('themeToggleBtn');
  const tagEl = document.getElementById('themeModeTag');

  if (iconEl) {
    iconEl.className = active === 'dark' ? 'fa-solid fa-sun' : 'fa-solid fa-moon';
  }
  if (btnEl) {
    btnEl.title = active === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
    btnEl.setAttribute('aria-label', active === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode');
  }
  if (tagEl) {
    tagEl.textContent = saved
      ? (active === 'dark' ? 'Dark' : 'Light')
      : (active === 'dark' ? 'System · Dark' : 'System · Light');
  }

  // Keep mobile/browser status bar color in sync with active theme
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => {
    if (!m.media) m.setAttribute('content', active === 'dark' ? '#12100f' : '#f7f4f0');
  });
}

function toggleThemeMode() {
  const next = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
  applyThemeMode(next);
}

// Apply theme immediately on script parse (follows OS System theme unless user manually changed it)
(function () {
  applyThemeMode(getSavedThemeOverride() || null);
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onOsChange = () => {
      if (!getSavedThemeOverride()) {
        applyThemeMode(null);
      }
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onOsChange);
    } else if (typeof mq.addListener === 'function') {
      mq.addListener(onOsChange);
    }
  }
})();

document.addEventListener('DOMContentLoaded', () => {
  applyThemeMode(getSavedThemeOverride() || null);
});

function haversineKmClient(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

const KP_FALLBACK_ZONE_COORDS = {
  // Rs. 100 Biratnagar inner zones (used only if center_lat/lng are not explicitly set in DB)
  'buspark': { lat: 26.4479, lng: 87.2747, rad: 0.9 },
  'pichara': { lat: 26.4728, lng: 87.2749, rad: 0.9 },
  'panchamukhi chowk': { lat: 26.4622, lng: 87.2798, rad: 0.9 },
  'janapath': { lat: 26.4586, lng: 87.2836, rad: 0.9 },
  'kamat chowk': { lat: 26.4694, lng: 87.2839, rad: 0.9 },
  'sukrabare': { lat: 26.4776, lng: 87.2815, rad: 0.9 },
  'roadses': { lat: 26.4472, lng: 87.2804, rad: 0.9 },
  'koshi project': { lat: 26.4582, lng: 87.2768, rad: 0.9 },
  'covid': { lat: 26.4606, lng: 87.2811, rad: 0.9 },
  'degree campus area': { lat: 26.4548, lng: 87.2874, rad: 1.0 },
  'sastham': { lat: 26.4648, lng: 87.2738, rad: 0.9 },
  'veterinary chowk': { lat: 26.4665, lng: 87.2762, rad: 0.9 },
  'panchali': { lat: 26.4452, lng: 87.2775, rad: 0.9 },
  'prasasan chowk': { lat: 26.4535, lng: 87.2791, rad: 0.9 },
  // Rs. 150 Biratnagar outer zones
  'rani': { lat: 26.4048, lng: 87.2765, rad: 1.5 },
  'jogbani': { lat: 26.3982, lng: 87.2745, rad: 1.5 },
  'mills area': { lat: 26.4158, lng: 87.2782, rad: 1.4 },
  'maiti nepal': { lat: 26.4112, lng: 87.2752, rad: 1.2 },
  'adarsha tole': { lat: 26.4332, lng: 87.2778, rad: 1.1 },
  'oil nigam': { lat: 26.4945, lng: 87.2795, rad: 1.2 },
  'dudh faram': { lat: 26.4892, lng: 87.2762, rad: 1.1 },
  'dhat': { lat: 26.4848, lng: 87.2825, rad: 1.1 },
  'tanki': { lat: 26.5175, lng: 87.2782, rad: 1.8 },
  'barampura': { lat: 26.4735, lng: 87.2625, rad: 1.2 },
  'football chowk': { lat: 26.4368, lng: 87.2828, rad: 1.1 },
  'pushpalal chowk': { lat: 26.4828, lng: 87.2796, rad: 1.1 }
};

function matchDeliveryZoneClient(zones, addressText, landmarkText, lat, lng) {
  const active = (zones || []).filter(z => z && z.is_active !== false);
  if (active.length === 0) return null;

  // 1. Explicit text/keyword match first (ignore generic "Koshi Province" so it never falsely matches "Koshi Project")
  const cleanedHaystack = `${addressText || ''} ${landmarkText || ''}`
    .toLowerCase()
    .replace(/\bkoshi\s+province\b/g, ' ')
    .replace(/\bprovince\s+no\.?\s*1\b/g, ' ')
    .trim();

  if (cleanedHaystack) {
    let bestTextZone = null;
    let bestTokenLen = 0;
    for (const z of active) {
      const zName = String(z.name || '').trim().toLowerCase();
      const tokens = [
        zName,
        ...String(z.keywords || '').split(',').map(k => k.trim().toLowerCase())
      ].filter(t => t.length >= 2 && !(zName === 'koshi project' && t === 'koshi'));

      for (const tok of tokens) {
        if (cleanedHaystack.includes(tok) && tok.length > bestTokenLen) {
          bestTokenLen = tok.length;
          bestTextZone = z;
        }
      }
    }
    if (bestTextZone) return bestTextZone;
  }

  // 2. GPS proximity match (DB center_lat/lng first, then Biratnagar zone fallback coordinates)
  let bestGpsZone = null;
  let bestGpsDist = Infinity;
  if (lat !== null && lng !== null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
    const pLat = Number(lat);
    const pLng = Number(lng);
    for (const z of active) {
      let zLat = (z.center_lat !== null && z.center_lat !== undefined && Number.isFinite(Number(z.center_lat))) ? Number(z.center_lat) : null;
      let zLng = (z.center_lng !== null && z.center_lng !== undefined && Number.isFinite(Number(z.center_lng))) ? Number(z.center_lng) : null;
      let zRad = Number(z.radius_km) > 0 ? Number(z.radius_km) : null;

      if (zLat === null || zLng === null) {
        const fb = KP_FALLBACK_ZONE_COORDS[String(z.name || '').trim().toLowerCase()];
        if (fb) {
          zLat = fb.lat;
          zLng = fb.lng;
          zRad = zRad || fb.rad;
        }
      }

      if (zLat !== null && zLng !== null && zRad && zRad > 0) {
        const d = haversineKmClient(zLat, zLng, pLat, pLng);
        if (d <= zRad && d < bestGpsDist) {
          bestGpsDist = d;
          bestGpsZone = z;
        }
      }
    }
  }
  return bestGpsZone;
}

function computeRiderMonthlyPayroll(rider, allOrders) {
  const cycleStartIso = rider.payroll_cycle_start || rider.created_at || new Date().toISOString();
  const cycleStartMs = new Date(cycleStartIso).getTime();
  const nowMs = Date.now();
  const cycleDays = Math.max(1, Math.ceil((nowMs - cycleStartMs) / 86400000));

  // Unpaid running cycle: counts delivered orders not yet settled by a payout.
  // STRICT RULE: Rider Credit orders NEVER count in commission or sales (paid or unpaid)!
  const unpaidDelivered = (allOrders || []).filter(o =>
    o.rider_id === rider.id &&
    o.status === 'delivered' &&
    !o.settled_payout_id &&
    String(o.credit_type || 'none') !== 'rider_credit'
  );

  // Active Rider Credits given by this rider (not yet paid or salary-deducted)
  const activeRiderCredits = (allOrders || []).filter(o =>
    o.rider_id === rider.id &&
    o.status !== 'cancelled' &&
    String(o.credit_type || 'none') === 'rider_credit' &&
    ['unpaid', 'partial'].includes(String(o.credit_status || '')) &&
    !o.credit_deducted_payout_id
  );
  const overdueRiderCredits = activeRiderCredits.filter(o =>
    o.credit_due_at && new Date(o.credit_due_at).getTime() <= nowMs
  );
  const activeCreditTotal = activeRiderCredits.reduce((s, o) => s + getOrderCreditBalance(o), 0);
  const overdueCreditDeduction = overdueRiderCredits.reduce((s, o) => s + getOrderCreditBalance(o), 0);

  const cycleSales = unpaidDelivered.reduce((s, o) => s + Number(o.total || 0), 0);
  const cycleTips = unpaidDelivered.reduce((s, o) => s + Number(o.rider_tip || 0), 0);
  const deliveriesCount = unpaidDelivered.length;

  const payType = rider.pay_type || 'salary_commission';
  const monthlySalary = Math.max(0, Number(rider.monthly_salary || 0));
  const perDeliveryRate = Math.max(0, Number(rider.per_delivery_rate || 50));
  const baseSalary = (payType === 'salary' || payType === 'salary_commission') ? monthlySalary : 0;
  const proratedSalary = baseSalary > 0 ? Math.round((baseSalary / 30) * cycleDays) : 0;
  const perDropPay = (payType === 'commission') ? deliveriesCount * perDeliveryRate : 0;
  const target = Math.max(0, Number(rider.monthly_sales_target ?? 300000));
  const commRate = Math.max(0, Number(rider.commission_rate ?? 2));
  const unlockedBonus = target > 0 && cycleSales >= target;
  const commissionBonus = unlockedBonus ? Math.round((cycleSales * commRate) / 100) : 0;
  const progressPct = target > 0 ? Math.min(100, Math.round((cycleSales / target) * 100)) : 100;
  const remainingToTarget = Math.max(0, target - cycleSales);
  const grossPayout = Math.max(0, Math.round(baseSalary + perDropPay + commissionBonus + cycleTips));
  const payableAdjustment = Math.round(Number(rider.payable_adjustment || 0));
  const calculatedPayout = Math.max(0, Math.round(grossPayout + payableAdjustment - overdueCreditDeduction));
  const hasCustomPayable = rider.custom_payable_amount !== null && rider.custom_payable_amount !== undefined && String(rider.custom_payable_amount).trim() !== '';
  const customPayableAmount = hasCustomPayable ? Math.max(0, Math.round(Number(rider.custom_payable_amount) || 0)) : null;
  const totalPayout = hasCustomPayable ? customPayableAmount : calculatedPayout;
  const payableNote = String(rider.payable_note || '').trim();

  return {
    payType,
    cycleStartIso,
    cycleDays,
    deliveriesCount,
    monthlyDeliveries: deliveriesCount,
    monthlySales: cycleSales,
    cycleSales,
    monthlyTips: cycleTips,
    tipsTotal: cycleTips,
    baseSalary,
    proratedSalary,
    perDeliveryRate,
    perDropPay,
    dropPay: perDropPay,
    target,
    targetSales: target,
    commRate,
    commissionRate: commRate,
    unlockedBonus,
    targetMet: unlockedBonus,
    commissionBonus,
    progressPct,
    remainingToTarget,
    activeRiderCreditsCount: activeRiderCredits.length,
    activeCreditTotal,
    overdueRiderCreditsCount: overdueRiderCredits.length,
    overdueCreditDeduction,
    payableAdjustment,
    hasCustomPayable,
    customPayableAmount,
    payableNote,
    grossPayout,
    calculatedPayout,
    totalPayout,
    lastPaidAt: rider.last_paid_at || null,
    lastPaidAmount: Number(rider.last_paid_amount || 0)
  };
}

function renderReviewStarsHtml(rating) {
  const r = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  let html = '<span class="review-stars-inline" aria-label="' + r + ' out of 5 stars">';
  for (let i = 1; i <= 5; i++) {
    html += `<i class="${i <= r ? 'fa-solid' : 'fa-regular'} fa-star"></i>`;
  }
  html += '</span>';
  return html;
}

function formatShortDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return '—';
  }
}

function formatRs(num) {
  return `Rs. ${Number(num || 0).toLocaleString('en-NP')}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getInitials(name) {
  if (!name) return 'KP';
  const parts = name.trim().split(/\s+/);
  return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
}

function formatOrderTime(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' • ' +
           d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  } catch {
    return 'Just now';
  }
}

function paymentLabel(method) {
  const map = {
    esewa: 'eSewa',
    khalti: 'Khalti',
    mobile_bank: 'Fonepay (Any Mobile Banking)',
    cod: 'Cash on Delivery',
    owner_comp: 'Owner Self Account',
    rider_deduct: 'Rider Staff Account',
    owner_credit: 'Owner Credit (Udharo)',
    rider_credit: 'Rider Credit'
  };
  return map[method] || method;
}

function isValidRealEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());
}

function normalizeNepalPhoneClient(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('977') && digits.length === 13) return `+${digits}`;
  if (digits.length === 10 && (digits.startsWith('98') || digits.startsWith('97') || digits.startsWith('96'))) {
    return `+977${digits}`;
  }
  return '';
}

function showToast(msg, type = 'info', title = '') {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const iconMap = {
    success: 'fa-circle-check',
    error: 'fa-circle-exclamation',
    celebrate: 'fa-trophy',
    offer: 'fa-tag',
    info: 'fa-circle-info'
  };
  const defaultTitles = {
    success: 'Success',
    error: 'Notice',
    celebrate: 'Congratulations!',
    offer: 'Great Offer!',
    info: 'Update'
  };
  const iconCls = iconMap[type] || iconMap.info;
  const heading = title || defaultTitles[type] || '';

  // Keep at most 2 visible toasts for a clean, uncluttered view
  while (container.children.length >= 2) {
    container.firstElementChild.remove();
  }

  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', 'status');
  el.innerHTML = `
    <span class="toast-icon"><i class="fa-solid ${iconCls}"></i></span>
    <div class="toast-body">
      ${heading ? `<div class="toast-title">${escapeHtml(heading)}</div>` : ''}
      <div class="toast-msg">${escapeHtml(msg)}</div>
    </div>
    <button type="button" class="toast-close" aria-label="Dismiss"><i class="fa-solid fa-xmark"></i></button>
  `;
  const dismiss = () => {
    if (el.classList.contains('is-leaving')) return;
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 220);
  };
  el.querySelector('.toast-close')?.addEventListener('click', dismiss);
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add('is-visible'));
  setTimeout(dismiss, type === 'error' ? 4400 : 3600);
}

function openModal(id) {
  const m = document.getElementById(id);
  if (m) m.classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeModal(id) {
  const m = document.getElementById(id);
  if (m) m.classList.remove('open');
  if (id === 'cartModal' && typeof stopGpsWatch === 'function') stopGpsWatch();
  if (!document.querySelector('.modal-backdrop.open')) {
    document.body.style.overflow = '';
  }
}

function loadLocalJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveLocalJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

function getOAuthRedirectUrl() {
  // Works automatically on localhost AND any live public HTTPS domain (Vercel, Netlify, Cloudflare, custom domain)
  const origin = window.location.origin;
  const path = window.location.pathname || '/';
  return origin + path;
}

function isGpsSecureOrigin() {
  return Boolean(
    window.isSecureContext ||
    window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1'
  );
}

async function startGoogleOAuth(fallbackEmailInputId) {
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY }
    });
    if (res.ok) {
      const cfg = await res.json();
      if (!cfg?.external?.google) {
        showToast('Google Sign-In is not enabled in Supabase Dashboard yet. Sign in or Sign up with your Gmail & Password below.', 'info');
        if (fallbackEmailInputId) document.getElementById(fallbackEmailInputId)?.focus();
        return;
      }
    }
  } catch {
    // Proceed to OAuth if settings check failed
  }

  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: getOAuthRedirectUrl(),
      queryParams: { prompt: 'select_account' }
    }
  });
  if (error) {
    showToast(error.message || 'Google Sign-In unavailable right now.', 'error');
  }
}

// Register PWA service worker for Android / iPhone installable app support
if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

/* ==========================================================================
   FORGOT PASSWORD (shared by Customer + Owner)
   Step 1: enter Email OR Phone number -> if registered, a 6-digit OTP is emailed
   Step 2: enter OTP + new password + confirm -> password is changed & user is signed in
   ========================================================================== */
const KP_RESET_API = `${SUPABASE_URL}/functions/v1/khante-reset`;
let kpResetIdentifier = '';

async function kpResetApi(payload) {
  const res = await fetch(KP_RESET_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_PUBLISHABLE_KEY },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function kpEnsureResetModal() {
  let m = document.getElementById('kpResetModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'kpResetModal';
  m.className = 'modal-backdrop';
  m.setAttribute('onclick', "if(event.target===this) closeKpResetModal()");
  m.innerHTML = `
    <div class="modal-sheet" style="max-width:430px;">
      <div class="sheet-handle"></div>
      <div class="modal-head">
        <h3 class="modal-title"><i class="fa-solid fa-key"></i> FORGOT PASSWORD</h3>
        <button class="close-btn" type="button" onclick="closeKpResetModal()" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
      </div>

      <form id="kpResetStep1" class="form-grid" onsubmit="kpSubmitResetRequest(event)">
        <div class="note-box"><i class="fa-solid fa-circle-info"></i> Enter your registered email or phone number. We will send a 6-digit OTP to your account email.</div>
        <div class="form-group">
          <label class="form-label">Email or Phone Number <span class="req">*</span></label>
          <input type="text" id="kpResetIdentifier" class="form-input" placeholder="name@gmail.com or 98XXXXXXXX" autocomplete="username" required />
        </div>
        <button type="submit" id="kpResetSendBtn" class="btn btn-primary btn-block">
          <i class="fa-solid fa-paper-plane"></i> Send OTP
        </button>
      </form>

      <form id="kpResetStep2" class="form-grid hidden" onsubmit="kpSubmitResetVerify(event)">
        <div class="note-box"><i class="fa-solid fa-envelope-circle-check"></i> OTP sent to <strong id="kpResetSentTo"></strong>. Enter it below and choose a new password.</div>
        <div class="form-group">
          <label class="form-label">6-digit OTP <span class="req">*</span></label>
          <input type="text" id="kpResetCode" class="form-input" placeholder="6-digit OTP" inputmode="numeric" maxlength="8" autocomplete="one-time-code" required />
        </div>
        <div class="form-group">
          <label class="form-label">New Password <span class="req">*</span></label>
          <div class="pw-input-wrap">
            <input type="password" id="kpResetNew1" class="form-input" placeholder="Minimum 6 characters" minlength="6" autocomplete="new-password" required />
            <button type="button" class="pw-eye-btn" onmousedown="event.preventDefault()" onclick="kpTogglePasswordVisibility('kpResetNew1', this)" title="Show password" aria-label="Show password" aria-pressed="false">${KP_EYE_SHOW_SVG}</button>
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Confirm New Password <span class="req">*</span></label>
          <div class="pw-input-wrap">
            <input type="password" id="kpResetNew2" class="form-input" placeholder="Re-enter new password" minlength="6" autocomplete="new-password" required />
            <button type="button" class="pw-eye-btn" onmousedown="event.preventDefault()" onclick="kpTogglePasswordVisibility('kpResetNew2', this)" title="Show password" aria-label="Show password" aria-pressed="false">${KP_EYE_SHOW_SVG}</button>
          </div>
        </div>
        <button type="submit" id="kpResetVerifyBtn" class="btn btn-primary btn-block">
          <i class="fa-solid fa-check"></i> Change Password
        </button>
        <div style="display:flex; gap:8px;">
          <button type="button" class="btn btn-ghost btn-sm btn-block" onclick="kpResendResetOtp()"><i class="fa-solid fa-rotate-right"></i> Resend OTP</button>
          <button type="button" class="btn btn-ghost btn-sm btn-block" onclick="kpShowResetStep(1)"><i class="fa-solid fa-pen"></i> Change</button>
        </div>
      </form>
    </div>`;
  document.body.appendChild(m);
  return m;
}

function kpShowResetStep(step) {
  kpEnsureResetModal();
  document.getElementById('kpResetStep1')?.classList.toggle('hidden', step !== 1);
  document.getElementById('kpResetStep2')?.classList.toggle('hidden', step !== 2);
}

function openForgotPasswordModal(prefill) {
  kpEnsureResetModal();
  kpShowResetStep(1);
  const el = document.getElementById('kpResetIdentifier');
  const pre = String(prefill || '').trim();
  if (el && pre) el.value = pre;
  openModal('kpResetModal');
}

function closeKpResetModal() { closeModal('kpResetModal'); }

async function kpSendResetOtp(identifier, btn, idleHtml) {
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-inline"></span> Sending OTP...'; }
  try {
    const res = await kpResetApi({ action: 'request_reset', identifier });
    kpResetIdentifier = identifier;
    document.getElementById('kpResetSentTo').textContent = res.masked_email || 'your email';
    kpShowResetStep(2);
    showToast('OTP sent. Check your email inbox (and spam).', 'success');
  } catch (err) {
    showToast(err.message || 'Could not send OTP.', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = idleHtml; }
  }
}

function kpSubmitResetRequest(e) {
  e.preventDefault();
  const identifier = document.getElementById('kpResetIdentifier').value.trim();
  if (!identifier) return showToast('Enter your email or phone number.', 'error');
  kpSendResetOtp(identifier, document.getElementById('kpResetSendBtn'), '<i class="fa-solid fa-paper-plane"></i> Send OTP');
}

function kpResendResetOtp() {
  if (!kpResetIdentifier) return kpShowResetStep(1);
  kpSendResetOtp(kpResetIdentifier, null, '');
}

async function kpSubmitResetVerify(e) {
  e.preventDefault();
  const token = document.getElementById('kpResetCode').value.trim();
  const p1 = document.getElementById('kpResetNew1').value;
  const p2 = document.getElementById('kpResetNew2').value;
  if (token.length < 6) return showToast('Enter the 6-digit OTP from your email.', 'error');
  if (p1.length < 6) return showToast('Password must be at least 6 characters.', 'error');
  if (p1 !== p2) return showToast('New password and confirm password do not match.', 'error');

  const btn = document.getElementById('kpResetVerifyBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-inline"></span> Changing...';
  try {
    const res = await kpResetApi({ action: 'verify_reset', identifier: kpResetIdentifier, token, new_password: p1 });
    kpClearPortalHold('customer');
    kpClearPortalHold('owner');
    kpClearPortalHold('pwchange');
    if (res.session?.access_token && res.session?.refresh_token) {
      await sb.auth.setSession({ access_token: res.session.access_token, refresh_token: res.session.refresh_token });
      showToast('Password changed. You are signed in.', 'success');
    } else {
      showToast('Password changed. Please sign in with your new password.', 'success');
    }
    closeKpResetModal();
    closeModal('authModal');
  } catch (err) {
    showToast(err.message || 'Could not change password.', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-check"></i> Change Password';
  }
}

/* ==========================================================================
   KITCHEN / COOKING NOTE HELPERS (Optional Spicy / Taste Notes for KOT Print)
   ========================================================================== */
const KP_KITCHEN_NOTE_CHIPS = [
  'Extra Spicy',
  'Medium Spicy',
  'Less Spicy',
  'Less Oil',
  'No Onion/Garlic',
  'Serve Hot',
  'Extra Achar'
];

function kpToggleKitchenNoteChip(inputId, tag, btnEl) {
  const inp = document.getElementById(inputId);
  if (!inp) return;
  const parts = inp.value
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const idx = parts.findIndex(p => p.toLowerCase() === tag.toLowerCase());
  if (idx >= 0) {
    parts.splice(idx, 1);
    if (btnEl) btnEl.classList.remove('active');
  } else {
    parts.push(tag);
    if (btnEl) btnEl.classList.add('active');
  }
  inp.value = parts.join(', ');
}

function kpComposeOrderNotes(kitchenNote, deliveryNote) {
  const k = String(kitchenNote || '').trim();
  const d = String(deliveryNote || '').trim();
  if (k && d) return `[Kitchen: ${k}] ${d}`;
  if (k) return `[Kitchen: ${k}]`;
  return d;
}

function kpSplitOrderNotes(order) {
  const raw = String(order?.location_note || '').trim();
  const directKitchen = String(order?.kitchen_note || '').trim();
  let kitchenNote = directKitchen;
  let deliveryNote = raw;

  const m = raw.match(/^\[Kitchen:\s*([^\]]+)\]\s*(.*)$/i);
  if (m) {
    const parsedK = m[1].trim();
    kitchenNote = directKitchen ? `${directKitchen}, ${parsedK}` : parsedK;
    deliveryNote = (m[2] || '').trim();
  }
  return { kitchenNote, deliveryNote };
}
