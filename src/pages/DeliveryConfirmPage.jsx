import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useSeo } from '../lib/useSeo'
import { friendlyError } from '../lib/utils'
import Icon from '../components/Icon'
import { Mark } from '../components/Brand'

const MAX_BYTES = 10 * 1024 * 1024

/** Unguessable object name, mirroring receiptPath() for payment receipts. */
const photoPath = (file) => {
  const ext = (file?.name?.split('.').pop() ?? 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '')
  const id =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  const now = new Date()
  return `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${id}.${ext}`
}

/**
 * "How did it arrive?" — the page the delivered email links to.
 *
 * WHY A PHOTO IS NOT REQUIRED
 * ───────────────────────────
 * A form that insists on an upload loses the customer who is on a slow
 * connection, or whose phone saves photos somewhere they cannot find. A
 * one-line note is a perfectly good confirmation and is accepted as one, so
 * either field alone is enough to submit.
 *
 * WHY IT ASKS FOR AN EMAIL
 * ────────────────────────
 * An order number is a weak secret — it travels in a URL, and the track page
 * says as much. confirm_delivery() therefore requires the email the order was
 * placed with before it will write anything, and even then it can only fill a
 * gap, never overwrite a confirmation already on file.
 */
export default function DeliveryConfirmPage() {
  const [params] = useSearchParams()

  useSeo({ title: 'Confirm your delivery', noindex: true })

  const [orderNumber, setOrderNumber] = useState(params.get('order') ?? '')
  const [email, setEmail] = useState('')
  const [note, setNote] = useState('')
  const [photo, setPhoto] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)
  const hasSomething = Boolean(photo) || note.trim().length > 0
  const canSubmit = orderNumber.trim().length >= 3 && emailOk && hasSomething && !submitting

  const pick = (event) => {
    const file = event.target.files?.[0]
    setError('')
    if (!file) return setPhoto(null)

    if (!file.type.startsWith('image/')) {
      setError('That file is not an image. A photo from your phone is perfect.')
      return
    }
    if (file.size > MAX_BYTES) {
      setError('That photo is over 10MB. Please send a smaller one.')
      return
    }
    setPhoto(file)
  }

  const submit = async (e) => {
    e.preventDefault()
    if (!canSubmit) return

    setSubmitting(true)
    setError('')

    // The photo goes up first. If the order details turn out to be wrong, an
    // orphaned object in a private bucket is a far better outcome than a
    // confirmation recorded against an image that never uploaded.
    let path = null
    if (photo) {
      path = photoPath(photo)
      const { error: uploadError } = await supabase.storage
        .from('delivery-photos')
        .upload(path, photo, { contentType: photo.type, upsert: false })

      if (uploadError) {
        setSubmitting(false)
        setError(friendlyError(uploadError, 'We could not upload that photo. Please try again.'))
        return
      }
    }

    const { error: rpcError } = await supabase.rpc('confirm_delivery', {
      p_order_number: orderNumber.trim().toUpperCase(),
      p_email: email,
      p_photo_path: path,
      p_note: note.trim() || null,
    })

    setSubmitting(false)
    if (rpcError) {
      setError(friendlyError(rpcError, 'We could not save that. Please try again.'))
      return
    }
    setDone(true)
  }

  if (done) {
    return (
      <div className="page-narrow py-24 text-center">
        <Mark size={44} className="mx-auto" />
        <h1 className="h1 mt-6">Thank you.</h1>
        <p className="text-ink-2 mt-3" style={{ maxWidth: '44ch', marginInline: 'auto' }}>
          That is noted against your order. If anything about the piece is not right,
          tell us and we will put it right.
        </p>
        <div className="flex flex-col sm:flex-row gap-2.5 justify-center mt-8">
          <Link to="/shop" className="btn btn-primary no-underline">
            Back to the shop
          </Link>
          <Link to={`/complaint?order=${orderNumber.trim().toUpperCase()}`} className="btn btn-ghost no-underline">
            Something is wrong
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="page-narrow py-12">
      <header className="mb-8">
        <p className="eyebrow mb-2">It arrived</p>
        <h1 className="h1">How does it look?</h1>
        <p className="text-ink-2 mt-3" style={{ maxWidth: 'var(--measure)' }}>
          Send us a photo of your piece as it reached you — it confirms the parcel got to
          you safely, and it is how we catch a courier problem before it happens to
          somebody else. A line of text instead is just as good.
        </p>
      </header>

      <form onSubmit={submit} className="card p-6 sm:p-7" noValidate>
        <div className="flex flex-col gap-5">
          <div>
            <label className="label" htmlFor="dc-order">
              Order number
            </label>
            <input
              id="dc-order"
              className="field numeric"
              style={{ textTransform: 'uppercase' }}
              placeholder="KBB-A3X9PQ"
              autoComplete="off"
              spellCheck={false}
              value={orderNumber}
              onChange={(e) => setOrderNumber(e.target.value)}
            />
          </div>

          <div>
            <label className="label" htmlFor="dc-email">
              Email you ordered with
            </label>
            <input
              id="dc-email"
              type="email"
              inputMode="email"
              className="field"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <p className="help">We ask so that only you can write to this order.</p>
          </div>

          <div>
            <label className="label" htmlFor="dc-photo">
              Photo (optional)
            </label>

            <label
              htmlFor="dc-photo"
              className="flex flex-col items-center justify-center gap-2 p-7 cursor-pointer text-center"
              style={{
                border: `1px dashed ${photo ? 'var(--accent)' : 'var(--line-strong)'}`,
                borderRadius: 'var(--r-md)',
                background: photo ? 'var(--accent-wash)' : 'transparent',
              }}
            >
              <Icon name={photo ? 'check' : 'camera'} size={24} className={photo ? 'text-accent' : 'text-ink-3'} />
              <span className="text-sm font-medium">
                {photo ? photo.name : 'Tap to take or choose a photo'}
              </span>
              <span className="help m-0">JPG, PNG, HEIC or WebP, up to 10MB.</span>
            </label>

            <input
              id="dc-photo"
              type="file"
              className="sr-only"
              // `capture` is a hint, not a cage: it opens the camera first on a
              // phone and is simply ignored on a laptop.
              accept="image/*"
              capture="environment"
              onChange={pick}
            />

            {photo && (
              <button
                type="button"
                className="btn btn-ghost btn-sm mt-2"
                onClick={() => setPhoto(null)}
              >
                Remove this photo
              </button>
            )}
          </div>

          <div>
            <label className="label" htmlFor="dc-note">
              Anything you want to tell us? (optional)
            </label>
            <textarea
              id="dc-note"
              className="field"
              rows={3}
              maxLength={1000}
              style={{ resize: 'vertical' }}
              placeholder="It arrived yesterday and the clasp is perfect…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>

        {error && (
          <p className="error-text mt-4 flex items-start gap-2" role="alert">
            <Icon name="alert" size={16} style={{ marginTop: 2 }} />
            {error}
          </p>
        )}

        {!hasSomething && (
          <p className="help mt-4">A photo or a note — either one is enough.</p>
        )}

        <button type="submit" className="btn btn-primary btn-block mt-6" disabled={!canSubmit}>
          {submitting ? (
            <>
              <Icon name="spinner" size={17} className="animate-spin" />
              Sending…
            </>
          ) : (
            'Send it'
          )}
        </button>
      </form>

      <p className="help text-center mt-5">
        Your photo is private. Only we can see it, and it is never published anywhere.
      </p>
    </div>
  )
}
