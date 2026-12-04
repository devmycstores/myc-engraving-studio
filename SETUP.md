# MYC STORES Engraving Portal – Setup on Render (about 20 minutes)

| Part | What it is |
|---|---|
| `server/` | The server (Node.js): saves orders, templates and uploads in Postgres, sends emails with Resend, checks Shopify |
| `App.html` | The page customers and staff use |
| `Assets.html` | Your product photos, the 8 template pictures and the crest/oval frame artwork |
| `render.yaml` | Tells Render what to create: the web server and its database |
| `demo.html` | Offline demo: open it in a browser to try everything. It saves only in that browser. Admin passcode: `demo` |

Everything runs on Render: the web server and a Postgres database (orders, templates, uploaded artwork). Emails go out through Resend.
Cost: Render's smallest always-on web service plus its smallest paid database (Render shows the price before you confirm). Resend's free plan covers about 3,000 emails a month.

## 1. Resend (emails)
1. https://resend.com → sign up → **Domains → Add domain** → `mycstores.com`.
2. Resend shows a few DNS records (TXT / MX). Add them where you manage `mycstores.com` (e.g. Shopify → Settings → Domains, or your domain provider) → back in Resend click **Verify**. It can take from minutes to a few hours.
3. **API Keys → Create API key** (permission: Sending access). Copy it (starts with `re_`). Keep it secret: never put it in GitHub, a chat or an email.

Until the domain is verified, emails are not sent (everything else works).

## 2. Create everything on Render
1. https://render.com → sign in with **GitHub** and allow access to `myc-engraving-studio`.
2. If you made a Web Service or Static Site for this portal earlier, delete it first: open it → **Settings** → bottom → **Delete**.
3. **New + → Blueprint** → pick `devmycstores/myc-engraving-studio` → Render reads `render.yaml` and lists:
   - **myc-engraving-studio** (web service)
   - **myc-engraving-db** (Postgres database)
4. It asks for two values:
   - `ADMIN_KEY`: your admin code (at least 8 characters; you can change it later in the admin panel)
   - `RESEND_API_KEY`: the key from step 1
5. **Apply**. The first build takes 2–4 minutes. Wait for **Live**.
6. Test (your address is shown at the top of the service, e.g. `https://myc-engraving-studio.onrender.com`):
   - Customer: `https://myc-engraving-studio.onrender.com/?order=1452`
   - Admin: `https://myc-engraving-studio.onrender.com/admin`

`MAIL_FROM` is set to `MYC STORES <engravings@mycstores.com>`. Change it in **Environment** if you send from another address (it must be on the domain you verified in Resend).

## 3. Your own address (engrave.mycstores.com)
1. Render → **myc-engraving-studio → Settings → Custom Domains → Add** → `engrave.mycstores.com`.
2. Where you manage `mycstores.com`, add the **CNAME** record Render shows: `engrave` → `myc-engraving-studio.onrender.com`. Render turns on HTTPS by itself once it works.
3. Render → **Environment → Add environment variable**: `PUBLIC_URL` = `https://engrave.mycstores.com` → **Save, rebuild and deploy**. Email links then use your address.

## 4. Optional: check orders against Shopify
With this on, a customer can only start a design for an order that really exists in your Shopify store (not cancelled), and the phone number must match the order. The admin panel then shows ✓ and the order's line items.

1. Go to **dev.shopify.com** (Dev Dashboard), signed in as the store owner → **Apps → Create app** → name it "Engraving portal".
2. In the app's **Versions** (Configuration), set **Admin API scopes**: `read_orders` and `read_customers`. Leave the app URL as it is (nothing loads inside Shopify). **Release** the version.
3. **Home → Install app** → pick your store → **Install**.
4. **Settings** → copy the **Client ID** and **Client secret**.
5. Render → your service → **Environment**, add:
   - `SHOPIFY_STORE` = `your-store.myshopify.com` (Shopify admin → Settings → Domains; or the `abc123` in `admin.shopify.com/store/abc123`)
   - `SHOPIFY_CLIENT_ID` = the Client ID
   - `SHOPIFY_CLIENT_SECRET` = the Client secret
   → **Save, rebuild and deploy**. The server gets a 24-hour Shopify token by itself and renews it.
6. Admin → **Settings** now shows "Shopify order check: On". Start a test order with a real order number and its phone: the admin list should show ✓ Matches Shopify order.

If the check says "could not check … Shopify token HTTP 400 … shop_not_permitted", the app and the store are not in the same Shopify organization: in the Dev Dashboard check that the store is listed under the same organization as the app.

Older apps made in Shopify admin (Develop apps) still work: set `SHOPIFY_TOKEN` = their `shpat_…` token instead of the client ID and secret.

If Shopify is down, customers can still start (the order is marked "could not check" for you to look at). Never share the client secret or token.

## 5. Your links
- Customer link: `https://engrave.mycstores.com/?order=1452` (the order number is pre-filled)
- Admin: `https://engrave.mycstores.com/admin`
- Shopify → Online Store → Navigation → **URL Redirects**: `/engrave` → `https://engrave.mycstores.com`, so you can send `mycstores.com/engrave`.

### Emails
- When a customer submits, you get an email (default **engravings@mycstores.com**; change it in Admin → **Settings**, several addresses allowed).
- If the customer gave an email, they get a confirmation. They also get an email when you change their status to *Changes requested* (with your note), *Approved*, *Ready* or *Completed*, if the **Email the customer** box is ticked when you save.
- Admin → Settings says if emails are off (no `RESEND_API_KEY` / `MAIL_FROM`). Sent emails and any failures are listed in Resend → **Emails**.

### WhatsApp message template
> Hi {name}! Your MYC STORES order #{order} is confirmed 🎉 Design your engraving here: https://engrave.mycstores.com/?order={order}
> Log in with the phone number from your order. You can save and come back any time before we approve it.

## Data and backups
- Orders, templates and uploaded artwork are in the Postgres database. **Export CSV** in the admin panel gives you every order as a spreadsheet.
- Render backs up paid databases automatically (Render → **myc-engraving-db → Recovery**).
- Deleting an order in the admin panel also deletes its uploaded artwork.
- Server errors are in Render → **myc-engraving-studio → Logs**.

## Updating
Every push to the `main` branch on GitHub redeploys the portal by itself (about 2 minutes). Orders stay in the database.

### Developers
```
npm install
npm test                                   # server tests (Node 20+)
ADMIN_KEY=local-admin-123 npm start        # http://localhost:3000 (no DATABASE_URL: orders kept in memory)
DATABASE_URL=postgres://… npm start         # against a real Postgres
TEST_DATABASE_URL=postgres://… npm test     # also run the tests against Postgres (it empties the tables)
```
- `npm run build` rebuilds `demo.html` after editing `App.html`.
- `npm run build:assets` rebuilds `Assets.html` from `tools/source/` (product photos, design pictures, frames) and the perspective maths in `tools/planes.py`. Needs Python with Pillow.

## What customers do
1. Enter order number + full phone number (it becomes +1868… automatically). The first visit claims the order; after that only the same phone number opens it.
2. Pick the product and colour. The preview uses your real product photo, recoloured.
3. Choose **Choose a template** (your 8 designs) or **Upload your own** (photo/complex add-on).
4. Click a template, pick a position, and type their name and/or initials. The preview updates live.
   - Passport holder: front cover centre (the only position).
   - Toiletry bag: Top Lid, Front Centre, Bottom Right Corner.
5. Review → Submit → **Send on WhatsApp** (wa.me/18682669037) or **Email engravings@mycstores.com**.

## Admin
**Orders tab**
- Every session, filter by status, search, preview of each item.
- **History** at the bottom of each order: when it was started, submitted, and every status change.
- **Export CSV**: every order and item as a spreadsheet file (opens in Excel / Google Sheets).
- **Download PNG (1000×1000)**: a square, high-resolution picture of the finished item (product photo, colour, engraving in place) on white. Use it for the customer's approval message or social posts.
- **Laser file (SVG)**: downloads the design, black, at the position's real width.
  The text uses Google Fonts. Install them on the laser PC, or convert text to outlines in your design software:
  Abril Fatface, Playfair Display, Lobster, Italianno, Great Vibes, Montserrat.
- Status flow: Draft → Submitted → Changes requested (customer sees your note and can edit) → Approved / Engraving / Ready / Completed (customer can no longer edit).

**Settings tab**
- **Email notifications**: where new designs are emailed, and whether customers get emails.
- **Shopify order check**: shows if it is on.
- **Change admin code**: type the current code and the new one twice. Everyone then signs in with the new code.

**Templates & positions tab** (no code needed)
- Turn any template on/off, and choose which products it is offered on.
- Turn engraving positions on/off per product, and set each position's engraving width in mm (used for the laser file).
- **Add a new template**: upload a black-on-white picture of the design and choose what the customer fills in (initials and/or name) and which products it is offered on.
  New templates show in the picker with your picture, and the preview shows that picture engraved on the item.
  Our designer sets the customer's text in that style.
- Delete templates you added (the 8 built-in ones can only be turned off).

## Security built in
- **Customers:** an order opens only with the phone number it was started with (last 7 digits must match). After 6 wrong numbers the order is locked for 30 minutes. With the Shopify check on, the order must exist and the phone must match Shopify.
- **Admin:** after 10 wrong admin codes, admin sign-in pauses for 15 minutes. Use a long code. Anyone with it can see every order.
- **Admin code:** once you change it in the panel it is stored scrambled (hashed), never as plain text.
- **CSV export:** text that starts with `=`, `@` and similar is escaped, so it cannot run as a formula in Excel.
- **Files:** uploaded artwork links are long random addresses that cannot be guessed.
- **Engraving text:** only letters (accents allowed), numbers, spaces and simple punctuation. Emoji are blocked because the laser fonts cannot engrave them.
- **Uploads:** PNG, JPG, WEBP or PDF, up to 8 MB, at most 20 per order per hour.
- **Limits:** up to 10 items per order. At most 120 new orders an hour can be started, which stops someone filling your database with fake orders.
- Approved, Engraving, Ready and Completed orders can no longer be changed by the customer.
- Errors are logged in Render → **Logs**.

## Engraving colours (shown in the preview)
- Passport holder: **black** on every colour.
- Toiletry bag: **dark grey** on Black, **gold** on Brown.
- To change them, edit `INK` near the top of the script in `App.html`.

## Realistic placement (After Effects)
The folder `after-effects/` holds **MYC Engraving Positions.aep** (After Effects project) and its renders:

| Comp | Render |
|---|---|
| Toiletry Bag - Engraving Positions (brown, gold ink) | `render-brown-all-positions.png` |
| Toiletry Bag (Black) - Engraving Positions (dark grey ink) | `render-black-all-positions.png` |
| Passport Holder - Front Cover (black ink) | `render-passport-front.png` |

- Each position (Top Lid, Front Centre, Bottom Right Corner, passport front cover) is a layer with a **Corner Pin**. Its 4 corners follow the edges of the panel it sits on, so the engraving has the same perspective as the leather.
- *Ink colour* (Fill) sets the colour. *Laser deboss* (Bevel Alpha) and *Soften* make it look pressed into the leather.
- To mock up a customer's design: save its **Laser file (SVG)** from the admin (or a PNG of it), then right-click **Engraving artwork** in the Project panel → Replace Footage. All comps update together.
- The portal's live preview uses the same 4 corners for both products, so what customers see matches the renders.

## Built-in templates (from your "Engraving Template" folder)
| # | Name in portal | Customer fills in |
|---|---|---|
| 1 | Split monogram | 2 initials + name |
| 2 | Classic initials | name or initials |
| 3 | Bold script | name or initials |
| 4 | Crowned monogram | initials + name |
| 5 | Signature & heart | name or initials |
| 6 | Royal crest | 1 initial + name on the ribbon (your crest artwork) |
| 7 | Oval frame | 1 initial (your oval artwork) |
| 8 | Script name | name |
