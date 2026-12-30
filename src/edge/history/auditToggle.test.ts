import { describe, expect, it } from 'vitest';
import type { UiToolDefinition } from '../../stateui/index.js';
import { guardAuditToggle } from './auditToggle.js';

const written: Array<Readonly<Record<string, unknown>>> = [];
const TOOLS: UiToolDefinition[] = [
    {
        name: 'ui_data_write',
        description: '',
        inputSchema: { type: 'object', properties: {} } as never,
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as never,
        run: (args) => {
            written.push(args);
            return { isError: false, body: {} };
        }
    }
];

describe('guardAuditToggle', () => {
    it("should refuse a builder's audit and let a manager's through, and every write without one", async () => {
        // Arrange
        const builder = guardAuditToggle(TOOLS, async () => false);
        const manager = guardAuditToggle(TOOLS, async () => true);
        const write = (tools: UiToolDefinition[], args: Record<string, unknown>) => tools[0]?.run(args);

        // Act
        const refused = await write(builder, { dataset: 'notes', audit: false, operations: [] });
        const records = await write(builder, { dataset: 'notes', operations: [{ op: 'remove', path: 'a' }] });
        const turned = await write(manager, { dataset: 'notes', audit: false, operations: [] });

        // Assert
        expect(refused).toMatchObject({ isError: true, body: { error: 'forbidden' } });
        expect(records?.isError).toBe(false);
        expect(turned?.isError).toBe(false);
        expect(written.map((args) => args['audit'])).toEqual([undefined, false]);
    });
});
