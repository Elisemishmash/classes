/* Translate button for every activity page.
   Uses Google's free website translator. A student picks a language once and every activity opens in it
   (Google remembers the choice in a cookie) until they switch back to English. The page's logic and the
   copied results are unaffected: buttons, dropdowns and scoring use hidden English values, not the words on screen. */
(function () {
  var LANGS = [["", "English"], ["es", "Español (Spanish)"], ["so", "Soomaali (Somali)"], ["hmn", "Hmoob (Hmong)"], ["vi", "Tiếng Việt (Vietnamese)"],
    ["ar", "العربية (Arabic)"], ["om", "Afaan Oromoo (Oromo)"], ["am", "አማርኛ (Amharic)"], ["ti", "ትግርኛ (Tigrinya)"], ["sw", "Kiswahili (Swahili)"],
    ["ru", "Русский (Russian)"], ["uk", "Українська (Ukrainian)"], ["zh-CN", "中文 (Chinese)"], ["my", "မြန်မာ (Burmese)"], ["ne", "नेपाली (Nepali)"],
    ["ps", "پښتو (Pashto)"], ["fa", "فارسی (Dari/Persian)"], ["fr", "Français (French)"], ["ht", "Kreyòl ayisyen (Haitian Creole)"], ["pt", "Português (Portuguese)"],
    ["ko", "한국어 (Korean)"], ["tl", "Filipino (Tagalog)"], ["lo", "ລາວ (Lao)"], ["km", "ខ្មែរ (Khmer)"]];
  var RTL = { ar: 1, ps: 1, fa: 1 };
  function current() { var m = document.cookie.match(/(?:^|;\s*)googtrans=\/[^\/]*\/([^;]+)/); return m ? decodeURIComponent(m[1]) : ""; }
  function setCookie(v) {
    var host = location.hostname, parts = host.split("."), doms = ["", host];
    if (parts.length > 2) doms.push("." + parts.slice(-2).join("."));
    doms.forEach(function (d) {
      var dom = d ? ";domain=" + d : "";
      document.cookie = v ? "googtrans=/en/" + v + ";path=/" + dom : "googtrans=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/" + dom;
    });
  }
  // Dropdown options: keep their English value even when the words are translated
  function freeze(root) { (root.querySelectorAll ? root : document).querySelectorAll("option:not([value])").forEach(function (o) { o.setAttribute("value", o.textContent); }); }

  var css = document.createElement("style");
  css.textContent = ".tr-box{position:fixed;top:8px;right:10px;z-index:2147483000;display:flex;align-items:center;gap:6px;background:#fff;border:1.5px solid #d6dee8;border-radius:99px;padding:4px 6px 4px 10px;box-shadow:0 2px 10px rgba(15,42,68,.15);font:600 14px/1.2 Inter,system-ui,Arial,sans-serif;color:#0f2a44}" +
    ".tr-box select{font:inherit;border:0;background:transparent;color:inherit;max-width:190px;cursor:pointer;padding:4px 2px}.tr-box select:focus-visible{outline:2px solid #0f766e;border-radius:6px}" +
    ".tr-note{position:fixed;top:52px;right:10px;z-index:2147483000;background:#0f2a44;color:#fff;border-radius:10px;padding:8px 12px;font:500 13px/1.4 Inter,system-ui,Arial,sans-serif;max-width:300px;box-shadow:0 2px 10px rgba(0,0,0,.2)}" +
    "body{top:0!important}.goog-te-banner-frame,iframe.skiptranslate,.goog-te-gadget,#goog-gt-tt,.goog-te-balloon-frame,.VIpgJd-ZVi9od-ORHb-OEVmcd,.VIpgJd-ZVi9od-aZ2wEe-wOHMyf{display:none!important}" +
    ".goog-text-highlight{background:none!important;box-shadow:none!important}@media (max-width:560px){.tr-box{top:auto;bottom:10px}.tr-note{top:auto;bottom:56px}}@media print{.tr-box,.tr-note{display:none}}";
  document.head.appendChild(css);

  function build() {
    freeze(document);
    new MutationObserver(function (ms) { ms.forEach(function (m) { m.addedNodes.forEach(function (n) { if (n.nodeType === 1) { if (n.tagName === "OPTION" && !n.hasAttribute("value")) n.setAttribute("value", n.textContent); else freeze(n); } }); }); })
      .observe(document.body, { childList: true, subtree: true });
    var cur = current(), box = document.createElement("label");
    box.className = "tr-box notranslate"; box.setAttribute("translate", "no");
    box.innerHTML = '<span aria-hidden="true">🌐</span><span class="sr" style="position:absolute;left:-9999px">Translate this page</span><select aria-label="Translate this page">' +
      LANGS.map(function (l) { return '<option value="' + l[0] + '"' + (l[0] === cur ? " selected" : "") + ">" + l[1] + "</option>"; }).join("") + "</select>";
    document.body.appendChild(box);
    box.querySelector("select").onchange = function () { setCookie(this.value); location.reload(); };
    if (!cur) return;
    // A language is on: load Google's translator, which reads the cookie and translates the page (and anything added later)
    if (RTL[cur]) document.documentElement.dir = "rtl";
    var holder = document.createElement("div"); holder.id = "gt_el"; holder.style.display = "none"; document.body.appendChild(holder);
    window.gtInit = function () { try { new google.translate.TranslateElement({ pageLanguage: "en", autoDisplay: false }, "gt_el"); } catch (e) {} };
    var s = document.createElement("script"); s.src = "https://translate.google.com/translate_a/element.js?cb=gtInit"; s.async = true;
    s.onerror = function () {
      var n = document.createElement("div"); n.className = "tr-note notranslate";
      n.textContent = "Translation couldn't load (your network may block it). Try your browser's built-in translate instead, or switch back to English.";
      document.body.appendChild(n); setTimeout(function () { n.remove(); }, 9000);
    };
    document.head.appendChild(s);
    // Names and typed answers stay as the student wrote them
    document.querySelectorAll("input, textarea").forEach(function (el) { el.classList.add("notranslate"); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();
