# Handoff — Agent Approval Gate

Author: Ethan. Updated December 7, 2026. Earlier handoff history is in git.

## Current state

- **Released:** v2.2.1, published 2026-12-07T07:59:25Z, tag `v2.2.1` at `f570a84`. Signed (Developer ID), app and DMG notarized and stapled. The public, unauthenticated download matches SHA256SUMS; the downloaded, quarantined app passes Gatekeeper and its self-test. Evidence: `evidence/release-2.2.1/published/release.json`.
- **Merged:** PR #11 (codex/release-2.2.1) into `main`.
- **2.2.1 fixes beyond the October candidate:** the workspace chooser is a window sheet (the modal chooser held accessibility presses open; this caused the October automation timeouts), and the MCP `aag_submit` schema states that a filesystem `resourceScope` must equal `parameters.path`.
- **Native and live acceptance:** `evidence/release-2.2.1/native-2026-12-06/REPORT.md`. A live Codex session (gpt-6.2-sol medium, Ethan's default) was approved in the native app and wrote the exact file.

## Known limits

- Native short-window resizing was not automated (tool limitation); only browser viewport tests cover it.
- The app's Start Codex uses the global Codex model; it has no model setting.
- T3 computer use cannot control Terminal; live prompts were sent with AppleScript to the Codex tab only.

## Next work (Ethan, December 6)

Each item gets its own branch and PR, with Ethan as author:

1. macOS notifications for pending approvals: agent, action summary and workspace; clicking opens the request; never secrets or full file contents.
2. Approve or deny from the notification with the dashboard's one-time capability and authorization checks; consequential actions still require the full detail view.
3. "Always allow this exact action": a narrow policy rule, rehearsed first, saved only on explicit confirmation.

## Rules

Commit and push as you go. Do not stage the untracked " 2" duplicate files. GitHub Actions stays disabled. Do not change global Codex configuration. Foreground use and live sessions need Ethan's explicit, scoped permission each time.
