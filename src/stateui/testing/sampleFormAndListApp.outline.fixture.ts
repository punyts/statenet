/**
 * The stored expectation of the outline of `SAMPLE_FORM_AND_LIST_APP` (E6.7): the resolved document without a
 * snapshot, in the base language
 */
export const SAMPLE_FORM_AND_LIST_OUTLINE: string = [
    'panel',
    '  text heading "Customers"',
    '  panel main',
    '    text heading "Customer list"',
    '    form',
    '      textField name "Name"',
    '      selectField status "Status"',
    '    list customers <-$.data.customers',
    '      text row <-$row.name (2 records)',
    '  modal confirm "Discard changes?" (closed)',
    '  toolbar footer [button save "Save"]'
].join('\n');
