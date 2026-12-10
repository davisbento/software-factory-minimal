import { listActiveTasks } from "@/lib/tasks";

export function GET() {
  return Response.json({ tasks: listActiveTasks() });
}
