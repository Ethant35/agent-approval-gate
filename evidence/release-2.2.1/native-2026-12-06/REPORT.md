# 2.2.1 native acceptance and live check — December 6, 2026

Author: Ethan. Foreground use authorized by Ethan for one 30-minute block. Used 07:23:45–07:45:31 UTC (about 22 minutes). App: the rebuilt unsigned 2.2.1 candidate with isolated `--test-root` folders under the session scratchpad. Tool: T3 computer use (Codex Computer Use bridge). Ethan declined the independent AX probe (no Accessibility or Screen Recording grant), so the evidence below comes from the bridge, `sample(1)` stacks and gateway API read-backs.

## Folder-picker timeout: cause and fix

**Reproduced** on the unchanged candidate (`root`): Choose Workspace → Go To → Use Workspace. The bridge's next read timed out (`-10005 timeoutReached`), as on October 29.

**Stack during the confirm click** (`confirm-sample.txt.gz`): the AX press on *Use Workspace* ran inside a still-open AX press on *Choose Workspace*:

`_AXXMIGPerformAction → NSCell accessibilityPerformPress → NSButtonCell performClick: → LauncherApplication.chooseWorkspace → NSSavePanel runModal → _doModalLoop`

So `chooseWorkspace` ran a synchronous modal loop inside the accessibility action handler. The reply to that AX press was held until the chooser closed, which is far longer than any AX client's messaging timeout. VoiceOver presses go through the same path.

**Stack during the timed-out read** (`during-read-sample.txt.gz`): the app was not stuck. Its main thread received and answered the bridge's AX reads (`_XCopyAttributeValue → accessibilityWindowsAttribute`) in milliseconds. The lasting per-process timeout is therefore kept on the bridge's side, but it is triggered by the held AX press.

**Conclusion:** a product defect (a modal loop run inside a button action) that triggers a tool-side stuck state. Fixed in the product.

**First attempt, rejected:** deferring `runModal` with `DispatchQueue.main.async` (`root2`). The tool read succeeded, but `fixed-confirm-sample.txt.gz` shows `runModal` still nested under `accessibilityPerformPress`: `NSButtonCell performClick:` spins its own event loop, which drains the main queue before the press returns. It passed by timing, not by design.

**Shipped fix** (`root3`): the chooser is a window-attached sheet (`NSOpenPanel.beginSheetModal(for:)`). No nested modal loop exists. `sheet-confirm-sample.txt.gz` has zero `runModal` frames and no `chooseWorkspace` frame under an AX press. The first read after the sheet closed returned the full tree and a screenshot. Picker cycles in this build: 2 of 2 without a timeout.

## Native acceptance results (fixed build, `root3`)

| Check | Result |
| --- | --- |
| Gateway-only scope text, dashboard/Codex connection labels | Pass (visible in AX tree and screenshot) |
| Long-path approval: complete path, content, scope, expiry visible | Pass |
| Safe initial focus | Pass: focus on "Close confirmation" |
| Escape closes without acting; focus returns to Approve | Pass; request stayed PENDING |
| Approve → exact bytes written | Pass (`drive.py result`) |
| Reject → target absent, DENIED | Pass |
| Policy rehearsal: current approval vs draft deny, nothing saved or written | Pass (revision 1, no blocked path, no sample file) |
| Save → revision 2; real request to blocked path denied without write | Pass |
| Chooser sheet re-selects same workspace; revision 2 and all history retained; normal profile absent | Pass (`before-reselect.json` = `after-reselect.json` policy; 3/3 requests) |
| Stop Gateway → child exits, listener closed | Pass |
| Restart → revision 2 and 4 requests | Pass |
| Command-Q → app exit 0, no owned process, listener closed | Pass |
| Normal `~/Library/Application Support/Agent Approval Gate` unchanged | Pass (no entries newer than the session) |
| Short native window | **Not verified.** Bridge drag selected page text instead of resizing; coordinate clicks returned `noWindowsAvailable`. Covered only by browser viewport tests. |

## Live Codex check

Ethan approved one session (max 3 minutes, existing ChatGPT login, no global config changes). The app's Start Codex does not choose a model, so it uses the global default. Ethan chose to run with that default: **GPT-6.2-Sol, medium** (not GPT-6 Luna High as first approved).

- 07:32:47 UTC: Start Codex opened Terminal; `codex --no-daemon --cd <workspace>` with the gateway MCP server; handshake → status `connected`, agent `codex-cli`, scoped session id.
- The bridge is not allowed to control Terminal. After Ethan said to send the prompt myself, it was sent with AppleScript `do script`, targeted only at the tab whose tty belonged to the Codex process, then a Return.
- 07:43:58: Codex called `aag_submit`: write `live-check.txt`, content `native live check`. The gateway **denied** it: "Filesystem scope denied". Codex sent `resourceScope` = the workspace folder; policy requires it to equal `parameters.path`. Codex reported the denial back. No file was written.
- 07:44:37: Disconnect Codex → Codex process exited, status `disconnected`, per-session launch files removed.
- **Overrun:** the session was open about 12 minutes of wall-clock time, not 3. It sat connected and idle while waiting for Ethan's reply about Terminal input. Model work was 22 seconds.

**Live defect found and fixed:** `aag_submit` never told agents that a filesystem scope must equal the file path. The earlier live tests passed because their prompts supplied the exact action JSON. The MCP tool description and the `resourceScope` schema field now state the rule (`src/mcp.ts`); the core MCP test asserts both are exposed to clients. Policy behavior is unchanged. The MCP server also now reports version 2.2.1 instead of 2.2.0.

**Second live session (Ethan authorized one more, max 3 minutes, default model), final build from `f570a84`, isolated `root4`:**

- 07:51:58 UTC: Start Codex → handshake → `connected`.
- Same neutral prompt (it does not mention the scope rule). Sent by AppleScript to the Codex tab only, then Return.
- 07:53:03: Codex submitted `live-check.txt` with `resourceScope` equal to the file path → `PENDING_APPROVAL` (Default policy). The fixed tool guidance worked.
- Approved in the native dashboard's confirmation dialog → APPROVED → EXECUTING → COMPLETED at 07:53:15. File holds exactly the 17 bytes `native live check`. Codex reported the result.
- 07:53:39: Disconnect → Codex exited, `disconnected`, launch files removed. Session length 1 min 41 s. Command-Q: no owned process, listener closed. Terminal (opened by Start Codex) was closed after confirming its only tab was idle.
- The launcher binary of this build is byte-identical to the one used for the native checks above; the only app difference is `gateway/dist/mcp.js`.

## Not covered

- Independent AX probe (declined).
- Native short-window geometry (tool limitation).
