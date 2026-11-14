import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { seasonByKey } from '../lib/seasons'

const SaleCtx = createContext(null)

/**
 * The running sale, if there is one.
 *
 * HOW A SEASON REPAINTS THE SHOP
 * ──────────────────────────────
 * It sets one attribute: `data-season` on <html>. Everything else follows
 * from CSS — index.css redefines the colour tokens under
 * `html[data-season="halloween"]`, and because every button, badge, chip,
 * price and focus ring already reads those tokens, they all change at once.
 * No component imports a season, and no component has a special case for one.
 *
 * WHY THE DATES ARE CHECKED IN POSTGRES
 * ─────────────────────────────────────
 * active_sale() returns a row only when the sale is switched on AND inside
 * its window. Deciding that here instead would mean a tab left open overnight
 * kept yesterday's sale on screen, and a phone with the wrong clock saw a
 * sale that had not started. The row this gets back is, by construction,
 * live right now.
 *
 * WHAT IT DOES NOT DO
 * ───────────────────
 * It does not touch prices. Discounts are typed in by hand against individual
 * products; a season is styling and copy. That separation is deliberate —
 * switching Halloween on must not be able to reprice the catalogue.
 */
export function SaleProvider({ children }) {
  const [sale, setSale] = useState(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let cancelled = false

    supabase
      .rpc('active_sale')
      .then(({ data, error }) => {
        if (cancelled) return
        // A shop that cannot reach the database should still look like itself
        // rather than showing an error about bunting.
        if (error) console.error('[KBB] active_sale:', error)
        const row = Array.isArray(data) ? data[0] : data
        setSale(row ?? null)
        setLoaded(true)
      })

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    if (sale?.season) root.setAttribute('data-season', sale.season)
    else root.removeAttribute('data-season')

    // Leaving the attribute behind on unmount would strand the theme if the
    // provider is ever remounted without a sale.
    return () => root.removeAttribute('data-season')
  }, [sale?.season])

  const value = useMemo(
    () => ({
      sale,
      loaded,
      season: sale ? seasonByKey(sale.season) : null,
      /** True while a sale is running — the one thing most callers need. */
      live: Boolean(sale),
    }),
    [sale, loaded]
  )

  return <SaleCtx.Provider value={value}>{children}</SaleCtx.Provider>
}

export const useSale = () => {
  const ctx = useContext(SaleCtx)
  if (!ctx) throw new Error('useSale must be used inside <SaleProvider>')
  return ctx
}
