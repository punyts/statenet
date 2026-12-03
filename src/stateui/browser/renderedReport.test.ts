import { PreviewHub } from '../infrastructure/preview/PreviewHub.js';
import type { ViewConnection } from '../infrastructure/preview/PreviewHub.js';
import { takeViewReport } from '../infrastructure/preview/viewReports.js';
import { renderedReport } from './renderedReport.js';

const APP = 'a0000000-0000-4000-8000-000000000001';
const VIEW = 'b0000000-0000-4000-8000-000000000002';

describe('renderedReport', () => {
    const target = (hub: PreviewHub) => ({ hub, useCases: { recordPreviewLoad: { execute: async () => undefined } } as never });
    const headless = (): ViewConnection => ({ id: VIEW, kind: 'headless', send: () => undefined });

    it('should count a headless page as rendered again after its socket reconnects', async () => {
        // Arrange
        const hub = new PreviewHub();
        const detach = hub.attach(APP, headless());
        await takeViewReport(target(hub), APP, { viewId: VIEW, type: 'ready', revision: 4, load: 1 });
        detach();
        hub.attach(APP, headless());

        // Act
        await takeViewReport(target(hub), APP, { viewId: VIEW, ...renderedReport(true, 5, 2) });

        // Assert
        expect(await hub.waitRendered(APP, 5, 'headless', 10)).toBe(true);
    });

    it('should leave a view that is still loading not ready', async () => {
        // Arrange
        const hub = new PreviewHub();
        hub.attach(APP, headless());

        // Act
        await takeViewReport(target(hub), APP, { viewId: VIEW, ...renderedReport(false, 5, 1) });

        // Assert
        expect(renderedReport(false, 5, 1).type).toBe('rendered');
        expect(await hub.waitRendered(APP, 5, 'headless', 10)).toBe(false);
    });
});
