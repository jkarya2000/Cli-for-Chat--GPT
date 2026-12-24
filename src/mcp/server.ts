import "dotenv/config";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createGithubMcpServer } from "./app.js";

const server = createGithubMcpServer();
const transport = new StdioServerTransport();
await server.connect(transport);
