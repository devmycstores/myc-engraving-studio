# MYC STORES – Engraving Portal

Customers pick a template, position and text for their laser engraving (passport holder, toiletry bag), save and come back, then send it to MYC STORES on WhatsApp or by email. Staff track every order in the admin panel at `/admin`.

Runs on [Render](https://render.com): a Node.js server with a Postgres database; emails through [Resend](https://resend.com).

| File | What it is |
|---|---|
| `server/` | Node.js server: API, Postgres storage, Resend emails, optional Shopify order check |
| `App.html` | Customer + admin page |
| `Assets.html` | Product photos, template pictures, crest/oval artwork |
| `render.yaml` | Render Blueprint: web service + Postgres database |
| `public/` | Favicon |
| `demo.html` | Offline demo (open in a browser; admin passcode `demo`) |
| `tests/` | `npm test`: API and HTTP server tests (optionally against Postgres) |
| `after-effects/` | After Effects project + renders for realistic engraving placement |
| `tools/` | Rebuild `Assets.html` / `demo.html` from the source photos and artwork |

Setup, emails, Shopify order check, security and updates: see [SETUP.md](SETUP.md).

Never commit secrets (admin code, Resend key, Shopify client secret): they belong in Render → Environment only. This repository is public.
