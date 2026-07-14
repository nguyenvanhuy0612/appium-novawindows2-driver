# Plan: fix W3C `performActions` to be tick-synchronised (chord support)

Status: IMPLEMENTED — 2026-07-14. `performActions` rewritten to tick-based dispatch +
new `dispatchTickAction` in `lib/commands/actions.ts`; unit tests updated in
`tests/unit/actions.spec.ts`. `npm run build` OK; `npm run test` = 923 passing;
`eslint` on both changed files clean (1 pre-existing `Rect` unused-import warning,
not introduced here). E2E VALIDATED on .140 (deployed via build_deploy_restart.ps1
-RemoteUser administrator -SkipBuild): raw ActionChains `key_down(SHIFT).context_click()
.key_up(SHIFT)` now yields the 19-item classic menu WITH SecureData/SecureFile
(control: plain right-click = 5-item modern). Deployed only to .140 so far (.139
still on the old build); NOT yet committed/pushed.
Author context: found while investigating why `Shift`+right-click via Selenium
ActionChains produced the Win11 *modern* context menu instead of the classic
one (which hides third-party shell extensions like SecureData / SecureFile).

## Problem (confirmed)

`lib/commands/actions.ts` → `performActions` dispatches each input source's
entire action list to completion before moving to the next source:

```ts
for (const actionSequence of actionSequences) {
    switch (actionSequence.type) {
        case 'key':     await this.handleKeyActionSequence(actionSequence); break;
        case 'wheel':   await this.handleWheelActionSequence(actionSequence); break;
        case 'pointer': await this.handlePointerActionSequence(actionSequence); break;
        case 'none':    await this.handleNullActionSequence(actionSequence); break;
    }
}
```

The W3C WebDriver "dispatch actions" algorithm is **tick-synchronised**: for each
tick index `i`, the `i`-th action of *every* input source begins simultaneously,
and the tick lasts as long as its slowest action. Running each source to
completion breaks chords. Example — `ActionChains().key_down(SHIFT)
.context_click(el).key_up(SHIFT)`:

```
key source:     [keyDown SHIFT, pause,       pause,        keyUp SHIFT]
pointer source: [pause,         move(el),    pointerDown(2), pointerUp(2)]
```

Current code runs the whole key source first (keyDown SHIFT … keyUp SHIFT), so
SHIFT is already released before the pointer source ever presses the right
button → the shell sees a plain right-click → modern menu, no shell extensions.

NOTE: this only affects the **W3C actions** endpoint (Selenium/webdriverio
ActionChains). The `windows: click` extension (`executeClick` + `withModifierKeys`
in `extension.ts`) holds the modifier correctly and is NOT affected — verified
live on 192.168.196.140: `{button:'right', modifierKeys:'shift'}` reliably opens
the 17-item classic menu with SecureFile. So the Robot keyword
`Appium Right Click ... modifierKeys=shift` is fine; only raw W3C chords are broken.

## Fix

Iterate tick-by-tick; run each tick's actions concurrently (`Promise.all`) so the
tick ends when its slowest action resolves, and held modifiers span the pointer
action in the same/later tick.

```ts
export async function performActions(this: NovaWindows2Driver, actionSequences: ActionSequence[]): Promise<void> {
    // W3C actions are tick-synchronised: the i-th action of EVERY source begins
    // together and the tick lasts as long as its slowest action. Running each
    // source to completion in turn (old behaviour) broke chords like Shift+Click
    // — the key source ran keyDown→keyUp before the pointer ever pressed.
    const tickCount = Math.max(0, ...actionSequences.map((s) => s.actions?.length ?? 0));
    for (let tick = 0; tick < tickCount; tick++) {
        const dispatches: Promise<void>[] = [];
        for (const seq of actionSequences) {
            const action = seq.actions[tick];
            if (action) dispatches.push(this.dispatchTickAction(seq, action));
        }
        await Promise.all(dispatches);
    }
}

export async function dispatchTickAction(this: NovaWindows2Driver, seq: ActionSequence, action: any): Promise<void> {
    switch (seq.type) {
        case 'key':
            return this.handleKeyAction(action);
        case 'pointer':
            switch (action.type) {
                case 'pointerMove': await this.handleMouseMoveAction(action); return;
                case 'pointerDown': mouseDown(action.button); return;
                case 'pointerUp':   mouseUp(action.button); return;
                case 'pause':       if (action.duration) await sleep(action.duration); return;
                default: throw new errors.InvalidArgumentError();
            }
        case 'wheel':
            switch (action.type) {
                case 'scroll': await this.handleMouseMoveAction(action); mouseScroll(action.deltaX, action.deltaY); return;
                case 'pause':  if (action.duration) await sleep(action.duration); return;
                default: throw new errors.InvalidArgumentError();
            }
        case 'none':
            if (action.duration) await sleep(action.duration);
            return;
        default:
            throw new errors.InvalidArgumentError();
    }
}
```

Ordering guarantee: synchronous leaves (`keyDown`/`mouseDown`/`mouseUp` → native
`SendInput`) execute immediately in source order as each promise is created;
only timed actions (`pause`, timed `pointerMove`) are awaited by `Promise.all`.
So intra-tick order is correct and the modifier is held across the pointer tick.

Keep `handleKeyActionSequence` / `handleMousePointerActionSequence` /
`handleWheelActionSequence` / `handleNullActionSequence` unchanged — still used
for single-source internal calls (`setValue`, `scrollWithKeyboard`, etc.). Only
`performActions` changes, plus the new `dispatchTickAction`.

## Tests (`tests/unit/actions.spec.ts`)

- Replace `"processes multiple sequences in order"` (asserts per-source dispatch)
  with a **tick-interleave** test: mock `dispatchTickAction`, feed a 2-source
  chord `[keyDown SHIFT, pause, keyUp SHIFT]` + `[pause, pointerDown, pause]`,
  assert recorded order is `SHIFT↓(t0) → pointerDown(t1) → SHIFT↑(t2)`
  (native-free, mockable).
- Keep routing/error-branch coverage but retarget onto `dispatchTickAction`.
- Keep the existing `handleKeyActionSequence` / `handleNullActionSequence` /
  `handleMouseMoveAction` standalone tests as-is.

## Build & validation

1. `npm run test` (unit — local, no VM).
2. `npm run build` + `npm run lint`.
3. E2E (real): the built driver must be **deployed to the VM (.140/.139) and
   Appium restarted** — the driver runs on the VM, not the dev box. Then run a
   W3C `ActionChains` shift+right-click and assert the 17-item classic menu with
   SecureFile appears (repro script `scratchpad/repro_ctxmenu.py`).
4. Consider adding an e2e spec under `tests/e2e/` for a Shift+Click chord.

## Risk

Changes core dispatch for ALL W3C-actions clients (Selenium, webdriverio).
Run full unit + e2e regression before shipping. Does not touch `windows: click`.
