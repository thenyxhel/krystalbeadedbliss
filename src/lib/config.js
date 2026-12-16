const env = import.meta.env

export const CONFIG = {
  name:    'Krystal Beaded Bliss',
  tagline: 'Hand-strung in Lagos',
  city:    'Lagos, Nigeria',

  whatsapp: env.VITE_WHATSAPP_NUMBER,
  instagram: env.VITE_INSTAGRAM_URL || null,

  // Google Places. Optional: with no key the address fields fall back to
  // plain text inputs, so checkout never depends on a third party being up.
  googleMapsKey: env.VITE_GOOGLE_MAPS_API_KEY || null,

  bank: {
    name:          env.VITE_BANK_NAME,
    accountName:   env.VITE_BANK_ACCOUNT_NAME,
    accountNumber: env.VITE_BANK_ACCOUNT_NUMBER,
  },

  sisterStore: {
    name: 'The Sweet Soirée',
    url:  env.VITE_SWEET_SOIREE_URL || 'https://thesweetsoiree.vercel.app',
  },

  // Delivery. Free in Lagos, a flat fee everywhere else.
  //
  // `fallbackFee` is only that -- a fallback. The real figure lives in
  // custom_config.delivery_fee in Postgres, which is what place_order()
  // charges and what useDeliveryFee() reads for display. This number is used
  // only if that read has not finished or fails, so a slow network shows a
  // plausible fee rather than a blank. If the two ever disagree, the database
  // wins, because the database is what takes the money.
  delivery: {
    freeState:   'Lagos',
    fallbackFee: 2000,
    freeNote:    'Free delivery anywhere in Lagos.',
    elsewhere:   'Outside Lagos, delivery is a flat fee added at checkout.',
  },

  // Two independent axes, both shared by the shop, the admin panel and the
  // builder. The database CHECK constraints must stay in step with these.

  // What the piece is.
  categories: [
    { key: 'bracelet', label: 'Bracelets',  singular: 'Bracelet' },
    { key: 'necklace', label: 'Necklaces',  singular: 'Necklace' },
    { key: 'set',      label: 'Sets',       singular: 'Set' },
    { key: 'watch',    label: 'Watches',    singular: 'Watch' },
    { key: 'keychain', label: 'Keychains',  singular: 'Keychain' },
    { key: 'bagcharm', label: 'Bag charms', singular: 'Bag charm' },
    { key: 'earrings', label: 'Earrings',   singular: 'Earrings' },
    { key: 'others',   label: 'Others',     singular: 'Other piece' },
  ],

  // How it is made. Bracelets and necklaces are one or the other; keychains
  // and bag charms routinely combine the two, so 'both' is a real option.
  styles: [
    { key: 'beaded', label: 'Beaded' },
    { key: 'chains', label: 'Chains' },
    { key: 'both',   label: 'Beaded + chains' },
  ],

  orderStatuses: ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'],
}

/**
 * Two separate questions, deliberately kept apart.
 *
 * They used to be the same list, which meant "this piece has no beaded/chains
 * style" and "this piece cannot be designed in the builder" could not be said
 * independently. Earrings are exactly that case: you can still design a pair,
 * but asking whether they are beaded or chains is not a question anyone needs
 * answered — the bead and charm steps already say everything.
 */

// Pieces with no beaded/chains axis. 'others' is a catch-all, so the question
// is meaningless there too.
export const NO_STYLE_CATEGORIES = ['watch', 'earrings', 'others']

// Pieces that cannot be made to order. Watches are bought as they are, and
// 'others' is a shelf for one-offs rather than something to configure.
export const NO_CUSTOM_CATEGORIES = ['watch', 'others']

export const hasStyle = (category) => !NO_STYLE_CATEGORIES.includes(category)
export const isCustomisable = (category) => !NO_CUSTOM_CATEGORIES.includes(category)

export const customCategories = CONFIG.categories.filter((c) => isCustomisable(c.key))

export const categoryLabel = (key) =>
  CONFIG.categories.find((c) => c.key === key)?.singular ?? key

export const styleLabel = (key) =>
  CONFIG.styles.find((s) => s.key === key)?.label ?? key

export const whatsappLink = (message) => {
  if (!CONFIG.whatsapp) return null
  let digits = String(CONFIG.whatsapp).replace(/\D/g, '')
  // wa.me only understands the international form. A Nigerian number typed
  // the local way (0916 644 1973) opened WhatsApp's "invalid number" screen,
  // so the leading 0 becomes 234.
  if (digits.length === 11 && digits.startsWith('0')) digits = `234${digits.slice(1)}`
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
}

/** True when the bank block is fully configured — checkout depends on it. */
export const bankConfigured = Boolean(
  CONFIG.bank.name && CONFIG.bank.accountName && CONFIG.bank.accountNumber
)

/** Lagos, however it was typed. Delivery is free there and nowhere else. */
export const isFreeDeliveryState = (state) =>
  /lagos/i.test(String(state ?? '').trim())
