// ═══════════════════════════════════════════════════════════════════════════
//  whatsapp — order and status messages for Krystal Beaded Bliss
//
//  Fired by triggers on orders and custom_orders (see supabase/schema.sql,
//  "WHATSAPP NOTIFICATIONS"). Sends through the WhatsApp Cloud API.
//
//  WHY TEMPLATES AND NOT SENTENCES
//  ───────────────────────────────
//  Meta does not let a business open a conversation with free-form text. Until
//  the customer replies, only a pre-approved TEMPLATE may be sent; their reply
//  opens a 24-hour window in which free text is allowed. Every message here is
//  business-initiated — we are telling someone about their order, not answering
//  them — so every one goes out as a template.
//
//  That makes the template names below, and the ORDER of their {{n}}
//  placeholders, a contract with what is approved in the Meta console. Change
//  one there and you must change it here. The setup block at the bottom of
//  schema.sql lists them.
//
//  AUTH
//  ────
//  verify_jwt is OFF: the caller is Postgres, not a signed-in user, and the
//  only JWT the database could offer is the anon key, which ships in the
//  browser bundle and so proves nothing. A shared secret in x-hook-secret is
//  compared in constant time instead — the same arrangement as `notify`.
//
//  FAILURE
//  ───────
//  A failed message must never fail the order. pg_net is fire-and-forget, so
//  the row has already committed by the time we run. Every attempt is written
//  to whatsapp_events, success or not, so "did they get the message?" has an
//  answer in SQL rather than only in a dashboard.
// ═══════════════════════════════════════════════════════════════════════════

import 'jsr:@supabase/functions-js/edge-runtime.d.ts'

const TOKEN = Deno.env.get('WHATSAPP_TOKEN') ?? ''
const PHONE_ID = Deno.env.get('WHATSAPP_PHONE_ID') ?? ''
const HOOK_SECRET = Deno.env.get('WHATSAPP_HOOK_SECRET') ?? ''

// Nigeria. Only applied to numbers written the local way (0801…), never to
// one that already carries a country code.
const DEFAULT_CC = (Deno.env.get('WHATSAPP_DEFAULT_CC') ?? '234').replace(/\D/g, '')
const LANG = Deno.env.get('WHATSAPP_LANG') ?? 'en'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

const GRAPH = 'https://graph.facebook.com/v21.0'

/** Length-independent comparison: a plain === leaks the secret byte by byte. */
const safeEqual = (a: string, b: string) => {
  const enc = new TextEncoder()
  const x = enc.encode(a)
  const y = enc.encode(b)
  if (x.length !== y.length) return false
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}

const naira = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? '₦' + n.toLocaleString('en-NG', { maximumFractionDigits: 0 }) : '₦—'
}

const firstName = (full: unknown) => String(full ?? '').trim().split(/\s+/)[0] || 'there'

/**
 * Nigerian numbers, as customers actually type them, to E.164 without a plus
 * — which is the format the Cloud API wants.
 *
 *   0801 234 5678   -> 2348012345678   (national form: drop the trunk 0)
 *   +234 801 ...    -> 2348012345678   (already international)
 *   234801...       -> 2348012345678   (unchanged)
 *   801 234 5678    -> 2348012345678   (10 digits, no trunk 0)
 *
 * Returns null when nothing sensible can be made of it, and the caller logs
 * that rather than sending to a guess. Sending an order update to a wrong
 * number is worse than sending none: it tells a stranger someone's business.
 */
export function toE164(raw: unknown): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '')
  if (!digits) return null

  // Already international.
  if (digits.startsWith(DEFAULT_CC) && digits.length >= DEFAULT_CC.length + 10) return digits

  // National form, with the trunk prefix.
  if (digits.startsWith('0') && digits.length === 11) return DEFAULT_CC + digits.slice(1)

  // Bare subscriber number.
  if (digits.length === 10) return DEFAULT_CC + digits

  // A full international number for somewhere else. Trust it only if it is a
  // plausible length; anything shorter is a typo, not a foreign number.
  if (digits.length >= 11 && digits.length <= 15) return digits

  return null
}

// ── What to say ────────────────────────────────────────────────────────────

type Message = { kind: string; template: string; params: string[] }

/**
 * Every message is (template name, ordered parameters). Nothing here builds a
 * sentence, because a sentence is exactly what Meta will not deliver.
 *
 * `status` is the only thing that varies, so the mapping is a lookup rather
 * than a chain of ifs — adding a status later means adding one line and one
 * approved template, and forgetting the template shows up immediately in
 * whatsapp_events rather than silently sending nothing.
 */
const STATUS_TEMPLATES: Record<string, { kind: string; template: string }> = {
  confirmed:  { kind: 'status_confirmed',  template: 'kbb_order_confirmed' },
  processing: { kind: 'status_processing', template: 'kbb_order_processing' },
  shipped:    { kind: 'status_shipped',    template: 'kbb_order_shipped' },
  delivered:  { kind: 'status_delivered',  template: 'kbb_order_delivered' },
  cancelled:  { kind: 'status_cancelled',  template: 'kbb_order_cancelled' },
}

function buildMessage(
  record: Record<string, any>,
  type: string,
  custom: boolean,
): Message | null {
  const name = firstName(record.customer_name)
  const num = String(record.order_number ?? '')

  if (type !== 'UPDATE') {
    // Order made. The estimate is what a custom request has instead of a
    // total, and it is labelled as an estimate in the template copy.
    const value = naira(custom ? record.estimated_price : record.total)
    return { kind: 'order_placed', template: 'kbb_order_placed', params: [name, num, value] }
  }

  const status = String(record.status ?? '')
  const mapped = STATUS_TEMPLATES[status]
  if (!mapped) return null

  if (status === 'cancelled') {
    // A template parameter may not be empty, and may not contain a newline or
    // a run of spaces — Meta rejects the whole send with a 132000 if it does.
    const reason =
      String(record.cancellation_reason ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 300) || 'Please reply here and we will explain'
    return { kind: mapped.kind, template: mapped.template, params: [name, num, reason] }
  }

  return { kind: mapped.kind, template: mapped.template, params: [name, num] }
}

// ── Send ───────────────────────────────────────────────────────────────────

async function send(to: string, msg: Message) {
  const res = await fetch(`${GRAPH}/${PHONE_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'template',
      template: {
        name: msg.template,
        language: { code: LANG },
        components: [
          {
            type: 'body',
            parameters: msg.params.map((text) => ({ type: 'text', text })),
          },
        ],
      },
    }),
  })

  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const detail = body?.error?.message ?? `HTTP ${res.status}`
    const code = body?.error?.code ? ` (${body.error.code})` : ''
    throw new Error(`${detail}${code}`)
  }
  return { id: body?.messages?.[0]?.id as string | undefined, body }
}

/**
 * Write the attempt down, whatever happened.
 *
 * Deliberately best-effort: if the log write fails we still report on the
 * message itself. A logging problem must not be reported as a send problem,
 * or someone will spend an afternoon debugging WhatsApp when the real fault
 * is a missing service-role key.
 */
async function logEvent(row: Record<string, unknown>) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    console.warn('whatsapp_events not written: service role key is not set')
    return
  }
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/whatsapp_events`, {
      method: 'POST',
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(row),
    })
    if (!res.ok) console.error('whatsapp_events insert failed:', res.status, await res.text())
  } catch (err) {
    console.error('whatsapp_events insert threw:', err)
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })

  if (!HOOK_SECRET || !safeEqual(req.headers.get('x-hook-secret') ?? '', HOOK_SECRET)) {
    return new Response('Unauthorized', { status: 401 })
  }
  if (!TOKEN || !PHONE_ID) {
    console.error('WHATSAPP_TOKEN / WHATSAPP_PHONE_ID are not set')
    return new Response('Not configured', { status: 500 })
  }

  let payload: {
    table?: string
    type?: string
    record?: Record<string, any>
    old_record?: Record<string, any> | null
  }
  try {
    payload = await req.json()
  } catch {
    return new Response('Bad JSON', { status: 400 })
  }

  const { table: tbl, type = 'INSERT', record } = payload
  if (!record) return new Response('No record', { status: 400 })
  if (tbl !== 'orders' && tbl !== 'custom_orders') {
    return new Response(`Unhandled table: ${tbl}`, { status: 400 })
  }

  const custom = tbl === 'custom_orders'
  const num = String(record.order_number ?? '')
  const msg = buildMessage(record, type, custom)

  // A status with no message of its own. Not an error — there was simply
  // nothing worth saying.
  if (!msg) {
    return new Response(JSON.stringify({ table: tbl, sent: 0, skipped: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const to = toE164(record.phone)
  if (!to) {
    await logEvent({
      order_number: num,
      recipient: String(record.phone ?? ''),
      kind: msg.kind,
      ok: false,
      error: 'Phone number could not be read as an international number',
    })
    // 200, not 500: nothing is broken on our side and a retry would fail the
    // same way. The row in whatsapp_events is the actionable record.
    return new Response(JSON.stringify({ table: tbl, sent: 0, bad_number: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  try {
    const { id, body } = await send(to, msg)
    await logEvent({
      wa_message_id: id ?? null,
      order_number: num,
      recipient: to,
      kind: msg.kind,
      ok: true,
      payload: body,
    })
    return new Response(JSON.stringify({ table: tbl, sent: 1, kind: msg.kind }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    console.error(`[${tbl}] whatsapp ${msg.kind} -> ${to} failed:`, error)
    await logEvent({
      order_number: num,
      recipient: to,
      kind: msg.kind,
      ok: false,
      error,
    })
    // Non-2xx so the failure is visible in the Edge Function logs too.
    return new Response(JSON.stringify({ table: tbl, sent: 0, error }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    })
  }
})
