import { envFileFromArgs, integrationEnv, readEnvFile, repoRoot } from "./integration-tests.ts";

const args = process.argv.slice(2);
const invalidArg = args.find((arg) => !arg.startsWith("--env-file="));
if (invalidArg) {
  console.error(`Unexpected argument ${invalidArg}. Use --env-file=<path>.`);
  process.exit(1);
}

const envFile = envFileFromArgs(args);
const env = integrationEnv(await readEnvFile(envFile), process.env);
if (!env["DATABASE_URL"]) {
  console.error(`Set DATABASE_URL in ${envFile} or the shell.`);
  process.exit(1);
}

const child = Bun.spawn(["bun", "run", "prisma", "migrate", "deploy"], {
  cwd: `${repoRoot}packages/database`,
  env,
  stdio: ["inherit", "inherit", "inherit"],
});
process.exit(await child.exited);
