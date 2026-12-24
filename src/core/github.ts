import { Octokit } from "octokit";
import { loadConfig } from "./config.js";

export type IssueState = "open" | "closed" | "all";
export type ReviewEvent = "APPROVE" | "REQUEST_CHANGES" | "COMMENT";

function getOctokit(token?: string): Octokit {
  if (token !== undefined) {
    if (!token.trim()) throw new Error("A GitHub access token is required.");
    return new Octokit({ auth: token });
  }
  return getDefaultOctokit();
}

let defaultOctokit: Octokit | undefined;
function getDefaultOctokit(): Octokit {
  defaultOctokit ??= new Octokit({ auth: loadConfig().githubToken });
  return defaultOctokit;
}

export async function getRepositories(owner?: string, token?: string) {
  const repositories = getOctokit(token).rest.repos;
  const { data } = owner
    ? await repositories.listForUser({
        username: owner,
        per_page: 50,
        sort: "updated",
      })
    : await repositories.listForAuthenticatedUser({
        per_page: 50,
        sort: "updated",
      });
  return data;
}

export async function getRepository(owner: string, repo: string, token?: string) {
  const { data } = await getOctokit(token).rest.repos.get({ owner, repo });
  return data;
}

export async function getIssues(
  owner: string,
  repo: string,
  state: IssueState = "open",
  perPage = 50,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.issues.listForRepo({
    owner,
    repo,
    state,
    per_page: perPage,
  });
  return data;
}

export async function listIssues(
  owner: string,
  repo: string,
  state: IssueState = "open",
  perPage = 30,
  token?: string,
) {
  const issues = await getIssues(owner, repo, state, perPage, token);
  return issues.map((issue) => ({
    number: issue.number,
    title: issue.title,
    state: issue.state,
    url: issue.html_url,
    author: issue.user?.login ?? null,
    labels: issue.labels.map((label) =>
      typeof label === "string" ? label : label.name,
    ),
  }));
}

export async function createIssue(
  owner: string,
  repo: string,
  title: string,
  body?: string,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.issues.create({
    owner,
    repo,
    title,
    ...(body ? { body } : {}),
  });
  return {
    number: data.number,
    title: data.title,
    url: data.html_url,
  };
}

export async function getPullRequests(
  owner: string,
  repo: string,
  perPage = 50,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.pulls.list({
    owner,
    repo,
    state: "open",
    per_page: perPage,
  });
  return data;
}

export async function createPullRequest(
  owner: string,
  repo: string,
  title: string,
  head: string,
  base: string,
  body: string,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.pulls.create({
    owner,
    repo,
    title,
    head,
    base,
    body,
  });
  return data;
}

export async function getWorkflowRuns(
  owner: string,
  repo: string,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.actions.listWorkflowRunsForRepo({
    owner,
    repo,
    per_page: 20,
  });
  return data.workflow_runs;
}

export async function readRepositoryFile(
  owner: string,
  repo: string,
  path: string,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.repos.getContent({
    owner,
    repo,
    path,
  });

  if (Array.isArray(data) || data.type !== "file") {
    throw new Error("The requested path is not a single file.");
  }

  if (!("content" in data)) {
    throw new Error("File content is unavailable.");
  }

  return Buffer.from(data.content, "base64").toString("utf8");
}

export async function searchRepositories(
  query: string,
  perPage = 10,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.search.repos({
    q: query,
    per_page: perPage,
  });
  return data.items.map((repo) => ({
    name: repo.full_name,
    description: repo.description,
    url: repo.html_url,
    stars: repo.stargazers_count,
    language: repo.language,
  }));
}

export async function listBranches(
  owner: string,
  repo: string,
  perPage = 100,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.repos.listBranches({
    owner,
    repo,
    per_page: perPage,
  });
  return data;
}

export async function createBranch(
  owner: string,
  repo: string,
  branch: string,
  fromBranch: string,
  token?: string,
) {
  const octokit = getOctokit(token);
  const { data: source } = await octokit.rest.repos.getBranch({
    owner,
    repo,
    branch: fromBranch,
  });
  const { data } = await octokit.rest.git.createRef({
    owner,
    repo,
    ref: `refs/heads/${branch}`,
    sha: source.commit.sha,
  });
  return data;
}

export async function listCommits(
  owner: string,
  repo: string,
  perPage = 30,
  branch?: string,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.repos.listCommits({
    owner,
    repo,
    per_page: perPage,
    ...(branch ? { sha: branch } : {}),
  });
  return data;
}

export async function listPullRequestReviews(
  owner: string,
  repo: string,
  pullNumber: number,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.pulls.listReviews({
    owner,
    repo,
    pull_number: pullNumber,
  });
  return data;
}

export async function submitPullRequestReview(
  owner: string,
  repo: string,
  pullNumber: number,
  event: ReviewEvent,
  body: string,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.pulls.createReview({
    owner,
    repo,
    pull_number: pullNumber,
    event,
    ...(body ? { body } : {}),
  });
  return data;
}

export async function dispatchWorkflow(
  owner: string,
  repo: string,
  workflowId: string,
  ref: string,
  inputs?: Record<string, string>,
  token?: string,
) {
  await getOctokit(token).rest.actions.createWorkflowDispatch({
    owner,
    repo,
    workflow_id: workflowId,
    ref,
    ...(inputs ? { inputs } : {}),
  });
  return { dispatched: true, workflowId, ref };
}

export async function cancelWorkflowRun(
  owner: string,
  repo: string,
  runId: number,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.actions.cancelWorkflowRun({
    owner,
    repo,
    run_id: runId,
  });
  return data;
}

export async function rerunWorkflow(
  owner: string,
  repo: string,
  runId: number,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.actions.reRunWorkflow({
    owner,
    repo,
    run_id: runId,
  });
  return data;
}

export async function listReleases(
  owner: string,
  repo: string,
  perPage = 30,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.repos.listReleases({
    owner,
    repo,
    per_page: perPage,
  });
  return data;
}

export async function createRelease(
  owner: string,
  repo: string,
  tagName: string,
  name: string,
  body: string,
  draft = true,
  token?: string,
) {
  const { data } = await getOctokit(token).rest.repos.createRelease({
    owner,
    repo,
    tag_name: tagName,
    name,
    body,
    draft,
  });
  return data;
}
