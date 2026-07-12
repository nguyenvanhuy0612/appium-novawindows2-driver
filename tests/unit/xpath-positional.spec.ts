import { expect } from 'chai';
import XPathAnalyzer, {
    ABSOLUTE_LOCATION_PATH,
    CHILD,
    DESCENDANT,
    PARENT,
    StepNode,
} from 'xpath-analyzer';
import { XPathExecutor, optimizeDoubleSlash } from '../../lib/xpath/core';
import { AutomationElement, FoundAutomationElement } from '../../lib/powershell';
import { decodePwsh } from '../../lib/powershell/core';

/**
 * XPath positional semantics for `//Tag[n]`.
 *
 * Per XPath 1.0, `//Button[2]` desugars to `/descendant-or-self::node()/child::Button[2]`, i.e. the 2nd
 * Button of EACH parent (per-parent) — NOT the 2nd Button in the flattened descendant list. The grouped
 * form `(//Button)[2]` is the global index. nova's `optimizeDoubleSlash` used to test the WRONG step for a
 * positional predicate (the always-empty descendant-or-self step) and only recognised last()/position(),
 * so the per-parent re-expansion never fired and `//Button[n]` indexed globally. This pins the fix.
 *
 * Fixture tree:
 *
 *   root (Pane)
 *    └─ Window#win
 *        ├─ Pane#p1 ─ Button#b1a, Button#b1b
 *        └─ Pane#p2 ─ Button#b2a, Button#b2b
 *
 * Document order of all Buttons: b1a, b1b, b2a, b2b.
 */

const CHILDREN: Record<string, string[]> = {
    root: ['win'],
    win: ['p1', 'p2'],
    p1: ['b1a', 'b1b'],
    p2: ['b2a', 'b2b'],
};
const PARENT_OF: Record<string, string> = {
    win: 'root',
    p1: 'win',
    p2: 'win',
    b1a: 'p1',
    b1b: 'p1',
    b2a: 'p2',
    b2b: 'p2',
};
const ALL_BUTTONS = ['b1a', 'b1b', 'b2a', 'b2b'];

/** First `$elementTable['id']` reference in a decoded command = the target element the find runs against. */
function targetId(decoded: string): string | undefined {
    return decoded.match(/\$elementTable\['([^']+)'\]/)?.[1];
}

/**
 * Simulates the PS UIA backend over the fixture tree. Recognises the three op shapes the fix produces:
 * descendant find (all Buttons in the subtree), parent walk, and a children find (a parent's Buttons).
 */
const treeMock = async (command: string): Promise<string> => {
    const d = decodePwsh(command);
    const lower = d.toLowerCase();

    // descendant::Button from the automation root — every Button in the tree.
    if (lower.includes('find-alldescendants') || lower.includes('find-descendant ')) {
        return ALL_BUTTONS.join('\n');
    }
    // parent::node() — the target element's parent.
    if (lower.includes('getparent')) {
        const id = targetId(d);
        return id ? (PARENT_OF[id] ?? '') : '';
    }
    // child::Button — a parent's direct Button children ([TreeScope]::children, case-insensitive).
    if (lower.includes('[treescope]::children')) {
        const id = targetId(d);
        return id ? (CHILDREN[id] ?? []).join('\n') : '';
    }
    return '';
};

async function evalXPath(xpath: string): Promise<string[]> {
    const executor = new XPathExecutor(AutomationElement.automationRoot, treeMock);
    const parsed = new XPathAnalyzer(xpath).parse();
    const result = await executor.processExprNode(parsed);
    return result
        .filter((el): el is FoundAutomationElement => el instanceof FoundAutomationElement)
        .map((el) => el.runtimeId);
}

describe('optimizeDoubleSlash — //Tag[n] per-parent re-expansion (AST)', () => {
    const stepsOf = (xpath: string): StepNode[] => {
        const parsed = new XPathAnalyzer(xpath).parse();
        expect(parsed.type).to.equal(ABSOLUTE_LOCATION_PATH);
        return (parsed as any).steps as StepNode[];
    };

    it('re-expands `//Button[2]` to descendant::Button / parent::node() / child::Button[2]', () => {
        const steps = stepsOf('//Button[2]');
        optimizeDoubleSlash(steps, false);
        expect(steps.map((s) => s.axis)).to.deep.equal([DESCENDANT, PARENT, CHILD]);
        // The descendant step must NOT carry the positional predicate (it collects every Button)...
        expect(steps[0].predicates).to.have.length(0);
        // ...and the final child step keeps it (applied per parent).
        expect(steps[2].predicates).to.have.length(1);
    });

    it('re-expands `//Button[last()]` the same way', () => {
        const steps = stepsOf('//Button[last()]');
        optimizeDoubleSlash(steps, false);
        expect(steps.map((s) => s.axis)).to.deep.equal([DESCENDANT, PARENT, CHILD]);
        expect(steps[0].predicates).to.have.length(0);
    });

    it('does NOT re-expand a non-positional filter `//Button[@Name="x"]` (single descendant step)', () => {
        const steps = stepsOf('//Button[@Name="x"]');
        optimizeDoubleSlash(steps, false);
        expect(steps.map((s) => s.axis)).to.deep.equal([DESCENDANT]);
        // The filter rides along on the collapsed descendant step.
        expect(steps[0].predicates).to.have.length(1);
    });
});

describe('//Tag[n] per-parent semantics (end-to-end over a simulated tree)', () => {
    it('//Button[1] is the 1st Button of EACH parent', async () => {
        expect(await evalXPath('//Button[1]')).to.deep.equal(['b1a', 'b2a']);
    });

    it('//Button[2] is the 2nd Button of EACH parent', async () => {
        expect(await evalXPath('//Button[2]')).to.deep.equal(['b1b', 'b2b']);
    });

    it('//Button[last()] is the last Button of EACH parent', async () => {
        expect(await evalXPath('//Button[last()]')).to.deep.equal(['b1b', 'b2b']);
    });

    it('//Button[position()=1] is per-parent', async () => {
        expect(await evalXPath('//Button[position()=1]')).to.deep.equal(['b1a', 'b2a']);
    });
});
