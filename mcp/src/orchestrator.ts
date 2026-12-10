import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { promisify } from "node:util";
import type { Task } from "./task-manager.js";

const execFileAsync = promisify(execFile);

export type ClaimedTaskClient = {
  listActiveTasks(): Promise<Task[]>;
  claimTask(id: string, workerId: string, leaseSeconds: number): Promise<Task>;
  finishTaskRun(runId: string, status: "passed" | "failed", error?: string): Promise<Task>;
};

export type Workspace = {
  path: string;
};

export type WorkspaceManager = {
  prepare(task: Task): Promise<Workspace>;
  cleanup(workspace: Workspace): Promise<void>;
};

export type Worker = {
  run(task: Task, workspace: Workspace): Promise<{ passed: boolean; error?: string }>;
};

export type OrchestratorOptions = {
  workerId: string;
  leaseSeconds: number;
};

export class Orchestrator {
  private running = false;

  constructor(
    private readonly client: ClaimedTaskClient,
    private readonly workspaceManager: WorkspaceManager,
    private readonly worker: Worker,
    private readonly options: OrchestratorOptions,
  ) {}

  async runOnce(): Promise<Task | undefined> {
    if (this.running) return undefined;
    this.running = true;

    try {
      const task = (await this.client.listActiveTasks()).find((candidate) => candidate.status === "todo");
      if (!task) return undefined;

      let claimedTask: Task;
      try {
        claimedTask = await this.client.claimTask(task.id, this.options.workerId, this.options.leaseSeconds);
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
        result = await this.worker.run(claimedTask, workspace);
      } catch (error) {
        result = { passed: false, error: error instanceof Error ? error.message : String(error) };
      }

      try {
        return await this.client.finishTaskRun(runId, result.passed ? "passed" : "failed", result.error);
      } finally {
        if (workspace) await this.workspaceManager.cleanup(workspace);
      }
    } finally {
      this.running = false;
    }
  }
}

export class GitWorktreeManager implements WorkspaceManager {
  constructor(private readonly repositoryPath: string, private readonly worktreeRoot: string) {}

  async prepare(task: Task): Promise<Workspace> {
    const runId = task.lastRun?.id;
    if (!runId) throw new Error(`Task has no run ID: ${task.id}`);
    await mkdir(this.worktreeRoot, { recursive: true });
    const path = `${this.worktreeRoot}/${task.id}-${runId.slice(0, 8)}`;
    await execFileAsync("git", ["worktree", "add", "--detach", path, "HEAD"], { cwd: this.repositoryPath });
    return { path };
  }

  async cleanup(workspace: Workspace): Promise<void> {
    await execFileAsync("git", ["worktree", "remove", "--force", workspace.path], { cwd: this.repositoryPath });
  }
}

export class ShellWorker implements Worker {
  constructor(private readonly command: string, private readonly timeoutMs = 30 * 60 * 1000) {}

  async run(task: Task, workspace: Workspace): Promise<{ passed: boolean; error?: string }> {
    const environment = {
      ...process.env,
      FACTORY_TASK_ID: task.id,
      FACTORY_TASK_TITLE: task.title,
      FACTORY_TASK_DESCRIPTION: task.description,
      FACTORY_WORKSPACE: workspace.path,
    };

    try {
      const result = await execFileAsync("/bin/sh", ["-lc", this.command], {
        cwd: workspace.path,
        env: environment,
        timeout: this.timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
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
