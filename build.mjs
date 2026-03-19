import * as esbuild from "esbuild";
import { chmod } from "node:fs/promises";

const watch = process.argv.includes("--watch");

// Plugin to stub out react-devtools-core (optional dep of ink, not needed at runtime)
const stubDevtools = {
  name: "stub-react-devtools",
  setup(build) {
    build.onResolve({ filter: /^react-devtools-core$/ }, () => ({
      path: "react-devtools-core",
      namespace: "stub",
    }));
    build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      contents: "export default undefined;",
    }));
  },
};

const createRequireShim = [
  'import { createRequire as __createRequire } from "node:module";',
  "const require = __createRequire(import.meta.url);",
].join("\n");

const shared = {
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  external: ["react", "ink", "fullscreen-ink", "neovim-ink"],
  plugins: [stubDevtools],
  sourcemap: true,
  logLevel: "info",
};

const entrypoints = [
  {
    entryPoints: ["src/index.tsx"],
    outfile: "dist/claude-exmode.mjs",
    banner: { js: `#!/usr/bin/env node\n${createRequireShim}` },
  },
  {
    entryPoints: ["src/cli.tsx"],
    outfile: "dist/cli.mjs",
    banner: { js: createRequireShim },
  },
];

if (watch) {
  for (const entry of entrypoints) {
    const ctx = await esbuild.context({ ...shared, ...entry });
    await ctx.watch();
  }
  console.log("Watching for changes...");
} else {
  for (const entry of entrypoints) {
    await esbuild.build({ ...shared, ...entry });
    await chmod(entry.outfile, 0o755);
  }
  console.log("Build complete.");
}
