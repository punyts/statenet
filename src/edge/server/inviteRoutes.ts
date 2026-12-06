import type { AccountStore, OrgStore } from '../stores/index.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { OrgError } from '../stores/orgs.js';
import { type User } from '../accounts/identity.js';
import { inviteData } from '../orgs/OrgApp.js';
import type { SendSeedPage } from '../settings/SettingsPages.js';
import type { PageLook } from '../http/pages.js';
import { orgTextsOf } from '../http/orgText.js';

export interface InviteRouteContext {
    readonly orgs: OrgStore;
    readonly accounts: AccountStore;
    readonly signedIn: (request: IncomingMessage) => Promise<{ readonly user: User } | undefined>;
    /** The page's look: the person's choices, or the browser's language when nobody is signed in */
    readonly lookOf: (request: IncomingMessage, userId: string | undefined) => Promise<PageLook>;
    readonly readForm: (request: IncomingMessage) => Promise<URLSearchParams>;
    /** Sends an app of the system seed as the page */
    readonly sendSeedPage: SendSeedPage;
    readonly wantsJson: (request: IncomingMessage) => boolean;
    readonly sendJson: (response: ServerResponse, status: number, body: unknown) => void;
    readonly redirect: (response: ServerResponse, location: string, cookie?: string) => void;
    /** Starts a session for the person and answers its cookie, replacing whoever was signed in in this browser */
    readonly startSession: (request: IncomingMessage, userId: string) => Promise<string>;
    /** The server's name, which an invite the server sent comes from */
    readonly serverName: () => string;
    /** Never given the address or the token */
    readonly report: (message: string, fields: Record<string, unknown>) => void;
}

export const INVITE_PATH = /^\/invites\/([A-Za-z0-9_-]{43})$/;

/**
 * An invite's link, `/invites/<token>` (docs/design/magnetic-orgs-and-invites.md), signed in or not. The link came to
 * the invited address, so Join signs in as that address's account (made now when there is none), accepts the invite
 * and opens the org. Answers true when it handled the request
 */
export function inviteRoutes(context: InviteRouteContext) {
    const { orgs, accounts } = context;
    return async (request: IncomingMessage, response: ServerResponse, method: string, path: string): Promise<boolean> => {
        const match = INVITE_PATH.exec(path);
        if (match === null || (method !== 'GET' && method !== 'POST')) return false;
        const token = match[1] as string;
        const who = await context.signedIn(request);
        const look = await context.lookOf(request, who?.user.id);
        const invite = await orgs.invitation(token);
        const signedInAs = invite !== undefined && who?.user.email?.toLowerCase() === invite.email;
        const show = async (status: number, error?: string): Promise<void> => {
            const name = signedInAs || invite === undefined ? undefined : (await accounts.byVerifiedEmail(invite.email))?.name;
            const page = inviteData({ look, token, from: invite?.invitedBy ?? context.serverName(), ...(invite !== undefined && { invite }), ...(signedInAs && { signedInAs }), ...(name !== undefined && { name }), ...(error !== undefined && { error }) });
            await context.sendSeedPage(request, response, look, 'magnetic-invite', page.title, { ...page.data }, status);
        };
        if (method === 'POST' && invite === undefined && context.wantsJson(request)) {
            context.sendJson(response, 404, { message: orgTextsOf(look.language)['orgs.inviteGone'] });
            return true;
        }
        if (method === 'GET' || invite === undefined) {
            await show(invite === undefined ? 404 : 200);
            return true;
        }
        const form = await context.readForm(request);
        try {
            const user = signedInAs && who !== undefined ? who.user : await accounts.signInByEmail(invite.email, form.get('name') ?? undefined);
            const org = await orgs.accept(token, user.id);
            context.report('Joined an org by invite', { org: org.id, userId: user.id, newSession: user.id !== who?.user.id });
            context.redirect(response, `/settings/orgs/${org.id}`, user.id === who?.user.id ? undefined : await context.startSession(request, user.id));
        } catch (error) {
            if (!(error instanceof OrgError)) throw error;
            if (context.wantsJson(request)) context.sendJson(response, error.status, { message: error.message });
            else await show(error.status, error.message);
        }
        return true;
    };
}
