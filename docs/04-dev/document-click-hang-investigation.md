# Intermittent click / session-teardown hang — investigation

## Status

Investigated 2026-07-20 (systematic debugging) on the x64 QA host (172.16.10.37),
driven over RDP. **Not a driver defect in click logic and not a regression in
1.1.27.** Root cause is an environment-triggered stall in a synchronous Win32
input FFI, surfaced through a real architectural fragility (blocking FFI on the
Node event loop). No code change made; a non-urgent hardening option is proposed
at the end.

## Original symptom

`element.click()` on the Windows 11 Notepad **Document** element (Name "Text
Area") appeared to hang the session indefinitely; the HTTP request never returned
and the session had to be killed. Clicking **Button** controls (Calculator
keypad, Notepad title-bar Maximize/Restore) worked fine.

## Evidence gathered

1. **The hang is node-side, not PowerShell.** With appium at `--log-level
   debug:debug`, the server log shows every click-flow PowerShell command
   completing — find Window/Pane ancestor → `SetFocus` → ScrollIntoView →
   `GetClickablePoint` (returns null for this Document) → `BoundingRectangle`
   fallback — and then **no `driver.click()` response**. The remaining work is
   node-side: `mouseMoveAbsolute` / `mouseDown` / `mouseUp` → `SendInput`.

2. **Node is blocked in a syscall, not looping.** Measured `node` process CPU
   delta over 3 s during the hang = **0 s** → blocked on a synchronous call
   (SendInput / GetCursorPos), not a busy JS loop.

3. **The click logic is not deterministically broken.** On a clean appium the
   Document `element.click()` **succeeds**. The hang is **intermittent** — the
   same test passes on one fresh session and hangs on the next — i.e. it tracks
   accumulated OS/session state, not the code path.

4. **Not the DPI fix / E1.** Resetting the PowerShell runspace thread back to
   system-aware (`SetThreadDpiAwarenessContext(-2)`, undoing the 1.1.27 E1
   alignment) and clicking again **still hung**; and buttons on the exact same
   `SendInput` path always work. So neither the DPI-awareness change nor the
   virtual-desktop coordinate normalization is the cause.

5. **`terminatePowerShellSession` cannot hang forever.** It has a 5 s
   force-kill (`taskkill /F /T`) timeout, so a hanging `driver.quit()` is not the
   teardown logic — it is the frozen event loop (see root cause) refusing to
   service the DELETE request.

## Root cause

**Blocking Win32 input FFI runs synchronously on the Node event loop.** koffi
FFI calls execute on the main thread; `SendInput` and `GetCursorPos` are
synchronous. When one of them stalls, the **entire appium event loop freezes** —
the in-flight request and every subsequent request (including `driver.quit()`)
hang until appium is restarted. This is why a single bad click appears to "hang
everything" and wedges later sessions.

**Why the input call stalls (environment):** the x64 host is driven over **RDP
(session 1 = `rdp-tcp#0`)** while `WTSGetActiveConsoleSessionId` reports session
**4** (the physical console) — an input-desktop mismatch. The stall is further
provoked by test methodology: killing the client mid-click sends `mouseDown()`
without a matching `mouseUp()`, leaving a stuck mouse button (and potentially a
modal move/drag loop), after which the next `SendInput` blocks. On a healthy
input desktop the same calls return immediately and clicks work.

## Conclusion

The reported "Document-click hang" is dominated by **environmental input-lock**
in a flaky RDP / disconnected-console-session VM, not a defect in the click
implementation or the 1.1.27 DPI fix. Underneath it, however, there is a genuine
fragility worth recording: **any stall in the synchronous input FFI freezes the
whole server.**

## Recommendation (non-urgent hardening — not implemented)

- Run the blocking input FFI (`SendInput`, `GetCursorPos`) **off the event loop**
  via koffi's async call form, or behind a worker, so a stalled Win32 input call
  degrades a single command instead of freezing the process.
- Alternatively/additionally, add a watchdog timeout around the node-side click
  primitives so a stuck `SendInput` rejects the command instead of hanging.
- Operationally: avoid killing the client mid-click (leaves stuck OS input);
  prefer a clean `driver.quit()` or restart appium between runs.

## Verified working (for the record)

- Document `element.click()` — PASS on a clean appium.
- Notepad title-bar Maximize/Restore buttons — PASS.
- Calculator keypad sweep + `7 + 8 =` — PASS at 100% and 150% scaling (see
  [`dpi-scaling-click-offset-fix-plan.md`](dpi-scaling-click-offset-fix-plan.md)).

## Testing gotchas surfaced (E2E over SSH)

- Single-session driver: killing the client mid-command leaves a zombie session
  that blocks new `createSession` until `newCommandTimeout` (120 s). Restart
  appium between runs; never kill mid-click.
- `conda run` buffers stdout until the process exits — use the env's python
  binary directly with `PYTHONUNBUFFERED=1` and tail a redirected file for live
  progress.
- SSH lands in session 0 (no interactive desktop): `GetCursorPos` / `SendInput` /
  DPI reads there are wrong. Drive UIA and read DPI via nova's `powershell`
  extension, which runs in the interactive session.
- Nested-predicate XPath (`//Window[.//Document[...]]`) is pathologically slow
  over the full desktop tree and can OOM/wedge appium on a RAM-constrained VM —
  use direct control-type + name locators.
- `taskkill /im notepad.exe` does not kill Windows 11 Notepad (different process
  name), so repeated launches accumulate windows.
