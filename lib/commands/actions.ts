import {
    ActionSequence,
    KeyAction,
    KeyActionSequence,
    NullActionSequence,
    PointerActionSequence,
    PointerMoveAction,
    Rect,
    ScrollAction,
    WheelActionSequence,
} from '@appium/types';

import { W3C_ELEMENT_KEY, errors } from 'appium/driver';
import { NovaWindows2Driver } from '../driver';
import { keyDown, keyUp, mouseMoveRelative, mouseMoveAbsolute, mouseDown, mouseUp, mouseScroll } from '../winapi/user32';
import { parseRectJson, sleep } from '../util';
import { AutomationElement, FoundAutomationElement } from '../powershell';
import { Key } from '../enums';

export async function performActions(this: NovaWindows2Driver, actionSequences: ActionSequence[]): Promise<void> {
    // W3C actions are tick-synchronised: for each tick index i, the i-th action of EVERY input
    // source begins together and the tick lasts as long as its slowest action. Dispatching each
    // source to completion in turn (the previous behaviour) broke chords like Shift+Click — the
    // key source ran keyDown -> keyUp before the pointer source ever pressed, so the modifier was
    // already released by click time. Iterate tick-by-tick and run each tick's actions concurrently
    // so a held modifier spans the pointer press in the same/later tick.
    const tickCount = Math.max(0, ...actionSequences.map((seq) => seq.actions?.length ?? 0));
    for (let tick = 0; tick < tickCount; tick++) {
        const dispatches: Promise<void>[] = [];
        for (const seq of actionSequences) {
            const action = (seq.actions as any[])[tick];
            if (action) {
                dispatches.push(this.dispatchTickAction(seq, action));
            }
        }
        // The tick ends when its slowest action (a pause or a timed pointerMove) resolves.
        await Promise.all(dispatches);
    }
};

/**
 * Dispatch a single input-source action for one tick of `performActions`.
 *
 * Synchronous leaves (keyDown/keyUp, pointerDown/Up, scroll) call into native
 * SendInput immediately — they run in source order as each promise is created,
 * before any `await`. Only timed actions (`pause`, a timed `pointerMove`) are
 * actually awaited. Because a whole tick is awaited together via `Promise.all`,
 * a modifier held down by the key source in tick N is still down when the
 * pointer source presses in tick N (or a later tick) — which is what makes
 * chords such as Shift+Click / Ctrl+Click behave correctly.
 */
export async function dispatchTickAction(this: NovaWindows2Driver, actionSequence: ActionSequence, action: any): Promise<void> {
    switch (actionSequence.type) {
        case 'key':
            await this.handleKeyAction(action);
            return;
        case 'pointer':
            switch (action.type) {
                case 'pointerMove':
                    await this.handleMouseMoveAction(action);
                    return;
                case 'pointerDown':
                    mouseDown(action.button);
                    return;
                case 'pointerUp':
                    mouseUp(action.button);
                    return;
                case 'pause':
                    if (action.duration) {
                        await sleep(action.duration);
                    }
                    return;
                default:
                    throw new errors.InvalidArgumentError();
            }
        case 'wheel':
            switch (action.type) {
                case 'scroll':
                    await this.handleMouseMoveAction(action);
                    mouseScroll(action.deltaX, action.deltaY);
                    return;
                case 'pause':
                    if (action.duration) {
                        await sleep(action.duration);
                    }
                    return;
                default:
                    throw new errors.InvalidArgumentError();
            }
        case 'none':
            if (action.duration) {
                await sleep(action.duration);
            }
            return;
        default:
            throw new errors.InvalidArgumentError();
    }
};

/**
 * W3C `DELETE /session/:id/actions`. We don't track per-input device state
 * across calls (each performActions is self-contained: pointer up/down and
 * modifier-key release happen inside the sequence), so this is a no-op.
 * Without it, clients like webdriverio call releaseActions() at the end of
 * a tap and get "Method not implemented", which makes the test author look
 * like the bug.
 */
export async function releaseActions(this: NovaWindows2Driver): Promise<void> {
    // intentional no-op
};

export async function handleKeyActionSequence(this: NovaWindows2Driver, actionSequence: KeyActionSequence): Promise<void> {
    const actions = actionSequence.actions;
    for (const action of actions) {
        await this.handleKeyAction(action);
    }
}

export async function handlePointerActionSequence(this: NovaWindows2Driver, actionSequence: PointerActionSequence): Promise<void> {
    switch (actionSequence.parameters?.pointerType) {
        case 'touch':
        case 'pen':
        case 'mouse':
        default:
            await this.handleMousePointerActionSequence(actionSequence);
    }
}

export async function handleMousePointerActionSequence(this: NovaWindows2Driver, actionSequence: PointerActionSequence): Promise<void> {
    const actions = actionSequence.actions;
    for (const action of actions) {
        switch (action.type) {
            case 'pointerMove':
                await this.handleMouseMoveAction(action);
                break;
            case 'pointerDown':
                mouseDown(action.button);
                break;
            case 'pointerUp':
                mouseUp(action.button);
                break;
            case 'pause':
                if (action.duration) {
                    await sleep(action.duration);
                }
                break;
            default:
                throw new errors.InvalidArgumentError();
        }
    }
}

export async function handleWheelActionSequence(this: NovaWindows2Driver, actionSequence: WheelActionSequence): Promise<void> {
    const actions = actionSequence.actions;
    for (const action of actions) {
        switch (action.type) {
            case 'scroll':
                await this.handleMouseMoveAction(action);
                mouseScroll(action.deltaX, action.deltaY);
                break;
            case 'pause':
                if (action.duration) {
                    await sleep(action.duration);
                }
                break;
            default:
                throw new errors.InvalidArgumentError();
        }
    }
}

export async function handleNullActionSequence(this: NovaWindows2Driver, actionSequence: NullActionSequence): Promise<void> {
    const actions = actionSequence.actions;
    for (const action of actions) {
        if (action.duration) {
            await sleep(action.duration);
        }
    }
}

export async function handleMouseMoveAction(this: NovaWindows2Driver, action: PointerMoveAction | ScrollAction): Promise<void> {
    const easingFunction = this.caps.smoothPointerMove;
    switch (action.origin || 'viewport') {
        case 'pointer':
            await mouseMoveRelative(action.x, action.y, action.duration, easingFunction);
            break;
        case 'viewport': {
            const rootRectJson = await this.sendPowerShellCommand(AutomationElement.automationRoot.buildGetElementRectCommand());
            const rootRect = parseRectJson(rootRectJson);
            await mouseMoveAbsolute(action.x + rootRect.x, action.y + rootRect.y, action.duration, easingFunction);
            break;
        }
        default:
            if (action.origin?.[W3C_ELEMENT_KEY]) {
                const element = new FoundAutomationElement(action.origin[W3C_ELEMENT_KEY]);
                const rectJson = await this.sendPowerShellCommand(element.buildGetElementRectCommand());
                let rect = parseRectJson(rectJson);

                if (Object.values(rect).some((x) => x === 0x7FFFFFFF)) {
                    await this.sendPowerShellCommand(element.buildScrollIntoViewCommand());
                    // Re-query the rect — the first read returned off-screen sentinels,
                    // so the scroll-into-view above should have moved the element on-screen.
                    const rectJson2 = await this.sendPowerShellCommand(element.buildGetElementRectCommand());
                    rect = parseRectJson(rectJson2);
                }

                await mouseMoveAbsolute(action.x === 0 ? rect.x + rect.width / 2 : action.x, action.y === 0 ? rect.y + rect.height / 2 : action.y, action.duration, easingFunction);
                break;
            }

            throw new errors.InvalidArgumentError();
    }
}

export async function handleKeyAction(this: NovaWindows2Driver, action: KeyAction): Promise<void> {
    if (action.type === 'pause') {
        if (action.duration) {
            await sleep(action.duration);
        }
        return;
    }

    switch (action.value) {
        case Key.SHIFT:
        case Key.R_SHIFT:
            if (action.type === 'keyDown') {
                keyDown(action.value);
                this.keyboardState.shift = true;
                return;
            }

            keyUp(Key.SHIFT);
            keyUp(Key.R_SHIFT);
            this.keyboardState.shift = false;
            return;
        case Key.CONTROL:
        case Key.R_CONTROL:
            if (action.type === 'keyDown') {
                keyDown(action.value);
                this.keyboardState.ctrl = true;
                return;
            }

            keyUp(Key.CONTROL);
            keyUp(Key.R_CONTROL);
            this.keyboardState.ctrl = false;
            return;
        case Key.META:
        case Key.R_META:
            if (action.type === 'keyDown') {
                keyDown(action.value);
                this.keyboardState.meta = true;
                return;
            }

            keyUp(Key.META);
            keyUp(Key.R_META);
            this.keyboardState.meta = false;
            return;
        case Key.ALT:
        case Key.R_ALT:
            if (action.type === 'keyDown') {
                keyDown(action.value);
                this.keyboardState.alt = true;
                return;
            }

            keyUp(Key.ALT);
            keyUp(Key.R_ALT);
            this.keyboardState.alt = false;
            return;
        case Key.NULL:
            if (action.type === 'keyDown') {
                if (this.keyboardState.shift) {
                    await this.handleKeyAction({ type: 'keyUp', value: Key.SHIFT });
                }
                if (this.keyboardState.ctrl) {
                    await this.handleKeyAction({ type: 'keyUp', value: Key.CONTROL });
                }
                if (this.keyboardState.meta) {
                    await this.handleKeyAction({ type: 'keyUp', value: Key.META });
                }
                if (this.keyboardState.alt) {
                    await this.handleKeyAction({ type: 'keyUp', value: Key.ALT });
                }
                for (const key of this.keyboardState.pressed) {
                    keyUp(key);
                }
                this.keyboardState.pressed.clear();
            }
            return;
        default:
            if (action.type === 'keyDown') {
                keyDown(action.value);
                this.keyboardState.pressed.add(action.value);
            }
            else {
                keyUp(action.value);
                this.keyboardState.pressed.delete(action.value);
            }
    }
}
