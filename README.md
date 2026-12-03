# Evalendar

Double-click **Start Evalendar.bat** to open the monthly procedure calendar on this computer. It runs at `http://localhost:8126`. The local server uses Python 3.9+ with the America/Chicago timezone database (on Windows, the Python package is `tzdata`). A command-line launch is `python server.py --open`.

## Record a case

1. Select the day and procedure. Time starts at the current Central time and can be changed. Vaginal delivery, C-section, and perineal repair have shortcuts. Search the full catalog for other procedures, or add several to the same encounter.
2. Check the suggested physician. For a hospital delivery, the FMIS attending covers noon through 16:59. OB night cover runs from 17:00 through 11:59 the next day, across month boundaries. These rules also apply on off-service rotations. Overlaps offer a choice. Missing coverage leaves the physician field open. A manual night-cover assignment can be reused for the rest of that coverage window.
3. **Save draft** keeps the entry on this browser. **Review for E*Value** checks the required fields and shows the recipient and every procedure role. Submitting requires confirming the named physician and pressing **Submit to E*Value**. Submission can email the physician immediately. An interrupted submission stays marked **Verify in E*Value**. Check the official log before recording it again.

## Connections and data

- **Connections → Amion schedule** accepts the resident name used on Amion. The duty-hours proxy provides dated resident rotations and program shifts. An optional program code enables the Amion faculty block grid. If the program uses a different name for its OB night faculty assignment, enter its exact label. OB1-D and OB1-N are resident shifts.
- The local host reads the sibling `ihi_sjmc_accuity/amion_shifts.json` as a fallback. This snapshot contains FMIS attending assignments and a limited set of resident shifts. Set `EVALENDAR_SHIFTS` to use another cache in the same format. Live schedules are requested when opening or refreshing a month. The footer shows which source was available.
- **Connections → E*Value account** uses the existing encounter logger’s proxy. Signing in refreshes the program catalog and enables the supervisor directory. The application keeps its session token in this tab and does not persist the password. A schedule suggestion must resolve to an E*Value supervisor ID before submission.
- The bundled catalog contains program lookup IDs and labels extracted from the existing encounter logger’s lookup responses. Site, care setting, and supervision start with the previous logger’s defaults. Deliveries also start with adult and female selected. All appear in review. Correct these under **Encounter details** or in each procedure’s role selector.
- The date is submitted to E*Value. Time is used locally to match coverage. Drafts and this app’s submission history, including optional notes and encounter tags, stay in this browser profile. Use a personal device/profile. My entries shows cases recorded through this app. Clearing browser data clears local entries.
- The local launcher uses the existing proxies directly. The hosted build uses same-origin Cloudflare Pages Functions. Case history remains in the resident's browser in both versions.

## Verification

`node --test test_calendar.mjs` checks coverage boundaries, overnight carryover, ambiguity, and resident exclusion. `python -m unittest test_flow` runs the mobile calendar-to-submission flow in isolated Playwright browser sessions with mocked external endpoints. It also checks a lost submission response. The browser test uses Microsoft Edge by default and accepts a Chromium channel through `TEST_BROWSER`.


## Host on Cloudflare Pages from GitHub

Connect the `robbie-med/evalendar` GitHub repository to a Cloudflare **Pages** project named `evalendar`. Use the repository root, build command `node scripts/build-pages.mjs`, and output directory `dist`. The build publishes the five application assets and browser security headers. Pages also deploys the API in `functions/api`. GitHub Pages alone can serve the frontend, but the authenticated schedule and submission routes require a backend.

Run `python scripts/hosting_secrets.py` locally. Enter the program's Amion key and each authorized resident's E*Value username and Amion name. The script creates a gitignored private file, `.secrets.local.json`, containing the Amion key, a random 256-bit secret and keyed HMACs of both resident identifiers. Preserve this file privately to update membership later. Re-running the script can add a resident or remove an account by entering its username and leaving the Amion name empty.

With the intended Cloudflare account authenticated, run `npx wrangler pages secret bulk .secrets.local.json --project-name evalendar` and redeploy the production build. Configure preview secrets separately only for authorized preview environments. The backend refuses requests when required secrets are absent. Optionally set `OB_NIGHT_ASSIGNMENT` to the program's exact faculty shift label if the built-in aliases do not match.

Hosted residents sign in with E*Value, then enter their own Amion name in Connections. The backend checks the roster and successful upstream login, binds the resulting session to that account for at most eight hours, and checks membership again on subsequent requests. The Amion program key is sent server-to-server to the program's existing duty-hours proxy and Amion. Browsers receive faculty coverage and their own shifts. Cloudflare processes login and submission traffic as a proxy. Use the residency's approved hosting account and data-handling configuration before enabling real cases.

Verify locally with `node scripts/build-pages.mjs`, `node --test test_hosting.mjs test_calendar.mjs`, and `python -m unittest test_flow`. The hosting test uses synthetic identities and mocked upstream services.
