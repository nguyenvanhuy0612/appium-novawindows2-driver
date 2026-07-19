# Win32Helper — native user32 wrappers callable from PowerShell

A C# static class compiled into every persistent PowerShell session by `lib/powershell/win32.ts`. Tests can call any of its public static methods directly via the `powerShell` extension without writing `Add-Type` boilerplate.

```robot
${hwnd}    Appium Execute Powershell    [Win32Helper]::FindWindowHandle('Progman', \$null)
${pid}     Appium Execute Powershell    [Win32Helper]::GetProcessId([IntPtr]::new(${hwnd}))
```

Why a class instead of direct P/Invoke per test: every `Add-Type` call compiles a new throwaway assembly into the PS session. Doing that per test step inflates session memory and slows the call. `Win32Helper` compiles once at session start and stays resident.

## Method reference

### Window lookup

| Method | Returns | Notes |
|---|---|---|
| `FindWindowHandle(className, windowName)` | `IntPtr` | Single-call top-level lookup. Both args required. Returns `IntPtr.Zero` if not found. |
| `FindWindowHandle(className)` | `IntPtr` | Class-only lookup. Use this from PowerShell when you don't care about the window name — `[Win32Helper]::FindWindowHandle('Progman')`. The two-arg overload with `$null` for `windowName` does NOT work from PS due to a string-marshaling quirk; this overload uses real C# `null` internally. |
| `FindWindowByName(name, class, timeoutMs, pollMs)` | `IntPtr` | Polling variant — keeps retrying for up to `timeoutMs`. Use when the window may not exist yet. |
| `FindChildWindow(hwndParent, hwndChildAfter, class, name)` | `IntPtr` | Find a child window. Pass `IntPtr.Zero` for the parent to start at the desktop. |
| `FindChildWindow(hwndParent, hwndChildAfter, class)` | `IntPtr` | Class-only variant — same `$null`-marshaling quirk as `FindWindowHandle`: passing `$null` for `name` from PS matches only empty-titled windows, so use this overload instead. With `hwndParent = IntPtr.Zero` it enumerates top-level windows of a class (`hwndChildAfter` as cursor), e.g. all `CabinetWClass` Explorer windows. |
| `GetDesktop()` | `IntPtr` | Desktop window — root of the whole window tree. |
| `GetForeground()` | `IntPtr` | Currently focused window. |
| `GetActive()` | `IntPtr` | Active window of the calling thread (not necessarily foreground). |
| `WindowAtPoint(x, y)` | `IntPtr` | Top-level window covering screen point. |

### Window traversal

| Method | Returns | Notes |
|---|---|---|
| `GetParentWindow(hwnd)` | `IntPtr` | Parent, or `IntPtr.Zero` for top-level. |
| `GetRelatedWindow(hwnd, cmd)` | `IntPtr` | Generic GetWindow. `cmd` values: 0 FIRST, 1 LAST, 2 NEXT, 3 PREV, 4 OWNER, 5 CHILD, 6 ENABLEDPOPUP. |
| `GetTopChild(parent)` | `IntPtr` | Top-most child of parent in Z-order. Pass `IntPtr.Zero` for desktop. |
| `EnumTopLevelWindows()` | `IntPtr[]` | All top-level windows in Z-order (front first). Visible and invisible. |
| `EnumChildren(parent)` | `IntPtr[]` | All descendant windows of parent (recursive). |

### Window state

| Method | Returns | Notes |
|---|---|---|
| `IsValidWindow(hwnd)` | `bool` | True if hwnd identifies an existing window. |
| `IsEnabled(hwnd)` | `bool` | True if accepts input. |
| `IsVisible(hwnd)` | `bool` | True if `WS_VISIBLE` is set. |
| `IsMinimized(hwnd)` | `bool` | True if iconic. |
| `GetClassNameOf(hwnd)` | `string` | Win32 class name (e.g. `'#32770'`, `'Progman'`). |
| `GetText(hwnd)` | `string` | Window title via `GetWindowText` (synchronous, no timeout). |
| `GetTextLength(hwnd)` | `int` | Title length in chars without reading the text. |
| `GetRect(hwnd)` | `RECT` | Left/Top/Right/Bottom in screen coords. |
| `GetProcessId(hwnd)` | `uint` | Owning PID (0 on failure). |

### Window control

| Method | Returns | Notes |
|---|---|---|
| `Show(hwnd, cmd)` | `bool` | ShowWindow with explicit cmd. See cmd table below. |
| `MinimizeWindow(hwnd)` | `bool` | SW_MINIMIZE. |
| `MaximizeWindow(hwnd)` | `bool` | SW_MAXIMIZE. |
| `RestoreWindow(hwnd)` | `bool` | SW_RESTORE. |
| `HideWindow(hwnd)` | `bool` | SW_HIDE — window disappears, process keeps running. |
| `MinimizeViaCloseWindow(hwnd)` | `bool` | Wraps Win32 `CloseWindow` — minimizes (does NOT destroy). |
| `Move(hwnd, x, y, w, h, repaint)` | `bool` | MoveWindow. |
| `SetPos(hwnd, hwndInsertAfter, x, y, cx, cy, flags)` | `bool` | SetWindowPos — flexible Z-order/position. |
| `SetTopMost(hwnd)` | `bool` | Always-on-top. |
| `ClearTopMost(hwnd)` | `bool` | Remove always-on-top. |
| `BringToForeground(hwnd)` | `bool` | Multi-strategy focus force (handles foreground-lock). |

`ShowWindow` cmd values:

| Value | Constant |
|---|---|
| 0 | SW_HIDE |
| 1 | SW_SHOWNORMAL |
| 2 | SW_SHOWMINIMIZED |
| 3 | SW_MAXIMIZE / SW_SHOWMAXIMIZED |
| 4 | SW_SHOWNOACTIVATE |
| 5 | SW_SHOW |
| 6 | SW_MINIMIZE |
| 7 | SW_SHOWMINNOACTIVE |
| 8 | SW_SHOWNA |
| 9 | SW_RESTORE |
| 10 | SW_SHOWDEFAULT |
| 11 | SW_FORCEMINIMIZE |

### Messages

| Method | Returns | Notes |
|---|---|---|
| `Post(hwnd, msg, wParam, lParam)` | `bool` | PostMessage — non-blocking, returns true if queued. |
| `Send(hwnd, msg, wParam, lParam)` | `IntPtr` | SendMessage — blocks until the receiver processes. **Can hang if receiver is unresponsive — use `Post` when you don't need the return value.** |

### Cursor

| Method | Returns | Notes |
|---|---|---|
| `MoveCursor(x, y)` | `bool` | SetCursorPos. |
| `GetCursor()` | `POINT` | Current cursor position (`.x`, `.y`). |

### MSAA (legacy accessibility)

These remain primarily for driver-internal use (see [`lib/powershell/win32.ts`](../../lib/powershell/win32.ts)):

| Method | Purpose |
|---|---|
| `SetExpectedPid(pid)` | Constrain MSAA point queries to a specific process. |
| `SetExpectedPidAndForeground(pid, hwnd)` | Same + bring window forward. |
| `GetLegacyProperty(hwnd, name)` | Single MSAA property via `AccessibleObjectFromWindow`. |
| `GetLegacyPropertyWithFallback(hwnd, name, x, y)` | hwnd → PID check → AccessibleObjectFromPoint fallback. |

## Common recipes

### Find a window then kill its process (cleanup)

```ps
$hwnd = [Win32Helper]::FindWindowHandle('Progman')   # class-only overload
$pid  = [Win32Helper]::GetProcessId($hwnd)
# Use $pid to identify the legitimate desktop shell; everything else with the
# same exe name is an orphan.
```

### Enumerate all explorer-class top-levels

```ps
[Win32Helper]::EnumTopLevelWindows() | ForEach-Object {
    if ([Win32Helper]::IsVisible($_)) {
        $cls = [Win32Helper]::GetClassNameOf($_)
        if ($cls -eq 'CabinetWClass') {
            $title = [Win32Helper]::GetText($_)
            "$_ - $title"
        }
    }
}
```

### Maximize a window by handle

```ps
$h = [Win32Helper]::FindWindowHandle('Notepad', $null)
[Win32Helper]::MaximizeWindow($h)
```

### Fire WM_CLOSE without blocking

```ps
$WM_CLOSE = 0x0010
[Win32Helper]::Post($hwnd, $WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero)
```

## When NOT to use Win32Helper

- For **UIA-level queries** (Name, ControlType, patterns) on WPF/UWP/Electron apps — those expose nothing useful via Win32. Use UIA `AutomationElement` instead.
- For **AutomationId** — Win32 has no equivalent. Use UIA.
- For **modern app children** (DataGrid rows, ListView items in WinUI3) — they have no HWND. Use UIA.

Win32Helper shines when the target is a **classic Win32 control** (`#32770`, `Edit`, `Button`, `SysListView32`, `CabinetWClass`, etc.) — where Win32 is faster than UIA and bypasses slow custom providers.

## See also

- [`lib/powershell/win32.ts`](../../lib/powershell/win32.ts) — C# source
- [PowerShell session](./powershell-session.md) — how Win32Helper gets compiled and loaded
- [Extensions](../02-api/extensions.md) — for `windows: *` extensions that wrap these helpers (e.g. `windows: scopeSession` uses `FindWindowByName`)
