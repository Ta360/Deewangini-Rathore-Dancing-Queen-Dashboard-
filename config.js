// ===== Dashboard configuration =====
// 1. Create an OAuth Client ID at https://console.cloud.google.com/apis/credentials
//    (type: "Web application"; Authorized JavaScript origin: http://localhost:8080)
// 2. Paste it below between the quotes.
window.APP_CONFIG = {
  GOOGLE_CLIENT_ID: "829413738578-4p57bfcq226vhpf25kkk00ctpglcvc2m.apps.googleusercontent.com",

  // While no Client ID is set, the login page offers a "local preview" button
  // so you can try the dashboard. Set to false once Google login works.
  ALLOW_LOCAL_PREVIEW: false,
};
