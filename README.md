# MYC STORES – Engraving Portal

Customers pick a template, position and text for their laser engraving (passport holder, toiletry bag), save and come back, then send it to MYC STORES on WhatsApp or by email. Staff track every order in the admin panel.

| File | What it is |
|---|---|
| `Code.gs` | Google Apps Script server (Google Sheet storage, Drive files) |
| `App.html` | Customer + admin page |
| `Assets.html` | Product photos, template pictures, crest/oval artwork |
| `demo.html` | Offline demo (open in a browser; admin passcode `demo`) |
| `appsscript.json` | Apps Script manifest (time zone, web-app access, permissions) |
| `after-effects/` | After Effects project + renders for realistic engraving placement |
| `render.yaml`, `web/` | Optional Render front page at your own address (see SETUP.md section 6) |
| `tests/` | Server tests: `npm test` runs Code.gs against fake Google services |
| `tools/` | Rebuild `Assets.html` / `demo.html` from the source photos and artwork |

Setup, Shopify order check, emails, security and deployment: see [SETUP.md](SETUP.md).
