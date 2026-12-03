"""Isolated browser regression. All external requests are intercepted with fixtures."""
import json
import os
import threading
import unittest
from datetime import datetime, timezone
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect
from server import Handler, ThreadingHTTPServer, ROOT


class CalendarFlow(unittest.TestCase):
    def test_calendar_to_review(self):
        self.run_flow(lose_response=False)

    def test_lost_submission_response(self):
        self.run_flow(lose_response=True)

    def run_flow(self, lose_response):
        catalog = json.loads((ROOT / "catalog.json").read_text(encoding="utf-8-sig"))
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        submitted = []
        rows = [
            dict(date="2026-12-01", s="07:30", e="17:00", name="Day", assignment="FMIS"),
            dict(date="2026-12-01", s="17:00", e="07:00", name="Night", assignment="OB Night Cover"),
        ]

        def fixture(route):
            url = urlsplit(route.request.url)
            if url.hostname == "127.0.0.1":
                if url.path != "/schedule":
                    return route.continue_()
                data = {"available": True, "rows": [
                    dict(start="2026-12-01T07:30", end="2026-12-01T17:00", name="Day", assignment="FMIS")
                ]}
            elif url.path == "/login":
                data = dict(ok=True, session="test-only", userID="fixture-user")
            elif url.path == "/lookups":
                data = dict(ok=True, **catalog)
            elif url.path == "/supervisors":
                data = dict(ok=True, supervisors=[dict(id="9001", name="Night, Test")])
            elif url.path == "/save":
                submitted.append(route.request.post_data_json)
                if lose_response:
                    return route.abort()
                data = {"ok": True}
            elif url.path == "/amion":
                data = dict(ok=True, rows=rows)
            else:
                return route.abort()
            route.fulfill(json=data)

        with sync_playwright() as p:
            browser = p.chromium.launch(channel=os.environ.get("TEST_BROWSER", "msedge"))
            page = browser.new_page(timezone_id="America/Chicago", viewport={"width": 390, "height": 844})
            page.route("**/*", fixture)
            page.clock.set_fixed_time(datetime(2026, 12, 2, 19, tzinfo=timezone.utc))
            page.goto(f"http://127.0.0.1:{server.server_port}")
            expect(page.locator("#splash")).to_be_visible()
            page.locator("#splashSkip").click()
            page.get_by_role("button", name="Tue, December 1, 2026").click()
            page.get_by_role("button", name="Vaginal delivery", exact=True).click()
            page.locator("#time").fill("12:00")
            expect(page.locator("#faculty")).to_have_value("Day")
            page.locator("#activity").select_option(label="FMIS I")
            page.locator("#faculty").fill("Correction")
            page.locator("#draft").click()
            expect(page.locator("#dayEntries")).to_contain_text("Correction")
            page.reload()
            page.locator("#showLogs").click()
            page.locator("#allEntries button").first.click()
            expect(page.locator("#faculty")).to_have_value("Correction")
            expect(page.locator("#time")).to_have_value("12:00")
            page.locator("#account").click()
            page.locator("#username").fill("fixture")
            page.locator("#password").fill("fixture")
            page.locator("#login").click()
            expect(page.locator("#setup")).not_to_be_visible()
            page.locator("#time").fill("17:00")
            expect(page.locator("#faculty")).to_have_value("Night, Test")
            page.locator("#review").click()
            expect(page.locator("#reviewBody")).to_contain_text("Submitting immediately emails Night, Test")
            expect(page.locator("#send")).to_be_disabled()
            page.locator("#back").click()
            self.assertEqual(submitted, [])
            page.locator("#review").click()
            page.locator("#confirmRecipient").check()
            page.locator("#send").click()
            expect(page.locator("#dayEntries")).to_contain_text(
                "Verify in E*Value" if lose_response else "Submitted"
            )
            self.assertEqual(len(submitted), 1)
            self.assertEqual(submitted[0]["date"], "12/01/2026")
            self.assertEqual(submitted[0]["supervisorID"], "9001")
            self.assertEqual(submitted[0]["procedures"][0]["procedureName"], "Vaginal Delivery ***")
            page.reload()
            page.locator("#showLogs").click()
            page.locator("#allEntries button").first.click()
            expect(page.locator("#send")).not_to_be_visible()
            self.assertEqual(len(submitted), 1)
            browser.close()


if __name__ == "__main__":
    unittest.main()
