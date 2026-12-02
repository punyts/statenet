/** What a person can send from the editor's bug button */
export const FEEDBACK_KINDS = ['bug', 'comment', 'feature'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

/** The longest a message may be, in characters */
export const MAX_FEEDBACK_LENGTH = 4000;
/** How many messages one person may send in an hour */
export const FEEDBACK_PER_HOUR = 20;

export interface FeedbackInput {
    readonly userId: string;
    readonly kind: FeedbackKind;
    readonly text: string;
    readonly workspaceId?: string;
    readonly appId?: string;
    readonly appName?: string;
    readonly context?: Readonly<Record<string, string>>;
    readonly userAgent?: string;
}

/** One message, as the operator reads it */
export interface FeedbackEntry {
    readonly id: string;
    readonly kind: FeedbackKind;
    readonly text: string;
    readonly userId: string;
    readonly userName: string;
    readonly email: string | null;
    readonly appId: string | null;
    readonly appName: string | null;
    readonly context: Readonly<Record<string, string>>;
    readonly userAgent: string | null;
    readonly at: Date;
}

/** Bugs, comments and feature requests sent from the editor */
export interface FeedbackStore {
    /** How many the person sent in the last hour */
    sentLastHour(userId: string): Promise<number>;
    /** Keeps a message; its id */
    add(input: FeedbackInput): Promise<string>;
    /** The latest messages, the newest first, with who sent them */
    latest(limit?: number): Promise<FeedbackEntry[]>;
}
