import type { UiBuildError } from '../domain/UiBuildError.js';

/**
 * Keeps the first error of each code, state path and message, so two checks that find the same problem do not say it
 * twice, while two languages' problems at one path (`SUI-LOCALE-PATH` of `de` and of `fr`) both stay
 */
export function withoutRepeats(errors: readonly UiBuildError[]): UiBuildError[] {
    const seen = new Set<string>();
    return errors.filter((error) => {
        const key = `${error.code}|${error.statePath ?? ''}|${error.message}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
