import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

describe("GET /api/agents", () => {
  it("returns run metadata and persisted output from the shared database", async () => {
    const directory = mkdtempSync(join(tmpdir(), "sfm-web-"));
    const path = join(directory, "tasks.sqlite");
    const database = new Database(path);
    database.exec("CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL, status TEXT NOT NULL); CREATE TABLE task_runs (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, worker_id TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, error TEXT, model TEXT); CREATE TABLE task_run_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, stream TEXT NOT NULL, line TEXT NOT NULL, created_at TEXT NOT NULL);");
    database.prepare("INSERT INTO tasks VALUES (?, ?, ?, ?)").run("task-1", "Inspect build", "details", "in progress");
    database.prepare("INSERT INTO task_runs VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run("run-1", "task-1", "worker-1", "running", "2026-01-01T00:00:00.000Z", null, null, "test-model");
    database.prepare("INSERT INTO task_run_logs (run_id, stream, line, created_at) VALUES (?, ?, ?, ?)").run("run-1", "stdout", "still working", "2026-01-01T00:00:01.000Z");
    database.close();
    const previous = process.env.DATABASE_PATH;
    process.env.DATABASE_PATH = path;
    vi.resetModules();
    const { GET } = await import("./route");
    const response = GET();
    expect(await response.json()).toEqual({ running: [expect.objectContaining({ workerId: "worker-1" })], runs: [expect.objectContaining({ taskTitle: "Inspect build", model: "test-model", logs: ["[stdout] still working"] })] });
    if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous;
    rmSync(directory, { recursive: true, force: true });
  });
});
