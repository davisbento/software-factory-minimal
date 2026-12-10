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
}

export class TaskNotFoundError extends Error {
  constructor(public readonly taskId: string) {
    super(`Task not found: ${taskId}`);
    this.name = "TaskNotFoundError";
  }
}

export class TaskManager {
  constructor(private readonly db: Database.Database) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('backlog', 'todo', 'in progress', 'ready', 'archived'))
      )
    `);
  }

  create(title: string, description: string): Task {
    const task: Task = { id: randomUUID(), title, description, status: "backlog" };
    this.db.prepare("INSERT INTO tasks (id, title, description, status) VALUES (?, ?, ?, ?)").run(
      task.id, task.title, task.description, task.status,
    );
    return task;
  }

  get(id: string): Task {
    const task = this.db.prepare("SELECT id, title, description, status FROM tasks WHERE id = ?").get(id) as Task | undefined;
    if (!task) throw new TaskNotFoundError(id);
    return task;
  }

  listActive(): Task[] {
    return this.db.prepare("SELECT id, title, description, status FROM tasks WHERE status != 'archived' ORDER BY title ASC, id ASC").all() as Task[];
  }

  update(id: string, title: string, description: string): Task {
    this.get(id);
    this.db.prepare("UPDATE tasks SET title = ?, description = ? WHERE id = ?").run(title, description, id);
    return this.get(id);
  }

  move(id: string, status: ActiveStatus): Task {
    this.get(id);
    this.db.prepare("UPDATE tasks SET status = ? WHERE id = ?").run(status, id);
    return this.get(id);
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
