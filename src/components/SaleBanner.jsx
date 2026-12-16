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

  // One link, one short paragraph. On a phone the headline, the subhead and
  // "Shop it" used to stack into four centred lines that pushed the whole
  // header down; run together they take two.
  return (
    <div className="band no-print">
      <Link
        to="/shop"
        className="page block py-2 sm:py-2.5 text-center no-underline text-[0.8125rem] sm:text-sm leading-snug"
        style={{ color: 'inherit' }}
      >
        <span className="font-semibold">{headline}</span>
        {subhead && <span className="band-muted"> · {subhead}</span>}{' '}
        <span className="font-semibold whitespace-nowrap" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>
          Shop it
          <Icon name="arrowRight" size={14} className="inline-block align-[-2px] ml-1" />
        </span>
      </Link>
    </div>
  )
}
