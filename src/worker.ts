import {
  createMcpHandler,
  hostHeaderValidationResponse,
  originValidationResponse,
} from "@modelcontextprotocol/server";
import { createGithubMcpServer } from "./mcp/app.js";

interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: {
    prefix?: string;
    limit?: number;
    cursor?: string;
  }): Promise<{
    keys: Array<{ name: string }>;
    list_complete: boolean;
    cursor?: string;
  }>;
}

interface WorkerEnv {
  GITHUB_TOKEN?: string;
  MCP_ACCESS_TOKEN?: string;
  MCP_ALLOWED_HOSTS?: string;
  MCP_ALLOWED_ORIGINS?: string;
  MCP_DASHBOARD_TOKEN?: string;
  GITHUB_OAUTH_CLIENT_ID?: string;
  GITHUB_OAUTH_CLIENT_SECRET?: string;
  ENABLE_GITHUB_WRITES?: string;
  OAUTH_STORE?: KVNamespaceLike;
}

interface OAuthClient {
  client_id: string;
  client_name?: string;
  redirect_uris: string[];
}

interface AuthorizationFlow {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}

interface AuthorizationCode extends AuthorizationFlow {
  githubToken: string;
}

const encoder = new TextEncoder();
const oauthClientPrefix = "oauth:client:";
const flowPrefix = "oauth:flow:";
const codePrefix = "oauth:code:";
const accessPrefix = "oauth:access:";
const usagePrefix = "usage:";

function randomToken(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  let binary = "";
  for (const byte of new Uint8Array(digest)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

async function tokenMatches(actual: string, expected: string): Promise<boolean> {
  const [actualHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(actual)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const actualBytes = new Uint8Array(actualHash);
  const expectedBytes = new Uint8Array(expectedHash);
  let difference = 0;
  for (let index = 0; index < actualBytes.length; index += 1) {
    difference |= actualBytes[index]! ^ expectedBytes[index]!;
  }
  return difference === 0;
}

function parseHostnames(value?: string): string[] {
  return (value ?? "")
    .split(",")
    .map((hostname) => hostname.trim())
    .filter(Boolean);
}

function jsonError(message: string, status = 400): Response {
  return Response.json({ error: message }, { status });
}

function isOAuthConfigured(env: WorkerEnv): boolean {
  return Boolean(
    env.OAUTH_STORE &&
      env.GITHUB_OAUTH_CLIENT_ID &&
      env.GITHUB_OAUTH_CLIENT_SECRET,
  );
}

async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function validRedirectUri(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const uri = new URL(value);
    return (
      (uri.protocol === "https:" ||
        (uri.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(uri.hostname))) &&
      !uri.username &&
      !uri.password &&
      !uri.hash
    );
  } catch {
    return false;
  }
}

async function registerOAuthClient(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  const body = await readJsonObject(request);
  const redirectUris = body?.redirect_uris;
  if (
    !Array.isArray(redirectUris) ||
    redirectUris.length === 0 ||
    !redirectUris.every(validRedirectUri)
  ) {
    return jsonError("redirect_uris must contain valid HTTPS redirect URIs.");
  }

  const client: OAuthClient = {
    client_id: randomToken(24),
    redirect_uris: [...new Set(redirectUris as string[])],
    ...(typeof body?.client_name === "string"
      ? { client_name: body.client_name.slice(0, 100) }
      : {}),
  };
  await env.OAUTH_STORE!.put(
    `${oauthClientPrefix}${client.client_id}`,
    JSON.stringify(client),
    { expirationTtl: 90 * 24 * 60 * 60 },
  );
  return Response.json(
    {
      ...client,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code"],
      response_types: ["code"],
    },
    { status: 201 },
  );
}

async function startAuthorization(
  request: Request,
  env: WorkerEnv,
  issuer: string,
): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const clientId = params.get("client_id") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  const state = params.get("state") ?? "";
  const codeChallenge = params.get("code_challenge") ?? "";

  if (params.get("response_type") !== "code" || !state || !codeChallenge) {
    return jsonError("Authorization code flow requires state and PKCE.");
  }
  if (
    params.get("code_challenge_method") !== "S256" ||
    !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)
  ) {
    return jsonError("Only S256 PKCE is supported.");
  }

  const clientValue = await env.OAUTH_STORE!.get(
    `${oauthClientPrefix}${clientId}`,
  );
  if (!clientValue) return jsonError("Unknown OAuth client.", 401);
  const client = JSON.parse(clientValue) as OAuthClient;
  if (!client.redirect_uris.includes(redirectUri)) {
    return jsonError("redirect_uri does not match the registered client.");
  }

  const flowId = randomToken();
  const flow: AuthorizationFlow = {
    clientId,
    redirectUri,
    state,
    codeChallenge,
  };
  await env.OAUTH_STORE!.put(
    `${flowPrefix}${flowId}`,
    JSON.stringify(flow),
    { expirationTtl: 600 },
  );

  const authorizeUrl = new URL("https://github.com/login/oauth/authorize");
  authorizeUrl.searchParams.set("client_id", env.GITHUB_OAUTH_CLIENT_ID!);
  authorizeUrl.searchParams.set(
    "redirect_uri",
    `${issuer}/oauth/github/callback`,
  );
  authorizeUrl.searchParams.set("scope", "repo read:user workflow");
  authorizeUrl.searchParams.set("state", flowId);
  return Response.redirect(authorizeUrl.toString(), 302);
}

async function githubCallback(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const flowId = params.get("state") ?? "";
  const authorizationCode = params.get("code") ?? "";
  const flowValue = await env.OAUTH_STORE!.get(`${flowPrefix}${flowId}`);
  if (!flowValue || !authorizationCode) {
    return jsonError("OAuth login expired or GitHub returned no authorization code.", 400);
  }
  const flow = JSON.parse(flowValue) as AuthorizationFlow;

  const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      client_id: env.GITHUB_OAUTH_CLIENT_ID,
      client_secret: env.GITHUB_OAUTH_CLIENT_SECRET,
      code: authorizationCode,
      redirect_uri: `${new URL(request.url).origin}/oauth/github/callback`,
    }),
  });
  if (!tokenResponse.ok) {
    return jsonError("GitHub OAuth token exchange failed.", 502);
  }
  const tokenPayload = (await tokenResponse.json()) as {
    access_token?: string;
    error?: string;
  };
  if (!tokenPayload.access_token) {
    return jsonError(tokenPayload.error ?? "GitHub did not return an access token.", 502);
  }

  const profileResponse = await fetch("https://api.github.com/user", {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${tokenPayload.access_token}`,
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!profileResponse.ok) {
    return jsonError("Could not verify the authorized GitHub account.", 502);
  }

  const code = randomToken();
  const record: AuthorizationCode = {
    ...flow,
    githubToken: tokenPayload.access_token,
  };
  await env.OAUTH_STORE!.put(`${codePrefix}${code}`, JSON.stringify(record), {
    expirationTtl: 300,
  });
  await env.OAUTH_STORE!.delete(`${flowPrefix}${flowId}`);

  const redirect = new URL(flow.redirectUri);
  redirect.searchParams.set("code", code);
  redirect.searchParams.set("state", flow.state);
  return Response.redirect(redirect.toString(), 302);
}

async function exchangeAuthorizationCode(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  const form = await request.formData();
  const grantType = form.get("grant_type");
  const code = form.get("code");
  const clientId = form.get("client_id");
  const redirectUri = form.get("redirect_uri");
  const verifier = form.get("code_verifier");
  if (
    grantType !== "authorization_code" ||
    typeof code !== "string" ||
    typeof clientId !== "string" ||
    typeof redirectUri !== "string" ||
    typeof verifier !== "string" ||
    !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)
  ) {
    return jsonError("Invalid authorization code token request.");
  }

  const recordValue = await env.OAUTH_STORE!.get(`${codePrefix}${code}`);
  if (!recordValue) return jsonError("Authorization code is invalid or expired.", 400);
  const record = JSON.parse(recordValue) as AuthorizationCode;
  if (
    record.clientId !== clientId ||
    record.redirectUri !== redirectUri ||
    (await sha256Base64Url(verifier)) !== record.codeChallenge
  ) {
    return jsonError("Authorization code validation failed.", 400);
  }

  const accessToken = randomToken();
  await env.OAUTH_STORE!.put(
    `${accessPrefix}${await sha256Base64Url(accessToken)}`,
    record.githubToken,
    { expirationTtl: 3600 },
  );
  await env.OAUTH_STORE!.delete(`${codePrefix}${code}`);

  return Response.json({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: 3600,
    scope: "github",
  }, {
    headers: {
      "cache-control": "no-store",
      pragma: "no-cache",
    },
  });
}

async function getGithubToken(
  request: Request,
  env: WorkerEnv,
): Promise<string | null> {
  const match = /^Bearer\s+(\S+)$/i.exec(
    request.headers.get("authorization") ?? "",
  );
  if (!match) return null;
  const bearer = match[1]!;

  if (isOAuthConfigured(env)) {
    return env.OAUTH_STORE!.get(`${accessPrefix}${await sha256Base64Url(bearer)}`);
  }

  if (env.MCP_ACCESS_TOKEN && (await tokenMatches(bearer, env.MCP_ACCESS_TOKEN))) {
    return env.GITHUB_TOKEN ?? null;
  }
  return null;
}

async function dashboardAuthorized(
  request: Request,
  expected?: string,
): Promise<boolean> {
  if (!expected) return false;
  const header = request.headers.get("authorization") ?? "";
  const basic = /^Basic\s+(.+)$/i.exec(header);
  if (!basic) return false;
  try {
    const decoded = atob(basic[1]!);
    const separator = decoded.indexOf(":");
    return (
      separator >= 0 &&
      (await tokenMatches(decoded.slice(separator + 1), expected))
    );
  } catch {
    return false;
  }
}

async function trackToolUsage(
  request: Request,
  store: KVNamespaceLike | undefined,
): Promise<void> {
  if (!store || request.method !== "POST") return;
  try {
    const body: unknown = await request.clone().json();
    if (
      typeof body !== "object" ||
      body === null ||
      !("method" in body) ||
      body.method !== "tools/call" ||
      !("params" in body) ||
      typeof body.params !== "object" ||
      body.params === null ||
      !("name" in body.params) ||
      typeof body.params.name !== "string"
    ) {
      return;
    }

    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    const toolName = body.params.name.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
    if (!toolName) return;
    await store.put(
      `${usagePrefix}${day}:${toolName}:${randomToken(12)}`,
      JSON.stringify({ at: now.toISOString(), tool: toolName }),
      { expirationTtl: 90 * 24 * 60 * 60 },
    );
  } catch {
    // Usage tracking is best effort; MCP requests must remain available.
  }
}

async function usageDashboard(request: Request, env: WorkerEnv): Promise<Response> {
  if (!(await dashboardAuthorized(request, env.MCP_DASHBOARD_TOKEN))) {
    return new Response("Dashboard authentication required.", {
      status: 401,
      headers: { "www-authenticate": 'Basic realm="GitHub MCP usage"' },
    });
  }
  if (!env.OAUTH_STORE) return jsonError("Usage storage is not configured.", 503);

  const url = new URL(request.url);
  if (url.pathname === "/dashboard/usage") {
    const counts: Record<string, number> = {};
    let cursor: string | undefined;
    let scanned = 0;
    do {
      const page: Awaited<ReturnType<KVNamespaceLike["list"]>> =
        await env.OAUTH_STORE.list({
        prefix: usagePrefix,
        limit: Math.min(1000 - scanned, 100),
        ...(cursor ? { cursor } : {}),
      });
      for (const item of page.keys as Array<{ name: string }>) {
        const keyParts = item.name.split(":");
        const day = keyParts[1] ?? "unknown";
        const tool = keyParts[2] ?? "unknown";
        const key = `${day} ${tool}`;
        counts[key] = (counts[key] ?? 0) + 1;
      }
      scanned += page.keys.length;
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor && scanned < 1000);
    return Response.json({ retainedEventsScanned: scanned, counts });
  }

  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>GitHub MCP usage</title><style>body{font:16px system-ui;max-width:900px;margin:3rem auto;padding:0 1rem;color:#24292f}table{border-collapse:collapse;width:100%}td,th{padding:.6rem;border-bottom:1px solid #d0d7de;text-align:left}small{color:#57606a}</style><h1>GitHub MCP usage</h1><p><small>Aggregated tool calls; no GitHub content, arguments, or access tokens are stored. Up to 90 days are retained.</small></p><p id="status">Loading usage…</p><table><thead><tr><th>Date</th><th>Tool</th><th>Calls</th></tr></thead><tbody id="rows"></tbody></table><script>fetch('/dashboard/usage').then(r=>{if(!r.ok)throw Error('Usage request failed: '+r.status);return r.json()}).then(d=>{const rows=Object.entries(d.counts).sort(([a],[b])=>b.localeCompare(a));document.querySelector('#status').textContent='Showing '+d.retainedEventsScanned+' recent calls.';document.querySelector('#rows').innerHTML=rows.map(([k,n])=>{const [date,tool]=k.split(' ');return '<tr><td>'+date+'</td><td>'+tool+'</td><td>'+n+'</td></tr>'}).join('')}).catch(e=>{document.querySelector('#status').textContent=e.message})</script></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({ status: "ok" });
    }
    if (url.pathname !== "/mcp" && !url.pathname.startsWith("/.well-known/") &&
        !["/register", "/authorize", "/oauth/github/callback", "/token", "/dashboard", "/dashboard/usage"].includes(url.pathname)) {
      return new Response("Not found", { status: 404 });
    }

    const allowedHosts = parseHostnames(env.MCP_ALLOWED_HOSTS);
    if (allowedHosts.length === 0) {
      return new Response("MCP_ALLOWED_HOSTS is not configured.", {
        status: 503,
      });
    }
    const hostRejection = hostHeaderValidationResponse(request, allowedHosts);
    if (hostRejection) return hostRejection;
    const originRejection = originValidationResponse(
      request,
      parseHostnames(env.MCP_ALLOWED_ORIGINS),
    );
    if (originRejection) return originRejection;

    if (url.pathname === "/dashboard" || url.pathname === "/dashboard/usage") {
      return usageDashboard(request, env);
    }

    if (isOAuthConfigured(env)) {
      const issuer = url.origin;
      if (
        request.method === "GET" &&
        (url.pathname === "/.well-known/oauth-authorization-server" ||
          url.pathname === "/.well-known/oauth-protected-resource" ||
          url.pathname === "/.well-known/oauth-protected-resource/mcp")
      ) {
        if (url.pathname === "/.well-known/oauth-authorization-server") {
          return Response.json({
            issuer,
            authorization_endpoint: `${issuer}/authorize`,
            token_endpoint: `${issuer}/token`,
            registration_endpoint: `${issuer}/register`,
            response_types_supported: ["code"],
            grant_types_supported: ["authorization_code"],
            code_challenge_methods_supported: ["S256"],
            token_endpoint_auth_methods_supported: ["none"],
          });
        }
        return Response.json({
          resource: `${issuer}/mcp`,
          authorization_servers: [issuer],
          bearer_methods_supported: ["header"],
          scopes_supported: ["github"],
        });
      }
      if (request.method === "POST" && url.pathname === "/register") {
        return registerOAuthClient(request, env);
      }
      if (request.method === "GET" && url.pathname === "/authorize") {
        return startAuthorization(request, env, issuer);
      }
      if (request.method === "GET" && url.pathname === "/oauth/github/callback") {
        return githubCallback(request, env);
      }
      if (request.method === "POST" && url.pathname === "/token") {
        return exchangeAuthorizationCode(request, env);
      }
    }

    if (url.pathname !== "/mcp") return new Response("Not found", { status: 404 });
    if (!isOAuthConfigured(env) && !env.MCP_ACCESS_TOKEN) {
      return new Response("OAuth or MCP bearer authentication is not configured.", {
        status: 503,
      });
    }
    const githubToken = await getGithubToken(request, env);
    if (!githubToken) {
      const metadata = `${url.origin}/.well-known/oauth-protected-resource/mcp`;
      return new Response("Unauthorized", {
        status: 401,
        headers: {
          "www-authenticate": `Bearer resource_metadata="${metadata}"`,
        },
      });
    }

    await trackToolUsage(request, env.OAUTH_STORE);
    const handler = createMcpHandler(
      () =>
        createGithubMcpServer(
          githubToken,
          env.ENABLE_GITHUB_WRITES === "true",
        ),
      { legacy: "stateless" },
    );
    return handler.fetch(request);
  },
};
