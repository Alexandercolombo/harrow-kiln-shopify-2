# Harrow & Kiln: Shopify OS 2.0 Custom Liquid Bundle Builder, AJAX Cart & Speed Teardown

**Note on Framing:** `Harrow & Kiln` is a fictional architectural ceramic and espresso-ware concept created as a Shopify OS 2.0 reference specimen and illustrative staging benchmark. It demonstrates theme architecture, variant-backed Liquid schema craft, accessible AJAX cart engineering, and storefront speed-optimization methodology. It is not a paid client engagement.

## What Is Included

### 1. Shopify OS 2.0 Theme Section Kit (`shopify-theme/`)
- `shopify-theme/sections/harrow-bundle-builder.liquid` - Native OS 2.0 product section with merchant-editable `{% schema %}` blocks for glaze finishes (Option 1), bundle tiers (Option 2), free-shipping threshold, and ceramic specifications. Resolves `featured_media.preview_image`, pre-assigns `hero_alt` before `image_tag` (responsive `widths`, `fetchpriority: 'high'`, explicit dimensions), serializes real `current_product.variants` for accurate pricing and stock checks, and uses explicit Liquid `escape` filters. Zero third-party bundle apps.
- `shopify-theme/sections/harrow-cart-drawer.liquid` - Static layout AJAX cart drawer section compatible with Shopify's Section Rendering API (`?sections=<section.id>`). Keeps a persistent `aria-live="polite"` status region outside the swapped `[data-drawer-dynamic]` container, renders estimated domestic free-shipping progress (destination confirmed at checkout), `Total discounts` from `cart.total_discount`, and accessible quantity steppers.
- `shopify-theme/snippets/lcp-preload-hygiene.liquid` - Head snippet that resolves `preview_image` on `product.selected_or_first_available_variant.featured_media | default: product.featured_media`, preloads matching `imagesrcset`/`imagesizes` with `fetchpriority="high"`, and defers non-critical storefront widget embeds until idle while Shopify Checkout remains isolated.
- `shopify-theme/assets/harrow-bundle-cart.js` - IIFE-wrapped vanilla ES6 module (`5.1 KB` gzipped / `21.9 KB` raw) providing global `HarrowCartDrawerController` initialization on `DOMContentLoaded` and `<harrow-bundle-builder>` custom element. Uses locale-safe `Shopify.routes.root` / Liquid `routes.*` attributes, `safeParseJson` for non-JSON 429/5xx responses, `/cart` fallback if section hydration fails after a successful add, serialized quantity updates preventing rapid-click races, `body > *` `inert` locking + scroll lock, focus preservation across DOM swaps, and full listener cleanup in `disconnectedCallback()`.

### 2. Interactive Storefront + Speed Teardown Preview (`preview/index.html`)
Self-contained local interactive preview toggling between:
- **Storefront PDP + Bundle Cart:** Working Glaze Finish picker (`Cobalt Glaze`, `Speckled Clay`, `Matte Ash`), Cup Count bundle builder (`Solo`, `Pair Save 10%`, `Host Set of 4 Save 15%`), merchant-editable specs (`h1` buy box precedes `h2` specs in DOM order), and an accessible slide-out bag drawer with >= 44px touch targets, focus preservation, and simulated zero-payment preview.
- **Liquid & App-Script Speed Teardown:** Illustrative staging benchmark comparing a legacy 4-app storefront baseline (`4.1s` LCP, `426 KB` blocking storefront JS, `0.18` CLS) against this native OS 2.0 replacement (`1.1s` LCP, `16 KB` storefront JS, `0.00` CLS), interactive Liquid/ES6 diff viewer, and a 6-step duplicate-theme staging handoff workflow.

### 3. Upwork Gallery Slides (`slides/` & `dist/`)
- `slides/slide-1.html` -> `dist/slide-1.png` (`1600x1200`)
- `slides/slide-2.html` -> `dist/slide-2.png` (`1600x1200`)
- `slides/slide-3.html` -> `dist/slide-3.png` (`1600x1200`)
- `dist/preview-1440.png` (`1440x900`) and `dist/preview-390.png` (`390x844` at 2x mobile device emulation)

### 4. Automated Verification (`tests/verify.mjs` & `tests/render-and-audit.mjs`)
Run automated verification:

```bash
node tests/verify.mjs
node tests/render-and-audit.mjs
```
