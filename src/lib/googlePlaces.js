import { CONFIG } from './config'

/**
 * Google Places, loaded on demand and at most once.
 *
 * WHY A SINGLETON PROMISE
 * ───────────────────────
 * Three pages use the address fields, and React in StrictMode mounts every
 * effect twice in development. Without this, each of those would inject
 * another copy of the loader script and Google would warn (and eventually
 * misbehave) about being included more than once. Every caller awaits the
 * same promise instead, and the script tag is written exactly once per page
 * load.
 *
 * WHY IT RESOLVES TO null INSTEAD OF THROWING
 * ───────────────────────────────────────────
 * Address autocomplete is a convenience. A missing API key, an ad blocker, a
 * flaky network or a Google outage must never be the reason somebody cannot
 * check out — the fields fall back to plain text boxes and the order goes
 * through exactly as before. So "unavailable" is a value here, not an error.
 */

let loader = null

const BOOTSTRAP_ID = 'google-maps-bootstrap'

export function loadPlaces() {
  if (loader) return loader

  loader = new Promise((resolve) => {
    if (typeof window === 'undefined') return resolve(null)

    // Already loaded by something else on the page.
    if (window.google?.maps?.importLibrary) {
      window.google.maps
        .importLibrary('places')
        .then(resolve)
        .catch(() => resolve(null))
      return
    }

    const key = CONFIG.googleMapsKey
    if (!key) return resolve(null)

    if (document.getElementById(BOOTSTRAP_ID)) {
      // A previous call is mid-flight; wait for it rather than adding another.
      const started = Date.now()
      const poll = setInterval(() => {
        if (window.google?.maps?.importLibrary) {
          clearInterval(poll)
          window.google.maps
            .importLibrary('places')
            .then(resolve)
            .catch(() => resolve(null))
        } else if (Date.now() - started > 10000) {
          clearInterval(poll)
          resolve(null)
        }
      }, 120)
      return
    }

    const script = document.createElement('script')
    script.id = BOOTSTRAP_ID
    script.async = true
    // `loading=async` is what stops Google logging a performance warning, and
    // v=weekly keeps us on the API that has the Autocomplete Data classes.
    script.src =
      `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}` +
      '&libraries=places&v=weekly&loading=async'

    script.onload = () => {
      window.google?.maps
        ?.importLibrary('places')
        .then(resolve)
        .catch(() => resolve(null))
    }
    // Blocked, offline, bad key — all the same from here: no autocomplete.
    script.onerror = () => resolve(null)

    document.head.appendChild(script)
  })

  return loader
}

/**
 * Suggestions for what has been typed so far.
 *
 * Scoped to Nigeria, because every address this shop ships to is one and an
 * unscoped search offers a street in Ohio before the one two roads away.
 *
 * `sessionToken` groups the keystrokes of a single search with the place
 * lookup that follows, which is how Google bills an autocomplete as one
 * request instead of one per character. Passing it is the difference between
 * a few naira and a surprise invoice.
 */
export async function fetchSuggestions(input, sessionToken) {
  const places = await loadPlaces()
  if (!places?.AutocompleteSuggestion || !input?.trim()) return []

  try {
    const { suggestions } = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
      input,
      sessionToken,
      includedRegionCodes: ['ng'],
      language: 'en',
      region: 'ng',
    })
    return suggestions ?? []
  } catch (error) {
    console.error('[KBB] places autocomplete:', error)
    return []
  }
}

/** A fresh session token. One per search, discarded once a place is chosen. */
export async function newSessionToken() {
  const places = await loadPlaces()
  if (!places?.AutocompleteSessionToken) return undefined
  return new places.AutocompleteSessionToken()
}

/**
 * Turn a chosen suggestion into the two things the order actually needs:
 * a full street address and a state.
 *
 * The state is read from administrativeAreaLevel1, which is what Google calls
 * "Lagos" / "Oyo" / "FCT". That field is what the free-delivery rule keys on,
 * so it is worth having straight from Google rather than typed.
 */
export async function resolvePlace(suggestion) {
  try {
    const place = suggestion.placePrediction.toPlace()
    await place.fetchFields({ fields: ['formattedAddress', 'addressComponents'] })

    const components = place.addressComponents ?? []
    const find = (type) =>
      components.find((c) => (c.types ?? []).includes(type))?.longText ?? null

    // Abuja comes back as "Federal Capital Territory"; everything else is the
    // state name on its own. Neither needs the word "State" appended.
    const state = find('administrative_area_level_1')

    return {
      address: place.formattedAddress ?? suggestion.placePrediction.text?.toString() ?? '',
      state: state ?? '',
    }
  } catch (error) {
    console.error('[KBB] places details:', error)
    return null
  }
}

/** True when autocomplete can actually be offered. */
export const placesConfigured = Boolean(CONFIG.googleMapsKey)
