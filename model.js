export const key = (value) =>
  String(value || "")
    .normalize("NFKD")
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();
export const iso = (date) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
export const dateOf = (day) => new Date(day + "T12:00:00");
export function offset(day, n) {
  const d = dateOf(day);
  d.setDate(d.getDate() + n);
  return iso(d);
}
export function shiftMonth(month, n) {
  const d = dateOf(month + "-01");
  d.setMonth(d.getMonth() + n);
  return iso(d).slice(0, 7);
}
export function centralNow() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Chicago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date())
      .map((x) => [x.type, x.value]),
  );
  return {
    day: parts.year + "-" + parts.month + "-" + parts.day,
    time: parts.hour + ":" + parts.minute,
  };
}
export function normalizeShifts(rows) {
  return rows.map((r) => ({
    name: r.name,
    assignment: r.assignment,
    start: r.date + "T" + r.s,
    end: (r.e <= r.s ? offset(r.date, 1) : r.date) + "T" + r.e,
  }));
}
export function service(label) {
  const s = key(label);
  if (/^(fmisi*|fmis[123]|callfmis|fmis[mtwrf])$/.test(s)) return "fmis";
  if (
    /^(ob|obhosp|ob1[dn]|obpgy[123]+|laboranddelivery|obstetrics|ld|obattending|obfaculty|obcall)$/.test(
      s,
    )
  )
    return "ob";
  return s;
}
export function coverage({
  rows,
  blocks = [],
  day,
  time,
  activity,
  rotation,
  aliases = {},
}) {
  const instant = day + "T" + time,
    target = service(activity || rotation);
  if (!time || !target) return [];
  const matches = [];
  for (const r of rows) {
    if (!(r.start <= instant && instant < r.end)) continue;
    const assignment = key(r.assignment);
    const isFaculty =
      blocks.some((b) => key(b.name) === key(r.name)) ||
      /attending|faculty|preceptor/.test(assignment) ||
      assignment === "fmis";
    const role =
      aliases[assignment] ||
      service(assignment.replace(/attending|faculty|preceptor/g, ""));
    if (isFaculty && role === target)
      matches.push({
        ...r,
        why:
          r.assignment +
          " · " +
          r.start.slice(11) +
          "–" +
          r.end.slice(11) +
          " CT",
      });
  }
  if (!matches.length)
    for (const b of blocks) {
      if (b.date === day && service(b.assignment) === target)
        matches.push({
          ...b,
          why: b.assignment + " · faculty block, hours unspecified",
        });
    }
  return matches.filter(
    (r, i) => matches.findIndex((x) => key(x.name) === key(r.name)) === i,
  );
}
export function payload(d, catalog) {
  const [y, m, day] = d.day.split("-");
  return {
    ...Object.fromEntries(
      [
        "activityID",
        "siteID",
        "settingID",
        "ageID",
        "genderID",
        "supervisorRoleID",
      ].map((id) => [id, d[id]]),
    ),
    supervisorID: d.supervisorID,
    date: [m, day, y].join("/"),
    encounterTag: d.fin || "",
    notes: d.notes || "",
    notifySupervisor: true,
    procedures: d.procedures.map((p) => ({
      procedureID: p.id,
      procedureName: catalog.procedures.find((x) => x.id === p.id).name,
      roleID: p.role,
      roleName: catalog.procedureRoles.find((x) => x.id === p.role).name,
    })),
  };
}
export function parseFacultyGrid(document, month) {
  const rows = Array.from(document.querySelectorAll("tr"), (tr) =>
    Array.from(tr.cells, (c) => c.innerText || c.textContent),
  );
  return parseFacultyRows(rows, month);
}
export function parseFacultyRows(rows, month) {
  const cellDate = (text) =>
    text
      .replace(/\s/g, "")
      .match(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(\d{1,2})-(\d{1,2})$/i);
  const header = rows.find((cells) => cells.filter(cellDate).length > 5);
  if (!header)
    throw Error("Faculty grid unavailable. Check the Amion schedule code.");
  const result = [];
  for (const cells of rows) {
    if (cells.length < 20 || !cells[0].includes("\u00a0")) continue;
    const name = cells[0].slice(0, cells[0].lastIndexOf("\u00a0")).trim();
    header.forEach((h, i) => {
      const m = cellDate(h),
        assignment = cells[i]?.trim();
      if (m && +m[1] === +month.slice(5) && name && assignment)
        result.push({
          name,
          assignment,
          date: month + "-" + m[2].padStart(2, "0"),
        });
    });
  }
  return result;
}
export function deliveryCoverage({
  rows,
  blocks = [],
  day,
  time,
  nightLabel = "",
  nightRoster = {},
}) {
  const isDay = time >= "12:00" && time < "17:00";
  const coverageDay = !isDay && time < "12:00" ? offset(day, -1) : day;
  const role = isDay ? "FMIS attending" : "OB night cover";
  const matchesLabel = (label) => {
    const n = key(label);
    if (isDay) return ["fmis", "fmisattending", "fmisfaculty"].includes(n);
    return (
      (nightLabel && n === key(nightLabel)) ||
      /^(obhosp(ital)?|obnight(cover(age)?|call|faculty|attending)?|obfaculty(night|noc)|obattending(night|noc)|obnoc(cover|attending|faculty)?)$/.test(
        n,
      )
    );
  };
  const manual = !isDay && nightRoster[coverageDay];
  if (manual)
    return [{ name: manual, why: role + " · entered for " + coverageDay }];
  const start = coverageDay + "T" + (isDay ? "12:00" : "17:00");
  const end =
    (isDay ? coverageDay : offset(coverageDay, 1)) +
    "T" +
    (isDay ? "17:00" : "12:00");
  const overlaps = rows.filter(
    (r) => matchesLabel(r.assignment) && r.start < end && r.end > start,
  );
  const active = overlaps.filter(
    (r) => r.start <= day + "T" + time && day + "T" + time < r.end,
  );
  const found = active.length
    ? active
    : overlaps.length
      ? overlaps
      : blocks.filter(
          (b) => b.date === coverageDay && matchesLabel(b.assignment),
        );
  return found
    .filter((r, i) => found.findIndex((x) => key(x.name) === key(r.name)) === i)
    .map((r) => ({
      ...r,
      why:
        role +
        " · " +
        (isDay ? "12:00–17:00" : "17:00–11:59") +
        " CT · " +
        r.assignment,
    }));
}
// "GARCIA" / "JOHNSON, K" / "SMITH-JONES" -> "Garcia" / "Johnson" / "Smith-Jones"
export const surname = (amionName) =>
  String(amionName || "")
    .split(",")[0]
    .trim()
    .toLowerCase()
    .replace(/(^|[-\s'])(\p{L})/gu, (_, sep, c) => sep + c.toUpperCase());
export const partOfDay = (time) =>
  time < "12:00" ? "morning" : time < "17:00" ? "afternoon" : "evening";
// A fresh compliment each load: word lists x random numbers, so it never runs out.
export function nicety(weather, rand = Math.random) {
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const n = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const adj = [
    "impeccable", "legendary", "textbook", "chef's-kiss good", "radiant",
    "five-star", "frankly inspiring", "suspiciously excellent", "board-ready",
    "unreasonably good", "museum quality", "certified fresh",
  ];
  const lines = [
    () =>
      `Your ${pick(["charting", "bedside manner", "clinical reasoning", "differential", "handoff game", "suture work", "coffee order", "intuition", "time management", "stethoscope placement"])} is ${pick(adj)} today.`,
    () =>
      `Studies show you are ${n(2, 999)}% more ${pick(["brilliant", "unflappable", "delightful", "well-rested-looking", "calm under pressure", "on top of it"])} than yesterday.`,
    () =>
      `May your ${pick(["deliveries", "rounds", "sign-outs", "labs", "notes", "consults"])} be ${pick(["swift", "smooth", "uneventful", "on time"])} and your pages be few.`,
    () =>
      `${pick(["The night nurse", "Someone in L&D", "Your future self", "The coffee machine", "A grateful patient", "The scrub machine"])} ${pick(["thinks", "says", "heard"])} you're ${pick(adj)}.`,
    () =>
      `Today's forecast: ${n(60, 100)}% chance of ${pick(["great catches", "smooth deliveries", "an on-time sign-out", "a hot lunch", "well-earned gratitude", "zero pages before noon"])}.`,
  ];
  if (weather)
    lines.push(
      () =>
        `It's ${weather.desc.toLowerCase()} and ${weather.tempF}°F in Tulsa${pick([" — perfect charting weather.", ", but you'll outshine it.", ". Bring that energy inside.", ". Either way, you've got this.", ". Good day to be indoors delivering babies."])}`,
    );
  return pick(lines)();
}
