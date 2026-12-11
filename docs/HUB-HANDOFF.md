# Montana Block Hub: handoff (as of Fri Dec 11, 2026)

Owner: Mitchell Martishius, Montana Block Co. (Billings, MT), mitchell@mtblock.com. Paste this into Claude to pick up work on the Hub.

## What it is
The Hub is the shop's own app for jobs, inventory, supplies, SOPs, the time clock, to-dos, messages, time off and an "Ask Claude" helper. It installs on phones and desktops as a web app (PWA). There is also a no-login office version (`office.html`) with no time clock.

## Stack
| Piece | Where |
|---|---|
| Front end | GitHub repo `MTBlockco/montana-block-hub`, branch `main`, served by GitHub Pages. Plain HTML/CSS/JS with no build step. Main file `app.js` (~4,700 lines), plus `styles.css`, `index.html`, `office.html`, `sw.js`, `config.js`, `sayings.js`, `email-studio.*`. |
| Backend | Supabase project `gvievsxpeqgmtcffnttf`: Postgres with row level security on every table, Auth, Storage, Edge Functions, pg_cron. |
| Commerce | Shopify store `brittany-316.myshopify.com`, the source of truth for products, inventory and orders. The Hub's Shopify app does **not** have `read_customers`, so use the shipping or billing name. |
| Payroll / time | Square timecards. The Hub clock writes to Square through the `timeclock` edge function using the Hub's own Square token. |
| AI | Edge function `ask` (Claude Haiku, per-person daily cap, cost log). The budget is small, so keep calls cheap. |

Secrets (Anthropic key, Supabase service key, Shopify and Square tokens, cron token) live only in Supabase function secrets or `app_settings`. They are never in the repo or in this doc. `config.js` holds only the public publishable key.

## Conventions
- **Bump the service-worker cache on every front-end change:** `sw.js` → `const CACHE = "mb-hub-vNNN"` (currently **v113**). Otherwise phones keep the old app.
- Commit straight to `main`. Pages deploys automatically.
- Roles: `owner` (Mitchell), `admin`, `lead`, `shop`, plus a read-only guest. The RLS helpers are `has_role(app_role)`, `my_role()` and `is_read_only()`, with restrictive `ro_no_*` policies on every table. The shared "Workshop Computer" login is a lead with no time clock.
- Edge functions authenticate themselves (most are `verify_jwt false` and check the caller or the cron token). `shopify-inventory`: deploy **both** `index.ts` and `common.ts`.
- Cron jobs call edge functions through `net.http_post` with header `x-cron-token` = `app_settings.cron_token`. `app_settings` has no SELECT policy, so clients can't read it.
- Retired helpers `sop-upload` and `timeclock-fix` are stubs that return 410. Leave them retired.

## Hard rules from Mitchell
- Only Mitchell and Brittany (admins) ever see prices or costs. Employees see only their own hourly rate.
- Only Mitchell edits SOPs and job process steps.
- Shopify order tags: only `ENGRAVE`, `WHOLESALE`, `CUSTOM`.
- Shopify writes: create draft orders only. Never complete an order, send an invoice or email a customer without explicit approval.
- Never send email on the business's behalf without Mitchell's or Brittany's explicit OK.
- Inventory lives in Shopify, not Square. Hub edits push to Shopify.
- Nobody stays clocked in past 5:10 PM unless approved.

## Main features (where to look in app.js)
- **Home:** greeting and daily saying, time clock (Mitchell is salaried, so he gets a **Daily Briefing** card fed by `daily_briefings` instead), to-dos (collapsed by default), assigned jobs, laser timer.
- **Jobs:** Shopify orders the shop lacks stock for, plus custom jobs, per-step timers (crew size counted), step assignment, photos, notes and "final amount sent". Orders fulfilled or cancelled in Shopify auto-complete their jobs (`reconcileJobs` in `shopify-inventory`, runs when the order tabs load, or as action `reconcile_jobs`).
- **Inventory / Wholesale / Supplies:** synced from Shopify nightly. Supplies are tracked with vendors, and packaging is auto-deducted by recipe.
- **SOPs:** Procedures, Machine Maintenance and Lumber. Includes Blank Sizes (4/4, 6/4), Product Sizes, Website Patterns (drawings) and the MKC procedures.
- **Time clock:** `timeclock` edge function (v18). `closeEntry` closes Hub and Square together. Auto clock-out at 5:10 PM Denver time (cron `auto-clockout-510`), skipping anyone in `late_approvals`. A clock-in after 5:10 creates an owner to-do (trigger `late_clock_in_todo`). Admins can "clock out" others and approve "OK to stay late today".
- **Time off / PTO, messages, handbook, time-card edit requests.**
- **Calculators** (Ask → Calculators): board feet, epoxy, and the **End Grain Butcher Block** build-sheet calculator. Settings are in `calc_settings` key `butcher_block`, and saved sheets in `build_sheets`. Saved sheets are listed **only** inside the calculator, not on jobs or orders (Mitchell, Dec 10). The method is in `docs/butcher-block-job-sheet-procedure.md`. Key rules: 1-11/16" layers, glue-up = finished + 1/4", standard slice 2-3/16", standard rips (4, 3, 2, 1-1/2, 1, 1/2) **always used for Glue-up #1 when a layout works**, rip +1/8" then plane, seam break ≥ 1-1/2".
- **Email Studio** (marketing emails via Omnisend): `mkt-*` functions.

## Database migrations
`supabase/migrations/001` … `016`. Latest: `015_late_clock.sql` (late approvals, auto clock-out) and `016_build_sheets.sql`. The `daily_briefings` table was applied directly (owner-only read).

## Edge functions
`admin-users`, `ask`, `engraving-todos` (v2), `laser-alerts`, `mkt-generate`, `mkt-preview-upload`, `mkt-send`, `shopify-inventory` (v21), `timeclock` (v18), plus the retired stubs.

## pg_cron
- `auto-clockout-510` (`10 23,0 * * *`; the function only acts 5:10–5:25 PM Denver time)
- `engraving-todos` (every 10 min)
- `laser-alerts` (every 20 s)

## Claude scheduled tasks (Mitchell's account)
- Daily Briefing (Hub): weekdays 7:46 AM; writes `daily_briefings`
- Workday 9:00 computer check + catch-up: re-runs failed tasks
- Laser engraving automation: CNC Computer, hourly 9:03–4:03 weekdays
- Daily missed-order email scan: cloud, 9:07 AM
- Tag Shopify orders that need engraving (ENGRAVE)
- Deduct shipped boxes + record shipping costs: nightly
- Shopify inventory + packaging sync: nightly 4:41 AM

The office laptop and the CNC Computer are on with Claude desktop open 9:00–4:30 on workdays. Anything that needs them runs in that window.

## Open items
- A pg_cron job for `reconcile_jobs` every 15 min was never created. It still only runs when the order tabs load. It needs Mitchell's OK.
- The "Mark complete (fulfill in Shopify)" button has not been tested on a real order. The Shopify app may need fulfillment write scope.
- Blank Sizes (6/4) countertop stand blanks (12×25, 12×37) may need updating to match the 37" MKC glue-up. Waiting on Mitchell.

## Getting access
Mitchell needs to add you as a collaborator on the GitHub repo and as a member of the Supabase project (or connect those to your Claude). Don't use anyone else's tokens.
