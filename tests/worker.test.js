import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, test } from "node:test";
import worker from "../dist/worker.js";

class MemoryKV {
  #values = new Map();

  async get(key) {
    return this.#values.get(key) ?? null;
  }

  async put(key, value) {
    this.#values.set(key, value);
  }

  async delete(key) {
    this.#values.delete(key);
  }

  async list({ prefix = "", limit = 100, cursor } = {}) {
    const names = [...this.#values.keys()]
      .filter((name) => name.startsWith(prefix))
      .sort();
    const start = cursor ? Number(cursor) : 0;
    const keys = names.slice(start, start + limit).map((name) => ({ name }));
    const next = start + keys.length;
    return {
      keys,
      list_complete: next >= names.length,
      ...(next < names.length ? { cursor: String(next) } : {}),
    };
  }
}

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  if (url.hostname === "github.com" && url.pathname.endsWith("/access_token")) {
    return Response.json({ access_token: "mock-github-user-token" });
  }
  if (url.hostname === "api.github.com" && url.pathname === "/user") {
    return Response.json({ login: "mock-user", id: 1 });
  }
  if (
    url.hostname === "api.github.com" &&
    url.pathname === "/repos/octo/widgets/branches"
  ) {
    assert.match(new Headers(init?.headers).get("authorization") ?? "", /mock-github-user-token/);
    return Response.json([
      {
        name: "feature/demo",
        commit: { sha: "abc123", url: "https://api.github.com/repos/octo/widgets/commits/abc123" },
        protected: false,
      },
    ]);
  }
  throw new Error(`Unexpected outbound request: ${url}`);
};
after(() => {
  globalThis.fetch = originalFetch;
});

const store = new MemoryKV();
const env = {
  OAUTH_STORE: store,
  GITHUB_OAUTH_CLIENT_ID: "test-client-id",
  GITHUB_OAUTH_CLIENT_SECRET: "test-client-secret",
  MCP_ALLOWED_HOSTS: "mcp.test",
  MCP_ALLOWED_ORIGINS: "",
  MCP_DASHBOARD_TOKEN: "dashboard-test-password",
  ENABLE_GITHUB_WRITES: "false",
};

function makeRequest(path, init = {}) {
  return new Request(`https://mcp.test${path}`, {
    ...init,
    headers: {
      host: "mcp.test",
      ...(init.headers ?? {}),
    },
  });
}

test("OAuth discovery, user-specific authorization, MCP tools, and usage dashboard", async () => {
  const discovery = await worker.fetch(
    makeRequest("/.well-known/oauth-authorization-server"),
    env,
  );
  assert.equal(discovery.status, 200);
  assert.equal((await discovery.json()).authorization_endpoint, "https://mcp.test/authorize");

  const registration = await worker.fetch(
    makeRequest("/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "test-chatgpt",
        redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
      }),
    }),
    env,
  );
  assert.equal(registration.status, 201);
  const client = await registration.json();

  const verifier = "a".repeat(43);
  const challenge = createHash("sha256")
    .update(verifier)
    .digest("base64url");
  const authorizeUrl = new URL("https://mcp.test/authorize");
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", client.client_id);
  authorizeUrl.searchParams.set(
    "redirect_uri",
    "https://chatgpt.com/connector_platform_oauth_redirect",
  );
  authorizeUrl.searchParams.set("state", "chatgpt-state");
  authorizeUrl.searchParams.set("code_challenge", challenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");
  const authorization = await worker.fetch(makeRequest(authorizeUrl.pathname + authorizeUrl.search), env);
  assert.equal(authorization.status, 302);
  const githubAuthorize = new URL(authorization.headers.get("location"));
  assert.equal(githubAuthorize.hostname, "github.com");
  assert.equal(githubAuthorize.searchParams.get("scope"), "repo read:user workflow");

  const callbackUrl = new URL("https://mcp.test/oauth/github/callback");
  callbackUrl.searchParams.set("state", githubAuthorize.searchParams.get("state"));
  callbackUrl.searchParams.set("code", "mock-github-code");
  const callback = await worker.fetch(
    makeRequest(callbackUrl.pathname + callbackUrl.search),
    env,
  );
  assert.equal(callback.status, 302);
  const chatgptRedirect = new URL(callback.headers.get("location"));
  assert.equal(chatgptRedirect.searchParams.get("state"), "chatgpt-state");

  const tokenResponse = await worker.fetch(
    makeRequest("/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: chatgptRedirect.searchParams.get("code"),
        client_id: client.client_id,
        redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
        code_verifier: verifier,
      }),
    }),
    env,
  );
  assert.equal(tokenResponse.status, 200);
  const { access_token: accessToken } = await tokenResponse.json();

  const unauthorized = await worker.fetch(
    makeRequest("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
    env,
  );
  assert.equal(unauthorized.status, 401);

  const toolsResponse = await worker.fetch(
    makeRequest("/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    }),
    env,
  );
  assert.equal(toolsResponse.status, 200);
  const toolsBody = await toolsResponse.text();
  assert.match(toolsBody, /"name":"create_branch"/);
  assert.match(toolsBody, /"destructiveHint":true/);

  const branchesResponse = await worker.fetch(
    makeRequest("/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "list_branches",
          arguments: { owner: "octo", repo: "widgets", limit: 1 },
        },
      }),
    }),
    env,
  );
  assert.equal(branchesResponse.status, 200);
  assert.match(await branchesResponse.text(), /feature\/demo/);

  const writeResponse = await worker.fetch(
    makeRequest("/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "create_issue",
          arguments: { owner: "octo", repo: "widgets", title: "Not created" },
        },
      }),
    }),
    env,
  );
  assert.equal(writeResponse.status, 200);
  assert.match(await writeResponse.text(), /"isError":true/);

  const dashboard = await worker.fetch(
    makeRequest("/dashboard", {
      headers: {
        authorization: `Basic ${btoa(`admin:${env.MCP_DASHBOARD_TOKEN}`)}`,
      },
    }),
    env,
  );
  assert.equal(dashboard.status, 200);
  assert.match(await dashboard.text(), /GitHub MCP usage/);

  const usage = await worker.fetch(
    makeRequest("/dashboard/usage", {
      headers: {
        authorization: `Basic ${btoa(`admin:${env.MCP_DASHBOARD_TOKEN}`)}`,
      },
    }),
    env,
  );
  const usageBody = await usage.json();
  assert.equal(usageBody.retainedEventsScanned, 2);
  assert.equal(usageBody.counts[`${new Date().toISOString().slice(0, 10)} list_branches`], 1);
  assert.equal(usageBody.counts[`${new Date().toISOString().slice(0, 10)} create_issue`], 1);
});

test("Worker rejects requests with unapproved hosts", async () => {
  const response = await worker.fetch(
    new Request("https://mcp.test/mcp", {
      headers: { host: "attacker.test" },
    }),
    env,
  );
  assert.equal(response.status, 403);
});
