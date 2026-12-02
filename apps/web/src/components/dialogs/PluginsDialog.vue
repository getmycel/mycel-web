<script setup lang="ts">
/**
 * Plugins: Typst packages with a `[tool.mycel]` manifest. Lists the
 * built-in plugins, the installed ones (removable) and the sites documents
 * were allowed to fetch from; installs a plugin from Typst Universe or the
 * library after showing what it may fetch and the commands it adds.
 */
import type { PluginManifest } from "@mycel/engine";
import { computed, inject, ref, useId } from "vue";
import { WorkspaceContextKey } from "../pane/context";

const context = inject(WorkspaceContextKey);
if (!context) throw new Error("PluginsDialog must be rendered inside the app's workspace context");
const { plugins, library } = context;

const id = useId();
const dialog = ref<HTMLDialogElement>();
const spec = ref("");
/** The manifest being reviewed before install. */
const candidate = ref<PluginManifest>();
const status = ref<{ text: string; error: boolean }>();
const busy = ref(false);

/** Library packages (`@local/…`) not installed as plugins yet, offered as a shortcut. */
const libraryChoices = computed(() => {
  const installed = new Set(plugins.installed.value.map((p) => p.spec));
  return library.packages.value.filter((p) => !p.isTemplate && !installed.has(p.spec)).map((p) => p.spec);
});
const SPEC = /^@[a-z0-9-]+\/[a-z0-9-]+:\d+\.\d+\.\d+$/i;

function open() {
  status.value = undefined;
  candidate.value = undefined;
  dialog.value?.showModal();
}

async function check() {
  const wanted = spec.value.trim();
  candidate.value = undefined;
  if (!SPEC.test(wanted)) {
    status.value = { text: "Enter a package like @preview/name:0.1.0 or @local/name:0.1.0.", error: true };
    return;
  }
  busy.value = true;
  status.value = { text: `Reading ${wanted}…`, error: false };
  try {
    candidate.value = await plugins.inspect(wanted);
    status.value = undefined;
  } catch (error) {
    status.value = { text: error instanceof Error ? error.message : String(error), error: true };
  } finally {
    busy.value = false;
  }
}

function install() {
  const manifest = candidate.value;
  if (!manifest) return;
  plugins.install(manifest);
  status.value = { text: `Installed ${manifest.spec}. Its commands are in the # menu.`, error: false };
  candidate.value = undefined;
  spec.value = "";
}

function hostsText(hosts: readonly string[]): string {
  return hosts.length ? hosts.join(", ") : "nothing";
}

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="plugins-dialog m-auto max-h-[min(44rem,calc(100dvh-2rem))] w-[min(40rem,calc(100vw-2rem))] overflow-auto rounded-xl border border-line bg-surface p-5 text-ink [&:modal]:[overscroll-behavior:contain] [&::backdrop]:bg-black/40"
    :aria-labelledby="`${id}-title`"
    closedby="any"
  >
    <div class="mb-3 flex items-center justify-between gap-4">
      <h1 :id="`${id}-title`" class="m-0 text-[1.15rem]">Plugins</h1>
      <form method="dialog">
        <button
          class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 py-1 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          autofocus
        >
          Close
        </button>
      </form>
    </div>
    <p class="m-0 mb-4 text-sm text-muted">
      A plugin is a Typst package that adds commands to the # menu. Pages may only fetch data from the sites a plugin was
      allowed, or that you allow when a page asks.
    </p>

    <h2 class="m-0 mb-2 text-sm font-semibold">Installed</h2>
    <ul class="m-0 mb-4 flex list-none flex-col gap-2 p-0">
      <li v-for="plugin in plugins.builtin.value" :key="plugin.spec" class="plugin-entry rounded-md border border-line px-3 py-2">
        <div class="flex items-center justify-between gap-3">
          <span class="min-w-0 truncate font-mono text-sm">{{ plugin.spec }}</span>
          <span class="text-xs text-muted">Built in</span>
        </div>
        <p v-if="plugin.description" class="m-0 text-sm">{{ plugin.description }}</p>
        <p class="m-0 text-xs text-muted">
          Fetches from {{ hostsText(plugin.permissions.http) }} · {{ plugin.commands.map((c) => c.label).join(", ") }}
        </p>
      </li>
      <li v-for="plugin in plugins.installed.value" :key="plugin.spec" class="plugin-entry rounded-md border border-line px-3 py-2">
        <div class="flex items-center justify-between gap-3">
          <span class="min-w-0 truncate font-mono text-sm">{{ plugin.spec }}</span>
          <button
            type="button"
            class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-2 py-1 text-sm text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            :aria-label="`Remove ${plugin.spec}`"
            @click="plugins.remove(plugin.spec)"
          >
            Remove
          </button>
        </div>
        <p v-if="plugin.description" class="m-0 text-sm">{{ plugin.description }}</p>
        <p class="m-0 text-xs text-muted">
          Fetches from {{ hostsText(plugin.hosts) }} · {{ plugin.commands.map((c) => c.label).join(", ") || "no commands" }}
        </p>
      </li>
    </ul>

    <h2 class="m-0 mb-2 text-sm font-semibold">Install a plugin</h2>
    <form class="mb-2 flex gap-2" @submit.prevent="check">
      <input
        v-model="spec"
        class="plugin-spec min-h-target min-w-0 flex-1 rounded-md border border-line bg-surface px-2 font-mono text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent"
        placeholder="@preview/name:0.1.0"
        aria-label="Plugin package"
        :list="`${id}-library`"
        spellcheck="false"
        autocomplete="off"
      />
      <datalist :id="`${id}-library`">
        <option v-for="choice in libraryChoices" :key="choice" :value="choice" />
      </datalist>
      <button
        type="submit"
        class="check-plugin min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        :disabled="busy"
      >
        Check
      </button>
    </form>
    <section v-if="candidate" class="plugin-review mb-3 rounded-md border border-accent px-3 py-2" aria-label="Review plugin">
      <p class="m-0 font-mono text-sm">{{ candidate.spec }}</p>
      <p v-if="candidate.description" class="m-0 text-sm">{{ candidate.description }}</p>
      <p class="m-0 mt-2 text-sm">
        <strong>It may fetch data from:</strong> {{ hostsText(candidate.permissions.http) }}
      </p>
      <p class="m-0 text-sm">
        <strong>Commands:</strong> {{ candidate.commands.map((c) => c.label).join(", ") || "none" }}
      </p>
      <div class="mt-2 flex justify-end gap-2">
        <button
          type="button"
          class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 text-ink [font:inherit]"
          @click="candidate = undefined"
        >
          Cancel
        </button>
        <button
          type="button"
          class="install-plugin min-h-target cursor-pointer rounded-md border-0 bg-accent px-4 text-on-accent [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          @click="install"
        >
          Install
        </button>
      </div>
    </section>

    <template v-if="plugins.allowedHosts.value.length">
      <h2 class="m-0 mb-2 mt-4 text-sm font-semibold">Sites pages may fetch from</h2>
      <ul class="m-0 flex list-none flex-col gap-1 p-0">
        <li v-for="host in plugins.allowedHosts.value" :key="host" class="allowed-host flex items-center justify-between gap-3">
          <span class="font-mono text-sm">{{ host }}</span>
          <button
            type="button"
            class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-2 py-1 text-sm text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            :aria-label="`Stop allowing ${host}`"
            @click="plugins.forgetHost(host)"
          >
            Remove
          </button>
        </li>
      </ul>
    </template>

    <p v-if="status" role="status" class="plugins-status m-0 mt-3 text-sm" :class="status.error ? 'text-danger' : 'text-muted'">
      {{ status.text }}
    </p>
  </dialog>
</template>
