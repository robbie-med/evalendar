import { key, parseFacultyRows } from "../../model.js";

const EV = "https://ev-api.robbiemed.org";
const DH = "https://dh-api.robbiemed.org";
const utf8 = new TextEncoder();
const hex = (bytes) =>
  Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const bytes = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
const json = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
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
async function issue(secret, session) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await sessionKey(secret),
    utf8.encode(JSON.stringify(session)),
  );
  return b64(iv) + "." + b64(cipher);
}
async function unpack(secret, token) {
  try {
    const [iv, cipher] = token.split(".");
    const data = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes(iv) },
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
  if (!env.AMION_PROGRAM_KEY || !env.ROSTER_KEY || !env.RESIDENT_HASHES)
    return fail("Hosting secrets are missing.", 503);
  if (
    request.headers.has("Origin") &&
    request.headers.get("Origin") !== url.origin
  )
    return fail("Origin denied.", 403);
  try {
    const allowed = JSON.parse(env.RESIDENT_HASHES);
    if (path === "/api/ev/login" && method === "POST") {
      const { username, password } = await request.json();
      if (
        typeof username !== "string" ||
        typeof password !== "string" ||
        !password
      )
        return fail("Sign-in failed.", 401);
      const account = await digest(
        env.ROSTER_KEY,
        "login",
        username.trim().toLowerCase(),
      );
      if (!allowed[account])
        return fail("Sign-in failed or account is outside this program.", 403);
      const r = await upstream(EV + "/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = await r.json();
      if (!r.ok || !data.ok || !data.session || !data.userID)
        return fail("Sign-in failed.", 401);
      return json({
        ok: true,
        userID: data.userID,
        session: await issue(env.ROSTER_KEY, {
          account,
          ev: data.session,
          exp: Date.now() + 8 * 3600000,
        }),
      });
    }
    const s = await unpack(
      env.ROSTER_KEY,
      request.headers.get("X-Session") || "",
    );
    if (!s || !allowed[s.account]) return fail("SESSION_EXPIRED", 401);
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
    if (!personal && path !== "/api/dh/amion")
      return fail("Unknown route.", 404);
    const query = new URLSearchParams({ m: month, lo: env.AMION_PROGRAM_KEY });
    if (personal) {
      const { name } = await request.json();
      if (typeof name !== "string" || !name.trim())
        return fail("Use your assigned Amion name.", 403);
      if (
        (await digest(env.ROSTER_KEY, "amion", key(name))) !==
        allowed[s.account]
      )
        return fail("Use your assigned Amion name.", 403);
      query.set("name", name);
    }
    const res = await upstream(
      DH + (personal ? "/amion/me?" : "/amion?") + query,
    );
    if (!res.ok) throw Error();
    const data = await res.json();
    if (!data.ok) throw Error();
    if (personal)
      return json({
        ok: true,
        rotations: data.rotations.map(({ date, name }) => ({ date, name })),
      });
    const visible = new Map();
    for (const r of data.rows) {
      if (visible.has(r.name)) continue;
      visible.set(
        r.name,
        (await digest(env.ROSTER_KEY, "amion", key(r.name))) ===
          allowed[s.account],
      );
    }
    const labels = new Set([
      "fmis",
      "fmisattending",
      "fmisfaculty",
      "obnight",
      "obnightcover",
      "obnightcoverage",
      "obnightattending",
      "obnightfaculty",
      "obnightcall",
      "obnoc",
      "obnoccover",
    ]);
    if (env.OB_NIGHT_ASSIGNMENT) labels.add(key(env.OB_NIGHT_ASSIGNMENT));
    return json({
      ok: true,
      rows: data.rows
        .filter(
          (r) =>
            visible.get(r.name) ||
            labels.has(key(r.assignment)) ||
            /attending|preceptor|faculty/.test(key(r.assignment)),
        )
        .map(({ name, date, assignment, s, e }) => ({
          name,
          date,
          assignment,
          s,
          e,
        })),
    });
  } catch {
    return fail("The service could not confirm this request.", 502);
  }
}
