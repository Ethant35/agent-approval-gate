# Handoff — Agent Approval Gate

Author: Ethan. Updated December 21, 2026. Earlier handoff history is in git.

## Current state

- **Released:** v2.2.1 (tag at `f570a84`), signed and notarized. Evidence: `evidence/release-2.2.1/published/release.json`. Nothing below is released.
- **Merged December 12:** PR #12, macOS notifications for pending approvals. There is no record of its on-screen check, so that check is still outstanding.
- **Draft, do not merge yet:** `codex/notification-actions`, approve or reject from a notification. Offline checks pass. It waits for the foreground checklist.
- **Draft, do not merge yet:** `codex/always-allow-rules`, stacked on the branch above: always allow one exact action, rehearsed first, saved only on explicit confirmation, revocable. Offline checks pass.

Use rebase merges, not squash. Merge the notification branch first. Then rebase the rules branch onto `main`, retarget its PR and merge it.


## Foreground checklist (needs Ethan's scoped permission)

Build the app from the rules branch, which contains all three features, and run it with a new `--test-root` folder. Submit requests through the local API with the agent token. No Codex or model is needed. Allowing notifications applies to bundle ID `com.ethan.agent-approval-gate`, so the installed app shares that setting.

PR #12, notifications:

1. macOS asks for notification permission when a workspace first starts, and not for the tutorial.
2. A pending write shows one banner: "Approval needed", agent · workspace folder, "Write file NAME". No contents, folder path or token appears in the banner or in Notification Center.
3. With the app behind another window, a click brings it forward and opens that exact request with its details. The request stays pending.
4. The notification goes away after a dashboard decision, after expiry, and after Stop Gateway.
5. After Restart Gateway, a click on an old notification (if one remains) shows the ended-session message and decides nothing.

Notification actions:

6. A read of `notes.txt` directly in the workspace shows Approve and Reject. Approve completes the read once and does not bring the app forward.
7. A write, a command, a read in a subfolder and a read of `.env` show Review and Reject, never Approve. Review opens the full details; the request stays pending.
8. Reject on a write leaves it DENIED and creates no file.
9. With the screen locked, Approve and Reject ask for authentication before they act.
10. Stop the gateway process (`kill -STOP`), select Approve, and wait 10 seconds: "Decision not confirmed" appears. Resume it; the app does not send the decision again.

Always-allow rules:

11. On a pending write, Always allow… opens a readable dialog in the native window with the exact action and the rehearsal. Escape saves nothing and returns focus.
12. Save, then submit the same action again: it runs with no notification. Change one character of the content: it asks.
13. Policy lists the rule and its exact action. After Stop and Restart Gateway the rule is still there. Revoke it: the same action asks again.

## Known limits

- Native short-window resizing is covered only by browser viewport tests.
- At phone width, the browser dashboard's top header is wider than the window. This is older than these branches.
- The v1.0.1 upgrade test can fail with "resource changed" if another process creates folders in the shared temp folder. The old v1.0.1 binary has that bug (fixed in 2.0.0). Run core tests with a private `TMPDIR`.
- Start Codex uses the global Codex model.
- `npm audit --audit-level=high` fails on `main`: two critical advisories: Vite below 6.4.6 (build tool, GHSA-p4f5-76q4-ffq7) and `cross-spawn` (runtime, through the MCP SDK; the advisories describe Windows only). The main checkout has an uncommitted Vite 6.4.6 edit of unknown origin; Ethan must decide on it. This blocks a release under CONSTRAINTS.md.

## Rules

One branch and PR per item, Ethan as author. Do not stage the untracked " 2" duplicate files. GitHub Actions stays disabled. Do not change global Codex configuration. Foreground use, live sessions and releases need Ethan's explicit permission.
