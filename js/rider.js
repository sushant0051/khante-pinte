/* ==========================================================================
   KHANTE PINTE — Production Rider Delivery Portal (rider.html + Supabase)
   Real Rider Google/Email OTP Auth, Live Assigned Parcels, GPS Navigation,
   Delivery Status Updates & Rider Self Order
   ========================================================================== */

let currentUser = null;
let riderProfile = null;
let riderErrorMsg = '';
let assignedOrders = [];
let riderPayouts = [];
let menuItems = [];
let riderCreditDueDays = 90;
let riderTab = 'parcels';
let riderSelfCart = {};
let riderSelfSearch = '';
let riderSelfCategory = 'all';
let riderAuthMode = 'password'; // 'password' | 'otp'
let pendingRiderOtpEmail = '';

async function initRiderAuth(session) {
  currentUser = session?.user || null;
  riderProfile = null;
  riderErrorMsg = '';

  if (!currentUser) {
    renderRiderPortal();
    return;
  }

  try {
    const res = await callKhanteApi({ action: 'check_rider_profile' });
    if (res.isRider && res.rider) {
      riderProfile = res.rider;
      await loadRiderData();
      setupRiderRealtime();
    } else {
      riderErrorMsg = res.error || 'No rider profile found for this email.';
    }
  } catch (err) {
    riderErrorMsg = err.message || 'Could not load rider profile.';
  }
  renderRiderPortal();
}

async function loadRiderData() {
  if (!riderProfile) return;
  const [ordRes, menuRes, rRes, payRes, cfgRes] = await Promise.all([
    sb.from('orders').select('*').eq('rider_id', riderProfile.id).order('created_at', { ascending: false }).limit(200),
    sb.from('menu_items').select('*').eq('available', true).order('sort_order', { ascending: true }),
    sb.from('riders').select('*').eq('id', riderProfile.id).maybeSingle(),
    sb.from('rider_payouts').select('*').eq('rider_id', riderProfile.id).order('paid_at', { ascending: false }).limit(30),
    sb.from('store_settings').select('rider_credit_due_days').eq('id', 1).maybeSingle()
  ]);

  if (ordRes.data) assignedOrders = ordRes.data;
  if (menuRes.data) menuItems = menuRes.data;
  if (rRes.data) riderProfile = rRes.data;
  if (payRes.data) riderPayouts = payRes.data;
  if (cfgRes?.data?.rider_credit_due_days) riderCreditDueDays = Math.max(1, Number(cfgRes.data.rider_credit_due_days));
}

let riderRealtimeSubscribed = false;
function setupRiderRealtime() {
  if (riderRealtimeSubscribed || !riderProfile) return;
  riderRealtimeSubscribed = true;
  sb.channel('kp_rider_realtime')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, async () => {
      await loadRiderData();
      renderRiderPortal();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'riders' }, async () => {
      await loadRiderData();
      renderRiderPortal();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rider_payouts' }, async (payload) => {
      await loadRiderData();
      renderRiderPortal();
      if (payload?.eventType === 'INSERT' && payload?.new?.rider_id === riderProfile?.id) {
        showToast(`Payout of ${formatRs(payload.new.total_paid)} settled! New salary cycle started.`, 'success', 'Marked Paid');
      }
    })
    .subscribe();
}

/* ==========================================================================
   RIDER REAL AUTH (Google OAuth + Real Email OTP)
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
   RENDER RIDER PORTAL
   ========================================================================== */
function renderRiderPortal() {
  const wrap = document.getElementById('riderPortalContainer');
  const bnav = document.getElementById('riderBottomNav');
  if (!wrap) return;

  if (!currentUser) {
    if (bnav) bnav.classList.add('hidden');
    wrap.innerHTML = `
      <div class="panel gate-card">
        <i class="fa-solid fa-motorcycle" style="font-size:2.2rem; color:var(--crimson); margin-bottom:10px;"></i>
        <h2 class="panel-title" style="justify-content:center; margin-bottom:6px;">RIDER SIGN IN</h2>
        <p class="panel-sub" style="margin-bottom:16px;">Sign in with your registered Rider account.</p>

        <div class="seg-tabs">
          <button type="button" class="seg-tab ${riderAuthMode === 'password' ? 'active' : ''}" onclick="riderAuthMode='password'; renderRiderPortal()">Email &amp; Password</button>
          <button type="button" class="seg-tab ${riderAuthMode === 'otp' ? 'active' : ''}" onclick="riderAuthMode='otp'; renderRiderPortal()">Email OTP</button>
        </div>

        ${riderAuthMode === 'password' ? `
          <form onsubmit="riderPasswordSignIn(event)" class="form-grid" style="text-align:left;">
            <div class="form-group">
              <label class="form-label">Rider Email <span class="req">*</span></label>
              <input type="email" id="riderPassEmail" class="form-input" placeholder="rider@gmail.com" required />
            </div>
            <div class="form-group">
              <label class="form-label">Password <span class="req">*</span></label>
              <div class="pw-input-wrap">
                <input type="password" id="riderPassWord" class="form-input" placeholder="Enter password" required />
                <button type="button" class="pw-eye-btn" onmousedown="event.preventDefault()" onclick="kpTogglePasswordVisibility('riderPassWord', this)" title="Show password" aria-label="Show password" aria-pressed="false">${KP_EYE_SHOW_SVG}</button>
              </div>
            </div>
            <div id="riderHoldNotice" class="auth-hold-notice hidden" role="alert"></div>
            <button type="submit" id="riderPassSubmitBtn" class="btn btn-primary btn-block">
              <i class="fa-solid fa-right-to-bracket"></i> Sign In
            </button>
          </form>
        ` : (pendingRiderOtpEmail ? `
          <form onsubmit="riderVerifyOtp(event)" class="form-grid" style="text-align:left;">
            <div class="note-box">Enter the 6-digit OTP sent to <strong>${escapeHtml(pendingRiderOtpEmail)}</strong>.</div>
            <input type="text" id="riderOtpIn" class="form-input" placeholder="6-digit OTP" inputmode="numeric" required />
            <button type="submit" class="btn btn-primary btn-block">Verify &amp; Sign In</button>
            <button type="button" class="btn btn-ghost btn-sm btn-block" onclick="pendingRiderOtpEmail=''; renderRiderPortal()">Change Email</button>
          </form>
        ` : `
          <form onsubmit="riderSendOtp(event)" class="form-grid" style="text-align:left;">
            <input type="email" id="riderEmailIn" class="form-input" placeholder="rider@gmail.com" required />
            <button type="submit" id="riderSendOtpBtn" class="btn btn-primary btn-block">Send OTP</button>
          </form>
        `)}

        <div class="auth-divider">or</div>

        <button type="button" class="btn-google" onclick="riderGoogleSignIn()">
          <i class="fa-brands fa-google" style="color:#ea4335;"></i> Sign in with Google
        </button>
      </div>
    `;
    if (riderAuthMode === 'password') {
      kpRestorePortalHold('rider', '', 'riderHoldNotice', 'riderPassSubmitBtn', '<i class="fa-solid fa-right-to-bracket"></i> Sign In');
    }
    return;
  }

  if (!riderProfile) {
    if (bnav) bnav.classList.add('hidden');
    wrap.innerHTML = `
      <div class="panel gate-card">
        <i class="fa-solid fa-user-xmark" style="font-size:2.2rem; color:var(--closed); margin-bottom:10px;"></i>
        <h2 class="panel-title" style="justify-content:center; margin-bottom:6px;">RIDER PROFILE NOT FOUND</h2>
        <p class="panel-sub" style="margin-bottom:16px;">${escapeHtml(riderErrorMsg)}</p>
        <button class="btn btn-ghost btn-block" onclick="logoutRider()">Sign Out</button>
      </div>
    `;
    return;
  }

  if (bnav) {
    bnav.classList.remove('hidden');
    bnav.querySelectorAll('.bnav-btn').forEach(b => b.classList.toggle('active', b.dataset.rtab === riderTab));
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
  const remainingSales = Math.max(0, pay.targetSales - pay.monthlySales);
  const riderRatingVal = Number(riderProfile.rating || 0);

  wrap.innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <div style="display:flex; align-items:center; gap:10px;">
          <div class="avatar-circle" style="width:42px; height:42px;"><i class="fa-solid fa-motorcycle"></i></div>
          <div>
            <h2 class="panel-title">
              ${escapeHtml(riderProfile.full_name)}
              <span class="pay-type-pill">${payLabel}</span>
              ${riderRatingVal > 0 ? `<span class="rider-rating-badge"><i class="fa-solid fa-star"></i> ${riderRatingVal.toFixed(1)}</span>` : ''}
            </h2>
            <p class="panel-sub">${escapeHtml(riderProfile.vehicle)} • ${escapeHtml(riderProfile.phone)} • ${escapeHtml(riderProfile.zone)}</p>
          </div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn btn-sm ${riderProfile.is_online ? 'btn-success' : 'btn-danger'}" onclick="toggleMyOnline()">
            <i class="fa-solid fa-circle"></i> ${riderProfile.is_online ? 'Online' : 'Offline'}
          </button>
          <button class="btn btn-ghost btn-sm" onclick="logoutRider()"><i class="fa-solid fa-right-from-bracket"></i> Sign Out</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-box"><div class="kpi-label">Active Parcels</div><div class="kpi-val">${assignedActive.length}</div></div>
        <div class="kpi-box"><div class="kpi-label">Eligible Cycle Drops</div><div class="kpi-val">${pay.monthlyDeliveries}</div></div>
        <div class="kpi-box"><div class="kpi-label">Cycle Tips (100%)</div><div class="kpi-val" style="color:var(--open-text);">${formatRs(pay.tipsTotal)}</div></div>
        <div class="kpi-box" style="border-color:var(--crimson); background:var(--crimson-soft);">
          <div class="kpi-label" style="color:var(--crimson); font-weight:700;">Total Money To Get Paid (${payLabel})</div>
          <div class="kpi-val" style="color:var(--crimson);">${formatRs(pay.totalPayout)}</div>
        </div>
      </div>

      <!-- CURRENT UNPAID SALARY & COMMISSION JOURNEY -->
      <div class="payroll-cycle-box" style="margin-bottom:16px;">
        <div class="payroll-cycle-head">
          <span class="payroll-cycle-tag">
            <i class="fa-solid fa-calendar-check"></i> Current Unpaid Cycle • Since ${formatShortDate(pay.cycleStartIso)} (${pay.cycleDays}d)
          </span>
          <span class="payroll-last-paid">
            ${pay.lastPaidAt
              ? `Last Paid: ${formatShortDate(pay.lastPaidAt)} (${formatRs(pay.lastPaidAmount)})`
              : 'Not paid yet — counting all deliveries until settled'}
          </span>
        </div>

        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
          <strong style="font-size:0.84rem;"><i class="fa-solid fa-award" style="color:var(--crimson);"></i> Cycle Sales &amp; ${pay.commissionRate}% Target Bonus</strong>
          <span style="font-size:0.78rem; font-weight:700; color:${pay.targetMet ? 'var(--open-text)' : 'var(--text-secondary)'};">
            ${formatRs(pay.monthlySales)} / ${formatRs(pay.targetSales)} (${pay.progressPct}%)
          </span>
        </div>
        <div style="height:8px; background:var(--border); border-radius:99px; overflow:hidden; margin-bottom:10px;">
          <div style="height:100%; width:${pay.progressPct}%; background:${pay.targetMet ? 'var(--open)' : 'var(--crimson)'}; transition:width 0.3s ease;"></div>
        </div>

        <div class="payroll-breakdown-grid">
          ${pay.baseSalary > 0 ? `
            <div class="payroll-metric">
              <span>Base Salary</span>
              <strong>${formatRs(pay.baseSalary)}</strong>
            </div>
          ` : ''}
          ${(pay.payType === 'commission' || pay.dropPay > 0) ? `
            <div class="payroll-metric">
              <span>Drop Pay (${pay.monthlyDeliveries} × Rs. ${pay.perDeliveryRate})</span>
              <strong>${formatRs(pay.dropPay)}</strong>
            </div>
          ` : ''}
          <div class="payroll-metric">
            <span>${pay.commissionRate}% Bonus</span>
            <strong style="color:${pay.targetMet ? 'var(--open-text)' : 'var(--text-muted)'};">
              ${pay.targetMet ? `${formatRs(pay.commissionBonus)} Unlocked` : `${formatRs(remainingSales)} left`}
            </strong>
          </div>
          <div class="payroll-metric">
            <span>Tips (100%)</span>
            <strong style="color:var(--open-text);">${formatRs(pay.tipsTotal)}</strong>
          </div>
          ${pay.activeRiderCreditsCount > 0 ? `
            <div class="payroll-metric">
              <span>My Credits (${pay.activeRiderCreditsCount})</span>
              <strong style="color:#b45309;">${formatRs(pay.activeCreditTotal)}</strong>
            </div>
          ` : ''}
          ${pay.overdueCreditDeduction > 0 ? `
            <div class="payroll-metric" style="border-color:var(--closed);">
              <span>Overdue Credit Deduction</span>
              <strong style="color:var(--closed);">- ${formatRs(pay.overdueCreditDeduction)}</strong>
            </div>
          ` : ''}
          <div class="payroll-metric highlight">
            <span>Net Payable</span>
            <strong>${formatRs(pay.totalPayout)}</strong>
          </div>
        </div>

        <div style="font-size:0.74rem; color:var(--text-muted); margin-top:8px;">
          <i class="fa-solid fa-circle-info"></i> Rider Credit orders do not add to commission or sales; unpaid credits older than <strong>${riderCreditDueDays} days</strong> are deducted from salary.
        </div>
      </div>

      <div class="tabs-bar">
        <button class="tab-btn ${riderTab === 'parcels' ? 'active' : ''}" onclick="setRiderTab('parcels')"><i class="fa-solid fa-box-open"></i> Assigned (${assignedActive.length})</button>
        <button class="tab-btn ${riderTab === 'credits' ? 'active' : ''}" onclick="setRiderTab('credits')"><i class="fa-solid fa-hand-holding-dollar"></i> My Credits (${pay.activeRiderCreditsCount})</button>
        <button class="tab-btn ${riderTab === 'self_order' ? 'active' : ''}" onclick="setRiderTab('self_order')"><i class="fa-solid fa-utensils"></i> Self Order</button>
        <button class="tab-btn ${riderTab === 'completed' ? 'active' : ''}" onclick="setRiderTab('completed')"><i class="fa-solid fa-circle-check"></i> Completed (${assignedDone.length})</button>
        <button class="tab-btn ${riderTab === 'payouts' ? 'active' : ''}" onclick="setRiderTab('payouts')"><i class="fa-solid fa-wallet"></i> Payouts (${riderPayouts.length})</button>
        <button class="tab-btn ${riderTab === 'profile' ? 'active' : ''}" onclick="setRiderTab('profile')"><i class="fa-regular fa-user"></i> Profile</button>
      </div>

      <div id="riderTabBody"></div>
    </div>
  `;

  renderRiderTabBody(assignedActive, assignedDone);
}

function setRiderTab(tab) {
  riderTab = tab;
  renderRiderPortal();
}

function renderRiderTabBody(assignedActive, assignedDone) {
  const body = document.getElementById('riderTabBody');
  if (!body) return;

  if (riderTab === 'parcels') {
    if (assignedActive.length === 0) {
      body.innerHTML = `<div class="empty-state"><i class="fa-solid fa-motorcycle"></i>No active parcels assigned right now.</div>`;
      return;
    }

    body.innerHTML = assignedActive.map(o => `
      <div class="order-card">
        <div class="order-head">
          <div>
            <strong style="color:var(--crimson);">${escapeHtml(o.order_code)}</strong>
            <span class="status-pill status-${o.status}" style="margin-left:6px;">${o.status.replace(/_/g, ' ')}</span>
            ${o.delivery_ride_type ? `<span class="origin-tag" style="margin-left:6px;">${o.delivery_ride_type === 'short' ? 'Short Ride' : o.delivery_ride_type === 'pickup' ? 'Pickup' : 'Long Ride'}</span>` : ''}
            ${Number(o.rider_tip || 0) > 0 ? `<span class="offer-pill" style="margin-left:6px;"><i class="fa-solid fa-heart"></i> Tip ${formatRs(o.rider_tip)}</span>` : ''}
          </div>
          <strong style="font-size:0.84rem; color:${o.payment_paid ? 'var(--open-text)' : 'var(--amber)'};">
            ${o.payment_paid ? `PAID (${escapeHtml(o.payment_detail)})` : `COLLECT ${formatRs(o.total)} COD`}
          </strong>
        </div>

        <div class="meta-grid">
          <div>
            <i class="fa-regular fa-user" style="color:var(--crimson);"></i> <strong>${escapeHtml(o.customer_name)}</strong><br/>
            <i class="fa-solid fa-location-dot" style="color:var(--crimson);"></i> <strong>${escapeHtml(o.location_address)}</strong>
          </div>
          <div>${(o.items || []).map(i => `${i.qty}× ${escapeHtml(i.name)}`).join(', ')}</div>
        </div>

        ${(o.landmark || o.location_note) ? `
          <div class="note-box">
            <strong>Additional Location Details:</strong> ${escapeHtml(o.landmark || '')} ${o.location_note ? `— ${escapeHtml(o.location_note)}` : ''}
          </div>
        ` : ''}

        <div style="display:flex; flex-wrap:wrap; gap:8px; padding-top:8px; border-top:1px solid var(--border);">
          <a href="tel:${escapeHtml(o.customer_phone)}" class="btn btn-ghost btn-sm"><i class="fa-solid fa-phone"></i> Call Customer</a>
          <a href="https://www.google.com/maps?q=${o.lat},${o.lng}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">
            <i class="fa-solid fa-map-location-dot"></i> Navigate GPS
          </a>
          ${o.status !== 'out_for_delivery'
            ? `<button class="btn btn-primary btn-sm" onclick="riderUpdateStatus('${o.id}', 'out_for_delivery')"><i class="fa-solid fa-route"></i> Picked Up &amp; Start Delivery</button>`
            : `<button class="btn btn-success btn-sm" onclick="riderUpdateStatus('${o.id}', 'delivered')"><i class="fa-solid fa-circle-check"></i> Mark Delivered</button>`
          }
          ${!o.payment_paid && String(o.credit_type || 'none') === 'none'
            ? `<button class="btn btn-outline btn-sm" onclick="openRiderGiveCreditModal('${o.id}')" title="Deliver on Rider Credit (${riderCreditDueDays}d limit)"><i class="fa-solid fa-hand-holding-dollar"></i> Give Credit</button>`
            : ''
          }
        </div>
      </div>
    `).join('');
  } else if (riderTab === 'credits') {
    const myCredits = assignedOrders.filter(o => o.status !== 'cancelled' && String(o.credit_type || 'none') === 'rider_credit');
    const pendingSum = myCredits.reduce((s, o) => s + getOrderCreditBalance(o), 0);
    const overdueSum = myCredits.filter(o => isCreditOverdue(o)).reduce((s, o) => s + getOrderCreditBalance(o), 0);

    body.innerHTML = `
      <div class="note-box" style="margin-bottom:12px; font-size:0.78rem;">
        <i class="fa-solid fa-hand-holding-dollar" style="color:var(--crimson);"></i>
        <strong>Rider Credit Policy:</strong> Credits you give are visible to the Owner and do <strong>not</strong> count toward sales or commission (whether paid or unpaid).
        Must be settled within <strong>${riderCreditDueDays} days</strong> (${(riderCreditDueDays / 30).toFixed(1).replace(/\.0$/, '')} months) or the unpaid amount is deducted from your salary.
      </div>
      <div class="kb-fin-grid" style="grid-template-columns:repeat(2, 1fr); margin-bottom:12px;">
        <div class="kb-fin-card amber"><span class="kb-fin-lbl">Pending Rider Credits</span><strong class="kb-fin-val">${formatRs(pendingSum)}</strong></div>
        <div class="kb-fin-card red"><span class="kb-fin-lbl">Overdue (Salary Deduct)</span><strong class="kb-fin-val">${formatRs(overdueSum)}</strong></div>
      </div>
      ${myCredits.length === 0
        ? `<div class="empty-state"><i class="fa-solid fa-hand-holding-dollar"></i>You haven't given any Rider Credit orders yet.</div>`
        : myCredits.map(o => {
            const bal = getOrderCreditBalance(o);
            const overdue = isCreditOverdue(o);
            return `
              <div class="order-card" style="margin-bottom:10px; ${overdue ? 'border-color:var(--closed);' : ''}">
                <div class="order-head">
                  <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                    <strong style="color:var(--crimson);">${escapeHtml(o.order_code)}</strong>
                    <span class="pay-verify-pill ${o.credit_status === 'paid' ? 'verified' : (overdue || o.credit_status === 'deducted_from_salary' ? 'unpaid' : 'pending')}">
                      ${escapeHtml(formatCreditDueCountdown(o))}
                    </span>
                  </div>
                  <strong style="color:${bal > 0 ? 'var(--closed)' : 'var(--open-text)'};">${bal > 0 ? `Due ${formatRs(bal)}` : (o.credit_status === 'deducted_from_salary' ? 'Deducted' : 'Paid')}</strong>
                </div>
                <div style="font-size:0.8rem; color:var(--text-secondary);">
                  <strong>Party:</strong> ${escapeHtml(o.credit_party_name || o.customer_name)} ·
                  <a href="tel:${escapeHtml(o.credit_party_phone || o.customer_phone)}" style="color:var(--crimson);">${escapeHtml(o.credit_party_phone || o.customer_phone)}</a><br/>
                  <span style="font-size:0.74rem; color:var(--text-muted);">Given: ${formatShortDate(o.created_at)} · Due: <strong>${o.credit_due_at ? formatShortDate(o.credit_due_at) : '-'}</strong> · Total: ${formatRs(o.total)} · Paid: ${formatRs(o.credit_paid_amount || 0)}</span>
                  ${o.credit_note ? `<div style="font-size:0.74rem; margin-top:3px;">Note: ${escapeHtml(o.credit_note)}</div>` : ''}
                </div>
              </div>
            `;
          }).join('')
      }
    `;
  } else if (riderTab === 'self_order') {
    const subtotal = calcRiderSelfTotal();
    const selCount = Object.values(riderSelfCart).reduce((s, q) => s + Number(q || 0), 0);
    const selfCats = getRiderSelfCategories();
    body.innerHTML = `
      <form onsubmit="submitRiderSelfOrder(event)" class="form-grid">
        <div class="note-box" style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
          <span><strong>Rider Self Order (For Customer or Self):</strong> Add customer full name, phone, location &amp; payment method.</span>
          <button type="button" class="btn btn-outline btn-sm" onclick="fillRiderSelfOwnDetails()"><i class="fa-solid fa-user"></i> Fill My Own Details</button>
        </div>

        <div>
          <div class="self-order-head">
            <label class="form-label" style="margin:0;">Select Items (<span id="riderSelfCountLabel">${selCount}</span> selected · Total: <strong id="riderSelfTotalLabel" style="color:var(--crimson);">${formatRs(subtotal)}</strong>)</label>
          </div>
          <div class="self-order-toolbar">
            <div class="self-search-wrap">
              <i class="fa-solid fa-magnifying-glass"></i>
              <input type="text" id="riderSelfSearchInput" class="form-input" placeholder="Search momo, biryani, drinks..." value="${escapeHtml(riderSelfSearch)}" oninput="onRiderSelfSearch(this.value)" />
              <button type="button" id="riderSelfSearchClear" class="v2-search-clear ${riderSelfSearch ? '' : 'hidden'}" onclick="clearRiderSelfSearch()" aria-label="Clear search"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="self-cat-row" id="riderSelfCatRow">
              ${selfCats.map(c => `
                <button type="button" class="self-cat-pill ${riderSelfCategory === c.id ? 'active' : ''}" data-self-cat="${escapeHtml(c.id)}" onclick="setRiderSelfCategory('${escapeHtml(c.id)}')">
                  ${escapeHtml(c.label)}
                </button>
              `).join('')}
            </div>
          </div>
          <div class="mini-menu-grid" id="riderSelfMenuGrid">
            ${renderRiderSelfMenuCardsHtml()}
          </div>
        </div>

        <div class="form-grid two-col">
          <div class="form-group">
            <label class="form-label">Customer Full Name <span class="req">*</span></label>
            <input type="text" id="riderSelfName" class="form-input" placeholder="Enter customer full name" required />
          </div>
          <div class="form-group">
            <label class="form-label">Customer Phone Number <span class="req">*</span></label>
            <input type="tel" id="riderSelfPhone" class="form-input" placeholder="98XXXXXXXX" required />
          </div>
        </div>

        <div class="form-grid two-col">
          <div class="form-group">
            <label class="form-label">Delivery Location / Area <span class="req">*</span></label>
            <input type="text" id="riderSelfAddress" class="form-input" placeholder="e.g. Shanti Chowk, Buspark, Biratnagar" required />
          </div>
          <div class="form-group">
            <label class="form-label">Delivery Charge</label>
            <select id="riderSelfDeliveryFee" class="form-select" onchange="refreshRiderSelfTotalUI()">
              <option value="0">Free / No Delivery Charge (Rs. 0)</option>
              <option value="100">Short Ride — Rs. 100</option>
              <option value="150">Long Ride — Rs. 150</option>
            </select>
          </div>
        </div>

        <div class="form-grid two-col">
          <div class="form-group">
            <label class="form-label">Payment Method <span class="req">*</span></label>
            <select id="riderSelfPay" class="form-select">
              <option value="cod">Cash on Delivery</option>
              <option value="rider_credit">Credit (Rider Credit · ${riderCreditDueDays}d Limit — Excl. Sales &amp; Commission)</option>
              <option value="mobile_bank">Fonepay (Any Mobile Banking)</option>
              <option value="esewa">eSewa</option>
              <option value="khalti">Khalti</option>
              <option value="rider_deduct">Rider Staff Account</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Landmark / Additional Note</label>
            <input type="text" id="riderSelfNote" class="form-input" placeholder="Landmark or delivery note" />
          </div>
        </div>

        <button type="submit" id="riderSelfSubmitBtn" class="btn btn-primary btn-block">
          Place Order (${formatRs(subtotal)})
        </button>
      </form>
    `;
  } else if (riderTab === 'completed') {
    if (assignedDone.length === 0) {
      body.innerHTML = `<div class="empty-state"><i class="fa-solid fa-circle-check"></i>No completed deliveries yet.</div>`;
      return;
    }
    body.innerHTML = assignedDone.map(o => {
      const tags = Array.isArray(o.review_tags) ? o.review_tags : [];
      return `
        <div class="order-card">
          <div class="order-head">
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <strong>${escapeHtml(o.order_code)} • ${escapeHtml(o.customer_name)}</strong>
              ${o.settled_payout_id
                ? `<span class="origin-tag" style="background:var(--open-bg); color:var(--open-text); border-color:transparent;"><i class="fa-solid fa-check"></i> Paid</span>`
                : `<span class="origin-tag"><i class="fa-regular fa-clock"></i> Current Cycle</span>`
              }
            </div>
            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
              ${Number(o.rider_tip || 0) > 0 ? `<span class="offer-pill">Tip ${formatRs(o.rider_tip)}</span>` : ''}
              <span class="status-pill status-delivered">Delivered • ${formatRs(o.total)}</span>
            </div>
          </div>
          <div style="font-size:0.78rem; color:var(--text-muted);">${escapeHtml(o.location_address)} • ${formatOrderTime(o.created_at)}</div>
          ${o.review_rating ? `
            <div class="order-review-summary">
              <div class="order-review-summary-top">
                ${renderReviewStarsHtml(o.review_rating)}
                <span class="review-score-text">${Number(o.review_rating)}/5 Customer Review</span>
              </div>
              ${tags.length ? `<div class="review-tags-row">${tags.map(t => `<span class="review-tag-pill">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
              ${o.review_note ? `<p class="review-note-quote">“${escapeHtml(o.review_note)}”</p>` : ''}
            </div>
          ` : ''}
        </div>
      `;
    }).join('');
  } else if (riderTab === 'payouts') {
    if (riderPayouts.length === 0) {
      body.innerHTML = `<div class="empty-state"><i class="fa-solid fa-wallet"></i>No settled payouts yet. Your current cycle earnings will appear here once marked Paid by the Owner.</div>`;
      return;
    }
    body.innerHTML = riderPayouts.map(p => `
      <div class="order-card">
        <div class="order-head">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <strong style="font-size:0.96rem; color:var(--open-text);">${formatRs(p.total_paid)}</strong>
            <span class="status-pill status-delivered"><i class="fa-solid fa-circle-check"></i> PAID</span>
            <span class="origin-tag">${p.deliveries_count} drops</span>
          </div>
          <span style="font-size:0.76rem; color:var(--text-muted);">${formatOrderTime(p.paid_at)}</span>
        </div>
        <div style="font-size:0.78rem; color:var(--text-secondary); margin-top:4px;">
          Cycle: <strong>${formatShortDate(p.period_start || p.cycle_start)}</strong> – <strong>${formatShortDate(p.period_end || p.cycle_end)}</strong> • Sales: <strong>${formatRs(p.sales_total ?? p.cycle_sales ?? 0)}</strong>
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:10px; font-size:0.75rem; color:var(--text-muted); margin-top:6px;">
          ${Number(p.base_salary || 0) > 0 ? `<span>Base: <strong>${formatRs(p.base_salary)}</strong></span>` : ''}
          ${Number(p.drop_commission ?? p.drop_pay ?? 0) > 0 ? `<span>Drop Pay: <strong>${formatRs(p.drop_commission ?? p.drop_pay)}</strong></span>` : ''}
          ${Number(p.target_bonus ?? p.commission_bonus ?? 0) > 0 ? `<span>Bonus: <strong>${formatRs(p.target_bonus ?? p.commission_bonus)}</strong></span>` : ''}
          ${Number(p.tips_total || 0) > 0 ? `<span>Tips: <strong>${formatRs(p.tips_total)}</strong></span>` : ''}
          ${Number(p.credit_deduction || 0) > 0 ? `<span style="color:var(--closed);">Overdue Credit Deducted: <strong>-${formatRs(p.credit_deduction)}</strong></span>` : ''}
        </div>
        ${p.note ? `<div class="note-box" style="margin-top:8px;"><strong>Owner Note:</strong> ${escapeHtml(p.note)}</div>` : ''}
      </div>
    `).join('');
  } else if (riderTab === 'profile') {
    const pay = computeRiderMonthlyPayroll(riderProfile, assignedOrders);
    const payMap = { salary: 'Salary Only', commission: 'Commission Based', salary_commission: 'Salary + Target Commission' };
    body.innerHTML = `
      <div class="order-card" style="margin:0;">
        <div class="order-head">
          <div>
            <strong style="font-size:1.02rem;">${escapeHtml(riderProfile.full_name)}</strong>
            <div style="font-size:0.76rem; color:var(--text-muted); margin-top:2px;">${escapeHtml(riderProfile.email)} · ${escapeHtml(riderProfile.phone)}</div>
          </div>
          <button class="btn btn-sm ${riderProfile.is_online ? 'btn-success' : 'btn-danger'}" onclick="toggleMyOnline()">
            <i class="fa-solid fa-circle"></i> ${riderProfile.is_online ? 'Online' : 'Offline'}
          </button>
        </div>
        <div class="kb-mini-stats" style="margin-top:10px;">
          <div class="kb-mini-stat"><span>Vehicle</span><strong>${escapeHtml(riderProfile.vehicle || '-')}</strong></div>
          <div class="kb-mini-stat"><span>Pay Model</span><strong>${escapeHtml(payMap[pay.payType] || pay.payType)}</strong></div>
          <div class="kb-mini-stat"><span>Monthly Salary</span><strong>${formatRs(riderProfile.monthly_salary || 0)}</strong></div>
          <div class="kb-mini-stat"><span>Sales Target (${pay.commRate}%)</span><strong>${formatRs(pay.target)}</strong></div>
          <div class="kb-mini-stat"><span>Credit Pay Window</span><strong>${riderCreditDueDays} Days</strong></div>
          <div class="kb-mini-stat"><span>Completed Trips</span><strong>${assignedDone.length}</strong></div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:14px;">
          <button type="button" class="btn btn-outline btn-sm" onclick="openForgotPasswordModal('${escapeHtml(riderProfile.email || '')}')"><i class="fa-solid fa-key"></i> Reset Password</button>
          <button type="button" class="btn btn-danger btn-sm" onclick="logoutRider()"><i class="fa-solid fa-right-from-bracket"></i> Sign Out</button>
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
      <div class="form-group">
        <label class="form-label">Customer / Party Name <span class="req">*</span></label>
        <input type="text" id="rcPartyName" class="form-input" value="${escapeHtml(o.customer_name || '')}" required />
      </div>
      <div class="form-group">
        <label class="form-label">Phone Number <span class="req">*</span></label>
        <input type="tel" id="rcPartyPhone" class="form-input" value="${escapeHtml(o.customer_phone || '')}" required />
      </div>
      <div class="form-group">
        <label class="form-label">Note (Optional)</label>
        <input type="text" id="rcNote" class="form-input" placeholder="e.g. Friend will pay next week" />
      </div>
      <button type="submit" id="rcSubmitBtn" class="btn btn-primary btn-block"><i class="fa-solid fa-check"></i> Confirm Rider Credit &amp; Deliver</button>
    </form>
  `;
  openModal('riderCreditModal');
}

async function submitRiderGiveCredit(e, orderId) {
  e.preventDefault();
  const btn = document.getElementById('rcSubmitBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
  try {
    await callKhanteBusiness({
      action: 'rider_give_credit',
      order_id: orderId,
      party_name: document.getElementById('rcPartyName').value.trim(),
      party_phone: document.getElementById('rcPartyPhone').value.trim(),
      note: document.getElementById('rcNote').value.trim()
    });
    closeModal('riderCreditModal');
    await loadRiderData();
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
  const { error } = await sb.from('riders').update({ is_online: next }).eq('id', riderProfile.id);
  if (error) return showToast(error.message, 'error');
  riderProfile.is_online = next;
  renderRiderPortal();
}

async function riderUpdateStatus(orderId, newStatus) {
  const patch = { status: newStatus, updated_at: new Date().toISOString() };
  if (newStatus === 'out_for_delivery') patch.eta = '10–15 mins';
  if (newStatus === 'delivered') { patch.eta = 'Delivered'; patch.payment_paid = true; patch.payment_status = 'verified'; }

  const { error } = await sb.from('orders').update(patch).eq('id', orderId);
  if (error) return showToast(error.message, 'error');

  if (newStatus === 'delivered') {
    await callKhanteApi({ action: 'award_order_reward_points', order_id: orderId }).catch(() => {});
  }
  await loadRiderData();
  renderRiderPortal();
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

function getRiderSelfCategories() {
  const present = new Set(menuItems.map(m => String(m.category || '').toLowerCase()).filter(Boolean));
  const list = KP_RIDER_CAT_META.filter(c => c.id === 'all' || present.has(c.id));
  for (const cat of present) {
    if (!list.some(c => c.id === cat)) {
      list.push({ id: cat, label: cat.charAt(0).toUpperCase() + cat.slice(1) });
    }
  }
  return list;
}

function renderRiderSelfMenuCardsHtml() {
  const q = (riderSelfSearch || '').trim().toLowerCase();
  const filtered = menuItems.filter(m => {
    if (riderSelfCategory !== 'all' && String(m.category || '').toLowerCase() !== riderSelfCategory) return false;
    if (!q) return true;
    return `${m.name || ''} ${m.category || ''} ${m.description || ''}`.toLowerCase().includes(q);
  });
  if (filtered.length === 0) {
    return `<div class="empty-state" style="grid-column:1/-1; padding:18px;">No matching items found.</div>`;
  }
  return filtered.map(m => {
    const qty = riderSelfCart[m.id] || 0;
    const eff = getEffectivePrice(m);
    const catLabel = KP_RIDER_CAT_META.find(c => c.id === String(m.category || '').toLowerCase())?.label || m.category || '';
    return `
      <div class="mini-item ${qty > 0 ? 'is-selected' : ''}" id="riderSelfCard_${m.id}">
        <div style="font-size:0.82rem; min-width:0;">
          <strong>${escapeHtml(m.name)}</strong>
          <div style="font-size:0.72rem; color:var(--amber); font-weight:700;">${formatRs(eff)}${eff < m.price ? ` <span class="price-old">${formatRs(m.price)}</span>` : ''}${catLabel ? ` <span style="color:var(--text-muted); font-weight:500;">· ${escapeHtml(catLabel)}</span>` : ''}</div>
        </div>
        <div class="qty-control">
          <button type="button" class="qty-btn" onclick="updateRiderSelfCart('${m.id}', -1)"><i class="fa-solid fa-minus"></i></button>
          <span class="qty-val" id="riderSelfQty_${m.id}">${qty}</span>
          <button type="button" class="qty-btn" onclick="updateRiderSelfCart('${m.id}', 1)"><i class="fa-solid fa-plus"></i></button>
        </div>
      </div>
    `;
  }).join('');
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
  return Math.max(0, Number(document.getElementById('riderSelfDeliveryFee')?.value || 0));
}

function refreshRiderSelfTotalUI() {
  const subtotal = calcRiderSelfTotal();
  const fee = getRiderSelfDeliveryFee();
  const grand = subtotal + fee;
  const selCount = Object.values(riderSelfCart).reduce((s, q) => s + Number(q || 0), 0);
  const cEl = document.getElementById('riderSelfCountLabel');
  if (cEl) cEl.textContent = selCount;
  const lEl = document.getElementById('riderSelfTotalLabel');
  if (lEl) lEl.textContent = formatRs(grand);
  const bEl = document.getElementById('riderSelfSubmitBtn');
  if (bEl) bEl.textContent = `Place Order (${formatRs(grand)})`;
}

function updateRiderSelfCart(itemId, delta) {
  const next = Math.max(0, (riderSelfCart[itemId] || 0) + delta);
  if (next <= 0) delete riderSelfCart[itemId];
  else riderSelfCart[itemId] = next;

  const qEl = document.getElementById(`riderSelfQty_${itemId}`);
  if (qEl) qEl.textContent = next;
  const cardEl = document.getElementById(`riderSelfCard_${itemId}`);
  if (cardEl) cardEl.classList.toggle('is-selected', next > 0);
  refreshRiderSelfTotalUI();
}

async function submitRiderSelfOrder(e) {
  e.preventDefault();
  const entries = Object.entries(riderSelfCart);
  if (entries.length === 0) return showToast('Select at least 1 item.', 'error');

  const items = entries.map(([id, qty]) => {
    const m = menuItems.find(x => x.id === id);
    return { id: m.id, name: m.name, price: getEffectivePrice(m), qty };
  });
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const deliveryFee = getRiderSelfDeliveryFee();
  const grandTotal = subtotal + deliveryFee;
  const payMethod = document.getElementById('riderSelfPay').value;
  const isRiderCredit = payMethod === 'rider_credit';
  const orderCode = await kpGenerateOrderCode();
  const custName = document.getElementById('riderSelfName').value.trim();
  const custPhone = normalizeNepalPhoneClient(document.getElementById('riderSelfPhone').value.trim()) || document.getElementById('riderSelfPhone').value.trim() || riderProfile.phone;
  const noteVal = document.getElementById('riderSelfNote').value.trim();
  const dueIso = isRiderCredit ? new Date(Date.now() + riderCreditDueDays * 86400000).toISOString() : null;

  const { error } = await sb.from('orders').insert({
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
    location_note: noteVal,
    payment_method: payMethod,
    payment_detail: isRiderCredit ? `Rider Credit (${riderProfile.full_name})` : paymentLabel(payMethod),
    payment_paid: !isRiderCredit && payMethod !== 'cod',
    payment_status: isRiderCredit ? 'credit_unpaid' : (payMethod === 'cod' ? 'cod' : 'verified'),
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
  });

  if (error) return showToast(error.message, 'error');
  riderSelfCart = {};
  riderTab = isRiderCredit ? 'credits' : 'parcels';
  await loadRiderData();
  renderRiderPortal();
  showToast(
    isRiderCredit
      ? `Rider Credit ${orderCode} recorded (visible to Owner, ${riderCreditDueDays}d limit).`
      : `Order ${orderCode} placed for ${custName}!`,
    'success'
  );
}

document.addEventListener('DOMContentLoaded', async () => {
  const { data: { session } } = await sb.auth.getSession();
  await initRiderAuth(session);
  sb.auth.onAuthStateChange((_ev, sess) => {
    initRiderAuth(sess);
  });
});
