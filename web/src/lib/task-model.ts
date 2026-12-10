export const TASK_STATUSES = ["backlog", "todo", "in progress", "ready"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type TaskRun = {
  id: string;
  workerId: string;
  status: "running" | "passed" | "failed" | "timed out";
  startedAt: string;
  finishedAt?: string;
  error?: string;
  model?: string;
};

export type Task = {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  lastRun?: TaskRun;
};

export function groupTasksByStatus(tasks: Task[]): Record<TaskStatus, Task[]> {
  return TASK_STATUSES.reduce(
    (columns, status) => {
      columns[status] = tasks.filter((task) => task.status === status);
      return columns;
    },
    {} as Record<TaskStatus, Task[]>
  );
}
