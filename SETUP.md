# MYC STORES Engraving Portal – Setup (about 15 minutes)

| File | What it is |
|---|---|
| `Code.gs` | The server (saves sessions, templates, uploads, sends emails, checks Shopify) |
| `appsscript.json` | Apps Script settings: time zone (Trinidad), web-app access and the exact permissions the script asks for |
| `App.html` | The page customers and staff use |
| `Assets.html` | Your product photos, the 8 template pictures and the crest/oval frame artwork |
| `demo.html` | Offline demo: open it in a browser to try everything. It saves only in that browser. Admin passcode: `demo` |

Everything runs free on your Google account. Sessions are stored in a Google Sheet.

## 1. Create the sheet + script
1. Go to https://sheets.new while signed in to the Google account that should own the data. Name it **MYC Engraving Sessions**.
2. Menu **Extensions → Apps Script**.
3. Replace everything in `Code.gs` with the contents of `Code.gs` from this folder.
4. **+** next to Files → **HTML** → name it exactly `App` → paste `App.html`.
5. **+** → **HTML** → name it exactly `Assets` → paste `Assets.html` (it is large; give the paste a few seconds).
6. **Project Settings** (gear) → tick **Show "appsscript.json" manifest file in editor**. Back in the editor, open `appsscript.json` and replace it with the file from this folder.
7. **Save** (disk icon).

## 2. Set the admin passcode
**Project Settings** (gear) → **Script properties** → **Add script property** → Property `ADMIN_KEY`, Value: a strong passcode → **Save**.

To change it later you don't need Apps Script: open the admin panel → **Settings** → **Change admin code** (current code, then the new one twice, at least 8 characters).

## 3. Deploy
1. **Deploy → New deployment** → gear → **Web app**.
2. Execute as: **Me** · Who has access: **Anyone** → **Deploy**.
3. Approve the permissions (Advanced → Go to project; it is your own script). It asks for:
   - this spreadsheet only (orders and templates)
   - Google Drive (artwork uploads, laser files, mockup pictures)
   - sending email as you (order notifications)
   - connecting to external services (only used for the optional Shopify check)
4. Copy the **Web app URL** (ends in `/exec`).

## 4. Optional: check orders against Shopify
With this on, a customer can only start a design for an order that really exists in your Shopify store (not cancelled), and the phone number must match the order. The admin panel then shows ✓ and the order's line items.

1. Shopify admin → **Settings → Apps and sales channels → Develop apps** → **Create an app** (name: Engraving portal).
2. **Configure Admin API scopes** → tick **read_orders** (and **read_customers**) → **Save** → **Install app**.
3. Copy the **Admin API access token** (starts with `shpat_`). Shopify shows it once.
4. Apps Script → **Project Settings → Script properties**, add:
   - `SHOPIFY_STORE` = `your-store.myshopify.com`
   - `SHOPIFY_TOKEN` = the token
5. Admin → **Settings** now shows "Shopify order check: On".

If Shopify is down, customers can still start (the order is marked "could not check" for you to look at). Never share the token. Anyone with it can read your orders.

## 5. Your links
- Customer link: `<WEB APP URL>?order=1452` (the order number is pre-filled)
- Admin: `<WEB APP URL>?page=admin` (with Render: `https://engrave.mycstores.com/admin`)
- Data: the **Sessions** and **Templates** tabs of the sheet. Customer uploads go to Drive folder **MYC Engraving Uploads**; laser files go to **MYC Engraving Laser Files**; 1000×1000 pictures go to **MYC Engraving Mockups**.

Tip: Shopify → Online Store → Navigation → **URL Redirects**: `/engrave` → your web app URL, so you can send `mycstores.com/engrave`.

### Emails
- When a customer submits, you get an email (default **engravings@mycstores.com**; change it in Admin → **Settings**, several addresses allowed).
- If the customer gave an email, they get a confirmation. They also get an email when you change their status to *Changes requested* (with your note), *Approved*, *Ready* or *Completed*, if the **Email the customer** box is ticked when you save.
- Emails come from the Google account that deployed the script. A free Gmail account can send about 100 a day; Google Workspace 1,500. Admin → Settings shows how many are left today.

### WhatsApp message template
> Hi {name}! Your MYC STORES order #{order} is confirmed 🎉 Design your engraving here: {WEB APP URL}?order={order}
> Log in with the phone number from your order. You can save and come back any time before we approve it.

## 6. Optional: your own address with Render
Render shows the portal at your own address (e.g. `engrave.mycstores.com`). The app itself still runs on Google (orders stay in your sheet). Render only hosts the front page, which loads the Apps Script app inside it. The free static site plan is enough and never sleeps.

1. Do sections 1–3 first and copy the **Web app URL** (ends in `/exec`).
2. Go to https://render.com → **Get Started** → sign up with **GitHub** and allow access to the `myc-engraving-studio` repository.
3. **New + → Blueprint** → pick `devmycstores/myc-engraving-studio`. Render reads `render.yaml` from the repo.
4. It asks for **APPS_SCRIPT_URL**: paste the Web app URL → **Apply**.
5. Wait until the service shows **Live** (about a minute). Test:
   - `https://myc-engraving-studio.onrender.com/?order=1452`
   - `https://myc-engraving-studio.onrender.com/admin` (admin panel)
6. Your own address: Render → the service → **Settings → Custom Domains → Add** → `engrave.mycstores.com`. At your domain provider add the **CNAME** record Render shows (`engrave` → `myc-engraving-studio.onrender.com`). Render turns on HTTPS by itself once DNS works (minutes to a few hours).
7. Apps Script → **Project Settings → Script properties** → add `PUBLIC_URL` = `https://engrave.mycstores.com`. Emails and links to customers then use your address.
8. Use the new address in the WhatsApp template and the Shopify `/engrave` redirect.

Later: Render rebuilds by itself whenever the GitHub repo changes. A new Web app URL (a new deployment, not a new version) means changing **APPS_SCRIPT_URL** in Render → **Environment** and redeploying.

Test on an iPhone (Safari) once it is live. If a browser blocks the inside page, the customer can still use the Web app URL directly.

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
- **Download PNG (1000×1000)**: a square, high-resolution picture of the finished item (product photo, colour, engraving in place) on white. It downloads straight away and is also saved in the Drive folder **MYC Engraving Mockups**. Use it for the customer's approval message or social posts.
- **Laser file (SVG)**: saves the design, black, at the position's real width, to Drive.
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
- **Spreadsheet:** names and notes that start with `=`, `+`, `-` or `@` are stored as plain text, so they cannot run as formulas.
- **Engraving text:** only letters (accents allowed), numbers, spaces and simple punctuation. Emoji are blocked because the laser fonts cannot engrave them.
- **Uploads:** PNG, JPG, WEBP or PDF, up to 8 MB, at most 20 per order per hour.
- **Limits:** up to 10 items per order. At most 120 new orders an hour can be started, which stops someone filling your sheet with fake orders.
- Approved, Engraving, Ready and Completed orders can no longer be changed by the customer.
- Errors are logged in Apps Script → **Executions**.

## Updating the code later
Edit in Apps Script, then **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**. The URL stays the same.

### Developers: GitHub → Apps Script
The repository is set up for [clasp](https://github.com/google/clasp) (Google's command-line tool):
```
npm install
npx clasp login
npx clasp clone <SCRIPT_ID>        # once, creates .clasp.json (Script ID: Apps Script → Project Settings)
npm test                           # server tests (Node 18+), runs Code.gs against fake Google services
npm run push                       # tests, then uploads Code.gs, App.html, Assets.html, appsscript.json
DEPLOYMENT_ID=<id> npm run deploy  # tests, upload, and update the live web app (same URL)
```
- `npm run build` rebuilds `demo.html` after editing `App.html`.
- `npm run build:assets` rebuilds `Assets.html` from `tools/source/` (product photos, design pictures, frames) and the perspective maths in `tools/planes.py`. Needs Python with Pillow.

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
