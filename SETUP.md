# MYC STORES Engraving Portal – Setup (about 10 minutes)

| File | What it is |
|---|---|
| `Code.gs` | The server (saves sessions, templates, uploads) |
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
6. **Save** (disk icon).

## 2. Set the admin passcode
**Project Settings** (gear) → **Script properties** → **Add script property** → Property `ADMIN_KEY`, Value: a strong passcode → **Save**.

To change it later you don't need Apps Script: open the admin panel → **Settings** → **Change admin code** (current code, then the new one twice, at least 8 characters).

## 3. Deploy
1. **Deploy → New deployment** → gear → **Web app**.
2. Execute as: **Me** · Who has access: **Anyone** → **Deploy**.
3. Approve the permissions (Advanced → Go to project; it is your own script).
4. Copy the **Web app URL** (ends in `/exec`).

## 4. Your links
- Customer link: `<WEB APP URL>?order=1452` (the order number is pre-filled)
- Admin: `<WEB APP URL>?page=admin`
- Data: the **Sessions** and **Templates** tabs of the sheet. Customer uploads go to Drive folder **MYC Engraving Uploads**; laser files go to **MYC Engraving Laser Files**; 1000×1000 pictures go to **MYC Engraving Mockups**.

Tip: Shopify → Online Store → Navigation → **URL Redirects**: `/engrave` → your web app URL, so you can send `mycstores.com/engrave`.

### WhatsApp message template
> Hi {name}! Your MYC STORES order #{order} is confirmed 🎉 Design your engraving here: {WEB APP URL}?order={order}
> Log in with the phone number from your order. You can save and come back any time before we approve it.

## What customers do
1. Enter order number + phone number. The first visit claims the order.
2. Pick the product and colour. The preview uses your real product photo, recoloured.
3. Choose **Choose a template** (your 8 designs) or **Upload your own** (photo/complex add-on).
4. Click a template, pick a position, and type their name and/or initials. The preview updates live.
   - Passport holder: front cover centre (the only position).
   - Toiletry bag: Top Lid, Front Centre, Bottom Right Corner.
5. Review → Submit → **Send on WhatsApp** (wa.me/18682669037) or **Email engravings@mycstores.com**.

## Admin
**Orders tab**
- Every session, filter by status, search, preview of each item.
- **Download PNG (1000×1000)**: a square, high-resolution picture of the finished item (product photo, colour, engraving in place) on white. It downloads straight away and is also saved in the Drive folder **MYC Engraving Mockups**. Use it for the customer's approval message or social posts.
- **Laser file (SVG)**: saves the design, black, at the position's real width, to Drive.
  The text uses Google Fonts. Install them on the laser PC, or convert text to outlines in your design software:
  Abril Fatface, Playfair Display, Lobster, Italianno, Great Vibes, Montserrat.
- Status flow: Draft → Submitted → Changes requested (customer sees your note and can edit) → Approved / Engraving / Ready / Completed (customer can no longer edit).

**Settings tab**
- **Change admin code**: type the current code and the new one twice. Everyone then signs in with the new code.

**Templates & positions tab** (no code needed)
- Turn any template on/off, and choose which products it is offered on.
- Turn engraving positions on/off per product, and set each position's engraving width in mm (used for the laser file).
- **Add a new template**: upload a black-on-white picture of the design and choose what the customer fills in (initials and/or name) and which products it is offered on.
  New templates show in the picker with your picture, and the preview shows that picture engraved on the item.
  Our designer sets the customer's text in that style.
- Delete templates you added (the 8 built-in ones can only be turned off).

## Updating the code later
Edit in Apps Script, then **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**. The URL stays the same.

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
