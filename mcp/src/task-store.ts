import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';

export const ACTIVE_STATUSES = ['backlog', 'todo', 'in progress', 'ready'] as const;
export const TASK_STATUSES = [...ACTIVE_STATUSES, 'archived'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type Task = {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
};

type TaskRow = Task;

export class TaskNotFoundError extends Error {
  constructor(public readonly taskId: string) {
    super(`Task '${taskId}' was not found.`);
    this.name = 'TaskNotFoundError';
  }
}

export class TaskStore {
  private readonly db: Database.Database;

  constructor(databasePath = process.env.DATABASE_PATH ?? './data/tasks.sqlite') {
    this.db = new Database(databasePath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('backlog', 'todo', 'in progress', 'ready', 'archived'))
      )
    `);
  }

  create(title: string, description: string): Task {
    const task: Task = { id: randomUUID(), title, description, status: 'backlog' };
    this.db.prepare('INSERT INTO tasks (id, title, description, status) VALUES (@id, @title, @description, @status)').run(task);
    return task;
  }

  get(id: string): Task {
    const task = this.db.prepare('SELECT id, title, description, status FROM tasks WHERE id = ?').get(id) as TaskRow | undefined;
    if (!task) throw new TaskNotFoundError(id);
    return task;
  }

  listActive(): Task[] {
    return this.db.prepare("SELECT id, title, description, status FROM tasks WHERE status <> 'archived' ORDER BY rowid").all() as Task[];
  }

  move(id: string, status: Exclude<TaskStatus, 'archived'>): Task {
    this.get(id);
    this.db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run(status, id);
    return this.get(id);
  }

  update(id: string, title: string, description: string): Task {
    this.get(id);
    this.db.prepare('UPDATE tasks SET title = ?, description = ? WHERE id = ?').run(title, description, id);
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
