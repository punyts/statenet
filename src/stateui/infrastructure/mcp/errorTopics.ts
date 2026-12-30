/**
 * The guide topics that explain error codes. The topics are the agent edge's guide (stateui-mcp); the tools name a
 * topic in an error body (`guide`), so the table lives with them. A test in stateui-mcp checks every topic named here
 * exists
 */

/**
 * The topic that explains each tool error code `fail()` gives (K1.3 of the guide-tool epic). A code with no topic that
 * explains it (such as `invalid-argument` or `not-found`, whose message says it all) is left out, and its error body
 * gets no `guide` field
 */
export const TOOL_CODE_TOPICS: Readonly<Record<string, string>> = Object.freeze({
    'conflict': 'revisions',
    'duplicate-name': 'revisions',
    'in-use': 'revisions',
    'missing-parts': 'parts',
    'missing-path': 'paths',
    'invalid-path': 'paths',
    'unknown-path': 'paths',
    'not-a-node': 'paths',
    'invalid-target': 'paths',
    'unknown-screen': 'paths',
    'not-rendered': 'paths',
    'logic-guard': 'logic',
    'not-waiting': 'logic',
    'no-logic': 'live-view',
    'unknown-command': 'live-view',
    'browser-unavailable': 'live-view'
});

/**
 * The topic that explains each family of validation codes of the app's error catalog (`ERROR_CATALOG`): a prefix is a
 * family of `ERROR_PREFIXES` or a longer part of one, down to a single code, and the longest prefix a code starts
 * with wins. A family with no topic that explains it (such as `SUI-LAYOUT` or `SUI-ON`) is left out
 */
export const VALIDATION_PREFIX_TOPICS: Readonly<Record<string, string>> = Object.freeze({
    'SUI-LOGIC': 'logic',
    'SUI-LOGIC-FUNCTION': 'functions',
    'SUI-LOGIC-TIME': 'schedules',
    'SUI-LOGIC-CRON': 'schedules',
    'SUI-LOGIC-MAIL': 'communication',
    'SUI-MODULE': 'modules',
    'SUI-USES': 'parts',
    'SUI-USES-NEEDS': 'modules',
    'SUI-ROUTE': 'paths',
    'SUI-LINK': 'links',
    'SUI-LAYOUT-UNSUPPORTED': 'spacing',
    'SUI-NODE-MISSING': 'paths',
    'SUI-INSTANCE': 'live-view',
    'SUI-DOC-ORDER': 'keys',
    'SUI-STATE-TOKEN': 'keys',
    'SUI-THEME-TOKEN': 'keys',
    'SUI-RUN-ICON': 'keys',
    'SUI-DOC-ICON': 'keys',
    'SUI-DOC-EPHEMERAL': 'saving',
    'SUI-STATE-PAINT': 'drawing',
    'SUI-STATE-LABEL': 'drawing',
    'SUI-RUN-DRAW': 'drawing',
    'SUI-DOC-LIMIT-SCENES': 'scene3d',
    'SUI-RUN-3D': 'scene3d-models',
    'SUI-RUN-CAP': 'scene3d-models'
});

/** True when `code` is `prefix` or starts with `prefix` and a dash: "SUI-LOGIC" covers "SUI-LOGIC-PATH", not "SUI-LOGICAL" */
function inFamily(code: string, prefix: string): boolean {
    return code === prefix || code.startsWith(`${prefix}-`);
}

/** The topic that explains an error code: a tool code by name, a validation code by its longest mapped prefix; undefined when none does */
export function guideFor(code: string): string | undefined {
    if (Object.hasOwn(TOOL_CODE_TOPICS, code)) return TOOL_CODE_TOPICS[code];
    let best: string | undefined;
    for (const prefix of Object.keys(VALIDATION_PREFIX_TOPICS)) {
        if (inFamily(code, prefix) && (best === undefined || prefix.length > best.length)) best = prefix;
    }
    return best === undefined ? undefined : VALIDATION_PREFIX_TOPICS[best];
}
