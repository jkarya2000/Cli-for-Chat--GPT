#!/usr/bin/env node
import "dotenv/config";
import { Command } from "commander";
import {
  cancelWorkflowRun,
  createBranch,
  createIssue,
  createPullRequest,
  createRelease,
  dispatchWorkflow,
  getPullRequests,
  getRepositories,
  getRepository,
  getWorkflowRuns,
  listBranches,
  listCommits,
  listIssues,
  listPullRequestReviews,
  listReleases,
  readRepositoryFile,
  rerunWorkflow,
  searchRepositories,
  submitPullRequestReview,
  type IssueState,
  type ReviewEvent,
} from "../core/github.js";
import { loadConfig } from "../core/config.js";

const program = new Command();

function resolveOwner(ownerOption?: string): string {
  const owner = ownerOption?.trim() || loadConfig().githubOwner;
  if (!owner) {
    throw new Error(
      "A repository owner is required. Pass --owner or set GITHUB_OWNER.",
    );
  }
  return owner;
}

function print(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

program
  .name("github")
  .description("A GitHub CLI backed by the GitHub REST API")
  .version("1.0.0");

const repoCommands = program
  .command("repo")
  .description("Repository commands");

repoCommands
  .command("view <repo>")
  .description("Show repository details")
  .option("-o, --owner <owner>", "Repository owner")
  .action(async (repo: string, options: { owner?: string }) => {
    print(await getRepository(resolveOwner(options.owner), repo));
  });

repoCommands
  .command("list")
  .description("List repositories for an owner or the authenticated user")
  .option("-o, --owner <owner>", "Repository owner")
  .action(async (options: { owner?: string }) => {
    print(await getRepositories(options.owner));
  });

program
  .command("repos")
  .description("List repositories for an owner or the authenticated user")
  .argument("[owner]", "Repository owner")
  .action(async (owner?: string) => {
    print(await getRepositories(owner));
  });

repoCommands
  .command("file <repo> <path>")
  .description("Read a text file from a repository")
  .option("-o, --owner <owner>", "Repository owner")
  .action(async (repo: string, path: string, options: { owner?: string }) => {
    print(
      await readRepositoryFile(resolveOwner(options.owner), repo, path),
    );
  });

program
  .command("issues")
  .description("List repository issues")
  .argument("<ownerOrRepo>", "Repository owner, or repository name")
  .argument("[repo]", "Repository name when an owner is provided")
  .option("-o, --owner <owner>", "Repository owner")
  .option("-s, --state <state>", "Issue state: open, closed, or all", "open")
  .option("-l, --limit <limit>", "Maximum number of issues", "30")
  .action(
    async (
      ownerOrRepo: string,
      repo: string | undefined,
      options: { owner?: string; state: string; limit: string },
    ) => {
      if (!["open", "closed", "all"].includes(options.state)) {
        throw new Error("Issue state must be open, closed, or all.");
      }
      const limit = Number(options.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new Error("Limit must be an integer from 1 to 100.");
      }
      print(
        await listIssues(
          resolveOwner(options.owner ?? (repo ? ownerOrRepo : undefined)),
          repo ?? ownerOrRepo,
          options.state as IssueState,
          limit,
        ),
      );
    },
  );

program
  .command("issue")
  .description("Create an issue")
  .argument("<repo>", "Repository name")
  .requiredOption("-t, --title <title>", "Issue title")
  .option("-b, --body <body>", "Issue body")
  .option("-o, --owner <owner>", "Repository owner")
  .action(
    async (
      repo: string,
      options: { owner?: string; title: string; body?: string },
    ) => {
      print(
        await createIssue(
          resolveOwner(options.owner),
          repo,
          options.title,
          options.body,
        ),
      );
    },
  );

program
  .command("pulls")
  .description("List open pull requests")
  .argument("<repo>", "Repository name")
  .option("-o, --owner <owner>", "Repository owner")
  .option("-l, --limit <limit>", "Maximum number of pull requests", "50")
  .action(async (repo: string, options: { owner?: string; limit: string }) => {
    const limit = Number(options.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new Error("Limit must be an integer from 1 to 100.");
    }
    print(
      await getPullRequests(resolveOwner(options.owner), repo, limit),
    );
  });

program
  .command("prs")
  .description("List open pull requests for an owner and repository")
  .argument("<owner>", "Repository owner")
  .argument("<repo>", "Repository name")
  .option("-l, --limit <limit>", "Maximum number of pull requests", "50")
  .action(async (owner: string, repo: string, options: { limit: string }) => {
    const limit = Number(options.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new Error("Limit must be an integer from 1 to 100.");
    }
    print(await getPullRequests(owner, repo, limit));
  });

program
  .command("pull")
  .description("Create a pull request")
  .argument("<repo>", "Repository name")
  .requiredOption("-t, --title <title>", "Pull request title")
  .requiredOption("--head <branch>", "Head branch, optionally owner:branch")
  .requiredOption("--base <branch>", "Base branch")
  .option("-b, --body <body>", "Pull request body", "")
  .option("-o, --owner <owner>", "Repository owner")
  .action(
    async (
      repo: string,
      options: {
        owner?: string;
        title: string;
        head: string;
        base: string;
        body: string;
      },
    ) => {
      print(
        await createPullRequest(
          resolveOwner(options.owner),
          repo,
          options.title,
          options.head,
          options.base,
          options.body,
        ),
      );
    },
  );

program
  .command("workflows")
  .description("List recent workflow runs")
  .argument("<repo>", "Repository name")
  .option("-o, --owner <owner>", "Repository owner")
  .action(async (repo: string, options: { owner?: string }) => {
    print(await getWorkflowRuns(resolveOwner(options.owner), repo));
  });

program
  .command("branches")
  .description("List repository branches")
  .argument("<owner>", "Repository owner")
  .argument("<repo>", "Repository name")
  .action(async (owner: string, repo: string) => {
    print(await listBranches(owner, repo));
  });

program
  .command("branch")
  .description("Create a repository branch")
  .argument("<owner>", "Repository owner")
  .argument("<repo>", "Repository name")
  .argument("<name>", "New branch name")
  .option("--from <branch>", "Source branch", "main")
  .action(
    async (
      owner: string,
      repo: string,
      name: string,
      options: { from: string },
    ) => {
      print(await createBranch(owner, repo, name, options.from));
    },
  );

program
  .command("commits")
  .description("List recent commits")
  .argument("<owner>", "Repository owner")
  .argument("<repo>", "Repository name")
  .option("--branch <branch>", "Limit commits to a branch")
  .option("-l, --limit <limit>", "Maximum number of commits", "30")
  .action(
    async (
      owner: string,
      repo: string,
      options: { branch?: string; limit: string },
    ) => {
      const limit = Number(options.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new Error("Limit must be an integer from 1 to 100.");
      }
      print(await listCommits(owner, repo, limit, options.branch));
    },
  );

program
  .command("reviews")
  .description("List reviews on a pull request")
  .argument("<owner>", "Repository owner")
  .argument("<repo>", "Repository name")
  .argument("<pull-number>", "Pull request number")
  .action(async (owner: string, repo: string, pullNumber: string) => {
    print(
      await listPullRequestReviews(owner, repo, parsePositiveInteger(pullNumber)),
    );
  });

program
  .command("review")
  .description("Submit a pull request review")
  .argument("<owner>", "Repository owner")
  .argument("<repo>", "Repository name")
  .argument("<pull-number>", "Pull request number")
  .requiredOption("--event <event>", "APPROVE, REQUEST_CHANGES, or COMMENT")
  .option("-b, --body <body>", "Review body", "")
  .action(
    async (
      owner: string,
      repo: string,
      pullNumber: string,
      options: { event: string; body: string },
    ) => {
      if (!["APPROVE", "REQUEST_CHANGES", "COMMENT"].includes(options.event)) {
        throw new Error("Event must be APPROVE, REQUEST_CHANGES, or COMMENT.");
      }
      print(
        await submitPullRequestReview(
          owner,
          repo,
          parsePositiveInteger(pullNumber),
          options.event as ReviewEvent,
          options.body,
        ),
      );
    },
  );

program
  .command("workflow-dispatch")
  .description("Dispatch a GitHub Actions workflow")
  .argument("<owner>", "Repository owner")
  .argument("<repo>", "Repository name")
  .argument("<workflow-id>", "Workflow filename or ID")
  .requiredOption("--ref <branch>", "Branch or tag to run the workflow on")
  .action(async (owner: string, repo: string, workflowId: string, options: { ref: string }) => {
    print(await dispatchWorkflow(owner, repo, workflowId, options.ref));
  });

program
  .command("workflow-cancel")
  .description("Cancel a GitHub Actions workflow run")
  .argument("<owner>", "Repository owner")
  .argument("<repo>", "Repository name")
  .argument("<run-id>", "Workflow run ID")
  .action(async (owner: string, repo: string, runId: string) => {
    print(await cancelWorkflowRun(owner, repo, parsePositiveInteger(runId)));
  });

program
  .command("workflow-rerun")
  .description("Rerun a GitHub Actions workflow run")
  .argument("<owner>", "Repository owner")
  .argument("<repo>", "Repository name")
  .argument("<run-id>", "Workflow run ID")
  .action(async (owner: string, repo: string, runId: string) => {
    print(await rerunWorkflow(owner, repo, parsePositiveInteger(runId)));
  });

program
  .command("releases")
  .description("List repository releases")
  .argument("<owner>", "Repository owner")
  .argument("<repo>", "Repository name")
  .action(async (owner: string, repo: string) => {
    print(await listReleases(owner, repo));
  });

program
  .command("release")
  .description("Create a draft GitHub release")
  .argument("<owner>", "Repository owner")
  .argument("<repo>", "Repository name")
  .requiredOption("--tag <tag>", "Release tag")
  .requiredOption("--name <name>", "Release name")
  .option("-b, --body <body>", "Release notes", "")
  .option("--publish", "Publish immediately instead of creating a draft")
  .action(
    async (
      owner: string,
      repo: string,
      options: { tag: string; name: string; body: string; publish?: boolean },
    ) => {
      print(
        await createRelease(
          owner,
          repo,
          options.tag,
          options.name,
          options.body,
          !options.publish,
        ),
      );
    },
  );

program
  .command("search")
  .description("Search GitHub repositories")
  .argument("<query...>", "Search query")
  .option("-l, --limit <limit>", "Maximum number of results", "10")
  .action(async (query: string[], options: { limit: string }) => {
    const limit = Number(options.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new Error("Limit must be an integer from 1 to 100.");
    }
    print(await searchRepositories(query.join(" "), limit));
  });

function parsePositiveInteger(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error("Value must be a positive integer.");
  }
  return parsed;
}

try {
  await program.parseAsync(process.argv);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
