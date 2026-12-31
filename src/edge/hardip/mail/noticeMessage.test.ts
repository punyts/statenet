import { noticeMessage } from './serverMail.js';

describe('noticeMessage', () => {
    it('should name the app and title of one notice and escape what apps wrote in the HTML', () => {
        // Arrange
        const mail = { to: 'ann@example.test', digest: false, language: 'en' as const, notices: [{ app: 'Chat', title: '<b>Hi</b>', body: 'a & b', link: 'https://magnetic.test/notices/n1' }] };

        // Act
        const message = noticeMessage(mail, 'Magnetic');

        // Assert
        expect(message.subject).toBe('Chat: <b>Hi</b>');
        expect(message.text).toContain('https://magnetic.test/notices/n1');
        expect(message.html).toContain('&#60;b&#62;Hi&#60;/b&#62;');
        expect(message.html).toContain('a &#38; b');
        expect(message.html).not.toContain('<b>Hi</b>');
    });

    it('should count the notices of a digest in its subject and name each one\'s app', () => {
        // Arrange
        const notices = [{ app: 'Chat', title: 'One', link: 'https://magnetic.test/notices/n1' }, { app: 'Tasks', title: 'Two', link: 'https://magnetic.test/notices/n2' }];

        // Act
        const message = noticeMessage({ to: 'ann@example.test', digest: true, language: 'en', notices }, 'Magnetic');

        // Assert
        expect(message.subject).toContain('2');
        expect(message.text).toContain('Chat: One');
        expect(message.text).toContain('Tasks: Two');
    });
});
