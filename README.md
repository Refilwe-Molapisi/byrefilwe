# Refilwe, Independent Voiceover Artist

A distinctive, art directed website and business management foundation for Refilwe, an independent voiceover artist. The repository contains the complete public site, the signature audio player, a protected administrative dashboard, and the full Supabase backend definition (database, row level security, storage and edge functions) ready to connect to your own Supabase project.

## What is in this repository

| Area | Contents |
| --- | --- |
| Public pages | `index.html` (home), `about.html`, `services.html`, `portfolio.html`, `work-with-me.html`, `shop.html`, `contact.html`, `404.html` |
| Signature audio player | `assets/js/audio-player.js`, used on the home page, services page and portfolio |
| Design system | `assets/css/main.css`, fonts Cinzel Bold and Fauna One, brand colours only |
| Administration | `admin/` login, overview, enquiries, clients, projects and portfolio management |
| Backend definition | `supabase/migrations/` SQL schema, RLS policies, storage buckets, seed data |
| Server side operations | `supabase/functions/` Deno edge functions for enquiries, quotation delivery and acceptance, Paystack checkout and webhooks, and secure shop downloads |
| Deployment | `vercel.json`, static hosting ready for Vercel |

## Design rules encoded in the build

- Typography only: Cinzel Bold for headings, Fauna One Regular for everything else. No other fonts.
- Brand colours: Dark Slate Gray `#2A5F64`, Sunset Orange `#F45140`, Boysenberry `#922764`, Light Crimson `#F25F88`, Goldenrod `#FBBD2F`, plus the warm neutral set.
- No em dashes, no eyebrow labels, no emojis, no decorative icons. Social platform logos are the only icons, and none are decorative.
- The only gradient on the site lives inside the audio waveform visualisation.
- The waveform is computed from the real audio file with the Web Audio API. It is never a decorative animation.
- Nothing is fabricated: no fake statistics, testimonials, client logos or checkout. Placeholder content is marked with a dashed underline (`class="ph"`) and the audio catalogue uses clearly labelled placeholder tone tracks.

## Local development

No build step is required.

```bash
python3 scripts/serve.py 4173
# open http://localhost:4173
```

The dev server maps clean URLs (`/about`) to the `.html` files, mirroring the Vercel `cleanUrls` behaviour. While `assets/js/config.js` is empty the site runs in content only mode: the portfolio shows the local placeholder catalogue and forms state honestly that online submission is not connected yet.

## Connecting your own Supabase project

1. **Create the project** at [supabase.com](https://supabase.com) and open the SQL editor.
2. **Run the migrations in order**, each as a separate query:
   1. `supabase/migrations/001_schema.sql` (tables, references, triggers, indexes)
   2. `supabase/migrations/002_rls.sql` (row level security policies)
   3. `supabase/migrations/003_storage.sql` (private buckets and access policies)
   4. `supabase/migrations/004_seed.sql` (the six portfolio categories)
3. **Provision the administrator.** In Authentication, add the user with the owner's email and a strong password (or send an invite). Then run in the SQL editor:
   ```sql
   insert into public.profiles (id, full_name, email, role)
   select id, '<Owner full name>', '<Owner email>', 'admin'
   from auth.users
   where email = '<Owner email>';
   ```
   There is deliberately no public sign up anywhere in the site.
4. **Set the secrets** for the edge functions (never in frontend code):
   ```bash
   supabase secrets set RESEND_API_KEY=re_xxxxxxxx
   supabase secrets set OWNER_EMAIL=you@example.com
   supabase secrets set FROM_EMAIL='Refilwe Voice Over <studio@yourdomain.co.za>'
   supabase secrets set PAYSTACK_SECRET_KEY=sk_xxxxxxxx
   supabase secrets set PUBLIC_SITE_URL=https://your-domain.vercel.app
   ```
   `FROM_EMAIL` requires a verified domain in Resend. Without it the Resend testing sender is used, which only delivers to your own account address. `PAYSTACK_SECRET_KEY` is the live or test secret key from the Paystack dashboard, and `PUBLIC_SITE_URL` makes email links and payment callbacks absolute.
5. **Deploy the functions** from the repository root (Supabase CLI):
   ```bash
   supabase functions deploy submit-enquiry --no-verify-jwt
   supabase functions deploy send-status-email
   supabase functions deploy send-quotation
   supabase functions deploy quotation-public-action --no-verify-jwt
   supabase functions deploy create-paystack-checkout --no-verify-jwt
   supabase functions deploy paystack-webhook --no-verify-jwt
   supabase functions deploy create-shop-order --no-verify-jwt
   supabase functions deploy download-product --no-verify-jwt
   ```
   `submit-enquiry`, `quotation-public-action`, `create-paystack-checkout`, `create-shop-order` and `download-product` are called without a signed in user: the quotation token, the order reference plus email, or the validated payload is the credential, and every function validates and writes with the service role itself. `paystack-webhook` must be public for Paystack to reach it; it refuses anything whose `x-paystack-signature` header does not verify as HMAC SHA512 of the raw body with `PAYSTACK_SECRET_KEY`. In the Paystack dashboard, set the webhook URL to `https://<project-ref>.supabase.co/functions/v1/paystack-webhook`.
6. **Configure the frontend** by filling in `assets/js/config.js` with the project URL and anon key. The anon key is public safe; no service role key, Resend key or Paystack secret ever reaches the browser.
7. **Verify** with the checklist below.

## Storage behaviour

| Bucket | Access |
| --- | --- |
| `portfolio-audio/public/*` | Streamed publicly. Published portfolio samples live here, and so do shop preview tracks under `public/shop/`. |
| `portfolio-audio/drafts/*` | Administrators only. Unpublishing a sample moves its file back here automatically. |
| `enquiry-attachments` | Fully private. Administrators open files through short lived signed URLs. |
| `project-deliverables` | Fully private. Signed URL downloads from the project drawer, and audio shop masters live under `shop/`: customers receive sixty second signed URLs issued by the download function, never permanent links. |

## Deployment on Vercel

1. Import the GitHub repository into Vercel.
2. Framework preset: **Other** (it is a static site, there is no build command and no build output directory).
3. Deploy. `vercel.json` enables clean URLs and asset caching.
4. After connecting Supabase, commit the filled in `assets/js/config.js` and redeploy.

## Testing checklist after connecting Supabase

- An unauthenticated visitor can submit an enquiry on Work With Me and on Contact.
- The enquiry appears in the dashboard with a generated `RQ-YYYY-#####` reference.
- The owner receives the notification email and the visitor receives the confirmation email.
- Attachments upload, appear on the enquiry record and open through signed URLs.
- An anonymous visitor cannot read or modify enquiries, clients, projects or deliverables through the Supabase API.
- Administrators sign in at `/admin/login`, manage enquiries, clients, projects and samples.
- Publishing a sample moves its audio to `portfolio-audio/public/` and it appears on the public portfolio; unpublishing hides and privatizes it.
- The audio player continues to play, seek and render the real waveform.

## Phase 3: quotations, payments and digital commerce

### Sprint 1: copy-paste SQL migrations

Run these in the Supabase SQL editor, in order, after the Phase 2 migrations. Each is safe to re-run.

1. `supabase/migrations/005_quotations.sql`, quotations and line items with database enforced totals, reference numbers `QT-YYYY-#####` and token based public read access.
2. `supabase/migrations/006_paystack_payments.sql`, payments with Paystack reference, transaction id, channel and webhook metadata, reference numbers `PAY-YYYY-#####` and a unique index that makes webhook re delivery idempotent.
3. `supabase/migrations/007_audio_commerce.sql`, licences, audio products, orders `ORD-YYYY-#####`, order items and download entitlements, plus the foreign key from `payments.order_id` to `orders`.

Two notes on the public token design: the token read policy checks an `x-quotation-token` request header (not just a query filter) so anonymous callers can never list quotations, they can only read the one quotation whose token they hold, while it is unexpired and not Draft, Expired or Cancelled. And `payments.order_id` receives its foreign key at the end of file 3 because `orders` is created there.

### Sprint 2: quotation workflow

- Admin builder: Quotations in the admin sidebar. Full editor at `/admin/quotation-editor` with dynamic line items (add, edit, reorder, remove), live totals, deposit percentage, validity date, terms text and status management. Linked clients, enquiries and projects; an enquiry drawer offers Draft quotation to prefill a new quotation.
- Preview and PDF: Preview document opens `/admin/quotation-preview`, which renders the branded document and produces the PDF with jsPDF. Cinzel Bold and Fauna One Regular are self hosted in `assets/fonts/` and embedded in the PDF, so typography survives offline rendering. Studio details come from `assets/js/studio-settings.js`; registration numbers, VAT numbers and bank details are deliberately absent and must only be added there when real.
- Sending: the Send to client action saves the quotation, generates or refreshes the 256 bit `public_token` with an expiry, sets status Sent with `sent_at`, and emails the client through Resend with the summary and a secure link. The PDF is delivered as the secure viewing and download link rather than an attachment, so the document always matches the live record.
- Client acceptance: the email link opens `/quote/<token>` (a Vercel rewrite to `quote.html`). The page validates the token server side, marks a Sent quotation as Viewed on first open, and offers acceptance behind an explicit confirmation checkbox, plus Request a revision and Decline with feedback. Acceptance records `accepted_at`, locks the quotation, links or creates the project in Awaiting Deposit with the quotation's fee and deposit, and emails the client confirmation and the studio alert.
- Edge functions: deploy `supabase/functions/send-quotation` with JWT verification ON and `supabase/functions/quotation-public-action` with `--no-verify-jwt` (the 256 bit token is the credential there). Optional secret `PUBLIC_SITE_URL` (for example `https://your-domain.vercel.app`) makes email links absolute; without it the functions fall back to the calling origin.

### Sprint 3: Paystack deposits and the payments dashboard

Run migrations `008_commercial_audit_logs.sql` and `009_default_licences.sql` after 007. 008 adds the append only `commercial_audit_logs` table (administrators read it, the service role writes it, no public grant at all). 009 seeds the three licence tiers named on the shop page, Personal, Standard Commercial and Extended Commercial, with `price_adjustment` values of R0, R900 and R2500 as editable defaults: adjust them in the licences table to match the rate card, and the seed never overwrites a tier that already exists.

For databases that already have the earlier audit-log layout, run `010_commercial_audit_logs_compat.sql` to retain the old columns and records while adding the event fields used by the current payment and download functions. Then run `011_remove_duplicate_audit_index.sql`; it removes a redundant index only when the legacy equivalent exists and is a no-op on fresh installations.

- `create-paystack-checkout` accepts a quotation `public_token` or an order reference. For a quotation it requires the Accepted status, reads the client email from the client record, decides the amount server side (the deposit first, then the balance once a Successful deposit payment exists), records a Pending payment row whose `PAY-YYYY-#####` reference doubles as the Paystack transaction reference, and returns the hosted `authorization_url`. For an order it requires the order to be unpaid and prices from `orders.total_amount`.
- `paystack-webhook` verifies `x-paystack-signature` (HMAC SHA512 over the raw body, timing safe compare) before touching the database. `charge.success` settles the payment (`payment_status Successful`, `paid_at`, transaction id, channel and the Paystack detail into `metadata`); re delivered events are answered idempotently so emails and entitlements never repeat. A settled deposit moves the linked project from Awaiting Deposit to In Production and notes the payment on the project; a balance payment is noted without forcing a state change. `charge.failed` and `refund.*` events are handled too, and every event, matched or not, is written to `commercial_audit_logs`.
- Schema notes: the brief's `settled_at` maps to the existing `paid_at` column from 006, and the brief's 'Deposit Paid' state maps to `In Production`, which is the value the projects CHECK constraint allows after 'Awaiting Deposit'.
- Client page: an accepted quotation shows the Pay online panel with a Pay deposit online button; the return redirect (`/quote/<token>?payment=success`) shows the confirmation banner.
- Admin: Payments in the sidebar at `/admin/payments`, with search, status and type filters, a detail drawer with the raw webhook metadata, and reconciliation stats computed only from real rows: settled this month, settled this year, pending deposits and failed attempts.

### Sprint 4: the digital audio shop

The shop at `/shop` reads active licences and published products (`publication_status Published`, non zero price) from Supabase. Each card mounts the signature waveform player on the product's preview track, offers the licence tiers with their adjusted prices, and opens the checkout modal collecting customer name, email and the terms acknowledgment. Terms are shown in plain language per tier, including what no licence permits: resale, sample pack or stock library inclusion, and machine learning training, voice cloning or speech synthesis from the recordings.

- `create-shop-order` validates the product is Published and the tier is active, prices the order as base price plus `price_adjustment` (never trusting the browser), writes the order and one `order_items` row whose `licence_snapshot` is the immutable certificate captured at purchase time, then opens the Paystack checkout with callback to `/shop/order?ref=...&email=...`.
- The webhook's `digital_product` branch marks the order Paid and Fulfilled, upserts one `download_entitlements` row per item (5 downloads, 30 day window, idempotent per order and product) and emails the customer the order confirmation with the licence summary and the portal link.
- `download-product` serves the portal (list) and the downloads. A download requires the order Paid and Fulfilled, the entitlement not revoked, not expired, and downloads remaining; the counter increments atomically against the stored value so parallel requests cannot exceed the limit, and a failed preparation rolls the counter back. The file streams from the private `project-deliverables` bucket through a sixty second signed URL.
- The customer portal at `/shop/order` opens from the email link or a reference plus email form. It shows the order state, a Complete payment button while payment is pending or failed, each item's licence certificate, and one download panel per product with remaining counts.
- Admin: Shop products at `/admin/products` (upload the master into `project-deliverables/shop/` and the preview into `portfolio-audio/public/shop/`, set base price, category and publication state; products that appear in orders cannot be deleted, only archived) and Shop orders at `/admin/orders` (filterable table, licence certificate per item, and regenerate or revoke controls for download entitlements). Payment state is written by the webhook only; the dashboard never edits money state by hand.

### Testing checklist for Phase 3

- Run migrations 005 to 007, then create a client and a quotation and save it: the reference appears and the database totals match the editor preview.
- Preview and download the PDF: fonts, itemised table, totals and terms render as on screen.
- Send to a real address: the email arrives, the link opens the quotation page and the status moves Draft to Sent to Viewed.
- Tick the confirmation and accept: status Accepted, `accepted_at` recorded, a project appears in Awaiting Deposit linked to the quotation and client, and both notification emails arrive.
- Request a revision and decline from a second quotation: the studio alert email contains the client feedback.
- Expired or cancelled tokens, and the page without a token, show the inaccessible state.
- Anonymous API reads: with the header absent, quotations return no rows; with a valid token header and expired token, no rows.
- Sprint 3: on an accepted quotation, Pay deposit online opens Paystack with the correct ZAR amount; after paying, the webhook settles the payment row, the project moves to In Production, the client confirmation and studio alert arrive, and `/quote/<token>?payment=success` shows the confirmation banner. Replaying the same webhook updates nothing twice.
- Sprint 3: paying the balance afterwards issues a second payment of exactly `balance_amount`; a fully paid quotation refuses further checkouts.
- Sprint 3: `/admin/payments` totals match the payment rows for the month and year, pending deposits list unpaid deposit checkouts, and failed attempts count the declined ones.
- Sprint 4: publish a product with a master in `project-deliverables/shop/` and a preview in `portfolio-audio/public/shop/`; it appears on the shop with a waveform preview and tier prices.
- Sprint 4: checkout creates the order, item with licence snapshot and Pending payment, redirects to Paystack, and after payment the webhook fulfils the order, issues entitlements and emails the confirmation.
- Sprint 4: the portal link opens the order; downloading consumes one of five attempts, produces the file, and the counter updates after the page refreshes itself. Expiry, revocation and the five download limit are all refused with clear messages, and a regenerated entitlement resets both.
- Sprint 4: try to read `download_entitlements` or a product master through the anon API with no credentials: no rows are visible and no file URL exists to guess.

## Development roadmap hooks

The structure is prepared, but deliberately unimplemented, for:

- Supabase Auth as the only administrator gate (done) with future additional roles in `profiles.role`.
- Resend templates for richer status updates (functions accept configurable content).
- A South African payment gateway (done: Paystack deposits, balances and shop orders in ZAR; future gateways can reuse the payments provider fields).
- A licence administration screen (tiers are currently managed as database rows seeded by 009; the shop reads them live).
- GitHub Actions for preview checks; the repository is already GitHub connected for Vercel.

## Known intentional placeholders

- Contact email, telephone number and social profile URLs are dashed underlines awaiting real values.
- The About page background section is a marked placeholder until verified biographical text is ready.
- All portfolio audio and shop products are labelled placeholder material demonstrating structure, not fabricated work.
