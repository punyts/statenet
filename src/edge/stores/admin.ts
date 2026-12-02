import type { FeedbackKind } from './feedback.js';

/** The numbers on the admin overview */
export interface Overview {
    readonly people: number;
    readonly peopleThisWeek: number;
    readonly agentThisMonth: number;
    readonly agentToday: number;
    readonly paid: number;
    readonly given: number;
    readonly openFeedback: number;
}

/** One person on the admin People page, in the order they first signed in */
export interface PersonRow {
    /** 1 for the first person to sign in */
    readonly place: number;
    readonly id: string;
    readonly name: string;
    readonly email: string | null;
    readonly emailVerified: boolean;
    readonly createdAt: Date;
    readonly spent: number;
    readonly paid: number;
    readonly given: number;
    readonly lastAgentUse: Date | null;
    /** Their place in the beta org (1 for the first to join), or null when they hold none */
    readonly betaPlace: number | null;
}

/** One message on the admin Feedback page */
export interface FeedbackRow {
    readonly id: string;
    readonly kind: FeedbackKind;
    readonly text: string;
    readonly status: 'open' | 'done';
    readonly userId: string;
    readonly userName: string;
    readonly email: string | null;
    readonly appId: string | null;
    readonly appName: string | null;
    readonly context: Readonly<Record<string, string>>;
    readonly userAgent: string | null;
    readonly at: Date;
    readonly handledAt: Date | null;
}

export interface FeedbackFilter {
    readonly status?: 'open' | 'done';
    readonly kind?: FeedbackKind;
}

/** Who may open the admin pages: people whose verified email is in the server's list */
export interface AdminListStore {
    /** Whether the list names anyone */
    readonly any: boolean;
    is(userId: string): Promise<boolean>;
}

/** What the admin pages read and change, across every person */
export interface AdminStore {
    overview(): Promise<Overview>;
    people(betaOrg?: string): Promise<PersonRow[]>;
    personName(userId: string): Promise<string | undefined>;
    /** Gives a person agent use, as a gift on their ledger */
    give(input: { readonly userId: string; readonly dollars: number; readonly note: string; readonly by: string }): Promise<void>;
    feedback(filter?: FeedbackFilter): Promise<FeedbackRow[]>;
    setFeedbackStatus(id: string, status: 'open' | 'done', by: string): Promise<boolean>;
}
