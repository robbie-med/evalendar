import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { onRequest } from "./functions/api/[[path]].js";

test("hosted API requires an E*Value sign-in and proxies the program's Amion data", async (t) => {
  const env = {
    AMION_PROGRAM_KEY: "fixture-program",
    SESSION_KEY: randomBytes(32).toString("base64"),
  };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const u = new URL(url);
    calls.push(u.pathname);
    if (u.pathname === "/login")
      return options.body.includes("wrong")
        ? Response.json({ ok: false }, { status: 401 })
        : Response.json({ ok: true, session: "fixture-session", userID: "1" });
    if (u.pathname.startsWith("/amion"))
      assert.equal(u.searchParams.get("lo"), env.AMION_PROGRAM_KEY);
    if (u.pathname === "/amion")
      return Response.json({
        ok: true,
        rows: [
          { name: "Resident One", assignment: "OB1-D", date: "2026-12-01" },
          { name: "Day Faculty", assignment: "FMIS", date: "2026-12-01" },
        ],
      });
    if (u.pathname === "/amion/names")
      return Response.json({ ok: true, names: ["Resident One", "Resident Two"] });
    if (u.pathname === "/amion/me") {
      assert.equal(u.searchParams.get("name"), "Resident Two");
      return Response.json({
        ok: true,
        rotations: [{ date: "2026-12-01", name: "OB", extra: "x" }],
      });
    }
    if (u.pathname === "/lookups") {
      assert.equal(options.headers["X-Session"], "fixture-session");
      return Response.json({ ok: true });
    }
    throw Error("Unexpected upstream " + u.pathname);
  });
  const call = (path, session, body, e = env) =>
    onRequest({
      env: e,
      request: new Request("https://example.test/api/" + path, {
        method: body ? "POST" : "GET",
        headers: session ? { "X-Session": session } : {},
        body: body ? JSON.stringify(body) : undefined,
      }),
    });
  assert.equal((await call("dh/amion?m=2026-12", null, null, {})).status, 503);
  assert.equal((await call("dh/amion/names?m=2026-12")).status, 401);
  assert.equal((await call("dh/amion?m=2026-12", "forged.token")).status, 401);
  assert.equal(calls.length, 0);
  assert.equal(
    (await call("ev/login", null, { username: "r", password: "wrong" })).status,
    401,
  );
  const login = await (
    await call("ev/login", null, { username: "r", password: "fixture" })
  ).json();
  assert.ok(login.session && !login.session.includes("fixture-session"));
  const s = login.session;
  assert.equal((await call("ev/lookups", s)).status, 200);
  assert.deepEqual(
    (await (await call("dh/amion/names?m=2026-12", s)).json()).names,
    ["Resident One", "Resident Two"],
  );
  assert.equal(
    (await (await call("dh/amion?m=2026-12", s)).json()).rows.length,
    2,
  );
  const me = await call("dh/amion/me?m=2026-12", s, { name: "Resident Two" });
  assert.deepEqual((await me.json()).rotations, [{ date: "2026-12-01", name: "OB" }]);
  assert.equal((await call("dh/amion/me?m=2026-12", s, { name: " " })).status, 400);
  assert.equal(
    (await call("ev/lookups", s, null, { ...env, SESSION_KEY: randomBytes(32).toString("base64") })).status,
    401,
  );
});
