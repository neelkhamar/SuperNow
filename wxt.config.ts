import { defineConfig } from 'wxt';
import { KEYWORD, SHORTCUTS } from './core/registry';

// Permissions are added in the phase that first uses them (PLAN.md section 4).
export default defineConfig({
  // WXT's own default, .output, is hidden on a Mac, also when choosing the folder in Chrome.
  outDir: 'dist',
  modules: ['@wxt-dev/module-react'],
  // Chrome refuses a script with a raw "noncharacter" such as U+FFFF, which CodeMirror uses,
  // as "not UTF-8 encoded". Written as escapes, every script is plain ASCII.
  vite: () => ({ build: { rolldownOptions: { output: { charset: 'ascii' } } } }),
  manifest: {
    name: 'SuperNow',
    description: 'Command palette and developer tools for ServiceNow pages.',
    minimum_chrome_version: '120',
    permissions: ['storage', 'scripting', 'tabGroups'],
    host_permissions: ['https://*.service-now.com/*'],
    omnibox: { keyword: KEYWORD },
    action: { default_title: 'SuperNow options' },
    commands: SHORTCUTS,
  },
});
