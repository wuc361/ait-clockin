# AIT Clockin — Shared Kiosk Attendance

This branch changes the prototype from employee-phone SMS sign-in to a shared-tablet kiosk.

## Operating model
- One tablet is assigned to one configured site (guard post).
- Employee enters employee ID + personal 4–8 digit PIN on the shared tablet.
- The Worker issues a short-lived signed challenge that refreshes automatically. No employee phone or QR scanner is needed.
- The server derives the attendance date and timestamp using Asia/Taipei; the client cannot submit its own time or site.
- One check-in and one check-out per employee per Taipei calendar day; check-out requires check-in.
- Admin console provisions sites, employees, kiosk IDs/activation codes, and reads daily attendance.

## Free-first infrastructure
- GitHub Pages serves `index.html` and `admin.html`.
- Cloudflare Worker handles all privileged writes and PIN validation.
- Cloudflare D1 stores site, employee, kiosk, and attendance records.
- No Firebase Phone Auth, SMS, Firebase Cloud Functions, paid Worker plan, or billing card is required.
- Free quotas are finite. Monitor Worker/D1 usage; the service may reject requests after quota exhaustion.

## Deployment (not yet production-ready)
1. Create a D1 database named `ait-clockin` in Cloudflare.
2. Replace `REPLACE_WITH_D1_DATABASE_ID` in `wrangler.toml` with its ID.
3. Apply `worker/schema.sql` to the D1 database.
4. Deploy `worker/index.js` as Worker `ait-clockin-kiosk`, with D1 binding `DB`.
5. Set Worker secrets `ADMIN_KEY` and `CHALLENGE_SECRET` (use long random values; never commit them).
6. The kiosk page is configured to use `https://ait-clockin-kiosk.k-k-nunu.workers.dev`.
7. Publish this branch to GitHub Pages only after the Worker is deployed and the initial site/employee/kiosk records are provisioned.

## First-time setup
1. Open `admin.html`, enter Worker URL and `ADMIN_KEY`.
2. Create each physical guard post as a site.
3. Create employees with unique employee IDs and temporary PINs; distribute PINs privately.
4. Create each tablet with a unique kiosk ID, select its site, and generate a one-time activation code (12+ characters).
5. On the tablet, open the kiosk page and activate it. Activation code is consumed once.
6. Test check-in, duplicate rejection, check-out, and location/site reporting before operational use.

## Important limitations before production
- The current Worker is a first implementation, not a certified attendance system. Add brute-force throttling, administrator audit logs, kiosk revocation/deactivation, and export/backup before broad rollout.
- The D1 schema is new. Existing Firestore `attendance` documents are not automatically migrated or deleted; export/backup and an explicit migration plan are needed if historical records must be consolidated.
- Configure the exact site list and employee roster with the organization before go-live. Do not use guessed locations or sample identities.
- Protect the tablets physically (kiosk/locked browser mode); a browser token alone cannot stop someone with physical access from tampering with the device.
- Check local labor/privacy rules and obtain the required internal approval for employee attendance data collection.
