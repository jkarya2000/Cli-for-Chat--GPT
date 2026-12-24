export interface AppConfig {
  githubToken: string;
  githubOwner?: string;
}

export function loadConfig(): AppConfig {
  const githubToken = process.env.GITHUB_TOKEN?.trim();
  const githubOwner = process.env.GITHUB_OWNER?.trim();

  if (!githubToken) {
    throw new Error(
      "GITHUB_TOKEN is required. Add it to your environment or .env file.",
    );
  }

  return {
    githubToken,
    ...(githubOwner ? { githubOwner } : {}),
  };
}
