import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

const CLI_ENTRYPOINTS = {
  prisma: () => require.resolve("prisma/build/index.js"),
  next: () => require.resolve("next/dist/bin/next"),
};

/**
 * Resolves the ordered CLI steps for `npm run vercel-build`.
 *
 * Blast-radius invariant: `prisma migrate deploy` runs ONLY when
 * `VERCEL_ENV === "production"` — never on PR Preview deployments (which could
 * mutate production Neon before review/merge) and never on local/CI builds.
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {string[][]}
 */
export function resolveVercelBuildSteps(env = process.env) {
  const steps = [];

  if (env.VERCEL_ENV === "production") {
    if (!env.DIRECT_URL || env.DIRECT_URL.trim() === "") {
      throw new Error(
        "Refusing to run production migrations: DIRECT_URL is missing.",
      );
    }
    steps.push(["prisma", "migrate", "deploy"]);
  }

  steps.push(["prisma", "generate"], ["next", "build"]);
  return steps;
}

function runStep(args) {
  const [command, ...rest] = args;
  const resolveEntry = CLI_ENTRYPOINTS[command];
  if (!resolveEntry) {
    throw new Error(`Unsupported build command: ${command}`);
  }
  const result = spawnSync(process.execPath, [resolveEntry(), ...rest], {
    stdio: "inherit",
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  for (const args of resolveVercelBuildSteps()) {
    runStep(args);
  }
}
