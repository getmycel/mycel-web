/**
 * Plugins (Typst packages with a `[tool.mycel]` manifest) and what documents
 * may fetch.
 *
 * - **Plugins that come with Mycel** (`@mycel/github-card`, from the
 *   repository's `plugins/`) are served in the app's plugin catalog and
 *   fetched by the engine when used; they're always installed and their
 *   hosts always allowed (the engine host reads them itself).
 * - **Installed plugins** are kept in the workspace (`Workspace.plugins`),
 *   with the hosts the user approved when installing them.
 * - **Allowed hosts** are hosts the user let documents fetch from when asked.
 *
 * Every connected engine gets the installed plugins' and allowed hosts in a
 * "permissions" message; a fetch to any other host is blocked and reported
 * ("blocked"), and the app asks the user.
 */
import type { PluginManifest } from "@mycel/engine";
import type { InstalledPlugin, Workspace } from "@mycel/store";
import { computed, shallowRef, type ComputedRef, type ShallowRef } from "vue";
import type { FromWorker, ToWorker } from "../protocol";

/** A plugin command with the plugin (package) it comes from. */
export interface PluginCommandEntry {
  spec: string;
  command: PluginManifest["commands"][number];
}

export interface Plugins {
  /** The manifests of the plugins that come with Mycel (always installed). */
  builtin: ShallowRef<readonly PluginManifest[]>;
  installed: ShallowRef<readonly InstalledPlugin[]>;
  allowedHosts: ShallowRef<readonly string[]>;
  /** Hosts documents asked for that aren't allowed, oldest first, waiting for an answer. */
  pendingHosts: ShallowRef<readonly string[]>;
  /** Every command of the built-in and installed plugins, for the slash menu. */
  commands: ComputedRef<readonly PluginCommandEntry[]>;
  attach(ws: Workspace): void;
  /** Send permissions to an engine now and whenever they change. */
  connect(send: (message: ToWorker) => void): { disconnect(): void };
  /** Messages from a pane's engine about plugins ("blocked", "plugin", "builtinPlugins"). */
  handle(message: FromWorker): boolean;
  /** Read `spec`'s plugin manifest (fetching the package first if needed). */
  inspect(spec: string): Promise<PluginManifest>;
  install(manifest: PluginManifest): void;
  remove(spec: string): void;
  allowHost(host: string): void;
  forgetHost(host: string): void;
  /** Stop asking about `host` for this session (engines report a blocked host once). */
  dismissHost(host: string): void;
}

export interface PluginsOptions {
  /** Permissions changed: compile again, so blocked fetches are retried. */
  onChange(): void;
}

export function usePlugins({ onChange }: PluginsOptions): Plugins {
  const builtin = shallowRef<readonly PluginManifest[]>([]);
  const installed = shallowRef<readonly InstalledPlugin[]>([]);
  const allowedHosts = shallowRef<readonly string[]>([]);
  const pendingHosts = shallowRef<readonly string[]>([]);
  const targets = new Set<(message: ToWorker) => void>();
  const inspections = new Map<number, { resolve: (m: PluginManifest) => void; reject: (e: Error) => void }>();
  let inspectId = 0;
  let workspace: Workspace | undefined;
  let stop: (() => void) | undefined;

  const commands = computed(() =>
    [...builtin.value, ...installed.value].flatMap((plugin) =>
      plugin.commands.map((command) => ({ spec: plugin.spec, command })),
    ),
  );

  /** Installed plugins' hosts and the user's allowed hosts (built-ins' are the engine's own). */
  function grantedHosts(): string[] {
    return [...new Set([...installed.value.flatMap((p) => p.hosts), ...allowedHosts.value])];
  }

  function broadcast() {
    const message: ToWorker = { type: "permissions", hosts: grantedHosts() };
    for (const send of targets) send(message);
  }

  function update(ws: Workspace) {
    installed.value = ws.plugins();
    allowedHosts.value = ws.allowedHosts();
    // A host that is allowed now needn't be asked about.
    const allowed = new Set(grantedHosts());
    pendingHosts.value = pendingHosts.value.filter((host) => !allowed.has(host));
    broadcast();
  }

  function attach(ws: Workspace) {
    stop?.();
    workspace = ws;
    stop = ws.observePermissions(() => {
      update(ws);
      onChange();
    });
    update(ws);
  }

  function connect(send: (message: ToWorker) => void) {
    targets.add(send);
    send({ type: "permissions", hosts: grantedHosts() });
    if (!builtin.value.length) send({ type: "builtinPlugins" });
    return { disconnect: () => void targets.delete(send) };
  }

  function handle(message: FromWorker): boolean {
    switch (message.type) {
      case "blocked":
        if (!pendingHosts.value.includes(message.host)) pendingHosts.value = [...pendingHosts.value, message.host];
        return true;
      case "builtinPlugins":
        builtin.value = message.manifests;
        return true;
      case "plugin": {
        const pending = inspections.get(message.id);
        inspections.delete(message.id);
        if (message.manifest) pending?.resolve(message.manifest);
        else pending?.reject(new Error(message.error ?? "not a plugin"));
        return true;
      }
      default:
        return false;
    }
  }

  function inspect(spec: string): Promise<PluginManifest> {
    const send = targets.values().next().value;
    if (!send) return Promise.reject(new Error("no engine is running yet"));
    const id = ++inspectId;
    return new Promise((resolve, reject) => {
      inspections.set(id, { resolve, reject });
      send({ type: "plugin", id, spec });
    });
  }

  function requireWorkspace(): Workspace {
    if (!workspace) throw new Error("the workspace isn't open yet");
    return workspace;
  }

  return {
    builtin,
    installed,
    allowedHosts,
    pendingHosts,
    commands,
    attach,
    connect,
    handle,
    inspect,
    install: (manifest) =>
      void requireWorkspace().installPlugin({
        spec: manifest.spec,
        description: manifest.description,
        hosts: manifest.permissions.http,
        commands: manifest.commands,
      }),
    remove: (spec) => requireWorkspace().removePlugin(spec),
    allowHost: (host) => requireWorkspace().allowHost(host),
    forgetHost: (host) => requireWorkspace().forgetHost(host),
    dismissHost: (host) => {
      pendingHosts.value = pendingHosts.value.filter((h) => h !== host);
    },
  };
}
