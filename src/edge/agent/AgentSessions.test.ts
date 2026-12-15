import { describe, expect, it } from 'vitest';
import { AgentSessions } from './AgentSessions.js';
import { BROWSER_TOOLS, withheldTools } from './AgentTurns.js';
import { agentSystemPrompt, KNOWLEDGE_INSTRUCTIONS, magneticInstructions } from './instructions.js';

describe('AgentSessions', () => {
    it('should keep one session per workspace, ending the one before', () => {
        // Arrange
        const sessions = new AgentSessions();
        const first = sessions.mint('ws-a');

        // Act
        const second = sessions.mint('ws-a');
        const other = sessions.mint('ws-b');

        // Assert
        expect(sessions.workspaceOf(first)).toBeUndefined();
        expect(sessions.workspaceOf(second)).toBe('ws-a');
        expect(sessions.workspaceOf(other)).toBe('ws-b');
        expect(sessions.size).toBe(2);
    });

    it('should know no workspace for a token it did not make, or one that ended', () => {
        // Arrange
        const sessions = new AgentSessions();
        const token = sessions.mint('ws-a');

        // Act
        sessions.end('ws-a');

        // Assert
        expect(sessions.workspaceOf(token)).toBeUndefined();
        expect(sessions.workspaceOf('made-up')).toBeUndefined();
        expect(sessions.workspaceOf(undefined)).toBeUndefined();
    });
});

describe("The agent's browser tools", () => {
    it('should withhold them, and the answer tools, from an agent without a browser', () => {
        // Act
        const without = withheldTools(false);
        const withBrowser = withheldTools(true);

        // Assert
        for (const name of BROWSER_TOOLS) expect(without.has(name)).toBe(true);
        for (const name of BROWSER_TOOLS) expect(withBrowser.has(name)).toBe(false);
        expect(withBrowser.has('ui_call_answer')).toBe(true);
        expect(withBrowser.has('ui_effect_answer')).toBe(true);
    });

    it('should tell an agent with a browser to look at what it built, and one without that it cannot', () => {
        // Act
        const withBrowser = magneticInstructions(true, 40);
        const without = magneticInstructions(false, 40);

        // Assert
        expect(withBrowser).toContain('then ui_screenshot each screen you changed');
        expect(withBrowser).not.toContain('are not available here');
        expect(without).toContain('ui_preview, ui_screenshot and ui_interact are not available here');
    });

    it('should tell the agent that the person already watches the live view, which an MCP client is told to open', () => {
        // Act
        const instructions = agentSystemPrompt({ categoryIndex: [], presets: [] }, true, 40);

        // Assert
        expect(instructions).toContain('open its url in a browser for the user');
        expect(instructions).toContain('which the person already watches: do not open one for them');
    });

    it('should tell the agent the tool-call limit of a turn from the limits', () => {
        // Act
        const instructions = magneticInstructions(false, 25);

        // Assert
        expect(instructions).toContain('Each turn has a limit of 25 tool calls');
        expect(instructions).not.toContain('{toolCalls}');
    });
});

describe("The agent's knowledge instructions", () => {
    it('should tell the agent how to use knowledge_search only when the server has it', () => {
        // Act
        const withKnowledge = agentSystemPrompt({ categoryIndex: [], presets: [] }, false, 40, true);
        const without = agentSystemPrompt({ categoryIndex: [], presets: [] }, false, 40);

        // Assert
        expect(withKnowledge).toContain(KNOWLEDGE_INSTRUCTIONS);
        expect(without).not.toContain('knowledge_search');
    });
});
