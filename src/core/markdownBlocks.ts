import markdownit from 'markdown-it';

/** The closed, JSON-serializable tree the Overview renders. Nothing here is markup. */
export type InlineNode =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'break' }
  | { type: 'strong' | 'em'; children: InlineNode[] }
  | { type: 'link'; href: string; children: InlineNode[] };

export type MarkdownBlock =
  | { type: 'heading'; level: number; children: InlineNode[] }
  | { type: 'paragraph'; children: InlineNode[] }
  | { type: 'list'; ordered: boolean; start: number; items: MarkdownBlock[][] }
  | { type: 'quote'; children: MarkdownBlock[] }
  | { type: 'code'; text: string; info: string }
  | { type: 'rule' };

const MAX_HEADING = 6;

const parser = markdownit('commonmark', { html: false, linkify: false }).enable('table');

export type Token = ReturnType<typeof parser.parse>[number];

interface Frame {
  parent: InlineNode[];
  wrap: (children: InlineNode[]) => InlineNode;
}

/** Index of the token that closes the open token at `from`. */
function closeOf(tokens: readonly Token[], from: number): number {
  let depth = 0;
  for (let i = from; i < tokens.length; i++) {
    depth += tokens[i].nesting;
    if (depth === 0) return i;
  }
  return tokens.length - 1;
}

/** The plain text of an image's children: its alt text. */
function altOf(token: Token): InlineNode[] {
  return (token.children ?? [])
    .filter((child) => child.type === 'text' || child.type === 'code_inline')
    .map((child) => ({ type: 'text', text: child.content }));
}

const WRAPPERS: Readonly<Record<string, 'strong' | 'em'>> = { strong_open: 'strong', em_open: 'em' };
const CLOSERS: ReadonlySet<string> = new Set(['strong_close', 'em_close', 'link_close']);

/** Builds the inline tree from the flat token run, keeping a stack of open wrappers. */
class InlineBuilder {
  private out: InlineNode[] = [];
  private readonly root = this.out;
  private readonly stack: Frame[] = [];

  public add(token: Token): void {
    if (token.type in WRAPPERS) this.open((inner) => ({ type: WRAPPERS[token.type], children: inner }));
    else if (token.type === 'link_open') {
      const href = String(token.attrGet('href') ?? '');
      this.open((inner) => ({ type: 'link', href, children: inner }));
    } else if (CLOSERS.has(token.type)) this.close();
    else this.out.push(...this.leaf(token));
  }

  public finish(): InlineNode[] {
    while (this.stack.length > 0) this.close();
    return this.root;
  }

  private leaf(token: Token): InlineNode[] {
    switch (token.type) {
      case 'text':
        return [{ type: 'text', text: token.content }];
      case 'code_inline':
        return [{ type: 'code', text: token.content }];
      case 'softbreak':
      case 'hardbreak':
        return [{ type: 'break' }];
      case 'image':
        return altOf(token);
      default:
        // HTML and any unknown inline token become literal text.
        return token.content === '' ? [] : [{ type: 'text', text: token.content }];
    }
  }

  private open(wrap: Frame['wrap']): void {
    this.stack.push({ parent: this.out, wrap });
    this.out = [];
  }

  private close(): void {
    const frame = this.stack.pop();
    if (frame === undefined) return;
    const inner = this.out;
    this.out = frame.parent;
    this.out.push(frame.wrap(inner));
  }
}

function inlineOf(children: readonly Token[]): InlineNode[] {
  const builder = new InlineBuilder();
  for (const token of children) builder.add(token);
  return builder.finish();
}

class Reader {
  public index = 0;

  constructor(
    private readonly tokens: readonly Token[],
    private readonly lines: readonly string[],
  ) {}

  /** Blocks up to (not including) token index `stop`. */
  public blocks(stop: number): MarkdownBlock[] {
    const blocks: MarkdownBlock[] = [];
    while (this.index < stop) {
      const block = this.block(this.tokens[this.index]);
      if (block !== null) blocks.push(block);
    }
    return blocks;
  }

  private source(token: Token): string {
    return token.map === null ? '' : this.lines.slice(token.map[0], token.map[1]).join('\n');
  }

  /** The inline children of the token after an open token; moves past the whole element. */
  private leaf(): InlineNode[] {
    const inline = this.tokens[this.index + 1] as Token | undefined;
    this.index = closeOf(this.tokens, this.index) + 1;
    return inlineOf(inline?.children ?? []);
  }

  private list(token: Token): MarkdownBlock {
    const end = closeOf(this.tokens, this.index);
    const start = Number.parseInt(String(token.attrGet('start') ?? '1'), 10);
    const items: MarkdownBlock[][] = [];
    this.index += 1;
    while (this.index < end) {
      if (this.tokens[this.index].type !== 'list_item_open') {
        this.index += 1;
        continue;
      }
      const itemEnd = closeOf(this.tokens, this.index);
      this.index += 1;
      items.push(this.blocks(itemEnd));
      this.index = itemEnd + 1;
    }
    this.index = end + 1;
    return { type: 'list', ordered: token.type === 'ordered_list_open', start: Number.isFinite(start) ? start : 1, items };
  }

  private block(token: Token): MarkdownBlock | null {
    switch (token.type) {
      case 'heading_open': {
        const level = Math.min(MAX_HEADING, Math.max(1, Number.parseInt(token.tag.slice(1), 10) || 1));
        return { type: 'heading', level, children: this.leaf() };
      }
      case 'paragraph_open':
        return { type: 'paragraph', children: this.leaf() };
      case 'bullet_list_open':
      case 'ordered_list_open':
        return this.list(token);
      case 'blockquote_open': {
        const end = closeOf(this.tokens, this.index);
        this.index += 1;
        const children = this.blocks(end);
        this.index = end + 1;
        return { type: 'quote', children };
      }
      case 'fence':
      case 'code_block':
        this.index += 1;
        return { type: 'code', text: token.content, info: token.info.trim().split(/\s+/)[0] };
      case 'hr':
        this.index += 1;
        return { type: 'rule' };
      case 'table_open': {
        const text = this.source(token);
        this.index = closeOf(this.tokens, this.index) + 1;
        return { type: 'code', text, info: '' };
      }
      default: {
        // An unknown block keeps its source lines as a paragraph; a stray closing token shows nothing.
        const text = this.source(token);
        this.index = token.nesting === 1 ? closeOf(this.tokens, this.index) + 1 : this.index + 1;
        return text === '' ? null : { type: 'paragraph', children: [{ type: 'text', text }] };
      }
    }
  }
}

/** The tree of tokens some parser produced for `source`; unknown tokens fall back to their text or source lines. */
export function blocksFromTokens(tokens: readonly Token[], source: string): MarkdownBlock[] {
  return new Reader(tokens, source.split(/\r\n|\r|\n/)).blocks(tokens.length);
}

/** Convert Markdown into the closed block tree. HTML stays text, links stay data, images become alt text. */
export function markdownBlocks(source: string): MarkdownBlock[] {
  return blocksFromTokens(parser.parse(source, {}), source);
}
