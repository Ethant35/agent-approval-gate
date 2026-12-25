# Unreleased

- Fix Disconnect and gateway start after a long Codex session. The process record kept every finished command and refused more than 128 entries or one command line over 4,096 characters. It now drops finished processes and stores a digest of a long command. Exit after many commands is also faster.
- Fix approved HTTP actions to host names. They failed with `ERR_INVALID_IP_ADDRESS`; only IP-address URLs worked. The request still connects only to the address that was checked.
- Post macOS notifications for requests that wait for approval: agent, workspace folder and a sanitized summary only. Clicking one opens that request in the dashboard. Notifications are withdrawn when the request leaves the pending state or the gateway stops. New human-only API: `GET /v1/notifications/pending`.
- Dashboard `#request-<id>` links open, reveal and focus that request.

# 2.2.1

- Keep approval headings, close controls and long paths readable in short windows.
- Distinguish the dashboard connection from the Codex connection and clarify saved-policy behavior.
- Preserve isolated test state when choosing a workspace; correct the singular audit count and operation guide.
- Open the workspace chooser as a window sheet. The previous modal chooser held accessibility presses (VoiceOver, UI automation) open until it closed.
- Tell agents in the MCP tool schema that a filesystem `resourceScope` must equal `parameters.path`. A live Codex session was denied after sending the workspace folder. Policy behavior is unchanged; the MCP server now reports 2.2.1.
- Package the merged repairs. Qualification status: docs/release-2.2.1.md.

# 2.2.0

- Add Start Codex, scoped session credentials, MCP handshake status, disconnect and revocation. Keep all configuration local to the invocation.
- Add basic workspace policy editing with concurrent-change protection and preserve advanced rules.
- Rehearse draft policies against recent requests or a sample file action without saving, approving or executing.
- Retain cleanup handles when private launch artifacts cannot be removed; allow cleanup to be retried.
- Add standard application/edit menus, keep workspace selection after Stop, and verify visible window-close shutdown.
- Simplify tutorial and workspace controls; retain launch errors across status polls.
- Update Zod to4.6.7 for GHSA-mrhx-c7xc-m3w5 and qualify existing schema/MCP behavior.
- Add explicit local verification journeys and real 2.1 desktop update coverage. See READINESS.md for exact qualification and distribution status.

# 2.1.0

- Add a macOS arm64 launcher with a bundled runtime, workspace selection and separate saved policies/history.
- Add an isolated real approval tutorial and direct native operator-session setup.
- Show exact action parameters and clearer lifecycle states; preserve manual CLI/browser use.
- Use process-lifetime desktop operator tokens and clear sessions when the child stops.
- Add cold backups on version changes, guarded downgrade and tested old-CLI restore.

The arm64 app and DMG are signed, notarized and locally qualified. See READINESS.md for exact platform, tests and limits.

# Changelog

Author: Ethan

## 2.0.0

Requires macOS arm64 and Node >=24.22.1 <25. Large request/audit lists now use cursor pages; external clients must follow `X-AAG-Next-Cursor`. CLI exports follow every page. These runtime and API compatibility changes require a major version.

- Recovers after ordinary abrupt process loss with a kernel-held state lease. Interrupted executions are recorded as failed and never retried automatically.
- Adds cold backup/restore into fresh private directories, bounded health diagnostics and fail-closed storage recovery.
- Bounds active requests, preparation, execution, history responses and main database size. Dashboard summaries and on-demand details reduce history polling cost.
- Fixes native byte-limit/unknown-operation handling and false fingerprint invalidation after unrelated directory creation.
- Adds skippable/replayable setup, credential recovery, keyboard-contained approval dialogs, narrow layouts and accessibility checks.
- Preserves old state, costs and audit records. Old pending fingerprints require explicit resubmission. Rollback uses a pre-upgrade backup; see docs/backup-recovery.md and ADR0001.

Qualification scope and residual limitations are in READINESS.md, SECURITY.md and docs/semgrep-readiness.md. Historical1.0.1 evidence remains unchanged.
