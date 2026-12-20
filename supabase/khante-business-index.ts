import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "").trim();

    const authHeader = req.headers.get("Authorization") || "";
    let callerUser: { id: string; email?: string } | null = null;
    if (authHeader.startsWith("Bearer ")) {
      const userClient = createClient(SUPABASE_URL, ANON_KEY, {
        global: { headers: { Authorization: authHeader } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data } = await userClient.auth.getUser();
      if (data?.user) callerUser = data.user;
    }

    async function requireOwner() {
      if (!callerUser) return { ok: false, error: "Please sign in as Owner first." };
      const { data: prof } = await admin
        .from("profiles")
        .select("id, role, full_name, email")
        .eq("id", callerUser.id)
        .maybeSingle();
      if (!prof || prof.role !== "owner") {
        return { ok: false, error: "Owner permission required." };
      }
      return { ok: true, profile: prof };
    }

    // 1. OWNER: MARK RIDER PAID (Excludes ALL Rider Credit from Sales/Commission + Auto-Deducts Overdue Rider Credit!)
    if (action === "owner_mark_rider_paid_v2") {
      const check = await requireOwner();
      if (!check.ok) return json({ error: check.error }, 403);

      const riderId = String(body.rider_id || "").trim();
      const note = String(body.note || "").trim().slice(0, 300);
      if (!riderId) return json({ error: "rider_id is required." }, 400);

      const { data: rider } = await admin.from("riders").select("*").eq("id", riderId).maybeSingle();
      if (!rider) return json({ error: "Rider not found." }, 404);

      const { data: unsettledOrders } = await admin
        .from("orders")
        .select("id, total, rider_tip, created_at, credit_type, credit_status")
        .eq("rider_id", rider.id)
        .eq("status", "delivered")
        .is("settled_payout_id", null);

      const allUnsettled = unsettledOrders || [];
      // Rider Credit NEVER counts in commission or sales (whether paid or unpaid)
      const eligibleList = allUnsettled.filter((o) => String(o.credit_type || "none") !== "rider_credit");
      const deliveriesCount = eligibleList.length;
      const salesTotal = eligibleList.reduce((s, o) => s + Number(o.total || 0), 0);
      const tipsTotal = eligibleList.reduce((s, o) => s + Number(o.rider_tip || 0), 0);

      const nowIso = new Date().toISOString();
      const { data: overdueCredits } = await admin
        .from("orders")
        .select("id, total, credit_paid_amount, credit_due_at, credit_status")
        .eq("rider_id", rider.id)
        .eq("credit_type", "rider_credit")
        .in("credit_status", ["unpaid", "partial"])
        .is("credit_deducted_payout_id", null)
        .lte("credit_due_at", nowIso);

      const overdueList = overdueCredits || [];
      const creditDeduction = overdueList.reduce(
        (s, o) => s + Math.max(0, Number(o.total || 0) - Number(o.credit_paid_amount || 0)),
        0
      );

      const payType = rider.pay_type || "salary_commission";
      const baseSalary = (payType === "salary" || payType === "salary_commission") ? Number(rider.monthly_salary || 0) : 0;
      const dropCommission = payType === "commission" ? deliveriesCount * Number(rider.per_delivery_rate || 50) : 0;
      const target = Number(rider.monthly_sales_target ?? 300000);
      const commRate = Number(rider.commission_rate ?? 2);
      const targetBonus = (target > 0 && salesTotal >= target) ? Math.round((salesTotal * commRate) / 100) : 0;
      const calculatedTotal = Math.max(0, Math.round(baseSalary + dropCommission + targetBonus + tipsTotal - creditDeduction));

      const hasCustomAmt = body.custom_total_paid !== undefined && body.custom_total_paid !== null && String(body.custom_total_paid).trim() !== "";
      const totalPaid = hasCustomAmt ? Math.max(0, Math.round(Number(body.custom_total_paid) || 0)) : calculatedTotal;
      const periodStart = rider.payroll_cycle_start || rider.created_at || nowIso;

      const { data: payout, error: pErr } = await admin
        .from("rider_payouts")
        .insert({
          rider_id: rider.id,
          period_start: periodStart,
          period_end: nowIso,
          pay_type: payType,
          deliveries_count: deliveriesCount,
          sales_total: Math.round(salesTotal),
          base_salary: Math.round(baseSalary),
          drop_commission: Math.round(dropCommission),
          target_bonus: Math.round(targetBonus),
          tips_total: Math.round(tipsTotal),
          credit_deduction: Math.round(creditDeduction),
          total_paid: totalPaid,
          note,
          paid_by: callerUser!.id,
          paid_at: nowIso,
        })
        .select("*")
        .single();
      if (pErr) return json({ error: pErr.message }, 500);

      const unsettledIds = allUnsettled.map((o) => o.id);
      if (unsettledIds.length > 0) {
        await admin.from("orders").update({ settled_payout_id: payout.id, updated_at: nowIso }).in("id", unsettledIds);
      }

      const overdueIds = overdueList.map((o) => o.id);
      if (overdueIds.length > 0) {
        await admin
          .from("orders")
          .update({
            credit_status: "deducted_from_salary",
            credit_deducted_payout_id: payout.id,
            updated_at: nowIso,
          })
          .in("id", overdueIds);
      }

      const { data: updatedRider, error: rErr } = await admin
        .from("riders")
        .update({
          payroll_cycle_start: nowIso,
          last_paid_at: nowIso,
          last_paid_amount: totalPaid,
          updated_at: nowIso,
        })
        .eq("id", rider.id)
        .select("*")
        .single();
      if (rErr) return json({ error: rErr.message }, 500);

      return json({
        payout,
        rider: updatedRider,
        settled_orders_count: eligibleList.length,
        deducted_credit_orders_count: overdueIds.length,
        credit_deduction: Math.round(creditDeduction),
      });
    }

    // 2. RIDER: GIVE CREDIT ON ASSIGNED PARCEL (3-month default / Owner configurable, excluded from sales & commission)
    if (action === "rider_give_credit") {
      if (!callerUser) return json({ error: "Please sign in as a rider first." }, 401);
      const { data: rider } = await admin.from("riders").select("*").eq("user_id", callerUser.id).maybeSingle();
      if (!rider) return json({ error: "Rider profile not found." }, 403);

      const orderId = String(body.order_id || "").trim();
      if (!orderId) return json({ error: "order_id is required." }, 400);

      const { data: ord } = await admin.from("orders").select("*").eq("id", orderId).maybeSingle();
      if (!ord) return json({ error: "Order not found." }, 404);
      if (ord.rider_id !== rider.id) return json({ error: "This parcel is not assigned to you." }, 403);
      if (ord.status === "cancelled") return json({ error: "Cancelled orders cannot be converted to credit." }, 400);

      const { data: cfg } = await admin.from("store_settings").select("rider_credit_due_days").eq("id", 1).maybeSingle();
      const dueDays = Math.max(1, Math.min(730, Number(cfg?.rider_credit_due_days ?? 90)));
      const nowMs = Date.now();
      const dueIso = new Date(nowMs + dueDays * 86400000).toISOString();

      const partyName = String(body.party_name || ord.customer_name || "").trim().slice(0, 100);
      const partyPhone = String(body.party_phone || ord.customer_phone || "").trim().slice(0, 30);
      const creditNote = String(body.note || "").trim().slice(0, 300);

      const { data: updated, error: uErr } = await admin
        .from("orders")
        .update({
          status: "delivered",
          payment_method: "rider_credit",
          payment_detail: `Rider Credit (${rider.full_name})`,
          payment_paid: false,
          payment_status: "credit_unpaid",
          credit_type: "rider_credit",
          credit_status: "unpaid",
          credit_party_name: partyName || ord.customer_name,
          credit_party_phone: partyPhone || ord.customer_phone,
          credit_paid_amount: 0,
          credit_due_at: dueIso,
          credit_note: creditNote,
          updated_at: new Date(nowMs).toISOString(),
        })
        .eq("id", ord.id)
        .select("*")
        .single();
      if (uErr) return json({ error: uErr.message }, 500);
      return json({ order: updated, due_days: dueDays });
    }

    // 3. OWNER: MANAGE CREDIT (Convert order to credit, record payment in, or update due date)
    if (action === "owner_manage_credit") {
      const check = await requireOwner();
      if (!check.ok) return json({ error: check.error }, 403);

      const subAction = String(body.sub_action || "").trim();
      const orderId = String(body.order_id || "").trim();
      if (!orderId) return json({ error: "order_id is required." }, 400);

      const { data: ord } = await admin.from("orders").select("*").eq("id", orderId).maybeSingle();
      if (!ord) return json({ error: "Order not found." }, 404);
      const nowIso = new Date().toISOString();

      if (subAction === "convert_to_credit") {
        const cType = body.credit_type === "rider_credit" ? "rider_credit" : "owner_credit";
        const dueDays = Math.max(1, Math.min(730, Number(body.due_days || 90)));
        const dueIso = body.credit_due_at
          ? new Date(String(body.credit_due_at)).toISOString()
          : new Date(Date.now() + dueDays * 86400000).toISOString();
        const partyName = String(body.party_name || ord.customer_name || "").trim().slice(0, 100);
        const partyPhone = String(body.party_phone || ord.customer_phone || "").trim().slice(0, 30);
        const creditNote = String(body.note || "").trim().slice(0, 300);
        const explicitRiderId = String(body.rider_id || "").trim();
        const targetRiderId = cType === "rider_credit" ? (explicitRiderId || ord.rider_id || null) : ord.rider_id;
        let riderLabel = "Rider Credit";
        if (cType === "rider_credit" && targetRiderId) {
          const { data: rObj } = await admin.from("riders").select("full_name").eq("id", targetRiderId).maybeSingle();
          if (rObj?.full_name) riderLabel = `Rider Credit (${rObj.full_name})`;
        }

        const { data: updated, error: uErr } = await admin
          .from("orders")
          .update({
            rider_id: targetRiderId,
            payment_method: cType,
            payment_detail: cType === "rider_credit" ? riderLabel : "Owner Credit (Udharo)",
            payment_paid: false,
            payment_status: "credit_unpaid",
            credit_type: cType,
            credit_status: "unpaid",
            credit_party_name: partyName || ord.customer_name,
            credit_party_phone: partyPhone || ord.customer_phone,
            credit_paid_amount: 0,
            credit_due_at: dueIso,
            credit_paid_at: null,
            credit_note: creditNote,
            updated_at: nowIso,
          })
          .eq("id", ord.id)
          .select("*")
          .single();
        if (uErr) return json({ error: uErr.message }, 500);
        return json({ order: updated });
      }

      if (subAction === "record_payment") {
        const payAmt = Math.max(0, Math.round(Number(body.amount || 0)));
        const payMode = String(body.payment_mode || "Cash").trim().slice(0, 50);
        const prevPaid = Math.max(0, Number(ord.credit_paid_amount || 0));
        const totalAmt = Math.max(0, Number(ord.total || 0));
        const delta = payAmt > 0 ? Math.min(payAmt, Math.max(0, totalAmt - prevPaid)) : Math.max(0, totalAmt - prevPaid);
        const nextPaid = Math.min(totalAmt, prevPaid + delta);
        const isFullyPaid = nextPaid >= totalAmt;
        const noteExtra = String(body.note || "").trim();
        const entry = noteExtra ? `Paid Rs.${delta} (${payMode}): ${noteExtra}` : `Paid Rs.${delta} (${payMode})`;
        const mergedNote = [ord.credit_note, entry].filter(Boolean).join(" | ").slice(0, 500);

        const patch: Record<string, unknown> = {
          credit_paid_amount: nextPaid,
          credit_status: isFullyPaid ? "paid" : "partial",
          credit_paid_at: isFullyPaid ? nowIso : ord.credit_paid_at,
          credit_note: mergedNote,
          updated_at: nowIso,
        };
        if (isFullyPaid) {
          patch.payment_paid = true;
          patch.payment_status = "verified";
          patch.payment_verified_at = nowIso;
          patch.payment_detail = ord.credit_type === "rider_credit"
            ? `Rider Credit Paid (${payMode})`
            : `Credit Paid (${payMode})`;
        }

        const { data: updated, error: uErr } = await admin
          .from("orders")
          .update(patch)
          .eq("id", ord.id)
          .select("*")
          .single();
        if (uErr) return json({ error: uErr.message }, 500);
        return json({ order: updated });
      }

      if (subAction === "update_due_date") {
        const rawDue = String(body.credit_due_at || "").trim();
        if (!rawDue || Number.isNaN(new Date(rawDue).getTime())) {
          return json({ error: "Valid due date is required." }, 400);
        }
        const { data: updated, error: uErr } = await admin
          .from("orders")
          .update({
            credit_due_at: new Date(rawDue).toISOString(),
            updated_at: nowIso,
          })
          .eq("id", ord.id)
          .select("*")
          .single();
        if (uErr) return json({ error: uErr.message }, 500);
        return json({ order: updated });
      }

      return json({ error: "Unknown credit sub_action." }, 400);
    }

    // 4. OWNER: UPDATE PROFILE & CREDIT SETTINGS
    if (action === "owner_update_business_profile") {
      const check = await requireOwner();
      if (!check.ok) return json({ error: check.error }, 403);

      const nowIso = new Date().toISOString();
      const patch: Record<string, unknown> = { updated_at: nowIso };
      if (body.owner_display_name !== undefined) {
        const nm = String(body.owner_display_name || "").trim().slice(0, 80);
        if (nm) {
          patch.owner_display_name = nm;
          await admin.from("profiles").update({ full_name: nm, updated_at: nowIso }).eq("id", callerUser!.id);
        }
      }
      if (body.business_phone !== undefined) {
        patch.business_phone = String(body.business_phone || "").trim().slice(0, 40);
      }
      if (body.business_address !== undefined) {
        patch.business_address = String(body.business_address || "").trim().slice(0, 160);
      }
      if (body.rider_credit_due_days !== undefined) {
        patch.rider_credit_due_days = Math.max(1, Math.min(730, Math.round(Number(body.rider_credit_due_days) || 90)));
      }

      const { data: updated, error: uErr } = await admin
        .from("store_settings")
        .update(patch)
        .eq("id", 1)
        .select("*")
        .single();
      if (uErr) return json({ error: uErr.message }, 500);
      return json({ settings: updated });
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return json({ error: String((err as Error)?.message || err) }, 500);
  }
});
