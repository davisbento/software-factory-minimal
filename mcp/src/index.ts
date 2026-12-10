import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { startHttpServer } from "./http-server.js";
import { openTaskManager } from "./task-manager.js";

const manager = openTaskManager(process.env.DATABASE_PATH ?? "tasks.sqlite");

if (process.env.MCP_TRANSPORT === "stdio") {
  const server = createServer(manager);
  await server.connect(new StdioServerTransport());
} else {
  const httpServer = await startHttpServer(manager);
  console.error(`Software-factory MCP server listening on port ${httpServer.port}`);

  const shutdown = async () => {
    await httpServer.close();
    manager.close();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
