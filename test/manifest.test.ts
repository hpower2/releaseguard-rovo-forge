import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import yaml from 'js-yaml';
import * as indexExports from '../src/index.js';

interface ForgeManifest {
  app: {
    id: string;
    runtime: { name: string };
    rovo?: {
      tag: string;
      description: string;
      keywords: string[];
    };
  };
  modules: {
    'rovo:agent'?: Array<{ key: string; name: string; actions: string[]; prompt: string }>;
    'rovo:mcp'?: Array<{ key: string; name: string; tools: string[] }>;
    action?: Array<{
      key: string;
      function: string;
      actionVerb: string;
      inputs: Record<string, unknown>;
      outputs: Record<string, unknown>;
    }>;
    'jira:issuePanel'?: Array<{
      key: string;
      resource: string;
      resolver: { function: string };
      render: string;
    }>;
    trigger?: Array<{ key: string; function: string; events: string[] }>;
    function?: Array<{ key: string; handler: string }>;
  };
  resources?: Array<{ key: string; path: string }>;
  permissions?: { scopes?: string[] };
}

describe('Atlassian Forge manifest.yml Structural Validation', () => {
  const manifestPath = path.resolve(process.cwd(), 'manifest.yml');
  const rawYaml = fs.readFileSync(manifestPath, 'utf8');
  const manifest = yaml.load(rawYaml) as ForgeManifest;

  it('declares nodejs22.x runtime and valid app.rovo metadata constraints', () => {
    assert.equal(manifest.app.runtime.name, 'nodejs22.x');
    assert.ok(manifest.app.rovo, 'app.rovo metadata block is required for rovo:mcp');
    assert.ok(
      manifest.app.rovo.tag.length > 0 && manifest.app.rovo.tag.length <= 8,
      'app.rovo.tag must be 1..8 characters',
    );
    assert.ok(
      manifest.app.rovo.description.length > 0 && manifest.app.rovo.description.length <= 100,
      'app.rovo.description must be <= 100 characters',
    );
    assert.ok(Array.isArray(manifest.app.rovo.keywords) && manifest.app.rovo.keywords.length > 0);
  });

  it('defines rovo:agent, rovo:mcp, jira:issuePanel, and trigger modules', () => {
    assert.equal(manifest.modules['rovo:agent']?.length, 1);
    assert.equal(manifest.modules['rovo:mcp']?.length, 1);
    assert.equal(manifest.modules['jira:issuePanel']?.length, 1);
    assert.equal(manifest.modules.trigger?.length, 1);
  });

  it('ensures every rovo:agent action and rovo:mcp tool maps to a valid action and exported handler', () => {
    const actionKeys = new Set((manifest.modules.action ?? []).map((a) => a.key));
    const functionMap = new Map(
      (manifest.modules.function ?? []).map((fn) => [fn.key, fn.handler]),
    );

    for (const agent of manifest.modules['rovo:agent'] ?? []) {
      for (const actionKey of agent.actions) {
        assert.ok(actionKeys.has(actionKey), `rovo:agent action "${actionKey}" missing in modules.action`);
      }
    }

    for (const mcp of manifest.modules['rovo:mcp'] ?? []) {
      for (const toolKey of mcp.tools) {
        assert.ok(actionKeys.has(toolKey), `rovo:mcp tool "${toolKey}" missing in modules.action`);
      }
    }

    for (const action of manifest.modules.action ?? []) {
      const handlerRef = functionMap.get(action.function);
      assert.ok(handlerRef, `Function "${action.function}" referenced by action "${action.key}" not found`);
      const [, exportName] = handlerRef.split('.');
      assert.ok(
        exportName in indexExports,
        `Handler export "${exportName}" missing from src/index.ts`,
      );
    }

    for (const fn of manifest.modules.function ?? []) {
      const [, exportName] = fn.handler.split('.');
      assert.ok(
        exportName in indexExports,
        `Function export "${exportName}" missing from src/index.ts`,
      );
    }
  });

  it('declares existing resource paths and required Jira + Confluence scopes', () => {
    for (const res of manifest.resources ?? []) {
      const fullPath = path.resolve(process.cwd(), res.path);
      assert.ok(fs.existsSync(fullPath), `Resource file missing: ${res.path}`);
    }

    const scopes = new Set(manifest.permissions?.scopes ?? []);
    assert.ok(scopes.has('read:jira-work'));
    assert.ok(scopes.has('write:jira-work'));
    assert.ok(scopes.has('read:confluence-content.all'));
    assert.ok(scopes.has('write:confluence-content'));
  });
});
