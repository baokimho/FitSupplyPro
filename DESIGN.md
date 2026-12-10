# FitSupply Pro storefront design

FitSupply Pro is a fitness equipment shop. Make it easy to find equipment, choose the right item and follow an order on a phone. Use concise English for storefront labels and messages.

## Visual foundations

| Role | Value |
| --- | --- |
| Page and card surfaces | Cool gray `#f3f5f7` and white `#ffffff` |
| Text and secondary text | `#111613` and `#6b6d70` |
| Primary actions and focus | Deep green `#197e25` with white button text |
| Brand accents and selected surfaces | Green `#30a83c` and mint `#defde4` |
| Card and field borders | `#dfe1e4` |

- Use Mulish at weights 500 and 700. Give product names, prices and next actions a clear hierarchy.
- Use 8px corners and thin borders on cards and fields. Use pill shapes for primary actions and filter chips.
- Use the shop's training and product photos. Give catalog photos a consistent frame, fit the entire product inside it and use the existing fallback when a photo fails.
- Give interactive controls visible focus and communicate selection, errors and progress through text or icons as well as color.

## Home and shop

- Keep the mobile hero compact. Lead with one training photo, a short heading and a **Shop equipment** action. Bring category links near the top and trim copy that repeats the heading.
- Use the catalog's actual categories and match images by category `slug`. Feature Strength Equipment, Mobility & Recovery and Cardio & Conditioning when those categories are available. Give other categories appropriate fallback artwork.
- Group search, category, brand and sort controls. Show removable chips for active filters and a clear reset action. Make filters, sort and pagination shareable through the URL.
- Give photos and prices consistent positions across product cards. Show readable columns on small screens and provide clear loading, empty and retry states.

## Product detail

- Put the active SKU's photo, product name, price and options before the long description. Present size and color as clearly labeled choices built from the returned variants.
- Make the selected option apparent to sighted and keyboard users. Each available combination maps to a real SKU. Show its photo and price and send its product ID when the shopper selects **Add to bag**.
- On mobile, keep the price and **Add to bag** in a bottom bar with room for the device safe area and enough content padding to reach the last line. Use the existing cart feedback and sign-in continuation for the selected SKU.

## Order detail

- Open with a summary and the progress steps **Placed → Preparing → Shipped → Delivered**. Map `PENDING` to Placed, `CONFIRMED` and `PROCESSING` to Preparing, and `SHIPPED` and `DELIVERED` to their matching steps. Present `CANCELLED` as a terminal state.
- Present payment status alongside progress using actual payment records. Put the eligible **Retry payment** action next to a declined attempt and use the existing saved-attempt flow for uncertain results. Label simulated payments clearly.
- Show shipment status and the tracking number when available. Offer **Copy tracking number** with visible success feedback and keep the number selectable. Display milestone dates when supplied by the backend.

## Review

- Inspect Home, Shop, Product Detail and Order Detail at 390px and desktop width. Verify keyboard focus, readable cards and access to content beneath any sticky action bar.
- Exercise category navigation, filter reset, variant selection and add to bag with the seeded catalog. Check that the bag receives the selected SKU.
- Exercise the customer flow for a declined payment, retry and shipment tracking. Check the relevant loading, empty and error states on each updated page.
