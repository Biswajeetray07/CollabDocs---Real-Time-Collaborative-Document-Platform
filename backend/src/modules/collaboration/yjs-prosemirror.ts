import * as Y from "yjs";

/**
 * Converts the Yjs document the editor collaborates on into ProseMirror (TipTap) JSON, the
 * format stored in DocumentContent.content and served by GET /content, versions and restores.
 *
 * Schema-free: it follows y-prosemirror's mapping without knowing TipTap's node types, so new
 * editor extensions need no backend change.
 * - The editor binds to the XmlFragment named "default" (TipTap Collaboration's default field).
 * - A Y.XmlElement is a node: nodeName = node type, attributes = node attrs. An attribute named
 *   `marks` holding [{ type, attrs? }] is a node's own marks (y-prosemirror's encoding for marks
 *   on inline atom nodes); `ychange` is snapshot metadata and is dropped.
 * - A Y.XmlText holds consecutive text nodes as a delta; each delta attribute is a mark
 *   (name → mark attrs). Overlapping marks are stored as `name--<8-char hash>`; the hash is removed.
 * Attributes y-prosemirror does not store (nulls) are simply absent; the editor fills defaults.
 */

export const PROSEMIRROR_FRAGMENT_NAME = "default";

/**
 * Nesting deeper than this is dropped. Real documents nest a few levels (lists in tables in
 * callouts...); the bound keeps a crafted update from overflowing the stack during conversion.
 */
export const MAX_NODE_DEPTH = 100;

export interface ProseMirrorMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface ProseMirrorNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: ProseMirrorNode[];
  marks?: ProseMirrorMark[];
  text?: string;
}

const HASHED_MARK_NAME = /^(.*)--[a-zA-Z0-9+/=]{8}$/;

function markNameFromAttribute(attributeName: string): string {
  return HASHED_MARK_NAME.exec(attributeName)?.[1] ?? attributeName;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toMark(type: string, attrs: unknown): ProseMirrorMark {
  return isPlainObject(attrs) && Object.keys(attrs).length > 0 ? { type, attrs } : { type };
}

function isEncodedNodeMarks(value: unknown): value is { type: string; attrs?: unknown }[] {
  return (
    Array.isArray(value) &&
    value.every((mark) => isPlainObject(mark) && typeof mark.type === "string")
  );
}

function textToJson(text: Y.XmlText): ProseMirrorNode[] {
  const nodes: ProseMirrorNode[] = [];
  const delta = text.toDelta() as { insert: unknown; attributes?: Record<string, unknown> }[];

  for (const op of delta) {
    // y-prosemirror only inserts strings into XmlText (inline nodes are XmlElements)
    if (typeof op.insert !== "string" || op.insert.length === 0) {
      continue;
    }
    const marks = Object.entries(op.attributes ?? {})
      .filter(([name]) => name !== "ychange")
      .map(([name, attrs]) => toMark(markNameFromAttribute(name), attrs));

    nodes.push(
      marks.length > 0
        ? { type: "text", text: op.insert, marks }
        : { type: "text", text: op.insert },
    );
  }

  return nodes;
}

function elementToJson(element: Y.XmlElement, depth: number): ProseMirrorNode {
  const attrs: Record<string, unknown> = { ...element.getAttributes() };
  delete attrs.ychange;

  let marks: ProseMirrorMark[] = [];
  if (isEncodedNodeMarks(attrs.marks)) {
    marks = attrs.marks.map((mark) => toMark(mark.type, mark.attrs));
    delete attrs.marks;
  }

  const content = childrenToJson(element, depth + 1);

  const node: ProseMirrorNode = { type: element.nodeName };
  if (Object.keys(attrs).length > 0) {
    node.attrs = attrs;
  }
  if (content.length > 0) {
    node.content = content;
  }
  if (marks.length > 0) {
    node.marks = marks;
  }
  return node;
}

function childrenToJson(parent: Y.XmlFragment, depth: number): ProseMirrorNode[] {
  if (depth > MAX_NODE_DEPTH) {
    return [];
  }

  const nodes: ProseMirrorNode[] = [];
  for (const child of parent.toArray()) {
    if (child instanceof Y.XmlElement) {
      nodes.push(elementToJson(child, depth));
    } else if (child instanceof Y.XmlText) {
      nodes.push(...textToJson(child));
    }
    // Anything else (e.g. Y.XmlHook) has no ProseMirror meaning and is skipped
  }
  return nodes;
}

/** The document's ProseMirror JSON: `{ type: "doc", content: [...] }`. */
export function yDocToProseMirrorJson(
  doc: Y.Doc,
  fieldName: string = PROSEMIRROR_FRAGMENT_NAME,
): ProseMirrorNode {
  return { type: "doc", content: childrenToJson(doc.getXmlFragment(fieldName), 1) };
}

/**
 * Whether stored ProseMirror JSON has any content worth seeding into a new live document.
 * The initial `{}` of a new document and a doc with no children are empty.
 */
export function hasProseMirrorContent(content: unknown): boolean {
  return (
    isPlainObject(content) && Array.isArray(content.content) && content.content.length > 0
  );
}
