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
