import { defineConfig } from '@opencloud-eu/extension-sdk'

// The extension SDK builds `dist/` (entry module + manifest.json) the way
// OpenCloud loads web apps; `name` is the app id and folder name.
export default defineConfig({
  name: 'mycel'
})
