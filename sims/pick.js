/* Shared helpers for the Careers and Marketing activities (load after mm.js).
   quiz(el, qs, onDone): one multiple-choice question at a time with feedback.
   qs = [{ q: "question", tag: "small label", opts: [["answer", true|false, "why"], ...] }] */
function quiz(el, qs, onDone) {
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const list = qs.map(q => ({ ...q, opts: q.keep ? q.opts : shuffle(q.opts) })), log = []; let at = 0;
  function show() {
    const it = list[at];
    el.innerHTML = `<div class="meta"><span>${at + 1} of ${list.length}</span><span>${log.filter(l => l.ok).length} right</span></div><div class="bar"><i style="width:${at / list.length * 100}%"></i></div>
      ${it.tag ? `<span class="tag">${esc(it.tag)}</span>` : ""}<p class="qq">${esc(it.q)}</p>
      <div class="opts">${it.opts.map((o, i) => `<button class="opt" data-i="${i}">${esc(o[0])}</button>`).join("")}</div><div id="qfb" aria-live="polite"></div>`;
    el.querySelectorAll(".opt").forEach(b => b.onclick = () => pick(+b.dataset.i));
  }
  function pick(i) {
    const it = list[at], o = it.opts[i], right = it.opts.find(x => x[1]);
    log.push({ name: it.q, pick: o[0], right: right[0], ok: !!o[1] });
    el.querySelectorAll(".opt").forEach(b => { const k = +b.dataset.i; b.disabled = true; if (it.opts[k][1]) b.classList.add("right"); else if (k === i) b.classList.add("wrong"); });
    el.querySelector("#qfb").innerHTML = `<div class="fb ${o[1] ? "ok" : "no"}"><strong>${o[1] ? "Yes!" : "Not the best choice."}</strong>${esc(o[2] || "")}${!o[1] && right[2] ? " Best answer: " + esc(right[0]) + ". " + esc(right[2]) : ""}</div>
      <div class="row"><button class="btn dark" id="qnext">${at + 1 < list.length ? "Next →" : "See results"}</button></div>`;
    const n = el.querySelector("#qnext"); n.focus(); n.onclick = () => { at++; at < list.length ? show() : onDone(log); };
  }
  show();
}
function quizResults(log, label) {
  const right = log.filter(l => l.ok).length;
  return `<p style="margin:0;font-weight:700">${esc(label || "Score")}</p><div class="big">${right}/${log.length}</div>
    <details><summary style="cursor:pointer;font-weight:700;margin-top:8px">See every answer</summary><table class="t"><tr><th>Question</th><th>Best answer</th><th>You picked</th></tr>
    ${log.map(l => `<tr><td>${esc(l.name)}</td><td>${esc(l.right)}</td><td class="${l.ok ? "pos" : "neg"}">${l.ok ? "✓" : esc(l.pick)}</td></tr>`).join("")}</table></details>`;
}
const score = log => log.filter(l => l.ok).length + " of " + log.length;
const words = s => (String(s).trim().match(/\S+/g) || []).length;
const $ = id => document.getElementById(id);
function nameSetup() { const nm = $("nm"); nm.value = nameField(); nm.oninput = () => saveName(nm.value); return nm; }
function step(id) { const el = $(id); el.hidden = false; el.scrollIntoView({ behavior: "smooth", block: "start" }); }
