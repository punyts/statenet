import { describe, expect, it } from 'vitest';
import { ByteTier, createMemoryByteStore } from '@punyts/state-sync/authority';
import { MockPrinter, PrintFailed, isMediaRecord } from '@punyts/stateui-app/core';
import type { LogicEffectFunction } from '@punyts/stateui-app/core';
import { MediaEdge } from '../../../stateui/infrastructure/http/MediaEdge.js';
import { CallLimits } from '@punyts/stateui-app/core';
import { pdfCatalog, pdfEffect, PDF_EFFECT } from './pdfEffect.js';
import type { EdgePage, PdfEffectOptions } from './pdfEffect.js';

const SIGN_IN = { name: 'agent', value: 'session', url: 'http://127.0.0.1:1' };

function harness(printer = new MockPrinter<EdgePage>(), overrides: Partial<PdfEffectOptions> = {}) {
    const tier = new ByteTier(createMemoryByteStore());
    const media = new MediaEdge({} as never, tier, 'w1', { of: () => 'w1' } as never, { info: () => undefined } as never);
    const reports: Record<string, unknown>[] = [];
    const effect = pdfEffect({
        printer,
        pageUrl: (appId, screen) => `http://127.0.0.1:1/apps/${appId}?screen=${screen}`,
        signIn: () => SIGN_IN,
        media: () => media,
        workspaceId: 'w1',
        instance: { appId: 'app1' },
        limits: new CallLimits(6),
        report: (_message, fields) => void reports.push(fields),
        ...overrides
    });
    return { effect, printer, tier, reports };
}

const print = (effect: LogicEffectFunction, request: unknown) => effect(request as never, { signal: new AbortController().signal } as never);

describe('pdfEffect', () => {
    it('should print the node on its screen and answer the PDF kept as a media record of the workspace', async () => {
        // Arrange
        const { effect, printer, tier, reports } = harness();

        // Act
        const answer = (await print(effect, { node: '$.screens.report.root.children.doc', name: 'Quarterly report', paper: 'a4', orientation: 'landscape' })) as { value: Record<string, unknown> };

        // Assert
        expect(printer.pages).toEqual([{ workspaceId: 'w1', signIn: expect.any(Function), url: 'http://127.0.0.1:1/apps/app1?screen=report', node: '$.screens.report.root.children.doc', paper: 'a4', landscape: true }]);
        expect(isMediaRecord(answer.value)).toBe(true);
        expect(answer.value).toMatchObject({ type: 'application/pdf', name: 'Quarterly report.pdf' });
        expect(tier.usage('w1')).toBeGreaterThan(0);
        expect(reports).toEqual([{ workspace: 'w1', app: 'app1', paper: 'a4', outcome: 'printed', size: expect.any(Number), ms: expect.any(Number) }]);
    });

    it('should refuse a path not under a screen, an unknown paper and a bad name before printing', async () => {
        // Arrange
        const { effect, printer } = harness();

        // Act
        const results = await Promise.allSettled([
            print(effect, { node: '$.data.doc' }),
            print(effect, { node: '$.screens.report.root', paper: 'a3' }),
            print(effect, { node: '$.screens.report.root', name: '../etc/passwd' })
        ]);

        // Assert
        expect(results.map((result) => (result.status === 'rejected' ? (result.reason as Error).message : 'printed'))).toEqual([
            expect.stringContaining('under a screen'),
            expect.stringContaining('a paper is one of'),
            expect.stringContaining('a pdf name')
        ]);
        expect(printer.pages).toEqual([]);
    });

    it('should refuse what the printer could not print with its message, and bytes that are no PDF', async () => {
        // Arrange
        const failing = harness(
            new MockPrinter<EdgePage>(() => {
                throw new PrintFailed('Nothing drew $.screens.report.root on its screen.');
            })
        );
        const notPdf = harness(new MockPrinter<EdgePage>(() => new TextEncoder().encode('plain text')));

        // Act
        const results = await Promise.allSettled([print(failing.effect, { node: '$.screens.report.root' }), print(notPdf.effect, { node: '$.screens.report.root' })]);

        // Assert
        expect(results.map((result) => (result.status === 'rejected' ? (result.reason as Error).message : 'printed'))).toEqual([
            'The PDF could not be printed: Nothing drew $.screens.report.root on its screen',
            'The PDF was not kept: the printed file is not a PDF'
        ]);
    });

    it('should refuse an app over its prints for the minute', async () => {
        // Arrange
        const { effect } = harness(undefined, { limits: new CallLimits(1) });
        await print(effect, { node: '$.screens.report.root' });

        // Act
        const second = print(effect, { node: '$.screens.report.root' });

        // Assert
        await expect(second).rejects.toMatchObject({ code: 'SUI-RUN-RATE', message: expect.stringContaining('PDFs a minute') });
    });

    it('should list the effect in a host catalog that runs on the server lane', () => {
        // Arrange
        const printer = new MockPrinter<EdgePage>();

        // Act
        const catalog = pdfCatalog({ printer, pageUrl: () => '', signIn: () => SIGN_IN, media: () => ({}) as never, workspaceId: 'w1', limits: new CallLimits(), report: () => undefined });

        // Assert
        expect(catalog.entries).toEqual([expect.objectContaining({ path: PDF_EFFECT, kind: 'effect', runs: ['server'] })]);
    });
});
