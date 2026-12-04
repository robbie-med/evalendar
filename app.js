import {
  key,
  iso,
  dateOf,
  offset,
  shiftMonth,
  centralNow,
  normalizeShifts,
  coverage,
  deliveryCoverage,
  parseFacultyGrid,
  payload,
  surname,
  partOfDay,
  nicety,
} from "./model.js";
const $ = (id) => document.getElementById(id);
const HOSTED = false;
const EV = HOSTED ? "/api/ev" : "https://ev-api.robbiemed.org";
const DH = HOSTED ? "/api/dh" : "https://dh-api.robbiemed.org";
$("amionCode").closest("label").hidden = HOSTED;
// One corrupt stored value must not take the whole page down.
const parse = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};
const read = (k, f) => parse(localStorage.getItem("evalendar." + k)) ?? f;
const put = (k, v) => localStorage.setItem("evalendar." + k, JSON.stringify(v));
const records = () =>
  Object.keys(localStorage)
    .filter((k) => k.startsWith("evalendar.record."))
    .map((k) => parse(localStorage[k]))
    .filter((r) => r?.owner === owner());
const persist = (r) => put("record." + r.id, r);
const forget = (r) => localStorage.removeItem("evalendar.record." + r.id);
// Without "keep me signed in" the session lives in this tab only.
const sess = () =>
  parse(sessionStorage.getItem("evalendar.session")) ||
  parse(localStorage.getItem("evalendar.session"));
const owner = () => String(sess()?.userID || "device");
const preferences = () => read("prefs." + owner(), {});
const pref = (k, v) => put("prefs." + owner(), { ...preferences(), [k]: v });
const btn = (label, fn, cls = "") => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.textContent = label;
  b.onclick = fn;
  return b;
};
const node = (tag, text) => {
  const n = document.createElement(tag);
  n.textContent = text;
  return n;
};
const option = (r) => new Option(r.name, r.id);
const fullDate = (day) =>
  dateOf(day).toLocaleDateString("en-US", {
    weekday: "short",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
const defs = {
  siteID: ["Site", "sites", "138"],
  settingID: ["Care setting", "settings", "1"],
  ageID: ["Age group", "ages", ""],
  genderID: ["Gender", "genders", ""],
  supervisorRoleID: ["Supervision", "supervisorRoles", "14"],
};
const look = () => ({ theme: "auto", accent: "#15594d", ...read("look", {}) });
const darkDevice = matchMedia("(prefers-color-scheme: dark)");
function applyLook() {
  const { theme, accent } = look(),
    root = document.documentElement;
  root.dataset.theme =
    theme === "auto" ? (darkDevice.matches ? "dark" : "light") : theme;
  root.style.setProperty("--accent", accent);
  // Dark text on light accents so buttons stay readable.
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16));
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  root.style.setProperty("--on-accent", lum > 165 ? "#111" : "white");
  // Light accents: darken the header (white text) and accent-coloured text. "" restores the stylesheet value.
  root.style.setProperty(
    "--head",
    lum > 165 ? "color-mix(in oklab, var(--accent) 40%, black)" : "",
  );
  root.style.setProperty(
    "--ink",
    lum > 110 && root.dataset.theme === "light"
      ? "color-mix(in oklab, var(--accent) 45%, black)"
      : "",
  );
  document.querySelector('meta[name="theme-color"]').content = accent;
  $("theme").value = theme;
  $("accent").value = accent;
  for (const sw of $("swatches").children)
    sw.setAttribute("aria-pressed", sw.dataset.color === accent);
}
const setLook = (k, v) => {
  put("look", { ...look(), [k]: v });
  applyLook();
};
for (const [name, color] of [
  ["Evergreen", "#15594d"],
  ["Ocean", "#1d5fa8"],
  ["Plum", "#6b3fa0"],
  ["Rose", "#b23a63"],
  ["Ember", "#c0571b"],
  ["Slate", "#475569"],
]) {
  const sw = btn("", () => setLook("accent", color), "swatch");
  sw.dataset.color = color;
  sw.style.background = color;
  sw.setAttribute("aria-label", name);
  $("swatches").append(sw);
}
$("theme").onchange = () => setLook("theme", $("theme").value);
$("accent").oninput = () => setLook("accent", $("accent").value);
darkDevice.onchange = applyLook;
applyLook();
let catalog = await (await fetch("catalog.json")).json();
let day = centralNow().day,
  month = day.slice(0, 7),
  d,
  rows = [],
  blocks = [],
  rotations = [],
  version = 0,
  queryVersion = 0,
  source = "",
  live = false,
  reviewData,
  busy = false;
const lookup = (group, id) =>
  catalog[group]?.find((x) => String(x.id) === String(id))?.name || "";
const activity = () => lookup("activities", d.activityID);
const delivery = () =>
  d.procedures.some((p) =>
    /delivery|caesarean section/i.test(lookup("procedures", p.id)),
  );
const night = () => d.time < "12:00" || d.time >= "17:00";
function blank(date) {
  const obj = {
    id: crypto.randomUUID(),
    owner: owner(),
    day: date,
    time: centralNow().time,
    procedures: [],
    activityID: "",
    faculty: "",
    supervisorID: "",
    manual: false,
    fin: "",
    notes: "",
    status: "draft",
  };
  for (const [id, [, , v]] of Object.entries(defs)) obj[id] = v;
  return obj;
}
function select(id, group, value, empty = "Choose…") {
  const el = $(id);
  el.replaceChildren(new Option(empty, ""), ...catalog[group].map(option));
  el.value = value;
}
function makeFields() {
  $("fields").replaceChildren();
  for (const [id, [label, group]] of Object.entries(defs)) {
    const l = node("label", label),
      s = document.createElement("select");
    s.id = id;
    l.append(s);
    $("fields").append(l);
    select(id, group, d[id]);
    s.onchange = () => {
      d[id] = s.value;
      d[id + "Changed"] = true;
    };
  }
}
function renderEditor() {
  $("selectedTitle").textContent = fullDate(day).replace(/, \d{4}$/, "");
  $("editorMode").textContent = d.saved ? "EDIT DRAFT" : "NEW ENCOUNTER";
  $("discard").hidden = !d.saved;
  $("time").value = d.time;
  $("fin").value = d.fin;
  $("notes").value = d.notes;
  $("procSearch").value = "";
  $("procResults").replaceChildren();
  $("supResults").replaceChildren();
  select("activity", "activities", d.activityID);
  makeFields();
  renderProcedures();
  suggest();
}
function addProcedure(p) {
  if (d.procedures.some((x) => x.id === p.id)) return;
  d.procedures.push({ id: p.id, role: "2" });
  if (delivery()) {
    for (const id of ["ageID", "genderID"])
      if (!d[id + "Changed"]) {
        d[id] = "1";
        $(id).value = "1";
      }
  }
  $("procSearch").value = "";
  $("procResults").replaceChildren();
  renderProcedures();
  suggest();
}
function renderProcedures() {
  $("procPick").replaceChildren(
    new Option("Or pick from all procedures…", ""),
    ...catalog.procedures
      .filter((p) => !d.procedures.some((x) => x.id === p.id))
      .map((p) => new Option(p.name, p.id))
      .sort((a, b) => a.text.localeCompare(b.text)),
  );
  $("quick").replaceChildren();
  $("chosen").replaceChildren();
  // E*Value sometimes appends " ***" to procedure names; compare without it.
  const bare = (name) => name.replace(/\s*\*+$/, "");
  const quick = [
    ["Vaginal delivery", "Vaginal Delivery"],
    ["C-section", "Caesarean Section"],
    ["Perineal repair", "Perineal Laceration Repair 1st/ 2nd degree"],
  ];
  for (const id of preferences().recentProcedures || []) {
    const name = bare(lookup("procedures", id));
    if (name && !quick.some((q) => q[1] === name)) quick.push([name, name]);
  }
  for (const [label, name] of quick) {
    const p = catalog.procedures.find((r) => bare(r.name) === name);
    if (!p) continue;
    const b = btn(label, () => addProcedure(p));
    b.setAttribute(
      "aria-pressed",
      d.procedures.some((x) => x.id === p.id),
    );
    $("quick").append(b);
  }
  for (const p of d.procedures) {
    const box = node("div", "");
    box.className = "picked";
    box.append(node("span", lookup("procedures", p.id)));
    const remove = btn("×", () => {
      d.procedures = d.procedures.filter((x) => x !== p);
      renderProcedures();
      suggest();
    });
    remove.setAttribute("aria-label", "Remove " + lookup("procedures", p.id));
    box.append(remove);
    const role = document.createElement("select");
    role.setAttribute("aria-label", "Role for " + lookup("procedures", p.id));
    role.replaceChildren(...catalog.procedureRoles.map(option));
    role.value = p.role;
    role.onchange = () => (p.role = role.value);
    box.append(role);
    $("chosen").append(box);
  }
}
$("procPick").onchange = () => {
  const p = catalog.procedures.find((r) => String(r.id) === $("procPick").value);
  if (p) addProcedure(p);
};
$("procSearch").oninput = () => {
  const q = key($("procSearch").value);
  $("procResults").replaceChildren();
  if (q)
    for (const r of catalog.procedures.filter((r) => key(r.name).includes(q)))
      $("procResults").append(btn(r.name, () => addProcedure(r)));
  if (q && !$("procResults").children.length)
    $("procResults").textContent = "No matching procedures.";
};
$("procSearch").onkeydown = (e) => {
  if (e.key === "Enter") $("procResults").querySelector("button")?.click();
};
function rotation() {
  const name = key(preferences().resident),
    at = day + "T" + d.time;
  const shift =
    name &&
    rows.find((r) => key(r.name) === name && r.start <= at && at < r.end);
  return shift?.assignment || rotations.find((r) => r.date === day)?.name || "";
}
function suggest() {
  queryVersion++;
  $("supResults").replaceChildren();
  const rot = rotation(),
    mappings = preferences().activities || {};
  if (!d.activityManual) {
    const match = catalog.activities.find((r) => key(r.name) === key(rot));
    d.activityID =
      (preferences().dayActivities || {})[day + "|" + rot] ||
      mappings[rot] ||
      match?.id ||
      (/^OB1-[DN]$/i.test(rot)
        ? catalog.activities.find((r) => r.name === "OB PGY1")?.id
        : "") ||
      "";
    $("activity").value = d.activityID;
  }
  const args = {
    rows,
    blocks,
    day,
    time: d.time,
    activity: activity(),
    rotation: rot,
    nightLabel: preferences().nightLabel,
    nightRoster: read("nightRoster", {}),
  };
  const emergency =
    !delivery() &&
    (/^ER($|[ -])/.test(activity()) ||
      d.procedures.some((p) =>
        /^ER Encounter/i.test(lookup("procedures", p.id)),
      ));
  const candidates = delivery() ? deliveryCoverage(args) : coverage(args);
  $("faculty").readOnly = emergency;
  if (emergency) {
    d.manual = false;
    d.faculty = "No Supervisor or Supervisor Not Listed";
    d.supervisorID = "0";
    $("faculty").value = d.faculty;
    $("evidence").textContent =
      "Program default for emergency department encounters.";
    $("rememberNight").hidden = true;
    return;
  }
  let message = d.manual ? "Manually selected for this encounter." : "";
  if (!d.manual) {
    const name = candidates.length === 1 ? candidates[0].name : "";
    const known = (preferences().directory || {})[key(name)];
    d.faculty = known?.name || name;
    d.supervisorID = known?.id ?? "";
    message = name
      ? candidates[0].why
      : candidates.length
        ? "Overlapping coverage. Choose a physician."
        : delivery()
          ? (night() ? "OB night cover" : "FMIS attending") +
            " · no named coverage for this time."
          : "Choose a physician or select a rotation to match coverage.";
    if (candidates.length > 1)
      for (const c of candidates)
        $("supResults").append(
          btn(c.name, () => pickFaculty(c.name, "", true)),
        );
  }
  $("faculty").value = d.faculty;
  $("evidence").textContent = message;
  $("rememberNight").hidden = !(
    delivery() &&
    night() &&
    d.manual &&
    d.faculty.trim()
  );
  if (d.faculty && d.supervisorID === "" && sess())
    void searchFaculty(d.faculty, !d.manual);
}
function pickFaculty(name, id, manual = true) {
  d.faculty = name;
  d.supervisorID = id;
  d.manual = manual;
  suggest();
}
$("faculty").oninput = () => {
  d.manual = true;
  d.faculty = $("faculty").value;
  d.supervisorID = "";
  $("supResults").replaceChildren();
  $("evidence").textContent =
    "Manual entry. Match the E*Value directory before submission.";
  $("rememberNight").hidden = !(delivery() && night() && d.faculty.trim());
  queryVersion++;
  if (sess() && d.faculty.trim().length >= 2)
    void searchFaculty(d.faculty, false);
};
async function api(base, path, { body, token, retried } = {}) {
  const headers = {};
  if (HOSTED && base === DH) token = sess()?.session;
  if (token) headers["X-Session"] = token;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45000),
  });
  const data = await res.json();
  if (res.status === 401 && data.reason === "SESSION_EXPIRED" && !retried) {
    // Expired session: sign back in from the remember-me cookie and retry once.
    const r = await resumeSession();
    if (r && String(r.userID) === String(sess()?.userID)) {
      keepSession(r);
      return api(base, path, { body, token: token && r.session, retried: true });
    }
  }
  if (!res.ok || !data.ok)
    throw Object.assign(Error(data.reason || "Request failed"), {
      status: res.status,
    });
  return data;
}
// Also kept in the remember-me cookie so a Safari storage purge doesn't lose it.
const setResident = (name) => {
  pref("resident", name);
  if (HOSTED)
    fetch(EV + "/name", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }).catch(() => {});
};
const keepSession = (
  r,
  remember = !sessionStorage.getItem("evalendar.session"),
) => {
  const value = JSON.stringify({
    session: r.session,
    userID: String(r.userID),
    user: r.username || sess()?.user,
  });
  (remember ? sessionStorage : localStorage).removeItem("evalendar.session");
  (remember ? localStorage : sessionStorage).setItem("evalendar.session", value);
};
let resuming;
function resumeSession() {
  if (!HOSTED) return Promise.resolve(null);
  resuming ??= api(EV, "/resume", { body: {}, retried: true })
    .catch(() => null)
    .finally(() => setTimeout(() => (resuming = null)));
  return resuming;
}
async function searchFaculty(name, auto) {
  const n = ++queryVersion;
  await new Promise((r) => setTimeout(r, 250));
  if (n !== queryVersion) return;
  try {
    const search = name.split(",")[0].trim();
    const { supervisors } = await api(
      EV,
      "/supervisors?q=" + encodeURIComponent(search),
      { token: sess()?.session },
    );
    if (n !== queryVersion) return;
    $("supResults").replaceChildren();
    const [family, initials = ""] = name.split(",").map(key);
    const match = supervisors.filter((s) => {
      if (key(s.name) === key(name)) return true;
      const [last, given = ""] = s.name.split(",").map(key);
      return (
        auto && last === family && (!initials || given.startsWith(initials))
      );
    });
    if (auto && match.length === 1) {
      d.faculty = match[0].name;
      d.supervisorID = String(match[0].id);
      $("faculty").value = d.faculty;
      return;
    }
    for (const s of supervisors)
      $("supResults").append(
        btn(s.name, () => {
          if (auto)
            pref("directory", { ...preferences().directory, [key(name)]: s });
          pickFaculty(s.name, String(s.id));
        }),
      );
    if (!supervisors.length)
      $("evidence").textContent = "No directory match. Search by last name.";
  } catch {
    if (n === queryVersion)
      $("evidence").textContent =
        "Directory unavailable. Reconnect to E*Value or save a draft.";
  }
}
$("rememberNight").onclick = () => {
  const anchor = d.time < "12:00" ? offset(day, -1) : day;
  put("nightRoster", {
    ...read("nightRoster", {}),
    [anchor]: d.faculty.trim(),
  });
  $("notice").textContent =
    "OB night cover saved for " +
    anchor +
    " at 17:00 through the next morning.";
};
$("activity").onchange = () => {
  d.activityManual = true;
  d.activityID = $("activity").value;
  pref("dayActivities", {
    ...preferences().dayActivities,
    [day + "|" + rotation()]: d.activityID,
  });
  if (rotation() && d.activityID)
    pref("activities", {
      ...preferences().activities,
      [rotation()]: d.activityID,
    });
  suggest();
};
$("time").oninput = () => {
  d.time = $("time").value;
  d.manual = false;
  suggest();
};
$("notes").oninput = () => (d.notes = $("notes").value);
$("fin").oninput = () => (d.fin = $("fin").value);
function drawCalendar() {
  const entries = records(),
    first = month + "-01",
    start = offset(first, -dateOf(first).getDay()),
    today = centralNow().day;
  $("monthTitle").textContent = dateOf(first).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
  $("days").replaceChildren();
  const count =
    Math.ceil(
      (dateOf(first).getDay() +
        dateOf(offset(shiftMonth(month, 1) + "-01", -1)).getDate()) /
        7,
    ) * 7;
  for (let i = 0; i < count; i++) {
    const date = offset(start, i),
      b = btn("", () => chooseDay(date), "day");
    if (!date.startsWith(month)) b.classList.add("outside");
    if (date === today) b.classList.add("today");
    b.setAttribute("aria-pressed", date === day);
    const num = node("span", String(+date.slice(-2)));
    num.className = "num";
    b.append(num);
    const mine = rotations.find((x) => x.date === date)?.name;
    const label =
      mine ||
      rows.find((r) => key(r.assignment) === "fmis" && r.start.startsWith(date))
        ?.name;
    if (label) {
      const tag = node("span", label);
      tag.className = "tag";
      tag.title = (mine ? "Rotation · " : "FMIS attending · ") + label;
      b.append(tag);
    }
    const counts = [];
    // Symbols, because a phone's day cell fits about six characters.
    for (const [status, mark, word] of [
      ["draft", "✎", "draft"],
      ["pending", "!", "to verify in E*Value"],
      ["sent", "✓", "submitted"],
    ]) {
      const n = entries.filter(
        (r) => r.day === date && r.status === status,
      ).length;
      if (!n) continue;
      const t = node("span", mark + " " + n);
      t.className = "tag logtag" + (status === "sent" ? "" : " todo");
      t.title = n + " " + word;
      counts.push(t.title);
      b.append(t);
    }
    b.setAttribute("aria-label", [fullDate(date), ...counts].join(", "));
    $("days").append(b);
  }
  $("source").textContent = source;
  $("entryCount").textContent = entries.length;
  $("dayHeading").textContent =
    dateOf(day).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    }) + " entries";
  renderList(
    "dayEntries",
    entries.filter((r) => r.day === day),
  );
  renderList("allEntries", entries);
}
function renderList(id, items) {
  const root = $(id);
  root.replaceChildren();
  if (!items.length) {
    const p = node(
      "p",
      id === "allEntries"
        ? "Your saved drafts and submissions will appear here."
        : "No entries for this day.",
    );
    p.className = "empty";
    root.append(p);
    return;
  }
  for (const r of items.sort((a, b) =>
    (b.day + b.time).localeCompare(a.day + a.time),
  )) {
    const b = btn(
      r.procedures.map((p) => lookup("procedures", p.id)).join(" + "),
      () => openRecord(r),
      "record",
    );
    const status = {
      draft: "Draft",
      sent: "Submitted",
      pending: "Verify in E*Value",
    }[r.status];
    b.append(
      node(
        "small",
        [r.day, r.time, r.faculty, status].filter(Boolean).join(" · "),
      ),
    );
    root.append(b);
  }
}
function chooseDay(next) {
  if (busy) return;
  const changed = next.slice(0, 7) !== month;
  if (d.saved)
    // Keep edits to the draft being left; an invalid one stays as last saved.
    try {
      saveDraft();
    } catch {}
  month = next.slice(0, 7);
  day = next;
  if (d.saved) d = blank(day);
  else {
    d.day = day;
    d.manual = false;
    d.activityManual = false;
  }
  if (changed) {
    rows = [];
    blocks = [];
    rotations = [];
    void schedule(live);
  }
  $("notice").textContent = "";
  renderEditor();
  drawCalendar();
  if (matchMedia("(max-width:840px)").matches)
    $("editor").scrollIntoView({ behavior: "smooth" });
}
function tab(list) {
  $("workspace").hidden = list;
  $("entries").hidden = !list;
  $("showLogs").setAttribute("aria-pressed", list);
  $("showCal").setAttribute("aria-pressed", !list);
}
$("showLogs").onclick = () => {
  drawCalendar();
  tab(true);
};
$("showCal").onclick = () => tab(false);
$("prev").onclick = () => chooseDay(shiftMonth(month, -1) + "-01");
$("next").onclick = () => chooseDay(shiftMonth(month, 1) + "-01");
$("today").onclick = () => chooseDay(centralNow().day);
function openRecord(r) {
  if (r.status !== "draft") {
    showReview(r, true);
    return;
  }
  tab(false);
  const changed = month !== r.day.slice(0, 7);
  month = r.day.slice(0, 7);
  day = r.day;
  d = structuredClone(r);
  d.manual = !!r.faculty;
  d.activityManual = !!r.activityID;
  if (changed) {
    rows = [];
    blocks = [];
    rotations = [];
    void schedule(live);
  }
  renderEditor();
  drawCalendar();
  $("notice").textContent = "Editing saved draft.";
}
async function facultyBlocks(m, code) {
  if (HOSTED)
    return (await api("/api", "/faculty?m=" + m, { token: sess()?.session }))
      .blocks;
  const start = dateOf(m + "-01"),
    y = start.getFullYear() - (start.getMonth() < 6 ? 1 : 0);
  const first =
    Math.round(
      (Date.UTC(start.getFullYear(), start.getMonth(), 1) - Date.UTC(y, 6, 1)) /
        86400000,
    ) + 1;
  const length = dateOf(offset(shiftMonth(m, 1) + "-01", -1)).getDate();
  const q = new URLSearchParams({
    Lo: code,
    Page: "Block",
    Skill: "1",
    Syr: y,
    Blks: first + "-" + (first + length - 1),
    Fsiz: 0,
  });
  const res = await fetch("https://www.amion.com/cgi-bin/ocs?" + q, {
    signal: AbortSignal.timeout(15000),
    referrerPolicy: "no-referrer",
  });
  if (!res.ok) throw Error("Amion faculty unavailable");
  const doc = new DOMParser().parseFromString(await res.text(), "text/html");
  return parseFacultyGrid(doc, m);
}
async function schedule(refresh = false) {
  const n = ++version,
    m = month,
    prev = shiftMonth(m, -1),
    prefs = preferences(),
    code = HOSTED ? "" : sessionStorage.getItem("amionCode") || "";
  const suffix = code ? "&lo=" + encodeURIComponent(code) : "";
  source = "Loading schedule…";
  drawCalendar();
  if (HOSTED && !sess()) {
    rows = [];
    blocks = [];
    rotations = [];
    source = "Sign in to load program coverage.";
    drawCalendar();
    suggest();
    return;
  }
  if (!HOSTED)
    try {
      const snapshot = await (await fetch("schedule?month=" + m)).json();
      if (n !== version) return;
      rows = snapshot.rows;
      source = snapshot.available
        ? "Saved Amion schedule · Central time"
        : "No saved schedule for this month";
    } catch {
      if (n !== version) return;
      rows = [];
      source = "Local schedule unavailable";
    }
  drawCalendar();
  suggest();
  if (!refresh) return;
  live = true;
  source += " · refreshing";
  drawCalendar();
  const shifts = async (requested) => {
    const get = (monthKey) => api(DH, "/amion?m=" + monthKey + suffix);
    const response = await get(requested);
    // Some Amion exports interpret Year as the July-start academic year.
    if (
      +requested.slice(5) <= 6 &&
      !response.rows.some((r) => r.date.startsWith(requested))
    ) {
      return get(shiftMonth(requested, -12));
    }
    return response;
  };
  const requests = [
    shifts(m),
    shifts(prev),
    HOSTED && prefs.resident
      ? api(DH, "/amion/me?m=" + m, { body: { name: prefs.resident } })
      : prefs.resident
        ? api(
            DH,
            "/amion/me?m=" +
              m +
              "&name=" +
              encodeURIComponent(prefs.resident) +
              suffix,
          )
        : null,
    HOSTED || code ? facultyBlocks(m, code) : null,
    HOSTED || code ? facultyBlocks(prev, code) : null,
  ];
  const [current, prior, me, faculty, oldFaculty] =
    await Promise.allSettled(requests);
  if (n !== version) return;
  const messages = [];
  if (current.value?.rows?.some((r) => r.date.startsWith(m))) {
    const before = prior.value?.rows?.filter((r) => r.date.startsWith(prev));
    rows = [
      ...(before?.length
        ? normalizeShifts(before)
        : rows.filter((r) => r.start.startsWith(prev))),
      ...normalizeShifts(
        current.value.rows.filter((r) => r.date.startsWith(m)),
      ),
    ];
    source = "Amion schedule up to date";
    if (!before?.length) messages.push("last month's schedule didn't load");
  } else {
    source = source.replace(" · refreshing", "");
    messages.push("couldn't reach Amion, tap Refresh");
  }
  rotations = me.value?.rotations || [];
  blocks = [...(faculty.value || []), ...(oldFaculty.value || [])];
  if (me.status === "rejected") messages.push("your rotation didn't load");
  if (faculty.status === "rejected")
    messages.push("attending blocks didn't load");
  source = [source, ...messages].join(" · ");
  drawCalendar();
  suggest();
}
$("refresh").onclick = () => void schedule(true);
// `field` is the input to fix; complain() moves focus there.
const stop = (message, field) => {
  throw Object.assign(Error(message), { field });
};
function complain(e) {
  $("notice").textContent = e.message;
  $(e.field)?.focus();
}
function validate(entry, full = false) {
  if (!entry.procedures.length)
    stop("Choose at least one procedure.", "procSearch");
  if (!entry.time) stop("Choose the procedure time.", "time");
  if (!full) return;
  const now = centralNow();
  if (entry.day + "T" + entry.time > now.day + "T" + now.time)
    stop("This encounter is in the future. Check the date and time.", "time");
  if (!lookup("activities", entry.activityID))
    stop("Choose the E*Value rotation / activity.", "activity");
  for (const [id, [label, group]] of Object.entries(defs)) {
    if (!lookup(group, entry[id])) {
      $("context").open = true;
      stop("Choose " + label.toLowerCase() + " in encounter details.", id);
    }
  }
  if (entry.supervisorID === "" || !entry.faculty)
    stop(
      "Choose the supervising physician from the E*Value directory.",
      "faculty",
    );
  if (
    entry.procedures.some(
      (p) => !lookup("procedures", p.id) || !lookup("procedureRoles", p.role),
    )
  )
    stop("Choose a current procedure and role.", "procSearch");
}
function savedRecord() {
  return read("record." + d.id, null);
}
function checkWritable() {
  const existing = savedRecord();
  if (
    existing &&
    (existing.status !== "draft" || existing.revision !== d.revision)
  )
    throw Error(
      "This entry changed in another tab. Open its latest version in My entries.",
    );
}
function saveDraft() {
  validate(d);
  checkWritable();
  d.saved = true;
  d.revision = crypto.randomUUID();
  persist(d);
}
function nextCase(message) {
  pref(
    "recentProcedures",
    [
      ...new Set([
        ...d.procedures.map((p) => p.id),
        ...(preferences().recentProcedures || []),
      ]),
    ].slice(0, 3),
  );
  d = blank(day);
  $("context").open = false;
  renderEditor();
  drawCalendar();
  $("notice").textContent = message;
}
$("draft").onclick = async () => {
  try {
    await navigator.locks.request("evalendar-" + d.id, () => {
      saveDraft();
      nextCase(
        "Draft saved on this device. Open it from the calendar to continue.",
      );
    });
  } catch (e) {
    complain(e);
  }
};
$("discard").onclick = () => {
  if (!confirm("Delete this draft from this device?")) return;
  forget(d);
  nextCase("Draft deleted.");
};
// A submitted entry no longer needs its tag or notes here: E*Value holds them.
function sent(entry) {
  entry.status = "sent";
  entry.fin = entry.notes = "";
  return entry;
}
function showReview(r, readonly = false) {
  reviewData = structuredClone(r);
  const root = $("reviewBody");
  root.replaceChildren();
  const warn = node(
    "p",
    readonly
      ? r.status === "sent"
        ? "E*Value confirmed this submission."
        : "Submission outcome unknown. Check your E*Value log before recording another copy."
      : r.supervisorID === "0"
        ? "This permanently records the encounter with no listed supervisor."
        : "Submitting immediately emails " +
          r.faculty +
          " and permanently records this encounter.",
  );
  warn.className = "warn";
  root.append(warn);
  const dl = node("dl", ""),
    line = (k, v) => dl.append(node("dt", k), node("dd", v || "—"));
  line(
    "Supervising physician",
    r.faculty +
      (r.supervisorID !== "" ? " · E*Value ID " + r.supervisorID : ""),
  );
  line("Encounter", fullDate(r.day) + " · " + r.time + " CT");
  line("Rotation", lookup("activities", r.activityID));
  for (const p of r.procedures)
    line(lookup("procedures", p.id), lookup("procedureRoles", p.role));
  for (const [id, [label, group]] of Object.entries(defs))
    line(label, lookup(group, r[id]));
  if (r.fin) line("Encounter tag / FIN", r.fin);
  if (r.notes) line("Notes", r.notes);
  root.append(dl);
  if (readonly) {
    // Settle an entry whose outcome was unknown, or clear it off this device.
    const settle = (label, change) =>
      btn(label, () => {
        const saved = read("record." + r.id, r);
        change(saved);
        $("confirm").close();
        drawCalendar();
        if (saved.status === "draft") openRecord(saved);
      });
    const row = node("div", "");
    row.className = "settle";
    if (r.status === "pending")
      row.append(
        settle("It is in E*Value", (s) => persist(sent(s))),
        settle("Not there, edit and resend", (s) => {
          s.status = "draft";
          s.revision = crypto.randomUUID();
          persist(s);
        }),
      );
    row.append(settle("Remove from this device", forget));
    root.append(row);
  }
  $("send").hidden = readonly;
  $("send").disabled = false;
  $("send").textContent =
    r.supervisorID === "0"
      ? "Submit to E*Value"
      : "Submit and email " + r.faculty;
  $("back").textContent = readonly ? "Close" : "Back to edit";
  $("sendMsg").textContent = "";
  $("confirm").showModal();
  $("back").focus();
}
$("review").onclick = () => {
  try {
    validate(d);
    if (!sess()) {
      askSignIn("Sign in to match the supervisor and review this case.");
      return;
    }
    validate(d, true);
    checkWritable();
    showReview(d);
  } catch (e) {
    complain(e);
  }
};
$("send").onclick = async () => {
  if (busy || !reviewData || $("send").hidden) return;
  busy = true;
  $("sendMsg").textContent = "Submitting…";
  $("send").disabled = true;
  $("back").disabled = true;
  $("confirm").querySelector(".close").disabled = true;
  const entry = structuredClone(reviewData);
  try {
    await navigator.locks.request("evalendar-" + entry.id, async () => {
      checkWritable();
      if (!sess() || String(sess().userID) !== entry.owner)
        throw Error("Reconnect the account that owns this draft.");
      validate(entry, true);
      const body = payload(entry, catalog);
      entry.status = "pending";
      entry.saved = true;
      entry.revision = crypto.randomUUID();
      persist(entry);
      try {
        await api(EV, "/save", { body, token: sess().session });
      } catch (err) {
        // A 4xx is a definite "no": nothing was recorded, so it stays an editable draft.
        if (err.status >= 400 && err.status < 500) {
          entry.status = "draft";
          persist(entry);
          d = structuredClone(entry);
          throw Error(
            err.message === "SESSION_EXPIRED"
              ? "Session expired before submission. Sign in again to continue."
              : "Not submitted: " + err.message + ". Fix it and try again.",
          );
        }
        $("confirm").close();
        nextCase(
          "Delivery to E*Value could not be confirmed. Check E*Value before entering another copy.",
        );
        return;
      }
      persist(sent(entry));
      $("confirm").close();
      nextCase("Submitted to E*Value.");
    });
  } catch (e) {
    $("sendMsg").textContent = e.message;
  } finally {
    busy = false;
    $("send").disabled = false;
    $("back").disabled = false;
    $("confirm").querySelector(".close").disabled = false;
    drawCalendar();
  }
};
$("confirm").oncancel = (e) => {
  if (busy) e.preventDefault();
};
$("back").onclick = () => $("confirm").close();
document
  .querySelectorAll(".close")
  .forEach((b) => (b.onclick = () => b.closest("dialog").close()));
async function loadNames(sel = $("resident")) {
  const saved = preferences().resident || "",
    code = HOSTED ? "" : sessionStorage.getItem("amionCode") || "";
  const fill = (names, hint) => {
    if (saved && !names.includes(saved)) names = [saved, ...names];
    sel.replaceChildren(
      new Option(hint, ""),
      ...names.map((n) => new Option(n, n)),
    );
    sel.value = saved;
  };
  fill(
    [],
    HOSTED && !sess() ? "Sign in below to load names" : "Loading names…",
  );
  if (HOSTED && !sess()) return;
  try {
    const { names } = await api(
      DH,
      "/amion/names?m=" + month + (code ? "&lo=" + encodeURIComponent(code) : ""),
    );
    fill(names, "Pick your name");
  } catch {
    fill([], "Names unavailable — try again");
  }
}
function openSetup(msg = "") {
  void loadNames();
  $("nightLabel").value = preferences().nightLabel || "";
  if (!HOSTED) $("amionCode").value = sessionStorage.getItem("amionCode") || "";
  $("accountMsg").textContent = msg;
  showAccount();
  $("setup").showModal();
}
function showAccount() {
  $("who").hidden = $("signout").hidden = !sess();
  $("who").textContent =
    "Signed in as " + (sess()?.user || "your E*Value account") + ".";
  $("loginForm").hidden = !!sess();
}
// The first-run sign-in, reused whenever an action needs an account.
function askSignIn(msg) {
  $("splashLogin").hidden = false;
  $("splashNameForm").hidden = true;
  $("splashSkip").hidden = false;
  $("splashMsg").textContent = msg;
  $("splash").showModal();
}
$("account").onclick = () => openSetup();
// Schedule settings save as they change, like the appearance settings below them.
function applySchedule() {
  const label = $("nightLabel").value.trim();
  if (["ob1n", "ob1d", "nc"].includes(key(label))) {
    $("accountMsg").textContent =
      "Choose a faculty assignment. This label identifies a resident shift.";
    return;
  }
  if ($("resident").value !== (preferences().resident || ""))
    setResident($("resident").value);
  pref("nightLabel", label);
  greet();
  if (!HOSTED) sessionStorage.setItem("amionCode", $("amionCode").value.trim());
  $("accountMsg").textContent = "Saved.";
  void schedule(true);
}
$("scheduleForm").onchange = applySchedule;
$("scheduleForm").onsubmit = (e) => e.preventDefault();
async function signIn(username, password, remember) {
  username = username.trim();
  const result = await api(EV, "/login", {
    body: { username, password, remember },
    retried: true,
  }).catch((e) => {
    throw Error(
      e.message === "INVALID_CREDENTIALS"
        ? "Check your username and password."
        : e.message,
    );
  });
  await adopt({ username, ...result }, remember);
}
async function adopt(result, remember) {
  const data = await api(EV, "/lookups", { token: result.session });
  if (
    ![
      "procedures",
      "activities",
      "procedureRoles",
      "sites",
      "settings",
      "ages",
      "genders",
      "supervisorRoles",
    ].every((k) => Array.isArray(data[k]) && data[k].length)
  )
    throw Error(
      "E*Value returned an incomplete catalog. Try signing in again.",
    );
  const priorOwner = owner(),
    id = String(result.userID);
  if (priorOwner === "device") {
    for (const r of records()) {
      r.owner = id;
      persist(r);
    }
    put("prefs." + id, { ...preferences(), ...read("prefs." + id, {}) });
  }
  keepSession(result, remember);
  if (result.name && !preferences().resident) pref("resident", result.name);
  catalog = data;
  localStorage.setItem("evalendar.catalog", JSON.stringify(data));
  if (priorOwner === "device") d.owner = id;
  else if (priorOwner !== id) d = blank(day);
  renderEditor();
  drawCalendar();
  void schedule(true);
  greet();
}
$("loginForm").onsubmit = async (e) => {
  e.preventDefault();
  $("login").disabled = true;
  $("accountMsg").textContent = "Connecting to E*Value…";
  try {
    await signIn($("username").value, $("password").value, $("keep").checked);
    if (!HOSTED || preferences().resident) $("setup").close();
    else {
      $("accountMsg").textContent = "Signed in. Pick your name above.";
      showAccount();
      void loadNames();
    }
  } catch (e) {
    $("accountMsg").textContent = "Sign-in failed. " + e.message;
  } finally {
    $("password").value = "";
    $("login").disabled = false;
  }
};
$("splashLogin").onsubmit = async (e) => {
  e.preventDefault();
  $("splashGo").disabled = true;
  $("splashMsg").textContent = "Connecting to E*Value…";
  try {
    await signIn(
      $("splashUser").value,
      $("splashPass").value,
      $("splashKeep").checked,
    );
    $("splashMsg").textContent = "";
    if (preferences().resident) $("splash").close();
    else {
      $("splashLogin").hidden = true;
      $("splashNameForm").hidden = false;
      $("splashSkip").hidden = true;
      $("splashMsg").textContent = "Signed in. Which one is you?";
      void loadNames($("splashName"));
    }
  } catch (e) {
    $("splashMsg").textContent = "Sign-in failed. " + e.message;
  } finally {
    $("splashPass").value = "";
    $("splashGo").disabled = false;
  }
};
$("splashNameForm").onsubmit = (e) => {
  e.preventDefault();
  setResident($("splashName").value);
  $("splash").close();
  greet();
  void schedule(true);
};
$("splashSkip").onclick = () => $("splash").close();
$("lookForm").onsubmit = (e) => e.preventDefault();
$("splash").onclose = () => sessionStorage.setItem("evalendar.splashSeen", "1");
let weather;
async function greet() {
  const name = surname(preferences().resident);
  $("greeting").hidden = !name;
  if (!name) return;
  weather ??= fetch("https://wttr.in/Tulsa?format=j1", {
    signal: AbortSignal.timeout(3000),
    referrerPolicy: "no-referrer",
  })
    .then((r) => r.json())
    .then((w) => ({
      desc: w.current_condition[0].weatherDesc[0].value,
      tempF: w.current_condition[0].temp_F,
    }))
    .catch(() => null);
  const w = await weather,
    hello = node("b", `Good ${partOfDay(centralNow().time)}, Dr. ${name}!`);
  $("greeting").replaceChildren(hello, " " + nicety(w));
}
$("signout").onclick = async () => {
  if (
    confirm(
      "Also remove your saved entries from this device?\n\nOK: remove them (shared computer).\nCancel: keep them (your own device).",
    )
  ) {
    records().forEach(forget);
    localStorage.removeItem("evalendar.prefs." + owner());
  }
  sessionStorage.removeItem("evalendar.session");
  localStorage.removeItem("evalendar.session");
  localStorage.removeItem("evalendar.catalog");
  sessionStorage.removeItem("amionCode");
  if (HOSTED)
    await fetch(EV + "/logout", { method: "POST" }).catch(() => {});
  location.reload();
};
window.addEventListener("storage", () => drawCalendar());
if (sess() && localStorage.getItem("evalendar.catalog"))
  catalog = JSON.parse(localStorage.getItem("evalendar.catalog"));
d = blank(day);
renderEditor();
drawCalendar();
void schedule(true);
greet();
// Safari may have purged local storage; the remember-me cookie restores sign-in.
if (!sess() && HOSTED) {
  $("notice").textContent = "Signing you back in…";
  const r = await resumeSession();
  if (r)
    await adopt(r).catch((e) => {
      console.error("Restoring sign-in failed:", e);
      localStorage.removeItem("evalendar.session");
    });
  $("notice").textContent = "";
}
if (!sess() && !sessionStorage.getItem("evalendar.splashSeen"))
  $("splash").showModal();
else if (sess() && !preferences().resident && HOSTED) {
  $("splashLogin").hidden = true;
  $("splashSkip").hidden = true;
  $("splashNameForm").hidden = false;
  $("splashMsg").textContent = "Welcome back. Which one is you?";
  $("splash").showModal();
  void loadNames($("splashName"));
}
