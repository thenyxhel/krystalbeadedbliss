import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import {
  CONFIG,
  bankConfigured,
  categoryLabel,
  customCategories,
  hasStyle,
  isFreeDeliveryState,
} from '../lib/config'
import { useSeo } from '../lib/useSeo'
import { fmt, friendlyError, receiptPath } from '../lib/utils'
import Icon from '../components/Icon'
import { Mark } from '../components/Brand'
import PaymentPanel from '../components/PaymentPanel'
import AddressFields from '../components/AddressFields'

/**
 * The steps are computed, not fixed.
 *
 * A chains-only keychain has no bead type and no bead colour to choose, so
 * asking would be nonsense. When the style is 'chains' those two steps drop
 * out entirely and the progress bar shortens to match.
 *
 * Earrings skip the style question altogether — see hasStyle() in config.js.
 * "Beaded, chains, or both?" is not a distinction anyone draws about a pair
 * of earrings, and the bead and charm steps already describe them fully. They
 * are treated as beaded, which is what the bead steps then ask about.
 *
 * place_custom_order() applies the same rules server-side, so the browser and
 * the database can never disagree about which answers an order needs.
 */
const stepsFor = (pieceType, style) => {
  const styled = hasStyle(pieceType)
  const effective = styled ? style : 'beaded'
  const beads = effective === 'beaded' || effective === 'both'

  return [
    { key: 'piece', label: 'Piece', title: 'What are we making?' },
    ...(styled ? [{ key: 'style', label: 'Style', title: 'Beaded, chains, or both?' }] : []),
    ...(beads
      ? [
          { key: 'beads', label: 'Beads', title: 'Which beads?' },
          { key: 'colour', label: 'Colour', title: 'What colour?' },
        ]
      : []),
    { key: 'charms', label: 'Charms', title: 'Any charms?' },
    { key: 'details', label: 'Delivery', title: 'Where are we sending it?' },
    { key: 'payment', label: 'Payment', title: 'Pay by bank transfer' },
  ]
}

export default function CustomBuilderPage() {
  const navigate = useNavigate()

  useSeo({
    title: 'Design your own',
    description:
      'Pick the piece, the beads or chains, the colour and the charms. Made by hand, with the details confirmed before anything starts.',
  })

  const [config, setConfig] = useState(null)
  const [state, setState] = useState('loading')
  const [index, setIndex] = useState(0)

  // Each step starts at the top. "Next" sits under a long list of beads or
  // charms, and the next step used to open with the page still scrolled
  // down past its heading.
  const progressRef = useRef(null)
  const shown = useRef(index)
  useEffect(() => {
    if (shown.current === index) return
    shown.current = index
    progressRef.current?.scrollIntoView({ block: 'start' })
  }, [index])

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState(null)

  const [form, setForm] = useState({
    pieceType: '',
    style: '',
    beadTypes: [],
    color: '',
    charms: [],
    qty: 1,
    notes: '',
    name: '',
    email: '',
    phone: '',
    address: '',
    state: '',
    isGift: false,
    recipientName: '',
    giftNote: '',
  })

  const steps = stepsFor(form.pieceType, form.style)
  const step = steps[Math.min(index, steps.length - 1)]

  /**
   * What is actually sent as the style.
   *
   * A piece with no style axis (earrings) never shows the style step, so
   * form.style stays ''. The server still requires one of beaded/chains/both,
   * so 'beaded' is supplied on its behalf — which is also what the bead steps
   * it DOES show have been asking about all along.
   */
  const effectiveStyle = hasStyle(form.pieceType) ? form.style : 'beaded'

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }))
  const toggle = (key, value) =>
    setForm((f) => ({
      ...f,
      [key]: f[key].includes(value) ? f[key].filter((v) => v !== value) : [...f[key], value],
    }))

  useEffect(() => {
    let cancelled = false
    supabase
      .from('custom_config')
      // delivery_fee comes from the same row, because place_custom_order()
      // prices delivery from that row too. One read, one source of truth.
      .select('bead_types, charm_types, colors, base_prices, delivery_fee')
      .limit(1)
      .maybeSingle()
      .then(({ data, error: err }) => {
        if (cancelled) return
        if (err || !data) {
          console.error('[KBB] custom_config:', err)
          setState('error')
          return
        }
        setConfig(data)
        setState('ready')
      })
    return () => {
      cancelled = true
    }
  }, [])

  /**
   * What the piece itself costs. Indicative only — place_custom_order()
   * recomputes every naira of this from the database.
   */
  const pieceEstimate = useMemo(() => {
    if (!config || !form.pieceType) return 0
    const base = Number(config.base_prices?.[form.pieceType] ?? 0)
    const beads = form.beadTypes.reduce(
      (sum, n) => sum + Number(config.bead_types?.find((b) => b.name === n)?.price_modifier ?? 0),
      0
    )
    const charms = form.charms.reduce(
      (sum, n) => sum + Number(config.charm_types?.find((c) => c.name === n)?.price ?? 0),
      0
    )
    return (base + beads + charms) * form.qty
  }, [config, form])

  // Delivery, on the same rule as the shop: free in Lagos, a flat fee
  // elsewhere, and nothing at all until a state has been entered — the state
  // is asked for in the details step, so for most of this flow there is
  // genuinely no answer yet.
  const stateEntered = form.state.trim().length > 0
  const freeDelivery = isFreeDeliveryState(form.state)
  const deliveryCost =
    !stateEntered || freeDelivery ? 0 : Number(config?.delivery_fee ?? CONFIG.delivery.fallbackFee)

  // The all-in figure, matching what place_custom_order() stores in
  // estimated_price. This is what the customer is asked to transfer, so it
  // has to be the total and not the piece alone.
  const estimate = pieceEstimate + deliveryCost

  const canAdvance = {
    piece: () => !!form.pieceType,
    style: () => !!form.style,
    beads: () => form.beadTypes.length > 0,
    colour: () => !!form.color,
    charms: () => true,
    details: () =>
      form.name.trim().length >= 2 &&
      /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email) &&
      form.phone.replace(/\D/g, '').length >= 10 &&
      form.address.trim().length >= 8 &&
      form.state.trim().length >= 2 &&
      (!form.isGift || form.recipientName.trim().length >= 2),
    payment: () => !!receipt && bankConfigured,
  }[step.key]()

  const submit = async () => {
    if (!receipt) {
      setError('Please upload your payment receipt.')
      return
    }
    setSubmitting(true)
    setError('')

    // Same private bucket and unguessable name as the shop checkout.
    const path = receiptPath(receipt)
    const { error: uploadError } = await supabase.storage
      .from('payment-receipts')
      .upload(path, receipt, { contentType: receipt.type, upsert: false })

    if (uploadError) {
      setSubmitting(false)
      setError(friendlyError(uploadError, 'We could not upload your receipt. Please try again.'))
      return
    }

    const { data, error: err } = await supabase.rpc('place_custom_order', {
      p_customer_name: form.name,
      p_email: form.email,
      p_phone: form.phone,
      p_address: form.address,
      p_state: form.state,
      p_receipt_path: path,
      p_is_gift: form.isGift,
      p_recipient_name: form.isGift ? form.recipientName : null,
      p_gift_note: form.isGift ? form.giftNote || null : null,
      p_piece_type: form.pieceType,
      p_style: effectiveStyle,
      p_bead_types: form.beadTypes,
      p_color: form.color || null,
      p_charms: form.charms,
      p_quantity: form.qty,
      p_notes: form.notes || null,
    })

    if (err) {
      setSubmitting(false)
      setError(friendlyError(err, 'We could not place your order. Please try again.'))
      return
    }

    const placed = Array.isArray(data) ? data[0] : data
    navigate('/order-confirmation', {
      replace: true,
      state: {
        orderNumber: placed.order_number,
        estimatedPrice: placed.estimated_price,
        isCustom: true,
        customerName: form.name,
        summary: form,
      },
    })
  }

  if (state === 'loading') {
    return (
      <div className="page-narrow py-16">
        <div className="skeleton" style={{ height: 30, width: '45%' }} />
        <div className="skeleton mt-6" style={{ height: 340 }} />
      </div>
    )
  }

  if (state === 'error') {
    return (
      <div className="page-narrow py-24 text-center">
        <Icon name="alert" size={28} className="mx-auto" style={{ color: 'var(--bad)' }} />
        <h1 className="h1 mt-5">The builder is not available.</h1>
        <p className="text-ink-2 mt-3">We could not load the options. Please try again shortly.</p>
        <button type="button" className="btn btn-outline mt-7" onClick={() => window.location.reload()}>
          Try again
        </button>
      </div>
    )
  }

  const selectable = (active) => ({
    border: `2px solid ${active ? 'var(--accent)' : 'var(--line-strong)'}`,
    background: active ? 'var(--accent-wash)' : 'transparent',
    borderRadius: 'var(--r-md)',
  })

  return (
    <div className="page-narrow py-12">
      <header className="mb-8">
        <p className="eyebrow mb-2">One of one</p>
        <h1 className="h1">Design your own</h1>
        <p className="lede mt-4">
          Pick every detail, pay by bank transfer, and your order is emailed to you straight
          away. We confirm the design with you on WhatsApp before a single bead is strung.
        </p>
      </header>

      <ol
        ref={progressRef}
        className="flex items-center gap-1.5 mb-8 list-none p-0 m-0"
        style={{ scrollMarginTop: 88 }}
      >
        {steps.map((s, i) => (
          <li key={s.key} className="flex-1 flex flex-col gap-2">
            <span
              className="block"
              style={{
                height: 4,
                borderRadius: 999,
                background: i <= index ? 'var(--accent)' : 'var(--line-strong)',
                transition: 'background 0.3s',
              }}
            />
            <span
              className="hidden sm:block"
              style={{ fontSize: '0.6875rem', fontWeight: 600, color: i <= index ? 'var(--ink)' : 'var(--ink-3)' }}
              aria-current={i === index ? 'step' : undefined}
            >
              {s.label}
            </span>
          </li>
        ))}
      </ol>

      <div className="card p-6 sm:p-7">
        <p className="eyebrow mb-1">
          Step {index + 1} of {steps.length}
        </p>
        <h2 className="h2 mb-6">{step.title}</h2>

        {/* ── Piece ─────────────────────────────────────────────────────── */}
        {step.key === 'piece' && (
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="sr-only">Piece type</legend>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {customCategories.map((c) => (
                <label
                  key={c.key}
                  className="flex flex-col items-center gap-3 py-6 cursor-pointer transition-colors"
                  style={selectable(form.pieceType === c.key)}
                >
                  <input
                    type="radio"
                    name="pieceType"
                    className="sr-only"
                    checked={form.pieceType === c.key}
                    onChange={() => set('pieceType', c.key)}
                  />
                  <Icon
                    name={c.key}
                    size={28}
                    className={form.pieceType === c.key ? 'text-accent' : 'text-ink-2'}
                  />
                  <span className="text-sm font-semibold text-center">{c.singular}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {/* ── Style ─────────────────────────────────────────────────────── */}
        {step.key === 'style' && (
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="text-sm text-ink-2 mb-4">
              Keychains and bag charms often use both together.
            </legend>
            <div className="flex flex-col gap-2.5">
              {CONFIG.styles.map((s) => (
                <label
                  key={s.key}
                  className="flex items-center gap-3.5 p-4 cursor-pointer transition-colors"
                  style={selectable(form.style === s.key)}
                >
                  <input
                    type="radio"
                    name="style"
                    className="sr-only"
                    checked={form.style === s.key}
                    onChange={() => {
                      set('style', s.key)
                      if (s.key === 'chains') setForm((f) => ({ ...f, beadTypes: [], color: '' }))
                    }}
                  />
                  <Icon
                    name={s.key === 'both' ? 'set' : s.key}
                    size={22}
                    className={form.style === s.key ? 'text-accent' : 'text-ink-2'}
                  />
                  <span className="flex-1">
                    <span className="block text-sm font-semibold">{s.label}</span>
                    <span className="block meta">
                      {s.key === 'beaded' && 'Strung beads throughout'}
                      {s.key === 'chains' && 'Metal chain, no beads'}
                      {s.key === 'both' && 'Chain with beaded sections'}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {/* ── Beads ─────────────────────────────────────────────────────── */}
        {step.key === 'beads' && (
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="text-sm text-ink-2 mb-4">Pick as many as you like — we will mix them.</legend>
            <div className="flex flex-col gap-2.5">
              {(config.bead_types ?? []).map((b) => {
                const on = form.beadTypes.includes(b.name)
                return (
                  <label
                    key={b.name}
                    className="flex items-center gap-3.5 p-4 cursor-pointer transition-colors"
                    style={selectable(on)}
                  >
                    <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle('beadTypes', b.name)} />
                    <span
                      className="flex items-center justify-center flex-shrink-0"
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: 6,
                        border: `2px solid ${on ? 'var(--accent)' : 'var(--line-strong)'}`,
                        background: on ? 'var(--accent)' : 'transparent',
                        color: 'var(--on-accent)',
                      }}
                    >
                      {on && <Icon name="check" size={13} />}
                    </span>
                    <span className="flex-1">
                      <span className="block text-sm font-semibold">{b.name}</span>
                      {b.description && <span className="block meta">{b.description}</span>}
                    </span>
                    {b.price_modifier > 0 && (
                      <span className="numeric text-sm font-bold" style={{ color: 'var(--gold)' }}>
                        +{fmt(b.price_modifier)}
                      </span>
                    )}
                  </label>
                )
              })}
            </div>
          </fieldset>
        )}

        {/* ── Colour ────────────────────────────────────────────────────── */}
        {step.key === 'colour' && (
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="text-sm text-ink-2 mb-4">
              The main colour. Anything more specific goes in the notes.
            </legend>
            <div className="flex flex-wrap gap-4">
              {(config.colors ?? []).map((c) => {
                const on = form.color === c.name
                return (
                  <label key={c.name} className="flex flex-col items-center gap-2 cursor-pointer" style={{ width: 68 }}>
                    <input
                      type="radio"
                      name="color"
                      className="sr-only"
                      checked={on}
                      onChange={() => set('color', c.name)}
                    />
                    <span
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: '50%',
                        background: c.hex,
                        boxShadow: on
                          ? '0 0 0 3px var(--surface), 0 0 0 6px var(--accent)'
                          : 'inset 0 0 0 1px rgba(0,0,0,0.18)',
                      }}
                    />
                    <span
                      className="text-center"
                      style={{ fontSize: '0.75rem', fontWeight: on ? 700 : 400, color: on ? 'var(--ink)' : 'var(--ink-2)' }}
                    >
                      {c.name}
                    </span>
                  </label>
                )
              })}
            </div>
          </fieldset>
        )}

        {/* ── Charms + quantity ─────────────────────────────────────────── */}
        {step.key === 'charms' && (
          <>
            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="text-sm text-ink-2 mb-4">Optional — skip if you want it plain.</legend>
              <div className="flex flex-col gap-2.5">
                {(config.charm_types ?? []).map((c) => {
                  const on = form.charms.includes(c.name)
                  return (
                    <label
                      key={c.name}
                      className="flex items-center gap-3.5 p-4 cursor-pointer transition-colors"
                      style={selectable(on)}
                    >
                      <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle('charms', c.name)} />
                      <span
                        className="flex items-center justify-center flex-shrink-0"
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: 6,
                          border: `2px solid ${on ? 'var(--accent)' : 'var(--line-strong)'}`,
                          background: on ? 'var(--accent)' : 'transparent',
                          color: 'var(--on-accent)',
                        }}
                      >
                        {on && <Icon name="check" size={13} />}
                      </span>
                      <span className="flex-1 text-sm font-semibold">{c.name}</span>
                      <span className="numeric text-sm font-bold" style={{ color: 'var(--gold)' }}>
                        +{fmt(c.price)}
                      </span>
                    </label>
                  )
                })}
              </div>
            </fieldset>

            <div className="flex items-center gap-4 mt-7">
              <span className="label mb-0">Quantity</span>
              <div className="flex items-center" style={{ border: '1px solid var(--line-strong)', borderRadius: 'var(--r-pill)' }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => set('qty', Math.max(1, form.qty - 1))}
                  disabled={form.qty <= 1}
                  aria-label="Decrease quantity"
                >
                  <Icon name="minus" size={15} />
                </button>
                <span className="numeric px-4 text-sm font-bold">{form.qty}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => set('qty', Math.min(20, form.qty + 1))}
                  disabled={form.qty >= 20}
                  aria-label="Increase quantity"
                >
                  <Icon name="plus" size={15} />
                </button>
              </div>
            </div>

            <div className="mt-6">
              <label className="label" htmlFor="cb-notes">
                Notes (optional)
              </label>
              <textarea
                id="cb-notes"
                className="field"
                rows={3}
                maxLength={1000}
                style={{ resize: 'vertical' }}
                placeholder="Size, a colour you saw somewhere, who it is for…"
                value={form.notes}
                onChange={(e) => set('notes', e.target.value)}
              />
            </div>
          </>
        )}

        {/* ── Details ───────────────────────────────────────────────────── */}
        {step.key === 'details' && (
          <>
            <div className="well p-5 mb-6">
              <p className="eyebrow mb-1.5">Your design</p>
              <p className="text-sm text-ink-2">
                {[
                  categoryLabel(form.pieceType),
                  // Omitted for pieces with no style axis — "Earrings ·
                  // Beaded" would be reporting an answer nobody was asked for.
                  hasStyle(form.pieceType)
                    ? CONFIG.styles.find((s) => s.key === form.style)?.label
                    : null,
                  form.beadTypes.join(' + ') || null,
                  form.color || null,
                  form.charms.length ? `${form.charms.length} charm${form.charms.length > 1 ? 's' : ''}` : null,
                  form.qty > 1 ? `× ${form.qty}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>

              <hr className="hairline my-4" />

              <p className="eyebrow mb-1">Price</p>
              <p className="numeric font-display" style={{ fontSize: '1.875rem', fontWeight: 800, color: 'var(--gold)' }}>
                {fmt(estimate)}
              </p>
              {/* Broken out, because a single number that quietly grew by the
                  delivery fee looks like the piece got more expensive. The
                  state is known by this step, so there is a real answer. */}
              {stateEntered && (
                <p className="help mt-1">
                  {fmt(pieceEstimate)} for the piece
                  {freeDelivery ? (
                    <>
                      , and <strong style={{ color: 'var(--ok)' }}>free delivery</strong> in{' '}
                      {CONFIG.delivery.freeState}.
                    </>
                  ) : (
                    <> plus {fmt(deliveryCost)} delivery.</>
                  )}
                </p>
              )}
              <p className="help mt-1">This is what you pay on the last step. If we need to change it, we agree it with you first.</p>
            </div>

            <label
              className="flex items-start gap-3 p-4 mb-6 cursor-pointer"
              style={{
                border: `1px solid ${form.isGift ? 'var(--accent)' : 'var(--line-strong)'}`,
                borderRadius: 'var(--r-md)',
                background: form.isGift ? 'var(--accent-wash)' : 'transparent',
              }}
            >
              <input type="checkbox" className="mt-1" checked={form.isGift} onChange={(e) => set('isGift', e.target.checked)} />
              <span>
                <span className="block text-sm font-semibold">Order this as a gift</span>
                <span className="block help m-0">
                  We ship it straight to them, with a note from you inside if you like.
                </span>
              </span>
            </label>

            <div className="flex flex-col gap-5">
              <div>
                <label className="label" htmlFor="cb-name">
                  Full name
                </label>
                <input id="cb-name" className="field" autoComplete="name" value={form.name} onChange={(e) => set('name', e.target.value)} required />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className="label" htmlFor="cb-email">
                    Email
                  </label>
                  <input id="cb-email" type="email" inputMode="email" className="field" autoComplete="email" value={form.email} onChange={(e) => set('email', e.target.value)} required />
                  <p className="help">Your receipt and order updates go here.</p>
                </div>
                <div>
                  <label className="label" htmlFor="cb-phone">
                    WhatsApp number
                  </label>
                  <input id="cb-phone" type="tel" inputMode="tel" className="field" autoComplete="tel" placeholder="0801 234 5678" value={form.phone} onChange={(e) => set('phone', e.target.value)} required />
                  <p className="help">This is how we confirm your order.</p>
                </div>
              </div>

              {form.isGift && (
                <div>
                  <label className="label" htmlFor="cb-recipient">
                    Recipient's full name
                  </label>
                  <input id="cb-recipient" className="field" value={form.recipientName} onChange={(e) => set('recipientName', e.target.value)} required />
                </div>
              )}

              <AddressFields
                idPrefix="cb"
                address={form.address}
                state={form.state}
                onAddress={(v) => set('address', v)}
                onState={(v) => set('state', v)}
                addressLabel={form.isGift ? "Recipient's delivery address" : 'Delivery address'}
                stateLabel={form.isGift ? "Recipient's state" : 'State'}
              />

              {form.isGift && (
                <div>
                  <label className="label" htmlFor="cb-giftnote">
                    Note for inside the package (optional)
                  </label>
                  <textarea
                    id="cb-giftnote"
                    className="field"
                    rows={3}
                    maxLength={500}
                    style={{ resize: 'vertical' }}
                    placeholder="Happy birthday! Thinking of you…"
                    value={form.giftNote}
                    onChange={(e) => set('giftNote', e.target.value)}
                  />
                  <p className="help">Written out by hand and tucked in with the gift. Leave blank to send none.</p>
                </div>
              )}
            </div>
          </>
        )}

        {/* ── Payment ───────────────────────────────────────────────────── */}
        {step.key === 'payment' && (
          <>
            <p className="text-sm text-ink-2 mb-6">
              Send <span className="numeric font-semibold text-ink">{fmt(estimate)}</span> to the account
              below, then upload the receipt. Your confirmation is emailed to you straight away, and we
              message you on WhatsApp once the payment lands.
            </p>
            <p className="text-sm mb-6" style={{ color: freeDelivery ? 'var(--ok)' : 'var(--ink-2)' }}>
              {freeDelivery
                ? `${CONFIG.delivery.freeNote} Nothing to add to the transfer.`
                : `Includes ${fmt(deliveryCost)} delivery outside ${CONFIG.delivery.freeState}.`}
            </p>
            <PaymentPanel amount={estimate} receipt={receipt} onReceipt={setReceipt} onError={setError} />
          </>
        )}
      </div>

      {index > 0 && step.key !== 'details' && step.key !== 'payment' && form.pieceType && (
        <p className="flex items-center justify-between gap-3 mt-4 px-1" aria-live="polite">
          <span className="meta">Estimate so far</span>
          <span className="numeric font-bold" style={{ color: 'var(--gold)' }}>
            {fmt(estimate)}
          </span>
        </p>
      )}

      {error && (
        <p className="error-text mt-4 flex items-start gap-2" role="alert">
          <Icon name="alert" size={16} style={{ marginTop: 2 }} />
          {error}
        </p>
      )}

      <div className="flex gap-2.5 mt-6">
        {index > 0 && (
          <button type="button" className="btn btn-outline" onClick={() => setIndex((i) => i - 1)}>
            <Icon name="arrowLeft" size={16} />
            Back
          </button>
        )}
        {index < steps.length - 1 ? (
          <button type="button" className="btn btn-primary flex-1" disabled={!canAdvance} onClick={() => setIndex((i) => i + 1)}>
            Next
            <Icon name="arrowRight" size={16} />
          </button>
        ) : (
          <button type="button" className="btn btn-primary flex-1" disabled={!canAdvance || submitting} onClick={submit}>
            {submitting ? (
              <>
                <Icon name="spinner" size={17} className="animate-spin" /> Placing your order…
              </>
            ) : (
              'Place order'
            )}
          </button>
        )}
      </div>

      {index === 0 && (
        <p className="flex items-center gap-2 meta mt-6">
          <Mark size={20} />
          Made to order, by hand. Usually ready within a few days.
        </p>
      )}
    </div>
  )
}
