/**
 * The inspector's breadcrumb. `crumbsOf` is also the page script's own: `CRUMBS_JS` is its text, so it must stay
 * self-contained, using only its arguments and the language
 */

/** A crumb: the path it selects and its words */
export interface Crumb {
    readonly path: string;
    readonly label: string;
}

/** The words of the crumbs: the app's, and those of a list's row, its empty node and a table's cell (with `{column}`) */
export interface CrumbWords {
    readonly app: string;
    readonly row: string;
    readonly empty: string;
    readonly cell: string;
}

/**
 * The breadcrumb of a path: a crumb for the app or the screen, then one for each child by its key, and one for each
 * slot's node in words ("Row", "Empty", "Cell of title"); any other step is named by `label`. The steps that only lead
 * to a node (children, a table's columns property and the column's key) have none. A child whose key is `columns` is a
 * child like any other
 */
export function crumbsOf(path: string, words: CrumbWords, label: (step: string) => string): Crumb[] {
    const steps = path.slice(2).split('.');
    const list: Crumb[] = [];
    let at: string;
    let rest: string[];
    if (steps[0] === 'app') {
        at = '$.app';
        list.push({ path: at, label: words.app });
        rest = steps.slice(1);
    } else {
        at = '$.screens.' + steps[1];
        list.push({ path: at, label: steps[1] + ' screen' });
        rest = steps.slice(2);
    }
    // The index of the last step that was a table's columns property
    let columnsAt = -2;
    rest.forEach((step, index) => {
        at += '.' + step;
        const before = index > 0 ? rest[index - 1] : '';
        if (step === 'children') return;
        if (before === 'children') {
            list.push({ path: at, label: step });
            return;
        }
        if (columnsAt === index - 1) return;
        if (step === 'columns') {
            columnsAt = index;
            return;
        }
        if (step === 'cell' && columnsAt === index - 2) {
            list.push({ path: at, label: words.cell.split('{column}').join(String(before)) });
            return;
        }
        list.push({ path: at, label: step === 'row' ? words.row : step === 'empty' ? words.empty : label(step) });
    });
    return list;
}

/** The function's text, for the page script */
export const CRUMBS_JS = `${crumbsOf.toString()}\n`;
