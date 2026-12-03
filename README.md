# Sinai Collaterals backend

Backend for the Sinai Collaterals inventory tool. It is a separate app from the Next.js frontend.

Node.js and Express serve the HTTP API. Supabase Postgres is the database. The server checks every request against the role matrix. Hiding a button in the interface is not the control.

## What this version includes

This is the Core MVP from the PRD, and only the behaviour the current frontend already has:

- Sign-in, invitation acceptance, and password reset via email OTP (matches the frontend screens)
- ZeptoMail delivery for invites, reset codes, and new alerts (ALT-08)
- Users, the four roles, activate and deactivate, and protection of the last administrator
- Products, categories, units, search, and the inventory filters
- Batches and expiry, including a batch added after stock has already moved
- Stock updates: received, produced, removed, damaged, expired, corrected
- Negative stock, with an alert and an overview list
- Low-stock, out-of-stock, expiry, and negative-stock alerts, without a second active alert for the same condition
- Overview counts, open alerts, recent changes, negative balances, unassigned stock, and expiry watch
- Change log that cannot be edited
- Settings for the default minimum, the expiry window, recipients, categories, and units
- CSV export of the current inventory list

The permission matrix matches the Users and roles screen. Inventory Staff can create and edit products and can resolve alerts, because that screen grants those actions. The PRD still marks those two cells as waiting on the client.

## What this version does not include

These are out of scope, still waiting on the client, or marked as later work. They are not built:

- Spreadsheet import and opening-stock load (INV-14)
- Optional alerts on every stock update (ALT-03)
- A configurable inactivity timeout (AUTH-03). Sessions expire after 12 hours.
- Recipes, production scheduling, stocktaking, suppliers, purchase orders, barcode scanning, multi-location stock, SMS, and forecasting
- A returned stock-update type. The overview still returns the Returned card so it matches the five cards on the screen. The value is 0 until a returned movement exists in Core.

## Setup

1. Create a Supabase project.
2. Run `supabase/schema.sql` in the SQL editor. If the project already had the older schema, also run `supabase/migration_otp.sql`.
3. Copy `.env.example` to `.env` and fill in Supabase, JWT secret, the first administrator, and ZeptoMail.
4. In ZeptoMail, create a Mail Agent, verify the from domain, copy the Send Mail Token into `ZEPTOMAIL_TOKEN`, and set `MAIL_FROM` to a verified address.
5. Install and start:

```bash
npm install
npm start
```

The backend listens on port 4000. The browser app on port 3000 is allowed by default.

`STORE=memory` runs without Supabase. Use that only on a local machine. Do not put real stock in it.

If `ZEPTOMAIL_TOKEN` or `MAIL_FROM` is empty, invite/reset/alert emails are skipped and logged. `EXPOSE_RESET_TOKEN=true` returns the invite token or reset OTP in the API response for local testing. Leave it false when ZeptoMail is live.

## Checks

```bash
npm test
```

The tests cover duplicate SKUs, negative stock, late batches, alert duplication, role checks, deactivation, and the last administrator.
