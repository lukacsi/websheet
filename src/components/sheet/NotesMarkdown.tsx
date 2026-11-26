import Markdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Root, RootContent, PhrasingContent } from 'mdast';
import type { MentionSpan } from '@/utils/notes-analysis';

/** Annotate parsed text only; original Markdown is never rewritten. */
function mentionPlugin(source: string, spans: MentionSpan[]) {
  return () => (tree: Root) => {
    function visit(parent: { children: RootContent[] }) {
      parent.children = parent.children.flatMap((node): RootContent[] => {
        if (node.type === 'link' || node.type === 'linkReference' || node.type === 'code' || node.type === 'inlineCode' || node.type === 'html') return [node];
        if (node.type !== 'text') {
          if ('children' in node) visit(node);
          return [node];
        }
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (start === undefined || end === undefined || source.slice(start, end) !== node.value) return [node];
        const matches = spans.filter((span) => span.start >= start && span.end <= end);
        const result: PhrasingContent[] = [];
        let offset = 0;
        for (const span of matches) {
          result.push({ type: 'text', value: node.value.slice(offset, span.start - start) });
          result.push({ type: 'link', url: `#note=${encodeURIComponent(span.targetId)}`, children: [{ type: 'text', value: span.surface }] });
          offset = span.end - start;
        }
        result.push({ type: 'text', value: node.value.slice(offset) });
        return result;
      });
    }
    visit(tree);
  };
}

export function NotesMarkdown({ text, spans, entryIds, onOpen }: {
  text: string; spans: MentionSpan[]; entryIds: Set<string>; onOpen: (id: string) => void;
}) {
  return <Markdown skipHtml remarkPlugins={[remarkGfm, mentionPlugin(text, spans)]}
    urlTransform={(url) => defaultUrlTransform(url)}
    components={{
      a: ({ href, children }) => {
        if (href?.startsWith('#note=')) {
          let id = '';
          try { id = decodeURIComponent(href.slice(6)); } catch { return <span>{children}</span>; }
          return entryIds.has(id) ? <button type="button" className="note-mention" onClick={() => onOpen(id)}>{children}</button> : <span>{children}</span>;
        }
        return href && /^(https?:|mailto:|#)/i.test(href)
          ? <a href={href} target={href.startsWith('#') ? undefined : '_blank'} rel="noopener noreferrer">{children}</a>
          : <span>{children}</span>;
      },
      img: ({ alt }) => <span>[Image: {alt || 'untitled'}]</span>,
    }}>{text || '*A blank page. Begin your next adventure here.*'}</Markdown>;
}
