import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { CONFIG, isFreeDeliveryState } from './config'

/**
 * The flat delivery fee charged outside Lagos, read from the one row that
 * decides it.
 *
 * WHY THIS IS NOT A CONSTANT
 * ──────────────────────────
 * place_order() reads custom_config.delivery_fee when it prices an order, so
 * that row is what actually gets charged. If the browser carried its own copy
 * of the number, an admin raising the fee would leave every open tab quoting
 * the old one — and a customer who is shown ₦2,000 and billed ₦2,500 has been
 * misled, even by accident. Reading the same row the server reads means the
 * quote and the charge cannot disagree.
 *
 * The fetch is cached at module level: the fee is one small integer that the
 * checkout, the builder and the cart all want, and there is no reason for
 * three requests. A failure is not an error state — delivery is quoted again
 * on the server regardless, so a missed read falls back to CONFIG and the
 * customer still sees a sensible figure.
 */

/** Shared across every caller, so the row is fetched at most once per load. */
let cached = null

const fetchFee = () => {
  if (cached) return cached

  cached = supabase
    .from('custom_config')
    .select('delivery_fee')
    .limit(1)
    .maybeSingle()
    .then(({ data, error }) => {
      if (error) throw error
      const fee = Number(data?.delivery_fee)
      return Number.isFinite(fee) && fee >= 0 ? fee : CONFIG.delivery.fallbackFee
    })
    .catch((err) => {
      console.error('[KBB] delivery fee:', err)
      // Deliberately not re-thrown. Nothing on the page should break because
      // one integer could not be read.
      return CONFIG.delivery.fallbackFee
    })

  return cached
}

/**
 * @returns {{ fee: number, loaded: boolean }} `fee` is usable immediately —
 *   it starts at the configured fallback and settles to the real value.
 */
export function useDeliveryFee() {
  const [fee, setFee] = useState(CONFIG.delivery.fallbackFee)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchFee().then((value) => {
      if (cancelled) return
      setFee(value)
      setLoaded(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

  return { fee, loaded }
}

/**
 * What delivery costs for a given state. One place decides this, so the cart,
 * the checkout summary, the builder and the emails cannot drift apart on it.
 */
export const deliveryCostFor = (state, fee) => (isFreeDeliveryState(state) ? 0 : fee)
