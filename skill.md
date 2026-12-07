---
name: releaseguard-rovo
description: Evaluate Jira & Confluence release readiness, analyze blocker dependency chains/cycles, audit Confluence deployment runbooks for rollback plans, and draft stakeholder-ready release notes via ReleaseGuard MCP.
---

# ReleaseGuard Rovo MCP Skill

Use this skill whenever an engineer, release captain, or product manager asks:
- "Are we ready to ship release `<version>`?"
- "What blockers or circular dependencies exist in project `<KEY>`?"
- "Does our Confluence runbook have a rollback plan?"
- "Draft release notes and a risk brief for `<version>`."

## Available MCP Tools

1. **`assess_release_readiness`**
   - Inputs: `projectKey` (required), `releaseVersion`, `sprintName`, `runbookPageId`, `plannedReleaseDate`
   - Returns: Deterministic `0–100` score, grade (`A–F`), verdict (`GO` / `CONDITIONAL_GO` / `NO_GO`), 5-pillar breakdown, and prioritized remediation steps.

2. **`analyze_blocker_chain`**
   - Inputs: `projectKey` (required), `rootIssueKey`
   - Returns: Total blocked issues, DFS cycle count, max dependency depth, and unscoped external blockers.

3. **`audit_confluence_runbook`**
   - Inputs: `pageId` (required), `maxStaleDays` (default `90`)
   - Returns: Runbook score (`0–100`), rollback plan verification, staleness status, and missing safety sections.

4. **`draft_release_notes`**
   - Inputs: `projectKey` (required), `releaseVersion` (required), `spaceKey`, `publishToConfluence`
   - Returns: Stakeholder-ready Markdown + Confluence Storage Format XHTML, and published draft URL if requested.

## Recommended Workflow

1. Call `assess_release_readiness` first to get the holistic score and verdict.
2. If `blocker_graph` is `WARN` or `FAIL`, call `analyze_blocker_chain` to inspect exact paths and cycles.
3. If `runbook_readiness` is `WARN` or `FAIL`, call `audit_confluence_runbook` to surface missing safety gates.
4. Once risks are understood (or cleared), call `draft_release_notes` to produce the stakeholder brief.
