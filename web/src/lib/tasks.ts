import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { TASK_STATUSES, type Task, type TaskRun, type TaskStatus } from "./task-model";

export { groupTasksByStatus, TASK_STATUSES } from "./task-model";
export type { Task, TaskRun, TaskStatus } from "./task-model";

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
        error TEXT,
        model TEXT
      )
    `);
    database.exec("CREATE TABLE IF NOT EXISTS task_run_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, stream TEXT NOT NULL, line TEXT NOT NULL, created_at TEXT NOT NULL)");
    const runColumns = database.prepare("PRAGMA table_info(task_runs)").all() as Array<{ name: string }>;
    if (!runColumns.some((column) => column.name === "model")) database.exec("ALTER TABLE task_runs ADD COLUMN model TEXT");
   return database;
}

export type AgentRun = TaskRun & { taskId: string; taskTitle: string; logs: string[] };

export function listAgentRuns(): AgentRun[] {
  const database = openDatabase();
  try {
    const rows = database.prepare(`SELECT runs.id, runs.task_id, tasks.title AS task_title, runs.worker_id, runs.status,
      runs.started_at, runs.finished_at, runs.error, runs.model FROM task_runs runs JOIN tasks ON tasks.id = runs.task_id
      ORDER BY runs.started_at DESC, runs.rowid DESC`).all() as Array<{ id: string; task_id: string; task_title: string; worker_id: string; status: AgentRun["status"]; started_at: string; finished_at: string | null; error: string | null; model: string | null }>;
    const logs = database.prepare("SELECT run_id, stream, line FROM task_run_logs ORDER BY id DESC LIMIT 200").all() as Array<{ run_id: string; stream: string; line: string }>;
    const byRun = new Map<string, string[]>();
    for (const log of logs.reverse()) byRun.set(log.run_id, [...(byRun.get(log.run_id) ?? []), `[${log.stream}] ${log.line}`]);
    return rows.map((row) => ({ id: row.id, taskId: row.task_id, taskTitle: row.task_title, workerId: row.worker_id, status: row.status, startedAt: row.started_at,
      ...(row.finished_at ? { finishedAt: row.finished_at } : {}), ...(row.error ? { error: row.error } : {}), ...(row.model ? { model: row.model } : {}), logs: byRun.get(row.id) ?? [] }));
  } finally { database.close(); }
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
