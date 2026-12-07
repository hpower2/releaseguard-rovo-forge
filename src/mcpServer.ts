import * as readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { DemoAtlassianProvider } from './jiraClient.js';
import {
  analyzeBlockerChainAction,
  assessReleaseReadinessAction,
  auditConfluenceRunbookAction,
  draftReleaseNotesAction,
} from './rovoActions.js';
import type {
  AtlassianDataProvider,
  JsonRpcRequest,
  JsonRpcResponse,
} from './types.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export const RELEASEGUARD_MCP_TOOLS = [
  {
    name: 'assess_release_readiness',
    description:
      'Compute a deterministic 0-100 Release Readiness Score, Go/No-Go verdict, pillar breakdown, and prioritized risk findings across Jira issues, blocker chains, PR/CI signals, and Confluence runbooks.',
    inputSchema: {
      type: 'object',
      properties: {
        projectKey: { type: 'string', description: 'Jira project key (e.g., ENG)' },
        releaseVersion: { type: 'string', description: 'Optional Jira fixVersion (e.g., v2.4.0)' },
        sprintName: { type: 'string', description: 'Optional Jira sprint name' },
        runbookPageId: { type: 'string', description: 'Optional Confluence runbook page ID' },
        plannedReleaseDate: {
          type: 'string',
          description: 'Optional ISO-8601 planned release timestamp',
        },
      },
      required: ['projectKey'],
    },
  },
  {
    name: 'analyze_blocker_chain',
    description:
      'Traverse Jira blocks/is_blocked_by links to detect deep blocker chains, circular dependencies, and unscoped external blockers.',
    inputSchema: {
      type: 'object',
      properties: {
        projectKey: { type: 'string', description: 'Jira project key (e.g., ENG)' },
        rootIssueKey: { type: 'string', description: 'Optional root Jira issue key to trace' },
      },
      required: ['projectKey'],
    },
  },
  {
    name: 'audit_confluence_runbook',
    description:
      'Audit a Confluence deployment runbook for rollback plan, feature flags/kill switch, monitoring/alerts, on-call owner, DB migration safety, and freshness.',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'string', description: 'Confluence page ID' },
        maxStaleDays: { type: 'number', description: 'Maximum allowed age in days (default 90)' },
      },
      required: ['pageId'],
    },
  },
  {
    name: 'draft_release_notes',
    description:
      'Generate stakeholder-ready Confluence release notes (Markdown + Confluence Storage Format XHTML) and optionally publish a draft page.',
    inputSchema: {
      type: 'object',
      properties: {
        projectKey: { type: 'string', description: 'Jira project key (e.g., ENG)' },
        releaseVersion: { type: 'string', description: 'Release version name (e.g., v2.4.0)' },
        spaceKey: { type: 'string', description: 'Confluence space key when publishing a draft' },
        publishToConfluence: { type: 'boolean', description: 'Set true to create a Confluence draft' },
      },
      required: ['projectKey', 'releaseVersion'],
    },
  },
] as const;

export async function handleMcpRequest(
  req: JsonRpcRequest,
  provider: AtlassianDataProvider,
  now?: Date,
): Promise<JsonRpcResponse | null> {
  const id = req.id ?? null;

  if (req.method === 'notifications/initialized') {
    return null;
  }

  if (req.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: 'releaseguard-rovo-mcp',
          version: '1.0.0',
        },
      },
    };
  }

  if (req.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: RELEASEGUARD_MCP_TOOLS,
      },
    };
  }

  if (req.method === 'tools/call') {
    const params = req.params ?? {};
    const toolName = String(params.name ?? '');
    const args = (params.arguments ?? {}) as Record<string, unknown>;

    try {
      let data: unknown;
      let textSummary = '';

      switch (toolName) {
        case 'assess_release_readiness': {
          const res = await assessReleaseReadinessAction(
            {
              projectKey: String(args.projectKey ?? ''),
              releaseVersion: args.releaseVersion ? String(args.releaseVersion) : undefined,
              sprintName: args.sprintName ? String(args.sprintName) : undefined,
              runbookPageId: args.runbookPageId ? String(args.runbookPageId) : undefined,
              plannedReleaseDate: args.plannedReleaseDate
                ? String(args.plannedReleaseDate)
                : undefined,
            },
            provider,
            now,
          );
          data = { score: res.score, grade: res.grade, verdict: res.verdict };
          textSummary = res.summary;
          break;
        }
        case 'analyze_blocker_chain': {
          const res = await analyzeBlockerChainAction(
            {
              projectKey: String(args.projectKey ?? ''),
              rootIssueKey: args.rootIssueKey ? String(args.rootIssueKey) : undefined,
            },
            provider,
          );
          data = {
            totalBlockedIssues: res.totalBlockedIssues,
            cycleCount: res.cycleCount,
            maxChainDepth: res.maxChainDepth,
          };
          textSummary = res.report;
          break;
        }
        case 'audit_confluence_runbook': {
          const res = await auditConfluenceRunbookAction(
            {
              pageId: String(args.pageId ?? ''),
              maxStaleDays:
                typeof args.maxStaleDays === 'number' ? args.maxStaleDays : undefined,
            },
            provider,
            now,
          );
          data = {
            runbookScore: res.runbookScore,
            hasRollbackPlan: res.hasRollbackPlan,
            isStale: res.isStale,
          };
          textSummary = res.auditSummary;
          break;
        }
        case 'draft_release_notes': {
          const res = await draftReleaseNotesAction(
            {
              projectKey: String(args.projectKey ?? ''),
              releaseVersion: String(args.releaseVersion ?? ''),
              spaceKey: args.spaceKey ? String(args.spaceKey) : undefined,
              publishToConfluence: Boolean(args.publishToConfluence),
            },
            provider,
            now,
          );
          data = {
            title: res.title,
            verdict: res.verdict,
            readinessScore: res.readinessScore,
            publishedPageUrl: res.publishedPageUrl,
          };
          textSummary = res.markdown;
          break;
        }
        default:
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32601,
              message: `Unknown MCP tool: ${toolName}`,
            },
          };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: textSummary }],
          structuredContent: data,
          isError: false,
        },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: `Tool error: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
          isError: true,
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: {
      code: -32601,
      message: `Method not found: ${req.method}`,
    },
  };
}

export function startStdioMcpServer(provider: AtlassianDataProvider = new DemoAtlassianProvider()) {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed) as JsonRpcRequest;
      const resp = await handleMcpRequest(req, provider);
      if (resp) {
        process.stdout.write(`${JSON.stringify(resp)}\n`);
      }
    } catch (err) {
      const errorResp: JsonRpcResponse = {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32700,
          message: `Parse error: ${err instanceof Error ? err.message : String(err)}`,
        },
      };
      process.stdout.write(`${JSON.stringify(errorResp)}\n`);
    }
  });
}

const isDirectExecution =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectExecution) {
  startStdioMcpServer(new DemoAtlassianProvider());
}
