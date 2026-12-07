import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DemoAtlassianProvider } from '../src/jiraClient.js';
import {
  handleMcpRequest,
  MCP_PROTOCOL_VERSION,
  RELEASEGUARD_MCP_TOOLS,
} from '../src/mcpServer.js';

const FIXED_NOW = new Date('2026-12-07T12:00:00Z');

describe('ReleaseGuard MCP JSON-RPC 2.0 Server Bridge', () => {
  it('handles initialize handshake with server metadata and tool capabilities', async () => {
    const provider = new DemoAtlassianProvider();
    const res = await handleMcpRequest(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      provider,
      FIXED_NOW,
    );

    assert.ok(res);
    assert.equal(res.id, 1);
    const result = res.result as {
      protocolVersion: string;
      serverInfo: { name: string };
    };
    assert.equal(result.protocolVersion, MCP_PROTOCOL_VERSION);
    assert.equal(result.serverInfo.name, 'releaseguard-rovo-mcp');
  });

  it('lists all 4 ReleaseGuard MCP tools via tools/list', async () => {
    const provider = new DemoAtlassianProvider();
    const res = await handleMcpRequest(
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      provider,
      FIXED_NOW,
    );

    assert.ok(res);
    const result = res.result as { tools: typeof RELEASEGUARD_MCP_TOOLS };
    assert.equal(result.tools.length, 4);
    const names = result.tools.map((t) => t.name);
    assert.deepEqual(names, [
      'assess_release_readiness',
      'analyze_blocker_chain',
      'audit_confluence_runbook',
      'draft_release_notes',
    ]);
  });

  it('executes all 4 MCP tools via tools/call cleanly', async () => {
    const provider = new DemoAtlassianProvider();

    const readiness = await handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: 'assess_release_readiness',
          arguments: { projectKey: 'ENG', releaseVersion: 'v2.4.0' },
        },
      },
      provider,
      FIXED_NOW,
    );
    assert.equal((readiness?.result as { isError: boolean }).isError, false);

    const blockers = await handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'analyze_blocker_chain',
          arguments: { projectKey: 'ENG' },
        },
      },
      provider,
      FIXED_NOW,
    );
    assert.equal((blockers?.result as { isError: boolean }).isError, false);

    const runbook = await handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'audit_confluence_runbook',
          arguments: { pageId: '99001' },
        },
      },
      provider,
      FIXED_NOW,
    );
    assert.equal((runbook?.result as { isError: boolean }).isError, false);

    const notes = await handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 13,
        method: 'tools/call',
        params: {
          name: 'draft_release_notes',
          arguments: {
            projectKey: 'ENG',
            releaseVersion: 'v2.4.0',
            spaceKey: 'ENG',
            publishToConfluence: true,
          },
        },
      },
      provider,
      FIXED_NOW,
    );
    assert.equal((notes?.result as { isError: boolean }).isError, false);
  });

  it('returns JSON-RPC -32601 error for unknown tools and unknown methods', async () => {
    const provider = new DemoAtlassianProvider();

    const badTool = await handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 20,
        method: 'tools/call',
        params: { name: 'nonexistent_tool', arguments: {} },
      },
      provider,
    );
    assert.equal(badTool?.error?.code, -32601);

    const badMethod = await handleMcpRequest(
      { jsonrpc: '2.0', id: 21, method: 'unknown/method' },
      provider,
    );
    assert.equal(badMethod?.error?.code, -32601);
  });
});
