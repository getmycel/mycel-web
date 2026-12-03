import { createApp } from "vue";
import App from "./App.vue";
import { embedded } from "./embed";
import { registerServiceWorker } from "./register-sw";
import { runSelftest, selftestRequested } from "./selftest";
import "./style.css";

if (selftestRequested) void runSelftest();
else createApp(App).mount("#app");

// The embed runs inside another site's page; only the normal app installs the worker.
if (!embedded) registerServiceWorker();
