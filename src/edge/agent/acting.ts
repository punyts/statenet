import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The id of Magnetic's own agent, the actor of the changes its turns make in the editor (docs/design/statenet-write-token.md,
 * "As built: the actor"); an agent signed in as a person has an id of its own (`AgentTokens`)
 */
export const MAGNETIC_AGENT_ID = '00000000-0000-4000-8000-00000000a6e7';

const acting = new AsyncLocalStorage<string>();

/** The agent whose work runs now, which a workspace's services name as the actor of their writes; undefined for a person's own */
export function actingAgent(): string | undefined {
    return acting.getStore();
}

/** Runs `work` as the agent `agentId`: every part write and token it makes, awaited or not, names that agent */
export function asAgent<T>(agentId: string, work: () => T | Promise<T>): Promise<T> {
    return acting.run(agentId, async () => work());
}
