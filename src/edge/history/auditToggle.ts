import { fail } from '../../stateui/infrastructure/mcp/toolKit.js';
import type { UiToolDefinition } from '../../stateui/index.js';

/** The tool whose `audit` turns a dataset's change log on or off */
const DATA_WRITE_TOOL = 'ui_data_write';

/**
 * The agent's tools for one person, where `ui_data_write`'s `audit` (a dataset's change log on or off,
 * docs/design/stateui-hard-ip-gaps.md, G8) is refused unless the person manages the workspace, as on the Data page:
 * otherwise a builder could stop the log, change records unseen and start it again
 */
export function guardAuditToggle(tools: readonly UiToolDefinition[], manages: () => Promise<boolean>): UiToolDefinition[] {
    return tools.map((tool) =>
        tool.name !== DATA_WRITE_TOOL
            ? tool
            : {
                  ...tool,
                  run: async (args) => {
                      if (args['audit'] !== undefined && !(await manages())) return fail('forbidden', 'Only an admin or owner of the workspace turns a dataset\'s change log on or off (the Data page or audit).');
                      return tool.run(args);
                  }
              }
    );
}
