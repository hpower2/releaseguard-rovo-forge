# ReleaseGuard Rovo

> **Autonomous Jira + Confluence Release-Readiness & Incident-Risk Rovo Agent + MCP Server**  
> Built on **Atlassian Forge (`nodejs22.x`)** for **Atlassian Codegeist 2026** (*Build with context. Ship with confidence*).

[![Atlassian Forge](https://img.shields.io/badge/Atlassian-Forge%20nodejs22.x-0052CC?logo=atlassian)](https://developer.atlassian.com/platform/forge/)
[![Rovo Agent + MCP](https://img.shields.io/badge/Rovo-Agent%20%2B%20MCP-6554C0)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript)](https://www.typescriptlang.org/)
[![Tests](https://img.shields.io/badge/Tests-23%2F23%20Passing-2EA043)](#testing)

---

## Why ReleaseGuard Rovo?

Engineering teams ship regressions not because they lack tools, but because **release context is fragmented** across Jira sprints, multi-hop issue blocker links, CI/PR labels, and stale Confluence deployment runbooks.

**ReleaseGuard Rovo** unifies that context into a single autonomous Forge app that runs natively inside **Rovo Chat**, **Jira Issue Panels**, **Jira Issue Triggers**, and **Model Context Protocol (MCP)** clients (Claude Desktop, Cursor, Antigravity, Rovo Studio).

### Core Capabilities

1. **Deterministic 0–100 Release Readiness Scoring (`assess-release-readiness`)**
   Evaluates 5 weighted pillars to compute a transparent score, letter grade (`A–F`), and `GO` / `CONDITIONAL_GO` / `NO_GO` verdict:
   - **Sprint Completion & Defects (25 pts):** Completion ratio + open `High`/`Highest` Bugs & Incidents.
   - **Blocker Dependency Graph (25 pts):** Multi-hop DFS traversal of `blocks` / `is_blocked_by` links, cycle detection, and unscoped external blockers.
   - **PR & CI/CD Verification (20 pts):** Flags failing CI pipelines and unmerged / changes-requested PRs.
   - **Confluence Runbook & Rollback Readiness (20 pts):** Audits linked Confluence runbooks for Rollback Plan, Monitoring & Alerts, On-Call Owner, Feature Flags / Kill Switch, DB Migration Safety, and staleness (>90 days).
   - **Incident & Change Risk Signals (10 pts):** Detects high-risk change labels (`breaking-change`, `db-migration`, `auth`, `payments`, `security`) and Friday afternoon / weekend UTC deploy windows.
2. **Blocker Chain & Cycle Detector (`analyze-blocker-chain`)**
   Builds a directed blocker graph from Jira issue links to surface circular dependencies (`A -> B -> A`), maximum chain depth, and external blockers outside the release scope.
3. **Confluence Runbook Auditor (`audit-confluence-runbook`)**
   Inspects Confluence storage content and version timestamps to verify mandatory production safety gates before cutover.
4. **Auto-Draft Confluence Release Notes (`draft-release-notes`)**
   Generates stakeholder-ready Markdown + **Confluence Storage Format XHTML** (with native `info` and `status` macros) and optionally publishes a draft page directly into Confluence.
5. **Autonomous Jira Trigger (`releaseguard-issue-trigger`)**
   Listens to `avi:jira:updated:issue` and `avi:jira:created:issue`; when a high-risk issue attached to a release triggers `NO_GO`, ReleaseGuard posts an actionable alert comment on the issue automatically.
6. **Native Jira Issue Panel (`jira:issuePanel` UI Kit 2)**
   Embeds a live Readiness Score badge, Go/No-Go lozenge, pillar breakdown, top findings, and one-click **Draft Confluence Release Notes** button directly on every Jira issue.
7. **Atlassian Rovo MCP (`rovo:mcp`) + Companion Stdio MCP Bridge**
   Exposes all 4 tools natively via Forge `rovo:mcp` (with `app.rovo` metadata + [`skill.md`](./skill.md)) AND includes a zero-dependency companion JSON-RPC 2.0 stdio MCP server (`src/mcpServer.ts`) for local AI IDE clients.

---

## Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                     Atlassian Cloud (Jira + Confluence)                 │
│  ┌──────────────┐  ┌────────────────┐  ┌──────────────┐  ┌───────────┐  │
│  │  Rovo Agent  │  │  rovo:mcp Hub  │  │  Jira Issue  │  │   Jira    │  │
│  │ (Chat & UI)  │  │ (MCP Clients)  │  │ Panel (UIK2) │  │  Trigger  │  │
│  └──────┬───────┘  └───────┬────────┘  └──────┬───────┘  └─────┬─────┘  │
└─────────┼──────────────────┼──────────────────┼────────────────┼────────┘
          └──────────────────┴────────┬─────────┴────────────────┘
                                      ▼
                    ┌───────────────────────────────────┐
                    │   Atlassian Forge (nodejs22.x)    │
                    │  src/index.ts + src/rovoActions.ts│
                    └─────────────────┬─────────────────┘
                                      ▼
                    ┌───────────────────────────────────┐
                    │   Deterministic Scoring Engine    │
                    │         src/analyzer.ts           │
                    │ • 5-Pillar Readiness Scorer       │
                    │ • DFS Blocker Cycle/Chain Graph   │
                    │ • Runbook Safety & Staleness Audit│
                    │ • Confluence XHTML + MD Drafter   │
                    └─────────────────┬─────────────────┘
                                      ▼
          ┌───────────────────────────┴───────────────────────────┐
          ▼                                                       ▼
┌───────────────────────┐                               ┌───────────────────────┐
│  @forge/api REST v3   │                               │  Companion Stdio MCP  │
│  Jira & Confluence    │                               │   src/mcpServer.ts    │
│   (src/jiraClient.ts) │                               │ (Claude/Cursor/AGY)   │
└───────────────────────┘                               └───────────────────────┘
```

---

## 1-Minute Forge Deploy & Install

### Prerequisites
- Node.js `>= 22.x`
- Atlassian Forge CLI: `npm install -g @forge/cli`
- An Atlassian Cloud developer site (free at [go.atlassian.com/cloud-dev](https://go.atlassian.com/cloud-dev))

### Commands

```bash
# 1. Clone & install
git clone https://github.com/hpower2/releaseguard-rovo-forge.git
cd releaseguard-rovo-forge
npm install

# 2. Verify TypeScript build & unit tests (23/23 passing)
npm test

# 3. Authenticate with Atlassian Forge
forge login

# 4. Register your unique Forge App ID in manifest.yml
forge register

# 5. Deploy to Atlassian Forge cloud
forge deploy

# 6. Install into Jira & Confluence on your site
forge install --product jira
forge install --product confluence
```

Once installed:
- Open any Jira issue in a release to view the **ReleaseGuard Readiness** panel.
- Open **Rovo Chat** and invoke **ReleaseGuard Rovo** with any starter prompt (e.g. *"Assess release readiness for project ENG release v2.4.0"*).
- Connect external MCP clients to the app's `rovo:mcp` endpoint or run the local demo MCP bridge below.

---

## Local Companion MCP Bridge (Demo Mode)

Test the full JSON-RPC 2.0 MCP server locally with zero Atlassian credentials:

```bash
npm run build
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"assess_release_readiness","arguments":{"projectKey":"ENG","releaseVersion":"v2.4.0"}}}\n' | node dist/src/mcpServer.js --demo
```

See [`skill.md`](./skill.md) for drop-in agent instructions for Claude Desktop, Cursor, and Antigravity.

---

## Testing

The repository uses Node.js 22's built-in test runner (`node --test`) with zero external test framework overhead:

```bash
npm test
```

Test suites (`23/23` passing):
- `test/analyzer.test.ts` — 5-pillar scoring, Go/Conditional/No-Go verdicts, DFS blocker cycles, multi-hop chains, unscoped external blockers, runbook rollback/staleness audits, Friday deploy risk, Confluence XHTML + Markdown generation.
- `test/rovoActions.test.ts` — All 4 Rovo agent actions, autonomous Jira trigger alert gating, and Jira Issue Panel resolver.
- `test/mcpServer.test.ts` — MCP JSON-RPC 2.0 `initialize`, `tools/list`, all 4 `tools/call` handlers, and `-32601` error handling.
- `test/manifest.test.ts` — Validates `manifest.yml` against Forge `nodejs22.x`, `app.rovo` constraints, module wiring, exported handlers in `src/index.ts`, resource files, and scopes.

---

## License

MIT — see [LICENSE](./LICENSE).
