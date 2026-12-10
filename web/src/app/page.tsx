import { listActiveTasks } from "@/lib/tasks";
import Board from "@/app/Board";

export const dynamic = "force-dynamic";

export default function BoardPage() {
  return <Board initialTasks={listActiveTasks()} />;
}
