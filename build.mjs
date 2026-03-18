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

const buildOptions = {
  entryPoints: ["src/index.tsx"],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  outfile: "dist/claude-exmode.mjs",
  external: [],
  plugins: [stubDevtools],
  banner: {
    js: [
      "#!/usr/bin/env node",
      'import { createRequire as __createRequire } from "node:module";',
      "const require = __createRequire(import.meta.url);",
    ].join("\n"),
  },
  sourcemap: true,
  logLevel: "info",
};

if (watch) {
  const ctx = await esbuild.context(buildOptions);
  await ctx.watch();
  console.log("Watching for changes...");
} else {
  await esbuild.build(buildOptions);
  await chmod("dist/claude-exmode.mjs", 0o755);
  console.log("Build complete. dist/claude-exmode.mjs is executable.");
}
