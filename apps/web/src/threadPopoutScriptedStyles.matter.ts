type RuleListener = (rule: string, index: number) => void;

const listenersOf = new WeakMap<CSSStyleSheet, Set<RuleListener>>();

function onRuleInserted(sheet: CSSStyleSheet, listener: RuleListener): () => void {
  let listeners = listenersOf.get(sheet);
  if (!listeners) {
    const added = new Set<RuleListener>();
    const insertRule = sheet.insertRule.bind(sheet);
    sheet.insertRule = (rule, index) => {
      const at = insertRule(rule, index);
      for (const notify of added) notify(rule, at);
      return at;
    };
    listenersOf.set(sheet, added);
    listeners = added;
  }
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Clerk adds its rules to an empty `<style>` by script, so there is no text to copy and no DOM
 * change to observe. Copies the rules `source` has and every one it gets later.
 */
export function mirrorScriptedRules(source: Node, copy: Node): (() => void) | undefined {
  if (!(source instanceof HTMLStyleElement) || source.textContent !== "" || !source.sheet) return;
  const target = (copy as HTMLStyleElement).sheet;
  if (!target) return;
  for (const [index, rule] of [...source.sheet.cssRules].entries()) {
    target.insertRule(rule.cssText, index);
  }
  return onRuleInserted(source.sheet, (rule, index) => target.insertRule(rule, index));
}
