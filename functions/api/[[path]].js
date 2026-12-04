import { parseFacultyRows } from "../../model.js";

const EV = "https://ev-api.robbiemed.org";
const DH = "https://dh-api.robbiemed.org";
const utf8 = new TextEncoder();
const hex = (bytes) =>
  Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const bytes = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
const json = (data, status = 200, cookie) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...(cookie && { "Set-Cookie": cookie }),
    },
  });
// "Remember me": the E*Value login, AES-GCM encrypted with SESSION_KEY, in an
// HttpOnly cookie the server sets. Safari's 7-day purge of script-written
// storage does not touch it, and page scripts cannot read it.
const REMEMBER_DAYS = 90;
const rememberCookie = (token) =>
  `ev_remember=${token ? encodeURIComponent(token) : ""}; Path=/api/ev; Max-Age=${token ? REMEMBER_DAYS * 86400 : 0}; HttpOnly; Secure; SameSite=Strict`;
const readRemember = (request) =>
  decodeURIComponent(
    (request.headers.get("Cookie") || "").match(/(?:^|;\s*)ev_remember=([^;]+)/)?.[1] || "",
  );
const fail = (reason, status) => json({ ok: false, reason }, status);

async function digest(secret, purpose, value) {
  const h = await crypto.subtle.importKey(
    "raw",
    bytes(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(
    await crypto.subtle.sign("HMAC", h, utf8.encode(purpose + "|" + value)),
  );
}
async function sessionKey(secret) {
  // Domain separate the AES session key from roster HMACs.
  const raw = await digest(secret, "key", "session-v1");
  return crypto.subtle.importKey(
    "raw",
    Uint8Array.from(raw.match(/../g), (x) => parseInt(x, 16)),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}
// `kind` is authenticated with the token, so a session token cannot be replayed
// as a remember token or the reverse.
async function issue(secret, kind, session) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8.encode(kind) },
    await sessionKey(secret),
    utf8.encode(JSON.stringify(session)),
  );
  return b64(iv) + "." + b64(cipher);
}
async function unpack(secret, kind, token) {
  try {
    const [iv, cipher] = token.split(".");
    const data = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes(iv), additionalData: utf8.encode(kind) },
      await sessionKey(secret),
      bytes(cipher),
    );
    const s = JSON.parse(new TextDecoder().decode(data));
    if (s.exp > Date.now()) return s;
  } catch {}
  return null;
}
async function upstream(url, options = {}) {
  return fetch(url, {
    ...options,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(40000),
  });
}
async function faculty(month, program) {
  const [y, m] = month.split("-").map(Number);
  const year = y - (m < 7 ? 1 : 0),
    first = (Date.UTC(y, m - 1, 1) - Date.UTC(year, 6, 1)) / 86400000 + 1;
  const last = first + new Date(Date.UTC(y, m, 0)).getUTCDate() - 1;
  const q = new URLSearchParams({
    Lo: program,
    Page: "Block",
    Skill: "1",
    Syr: year,
    Blks: first + "-" + last,
    Fsiz: "0",
  });
  const res = await upstream("https://www.amion.com/cgi-bin/ocs?" + q);
  if (!res.ok) throw Error();
  const rows = [],
    stack = [];
  const cell = {
    element(e) {
      const row = stack.at(-1);
      if (row) row.push("");
    },
    text(t) {
      const row = stack.at(-1);
      if (row?.length) row[row.length - 1] += t.text;
    },
  };
  await new HTMLRewriter()
    .on("tr", {
      element(e) {
        stack.push([]);
        e.onEndTag(() => rows.push(stack.pop()));
      },
    })
    .on("td", cell)
    .on("th", cell)
    .transform(res)
    .text();
  return parseFacultyRows(
    rows.map((row) =>
      row.map((v) => v.replace(/&nbsp;|&#160;/gi, "\u00a0").trim()),
    ),
    month,
  );
}
export async function onRequest({ request, env }) {
  const url = new URL(request.url),
    path = url.pathname,
    method = request.method;
  if (!env.AMION_PROGRAM_KEY || !env.SESSION_KEY)
    return fail("Hosting secrets are missing.", 503);
  if (
    request.headers.has("Origin") &&
    request.headers.get("Origin") !== url.origin
  )
    return fail("Origin denied.", 403);
  try {
    const signIn = async (username, password, name, remember = true) => {
      const r = await upstream(EV + "/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = await r.json();
      if (!r.ok || !data.ok || !data.session || !data.userID)
        return json(
          { ok: false, reason: "Check your username and password." },
          401,
          rememberCookie(),
        );
      // Without "keep me signed in" (a shared computer) no login is left behind.
      const cookie =
        remember &&
        (await issue(env.SESSION_KEY, "remember", {
          u: username.trim(),
          p: password,
          n: name,
          exp: Date.now() + REMEMBER_DAYS * 86400000,
        }));
      return json(
        {
          ok: true,
          userID: data.userID,
          username: username.trim(),
          name,
          session: await issue(env.SESSION_KEY, "session", {
            ev: data.session,
            exp: Date.now() + 8 * 3600000,
          }),
        },
        200,
        rememberCookie(cookie),
      );
    };
    if (path === "/api/ev/login" && method === "POST") {
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      if (env.LOGIN_LIMIT && !(await env.LOGIN_LIMIT.limit({ key: ip })).success)
        return fail("Too many sign-in attempts. Wait a minute and try again.", 429);
      const { username, password, remember } = await request.json();
      if (
        typeof username !== "string" ||
        typeof password !== "string" ||
        !password
      )
        return fail("Check your username and password.", 401);
      return signIn(username, password, undefined, remember !== false);
    }
    if (path === "/api/ev/resume" && method === "POST") {
      const saved = await unpack(env.SESSION_KEY, "remember", readRemember(request));
      if (!saved?.u || !saved?.p)
        return json({ ok: false, reason: "SIGNED_OUT" }, 401, rememberCookie());
      return signIn(saved.u, saved.p, saved.n);
    }
    if (path === "/api/ev/name" && method === "POST") {
      const saved = await unpack(env.SESSION_KEY, "remember", readRemember(request));
      const { name } = await request.json();
      if (!saved?.u || typeof name !== "string" || name.length > 100)
        return fail("SIGNED_OUT", 401);
      return json(
        { ok: true },
        200,
        rememberCookie(
          await issue(env.SESSION_KEY, "remember", { ...saved, n: name }),
        ),
      );
    }
    if (path === "/api/ev/logout" && method === "POST")
      return json({ ok: true }, 200, rememberCookie());
    const s = await unpack(
      env.SESSION_KEY,
      "session",
      request.headers.get("X-Session") || "",
    );
    if (!s?.ev) return fail("SESSION_EXPIRED", 401);
    const actions = {
      "/api/ev/lookups": "GET",
      "/api/ev/supervisors": "GET",
      "/api/ev/save": "POST",
    };
    if (Object.hasOwn(actions, path) && actions[path] === method) {
      const target = new URL(path.slice(7), EV);
      if (path.endsWith("/supervisors"))
        target.searchParams.set("q", url.searchParams.get("q") || "");
      const write = method === "POST",
        headers = { "X-Session": s.ev };
      if (write) headers["Content-Type"] = "application/json";
      const res = await upstream(target, {
        method,
        headers,
        body: write ? await request.text() : undefined,
      });
      const data = await res.json();
      return json(data, res.status);
    }
    const personal = path === "/api/dh/amion/me";
    if (method !== (personal ? "POST" : "GET"))
      return fail("Unknown route.", 404);
    const month = url.searchParams.get("m");
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))
      return fail("Invalid month.", 400);
    if (path === "/api/faculty")
      return json({
        ok: true,
        blocks: await faculty(month, env.AMION_PROGRAM_KEY),
      });
    if (!["/api/dh/amion", "/api/dh/amion/names", "/api/dh/amion/me"].includes(path))
      return fail("Unknown route.", 404);
    const query = new URLSearchParams({ m: month, lo: env.AMION_PROGRAM_KEY });
    if (personal) {
      const { name } = await request.json();
      if (typeof name !== "string" || !name.trim())
        return fail("Choose your Amion name.", 400);
      query.set("name", name);
    }
    // The duty-hours proxy only serves the schedule to signed-in users or this key.
    const res = await upstream(DH + path.slice(7) + "?" + query, {
      headers: env.DH_SERVICE_KEY ? { "X-Service-Key": env.DH_SERVICE_KEY } : {},
    });
    if (!res.ok) throw Error();
    const data = await res.json();
    if (!data.ok) throw Error();
    if (personal)
      return json({
        ok: true,
        rotations: data.rotations.map(({ date, name }) => ({ date, name })),
      });
    if (path.endsWith("/names"))
      return json({ ok: true, names: data.names.filter((n) => typeof n === "string") });
    return json({
      ok: true,
      rows: data.rows.map(({ name, date, assignment, s, e }) => ({
        name,
        date,
        assignment,
        s,
        e,
      })),
    });
  } catch (e) {
    console.error(path, e?.message || e);
    return fail("The service could not confirm this request.", 502);
  }
}
