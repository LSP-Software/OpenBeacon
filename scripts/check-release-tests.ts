const requiredCheck = "pre-merge-checks";

export const findReleaseBlocker = async ({
  commit,
  readApi,
  repository,
}: {
  commit: string;
  readApi: (path: string) => Promise<unknown>;
  repository: string;
}): Promise<string | null> => {
  if (!/^[0-9a-f]{40}$/.test(commit)) return `"${commit}" is not a full commit SHA.`;
  const { workflow_runs: runs = [] } = (await readApi(
    `/repos/${repository}/actions/workflows/${requiredCheck}.yml/runs?head_sha=${commit}&branch=main&event=push&per_page=100`,
  )) as {
    workflow_runs?: Array<{
      id: number;
      run_number: number;
      head_sha: string;
      head_branch: string | null;
      event: string;
      status: string | null;
      conclusion: string | null;
      html_url: string;
    }>;
  };
  const run = runs
    .filter(
      (candidate) =>
        candidate.head_sha === commit &&
        candidate.head_branch === "main" &&
        candidate.event === "push",
    )
    .sort((first, second) => second.run_number - first.run_number)
    .at(0);
  if (!run) return `The pre-merge checks never ran on main for ${commit}.`;
  if (run.status !== "completed" || run.conclusion !== "success") {
    return `The pre-merge checks for ${commit} are ${run.conclusion ?? run.status ?? "unknown"}, not success: ${run.html_url}`;
  }
  const { jobs = [] } = (await readApi(
    `/repos/${repository}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`,
  )) as { jobs?: Array<{ name: string; head_sha: string; conclusion: string | null }> };
  const required = jobs.filter((job) => job.name === requiredCheck && job.head_sha === commit);
  if (required.length === 0 || required.some((job) => job.conclusion !== "success")) {
    return `The ${requiredCheck} check did not succeed for ${commit}: ${run.html_url}`;
  }
  return null;
};

if (import.meta.main) {
  const { COMMIT = "", GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN } = process.env;
  if (!GITHUB_API_URL || !GITHUB_REPOSITORY || !GITHUB_TOKEN) {
    console.error("Set GITHUB_API_URL, GITHUB_REPOSITORY and GITHUB_TOKEN.");
    process.exit(1);
  }
  const blocker = await findReleaseBlocker({
    commit: COMMIT,
    repository: GITHUB_REPOSITORY,
    readApi: async (path) => {
      const response = await fetch(`${GITHUB_API_URL}${path}`, {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${GITHUB_TOKEN}`,
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}.`);
      return response.json();
    },
  });
  if (blocker) {
    console.error(
      `${blocker}\nOnly a commit whose checks passed can be released. Run its checks again from the Actions page, or release a newer commit.`,
    );
    process.exit(1);
  }
  console.log(`The pre-merge checks passed for ${COMMIT}.`);
}
