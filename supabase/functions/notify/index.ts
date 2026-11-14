// ═══════════════════════════════════════════════════════════════════════════
//  notify — transactional email for Krystal Beaded Bliss
//
//  Fired by triggers on orders, custom_orders and complaints (see
//  supabase/schema.sql, "EMAIL NOTIFICATIONS"). Sends through Resend.
//
//  AUTH
//  ────
//  verify_jwt is OFF, because the caller is Postgres, not a signed-in user,
//  and the only JWT the database could offer is the anon key — which ships
//  in the browser bundle and therefore proves nothing. Instead the trigger
//  sends a shared secret in x-hook-secret, compared here in constant time.
//
//  FAILURE
//  ───────
//  A failed send must never fail the order. pg_net is fire-and-forget, so the
//  insert has already committed by the time we run; we log loudly and return
//  a non-2xx so the failure shows up in the Edge Function logs.
// ═══════════════════════════════════════════════════════════════════════════

import 'jsr:@supabase/functions-js/edge-runtime.d.ts'

const RESEND_KEY = Deno.env.get('RESEND_API_KEY') ?? ''
const HOOK_SECRET = Deno.env.get('NOTIFY_HOOK_SECRET') ?? ''

// Overridable without a redeploy, but sensible out of the box.
const FROM = Deno.env.get('RESEND_FROM') ?? 'Krystal Beaded Bliss <support@kbbjewelries.com>'
const ADMIN_EMAIL = Deno.env.get('ADMIN_EMAIL') ?? 'kbbjewelries@gmail.com'
// Until a real mailbox exists on the domain, replies need somewhere to land.
const REPLY_TO = Deno.env.get('REPLY_TO') ?? ADMIN_EMAIL
const SITE = Deno.env.get('SITE_URL') ?? 'https://kbbjewelries.com'

/** ₦8,500 — matches formatNaira() in src/lib/utils.js. */
const naira = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? '₦' + n.toLocaleString('en-NG', { maximumFractionDigits: 0 }) : '₦—'
}

/** Bodies interpolate customer-supplied text, so every value is escaped. */
const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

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

// ── Shared chrome ──────────────────────────────────────────────────────────

const BRAND = '#8c6239'

const shell = (title: string, body: string) => `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 16px;background:#faf7f4;font-family:ui-sans-serif,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#2b2320;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #ece4dc;border-radius:14px;">
    <tr><td style="padding:28px 28px 0;text-align:center;">
      <div style="font-size:19px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${BRAND};">Krystal Beaded Bliss</div>
      <div style="height:1px;background:#ece4dc;margin:20px 0 0;"></div>
    </td></tr>
    <tr><td style="padding:26px 28px 30px;font-size:15px;line-height:1.65;">
      <h1 style="margin:0 0 16px;font-size:20px;font-weight:600;">${title}</h1>
      ${body}
    </td></tr>
    <tr><td style="padding:0 28px 26px;">
      <div style="height:1px;background:#ece4dc;margin-bottom:16px;"></div>
      <p style="margin:0;font-size:12px;line-height:1.6;color:#8b7d72;">
        <a href="${SITE}" style="color:${BRAND};text-decoration:none;">kbbjewelries.com</a>
        &nbsp;·&nbsp; Handmade beaded jewellery, made to order.
      </p>
    </td></tr>
  </table>
</body></html>`

const row = (label: string, value: string) =>
  `<tr>
     <td style="padding:7px 0;color:#8b7d72;font-size:13px;white-space:nowrap;vertical-align:top;">${esc(label)}</td>
     <td style="padding:7px 0 7px 18px;font-size:14px;vertical-align:top;">${value}</td>
   </tr>`

const table = (rows: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:4px 0 18px;">${rows}</table>`

const callout = (text: string) =>
  `<div style="margin:18px 0;padding:14px 16px;background:#faf7f4;border-left:3px solid ${BRAND};border-radius:0 8px 8px 0;font-size:14px;line-height:1.6;">${text}</div>`

/**
 * A real button, built as a table so Outlook renders it.
 *
 * Mail clients that strip background colours still leave readable link text,
 * which is why the label is inside the <a> rather than painted on with CSS.
 */
const button = (href: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0;">
     <tr><td style="background:${BRAND};border-radius:10px;">
       <a href="${href}" style="display:inline-block;padding:13px 24px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;">${label}</a>
     </td></tr>
   </table>`

// ── Line items ─────────────────────────────────────────────────────────────

type Line = { name?: string; price?: number; full_price?: number | null; quantity?: number }

const itemsTable = (
  items: Line[],
  subtotal: unknown,
  delivery: unknown,
  total: unknown,
  freeDelivery = false,
) => {
  const lines = items
    .map((i) => {
      // place_order() sets full_price only on lines that were actually
      // discounted, so a full-price order carries no misleading "was".
      const wasPer = Number(i.full_price)
      const discounted = Number.isFinite(wasPer) && wasPer > Number(i.price)
      const was = discounted
        ? `<span style="color:#8b7d72;text-decoration:line-through;font-size:13px;">${naira(wasPer * Number(i.quantity))}</span><br>`
        : ''

      return `<tr>
        <td style="padding:10px 0;border-bottom:1px solid #f2ebe4;font-size:14px;">
          ${esc(i.name)}<span style="color:#8b7d72;"> × ${esc(i.quantity)}</span>
          ${discounted ? `<br><span style="font-size:12px;color:${BRAND};font-weight:600;">Sale price</span>` : ''}
        </td>
        <td style="padding:10px 0;border-bottom:1px solid #f2ebe4;font-size:14px;text-align:right;white-space:nowrap;">
          ${was}${naira(Number(i.price) * Number(i.quantity))}
        </td>
      </tr>`
    })
    .join('')

  // What the customer saved, stated once at the bottom rather than per line.
  const saved = items.reduce((sum, i) => {
    const wasPer = Number(i.full_price)
    if (!Number.isFinite(wasPer) || wasPer <= Number(i.price)) return sum
    return sum + (wasPer - Number(i.price)) * Number(i.quantity)
  }, 0)

  const totalRow = (label: string, value: string, bold = false) =>
    `<tr>
       <td style="padding:${bold ? '12' : '6'}px 0 0;font-size:14px;${bold ? 'font-weight:700;' : 'color:#8b7d72;'}">${label}</td>
       <td style="padding:${bold ? '12' : '6'}px 0 0;font-size:${bold ? '16' : '14'}px;text-align:right;white-space:nowrap;${bold ? `font-weight:700;color:${BRAND};` : 'color:#8b7d72;'}">${value}</td>
     </tr>`

  // "Free" and "not priced yet" are both ₦0 on the row, and telling a
  // customer outside Lagos that delivery is free would be a promise we have
  // not made. delivery_free is what distinguishes them.
  const deliveryLabel =
    Number(delivery) > 0
      ? naira(delivery)
      : freeDelivery
        ? 'Free — Lagos'
        : 'We’ll confirm this with you'

  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:6px 0 18px;">
    ${lines}
    ${totalRow('Subtotal', naira(subtotal))}
    ${saved > 0 ? totalRow('You saved', `&minus;${naira(saved)}`) : ''}
    ${totalRow('Delivery', deliveryLabel)}
    ${totalRow('Total', naira(total), true)}
  </table>`
}

/** custom_orders.configuration — built by place_custom_order(). */
const configRows = (cfg: Record<string, unknown>) => {
  const list = (v: unknown) => (Array.isArray(v) && v.length ? v.map(esc).join(', ') : null)
  return [
    cfg.style ? row('Style', esc(cfg.style)) : '',
    list(cfg.bead_types) ? row('Beads', list(cfg.bead_types)!) : '',
    cfg.color ? row('Colour', esc(cfg.color)) : '',
    list(cfg.charms) ? row('Charms', list(cfg.charms)!) : '',
    cfg.quantity ? row('Quantity', esc(cfg.quantity)) : '',
    cfg.notes ? row('Notes', esc(cfg.notes)) : '',
  ].join('')
}

// ── The emails ─────────────────────────────────────────────────────────────

type Mail = { to: string; subject: string; html: string; replyTo?: string }

function buildOrderMails(r: Record<string, any>, custom: boolean): Mail[] {
  const num = esc(r.order_number)
  const isGift = r.is_gift === true

  const detail = custom
    ? table(
        row('Order number', `<strong>${num}</strong>`) +
          row('Piece', esc(r.piece_type)) +
          configRows(r.configuration ?? {}) +
          // estimated_price is the all-in figure, delivery included, so the
          // delivery line is shown beside it rather than left implied. A
          // total that silently grew by 2,000 reads as the piece costing
          // more than the builder quoted.
          (Number(r.delivery_fee) > 0
            ? row('Delivery', naira(r.delivery_fee))
            : r.delivery_free === true
              ? row('Delivery', 'Free — Lagos')
              : '') +
          row('Estimate', `<strong style="color:${BRAND};">${naira(r.estimated_price)}</strong>`),
      )
    : itemsTable(
        Array.isArray(r.items) ? r.items : [],
        r.subtotal,
        r.delivery_fee,
        r.total,
        r.delivery_free === true,
      )

  const giftBlock = isGift
    ? callout(
        `This one ships as a gift to <strong>${esc(r.recipient_name)}</strong>` +
          (r.gift_note
            ? `, with your note tucked inside:<br><em style="color:#5c514a;">&ldquo;${esc(r.gift_note)}&rdquo;</em>`
            : '.'),
      )
    : ''

  const orderNumberBlock = custom
    ? ''
    : `<p style="margin:0 0 4px;color:#8b7d72;font-size:13px;">Order number</p>
       <p style="margin:0 0 14px;font-size:18px;font-weight:700;letter-spacing:.04em;">${num}</p>`

  const intro = custom
    ? `We have your custom ${esc(r.piece_type)} order${r.payment_receipt_path ? ' and your payment receipt' : ''}. We&rsquo;ll confirm the design with you on WhatsApp before we begin.`
    : 'We have your order and your payment receipt. Here is what you bought.'

  // 1 ─ Customer receipt
  const customerHtml = shell(
    custom ? 'Your custom request is in' : 'Thank you for your order',
    `<p style="margin:0 0 6px;">Hi ${esc(r.customer_name)},</p>
     <p style="margin:0 0 18px;color:#5c514a;">${intro}</p>
     ${orderNumberBlock}
     ${detail}
     ${giftBlock}
     ${callout(
       `<strong>What happens next.</strong><br>We confirm your payment, then your piece is made and dispatched. Keep order number <strong>${num}</strong> &mdash; you can track it any time at <a href="${SITE}/track" style="color:${BRAND};">kbbjewelries.com/track</a>.`,
     )}
     <p style="margin:18px 0 0;color:#5c514a;">Thank you for supporting handmade. &#10024;</p>`,
  )

  // 2 ─ Admin alert
  // Custom requests placed before delivery details existed have no address;
  // the row is simply left out rather than printing "null".
  const shipping =
    (r.address ? row('Deliver to', `${esc(r.address)}<br>${esc(r.state)}`) : '') +
    (isGift ? row('Gift for', esc(r.recipient_name)) : '') +
    (r.gift_note ? row('Gift note', `<em>&ldquo;${esc(r.gift_note)}&rdquo;</em>`) : '') +
    (r.notes ? row('Notes', esc(r.notes)) : '')

  const contact = table(
    row('Order number', `<strong>${num}</strong>`) +
      row('Customer', esc(r.customer_name)) +
      row('Email', `<a href="mailto:${esc(r.email)}" style="color:${BRAND};">${esc(r.email)}</a>`) +
      row('Phone', `<a href="tel:${esc(r.phone)}" style="color:${BRAND};">${esc(r.phone)}</a>`) +
      shipping,
  )

  const value = custom ? r.estimated_price : r.total

  const adminHtml = shell(
    custom ? `New custom request &mdash; ${naira(value)}` : `New order &mdash; ${naira(value)}`,
    `${contact}
     ${detail}
     ${callout(
       `Check the payment receipt and confirm it in <a href="${SITE}/admin/orders" style="color:${BRAND};">the admin panel</a>.`,
     )}`,
  )

  return [
    {
      to: r.email,
      replyTo: REPLY_TO,
      subject: custom
        ? `Your custom request ${num} — Krystal Beaded Bliss`
        : `Order ${num} confirmed — Krystal Beaded Bliss`,
      html: customerHtml,
    },
    {
      to: ADMIN_EMAIL,
      replyTo: r.email,
      // The [KBB] tag gives a mail filter (and the search box) something
      // stable to hold on to; the order number alone changes every time.
      subject: custom ? `[KBB] Custom request ${num} · ${naira(value)}` : `[KBB] New order ${num} · ${naira(value)}`,
      html: adminHtml,
    },
  ]
}

// 5 ─ Status changes. A customer who pays and then hears nothing until the
//     parcel lands writes to the complaint form instead; these mails are
//     cheaper than the complaint they prevent.
//
//     'confirmed', 'shipped', 'delivered' and 'cancelled' are worth an email.
//     'processing' says nothing the customer can act on. 'delivered' earns one
//     because it is the only mail that asks for something back — a photo of
//     the piece as it arrived — and that ask only works in the moment the
//     parcel lands.
//
//     The trigger filters too, but this returns [] for anything else so
//     neither side has to be trusted alone.
function buildStatusMails(r: Record<string, any>, custom: boolean): Mail[] {
  const num = esc(r.order_number)
  const status = String(r.status ?? '')

  const what = custom
    ? `your custom ${esc(r.piece_type)}`
    : 'your order'

  let title: string
  let subject: string
  let body: string

  if (status === 'confirmed') {
    title = 'Payment confirmed'
    subject = `Order ${num} confirmed — we're making it`
    body = `<p style="margin:0 0 16px;color:#5c514a;">
        Your payment for <strong>${num}</strong> has been checked and confirmed, and ${what}
        is now being made by hand. We&rsquo;ll email you again the moment it&rsquo;s on its way.
      </p>`
  } else if (status === 'shipped') {
    title = 'On its way'
    subject = `Order ${num} is on its way`
    body = `<p style="margin:0 0 16px;color:#5c514a;">
        Good news &mdash; ${what} has left us and is on its way to you.
      </p>
      ${
        r.is_gift === true && r.recipient_name
          ? `<p style="margin:0 0 16px;color:#5c514a;">It&rsquo;s heading to <strong>${esc(r.recipient_name)}</strong>, with your note inside.</p>`
          : ''
      }`
  } else if (status === 'delivered') {
    // The one mail that asks for something back.
    //
    // It is sent the moment the order is marked delivered because that is the
    // only moment someone is holding the piece, pleased with it, and willing
    // to photograph it. A week later nobody replies. The ask is deliberately
    // soft — "if you can" — and the page accepts a one-line note instead of a
    // photo, because a customer who cannot work a camera upload should still
    // be able to say it arrived safely.
    title = 'Delivered — how does it look?'
    subject = `Order ${num} delivered — send us a photo?`
    body = `<p style="margin:0 0 16px;color:#5c514a;">
        ${what.charAt(0).toUpperCase() + what.slice(1)} has been delivered. We hope it is
        everything you wanted.
      </p>
      <p style="margin:0 0 4px;color:#5c514a;">
        If you can spare a moment, would you send us a photo of it as it arrived? It
        confirms the parcel reached you safely, and it is how we spot a problem with a
        courier before it happens to somebody else.
      </p>`
  } else if (status === 'cancelled') {
    title = 'Your order has been cancelled'
    subject = `Order ${num} has been cancelled`
    body = `<p style="margin:0 0 16px;color:#5c514a;">
        We&rsquo;re sorry &mdash; ${what} (<strong>${num}</strong>) has been cancelled.
      </p>
      ${
        r.cancellation_reason
          ? callout(`<strong>Reason</strong><br>${esc(r.cancellation_reason).replace(/\n/g, '<br>')}`)
          : ''
      }
      <p style="margin:16px 0 0;color:#5c514a;">
        If you have already paid, reply to this email and we&rsquo;ll arrange your refund
        straight away. We&rsquo;re sorry for the disappointment.
      </p>`
  } else {
    return []
  }

  // Three different endings, because three different things are wanted next.
  //
  //  cancelled — nothing. The apology above closes the mail; pointing someone
  //              at a tracking page for an order that no longer exists would
  //              be useless and a little cold.
  //  delivered — the photo ask, as a button rather than a buried link. The
  //              order number is carried in the URL so nobody has to type it.
  //  otherwise — where to watch it.
  let tail: string
  if (status === 'cancelled') {
    tail = ''
  } else if (status === 'delivered') {
    tail = `${button(`${SITE}/delivered?order=${encodeURIComponent(String(r.order_number ?? ''))}`, 'Send a photo')}
      <p style="margin:0 0 0;font-size:13px;color:#8b7d72;">
        No camera to hand? The same page takes a one-line note instead, and either is
        a perfectly good confirmation.
      </p>
      <p style="margin:18px 0 0;color:#5c514a;">
        If anything is wrong with it, reply to this email and we will put it right.
      </p>`
  } else {
    tail = `${callout(
      `Track it any time at <a href="${SITE}/track" style="color:${BRAND};">kbbjewelries.com/track</a> with order number <strong>${num}</strong>.`,
    )}
      <p style="margin:18px 0 0;color:#5c514a;">
        Anything not right? Just reply to this email.
      </p>`
  }

  const html = shell(
    title,
    `<p style="margin:0 0 6px;">Hi ${esc(r.customer_name)},</p>
     ${body}
     ${table(
       row('Order number', `<strong>${num}</strong>`) +
         row('Status', esc(status)) +
         (custom ? row('Piece', esc(r.piece_type)) : row('Total', naira(r.total))),
     )}
     ${tail}`,
  )

  // Customer only: the admin changed the status, so they already know.
  return [{ to: r.email, replyTo: REPLY_TO, subject, html }]
}

// 6 ─ A customer finished a custom order from the track page: delivery
//     details, a payment receipt, or both. `old` is the row before the update,
//     which is how we know what was actually added.
function buildCompletionMails(r: Record<string, any>, old: Record<string, any>): Mail[] {
  const num = esc(r.order_number)
  const addedDetails = old.address == null && r.address != null
  const addedPayment = old.payment_receipt_path == null && r.payment_receipt_path != null
  if (!addedDetails && !addedPayment) return []

  const added = [addedDetails ? 'delivery details' : '', addedPayment ? 'payment receipt' : '']
    .filter(Boolean)
    .join(' and ')

  const detailRows =
    (addedDetails
      ? row('Deliver to', `${esc(r.address)}<br>${esc(r.state)}`) +
        (r.is_gift === true ? row('Gift for', esc(r.recipient_name)) : '') +
        (r.gift_note ? row('Gift note', `<em>&ldquo;${esc(r.gift_note)}&rdquo;</em>`) : '')
      : '') + (addedPayment ? row('Payment', 'Receipt uploaded &mdash; please check it') : '')

  const customerHtml = shell(
    'Thank you, we have it',
    `<p style="margin:0 0 6px;">Hi ${esc(r.customer_name)},</p>
     <p style="margin:0 0 18px;color:#5c514a;">
       We&rsquo;ve added your ${added} to custom order <strong>${num}</strong>.
       ${addedPayment ? 'We&rsquo;ll message you on WhatsApp once the payment is confirmed.' : ''}
     </p>
     ${table(row('Order number', `<strong>${num}</strong>`) + detailRows)}
     ${callout(
       `Track it any time at <a href="${SITE}/track" style="color:${BRAND};">kbbjewelries.com/track</a> with order number <strong>${num}</strong>.`,
     )}`,
  )

  const adminHtml = shell(
    `Order ${num} updated`,
    `<p style="margin:0 0 14px;color:#5c514a;">${esc(r.customer_name)} added their ${added}.</p>
     ${table(
       row('Order number', `<strong>${num}</strong>`) +
         row('Customer', esc(r.customer_name)) +
         row('Phone', `<a href="tel:${esc(r.phone)}" style="color:${BRAND};">${esc(r.phone)}</a>`) +
         detailRows,
     )}
     ${callout(
       `Open it in <a href="${SITE}/admin/orders" style="color:${BRAND};">the admin panel</a>${addedPayment ? ' to check the receipt' : ''}.`,
     )}`,
  )

  return [
    { to: r.email, replyTo: REPLY_TO, subject: `We have your ${added} — order ${num}`, html: customerHtml },
    { to: ADMIN_EMAIL, replyTo: r.email, subject: `[KBB] Order ${num} updated — ${added}`, html: adminHtml },
  ]
}

// 7 ─ Proof of delivery came back. Mostly an alert: the photo lands in a
//     private bucket that nobody has any reason to go and look in, so without
//     this the one piece of evidence that a parcel arrived would sit unseen.
//     The customer gets a short thank-you, because a form that swallows your
//     photo in silence feels broken.
function buildDeliveryConfirmMails(r: Record<string, any>, custom: boolean): Mail[] {
  const num = esc(r.order_number)
  const hasPhoto = Boolean(r.delivery_photo_path)

  const customerHtml = shell(
    'Thank you',
    `<p style="margin:0 0 6px;">Hi ${esc(r.customer_name)},</p>
     <p style="margin:0 0 16px;color:#5c514a;">
       Got it — thank you for confirming that order <strong>${num}</strong> reached you${
         hasPhoto ? ', and for the photo' : ''
       }. It genuinely helps.
     </p>
     ${
       r.delivery_note
         ? callout(`<strong>What you told us</strong><br><em style="color:#5c514a;">&ldquo;${esc(r.delivery_note)}&rdquo;</em>`)
         : ''
     }
     <p style="margin:16px 0 0;color:#5c514a;">
       If anything about the piece is not right, reply to this email and we will sort it out.
     </p>`,
  )

  const adminHtml = shell(
    `Delivery confirmed &mdash; ${num}`,
    `${table(
      row('Order number', `<strong>${num}</strong>`) +
        row('Type', custom ? 'Custom request' : 'Shop order') +
        row('Customer', esc(r.customer_name)) +
        row('Phone', `<a href="tel:${esc(r.phone)}" style="color:${BRAND};">${esc(r.phone)}</a>`) +
        row('Photo', hasPhoto ? 'Attached &mdash; open it in the panel' : 'None sent') +
        (r.delivery_note ? row('Note', `<em>&ldquo;${esc(r.delivery_note)}&rdquo;</em>`) : ''),
    )}
     ${callout(
       `See it in <a href="${SITE}/admin/deliveries" style="color:${BRAND};">Deliveries</a>.` +
         (hasPhoto
           ? ' The photo is in a private bucket, so the panel is the only way to view it.'
           : ''),
     )}`,
  )

  return [
    { to: r.email, replyTo: REPLY_TO, subject: `Thank you — order ${num}`, html: customerHtml },
    { to: ADMIN_EMAIL, replyTo: r.email, subject: `[KBB] Delivery confirmed · ${num}`, html: adminHtml },
  ]
}

// 3 ─ Complaint acknowledgement, plus an alert — a complaint nobody is told
//     about is worse than having no complaint form at all.
function buildComplaintMails(r: Record<string, any>): Mail[] {
  const num = esc(r.order_number)

  const customerHtml = shell(
    'We&rsquo;ve got your message',
    `<p style="margin:0 0 6px;">Hi ${esc(r.customer_name)},</p>
     <p style="margin:0 0 16px;color:#5c514a;">
       Thank you for telling us &mdash; we&rsquo;d rather hear it than not. Your message about order
       <strong>${num}</strong> is with us now, and you&rsquo;ll get a reply on this address within 24&ndash;48 hours.
     </p>
     ${callout(`<strong>What you told us</strong><br><em style="color:#5c514a;">&ldquo;${esc(r.message)}&rdquo;</em>`)}
     <p style="margin:16px 0 0;color:#5c514a;">We&rsquo;ll make it right.</p>`,
  )

  const adminHtml = shell(
    `Complaint &mdash; order ${num}`,
    `${table(
      row('Order number', `<strong>${num}</strong>`) +
        row('Customer', esc(r.customer_name)) +
        row('Email', `<a href="mailto:${esc(r.email)}" style="color:${BRAND};">${esc(r.email)}</a>`),
    )}
     ${callout(`<em style="color:#5c514a;">&ldquo;${esc(r.message)}&rdquo;</em>`)}
     <p style="margin:16px 0 0;font-size:14px;">
       Respond in <a href="${SITE}/admin/complaints" style="color:${BRAND};">the admin panel</a> &mdash; the customer was promised 24&ndash;48 hours.
     </p>`,
  )

  return [
    {
      to: r.email,
      replyTo: REPLY_TO,
      subject: `We received your message about order ${num}`,
      html: customerHtml,
    },
    { to: ADMIN_EMAIL, replyTo: r.email, subject: `[KBB] Complaint · order ${num}`, html: adminHtml },
  ]
}

// 4 ─ The reply itself. ComplaintPage promises an answer "on the email you
//     gave us" within 24–48 hours; until this existed, the admin's response
//     was written to the database and the customer was never told.
//     Fired by UPDATE, only when admin_response first becomes non-empty.
function buildComplaintReplyMails(r: Record<string, any>): Mail[] {
  const num = esc(r.order_number)

  const html = shell(
    'About your order',
    `<p style="margin:0 0 6px;">Hi ${esc(r.customer_name)},</p>
     <p style="margin:0 0 16px;color:#5c514a;">
       Thank you for your patience. Here is our reply about order <strong>${num}</strong>.
     </p>
     ${callout(esc(r.admin_response).replace(/\n/g, '<br>'))}
     <p style="margin:18px 0 8px;font-size:13px;color:#8b7d72;">What you told us</p>
     <p style="margin:0 0 16px;font-size:14px;color:#8b7d72;">
       <em>&ldquo;${esc(r.message)}&rdquo;</em>
     </p>
     <p style="margin:16px 0 0;color:#5c514a;">
       If this hasn&rsquo;t settled it, just reply to this email and we&rsquo;ll keep going until it&rsquo;s right.
     </p>`,
  )

  return [
    {
      to: r.email,
      replyTo: REPLY_TO,
      subject: `Re: your message about order ${num}`,
      html,
    },
  ]
}

// ── Send ───────────────────────────────────────────────────────────────────

async function send(mail: Mail) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${RESEND_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: FROM,
      to: [mail.to],
      subject: mail.subject,
      html: mail.html,
      ...(mail.replyTo ? { reply_to: [mail.replyTo] } : {}),
      // Every message here is one somebody is waiting on: an order to action,
      // or a receipt a customer is anxious about. These are the headers mail
      // clients read for "high importance" (Outlook, Apple Mail, Thunderbird
      // and most others). Gmail ignores them for its own "Important" marker,
      // which is decided on the receiving side, so the shop inbox also wants a
      // Gmail filter on the [KBB] subject tag.
      headers: {
        'X-Priority': '1',
        'X-MSMail-Priority': 'High',
        Importance: 'high',
        Priority: 'urgent',
      },
    }),
  })

  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`Resend ${res.status}: ${JSON.stringify(body)}`)
  return body?.id as string | undefined
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })

  if (!HOOK_SECRET || !safeEqual(req.headers.get('x-hook-secret') ?? '', HOOK_SECRET)) {
    return new Response('Unauthorized', { status: 401 })
  }
  if (!RESEND_KEY) {
    console.error('RESEND_API_KEY is not set')
    return new Response('Not configured', { status: 500 })
  }

  let payload: {
    table?: string
    type?: string
    record?: Record<string, any>
    old_record?: Record<string, any> | null
    action?: string
  }
  try {
    payload = await req.json()
  } catch {
    return new Response('Bad JSON', { status: 400 })
  }

  // Diagnostic: "did that email actually arrive?" Resend holds the answer,
  // but the API key deliberately lives only here — it is never handed to a
  // client or an agent. So the lookup happens inside the function and only
  // the delivery status comes back out. Gated by the same shared secret.
  if (payload.action === 'logs') {
    const res = await fetch('https://api.resend.com/emails?limit=20', {
      headers: { Authorization: `Bearer ${RESEND_KEY}` },
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      return new Response(JSON.stringify({ error: `Resend ${res.status}`, body }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    // Trimmed to what diagnosing a missing email actually needs.
    const rows = (body?.data ?? []).map((e: Record<string, any>) => ({
      to: Array.isArray(e.to) ? e.to.join(',') : e.to,
      subject: e.subject,
      status: e.last_event,
      at: e.created_at,
    }))
    return new Response(JSON.stringify({ count: rows.length, rows }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const { table: tbl, type, record, old_record: oldRecord } = payload
  if (!record) return new Response('No record', { status: 400 })

  /**
   * Did this UPDATE bring proof of delivery back from the customer?
   *
   * Both triggers on these tables are AFTER UPDATE, so the only way to tell
   * "the admin moved the status" from "the customer sent a photo" is to
   * compare against the old row. Checking the null -> value transition rather
   * than just `is not null` is what stops a later edit to the same row
   * re-sending the same alert.
   */
  const confirmedDelivery = Boolean(
    type === 'UPDATE' &&
      oldRecord &&
      oldRecord.delivery_confirmed_at == null &&
      record.delivery_confirmed_at != null,
  )

  let mails: Mail[]
  switch (tbl) {
    // INSERT is the receipt; UPDATE is a status change or a delivery photo.
    case 'orders':
      mails =
        type !== 'UPDATE'
          ? buildOrderMails(record, false)
          : confirmedDelivery
            ? buildDeliveryConfirmMails(record, false)
            : buildStatusMails(record, false)
      break
    case 'custom_orders':
      // An UPDATE is the admin moving the status, the customer filling in
      // their details, or the customer confirming delivery. Checked in that
      // order of specificity, so an ambiguous update cannot send two mails.
      mails =
        type !== 'UPDATE'
          ? buildOrderMails(record, true)
          : confirmedDelivery
            ? buildDeliveryConfirmMails(record, true)
            : oldRecord && oldRecord.status === record.status
              ? buildCompletionMails(record, oldRecord)
              : buildStatusMails(record, true)
      break
    case 'complaints':
      // INSERT is the acknowledgement; UPDATE is the admin's actual reply.
      // The trigger's WHEN clause guarantees admin_response is set here.
      mails = type === 'UPDATE' ? buildComplaintReplyMails(record) : buildComplaintMails(record)
      break
    default:
      return new Response(`Unhandled table: ${tbl}`, { status: 400 })
  }

  // A status with no email of its own (processing, delivered) lands here.
  // Not an error — there was simply nothing worth saying.
  if (mails.length === 0) {
    return new Response(JSON.stringify({ table: tbl, sent: 0, skipped: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  // Settled, not all: the admin alert must still go out if the customer's
  // address bounces, and the other way round.
  const results = await Promise.allSettled(mails.map(send))
  const failed = results.filter((r) => r.status === 'rejected')

  for (const f of failed) console.error(`[${tbl}] send failed:`, (f as PromiseRejectedResult).reason)

  return new Response(
    JSON.stringify({ table: tbl, sent: results.length - failed.length, failed: failed.length }),
    { status: failed.length ? 500 : 200, headers: { 'Content-Type': 'application/json' } },
  )
})
