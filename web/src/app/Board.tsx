"use client";

import { useEffect, useRef, useState } from "react";
import { groupTasksByStatus, TASK_STATUSES, type Task } from "@/lib/task-model";

const POLLING_INTERVAL_MS = 5_000;

type TasksResponse = {
  tasks: Task[];
};

type BoardProps = {
  initialTasks: Task[];
};

export default function Board({ initialTasks }: BoardProps) {
  const [tasks, setTasks] = useState(initialTasks);
  const requestInFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();

    const refreshTasks = async () => {
      if (requestInFlight.current) {
        return;
      }

      requestInFlight.current = true;
      try {
        const response = await fetch("/api/tasks", {
          signal: controller.signal,
          cache: "no-store",
        });

        if (!response.ok) {
          return;
        }

        const data = (await response.json()) as TasksResponse;
        if (!controller.signal.aborted) {
          setTasks(data.tasks);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("Unable to refresh board tasks", error);
        }
      } finally {
        requestInFlight.current = false;
      }
    };

    const interval = window.setInterval(refreshTasks, POLLING_INTERVAL_MS);

    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, []);

  const columns = groupTasksByStatus(tasks);

  return (
    <main className="board-page">
      <nav className="view-nav" aria-label="Views"><a aria-current="page" href="/">Tasks</a><a href="/agents">Agents</a></nav>
      <header className="board-header">
        <p className="eyebrow">Software Factory</p>
        <h1>Task board</h1>
      </header>
      <section className="board" aria-label="Active factory work">
        {TASK_STATUSES.map((status) => (
          <section className="column" key={status} aria-labelledby={`${status}-heading`}>
            <div className="column-heading">
              <h2 id={`${status}-heading`}>{status}</h2>
              <span className="task-count">{columns[status].length}</span>
            </div>
            <div className="task-list">
              {columns[status].map((task) => (
                <article className="task-card" key={task.id}>
                  <h3>{task.title}</h3>
                  <p>{task.description}</p>
                  {task.lastRun && (
                    <div className={`run-summary run-${task.lastRun.status.replace(" ", "-")}`}>
                      <p>Latest run: {task.lastRun.status}</p>
                      {task.lastRun.error && <p>{task.lastRun.error}</p>}
                    </div>
                  )}
                </article>
              ))}
            </div>
          </section>
        ))}
      </section>
    </main>
  );
}
