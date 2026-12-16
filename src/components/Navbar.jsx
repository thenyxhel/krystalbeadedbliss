import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useTheme } from '../context/ThemeContext'
import { useCart } from '../context/CartContext'
import Brand from './Brand'
import Icon from './Icon'

const LINKS = [
  { to: '/shop', label: 'Shop' },
  { to: '/custom', label: 'Design yours' },
  { to: '/track', label: 'Track order' },
]

export default function Navbar() {
  const { theme, toggle } = useTheme()
  const { count } = useCart()
  const [menuOpen, setMenuOpen] = useState(false)
  const { pathname } = useLocation()
  const menuButtonRef = useRef(null)
  const panelRef = useRef(null)

  // Close on navigation.
  useEffect(() => setMenuOpen(false), [pathname])

  // Close when the screen grows past the phone layout (a tablet turned
  // sideways), so the scroll lock is not left on with no menu showing.
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 768px)')
    const onChange = (e) => e.matches && setMenuOpen(false)
    wide.addEventListener?.('change', onChange)
    return () => wide.removeEventListener?.('change', onChange)
  }, [])

  const closeMenu = () => {
    setMenuOpen(false)
    menuButtonRef.current?.focus()
  }

  // Escape closes, focus returns to the button that opened it, and the page
  // behind the panel stops scrolling. All three are table stakes for a dialog
  // and all three were missing.
  useEffect(() => {
    if (!menuOpen) return

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setMenuOpen(false)
        menuButtonRef.current?.focus()
      }
    }
    // Lock both <html> and <body>. Phones scroll the root element, so
    // locking only <body> let the page slide around behind the menu.
    const root = document.documentElement
    const prevBody = document.body.style.overflow
    const prevRoot = root.style.overflow
    document.body.style.overflow = 'hidden'
    root.style.overflow = 'hidden'
    document.addEventListener('keydown', onKeyDown)
    panelRef.current?.querySelector('nav a')?.focus()

    return () => {
      document.body.style.overflow = prevBody
      root.style.overflow = prevRoot
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  return (
    <>
      <header
        className="sticky top-0 z-50 no-print"
        style={{
          background: 'var(--bg)',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <div className="page flex items-center justify-between" style={{ height: 68 }}>
          <Brand />

          <nav aria-label="Main" className="hidden md:flex items-center gap-8">
            {LINKS.map((l) => (
              <NavLink key={l.to} to={l.to} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                {l.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-0.5 sm:gap-1.5 flex-shrink-0">
            <button
              type="button"
              onClick={toggle}
              className="btn btn-ghost btn-sm nav-icon-btn"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
            </button>

            <Link
              to="/cart"
              className="btn btn-ghost btn-sm nav-icon-btn no-underline relative"
              aria-label={count > 0 ? `Cart, ${count} item${count === 1 ? '' : 's'}` : 'Cart, empty'}
            >
              <Icon name="cart" size={18} />
              {count > 0 && (
                // The count sits on the corner of the icon instead of beside it.
                // Beside it, the button grew wider whenever the cart had
                // something in it, and on a phone that pushed the sun icon
                // into the shop name.
                <span
                  className="numeric absolute pointer-events-none"
                  aria-hidden="true"
                  style={{
                    top: 3,
                    right: 1,
                    background: 'var(--accent)',
                    color: '#fff',
                    borderRadius: 99,
                    fontSize: 10,
                    fontWeight: 700,
                    lineHeight: '16px',
                    height: 16,
                    padding: '0 4px',
                    minWidth: 16,
                    textAlign: 'center',
                    boxShadow: '0 0 0 2px var(--bg)',
                  }}
                >
                  {count}
                </span>
              )}
            </Link>

            <button
              ref={menuButtonRef}
              type="button"
              className="btn btn-ghost btn-sm nav-icon-btn md:hidden"
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            >
              <Icon name={menuOpen ? 'close' : 'menu'} size={20} />
            </button>
          </div>
        </div>
      </header>

      {/* The menu covers the whole screen, with its own copy of the header
          row on top. It used to open underneath the header, so a sale banner
          above the header pushed it down, left a strip of page showing, and
          moved again as soon as the page behind it scrolled. Covering
          everything means it looks the same with or without a banner. */}
      {menuOpen && (
        <div
          id="mobile-menu"
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
          className="md:hidden fixed inset-0 z-[60] animate-fade flex flex-col no-print"
          style={{ background: 'var(--bg)', overscrollBehavior: 'contain' }}
          onClick={(e) => {
            // A link to the page you are already on does not change the
            // path, so the effect above never fired and the menu stayed open.
            if (e.target.closest('a')) setMenuOpen(false)
          }}
        >
          <div
            className="page w-full flex items-center justify-between flex-shrink-0"
            style={{ height: 68, borderBottom: '1px solid var(--line)' }}
          >
            <Brand />
            <button
              type="button"
              className="btn btn-ghost btn-sm nav-icon-btn flex-shrink-0"
              onClick={closeMenu}
              aria-label="Close menu"
            >
              <Icon name="close" size={20} />
            </button>
          </div>

          <nav
            className="page w-full flex-1 overflow-y-auto flex flex-col py-4"
            style={{ overscrollBehavior: 'contain' }}
            aria-label="Mobile"
          >
            {LINKS.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                className="h2 no-underline py-4 flex items-center justify-between"
                style={{ borderBottom: '1px solid var(--line)', color: 'var(--ink)' }}
              >
                {l.label}
                <Icon name="arrowRight" size={20} className="text-ink-3" />
              </NavLink>
            ))}
            <Link
              to="/cart"
              className="h2 no-underline py-4 flex items-center justify-between"
              style={{ color: 'var(--ink)' }}
            >
              <span>
                Cart {count > 0 && <span className="numeric text-accent">({count})</span>}
              </span>
              <Icon name="arrowRight" size={20} className="text-ink-3" />
            </Link>
          </nav>
        </div>
      )}
    </>
  )
}
