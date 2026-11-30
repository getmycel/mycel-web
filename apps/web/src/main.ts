import { createApp } from "vue";
import App from "./App.vue";
import { registerServiceWorker } from "./register-sw";
import { runSelftest, selftestRequested } from "./selftest";
import "./style.css";

if (selftestRequested) void runSelftest();
else createApp(App).mount("#app");

registerServiceWorker();
