# Mobile fixes (December 2026)

A sweep of every customer page at phone widths (360, 390 and 414 px wide),
with the Christmas sale banner on and off, in dark and light theme, opening
every menu and walking through shop, product, cart, checkout (up to the
payment step, no order placed), the custom builder and the forms.

Nothing about the look on tablets or laptops was meant to change: every fix
is either limited to small screens with a breakpoint, or only affects a
layout that was already breaking.

Screenshots of the main ones (before is the live site, after is the preview
of this branch) are listed at the end.

---

## Header and phone menu

| Problem on phones | Fix | Files |
|---|---|---|
| **Menu looked scattered while the sale was on.** The menu dropped down under the header, but the sale banner pushed the header lower, so the panel started in the wrong place, the first link sat under the header and the page showed through around it. | The menu is now a full-screen sheet with its own top row (logo and a close button), so the banner can no longer push it around. It locks the page behind it so it does not scroll, closes when you tap a link, and closes itself if the screen becomes wide enough for the desktop links. | `src/components/Navbar.jsx` |
| **Links were bunched in a narrow column.** | Links run full width as large rows with an arrow, easy to hit with a thumb. | `src/components/Navbar.jsx` |
| **Header got crowded once something was in the cart.** The cart count sat beside the cart icon and made that button wider, which pushed the theme button into the shop name on 360 and 390 px phones. | The count is now a small badge on the corner of the cart icon, so the button keeps its size whatever the count. | `src/components/Navbar.jsx` |
| **Header too tight on small phones** even with an empty cart. | Header buttons are a steady 40 by 40 px with tighter gaps. Below 390 px the logo, name and tagline shrink a little; below 350 px the tagline steps aside. | `src/components/Brand.jsx`, `src/components/Navbar.jsx`, `src/index.css` |

## Sale banner

| Problem on phones | Fix | Files |
|---|---|---|
| **Banner took four lines** at the top of every page and only the small "Shop it" text was tappable. | Smaller text and padding on phones, and the whole strip is now one link to the shop. With the current Christmas wording it is three lines at 360 px and two at 390 and 414 px. A shorter subhead in the admin sale settings would trim it further. | `src/components/SaleBanner.jsx` |

## Footer

| Problem on phones | Fix | Files |
|---|---|---|
| **Footer was one long left-aligned column**, with each link on its own line, so it ran on for several screens. | On phones the footer is one centred column. The Shop and Help links sit in short wrapping rows, and WhatsApp is a clear button. From 1024 px up it is the four columns as before. | `src/components/Footer.jsx` |
| **WhatsApp link did not work.** The number was written with its leading 0 (`wa.me/0916…`), which WhatsApp does not accept, so the footer and every other WhatsApp button opened an error. | Nigerian numbers starting with 0 are turned into the international form (`wa.me/234916…`) when the link is built. The number stored in settings does not need to change. | `src/lib/config.js` |

## Home

| Problem on phones | Fix | Files |
|---|---|---|
| **Grids too loose.** Two narrow columns with 24 px gaps wasted a big share of a 360 px screen. | 16 px gaps on phones, 24 px from 640 px up. Sections and category tiles are a little less padded on phones. | `src/pages/HomePage.jsx` |
| **Reassurance icons could be squashed** to a sliver next to long text. | Icons keep their size whatever style they are given. | `src/components/Icon.jsx` |

## Shop

| Problem on phones | Fix | Files |
|---|---|---|
| **Filters were a wall of chips**, five or six rows before any product showed. | Each row of chips is one line you swipe sideways, running to the screen edge so it is clear there is more. From 640 px up they wrap as before. | `src/pages/ShopPage.jsx`, `src/index.css` |
| **Product card price row overflowed.** Price, old price and the Add button were squeezed onto one line in a card about 150 px wide. | On phones the price sits on its own line with the Add button full width under it. Product names are a touch smaller on phones. | `src/components/ProductCard.jsx`, `src/index.css` |

## Product page

| Problem on phones | Fix | Files |
|---|---|---|
| **Breadcrumb broke onto a second line** with long product names, leaving the name hanging on its own. | The breadcrumb stays on one line and the product name is cut off with "…". | `src/pages/ProductPage.jsx` |
| **Long product names took four or five lines** in very large type. | A slightly smaller heading on phones (28 px); from 640 px up it is as before. | `src/pages/ProductPage.jsx` |
| **Quantity buttons were small** (about 32 px). | 44 by 44 px. | `src/pages/ProductPage.jsx` |
| **Not-found buttons could run off screen.** | They wrap. | `src/pages/ProductPage.jsx` |

## Cart

| Problem on phones | Fix | Files |
|---|---|---|
| **Quantity buttons too small** (about 30 px). | 40 by 40 px. | `src/pages/CartPage.jsx` |
| **Empty-cart buttons ran off screen** side by side. | They wrap. | `src/pages/CartPage.jsx` |

## Checkout

| Problem on phones | Fix | Files |
|---|---|---|
| **The page was wider than a 360 px phone.** The form card ran past the right edge, so its border and the right side of every field were cut off. The layout grid had no column count on phones, which lets the column grow to fit its widest content. | The phone layout is held to one column the width of the screen. The same fix went into the cart, product, home, complaint, review and custom builder layouts that used the same pattern. | `src/pages/CheckoutPage.jsx` and the pages named |
| **Moving to the payment step left you at the bottom of the page.** You press Continue at the bottom of a long form and the next step's top was off screen. | Changing step scrolls back to the step list at the top. | `src/pages/CheckoutPage.jsx` |
| **Step list could not wrap.** | It wraps on very narrow screens. | `src/pages/CheckoutPage.jsx` |
| **Delivery fee changed in front of you.** The note under State first showed a built-in fallback figure, then changed to the real fee a moment later. | The note says "a flat fee" until the real figure has loaded, then shows it. | `src/components/AddressFields.jsx` |
| **Long receipt file names overflowed** the payment upload box. | The name breaks onto the next line. | `src/components/PaymentPanel.jsx` |

## Custom builder

| Problem on phones | Fix | Files |
|---|---|---|
| **Next step started off screen**, the same as checkout. | Changing step scrolls back to the progress bar. | `src/pages/CustomBuilderPage.jsx` |

## Forms everywhere

| Problem on phones | Fix | Files |
|---|---|---|
| **iPhone zoomed in on every form.** Fields used 15 px text, and Safari on iPhone zooms in when you tap a field under 16 px and does not zoom back out. | Fields use 16 px text on phones only. | `src/index.css` |
| **Complaint confirmation and admin sign-in buttons** could run off screen. | They wrap. | `src/pages/ComplaintPage.jsx`, `src/components/ProtectedRoute.jsx` |

## Site-wide

| Problem on phones | Fix | Files |
|---|---|---|
| **The page could slide sideways** under a thumb if anything was a few pixels too wide. | `overflow-x: clip` on the page body, so it cannot. `clip` rather than `hidden`, so the sticky header still sticks. | `src/index.css` |

---

## Checked and left alone

- Track order, the 404 page and the complaint form were fine at every width,
  in dark and light theme.
- The menu with the sale banner off, and after scrolling down a page, opens
  cleanly.
- The "added to your cart" message fits at 360 px.
- Disabled buttons (for example "Continue to payment" before the form is
  filled) look a little muddy in the Christmas colours because they are the
  normal button at 45% opacity. That is a site-wide style choice, so it was
  left as it is.
- The admin pages could not be checked signed in. Their tables already scroll
  sideways inside their own box.

## Worth a look outside the code

- **Delivery fee is ₦20,000 in settings.** Once the page reads the real fee,
  checkout says "Delivery outside Lagos is ₦20,000". The built-in fallback is
  ₦2,000, so the setting may have an extra zero. It lives in the admin custom
  order settings (`custom_config.delivery_fee`) and is what customers are
  charged, so it was not touched here.
- **Sale banner spelling.** The current banner reads "Christmas at
  Kbbjewlries". That text comes from the sale set up in admin, not the code.

## How to check it yourself

1. Open the Vercel preview for the `mobile-fixes` branch on a phone, or in
   Chrome DevTools with the device toolbar at 360, 390 and 414 px.
2. With the sale banner showing, open the menu: it should cover the whole
   screen with the logo, a close button and four large links.
3. Add something to the cart: the count should sit on the corner of the cart
   icon, and nothing in the header should touch.
4. Go to checkout: the form card should have a visible right edge with space
   around it.
5. Scroll to the footer: centred, with a working WhatsApp button.
6. On an iPhone, tap any form field: the page should not zoom in.

## Screenshots

In the project files under `screenshots/kbb-sweep/`:

- `before-menu-with-sale-banner.png` and `after-menu-with-sale-banner.png`
- `before-footer.png`, `after-footer-top.png` and `after-footer-bottom.png`
- `after-header-cart-and-product.png`
- `after-checkout.png`
