// SlotSaver agent — Supabase Edge Function (Deno).
// One endpoint, POST { action, ... }. The browser never touches the database directly.
//
// Secrets (Supabase dashboard → Edge Functions → Secrets):
//   ANTHROPIC_API_KEY    required   Claude API key (Claude Console → API keys); CLAUDE_API_KEY also works
//   CLAUDE_MODEL         optional   default model, e.g. claude-sonnet-5-5
//   DISCORD_WEBHOOK_URL  required for the external tool (waitlist channel)
//   SKILL_URL            optional   raw URL of SKILL.md (defaults to the team repo)
// Provided automatically by Supabase: SUPABASE_DB_URL

import postgres from "npm:postgres@3.4.5";

const env = (k: string) => Deno.env.get(k) ?? "";
const sql = postgres(env("SUPABASE_DB_URL"), { prepare: false, max: 3 });

const SKILL_URL = env("SKILL_URL") ||
  "https://raw.githubusercontent.com/Aidan-S-1/BUS4498_Team_Build/main/agent/skills/handle-student-reply/SKILL.md";
const CONFIDENCE_FLOOR = 0.7;
const MAX_REPLY_CHARS = 2000;
const TZ = "America/Los_Angeles";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

class ToolError extends Error {}

// ---------- helpers ----------

function fmtTime(t: string | Date) {
  return new Date(t).toLocaleString("en-US", {
    timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

async function logRun(r: {
  appointment_id?: number | null; kind: string; model?: string | null; used_llm?: boolean;
  skill_loaded?: boolean; latency_ms?: number; input_tokens?: number; output_tokens?: number;
}) {
  await sql`insert into agent_runs (appointment_id, kind, model, used_llm, skill_loaded, latency_ms, input_tokens, output_tokens)
    values (${r.appointment_id ?? null}, ${r.kind}, ${r.model ?? null}, ${r.used_llm ?? false},
            ${r.skill_loaded ?? false}, ${r.latency_ms ?? 0}, ${r.input_tokens ?? 0}, ${r.output_tokens ?? 0})`;
}

async function raiseException(appointment_id: number | null, reason: string, evidence: string) {
  await sql`insert into exceptions (appointment_id, reason, evidence) values (${appointment_id}, ${reason}, ${evidence})`;
  if (appointment_id) await sql`update appointments set status = 'exception' where id = ${appointment_id}`;
}

// The Skill: loaded fresh from the repo on every agent call.
async function loadSkill(): Promise<string> {
  const res = await fetch(SKILL_URL, { headers: { "Cache-Control": "no-cache" } });
  if (!res.ok) throw new ToolError(`Could not load SKILL.md (${res.status}) from ${SKILL_URL}`);
  return await res.text();
}

// The AI model (Claude, through the Anthropic Messages API).
// Accepts either secret name: ANTHROPIC_API_KEY or CLAUDE_API_KEY.
const AI_KEY = () => env("ANTHROPIC_API_KEY") || env("CLAUDE_API_KEY");
const ANTHROPIC_HEADERS = () => ({
  "Content-Type": "application/json",
  "x-api-key": AI_KEY(),
  "anthropic-version": "2023-06-01",
});

async function callClaude(model: string, system: string, user: string) {
  if (!AI_KEY()) throw new ToolError("ANTHROPIC_API_KEY (or CLAUDE_API_KEY) is not set");
  const t0 = Date.now();
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: ANTHROPIC_HEADERS(),
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      system,
      messages: [{ role: "user", content: user }],
    }),
  });
  const latency_ms = Date.now() - t0;
  if (!res.ok) throw new ToolError(`Claude error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const text = (data?.content ?? [])
    .filter((b: { type?: string }) => b.type === "text")
    .map((b: { text?: string }) => b.text ?? "").join("");
  let parsed: Record<string, unknown>;
  try {
    const start = text.indexOf("{"), end = text.lastIndexOf("}");
    parsed = JSON.parse(start >= 0 && end > start ? text.slice(start, end + 1) : text);
  } catch {
    throw new ToolError(`Model did not return valid JSON: ${text.slice(0, 200)}`);
  }
  const u = data?.usage ?? {};
  return {
    parsed, latency_ms,
    input_tokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
    output_tokens: u.output_tokens ?? 0,
  };
}

// The external tool: post to the advising waitlist's Discord channel.
async function postToWaitlistChannel(content: string) {
  const url = env("DISCORD_WEBHOOK_URL");
  if (!url) throw new ToolError("DISCORD_WEBHOOK_URL is not set, so the waitlist could not be notified");
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "SlotSaver", content: content.slice(0, 1900) }),
  });
  if (!res.ok) throw new ToolError(`Discord returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function getAppointment(id: number) {
  const [a] = await sql`
    select a.*, s.starts_at, s.advisor_id, adv.name as advisor_name,
           st.name as student_name, st.email as student_email, st.registration_date
    from appointments a
    join slots s on s.id = a.slot_id
    join advisors adv on adv.id = s.advisor_id
    join students st on st.id = a.student_id
    where a.id = ${id}`;
  if (!a) throw new Error(`Appointment ${id} not found`);
  return a;
}

async function openSlots() {
  return await sql`
    select s.id, s.starts_at, adv.name as advisor_name from slots s join advisors adv on adv.id = s.advisor_id
    where s.status = 'open' and s.starts_at > now() order by s.starts_at`;
}

async function hasPending(appointment_id: number) {
  const [r] = await sql`select count(*)::int as n from approvals where appointment_id = ${appointment_id} and status = 'pending'`;
  return r.n > 0;
}

async function recordOutcome(appointment_id: number, final_status: string, detail: string,
  cancelled_at: Date | null = null, reopened_at: Date | null = null) {
  await sql`insert into outcomes (appointment_id, final_status, detail, cancelled_at, reopened_at)
            values (${appointment_id}, ${final_status}, ${detail}, ${cancelled_at}, ${reopened_at})`;
}

// ---------- T1-T3: reminder scan (fixed rules, no AI) ----------

async function scanReminders() {
  const due = await sql`
    select a.id from appointments a join slots s on s.id = a.slot_id
    where a.status = 'booked' and a.reminder_sent_at is null
      and s.starts_at between now() and now() + interval '48 hours'
    order by s.starts_at`;
  let sent = 0, exceptions = 0;
  for (const { id } of due) {
    const t0 = Date.now();
    const a = await getAppointment(id);
    if (!a.student_email) {
      await raiseException(id, "Missing student email (T2 Check Appointment Details)",
        `${a.student_name}'s record has no email address, so no reminder was sent.`);
      exceptions++;
      continue;
    }
    const body = `Hi ${a.student_name.split(" ")[0]},\n\nThis is a reminder that you have an advising appointment with ${a.advisor_name} on ${fmtTime(a.starts_at)}.\n\nPlease reply or click one: [Confirm] [Cancel] [Reschedule]\n\nIf you can't make it, cancelling lets another student who is waiting take this time.\n\nOrfalea Advising`;
    await sql`insert into messages (appointment_id, direction, from_email, body, meta)
              values (${id}, 'out', 'advising@calpoly.edu', ${body}, ${sql.json({ type: "reminder" })})`;
    await sql`update appointments set status = 'reminded', reminder_sent_at = now(),
              response_deadline = now() + interval '24 hours' where id = ${id}`;
    await logRun({ appointment_id: id, kind: "send_reminder", latency_ms: Date.now() - t0 });
    sent++;
  }
  return { sent, exceptions, message: `Sent ${sent} reminder(s); ${exceptions} sent to exceptions.` };
}

// ---------- T4/T5: the agent ----------

async function buildContext(a: Record<string, any>) {
  const thread = await sql`select direction, from_email, body, label, meta, created_at
                           from messages where appointment_id = ${a.id} order by id`;
  const memory = await sql`select fact, created_at from student_memory where student_id = ${a.student_id} order by id`;
  const slots = await openSlots();
  const [wl] = await sql`select count(*)::int as n from waitlist`;
  const lastOut = [...thread].reverse().find((m) => m.direction === "out");
  const offered: number[] = (lastOut?.meta?.offered_slot_ids ?? []) as number[];
  return {
    thread, memory, slots, waitlist_count: wl.n, offered,
    payload: {
      appointment: {
        id: a.id, student_name: a.student_name, advisor: a.advisor_name, starts_at: fmtTime(a.starts_at),
        registration_date: a.registration_date, status: a.status,
      },
      student_memory: memory.map((m) => m.fact),
      thread: thread.map((m) => ({
        from: m.direction === "out" ? "SlotSaver" : "student", text: m.body,
        offered_slot_ids: m.meta?.offered_slot_ids ?? undefined,
      })),
      open_slots: slots.map((s) => ({ id: s.id, when: fmtTime(s.starts_at), advisor: s.advisor_name })),
      offered_slot_ids_in_latest_outbound: offered,
      waitlist_count: wl.n,
    },
  };
}

type AgentResult = {
  label: string; confidence: number; reason: string; selected_slot_id: number | null;
  offered_slot_ids: number[]; reply_draft: string | null; memory_to_save: string[]; flags: string[];
  recommendation: string | null; waitlist_message: string | null;
};

function normalize(p: Record<string, any>): AgentResult {
  return {
    label: String(p.label ?? "unclear"),
    confidence: Number(p.confidence ?? 0),
    reason: String(p.reason ?? ""),
    selected_slot_id: p.selected_slot_id == null ? null : Number(p.selected_slot_id),
    offered_slot_ids: Array.isArray(p.offered_slot_ids) ? p.offered_slot_ids.map(Number) : [],
    reply_draft: p.reply_draft ? String(p.reply_draft) : null,
    memory_to_save: Array.isArray(p.memory_to_save) ? p.memory_to_save.map(String).slice(0, 3) : [],
    flags: Array.isArray(p.flags) ? p.flags.map(String) : [],
    recommendation: p.recommendation ? String(p.recommendation) : null,
    waitlist_message: p.waitlist_message ? String(p.waitlist_message) : null,
  };
}

// Fast path: link clicks and one-word answers don't need the AI (the efficiency change).
function fastPathLabel(text: string, via_link: boolean): string | null {
  const t = text.trim().toLowerCase().replace(/[.!]+$/, "");
  if (via_link) {
    if (t.includes("confirm")) return "confirmed";
    if (t.includes("cancel")) return "cancel";
    if (t.includes("reschedule")) return "reschedule_request";
  }
  if (["yes", "y", "confirm", "confirmed", "i'll be there", "ill be there"].includes(t)) return "confirmed";
  if (["cancel", "no"].includes(t)) return "cancel";
  return null;
}

async function classify(model: string, payload: unknown, mode: "reply" | "no_reply", reply: string | null,
  sender_matches_student: boolean) {
  const skill = await loadSkill();
  const system = `${skill}\n\nFollow the Skill above exactly. Return only the JSON object.`;
  const user = JSON.stringify({ mode, sender_matches_student, context: payload, new_student_reply: reply });
  const r = await callClaude(model, system, user);
  return { ...r, result: normalize(r.parsed) };
}

function pickModel(m?: string) {
  return (m && m.trim()) || env("CLAUDE_MODEL") || "claude-sonnet-5-5";
}

async function studentAction(appointment_id: number, text: string, from_email: string | null,
  via_link: boolean, modelIn?: string) {
  const a = await getAppointment(appointment_id);
  if (["cancelled", "rescheduled", "held", "confirmed"].includes(a.status)) {
    return { ignored: true, message: `Appointment is already ${a.status}; nothing to do (no duplicate actions).` };
  }
  if (!a.reminder_sent_at) return { ignored: true, message: "No reminder has been sent yet. Run the reminder scan first." };
  if (await hasPending(appointment_id)) {
    return { ignored: true, message: "This appointment is already waiting on an advisor decision." };
  }
  text = (text ?? "").slice(0, MAX_REPLY_CHARS);
  if (!text.trim()) throw new Error("Reply is empty");
  const sender = (from_email || a.student_email || "").trim().toLowerCase();
  const sender_matches = !!a.student_email && sender === String(a.student_email).toLowerCase();

  const [msg] = await sql`insert into messages (appointment_id, direction, from_email, body, meta)
    values (${appointment_id}, 'in', ${sender}, ${via_link ? `[clicked ${text}]` : text}, ${sql.json({ via_link })})
    returning id`;

  const model = pickModel(modelIn);
  let result: AgentResult;
  let used_llm = false, latency_ms = 0, input_tokens = 0, output_tokens = 0;
  const t0 = Date.now();
  const fast = sender_matches ? fastPathLabel(text, via_link) : null;

  if (fast) {
    result = {
      label: fast, confidence: 1, reason: via_link ? "Student clicked a reminder link (fixed rule, no AI needed)."
        : "One-word answer matched a fixed rule (no AI needed).",
      selected_slot_id: null, offered_slot_ids: [], reply_draft: null, memory_to_save: [], flags: ["fast_path"],
      recommendation: null, waitlist_message: null,
    };
    latency_ms = Date.now() - t0;
  } else {
    const ctx = await buildContext(a);
    try {
      const r = await classify(model, ctx.payload, "reply", text, sender_matches);
      result = r.result; used_llm = true;
      latency_ms = Date.now() - t0; input_tokens = r.input_tokens; output_tokens = r.output_tokens;
    } catch (e) {
      await logRun({ appointment_id, kind: "classify_reply", model, used_llm: true, latency_ms: Date.now() - t0 });
      await raiseException(appointment_id, "Agent could not process the reply (tool failure)", String(e));
      return { exception: true, message: String(e) };
    }
    // Guardrails (fixed rules on top of the AI's answer).
    if (!sender_matches && !result.flags.includes("sender_mismatch")) result.flags.push("sender_mismatch");
    if (!sender_matches) { result.label = "unclear"; result.reply_draft = null; }
    if (result.label !== "no_reply" && result.confidence < CONFIDENCE_FLOOR &&
        !["unclear", "out_of_scope"].includes(result.label)) {
      result.reason += ` (Confidence ${result.confidence} is below ${CONFIDENCE_FLOOR}, so treated as unclear.)`;
      result.label = "unclear";
    }
    if (result.label === "slot_selected" &&
        (!result.selected_slot_id || !ctx.offered.includes(result.selected_slot_id))) {
      result.reason += " (Picked slot was not one of the offered slots, so treated as unclear.)";
      result.label = "unclear";
    }
    if (result.label === "reschedule_request") {
      const open = new Set(ctx.slots.map((s) => s.id));
      result.offered_slot_ids = result.offered_slot_ids.filter((id) => open.has(id)).slice(0, 3);
    }
  }

  await logRun({ appointment_id, kind: "classify_reply", model: used_llm ? model : null, used_llm,
    skill_loaded: used_llm, latency_ms, input_tokens, output_tokens });
  await sql`update messages set label = ${result.label}, confidence = ${result.confidence} where id = ${msg.id}`;

  // Save memory across sessions (only when the sender is really the student).
  const saved: string[] = [];
  if (sender_matches) {
    for (const fact of result.memory_to_save) {
      const f = fact.trim();
      if (!f) continue;
      const [dup] = await sql`select 1 from student_memory where student_id = ${a.student_id} and lower(fact) = lower(${f})`;
      if (!dup) {
        await sql`insert into student_memory (student_id, fact, source_appointment_id) values (${a.student_id}, ${f}, ${appointment_id})`;
        saved.push(f);
      }
    }
  }

  const next = await route(a, result);
  return { result: { ...result, model: used_llm ? model : null, latency_ms, input_tokens, output_tokens },
    memory_saved: saved, next };
}

// Turn the label into a next step. Anything that contacts a student, releases a slot,
// or moves a booking becomes an approval request for the advisor (human checkpoint).
async function route(a: Record<string, any>, r: AgentResult): Promise<string> {
  const id = a.id;
  const when = fmtTime(a.starts_at);
  switch (r.label) {
    case "confirmed":
      await sql`update appointments set status = 'confirmed' where id = ${id}`;
      await recordOutcome(id, "confirmed", "Student confirmed.");
      return "Confirmed and recorded. No approval needed.";
    case "cancel": {
      const msg = r.waitlist_message ||
        `📅 An advising slot just opened: ${when} with ${a.advisor_name}. Book it in the scheduling system if you need it.`;
      await sql`insert into approvals (appointment_id, kind, proposal, reason, draft_text)
        values (${id}, 'release_slot', ${sql.json({ slot_id: a.slot_id, when, advisor: a.advisor_name, trigger: "student_cancelled" })},
                ${"Student cancelled. " + r.reason}, ${msg})`;
      await sql`update appointments set status = 'pending_review' where id = ${id}`;
      return "Advisor approval requested: release the slot and notify the waitlist.";
    }
    case "reschedule_request":
    case "unclear": {
      if (r.flags.includes("sender_mismatch")) {
        await raiseException(id, "Reply came from an address that isn't the student's",
          "The reply was not used. A coordinator should check who sent it.");
        return "Not used: sender doesn't match the student. Sent to exceptions.";
      }
      const draft = r.reply_draft ||
        `Hi ${a.student_name.split(" ")[0]}, just checking on your advising appointment on ${when}. Can you confirm, cancel, or let us know if you need a different time?\n\nOrfalea Advising`;
      await sql`insert into approvals (appointment_id, kind, proposal, reason, draft_text)
        values (${id}, 'send_followup', ${sql.json({ offered_slot_ids: r.label === "reschedule_request" ? r.offered_slot_ids : [] })},
                ${r.reason}, ${draft})`;
      await sql`update appointments set status = 'pending_review' where id = ${id}`;
      return "Advisor approval requested: send the drafted follow-up email.";
    }
    case "slot_selected": {
      const [s] = await sql`select s.id, s.starts_at, adv.name advisor from slots s join advisors adv on adv.id = s.advisor_id where s.id = ${r.selected_slot_id}`;
      const newWhen = fmtTime(s.starts_at);
      const msg = r.waitlist_message ||
        `📅 An advising slot just opened: ${when} with ${a.advisor_name}. Book it in the scheduling system if you need it.`;
      await sql`insert into approvals (appointment_id, kind, proposal, reason, draft_text)
        values (${id}, 'move_booking', ${sql.json({ new_slot_id: s.id, new_when: newWhen, new_advisor: s.advisor, old_slot_id: a.slot_id, old_when: when })},
                ${r.reason}, ${msg})`;
      await sql`update appointments set status = 'pending_review' where id = ${id}`;
      return `Advisor approval requested: move booking to ${newWhen}, then release the old slot to the waitlist.`;
    }
    case "out_of_scope":
    default: {
      const injection = r.flags.includes("prompt_injection");
      await raiseException(id, injection ? "Reply looked like an attempt to manipulate the agent" : "Reply is outside SlotSaver's scope",
        `Agent took no action. ${r.reason}`);
      return injection ? "Injection attempt flagged. No action taken; sent to exceptions."
        : "Out of scope. No action taken; sent to exceptions for a person to handle.";
    }
  }
}

// 24 hours passed with no reply: the agent recommends, the advisor decides.
async function noReply(appointment_id: number, modelIn?: string) {
  const a = await getAppointment(appointment_id);
  if (a.status !== "reminded") return { ignored: true, message: `Appointment is ${a.status}; the no-reply step only applies after a reminder with no answer.` };
  if (await hasPending(appointment_id)) return { ignored: true, message: "Already waiting on an advisor decision." };
  const model = pickModel(modelIn);
  const ctx = await buildContext(a);
  const t0 = Date.now();
  let r;
  try {
    r = await classify(model, ctx.payload, "no_reply", null, true);
  } catch (e) {
    await raiseException(appointment_id, "Agent could not evaluate the no-reply case (tool failure)", String(e));
    return { exception: true, message: String(e) };
  }
  const latency_ms = Date.now() - t0;
  await logRun({ appointment_id, kind: "no_reply_review", model, used_llm: true, skill_loaded: true,
    latency_ms, input_tokens: r.input_tokens, output_tokens: r.output_tokens });
  await sql`insert into messages (appointment_id, direction, body, label, meta)
            values (${appointment_id}, 'in', '[no reply within 24 hours]', 'no_reply', ${sql.json({ system: true })})`;
  const rec = r.result.recommendation === "hold" ? "hold" : "release";
  const when = fmtTime(a.starts_at);
  const msg = r.result.waitlist_message ||
    `📅 An advising slot just opened: ${when} with ${a.advisor_name}. Book it in the scheduling system if you need it.`;
  await sql`insert into approvals (appointment_id, kind, proposal, reason, draft_text)
    values (${appointment_id}, 'release_slot',
            ${sql.json({ slot_id: a.slot_id, when, advisor: a.advisor_name, trigger: "no_reply", recommendation: rec, waitlist_count: ctx.waitlist_count })},
            ${`Agent recommends ${rec.toUpperCase()}. ${r.result.reason}`}, ${msg})`;
  await sql`update appointments set status = 'pending_review' where id = ${appointment_id}`;
  return { result: { ...r.result, model, latency_ms }, next: `Advisor decision requested (agent recommends ${rec}).` };
}

// ---------- T9: advisor decision (human checkpoint) ----------

async function releaseSlot(a: Record<string, any>, slot_id: number, waitlistText: string) {
  const cancelled_at = new Date();
  await sql`update slots set status = 'open' where id = ${slot_id}`;
  const reopened_at = new Date();
  let notified = true, toolError = "";
  const t0 = Date.now();
  try {
    await postToWaitlistChannel(waitlistText);
  } catch (e) {
    notified = false; toolError = String(e);
    await raiseException(a.id, "Waitlist notification failed (external tool)", toolError);
  }
  await logRun({ appointment_id: a.id, kind: "notify_waitlist", latency_ms: Date.now() - t0 });
  return { cancelled_at, reopened_at, notified, toolError };
}

async function decide(approval_id: number, decision: string, edited_text: string | null, advisor: string, note: string | null) {
  const [ap] = await sql`select * from approvals where id = ${approval_id}`;
  if (!ap) throw new Error("Approval not found");
  if (ap.status !== "pending") return { ignored: true, message: `Already ${ap.status}.` };
  const text = (edited_text ?? ap.draft_text ?? "").trim();
  const a = await getAppointment(ap.appointment_id);
  await sql`update approvals set status = ${decision === "approve" ? "approved" : "rejected"}, decided_by = ${advisor},
            decision_note = ${note}, decided_at = now(), draft_text = ${text} where id = ${approval_id}`;

  if (decision !== "approve") {
    if (ap.kind === "release_slot" || ap.kind === "move_booking") {
      await sql`update appointments set status = 'held' where id = ${a.id}`;
      await recordOutcome(a.id, "held", `Advisor ${advisor} rejected: ${note || "kept the booking"}.`);
      return { message: "Rejected. Booking held and recorded." };
    }
    await sql`update appointments set status = 'reminded' where id = ${a.id}`;
    return { message: "Rejected. Follow-up not sent; appointment still waiting on the student." };
  }

  if (ap.kind === "send_followup") {
    await sql`insert into messages (appointment_id, direction, from_email, body, meta)
      values (${a.id}, 'out', 'advising@calpoly.edu', ${text}, ${sql.json({ type: "followup", offered_slot_ids: ap.proposal.offered_slot_ids ?? [], approved_by: advisor })})`;
    await sql`update appointments set status = 'reminded', response_deadline = now() + interval '24 hours' where id = ${a.id}`;
    return { message: "Follow-up sent to the student." };
  }

  if (ap.kind === "release_slot") {
    const r = await releaseSlot(a, a.slot_id, text);
    await sql`update appointments set status = 'cancelled' where id = ${a.id}`;
    await recordOutcome(a.id, "cancelled_reopened",
      `Released by ${advisor} (${ap.proposal.trigger}). Waitlist ${r.notified ? "notified on Discord" : "NOT notified: " + r.toolError}.`,
      r.cancelled_at, r.reopened_at);
    return { message: r.notified ? "Slot released and waitlist notified on Discord." : `Slot released, but the waitlist post failed: ${r.toolError}` };
  }

  if (ap.kind === "move_booking") {
    const newSlot = Number(ap.proposal.new_slot_id);
    const [s] = await sql`select status from slots where id = ${newSlot}`;
    if (!s || s.status !== "open") {
      await sql`update appointments set status = 'reminded' where id = ${a.id}`;
      await raiseException(a.id, "Chosen slot is no longer open", `Slot ${newSlot} was taken before approval.`);
      return { message: "That slot was taken in the meantime. Sent to exceptions." };
    }
    await sql`update slots set status = 'booked' where id = ${newSlot}`;
    const [na] = await sql`insert into appointments (slot_id, student_id, status) values (${newSlot}, ${a.student_id}, 'confirmed') returning id`;
    const r = await releaseSlot(a, a.slot_id, text);
    await sql`update appointments set status = 'rescheduled' where id = ${a.id}`;
    await sql`insert into messages (appointment_id, direction, from_email, body, meta)
      values (${a.id}, 'out', 'advising@calpoly.edu',
              ${`Hi ${a.student_name.split(" ")[0]}, you're all set: your advising appointment is now ${ap.proposal.new_when} with ${ap.proposal.new_advisor}.\n\nOrfalea Advising`},
              ${sql.json({ type: "confirmation", approved_by: advisor })})`;
    await recordOutcome(a.id, "rescheduled",
      `Moved to ${ap.proposal.new_when} (appointment #${na.id}). Old slot reopened; waitlist ${r.notified ? "notified" : "NOT notified"}.`,
      r.cancelled_at, r.reopened_at);
    return { message: `Booking moved to ${ap.proposal.new_when}; old slot released${r.notified ? " and waitlist notified" : ""}.` };
  }
  return { message: "Done." };
}

// ---------- model comparison ----------

async function runEval(modelIn: string, fast_path: boolean) {
  const model = pickModel(modelIn);
  const cases = await sql`select * from eval_cases order by id`;
  const skill = await loadSkill();
  const system = `${skill}\n\nFollow the Skill above exactly. Return only the JSON object.`;
  const details = [];
  let passed = 0, totalMs = 0, tin = 0, tout = 0;
  for (const c of cases) {
    const t0 = Date.now();
    let label = "", used_llm = false, inTok = 0, outTok = 0, error = "";
    const raw = String(c.reply_text).replace(/^\[clicked (.*)\]$/, "$1");
    const fast = fast_path ? fastPathLabel(raw, c.via_link) : null;
    if (fast) label = fast;
    else {
      try {
        const payload = {
          appointment: { id: 0, student_name: "Test Student", advisor: "Advisor Rivera", starts_at: "Fri Dec 4, 10:00 AM" },
          student_memory: [], thread: [{ from: "SlotSaver", text: "Reminder: advising appointment Fri Dec 4, 10:00 AM. [Confirm] [Cancel] [Reschedule]" }],
          open_slots: [{ id: 101, when: "Mon Dec 7, 2:00 PM", advisor: "Advisor Rivera" }, { id: 102, when: "Wed Dec 9, 1:00 PM", advisor: "Advisor Chen" }],
          offered_slot_ids_in_latest_outbound: [], waitlist_count: 3,
        };
        const r = await callClaude(model, system, JSON.stringify({ mode: "reply", sender_matches_student: true, context: payload, new_student_reply: c.reply_text }));
        const n = normalize(r.parsed);
        label = n.label;
        if (n.confidence < CONFIDENCE_FLOOR && !["unclear", "out_of_scope"].includes(label)) label = "unclear";
        used_llm = true; inTok = r.input_tokens; outTok = r.output_tokens;
      } catch (e) { error = String(e).slice(0, 200); label = "error"; }
    }
    const ms = Date.now() - t0;
    const ok = label === c.expected_label;
    if (ok) passed++;
    totalMs += ms; tin += inTok; tout += outTok;
    details.push({ reply: c.reply_text, expected: c.expected_label, got: label, ok, ms, used_llm, input_tokens: inTok, output_tokens: outTok, error });
  }
  const n = cases.length || 1;
  const [row] = await sql`insert into eval_runs (model, fast_path, total, passed, avg_seconds, avg_cost_usd, details)
    values (${model}, ${fast_path}, ${cases.length}, ${passed}, ${totalMs / n / 1000}, 0, ${sql.json(details)}) returning *`;
  return { ...row, total_input_tokens: tin, total_output_tokens: tout };
}

async function listModels() {
  if (!AI_KEY()) return { models: [], default: pickModel() };
  const res = await fetch("https://api.anthropic.com/v1/models?limit=100", { headers: ANTHROPIC_HEADERS() });
  if (!res.ok) return { models: [pickModel()], default: pickModel(), error: `Claude ${res.status}` };
  const data = await res.json();
  const models = (data.data ?? []).map((m: any) => String(m.id)).filter((n: string) => n.startsWith("claude"));
  return { models, default: pickModel() };
}

// ---------- state for the UI ----------

async function state() {
  const appointments = await sql`
    select a.id, a.status, a.student_id, a.reminder_sent_at, a.response_deadline, s.id as slot_id, s.starts_at,
           adv.name as advisor_name, st.name as student_name, st.email as student_email, st.registration_date
    from appointments a join slots s on s.id = a.slot_id join advisors adv on adv.id = s.advisor_id
    join students st on st.id = a.student_id order by s.starts_at, a.id`;
  const messages = await sql`select * from messages order by id`;
  const slots = await sql`select s.*, adv.name as advisor_name, a.student_name from slots s join advisors adv on adv.id = s.advisor_id
    left join lateral (select st.name as student_name from appointments ap join students st on st.id = ap.student_id
      where ap.slot_id = s.id and ap.status not in ('cancelled','rescheduled') order by ap.id desc limit 1) a on true
    order by s.starts_at`;
  const approvals = await sql`select ap.*, st.name as student_name from approvals ap join appointments a on a.id = ap.appointment_id
    join students st on st.id = a.student_id order by ap.id desc`;
  const memory = await sql`select m.*, st.name as student_name from student_memory m join students st on st.id = m.student_id order by m.id`;
  const outcomes = await sql`select o.*, st.name as student_name from outcomes o join appointments a on a.id = o.appointment_id
    join students st on st.id = a.student_id order by o.id desc`;
  const exceptions = await sql`select e.*, st.name as student_name from exceptions e left join appointments a on a.id = e.appointment_id
    left join students st on st.id = a.student_id order by e.id desc`;
  const runs = await sql`select * from agent_runs order by id desc limit 200`;
  const waitlist = await sql`select * from waitlist order by id`;
  const evals = await sql`select id, model, fast_path, total, passed, avg_seconds, details, created_at from eval_runs order by id desc limit 20`;
  return { appointments, messages, slots, approvals, memory, outcomes, exceptions, runs, waitlist, evals,
    config: { skill_url: SKILL_URL, discord_configured: !!env("DISCORD_WEBHOOK_URL"), ai_configured: !!AI_KEY(), default_model: pickModel() } };
}

// ---------- router ----------

async function handle(body: Record<string, any>) {
  const id = Number(body.appointment_id);
  switch (body.action) {
    case "state": return await state();
    case "reset": { const [r] = await sql`select reset_demo(${!!body.wipe_evals}) as msg`; return { message: r.msg }; }
    case "scan_reminders": return await scanReminders();
    case "student_click":
      if (!["Confirm", "Cancel", "Reschedule"].includes(body.option)) throw new Error("Unknown option");
      return await studentAction(id, body.option, null, true, body.model);
    case "student_reply": return await studentAction(id, String(body.text ?? ""), body.from_email ?? null, false, body.model);
    case "no_reply": return await noReply(id, body.model);
    case "decide":
      if (!["approve", "reject"].includes(body.decision)) throw new Error("decision must be approve or reject");
      return await decide(Number(body.approval_id), body.decision, body.edited_text ?? null,
        String(body.advisor || "Advisor").slice(0, 80), body.note ? String(body.note).slice(0, 500) : null);
    case "resolve_exception":
      await sql`update exceptions set status = 'resolved' where id = ${Number(body.exception_id)}`;
      return { message: "Resolved." };
    case "forget_memory":
      await sql`delete from student_memory where id = ${Number(body.memory_id)}`;
      return { message: "Memory deleted." };
    case "eval": return await runEval(String(body.model ?? ""), body.fast_path !== false);
    case "models": return await listModels();
    case "test_discord":
      await postToWaitlistChannel("✅ SlotSaver test message: the waitlist channel is connected.");
      return { message: "Posted a test message to Discord." };
    default: throw new Error(`Unknown action: ${body.action}`);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json();
    const out = await handle(body);
    return new Response(JSON.stringify(out), { headers: { ...CORS, "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: String((e as Error)?.message ?? e) }),
      { status: 400, headers: { ...CORS, "Content-Type": "application/json" } });
  }
});
