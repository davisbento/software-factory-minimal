import { groupTasksByStatus, listActiveTasks, TASK_STATUSES } from "@/lib/tasks";

export const dynamic = "force-dynamic";

export default function BoardPage() {
  const columns = groupTasksByStatus(listActiveTasks());

  return (
    <main className="board-page">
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
