# 2.2.1 clean rebuild and folder-picker timeout investigation — December 6, 2026

Author: Ethan. Status: rebuild verified. **Update:** the timeout was reproduced and its cause proven in the authorized foreground pass; see ../native-2026-12-06/REPORT.md. The assessment below is the pre-reproduction reading and is superseded there.

## Clean rebuild

Source: `355916c` on `codex/release-2.2.1`. The unpublished product source is unchanged since the qualified candidate (`27b7e22`); later commits only add evidence and handoff text.

- Fresh `git clone` of the branch, so no untracked " 2" duplicates were included.
- Node 24.22.1 from nodejs.org. The archive SHA-256 `89c682…bc0a7` matches the official SHASUMS256 and the hash recorded for the October candidate.
- `npm ci` from the lockfile, which also ran `prepare` (native helper, `tsc`, Vite build).

| Check | Result | Log |
| --- | --- | --- |
| `npm ci` + build | pass | npm-ci.log |
| Type check | pass | check.log |
| Prettier | pass | format.log |
| Core tests (with legacy 1.0.1 / 2.0.0 / 2.1.0 upgrade fixtures) | 38/38 | core.log |
| Native boundary sanitizer/property checks | 1,243 checks, 1,200 mutations | native.log |
| Headless browser tests | 60/60 | e2e.log |
| Unsigned app assembly | pass | assembly.log |

`candidate-files.sha256` lists all 5,604 regular files in the rebuilt unsigned app. Compared with `../candidate-manifest.json`, 5,603 files are byte-identical to the October candidate. The only difference is the Swift launcher `Contents/MacOS/AgentApprovalGate`. The Command Line Tools were reinstalled in November (now 27.2.0, Swift 6.4.2), after the October build, so the launcher difference most likely comes from the toolchain. That is inferred, not proven. Because of it, this rebuilt app, not the October one, is the candidate for native acceptance and signing. The app was not launched during this step.

Without the untracked legacy fixtures, 3 upgrade tests fail by design ("Prepare the verified … archive"). They pass once the fixtures are present.

## Folder-picker timeout: what the record shows

Sources: the October 29 Codex thread activity, `../foreground/native-sample.txt`, and `native/main.swift`.

1. `chooseWorkspace` calls `NSOpenPanel.runModal()` from the button action. When it returns, `start()` stops the old session (clears and removes the old WKWebView, stops the old gateway), then starts a new gateway and installs a new WKWebView.
2. The automation bridge (`cua_repl`, Codex Computer Use) opened the panel and the Go To sheet normally. Each call took about 2 s.
3. The bridge's click on the panel's confirm button **took effect**: the panel closed, and a new gateway listened on a new port with the chosen workspace. The click call itself returned `-10005 timeoutReached` after 5.2 s.
4. Every later per-app bridge call for that process timed out at about 5 s. That includes `getAXState`, `getScreenshot`, and `getApp` by path and by bundle ID. The bridge's app list (`cua.getState`) still answered in 0.8 s.
5. A 1.7 s sample between those calls shows the app's main thread idle in `-[NSApplication run]` → `_DPSNextEvent` → `mach_msg`. It is not in a nested modal loop. The only other activity is WebKit releasing the retired WebContent process.
6. A fresh process of the same app was accessible right away.

## Assessment

- **No modal or run-loop state is left behind in the app.** `runModal` has returned, and the main thread is waiting for events in the normal loop.
- Window screenshots come from the window server, not the app's main thread. A per-app screenshot timing out at the same 5 s as AX calls fits stuck per-process state in the bridge better than an unresponsive app.
- The bridge also failed native resizes (`noWindowsAvailable`) earlier in the same session, before the picker was used.
- **Not proven.** No independent AX client queried the app while the bridge was timing out. So a WebContent-side AX stall, or an AppKit/AX interaction after `runModal`, is not excluded. No product code is changed on this evidence alone.

## Decisive reproduction (needs foreground permission)

`axprobe.swift` is an independent probe. Every second it reads the target process's AX window list, walks its AX tree (2 s messaging timeout), and captures its window with `screencapture -l`. Plan:

1. Launch the rebuilt app with an isolated `--test-root`.
2. Start `axprobe <pid> 120` in the background.
3. Repeat the picker flow with the T3 computer-use tool: Choose Workspace → Go To → path → confirm.
4. Compare the two:
   - If the probe stays fast while the tool times out, it is a **tool limitation**. Record it, and finish acceptance with the probe, keyboard input, and API read-backs.
   - If the probe also stalls or errors, it is a **product bug**. Fix it (first candidate: an asynchronous `beginSheetModal(for:)` panel, with the session restart deferred until after the panel ends), rebuild, and re-run.

The probe needs Accessibility and Screen Recording access for its host process. Neither is granted now (`AXIsProcessTrusted() == false`, `CGPreflightScreenCaptureAccess() == false`).
