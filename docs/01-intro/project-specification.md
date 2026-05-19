# Project Specification

## 1. Purpose

`appium-novawindows2-driver` is an Appium 3 driver for automating Windows desktop applications through Microsoft UI Automation, with a persistent PowerShell session as the execution backend.

The project exists to provide a Windows automation driver that does not depend on WinAppDriver, Developer Mode, or a separate Windows service, while improving performance and reliability for desktop automation on complex enterprise applications.

## 2. Scope

The driver supports automation of:

- UWP applications
- WPF applications
- WinForms applications
- Classic Win32 desktop applications
- Mixed-stack Windows applications that expose UIA and, where needed, legacy MSAA accessibility surfaces

The driver runs on Windows 10 and later. The package targets Appium 3 and Node.js 18 or later.

## 3. Product goals

The project must provide:

- Fast and correct element lookup on deep Windows UI trees
- Reliable access to standard UIA elements and hidden or filtered elements when RawView is needed
- Stable text input across keyboard layouts and non-US locales
- Native mouse, keyboard, window, and clipboard operations exposed through Appium-compatible commands
- Direct PowerShell execution for setup, teardown, and advanced host-side control
- A testable architecture with most logic covered by unit tests without requiring a live Windows host

## 4. Non-goals

The project does not aim to provide:

- Browser automation as a primary concern
- WebView2 or Chromium context switching as part of the core fork scope
- OCR or image-recognition automation
- High-scale load testing behavior
- Cross-platform desktop automation outside Windows

## 5. Runtime model

The runtime consists of three layers:

1. Appium driver logic in Node.js and TypeScript
2. A persistent PowerShell child process owned by the session
3. Windows UI Automation, MSAA fallback paths, and Win32 APIs interacting with the target application

Each Appium session owns its own PowerShell process and session-local state. Sessions must not share the PowerShell process, the command queue, or keyboard modifier state.

## 6. Core architecture requirements

### 6.1 Driver class

The main driver class is `NovaWindows2Driver` in `lib/driver.ts`.

It must:

- Extend Appium `BaseDriver`
- Validate capabilities through `lib/constraints.ts`
- Bind command modules from `lib/commands/index.ts` onto the driver instance
- Own session-scoped PowerShell and command-queue state
- Route locator strategies to the appropriate finder implementation
- Start and terminate the PowerShell session during Appium session lifecycle events

### 6.2 Command modules

The command layer is split by concern under `lib/commands/`.

Required areas:

- `actions.ts` for W3C action sequences
- `app.ts` for app and window lifecycle behavior
- `element.ts` for element-level commands
- `extension.ts` for `windows:*` extension commands and execute-script routing
- `powershell.ts` for session creation, command dispatch, timeout handling, and restart behavior
- `file.ts` for file transfer commands
- `screen-recorder.ts` for optional screen recording support
- `device.ts`, `system.ts`, and `scope-session.ts` for smaller feature areas

### 6.3 PowerShell DSL

The project must centralize PowerShell command generation under `lib/powershell/`.

This layer must provide:

- Safe PowerShell string construction
- Typed wrappers for values passed into PowerShell commands
- Condition builders for UIA queries
- Automation element builders for property reads, pattern invocation, and element lookup
- Conversion from a user-facing UIA selector DSL into typed condition trees

### 6.4 XPath engine

The project must include an in-repo XPath 1.0 engine under `lib/xpath/`.

The engine must:

- Parse and evaluate XPath 1.0 expressions against the UIA tree
- Support standard axes, predicates, boolean and comparison operators, and standard XPath 1.0 functions
- Push supported predicates such as `contains()` and `starts-with()` into the PowerShell side where possible to reduce round trips and improve performance
- Support element-context XPath execution and optional inclusion of the context element itself

### 6.5 Win32 integration

The project must expose direct Windows-native operations through `lib/winapi/` and the embedded Win32 helper logic.

This layer must support:

- Native mouse movement and button input
- Keyboard event injection
- Display and DPI handling
- Window enumeration and foregrounding
- Process and window lookup helpers required by app attach and input flows

## 7. Session lifecycle behavior

### 7.1 Session creation

On session creation, the driver must:

- Validate required capabilities
- Normalize capability types where needed
- Reject conflicting launch and attach capabilities
- Set default values for optional runtime behaviors
- Start the persistent PowerShell session
- Initialize root element selection based on the configured app target
- Run `prerun` PowerShell hooks when configured
- Set DPI awareness before input-heavy operations rely on screen coordinates

### 7.2 Session deletion

On session deletion, the driver must:

- Stop active recording if any
- Close or force-quit the application when configured to do so
- Run `postrun` PowerShell hooks when configured
- Terminate the PowerShell process cleanly, with force-kill fallback when necessary

### 7.3 Command timeout behavior

The driver must defer Appium new-command timeout handling while commands are actively executing.

PowerShell commands must have a separate per-command timeout controlled by capability configuration.

The PowerShell queue must also be bounded so an abusive or buggy client cannot grow queued command state without limit.

### 7.4 PowerShell failure recovery

The driver must detect when the persistent PowerShell process is no longer available and recover by starting a new session process when possible.

Recovery requirements:

- Concurrent recovery attempts must be deduplicated
- Restart must restore session infrastructure and root context
- Cached element references that depended on the old process must no longer be considered valid
- The driver must not silently reuse stale PowerShell-side element handles after a restart
- Restart must not automatically replay `prerun` side effects

## 8. Capability specification

The driver must support these capability groups.

### 8.1 Required capabilities

- `platformName = Windows`
- `appium:automationName = NovaWindows2`

### 8.2 Application targeting

The driver must support:

- Launch by executable path or UWP AUMID through `appium:app`
- Attach to an existing top-level window through `appium:appTopLevelWindow`
- Session root selection with `root` and no-app modes
- Optional launch arguments and working directory
- Configurable close behavior on session end
- Optional delayed attach for slow-launching applications
- Optional force-quit behavior on session teardown

### 8.3 Interaction behavior

The driver must support:

- Smooth pointer motion configuration
- Click delays before and after the action
- Session-wide typing delay
- Automatic modifier-key release after text entry

### 8.4 Search behavior

The driver must support:

- Rewriting absolute XPath to relative XPath when searching from an element context
- Optional inclusion of the context element in that search

### 8.5 PowerShell behavior

The driver must support:

- Per-command PowerShell timeout
- Isolated PowerShell execution mode for execute-script calls
- `prerun` and `postrun` PowerShell hooks
- A switch controlling whether PowerShell stderr should fail the command

## 9. Locator strategy specification

The driver must support these locator strategies:

- `id`
- `name`
- `xpath`
- `tag name`
- `class name`
- `accessibility id`
- `-windows uiautomation`

Behavior requirements:

- `id` maps to UIA RuntimeId
- `name` maps to the UIA Name property
- `class name` maps to the UIA ClassName property
- `accessibility id` maps to UIA AutomationId
- `tag name` maps to UIA ControlType and must preserve special aliases used by the driver
- `-windows uiautomation` maps to the custom condition DSL parsed by `convertStringToCondition`
- `xpath` routes through the internal XPath engine

## 10. Element representation and caching

The driver must represent located elements as W3C element references backed by a session-scoped PowerShell-side cache keyed by UIA RuntimeId.

Requirements:

- Element references returned to clients must use the W3C element key
- Subsequent element operations must resolve through the PowerShell element table when possible
- Missing cached elements must surface as standard WebDriver-style element-not-found behavior
- Some commands may re-resolve by RuntimeId when the cache entry is missing but the element still exists in the current session tree
- The PowerShell-side element table must be bounded and evict old entries instead of growing without limit

## 11. Command surface

### 11.1 Standard Appium and W3C command areas

The project must expose:

- Session lifecycle operations
- Element lookup operations
- Element click, text, state, and property operations
- Window and application commands
- W3C actions support for key, pointer, wheel, and null input sources
- Screenshot and page-source operations
- File push and pull operations

### 11.2 Extension command surface

The project must expose `windows:*` commands through `executeScript` for platform-specific operations.

This extension surface must include at least:

- Mouse and pointer commands
- Keyboard commands
- UIA pattern operations
- Selection operations
- Window-state operations
- Clipboard operations
- Attribute dump and cache-request operations
- App lifecycle helpers
- Screen recording controls
- Session scoping helpers

The execute-script layer must also support the built-in script routes used by the driver for `pullFile`, `pushFile`, `pullFolder`, `return window.name`, and element `scrollIntoView` bridging.

### 11.3 PowerShell execution surface

The driver must allow `executeScript('powerShell', ...)` to run PowerShell commands or scripts when the required Appium insecure feature is enabled.

Behavior requirements:

- Shared-session execution must preserve session PowerShell state
- Isolated execution must launch a fresh PowerShell process for the request
- The driver must reject PowerShell execution when the Appium insecure feature is not enabled

## 12. Input behavior specification

### 12.1 Mouse input

Mouse actions must use native Windows input events.

Click-related behavior must support:

- Element-relative or screen-relative coordinates
- Button selection
- Modifier keys
- Repeated clicks
- Optional hold duration
- Optional smooth movement

### 12.2 Keyboard input

Keyboard behavior must support:

- Plain text typing
- Session-wide and per-call delays
- Modifier-key state tracking across command sequences
- Selenium special-key semantics for PUA key values where applicable
- Fallback behavior for controls that reject focus but support value-setting patterns

## 13. App attach and window management specification

The app and window layer must support:

- Window handle enumeration
- Window switching by handle or name
- Root-element changes when attaching to a new target window
- Launch-to-window attach behavior for executable and UWP targets
- Foregrounding logic and window-state control where needed by the interaction model

The attach logic must prioritize reliability on slow-starting desktop applications and applications that spawn child processes before the real UI becomes visible.

The attach flow must tolerate multiple process IDs and multiple top-level windows per process and prefer a window whose UIA subtree is actually populated.

## 14. Error handling specification

The driver must surface failures through Appium and WebDriver-compatible error classes.

Expected categories include:

- Invalid argument errors for malformed capabilities and command payloads
- Invalid selector errors for invalid UIA selector DSL input
- No such element errors for lookup failures and stale element references
- No such window errors for missing target windows
- Invalid element state errors for unsupported pattern operations
- Timeout errors for PowerShell command timeouts
- Unknown errors for lower-level PowerShell or Win32 failures that do not map to a narrower class

## 15. Optional feature specification

### 15.1 Screen recording

Screen recording is optional and must not prevent the driver from loading when its support packages are not installed.

Requirements:

- Recording dependencies must be loaded lazily
- Missing optional dependencies must fail only recording commands, not the whole driver load path
- Recording behavior may be constrained by host architecture and dependency availability

## 16. Security and safety requirements

The project must minimize injection and command-construction risk by routing PowerShell generation through typed builders and controlled templates.

Additional requirements:

- User-provided file payloads and command inputs must be validated where needed before interpolation
- Optional direct PowerShell execution must remain behind Appium's insecure-feature gate
- The driver must avoid broad global state shared across sessions

## 17. Test specification

The project must maintain multiple test layers.

### 17.1 Unit tests

Unit tests must cover:

- Driver behavior and capability handling
- Command generation and routing
- PowerShell DSL primitives
- XPath evaluation logic
- Selector DSL conversion
- Element and extension command behavior
- Win32 input helper behavior where practical through unit-level expectations

Unit tests must run without a live Windows host.

### 17.2 End-to-end tests

End-to-end tests must cover:

- Session creation and teardown
- Page source and screenshots
- Element lookup and XPath behavior against a real UI tree
- Click, hover, scroll, drag, and keyboard interaction
- Pattern commands
- Cache request behavior
- PowerShell execution behavior
- Recording behavior where the host supports it

### 17.3 Smoke tests

The project must retain a minimal smoke path suitable for validating a fresh install and basic session behavior on a real Appium server.

## 18. Packaging requirements

The npm package must ship compiled output only from `build/lib` and exclude non-runtime development content.

Requirements:

- Main entry must resolve to `build/lib/driver.js`
- Appium extension metadata must describe the driver name, automation name, supported platform, and main class
- Optional features must not create hard runtime dependencies unless required by the core driver path

## 19. Repository structure requirements

The repository must keep these primary areas:

- `lib/` for production TypeScript source
- `tests/` for unit and E2E coverage plus test notes
- `scripts/` for local build, deploy, and maintenance automation
- `docs/` for user-facing and developer-facing project documentation

## 20. Specification priority

When behavior appears inconsistent across documentation, the effective source of truth is:

1. Current production code under `lib/`
2. Current automated tests under `tests/`
3. Current packaged metadata in `package.json`
4. Documentation under `docs/`

This specification should be maintained to reflect the implemented behavior of the repository, not historical behavior from earlier releases.
