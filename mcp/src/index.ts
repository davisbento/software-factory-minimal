import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { openTaskManager } from "./task-manager.js";

const manager = openTaskManager(process.env.DATABASE_PATH ?? "tasks.sqlite");
const server = createServer(manager);
await server.connect(new StdioServerTransport());
