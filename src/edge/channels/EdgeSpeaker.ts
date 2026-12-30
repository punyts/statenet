import type { ProviderAccess } from './access.js';
import type { Audio } from './EdgeCall.js';

/**
 * Text to speech (docs/design/communication.md, Ports): what a call plays. An adapter serves the connections taken
 * from the template of its `name`; `voice` is the connection's own voice name or id, which the app may give. It never
 * logs the text
 */
export interface EdgeSpeaker {
    readonly name: string;
    speak(text: string, options: { readonly voice?: string }, access: ProviderAccess, signal?: AbortSignal): Promise<Audio>;
}

/** A speaker for tests: the sound is the text's bytes */
export class MockEdgeSpeaker implements EdgeSpeaker {
    readonly spoken: string[] = [];

    constructor(readonly name = 'mock-speaker') {}

    async speak(text: string): Promise<Audio> {
        this.spoken.push(text);
        return { bytes: Buffer.from(text), contentType: 'audio/mpeg' };
    }
}
