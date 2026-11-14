/**
 * SEASONS — the sale themes.
 *
 * A season is metadata only. Deliberately NOT colours: every colour lives in
 * index.css as a token override on `html[data-season="…"]`, the same way the
 * light and dark themes work. That is what lets a season repaint the whole
 * shop — buttons, badges, the band, focus rings — without a single component
 * knowing a season exists.
 *
 * `window` is a suggestion, not a rule. The admin panel offers it as "use the
 * usual dates" when you switch a season on; what actually decides whether a
 * season is live is `active` plus the dates stored on the row in Postgres.
 * Months are 1-based, as a human would write them.
 */
export const SEASONS = [
  {
    key: 'none',
    label: 'House style',
    blurb: 'No sale running. The shop looks the way it normally does.',
    badge: null,
    window: null,
  },
  {
    key: 'valentines',
    label: "Valentine's Day",
    blurb: 'Deep red and blush pink. Leans into gifting.',
    badge: 'Valentine’s',
    window: { from: [2, 1], to: [2, 15] },
  },
  {
    key: 'easter',
    label: 'Easter',
    blurb: 'Soft pastels — lilac, mint and butter yellow.',
    badge: 'Easter',
    window: { from: [3, 25], to: [4, 10] },
  },
  {
    key: 'mothersday',
    label: "Mother's Day",
    blurb: 'Warm rose and cream. Gentle rather than loud.',
    badge: 'For Mum',
    window: { from: [5, 1], to: [5, 12] },
  },
  {
    key: 'independence',
    label: 'Nigerian Independence',
    blurb: 'Green and white, for the first of October.',
    badge: 'Independence',
    window: { from: [9, 28], to: [10, 2] },
  },
  {
    key: 'halloween',
    label: 'Halloween',
    blurb: 'Black ground, pumpkin orange. The loudest of the set.',
    badge: 'Halloween',
    window: { from: [10, 20], to: [11, 1] },
  },
  {
    key: 'blackfriday',
    label: 'Black Friday',
    blurb: 'Near-black and hot white, with gold prices. Reads as a deal.',
    badge: 'Black Friday',
    window: { from: [11, 24], to: [12, 1] },
  },
  {
    key: 'christmas',
    label: 'Christmas',
    blurb: 'Fir green, berry red and warm gold.',
    badge: 'Christmas',
    window: { from: [12, 1], to: [12, 26] },
  },
  {
    key: 'newyear',
    label: 'New Year',
    blurb: 'Midnight blue and champagne gold.',
    badge: 'New Year',
    window: { from: [12, 27], to: [1, 6] },
  },
]

export const seasonByKey = (key) => SEASONS.find((s) => s.key === key) ?? SEASONS[0]

export const seasonLabel = (key) => seasonByKey(key).label

/** Every key except 'none' — the ones that actually repaint anything. */
export const SALE_SEASONS = SEASONS.filter((s) => s.key !== 'none')

/**
 * Turn a season's suggested window into concrete ISO dates, anchored on a
 * given year. Windows that straddle the new year (New Year itself) end in the
 * following year, which is why `to` is bumped when it falls before `from`.
 */
export const suggestedDates = (key, now = new Date()) => {
  const season = seasonByKey(key)
  if (!season.window) return null

  const [fromMonth, fromDay] = season.window.from
  const [toMonth, toDay] = season.window.to
  const year = now.getFullYear()

  const from = new Date(Date.UTC(year, fromMonth - 1, fromDay, 0, 0, 0))
  const to = new Date(
    Date.UTC(toMonth < fromMonth ? year + 1 : year, toMonth - 1, toDay, 23, 59, 59)
  )

  return { from: from.toISOString(), to: to.toISOString() }
}

/**
 * Is this sale row live right now?
 *
 * `active` is the switch the admin flips. The dates are an optional fence
 * around it: a row with no dates runs until it is switched off, and a row
 * with dates runs only inside them. Both have to agree, so scheduling
 * Christmas in October cannot make it appear in October.
 *
 * The same rule is enforced in Postgres by active_sale(), so a stale browser
 * tab cannot keep a finished sale on screen.
 */
export const isSaleLive = (sale, now = new Date()) => {
  if (!sale || !sale.active || sale.season === 'none') return false
  const t = now.getTime()
  if (sale.starts_at && t < new Date(sale.starts_at).getTime()) return false
  if (sale.ends_at && t > new Date(sale.ends_at).getTime()) return false
  return true
}
