import type { ProviderAccess } from './access.js';
import type { Audio } from './EdgeCall.js';

/** One line of a transcript: what was said, from how far into the sound (seconds) */
export interface TranscriptLine {
    readonly text: string;
    readonly start?: number;
}

/**
 * Speech to text (docs/design/communication.md, Ports): a call's recordings become the lines of its transcript. An
 * adapter serves the connections taken from the template of its `name`; it never logs the sound or the text
 */
export interface EdgeTranscriber {
    readonly name: string;
    transcribe(audio: Audio, options: { readonly language?: string }, access: ProviderAccess, signal?: AbortSignal): Promise<TranscriptLine[]>;
}

/** A transcriber for tests: each sound becomes the lines `lines` gives */
export class MockEdgeTranscriber implements EdgeTranscriber {
    readonly heard: Audio[] = [];

    constructor(
        readonly name = 'mock-transcriber',
        private readonly lines: (audio: Audio) => TranscriptLine[] = () => [{ text: 'Hello', start: 0 }]
    ) {}

    async transcribe(audio: Audio): Promise<TranscriptLine[]> {
        this.heard.push(audio);
        return this.lines(audio);
    }
}
