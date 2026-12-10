import { GitWorktreeManager, Orchestrator, ShellWorker } from "./orchestrator.js";
import { McpTaskClient } from "./orchestrator-client.js";

const endpoint = process.env.MCP_URL ?? "http://localhost:3001/mcp";
const workerId = process.env.FACTORY_WORKER_ID ?? "factory-worker-1";
const workerCommand = process.env.FACTORY_WORKER_COMMAND;
const pollMs = Number(process.env.FACTORY_POLL_MS ?? 5000);
const leaseSeconds = Number(process.env.FACTORY_LEASE_SECONDS ?? 1800);
const repositoryPath = process.env.FACTORY_REPOSITORY ?? process.cwd();
const worktreeRoot = process.env.FACTORY_WORKTREE_ROOT ?? `${repositoryPath}/.factory-worktrees`;

if (!workerCommand) {
  console.error("FACTORY_WORKER_COMMAND is not set; the orchestrator will wait without claiming tasks.");
}

const client = new McpTaskClient(endpoint);
await client.connect();
const orchestrator = workerCommand
  ? new Orchestrator(
      client,
      new GitWorktreeManager(repositoryPath, worktreeRoot),
      new ShellWorker(workerCommand),
      { workerId, leaseSeconds },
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
  if (orchestrator) await orchestrator.runOnce();
  await new Promise((resolve) => setTimeout(resolve, pollMs));
}
