import { describe, expect, it } from "vitest";
import { groupTasksByStatus } from "./tasks";

describe("groupTasksByStatus", () => {
  it("puts each active task in the column matching its status", () => {
    const tasks = [
      { id: "1", title: "Ready task", description: "", status: "ready" as const },
      { id: "2", title: "Backlog task", description: "", status: "backlog" as const },
      { id: "3", title: "In progress task", description: "", status: "in progress" as const },
      { id: "4", title: "Todo task", description: "", status: "todo" as const }
    ];

    const columns = groupTasksByStatus(tasks);

    expect(Object.keys(columns)).toEqual(["backlog", "todo", "in progress", "ready"]);
    expect(columns.backlog.map((task) => task.title)).toEqual(["Backlog task"]);
    expect(columns.todo.map((task) => task.title)).toEqual(["Todo task"]);
    expect(columns["in progress"].map((task) => task.title)).toEqual(["In progress task"]);
    expect(columns.ready.map((task) => task.title)).toEqual(["Ready task"]);
  });
});
