// The continuous validation dashboard: every walk of the real drawings side by side, as separate measurements.
//
//   node scripts/corpus/corpus.mjs dashboard --out <folder>      writes <folder>/dashboard.html
//
// It reads what the other commands wrote (the register, the kept results, the walks, the permanent regression cases,
// the log of approvals) and walks nothing. There is never one overall figure: what finished, what changed against the
// kept results, and what changes when a drawing is moved are each counted on their own. A blind drawing is counted
// and never listed. The page is one file with no script, font or address outside itself.
import { SPLITS, compareRuns } from "./corpus.mjs";

export const STATUSES = ["PASS", "REVIEW", "FAIL", "BLOCKED", "UNSUPPORTED"];
export const PARTS = ["walls", "columns", "beams", "slabs"];
const NATURES = ["software", "engineering", "not-supported"];
/** two walks are of the same set of drawings when they share at least this much of it */
export const SAME_SET = 0.9;

const STATUS_AR = { PASS: "اكتمل ونجحت فحوص المنصة", REVIEW: "يحتاج مراجعة المهندس", FAIL: "فشل", BLOCKED: "متوقف", UNSUPPORTED: "غير مدعوم" };
const SPLIT_AR = { dev: "التطوير", val: "التحقق", blind: "العمياء" };
const PART_AR = { walls: "الحوائط", columns: "الأعمدة", beams: "الكمرات", slabs: "البلاطات" };
const FIELD_AR = { ...PART_AR, stage: "المرحلة", sheets: "اللوحات المقروءة", plans: "المساقط", doors: "الأبواب", archCols: "الأعمدة المعمارية", badColumns: "أعمدة غير مستوفية", badBeams: "كمرات غير مستوفية", sheetsOut: "اللوحات الناتجة", members: "العناصر", rc: "الخرسانة", slabArea: "مساحة البلاطات", biggest: "أكبر قطاع", thickest: "أكبر سمك" };
const CATEGORY_AR = { "file-ingestion": "استقبال الملف", "cad-parsing": "قراءة ملف الرسم", "geometry-extraction": "استخراج الهندسة", "semantic-interpretation": "فهم الرسم", "model-generation": "توليد النموذج", connectivity: "اتصال العناصر", design: "التصميم" };

// ---------------------------------------------------------------- the measurements (tested in scripts/corpusTools.test.ts)

/** which elements changed when the drawing was moved: "1km: walls 273>277 columns 49>44 | 137mm: slabArea 1>2" */
export function movedParts(moved) {
  const found = new Set();
  for (const m of String(moved ?? "").matchAll(/([A-Za-z]+) [-\d.]+>[-\d.]+/g)) found.add(m[1]);
  return found;
}

const statusOf = (rows) => Object.fromEntries(STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length]));

/** The walks that cover the same drawings, together and in the order they were made; other sets apart. */
export function groupRuns(runs) {
  const groups = [];
  for (const run of [...runs].sort((a, b) => String(a.at).localeCompare(String(b.at)) || a.name.localeCompare(b.name))) {
    const ids = new Set(run.rows.keys());
    const home = groups.find((g) => { const both = [...ids].filter((id) => g.ids.has(id)).length; return both / Math.max(1, ids.size + g.ids.size - both) >= SAME_SET; });
    if (home) home.runs.push(run); else groups.push({ ids, runs: [run] });
  }
  return groups.sort((a, b) => b.ids.size - a.ids.size);
}

/** One walk in figures. Blind drawings are totals only; everything else is counted on the drawings that may be seen. */
export function runSummary(byId, kept, run) {
  const all = [...run.rows.values()], isBlind = (id) => byId.get(id)?.split === "blind";
  const open = all.filter((r) => !isBlind(r.id)), blind = all.filter((r) => isBlind(r.id));
  // moved: tried only on a drawing whose design finished, and written as text ("" = read the same)
  const tried = open.filter((r) => r.stage === "done" && typeof r.moved === "string"), moved = tried.filter((r) => r.moved);
  const parts = Object.fromEntries(PARTS.map((p) => [p, moved.filter((r) => movedParts(r.moved).has(p)).length]));
  const keptHere = new Map([...kept].filter(([id]) => run.rows.has(id)));
  const cmp = keptHere.size ? compareRuns(keptHere, run.rows) : null;
  return {
    name: run.name, at: run.at, drawings: all.length, open: open.length, status: statusOf(open),
    blind: { drawings: blind.length, status: statusOf(blind) },
    designed: open.filter((r) => r.stage === "done").length, tried: tried.length, moved: moved.length, parts,
    movedOther: moved.filter((r) => !PARTS.some((p) => movedParts(r.moved).has(p))).length,
    against: cmp && { compared: keptHere.size, same: cmp.same, regressions: cmp.regressions.length, improvements: cmp.improvements.length, changes: cmp.changes.length, fresh: cmp.fresh.length },
    cmp,
  };
}

/** Where the failures of a walk come from: a fault of the software, a review asked of the engineer, a drawing not supported. */
export function failuresOf(rows) {
  const with_ = rows.filter((r) => r.category), cats = [...new Set(with_.map((r) => r.category))];
  const line = (list, category) => ({ category, ...Object.fromEntries(NATURES.map((n) => [n, list.filter((r) => r.nature === n).length])) });
  return { rows: cats.map((c) => line(with_.filter((r) => r.category === c), c)).sort((a, b) => b.software - a.software || b.engineering + b["not-supported"] - a.engineering - a["not-supported"] || a.category.localeCompare(b.category)), total: line(with_, "") };
}

/** the log of approvals: one line each — when, which walk, how many drawings, what it changed, who said yes */
export function parseAccepted(text) {
  return String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean).map((l) => { const [at, name, drawings, summary, by] = l.split("\t"); return { at, name, drawings, summary, by }; });
}

/**
 * Everything the page shows.
 * registry: rows of the register · kept: Map id -> row · runs: [{ name, at, rows: Map }] · cases: { id: [defects] }
 */
export function dashboardData({ registry = [], kept = new Map(), runs = [], cases = {}, accepted = [] }) {
  const byId = new Map(registry.map((r) => [r.id, r])), isBlind = (id) => byId.get(id)?.split === "blind";
  const seen = (list) => list.filter((x) => !isBlind(x.id)).map((x) => ({ id: x.id, name: String(x.name ?? "").split(/[\\/]/).pop(), what: x.what }));
  const groups = groupRuns(runs).map((g) => {
    const list = g.runs.map((run) => runSummary(byId, kept, run)), last = list[list.length - 1], lastRun = g.runs[g.runs.length - 1];
    const splits = Object.fromEntries(SPLITS.map((s) => [s, [...lastRun.rows.keys()].filter((id) => byId.get(id)?.split === s).length]));
    const cmp = last.cmp && {
      run: last.name, compared: last.against.compared, keptNotWalked: kept.size - last.against.compared, same: last.cmp.same, fresh: last.cmp.fresh.length,
      regressions: seen(last.cmp.regressions), improvements: seen(last.cmp.improvements), changes: seen(last.cmp.changes),
      // a blind drawing that changed is counted here and listed nowhere
      blind: { regressions: last.cmp.regressions.filter((x) => isBlind(x.id)).length, improvements: last.cmp.improvements.filter((x) => isBlind(x.id)).length, changes: last.cmp.changes.filter((x) => isBlind(x.id)).length },
    };
    return { drawings: lastRun.rows.size, splits, unknown: lastRun.rows.size - SPLITS.reduce((n, s) => n + splits[s], 0), runs: list.map((r) => ({ ...r, cmp: undefined })), latest: last.name, cmp, failures: failuresOf([...lastRun.rows.values()].filter((r) => !isBlind(r.id))) };
  });
  // a permanent regression case: what the kept results say of it, and what the latest walk that holds it says
  const byTime = [...runs].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const caseIds = new Set([...Object.keys(cases), ...registry.filter((r) => r.regression?.length).map((r) => r.id)]);
  const caseRows = [...caseIds].filter((id) => !isBlind(id)).map((id) => {
    const run = byTime.find((r) => r.rows.has(id)), now = run?.rows.get(id), k = kept.get(id);
    return { id, defects: [...new Set([...(cases[id] ?? []), ...(byId.get(id)?.regression ?? [])])], kept: k?.status ?? null, run: run?.name ?? null, status: now?.status ?? null, stage: now?.stage ?? null, fail: now?.fail ?? "", moved: typeof now?.moved === "string" ? now.moved : null };
  }).sort((a, b) => a.defects.join().localeCompare(b.defects.join()) || a.id.localeCompare(b.id));
  return {
    registry: { drawings: registry.length, splits: Object.fromEntries(SPLITS.map((s) => [s, registry.filter((r) => r.split === s).length])), projects: new Set(registry.filter((r) => r.split !== "blind").map((r) => r.project)).size, truth: registry.filter((r) => r.truth).length, cases: caseIds.size },
    kept: { drawings: kept.size }, groups, cases: caseRows, accepted,
  };
}

// ---------------------------------------------------------------- the page

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** Latin text (an id, a check, a figure with an arrow) inside an Arabic line, kept in its own direction */
const ltr = (s) => `<bdi dir="ltr">${esc(s)}</bdi>`;
const code = (s) => `<code dir="ltr">${esc(s)}</code>`;

/** one line of a comparison, in Arabic: the words translated, the figures and the names of checks left as they are */
export function whatAr(s) {
  let m;
  if ((m = /^status (\S+) -> (\S+)$/.exec(s))) return `الحالة: ${ltr(`${m[1]} → ${m[2]}`)}`;
  if ((m = /^checks now failing: (.*)$/.exec(s))) return `فحوص صارت تفشل: ${ltr(m[1].replaceAll(",", ", "))}`;
  if ((m = /^checks no longer failing: (.*)$/.exec(s))) return `فحوص لم تعد تفشل: ${ltr(m[1].replaceAll(",", ", "))}`;
  if ((m = /^now a software failure \((.*)\)$/.exec(s))) return `صار عطلًا برمجيًا (${esc(CATEGORY_AR[m[1]] ?? m[1])})`;
  if ((m = /^(\w+) (.+) -> (.+)$/.exec(s))) return `${esc(FIELD_AR[m[1]] ?? m[1])}: ${ltr(`${m[2]} → ${m[3]}`)}`;
  return ltr(s);
}

const table = (head, rows, cls = "") => `<div class="scroll"><table${cls ? ` class="${cls}"` : ""}><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const when = (at) => (at ? ltr(String(at).slice(0, 16).replace("T", " ")) : "—");
const nice = (v) => { for (let p = 1; ; p *= 10) for (const k of [1, 2, 5]) if (k * p >= v) return k * p; };

const INK = "#191919", INK2 = "#666666", GRID = "#e7e7e7", AXIS = "#c2c2c2", LINE = "#257de0";
const STATUS_FILL = { PASS: "#0aac23", REVIEW: "#fbb315", FAIL: "#dc3c3d", BLOCKED: "#f18a59", UNSUPPORTED: "#9c9c9c" };

/** drawings that change when moved, walk after walk: the oldest on the right, as the page is read */
export function trendSvg(runs) {
  const W = 680, H = 240, L = 30, R = 56, T = 30, B = 44, top = nice(Math.max(1, ...runs.map((r) => r.moved)));
  const x = (i) => (runs.length === 1 ? (L + W - R) / 2 : W - R - 40 - (i * (W - L - R - 80)) / (runs.length - 1)), y = (v) => T + (H - T - B) * (1 - v / top);
  const every = Math.ceil(runs.length / 7);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="عدد الرسومات التي يتغير ناتجها عند إزاحة الرسم، في كل تشغيل" direction="ltr" font-family="Tahoma, 'Segoe UI', sans-serif">`
    + [0, top / 2, top].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${v ? GRID : AXIS}" stroke-width="1"/><text x="${W - R + 8}" y="${y(v) + 4}" font-size="11" fill="${INK2}">${v}</text>`).join("")
    + (runs.length > 1 ? `<polyline fill="none" stroke="${LINE}" stroke-width="2" stroke-linejoin="round" points="${runs.map((r, i) => `${x(i)},${y(r.moved)}`).join(" ")}"/>` : "")
    + runs.map((r, i) => `<g><title>${esc(r.name)}: ${r.moved} / ${r.tried}</title><circle cx="${x(i)}" cy="${y(r.moved)}" r="12" fill="transparent"/><circle cx="${x(i)}" cy="${y(r.moved)}" r="4.5" fill="${LINE}" stroke="#ffffff" stroke-width="2"/>`
      + `<text x="${x(i)}" y="${y(r.moved) - 11}" text-anchor="middle" font-size="13" font-weight="bold" fill="${INK}">${r.moved}</text>`
      + (i % every === 0 || i === runs.length - 1 ? `<text x="${x(i)}" y="${H - B + 18}" text-anchor="middle" font-size="11" fill="${INK2}">${esc(r.name)}</text><text x="${x(i)}" y="${H - B + 33}" text-anchor="middle" font-size="10" fill="${INK2}">/ ${r.tried}</text>` : "") + `</g>`).join("")
    + `</svg>`;
}

/** how each walk ended, one bar a walk: counts, side by side, never added into a rate */
export function statusSvg(runs) {
  const W = 680, row = 24, gap = 10, label = 120, end = 44, zone = W - label - end, top = Math.max(1, ...runs.map((r) => r.open)), H = runs.length * (row + gap) + 6;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="حالة الرسومات في كل تشغيل" direction="ltr" font-family="Tahoma, 'Segoe UI', sans-serif">`
    + runs.map((r, i) => {
      const y0 = 4 + i * (row + gap); let at = W - label;
      const segs = STATUSES.filter((s) => r.status[s]).map((s) => { const w = (r.status[s] / top) * zone, x0 = at - w; at = x0; const inside = s === "REVIEW" ? "#0b0b0b" : "#ffffff";
        return `<g><title>${esc(r.name)} — ${s}: ${r.status[s]}</title><rect x="${x0 + 1}" y="${y0}" width="${Math.max(1, w - 2)}" height="${row}" rx="3" fill="${STATUS_FILL[s]}"/>${w >= 30 ? `<text x="${x0 + w / 2}" y="${y0 + 16}" text-anchor="middle" font-size="11" fill="${inside}">${r.status[s]}</text>` : ""}</g>`; }).join("");
      return `<text x="${W - label + 8}" y="${y0 + 16}" font-size="11" fill="${INK}">${esc(r.name)}</text>${segs}<text x="${at - 6}" y="${y0 + 16}" text-anchor="end" font-size="11" fill="${INK2}">${r.open}</text>`;
    }).join("") + `</svg>`;
}

const legend = `<p class="legend">${STATUSES.map((s) => `<span><i style="background:${STATUS_FILL[s]}"></i>${code(s)} ${esc(STATUS_AR[s])}</span>`).join("")}</p>`;
const changeList = (list) => table(["الرسم", "ما الذي تغيّر"], list.map((x) => [`${code(x.id)}<small>${ltr(x.name)}</small>`, x.what.map(whatAr).join(" · ")]), "wide");
const groupTitle = (g) => SPLITS.filter((s) => g.splits[s]).map((s) => `${esc(SPLIT_AR[s])} ${g.splits[s]}`).concat(g.unknown ? [`خارج السجل ${g.unknown}`] : []).join(" + ") || "—";

function groupHtml(g, n) {
  const runs = g.runs, anyBlind = runs.some((r) => r.blind.drawings);
  let h = `<section><h2>المجموعة ${n}: ${g.drawings} رسمًا <small>(${groupTitle(g)})</small></h2>`;
  h += `<h3>٢. نتيجة كل تشغيل، بترتيب الزمن</h3><p class="note">كل عمود عدد مستقل. «${code("PASS")}» تعني أن سير العمل اكتمل ونجحت فحوص المنصة نفسها، ولا تعني أن التصميم صحيح هندسيًا.</p>`;
  h += table(["التشغيل", "التاريخ", "رسومات", ...STATUSES.map((s) => `${code(s)}<small>${esc(STATUS_AR[s])}</small>`), "تراجعات عن المرجع", "تحسّنات عن المرجع"],
    runs.map((r) => [code(r.name), when(r.at), r.open, ...STATUSES.map((s) => r.status[s]), r.against ? r.against.regressions : "—", r.against ? r.against.improvements : "—"]), "num");
  if (anyBlind) h += `<p class="note">المجموعة العمياء (إجماليات فقط، ولا تُعرض رسوماتها):</p>` + table(["التشغيل", "رسومات", ...STATUSES.map(code)], runs.filter((r) => r.blind.drawings).map((r) => [code(r.name), r.blind.drawings, ...STATUSES.map((s) => r.blind.status[s])]), "num");
  h += `<figure>${legend}${statusSvg(runs)}</figure>`;
  h += `<h3>الثبات عند إزاحة الرسم</h3><p class="note">يُعاد تشغيل الرسم نفسه بعد إزاحته من مكانه. الناتج يجب ألا يتغير. يُحسب هذا على الرسومات التي اكتمل تصميمها فقط، والرسم الواحد قد يتغير فيه أكثر من عنصر.</p>`;
  h += table(["التشغيل", "اكتمل تصميمها وجُرّبت", "ثابتة", "تتغير", ...PARTS.map((p) => `تتغير فيها ${esc(PART_AR[p])}`), "تغيّر آخر فقط"],
    runs.map((r) => [code(r.name), r.tried, r.tried - r.moved, `<b>${r.moved}</b>`, ...PARTS.map((p) => r.parts[p]), r.movedOther]), "num");
  if (runs.some((r) => r.tried)) h += `<figure><figcaption>عدد الرسومات التي يتغير ناتجها عند الإزاحة (الأقدم على اليمين، والرقم الصغير هو عدد ما جُرّب)</figcaption>${trendSvg(runs)}</figure>`;
  h += `<h3>٣. آخر تشغيل مقابل المرجع المحفوظ</h3>`;
  if (!g.cmp) h += `<p class="note">لا توجد رسومات مشتركة بين هذه المجموعة والمرجع المحفوظ، فلا مقارنة.</p>`;
  else {
    const c = g.cmp;
    h += `<p class="note">التشغيل ${code(c.run)} مقابل المرجع، على ${c.compared} رسمًا مشتركًا${c.keptNotWalked ? ` (و${c.keptNotWalked} رسمًا في المرجع لم يشملها هذا التشغيل)` : ""}.</p>`;
    h += `<div class="tiles"><div><b>${c.same}</b>كما هي</div><div class="bad"><b>${c.regressions.length + c.blind.regressions}</b>تراجعات</div><div class="good"><b>${c.improvements.length + c.blind.improvements}</b>تحسّنات</div><div><b>${c.changes.length + c.blind.changes}</b>تغيّرات أخرى</div><div><b>${c.fresh}</b>جديدة غير موجودة في المرجع</div></div>`;
    if (c.blind.regressions + c.blind.improvements + c.blind.changes) h += `<p class="note">منها في المجموعة العمياء (تُعدّ ولا تُعرض): ${c.blind.regressions} تراجعًا، ${c.blind.improvements} تحسّنًا، ${c.blind.changes} تغيّرًا آخر.</p>`;
    h += `<h4>التراجعات (${c.regressions.length})</h4>` + (c.regressions.length ? changeList(c.regressions) : `<p class="note">لا تراجعات.</p>`);
    h += `<h4>التحسّنات (${c.improvements.length})</h4>` + (c.improvements.length ? changeList(c.improvements) : `<p class="note">لا تحسّنات.</p>`);
    if (c.changes.length) h += `<details><summary>تغيّرات أخرى في الأعداد أو الكميات (${c.changes.length}) — تُراجَع ولا تُعدّ تراجعًا ولا تحسّنًا</summary>${changeList(c.changes)}</details>`;
  }
  const f = g.failures;
  h += `<h3>٤. مصدر الإخفاقات في آخر تشغيل (${code(g.latest)})</h3><p class="note">ثلاثة أنواع لا تُجمع معًا: عطل في البرنامج يجب إصلاحه، ومراجعة تطلبها المنصة من المهندس، ورسم خارج ما تدعمه المنصة.</p>`;
  h += f.rows.length ? table(["الفئة", "عطل برمجي", "مراجعة مطلوبة من المهندس", "غير مدعوم"], [...f.rows.map((r) => [`${esc(CATEGORY_AR[r.category] ?? r.category)}<small>${code(r.category)}</small>`, r.software, r.engineering, r["not-supported"]]), ["<b>المجموع لكل نوع</b>", `<b>${f.total.software}</b>`, `<b>${f.total.engineering}</b>`, `<b>${f.total["not-supported"]}</b>`]], "num") : `<p class="note">لا إخفاقات مسجّلة.</p>`;
  return h + `</section>`;
}

const CSS = `*{box-sizing:border-box}body{margin:0;background:#f9f9f9;color:${INK};font-family:Tahoma,"Segoe UI",Arial,sans-serif;font-size:15px;line-height:1.7}
main{max-width:1080px;margin:0 auto;padding:20px 16px 60px}h1{font-size:24px;margin:0 0 4px}h2{font-size:19px;margin:0 0 8px}h3{font-size:16px;margin:26px 0 6px}h4{font-size:15px;margin:18px 0 6px}
section{background:#fff;border:1px solid ${GRID};border-radius:10px;padding:18px 20px;margin:18px 0}small{color:${INK2};font-weight:normal;font-size:12px;margin-inline-start:6px}
.truth{background:#fff4d6;border:2px solid #d28e05;border-radius:10px;padding:14px 18px;margin:16px 0;font-size:16px}.truth b{font-size:18px}
.note{color:${INK2};margin:4px 0 10px;font-size:13.5px}.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;margin:6px 0 12px}
th,td{border-bottom:1px solid ${GRID};padding:6px 10px;text-align:start;vertical-align:top}th{font-size:13px;color:${INK2};font-weight:bold;border-bottom:1px solid ${AXIS}}th small,td small{display:block;margin:0}
table.num td,table.num th{text-align:center;font-variant-numeric:tabular-nums}table.num td:first-child,table.num th:first-child{text-align:start}
code{font-family:Consolas,"Courier New",monospace;font-size:13px;background:#f1f1f1;border-radius:4px;padding:0 4px;white-space:nowrap}
.tiles{display:flex;flex-wrap:wrap;gap:10px;margin:10px 0}.tiles div{flex:1 1 130px;border:1px solid ${GRID};border-radius:8px;padding:10px 12px;font-size:13px;color:${INK2}}.tiles b{display:block;font-size:26px;color:${INK};line-height:1.3}
.tiles .bad{border-inline-start:5px solid #dc3c3d}.tiles .good{border-inline-start:5px solid #0aac23}
figure{margin:12px 0}figcaption{font-size:13px;color:${INK2}}svg{width:100%;height:auto;max-width:680px;display:block}
.legend{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12.5px;color:${INK2};margin:0 0 6px}.legend i{display:inline-block;width:11px;height:11px;border-radius:3px;margin-inline-end:5px}
details{margin:10px 0}summary{cursor:pointer;color:${INK2}}`;

/** The whole page, as one string: nothing is fetched, nothing runs. */
export function dashboardHtml(d, madeAt = "") {
  const r = d.registry;
  let h = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>لوحة التحقق المستمر — CLINKA</title><style>${CSS}</style></head><body><main>`;
  h += `<h1>لوحة التحقق المستمر على الرسومات الحقيقية</h1><p class="note">قياسات منفصلة، ولا يُجمع أيٌّ منها في رقم واحد إجمالي.${madeAt ? ` أُنشئت في ${when(madeAt)}.` : ""}</p>`;
  h += `<div class="truth"><b>٦. تنبيه أساسي:</b> عدد الرسومات التي لها نتيجة صحيحة مؤكَّدة من مهندس هو <b>${r.truth}</b> من ${r.drawings}. `
    + (r.truth ? `ما عدا هذه الرسومات، الأرقام` : `لذلك كل الأرقام`) + ` في هذه الصفحة تقيس <b>اكتمال سير العمل وثبات الناتج</b> من تشغيل إلى آخر، ولا تقيس صحة التصميم الهندسي. مطابقة المرجع المحفوظ تعني أن الناتج لم يتغير، لا أنه صحيح.</div>`;
  h += `<section><h2>١. سجل الرسومات</h2><p class="note">قسم كل رسم يحدده محتوى الملف نفسه ولا يتغير أبدًا.</p>`
    + table(["القسم", "عدد الرسومات", "الاستخدام"], [
      [`${esc(SPLIT_AR.dev)} ${code("dev")}`, r.splits.dev, "تُفتح أثناء الإصلاح"],
      [`${esc(SPLIT_AR.val)} ${code("val")}`, r.splits.val, "يُشغَّل عليها كل تغيير قبل طلب الدمج"],
      [`${esc(SPLIT_AR.blind)} ${code("blind")}`, r.splits.blind, "عدد فقط: لا تُفتح ولا تُعرض أثناء الإصلاح، وتُشغَّل للحكم على الجاهزية فقط"],
      ["<b>المجموع</b>", `<b>${r.drawings}</b>`, ""]], "num")
    + `<p class="note">المشاريع (دون القسم الأعمى): ${r.projects} · حالات التراجع الدائمة: ${r.cases} · رسومات المرجع المحفوظ: ${d.kept.drawings} · رسومات لها نتيجة مؤكَّدة من مهندس: ${r.truth}</p>`;
  if (d.accepted.length) h += `<h3>سجل اعتماد المرجع</h3>` + table(["التاريخ", "التشغيل", "الرسومات", "ما تغيّر", "بموافقة"], d.accepted.map((a) => [when(a.at), code(a.name), ltr(a.drawings), ltr(a.summary), esc(a.by)]));
  h += `</section>`;
  if (!d.groups.length) h += `<section><p class="note">لا توجد تشغيلات محفوظة بعد.</p></section>`;
  else h += `<p class="note">التشغيلات على مجموعات مختلفة من الرسومات لا تُخلط في اتجاه واحد: كل مجموعة تُعرض وحدها.</p>` + d.groups.map((g, i) => groupHtml(g, i + 1)).join("");
  h += `<section><h2>٥. حالات التراجع الدائمة</h2><p class="note">رسومات تأكّد عليها عطل سابق، وتُشغَّل مع كل تغيير حتى لا يعود العطل.</p>`
    + (d.cases.length ? table(["الرسم", "العطل", "في المرجع", "الحالة الآن", "المرحلة", "فحوص تفشل الآن", "عند الإزاحة", "آخر تشغيل شملها"],
      d.cases.map((c) => [code(c.id), c.defects.map(code).join(" "), c.kept ? code(c.kept) : "—", c.status ? `${code(c.status)}<small>${esc(STATUS_AR[c.status] ?? "")}</small>` : "لم تُشغَّل", c.stage ? code(c.stage) : "—", c.fail ? ltr(c.fail.replaceAll(",", ", ")) : "—", c.moved === null ? "لم تُجرَّب" : c.moved ? `تتغير: ${ltr(c.moved)}` : "ثابتة", c.run ? code(c.run) : "—"])) : `<p class="note">لا حالات مسجّلة.</p>`) + `</section>`;
  return h + `</main></body></html>\n`;
}
