import { computedChoices, computedFormula, computedOf, computedRule, computedTakes, expressionBalanced, expressionBare, expressionCalls, expressionFieldMiss, expressionPaths, expressionProblem, expressionTrigger } from '@punyts/stateui-app/document';

/** The computed value functions of `@punyts/stateui-app/document` in the inspector script, each by its own name */
export const COMPUTED_VALUE_JS = `${[computedTakes, computedChoices, expressionBare, expressionPaths, expressionCalls, expressionBalanced, expressionTrigger, expressionFieldMiss, expressionProblem, computedFormula, computedRule, computedOf].map((each) => each.toString()).join('\n')}\n`;
