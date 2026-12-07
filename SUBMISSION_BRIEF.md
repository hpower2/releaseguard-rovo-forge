# Devpost Submission Brief — Atlassian Codegeist 2026

> **Ready-to-paste submission copy** for [Atlassian Codegeist 2026](https://codegeist2026.devpost.com/) (`$120,000` prize pool · Deadline: **December 22, 2026, 12:00 PM PST**).

---

## 1. Project Metadata

- **Project Name:** ReleaseGuard Rovo
- **Tagline (<= 60 chars):** Autonomous Jira & Confluence release-readiness Rovo agent
- **Primary Category Track:** **Apps for Software Teams** (`$15,000` 1st / `$8,000` 2nd / `$5,000` 3rd)
- **Target Stackable Bonus Prizes (`$1,500` each):**
  1. **Best Agents** — Implements `rovo:agent` + 4 structured `action` modules with full input/output schemas
  2. **Best App with Atlassian MCP** — Implements `rovo:mcp` + required `app.rovo` metadata + open-source `skill.md` + companion JSON-RPC 2.0 stdio MCP bridge
- **Repository URL:** `https://github.com/hpower2/releaseguard-rovo-forge`
- **Built With:** `atlassian-forge`, `rovo`, `rovo-agent`, `rovo-mcp`, `mcp`, `jira`, `confluence`, `typescript`, `react`, `ui-kit-2`, `nodejs22`

---

## 2. Inspiration (Paste into Devpost "About the Project")

Every software engineering team has lived through the "Friday release scramble": Jira tickets look mostly green, someone asks in chat *"Are we good to ship v2.4.0?"*, and 20 minutes after deployment an incident fires because a transitive blocker ticket from another team wasn't merged, a CI check was red, and the Confluence runbook hadn't been updated in six months—with no rollback command documented.

The data to prevent these incidents already exists inside **Jira** and **Confluence**, but it is scattered across sprints, issue link graphs, labels, and wiki pages. We built **ReleaseGuard Rovo** to turn Atlassian's connected context into an autonomous, deterministic release gatekeeper that helps software teams **build with context and ship with confidence**.

---

## 3. What It Does

**ReleaseGuard Rovo** is a serverless **Atlassian Forge (`nodejs22.x`)** app combining a **Rovo Agent (`rovo:agent`)**, an **Atlassian MCP Server (`rovo:mcp`)**, a **UI Kit 2 Jira Issue Panel (`jira:issuePanel`)**, and an **Autonomous Jira Trigger (`trigger`)**.

1. **Deterministic 0–100 Release Readiness Score (`assess-release-readiness`):**
   Evaluates 5 weighted engineering pillars to produce a score (`0–100`), grade (`A–F`), and `GO` / `CONDITIONAL_GO` / `NO_GO` verdict:
   - *Sprint Completion & Defects (25 pts)* — completion ratio + open `High`/`Highest` bugs & incidents
   - *Blocker Dependency Graph (25 pts)* — DFS traversal of `blocks` / `is_blocked_by` links, cycle detection, and unscoped external blockers
   - *PR & CI/CD Verification (20 pts)* — failing CI builds and unmerged / changes-requested PRs
   - *Confluence Runbook & Rollback Readiness (20 pts)* — verifies Rollback Plan, Monitoring & Alerts, On-Call Owner, Feature Flags / Kill Switch, DB Migration Safety, and staleness (>90 days)
   - *Incident & Change Risk Signals (10 pts)* — flags high-risk labels (`breaking-change`, `db-migration`, `payments`, `auth`, `security`) and risky Friday afternoon / weekend UTC release windows
2. **Blocker Chain & Cycle Analysis (`analyze-blocker-chain`):**
   Detects circular dependencies (`A -> B -> A`), longest unresolved chains, and external blockers outside the release version.
3. **Confluence Runbook Safety Audit (`audit-confluence-runbook`):**
   Parses Confluence storage XHTML and page metadata to catch missing rollback plans and stale runbooks before production cutover.
4. **Auto-Draft Confluence Release Notes (`draft-release-notes`):**
   Synthesizes Jira issues, readiness scores, and risk findings into stakeholder-ready Markdown + **Confluence Storage Format XHTML** (with native `info` and `status` macros) and optionally publishes a draft page directly into Confluence.
5. **Autonomous Risk Alerts (`trigger`) & Native Jira Panel (`jira:issuePanel`):**
   Automatically evaluates release risk on `avi:jira:updated:issue` / `avi:jira:created:issue` and posts a concise alert comment if a release flips to `NO_GO`, while surfacing live scorecards and one-click release notes drafting inside every Jira issue.
6. **Atlassian MCP (`rovo:mcp`) + `skill.md` + Companion Stdio Bridge:**
   Exposes all 4 tools to Rovo Studio and external MCP clients (Claude Desktop, Cursor, Antigravity) with a ready-to-use `skill.md` playbook.

---

## 4. How We Built It

- **Platform:** Atlassian Forge (`nodejs22.x`) with `manifest.yml` declaring `rovo:agent`, `rovo:mcp`, `action`, `jira:issuePanel` (`render: native`), `trigger`, and least-privilege Jira + Confluence scopes.
- **Pure Deterministic Core (`src/analyzer.ts`):** All risk scoring, DFS blocker graph cycle detection, runbook auditing, and Confluence Storage Format XHTML drafting are implemented as pure, deterministic TypeScript functions—zero LLM hallucination in the Go/No-Go math, while Rovo handles natural-language orchestration and remediation coaching.
- **Clean Provider Architecture (`src/jiraClient.ts`):** `@forge/api` v8 (`api.asApp().requestJira` / `requestConfluence`) is abstracted behind `AtlassianDataProvider`, enabling both live Atlassian Cloud execution and an offline deterministic `DemoAtlassianProvider` for instant MCP testing and 100% reproducible unit tests.
- **UI Kit 2 Frontend (`src/frontend/index.tsx`):** Built with `@forge/react` v12 and `@forge/bridge` v7 using native Forge components (`Badge`, `Lozenge`, `SectionMessage`, `Stack`, `Inline`, `Button`).
- **Verification (`test/*.test.ts`):** 23 automated unit tests using Node 22's built-in `node --test` covering all 4 Rovo actions, blocker cycles, runbook audits, trigger gating, MCP JSON-RPC 2.0 protocol compliance, and `manifest.yml` schema/export integrity — **23/23 passing (100%)**.

---

## 5. Challenges & What We Learned

- **Avoiding LLM Non-Determinism in Release Gates:** Engineering leads cannot trust a release verdict that fluctuates across prompts. Separating deterministic graph/scoring logic (`src/analyzer.ts`) from conversational orchestration (`rovo:agent` + `rovo:mcp`) gave us the best of both worlds: auditable math + natural-language actionability.
- **Forge `rovo:mcp` Metadata & Module Alignment:** Ensuring `app.rovo` metadata (`tag <= 8 chars`, `description <= 100 chars`), `rovo:agent` actions, `rovo:mcp` tools, and `src/index.ts` exports stay permanently in sync led us to write an automated `manifest.test.ts` validator that catches drift in CI before `forge deploy`.

---

## 6. 3-Minute YouTube Demo Video Script (Under 5-Min Limit)

1. **[0:00–0:30] The Problem:** Show a messy release (`ENG v2.4.0`) with an open Highest bug, failing CI, multi-hop blocker to `PLAT-88`, and a Confluence runbook missing a rollback plan.
2. **[0:30–1:15] Jira Issue Panel (UI Kit 2):** Open `ENG-101` in Jira. Show the **ReleaseGuard Readiness** panel immediately displaying `32/100 (F)` · `NO_GO`, the 5-pillar breakdown, and prioritized findings.
3. **[1:15–2:00] Rovo Agent in Action:** Open Rovo Chat → select **ReleaseGuard Rovo** → ask *"Assess release readiness for ENG v2.4.0 and trace blocker chains"*. Show Rovo invoking `assess-release-readiness` and `analyze-blocker-chain` and returning concrete remediation steps.
4. **[2:00–2:35] Auto-Draft Confluence Release Notes + Trigger:** Click **Draft Confluence Release Notes** (or ask Rovo to publish a draft) and show the generated Confluence draft page with native Status/Info macros. Update a high-priority bug to show the autonomous trigger posting a ReleaseGuard alert comment.
5. **[2:35–3:00] Atlassian MCP (`rovo:mcp`) & Third-Party Client:** Show `manifest.yml`'s `rovo:mcp` module + `skill.md` and invoke `assess_release_readiness` from an external MCP client (Claude/Cursor/terminal demo). Close with `npm test` showing `23/23 passing`.

---

## 7. Judge Testing Instructions (Paste into Devpost "Testing Instructions")

1. Install the app on a Jira + Confluence Cloud developer site via the provided Forge installation link (or deploy from source with `npm install && forge register && forge deploy && forge install --product jira && forge install --product confluence`).
2. Open any Jira issue with a `fixVersion` to inspect the **ReleaseGuard Readiness** panel and click **Draft Confluence Release Notes**.
3. Open **Rovo Chat**, select **ReleaseGuard Rovo**, and run any of the 4 built-in conversation starters.
4. To verify the MCP server locally without credentials, clone the repo and run `npm test` (23/23 tests pass) or `npm run mcp:demo`.
