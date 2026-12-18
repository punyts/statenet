/**
 * Where each field the page scripts write that is a node's own state goes, by page: its data path to the places
 * (`<id>.<property>`) a write there reaches (src/pages/own.ts, `ownWrites`). The pages are apps of the system seed, built by
 * magnetic's `scripts/system/editor` from the same maps; `pageContracts.test.ts` checks the seed carries every id
 */
export const PAGE_OWN: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
    'magnetic-editor': {
        '$.data.app.isNarrow': [
            'workspacePart.hidden',
            'size.hidden',
            'frame.hidden',
            'turn.hidden',
            'codeMode.hidden',
            'views.hidden'
        ],
        '$.data.rail.toolLook.use': [
            'toolUse.variant',
            'toolUseTop.variant'
        ],
        '$.data.rail.toolTone.use': [
            'toolUse.tone',
            'toolUseTop.tone'
        ],
        '$.data.rail.toolLook.move': [
            'toolMove.variant',
            'toolMoveTop.variant'
        ],
        '$.data.rail.toolTone.move': [
            'toolMove.tone',
            'toolMoveTop.tone'
        ],
        '$.data.rail.toolLook.select': [
            'toolSelect.variant',
            'toolSelectTop.variant'
        ],
        '$.data.rail.toolTone.select': [
            'toolSelect.tone',
            'toolSelectTop.tone'
        ],
        '$.data.blocks.blockAimed': [
            'blockLayer.hidden'
        ],
        '$.data.blocks.libraryOpen': [
            'libraryPane.open'
        ],
        '$.data.blocks.notPlacing': [
            'placingPart.hidden'
        ],
        '$.data.rail.libraryLook': [
            'library.variant',
            'libraryTop.variant'
        ],
        '$.data.rail.libraryTone': [
            'library.tone',
            'libraryTop.tone'
        ],
        '$.data.rail.screensLook': [
            'screensPanel.variant',
            'screensPanelTop.variant'
        ],
        '$.data.rail.screensTone': [
            'screensPanel.tone',
            'screensPanelTop.tone'
        ],
        '$.data.rail.connectionsLook': [
            'connectionsPanel.variant',
            'connectionsPanelTop.variant'
        ],
        '$.data.rail.connectionsTone': [
            'connectionsPanel.tone',
            'connectionsPanelTop.tone'
        ],
        '$.data.rail.sharedLook': [
            'sharedPanel.variant',
            'sharedPanelTop.variant'
        ],
        '$.data.rail.sharedTone': [
            'sharedPanel.tone',
            'sharedPanelTop.tone'
        ],
        '$.data.rail.layerLook.layout': [
            'layerLayout.variant',
            'layerLayoutTop.variant'
        ],
        '$.data.rail.layerTone.layout': [
            'layerLayout.tone',
            'layerLayoutTop.tone'
        ],
        '$.data.rail.layerLook.data': [
            'layerData.variant',
            'layerDataTop.variant'
        ],
        '$.data.rail.layerTone.data': [
            'layerData.tone',
            'layerDataTop.tone'
        ],
        '$.data.rail.layerLook.logic': [
            'layerLogic.variant',
            'layerLogicTop.variant'
        ],
        '$.data.rail.layerTone.logic': [
            'layerLogic.tone',
            'layerLogicTop.tone'
        ],
        '$.data.rail.layerLook.boxes': [
            'layerBoxes.variant',
            'layerBoxesTop.variant'
        ],
        '$.data.rail.layerTone.boxes': [
            'layerBoxes.tone',
            'layerBoxesTop.tone'
        ],
        '$.data.canvas.notScreensView': [
            'toolsPart.hidden',
            'linePart.hidden',
            'layersLabelPart.hidden',
            'layersPart.hidden',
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
        '$.data.screensPanel.isHome': [
            'screenHome.hidden'
        ],
        '$.data.screensPanel.notHome': [
            'isHomePart.hidden'
        ],
        '$.data.screensPanel.noScreensStatus': [
            'screensStatusPart.hidden'
        ],
        '$.data.connectionsPanel.noConnectionsStatus': [
            'connectionsStatusPart.hidden'
        ],
        '$.data.code.noCodeStatus': [
            'codeStatusPart.hidden'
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
        '$.data.inspector.noSelection': [
            'crumb.hidden',
            'actionsPart.hidden',
            'layoutPart.hidden',
            'namePart.hidden',
            'eventsPart.hidden'
        ],
        '$.data.inspector.cannotRemove': [
            'moveSelected.hidden',
            'remove.hidden'
        ],
        '$.data.inspector.noDetail': [
            'detailPart.hidden'
        ],
        '$.data.sharing.notInOrg': [
            'orgOpen.hidden',
            'teamDefaults.hidden',
            'defaultsNotePart.hidden'
        ],
        '$.data.sharing.noBranchPeople': [
            'branchPerson.hidden',
            'branchPath.hidden',
            'branchMakePart.hidden'
        ],
        '$.data.sharing.hasBranchPeople': [
            'branchNonePart.hidden'
        ],
        '$.data.appearance.noPersonas': [
            'persona.hidden'
        ],
        '$.data.appearance.noPersonaNote': [
            'inUsePart.hidden'
        ],
        '$.data.app.noNotice': [
            'noticePart.hidden'
        ],
        '$.data.panes.chatHidden': [
            'chatPane.hidden'
        ],
        '$.data.panes.codeHidden': [
            'codePane.hidden'
        ],
        '$.data.panes.inspectorHidden': [
            'inspectorPane.hidden'
        ],
        '$.data.panes.shareHidden': [
            'sharePane.hidden'
        ],
        '$.data.panes.prefsHidden': [
            'prefsPane.hidden'
        ],
        '$.data.panes.mountsHidden': [
            'mountsPane.hidden'
        ],
        '$.data.panes.hintHidden': [
            'hintPane.hidden'
        ],
        '$.data.panes.drawerHidden': [
            'drawerPane.hidden'
        ],
        '$.data.panes.narrowHidden': [
            'narrowPane.hidden'
        ],
        '$.data.panes.screensHidden': [
            'screensPane.hidden'
        ],
        '$.data.panes.connectionsHidden': [
            'connectionsPane.hidden'
        ],
        '$.data.panes.sharedHidden': [
            'sharedPane.hidden'
        ],
        '$.data.panes.feedbackHidden': [
            'feedbackPane.hidden'
        ],
        '$.data.panes.sideHidden': [
            'sidePane.hidden'
        ],
        '$.data.panes.statenetHidden': [
            'statenetPane.hidden'
        ],
        '$.data.panes.themeHidden': [
            'themePane.hidden'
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
        ]
    },
    'magnetic-screens': {
        '$.data.screens.view.x': [
            'canvas.x'
        ],
        '$.data.screens.view.y': [
            'canvas.y'
        ],
        '$.data.screens.view.zoom': [
            'canvas.zoom'
        ],
        '$.data.screens.inset': [
            'canvas.inset'
        ],
        '$.data.screens.hand': [
            'canvas.hand'
        ],
        '$.data.screens.lanes': [
            'board.columns'
        ],
        '$.data.screens.tiles': [
            'board.records'
        ],
        '$.data.screens.names': [
            'board.movable'
        ],
        '$.data.screens.menu.open': [
            'screenMenu.open'
        ],
        '$.data.screens.menu.label': [
            'screenMenu._title'
        ],
        '$.data.screens.menu.confirming': [
            'actionsPart.hidden'
        ],
        '$.data.screens.menu.workOn': [
            'menuWorkOn._title'
        ],
        '$.data.screens.menu.title': [
            'menuTitle.value'
        ],
        '$.data.screens.menu.name': [
            'menuName.value'
        ],
        '$.data.screens.menu.noEarlier': [
            'menuEarlier.hidden'
        ],
        '$.data.screens.menu.noLater': [
            'menuLater.hidden'
        ],
        '$.data.screens.menu.noHome': [
            'menuHome.hidden'
        ],
        '$.data.screens.menu.notConfirming': [
            'confirmPart.hidden'
        ],
        '$.data.screens.menu.question': [
            'questionPart._text'
        ],
        '$.data.screens.menu.status': [
            'statusPart._text'
        ],
        '$.data.screens.menu.noStatus': [
            'statusPart.hidden'
        ]
    },
    'magnetic-statenet': {
        '$.data.statenet.noStatus': [
            'statusPart.hidden'
        ],
        '$.data.statenet.noRefusal': [
            'refused.hidden'
        ],
        '$.data.statenet.refusalOpen': [
            'refused.open'
        ]
    },
    'magnetic-theme': {
        '$.data.theme.noBack': [
            'back.hidden'
        ],
        '$.data.theme.noTheme': [
            'choose.hidden',
            'specimensPart.hidden',
            'tokensPart.hidden'
        ],
        '$.data.theme.noDefault': [
            'makeDefault.hidden'
        ],
        '$.data.theme.noClone': [
            'clone.hidden'
        ],
        '$.data.theme.noRemove': [
            'remove.hidden'
        ],
        '$.data.theme.noOthers': [
            'add.hidden'
        ],
        '$.data.theme.noRefusal': [
            'refused.hidden'
        ],
        '$.data.theme.refusalOpen': [
            'refused.open'
        ],
        '$.data.theme.hasTheme': [
            'nonePart.hidden'
        ],
        '$.data.theme.notShared': [
            'sharedPart.hidden'
        ]
    },
    'magnetic-logic': {
        '$.data.logic.noBack': [
            'back.hidden'
        ],
        '$.data.logic.noRefusal': [
            'refused.hidden'
        ],
        '$.data.logic.refusalOpen': [
            'refused.open'
        ],
        '$.data.logic.hasUnits': [
            'nonePart.hidden'
        ],
        '$.data.logic.noHandlers': [
            'handlersTitlePart.hidden',
            'handlersNotePart.hidden',
            'handlersPart.hidden'
        ]
    },
    'magnetic-locale': {
        '$.data.locale.noBack': [
            'back.hidden'
        ],
        '$.data.locale.noRefusal': [
            'refused.hidden'
        ],
        '$.data.locale.refusalOpen': [
            'refused.open'
        ],
        '$.data.locale.noStale': [
            'staleLinePart.hidden'
        ],
        '$.data.locale.noOther': [
            'otherLanguage.hidden'
        ],
        '$.data.locale.hasRows': [
            'emptyPart.hidden'
        ],
        '$.data.locale.noRows': [
            'rowsPart.hidden'
        ],
        '$.data.locale.noMore': [
            'moreRows.hidden'
        ],
        '$.data.locale.noLinked': [
            'linkedPart.hidden'
        ]
    },
    'magnetic-side': {
        '$.data.part.noNotes': [
            'notesPart.hidden'
        ],
        '$.data.part.noNote': [
            'notePart.hidden'
        ],
        '$.data.part.noDetail': [
            'detailPart.hidden'
        ],
        '$.data.part.noPath': [
            'pathPart.hidden'
        ],
        '$.data.part.noActions': [
            'actionsPart.hidden'
        ],
        '$.data.part.noOpenApp': [
            'openApp.hidden'
        ],
        '$.data.part.noOpenLogic': [
            'openLogic.hidden'
        ],
        '$.data.part.noEditTheme': [
            'editTheme.hidden'
        ],
        '$.data.part.noMakeDefault': [
            'makeDefault.hidden'
        ],
        '$.data.part.noRemoveTheme': [
            'removeTheme.hidden'
        ],
        '$.data.part.noUse': [
            'use.hidden'
        ],
        '$.data.part.noOpenConnections': [
            'openConnections.hidden'
        ],
        '$.data.links.noLinks': [
            'linksPartPart.hidden'
        ],
        '$.data.unit.noUnitPart': [
            'unitPartPart.hidden'
        ],
        '$.data.unit.noMadeBy': [
            'madeByRowPart.hidden'
        ],
        '$.data.unit.noUnitNote': [
            'unitNotePart.hidden'
        ],
        '$.data.unit.noUnit': [
            'unitLinesPart.hidden',
            'unitSave.hidden'
        ],
        '$.data.unit.noJsonSwitch': [
            'unitJson.hidden'
        ],
        '$.data.unit.noFormSwitch': [
            'unitForm.hidden'
        ],
        '$.data.code.noCode': [
            'codePartPart.hidden'
        ],
        '$.data.code.noSave': [
            'save.hidden'
        ],
        '$.data.code.noDelete': [
            'delete.hidden'
        ],
        '$.data.code.noInputs': [
            'inputsTitlePart.hidden',
            'inputsPart.hidden'
        ],
        '$.data.code.noOutputs': [
            'outputsTitlePart.hidden',
            'outputsPart.hidden'
        ],
        '$.data.dataset.noRecords': [
            'recordsPart.hidden'
        ],
        '$.data.dataset.noMore': [
            'morePart.hidden'
        ],
        '$.data.model.noFields': [
            'fieldsPart.hidden'
        ],
        '$.data.connection.noManage': [
            'connectionPart.hidden',
            'saveUrl.hidden'
        ],
        '$.data.connection.noSecret': [
            'secretRowPart.hidden',
            'keep.hidden'
        ],
        '$.data.connection.noConnect': [
            'connect.hidden'
        ],
        '$.data.connection.noEndpoints': [
            'endpointsPartPart.hidden'
        ],
        '$.data.connection.noTried': [
            'triedPart.hidden'
        ],
        '$.data.form.noForm': [
            'formPart.hidden'
        ],
        '$.data.form.noName': [
            'name.hidden'
        ],
        '$.data.form.noChoice': [
            'choice.hidden'
        ],
        '$.data.form.noSecond': [
            'second.hidden'
        ],
        '$.data.form.noRecord': [
            'recordPart.hidden'
        ]
    }
};
