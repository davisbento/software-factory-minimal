import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";

export const ACTIVE_STATUSES = ["backlog", "todo", "in progress", "ready"] as const;
export const TASK_STATUSES = [...ACTIVE_STATUSES, "archived"] as const;
export type ActiveStatus = (typeof ACTIVE_STATUSES)[number];
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const RUN_STATUSES = ["running", "passed", "failed", "timed out"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export interface TaskRun {
  id: string;
  workerId: string;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  model?: string;
}

export interface AgentRun extends TaskRun {
  taskId: string;
  taskTitle: string;
  logs: string[];
}

export interface Task {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  claimedBy?: string;
  leaseExpiresAt?: string;
  lastRun?: TaskRun;
}

type TaskRow = {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  claimed_by: string | null;
  lease_expires_at: string | null;
  current_run_id: string | null;
  last_run_id: string | null;
  last_run_worker_id: string | null;
  last_run_status: RunStatus | null;
  last_run_started_at: string | null;
  last_run_finished_at: string | null;
  last_run_error: string | null;
  last_run_model: string | null;
};

function taskFromRow(row: TaskRow): Task {
  const task: Task = { id: row.id, title: row.title, description: row.description, status: row.status };
  if (row.claimed_by !== null) task.claimedBy = row.claimed_by;
  if (row.lease_expires_at !== null) task.leaseExpiresAt = row.lease_expires_at;
  if (row.last_run_id !== null && row.last_run_worker_id !== null && row.last_run_status !== null && row.last_run_started_at !== null) {
    task.lastRun = {
      id: row.last_run_id,
      workerId: row.last_run_worker_id,
      status: row.last_run_status,
      startedAt: row.last_run_started_at,
      ...(row.last_run_finished_at === null ? {} : { finishedAt: row.last_run_finished_at }),
      ...(row.last_run_error === null ? {} : { error: row.last_run_error }),
      ...(row.last_run_model === null ? {} : { model: row.last_run_model }),
    };
  }
  return task;
}

export class TaskNotFoundError extends Error {
  constructor(public readonly taskId: string) {
    super(`Task not found: ${taskId}`);
    this.name = "TaskNotFoundError";
  }
}

export class TaskNotClaimableError extends Error {
  constructor(public readonly taskId: string, public readonly status: TaskStatus) {
    super(`Task cannot be claimed from status: ${status}`);
    this.name = "TaskNotClaimableError";
  }
}

export class TaskRunNotFoundError extends Error {
  constructor(public readonly runId: string) {
    super(`Task run not found: ${runId}`);
    this.name = "TaskRunNotFoundError";
  }
}

export class TaskRunStateError extends Error {
  constructor(public readonly runId: string, public readonly status: RunStatus) {
    super(`Task run is not active: ${status}`);
    this.name = "TaskRunStateError";
  }
}

export class TaskManager {
  constructor(private readonly db: Database.Database) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('backlog', 'todo', 'in progress', 'ready', 'archived')),
        claimed_by TEXT,
        lease_expires_at TEXT,
        current_run_id TEXT
      )
    `);
    const columns = this.db.prepare("PRAGMA table_info(tasks)").all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === "claimed_by")) {
      this.db.exec("ALTER TABLE tasks ADD COLUMN claimed_by TEXT");
    }
    if (!columns.some((column) => column.name === "lease_expires_at")) {
      this.db.exec("ALTER TABLE tasks ADD COLUMN lease_expires_at TEXT");
    }
    if (!columns.some((column) => column.name === "current_run_id")) {
      this.db.exec("ALTER TABLE tasks ADD COLUMN current_run_id TEXT");
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS task_runs (
        id TEXT PRIMARY KEY NOT NULL,
        task_id TEXT NOT NULL,
        worker_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('running', 'passed', 'failed', 'timed out')),
        started_at TEXT NOT NULL,
        finished_at TEXT,
        error TEXT,
        model TEXT
      )
    `);
    const runColumns = this.db.prepare("PRAGMA table_info(task_runs)").all() as Array<{ name: string }>;
    if (!runColumns.some((column) => column.name === "model")) this.db.exec("ALTER TABLE task_runs ADD COLUMN model TEXT");
    this.db.exec("CREATE TABLE IF NOT EXISTS task_run_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, stream TEXT NOT NULL, line TEXT NOT NULL, created_at TEXT NOT NULL)");
  }

  create(title: string, description: string): Task {
    const task: Task = { id: randomUUID(), title, description, status: "backlog" };
    this.db.prepare("INSERT INTO tasks (id, title, description, status) VALUES (?, ?, ?, ?)").run(
      task.id, task.title, task.description, task.status,
    );
    return task;
  }

  get(id: string): Task {
    const row = this.db.prepare(
      `SELECT tasks.id, tasks.title, tasks.description, tasks.status, tasks.claimed_by,
        tasks.lease_expires_at, tasks.current_run_id,
        runs.id AS last_run_id, runs.worker_id AS last_run_worker_id,
        runs.status AS last_run_status, runs.started_at AS last_run_started_at,
       runs.finished_at AS last_run_finished_at, runs.error AS last_run_error
       , runs.model AS last_run_model
       FROM tasks
       LEFT JOIN task_runs AS runs ON runs.id = (
         SELECT id FROM task_runs WHERE task_id = tasks.id ORDER BY started_at DESC, rowid DESC LIMIT 1
       )
       WHERE tasks.id = ?`,
    ).get(id) as TaskRow | undefined;
    if (!row) throw new TaskNotFoundError(id);
    return taskFromRow(row);
  }

  listActive(): Task[] {
    const rows = this.db.prepare(
      `SELECT tasks.id, tasks.title, tasks.description, tasks.status, tasks.claimed_by,
        tasks.lease_expires_at, tasks.current_run_id,
        runs.id AS last_run_id, runs.worker_id AS last_run_worker_id,
        runs.status AS last_run_status, runs.started_at AS last_run_started_at,
       runs.finished_at AS last_run_finished_at, runs.error AS last_run_error
       , runs.model AS last_run_model
       FROM tasks
       LEFT JOIN task_runs AS runs ON runs.id = (
         SELECT id FROM task_runs WHERE task_id = tasks.id ORDER BY started_at DESC, rowid DESC LIMIT 1
       )
       WHERE tasks.status != 'archived'`,
    ).all() as TaskRow[];
    return rows.map(taskFromRow);
  }

  update(id: string, title: string, description: string): Task {
    this.get(id);
    this.db.prepare("UPDATE tasks SET title = ?, description = ? WHERE id = ?").run(title, description, id);
    return this.get(id);
  }

  move(id: string, status: ActiveStatus): Task {
    this.get(id);
    this.db.prepare("UPDATE tasks SET status = ?, claimed_by = NULL, lease_expires_at = NULL, current_run_id = NULL WHERE id = ?").run(status, id);
    return this.get(id);
  }

  claim(id: string, workerId: string, leaseSeconds: number, now = new Date(), model?: string): Task {
    const task = this.get(id);
    this.recoverExpiredClaims(now);
    const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000).toISOString();
    const runId = randomUUID();
    const result = this.db.transaction(() => {
      const claimResult = this.db.prepare(
        "UPDATE tasks SET status = 'in progress', claimed_by = ?, lease_expires_at = ?, current_run_id = ? WHERE id = ? AND status = 'todo'",
      ).run(workerId, leaseExpiresAt, runId, id);
      if (claimResult.changes === 0) return claimResult;
      this.db.prepare(
        "INSERT INTO task_runs (id, task_id, worker_id, status, started_at, model) VALUES (?, ?, ?, 'running', ?, ?)",
      ).run(runId, id, workerId, now.toISOString(), model ?? null);
      return claimResult;
    })();
    if (result.changes === 0) throw new TaskNotClaimableError(id, task.status);
    return this.get(id);
  }

  recoverExpiredClaims(now = new Date()): Task[] {
    const expired = this.db.prepare(
      "SELECT id FROM tasks WHERE status = 'in progress' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?",
    ).all(now.toISOString()) as Array<{ id: string }>;
    if (expired.length > 0) {
      this.db.prepare(
        "UPDATE task_runs SET status = 'timed out', finished_at = ?, error = 'Lease expired.' WHERE status = 'running' AND id IN (SELECT current_run_id FROM tasks WHERE status = 'in progress' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?)",
      ).run(now.toISOString(), now.toISOString());
      this.db.prepare(
        "UPDATE tasks SET status = 'todo', claimed_by = NULL, lease_expires_at = NULL, current_run_id = NULL WHERE status = 'in progress' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?",
      ).run(now.toISOString());
    }
    return expired.map(({ id }) => this.get(id));
  }

  finishRun(runId: string, status: Exclude<RunStatus, "running" | "timed out">, error?: string, now = new Date()): Task {
    const run = this.db.prepare("SELECT id, task_id, status FROM task_runs WHERE id = ?").get(runId) as { id: string; task_id: string; status: RunStatus } | undefined;
    if (!run) throw new TaskRunNotFoundError(runId);
    if (run.status !== "running") throw new TaskRunStateError(runId, run.status);

    const taskStatus: ActiveStatus = status === "passed" ? "ready" : "todo";
    const result = this.db.transaction(() => {
      const taskResult = this.db.prepare(
        "UPDATE tasks SET status = ?, claimed_by = NULL, lease_expires_at = NULL, current_run_id = NULL WHERE id = ? AND current_run_id = ?",
      ).run(taskStatus, run.task_id, runId);
      if (taskResult.changes === 0) return taskResult;
      this.db.prepare("UPDATE task_runs SET status = ?, finished_at = ?, error = ? WHERE id = ?").run(status, now.toISOString(), error ?? null, runId);
      return taskResult;
    })();
    if (result.changes === 0) throw new TaskRunStateError(runId, "timed out");
    return this.get(run.task_id);
  }

  appendRunLog(runId: string, stream: "stdout" | "stderr", line: string, now = new Date()): void {
    if (!this.db.prepare("SELECT id FROM task_runs WHERE id = ?").get(runId)) throw new TaskRunNotFoundError(runId);
    this.db.prepare("INSERT INTO task_run_logs (run_id, stream, line, created_at) VALUES (?, ?, ?, ?)").run(runId, stream, line, now.toISOString());
  }

  listAgentRuns(): AgentRun[] {
    const rows = this.db.prepare(`SELECT runs.id, runs.task_id, tasks.title AS task_title, runs.worker_id, runs.status,
      runs.started_at, runs.finished_at, runs.error, runs.model
      FROM task_runs AS runs JOIN tasks ON tasks.id = runs.task_id
      ORDER BY runs.started_at DESC, runs.rowid DESC`).all() as Array<{ id: string; task_id: string; task_title: string; worker_id: string; status: RunStatus; started_at: string; finished_at: string | null; error: string | null; model: string | null }>;
    const logs = this.db.prepare("SELECT run_id, stream, line FROM task_run_logs ORDER BY id DESC LIMIT 200").all() as Array<{ run_id: string; stream: string; line: string }>;
    const byRun = new Map<string, string[]>();
    for (const log of logs.reverse()) byRun.set(log.run_id, [...(byRun.get(log.run_id) ?? []), `[${log.stream}] ${log.line}`]);
    return rows.map((row) => ({ id: row.id, taskId: row.task_id, taskTitle: row.task_title, workerId: row.worker_id, status: row.status, startedAt: row.started_at,
      ...(row.finished_at ? { finishedAt: row.finished_at } : {}), ...(row.error ? { error: row.error } : {}), ...(row.model ? { model: row.model } : {}), logs: byRun.get(row.id) ?? [] }));
  }

  archive(id: string): Task {
    this.get(id);
    this.db.prepare("UPDATE tasks SET status = 'archived' WHERE id = ?").run(id);
    return this.get(id);
  }

  close(): void {
    this.db.close();
  }
}

export function openTaskManager(path = "tasks.sqlite"): TaskManager {
  return new TaskManager(new Database(path));
}
