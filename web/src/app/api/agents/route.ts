import { listAgentRuns } from "../../../lib/tasks";
export const dynamic = "force-dynamic";
export function GET() { const runs = listAgentRuns(); return Response.json({ runs, running: runs.filter((run) => run.status === "running") }); }
