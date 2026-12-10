import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { openTaskManager } from "./task-manager.js";

const manager = openTaskManager(process.env.TASKS_DB_PATH ?? "tasks.sqlite");
const server = createServer(manager);
await server.connect(new StdioServerTransport());
