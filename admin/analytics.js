(function () {
  var gate = document.getElementById("gate");
  var dashboard = document.getElementById("dashboard");
  var keyInput = document.getElementById("key-input");
  var gateErr = document.getElementById("gate-err");

  function storedKey() {
    try { return sessionStorage.getItem("qr_admin_key") || ""; } catch (e) { return ""; }
  }

  function saveKey(key) {
    try { sessionStorage.setItem("qr_admin_key", key); } catch (e) {}
  }

  function renderTable(tableId, rows, formatRow) {
    var tbody = document.querySelector("#" + tableId + " tbody");
    tbody.innerHTML = "";
    if (!rows.length) {
      var tr = document.createElement("tr");
      var td = document.createElement("td");
      td.textContent = "No data yet";
      td.colSpan = 4;
      td.style.color = "#64748b";
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }
    rows.forEach(function (row) {
      var tr = document.createElement("tr");
      formatRow(row).forEach(function (cell) {
        var td = document.createElement("td");
        td.textContent = cell;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }

  function load(key) {
    gateErr.textContent = "";
    fetch("/api/admin/stats?key=" + encodeURIComponent(key))
      .then(function (r) {
        if (r.status === 401) throw new Error("unauthorized");
        if (!r.ok) throw new Error("failed");
        return r.json();
      })
      .then(function (data) {
        saveKey(key);
        gate.hidden = true;
        dashboard.hidden = false;

        document.getElementById("stat-total").textContent = data.total;
        document.getElementById("stat-android").textContent = data.devices.android;
        document.getElementById("stat-ios").textContent = data.devices.ios;
        document.getElementById("stat-other").textContent = data.devices.other;

        renderTable("campaign-table", data.campaigns, function (row) { return [row[0], row[1]]; });
        renderTable("country-table", data.countries, function (row) { return [row[0], row[1]]; });
        renderTable("recent-table", data.recent, function (row) {
          return [new Date(row.ts).toLocaleString(), row.campaign, row.device, row.country];
        });
      })
      .catch(function (err) {
        gateErr.textContent = err.message === "unauthorized" ? "Wrong key." : "Couldn't load stats.";
        gate.hidden = false;
        dashboard.hidden = true;
      });
  }

  document.getElementById("unlock-btn").addEventListener("click", function () {
    var key = keyInput.value.trim();
    if (key) load(key);
  });

  keyInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") document.getElementById("unlock-btn").click();
  });

  document.getElementById("refresh").addEventListener("click", function () {
    load(storedKey());
  });

  var existing = storedKey();
  if (existing) load(existing);
})();
