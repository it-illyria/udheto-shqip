(function () {
  function fold(s) {
    return String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ë/g, "e").replace(/ç/g, "c");
  }
  var TYPE = {
    line: { sq: "Linjë", en: "Line" },
    stop: { sq: "Stacion", en: "Stop" },
    ic: { sq: "Ndërqytetëse", en: "Intercity" },
    intl: { sq: "Ndërkombëtare", en: "International" },
    term: { sq: "Terminal", en: "Terminal" }
  };
  var index = null;
  function load(cb) {
    if (index) return cb(index);
    fetch("/assets/search-index.json").then(function (r) { return r.json(); }).then(function (d) {
      index = d.map(function (i) { return { t: i[0], n: i[1], s: i[2], u: i[3], c: i[4], tc: i[5], f: fold(i[1] + " " + i[2]) }; });
      cb(index);
    }).catch(function () { index = []; cb(index); });
  }
  function lang() { return document.documentElement.getAttribute("data-lang") === "en" ? "en" : "sq"; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  function init(box) {
    var input = box.querySelector("input");
    var out = box.querySelector(".search-results");
    var sel = -1;
    function render(items, q) {
      if (!q) { out.hidden = true; return; }
      var l = lang();
      if (!items.length) {
        out.innerHTML = '<div class="search-empty">' + (l === "en" ? "No results" : "Asnjë rezultat") + "</div>";
      } else {
        out.innerHTML = items.map(function (i) {
          var chip = i.t === "line" ? '<span class="chip" style="--c:' + i.c + ";--tc:" + (i.tc || "#fff") + '">' + esc(i.n) + "</span>" : "";
          return '<a href="' + i.u + '">' + chip + '<span><span class="r-main">' + (i.t === "line" ? esc(i.s) : esc(i.n)) +
            '</span>' + (i.t !== "line" && i.s ? '<br><span class="r-sub">' + esc(i.s) + "</span>" : "") + '</span><span class="r-type">' + TYPE[i.t][l] + "</span></a>";
        }).join("");
      }
      out.hidden = false; sel = -1;
    }
    function run() {
      var q = fold(input.value.trim());
      if (!q) return render([], "");
      load(function (idx) {
        var scored = [];
        for (var k = 0; k < idx.length; k++) {
          var it = idx[k], pos = it.f.indexOf(q);
          if (pos < 0) continue;
          var nameFold = fold(it.n);
          var score = nameFold === q ? 0 : nameFold.indexOf(q) === 0 ? 1 : pos === 0 ? 2 : 3;
          scored.push([score, it.t === "line" ? 0 : 1, it]);
        }
        scored.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
        render(scored.slice(0, 8).map(function (s) { return s[2]; }), q);
      });
    }
    input.addEventListener("input", run);
    input.addEventListener("focus", function () { if (input.value) run(); load(function () {}); });
    input.addEventListener("keydown", function (e) {
      var links = out.querySelectorAll("a");
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!links.length) return;
        e.preventDefault();
        sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + links.length) % links.length;
        links.forEach(function (a, i) { a.classList.toggle("sel", i === sel); });
      } else if (e.key === "Enter" && links.length) {
        e.preventDefault();
        (links[sel >= 0 ? sel : 0]).click();
      } else if (e.key === "Escape") { out.hidden = true; }
    });
    document.addEventListener("click", function (e) { if (!box.contains(e.target)) out.hidden = true; });
  }
  document.addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll("[data-search]").forEach(init);
  });
})();
