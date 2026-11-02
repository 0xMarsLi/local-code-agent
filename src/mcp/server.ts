import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { TOOL_NAME, TOOL_DESCRIPTION, TOOL_INPUT_SCHEMA, handleDelegateImplementation } from "./tools/delegate-implementation.js";
import {
  TOOL_NAME as GET_TASK_LOG_TOOL_NAME,
  TOOL_DESCRIPTION as GET_TASK_LOG_TOOL_DESCRIPTION,
  TOOL_INPUT_SCHEMA as GET_TASK_LOG_INPUT_SCHEMA,
  handleGetTaskLog,
} from "./tools/get-task-log.js";
import { MCP_SERVER_INSTRUCTIONS } from "./instructions.js";
import { logger } from "../observability/logger.js";
import { activeTaskRegistry } from "../worker/active-tasks.js";
import { recoverStaleWorkspaces } from "../repository/stale-recovery.js";

/**
 * Registers all MCP tools on the provided server instance.
 * Used by both the production server and in-process integration tests
 * to ensure tests exercise the same tool names, schemas, and result encoding.
 */
export function registerMcpTools(server: McpServer): void {
  server.tool(
    TOOL_NAME,
    TOOL_DESCRIPTION,
    TOOL_INPUT_SCHEMA.shape,
    async (input, extra) => {
      try {
        const result = await handleDelegateImplementation(input, extra.signal);
        return { content: [{ type: "text" as const, text: result }] };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error("MCP tool handler error", err);
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              status: "failed",
              summary: `Internal error: ${msg}`,
              inspectedFiles: [],
              changedFiles: [],
              commandsRun: [],
              criteria: [],
              testsPassed: null,
              diff: "",
              diffTruncated: false,
              remainingIssues: [msg],
              metrics: { iterations: 0, durationMs: 0 },
            }),
          }],
          isError: true,
        };
      }
    }
  );

  server.tool(
    GET_TASK_LOG_TOOL_NAME,
    GET_TASK_LOG_TOOL_DESCRIPTION,
    GET_TASK_LOG_INPUT_SCHEMA.shape,
    async (input) => {
      try {
        const result = await handleGetTaskLog(input);
        return { content: [{ type: "text" as const, text: result }] };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error("get_task_log handler error", err);
        return {
          content: [{ type: "text" as const, text: JSON.stringify({ error: msg }) }],
          isError: true,
        };
      }
    }
  );
}

const STARTUP_RECOVERY_TIMEOUT_MS = 30_000;

/**
 * Runs pre-startup initialization: stale workspace recovery.
 * Called once before the server begins accepting tasks.
 * Never throws — failures are logged as warnings.
 */
export async function initializeServerEnvironment(): Promise<void> {
  try {
    const recovery = await Promise.race([
      recoverStaleWorkspaces(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Stale recovery timed out")), STARTUP_RECOVERY_TIMEOUT_MS)
      ),
    ]);
    for (const warning of recovery.warnings) {
      logger.warn(`Stale workspace recovery: ${warning}`);
    }
    if (recovery.recovered.length > 0) {
      logger.info(`Recovered ${recovery.recovered.length} stale workspace(s)`);
    }
  } catch (err) {
    logger.warn(`Stale workspace recovery failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function startMcpServer(): Promise<void> {
  // Recover any stale workspaces before accepting tasks
  await initializeServerEnvironment();

  const server = new McpServer(
    {
      name: "local-slm-agent",
      version: "0.1.0",
    },
    {
      instructions: MCP_SERVER_INSTRUCTIONS,
    }
  );

  registerMcpTools(server);

  const transport = new StdioServerTransport();

  // MCP processes must not write to stdout
  const originalLog = console.log;
  console.log = (...args) => {
    logger.debug("[suppressed stdout] " + args.join(" "));
  };

  await server.connect(transport);
  logger.info("Local Code Agent MCP server running");

  // Restore after connect to allow intended usage patterns
  console.log = originalLog;

  // Graceful shutdown on SIGINT / SIGTERM
  const shutdownController = new AbortController();

  const handleShutdown = () => {
    if (shutdownController.signal.aborted) return;
    logger.info("Shutdown signal received — draining active tasks");
    shutdownController.abort();
    activeTaskRegistry.stopAccepting();
    activeTaskRegistry.abortAll();

    // Wait up to 10 seconds for active tasks to finish, then close transport
    const deadline = Date.now() + 10_000;
    const poll = setInterval(() => {
      if (activeTaskRegistry.getActive() === null || Date.now() >= deadline) {
        clearInterval(poll);
        transport.close().catch(() => undefined);
      }
    }, 200);
  };

  process.once("SIGINT", handleShutdown);
  process.once("SIGTERM", handleShutdown);
}
