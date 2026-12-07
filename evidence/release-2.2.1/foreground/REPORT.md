# Foreground check checkpoint — stopped at Ethan’s request

Author: Ethan. October 29, 2026. This is a partial acceptance record, not release approval.

The exact unsigned 2.2.1 candidate was restored from Trash. All 5,604 regular-file hashes matched the saved candidate manifest. No product code changed during this foreground pass.

Observed in the actual native app:
- Gateway-only scope wording and distinct dashboard/Codex connection labels were visible.
- The long-path approval dialog showed its complete path, content, heading and close control at the default native size. Expanded exact parameters contained the expected complete JSON.
- Escape closed the dialog without execution. Return reopened it from the restored approval trigger; another Return closed it from the safe initial close action.
- Native confirmation approved the offline request; exact file bytes were verified. Native rejection left its target absent and the request DENIED.
- Native policy rehearsal showed current approval versus draft denial for the complete sample path. Read-back showed revision 1, no saved blocked path and no sample file before saving. Native Save produced revision 2; an actual request to the saved blocked path was denied without a write.
- The actual NSOpenPanel selected the same isolated workspace. A new gateway process retained revision 2 and all request history under the same test root. The matching normal Application Support profile remained absent. Before/after read-backs are saved here.

Limits and interruption:
- Native resize attempts returned computer-use noWindowsAvailable errors; smaller native window geometry remains unverified. Existing browser size checks remain separate.
- After the folder picker closed, repeated app AX/screenshot calls timed out. The gateway responded on its new port and a process sample showed the native main thread waiting in its event loop. This does not establish the cause or prove an OS/tool/product defect. The cause remains unresolved. The app was terminated with its owned gateway; a fresh isolated app reopened and was accessible.
- The live Codex session was NOT started. The one additional GPT-6 Luna High session authorization, capped at three minutes, remains unused. Earlier three sessions remain consumed. No global configuration was changed.
- Ethan then instructed no more testing, stop all work, write a handoff, close the app and clean artifacts. The fresh app was closed through Command-Q. Shutdown-only inspection found no process matching either owned native root or the release scratch directory. No further acceptance check ran.

No signing, notarization, PR merge or publication occurred. Draft PR #11 remains the last saved remote checkpoint; the production goal remains paused and incomplete. Resume only on a fresh user instruction. The foreground permission from this pass does not override the later stop.
