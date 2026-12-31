import { afterAll, expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = await mkdtemp(join(tmpdir(), "openbeacon-entrypoint-"));
afterAll(() => rm(directory, { recursive: true }));

const fakeBun = join(directory, "bun");
await Bun.write(
  fakeBun,
  `#!/bin/sh
case "$*" in
  *validateEnv*) echo validated ;;
  *"migrate deploy"*) echo migrating; sleep 0.5; echo migrated ;;
  *index.ts*) trap 'echo drained; exit 0' TERM; echo serving; while :; do sleep 0.05; done ;;
esac
`,
);
await chmod(fakeBun, 0o755);

const stopAfter = async (line: string) => {
  const entrypoint = Bun.spawn(["sh", `${import.meta.dir}/../docker-entrypoint.sh`], {
    env: { PATH: `${directory}:${process.env["PATH"]}` },
    stdout: "pipe",
    stderr: "ignore",
  });
  const lines: string[] = [];
  const decoder = new TextDecoder();
  for await (const chunk of entrypoint.stdout) {
    lines.push(...decoder.decode(chunk).split("\n").filter(Boolean));
    if (lines.at(-1) === line) entrypoint.kill("SIGTERM");
  }
  return { lines, exitCode: await entrypoint.exited };
};

test("a stop during migrations lets them finish and doesn't start the server", async () => {
  expect(await stopAfter("migrating")).toEqual({
    lines: ["validated", "migrating", "migrated"],
    exitCode: 143,
  });
});

test("a stop while serving reaches the server so it can finish its work", async () => {
  expect(await stopAfter("serving")).toEqual({
    lines: ["validated", "migrating", "migrated", "serving", "drained"],
    exitCode: 143,
  });
});
