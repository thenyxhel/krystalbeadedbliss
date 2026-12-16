import { useEffect, useId, useRef, useState } from 'react'
import { CONFIG, isFreeDeliveryState } from '../lib/config'
import {
  fetchSuggestions,
  newSessionToken,
  placesConfigured,
  resolvePlace,
} from '../lib/googlePlaces'
import { useDeliveryFee } from '../lib/useDeliveryFee'
import { fmt } from '../lib/utils'
import Icon from './Icon'

/**
 * Delivery address and state, with Google Places behind them.
 *
 * Used by the shop checkout, the custom builder and the "finish your order"
 * panel on the track page, so all three ask for an address the same way and
 * all three get the state spelled the same — which matters more than it
 * sounds, because the free-delivery rule reads that field.
 *
 * THREE THINGS IT DELIBERATELY DOES
 * ─────────────────────────────────
 * 1. The address box is a plain <textarea> that happens to offer suggestions.
 *    Nigerian addresses routinely include a landmark or a flat number that no
 *    map knows ("behind the blue gate"), so typing must always win over
 *    choosing. Picking a suggestion fills the box; it does not lock it.
 *
 * 2. The state stays editable after a suggestion fills it. Google is usually
 *    right and occasionally is not, and an address nobody can correct is
 *    worse than one nobody can autocomplete.
 *
 * 3. With no API key — or a blocked script, or no network — it renders as two
 *    ordinary fields and says nothing about it. Checkout must not depend on
 *    Google being reachable.
 */
export default function AddressFields({
  address,
  state,
  onAddress,
  onState,
  addressLabel = 'Delivery address',
  stateLabel = 'State',
  addressError,
  stateError,
  showAddressError,
  showStateError,
  onAddressBlur,
  onStateBlur,
  idPrefix = 'addr',
}) {
  const listId = `${useId()}-places`
  const [suggestions, setSuggestions] = useState([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [busy, setBusy] = useState(false)

  const tokenRef = useRef(undefined)
  const boxRef = useRef(null)
  // Guards against an older, slower request overwriting a newer one's results.
  const seqRef = useRef(0)

  const addressId = `${idPrefix}-address`
  const stateId = `${idPrefix}-state`

  // ── Suggestions, debounced ───────────────────────────────────────────────
  // 250ms is long enough that a normal typing speed produces one request per
  // word rather than one per letter, and short enough not to feel laggy.
  useEffect(() => {
    if (!placesConfigured) return
    const query = address?.trim() ?? ''
    if (query.length < 3) {
      setSuggestions([])
      setOpen(false)
      return
    }

    let cancelled = false
    const seq = ++seqRef.current

    const timer = setTimeout(async () => {
      setBusy(true)
      if (!tokenRef.current) tokenRef.current = await newSessionToken()
      const results = await fetchSuggestions(query, tokenRef.current)

      if (cancelled || seq !== seqRef.current) return
      setSuggestions(results.slice(0, 5))
      setOpen(results.length > 0)
      setActive(-1)
      setBusy(false)
    }, 250)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [address])

  // Clicking anywhere else closes the list. Without this it survives a click
  // on the next field and covers it.
  useEffect(() => {
    if (!open) return
    const onDown = (e) => {
      if (!boxRef.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const choose = async (suggestion) => {
    setOpen(false)
    setBusy(true)
    const resolved = await resolvePlace(suggestion)
    setBusy(false)

    // The session ends when a place is chosen; the next search starts a new one.
    tokenRef.current = undefined

    if (!resolved) return
    if (resolved.address) onAddress(resolved.address)
    // Never blank a state the customer has already typed on the strength of a
    // lookup that came back without one.
    if (resolved.state) onState(resolved.state)
  }

  const onKeyDown = (e) => {
    if (!open || suggestions.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => (i + 1) % suggestions.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1))
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault()
      choose(suggestions[active])
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  const free = isFreeDeliveryState(state)
  const { fee: deliveryFee, loaded: feeLoaded } = useDeliveryFee()

  return (
    <>
      <div ref={boxRef} style={{ position: 'relative' }}>
        <label className="label" htmlFor={addressId}>
          {addressLabel}
        </label>

        <textarea
          id={addressId}
          className="field"
          rows={2}
          style={{ resize: 'vertical' }}
          autoComplete="street-address"
          placeholder="House number, street, area"
          value={address}
          onChange={(e) => onAddress(e.target.value)}
          onBlur={onAddressBlur}
          onKeyDown={onKeyDown}
          aria-invalid={showAddressError && !!addressError}
          aria-describedby={showAddressError && addressError ? `${addressId}-error` : undefined}
          // The combobox pattern, so the suggestion list is announced rather
          // than appearing silently under a screen reader.
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        />

        {busy && (
          <span
            className="absolute text-ink-3"
            style={{ right: 10, top: 34 }}
            aria-hidden="true"
          >
            <Icon name="spinner" size={14} className="animate-spin" />
          </span>
        )}

        {open && suggestions.length > 0 && (
          <ul
            id={listId}
            role="listbox"
            className="list-none p-0 m-0 card"
            style={{
              position: 'absolute',
              zIndex: 30,
              left: 0,
              right: 0,
              top: '100%',
              marginTop: 4,
              overflow: 'hidden',
              boxShadow: 'var(--shadow-md)',
            }}
          >
            {suggestions.map((s, i) => {
              const prediction = s.placePrediction
              const main = prediction?.mainText?.toString() ?? prediction?.text?.toString() ?? ''
              const secondary = prediction?.secondaryText?.toString() ?? ''
              return (
                <li key={prediction?.placeId ?? i} role="none">
                  <button
                    type="button"
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    className="w-full text-left px-4 py-2.5"
                    style={{
                      background: i === active ? 'var(--surface-2)' : 'transparent',
                      border: 'none',
                      borderBottom: i < suggestions.length - 1 ? '1px solid var(--line)' : 'none',
                    }}
                    onMouseEnter={() => setActive(i)}
                    // mousedown, not click: the textarea's blur would close the
                    // list before a click ever landed.
                    onMouseDown={(e) => {
                      e.preventDefault()
                      choose(s)
                    }}
                  >
                    <span className="block text-sm">{main}</span>
                    {secondary && <span className="block meta">{secondary}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {showAddressError && addressError ? (
          <p className="error-text mt-1.5" id={`${addressId}-error`}>
            {addressError}
          </p>
        ) : placesConfigured ? (
          <p className="help">
            Start typing and pick your street, then add the flat or landmark yourself.
          </p>
        ) : null}
      </div>

      <div>
        <label className="label" htmlFor={stateId}>
          {stateLabel}
        </label>
        <input
          id={stateId}
          className="field"
          autoComplete="address-level1"
          placeholder="Lagos"
          value={state}
          onChange={(e) => onState(e.target.value)}
          onBlur={onStateBlur}
          aria-invalid={showStateError && !!stateError}
          aria-describedby={showStateError && stateError ? `${stateId}-error` : undefined}
        />

        {showStateError && stateError ? (
          <p className="error-text mt-1.5" id={`${stateId}-error`}>
            {stateError}
          </p>
        ) : (
          // Said here, next to the field that decides it, rather than only in
          // the order summary — this is the moment it changes what someone
          // types.
          <p className="help" style={free ? { color: 'var(--ok)' } : undefined}>
            {/* Until the real fee has been read, name no figure: on a slow phone
                connection the fallback used to show first and then change. */}
            {free
              ? CONFIG.delivery.freeNote
              : feeLoaded
                ? `Delivery outside ${CONFIG.delivery.freeState} is ${fmt(deliveryFee)}.`
                : `Delivery outside ${CONFIG.delivery.freeState} is a flat fee.`}
          </p>
        )}
      </div>
    </>
  )
}
