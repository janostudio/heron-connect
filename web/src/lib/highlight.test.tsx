import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { highlight } from './highlight';

const render = (text: string, query: string) => renderToStaticMarkup(<>{highlight(text, query)}</>);

describe('highlight', () => {
  it('returns the plain text when the query is empty or blank', () => {
    expect(highlight('hello world', '')).toBe('hello world');
    expect(highlight('hello world', '   ')).toBe('hello world');
  });

  it('marks every occurrence, case-insensitively', () => {
    const html = render('Foo foo FOO', 'foo');
    expect(html.match(/<mark/g)).toHaveLength(3);
  });

  it('keeps the surrounding text intact around a hit', () => {
    const html = render('the needle is here', 'needle');
    expect(html).toContain('the ');
    expect(html).toContain(' is here');
    expect(html).toContain('<mark');
  });

  it('leaves the text unmarked when nothing matches', () => {
    expect(render('abc', 'xyz')).toBe('abc');
  });

  it('treats the query literally rather than as a pattern', () => {
    // A search for "a.c" must not match "abc" — the backend does a literal
    // substring scan, so highlighting must agree with it.
    expect(render('abc', 'a.c')).toBe('abc');
    expect(render('a.c', 'a.c')).toContain('<mark');
  });
});
