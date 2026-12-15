# LBTrack

LBCO Contracting field logs for foremen - https://lbtrack.lbcocontracting.com

- Foremen create an account with their @lbcocontracting.com email (email must be confirmed).
- Field Log and Force Account Ticket are rebuilt from the LBCO Jotform forms (`layout.js`). Every form saves automatically as a draft in the foreman's account ("My drafts") and works with no signal.
- "Send to office" sends the finished form to the same Jotform form, so Jotform reports, emails and PDFs keep working. Forms sent with no signal wait on the phone and send when signal returns.
- Dropdown lists (employees, equipment, suppliers, sites, line items) are kept in the private database, not in this public code. Admins edit them in the app (Admin: dropdown lists).
- Accounts and drafts: Firebase project `lbtrack-919af` (Auth + Firestore, region Montreal). Security rules: `firestore.rules`.

If a Jotform form changes (new field, new job line items), `layout.js` must be regenerated to match.
