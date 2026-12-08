import { createApp } from "vue";
import App from "./App.vue";
import { startTheme } from "./composables/useTheme";
import { embedded } from "./embed";
import { registerServiceWorker } from "./register-sw";
import { runSelftest, selftestRequested } from "./selftest";
import "./style.css";

// Before mounting, so the first frame is in the chosen theme.
if (!embedded) startTheme();

if (selftestRequested) void runSelftest();
else createApp(App).mount("#app");

// The embed runs inside another site's page; only the normal app installs the worker.
if (!embedded) registerServiceWorker();
