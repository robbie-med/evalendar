import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { onRequest } from "./functions/api/[[path]].js";

test("hosted API requires an E*Value sign-in and proxies the program's Amion data", async (t) => {
  const env = {
    AMION_PROGRAM_KEY: "fixture-program",
    DH_SERVICE_KEY: "fixture-service-key",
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
    if (u.pathname.startsWith("/amion")) {
      assert.equal(u.searchParams.get("lo"), env.AMION_PROGRAM_KEY);
      assert.equal(options.headers["X-Service-Key"], env.DH_SERVICE_KEY);
    }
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

test("remember-me cookie restores sign-in and name, and logout clears it", async (t) => {
  const env = {
    AMION_PROGRAM_KEY: "fixture-program",
    SESSION_KEY: randomBytes(32).toString("base64"),
  };
  const logins = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = JSON.parse(options.body);
    logins.push(body);
    return body.password === "right"
      ? Response.json({ ok: true, session: "upstream-" + logins.length, userID: "7" })
      : Response.json({ ok: false }, { status: 401 });
  });
  const call = (path, { body, cookie, session } = {}) =>
    onRequest({
      env,
      request: new Request("https://example.test/api/" + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(cookie && { Cookie: "other=1; " + cookie }),
          ...(session && { "X-Session": session }),
        },
        body: JSON.stringify(body || {}),
      }),
    });
  const cookieOf = (res) => res.headers.get("Set-Cookie").split(";")[0];
  const login = await call("ev/login", { body: { username: " r@x.test ", password: "right" } });
  const setCookie = login.headers.get("Set-Cookie");
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Max-Age=7776000/);
  assert.ok(!setCookie.includes("right"), "password must not be readable in the cookie");
  let cookie = cookieOf(login);
  // The remember token is not a session token.
  assert.equal(
    (await call("ev/lookups", { session: decodeURIComponent(cookie.split("=")[1]) })).status,
    401,
  );
  const named = await call("ev/name", { body: { name: "RESIDENT" }, cookie });
  assert.equal(named.status, 200);
  cookie = cookieOf(named);
  const resumed = await call("ev/resume", { cookie });
  const data = await resumed.json();
  assert.equal(resumed.status, 200);
  assert.equal(data.userID, "7");
  assert.equal(data.name, "RESIDENT");
  assert.ok(data.session);
  assert.deepEqual(logins.at(-1), { username: "r@x.test", password: "right" });
  assert.equal((await call("ev/resume")).status, 401);
  assert.equal((await call("ev/resume", { cookie: "ev_remember=garbage" })).status, 401);
  const out = await call("ev/logout", { cookie });
  assert.match(out.headers.get("Set-Cookie"), /ev_remember=; .*Max-Age=0/);
  // A wrong password clears any remembered login.
  const bad = await call("ev/login", { body: { username: "r", password: "wrong" } });
  assert.equal(bad.status, 401);
  assert.match(bad.headers.get("Set-Cookie"), /Max-Age=0/);
});

test("shared computers, sign-in throttling, and HTTPS", async (t) => {
  const env = {
    AMION_PROGRAM_KEY: "fixture-program",
    SESSION_KEY: randomBytes(32).toString("base64"),
    ASSETS: { fetch: async () => new Response("<title>Evalendar</title>") },
  };
  let upstream = 0;
  t.mock.method(globalThis, "fetch", async () => {
    upstream++;
    return Response.json({ ok: true, session: "upstream", userID: "7" });
  });
  const { default: worker } = await import("./worker.js");
  const login = (body, e = env) =>
    worker.fetch(
      new Request("https://example.test/api/ev/login", {
        method: "POST",
        headers: { "CF-Connecting-IP": "203.0.113.9" },
        body: JSON.stringify({ username: "r", password: "right", ...body }),
      }),
      e,
    );
  // Unticking "keep me signed in" leaves no login behind.
  const shared = await login({ remember: false });
  assert.equal(shared.status, 200);
  assert.match(shared.headers.get("Set-Cookie"), /ev_remember=; .*Max-Age=0/);
  assert.equal((await shared.json()).username, "r");
  // A throttled address never reaches E*Value.
  const keys = [];
  const limited = await login(
    {},
    { ...env, LOGIN_LIMIT: { limit: async ({ key }) => (keys.push(key), { success: false }) } },
  );
  assert.equal(limited.status, 429);
  assert.deepEqual(keys, ["203.0.113.9"]);
  assert.equal(upstream, 1);
  // Plain HTTP is redirected before anything is read; every response carries the security headers.
  const plain = await worker.fetch(new Request("http://example.test/api/ev/login", { method: "POST" }), env);
  assert.equal(plain.status, 301);
  assert.equal(plain.headers.get("Location"), "https://example.test/api/ev/login");
  for (const res of [shared, await worker.fetch(new Request("https://example.test/"), env)]) {
    assert.match(res.headers.get("Strict-Transport-Security"), /max-age=31536000/);
    assert.match(res.headers.get("Content-Security-Policy"), /default-src 'self'/);
  }
});
