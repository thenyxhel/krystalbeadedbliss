import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { SALE_SEASONS, seasonByKey, suggestedDates, isSaleLive } from '../../lib/seasons'
import { formatDate, friendlyError } from '../../lib/utils'
import { useToast } from '../../components/Toast'
import Icon from '../../components/Icon'

/** <input type="datetime-local"> wants `YYYY-MM-DDTHH:mm` in LOCAL time. */
const toLocalInput = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * Back the other way. `new Date('2026-10-20T00:00')` is parsed as local time,
 * which is what we want — the shopkeeper types Lagos time and means it.
 */
const fromLocalInput = (value) => {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

export default function AdminSales() {
  const { toast } = useToast()

  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(null)
  const [drafts, setDrafts] = useState({})
  // The season being previewed, or null. Styling only — nothing is saved.
  const [preview, setPreview] = useState(null)

  const load = async () => {
    setLoading(true)
    const { data, error } = await supabase.from('sales').select('*')
    if (error) toast(friendlyError(error, 'Could not load the sales.'), 'bad')
    setRows(data ?? [])
    setDrafts({})
    setLoading(false)
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * Preview paints the admin panel in the season's colours by setting the same
   * `data-season` attribute the storefront uses — so what you see here is
   * literally what the shop would look like, not an approximation of it.
   *
   * The cleanup is the important half: leaving the attribute behind would
   * strand the panel in Halloween colours after navigating away.
   */
  useEffect(() => {
    const root = document.documentElement
    const original = root.getAttribute('data-season')

    if (preview) root.setAttribute('data-season', preview)
    else if (original && !preview) root.removeAttribute('data-season')

    return () => {
      if (original) root.setAttribute('data-season', original)
      else root.removeAttribute('data-season')
    }
  }, [preview])

  const row = (season) => rows.find((r) => r.season === season)

  /** The edited value if it has been touched, otherwise what is stored. */
  const field = (season, key) => {
    const draft = drafts[season]
    if (draft && key in draft) return draft[key]
    const stored = row(season)?.[key]
    if (key === 'starts_at' || key === 'ends_at') return toLocalInput(stored)
    return stored ?? ''
  }

  const edit = (season, key, value) =>
    setDrafts((d) => ({ ...d, [season]: { ...d[season], [key]: value } }))

  const dirty = (season) => Boolean(drafts[season] && Object.keys(drafts[season]).length)

  const save = async (season) => {
    const draft = drafts[season]
    if (!draft) return

    const patch = {}
    if ('headline' in draft) patch.headline = draft.headline.trim() || null
    if ('subhead' in draft) patch.subhead = draft.subhead.trim() || null
    if ('starts_at' in draft) patch.starts_at = fromLocalInput(draft.starts_at)
    if ('ends_at' in draft) patch.ends_at = fromLocalInput(draft.ends_at)

    // Checked here so the message names the problem, rather than surfacing the
    // sales_window_check violation from Postgres.
    if (patch.starts_at && patch.ends_at && patch.ends_at <= patch.starts_at) {
      toast('The end date has to come after the start date.', 'bad')
      return
    }

    setBusy(season)
    const { error } = await supabase.from('sales').update(patch).eq('season', season)
    setBusy(null)

    if (error) {
      toast(friendlyError(error, 'Could not save that.'), 'bad')
      return
    }
    toast(`${seasonByKey(season).label} saved.`)
    load()
  }

  const activate = async (season) => {
    setBusy(season ?? 'none')
    const { error } = await supabase.rpc('set_active_sale', { p_season: season })
    setBusy(null)

    if (error) {
      toast(friendlyError(error, 'Could not switch that on.'), 'bad')
      return
    }
    toast(season ? `${seasonByKey(season).label} is on.` : 'Back to the house style.')
    load()
  }

  const useUsualDates = (season) => {
    const dates = suggestedDates(season)
    if (!dates) return
    edit(season, 'starts_at', toLocalInput(dates.from))
    edit(season, 'ends_at', toLocalInput(dates.to))
  }

  const activeRow = rows.find((r) => r.active)
  const liveRow = rows.find((r) => isSaleLive(r))

  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        <div className="skeleton" style={{ height: 28, width: '40%' }} />
        <div className="skeleton" style={{ height: 240 }} />
      </div>
    )
  }

  return (
    <div>
      <header className="mb-7">
        <p className="eyebrow mb-2">Seasons</p>
        <h1 className="h1">Sales</h1>
        <p className="text-sm text-ink-2 mt-2" style={{ maxWidth: '58ch' }}>
          Switching a season on repaints the whole shop in its colours and puts a banner
          at the top. It does <strong>not</strong> change a single price — discounts are
          set by hand, per piece, on the Products page.
        </p>
      </header>

      {/* ── What is happening right now ──────────────────────────────────── */}
      <div className="card p-5 mb-7">
        <p className="eyebrow mb-2">Running now</p>
        {!activeRow ? (
          <p className="text-sm text-ink-2">
            Nothing. The shop is in its house style.
          </p>
        ) : liveRow ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="badge badge-accent">{seasonByKey(activeRow.season).label}</span>
            <p className="text-sm text-ink-2">
              {activeRow.ends_at
                ? `Live until ${formatDate(activeRow.ends_at, { hour: 'numeric', minute: '2-digit' })}.`
                : 'Live until you switch it off.'}
            </p>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => activate(null)}
              disabled={busy !== null}
            >
              End the sale
            </button>
          </div>
        ) : (
          // Switched on but outside its window. Worth saying plainly, because
          // from the shop it looks identical to nothing being on at all.
          <div className="flex flex-wrap items-center gap-3">
            <span className="badge badge-warn">{seasonByKey(activeRow.season).label} — scheduled</span>
            <p className="text-sm text-ink-2">
              Switched on, but {activeRow.starts_at && new Date(activeRow.starts_at) > new Date()
                ? `it does not start until ${formatDate(activeRow.starts_at, { hour: 'numeric', minute: '2-digit' })}`
                : 'its end date has passed'}
              , so customers see the house style.
            </p>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => activate(null)}
              disabled={busy !== null}
            >
              Switch it off
            </button>
          </div>
        )}

        {preview && (
          <div
            className="flex flex-wrap items-center gap-3 mt-4 pt-4"
            style={{ borderTop: '1px solid var(--line)' }}
          >
            <span className="badge badge-muted">Previewing {seasonByKey(preview).label}</span>
            <p className="text-sm text-ink-2">
              Only you can see this, and only on this page. Nothing has been saved.
            </p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreview(null)}>
              Stop previewing
            </button>
          </div>
        )}
      </div>

      {/* ── The seasons ──────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-4">
        {SALE_SEASONS.map((season) => {
          const stored = row(season.key)
          const isActive = Boolean(stored?.active)
          const isLive = isSaleLive(stored)
          const working = busy === season.key

          return (
            <section
              key={season.key}
              className="card p-5"
              style={{
                borderColor: isActive ? 'var(--accent)' : undefined,
                borderWidth: isActive ? 2 : undefined,
              }}
            >
              <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="h3">{season.label}</h2>
                    {isLive && <span className="badge badge-ok">Live</span>}
                    {isActive && !isLive && <span className="badge badge-warn">Scheduled</span>}
                  </div>
                  <p className="help m-0 mt-1">{season.blurb}</p>
                </div>

                <div className="flex gap-2 flex-wrap">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setPreview(preview === season.key ? null : season.key)}
                  >
                    <Icon name="eye" size={15} />
                    {preview === season.key ? 'Stop preview' : 'Preview'}
                  </button>

                  {isActive ? (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => activate(null)}
                      disabled={busy !== null}
                    >
                      Switch off
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => activate(season.key)}
                      disabled={busy !== null}
                    >
                      {working ? <Icon name="spinner" size={15} className="animate-spin" /> : 'Switch on'}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-4">
                <div>
                  <label className="label" htmlFor={`${season.key}-headline`}>
                    Banner headline
                  </label>
                  <input
                    id={`${season.key}-headline`}
                    className="field"
                    maxLength={120}
                    placeholder={`${season.label} at Krystal Beaded Bliss`}
                    value={field(season.key, 'headline')}
                    onChange={(e) => edit(season.key, 'headline', e.target.value)}
                  />
                  <p className="help">
                    Shown to everyone, at the top of every page. Say what is actually on
                    offer — the season&rsquo;s name alone tells a shopper nothing.
                  </p>
                </div>

                <div>
                  <label className="label" htmlFor={`${season.key}-subhead`}>
                    Second line (optional)
                  </label>
                  <input
                    id={`${season.key}-subhead`}
                    className="field"
                    maxLength={160}
                    placeholder="Selected pieces reduced until Sunday"
                    value={field(season.key, 'subhead')}
                    onChange={(e) => edit(season.key, 'subhead', e.target.value)}
                  />
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="label" htmlFor={`${season.key}-start`}>
                      Starts (optional)
                    </label>
                    <input
                      id={`${season.key}-start`}
                      type="datetime-local"
                      className="field"
                      value={field(season.key, 'starts_at')}
                      onChange={(e) => edit(season.key, 'starts_at', e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor={`${season.key}-end`}>
                      Ends (optional)
                    </label>
                    <input
                      id={`${season.key}-end`}
                      type="datetime-local"
                      className="field"
                      value={field(season.key, 'ends_at')}
                      onChange={(e) => edit(season.key, 'ends_at', e.target.value)}
                    />
                  </div>
                </div>

                <p className="help m-0">
                  Leave both blank and the season runs from the moment you switch it on
                  until you switch it off. Fill them in and it only shows inside that
                  window, so you can set Christmas up in November and forget about it.
                </p>

                <div className="flex flex-wrap gap-2 items-center">
                  {season.window && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => useUsualDates(season.key)}
                    >
                      <Icon name="calendar" size={15} />
                      Use the usual dates
                    </button>
                  )}

                  {(field(season.key, 'starts_at') || field(season.key, 'ends_at')) && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm text-ink-3"
                      onClick={() => {
                        edit(season.key, 'starts_at', '')
                        edit(season.key, 'ends_at', '')
                      }}
                    >
                      Clear the dates
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ marginLeft: 'auto' }}
                    onClick={() => save(season.key)}
                    disabled={!dirty(season.key) || busy !== null}
                  >
                    {working ? 'Saving…' : dirty(season.key) ? 'Save changes' : 'Saved'}
                  </button>
                </div>
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
