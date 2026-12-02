import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite-plus';

export default defineConfig({
  plugins: [cloudflare()],
  // Same style as the rest of the repository (app/.prettierrc.json).
  fmt: { singleQuote: true, printWidth: 100 },
  lint: {
    options: { typeAware: true, typeCheck: true },
  },
});
