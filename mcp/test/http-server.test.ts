import Database from "better-sqlite3";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, it } from "vitest";
import { startHttpServer, type HttpServerHandle } from "../src/http-server.js";
import { TaskManager } from "../src/task-manager.js";

let manager: TaskManager | undefined;
let httpServer: HttpServerHandle | undefined;
let client: Client | undefined;

afterEach(async () => {
  await client?.close();
  await httpServer?.close();
  manager?.close();
  client = undefined;
  httpServer = undefined;
  manager = undefined;
});

describe("MCP Streamable HTTP transport", () => {
  it("allows an agent client to create a task through the network endpoint", async () => {
    manager = new TaskManager(new Database(":memory:"));
    httpServer = await startHttpServer(manager, { host: "127.0.0.1", port: 0 });
    client = new Client({ name: "test-agent", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${httpServer.port}/mcp`)));

    const result = await client.callTool({
      name: "create_task",
      arguments: { title: "Create through HTTP", description: "Verify the agent path" },
    });

    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      title: "Create through HTTP",
      description: "Verify the agent path",
      status: "backlog",
    });
    expect(manager.listActive()).toContainEqual(expect.objectContaining({
      title: "Create through HTTP",
      status: "backlog",
    }));
  });
});
