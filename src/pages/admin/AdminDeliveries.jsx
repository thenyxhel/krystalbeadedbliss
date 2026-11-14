import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { fmt, formatDate, friendlyError, statusMeta } from '../../lib/utils'
import { useToast } from '../../components/Toast'
import Icon from '../../components/Icon'

const FILTERS = [
  { key: 'all', label: 'Everything out' },
  { key: 'shipped', label: 'On the way' },
  { key: 'awaiting', label: 'Awaiting proof' },
  { key: 'confirmed', label: 'Confirmed' },
]

/**
 * Deliveries — the tab for what has left the bench.
 *
 * Everything shipped or delivered, from both order tables, in one list. Shop
 * orders and custom requests are the same job once a parcel exists, and
 * having to check two tabs to answer "what is still out?" was how a late
 * delivery got missed.
 *
 * The queue comes from delivery_queue() rather than two queries here, so the
 * sort order is defined once in Postgres and the two tables cannot come back
 * ordered differently.
 */
export default function AdminDeliveries() {
  const { toast } = useToast()

  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('all')
  const [selected, setSelected] = useState(null)
  const [photoUrl, setPhotoUrl] = useState(null)
  const [photoState, setPhotoState] = useState('idle') // idle | loading | ready | none
  const [marking, setMarking] = useState(false)

  const load = async () => {
    setLoading(true)
    const { data, error } = await supabase.rpc('delivery_queue')
    if (error) toast(friendlyError(error, 'Could not load deliveries.'), 'bad')
    setRows(data ?? [])
    setLoading(false)
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * Delivery photos live in a private bucket, so there is no URL to link to.
   * We mint one that expires in a minute, only for an admin, and only for the
   * row actually being looked at.
   */
  useEffect(() => {
    setPhotoUrl(null)
    const path = selected?.delivery_photo_path
    if (!path) {
      setPhotoState('none')
      return
    }

    let cancelled = false
    setPhotoState('loading')

    supabase.storage
      .from('delivery-photos')
      .createSignedUrl(path, 60)
      .then(({ data, error }) => {
        if (cancelled) return
        if (error || !data?.signedUrl) {
          console.error('[KBB] signed delivery photo url:', error)
          setPhotoState('none')
          return
        }
        setPhotoUrl(data.signedUrl)
        setPhotoState('ready')
      })

    return () => {
      cancelled = true
    }
  }, [selected])

  /**
   * Marking delivered is the trigger for the whole confirmation flow: the
   * database stamps delivered_at, the customer is emailed and asked for a
   * photo, and a WhatsApp message goes out. Doing it from here rather than
   * from the Orders tab means the person actually tracking parcels never has
   * to go and find the order first.
   */
  const markDelivered = async (row) => {
    if (!confirm(`Mark ${row.order_number} as delivered?\n\nThe customer is emailed straight away and asked to send a photo of how it arrived.`)) {
      return
    }

    setMarking(true)
    const { error } = await supabase
      .from(row.is_custom ? 'custom_orders' : 'orders')
      .update({ status: 'delivered' })
      .eq('id', row.id)
    setMarking(false)

    if (error) {
      toast(friendlyError(error, 'Could not update that order.'), 'bad')
      return
    }
    toast(`${row.order_number} marked delivered.`)
    setSelected((s) => (s && s.id === row.id ? { ...s, status: 'delivered' } : s))
    load()
  }

  const matches = (r) => {
    if (filter === 'all') return true
    if (filter === 'shipped') return r.status === 'shipped'
    if (filter === 'awaiting') return r.status === 'delivered' && !r.delivery_confirmed_at
    if (filter === 'confirmed') return Boolean(r.delivery_confirmed_at)
    return true
  }

  const visible = rows.filter(matches)
  const counts = {
    all: rows.length,
    shipped: rows.filter((r) => r.status === 'shipped').length,
    awaiting: rows.filter((r) => r.status === 'delivered' && !r.delivery_confirmed_at).length,
    confirmed: rows.filter((r) => r.delivery_confirmed_at).length,
  }

  return (
    <div>
      <header className="mb-7">
        <p className="eyebrow mb-2">Fulfilment</p>
        <h1 className="h1">Deliveries</h1>
        <p className="text-sm text-ink-2 mt-2" style={{ maxWidth: '56ch' }}>
          Everything that has left us, shop orders and custom pieces together. Marking one
          delivered emails the customer and asks them to send a photo of how it arrived.
        </p>
      </header>

      <div className="flex gap-2 flex-wrap mb-6" role="group" aria-label="Filter deliveries">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            className="chip"
            aria-pressed={filter === f.key}
            onClick={() => setFilter(f.key)}
          >
            {f.label} ({counts[f.key]})
          </button>
        ))}
      </div>

      <div className="grid lg:grid-cols-12 gap-6">
        {/* ── List ─────────────────────────────────────────────────────── */}
        <div className="lg:col-span-5 card overflow-hidden">
          {loading ? (
            <p className="p-5 text-sm text-ink-3">Loading…</p>
          ) : visible.length === 0 ? (
            <p className="p-5 text-sm text-ink-3">
              {filter === 'awaiting'
                ? 'Nothing waiting on a photo. '
                : 'Nothing here. '}
              {filter !== 'all' && 'Try another filter.'}
            </p>
          ) : (
            <ul className="list-none p-0 m-0" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
              {visible.map((r, i) => {
                const meta = statusMeta(r.status)
                const active = selected?.id === r.id
                const confirmed = Boolean(r.delivery_confirmed_at)
                const awaiting = r.status === 'delivered' && !confirmed

                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => setSelected(r)}
                      aria-current={active}
                      className="w-full text-left px-5 py-4 transition-colors"
                      style={{
                        background: active ? 'var(--surface-2)' : 'transparent',
                        border: 'none',
                        borderBottom: i < visible.length - 1 ? '1px solid var(--line)' : undefined,
                        borderLeft: `2px solid ${active ? 'var(--accent)' : 'transparent'}`,
                      }}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="numeric text-sm font-semibold" style={{ color: 'var(--gold)' }}>
                          {r.order_number}
                        </span>
                        <span className={`badge badge-${meta.tone}`}>{meta.label}</span>
                      </div>

                      <p className="text-sm mt-1.5">
                        {r.customer_name}
                        {r.is_custom && <span className="text-ink-3"> · custom</span>}
                      </p>

                      <p className="meta numeric mt-0.5">
                        {fmt(r.value)} · {r.state || 'no state'}
                        {r.delivery_free ? ' · free' : ''}
                      </p>

                      {confirmed ? (
                        <p className="meta mt-1 flex items-center gap-1.5" style={{ color: 'var(--ok)' }}>
                          <Icon name="check" size={13} />
                          Confirmed {formatDate(r.delivery_confirmed_at)}
                          {r.delivery_photo_path && ' · photo'}
                        </p>
                      ) : awaiting ? (
                        <p className="meta mt-1" style={{ color: 'var(--warn)' }}>
                          Waiting on their photo
                        </p>
                      ) : null}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {/* ── Detail ───────────────────────────────────────────────────── */}
        <div className="lg:col-span-7">
          {!selected ? (
            <div className="card p-10 text-center">
              <Icon name="truck" size={26} className="mx-auto text-ink-3" />
              <p className="text-sm text-ink-3 mt-3">Choose a delivery to see the details.</p>
            </div>
          ) : (
            <div className="card p-6">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
                <div>
                  <p className="eyebrow mb-1">
                    {selected.is_custom ? 'Custom request' : 'Shop order'}
                  </p>
                  <h2
                    className="numeric font-display"
                    style={{ fontSize: '1.5rem', fontWeight: 500, color: 'var(--gold)' }}
                  >
                    {selected.order_number}
                  </h2>
                  <p className="meta mt-1">
                    Placed {formatDate(selected.created_at)}
                    {selected.delivered_at && ` · delivered ${formatDate(selected.delivered_at)}`}
                  </p>
                </div>
                <span className={`badge badge-${statusMeta(selected.status).tone}`}>
                  {statusMeta(selected.status).label}
                </span>
              </div>

              {selected.status === 'shipped' && (
                <div className="well p-5 mb-6">
                  <p className="text-sm text-ink-2 mb-3">
                    Once it is in their hands, mark it delivered — that is what sends the
                    email asking for a photo.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => markDelivered(selected)}
                    disabled={marking}
                  >
                    {marking ? (
                      <Icon name="spinner" size={15} className="animate-spin" />
                    ) : (
                      <Icon name="check" size={15} />
                    )}
                    Mark delivered
                  </button>
                </div>
              )}

              {/* Where it went */}
              <div className="grid sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
                <Detail label="Name" value={selected.customer_name} />
                <Detail label="Phone" value={selected.phone} href={`tel:${selected.phone}`} />
                <Detail label="Email" value={selected.email} href={`mailto:${selected.email}`} />
                {selected.is_gift && <Detail label="Gift for" value={selected.recipient_name} />}
                <Detail
                  label="Delivery"
                  value={
                    selected.delivery_free
                      ? 'Free — Lagos'
                      : 'Outside Lagos — fee agreed separately'
                  }
                />
                <Detail label="State" value={selected.state} />
                <Detail label="Address" value={selected.address} full />
              </div>

              <hr className="hairline my-5" />

              {/* Proof */}
              <p className="label">Proof of delivery</p>

              {!selected.delivery_confirmed_at ? (
                <p className="text-sm text-ink-3">
                  {selected.status === 'delivered'
                    ? 'Nothing back from them yet. They were emailed when this was marked delivered; it is a request, not a requirement.'
                    : 'Not asked for yet — this is sent when the order is marked delivered.'}
                </p>
              ) : (
                <>
                  <p className="text-sm text-ink-2 mb-3">
                    Confirmed {formatDate(selected.delivery_confirmed_at, { hour: 'numeric', minute: '2-digit' })}.
                  </p>

                  {selected.delivery_note && (
                    <div className="well p-4 mb-4">
                      <p className="text-sm">&ldquo;{selected.delivery_note}&rdquo;</p>
                    </div>
                  )}

                  {photoState === 'loading' && (
                    <p className="text-sm text-ink-3 flex items-center gap-2">
                      <Icon name="spinner" size={15} className="animate-spin" />
                      Preparing a secure link…
                    </p>
                  )}

                  {photoState === 'none' && (
                    <p className="text-sm text-ink-3">
                      They sent a note rather than a photo.
                    </p>
                  )}

                  {photoState === 'ready' && photoUrl && (
                    <>
                      <a
                        href={photoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="block frame no-underline"
                        style={{ maxWidth: 320 }}
                      >
                        <img src={photoUrl} alt={`Delivery photo for ${selected.order_number}`} />
                      </a>
                      <p className="help">
                        This link is signed and expires in 60 seconds. Delivery photos are
                        never public — they are taken inside someone&rsquo;s home.
                      </p>
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function Detail({ label, value, href, full = false }) {
  if (!value) return null
  return (
    <div className={full ? 'sm:col-span-2' : undefined}>
      <p className="eyebrow" style={{ fontSize: '0.625rem' }}>
        {label}
      </p>
      {href ? (
        <a href={href} className="link text-sm no-underline break-words">
          {value}
        </a>
      ) : (
        <p className="text-sm break-words">{value}</p>
      )}
    </div>
  )
}
