import { GitWorktreeManager, OpenCodeWorker, Orchestrator, ShellWorker } from "./orchestrator.js";
import { McpTaskClient } from "./orchestrator-client.js";

const endpoint = process.env.MCP_URL ?? "http://localhost:3001/mcp";
const workerId = process.env.FACTORY_WORKER_ID ?? "factory-worker-1";
const workerMode = process.env.FACTORY_WORKER_MODE ?? "shell";
const workerCommand = process.env.FACTORY_WORKER_COMMAND;
const pollMs = Number(process.env.FACTORY_POLL_MS ?? 5000);
const leaseSeconds = Number(process.env.FACTORY_LEASE_SECONDS ?? 1800);
const maxConcurrency = Number(process.env.FACTORY_CONCURRENCY ?? 1);
const repositoryPath = process.env.FACTORY_REPOSITORY ?? process.cwd();
const worktreeRoot = process.env.FACTORY_WORKTREE_ROOT ?? `${repositoryPath}/.factory-worktrees`;
const keepWorktrees = process.env.FACTORY_KEEP_WORKTREES === "true";

if (workerMode === "shell" && !workerCommand) {
  console.error("FACTORY_WORKER_COMMAND is not set; the orchestrator will wait without claiming tasks.");
}
if (workerMode !== "shell" && workerMode !== "opencode") {
  throw new Error(`Unsupported FACTORY_WORKER_MODE: ${workerMode}`);
}

const client = new McpTaskClient(endpoint);
await client.connect();
const worker = workerMode === "opencode"
  ? new OpenCodeWorker({
      binary: process.env.OPENCODE_BIN,
      model: process.env.OPENCODE_MODEL ?? "openai/gpt-5.6-luna#medium",
      agent: process.env.OPENCODE_AGENT,
      timeoutMs: Number(process.env.OPENCODE_TIMEOUT_MS ?? 30 * 60 * 1000),
      autoApprove: process.env.OPENCODE_AUTO_APPROVE !== "false",
    })
  : workerCommand
    ? new ShellWorker(workerCommand)
    : undefined;
const orchestrator = worker
  ? new Orchestrator(
      client,
      new GitWorktreeManager(repositoryPath, worktreeRoot, keepWorktrees),
      worker,
       { workerId, leaseSeconds, maxConcurrency, model: workerMode === "opencode" ? (process.env.OPENCODE_MODEL ?? "openai/gpt-5.6-luna#medium") : undefined },
    )
  : undefined;

let stopping = false;
const shutdown = async () => {
  stopping = true;
  await client.close();
  process.exit(0);
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

while (!stopping) {
  if (orchestrator) await orchestrator.runAvailable();
  await new Promise((resolve) => setTimeout(resolve, pollMs));
}
