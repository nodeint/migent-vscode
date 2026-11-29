// Renders the Overview Summary from the host's closed block tree. Every node is built with createElement and
// textContent from a fixed tag map; nothing is parsed as markup. A link is a span whose title is its URL, and an
// unknown node renders nothing. Loaded before `overview.js`. Exposes one global, `MigentSessionSummary`.
(function () {
  'use strict';

  function node(tag, className) {
    const created = document.createElement(tag);
    if (className) created.className = className;
    return created;
  }

  function inline(items) {
    const nodes = [];
    for (const item of items || []) {
      switch (item.type) {
        case 'text':
          nodes.push(String(item.text));
          break;
        case 'code': {
          const code = node('code', 'summary-code');
          code.textContent = String(item.text);
          nodes.push(code);
          break;
        }
        case 'break':
          nodes.push(node('br'));
          break;
        case 'strong':
        case 'em': {
          const wrapper = node(item.type);
          wrapper.append(...inline(item.children));
          nodes.push(wrapper);
          break;
        }
        case 'link': {
          const link = node('span', 'summary-link');
          link.setAttribute('title', String(item.href));
          link.append(...inline(item.children));
          nodes.push(link);
          break;
        }
        default:
          break;
      }
    }
    return nodes;
  }

  function block(item) {
    switch (item.type) {
      case 'heading': {
        // The section title is the page's h2, so summary headings start at h3.
        const level = Math.min(6, Math.max(3, Number(item.level) + 2));
        const heading = node('h' + level, 'summary-heading');
        heading.append(...inline(item.children));
        return heading;
      }
      case 'paragraph': {
        const paragraph = node('p');
        paragraph.append(...inline(item.children));
        return paragraph;
      }
      case 'list': {
        const list = node(item.ordered ? 'ol' : 'ul');
        if (item.ordered && Number(item.start) !== 1) list.setAttribute('start', String(item.start));
        for (const entry of item.items || []) {
          const row = node('li');
          row.append(...blocks(entry));
          list.append(row);
        }
        return list;
      }
      case 'quote': {
        const quote = node('blockquote');
        quote.append(...blocks(item.children));
        return quote;
      }
      case 'code': {
        const pre = node('pre', 'summary-pre');
        const code = node('code');
        code.textContent = String(item.text);
        if (item.info) code.setAttribute('data-info', String(item.info));
        pre.append(code);
        return pre;
      }
      case 'rule':
        return node('hr');
      default:
        return null;
    }
  }

  function blocks(items) {
    return (items || []).map(block).filter((child) => child !== null);
  }

  /** The nodes of a block list, wrapped in one container. */
  function render(items) {
    const root = node('div', 'summary');
    root.append(...blocks(items));
    return root;
  }

  window.MigentSessionSummary = { render };
})();
