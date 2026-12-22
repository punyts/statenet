import { report } from '@punyts/core';
import { type AgentSpend, type BudgetLimits, type BudgetRefusal, type BudgetStore, type ChargeDetail, DEFAULT_BUDGETS, ledgerTokens } from '../../../stores/agent.js';
import { dayKey, SYSTEM_RECORDS, textKey, type CreditRecord, type UsageRecord } from '../../layout.js';
import type { JsonObject } from '../../lookups.js';
import { collection, recordAt, remove, set, type EdgeRecords, type EdgeWrite } from '../../records.js';
import { asJson, roundTo } from './shared.js';

/** Days of spend kept: past the longest window a budget is checked over (a month), with a year's spend kept to see */
export const SPEND_DAYS = 400;

/** The collections of per-day spend: a person's (`spend`), a workspace's by person and app (`usage`), the server's (`serverSpend`) */
const DAILY = ['spend', 'usage', 'serverSpend'] as const;

/**
 * A person's spend in their own workspace, ever (`spendOwn`, `{ dollars }`): what their credit pays for, kept whole
 * since the days it sums are pruned
 */
const OWN = 'spendOwn';

const DAY_MS = 86_400_000;

/** Dollars as the ledger kept a request's: to the millionth */
const micros = (dollars: number): number => roundTo(dollars, 6);

/** The dollars of a `{ dollars }` record */
const dollarsOf = (value: unknown): number => (typeof value === 'object' && value !== null && typeof (value as { dollars?: unknown }).dollars === 'number' ? (value as { dollars: number }).dollars : 0);

/** The key of a workspace's usage of one person in one app */
const usageKey = (userId: string, appId: string | undefined): string => textKey(`${userId}\n${appId ?? ''}`);

/**
 * What agent turns have cost, summed by day (docs/design/edge-state.md): each request adds to the person's spend of the
 * day (`spend.<dayKey>`, wherever it was), to the usage of the workspace that pays, by person and app
 * (`usage.<dayKey>.<textKey(userId\nappId)>`, in the workspace's owner's records), and to the server's spend of the day
 * (`serverSpend.<dayKey>`, in the system owner's). A turn in a person's own workspace is paid by what they bought or
 * were given (`credits`); one in an org's within the day's limit per person and the server's month. The turn that
 * crosses a limit finishes, and the next is refused. A window reads only the days it needs, and days older than
 * `SPEND_DAYS` are pruned when a request is added
 */
export class Budgets implements BudgetStore {
    constructor(
        private readonly records: EdgeRecords,
        readonly limits: BudgetLimits = DEFAULT_BUDGETS,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** The day keys of this UTC month so far, today last */
    private monthDays(): string[] {
        const now = this.now();
        const days: string[] = [];
        for (let day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1); day <= now.getTime(); day += DAY_MS) days.push(dayKey(new Date(day)));
        return days;
    }

    /** The deletes of the days of spend older than `SPEND_DAYS` */
    private pruned(records: JsonObject): EdgeWrite[] {
        const oldest = dayKey(new Date(this.now().getTime() - SPEND_DAYS * DAY_MS));
        return DAILY.flatMap((name) => Object.keys(collection(records, name)).filter((day) => day < oldest).map((day) => remove(name, day)));
    }

    /** The writes that add a request to a workspace's usage of the day */
    private usageWrites(records: JsonObject, day: string, userId: string, dollars: number, detail: ChargeDetail): EdgeWrite[] {
        const key = usageKey(userId, detail.appId);
        const held = recordAt(records, 'usage', day, key) as UsageRecord | undefined;
        const tokens = detail.usage === undefined ? undefined : ledgerTokens(detail.usage);
        const usage: UsageRecord = {
            userId,
            ...(detail.appId !== undefined && { appId: detail.appId }),
            requests: (held?.requests ?? 0) + 1,
            dollars: micros((held?.dollars ?? 0) + dollars),
            inputTokens: (held?.inputTokens ?? 0) + (tokens?.input_tokens ?? 0),
            outputTokens: (held?.outputTokens ?? 0) + (tokens?.output_tokens ?? 0),
            cacheCreationInputTokens: (held?.cacheCreationInputTokens ?? 0) + (tokens?.cache_creation_input_tokens ?? 0),
            cacheReadInputTokens: (held?.cacheReadInputTokens ?? 0) + (tokens?.cache_read_input_tokens ?? 0),
            webSearches: (held?.webSearches ?? 0) + (detail.usage?.server_tool_use?.web_search_requests ?? 0)
        };
        return [set(asJson(usage), 'usage', day, key)];
    }

    async spent(userId: string): Promise<AgentSpend> {
        const records = await this.records.read(userId);
        const server = await this.records.read(SYSTEM_RECORDS);
        const credit = Object.values(collection(records, 'credits')).reduce((sum, credit) => sum + ((credit as unknown as CreditRecord).dollars ?? 0), 0);
        return {
            today: dollarsOf(recordAt(records, 'spend', dayKey(this.now()))),
            own: dollarsOf(recordAt(records, OWN)),
            month: micros(this.monthDays().reduce((sum, day) => sum + dollarsOf(recordAt(server, 'serverSpend', day)), 0)),
            credit: Math.max(0, roundTo(credit, 2))
        };
    }

    /**
     * Whether the user may start a turn in the workspace now: in their own, while what they bought or were given lasts;
     * in an org's, within the day's limit per person and the server's month (the org's own budget is the edge's check).
     * The decision is reported under `statenet.budget` (never the amounts)
     */
    async check(userId: string, workspaceId: string): Promise<BudgetRefusal> {
        const { decision, refusal } = await this.decide(userId, workspaceId);
        report('statenet.budget', 'Budget checked', { userId, decision });
        return refusal;
    }

    private async decide(userId: string, workspaceId: string): Promise<{ decision: 'allowed' | 'no-credit' | 'credit-used' | 'monthly' | 'daily'; refusal: BudgetRefusal }> {
        const spent = await this.spent(userId);
        const still = ' Everything else still works: your apps, editing by hand and sharing.';
        if (workspaceId === userId) {
            const buy = this.limits.canBuy === true ? ' Add some under Agent use on Your apps.' : '';
            if (spent.credit === 0) return { decision: 'no-credit', refusal: `The agent in your own apps runs on agent use you add, and you have none.${buy}${still}` };
            if (spent.own >= spent.credit) return { decision: 'credit-used', refusal: `You have used the agent use you added.${buy}${still}` };
            return { decision: 'allowed', refusal: undefined };
        }
        if (spent.month >= this.limits.monthly) return { decision: 'monthly', refusal: 'The agent budget of this server is used for this month. Everything else still works, and the agent will be back next month.' };
        if (this.limits.dailyPerUser !== undefined && spent.today >= this.limits.dailyPerUser) return { decision: 'daily', refusal: "You have used today's agent budget. Everything else still works, and the agent will be back tomorrow (UTC)." };
        return { decision: 'allowed', refusal: undefined };
    }

    async workspaceSpent(workspaceId: string): Promise<number> {
        const records = await this.records.read(workspaceId);
        let spent = 0;
        for (const day of this.monthDays()) for (const usage of Object.values(collection(records, 'usage', day))) spent += (usage as unknown as UsageRecord).dollars;
        return micros(spent);
    }

    async workspaceSpend(workspaceId: string): Promise<Array<{ readonly userId: string; readonly appId: string | null; readonly dollars: number; readonly requests: number }>> {
        const records = await this.records.read(workspaceId);
        const sums = new Map<string, { userId: string; appId: string | null; dollars: number; requests: number }>();
        for (const day of this.monthDays()) {
            for (const [key, value] of Object.entries(collection(records, 'usage', day))) {
                const usage = value as unknown as UsageRecord;
                const sum = sums.get(key) ?? { userId: usage.userId, appId: usage.appId ?? null, dollars: 0, requests: 0 };
                sum.dollars += usage.dollars;
                sum.requests += usage.requests;
                sums.set(key, sum);
            }
        }
        return [...sums.values()].map((sum) => ({ ...sum, dollars: micros(sum.dollars) })).sort((a, b) => b.dollars - a.dollars);
    }

    /**
     * Adds what a request cost: to the person's day first (with their own workspace's usage when it is theirs), then to
     * the paying workspace's usage, then to the server's day. Its tokens are the sum of every sampling the request
     * billed, as its dollars are (`ledgerTokens`)
     */
    async charge(userId: string, dollars: number, detail: ChargeDetail = {}): Promise<void> {
        report('statenet.budget', 'Budget charged', { userId, ...(detail.model !== undefined && { model: detail.model }) });
        const cost = micros(dollars);
        const day = dayKey(this.now());
        const workspaceId = detail.workspaceId ?? userId;
        const own = workspaceId === userId;
        await this.records.change(userId, (records) => ({
            writes: [
                ...this.pruned(records),
                set({ dollars: micros(dollarsOf(recordAt(records, 'spend', day)) + cost) }, 'spend', day),
                ...(own ? [set({ dollars: micros(dollarsOf(recordAt(records, OWN)) + cost) }, OWN), ...this.usageWrites(records, day, userId, cost, detail)] : [])
            ],
            result: undefined
        }));
        if (!own) {
            await this.records.change(workspaceId, (records) => ({ writes: [...this.pruned(records), ...this.usageWrites(records, day, userId, cost, detail)], result: undefined }));
        }
        await this.records.change(SYSTEM_RECORDS, (records) => ({
            writes: [...this.pruned(records), set({ dollars: micros(dollarsOf(recordAt(records, 'serverSpend', day)) + cost) }, 'serverSpend', day)],
            result: undefined
        }));
    }
}
