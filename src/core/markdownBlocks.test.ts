import markdownit from 'markdown-it';
import { describe, expect, it } from 'vitest';

import { blocksFromTokens, markdownBlocks } from './markdownBlocks';

const t = (text: string) => ({ type: 'text', text });

describe('markdownBlocks', () => {
  it('converts headings, paragraphs, emphasis, code and breaks', () => {
    expect(markdownBlocks('## Title\n\nA **b** *c* `d`  \ne')).toEqual([
      { type: 'heading', level: 2, children: [t('Title')] },
      {
        type: 'paragraph',
        children: [t('A '), { type: 'strong', children: [t('b')] }, t(' '), { type: 'em', children: [t('c')] }, t(' '), { type: 'code', text: 'd' }, { type: 'break' }, t('e')],
      },
    ]);
  });

  it('converts nested lists, ordered start, quotes and rules', () => {
    expect(markdownBlocks('3. a\n   - b\n4. c\n\n> q\n\n---')).toEqual([
      {
        type: 'list',
        ordered: true,
        start: 3,
        items: [
          [{ type: 'paragraph', children: [t('a')] }, { type: 'list', ordered: false, start: 1, items: [[{ type: 'paragraph', children: [t('b')] }]] }],
          [{ type: 'paragraph', children: [t('c')] }],
        ],
      },
      { type: 'quote', children: [{ type: 'paragraph', children: [t('q')] }] },
      { type: 'rule' },
    ]);
  });

  it('keeps a fenced code info word and its text', () => {
    expect(markdownBlocks('```ts extra\nlet a;\n```')).toEqual([{ type: 'code', text: 'let a;\n', info: 'ts' }]);
  });

  it('turns a table into a code block of its source lines', () => {
    expect(markdownBlocks('before\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nafter')[1]).toEqual({
      type: 'code',
      text: '| a | b |\n| - | - |\n| 1 | 2 |',
      info: '',
    });
  });

  it('never produces markup: HTML is text, links are data, images are alt text', () => {
    const [html, link, image] = markdownBlocks('<b>x</b>\n\n[go](http://e.x "t")\n\n![alt text](http://e.x/i.png)');
    expect(JSON.stringify(html)).toContain('<b>');
    expect(html).toMatchObject({ type: 'paragraph' });
    expect(link).toEqual({ type: 'paragraph', children: [{ type: 'link', href: 'http://e.x', children: [t('go')] }] });
    expect(image).toEqual({ type: 'paragraph', children: [t('alt text')] });
  });

  it('gives an empty tree for empty input', () => {
    expect(markdownBlocks('')).toEqual([]);
  });

  describe('tokens the commonmark preset never produces', () => {
    // A more permissive parser stands in for a future token the converter does not know.
    const permissive = markdownit('default', { html: true });
    const convert = (source: string) => blocksFromTokens(permissive.parse(source, {}), source);

    it('keeps the source lines of an unknown block token as a paragraph', () => {
      expect(convert('<div>\nraw *html*\n</div>')).toEqual([
        { type: 'paragraph', children: [{ type: 'text', text: '<div>\nraw *html*\n</div>' }] },
      ]);
    });

    it('turns an unknown inline token into its literal text and keeps the text around unknown wrappers', () => {
      const [paragraph] = convert('a <b>bold</b> ~~gone~~ z');
      expect(paragraph).toMatchObject({ type: 'paragraph' });
      const text = JSON.stringify(paragraph);
      expect(text).toContain('<b>');
      expect(text).toContain('</b>');
      expect(text).toContain('gone');
      expect(text).not.toContain('"type":"html');
    });

    it('drops a stray closing token without throwing', () => {
      const tokens = permissive.parse('x', {});
      const closing = tokens.at(-1);
      expect(closing).toBeDefined();
      expect(() => blocksFromTokens(closing === undefined ? [] : [closing], 'x')).not.toThrow();
      expect(blocksFromTokens(closing === undefined ? [] : [closing], 'x')).toEqual([]);
    });
  });
});
