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

export async function startMcpServer(): Promise<void> {
  const server = new McpServer(
    {
      name: "local-slm-agent",
      version: "0.1.0",
    },
    {
      instructions: MCP_SERVER_INSTRUCTIONS,
    }
  );

  server.tool(
    TOOL_NAME,
    TOOL_DESCRIPTION,
    TOOL_INPUT_SCHEMA.shape,
    async (input) => {
      try {
        const result = await handleDelegateImplementation(input);
        return {
          content: [{ type: "text", text: result }],
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error("MCP tool handler error", err);
        return {
          content: [
            {
              type: "text",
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
            },
          ],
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
        return { content: [{ type: "text", text: result }] };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error("get_task_log handler error", err);
        return {
          content: [{ type: "text", text: JSON.stringify({ error: msg }) }],
          isError: true,
        };
      }
    }
  );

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
}
