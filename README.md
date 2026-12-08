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
| Server side operations | `supabase/functions/` Deno edge functions for enquiry submission and client emails |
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
   ```
   `FROM_EMAIL` requires a verified domain in Resend. Without it the Resend testing sender is used, which only delivers to your own account address.
5. **Deploy the functions** from the repository root (Supabase CLI):
   ```bash
   supabase functions deploy submit-enquiry --no-verify-jwt
   supabase functions deploy send-status-email
   ```
   `submit-enquiry` is called by anonymous visitors, so it must be deployed with `--no-verify-jwt`; it performs all validation itself and writes with the service role. `send-status-email` keeps JWT verification enabled and additionally verifies the administrator role.
6. **Configure the frontend** by filling in `assets/js/config.js` with the project URL and anon key. The anon key is public safe; no service role key or Resend key ever reaches the browser.
7. **Verify** with the checklist below.

## Storage behaviour

| Bucket | Access |
| --- | --- |
| `portfolio-audio/public/*` | Streamed publicly. Only published samples are stored here. |
| `portfolio-audio/drafts/*` | Administrators only. Unpublishing a sample moves its file back here automatically. |
| `enquiry-attachments` | Fully private. Administrators open files through short lived signed URLs. |
| `project-deliverables` | Fully private. Signed URL downloads from the project drawer. |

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

### Testing checklist for Phase 3

- Run migrations 005 to 007, then create a client and a quotation and save it: the reference appears and the database totals match the editor preview.
- Preview and download the PDF: fonts, itemised table, totals and terms render as on screen.
- Send to a real address: the email arrives, the link opens the quotation page and the status moves Draft to Sent to Viewed.
- Tick the confirmation and accept: status Accepted, `accepted_at` recorded, a project appears in Awaiting Deposit linked to the quotation and client, and both notification emails arrive.
- Request a revision and decline from a second quotation: the studio alert email contains the client feedback.
- Expired or cancelled tokens, and the page without a token, show the inaccessible state.
- Anonymous API reads: with the header absent, quotations return no rows; with a valid token header and expired token, no rows.

## Development roadmap hooks

The structure is prepared, but deliberately unimplemented, for:

- Supabase Auth as the only administrator gate (done) with future additional roles in `profiles.role`.
- Resend templates for richer status updates (functions accept configurable content).
- A South African payment gateway: the shop renders real product structure with disabled purchase actions and no simulated checkout.
- GitHub Actions for preview checks; the repository is already GitHub connected for Vercel.

## Known intentional placeholders

- Contact email, telephone number and social profile URLs are dashed underlines awaiting real values.
- The About page background section is a marked placeholder until verified biographical text is ready.
- All portfolio audio and shop products are labelled placeholder material demonstrating structure, not fabricated work.
