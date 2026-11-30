declare const __APP_VERSION__: string;
declare const __APP_BUILD__: string;

declare module "*.typ?raw" {
  const source: string;
  export default source;
}
declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent;
  export default component;
}
