<script lang="ts">
/** The names of the icons below. */
export type IconName =
    | "chevron"
    | "page"
    | "folder"
    | "plus"
    | "more"
    | "star"
    | "star-filled"
    | "sidebar"
    | "template"
    | "open"
    | "close"
    | "split"
    | "code"
    | "contents"
    | "settings"
    | "file"
    | "workspace";
</script>

<script setup lang="ts">
/**
 * Small line icons (24×24, stroked with the current colour). Decorative:
 * the control around an icon carries its accessible name.
 */
const props = defineProps<{ name: IconName }>();

const paths: Record<IconName, string> = {
  chevron: "M9 6l6 6-6 6",
  page: "M7 3h7l5 5v13H7zM14 3v5h5",
  /** A document on disk: a page with a corner tab and a disk line. */
  file: "M7 3h7l5 5v13H7zM14 3v5h5M10 17h6",
  /** A workspace: stacked layers (pages Mycel keeps). */
  workspace: "M12 3.5l8.5 4.25L12 12 3.5 7.75zM3.5 12.25L12 16.5l8.5-4.25M3.5 16.5L12 20.75l8.5-4.25",
  folder: "M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z",
  plus: "M12 5v14M5 12h14",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  star: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z",
  "star-filled": "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z",
  sidebar: "M4 5h16v14H4zM9.5 5v14",
  template: "M5 4h14v16H5zM8 8h8M8 12h8M8 16h5",
  open: "M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v1M3 18.5V6.5M3 18.5l3-7.5h16l-3 7.5A1.5 1.5 0 0 1 17.6 20H4.5A1.5 1.5 0 0 1 3 18.5z",
  close: "M6 6l12 12M18 6L6 18",
  /** Two panes side by side, apart (the sidebar icon is one frame with a divider). */
  split: "M3 5h7.5v14H3zM13.5 5H21v14h-7.5z",
  code: "M9 7l-5 5 5 5M15 7l5 5-5 5",
  contents: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  /** A cog: a ring with eight teeth around a hole. */
  settings:
    "M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM12 2.5V6M12 18v3.5M2.5 12H6M18 12h3.5M5.3 5.3l2.5 2.5M16.2 16.2l2.5 2.5M5.3 18.7l2.5-2.5M16.2 7.8l2.5-2.5",
};
</script>

<template>
  <svg
    class="icon shrink-0"
    viewBox="0 0 24 24"
    width="16"
    height="16"
    aria-hidden="true"
    focusable="false"
    :data-icon="props.name"
  >
    <path
      :d="paths[props.name]"
      :fill="props.name === 'star-filled' ? 'currentColor' : 'none'"
      stroke="currentColor"
      :stroke-width="props.name === 'more' ? 3.5 : 1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
</template>
