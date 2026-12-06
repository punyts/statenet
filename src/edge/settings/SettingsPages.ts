import type { IncomingMessage, ServerResponse } from 'node:http';
import type { OrgStore } from '../stores/orgs.js';
import type { User } from '../accounts/identity.js';
import type { PageLook } from '../http/pages.js';

/**
 * Sends the system seed's app `name` as the page, in the person's look and language, with the data it writes into the
 * app once it is ready (by state path), opened on the screen `start` when not its first
 */
export type SendSeedPage = (request: IncomingMessage, response: ServerResponse, look: PageLook, name: string, title: string, data: Record<string, unknown>, status?: number, start?: string) => Promise<void>;

/** A workspace whose connections and data the person manages: their own (`own`), or an org's they are an admin or owner of */
export interface ManagedWorkspace {
    readonly id: string;
    readonly name: string;
    readonly own?: boolean;
}

/** The workspaces a person manages: their own, then their orgs' where they are an admin or owner */
export async function managedWorkspaces(orgs: OrgStore, user: User): Promise<ManagedWorkspace[]> {
    const own: ManagedWorkspace = { id: user.id, name: 'Yours', own: true };
    const theirs = (await orgs.of(user.id)).filter((org) => org.role === 'owner' || org.role === 'admin').map((org) => ({ id: org.workspaceId, name: org.name }));
    return [own, ...theirs];
}

/** The workspace menu's records in their order (an id may be a number): the person's own named `own` in their language */
export function workspaceRecords(workspaces: readonly ManagedWorkspace[], own: string): Record<string, { id: string; name: string }> {
    return Object.fromEntries(workspaces.map((workspace, index) => [recordKey(index), { id: workspace.id, name: workspace.own === true ? own : workspace.name }]));
}

/** A key of a map of records: a record's own id may be a number, which a JSON object would reorder */
export const recordKey = (index: number): string => `r${index}`;
