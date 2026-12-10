import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { ACTIVE_STATUSES, TaskManager, TaskNotClaimableError, TaskNotFoundError, TaskRunNotFoundError, TaskRunStateError } from "./task-manager.js";

const createInput = z.object({ title: z.string().min(1), description: z.string().min(1) }).strict();
const getInput = z.object({ id: z.string().min(1) }).strict();
const updateInput = z.object({ id: z.string().min(1), title: z.string().min(1), description: z.string().min(1) }).strict();
const moveInput = z.object({ id: z.string().min(1), status: z.enum(ACTIVE_STATUSES) }).strict();
const claimInput = z.object({ id: z.string().min(1), workerId: z.string().min(1), leaseSeconds: z.number().int().min(1).max(3600), model: z.string().min(1).optional() }).strict();
const logInput = z.object({ runId: z.string().min(1), stream: z.enum(["stdout", "stderr"]), line: z.string().max(10000) }).strict();
const finishRunInput = z.object({ runId: z.string().min(1), status: z.enum(["passed", "failed"]), error: z.string().max(10000).optional() }).strict();
const archiveInput = getInput;

const tools = [
  { name: "create_task", description: "Create a task in the backlog.", inputSchema: zodToJsonSchema(createInput, { target: "jsonSchema7" }) },
  { name: "get_task", description: "Get a task by ID.", inputSchema: zodToJsonSchema(getInput, { target: "jsonSchema7" }) },
  { name: "list_tasks", description: "List active tasks.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "move_task", description: "Move a task to an active workflow status.", inputSchema: zodToJsonSchema(moveInput, { target: "jsonSchema7" }) },
  { name: "claim_task", description: "Atomically claim a todo task for a worker.", inputSchema: zodToJsonSchema(claimInput, { target: "jsonSchema7" }) },
  { name: "finish_task_run", description: "Finish a running task attempt and update its task status.", inputSchema: zodToJsonSchema(finishRunInput, { target: "jsonSchema7" }) },
  { name: "append_task_run_log", description: "Append a worker output line to a task run.", inputSchema: zodToJsonSchema(logInput, { target: "jsonSchema7" }) },
  { name: "update_task", description: "Update a task title and description.", inputSchema: zodToJsonSchema(updateInput, { target: "jsonSchema7" }) },
  { name: "archive_task", description: "Archive a task.", inputSchema: zodToJsonSchema(archiveInput, { target: "jsonSchema7" }) },
];

type ErrorCode = "VALIDATION_ERROR" | "TASK_NOT_FOUND" | "TASK_NOT_CLAIMABLE" | "RUN_NOT_FOUND" | "RUN_NOT_ACTIVE";
type ToolResult = { content: [{ type: "text"; text: string }]; isError?: boolean; structuredContent?: unknown };

function errorResult(code: ErrorCode, message: string): ToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
    structuredContent: { error: { code, message, isRetriable: code === "TASK_NOT_CLAIMABLE" } },
  };
}

function successResult(value: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
}

const schemas: Record<string, z.ZodTypeAny | undefined> = {
  create_task: createInput,
  get_task: getInput,
  list_tasks: z.object({}).strict(),
  move_task: moveInput,
  claim_task: claimInput,
  finish_task_run: finishRunInput,
  append_task_run_log: logInput,
  update_task: updateInput,
  archive_task: archiveInput,
};

export function executeTool(manager: TaskManager, name: string, rawArguments: unknown): ToolResult {
  const schema = schemas[name];
  if (!schema) return errorResult("VALIDATION_ERROR", `Unknown tool: ${name}`);
  const parsed = schema.safeParse(rawArguments ?? {});
  if (!parsed.success) {
    const missing = parsed.error.issues.find((issue) => issue.code === "invalid_type" && issue.received === "undefined")?.path[0];
    const message = missing ? `Missing required field: ${String(missing)}` : parsed.error.issues[0]?.message ?? "Invalid input";
    return errorResult("VALIDATION_ERROR", message);
  }

  try {
    switch (name) {
      case "create_task": return successResult(manager.create(parsed.data.title, parsed.data.description));
      case "get_task": return successResult(manager.get(parsed.data.id));
      case "list_tasks": return successResult({ tasks: manager.listActive() });
      case "move_task": return successResult(manager.move(parsed.data.id, parsed.data.status));
      case "claim_task": return successResult(manager.claim(parsed.data.id, parsed.data.workerId, parsed.data.leaseSeconds, new Date(), parsed.data.model));
      case "finish_task_run": return successResult(manager.finishRun(parsed.data.runId, parsed.data.status, parsed.data.error));
      case "append_task_run_log": manager.appendRunLog(parsed.data.runId, parsed.data.stream, parsed.data.line); return successResult({ ok: true });
      case "update_task": return successResult(manager.update(parsed.data.id, parsed.data.title, parsed.data.description));
      case "archive_task": return successResult(manager.archive(parsed.data.id));
    }
    return errorResult("VALIDATION_ERROR", `Unknown tool: ${name}`);
  } catch (error) {
    if (error instanceof TaskNotFoundError) return errorResult("TASK_NOT_FOUND", error.message);
    if (error instanceof TaskNotClaimableError) return errorResult("TASK_NOT_CLAIMABLE", error.message);
    if (error instanceof TaskRunNotFoundError) return errorResult("RUN_NOT_FOUND", error.message);
    if (error instanceof TaskRunStateError) return errorResult("RUN_NOT_ACTIVE", error.message);
    throw error;
  }
}

export function createServer(manager: TaskManager): Server {
  const server = new Server({ name: "software-factory-manager", version: "0.1.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => executeTool(manager, request.params.name, request.params.arguments));
  return server;
}
