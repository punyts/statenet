import type { UiBuilderUseCases } from '../../config/createUiBuilder.js';
import { NO_PREVIEW_MESSAGE } from '../../application/use-cases/RunCommand.js';
import type { AgentEffectAnswer, AppEffects } from '../sync/AppEffects.js';
import type { AppAuthorities } from '../sync/AppAuthorities.js';
import type { AppCalls } from '../sync/AppCalls.js';
import type { InstanceViews } from '../preview/InstanceViews.js';
import type { PreviewHub } from '../preview/PreviewHub.js';
import type { RunCommandInput, RunCommandResult } from '../../application/use-cases/RunCommand.js';
import type { LiveViews } from '../preview/LiveViews.js';
import type { LogicAnswer, LogicEffectAnswer } from '@punyts/stateui-app/core';
import { isRunTarget, RUN_APP_FIELDS, runName, runTargets } from './runTarget.js';
import type { RunTarget } from './runTarget.js';
import { defineInput, documentPath, fail, READ_ONLY, succeed, WRITES } from './toolKit.js';
import type { ToolOutcome, UiToolDefinition } from './toolKit.js';

const LOGIC_TRACE = defineInput({
    ...RUN_APP_FIELDS,
    limit: { type: 'integer', minimum: 1, maximum: 25, description: 'How many of the latest runs to return (default 10, at most 25)' },
    clear: { type: 'boolean', description: 'true: empty the trace after reading it, so the next read shows only what happens after' }
});

const COMMAND = defineInput({
    ...RUN_APP_FIELDS,
    target: { type: 'string', required: true, description: 'A node under app or a screen, such as "app.children.main.children.toasts" or "screens.home.children.list" (a leading "$." is allowed); for navigate, a screen name' },
    command: { type: 'string', required: true, description: 'A command the target component declares (ui_component_get lists them), or "navigate"' },
    value: { type: 'json', description: 'The payload, for the commands that take one; for navigate, the params of the screen as an object' }
});

/** The longest ui_events_read waits for an event */
export const MAX_EVENTS_WAIT_MS = 120_000;

const EVENTS_READ = defineInput({
    ...RUN_APP_FIELDS,
    since: { type: 'integer', minimum: 0, description: 'The cursor a previous call returned: only newer events come back. Without it every queued event comes back' },
    cursor: { type: 'integer', minimum: 0, description: 'The same as since' },
    waitMs: { type: 'integer', minimum: 0, maximum: MAX_EVENTS_WAIT_MS, description: `With no newer event queued, wait up to this many milliseconds (at most ${MAX_EVENTS_WAIT_MS}) for the next one, to listen for what a person does in the app` }
});

const CALL_ANSWER = defineInput({
    ...RUN_APP_FIELDS,
    id: { type: 'string', required: true, description: 'The id of the logic.call event from ui_events_read' },
    status: { type: 'string', required: true, enum: ['accepted', 'rejected'], description: 'accepted gives the machine $result.value; rejected gives it $result.reason' },
    value: { type: 'json', description: 'The answer, for accepted' },
    reason: { type: 'string', description: 'Why, for rejected; shown to the machine as $result.reason' }
});

const EFFECT_ANSWER = defineInput({
    ...RUN_APP_FIELDS,
    id: { type: 'string', required: true, description: 'The id of the logic.effect event from ui_events_read' },
    records: { type: 'json', description: 'The records of the answer, a list in the order to show them; each holds its primary key in the field the effect names' },
    first: { type: 'integer', minimum: 0, description: 'The position of the first record in the window; 0 when absent' },
    total: { type: 'integer', minimum: 0, description: 'How many records there are in all, for the window and the status' },
    value: { type: 'json', description: 'A value the effect writes at its value path' },
    error: { type: 'string', description: 'Why the request failed, instead of an answer: the status becomes error with this reason' }
});

function invalidArgument(parsed: { argument: string; message: string }): ToolOutcome {
    return fail('invalid-argument', parsed.message, { argument: parsed.argument });
}

export interface RunToolDependencies {
    readonly useCases: Pick<UiBuilderUseCases, 'findPartApp' | 'runPartCommand'>;
    readonly hub: PreviewHub;
    readonly liveViews: Pick<LiveViews, 'command'>;
    readonly calls: Pick<AppCalls, 'answer'>;
    /** The effects that wait for the agent; absent: ui_effect_answer finds none waiting */
    readonly effects?: Pick<AppEffects, 'answer'>;
    /** The trace of the logic that runs on the server; absent: ui_logic_trace answers that the logic does not run here */
    readonly logic?: Pick<AppAuthorities, 'traceOf' | 'clearTraceOf' | 'effectsOf'>;
    readonly instanceViews: Pick<InstanceViews, 'view' | 'namespace'>;
}


/** The run-time tools that need no browser: commands to the open views, the events of nodes with an `@id`, the logic trace and the answers to the logic's calls and effects */
export function createRunTools(dependencies: RunToolDependencies): readonly UiToolDefinition[] {
    const { useCases, hub, liveViews, calls, effects, logic, instanceViews } = dependencies;
    const resolve = runTargets({ useCases, instanceViews });

    /** The trace of the logic the target runs on the server */
    function traceOf(target: RunTarget, clear: boolean): ReturnType<AppAuthorities['traceOf']> {
        if (logic === undefined) return undefined;
        const namespace = instanceViews.namespace(target.part);
        const runs = logic.traceOf(namespace);
        if (clear) logic.clearTraceOf(namespace);
        return runs;
    }

    /** A command on the target: checked against the document the instance runs */
    function command(target: RunTarget, input: RunCommandInput): Promise<RunCommandResult> {
        return useCases.runPartCommand.execute(target.part, input);
    }

    return [
        {
            name: 'ui_events_read',
            description:
                'Run time: read the events the running app raised, oldest first, for the instance of an app part: "<id>.<event>" for each event of a node that carries an @id (payload { id, event, value, row }: value is the data of the event, row the record of a node in a row template), logic.failed, logic.call (payload { id, name, payload }; answer it with ui_call_answer) and logic.effect (payload { id, name, token, request }: an effect whose function the server does not have; answer it with ui_effect_answer). No chat turn carries them: read them after the user may have acted, or pass waitMs to wait for the next one, and pass the returned cursor as since next time. At most 500 are kept per app; a restart empties the queue. Reading changes nothing. Returns { app, events: [{ cursor, name, payload, at, view }], cursor }.',
            inputSchema: EVENTS_READ.schema,
            annotations: READ_ONLY,
            run: async (args) => {
                const parsed = EVENTS_READ.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const since = parsed.value.since ?? parsed.value.cursor;
                const target = await resolve(parsed.value);
                if (!isRunTarget(target)) return target;
                if (parsed.value.waitMs !== undefined) await hub.waitEvents(target.appId, since, parsed.value.waitMs);
                const { events, cursor } = hub.readEvents(target.appId, since);
                return succeed({ ...runName(target), events, cursor });
            }
        },
        {
            name: 'ui_logic_trace',
            description:
                'Run time: read the latest runs of the logic of an app\'s instance, newest last. A run has its cause (change, result, timer, answer, start, guard), the changed paths, and an event per machine, rule, table or guard whose trigger matched, with its chain step (depth) and outcome: fired (with the transition, the writes and, for a table, its winning row and the cell its inputs addressed), failed (with the reason), refused (a guard), condition (is, was or if was false, or no table row matched), other-state (the machine was in another state), unchanged (the value did not change), parent-removed (removed with its record), already-fired (once per chain) or debounced. Effects run after a chain (cause effect, with the writes of loading, an answer or a cached answer). Use it when a rule did not fire or fired twice. Reading changes nothing; clear empties the trace only. Returns { app, runs, effects }: effects lists each effect with the token of the request it last acted on, whether a call is running and how many answers its cache holds.',
            inputSchema: LOGIC_TRACE.schema,
            annotations: READ_ONLY,
            run: async (args) => {
                const parsed = LOGIC_TRACE.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { limit, clear } = parsed.value;
                const target = await resolve(parsed.value);
                if (!isRunTarget(target)) return target;
                const runs = traceOf(target, clear === true);
                if (runs === undefined) {
                    return fail('no-logic', 'The logic of this app does not run on the server: it has no logic, its logic did not start (see ui_validate), nothing has used the instance yet', runName(target));
                }
                return succeed({ ...runName(target), runs: runs.slice(-(limit ?? 10)), effects: logic?.effectsOf(instanceViews.namespace(target.part)) ?? [] });
            }
        },
        {
            name: 'ui_call_answer',
            description:
                'Run time: answer a "call" command of the logic of an app\'s instance: its logic.call event (ui_events_read) carries the id, procedure name and payload. The calling machine gets accepted with $result.value, or rejected with $result.reason, and moves on. The answer reaches the running logic only, never the definition. Returns { app, id, answered }; an id that is not waiting (answered already, or lost on a restart) is the error not-waiting.',
            inputSchema: CALL_ANSWER.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = CALL_ANSWER.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { id, status, value, reason } = parsed.value;
                const target = await resolve(parsed.value);
                if (!isRunTarget(target)) return target;
                const answer =
                    status === 'accepted'
                        ? { status: 'accepted' as const, ...(value !== undefined && { value: value as LogicAnswer['value'] }) }
                        : { status: 'rejected' as const, ...(reason !== undefined && { reason }) };
                if (!calls.answer(target.appId, id, answer)) return fail('not-waiting', 'No call with this id is waiting for an answer', { ...runName(target), id });
                return succeed({ ...runName(target), id, answered: true });
            }
        },
        {
            name: 'ui_effect_answer',
            description:
                'Run time: answer an effect whose function the server does not have, in the instance of an app: its logic.effect event (ui_events_read) carries the id, effect name, request token and request. Give records (a list, in display order), first, total and value, or error. It commits like a function\'s answer: records merge into the effect\'s data map by key, the window shows them by position from first with total, and the status becomes ready (or error with the reason). Only an effect\'s latest request waits; a newer one drops the older, whose id is then not waiting. The answer reaches the running logic only, never the definition. Returns { app, id, answered }; an id that is not waiting (answered already, replaced by a newer request, or lost on a restart) is the error not-waiting.',
            inputSchema: EFFECT_ANSWER.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = EFFECT_ANSWER.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { id, records, first, total, value, error } = parsed.value;
                if (records !== undefined && !Array.isArray(records)) return fail('invalid-argument', 'records must be a list of records', { argument: 'records' });
                if (error !== undefined && (records !== undefined || value !== undefined)) return fail('invalid-argument', 'Give an answer (records, value) or an error, not both', { argument: 'error' });
                const target = await resolve(parsed.value);
                if (!isRunTarget(target)) return target;
                const answer: AgentEffectAnswer =
                    error !== undefined
                        ? { error }
                        : {
                              answer: {
                                  ...(records !== undefined && { records: records as LogicEffectAnswer['records'] }),
                                  ...(first !== undefined && { first }),
                                  ...(total !== undefined && { total }),
                                  ...(value !== undefined && { value: value as LogicEffectAnswer['value'] })
                              }
                          };
                if (effects?.answer(target.appId, id, answer) !== true) return fail('not-waiting', 'No effect with this id is waiting for an answer', { ...runName(target), id });
                return succeed({ ...runName(target), id, answered: true });
            }
        },
        {
            name: 'ui_command',
            description:
                'Run time: run a component command in the open views of the instance of an app part, the headless page included: show a toast, focus a field, scroll to a record. In an app with screens, command "navigate" with a screen name as target and the params as value shows that screen. Nothing of the definition changes; a navigate moves the instance to the screen. Returns { app, revision, command, previewAttached, message }; with no view open the message says the command was not delivered (open one with ui_preview).',
            inputSchema: COMMAND.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = COMMAND.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { value } = parsed.value;
                const on = await resolve(parsed.value);
                if (!isRunTarget(on)) return on;
                const named = runName(on);
                const result = await command(on, { target: documentPath(parsed.value.target), command: parsed.value.command, ...(value !== undefined && { value }) });
                switch (result.kind) {
                    case 'issued': {
                        const delivered = liveViews.command(result.appId, result.command);
                        return succeed({
                            ...named,
                            revision: result.revision,
                            command: result.command,
                            previewAttached: delivered > 0,
                            message: delivered > 0 ? `delivered to ${delivered} open view${delivered === 1 ? '' : 's'}` : NO_PREVIEW_MESSAGE
                        });
                    }
                    case 'not-found':
                        return fail('not-found', 'No application with this id', named);
                    case 'invalid-target':
                        return fail('invalid-target', result.reason, { ...named });
                    case 'missing-path':
                        return fail('missing-path', `Nothing exists at ${result.missingAt}`, { ...named, target: result.target, missingAt: result.missingAt });
                    case 'not-a-node':
                        return fail('not-a-node', `${result.target} is not a node, so it has no commands`, { ...named, target: result.target });
                    case 'unknown-component':
                        return fail('unknown-component', `The component "${result.component}" at ${result.target} is not in the catalog`, {
                            ...named,
                            target: result.target,
                            component: result.component
                        });
                    case 'unknown-command':
                        return fail('unknown-command', `${result.component} does not declare the command "${result.command}"`, {
                            ...named,
                            target: result.target,
                            component: result.component,
                            command: result.command,
                            declared: result.declared
                        });
                    case 'invalid-value':
                        return fail('invalid-value', result.message, { ...named, command: result.command });
                    case 'unknown-screen':
                        return fail(
                            'unknown-screen',
                            result.screens.length === 0 ? `The app has no screens, so it cannot navigate to "${result.target}"` : `No screen is named "${result.target}"`,
                            { ...named, target: result.target, screens: result.screens }
                        );
                }
            }
        }
    ];
}
