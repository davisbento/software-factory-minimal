import { describe, expect, it } from "vitest";
import type { Task } from "../src/task-manager.js";
import { Orchestrator, type ClaimedTaskClient, type Workspace, type WorkspaceManager, type Worker } from "../src/orchestrator.js";

function task(status: Task["status"]): Task {
  return { id: "task-1", title: "Build feature", description: "Implement the feature", status };
}

function claimedTask(): Task {
  return {
    ...task("in progress"),
    claimedBy: "worker-1",
    lastRun: { id: "run-1", workerId: "worker-1", status: "running", startedAt: "2026-01-01T00:00:00.000Z" },
  };
}

class FakeClient implements ClaimedTaskClient {
  finished: Array<{ runId: string; status: "passed" | "failed"; error?: string }> = [];

  async listActiveTasks(): Promise<Task[]> {
    return [task("todo")];
  }

  async claimTask(): Promise<Task> {
    return claimedTask();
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
  it("claims one todo task, runs it, and records success", async () => {
    const client = new FakeClient();
    const workspace = new FakeWorkspaceManager();
    const worker: Worker = { run: async () => ({ passed: true }) };
    const orchestrator = new Orchestrator(client, workspace, worker, { workerId: "worker-1", leaseSeconds: 60 });

    const result = await orchestrator.runOnce();

    expect(result?.status).toBe("ready");
    expect(client.finished).toEqual([{ runId: "run-1", status: "passed", error: undefined }]);
    expect(workspace.prepared).toBe(1);
    expect(workspace.cleaned).toBe(1);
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
});
