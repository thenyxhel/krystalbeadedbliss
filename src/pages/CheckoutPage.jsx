import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useCart } from '../context/CartContext'
import { supabase } from '../lib/supabase'
import { CONFIG, bankConfigured, isFreeDeliveryState } from '../lib/config'
import { useDeliveryFee, deliveryCostFor } from '../lib/useDeliveryFee'
import { useSeo } from '../lib/useSeo'
import { fmt, friendlyError, receiptPath } from '../lib/utils'
import { useToast } from '../components/Toast'
import Icon from '../components/Icon'
import { Mark } from '../components/Brand'
import PaymentPanel from '../components/PaymentPanel'
import AddressFields from '../components/AddressFields'

const STEPS = ['Your details', 'Payment']

/**
 * Defined at module scope on purpose. Declaring a component inside another
 * component gives it a new identity on every render, so React unmounts and
 * remounts the <input> it wraps — which drops focus after each keystroke.
 */
function Field({ id, label, hint, error, showError, children }) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {children}
      {showError && error ? (
        <p className="error-text mt-1.5" id={`${id}-error`}>
          {error}
        </p>
      ) : hint ? (
        <p className="help">{hint}</p>
      ) : null}
    </div>
  )
}

export default function CheckoutPage() {
  const { items, subtotal, saved, clear, serverLines } = useCart()
  const navigate = useNavigate()
  const { toast } = useToast()

  useSeo({ title: 'Checkout', noindex: true })

  const [step, setStep] = useState(0)

  // Moving between steps brings the progress row back into view. On a phone
  // you press "Continue" at the bottom of a long form, and the payment step
  // used to open with you still scrolled to the bottom, looking at the
  // order summary instead of the bank details.
  const progressRef = useRef(null)
  const shown = useRef(step)
  useEffect(() => {
    if (shown.current === step) return
    shown.current = step
    progressRef.current?.scrollIntoView({ block: 'start' })
  }, [step])

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState(null)
  const [touched, setTouched] = useState({})
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    address: '',
    state: '',
    notes: '',
    isGift: false,
    recipientName: '',
    giftNote: '',
  })

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }))
  const blur = (key) => setTouched((t) => ({ ...t, [key]: true }))

  // Client-side validation exists to be *helpful*, not to be trusted. The same
  // rules are enforced again inside place_order().
  const errors = {
    name: form.name.trim().length < 2 ? 'Please enter your full name.' : null,
    email: !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email) ? 'Please enter a valid email address.' : null,
    phone: form.phone.replace(/\D/g, '').length < 10 ? 'Please enter a valid phone number.' : null,
    address: form.address.trim().length < 8 ? 'Please give a complete address.' : null,
    state: form.state.trim().length < 2 ? 'Please enter your state.' : null,
    recipientName:
      form.isGift && form.recipientName.trim().length < 2 ? "Please enter the recipient's name." : null,
  }
  const detailsValid = Object.values(errors).every((e) => e === null)
  const freeDelivery = isFreeDeliveryState(form.state)

  // The fee the server will charge, read from the same row place_order() reads.
  // Until a state has been typed we show nothing rather than guessing: a blank
  // field is not Lagos, and quoting a fee before we know where it is going
  // would be inventing a number.
  const { fee: deliveryFee } = useDeliveryFee()
  const stateEntered = form.state.trim().length > 0
  const deliveryCost = stateEntered ? deliveryCostFor(form.state, deliveryFee) : 0
  const payable = subtotal + deliveryCost

  if (items.length === 0 && !submitting) {
    return (
      <div className="page-narrow py-24 text-center">
        <Mark size={44} className="mx-auto opacity-60" />
        <h1 className="h1 mt-6">There is nothing to check out.</h1>
        <Link to="/shop" className="btn btn-primary mt-7 no-underline">
          Browse the collection
        </Link>
      </div>
    )
  }

  const submit = async () => {
    if (!receipt) {
      setError('Please upload your payment receipt.')
      return
    }
    setSubmitting(true)
    setError('')

    // 1. The receipt goes to a private bucket under an unguessable name.
    //    The old code named it after the order number in a *public* bucket,
    //    so anyone who guessed six characters could read a stranger's
    //    bank receipt.
    const path = receiptPath(receipt)
    const { error: uploadError } = await supabase.storage
      .from('payment-receipts')
      .upload(path, receipt, { contentType: receipt.type, upsert: false })

    if (uploadError) {
      setSubmitting(false)
      setError(friendlyError(uploadError, 'We could not upload your receipt. Please try again.'))
      return
    }

    // 2. The server prices the order. We send ids and quantities — no money.
    const { data, error: orderError } = await supabase.rpc('place_order', {
      p_customer_name: form.name,
      p_email: form.email,
      p_phone: form.phone,
      p_address: form.address,
      p_state: form.state,
      p_items: serverLines(),
      p_receipt_path: path,
      p_notes: form.notes || null,
      p_is_gift: form.isGift,
      p_recipient_name: form.isGift ? form.recipientName : null,
      p_gift_note: form.isGift ? form.giftNote || null : null,
    })

    if (orderError) {
      setSubmitting(false)
      setError(friendlyError(orderError, 'We could not place your order. Please try again.'))
      return
    }

    const placed = Array.isArray(data) ? data[0] : data
    clear()
    navigate('/order-confirmation', {
      replace: true,
      state: {
        orderNumber: placed.order_number,
        total: placed.total,
        customerName: form.name,
        isCustom: false,
      },
    })
  }

  return (
    <div className="page py-10">
      <header className="mb-8">
        <p className="eyebrow mb-2">Almost there</p>
        <h1 className="h1">Checkout</h1>
      </header>

      {/* Progress — two steps, stated plainly. */}
      <ol
        ref={progressRef}
        className="flex flex-wrap items-center gap-3 mb-10 list-none p-0 m-0"
        style={{ scrollMarginTop: 88 }}
      >
        {STEPS.map((label, i) => (
          <li key={label} className="flex items-center gap-3">
            <span
              className="numeric flex items-center justify-center text-xs font-bold"
              style={{
                width: 26,
                height: 26,
                borderRadius: '50%',
                background: i <= step ? 'var(--ink)' : 'transparent',
                color: i <= step ? 'var(--bg)' : 'var(--ink-3)',
                border: `1px solid ${i <= step ? 'var(--ink)' : 'var(--line-strong)'}`,
              }}
            >
              {i + 1}
            </span>
            <span className="text-sm" style={{ color: i <= step ? 'var(--ink)' : 'var(--ink-3)' }} aria-current={i === step ? 'step' : undefined}>
              {label}
            </span>
            {i < STEPS.length - 1 && <span className="w-8 h-px" style={{ background: 'var(--line-strong)' }} />}
          </li>
        ))}
      </ol>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
        <div className="lg:col-span-7">
          {step === 0 && (
            <div className="card p-6 sm:p-7 animate-fade">
              <h2 className="h3 mb-6">Where are we sending it?</h2>

              <label
                className="flex items-start gap-3 p-4 mb-6 cursor-pointer"
                style={{
                  border: `1px solid ${form.isGift ? 'var(--accent)' : 'var(--line-strong)'}`,
                  borderRadius: 'var(--r-md)',
                  background: form.isGift ? 'var(--accent-wash)' : 'transparent',
                }}
              >
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={form.isGift}
                  onChange={(e) => set('isGift', e.target.checked)}
                />
                <span>
                  <span className="block text-sm font-semibold">Order this as a gift</span>
                  <span className="block help m-0">
                    We ship it straight to them, with a note from you inside if you like.
                  </span>
                </span>
              </label>

              <div className="flex flex-col gap-5">
                <Field id="name" error={errors.name} showError={touched.name} label="Full name">
                  <input
                    id="name"
                    className="field"
                    autoComplete="name"
                    value={form.name}
                    onChange={(e) => set('name', e.target.value)}
                    onBlur={() => blur('name')}
                    aria-invalid={touched.name && !!errors.name}
                    aria-describedby={touched.name && errors.name ? 'name-error' : undefined}
                  />
                </Field>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <Field
                    id="email"
                    error={errors.email}
                    showError={touched.email}
                    label="Email"
                    hint="Your receipt and order updates go here."
                  >
                    <input
                      id="email"
                      type="email"
                      inputMode="email"
                      className="field"
                      autoComplete="email"
                      value={form.email}
                      onChange={(e) => set('email', e.target.value)}
                      onBlur={() => blur('email')}
                      aria-invalid={touched.email && !!errors.email}
                    />
                  </Field>

                  <Field id="phone" error={errors.phone} showError={touched.phone} label="WhatsApp number" hint="This is how we confirm your order.">
                    <input
                      id="phone"
                      type="tel"
                      inputMode="tel"
                      className="field"
                      autoComplete="tel"
                      placeholder="0801 234 5678"
                      value={form.phone}
                      onChange={(e) => set('phone', e.target.value)}
                      onBlur={() => blur('phone')}
                      aria-invalid={touched.phone && !!errors.phone}
                    />
                  </Field>
                </div>

                {form.isGift && (
                  <Field id="recipientName" error={errors.recipientName} showError={touched.recipientName} label="Recipient's full name">
                    <input
                      id="recipientName"
                      className="field"
                      value={form.recipientName}
                      onChange={(e) => set('recipientName', e.target.value)}
                      onBlur={() => blur('recipientName')}
                      aria-invalid={touched.recipientName && !!errors.recipientName}
                    />
                  </Field>
                )}

                <AddressFields
                  idPrefix="checkout"
                  address={form.address}
                  state={form.state}
                  onAddress={(v) => set('address', v)}
                  onState={(v) => set('state', v)}
                  onAddressBlur={() => blur('address')}
                  onStateBlur={() => blur('state')}
                  addressLabel={form.isGift ? "Recipient's delivery address" : 'Delivery address'}
                  stateLabel={form.isGift ? "Recipient's state" : 'State'}
                  addressError={errors.address}
                  stateError={errors.state}
                  showAddressError={touched.address}
                  showStateError={touched.state}
                />

                {form.isGift && (
                  <Field id="giftNote" label="Note for inside the package (optional)" hint="Written out by hand and tucked in with the gift. Leave blank to send none.">
                    <textarea
                      id="giftNote"
                      className="field"
                      rows={3}
                      maxLength={500}
                      style={{ resize: 'vertical' }}
                      placeholder="Happy birthday! Thinking of you…"
                      value={form.giftNote}
                      onChange={(e) => set('giftNote', e.target.value)}
                    />
                  </Field>
                )}

                <Field id="notes" label="Anything we should know? (optional)">
                  <textarea
                    id="notes"
                    className="field"
                    rows={2}
                    style={{ resize: 'vertical' }}
                    placeholder="Wrist size, delivery timing…"
                    value={form.notes}
                    onChange={(e) => set('notes', e.target.value)}
                  />
                </Field>
              </div>

              <button
                type="button"
                className="btn btn-primary btn-block mt-7"
                disabled={!detailsValid}
                onClick={() => {
                  setTouched({ name: true, email: true, phone: true, address: true, state: true, recipientName: true })
                  if (detailsValid) setStep(1)
                }}
              >
                Continue to payment
                <Icon name="arrowRight" size={17} />
              </button>
            </div>
          )}

          {step === 1 && (
            <div className="card p-6 sm:p-7 animate-fade">
              <button type="button" className="btn btn-ghost btn-sm mb-5" style={{ marginLeft: '-0.5rem' }} onClick={() => setStep(0)}>
                <Icon name="arrowLeft" size={15} />
                Edit details
              </button>

              <h2 className="h3 mb-2">Pay by bank transfer</h2>
              <p className="text-sm text-ink-2 mb-6">
                Send <span className="numeric font-semibold text-ink">{fmt(payable)}</span> to the
                account below, then upload the receipt. Your confirmation is emailed to you
                straight away, and we message you on WhatsApp once the payment lands.
              </p>

              {/* The amount above now includes delivery, so this says so
                  plainly. The previous copy told customers delivery was NOT
                  included, which is the opposite of true. */}
              <p className="text-sm mb-6" style={{ color: freeDelivery ? 'var(--ok)' : 'var(--ink-2)' }}>
                {freeDelivery
                  ? `${CONFIG.delivery.freeNote} Nothing to add to the transfer.`
                  : `Includes ${fmt(deliveryCost)} delivery outside Lagos.`}
              </p>

              <PaymentPanel amount={payable} receipt={receipt} onReceipt={setReceipt} onError={setError} />

              {error && (
                <p className="error-text mt-4 flex items-start gap-2" role="alert">
                  <Icon name="alert" size={16} style={{ marginTop: 2 }} />
                  {error}
                </p>
              )}

              <button
                type="button"
                className="btn btn-primary btn-block mt-6"
                onClick={submit}
                disabled={submitting || !receipt || !bankConfigured}
              >
                {submitting ? (
                  <>
                    <Icon name="spinner" size={17} className="animate-spin" />
                    Placing your order…
                  </>
                ) : (
                  'Place order'
                )}
              </button>
            </div>
          )}
        </div>

        {/* ── Summary ───────────────────────────────────────────────────────── */}
        <aside className="lg:col-span-5">
          <div className="card p-6 lg:sticky" style={{ top: 88 }}>
            <h2 className="h3 mb-5">Your order</h2>

            <ul className="list-none p-0 m-0 flex flex-col gap-4">
              {items.map((item) => (
                <li key={item.id} className="flex gap-3 items-center">
                  <div className="frame frame-square flex-shrink-0" style={{ width: 46 }}>
                    {item.image ? (
                      <img src={item.image} alt="" loading="lazy" width="92" height="92" />
                    ) : (
                      <span className="absolute inset-0 flex items-center justify-center opacity-40">
                        <Mark size={18} />
                      </span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{item.name}</p>
                    <p className="meta numeric">× {item.qty}</p>
                  </div>
                  <p className="numeric text-sm font-semibold text-right">
                    {item.fullPrice && (
                      <span className="price-was block" style={{ fontSize: '0.75rem' }}>
                        {fmt(item.fullPrice * item.qty)}
                      </span>
                    )}
                    <span className={item.fullPrice ? 'price-now' : undefined}>
                      {fmt(item.price * item.qty)}
                    </span>
                  </p>
                </li>
              ))}
            </ul>

            <hr className="hairline my-5" />

            <div className="flex justify-between text-sm py-1">
              <span className="text-ink-2">Subtotal</span>
              <span className="numeric font-semibold">{fmt(subtotal)}</span>
            </div>

            {saved > 0 && (
              <div className="flex justify-between text-sm py-1">
                <span style={{ color: 'var(--accent)' }}>You saved</span>
                <span className="numeric font-semibold" style={{ color: 'var(--accent)' }}>
                  −{fmt(saved)}
                </span>
              </div>
            )}

            {/* Three states, not two. Free in Lagos, a priced fee elsewhere,
                and -- before a state has been typed -- neither, because we do
                not yet know which applies and guessing would mean showing a
                total the customer is not going to be charged. */}
            <div className="flex justify-between text-sm py-1 gap-4">
              <span className="text-ink-2">Delivery</span>
              {!stateEntered ? (
                <span className="text-ink-3 text-right">Free in Lagos</span>
              ) : freeDelivery ? (
                <span className="font-semibold" style={{ color: 'var(--ok)' }}>
                  Free
                </span>
              ) : (
                <span className="numeric font-semibold">{fmt(deliveryCost)}</span>
              )}
            </div>

            <hr className="hairline my-4" />

            <div className="flex justify-between items-baseline">
              <span className="font-semibold">Total</span>
              <span className="numeric font-display" style={{ fontSize: '1.5rem', fontWeight: 500 }}>
                {fmt(payable)}
              </span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}
