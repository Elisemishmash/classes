/* Sheet-friendly copy: puts a real table on the clipboard (Google Sheets and Docs paste it into cells)
   plus plain text (Google Classroom gets readable text). rows = array of arrays of cells. */
window.copyTable = function (rows, plain) {
  const cell = v => String(v == null ? "" : v).replace(/[\t\r\n]+/g, " ").trim();
  const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const width = Math.max(1, ...rows.map(r => r.length));
  const html = "<meta charset='utf-8'><table>" + rows.map(r => "<tr>" + Array.from({ length: width }, (_, i) =>
    "<td>" + esc(cell(r[i])) + "</td>").join("") + "</tr>").join("") + "</table>";
  // Keep values that start with = + - @ from turning into formulas when pasted as plain text into Sheets
  const tsv = rows.map(r => r.map(v => { const c = cell(v); return /^[=+@]/.test(c) ? "'" + c : c; }).join("\t")).join("\n");
  const text = plain == null ? tsv : plain;
  if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
    return navigator.clipboard.write([new ClipboardItem({
      "text/html": new Blob([html], { type: "text/html" }),
      "text/plain": new Blob([text], { type: "text/plain" })
    })]).catch(() => navigator.clipboard.writeText(text));
  }
  return navigator.clipboard.writeText(text);
};
/* Turns "Label: value" lines into two-column rows. */
window.linesToRows = lines => lines.map(l => { const i = l.indexOf(": "); return i > 0 && i < 60 ? [l.slice(0, i), l.slice(i + 2)] : [l]; });
