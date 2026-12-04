# Evalendar

Double-click **Start Evalendar.bat** to open the monthly procedure calendar on this computer. It runs at `http://localhost:8126`. The local server uses Python 3.9+ with the America/Chicago timezone database (on Windows, the Python package is `tzdata`). A command-line launch is `python server.py --open`.

## Record a case

1. Select the day and procedure. Time starts at the current Central time and can be changed. Vaginal delivery, C-section, and perineal repair have shortcuts. Search the full catalog for other procedures, or add several to the same encounter.
2. Check the suggested physician. For a hospital delivery, the FMIS attending covers noon through 16:59. OB night cover runs from 17:00 through 11:59 the next day, across month boundaries. These rules also apply on off-service rotations. Overlaps offer a choice. Missing coverage leaves the physician field open. A manual night-cover assignment can be reused for the rest of that coverage window.
3. **Save draft** keeps the entry on this browser. **Review for E*Value** checks the required fields and shows the recipient and every procedure role. The submit button names the physician it will email (**Submit and email …**). Submission can email the physician immediately. If E*Value refuses the entry, it stays an editable draft and the reason is shown. An interrupted submission is marked **Verify in E*Value**: check the official log, then open the entry and choose **It is in E*Value** or **Not there, edit and resend**. Calendar days show ✎ for drafts, ! for entries to verify, and ✓ for submitted ones. **Delete draft** appears while editing a saved draft.

## Settings and data

- On first open, a welcome screen asks for the E*Value login and then your name. **Keep me signed in on this device** is ticked by default; untick it on a shared computer and the sign-in lasts only for that tab. Settings also holds the theme (light, dark, or match device) and accent color, saved on this device. Once your name is set, the header greets you with a random compliment, sometimes using current Tulsa weather from wttr.in.
- **Settings → Amion schedule** lists residents from Amion; pick your name. Schedule settings save as you change them. The duty-hours proxy provides dated resident rotations and program shifts. An optional program code enables the Amion faculty block grid. If the program uses a different name for its OB night faculty assignment, enter its exact label. OB1-D and OB1-N are resident shifts.
- The local host reads the sibling `ihi_sjmc_accuity/amion_shifts.json` as a fallback. This snapshot contains FMIS attending assignments and a limited set of resident shifts. Set `EVALENDAR_SHIFTS` to use another cache in the same format. Live schedules are requested when opening or refreshing a month. The footer shows which source was available.
- **Settings → E*Value account** uses the existing encounter logger’s proxy. Signing in refreshes the program catalog and enables the supervisor directory. The session token is kept in this browser (or only in this tab when **Keep me signed in** is unticked); the page never stores the password. A schedule suggestion must resolve to an E*Value supervisor ID before submission.
- The bundled catalog contains program lookup IDs and labels extracted from the existing encounter logger’s lookup responses. Site, care setting, and supervision start with the previous logger’s defaults. Deliveries also start with adult and female selected. All appear in review. Correct these under **Encounter details** or in each procedure’s role selector.
- The date is submitted to E*Value. Time is used locally to match coverage. Drafts and this app’s submission history stay in this browser profile. A draft keeps its optional notes and encounter tag; once submitted, only the procedure, date, time and physician are kept. Use a personal device/profile. My entries shows cases recorded through this app. Clearing browser data clears local entries, and **Sign out** offers to remove them. Safari clears a site's storage after seven days without a visit; adding Evalendar to the Home Screen (Share → Add to Home Screen) avoids that.
- The local launcher uses the existing proxies directly. The hosted build uses a same-origin Cloudflare Worker. Case history remains in the resident's browser in both versions.

## Verification

`node --test test_calendar.mjs` checks coverage boundaries, overnight carryover, ambiguity, and resident exclusion. `python -m unittest test_flow` runs the mobile calendar-to-submission flow in isolated Playwright browser sessions with mocked external endpoints. It also checks a lost submission response. The browser test uses Microsoft Edge by default and accepts a Chromium channel through `TEST_BROWSER`.


## Host on Cloudflare Workers

The site runs as the Cloudflare Worker `evalendar` at `https://evalendar.robbiemed.org` (see `wrangler.toml`). Deploy with `node scripts/build-pages.mjs && npx wrangler deploy`. The build publishes the application assets to `dist`; `worker.js` runs first on every request, redirects plain HTTP to HTTPS, adds the browser security headers (including HSTS), and serves the API in `functions/api` under `/api/*`. Sign-in is limited to 10 attempts per IP address per minute (`LOGIN_LIMIT` in `wrangler.toml`). Pushing to GitHub does not deploy. GitHub Pages alone can serve the frontend, but the authenticated schedule and submission routes require a backend.

The Worker needs two secrets: `AMION_PROGRAM_KEY` (the program's Amion code) and `SESSION_KEY` (random base64 bytes that encrypt sign-in sessions). Set each with `npx wrangler secret put <NAME>`. The backend refuses requests when either is absent. A third, `DH_SERVICE_KEY`, must match the duty-hours proxy's `DH_SERVICE_KEY` once that proxy requires it; the Worker sends it as `X-Service-Key` on schedule requests. The local launcher has no such key, so it then shows only the saved schedule snapshot.

Both are set on the live Worker.

Hosted residents sign in with E*Value, then pick their name from the Amion resident list in Settings, the same way the time logger works. Anyone whose E*Value sign-in succeeds through the program's proxy can use the site. Sessions last eight hours. Unless **Keep me signed in** is unticked, signing in also sets a 90-day HttpOnly `ev_remember` cookie holding the E*Value login and chosen Amion name, AES-GCM encrypted with `SESSION_KEY`; each automatic sign-in renews it. The app uses it to sign back in automatically when a session expires or when Safari purges the site's local storage after seven days without a visit. Sign out clears it, and rotating `SESSION_KEY` invalidates every remembered login. The Amion program key stays server-side and is sent only to the duty-hours proxy and Amion. Cloudflare processes login and submission traffic as a proxy. Use the residency's approved hosting account and data-handling configuration before enabling real cases.

Verify locally with `node scripts/build-pages.mjs`, `node --test test_hosting.mjs test_calendar.mjs`, and `python -m unittest test_flow`. The hosting test uses synthetic identities and mocked upstream services.
