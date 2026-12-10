import { randomUUID } from "node:crypto";
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { createServer } from "./server.js";
import type { TaskManager } from "./task-manager.js";

const MAX_BODY_BYTES = 1024 * 1024;

type Session = {
  transport: StreamableHTTPServerTransport;
};

export type HttpServerOptions = {
  host?: string;
  port?: number;
};

export type HttpServerHandle = {
  port: number;
  close: () => Promise<void>;
};

function writeJson(response: ServerResponse, status: number, value: unknown): void {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify(value));
}

function readJsonBody(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let body = "";
    let tooLarge = false;

    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      if (tooLarge) return;
      body += chunk;
      if (Buffer.byteLength(body, "utf8") > MAX_BODY_BYTES) tooLarge = true;
    });
    request.on("end", () => {
      if (tooLarge) {
        reject(new Error("Request body is too large."));
        return;
      }
      if (!body) {
        resolve(undefined);
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Request body must be valid JSON."));
      }
    });
    request.on("error", reject);
  });
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  manager: TaskManager,
  sessions: Map<string, Session>,
): Promise<void> {
  const requestUrl = new URL(request.url ?? "/", "http://localhost");
  if (requestUrl.pathname !== "/mcp") {
    writeJson(response, 404, { error: "Not found" });
    return;
  }

  const body = request.method === "POST" ? await readJsonBody(request) : undefined;
  const sessionIdHeader = request.headers["mcp-session-id"];
  const sessionId = Array.isArray(sessionIdHeader) ? sessionIdHeader[0] : sessionIdHeader;
  const existingSession = sessionId ? sessions.get(sessionId) : undefined;

  let transport: StreamableHTTPServerTransport;
  if (existingSession) {
    transport = existingSession.transport;
  } else if (!sessionId && request.method === "POST" && isInitializeRequest(body)) {
    let newTransport: StreamableHTTPServerTransport;
    newTransport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (newSessionId) => {
        sessions.set(newSessionId, { transport: newTransport });
      },
    });
    newTransport.onclose = () => {
      const newSessionId = newTransport.sessionId;
      if (newSessionId) sessions.delete(newSessionId);
    };

    const server = createServer(manager);
    await server.connect(newTransport);
    transport = newTransport;
  } else if (sessionId) {
    writeJson(response, 404, {
      jsonrpc: "2.0",
      error: { code: -32001, message: "Session not found" },
      id: null,
    });
    return;
  } else {
    writeJson(response, 400, {
      jsonrpc: "2.0",
      error: { code: -32000, message: "A valid MCP initialization request is required" },
      id: null,
    });
    return;
  }

  await transport.handleRequest(request, response, body);
}

export async function startHttpServer(
  manager: TaskManager,
  options: HttpServerOptions = {},
): Promise<HttpServerHandle> {
  const sessions = new Map<string, Session>();
  const server = createHttpServer((request, response) => {
    void handleRequest(request, response, manager, sessions).catch((error: unknown) => {
      if (response.headersSent) return;
      const message = error instanceof Error ? error.message : "Internal server error";
      writeJson(response, 400, { error: message });
    });
  });

  const host = options.host ?? process.env.HOST ?? "0.0.0.0";
  const port = options.port ?? Number(process.env.PORT ?? 3001);
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw new Error("MCP HTTP server did not expose a network address.");
  }

  return {
    port: address.port,
    close: async () => {
      await Promise.all([...sessions.values()].map(({ transport }) => transport.close()));
      sessions.clear();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}
