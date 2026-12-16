import { Link } from 'react-router-dom'
import { useSale } from '../context/SaleContext'
import Icon from './Icon'

/**
 * The strip at the top of the shop while a sale is running.
 *
 * It reuses the existing .band class rather than inventing a colour, so the
 * season's own --band tokens paint it — black for Halloween, fir green for
 * Christmas — without this file knowing any of that.
 *
 * It renders nothing at all when no sale is live, which is the normal state.
 * A banner that is always there stops being read.
 */
export default function SaleBanner() {
  const { sale, season } = useSale()
  if (!sale) return null

  // A season with no headline written yet falls back to its own name, so an
  // admin who switches one on in a hurry still gets something coherent rather
  // than an empty bar.
  const headline = sale.headline?.trim() || `${season?.label ?? 'Sale'} at Krystal Beaded Bliss`
  const subhead = sale.subhead?.trim() || null

  return (
    <div className="band no-print">
      <div className="page flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 py-2 sm:py-2.5 text-center leading-snug">
        <p className="text-[0.8125rem] sm:text-sm font-semibold">{headline}</p>
        {subhead && <p className="band-muted text-[0.8125rem] sm:text-sm">{subhead}</p>}
        <Link
          to="/shop"
          className="text-[0.8125rem] sm:text-sm font-semibold no-underline inline-flex items-center gap-1"
          style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 3 }}
        >
          Shop it
          <Icon name="arrowRight" size={14} />
        </Link>
      </div>
    </div>
  )
}
