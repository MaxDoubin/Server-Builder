/**
 * A small HTML tokenizer for the build gates: every tag in a document, with its
 * attributes parsed the way a browser reads them.
 *
 * Why a tokenizer and not a regular expression. A gate that looks for a URL
 * attribute or an element by pattern-matching the raw document is fooled by
 * whatever the pattern did not anticipate, and each fix found the next gap: a
 * ">" inside a quoted value ended the tag early, a quoted example such as
 * title='see href="javascript:..."' looked like a real attribute, and a
 * commented-out <iframe> looked like a real element. All three are one mistake,
 * which is looking at text a browser never turns into a tag. So this reads the
 * document in the same order a browser does:
 *
 *   - comments, doctype and processing instructions are skipped whole
 *   - an attribute value is consumed whole, quoted (either quote) or unquoted
 *     (ends at whitespace or ">"), so nothing inside a value is ever a tag or
 *     an attribute of its own
 *   - script, style, textarea and title contents are raw text: they are not
 *     parsed as markup, and are returned as `body` on the opening tag so a gate
 *     can inspect them (JSON-LD lives in a script body)
 *
 * It does not build a tree and does not repair bad markup; check-html-validity
 * owns structure. It only answers "which tags and attributes would a browser
 * see".
 */

/** Elements whose content is text, not markup, until their own end tag. */
const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);

const isSpace = (c) => c === 32 || c === 9 || c === 10 || c === 12 || c === 13;

/**
 * @typedef {{ name: string, value: string }} Attr
 * @typedef {{
 *   close: boolean, name: string, start: number, attrs: Attr[],
 *   selfClosing: boolean, body?: string, unterminated?: boolean
 * }} Tag
 * @param {string} html
 * @returns {Tag[]}
 */
export function scanTags(html) {
  const out = [];
  const n = html.length;
  let i = 0;

  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt === -1) break;

    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    // <!doctype>, <![CDATA[ ... , and processing instructions.
    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      const end = html.indexOf(">", lt);
      i = end === -1 ? n : end + 1;
      continue;
    }

    const head = /^<(\/?)([a-zA-Z][^\s/>]*)/.exec(html.slice(lt, lt + 120));
    if (!head) {
      // A bare "<" in text. Not a tag.
      i = lt + 1;
      continue;
    }

    const close = head[1] === "/";
    const name = head[2].toLowerCase();
    const attrs = [];
    let selfClosing = false;
    let j = lt + head[0].length;

    while (j < n) {
      while (j < n && isSpace(html.charCodeAt(j))) j += 1;
      if (j >= n || html[j] === ">") break;
      if (html[j] === "/") {
        if (html[j + 1] === ">") selfClosing = true;
        j += 1;
        continue;
      }

      // Attribute name: up to whitespace, "/", ">" or "=".
      let k = j;
      while (k < n && !isSpace(html.charCodeAt(k)) && html[k] !== "/" && html[k] !== ">" && html[k] !== "=") k += 1;
      if (k === j) k = j + 1; // a stray "=" at the start belongs to the name
      const attrName = html.slice(j, k).toLowerCase();
      j = k;

      while (j < n && isSpace(html.charCodeAt(j))) j += 1;
      let value = "";
      if (html[j] === "=") {
        j += 1;
        while (j < n && isSpace(html.charCodeAt(j))) j += 1;
        const q = html[j];
        if (q === '"' || q === "'") {
          const end = html.indexOf(q, j + 1);
          const stop = end === -1 ? n : end;
          value = html.slice(j + 1, stop);
          j = end === -1 ? n : end + 1;
        } else {
          let m = j;
          while (m < n && !isSpace(html.charCodeAt(m)) && html[m] !== ">") m += 1;
          value = html.slice(j, m);
          j = m;
        }
      }
      attrs.push({ name: attrName, value });
    }

    const tag = { close, name, start: lt, attrs, selfClosing };
    out.push(tag);
    i = j + 1;

    // The body of a raw-text element is text up to its own end tag.
    if (!close && !selfClosing && RAW_TEXT.has(name)) {
      const closeRe = new RegExp(`</${name}(?=[\\s/>])`, "i");
      const rest = html.slice(i);
      const m = closeRe.exec(rest);
      if (!m) {
        tag.body = rest;
        tag.unterminated = true;
        i = n;
      } else {
        tag.body = rest.slice(0, m.index);
        const gt = html.indexOf(">", i + m.index);
        i = gt === -1 ? n : gt + 1;
      }
    }
  }

  return out;
}
