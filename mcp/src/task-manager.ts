import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";

export const ACTIVE_STATUSES = ["backlog", "todo", "in progress", "ready"] as const;
export const TASK_STATUSES = [...ACTIVE_STATUSES, "archived"] as const;
export type ActiveStatus = (typeof ACTIVE_STATUSES)[number];
export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface Task {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  claimedBy?: string;
  leaseExpiresAt?: string;
}

type TaskRow = {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  claimed_by: string | null;
  lease_expires_at: string | null;
};

function taskFromRow(row: TaskRow): Task {
  const task: Task = { id: row.id, title: row.title, description: row.description, status: row.status };
  if (row.claimed_by !== null) task.claimedBy = row.claimed_by;
  if (row.lease_expires_at !== null) task.leaseExpiresAt = row.lease_expires_at;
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

export class TaskManager {
  constructor(private readonly db: Database.Database) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('backlog', 'todo', 'in progress', 'ready', 'archived')),
        claimed_by TEXT,
        lease_expires_at TEXT
      )
    `);
    const columns = this.db.prepare("PRAGMA table_info(tasks)").all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === "claimed_by")) {
      this.db.exec("ALTER TABLE tasks ADD COLUMN claimed_by TEXT");
    }
    if (!columns.some((column) => column.name === "lease_expires_at")) {
      this.db.exec("ALTER TABLE tasks ADD COLUMN lease_expires_at TEXT");
    }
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
      "SELECT id, title, description, status, claimed_by, lease_expires_at FROM tasks WHERE id = ?",
    ).get(id) as TaskRow | undefined;
    if (!row) throw new TaskNotFoundError(id);
    return taskFromRow(row);
  }

  listActive(): Task[] {
    const rows = this.db.prepare(
      "SELECT id, title, description, status, claimed_by, lease_expires_at FROM tasks WHERE status != 'archived'",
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
    this.db.prepare("UPDATE tasks SET status = ?, claimed_by = NULL, lease_expires_at = NULL WHERE id = ?").run(status, id);
    return this.get(id);
  }

  claim(id: string, workerId: string, leaseSeconds: number, now = new Date()): Task {
    const task = this.get(id);
    this.recoverExpiredClaims(now);
    const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000).toISOString();
    const result = this.db.prepare(
      "UPDATE tasks SET status = 'in progress', claimed_by = ?, lease_expires_at = ? WHERE id = ? AND status = 'todo'",
    ).run(workerId, leaseExpiresAt, id);
    if (result.changes === 0) throw new TaskNotClaimableError(id, task.status);
    return this.get(id);
  }

  recoverExpiredClaims(now = new Date()): Task[] {
    const expired = this.db.prepare(
      "SELECT id FROM tasks WHERE status = 'in progress' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?",
    ).all(now.toISOString()) as Array<{ id: string }>;
    if (expired.length > 0) {
      this.db.prepare(
        "UPDATE tasks SET status = 'todo', claimed_by = NULL, lease_expires_at = NULL WHERE status = 'in progress' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?",
      ).run(now.toISOString());
    }
    return expired.map(({ id }) => this.get(id));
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
