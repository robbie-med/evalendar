import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { onRequest } from "./functions/api/[[path]].js";

test("hosted requests enforce membership and disclose only authorized schedule rows", async (t) => {
  const secret = randomBytes(32);
  const hash = (purpose, text) =>
    createHmac("sha256", secret)
      .update(purpose + "|" + text)
      .digest("hex");
  const env = {
    AMION_PROGRAM_KEY: "fixture-program",
    ROSTER_KEY: secret.toString("base64"),
    RESIDENT_HASHES: JSON.stringify({
      [hash("login", "resident@example.test")]: hash("amion", "residentone"),
    }),
  };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const u = new URL(url);
    calls.push(u.pathname);
    if (u.pathname === "/login")
      return Response.json({
        ok: true,
        session: "fixture-session",
        userID: "1",
      });
    if (u.pathname === "/amion") {
      assert.equal(u.searchParams.get("lo"), env.AMION_PROGRAM_KEY);
      return Response.json({
        ok: true,
        rows: [
          { name: "Resident One", assignment: "OB1-D" },
          { name: "Resident Two", assignment: "OB1-N" },
          { name: "Day Faculty", assignment: "FMIS" },
        ],
      });
    }
    if (u.pathname === "/amion/me")
      return Response.json({
        ok: true,
        rotations: [{ date: "2026-12-01", name: "OB" }],
      });
    if (u.pathname === "/lookups") {
      assert.equal(options.headers["X-Session"], "fixture-session");
      return Response.json({ ok: true });
    }
    throw Error("Unexpected upstream");
  });
  const call = (path, session, body) =>
    onRequest({
      env,
      request: new Request("https://example.test/api/" + path, {
        method: body ? "POST" : "GET",
        headers: session ? { "X-Session": session } : {},
        body: body ? JSON.stringify(body) : undefined,
      }),
    });
  assert.equal((await call("dh/amion?m=2026-12")).status, 401);
  assert.equal(
    (
      await call("ev/login", null, {
        username: "outsider",
        password: "fixture",
      })
    ).status,
    403,
  );
  assert.equal(calls.length, 0);
  const login = await (
    await call("ev/login", null, {
      username: "Resident@example.test",
      password: "fixture",
    })
  ).json();
  assert.ok(login.session);
  assert.ok(!login.session.includes("fixture-session"));
  assert.equal((await call("ev/lookups", login.session)).status, 200);
  const shifts = await (await call("dh/amion?m=2026-12", login.session)).json();
  assert.deepEqual(
    shifts.rows.map((r) => r.name),
    ["Resident One", "Day Faculty"],
  );
  assert.equal(
    (
      await call("dh/amion/me?m=2026-12", login.session, {
        name: "Resident Two",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call("dh/amion/me?m=2026-12", login.session, {
        name: "Resident One",
      })
    ).status,
    200,
  );
  env.RESIDENT_HASHES = "{}";
  assert.equal((await call("ev/lookups", login.session)).status, 401);
});
