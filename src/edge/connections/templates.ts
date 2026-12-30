import type { Connection, ConnectionAuth, ConnectionStore, Endpoint, HookDelivery, HookInput } from '../stores/connections.js';
import { CallRefused } from './guard.js';

/**
 * A connection ready to take for a common API: its base URL, how it signs in, its headers, endpoints with their maps
 * and pages, and its hooks. Taking one makes the connection; the person then enters its key or client secret, or
 * presses Connect. Provider names live here and in adapters, never in an app's logic
 */
export interface ConnectionTemplate {
    readonly name: string;
    readonly title: string;
    readonly summary: string;
    /** What it is used for, for search */
    readonly purposes: readonly string[];
    readonly baseUrl: string;
    /** An OAuth template's client id is empty: whoever takes it gives their app's */
    readonly auth: ConnectionAuth;
    readonly headers?: Readonly<Record<string, string>>;
    readonly endpoints: readonly Endpoint[];
    readonly hooks?: readonly HookInput[];
    /** The only hosts an endpoint's `leave` may send a person to (a hosted checkout); a connection of no template sends no one */
    readonly leaveHosts?: readonly string[];
    /** Made as each person's own (their mailbox, their calendar) */
    readonly person?: boolean;
    /** What the person enters after taking it, and where they get it */
    readonly secret: string;
}

/** A channel template's hook: checked by its adapter, read by the adapter of its template */
const channelHook = (check: string, threads = false): HookInput => ({
    name: 'inbound',
    check: { kind: 'adapter', adapter: check },
    deliver: { kind: 'channel', messages: 'messages', ...(threads ? { threads: 'threads' } : { deliveries: 'deliveries' }) }
});

/** The channel templates: email, texts and calls as channels, and the speech services a call uses (docs/design/communication.md, Ports) */
const CHANNEL_TEMPLATES: readonly ConnectionTemplate[] = [
    {
        name: 'jmap',
        title: 'JMAP mail',
        summary: 'A mailbox at a JMAP provider (Fastmail and others) as an email channel, sent and received',
        purposes: ['send and receive email', 'email channel of a team', 'a shared mailbox'],
        baseUrl: 'https://api.fastmail.com/jmap/session',
        auth: { kind: 'key', in: 'header', name: 'Authorization', prefix: 'Bearer ' },
        endpoints: [],
        hooks: [channelHook('mail-token')],
        secret: "An API token of the mailbox (Fastmail: Settings, Privacy and Security, API tokens, with mail and submission); another provider's session URL as the base URL. Give the inbound hook a secret, then the channel effect's watch starts the pushes"
    },
    {
        name: 'twilio-sms',
        title: 'Twilio texts',
        summary: 'Text messages sent and received from a phone number, with delivery reports',
        purposes: ['send a text message', 'receive text messages', 'sms to a customer'],
        baseUrl: 'https://api.twilio.com/2010-04-01',
        auth: { kind: 'none' },
        endpoints: [],
        hooks: [channelHook('twilio')],
        secret: "The named secrets accountSid, authToken and from (the number texts come from, +15551234567); the inbound hook's secret is the auth token too, and its address is the number's messaging webhook"
    },
    {
        name: 'twilio-voice',
        title: 'Twilio calls',
        summary: 'Phone calls to a number: answer, play speech, listen and hang up',
        purposes: ['answer phone calls', 'voice calls with a transcript', 'a phone line for the team'],
        baseUrl: 'https://api.twilio.com/2010-04-01',
        auth: { kind: 'none' },
        endpoints: [],
        hooks: [channelHook('twilio', true)],
        secret: "The named secrets accountSid and authToken; the inbound hook's secret is the auth token too, and its address is the number's voice webhook and call status callback"
    },
    {
        name: 'deepgram',
        title: 'Deepgram',
        summary: "Speech to text: a call's transcript",
        purposes: ['transcribe a call', 'speech to text', 'transcript of what was said'],
        baseUrl: 'https://api.deepgram.com',
        auth: { kind: 'key', in: 'header', name: 'Authorization', prefix: 'Token ' },
        endpoints: [],
        secret: 'An API key (console.deepgram.com, API Keys)'
    },
    {
        name: 'elevenlabs',
        title: 'ElevenLabs',
        summary: 'Text to speech: what a call says',
        purposes: ['speak text on a call', 'text to speech', 'a voice for the phone line'],
        baseUrl: 'https://api.elevenlabs.io',
        auth: { kind: 'key', in: 'header', name: 'xi-api-key' },
        endpoints: [],
        secret: 'An API key (elevenlabs.io, API Keys); optionally the named secret voice, the voice id calls speak with'
    }
];

const GOOGLE_AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';

/** The templates the server offers, by name */
export const CONNECTION_TEMPLATES: readonly ConnectionTemplate[] = [
    {
        name: 'github',
        title: 'GitHub',
        summary: "A repository's issues, and its events as they happen",
        purposes: ['issues of a repository', 'code changes as they happen', 'developer activity'],
        baseUrl: 'https://api.github.com',
        auth: { kind: 'key', in: 'header', name: 'Authorization', prefix: 'Bearer ' },
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
        endpoints: [
            {
                name: 'issues',
                method: 'GET',
                path: '/repos/{owner}/{repo}/issues',
                query: { state: 'open', per_page: '100' },
                map: { number: '$.number', title: '$.title', state: '$.state', author: '$.user.login', url: '$.html_url', updated: '$.updated_at' },
                pages: { kind: 'link', max: 5 }
            },
            { name: 'create-issue', method: 'POST', path: '/repos/{owner}/{repo}/issues', body: { title: '{title}', body: '{body}' } }
        ],
        hooks: [
            {
                name: 'events',
                check: { kind: 'hmac', header: 'X-Hub-Signature-256', algorithm: 'sha256', encoding: 'hex', prefix: 'sha256=' },
                deliver: { kind: 'dataset', dataset: 'github-events', map: { action: "coalesce($.action, '')", repository: '$.repository.full_name', sender: '$.sender.login' } }
            }
        ],
        secret: 'A fine-grained personal access token (GitHub, Settings, Developer settings); the hook\'s secret is the one you give the webhook'
    },
    {
        name: 'openweather',
        title: 'OpenWeather',
        summary: 'The weather now in a city',
        purposes: ['weather of a city', 'temperature now', 'forecast for a place'],
        baseUrl: 'https://api.openweathermap.org/data/2.5',
        auth: { kind: 'key', in: 'query', name: 'appid' },
        endpoints: [
            {
                name: 'current',
                method: 'GET',
                path: '/weather',
                query: { q: '{city}', units: 'metric' },
                map: { city: '$.name', temperature: '$.main.temp', feelsLike: '$.main.feels_like', humidity: '$.main.humidity', wind: '$.wind.speed' }
            }
        ],
        secret: 'An API key (openweathermap.org, API keys)'
    },
    {
        name: 'stripe',
        title: 'Stripe',
        summary: "Take a payment on Stripe's own checkout page, and hear when it is paid, failed or refunded",
        purposes: ['take a card payment', 'checkout for an order', 'payments and refunds', 'sell tickets or bookings online'],
        baseUrl: 'https://api.stripe.com',
        auth: { kind: 'key', in: 'header', name: 'Authorization', prefix: 'Bearer ' },
        leaveHosts: ['checkout.stripe.com'],
        endpoints: [
            {
                // A Checkout Session for one payment record: amount in the currency's minor unit (cents), payment the
                // record's key, of the record it is for; the person comes back to a screen of the app either way
                name: 'checkout',
                method: 'POST',
                path: '/v1/checkout/sessions',
                bodyKind: 'form',
                body: {
                    mode: 'payment',
                    'line_items[0][quantity]': '1',
                    'line_items[0][price_data][currency]': '{currency}',
                    'line_items[0][price_data][unit_amount]': '{amount}',
                    'line_items[0][price_data][product_data][name]': '{title}',
                    client_reference_id: '{payment}',
                    'metadata[payment]': '{payment}',
                    'metadata[for]': '{for}',
                    'payment_intent_data[metadata][payment]': '{payment}',
                    'payment_intent_data[metadata][for]': '{for}',
                    success_url: '{app.page}/screens/{back}',
                    cancel_url: '{app.page}/screens/{cancel}'
                },
                map: { providerId: '$.id' },
                leave: 'url'
            },
            {
                name: 'payment',
                method: 'GET',
                path: '/v1/checkout/sessions/{providerId}',
                map: {
                    providerId: '$.id',
                    amount: '$.amount_total / 100',
                    currency: '$.currency',
                    state: "$.payment_status == 'paid' || $.payment_status == 'no_payment_required' ? 'paid' : ($.status == 'expired' ? 'failed' : 'pending')",
                    for: '$.metadata.for'
                }
            }
        ],
        hooks: [
            {
                // Each event of a payment the app started merges into its payment record, by the record's key, only
                // when it moves the state forward (pending, then paid or failed, then refunded): Stripe sends events in
                // any order and again, so a late or repeated one changes nothing, and paidAt stays the first
                name: 'payments',
                check: { kind: 'adapter', adapter: 'stripe' },
                deliver: {
                    kind: 'dataset',
                    dataset: 'payments',
                    when: "$.data.object.metadata.payment != null && includes(['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed', 'checkout.session.expired', 'charge.refunded'], $.type) && ($.type != 'charge.refunded' || $.data.object.amount_refunded == $.data.object.amount)",
                    key: '$.data.object.metadata.payment',
                    forward: { field: 'state', rank: { pending: 0, paid: 1, failed: 1, refunded: 2 } },
                    map: {
                        state: "$.type == 'charge.refunded' ? 'refunded' : ($.type == 'checkout.session.async_payment_failed' || $.type == 'checkout.session.expired' ? 'failed' : ($.data.object.payment_status == 'paid' ? 'paid' : 'pending'))",
                        providerId: "$.type == 'charge.refunded' ? null : $.data.object.id",
                        amount: "$.type == 'charge.refunded' ? null : $.data.object.amount_total / 100",
                        currency: '$.data.object.currency',
                        for: '$.data.object.metadata.for',
                        paidAt: "$.type != 'charge.refunded' && $.data.object.payment_status == 'paid' ? now() : null"
                    }
                }
            }
        ],
        secret: "A restricted key of your Stripe account (dashboard.stripe.com, Developers, API keys) that may write Checkout Sessions; a test key (rk_test_ or sk_test_) until you go live. Then add a webhook endpoint at the payments hook's address, with the events checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, checkout.session.expired and charge.refunded, and give the hook its signing secret (whsec_)"
    },
    {
        name: 'mapbox-geocoding',
        title: 'Mapbox geocoding',
        summary: 'Places and their coordinates from an address',
        purposes: ['coordinates of an address', 'find a place on a map', 'geocode addresses'],
        baseUrl: 'https://api.mapbox.com',
        auth: { kind: 'key', in: 'query', name: 'access_token' },
        endpoints: [
            {
                name: 'forward',
                method: 'GET',
                path: '/search/geocode/v6/forward',
                query: { q: '{place}', limit: '5' },
                records: 'features',
                map: { name: '$.properties.full_address', longitude: '$.properties.coordinates.longitude', latitude: '$.properties.coordinates.latitude', kind: '$.properties.feature_type' }
            }
        ],
        secret: 'An access token (mapbox.com, Tokens)'
    },
    {
        name: 'gmail',
        title: 'Gmail',
        summary: "A person's own mailbox: their messages, found by a search; and email as a channel, sent and received",
        purposes: ['my email messages', 'read my mailbox', 'messages from a person by email', 'send email from my mailbox'],
        baseUrl: 'https://gmail.googleapis.com/gmail/v1',
        auth: { kind: 'oauth-code', authorizeUrl: GOOGLE_AUTHORIZE, tokenUrl: GOOGLE_TOKEN, clientId: '', scope: 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send' },
        endpoints: [
            {
                name: 'messages',
                method: 'GET',
                path: '/users/me/messages',
                query: { q: '{query}', maxResults: '50' },
                records: 'messages',
                map: { id: '$.id', thread: '$.threadId' },
                pages: { kind: 'cursor', param: 'pageToken', next: 'nextPageToken', max: 4 }
            },
            { name: 'message', method: 'GET', path: '/users/me/messages/{id}', query: { format: 'metadata' } }
        ],
        person: true,
        secret: "An OAuth client of your Google Cloud project: its client id now, its client secret after, then each person presses Connect"
    },
    {
        name: 'google-calendar',
        title: 'Google Calendar',
        summary: "A person's own calendar: their events from a time on",
        purposes: ['my calendar events', 'meetings this week', 'what is on my schedule'],
        baseUrl: 'https://www.googleapis.com/calendar/v3',
        auth: { kind: 'oauth-code', authorizeUrl: GOOGLE_AUTHORIZE, tokenUrl: GOOGLE_TOKEN, clientId: '', scope: 'https://www.googleapis.com/auth/calendar.readonly' },
        endpoints: [
            {
                name: 'events',
                method: 'GET',
                path: '/calendars/primary/events',
                query: { timeMin: '{from}', singleEvents: 'true', orderBy: 'startTime', maxResults: '100' },
                records: 'items',
                map: { title: "coalesce($.summary, '')", start: 'coalesce($.start.dateTime, $.start.date)', end: 'coalesce($.end.dateTime, $.end.date)', where: "coalesce($.location, '')", link: '$.htmlLink' },
                pages: { kind: 'cursor', param: 'pageToken', next: 'nextPageToken', max: 5 }
            }
        ],
        hooks: [{ name: 'inbound', check: { kind: 'adapter', adapter: 'mail-token' }, deliver: { kind: 'channel', messages: 'messages', deliveries: 'deliveries' } }],
        person: true,
        secret: "An OAuth client of your Google Cloud project: its client id now, its client secret after, then each person presses Connect. To receive mail, a Pub/Sub topic Gmail may publish to, pushing to the inbound hook's address with ?token=<the hook's secret>; the channel effect's watch with topic starts it"
    },
    {
        name: 'slack',
        title: 'Slack',
        summary: 'Post a message to a Slack channel as a bot',
        purposes: ['post to a slack channel', 'tell a team in slack', 'send a chat message'],
        baseUrl: 'https://slack.com/api',
        auth: { kind: 'key', in: 'header', name: 'Authorization', prefix: 'Bearer ' },
        endpoints: [{ name: 'post-message', method: 'POST', path: '/chat.postMessage', body: { channel: '{channel}', text: '{text}' } }],
        secret: "A bot token (api.slack.com, your app, OAuth and Permissions), with the chat:write scope"
    },
    {
        name: 'postmark',
        title: 'Postmark',
        summary: 'Send an email from a verified sender',
        purposes: ['send an email', 'mail a receipt', 'email a customer'],
        baseUrl: 'https://api.postmarkapp.com',
        auth: { kind: 'key', in: 'header', name: 'X-Postmark-Server-Token' },
        headers: { Accept: 'application/json' },
        endpoints: [{ name: 'send', method: 'POST', path: '/email', body: { From: '{from}', To: '{to}', Subject: '{subject}', TextBody: '{text}' } }],
        secret: 'A server API token (postmarkapp.com, your server, API Tokens)'
    },
    {
        name: 'typeform',
        title: 'Typeform',
        summary: "A form's responses, and each new response as it is submitted",
        purposes: ['form responses', 'survey answers', 'new sign-ups from a form'],
        baseUrl: 'https://api.typeform.com',
        auth: { kind: 'key', in: 'header', name: 'Authorization', prefix: 'Bearer ' },
        endpoints: [
            {
                name: 'responses',
                method: 'GET',
                path: '/forms/{form}/responses',
                query: { page_size: '100' },
                records: 'items',
                map: { token: '$.token', submitted: '$.submitted_at' }
            }
        ],
        hooks: [
            {
                name: 'responses',
                check: { kind: 'hmac', header: 'Typeform-Signature', algorithm: 'sha256', encoding: 'base64', prefix: 'sha256=' },
                deliver: { kind: 'dataset', dataset: 'form-responses', key: '$.form_response.token', map: { form: '$.form_response.form_id', submitted: '$.form_response.submitted_at', answers: '$.form_response.answers' } }
            }
        ],
        secret: "A personal access token (typeform.com, Account, Personal tokens); the hook's secret is the one you give the webhook"
    },
    ...CHANNEL_TEMPLATES
];

/** A template by name */
export const templateNamed = (name: string): ConnectionTemplate | undefined => CONNECTION_TEMPLATES.find((template) => template.name === name);

/** What taking a template may set: the connection's name (the template's by default), a person's own, an OAuth client id */
export interface TakeOptions {
    readonly name?: string;
    /** Made as this person's own: required for a template that is a person's own */
    readonly person?: string;
    readonly clientId?: string;
    /** Where a channel template's hooks deliver: the app's datasets of messages, deliveries and call threads, its map and event */
    readonly channel?: Partial<Omit<Extract<HookDelivery, { kind: 'channel' }>, 'kind'>>;
}

/**
 * Makes a connection of a workspace from a template: its sign-in, headers, endpoints and hooks. No secret is set: the
 * person enters it on the Connections page. A template of a person's own is made as theirs
 */
export async function takeTemplate(connections: ConnectionStore, template: ConnectionTemplate, workspaceId: string, userId: string, options: TakeOptions = {}): Promise<Connection> {
    let auth = template.auth;
    if (auth.kind === 'oauth-client' || auth.kind === 'oauth-code') {
        const clientId = (options.clientId ?? '').trim();
        if (clientId === '') throw new CallRefused(`${template.title} signs in with OAuth: give your app's client id.`);
        auth = { ...auth, clientId };
    }
    const person = template.person === true ? (options.person ?? userId) : options.person;
    const made = await connections.create(workspaceId, userId, {
        name: (options.name ?? '').trim() || template.name,
        baseUrl: template.baseUrl,
        auth,
        ...(template.headers !== undefined && { headers: template.headers }),
        ...(person !== undefined && { person }),
        template: template.name
    });
    for (const endpoint of template.endpoints) await connections.setEndpoint(made.id, endpoint);
    for (const hook of template.hooks ?? []) await connections.setHook(made.id, hook.deliver.kind === 'channel' && options.channel !== undefined ? { ...hook, deliver: { ...hook.deliver, ...options.channel } } : hook);
    return (await connections.byId(made.id)) ?? made;
}
