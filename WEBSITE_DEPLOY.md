# Website Deployment

This app can live on the public website by hosting the React app plus the server-side `/api/*` endpoints.

## Recommended setup

1. Deploy this repository to Vercel.
2. Add the environment variables below in the Vercel project settings.
3. Build command: `npm run build`
4. Output directory: `dist`
5. Use the deployed URL as the planner page or embed it in Shopify with an iframe.

## Required environment variables

Copy the values from the local `.env` into the website host. Do not put these values in browser code.

```text
AIRTABLE_TOKEN
AIRTABLE_BASE_ID
AIRTABLE_KITS_TABLE
AIRTABLE_PARTS_TABLE
AIRTABLE_KIT_PARTS_TABLE
AIRTABLE_COMPONENTS_TABLE
AIRTABLE_PART_COMPONENTS_TABLE
```

## Optional quote capture variables

Add these if public quote/verification submissions should write to Airtable or trigger an email workflow.

```text
AIRTABLE_QUOTES_TABLE
EMAIL_WEBHOOK_URL
```

Recommended Airtable quote fields:

```text
Quote ID
Plan URL
Plan Type
Submitted At
Shopify Customer ID
Shopify Customer Email
```

If your Airtable field names differ, set these optional environment variables:

```text
AIRTABLE_QUOTES_ID_FIELD
AIRTABLE_QUOTES_PLAN_URL_FIELD
AIRTABLE_QUOTES_PLAN_TYPE_FIELD
AIRTABLE_QUOTES_SUBMITTED_AT_FIELD
AIRTABLE_QUOTES_SHOPIFY_CUSTOMER_ID_FIELD
AIRTABLE_QUOTES_SHOPIFY_CUSTOMER_EMAIL_FIELD
```

## Optional Shopify customer save variables

Add these if estimate submissions should create/update Shopify customers, subscribe them for email marketing, and attach the latest closet plan link to the customer record.

The Shopify custom app token needs the `read_customers` and `write_customers` Admin API scopes.

```text
SHOPIFY_SHOP_DOMAIN
SHOPIFY_ADMIN_ACCESS_TOKEN
SHOPIFY_API_SECRET
SHOPIFY_API_VERSION
```

## Hosted API endpoints

The website host must serve:

```text
/api/kits
/api/parts
/api/kit-parts
/api/components
/api/part-components
/api/parts-resolved
/api/quote-requests
/api/customer-quotes
```

These are implemented in the `api/` folder for Vercel serverless functions.

`POST /api/quote-requests` saves a plan and returns a `CWQ-...` reference. `GET /api/quote-requests?quoteId=CWQ-...&email=customer@example.com` retrieves a saved plan when the quote table includes the configured quote ID field.

`GET /api/customer-quotes` returns the saved quote list for a logged-in Shopify customer. It is intended to be called through a Shopify App Proxy, which passes `logged_in_customer_id` and a signed `signature` parameter. Production requests require `SHOPIFY_API_SECRET` so the API can verify the Shopify signature before returning any customer quote data.

## Shopify website embed

### Recent Plans

Recent Plans uses the existing Shopify app proxy at `/apps/closet-quotes` with a dedicated child route. Shopify forwards `/apps/closet-quotes/recent-plans` and its plan detail paths to the Vercel gallery. The gallery serves complete HTML with crawlable links and separate titles and descriptions for each plan.

1. In Airtable's Quotes table, add a checkbox named `Publish to Recent Plans`.
2. Set `AIRTABLE_PUBLIC_PLAN_APPROVAL_FIELD=Publish to Recent Plans` in Vercel. Set `PUBLIC_PLANS_STOREFRONT_URL=https://closetswarehouse.com/apps/closet-quotes/recent-plans` to the exact storefront proxy URL. An unset approval field leaves the gallery empty. The storefront URL enables canonical URLs.
3. Deploy and verify the Shopify proxy forwards the existing root to Vercel's `/api/customer-quotes`. If the store customized that proxy path, use the customized path in the canonical URL and menu link. Add **Recent Plans** to the Shopify storefront navigation with the gallery URL.
4. Check **Publish to Recent Plans** to publish a saved plan dated August 2026 or later. The gallery loads the actual planner SVG plan view using the saved dimensions and tower layout. **View plan** opens the interactive planner with that layout inside the Shopify theme. Unchecking the box removes the plan from the gallery and sitemap and makes its public detail and viewer URLs return 404.

#### Search indexing (sitemap)

Shopify's own `sitemap.xml` only lists products, pages, collections and blogs, so app-proxy pages are never in it. The gallery publishes its own sitemap at `https://closetswarehouse.com/apps/closet-quotes/recent-plans/sitemap.xml` (direct: `/recent-plans/sitemap.xml`). It lists the gallery and every plan whose **Publish to Recent Plans** box is checked, with `lastmod` taken from the Quotes table's `Last Modified Time` field (override the name with `AIRTABLE_QUOTES_LAST_MODIFIED_FIELD`). Checking or unchecking a box updates the gallery and sitemap within about 5 minutes; no redeploy is needed. The sitemap needs `PUBLIC_PLANS_STOREFRONT_URL` set, because sitemap URLs must be absolute.

The planner entry pages on vercel.app (`/`, `/walkin.html`, the internal renderer) send `X-Robots-Tag: noindex`, so the plan pictures and viewers that Recent Plans embeds from vercel.app are not indexed as separate pages. The `/api/*` and `/recent-plans` routes do not get the header, so the storefront gallery and its sitemap are unaffected.

One-time setup: submit the sitemap URL in Google Search Console (Sitemaps), and add `Sitemap: https://closetswarehouse.com/apps/closet-quotes/recent-plans/sitemap.xml` to the theme's `templates/robots.txt.liquid`.

The gallery shows 12 plans per page with stable numbered URLs (`?page=2`). Older `?after=` cursor links redirect to page 1.

The direct Vercel routes are `/recent-plans` and `/recent-plans/{planId}`. The Vercel handler also accepts `/api/public-plans?planid={planId}`. The price represents the saved estimate. The total length sums the assembled tower runs, including one shared divider between adjoining towers.

### Planner embed

After deployment, create a Shopify page and embed the hosted planner URL:

```html
<div
  style="
    position: relative;
    left: 50%;
    right: 50%;
    width: 100vw;
    max-width: 100vw;
    margin-left: -50vw;
    margin-right: -50vw;
  "
>
  <iframe
    id="closetswarehouse-planner-frame"
    src="https://YOUR-DEPLOYED-PLANNER-URL/"
    title="Closets Warehouse Planner"
    scrolling="no"
    style="
      display: block;
      width: 100vw;
      max-width: 100vw;
      min-height: 900px;
      height: 900px;
      border: 0;
      overflow: hidden;
    "
    loading="eager"
  ></iframe>
</div>
<script>
  (() => {
    const frame = document.getElementById('closetswarehouse-planner-frame');
    const allowedOrigins = new Set([
      'https://closetswarehouse-builder.vercel.app',
      'https://YOUR-DEPLOYED-PLANNER-URL',
    ]);

    window.addEventListener('message', (event) => {
      if (!frame || !allowedOrigins.has(event.origin)) return;

      if (event.data?.type === 'closetswarehouse:frame-height') {
        const height = Number(event.data.height);
        if (!Number.isFinite(height) || height < 300) return;

        frame.style.height = `${height}px`;
      }

      if (event.data?.type === 'closetswarehouse:frame-wheel') {
        const deltaY = Number(event.data.deltaY);
        if (!Number.isFinite(deltaY)) return;

        window.scrollBy({ top: deltaY, left: 0, behavior: 'auto' });
      }
    });
  })();
</script>
```

For a full-page experience, link a menu item directly to the hosted planner URL instead of embedding.
