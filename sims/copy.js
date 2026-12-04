/* Copy results as a formatted table. Google Docs pastes it as a styled table, Google Sheets fills the cells,
   and Google Classroom gets plain text.
   rows: array of arrays of cells. opts.title: first row is a title. opts.head: index of a header row.
   opts.sections: labels of rows that start a section. A one-cell row is also treated as a section. */
window.copyTable = function (rows, plain, opts) {
  opts = opts || {};
  const cell = v => String(v == null ? "" : v).replace(/[\t\r\n]+/g, " ").trim();
  const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  rows = rows.filter(r => r.some(v => cell(v) !== ""));                     // drop blank lines
  const width = Math.max(1, ...rows.map(r => r.length));
  const secs = new Set(opts.sections || []);
  const B = "border:1px solid #c5cbd6;padding:5px 9px;vertical-align:top;";
  const html = "<meta charset='utf-8'><table style='border-collapse:collapse;width:100%;font-family:Arial,sans-serif;font-size:10pt;color:#1f2937'>" +
    rows.map((r, n) => {
      const c0 = cell(r[0]);
      if (opts.title && n === 0)
        return "<tr><td colspan='" + width + "' style='" + B + "background:#1f3a5f;color:#ffffff;font-weight:bold;font-size:12pt'>" + esc(c0) + "</td></tr>";
      if (opts.head === n)
        return "<tr>" + Array.from({ length: width }, (_, i) => "<td style='" + B + "background:#1f3a5f;color:#ffffff;font-weight:bold'>" + esc(cell(r[i])) + "</td>").join("") + "</tr>";
      if (r.length === 1 && width > 1 && !secs.has(c0) && /[a-z]/.test(c0))       // a sentence: one wide plain cell
        return "<tr><td colspan='" + width + "' style='" + B + "'>" + esc(c0) + "</td></tr>";
      if (secs.has(c0) || (r.length === 1 && width > 1))                     // ALL-CAPS line or named section
        return "<tr><td colspan='" + width + "' style='" + B + "background:#dbe5f3;color:#1f3a5f;font-weight:bold'>" + esc(c0) + "</td></tr>";
      return "<tr>" + Array.from({ length: width }, (_, i) =>
        "<td style='" + B + (i === 0 && width > 1 ? "background:#f4f6f9;font-weight:bold;width:34%;" : "") + "'>" + esc(cell(r[i])) + "</td>").join("") + "</tr>";
    }).join("") + "</table>";
  // Keep values that start with = + @ from turning into formulas when pasted as plain text into Sheets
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
window.linesToRows = lines => lines.map(l => { l = l.replace(/^- /, ""); const i = l.indexOf(": "); return i > 0 && i < 60 ? [l.slice(0, i), l.slice(i + 2)] : [l]; });
