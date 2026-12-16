import { describe, it, expect } from "vitest";
import * as Y from "yjs";
import {
  MAX_NODE_DEPTH,
  hasProseMirrorContent,
  yDocToProseMirrorJson,
} from "./yjs-prosemirror.js";

// Documents are built here exactly as y-prosemirror stores them: XmlElement per node
// (attributes = node attrs), XmlText per run of text nodes (delta attributes = marks).

type AttributeSetter = { setAttribute(name: string, value: unknown): void };

function setAttributes(element: Y.XmlElement, attrs: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(attrs)) {
    // y-prosemirror stores non-string attribute values (numbers, objects) too
    (element as unknown as AttributeSetter).setAttribute(name, value);
  }
}

/** Appends an element to `parent` (already in a doc) and returns it. */
function appendElement(
  parent: Y.XmlFragment,
  nodeName: string,
  attrs: Record<string, unknown> = {},
): Y.XmlElement {
  const element = new Y.XmlElement(nodeName);
  parent.insert(parent.length, [element]);
  setAttributes(element, attrs);
  return element;
}

function appendText(parent: Y.XmlFragment): Y.XmlText {
  const text = new Y.XmlText();
  parent.insert(parent.length, [text]);
  return text;
}

describe("yDocToProseMirrorJson", () => {
  it("returns an empty doc for an empty Yjs document", () => {
    expect(yDocToProseMirrorJson(new Y.Doc())).toEqual({ type: "doc", content: [] });
  });

  it("reads the 'default' fragment (TipTap Collaboration's field) and nothing else", () => {
    const doc = new Y.Doc();
    appendElement(doc.getXmlFragment("other"), "paragraph");
    appendElement(doc.getXmlFragment("default"), "horizontalRule");

    expect(yDocToProseMirrorJson(doc)).toEqual({
      type: "doc",
      content: [{ type: "horizontalRule" }],
    });
  });

  it("converts nodes, attributes and text runs with marks", () => {
    const doc = new Y.Doc();
    const root = doc.getXmlFragment("default");

    const heading = appendElement(root, "heading", { level: 2 });
    appendText(heading).insert(0, "Title");

    const paragraph = appendElement(root, "paragraph");
    const text = appendText(paragraph);
    text.insert(0, "Hello ");
    text.insert(6, "world", { bold: {} });
    text.insert(11, "!", { link: { href: "https://example.com", target: "_blank" } });

    appendElement(root, "paragraph"); // empty paragraph: no `content`

    expect(yDocToProseMirrorJson(doc)).toEqual({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Title" }] },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Hello " },
            { type: "text", text: "world", marks: [{ type: "bold" }] },
            {
              type: "text",
              text: "!",
              marks: [{ type: "link", attrs: { href: "https://example.com", target: "_blank" } }],
            },
          ],
        },
        { type: "paragraph" },
      ],
    });
  });

  it("nests block nodes and keeps inline atom nodes between text runs", () => {
    const doc = new Y.Doc();
    const root = doc.getXmlFragment("default");

    const list = appendElement(root, "bulletList");
    const item = appendElement(list, "listItem");
    const paragraph = appendElement(item, "paragraph");
    appendText(paragraph).insert(0, "line one");
    appendElement(paragraph, "hardBreak");
    appendText(paragraph).insert(0, "line two");

    expect(yDocToProseMirrorJson(doc)).toEqual({
      type: "doc",
      content: [
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: "line one" },
                    { type: "hardBreak" },
                    { type: "text", text: "line two" },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it("strips the overlap hash from mark names and drops ychange", () => {
    const doc = new Y.Doc();
    const paragraph = appendElement(doc.getXmlFragment("default"), "paragraph", {
      ychange: { user: "u1" },
    });
    appendText(paragraph).insert(0, "noted", {
      "comment--Ab3+/x9=": { id: "c1" },
      ychange: { type: "added" },
    });

    expect(yDocToProseMirrorJson(doc)).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "noted", marks: [{ type: "comment", attrs: { id: "c1" } }] }],
        },
      ],
    });
  });

  it("reads node marks stored in a `marks` attribute", () => {
    const doc = new Y.Doc();
    const paragraph = appendElement(doc.getXmlFragment("default"), "paragraph");
    appendElement(paragraph, "image", {
      src: "https://example.com/a.png",
      marks: [{ type: "link", attrs: { href: "https://example.com" } }, { type: "bold" }],
    });

    expect(yDocToProseMirrorJson(doc)).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "image",
              attrs: { src: "https://example.com/a.png" },
              marks: [{ type: "link", attrs: { href: "https://example.com" } }, { type: "bold" }],
            },
          ],
        },
      ],
    });
  });

  it("keeps a `marks` attribute that is not an encoded mark list as a normal attribute", () => {
    const doc = new Y.Doc();
    appendElement(doc.getXmlFragment("default"), "custom", { marks: "not-a-list" });

    expect(yDocToProseMirrorJson(doc)).toEqual({
      type: "doc",
      content: [{ type: "custom", attrs: { marks: "not-a-list" } }],
    });
  });

  it("stops at MAX_NODE_DEPTH instead of recursing without bound", () => {
    const doc = new Y.Doc();
    let parent: Y.XmlFragment = doc.getXmlFragment("default");
    for (let depth = 0; depth < MAX_NODE_DEPTH + 20; depth++) {
      parent = appendElement(parent, "blockquote");
    }

    let node = yDocToProseMirrorJson(doc).content?.[0];
    let levels = 0;
    while (node) {
      levels++;
      node = node.content?.[0];
    }
    expect(levels).toBe(MAX_NODE_DEPTH);
  });
});

describe("hasProseMirrorContent", () => {
  it("is false for the initial {} of a new document and for docs without children", () => {
    expect(hasProseMirrorContent({})).toBe(false);
    expect(hasProseMirrorContent(null)).toBe(false);
    expect(hasProseMirrorContent([])).toBe(false);
    expect(hasProseMirrorContent({ type: "doc" })).toBe(false);
    expect(hasProseMirrorContent({ type: "doc", content: [] })).toBe(false);
  });

  it("is true when the doc has at least one child node", () => {
    expect(hasProseMirrorContent({ type: "doc", content: [{ type: "paragraph" }] })).toBe(true);
  });
});
