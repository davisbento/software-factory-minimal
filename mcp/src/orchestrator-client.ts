import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Task } from "./task-manager.js";
import type { ClaimedTaskClient } from "./orchestrator.js";

function responseData<T>(response: unknown): T {
  const toolResponse = response as { isError?: boolean; structuredContent?: unknown };
  if (toolResponse.isError) {
    const error = (toolResponse.structuredContent as { error?: { message?: string } } | undefined)?.error;
    throw new Error(error?.message ?? "MCP tool call failed.");
  }
  return toolResponse.structuredContent as T;
}

export class McpTaskClient implements ClaimedTaskClient {
  private readonly client: Client;

  constructor(private readonly endpoint: string) {
    this.client = new Client({ name: "software-factory-orchestrator", version: "0.1.0" });
  }

  async connect(): Promise<void> {
    await this.client.connect(new StreamableHTTPClientTransport(new URL(this.endpoint)));
  }

  async close(): Promise<void> {
    await this.client.close();
  }

  async listActiveTasks(): Promise<Task[]> {
    const response = await this.client.callTool({ name: "list_tasks", arguments: {} });
    return responseData<{ tasks: Task[] }>(response).tasks;
  }

  async claimTask(id: string, workerId: string, leaseSeconds: number, model?: string): Promise<Task> {
    const response = await this.client.callTool({ name: "claim_task", arguments: { id, workerId, leaseSeconds, ...(model ? { model } : {}) } });
    return responseData<Task>(response);
  }

  async finishTaskRun(runId: string, status: "passed" | "failed", error?: string): Promise<Task> {
    const response = await this.client.callTool({ name: "finish_task_run", arguments: { runId, status, ...(error ? { error } : {}) } });
    return responseData<Task>(response);
  }

  async appendTaskRunLog(runId: string, stream: "stdout" | "stderr", line: string): Promise<void> {
    await this.client.callTool({ name: "append_task_run_log", arguments: { runId, stream, line } });
  }
}
