<script setup lang="ts">
/**
 * The bottom of the sidebar: the "Mycel" menu (library, shortcuts, about)
 * and a cog for the shown workspace's settings. The version is in the
 * Mycel button's tooltip and in "About Mycel".
 */
import ActionMenu, { type MenuItem } from "../ui/ActionMenu.vue";
import Icon from "../ui/Icon.vue";

const props = defineProps<{
  /** The "Mycel" menu (ids from `commands.ts`); empty hides it. */
  actions: readonly MenuItem[];
  /** Whether there is a workspace to set up (not in the embed). */
  canSetUp: boolean;
}>();
const emit = defineEmits<{
  action: [id: string];
  workspaceSettings: [];
}>();

const version = `Mycel ${__APP_VERSION__} (${__APP_BUILD__})`;
</script>

<template>
  <div
    v-if="props.actions.length || props.canSetUp"
    class="sidebar-footer sticky -bottom-3 -mx-2 -mb-3 mt-auto flex items-center gap-1 border-t border-line bg-canvas px-2 py-2"
  >
    <ActionMenu
      v-if="props.actions.length"
      label="Mycel"
      :items="props.actions"
      trigger-class="brand min-h-target min-w-0 gap-1 rounded-md px-2 text-[1.05rem] font-bold text-accent hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)]"
      @select="(id) => emit('action', id)"
    >
      <template #trigger>
        <span :title="version">Mycel</span>
        <Icon name="chevron" class="size-3.5 -rotate-90 text-muted" />
      </template>
    </ActionMenu>
    <button
      v-if="props.canSetUp"
      type="button"
      class="icon-button ms-auto rounded-md text-muted hover:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:text-ink"
      aria-label="Workspace settings"
      title="Workspace settings"
      @click="emit('workspaceSettings')"
    >
      <Icon name="settings" />
    </button>
  </div>
</template>
