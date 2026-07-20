# DPI / display-scaling click-offset — bug and fix

## Status

Implemented in `lib/winapi/user32.ts` and **released in npm 1.1.26** (2026-07-19).
Builds clean (`tsc -b`); typecheck clean; 923 unit tests pass. Verified: cursor-landing
delta 0 px at 100% locally, and on the 125% Windows-on-ARM QA host a previously-missed
"Manage…" click now lands and opens its dialog.

Change set applied (both parts, as designed):
- (a) `setDpiAwareness()` now upgrades to Per-Monitor-Aware-V2 with a fallback chain
  (`SetProcessDpiAwarenessContext(-4)` → shcore `SetProcessDpiAwareness(2)` →
  `SetProcessDPIAware()`), guarded by an idempotency flag, and is invoked at module
  load. The existing `driver.ts:263` call is now a no-op (left untouched).
- (b) `makeMouseMoveEvents` normalizes absolute moves against the virtual desktop
  (`SM_*VIRTUALSCREEN`, origin subtracted) with `MOUSEEVENTF_VIRTUALDESK`; new helper
  `getVirtualScreenRect()`; `sendMouseMoveInput` threads the rect through.

## Summary

On a Windows host with display scaling other than 100% (e.g. 125%), every
coordinate-based pointer action (`click`, `hover`, `windows: clickAndDrag`, W3C
`performActions` pointer moves) lands off-target by the scale factor. The cursor is
placed at roughly `intended * (1 / scale)`, i.e. up and to the left of the element.
Manual clicks are unaffected because a human clicks the visible pixel; only nova's
synthetic absolute-coordinate moves are wrong.

## Reproduction (measured 2026-07-19, VM 192.168.1.66, SecureAge 8.0.36)

- Host: display scaling 125% (`HKCU\...\WindowMetrics\AppliedDPI = 120`), physical
  framebuffer **1554x872**, but `GetSystemMetrics(SM_CXSCREEN)` reports **1024x768**.
- nova located the login dialog "Cancel" button and reported its rect center at
  **(828, 546)** (from UIA `BoundingRectangle`, in true-pixel space).
- After `element.click()` / `windows: hover`, the OS cursor landed at **(671, 418)**.
- Ratio `671/828 ≈ 418/546 ≈ 0.81 ≈ 1/1.25` — exactly the inverse of the scale.
- Functional confirmation: the click had **no effect** (dialog stayed open) because
  it missed the button.

Downstream impact seen in QA (QAOFF-292, TC_SWIN_04_003): a click on "Manage ..."
missed, the Profile Manager window never opened, and the run failed much later with
a misleading `Element locator 'name=Key' did not match any elements` timeout.

## Root cause

Two coordinate spaces disagree under non-100% scaling:

1. **Element coordinates** come from UIA `BoundingRectangle` / `ClickablePoint`,
   which are in true (physical) screen pixels — matching the 1554-wide framebuffer.
2. **Absolute-move normalization** in `lib/winapi/user32.ts` divides by the value
   from `getScreenResolutionAndRefreshRate()`, which calls
   `GetSystemMetrics(SM_CXSCREEN/SM_CYSCREEN)`. On this host that returns the
   DPI-scaled **1024x768**, not the true framebuffer.

```
// lib/winapi/user32.ts  (makeMouseMoveEvents, ~L474)
mouseEvent.u.mi.dx = relative ? Math.trunc(x) : Math.trunc((x * UINT16_MAX) / screenWidth);
mouseEvent.u.mi.dy = relative ? Math.trunc(y) : Math.trunc((y * UINT16_MAX) / screenHeight);
// screenWidth/screenHeight come from getScreenResolutionAndRefreshRate() -> GetSystemMetrics (~L760)
```

Because `x` is a true-pixel value but `screenWidth` is a scaled value, the
normalized 0..65535 value (fed to `SendInput` with `MOUSEEVENTF_ABSOLUTE`) maps back
to the wrong physical pixel — off by the scale factor.

`setDpiAwareness()` (`lib/winapi/user32.ts:820`, called once per session from
`driver.ts:263`) only calls `SetProcessDPIAware()`, which sets **System** DPI
awareness. That is insufficient/late here: `GetSystemMetrics` still returns the
scaled value in this environment, so the mismatch persists.

## Fix options (driver side)

Preferred: make the two coordinate sources consistent.

1. **Process-wide Per-Monitor-V2 awareness via manifest.** Ship an application
   manifest (or set `SetProcessDpiAwarenessContext(PER_MONITOR_AWARE_V2)` as early as
   possible, before any HWND/UIA work) so `GetSystemMetrics` and UIA rectangles are
   both in true pixels. A manifest is more reliable than the runtime
   `SetProcessDPIAware()` call, which is per-process, one-way, and timing-sensitive.

2. **Normalize against the virtual desktop.** Use `SM_XVIRTUALSCREEN /
   SM_YVIRTUALSCREEN / SM_CXVIRTUALSCREEN / SM_CYVIRTUALSCREEN` together with the
   `MOUSEEVENTF_VIRTUALDESK` flag, and subtract the virtual-screen origin, so
   absolute coordinates are normalized against the same space UIA reports. This also
   fixes multi-monitor setups.

3. **Compute and apply the per-monitor DPI scale.** Query the target monitor's DPI
   (`GetDpiForWindow` / `GetDpiForMonitor`) and scale UIA coordinates into the
   coordinate space `GetSystemMetrics` returns before normalizing. More code, and
   fragile across mixed-DPI monitors — use only if (1)/(2) are not viable.

Whichever path: after the change, verify that a synthetic click on a known button
actually triggers it (not just that `click()` returns), and that the cursor-landing
delta vs the UIA rect center is ~0 at 100%, 125%, and 150% scaling.

## Immediate workaround (no driver change)

Set the host display scaling to **100%** so `GetSystemMetrics` equals the framebuffer
and the two coordinate spaces coincide. Applied on VM 66 on 2026-07-19.

## Related test-harness note

`Appium Element Exist` in the Robot suite returns a bool and PASSes even when the
element never appears, so a missed click surfaces as a misleading downstream failure.
Independent of this driver bug, `Go To Manage Profile` should assert the Profile
window explicitly and fail at that point.
