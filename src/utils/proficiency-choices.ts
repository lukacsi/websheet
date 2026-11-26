import { parseTags } from './parse-tags';

export const isPendingProficiency = (item: string) => /^\s*choose\s+(?:one|\d+)\b/i.test(item);
export const pendingProficiencyLabel = (item: string) => parseTags(item).map((segment) => segment.kind === 'entity' ? segment.displayText ?? segment.name : segment.value).join('');
