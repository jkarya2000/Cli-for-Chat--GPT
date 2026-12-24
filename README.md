# ChatGPT GitHub CLI

A TypeScript GitHub CLI and Model Context Protocol (MCP) server with GitHub repository, collaboration, and automation tools.

## Features

- List repositories
- View repository details
- List and create issues
- List and create pull requests
- Branch management and commit history
- Pull request reviews
- GitHub Actions monitoring and controls
- Repository search and release management
- Read repository files
- Connect to ChatGPT through a remote HTTPS MCP server with per-user GitHub OAuth
- Write-tool approval hints, an optional write gate, and an authenticated usage dashboard

## Requirements

- Node.js 20+
- npm
- GitHub account
- GitHub personal access token

## Installation

```sh
npm install
cp .env.example .env
```

Set `GITHUB_TOKEN` in `.env`. `GITHUB_OWNER` is optional and supplies the default owner for commands that accept a repository name. Never commit your token or `.env` file.

## Build

```sh
npm run build
```

## CLI

```sh
npm run cli -- repos
npm run cli -- repos OWNER
npm run cli -- issues OWNER REPO
npm run cli -- prs OWNER REPO
```

Other commands include:

```sh
npm run cli -- repo view REPO --owner OWNER
npm run cli -- issue REPO --owner OWNER --title "Example issue"
npm run cli -- pull REPO --owner OWNER --title "Example PR" --head feature --base main
npm run cli -- workflows REPO --owner OWNER
npm run cli -- repo file REPO README.md --owner OWNER
npm run cli -- search "language:TypeScript github cli"
npm run cli -- branches OWNER REPO
npm run cli -- branch OWNER REPO feature/example --from main
npm run cli -- commits OWNER REPO --branch main
npm run cli -- reviews OWNER REPO 42
npm run cli -- review OWNER REPO 42 --event APPROVE --body "Looks good"
npm run cli -- workflow-dispatch OWNER REPO ci.yml --ref main
npm run cli -- workflow-cancel OWNER REPO 123456
npm run cli -- workflow-rerun OWNER REPO 123456
npm run cli -- releases OWNER REPO
npm run cli -- release OWNER REPO --tag v1.2.0 --name "1.2.0" --body "Release notes"
```

## MCP Server

Run the local stdio server with:

```sh
npm run mcp
```

The MCP server exposes tools for repositories, branches, commits, issues, pull requests and reviews, GitHub Actions workflow runs, releases, repository files, and repository search. Write operations are marked with MCP destructive/write annotations. Remote Worker write tools are disabled unless `ENABLE_GITHUB_WRITES` is set to `true`; ChatGPT may also ask for confirmation based on its connector approval settings.

## Remote MCP and ChatGPT OAuth

The Cloudflare Worker serves `/mcp` over HTTPS and uses GitHub OAuth so each connected ChatGPT user authorizes their own GitHub account. The OAuth flow requests GitHub's `repo`, `read:user`, and `workflow` scopes. Create a GitHub OAuth App with the Worker's public URL as its homepage and `https://<worker-host>/oauth/github/callback` as its authorization callback URL.

Create and bind a KV namespace for OAuth state, short-lived authorization codes, access tokens, and usage events:

```sh
npx wrangler kv namespace create OAUTH_STORE
```

Replace the placeholder `OAUTH_STORE` ID in `wrangler.jsonc` with the returned ID. Set `MCP_ALLOWED_HOSTS` to the exact Worker hostname and keep `ENABLE_GITHUB_WRITES` false until you explicitly want remote write tools enabled. Add the ChatGPT connector's exact origin hostname to `MCP_ALLOWED_ORIGINS` only if it sends an `Origin` header.

Authenticate Wrangler and configure the GitHub OAuth App credentials and dashboard password as Worker secrets:

```sh
npx wrangler login
npx wrangler secret put GITHUB_OAUTH_CLIENT_ID
npx wrangler secret put GITHUB_OAUTH_CLIENT_SECRET
npx wrangler secret put MCP_DASHBOARD_TOKEN
npm run deploy:worker
```

In ChatGPT, add a custom connector using `https://<worker-host>/mcp` and choose OAuth authentication. The Worker advertises its OAuth metadata and registers public OAuth clients dynamically. After setup, `https://<worker-host>/dashboard` shows aggregate tool-call counts; authenticate with the dashboard token when prompted.

For local Worker development, copy `.dev.vars.example` to `.dev.vars`, fill in the OAuth credentials and dashboard token, and set `MCP_ALLOWED_HOSTS=127.0.0.1,localhost`. Bind a local or development KV namespace as described above, then run `npm run dev:worker`.

### Deploy through GitHub Actions

The **Deploy MCP Worker** workflow can deploy without sharing credentials in chat. Add these repository **Actions secrets** under **Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_API_TOKEN` with permission to edit Workers and KV namespaces
- `CLOUDFLARE_ACCOUNT_ID`
- `GITHUB_OAUTH_CLIENT_ID`
- `GITHUB_OAUTH_CLIENT_SECRET`
- `MCP_DASHBOARD_TOKEN`

Create the `OAUTH_STORE` KV namespace in the same Cloudflare account. In **Actions → Deploy MCP Worker → Run workflow**, enter the exact Worker hostname, the namespace ID, and the optional allowed-origin hostnames. The workflow tests the project, validates the Worker bundle, uploads the OAuth secrets, keeps GitHub write tools disabled, and deploys. Set the GitHub OAuth App callback URL to `https://<worker-host>/oauth/github/callback` before users connect.

## Security

- Never commit GitHub OAuth credentials, personal access tokens, dashboard credentials, or `.dev.vars`.
- Users authorize their own GitHub accounts; access tokens are stored in the configured KV namespace and expire after one hour.
- Usage events record tool name and time only, not request arguments, repository contents, or tokens; events expire after 90 days.
- Keep remote write tools disabled until needed and use ChatGPT's tool approval controls.
