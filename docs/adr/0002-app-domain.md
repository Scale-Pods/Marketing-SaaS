# ADR 0002 — The app lives at marketing.scalepods.tech

- **Status:** Accepted
- **Date:** 2026-12-16
- **Decider(s):** Owner
- **Related:** D01, P00

## Context
D01 asked for a public domain early, because cookies, sign-in redirect addresses, upload rules and email all depend on it.
The default was a subdomain of scalepods.co. Until now the app ran on the address Vercel provides
(`scalepods-marketing-saas.vercel.app`).

## Options considered
| Option | Pros | Cons | Cost |
|---|---|---|---|
| Keep the Vercel address | Nothing to set up | Not our brand; awkward to move once customers and providers know it | none |
| `marketing.scalepods.tech` | Our own domain, already owned and connected | A subdomain of .tech rather than .co | none extra |

## Decision
Use `https://marketing.scalepods.tech`. Vercel redirects the old address to it permanently (308).

## Consequences
Set in code and hosting on 2026-12-16: `NEXT_PUBLIC_APP_URL` (Vercel, needs a redeploy to take effect) and `APP_URL`
(Railway worker, used in email links).

Settings that live in other dashboards and must name this domain:
- Supabase Auth: Site URL and redirect URLs (sign-up confirmation and invite links).
- Cloudflare R2 bucket CORS: the app origin, or uploads from the browser are refused.
- Cloudflare Turnstile: allowed hostname, when the bot check is switched on for the live site.
- Razorpay webhook, and Google and social provider redirect addresses, when those are set up.

Still undecided: the media domain (`media.<domain>`) and the email sending domain.

## Evidence
2026-12-16: the domain answers over HTTPS with a valid certificate (expires 2027-03-16); the old address returns 308 to it.
