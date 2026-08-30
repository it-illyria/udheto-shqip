(function () {
  var ua = navigator.userAgent || navigator.vendor || "";
  var playStoreUrl = "https://play.google.com/store/apps/details?id=com.lika_inc.udheto_shqip";
  var appStoreUrl = "https://apps.apple.com/us/app/udh%C3%ABto-shqip/id6802132313";

  if (/android/i.test(ua)) {
    window.location.replace(playStoreUrl);
  } else if (/iphone|ipad|ipod/i.test(ua)) {
    window.location.replace(appStoreUrl);
  }
  // otherwise (desktop, unknown device): stay on this page and let the
  // visitor pick a store manually via the buttons already in the markup.
})();
