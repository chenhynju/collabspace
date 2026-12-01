const { DOMParser, XMLSerializer } = require("@xmldom/xmldom");
const { unzipSync, zipSync } = require("fflate");
const { StoreError } = require("./index.cjs");
const { createHash } = require("node:crypto");

const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const xmlSpace = "http://www.w3.org/XML/1998/namespace";
const part = "word/document.xml";
const limit = 1200;
const elements = (node) => Array.from(node.childNodes).filter((child) => child.nodeType === 1);
const matches = (node, name) => node?.namespaceURI === word && node.localName === name;

// Callers validate the package size, types and relationships before parsing.
function open(bytes) {
  const archive = unzipSync(bytes, {
    filter: (entry) => {
      if (entry.name === part && entry.originalSize > 2 * 1024 * 1024)
        throw new StoreError(413, "OFFICE_AGENT_XML_SIZE");
      return entry.name === part;
    },
  });
  let source;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(archive[part]);
  } catch {
    throw new StoreError(400, "OFFICE_AGENT_XML");
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new StoreError(400, "OFFICE_AGENT_XML");
  let invalid = false;
  const error = () => (invalid = true);
  const doc = new DOMParser({
    errorHandler: { warning: error, error, fatalError: error },
  }).parseFromString(source, "text/xml");
  const body = doc?.documentElement && elements(doc.documentElement).find((node) => matches(node, "body"));
  if (invalid || !matches(doc.documentElement, "document") || !body)
    throw new StoreError(400, "OFFICE_AGENT_XML");
  return { doc, paragraphs: elements(body).filter((node) => matches(node, "p")) };
}

function textNodes(paragraph) {
  if (!paragraph) return;
  const runs = elements(paragraph).filter((node) => !matches(node, "pPr"));
  const nodes = [];
  for (const run of runs) {
    if (!matches(run, "r")) return;
    const contents = elements(run).filter((node) => !matches(node, "rPr"));
    if (!contents.length || contents.some((node) =>
      !matches(node, "t") || Array.from(node.childNodes).some((child) => child.nodeType !== 3),
    )) return;
    nodes.push(...contents);
  }
  const value = nodes.map((node) => node.textContent).join("");
  if (value.trim() && value.length <= limit) return { nodes, value };
}

function listParagraphs(bytes) {
  const { paragraphs } = open(bytes);
  return paragraphs.slice(0, 200).flatMap((paragraph, index) => {
    const text = textNodes(paragraph);
    return text ? [{ index, text: text.value }] : [];
  });
}

function assertReplacement(value) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > limit ||
    /[^\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(value)
  )
    throw new StoreError(400, "OFFICE_AGENT_REPLACEMENT");
}

function replaceParagraph(bytes, index, beforeHash, replacement) {
  assertReplacement(replacement);
  const { doc, paragraphs } = open(bytes);
  const text = textNodes(paragraphs[index]);
  if (!text || textHash(text.value) !== beforeHash)
    throw new StoreError(409, "OFFICE_AGENT_TARGET_CHANGED");
  // Keep unchanged prefix and suffix in their original runs. The changed span
  // inherits the first affected run, including insertions at run boundaries.
  const old = Array.from(text.value), next = Array.from(replacement);
  let start = 0, end = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  while (end < old.length - start && end < next.length - start &&
    old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
  let offset = 0, inserted = false;
  const changedEnd = old.length - end;
  for (const node of text.nodes) {
    const chars = Array.from(node.textContent);
    const stop = offset + chars.length;
    if ((stop > start || (start === changedEnd && stop === start)) && offset <= changedEnd) {
      const prefix = chars.slice(0, Math.max(0, start - offset));
      const suffix = chars.slice(Math.max(0, changedEnd - offset));
      const updated = [...prefix, ...(inserted ? [] : next.slice(start, next.length - end)), ...suffix].join("");
      node.textContent = updated;
      if (updated !== updated.trim()) node.setAttributeNS(xmlSpace, "xml:space", "preserve");
      inserted = true;
    }
    offset = stop;
  }
  const archive = unzipSync(bytes);
  archive[part] = Buffer.from(new XMLSerializer().serializeToString(doc), "utf8");
  return Buffer.from(zipSync(archive));
}

const textHash = (value) => createHash("sha256").update(value).digest("hex");
module.exports = { listParagraphs, assertReplacement, replaceParagraph, textHash };
