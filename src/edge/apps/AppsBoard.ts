import { APPS_BOARD } from '../http/zoom.js';

/** The system seed's app of the boards of apps (stateui-mcp's `scripts/system/apps.mjs`) */
export const APPS_PAGE = 'magnetic-apps';

/** One tile on a board: an app on a workspace's board, or a workspace on the Orgs level */
export interface AppTile {
    readonly id: string;
    readonly title: string;
    /** When it changed, who shared it, or the person's role in an org */
    readonly note: string;
    /** Where zooming in on it goes: an app's editor, or the running app for someone who may only use or view it; a workspace's board */
    readonly href: string;
}

export interface AppsBoardOptions {
    /** The level a crumb goes up to, and its label */
    readonly up: { readonly label: string; readonly href: string };
    /** The level shown */
    readonly here: string;
    /** Where Ctrl+Shift+- goes; none on the outermost level */
    readonly out?: string;
    /** The tile the query selects, when it is one of the tiles: zooming out arrives on it */
    readonly selected?: string;
    readonly tiles: readonly AppTile[];
}

/**
 * The data of the `magnetic-apps` page (docs/design/magnetic-zoom.md): the cards in rows of five, the level bar, where
 * zooming in goes (the selected card, else the first) and out, the selected card's box, which the page brings into
 * view at start, and the board's height
 */
export function appsBoard(options: AppsBoardOptions): Record<string, unknown> {
    const { columns, width, height, gap } = APPS_BOARD;
    const tiles = options.tiles.map((tile, index) => ({ ...tile, selected: tile.id === options.selected, column: `c${index % columns}`, row: Math.floor(index / columns) }));
    const at = tiles.findIndex((tile) => tile.selected);
    const rows = Math.ceil(tiles.length / columns);
    return {
        '$.data.board': {
            tiles,
            lanes: Object.fromEntries(Array.from({ length: columns }, (_, column) => [`c${column}`, { _title: '' }])),
            levels: { up: { _label: options.up.label }, here: { _label: options.here } },
            upHref: options.up.href,
            into: (tiles[at] ?? tiles[0])?.href ?? '',
            out: options.out ?? '',
            selectedBox: at < 0 ? {} : { x: (at % columns) * (width + gap), y: Math.floor(at / columns) * (height + gap), width, height },
            height: `${rows * (height + gap)}px`,
            filled: tiles.length > 0,
            open: '',
            view: { x: 0, y: 0, zoom: 1 }
        }
    };
}
