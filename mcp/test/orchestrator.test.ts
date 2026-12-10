import { describe, expect, it } from "vitest";
import type { Task } from "../src/task-manager.js";
import { defaultCommandRunner, OpenCodeWorker, Orchestrator, type ClaimedTaskClient, type Workspace, type WorkspaceManager, type Worker } from "../src/orchestrator.js";

function task(status: Task["status"], id = "task-1"): Task {
  return { id, title: "Build feature", description: "Implement the feature", status };
}

function claimedTask(): Task {
  return {
    ...task("in progress"),
    claimedBy: "worker-1",
    lastRun: { id: "run-1", workerId: "worker-1", status: "running", startedAt: "2026-01-01T00:00:00.000Z" },
  };
}

class FakeClient implements ClaimedTaskClient {
  listCalls = 0;
  claimed: Array<{ id: string; workerId: string; leaseSeconds: number }> = [];
  finished: Array<{ runId: string; status: "passed" | "failed"; error?: string }> = [];

  async listActiveTasks(): Promise<Task[]> {
    this.listCalls += 1;
    return [task("backlog", "backlog-task"), task("todo"), task("todo", "later-task")];
  }

  async claimTask(id: string, workerId: string, leaseSeconds: number): Promise<Task> {
    this.claimed.push({ id, workerId, leaseSeconds });
    return { ...claimedTask(), id };
  }

  async finishTaskRun(runId: string, status: "passed" | "failed", error?: string): Promise<Task> {
    this.finished.push({ runId, status, error });
    return task(status === "passed" ? "ready" : "todo");
  }
}

class FakeWorkspaceManager implements WorkspaceManager {
  prepared = 0;
  cleaned = 0;

  async prepare(): Promise<Workspace> {
    this.prepared += 1;
    return { path: "/workspace/task-1" };
  }

  async cleanup(): Promise<void> {
    this.cleaned += 1;
  }
}

describe("Orchestrator", () => {
  it("closes worker stdin so non-interactive commands can start", async () => {
    const result = await defaultCommandRunner(process.execPath, [
      "-e",
      "process.stdin.resume(); process.stdin.once('end', () => process.stdout.write('stdin closed'));",
    ], {
      cwd: process.cwd(),
      env: process.env,
      timeout: 1000,
      maxBuffer: 1024,
    });

    expect(result.stdout).toBe("stdin closed");
  });

  it("dispatches a task to OpenCode with the configured model and prompt", async () => {
    const calls: Array<{ file: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }> = [];
    const worker = new OpenCodeWorker(
      { binary: "opencode", model: "openai/gpt-5.6-luna#medium" },
      async (file, args, options) => {
        calls.push({ file, args, cwd: options.cwd, env: options.env });
        return { stdout: "completed", stderr: "" };
      },
    );

    const result = await worker.run(task("todo"), { path: "/workspace/task-1" });

    expect(result).toEqual({ passed: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.file).toBe("opencode");
    expect(calls[0]?.args.slice(0, 8)).toEqual([
      "--standalone",
      "--print-logs",
      "run",
      "--model",
      "openai/gpt-5.6-luna#medium",
      "--format",
      "json",
      "--auto",
    ]);
    expect(calls[0]?.args.at(-1)).toContain("Task title: Build feature");
    expect(calls[0]?.args.at(-1)).toContain("Implement the feature");
    expect(calls[0]?.cwd).toBe("/workspace/task-1");
    expect(calls[0]?.env.FACTORY_TASK_ID).toBe("task-1");
  });

  it("polls active tasks, claims the first todo task, and records success", async () => {
    const client = new FakeClient();
    const workspace = new FakeWorkspaceManager();
    const worker: Worker = { run: async () => ({ passed: true }) };
    const orchestrator = new Orchestrator(client, workspace, worker, { workerId: "worker-1", leaseSeconds: 60 });

    const result = await orchestrator.runOnce();

    expect(client.listCalls).toBe(1);
    expect(client.claimed).toEqual([{ id: "task-1", workerId: "worker-1", leaseSeconds: 60 }]);
    expect(result?.status).toBe("ready");
    expect(client.finished).toEqual([{ runId: "run-1", status: "passed", error: undefined }]);
    expect(workspace.prepared).toBe(1);
    expect(workspace.cleaned).toBe(1);
  });

  it("dispatches up to the configured concurrency", async () => {
    const client = new FakeClient();
    const workspace = new FakeWorkspaceManager();
    const worker: Worker = { run: async () => ({ passed: true }) };
    const orchestrator = new Orchestrator(client, workspace, worker, {
      workerId: "worker-1",
      leaseSeconds: 60,
      maxConcurrency: 2,
    });

    await orchestrator.runAvailable();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(client.claimed).toEqual([
      { id: "task-1", workerId: "worker-1", leaseSeconds: 60 },
      { id: "later-task", workerId: "worker-1", leaseSeconds: 60 },
    ]);
    expect(client.finished).toHaveLength(2);
    expect(workspace.prepared).toBe(2);
    expect(workspace.cleaned).toBe(2);
  });

  it("records worker failure and returns the task to todo", async () => {
    const client = new FakeClient();
    const workspace = new FakeWorkspaceManager();
    const worker: Worker = { run: async () => ({ passed: false, error: "Tests failed." }) };
    const orchestrator = new Orchestrator(client, workspace, worker, { workerId: "worker-1", leaseSeconds: 60 });

    const result = await orchestrator.runOnce();

    expect(result?.status).toBe("todo");
    expect(client.finished).toEqual([{ runId: "run-1", status: "failed", error: "Tests failed." }]);
    expect(workspace.cleaned).toBe(1);
  });

  it("does not claim another task while a worker is running", async () => {
    const client = new FakeClient();
    const workspace = new FakeWorkspaceManager();
    let releaseWorker!: () => void;
    const workerFinished = new Promise<void>((resolve) => {
      releaseWorker = resolve;
    });
    const worker: Worker = {
      run: async () => {
        await workerFinished;
        return { passed: true };
      },
    };
    const orchestrator = new Orchestrator(client, workspace, worker, { workerId: "worker-1", leaseSeconds: 60 });

    const firstRun = orchestrator.runOnce();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const secondRun = await orchestrator.runOnce();

    expect(secondRun).toBeUndefined();
    expect(client.claimed).toHaveLength(1);

    releaseWorker();
    await firstRun;
  });
});
