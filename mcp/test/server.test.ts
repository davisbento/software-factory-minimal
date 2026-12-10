import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { executeTool } from "../src/server.js";
import { openTaskManager, TaskManager } from "../src/task-manager.js";

let manager: TaskManager;
afterEach(() => manager?.close());

function setup() { manager = new TaskManager(new Database(":memory:")); }
function resultData<T>(result: ReturnType<typeof executeTool>): T { return result.structuredContent as T; }

describe("MCP task tools", () => {
  it("criteria 2: creates a task that appears in the active list", () => {
    setup();
    const created = resultData<{ id: string; status: string }>(executeTool(manager, "create_task", { title: "Build MCP", description: "Implement tools" }));
    const listed = resultData<{ tasks: Array<{ id: string; title: string; description: string; status: string }> }>(executeTool(manager, "list_tasks", {}));
    expect(listed.tasks).toContainEqual({ id: created.id, title: "Build MCP", description: "Implement tools", status: "backlog" });
  });

  it("criteria 3: gets a task with its complete contract", () => {
    setup();
    const created = resultData<{ id: string }>(executeTool(manager, "create_task", { title: "Title", description: "Description" }));
    expect(resultData(executeTool(manager, "get_task", { id: created.id }))).toMatchObject({ id: created.id, title: "Title", description: "Description", status: "backlog" });
  });

  it.each(["backlog", "todo", "in progress", "ready"])("criteria 4: moves a task to %s", (status) => {
    setup();
    const created = resultData<{ id: string }>(executeTool(manager, "create_task", { title: "Move me", description: "Description" }));
    executeTool(manager, "move_task", { id: created.id, status });
    expect(resultData<{ tasks: Array<{ id: string; status: string }> }>(executeTool(manager, "list_tasks", {})).tasks).toContainEqual(expect.objectContaining({ id: created.id, status }));
  });

  it("claims a todo task for one worker and records its lease", () => {
    setup();
    const created = resultData<{ id: string }>(executeTool(manager, "create_task", { title: "Claim me", description: "Run once" }));
    executeTool(manager, "move_task", { id: created.id, status: "todo" });

    const claimed = resultData<{ id: string; status: string; claimedBy: string; leaseExpiresAt: string; lastRun: { id: string; status: string } }>(
      executeTool(manager, "claim_task", { id: created.id, workerId: "worker-1", leaseSeconds: 60 }),
    );

    expect(claimed).toMatchObject({ id: created.id, status: "in progress", claimedBy: "worker-1", lastRun: { status: "running" } });
    expect(claimed.leaseExpiresAt).toMatch(/T/);
  });

  it("records model and worker output for the agent observability feed", () => {
    setup();
    const created = manager.create("Observe me", "Run with logs");
    manager.move(created.id, "todo");
    const claimed = manager.claim(created.id, "worker-1", 60, new Date("2026-01-01T00:00:00.000Z"), "test-model");
    const runId = claimed.lastRun!.id;
    executeTool(manager, "append_task_run_log", { runId, stream: "stdout", line: "hello agent" });
    expect(manager.listAgentRuns()).toContainEqual(expect.objectContaining({ taskId: created.id, taskTitle: "Observe me", workerId: "worker-1", model: "test-model", status: "running", logs: ["[stdout] hello agent"] }));
  });

  it("moves a task to ready when its run passes", () => {
    setup();
    const created = resultData<{ id: string }>(executeTool(manager, "create_task", { title: "Pass me", description: "Finish successfully" }));
    executeTool(manager, "move_task", { id: created.id, status: "todo" });
    const claimed = resultData<{ lastRun: { id: string } }>(executeTool(manager, "claim_task", { id: created.id, workerId: "worker-1", leaseSeconds: 60 }));

    const finished = resultData<{ id: string; status: string; lastRun: { status: string; workerId: string } }>(
      executeTool(manager, "finish_task_run", { runId: claimed.lastRun.id, status: "passed" }),
    );

    expect(finished).toMatchObject({ id: created.id, status: "ready", lastRun: { status: "passed", workerId: "worker-1" } });
  });

  it("returns a failed task to todo with a visible error", () => {
    setup();
    const created = resultData<{ id: string }>(executeTool(manager, "create_task", { title: "Fail me", description: "Report the failure" }));
    executeTool(manager, "move_task", { id: created.id, status: "todo" });
    const claimed = resultData<{ lastRun: { id: string } }>(executeTool(manager, "claim_task", { id: created.id, workerId: "worker-1", leaseSeconds: 60 }));

    const finished = resultData<{ id: string; status: string; lastRun: { status: string; error: string } }>(
      executeTool(manager, "finish_task_run", { runId: claimed.lastRun.id, status: "failed", error: "Tests failed." }),
    );

    expect(finished).toMatchObject({ id: created.id, status: "todo", lastRun: { status: "failed", error: "Tests failed." } });
  });

  it("rejects a second claim for a task already in progress", () => {
    setup();
    const created = resultData<{ id: string }>(executeTool(manager, "create_task", { title: "Claim once", description: "Do not duplicate" }));
    executeTool(manager, "move_task", { id: created.id, status: "todo" });
    executeTool(manager, "claim_task", { id: created.id, workerId: "worker-1", leaseSeconds: 60 });

    const result = executeTool(manager, "claim_task", { id: created.id, workerId: "worker-2", leaseSeconds: 60 });

    expect(result.isError).toBe(true);
    expect(resultData<{ error: { code: string; isRetriable: boolean } }>(result).error).toMatchObject({
      code: "TASK_NOT_CLAIMABLE",
      isRetriable: true,
    });
  });

  it("returns expired claims to todo", () => {
    setup();
    const created = manager.create("Recover me", "Return after lease expiry");
    manager.move(created.id, "todo");
    manager.claim(created.id, "worker-1", 1, new Date("2026-01-01T00:00:00.000Z"));

    const recovered = manager.recoverExpiredClaims(new Date("2026-01-01T00:00:02.000Z"));

    expect(recovered).toContainEqual(expect.objectContaining({
      id: created.id,
      title: "Recover me",
      description: "Return after lease expiry",
      status: "todo",
      lastRun: expect.objectContaining({ status: "timed out", error: "Lease expired." }),
    }));
  });

  it("criteria 5: updates title and description without changing status", () => {
    setup();
    const created = resultData<{ id: string }>(executeTool(manager, "create_task", { title: "Old", description: "Old details" }));
    executeTool(manager, "move_task", { id: created.id, status: "ready" });
    expect(resultData(executeTool(manager, "update_task", { id: created.id, title: "New", description: "New details" }))).toMatchObject({ id: created.id, title: "New", description: "New details", status: "ready" });
  });

  it("criteria 6: archives a task, excludes it from active list, and retains its record", () => {
    setup();
    const created = resultData<{ id: string }>(executeTool(manager, "create_task", { title: "Archive me", description: "Keep history" }));
    const archived = resultData<{ id: string; status: string }>(executeTool(manager, "archive_task", { id: created.id }));
    expect(archived).toMatchObject({ id: created.id, status: "archived" });
    expect(resultData<{ tasks: unknown[] }>(executeTool(manager, "list_tasks", {})).tasks).toEqual([]);
    expect(resultData(executeTool(manager, "get_task", { id: created.id }))).toMatchObject({ id: created.id, status: "archived" });
  });

  it("persists task records when the SQLite manager is reopened", () => {
    const directory = mkdtempSync(join(tmpdir(), "sfm-mcp-"));
    const path = join(directory, "tasks.sqlite");
    const firstManager = openTaskManager(path);
    const created = firstManager.create("Persistent task", "Survives restart");
    firstManager.close();

    const reopenedManager = openTaskManager(path);
    expect(reopenedManager.get(created.id)).toEqual(created);
    reopenedManager.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it.each([["create_task", {}], ["update_task", { id: "id", title: "Title" }]])("criteria 7: returns actionable validation error for missing fields in %s", (name, args) => {
    setup();
    const result = executeTool(manager, name, args);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/missing required field/i);
    expect(resultData<{ error: { code: string; isRetriable: boolean } }>(result).error).toMatchObject({ code: "VALIDATION_ERROR", isRetriable: false });
  });

  it.each(["get_task", "update_task", "move_task", "archive_task"])("criteria 8: reports unknown IDs for %s", (name) => {
    setup();
    const args = name === "update_task" ? { id: "unknown", title: "Title", description: "Description" } : name === "move_task" ? { id: "unknown", status: "todo" } : { id: "unknown" };
    const result = executeTool(manager, name, args);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/task not found/i);
    expect(resultData<{ error: { code: string; isRetriable: boolean } }>(result).error).toMatchObject({ code: "TASK_NOT_FOUND", isRetriable: false });
  });
});
