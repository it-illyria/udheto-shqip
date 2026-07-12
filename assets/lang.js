(function () {
  var stored = localStorage.getItem("lang");
  var browserIsAlbanian = (navigator.language || "").toLowerCase().indexOf("sq") === 0;
  var initial = stored || (browserIsAlbanian ? "sq" : "en");
  document.documentElement.setAttribute("data-lang", initial);

  document.addEventListener("DOMContentLoaded", function () {
    var buttons = document.querySelectorAll("[data-set-lang]");
    function sync(lang) {
      document.documentElement.setAttribute("data-lang", lang);
      localStorage.setItem("lang", lang);
      buttons.forEach(function (b) {
        b.classList.toggle("active", b.getAttribute("data-set-lang") === lang);
      });
    }
    buttons.forEach(function (b) {
      b.addEventListener("click", function () {
        sync(b.getAttribute("data-set-lang"));
      });
    });
    sync(document.documentElement.getAttribute("data-lang"));
  });
})();
