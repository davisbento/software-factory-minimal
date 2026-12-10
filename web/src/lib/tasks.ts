import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export const TASK_STATUSES = ["backlog", "todo", "in progress", "ready"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type TaskRun = {
  id: string;
  workerId: string;
  status: "running" | "passed" | "failed" | "timed out";
  startedAt: string;
  finishedAt?: string;
  error?: string;
};

export type Task = {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  lastRun?: TaskRun;
};

const databasePath = process.env.DATABASE_PATH ?? join(process.cwd(), "data", "tasks.sqlite");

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
   database.exec(`
     CREATE TABLE IF NOT EXISTS task_runs (
       id TEXT PRIMARY KEY NOT NULL,
       task_id TEXT NOT NULL,
       worker_id TEXT NOT NULL,
       status TEXT NOT NULL,
       started_at TEXT NOT NULL,
       finished_at TEXT,
       error TEXT
     )
   `);
   return database;
}

export function listActiveTasks(): Task[] {
  const database = openDatabase();
  try {
    const rows = database.prepare(`
      SELECT tasks.id, tasks.title, tasks.description, tasks.status,
        runs.id AS last_run_id, runs.worker_id AS last_run_worker_id,
        runs.status AS last_run_status, runs.started_at AS last_run_started_at,
        runs.finished_at AS last_run_finished_at, runs.error AS last_run_error
      FROM tasks
      LEFT JOIN task_runs AS runs ON runs.id = (
        SELECT id FROM task_runs WHERE task_id = tasks.id ORDER BY started_at DESC, rowid DESC LIMIT 1
      )
      WHERE tasks.status IN (?, ?, ?, ?)
    `).all(...TASK_STATUSES) as Array<{
      id: string;
      title: string;
      description: string;
      status: TaskStatus;
      last_run_id: string | null;
      last_run_worker_id: string | null;
      last_run_status: TaskRun["status"] | null;
      last_run_started_at: string | null;
      last_run_finished_at: string | null;
      last_run_error: string | null;
    }>;

    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      ...(row.last_run_id === null || row.last_run_worker_id === null || row.last_run_status === null || row.last_run_started_at === null
        ? {}
        : {
            lastRun: {
              id: row.last_run_id,
              workerId: row.last_run_worker_id,
              status: row.last_run_status,
              startedAt: row.last_run_started_at,
              ...(row.last_run_finished_at === null ? {} : { finishedAt: row.last_run_finished_at }),
              ...(row.last_run_error === null ? {} : { error: row.last_run_error }),
            },
          }),
    }));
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
