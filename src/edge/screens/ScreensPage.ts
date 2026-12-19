import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';
import { hearingIds } from '../http/raised.js';
import type { Hearing } from '../http/raised.js';

/** The app name of the screens board's page, in every workspace that has it */
export const SCREENS_APP = 'magnetic-screens';

/**
 * The node the page finds by its key wherever it is: the viewport, whose commands the editor's zoom runs. Its `content`
 * is the board, whose `theme` the page writes with the tile size
 */
export const SCREENS_KEYS = { canvas: 'canvas' } as const;

/** What the page script hears of the screens board (src/http/raised.ts) */
export const SCREENS_HEARING: Hearing = {
    'headMore.press': { name: 'menu', from: 'row.id' },
    // the live card's Preview and Code, heard as the editor's own switch (src/http/code.ts)
    'headCode.change': { name: 'codeMode' },
    'cornerMore.press': { name: 'menu', from: 'row.id' },
    'close.press': { name: 'deselect', from: 'row.id' },
    'app.press': { name: 'press' },
    'app.menu': { name: 'menu' },
    'app.navigated': { name: 'navigated' },
    'box.press': { name: 'box', from: 'row.path' },
    'pick.press': { name: 'box', from: 'row.path' },
    'pick.hover': { name: 'pickHover', from: 'row' },
    'dropZone.hover': { name: 'dropHover', from: 'row.key' },
    'dropZone.press': { name: 'dropZone', from: 'row', merge: 'at' },
    'dropZone.drop': { name: 'dropZone', from: 'row', merge: 'at' },
    'xcrumb.press': { name: 'xrayFocus', from: 'row.path' },
    'xifocus.press': { name: 'xrayFocus', from: 'row.path' },
    'xcfocus.press': { name: 'xrayFocus', from: 'row.path' },
    'xipart.press': { name: 'box', from: 'row.path' },
    'xcpart.press': { name: 'box', from: 'row.path' },
    'xhprops.press': { name: 'box', from: 'row.path' },
    'xiprops.press': { name: 'box', from: 'row.path' },
    'xcprops.press': { name: 'box', from: 'row.path' },
    'xhremove.press': { name: 'xrayRemove', from: 'row.path' },
    'xiremove.press': { name: 'xrayRemove', from: 'row.path' },
    'xcremove.press': { name: 'xrayRemove', from: 'row.path' },
    'xhadd.press': { name: 'xrayAdd', from: 'row' },
    'xiadd.press': { name: 'xrayAdd', from: 'row' },
    'xhunit.press': { name: 'xrayUnit', from: 'row.unit' },
    'xiunit.press': { name: 'xrayUnit', from: 'row.unit' },
    'xcunit.press': { name: 'xrayUnit', from: 'row.unit' },
    'xlogic.press': { name: 'xrayUnit', from: 'row.path' },
    'xask.press': { name: 'xrayAsk', from: 'row.path' },
    'add.press': { name: 'add' },
    'canvas.change': { name: 'view' },
    'canvas.press': { name: 'canvas' },
    'board.move': { name: 'move' },
    'canvas.key.space': { name: 'hand', send: 'on' },
    'canvas.keyup.space': { name: 'hand', send: 'off' },
    'screenMenu.close': { name: 'menuClosed' },
    'menuWorkOn.press': { name: 'menuWorkOn' },
    'menuTitle.change': { name: 'menuTitleText' },
    'menuTitleSave.press': { name: 'menuTitle' },
    'menuName.change': { name: 'menuNameText' },
    'menuNameSave.press': { name: 'menuName' },
    'menuEarlier.press': { name: 'menuEarlier' },
    'menuLater.press': { name: 'menuLater' },
    'menuHome.press': { name: 'menuHome' },
    'menuCopy.press': { name: 'menuCopy' },
    'menuDelete.press': { name: 'menuDelete' },
    'menuConfirm.press': { name: 'menuConfirm' },
    'menuCancel.press': { name: 'menuCancel' }
};

/** The screens board's contract with `screens.ts` */
export const SCREENS: PageContract = contractOf(SCREENS_APP, 'Screens', hearingIds(SCREENS_HEARING), [SCREENS_KEYS.canvas]);
