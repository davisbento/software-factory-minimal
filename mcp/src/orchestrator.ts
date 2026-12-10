import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { promisify } from "node:util";
import type { Task } from "./task-manager.js";

const execFileAsync = promisify(execFile);

export type ClaimedTaskClient = {
  listActiveTasks(): Promise<Task[]>;
  claimTask(id: string, workerId: string, leaseSeconds: number, model?: string): Promise<Task>;
  finishTaskRun(runId: string, status: "passed" | "failed", error?: string): Promise<Task>;
  appendTaskRunLog(runId: string, stream: "stdout" | "stderr", line: string): Promise<void>;
};

export type Workspace = {
  path: string;
};

export type WorkspaceManager = {
  prepare(task: Task): Promise<Workspace>;
  cleanup(workspace: Workspace): Promise<void>;
};

export type Worker = {
  run(task: Task, workspace: Workspace, onOutput?: (stream: "stdout" | "stderr", chunk: string) => void): Promise<{ passed: boolean; error?: string }>;
};

export type OrchestratorOptions = {
  workerId: string;
  leaseSeconds: number;
  maxConcurrency?: number;
  model?: string;
};

type CommandOptions = {
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeout: number;
  maxBuffer: number;
  onOutput?: (stream: "stdout" | "stderr", chunk: string) => void;
};

export type CommandRunner = (
  file: string,
  args: string[],
  options: CommandOptions,
) => Promise<{ stdout: string; stderr: string }>;

export const defaultCommandRunner: CommandRunner = (file, args, options) => new Promise((resolve, reject) => {
  const { onOutput, ...execOptions } = options;
  const child = execFile(file, args, execOptions, (error, stdout, stderr) => {
    if (error) {
      Object.assign(error, { stdout, stderr });
      reject(error);
      return;
    }
    resolve({ stdout, stderr });
  });
  child.stdout?.on("data", (chunk: Buffer | string) => onOutput?.("stdout", chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer | string) => onOutput?.("stderr", chunk.toString()));

  // OpenCode's non-interactive runner waits for stdin to close. execFile()
  // creates a pipe by default, so explicitly send EOF instead of leaving the
  // worker blocked forever waiting for input that the orchestrator cannot send.
  child.stdin?.end();
});

export class Orchestrator {
  private activeRuns = 0;
  private polling = false;
  private readonly maxConcurrency: number;

  constructor(
    private readonly client: ClaimedTaskClient,
    private readonly workspaceManager: WorkspaceManager,
    private readonly worker: Worker,
    private readonly options: OrchestratorOptions,
  ) {
    this.maxConcurrency = Math.max(1, options.maxConcurrency ?? 1);
  }

  async runOnce(): Promise<Task | undefined> {
    if (this.activeRuns >= this.maxConcurrency) return undefined;
    this.activeRuns += 1;

    try {
      const task = (await this.client.listActiveTasks()).find((candidate) => candidate.status === "todo");
      if (!task) return undefined;
      return await this.executeTask(task);
    } finally {
      this.activeRuns -= 1;
    }
  }

  async runAvailable(): Promise<void> {
    if (this.polling || this.activeRuns >= this.maxConcurrency) return;
    this.polling = true;

    try {
      const slots = this.maxConcurrency - this.activeRuns;
      const tasks = await this.client.listActiveTasks();
      const candidates = tasks.filter((candidate) => candidate.status === "todo").slice(0, slots);
      this.activeRuns += candidates.length;
      for (const task of candidates) {
        void this.executeTask(task)
          .catch((error) => console.error(`[orchestrator] task ${task.id} failed unexpectedly:`, error))
          .finally(() => {
            this.activeRuns -= 1;
          });
      }
    } finally {
      this.polling = false;
    }
  }

  private async executeTask(task: Task): Promise<Task | undefined> {
    let claimedTask: Task;
    try {
      claimedTask = await this.client.claimTask(task.id, this.options.workerId, this.options.leaseSeconds, this.options.model);
    } catch (error) {
      console.error(`[orchestrator] could not claim task ${task.id}:`, error);
      return undefined;
    }

    const runId = claimedTask.lastRun?.id;
    if (!runId) throw new Error(`Claimed task has no active run: ${claimedTask.id}`);

    let workspace: Workspace | undefined;
    let result: { passed: boolean; error?: string };
    try {
      workspace = await this.workspaceManager.prepare(claimedTask);
      result = await this.worker.run(claimedTask, workspace, (stream, chunk) => {
        for (const line of chunk.split(/\r?\n/).filter(Boolean)) void this.client.appendTaskRunLog(runId, stream, line).catch((error) => console.error("[orchestrator] could not persist worker log:", error));
      });
    } catch (error) {
      result = { passed: false, error: error instanceof Error ? error.message : String(error) };
    }

    try {
      return await this.client.finishTaskRun(runId, result.passed ? "passed" : "failed", result.error);
    } finally {
      if (workspace) await this.workspaceManager.cleanup(workspace);
    }
  }
}

export class GitWorktreeManager implements WorkspaceManager {
  constructor(
    private readonly repositoryPath: string,
    private readonly worktreeRoot: string,
    private readonly keepWorktrees = false,
  ) {}

  async prepare(task: Task): Promise<Workspace> {
    const runId = task.lastRun?.id;
    if (!runId) throw new Error(`Task has no run ID: ${task.id}`);
    await mkdir(this.worktreeRoot, { recursive: true });
    const path = `${this.worktreeRoot}/${task.id}-${runId.slice(0, 8)}`;
    await execFileAsync("git", ["worktree", "add", "--detach", path, "HEAD"], { cwd: this.repositoryPath });
    return { path };
  }

  async cleanup(workspace: Workspace): Promise<void> {
    if (this.keepWorktrees) {
      console.log(`[orchestrator] keeping workspace ${workspace.path}`);
      return;
    }
    await execFileAsync("git", ["worktree", "remove", "--force", workspace.path], { cwd: this.repositoryPath });
  }
}

export class ShellWorker implements Worker {
  constructor(private readonly command: string, private readonly timeoutMs = 30 * 60 * 1000) {}

  async run(task: Task, workspace: Workspace, onOutput?: (stream: "stdout" | "stderr", chunk: string) => void): Promise<{ passed: boolean; error?: string }> {
    const environment = {
      ...process.env,
      FACTORY_TASK_ID: task.id,
      FACTORY_TASK_TITLE: task.title,
      FACTORY_TASK_DESCRIPTION: task.description,
      FACTORY_WORKSPACE: workspace.path,
    };

    try {
      const result = await defaultCommandRunner("/bin/sh", ["-lc", this.command], {
        cwd: workspace.path,
        env: environment,
        timeout: this.timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
        onOutput,
      });
      if (result.stdout) console.log(`[worker:${task.id}] ${result.stdout.trim()}`);
      if (result.stderr) console.error(`[worker:${task.id}] ${result.stderr.trim()}`);
      return { passed: true };
    } catch (error) {
      const commandError = error as { message?: string; stdout?: string; stderr?: string };
      const output = [commandError.stdout, commandError.stderr, commandError.message]
        .filter((value): value is string => Boolean(value && value.trim()))
        .join("\n")
        .slice(-10000);
      if (output) console.error(`[worker:${task.id}] ${output}`);
      return { passed: false, error: output || "Worker command failed." };
    }
  }
}

export type OpenCodeWorkerOptions = {
  binary?: string;
  model: string;
  agent?: string;
  timeoutMs?: number;
  autoApprove?: boolean;
  standalone?: boolean;
  printLogs?: boolean;
};

export class OpenCodeWorker implements Worker {
  private readonly binary: string;
  private readonly model: string;
  private readonly agent?: string;
  private readonly timeoutMs: number;
  private readonly autoApprove: boolean;
  private readonly standalone: boolean;
  private readonly printLogs: boolean;
  private readonly runCommand: CommandRunner;

  constructor(options: OpenCodeWorkerOptions, runCommand = defaultCommandRunner) {
    this.binary = options.binary ?? "opencode";
    this.model = options.model;
    this.agent = options.agent;
    this.timeoutMs = options.timeoutMs ?? 30 * 60 * 1000;
    this.autoApprove = options.autoApprove ?? true;
    this.standalone = options.standalone ?? true;
    this.printLogs = options.printLogs ?? true;
    this.runCommand = runCommand;
  }

  async run(task: Task, workspace: Workspace, onOutput?: (stream: "stdout" | "stderr", chunk: string) => void): Promise<{ passed: boolean; error?: string }> {
    const prompt = [
      "You are an autonomous software implementation worker.",
      "Implement the task below in the current repository.",
      "Work only inside the current workspace. Do not modify the parent checkout.",
      "Inspect the existing code and conventions before editing.",
      "Run the relevant tests and build checks before finishing.",
      "Leave the implementation and any useful test changes in the workspace for review.",
      "",
      `Task title: ${task.title}`,
      "Task description:",
      task.description,
    ].join("\n");
    const args = [];
    if (this.standalone) args.push("--standalone");
    if (this.printLogs) args.push("--print-logs");
    args.push("run", "--model", this.model, "--format", "json");
    if (this.agent) args.push("--agent", this.agent);
    if (this.autoApprove) args.push("--auto");
    args.push(prompt);

    const environment = {
      ...process.env,
      FACTORY_TASK_ID: task.id,
      FACTORY_TASK_TITLE: task.title,
      FACTORY_TASK_DESCRIPTION: task.description,
      FACTORY_WORKSPACE: workspace.path,
    };

    try {
      const result = await this.runCommand(this.binary, args, {
        cwd: workspace.path,
        env: environment,
        timeout: this.timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
        onOutput,
      });
      if (result.stdout) console.log(`[opencode:${task.id}] ${result.stdout.trim()}`);
      if (result.stderr) console.error(`[opencode:${task.id}] ${result.stderr.trim()}`);
      return { passed: true };
    } catch (error) {
      const commandError = error as { message?: string; stdout?: string; stderr?: string };
      const output = [commandError.stdout, commandError.stderr, commandError.message]
        .filter((value): value is string => Boolean(value && value.trim()))
        .join("\n")
        .slice(-10000);
      if (output) console.error(`[opencode:${task.id}] ${output}`);
      return { passed: false, error: output || "OpenCode worker failed." };
    }
  }
}
