import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  cancelWorkflowRun,
  createBranch,
  createIssue,
  createPullRequest,
  createRelease,
  dispatchWorkflow,
  listBranches,
  listCommits,
  listPullRequestReviews,
  listReleases,
  getPullRequests,
  getRepositories,
  getRepository,
  getWorkflowRuns,
  listIssues,
  readRepositoryFile,
  searchRepositories,
  rerunWorkflow,
  submitPullRequestReview,
  type ReviewEvent,
} from "../core/github.js";

export function createGithubMcpServer(
  token?: string,
  writesEnabled = true,
): McpServer {
  const server = new McpServer({
    name: "chatgpt-github-cli",
    version: "1.0.0",
  });

  const issueStateSchema = z.enum(["open", "closed", "all"]);
  const reviewEventSchema = z.enum(["APPROVE", "REQUEST_CHANGES", "COMMENT"]);
  const writeDisabled = () => ({
    isError: true,
    content: [
      {
        type: "text" as const,
        text: "GitHub write tools are disabled by server configuration.",
      },
    ],
  });

  server.registerTool(
    "get_repositories",
    {
      description:
        "List repositories for an owner, or repositories visible to the authenticated user.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: z.object({
        owner: z.string().min(1).optional(),
      }),
    },
    async ({ owner }) => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(await getRepositories(owner, token), null, 2),
        },
      ],
    }),
  );

  server.registerTool(
    "get_repository",
    {
      description: "Get key details for a GitHub repository.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
      }),
    },
    async ({ owner, repo }) => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(await getRepository(owner, repo, token), null, 2),
        },
      ],
    }),
  );

  server.registerTool(
    "list_issues",
    {
      description: "List issues in a GitHub repository.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        state: issueStateSchema.default("open"),
        limit: z.number().int().min(1).max(100).default(30),
      }),
    },
    async ({ owner, repo, state, limit }) => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(
            await listIssues(owner, repo, state, limit, token),
            null,
            2,
          ),
        },
      ],
    }),
  );

  server.registerTool(
    "create_issue",
    {
      description: "Create an issue in a GitHub repository.",
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        title: z.string().min(1),
        body: z.string().optional(),
      }),
    },
    async ({ owner, repo, title, body }) => {
      if (!writesEnabled) return writeDisabled();
      return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            await createIssue(owner, repo, title, body, token),
            null,
            2,
          ),
        },
      ],
      };
    },
  );

  server.registerTool(
    "get_pull_requests",
    {
      description: "List open pull requests in a GitHub repository.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        limit: z.number().int().min(1).max(100).default(50),
      }),
    },
    async ({ owner, repo, limit }) => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(
            await getPullRequests(owner, repo, limit, token),
            null,
            2,
          ),
        },
      ],
    }),
  );

  server.registerTool(
    "create_pull_request",
    {
      description: "Create a pull request in a GitHub repository.",
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        title: z.string().min(1),
        head: z.string().min(1),
        base: z.string().min(1),
        body: z.string().default(""),
      }),
    },
    async ({ owner, repo, title, head, base, body }) => {
      if (!writesEnabled) return writeDisabled();
      return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            await createPullRequest(owner, repo, title, head, base, body, token),
            null,
            2,
          ),
        },
      ],
      };
    },
  );

  server.registerTool(
    "get_workflow_runs",
    {
      description: "List recent GitHub Actions workflow runs for a repository.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
      }),
    },
    async ({ owner, repo }) => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(await getWorkflowRuns(owner, repo, token), null, 2),
        },
      ],
    }),
  );

  server.registerTool(
    "read_repository_file",
    {
      description: "Read a file from a GitHub repository.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        path: z.string().min(1),
      }),
    },
    async ({ owner, repo, path }) => ({
      content: [
        {
          type: "text",
          text: await readRepositoryFile(owner, repo, path, token),
        },
      ],
    }),
  );

  server.registerTool(
    "search_repositories",
    {
      description: "Search GitHub repositories.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: z.object({
        query: z.string().min(1),
        limit: z.number().int().min(1).max(100).default(10),
      }),
    },
    async ({ query, limit }) => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(
            await searchRepositories(query, limit, token),
            null,
            2,
          ),
        },
      ],
    }),
  );

  server.registerTool(
    "list_branches",
    {
      description: "List branches in a GitHub repository.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        limit: z.number().int().min(1).max(100).default(100),
      }),
    },
    async ({ owner, repo, limit }) => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(await listBranches(owner, repo, limit, token), null, 2),
        },
      ],
    }),
  );

  server.registerTool(
    "create_branch",
    {
      description: "Create a branch from an existing branch.",
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        branch: z.string().min(1),
        fromBranch: z.string().min(1).default("main"),
      }),
    },
    async ({ owner, repo, branch, fromBranch }) => {
      if (!writesEnabled) return writeDisabled();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              await createBranch(owner, repo, branch, fromBranch, token),
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "list_commits",
    {
      description: "List recent commits in a repository or branch.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        branch: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(30),
      }),
    },
    async ({ owner, repo, branch, limit }) => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(
            await listCommits(owner, repo, limit, branch, token),
            null,
            2,
          ),
        },
      ],
    }),
  );

  server.registerTool(
    "list_pull_request_reviews",
    {
      description: "List submitted reviews for a pull request.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        pullNumber: z.number().int().positive(),
      }),
    },
    async ({ owner, repo, pullNumber }) => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(
            await listPullRequestReviews(owner, repo, pullNumber, token),
            null,
            2,
          ),
        },
      ],
    }),
  );

  server.registerTool(
    "submit_pull_request_review",
    {
      description: "Submit an approval, change request, or comment review.",
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        pullNumber: z.number().int().positive(),
        event: reviewEventSchema,
        body: z.string().default(""),
      }),
    },
    async ({ owner, repo, pullNumber, event, body }) => {
      if (!writesEnabled) return writeDisabled();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              await submitPullRequestReview(
                owner,
                repo,
                pullNumber,
                event as ReviewEvent,
                body,
                token,
              ),
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "dispatch_workflow",
    {
      description: "Dispatch a GitHub Actions workflow on a branch or tag.",
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        workflowId: z.string().min(1),
        ref: z.string().min(1),
        inputs: z.record(z.string(), z.string()).optional(),
      }),
    },
    async ({ owner, repo, workflowId, ref, inputs }) => {
      if (!writesEnabled) return writeDisabled();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              await dispatchWorkflow(
                owner,
                repo,
                workflowId,
                ref,
                inputs,
                token,
              ),
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "cancel_workflow_run",
    {
      description: "Cancel a running GitHub Actions workflow run.",
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        runId: z.number().int().positive(),
      }),
    },
    async ({ owner, repo, runId }) => {
      if (!writesEnabled) return writeDisabled();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              await cancelWorkflowRun(owner, repo, runId, token),
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "rerun_workflow",
    {
      description: "Rerun a GitHub Actions workflow run.",
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        runId: z.number().int().positive(),
      }),
    },
    async ({ owner, repo, runId }) => {
      if (!writesEnabled) return writeDisabled();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              await rerunWorkflow(owner, repo, runId, token),
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "list_releases",
    {
      description: "List releases in a GitHub repository.",
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        limit: z.number().int().min(1).max(100).default(30),
      }),
    },
    async ({ owner, repo, limit }) => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(await listReleases(owner, repo, limit, token), null, 2),
        },
      ],
    }),
  );

  server.registerTool(
    "create_release",
    {
      description: "Create a GitHub release as a draft by default.",
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.object({
        owner: z.string().min(1),
        repo: z.string().min(1),
        tagName: z.string().min(1),
        name: z.string().min(1),
        body: z.string().default(""),
        draft: z.boolean().default(true),
      }),
    },
    async ({ owner, repo, tagName, name, body, draft }) => {
      if (!writesEnabled) return writeDisabled();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              await createRelease(
                owner,
                repo,
                tagName,
                name,
                body,
                draft,
                token,
              ),
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  return server;
}
