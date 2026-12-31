import { afterEach, describe, expect, test } from "bun:test";
import { findReleaseBlocker } from "./check-release-tests.ts";

const commit = "a".repeat(40);
const run = {
  id: 7,
  run_number: 10,
  head_sha: commit,
  head_branch: "main",
  event: "push",
  status: "completed",
  conclusion: "success" as string | null,
  html_url: "https://github.com/example/app/actions/runs/7",
};
const passedJob = {
  name: "pre-merge-checks",
  head_sha: commit,
  conclusion: "success" as string | null,
};

const github = (runs: Array<typeof run>, jobs = [passedJob]) => {
  const paths: string[] = [];
  return {
    paths,
    readApi: async (path: string) => {
      paths.push(path);
      return path.includes("/jobs") ? { jobs } : { workflow_runs: runs };
    },
  };
};
const blocker = (api: ReturnType<typeof github>, sha = commit) =>
  findReleaseBlocker({ commit: sha, readApi: api.readApi, repository: "example/app" });

describe("findReleaseBlocker", () => {
  test("allows a commit whose checks succeeded on main", async () => {
    const api = github([run]);
    expect(await blocker(api)).toBeNull();
    expect(api.paths).toEqual([
      `/repos/example/app/actions/workflows/pre-merge-checks.yml/runs?head_sha=${commit}&branch=main&event=push&per_page=100`,
      "/repos/example/app/actions/runs/7/jobs?filter=latest&per_page=100",
    ]);
  });

  test("refuses a commit that was never checked", async () => {
    expect(await blocker(github([]))).toContain("never ran");
  });

  test.each([
    ["failure", "completed"],
    ["cancelled", "completed"],
    ["skipped", "completed"],
    ["timed_out", "completed"],
    [null, "in_progress"],
    [null, "queued"],
  ])("refuses checks that ended as %p with status %p", async (conclusion, status) => {
    expect(await blocker(github([{ ...run, conclusion, status }]))).toContain("not success");
  });

  test("goes by the newest run of a commit", async () => {
    const older = { ...run, id: 6, run_number: 9 };
    expect(await blocker(github([older, { ...run, conclusion: "failure" }]))).toContain("failure");
    expect(await blocker(github([{ ...older, conclusion: "failure" }, run]))).toBeNull();
  });

  test("ignores passed runs of another commit, branch or event", async () => {
    expect(
      await blocker(
        github([
          { ...run, head_sha: "b".repeat(40) },
          { ...run, head_branch: "feature" },
          { ...run, event: "pull_request" },
        ]),
      ),
    ).toContain("never ran");
  });

  test("refuses when the required check itself is missing or didn't succeed", async () => {
    for (const jobs of [
      [],
      [{ ...passedJob, name: "ci" }],
      [{ ...passedJob, conclusion: "skipped" }],
      [passedJob, { ...passedJob, conclusion: "failure" }],
    ]) {
      expect(await blocker(github([run], jobs))).toContain("did not succeed");
    }
  });

  test.each(["", "main", "a".repeat(7), `${commit}\n`, "A".repeat(40)])(
    "refuses %p without asking GitHub",
    async (sha) => {
      const api = github([run]);
      expect(await blocker(api, sha)).toContain("not a full commit SHA");
      expect(api.paths).toEqual([]);
    },
  );
});

describe("the command the workflows run", () => {
  let server: ReturnType<typeof Bun.serve> | undefined;
  afterEach(() => server?.stop(true));

  const runCommand = async (
    respond: (request: Request) => Response,
    env: Record<string, string> = {},
  ) => {
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: respond });
    const child = Bun.spawn([process.execPath, `${import.meta.dir}/check-release-tests.ts`], {
      env: {
        COMMIT: commit,
        GITHUB_API_URL: server.url.origin,
        GITHUB_REPOSITORY: "example/app",
        GITHUB_TOKEN: "token",
        ...env,
      },
      stdout: "ignore",
      stderr: "ignore",
    });
    return child.exited;
  };
  const respondWith =
    (conclusion: string) =>
    ({ url }: Request) =>
      Response.json(
        url.includes("/jobs") ? { jobs: [passedJob] } : { workflow_runs: [{ ...run, conclusion }] },
      );

  test("exits with 0 only when the checks passed", async () => {
    expect(await runCommand(respondWith("success"))).toBe(0);
    server?.stop(true);
    expect(await runCommand(respondWith("failure"))).toBe(1);
  });

  test("fails when GitHub can't be read or answers with something else", async () => {
    expect(await runCommand(() => new Response("busy", { status: 503 }))).not.toBe(0);
    server?.stop(true);
    expect(await runCommand(() => Response.json({}))).not.toBe(0);
    server?.stop(true);
    expect(await runCommand(respondWith("success"), { GITHUB_TOKEN: "" })).not.toBe(0);
  });
});

describe("the release and deploy workflows", () => {
  const command = "bun scripts/check-release-tests.ts";
  const readWorkflow = async (name: string) =>
    Bun.YAML.parse(await Bun.file(`${import.meta.dir}/../.github/workflows/${name}`).text()) as {
      on: Record<string, unknown>;
      permissions: Record<string, string>;
      jobs: Record<
        string,
        {
          needs?: string;
          if?: string;
          steps?: Array<{
            name?: string;
            uses?: string;
            run?: string;
            if?: string;
            "continue-on-error"?: boolean;
            env?: Record<string, string>;
          }>;
        }
      >;
    };

  test.each([
    ["release-images.yml", "release", "${{ github.sha }}", "docker/login-action"],
    [
      "deploy-coolify.yml",
      "deploy",
      "${{ steps.release.outputs.revision }}",
      "secrets.COOLIFY_TOKEN",
    ],
  ])(
    "%s checks the commit it ships before it touches production",
    async (file, jobName, sha, first) => {
      const parsed = await readWorkflow(file);
      const steps = parsed.jobs[jobName]?.steps ?? [];
      const checks = steps.filter((step) => step.run?.includes(command));
      expect(checks).toEqual([
        {
          name: expect.any(String),
          env: { COMMIT: sha, GITHUB_TOKEN: "${{ github.token }}" },
          run: command,
        },
      ]);
      const production = steps.findIndex((step) => JSON.stringify(step).includes(first));
      const check = steps.findIndex((step) => step.run === command);
      expect(production).toBeGreaterThan(check);
      expect(steps.slice(0, check).some((step) => JSON.stringify(step).includes("secrets."))).toBe(
        false,
      );
      expect(
        steps
          .slice(check)
          .some((step) => step["continue-on-error"] || /always|failure\(/.test(step.if ?? "")),
      ).toBe(false);
      expect(parsed.on).toEqual({ workflow_dispatch: null });
      expect(parsed.permissions).toEqual({ actions: "read", contents: "read" });
      for (const [name, job] of Object.entries(parsed.jobs)) {
        if (name === jobName) continue;
        expect(job.needs).toBe(jobName);
        expect(job.if).toBeUndefined();
      }
    },
  );
});
