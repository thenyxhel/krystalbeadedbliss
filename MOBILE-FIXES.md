# Mobile fixes (December 2026)

A sweep of the shop at phone widths (360, 390 and 414 px wide) and what was
changed. Nothing about the look on tablets or laptops was meant to change:
every fix is either limited to small screens with a breakpoint, or only
affects a layout that was already breaking.

## What was wrong, and what changed

| # | Problem on phones | Fix | Files |
|---|---|---|---|
| 1 | **Menu hid "Shop".** While the Christmas sale banner shows, the header sits lower, but the menu panel always started 68px from the top, so the first link was hidden under the header. The links were also bunched in a narrow column. | The panel now starts exactly where the header ends, whatever sits above it, and scrolls if needed. Links run full width with an arrow so they read as tappable rows. | `src/components/Navbar.jsx` |
| 2 | **Crowded header on small phones.** The wordmark, tagline and three buttons needed about 330px in a 320px row on a 360px phone, so they touched or overlapped. | Header buttons are a steady 40 by 40px tap size with tighter gaps. Below 390px the mark, name and tagline shrink a little; below 350px the tagline steps aside. | `src/components/Brand.jsx`, `src/components/Navbar.jsx`, `src/index.css` |
| 3 | **Product card price row overflowed.** On the two-up grid each card is about 150px wide, and the price, the old sale price and the Add button were squeezed onto one line and ran past the card. | On phones the price sits on its own line with the Add button full width under it. From 640px up it is side by side as before. Product names are a touch smaller on phones so long names wrap less. | `src/components/ProductCard.jsx`, `src/index.css` |
| 4 | **iPhone zoomed in on every form.** Inputs used 15px text, and Safari on iPhone zooms the page in when you tap a field under 16px and does not zoom back out (checkout, custom order, complaints, track order, reviews). | Fields use 16px text on phones only. | `src/index.css` |
| 5 | **Shop filters were a wall of chips.** The category and style chips wrapped into five or six rows before any product showed. | On phones each row of chips is one line you swipe sideways, running to the screen edge so it is clear there is more. From 640px up they wrap as before. | `src/pages/ShopPage.jsx`, `src/index.css` |
| 6 | **Grids too loose for narrow cards.** Shop, home and related products used 24px gaps between two columns, which wasted a big share of a 360px screen. | Gaps are 16px on phones, 24px from 640px up. Home page sections and the category tiles are also a little less padded on phones. | `src/pages/ShopPage.jsx`, `src/pages/HomePage.jsx`, `src/pages/ProductPage.jsx` |
| 7 | **Pairs of buttons ran off screen.** "Browse the collection" with "Design your own" (empty cart), the complaint confirmation buttons, the product not found buttons and the admin sign-in notice sat on one line that could not wrap. | They now wrap onto a second line when there is no room. | `src/pages/CartPage.jsx`, `src/pages/ComplaintPage.jsx`, `src/pages/ProductPage.jsx`, `src/pages/ShopPage.jsx`, `src/components/ProtectedRoute.jsx` |
| 8 | **Cart quantity buttons too small.** The plus and minus buttons were about 30px, below a comfortable thumb size. | They are now 40 by 40px. | `src/pages/CartPage.jsx` |
| 9 | **Footer was one long column.** Brand, Shop, Help and Talk to us stacked one under another. | On phones Shop and Help sit side by side; the brand block and Talk to us span the full width. The copyright lines are centred. | `src/components/Footer.jsx` |
| 10 | **Long receipt file names overflowed** the payment upload box at checkout. | The name now breaks onto the next line. | `src/components/PaymentPanel.jsx` |
| 11 | **Icons could get squashed.** Any icon given its own style (the home page reassurance list does this) lost its "do not shrink" setting, so next to long text on a narrow screen it could shrink to a sliver. | The icon's own style is now merged with that setting instead of replacing it. | `src/components/Icon.jsx` |
| 12 | **Sale banner was tall** at the top of every page on phones. | Slightly smaller text and tighter padding on phones only. The current Christmas wording still takes about four short lines at 360px; a shorter subhead in the admin sale settings would trim it further. | `src/components/SaleBanner.jsx` |
| 13 | **Safety net.** Any element that is ever a few pixels too wide made the whole page slide sideways under a thumb. | `overflow-x: clip` on the page body. `clip` rather than `hidden`, so the sticky header still sticks. | `src/index.css` |

## Checked and left alone

- Checkout steps, the custom order builder, track order, order confirmation,
  reviews and the 404 page already behaved at 360px.
- The admin pages could not be checked signed in. Their tables already scroll
  sideways inside their own box, and the mobile tab strip was already there.

## How to check it yourself

1. Open the Vercel preview for the `mobile-fixes` branch on a phone, or in
   Chrome DevTools with the device toolbar at 360, 390 and 414 px.
2. With the sale banner showing, open the menu: "Shop" should be the first
   row, fully visible under the header.
3. On the shop page, the filter chips should be one swipeable line each, and
   every product card should show its price with the Add button under it,
   nothing running past the card edge.
4. On an iPhone, tap any form field (checkout, custom order, complaints): the
   page should not zoom in.
5. Drag the page sideways on any page: it should not move.
