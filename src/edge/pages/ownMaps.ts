/**
 * Where each field the page scripts write that is a node's own state goes, by page: its data path to the places
 * (`<id>.<property>`) a write there reaches (src/pages/own.ts, `ownWrites`). The pages are apps of the system seed, built by
 * magnetic's `scripts/system/editor` from the same maps; `pageContracts.test.ts` checks the seed carries every id
 */
export const PAGE_OWN: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
    'magnetic-editor': {
        '$.data.app.isNarrow': [
            'workspacePart.hidden',
            'views.hidden'
        ],
        '$.data.app.isShort': [
            'railLayersLabelPart.hidden',
            'railLayersPart.hidden'
        ],
        '$.data.app.notShort': [
            'layersMenuPart.hidden'
        ],
        '$.data.canvas.notScreensView': [
            'toolsPart.hidden',
            'linePart.hidden',
            'railTopLayersLabelPart.hidden',
            'railTopLayersPart.hidden',
            'sizeTop.hidden',
            'frameTop.hidden'
        ],
        '$.data.canvas.noBoard': [
            'zoomPart.hidden'
        ],
        '$.data.chat.hasMessages': [
            'emptyPart.hidden'
        ],
        '$.data.chat.noMessages': [
            'messagesPart.hidden'
        ],
        '$.data.chat.noContinue': [
            'continue.hidden'
        ],
        '$.data.chat.notWorking': [
            'stop.hidden'
        ],
        '$.data.canvas.noShownIn': [
            'shownInPart.hidden'
        ],
        '$.data.chat.noStatus': [
            'chatBarStatusPart.hidden'
        ],
        '$.data.chat.noFocus': [
            'focusPart.hidden'
        ],
        '$.data.chat.noDataLine': [
            'dataLinePart.hidden'
        ],
        '$.data.chat.noBudget': [
            'budgetPart.hidden'
        ],
        '$.data.chat.budgetTone': [
            'triggerPart.tone'
        ],
        '$.data.chat.noModels': [
            'model.hidden'
        ],
        '$.data.blocks.blockAimed': [
            'blockLayer.hidden'
        ],
        '$.data.connectionsPanel.noConnectionsStatus': [
            'connectionsStatusPart.hidden'
        ],
        '$.data.connectionsPanel.cannotManage': [
            'connectionsManage.hidden'
        ],
        '$.data.sharedPanel.noSharedStatus': [
            'sharedStatusPart.hidden'
        ],
        '$.data.sharedPanel.cannotManageData': [
            'sharedManage.hidden'
        ],
        '$.data.inspector.noCrumbs': [
            'crumb.hidden',
            'crumbLine.hidden'
        ],
        '$.data.inspector.noSelection': [
            'nameInline.hidden',
            'layoutPart.hidden',
            'namePart.hidden',
            'styleProps.hidden',
            'eventsPart.hidden'
        ],
        '$.data.inspector.hasSelection': [
            'selectHint.hidden'
        ],
        '$.data.inspect.styleNoteHidden': [
            'styleNotePart.hidden'
        ],
        '$.data.code.noCodeStatus': [
            'codeStatusPart.hidden'
        ],
        '$.data.sharing.notInOrg': [
            'orgOpen.hidden',
            'teamDefaults.hidden',
            'defaultsNotePart.hidden'
        ],
        '$.data.sharing.hasBranchPeople': [
            'branchNonePart.hidden'
        ],
        '$.data.sharing.noBranchPeople': [
            'branchPerson.hidden',
            'branchPath.hidden',
            'branchMakePart.hidden'
        ],
        '$.data.appearance.noPersonas': [
            'persona.hidden'
        ],
        '$.data.appearance.noPersonaNote': [
            'inUsePart.hidden'
        ],
        '$.data.blocks.notPlacing': [
            'placingPart.hidden'
        ],
        '$.data.app.noNotice': [
            'noticePart.hidden'
        ],
        '$.data.panes.narrowHidden': [
            'narrowPane.hidden'
        ],
        '$.data.panes.statenetHidden': [
            'statenetPane.hidden'
        ],
        '$.data.panes.themeHidden': [
            'themePane.hidden'
        ],
        '$.data.panes.componentsHidden': [
            'componentsPane.hidden'
        ],
        '$.data.panes.logicHidden': [
            'logicPane.hidden'
        ],
        '$.data.panes.localeHidden': [
            'localePane.hidden'
        ],
        '$.data.panes.wideHidden': [
            'widePane.hidden'
        ],
        '$.data.panes.boardHidden': [
            'boardPane.hidden'
        ],
        '$.data.panes.codeHidden': [
            'codePane.hidden'
        ]
    },
    'magnetic-theme': {
        '$.data.theme.noBack': [
            'back.hidden'
        ]
    },
    'magnetic-logic': {
        '$.data.logic.noBack': [
            'back.hidden'
        ]
    },
    'magnetic-locale': {
        '$.data.locale.noBack': [
            'back.hidden'
        ]
    }
};
