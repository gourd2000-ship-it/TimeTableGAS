export interface Change { key: string; before: string; after: string }
export function previewChanges(source: Record<string, string>, changes: Change[]) {
  const after = { ...source }; const seen = new Set<string>();
  for (const change of changes) {
    if (seen.has(change.key) || !Object.prototype.hasOwnProperty.call(source, change.key) || source[change.key] !== change.before) throw new Error('변경 대상이나 이전 값이 올바르지 않습니다.');
    seen.add(change.key); after[change.key] = change.after;
  }
  return { before: { ...source }, after, changes: changes.map(x => ({ ...x })) };
}
