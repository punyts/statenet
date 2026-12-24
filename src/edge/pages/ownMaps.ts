/**
 * Where each field the page scripts write that is a node's own state goes, by page: its data path to the places
 * (`<id>.<property>`) a write there reaches (src/pages/own.ts, `ownWrites`). The pages are apps of the system seed, built by
 * magnetic's `scripts/system/editor` from the same maps; `pageContracts.test.ts` checks the seed carries every id
 */
export const PAGE_OWN: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
    'magnetic-editor': {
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
        ]
    },
    'magnetic-theme': {},
    'magnetic-logic': {},
    'magnetic-locale': {}
};
