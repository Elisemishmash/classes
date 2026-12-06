/* One-at-a-time sorter: items = [[name, binIndex, why]], bins = [labels] */
function sorter(el, items, bins, onDone) {
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const list = shuffle(items), log = []; let at = 0;
  function show() {
    const it = list[at];
    el.innerHTML = `<div class="meta"><span>${at + 1} of ${list.length}</span><span>${log.filter(l => l.ok).length} right</span></div><div class="bar"><i style="width:${at / list.length * 100}%"></i></div>
      <span class="tag">Where does it go?</span><div class="item">${esc(it[0])}</div>
      <div class="bins">${bins.map((b, i) => `<button class="bin" data-b="${i}">${esc(b)}</button>`).join("")}</div><div id="sfb" aria-live="polite"></div>`;
    el.querySelectorAll(".bin").forEach(b => b.onclick = () => pick(+b.dataset.b));
  }
  function pick(b) {
    const it = list[at], ok = b === it[1]; log.push({ name: it[0], pick: bins[b], right: bins[it[1]], ok, why: it[2] });
    el.querySelectorAll(".bin").forEach(x => { const k = +x.dataset.b; x.disabled = true; if (k === it[1]) x.classList.add("right"); else if (k === b) x.classList.add("wrong"); });
    el.querySelector("#sfb").innerHTML = `<div class="fb ${ok ? "ok" : "no"}"><strong>${ok ? "Nice!" : "Not quite: " + esc(bins[it[1]]) + "."}</strong>${esc(it[2])}</div><div class="row"><button class="btn dark" id="snext">${at + 1 < list.length ? "Next →" : "See results"}</button></div>`;
    const n = el.querySelector("#snext"); n.focus(); n.onclick = () => { at++; at < list.length ? show() : onDone(log); };
  }
  show();
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const money = n => (n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = v => { const n = parseFloat(String(v).replace(/[$,\s]/g, "")); return isFinite(n) ? n : 0; };
function sortResults(log) {
  const right = log.filter(l => l.ok).length;
  return `<p style="margin:0;font-weight:700">Score</p><div class="big">${right}/${log.length}</div>
    <table class="t"><tr><th>Item</th><th>Right answer</th><th>You picked</th></tr>${log.map(l => `<tr><td>${esc(l.name)}</td><td>${esc(l.right)}</td><td class="${l.ok ? "pos" : "neg"}">${l.ok ? "✓" : esc(l.pick)}</td></tr>`).join("")}</table>`;
}
async function copyRows(rows, btn) {
  btn = (btn && btn.closest && btn.closest("button")) || btn;   // a translated button wraps its words in extra tags
  const say = m => { const s = btn && btn.nextElementSibling; if (s) s.textContent = m; };
  const text = rows.map(r => r.filter(x => x !== "").join(": ")).join("\n");
  try { await (window.copyTable ? copyTable(rows, text, { title: true }) : navigator.clipboard.writeText(text)); say("Copied! Paste it in Google Classroom."); }
  catch (e) { say("Copy didn't work. Take a screenshot instead."); }
}
function nameField() { let v = ""; try { v = localStorage.getItem("mm-name") || ""; } catch (e) {} return v; }
function saveName(v) { try { localStorage.setItem("mm-name", v); } catch (e) {} }
