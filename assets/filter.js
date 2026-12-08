(function () {
  function fold(s) { return String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
  document.addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll("[data-filter]").forEach(function (input) {
      var scope = document.querySelector(input.getAttribute("data-filter")) || document;
      var items = scope.querySelectorAll("[data-filter-item]");
      input.addEventListener("input", function () {
        var q = fold(input.value.trim());
        items.forEach(function (el) { el.hidden = !!q && fold(el.getAttribute("data-filter-item")).indexOf(q) < 0; });
        scope.querySelectorAll("[data-filter-group]").forEach(function (g) {
          g.hidden = !g.querySelector("[data-filter-item]:not([hidden])");
        });
      });
    });
  });
})();
