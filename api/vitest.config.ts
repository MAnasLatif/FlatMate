import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [cloudflareTest({ config: true })],
	// The first request loads the whole Worker (Better Auth included) into the runtime.
	test: { testTimeout: 30_000 },
});
