/**
 * Ms. Mishmash's Classes: class passwords, site content and college lookup (Cloudflare Worker)
 *
 * Settings > Bindings:
 *   DB                D1 database (create one called "mishmash" under Storage & Databases > D1)
 * Settings > Variables and Secrets:
 *   TEACHER_PASSWORD  Secret. Required. The password you use to sign in and edit the site.
 *   ALLOWED_ORIGINS   Text. Your site, like https://classes.theclasstreasury.com
 *   GEMINI_KEY        Secret. For Choose Your College. Free key from aistudio.google.com
 *   SCORECARD_KEY     Secret. For Choose Your College. Free key from api.data.gov/signup
 *   GEMINI_MODEL      Text. Optional. Only if Google renames its models.
 *
 * No student information is stored: there are no student accounts. Each class has a password,
 * and the site only sends a student the classes whose passwords they typed.
 */
/* Tried in order. If one isn't available on your free plan, or is busy, the next one is used. */
const GEMINI_MODELS = ["gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.7-flash", "gemini-3.8-flash", "gemini-2.5-flash", "gemini-3.5-flash-lite"];
const CACHE_SECONDS = 7 * 86400; // a college looked up once is shared with every student for a week
const SESSION_DAYS = 30;
const MAX_FAILS = 10, LOCK_MINUTES = 15;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

class Oops extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const now = () => Math.floor(Date.now() / 1000);

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim().replace(/\/$/, "")).filter(Boolean);
    const ok = !allowed.length || allowed.includes(origin);
    const cors = { "Access-Control-Allow-Origin": ok && origin ? origin : allowed[0] || "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Class-Passwords", "Vary": "Origin" };
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (!ok) return json({ error: "this website isn't allowed to use this service" }, 403);
    if (request.method !== "POST") return json({ error: "this is the service for the class site" }, 405);
    if (!env.DB) return json({ error: "the teacher needs to connect the D1 database (binding name DB) in the Worker settings" }, 500);
    const fn = new URL(request.url).pathname.replace(/^\/+|\/+$/g, "").replace(/^api\//, "");
    let arg = null;
    try { arg = await request.json(); } catch (e) {}
    if (arg === null || arg === undefined) arg = {};
    try {
      await migrate(env);
      const route = ROUTES[fn];
      if (!route) return json({ error: "unknown request" }, 404);
      const teacher = await isTeacher(request, env);
      if (route.auth === "teacher" && !teacher) throw new Oops(401, "please sign in again");
      if (route.auth === "class" && !teacher && !(await validClasses(env, headerPasswords(request))).length) throw new Oops(401, "type your class password on the class site first");
      return json({ data: await route.run(arg, env, teacher, request) });
    } catch (e) {
      return json({ error: e.message || String(e) }, e.status || 500);
    }
  }
};

/* ---------- Database ---------- */
let migrated = false;
async function migrate(env) {
  if (migrated) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL, pw TEXT NOT NULL DEFAULT '')"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS class_codes (class_id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS store (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER NOT NULL DEFAULT 0)")
  ]);
  migrated = true;
}

/* ---------- Teacher sign-in ---------- */
const hex = buf => Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
async function sha256(text) { return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))); }
function sameText(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
async function isTeacher(request, env) {
  const m = /^Bearer\s+([a-f0-9]{64})$/i.exec(request.headers.get("Authorization") || "");
  if (!m || !env.TEACHER_PASSWORD) return false;
  /* A session only works while the teacher password is the same one used to sign in. */
  return !!(await env.DB.prepare("SELECT 1 FROM sessions WHERE token = ? AND expires > ? AND pw = ?").bind(await sha256(m[1]), now(), await sha256("pw:" + env.TEACHER_PASSWORD)).first());
}

/* ---------- Class passwords ---------- */
const cleanCode = v => String(v || "").replace(/\s/g, "").toUpperCase().slice(0, 30);
function headerPasswords(request) { return String(request.headers.get("X-Class-Passwords") || "").split(",").map(cleanCode).filter(Boolean).slice(0, 20); }
async function codesMap(env) {
  const { results } = await env.DB.prepare("SELECT class_id, code FROM class_codes").all();
  return Object.fromEntries(results.map(r => [r.class_id, r.code]));
}
async function validClasses(env, list) {
  if (!list.length) return [];
  const codes = await codesMap(env);
  return Object.keys(codes).filter(id => list.includes(codes[id]));
}
async function newCode(env) {
  for (let t = 0; t < 20; t++) {
    let c = ""; for (const b of crypto.getRandomValues(new Uint8Array(6))) c += CODE_CHARS[b % CODE_CHARS.length];
    if (!(await env.DB.prepare("SELECT 1 FROM class_codes WHERE code = ?").bind(c).first())) return c;
  }
  throw new Oops(500, "couldn't make a class password. Try again");
}
async function loadContent(env) {
  const r = await env.DB.prepare("SELECT value FROM store WHERE key = 'content'").first();
  return r ? JSON.parse(r.value) : null;
}
async function lockState(env, key) {
  const r = await env.DB.prepare("SELECT value FROM store WHERE key = ?").bind(key).first();
  return r ? JSON.parse(r.value) : { n: 0, until: 0 };
}
async function setLock(env, key, v) { await env.DB.prepare("INSERT OR REPLACE INTO store (key, value, expires) VALUES (?, ?, 0)").bind(key, JSON.stringify(v)).run(); }

/* ---------- Requests the site can make ---------- */
const ROUTES = {
  status: { run: async (a, env) => ({ teacherReady: !!env.TEACHER_PASSWORD }) },

  "teacher-login": { run: async (a, env) => {
    if (!env.TEACHER_PASSWORD) throw new Oops(400, "add TEACHER_PASSWORD in the Worker settings first");
    const L = await lockState(env, "teacher-fails");
    if (L.until > now()) throw new Oops(429, "too many wrong tries. Wait " + LOCK_MINUTES + " minutes");
    if (!sameText(await sha256(String(a.password || "")), await sha256(env.TEACHER_PASSWORD))) {
      const n = L.n + 1;
      await setLock(env, "teacher-fails", n >= MAX_FAILS ? { n: 0, until: now() + LOCK_MINUTES * 60 } : { n, until: 0 });
      throw new Oops(401, "that teacher password isn't right");
    }
    if (L.n) await setLock(env, "teacher-fails", { n: 0, until: 0 });
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await env.DB.prepare("INSERT INTO sessions (token, expires, pw) VALUES (?, ?, ?)").bind(await sha256(token), now() + SESSION_DAYS * 86400, await sha256("pw:" + env.TEACHER_PASSWORD)).run();
    await env.DB.prepare("DELETE FROM sessions WHERE expires < ?").bind(now()).run();
    return { token };
  } },

  logout: { run: async (a, env, teacher, request) => {
    const t = /^Bearer\s+(\S+)$/i.exec(request.headers.get("Authorization") || "");
    if (t) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(await sha256(t[1])).run();
    return true;
  } },

  /* Students send the class passwords they've typed. Teachers get everything. */
  content: { run: async (a, env, teacher) => {
    const content = await loadContent(env);
    if (teacher) return { teacher: true, content, codes: await codesMap(env) };
    const list = (Array.isArray(a.passwords) ? a.passwords : []).map(cleanCode).filter(Boolean).slice(0, 20);
    const ids = await validClasses(env, list);
    const codes = await codesMap(env);
    const valid = list.filter(p => ids.some(id => codes[id] === p));
    if (!content || !ids.length) return { teacher: false, content: null, valid };
    // Students only get what's released: no "draft", and no date still in the future (Central time)
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
    const live = x => { const r = (x && x.release) || ""; return !r || (r !== "draft" && r <= today); };
    return { teacher: false, valid, content: {
      site: content.site,
      classes: (content.classes || []).filter(c => ids.includes(c.id))
        .map(c => ({ ...c, units: (c.units || []).map(u => ({ ...u, items: (u.items || []).filter(live) })) })),
      sims: (content.sims || []).filter(s => (!s.classId || ids.includes(s.classId)) && live(s)),
      links: content.links || [],
      v: content.v
    } };
  } },

  "check-password": { run: async (a, env) => {
    const L = await lockState(env, "class-fails");
    if (L.until > now()) throw new Oops(429, "too many wrong tries on this site. Wait a few minutes");
    const code = cleanCode(a.password);
    const row = code && await env.DB.prepare("SELECT class_id FROM class_codes WHERE code = ?").bind(code).first();
    if (!row) {
      const n = L.n + 1;
      await setLock(env, "class-fails", n >= 200 ? { n: 0, until: now() + 120 } : { n, until: 0 });
      throw new Oops(400, "that class password doesn't match any class. Check Google Classroom");
    }
    const c = ((await loadContent(env)) || { classes: [] }).classes.find(x => x.id === row.class_id);
    return { password: code, classId: row.class_id, className: c ? c.name : "the class" };
  } },

  "save-content": { auth: "teacher", run: async (a, env) => {
    const c = a.content;
    if (!c || typeof c !== "object" || !c.site || !Array.isArray(c.classes) || !Array.isArray(c.sims) || !Array.isArray(c.links)) throw new Oops(400, "that content looks wrong, so it wasn't saved");
    const text = JSON.stringify(c);
    if (text.length > 900000) throw new Oops(400, "the site is too big to save");
    await env.DB.prepare("INSERT OR REPLACE INTO store (key, value, expires) VALUES ('content', ?, 0)").bind(text).run();
    const ids = c.classes.map(x => String(x.id));
    const codes = await codesMap(env);
    for (const id of ids) if (!codes[id]) await env.DB.prepare("INSERT INTO class_codes (class_id, code) VALUES (?, ?)").bind(id, await newCode(env)).run();
    for (const id of Object.keys(codes)) if (!ids.includes(id)) await env.DB.prepare("DELETE FROM class_codes WHERE class_id = ?").bind(id).run();
    return { codes: await codesMap(env) };
  } },

  "set-password": { auth: "teacher", run: async (a, env) => {
    const id = String(a.classId || "");
    if (!(await env.DB.prepare("SELECT 1 FROM class_codes WHERE class_id = ?").bind(id).first())) throw new Oops(404, "class not found");
    let code = a.password === "" || a.password == null ? await newCode(env) : cleanCode(a.password);
    if (!/^[A-Z0-9_-]{4,30}$/.test(code)) throw new Oops(400, "use 4 to 30 letters or numbers, no spaces");
    const taken = await env.DB.prepare("SELECT class_id FROM class_codes WHERE code = ?").bind(code).first();
    if (taken && taken.class_id !== id) throw new Oops(409, "another class already uses that password");
    await env.DB.prepare("UPDATE class_codes SET code = ? WHERE class_id = ?").bind(code, id).run();
    return { codes: await codesMap(env) };
  } },

  /* Choose Your College: works for the teacher or anyone with a class password */
  getSetup: { auth: "class", run: async (a, env) => ({ gemini: !!(env.AI || env.GEMINI_KEY), scorecard: !!env.SCORECARD_KEY }) },
  searchColleges: { auth: "class", run: async (a, env) => searchColleges(typeof a === "string" ? a : a.q, env) },
  getCollege: { auth: "class", run: async (a, env) => getCollege(a, env) },
  /* Job Offer Showdown: read a job posting (a link, or text the student pasted) and pull out the offer details */
  readPosting: { auth: "class", run: async (a, env) => readPosting(a || {}, env) }
};

/* ---------- College Scorecard (U.S. Dept. of Education) ---------- */
async function scorecard(params, env) {
  if (!env.SCORECARD_KEY) return null;
  const qs = new URLSearchParams({ api_key: env.SCORECARD_KEY, ...params });
  const r = await fetch("https://api.data.gov/ed/collegescorecard/v1/schools?" + qs);
  if (!r.ok) return null;
  return (await r.json()).results || [];
}

async function searchColleges(q, env) {
  q = String(q || "").trim().slice(0, 100);
  if (!q) return [];
  if (!env.SCORECARD_KEY) return [{ id: null, name: q, city: "", state: "", size: null }];
  const base = { "school.name": q, "school.operating": "1", fields: "id,school.name,school.city,school.state,latest.student.size", per_page: "12" };
  let rows = await scorecard({ ...base, sort: "latest.student.size:desc" }, env);
  if (rows === null) rows = await scorecard(base, env);
  if (rows === null) throw new Error("the college search is down right now. Try again in a minute");
  return rows.map(r => ({ id: r.id, name: r["school.name"], city: r["school.city"] || "", state: r["school.state"] || "", size: r["latest.student.size"] || null }));
}

const SC_FIELDS = ["school.name", "school.city", "school.state", "school.ownership", "school.school_url", "school.price_calculator_url",
  "latest.student.size", "latest.admissions.admission_rate.overall", "latest.completion.completion_rate_4yr_150nt",
  "latest.completion.completion_rate_less_than_4yr_150nt", "latest.aid.median_debt.completers.overall",
  "latest.earnings.10_yrs_after_entry.median", "latest.admissions.sat_scores.average.overall",
  "latest.admissions.act_scores.midpoint.cumulative", "latest.cost.tuition.in_state", "latest.cost.tuition.out_of_state",
  "latest.cost.roomboard.oncampus", "latest.cost.roomboard.offcampus", "latest.cost.booksupply", "latest.cost.otherexpense.oncampus",
  "latest.cost.tuition.program_year", "school.degrees_awarded.predominant", "school.degrees_awarded.highest",
  "latest.cost.attendance.academic_year", "latest.cost.attendance.program_year", "latest.cost.avg_net_price.public", "latest.cost.avg_net_price.private",
  "latest.cost.net_price.public.by_income_level.0-30000", "latest.cost.net_price.public.by_income_level.30001-48000", "latest.cost.net_price.public.by_income_level.48001-75000", "latest.cost.net_price.public.by_income_level.75001-110000", "latest.cost.net_price.public.by_income_level.110001-plus", "latest.cost.net_price.private.by_income_level.0-30000", "latest.cost.net_price.private.by_income_level.30001-48000", "latest.cost.net_price.private.by_income_level.48001-75000", "latest.cost.net_price.private.by_income_level.75001-110000", "latest.cost.net_price.private.by_income_level.110001-plus"].join(",");

async function fedData(id, env) {
  const rows = await scorecard({ id: String(id), fields: SC_FIELDS }, env);
  if (!rows || !rows.length) return null;
  const r = rows[0], g = k => (r[k] === undefined ? null : r[k]);
  const c4 = g("latest.completion.completion_rate_4yr_150nt");
  return {
    name: g("school.name"), city: g("school.city"), state: g("school.state"),
    ownership: { 1: "Public", 2: "Private nonprofit", 3: "Private for-profit" }[g("school.ownership")] || null,
    url: g("school.school_url"), priceCalc: g("school.price_calculator_url"),
    size: g("latest.student.size"), admitRate: g("latest.admissions.admission_rate.overall"),
    gradRate: c4 != null ? c4 : g("latest.completion.completion_rate_less_than_4yr_150nt"),
    medianDebt: g("latest.aid.median_debt.completers.overall"), earnings10: g("latest.earnings.10_yrs_after_entry.median"),
    satAvg: g("latest.admissions.sat_scores.average.overall"), actMid: g("latest.admissions.act_scores.midpoint.cumulative"),
    tuitionIn: g("latest.cost.tuition.in_state"), tuitionOut: g("latest.cost.tuition.out_of_state"),
    roomBoard: g("latest.cost.roomboard.oncampus"), roomBoardOff: g("latest.cost.roomboard.offcampus"),
    books: g("latest.cost.booksupply"), otherExp: g("latest.cost.otherexpense.oncampus"),
    tuitionProg: g("latest.cost.tuition.program_year"),
    coa: g("latest.cost.attendance.academic_year") != null ? g("latest.cost.attendance.academic_year") : g("latest.cost.attendance.program_year"),
    avgNet: g("latest.cost.avg_net_price.public") != null ? g("latest.cost.avg_net_price.public") : g("latest.cost.avg_net_price.private"),
    netInc: ["0-30000", "30001-48000", "48001-75000", "75001-110000", "110001-plus"].map(b => { const v = g("latest.cost.net_price.public.by_income_level." + b); return v != null ? v : g("latest.cost.net_price.private.by_income_level." + b); }), predDeg: g("school.degrees_awarded.predominant"), highDeg: g("school.degrees_awarded.highest")
  };
}

/* ---------- One college, with caching ---------- */
async function getCollege(req, env) {
  const name = String(req.name || "").trim().slice(0, 150);
  const major = String(req.major || "").trim().slice(0, 80);
  if (!name) throw new Error("pick a college first");
  const key = ("c4:" + (req.id || "") + "|" + name + "|" + major).toLowerCase().slice(0, 400);
  const hit = await env.DB.prepare("SELECT value FROM store WHERE key = ? AND expires > ?").bind(key, now()).first();
  if (hit) return JSON.parse(hit.value);
  let fed = null;
  try { if (req.id) fed = await fedData(req.id, env); } catch (e) {}
  const place = fed && fed.city ? fed.city + ", " + fed.state : String(req.state || "");
  const site = fed && fed.url ? "https://" + String(fed.url).replace(/^https?:\/\//, "").replace(/\/+$/, "") : "";
  const ai = await aiLookup((fed && fed.name) || name, place, major, site, env);
  const out = { name: (fed && fed.name) || name, fed, ai };
  /* Only save a lookup for other students if it found most of the facts. */
  if (!ai._error && !ai._partial && ai._filled >= 25) await env.DB.prepare("INSERT OR REPLACE INTO store (key, value, expires) VALUES (?, ?, ?)").bind(key, JSON.stringify(out), now() + CACHE_SECONDS).run();
  return out;
}

/* ---------- Gemini: read the college's website, then search ---------- */
const AI_FIELDS = {
  location: "city and state", city_state: "city and state", size: "number of undergraduate students, as text",
  colleges: "the colleges or schools inside the university", ranking: "one notable national ranking, with the source",
  offers_major: "true or false: does it offer the major", program_notes: "the closest program or degree for the major and how long it takes",
  employment: "job outlook for this field over the next 10 years", starting_salary: "typical US starting salary for this field, number only",
  application_fee: "application fee", application_deadline: "regular application deadline for fall freshmen",
  accept_by: "date admitted students must accept or decline (often May 1)", admissions_phone: "admissions office phone",
  admissions_address: "admissions office mailing address", sat: "SAT requirement or typical range (or test-optional)",
  act: "ACT requirement or typical range (or test-optional)", other_tests: "other tests required, like placement tests",
  grades: "GPA or class rank requirement or typical GPA", ap: "AP credit policy in one sentence", ib: "IB credit policy in one sentence",
  essay: "essay requirement", documents: "documents needed, like transcripts or letters", volunteer: "whether volunteer work matters",
  financial_aid: "how to apply for aid (FAFSA, deadlines)", scholarships: "main scholarships for incoming freshmen and amounts",
  student_jobs: "student employment and work-study", activities: "a few popular student activities and clubs",
  club_sports: "some club sports offered", greek: "is there Greek life (fraternities and sororities), how big",
  visits: "how and when to schedule a campus visit", visit_contact: "the office or contact for visits",
  accommodations: "places for visiting families to stay nearby", population: "city population",
  median_income: "city median household income", rent_2br: "average 2-bedroom rent per month in the city, number only",
  top_employers: "top 5 employers in the area", weather: "average weather by season, one sentence",
  tuition_in: "yearly in-state tuition and fees, number only", tuition_out: "yearly out-of-state tuition and fees, number only",
  room_board: "yearly on-campus room and board, number only", books: "yearly books and supplies estimate, number only",
  transportation: "yearly transportation estimate from the school cost of attendance, number only",
  medical: "yearly student health insurance plan cost, number only", personal: "yearly personal expenses estimate, number only",
  avg_loan: "average student loan debt of graduates",
  reciprocity_tuition: "yearly tuition and fees for a Minnesota resident under Minnesota tuition reciprocity, number only. null unless this is a public college in Wisconsin or North Dakota",
  car_insurance_month: "average monthly car insurance for a young driver in this college's state, number only",
  parking_permit: "yearly student parking permit cost at this college, number only",
  merit_scholarships: "ARRAY of the college's automatic or merit scholarships for incoming freshmen, from its own scholarship pages. " +
    "Each item: {\"name\": text, \"min_gpa\": number or null, \"min_act\": number or null, \"min_sat\": number or null, " +
    "\"amount_per_year\": number, \"years\": number of years it renews (1 if one-time), \"residency\": \"in\", \"out\" or \"any\", " +
    "\"renew_rule\": short text like 'keep a 3.0 GPA'}. Use [] if none are listed. Up to 10 items"
};
const AI_NUMBERS = ["reciprocity_tuition", "car_insurance_month", "parking_permit", "starting_salary", "rent_2br", "tuition_in", "tuition_out", "room_board", "books", "transportation", "medical", "personal"];

/* The lookup is split into three smaller questions asked at the same time.
   One giant question made the AI skip most answers; smaller ones come back fuller. */
const AI_GROUPS = [
  { topic: "admissions and costs",
    pages: "admissions requirements, how to apply, tuition and fees, cost of attendance, and the about or facts page",
    keys: ["size", "colleges", "ranking", "application_fee", "application_deadline", "accept_by", "admissions_phone", "admissions_address",
      "sat", "act", "other_tests", "grades", "ap", "ib", "essay", "documents", "volunteer",
      "tuition_in", "tuition_out", "reciprocity_tuition", "room_board", "books", "transportation", "medical", "personal", "parking_permit"] },
  { topic: "paying for college and the student's program",
    pages: "financial aid, scholarships (especially automatic merit scholarships for freshmen), student employment, and the academic program page for the student's major",
    keys: ["financial_aid", "scholarships", "merit_scholarships", "student_jobs", "avg_loan", "offers_major", "program_notes", "employment", "starting_salary"] },
  { topic: "campus life and the surrounding area",
    pages: "student activities, clubs, recreation and club sports, Greek life, and campus visits",
    keys: ["activities", "club_sports", "greek", "visits", "visit_contact", "accommodations",
      "location", "city_state", "population", "median_income", "rent_2br", "top_employers", "weather", "car_insurance_month"] }
];

function cleanAI(obj, keys) {
  const out = {};
  for (const k of keys) {
    let v = obj[k];
    if (v === undefined || v === null || v === "" || /^(null|n\/a|unknown|not found|none found)$/i.test(String(v).trim())) continue;
    if (k === "merit_scholarships") { out[k] = cleanMerit(v); continue; }
    if (k === "offers_major") { out[k] = v === true || /^(true|yes)/i.test(String(v)); continue; }
    if (AI_NUMBERS.includes(k)) { const n = parseFloat(String(v).replace(/[^0-9.]/g, "")); if (isFinite(n) && n > 0) out[k] = n; continue; }
    if (typeof v === "object") v = Array.isArray(v) ? v.map(x => typeof x === "object" ? Object.values(x).join(" ") : x).join(", ") : Object.values(v).join(" ");
    out[k] = String(v).slice(0, 400);
  }
  return out;
}

async function aiGroup(g, name, place, major, site, env) {
  const prompt =
    "You are helping a high school student in Minnesota research a college.\n" +
    "College: " + name + (place ? " (" + place + ")" : "") + "\n" +
    (site ? "Official website: " + site + "\n" : "") +
    "Student's intended major or career field: " + (major || "undecided") + "\n\n" +
    "Your job: find facts about " + g.topic + ". " +
    (site ? "Read the college's own pages first, starting at " + site + ": " : "Find the college's official website, then read its pages for ") + g.pages + ". " +
    "Use Google Search to find those pages, and for any facts the college's site doesn't have (city facts, job outlook, typical costs). " +
    "Search as many times as you need. Fill in every field you reasonably can; a best estimate from a reliable source is better than null for costs and city facts.\n\n" +
    "Return ONLY one JSON object, no other text, with exactly these keys:\n" +
    g.keys.map(k => '"' + k + '": ' + AI_FIELDS[k]).join("\n") +
    "\n\nRules: keep each text value under 30 words, written for a teenager. Use the most recent year you can find. " +
    "Number-only fields must be plain numbers like 9500 with no $ or commas. Use null only if you truly cannot find it. " +
    "Never make up a phone number, address, date or scholarship.";
  const res = await gemini(prompt, site, env);
  const a = res.text.indexOf("{"), b = res.text.lastIndexOf("}");
  let obj;
  try { obj = JSON.parse(res.text.slice(a, b + 1)); } catch (e) { throw new Error("the AI answer came back garbled. Try again"); }
  return { data: cleanAI(obj, g.keys), sources: res.sources };
}

/* Free lookup with Cloudflare Workers AI: read the college's own pages, then ask the AI.
   Falls back to Gemini only if Workers AI isn't available and a GEMINI_KEY is set. */
async function aiLookup(name, place, major, site, env) {
  if (env.AI) {
    try { return await freeLookup(name, place, major, site, env); }
    catch (e) { if (!env.GEMINI_KEY || e.triedGemini) return { _error: e.message }; }   // Gemini already failed: asking it again only adds "too many requests"
  }
  return geminiLookup(name, place, major, site, env);
}

async function geminiLookup(name, place, major, site, env) {
  if (!env.GEMINI_KEY) return { _error: "the college lookup isn't set up yet. Your teacher needs to connect Workers AI (it's in the settings file on GitHub)" };
  const results = await Promise.allSettled(AI_GROUPS.map(g => aiGroup(g, name, place, major, site, env)));
  const ok = results.filter(r => r.status === "fulfilled").map(r => r.value);
  if (!ok.length) return { _error: (results[0].reason && results[0].reason.message) || "the AI lookup failed. Try again" };
  const out = Object.assign({}, ...ok.map(r => r.data));
  const seen = new Set();
  out._sources = ok.flatMap(r => r.sources).filter(x => x && x.url && !seen.has(x.url) && seen.add(x.url)).slice(0, 10);
  out._filled = Object.keys(out).filter(k => !k.startsWith("_")).length;
  if (ok.length < results.length) out._partial = true;
  return out;
}


/* ---------- Free lookup: Cloudflare Workers AI reads the college's website ---------- */
/* Cloudflare retires models over time, so several are tried in order. */
const WAI_MODELS = ["@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/mistralai/mistral-small-3.1-24b-instruct", "@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-3.2-3b-instruct"];
const PAGE_TOPICS = [
  ["admissions", /first-year|freshman|undergraduate-admission|admissions?\b|apply/i],
  ["requirements", /requirement|criteria|test-optional|act|sat\b/i],
  ["tuition", /tuition|cost-of-attendance|cost|afford|price/i],
  ["financial aid", /financial-aid|finaid|aid-and|paying/i],
  ["scholarships", /scholarship|merit/i],
  ["visit", /visit|tour/i],
  ["student life", /student-life|campus-life|involvement|organizations|clubs/i],
  ["recreation", /club-sports|recreation|rec-sports|recwell/i],
  ["greek", /greek|fraternit|sororit/i],
  ["housing", /housing|residence|dining/i]
];
const LOOKUP_UA = "Mozilla/5.0 (compatible; ClassSiteCollegeLookup/1.0; school research for students)";

function htmlText(html) {
  return String(html)
    .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|td|th|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&rsquo;|&lsquo;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/&ndash;|&mdash;/g, "-").replace(/&#36;/g, "$")
    .replace(/[ \t\r\f\v]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{2,}/g, "\n").trim();
}
function rootDomain(host) { const p = host.replace(/^www\./, "").split("."); return p.slice(-2).join("."); }
async function getPage(url, ms) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms || 8000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": LOOKUP_UA, "Accept": "text/html" }, redirect: "follow", signal: ctl.signal });
    if (!r.ok || !/html/i.test(r.headers.get("content-type") || "")) return null;
    return { url: r.url || url, html: (await r.text()).slice(0, 600000) };
  } catch (e) { return null; } finally { clearTimeout(t); }
}
function pickLinks(home, baseUrl, major) {
  const root = rootDomain(new URL(baseUrl).hostname), links = [];
  for (const m of home.matchAll(/<a\s[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let u; try { u = new URL(m[1], baseUrl); } catch (e) { continue; }
    if (!/^https?:$/.test(u.protocol) || !u.hostname.endsWith(root) || /\.(pdf|jpg|png|docx?)$/i.test(u.pathname)) continue;
    links.push({ url: u.href.split("#")[0], text: htmlText(m[2]).slice(0, 80) });
  }
  const chosen = [], used = new Set();
  const take = (test, topic) => {
    const hit = links.find(l => !used.has(l.url) && test.test(l.text)) || links.find(l => !used.has(l.url) && test.test(l.url));
    if (hit) { used.add(hit.url); chosen.push({ ...hit, topic }); }
  };
  for (const [topic, re] of PAGE_TOPICS) take(re, topic);
  const words = String(major || "").toLowerCase().split(/[^a-z]+/).filter(w => w.length > 3);
  if (words.length) take(new RegExp(words.join("|"), "i"), "your major");
  return chosen.slice(0, 10);
}
function keepUseful(text, max) {
  const lines = text.split("\n").map(l => l.trim()).filter(l => l.length > 2 && l.length < 600);
  const good = lines.filter(l => /\$|\d|deadline|require|essay|transcript|scholarship|aid|fafsa|visit|tour|club|greek|fratern|sororit|apply|admission|tuition|housing|gpa|act|sat|credit|phone|address/i.test(l));
  let out = ""; for (const l of good.concat(lines)) { if (out.length > max) break; if (!out.includes(l)) out += l + "\n"; }
  return out.slice(0, max);
}
async function readCollegeSite(site, major) {
  if (!site) return { text: "", pages: [] };
  const home = await getPage(site, 9000);
  if (!home) return { text: "", pages: [] };
  const links = pickLinks(home.html, home.url, major);
  const got = await Promise.all(links.map(l => getPage(l.url, 8000).then(p => p && { ...l, text: htmlText(p.html), url: p.url })));
  const pages = [{ topic: "home page", url: home.url, text: htmlText(home.html) }].concat(got.filter(Boolean));
  let text = "";
  for (const p of pages) text += "\n### " + p.topic.toUpperCase() + " (" + p.url + ")\n" + keepUseful(p.text, 1300);
  return { text: text.slice(0, 12000), pages: pages.map(p => ({ url: p.url, title: p.topic === "home page" ? hostOf(p.url) : hostOf(p.url) + ": " + p.topic })) };
}
/* ---------- Web search backup: used when the college's own site blocks the reader or gives too little ----------
   Free, no key: DuckDuckGo's plain results page and Wikipedia. Optional TAVILY_KEY secret (free plan, no card) is more reliable. */
const SKIP_SITES = /(^|\.)(reddit|facebook|instagram|tiktok|youtube|x|twitter|quora|pinterest|linkedin|indeed|glassdoor)\.com$/i;
function ddgLink(href) {
  try { const u = new URL(href.replace(/&amp;/g, "&"), "https://duckduckgo.com"); return u.searchParams.get("uddg") || (u.hostname.endsWith("duckduckgo.com") ? "" : u.href); } catch (e) { return ""; }
}
async function searchWeb(q, env) {
  if (env.TAVILY_KEY) {
    try {
      const r = await fetch("https://api.tavily.com/search", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + env.TAVILY_KEY },
        body: JSON.stringify({ query: q, max_results: 5, search_depth: "basic", include_raw_content: true }) });
      if (r.ok) { const j = await r.json(); return (j.results || []).map(x => ({ url: x.url, title: x.title || "", text: x.raw_content || x.content || "", ready: true })); }
    } catch (e) {}
  }
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch("https://html.duckduckgo.com/html/", { method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36" },
      body: "q=" + encodeURIComponent(q) + "&kl=us-en" });
    if (!r.ok) return [];
    const html = await r.text(), out = [];
    const hits = [...html.matchAll(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
    hits.forEach((m, i) => {
      const block = html.slice(m.index + m[0].length, i + 1 < hits.length ? hits[i + 1].index : undefined);
      const sn = block.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
      const url = ddgLink(m[1]); if (url && out.length < 6) out.push({ url, title: htmlText(m[2]), text: htmlText(sn ? sn[1] : "") });
    });
    return out;
  } catch (e) { return []; } finally { clearTimeout(t); }
}
async function wikiText(name) {
  try {
    const r = await fetch("https://en.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrlimit=1&prop=extracts&explaintext=1&gsrsearch=" + encodeURIComponent(name),
      { headers: { "User-Agent": LOOKUP_UA } });
    if (!r.ok) return null;
    const pg = Object.values(((await r.json()).query || {}).pages || {})[0];
    if (!pg || !pg.extract) return null;
    return { url: "https://en.wikipedia.org/wiki/" + encodeURIComponent(pg.title.replace(/ /g, "_")), title: "Wikipedia: " + pg.title, text: pg.extract };
  } catch (e) { return null; }
}
async function searchCollege(name, place, major, site, env) {
  const who = name + (place ? " " + place : "");
  const qs = [who + " tuition cost of attendance", who + " admissions requirements application deadline", who + " merit scholarships GPA"];
  if (major) qs.push(who + " " + major + " program");
  const lists = await Promise.all(qs.map(q => searchWeb(q, env)));
  let root = ""; try { root = site ? rootDomain(new URL(site).hostname) : ""; } catch (e) {}
  const rank = u => { try { const h = new URL(u).hostname; return root && h.endsWith(root) ? 0 : /\.edu$/.test(h) ? 1 : 2; } catch (e) { return 9; } };
  const seen = new Set(), picks = [];
  for (let i = 0; i < 6; i++) for (const list of lists) {          // take results round-robin so every question gets pages
    const x = list[i]; if (!x || seen.has(x.url)) continue;
    let h = ""; try { h = new URL(x.url).hostname; } catch (e) { continue; }
    if (SKIP_SITES.test(h)) continue;
    seen.add(x.url); picks.push(x);
  }
  picks.sort((a, b) => rank(a.url) - rank(b.url));
  const chosen = picks.slice(0, 7);
  const pages = await Promise.all(chosen.map(async x => {
    if (x.ready && x.text) return { url: x.url, title: hostOf(x.url) + ": web search", text: x.text };
    const pg = await getPage(x.url, 7000);
    const text = pg ? htmlText(pg.html) : x.text;                  // page blocked too: keep the search snippet
    return text ? { url: x.url, title: hostOf(x.url) + ": web search", text } : null;
  }));
  const wiki = await wikiText(name + (place ? " " + place : ""));
  const all = pages.filter(Boolean).concat(wiki ? [wiki] : []);
  let text = "";
  for (const p of all) text += "\n### " + p.title.toUpperCase() + " (" + p.url + ")\n" + keepUseful(p.text, 1300);
  return { text: text.slice(0, 10000), pages: all.map(p => ({ url: p.url, title: p.title })) };
}

/* Cloudflare's free plan gives 10,000 "neurons" of AI a day (resets 00:00 UTC = 6 PM Central).
   Code 3036 means that's used up. Code 3040 ("Capacity temporarily exceeded") only means one model is busy. */
const DAILY_LIMIT = /\b(3036|4006)\b|daily free allocation|used up your daily|neurons/i;
async function waiJSON(env, system, user, keys, maxTokens) {
  let r, last = "", limited = false;
  const models = env.WAI_MODEL ? [env.WAI_MODEL] : WAI_MODELS;
  if (env.AI) for (const model of models) {
    try { r = await env.AI.run(model, { messages: [{ role: "system", content: system }, { role: "user", content: user }], max_tokens: maxTokens, temperature: 0.1 }); break; }
    catch (e) {
      const m = String(e && e.message || e);
      r = null;
      if (DAILY_LIMIT.test(m)) { limited = true; break; }   // every model shares the same daily allowance
      last = m.slice(0, 120);                               // model retired or busy: try the next one
    }
  }
  let gemErr = null;
  if (!r && env.GEMINI_KEY) {                               // Cloudflare's AI is out for today or busy: use Google's free Gemini key
    try { return cleanAI(await geminiJSON(env, system, user, maxTokens), keys); }
    catch (e) { gemErr = e; last = e.message; }
  }
  let err;
  if (!r && limited && gemErr && gemErr.busy) err = new Error("the free AI is used up for today and the backup AI is busy with too many students at once. Wait a minute and try again");
  else if (!r && limited) err = new Error("the free AI limit for today is used up" + (gemErr ? " and the backup AI didn't work (" + gemErr.message + ")" : "") + ". It resets at 6 PM Central time, and colleges already looked up still work");
  else if (!r) err = new Error("the free AI didn't answer (" + last + "). Try again in a minute");
  if (err) { err.triedGemini = !!gemErr; throw err; }
  let text = r && (r.response !== undefined ? r.response : r.result && r.result.response);
  if (text && typeof text === "object") return cleanAI(text, keys);
  text = String(text || "");
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  try { return cleanAI(JSON.parse(text.slice(a, b + 1)), keys); } catch (e) { throw new Error("the AI answer came back garbled. Try again"); }
}
const SITE_KEYS = ["size", "colleges", "application_fee", "application_deadline", "accept_by", "admissions_phone", "admissions_address",
  "sat", "act", "other_tests", "grades", "ap", "ib", "essay", "documents", "volunteer",
  "tuition_in", "tuition_out", "reciprocity_tuition", "room_board", "books", "transportation", "medical", "personal", "parking_permit",
  "financial_aid", "scholarships", "merit_scholarships", "student_jobs", "activities", "club_sports", "greek", "visits", "visit_contact", "accommodations",
  "offers_major", "program_notes"];
const GENERAL_KEYS = ["ranking", "employment", "starting_salary", "avg_loan", "location", "city_state", "population", "median_income", "rent_2br", "top_employers", "weather", "car_insurance_month"];
const fieldList = keys => keys.map(k => '"' + k + '": ' + AI_FIELDS[k]).join("\n");
async function freeLookup(name, place, major, site, env) {
  const read = await readCollegeSite(site, major);
  if (read.pages.length < 4 || read.text.length < 2500) {         // the site blocked us or gave too little: search the web too
    const web = await searchCollege(name, place, major, site, env);
    read.text = (read.text + web.text).slice(0, 14000);
    read.pages = read.pages.concat(web.pages);
    read.searched = web.pages.length > 0;
  }
  const sys = "You fill in facts for a high school student's college research worksheet. Reply with ONE JSON object and nothing else. Keep text values short: under 15 words. Number-only fields are plain numbers like 9500, no $ or commas. Use null when you don't know. Never invent phone numbers, addresses, dates or scholarships.";
  const siteAsk = "College: " + name + (place ? " (" + place + ")" : "") + "\nStudent's major or career field: " + (major || "undecided") + "\n\n" +
    (read.text ? (read.searched ? "Here is text from the college's website and from web search results. Pages on the college's own website are the most reliable; for costs, use the newest year shown:\n" : "Here is text from the college's own website. Use it as your main source:\n") + read.text + "\n\n" : "The college's website couldn't be read, so use what you reliably know, and null when unsure.\n\n") +
    "Return a JSON object with exactly these keys:\n" + fieldList(SITE_KEYS);
  const generalAsk = "College: " + name + (place ? " (" + place + ")" : "") + "\nStudent's major or career field: " + (major || "undecided") + "\n\n" +
    "Using your general knowledge of U.S. colleges, cities and careers, give typical recent values (best estimates are fine). Return a JSON object with exactly these keys:\n" + fieldList(GENERAL_KEYS);
  const [a, b] = await Promise.allSettled([waiJSON(env, sys, siteAsk, SITE_KEYS, 1800), waiJSON(env, sys, generalAsk, GENERAL_KEYS, 700)]);
  if (a.status === "rejected" && b.status === "rejected") throw a.reason;
  const out = Object.assign({}, a.status === "fulfilled" ? a.value : {}, b.status === "fulfilled" ? b.value : {});
  out._sources = read.pages.slice(0, 14);
  out._filled = Object.keys(out).filter(k => !k.startsWith("_")).length;
  if (a.status === "rejected" || b.status === "rejected") out._partial = true;
  if (!read.text) out._partial = true;
  return out;
}

/* Plain JSON answer from Gemini, no web search (the text to read is already in the prompt). */
/* Lite models first: Google's free tier allows them the most requests per minute, and each model has its own allowance. */
const GEMINI_JSON_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite"].concat(GEMINI_MODELS.filter(m => !/lite/.test(m)));
async function geminiJSON(env, system, user, maxTokens) {
  const models = env.GEMINI_MODEL ? [env.GEMINI_MODEL] : GEMINI_JSON_MODELS;
  let last = "", busy = 0, tried = 0;
  for (const model of models) {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_KEY },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { temperature: 0.1, maxOutputTokens: Math.max(2048, maxTokens * 2), responseMimeType: "application/json" } })
    });
    const body = await r.text();
    let msg = ""; try { msg = (JSON.parse(body).error || {}).message || ""; } catch (e) {}
    if (r.status === 400 && /api key/i.test(msg + body)) throw new Error("the backup AI key was rejected. Your teacher should check GEMINI_KEY in Cloudflare");
    if (r.status === 404) continue;                          // Google doesn't have this model (any more)
    tried++;
    if (r.status === 429 || r.status === 503) busy++;       // per-minute limit or overloaded: another model has its own allowance
    if (!r.ok) { last = model + ": " + (msg || "error " + r.status).slice(0, 120); continue; }
    const cand = (JSON.parse(body).candidates || [])[0] || {};
    const text = ((cand.content || {}).parts || []).map(p => p.text || "").join("");
    const a = text.indexOf("{"), b = text.lastIndexOf("}");
    try { return JSON.parse(text.slice(a, b + 1)); } catch (e) { last = model + ": garbled answer"; }
  }
  const e = new Error(last || "no Gemini model answered");
  e.busy = tried > 0 && busy === tried;
  throw e;
}

async function gemini(prompt, site, env) {
  const models = env.GEMINI_MODEL ? [env.GEMINI_MODEL] : GEMINI_MODELS;
  const toolSets = site ? [[{ url_context: {} }, { google_search: {} }], [{ google_search: {} }]] : [[{ google_search: {} }]];
  let last = "";
  for (const model of models) {
    for (const tools of toolSets) {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_KEY },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], tools, generationConfig: { temperature: 0.2, maxOutputTokens: 8192 } })
      });
      const body = await r.text();
      let msg = ""; try { msg = (JSON.parse(body).error || {}).message || ""; } catch (e) {}
      if (r.status === 400 && /api key/i.test(msg + body)) throw new Error("the AI key was rejected. Your teacher should check GEMINI_KEY in Cloudflare");
      if (r.status === 403 && /api.*(not been used|disabled)|SERVICE_DISABLED/i.test(body)) throw new Error("the Gemini API isn't turned on for this key's Google project. Your teacher should open aistudio.google.com/apikey and make a new key");
      if (!r.ok) {
        last = model + ": " + (msg || "error " + r.status).slice(0, 160);
        if (r.status === 400 && tools.length > 1) continue;  // this model can't read pages directly: try search only
        break;                                               // not available, busy, or refused: try the next model
      }
      const j = JSON.parse(body);
      const cand = (j.candidates || [])[0] || {};
      const text = ((cand.content || {}).parts || []).map(p => p.text || "").join("");
      if (!text) { last = model + ": empty answer"; break; }
      return { text, sources: sources(cand) };
    }
  }
  throw new Error("the AI lookup didn't work (" + last + "). Try again in a minute");
}

function cleanMerit(v) {
  if (typeof v === "string") { try { v = JSON.parse(v); } catch (e) { return []; } }
  if (!Array.isArray(v)) return [];
  const num = x => { const n = parseFloat(String(x == null ? "" : x).replace(/[^0-9.]/g, "")); return isFinite(n) && n > 0 ? n : null; };
  return v.slice(0, 10).map(s => {
    if (!s || typeof s !== "object") return null;
    let gpa = num(s.min_gpa); if (gpa && gpa > 5) gpa = null;
    let act = num(s.min_act); if (act && act > 36) act = null;
    let sat = num(s.min_sat); if (sat && (sat > 1600 || sat < 400)) sat = null;
    const amount = num(s.amount_per_year);
    if (!amount || amount > 100000) return null;
    const years = Math.min(Math.max(Math.round(num(s.years) || 4), 1), 6);
    const res = /^(in|out)$/i.test(String(s.residency)) ? String(s.residency).toLowerCase() : "any";
    return { name: String(s.name || "Merit scholarship").slice(0, 120), min_gpa: gpa, min_act: act, min_sat: sat, amount_per_year: amount, years, residency: res, renew_rule: String(s.renew_rule || "").slice(0, 160) };
  }).filter(Boolean);
}

function sources(cand) {
  const out = [], seen = new Set();
  const add = (url, title) => { if (!url || seen.has(url) || out.length >= 8) return; seen.add(url); out.push({ url, title: title || hostOf(url) }); };
  for (const m of ((cand.urlContextMetadata || cand.url_context_metadata || {}).urlMetadata || [])) {
    if (!m.urlRetrievalStatus || /SUCCESS/.test(m.urlRetrievalStatus)) add(m.retrievedUrl, hostOf(m.retrievedUrl));
  }
  for (const c of ((cand.groundingMetadata || {}).groundingChunks || [])) if (c.web) add(c.web.uri, c.web.title);
  return out;
}
function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return u; } }

/* ---------- Job Offer Showdown: read a job posting ---------- */
const POSTING_KEYS = ["company", "job_title", "location", "pay_type", "pay_low", "pay_high", "hours_per_week", "schedule", "remote_days", "signing_bonus", "bonus",
  "health_insurance", "retirement", "retirement_match_percent", "pto_days", "paid_holidays", "tuition_help", "perks", "training_and_growth", "requirements", "summary"];
const POSTING_FIELDS = {
  company: "the employer's name", job_title: "the job title", location: "city and state, or 'Remote'",
  pay_type: '"hourly" or "salary"', pay_low: "lowest pay as a number (per hour if hourly, per year if salary)", pay_high: "highest pay as a number, same unit",
  hours_per_week: "hours per week as a number (full-time with no number = 40)", schedule: "shifts, days, nights, weekends, as written",
  remote_days: "days per week working from home as a number (fully remote = 5, on site = 0)", signing_bonus: "signing or sign-on bonus in dollars as a number",
  bonus: "other bonuses or commission, as written", health_insurance: "what it says about health, dental or vision insurance",
  retirement: "what it says about a 401(k), 403(b), pension or match", retirement_match_percent: "employer match as a percent of pay, as a number (\"up to 4%\" = 4)",
  pto_days: "paid time off or vacation days per year as a number", paid_holidays: "paid holidays per year as a number",
  tuition_help: "tuition reimbursement or school help, as written", perks: "other perks (discounts, free meals, uniforms), short",
  training_and_growth: "training, promotion or career path, short", requirements: "education, experience, age or license needed, short",
  summary: "one plain sentence a high school student understands about what the job is"
};
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
async function readPosting(a, env) {
  let text = String(a.text || "").slice(0, 20000).trim(), source = "pasted text", hint = {}, cacheKey = "";
  if (!text) {
    let u; try { u = new URL(String(a.url || "").trim()); } catch (e) { throw new Oops(400, "that doesn't look like a link. Copy the whole address, starting with https://"); }
    if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(u.hostname)) throw new Oops(400, "that link can't be read. Use a link to a job posting website");
    /* A whole class often reads the same posting: answer from the saved copy instead of asking the AI again. */
    cacheKey = ("p1:" + u.href).slice(0, 400);
    const hit = await env.DB.prepare("SELECT value FROM store WHERE key = ? AND expires > ?").bind(cacheKey, now()).first();
    if (hit) return JSON.parse(hit.value);
    let page = null;
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10000);
    try {
      const r = await fetch(u.href, { headers: { "User-Agent": BROWSER_UA, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" }, redirect: "follow", signal: ctl.signal });
      if (r.ok && /html/i.test(r.headers.get("content-type") || "")) page = (await r.text()).slice(0, 800000);
    } catch (e) {} finally { clearTimeout(t); }
    if (!page) throw new Oops(422, "that website wouldn't let us read the posting. Copy the posting's text and paste it in the box instead");
    hint = jobSchema(page);
    text = (hint.description ? hint.description + "\n" : "") + htmlText(page);
    text = text.slice(0, 14000);
    if (text.length < 300 || /verify you are human|enable javascript|access denied|captcha|sign in to view|security check/i.test(text.slice(0, 1500)) && !hint.title)
      throw new Oops(422, "that website wouldn't let us read the posting. Copy the posting's text and paste it in the box instead");
    source = u.hostname.replace(/^www\./, "");
  }
  if (text.length < 80) throw new Oops(400, "paste more of the posting, at least a few sentences");
  if (!env.AI && !env.GEMINI_KEY) throw new Oops(500, "the AI isn't connected. Your teacher needs Workers AI turned on (the \"ai\" setting in wrangler.jsonc)");
  const known = Object.entries(hint).filter(([k, v]) => v && k !== "description").map(([k, v]) => k + ": " + v).join("\n");
  const system = "You read job postings for a high school careers class. Answer with one JSON object only, no other text. Use only facts the posting states. " +
    "If the posting doesn't say something, use null. Never guess pay, benefits or numbers. Keys:\n" + POSTING_KEYS.map(k => '"' + k + '": ' + POSTING_FIELDS[k]).join("\n");
  const user = (known ? "Structured data from the page:\n" + known + "\n\n" : "") + "Job posting:\n" + text;
  const data = await waiJSON(env, system, user, POSTING_KEYS, 900);
  for (const k of ["pay_low", "pay_high", "hours_per_week", "remote_days", "signing_bonus", "retirement_match_percent", "pto_days", "paid_holidays"]) {
    if (data[k] == null) continue;
    const ns = (String(data[k]).replace(/,/g, "").match(/\d+(\.\d+)?/g) || []).map(Number);   // "30-40" hours = 35
    const n = ns.length > 1 && k === "hours_per_week" ? (ns[0] + ns[1]) / 2 : ns[0];
    if (isFinite(n) && n > 0) data[k] = n; else delete data[k]; }
  if (data.pay_type) data.pay_type = /hour/i.test(data.pay_type) ? "hourly" : /sal|year|annual/i.test(data.pay_type) ? "salary" : undefined;
  if (!data.pay_type && data.pay_low) data.pay_type = data.pay_low < 200 ? "hourly" : "salary";
  if (!data.company && hint.company) data.company = hint.company;
  if (!data.job_title && hint.title) data.job_title = hint.title;
  const out = { posting: data, source };
  if (cacheKey && (data.job_title || data.company)) await env.DB.prepare("INSERT OR REPLACE INTO store (key, value, expires) VALUES (?, ?, ?)").bind(cacheKey, JSON.stringify(out), now() + CACHE_SECONDS).run();
  return out;
}
/* Many job sites include a schema.org JobPosting block with the title, employer and pay. Read it when it's there. */
function jobSchema(html) {
  const out = {};
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let j; try { j = JSON.parse(m[1].trim()); } catch (e) { continue; }
    const list = [].concat(j["@graph"] || j).flat();
    const jp = list.find(x => x && /JobPosting/i.test(String(x["@type"])));
    if (!jp) continue;
    out.title = jp.title; out.company = jp.hiringOrganization && (jp.hiringOrganization.name || jp.hiringOrganization);
    const loc = [].concat(jp.jobLocation || [])[0], ad = loc && loc.address;
    if (ad) out.location = [ad.addressLocality, ad.addressRegion].filter(Boolean).join(", ");
    if (jp.jobLocationType) out.location = (out.location ? out.location + " " : "") + "(" + jp.jobLocationType + ")";
    const bs = jp.baseSalary && (jp.baseSalary.value || jp.baseSalary);
    if (bs) out.pay = [bs.minValue, bs.maxValue, bs.value].filter(x => x != null).join(" to ") + " per " + (bs.unitText || jp.baseSalary.unitText || "");
    out.employment = [].concat(jp.employmentType || []).join(", ");
    if (jp.description) out.description = htmlText(String(jp.description)).slice(0, 8000);
    break;
  }
  return out;
}
