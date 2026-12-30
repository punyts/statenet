import { LibraryTemplates, templateOf } from './templates.js';

const github = { name: 'github', title: 'GitHub', summary: 'Issues', purposes: ['issues'], baseUrl: 'https://api.github.com', auth: { kind: 'key', in: 'header', name: 'Authorization', prefix: 'Bearer ' }, endpoints: [], hooks: [], leaveHosts: ['Pay.Example.com'], secret: 'A token' };

describe('connection templates as records', () => {
    it('should read a record as a template and refuse one without a name, an https base URL, a sign-in or endpoints', () => {
        // Arrange
        const bad = [{ ...github, name: 'Not A Name' }, { ...github, baseUrl: 'http://api.github.com' }, { ...github, auth: undefined }, { ...github, endpoints: undefined }, 'github', null];

        // Act
        const read = templateOf(github);
        const refused = bad.map(templateOf);

        // Assert
        expect(read).toMatchObject({ name: 'github', title: 'GitHub', leaveHosts: ['pay.example.com'], hooks: [] });
        expect(refused).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
    });

    it('should read the library once a minute and answer the last templates when a read fails', async () => {
        // Arrange
        let now = 0;
        let reads = 0;
        let fail = false;
        const templates = new LibraryTemplates(
            async () => {
                reads += 1;
                if (fail) throw new Error('down');
                return [github, { ...github, name: 'another' }, { broken: true }];
            },
            () => undefined,
            () => now
        );

        // Act
        const first = (await templates.all()).map((each) => each.name);
        await templates.named('github');
        now += 61_000;
        fail = true;
        const after = (await templates.all()).map((each) => each.name);

        // Assert
        expect(first).toEqual(['another', 'github']);
        expect(after).toEqual(['another', 'github']);
        expect(reads).toBe(2);
    });
});
