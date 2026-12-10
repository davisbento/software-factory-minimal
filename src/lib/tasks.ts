import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export const TASK_STATUSES = ["backlog", "todo", "in progress", "ready"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type Task = {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
};

const databasePath = process.env.SFM_DATABASE_PATH ?? join(process.cwd(), "data", "tasks.sqlite");

function openDatabase() {
  if (databasePath !== ":memory:") {
    mkdirSync(dirname(databasePath), { recursive: true });
  }
  const database = new Database(databasePath);
  database.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL
    )
  `);
  return database;
}

export function listActiveTasks(): Task[] {
  const database = openDatabase();
  try {
    return database
      .prepare(
        "SELECT id, title, description, status FROM tasks WHERE status IN (?, ?, ?, ?)"
      )
      .all(...TASK_STATUSES) as Task[];
  } finally {
    database.close();
  }
}

export function groupTasksByStatus(tasks: Task[]): Record<TaskStatus, Task[]> {
  return TASK_STATUSES.reduce(
    (columns, status) => {
      columns[status] = tasks.filter((task) => task.status === status);
      return columns;
    },
    {} as Record<TaskStatus, Task[]>
  );
}
