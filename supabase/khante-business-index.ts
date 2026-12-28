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

function normalizeTimeHHMM(val: unknown, fallback: string): string {
  const s = String(val || "").trim();
  const m = s.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) return fallback;
  return `${m[1].padStart(2, "0")}:${m[2]}`;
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

    async function requireOwner(primaryOnly = false) {
      if (!callerUser) return { ok: false, error: "Please sign in as Owner first.", profile: null as null | Record<string, unknown>, isPrimary: false };
      const { data: prof } = await admin
        .from("profiles")
        .select("id, role, full_name, email, owner_level")
        .eq("id", callerUser.id)
        .maybeSingle();
      if (!prof || prof.role !== "owner") {
        return { ok: false, error: "Owner permission required.", profile: null, isPrimary: false };
      }
      const isPrimary = prof.owner_level === "primary";
      if (primaryOnly && !isPrimary) {
        return {
          ok: false,
          error: "Primary Owner permission required. Authorized Co-Owners can view details, manage orders & credits, and edit credit entries, but cannot delete records, view vendors, or change business settings.",
          profile: prof,
          isPrimary: false,
        };
      }
      return { ok: true, profile: prof, isPrimary };
    }

    async function writeAuditLog(
      prof: Record<string, unknown> | null,
      actionType: string,
      verb: string,
      targetLabel: string,
      details: string
    ) {
      try {
        if (!prof) return;
        await admin.from("owner_audit_logs").insert({
          actor_id: String(prof.id || callerUser?.id || ""),
          actor_name: String(prof.full_name || "Owner").slice(0, 80),
          actor_email: String(prof.email || callerUser?.email || "").slice(0, 120),
          actor_role: prof.owner_level === "primary" ? "primary_owner" : "co_owner",
          action_type: actionType.slice(0, 60),
          verb: verb.slice(0, 24),
          target_label: targetLabel.slice(0, 140),
          details: details.slice(0, 400),
        });
      } catch (_) {}
    }

    // 1. PRIMARY OWNER: MARK RIDER PAID
    if (action === "owner_mark_rider_paid_v2") {
      const check = await requireOwner(true);
      if (!check.ok) return json({ error: check.error }, 403);

      const riderId = String(body.rider_id || "").trim();
      const note = String(body.note || "").trim().slice(0, 300);
      if (!riderId) return json({ error: "rider_id is required." }, 400);

      const { data: rider } = await admin.from("riders").select("*").eq("id", riderId).maybeSingle();
      if (!rider) return json({ error: "Rider not found." }, 404);

      const nowIso = new Date().toISOString();
      const [unsettledRes, overdueRes] = await Promise.all([
        admin
          .from("orders")
          .select("id, total, rider_tip, created_at, credit_type, credit_status")
          .eq("rider_id", rider.id)
          .eq("status", "delivered")
          .is("settled_payout_id", null),
        admin
          .from("orders")
          .select("id, total, credit_paid_amount, credit_due_at, credit_status")
          .eq("rider_id", rider.id)
          .eq("credit_type", "rider_credit")
          .in("credit_status", ["unpaid", "partial"])
          .is("credit_deducted_payout_id", null)
          .lte("credit_due_at", nowIso),
      ]);

      const allUnsettled = unsettledRes.data || [];
      const eligibleList = allUnsettled.filter((o) => String(o.credit_type || "none") !== "rider_credit");
      const deliveriesCount = eligibleList.length;
      const salesTotal = eligibleList.reduce((s, o) => s + Number(o.total || 0), 0);
      const tipsTotal = eligibleList.reduce((s, o) => s + Number(o.rider_tip || 0), 0);

      const overdueList = overdueRes.data || [];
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
      const adj = Math.round(Number(rider.payable_adjustment || 0));
      const calculatedTotal = Math.max(0, Math.round(baseSalary + dropCommission + targetBonus + tipsTotal + adj - creditDeduction));
      const defaultPayable = (rider.custom_payable_amount !== null && rider.custom_payable_amount !== undefined)
        ? Math.max(0, Math.round(Number(rider.custom_payable_amount)))
        : calculatedTotal;

      const hasCustomAmt = body.custom_total_paid !== undefined && body.custom_total_paid !== null && String(body.custom_total_paid).trim() !== "";
      const totalPaid = hasCustomAmt ? Math.max(0, Math.round(Number(body.custom_total_paid) || 0)) : defaultPayable;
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
          note: note || String(rider.payable_note || "").trim(),
          paid_by: callerUser!.id,
          paid_at: nowIso,
        })
        .select("*")
        .single();
      if (pErr) return json({ error: pErr.message }, 500);

      const unsettledIds = allUnsettled.map((o) => o.id);
      const overdueIds = overdueList.map((o) => o.id);
      const updates: Promise<unknown>[] = [];

      if (unsettledIds.length > 0) {
        updates.push(
          admin.from("orders").update({ settled_payout_id: payout.id, updated_at: nowIso }).in("id", unsettledIds)
        );
      }
      if (overdueIds.length > 0) {
        updates.push(
          admin
            .from("orders")
            .update({
              credit_status: "deducted_from_salary",
              credit_deducted_payout_id: payout.id,
              updated_at: nowIso,
            })
            .in("id", overdueIds)
        );
      }

      const riderUpdatePromise = admin
        .from("riders")
        .update({
          payroll_cycle_start: nowIso,
          last_paid_at: nowIso,
          last_paid_amount: totalPaid,
          custom_payable_amount: null,
          payable_adjustment: 0,
          payable_note: "",
          updated_at: nowIso,
        })
        .eq("id", rider.id)
        .select("*")
        .single();

      const [rRes] = await Promise.all([riderUpdatePromise, ...updates]);
      if (rRes.error) return json({ error: rRes.error.message }, 500);

      await writeAuditLog(
        check.profile,
        "rider_paid",
        "paid",
        `Rider: ${rider.full_name}`,
        `Marked salary cycle PAID: Rs. ${totalPaid} (${deliveriesCount} drops${creditDeduction > 0 ? `, overdue credit deducted Rs. ${creditDeduction}` : ""})`
      );

      return json({
        payout,
        rider: rRes.data,
        settled_orders_count: eligibleList.length,
        deducted_credit_orders_count: overdueIds.length,
        credit_deduction: Math.round(creditDeduction),
      });
    }

    // 2. RIDER: GIVE CREDIT ON ASSIGNED PARCEL
    if (action === "rider_give_credit") {
      if (!callerUser) return json({ error: "Please sign in as a rider first." }, 401);
      const orderId = String(body.order_id || "").trim();
      if (!orderId) return json({ error: "order_id is required." }, 400);

      const [riderRes, ordRes, cfgRes] = await Promise.all([
        admin.from("riders").select("*").eq("user_id", callerUser.id).maybeSingle(),
        admin.from("orders").select("*").eq("id", orderId).maybeSingle(),
        admin.from("store_settings").select("rider_credit_due_days").eq("id", 1).maybeSingle(),
      ]);

      const rider = riderRes.data;
      if (!rider) return json({ error: "Rider profile not found." }, 403);
      const ord = ordRes.data;
      if (!ord) return json({ error: "Order not found." }, 404);
      if (ord.rider_id !== rider.id) return json({ error: "This parcel is not assigned to you." }, 403);
      if (ord.status === "cancelled") return json({ error: "Cancelled orders cannot be converted to credit." }, 400);

      const dueDays = Math.max(1, Math.min(730, Number(cfgRes.data?.rider_credit_due_days ?? 90)));
      const nowMs = Date.now();
      const dueIso = new Date(nowMs + dueDays * 86400000).toISOString();

      const partyName = String(body.party_name || ord.customer_name || "").trim().slice(0, 100);
      const partyPhone = String(body.party_phone || ord.customer_phone || "").trim().slice(0, 30);
      const creditNote = String(body.note || "").trim().slice(0, 300);

      const { data: updated, error: uErr } = await admin
        .from("orders")
        .update({
          status: "delivered",
          eta: "Delivered",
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

    // 3. OWNER & AUTHORIZED CO-OWNER: MANAGE CREDIT
    // Both Primary Owner and Authorized Co-Owner can convert to credit, record paid/partial payments,
    // edit credit details/due dates, and undo settlement — EVERY action is recorded in owner_audit_logs!
    if (action === "owner_manage_credit") {
      const subAction = String(body.sub_action || "").trim();
      const check = await requireOwner(false);
      if (!check.ok) return json({ error: check.error }, 403);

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
            status: ord.status === "cancelled" ? "cancelled" : "delivered",
            eta: ord.status === "cancelled" ? "Cancelled" : "Delivered",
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

        await writeAuditLog(
          check.profile,
          "credit_created",
          "changed",
          `Order ${ord.order_code}`,
          `Converted Rs. ${ord.total} to ${cType === "rider_credit" ? riderLabel : "Owner Credit"} for ${partyName || ord.customer_name}`
        );
        return json({ order: updated });
      }

      if (subAction === "record_payment") {
        const payAmt = Math.max(0, Math.round(Number(body.amount || 0)));
        const markFull = Boolean(body.mark_full);
        const payMode = String(body.payment_mode || "Cash").trim().slice(0, 50);
        const prevPaid = Math.max(0, Number(ord.credit_paid_amount || 0));
        const totalAmt = Math.max(0, Number(ord.total || 0));
        const remaining = Math.max(0, totalAmt - prevPaid);
        const delta = (markFull || payAmt <= 0) ? remaining : Math.min(payAmt, remaining);
        const nextPaid = Math.min(totalAmt, prevPaid + delta);
        const isFullyPaid = nextPaid >= totalAmt;
        const noteExtra = String(body.note || "").trim();
        const entry = delta > 0
          ? (noteExtra ? `Paid Rs.${delta} (${payMode}): ${noteExtra}` : `Paid Rs.${delta} (${payMode})`)
          : noteExtra;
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
            : `Owner Credit Paid (${payMode})`;
          if (ord.status !== "cancelled") {
            patch.status = "delivered";
            patch.eta = "Delivered";
          }
        }

        const { data: updated, error: uErr } = await admin
          .from("orders")
          .update(patch)
          .eq("id", ord.id)
          .select("*")
          .single();
        if (uErr) return json({ error: uErr.message }, 500);

        await writeAuditLog(
          check.profile,
          "credit_paid",
          "paid",
          `Credit ${ord.order_code} (${ord.credit_party_name || ord.customer_name})`,
          `Recorded Rs. ${delta} (${payMode})${isFullyPaid ? " — Marked Fully Paid & Completed" : ` — Remaining Rs. ${Math.max(0, totalAmt - nextPaid)}`}`
        );
        return json({ order: updated, fully_paid: isFullyPaid });
      }

      if (subAction === "edit_credit") {
        if (String(ord.credit_type || "none") === "none") {
          return json({ error: "This order is not a credit order." }, 400);
        }
        if (ord.credit_status === "deducted_from_salary") {
          return json({ error: "Already deducted in a settled rider salary payout and cannot be edited." }, 400);
        }

        const nextPartyName = body.party_name !== undefined
          ? String(body.party_name || "").trim().slice(0, 100) || ord.credit_party_name || ord.customer_name
          : (ord.credit_party_name || ord.customer_name);
        const nextPartyPhone = body.party_phone !== undefined
          ? String(body.party_phone || "").trim().slice(0, 30)
          : (ord.credit_party_phone || ord.customer_phone || "");
        const nextNote = body.note !== undefined
          ? String(body.note || "").trim().slice(0, 500)
          : (ord.credit_note || "");
        const nextTotal = body.total !== undefined
          ? Math.max(0, Math.round(Number(body.total)))
          : Math.max(0, Math.round(Number(ord.total || 0)));
        const nextPaidRaw = body.credit_paid_amount !== undefined
          ? Math.max(0, Math.round(Number(body.credit_paid_amount)))
          : Math.max(0, Math.round(Number(ord.credit_paid_amount || 0)));
        const nextPaid = Math.min(nextTotal, nextPaidRaw);
        const nextCreditStatus = nextTotal > 0 && nextPaid >= nextTotal
          ? "paid"
          : (nextPaid > 0 ? "partial" : "unpaid");

        let nextDueIso = ord.credit_due_at;
        if (body.credit_due_at) {
          const parsed = new Date(String(body.credit_due_at));
          if (!Number.isNaN(parsed.getTime())) nextDueIso = parsed.toISOString();
        }

        const patch: Record<string, unknown> = {
          credit_party_name: nextPartyName,
          credit_party_phone: nextPartyPhone,
          credit_note: nextNote,
          total: nextTotal,
          credit_paid_amount: nextPaid,
          credit_status: nextCreditStatus,
          credit_due_at: nextDueIso,
          updated_at: nowIso,
        };
        if (nextCreditStatus === "paid") {
          patch.payment_paid = true;
          patch.payment_status = "verified";
          patch.credit_paid_at = ord.credit_paid_at || nowIso;
          patch.payment_verified_at = ord.payment_verified_at || nowIso;
          patch.payment_detail = ord.credit_type === "rider_credit"
            ? "Rider Credit Paid"
            : "Owner Credit Paid";
        } else {
          patch.payment_paid = false;
          patch.payment_status = "credit_unpaid";
          patch.credit_paid_at = null;
          patch.payment_verified_at = null;
        }

        const { data: updated, error: uErr } = await admin
          .from("orders")
          .update(patch)
          .eq("id", ord.id)
          .select("*")
          .single();
        if (uErr) return json({ error: uErr.message }, 500);

        const diffs: string[] = [];
        if (nextPartyName !== (ord.credit_party_name || ord.customer_name)) diffs.push(`Party: ${ord.credit_party_name || ord.customer_name} → ${nextPartyName}`);
        if (nextTotal !== Number(ord.total || 0)) diffs.push(`Total: Rs.${ord.total} → Rs.${nextTotal}`);
        if (nextPaid !== Number(ord.credit_paid_amount || 0)) diffs.push(`Paid: Rs.${ord.credit_paid_amount || 0} → Rs.${nextPaid}`);
        if (nextCreditStatus !== ord.credit_status) diffs.push(`Status: ${ord.credit_status} → ${nextCreditStatus}`);
        if (String(nextDueIso || "").slice(0, 10) !== String(ord.credit_due_at || "").slice(0, 10)) diffs.push(`Due: ${String(ord.credit_due_at || "").slice(0, 10) || "-"} → ${String(nextDueIso || "").slice(0, 10)}`);
        if (nextNote !== (ord.credit_note || "")) diffs.push(`Note updated`);

        await writeAuditLog(
          check.profile,
          "credit_edited",
          "changed",
          `Credit ${ord.order_code} (${nextPartyName})`,
          diffs.length > 0 ? diffs.join(" · ") : "Edited credit record details"
        );
        return json({ order: updated });
      }

      if (subAction === "undo_settlement") {
        if (String(ord.credit_type || "none") === "none") {
          return json({ error: "This order is not a credit order." }, 400);
        }
        if (ord.credit_status === "deducted_from_salary") {
          return json({ error: "Already deducted in a settled rider salary payout and cannot be undone here." }, 400);
        }
        let restoredDetail = "Owner Credit (Udharo)";
        if (ord.credit_type === "rider_credit") {
          restoredDetail = "Rider Credit";
          if (ord.rider_id) {
            const { data: rObj } = await admin.from("riders").select("full_name").eq("id", ord.rider_id).maybeSingle();
            if (rObj?.full_name) restoredDetail = `Rider Credit (${rObj.full_name})`;
          }
        }
        const reason = String(body.note || "").trim();
        const actorLbl = check.isPrimary ? "Primary Owner" : `Co-Owner (${String(check.profile?.full_name || "Authorized")})`;
        const revertEntry = reason ? `Settlement cancelled by ${actorLbl}: ${reason}` : `Settlement cancelled by ${actorLbl}`;
        const mergedNote = [ord.credit_note, revertEntry].filter(Boolean).join(" | ").slice(0, 500);

        const { data: updated, error: uErr } = await admin
          .from("orders")
          .update({
            credit_paid_amount: 0,
            credit_status: "unpaid",
            credit_paid_at: null,
            payment_paid: false,
            payment_status: "credit_unpaid",
            payment_verified_at: null,
            payment_detail: restoredDetail,
            credit_note: mergedNote,
            updated_at: nowIso,
          })
          .eq("id", ord.id)
          .select("*")
          .single();
        if (uErr) return json({ error: uErr.message }, 500);

        await writeAuditLog(
          check.profile,
          "credit_undo",
          "changed",
          `Credit ${ord.order_code}`,
          `Cancelled settlement and restored Rs. ${ord.total} as Unpaid Credit`
        );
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

        await writeAuditLog(
          check.profile,
          "credit_due_changed",
          "changed",
          `Credit ${ord.order_code}`,
          `Updated due date to ${rawDue.slice(0, 10)}`
        );
        return json({ order: updated });
      }

      return json({ error: "Unknown credit sub_action." }, 400);
    }

    // 4. PRIMARY OWNER: UPDATE PROFILE, AUTO SCHEDULE, WHATSAPP & CONTACT SETTINGS
    if (action === "owner_update_business_profile") {
      const check = await requireOwner(true);
      if (!check.ok) return json({ error: check.error }, 403);

      const nowIso = new Date().toISOString();
      const patch: Record<string, unknown> = { updated_at: nowIso };
      const changes: string[] = [];

      if (body.owner_display_name !== undefined) {
        const nm = String(body.owner_display_name || "").trim().slice(0, 80);
        if (nm) {
          patch.owner_display_name = nm;
          await admin.from("profiles").update({ full_name: nm, updated_at: nowIso }).eq("id", callerUser!.id);
          changes.push(`Name: ${nm}`);
        }
      }
      if (body.business_phone !== undefined) {
        patch.business_phone = String(body.business_phone || "").trim().slice(0, 40);
        changes.push(`Primary Phone: ${patch.business_phone || "-"}`);
      }
      if (body.secondary_phone !== undefined) {
        patch.secondary_phone = String(body.secondary_phone || "").trim().slice(0, 40);
        changes.push(`Secondary Phone: ${patch.secondary_phone || "-"}`);
      }
      if (body.whatsapp_number !== undefined) {
        patch.whatsapp_number = String(body.whatsapp_number || "").trim().slice(0, 40);
        changes.push(`WhatsApp: ${patch.whatsapp_number || "-"}`);
      }
      if (body.contact_label_primary !== undefined) {
        patch.contact_label_primary = String(body.contact_label_primary || "Kitchen Desk").trim().slice(0, 50) || "Kitchen Desk";
      }
      if (body.contact_label_secondary !== undefined) {
        patch.contact_label_secondary = String(body.contact_label_secondary || "Delivery Support").trim().slice(0, 50) || "Delivery Support";
      }
      if (body.business_address !== undefined) {
        patch.business_address = String(body.business_address || "").trim().slice(0, 160);
      }
      if (body.auto_open_time !== undefined) {
        patch.auto_open_time = normalizeTimeHHMM(body.auto_open_time, "21:00");
        changes.push(`Auto Open: ${patch.auto_open_time}`);
      }
      if (body.auto_close_time !== undefined) {
        patch.auto_close_time = normalizeTimeHHMM(body.auto_close_time, "04:00");
        changes.push(`Auto Close: ${patch.auto_close_time}`);
      }
      if (body.rider_credit_due_days !== undefined) {
        patch.rider_credit_due_days = Math.max(1, Math.min(730, Math.round(Number(body.rider_credit_due_days) || 90)));
        changes.push(`Rider Credit Days: ${patch.rider_credit_due_days}d`);
      }

      const { data: updated, error: uErr } = await admin
        .from("store_settings")
        .update(patch)
        .eq("id", 1)
        .select("*")
        .single();
      if (uErr) return json({ error: uErr.message }, 500);

      await writeAuditLog(
        check.profile,
        "profile_updated",
        "changed",
        "Business Profile & Store Settings",
        changes.length ? changes.join(" · ") : `Updated business profile / settings`
      );
      return json({ settings: updated });
    }

    // 4B. PRIMARY OWNER: UPDATE STOREFRONT UI MODE (v1/v2/v3), HOURS OVERRIDE, WINTER THEME
    if (action === "owner_update_store_settings") {
      const check = await requireOwner(true);
      if (!check.ok) return json({ error: check.error }, 403);

      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      const changes: string[] = [];

      if (body.hours_override !== undefined) {
        const hv = String(body.hours_override);
        if (!["auto", "open", "closed"].includes(hv)) {
          return json({ error: "Invalid hours_override value" }, 400);
        }
        patch.hours_override = hv;
        changes.push(`Hours: ${hv}`);
      }
      if (body.customer_ui_mode !== undefined) {
        const mv = String(body.customer_ui_mode);
        if (!["v1", "v2", "v3"].includes(mv)) {
          return json({ error: "Invalid customer_ui_mode value" }, 400);
        }
        patch.customer_ui_mode = mv;
        changes.push(`Customer UI: ${mv.toUpperCase()}`);
      }
      if (body.christmas_theme_enabled !== undefined) {
        patch.christmas_theme_enabled = Boolean(body.christmas_theme_enabled);
        changes.push(`Winter Theme: ${patch.christmas_theme_enabled ? "ON" : "OFF"}`);
      }

      const { data: updated, error: uErr } = await admin
        .from("store_settings")
        .update(patch)
        .eq("id", 1)
        .select("*")
        .single();
      if (uErr || !updated) {
        return json({ error: uErr?.message || "Failed to update store settings" }, 500);
      }

      await writeAuditLog(check.profile, "store_settings_updated", "changed", "Storefront Settings", changes.join(" · ") || "Updated storefront settings");
      return json({ settings: updated });
    }

    // 5. PRIMARY OWNER: MULTI-OWNER / CO-OWNER ACCESS MANAGEMENT
    if (action === "owner_list_co_owners") {
      const check = await requireOwner(true);
      if (!check.ok) return json({ error: check.error }, 403);

      const { data: owners, error: oErr } = await admin
        .from("profiles")
        .select("id, email, full_name, role, owner_level, created_at")
        .eq("role", "owner")
        .order("created_at", { ascending: true });
      if (oErr) return json({ error: oErr.message }, 500);
      return json({ owners: owners || [] });
    }

    if (action === "owner_add_co_owner") {
      const check = await requireOwner(true);
      if (!check.ok) return json({ error: check.error }, 403);

      const email = String(body.email || "").trim().toLowerCase();
      const fullName = String(body.full_name || "").trim().slice(0, 80) || "Co-Owner";
      const password = String(body.password || "").trim();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return json({ error: "Enter a valid Gmail / email address." }, 400);
      }
      if (password && password.length < 6) {
        return json({ error: "Password must be at least 6 characters." }, 400);
      }

      const nowIso = new Date().toISOString();
      let targetUserId = "";
      let preserveLevel = "co_owner";

      const { data: existingProf } = await admin
        .from("profiles")
        .select("id, email, full_name, owner_level")
        .ilike("email", email)
        .maybeSingle();

      if (existingProf?.id) {
        targetUserId = existingProf.id;
        if (existingProf.owner_level === "primary") preserveLevel = "primary";
        if (password) {
          const { error: pwErr } = await admin.auth.admin.updateUserById(targetUserId, {
            password,
            email_confirm: true,
            user_metadata: { full_name: fullName },
          });
          if (pwErr) return json({ error: pwErr.message }, 400);
        }
      } else {
        const { data: listData } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
        const foundAuth = (listData?.users || []).find((u) => (u.email || "").toLowerCase() === email);
        if (foundAuth?.id) {
          targetUserId = foundAuth.id;
          if (password) {
            const { error: pwErr } = await admin.auth.admin.updateUserById(targetUserId, {
              password,
              email_confirm: true,
              user_metadata: { full_name: fullName },
            });
            if (pwErr) return json({ error: pwErr.message }, 400);
          }
        } else {
          if (!password || password.length < 6) {
            return json({ error: "Enter a login password (min 6 characters) for this new Co-Owner account." }, 400);
          }
          const { data: created, error: cErr } = await admin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: { full_name: fullName },
          });
          if (cErr || !created?.user?.id) {
            return json({ error: cErr?.message || "Could not create co-owner account." }, 400);
          }
          targetUserId = created.user.id;
        }
      }

      const { error: upErr } = await admin.from("profiles").upsert({
        id: targetUserId,
        email,
        full_name: fullName,
        role: "owner",
        owner_level: preserveLevel,
        updated_at: nowIso,
      }, { onConflict: "id" });
      if (upErr) return json({ error: upErr.message }, 500);

      await writeAuditLog(check.profile, "co_owner_added", "added", `Co-Owner: ${fullName}`, `Granted limited Owner Portal access to ${email}`);

      const { data: owners } = await admin
        .from("profiles")
        .select("id, email, full_name, role, owner_level, created_at")
        .eq("role", "owner")
        .order("created_at", { ascending: true });

      return json({ success: true, owners: owners || [] });
    }

    if (action === "owner_remove_co_owner") {
      const check = await requireOwner(true);
      if (!check.ok) return json({ error: check.error }, 403);

      const targetId = String(body.user_id || "").trim();
      if (!targetId) return json({ error: "user_id is required." }, 400);
      if (targetId === callerUser!.id) {
        return json({ error: "You cannot remove your own Primary Owner access." }, 400);
      }

      const { data: targetProf } = await admin.from("profiles").select("email, full_name, owner_level").eq("id", targetId).maybeSingle();
      if (targetProf?.owner_level === "primary") {
        return json({ error: "Primary Owner account cannot be removed." }, 400);
      }

      const { data: isRiderRow } = await admin.from("riders").select("id").eq("user_id", targetId).maybeSingle();
      const fallbackRole = isRiderRow ? "rider" : "customer";

      const { error: rErr } = await admin
        .from("profiles")
        .update({ role: fallbackRole, owner_level: "co_owner", updated_at: new Date().toISOString() })
        .eq("id", targetId);
      if (rErr) return json({ error: rErr.message }, 500);

      await writeAuditLog(check.profile, "co_owner_removed", "deleted", `Co-Owner: ${targetProf?.full_name || targetId}`, `Revoked Owner access from ${targetProf?.email || targetId}`);

      const { data: owners } = await admin
        .from("profiles")
        .select("id, email, full_name, role, owner_level, created_at")
        .eq("role", "owner")
        .order("created_at", { ascending: true });

      return json({ success: true, owners: owners || [] });
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return json({ error: String((err as Error)?.message || err) }, 500);
  }
});
