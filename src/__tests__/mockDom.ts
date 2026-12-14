import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';

export class MockEl {
  nodeType = 1;
  nodeName: string;
  tagName: string;
  nodeValue: string | null = null;
  childNodes: MockEl[] = [];
  parentNode: MockEl | null = null;
  style: Record<string, string> = {};
  attributes: Record<string, string> = {};
  ownerDocument: MockDoc;
  textContent = '';
  className = '';
  disabled = false;
  readOnly = false;
  checked = false;
  value = '';
  [key: string]: unknown;

  constructor(tag: string, doc: MockDoc) {
    this.nodeName = tag.toUpperCase();
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
  }
  get firstChild() {
    return this.childNodes[0] || null;
  }
  appendChild(c: MockEl) {
    c.parentNode = this;
    this.childNodes.push(c);
    return c;
  }
  insertBefore(c: MockEl, ref: MockEl | null) {
    c.parentNode = this;
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i === -1) this.childNodes.push(c);
    else this.childNodes.splice(i, 0, c);
    return c;
  }
  removeChild(c: MockEl) {
    const i = this.childNodes.indexOf(c);
    if (i !== -1) this.childNodes.splice(i, 1);
    c.parentNode = null;
    return c;
  }
  setAttribute(k: string, v: string) {
    const key = k.toLowerCase();
    this.attributes[key] = String(v);
    if (key === 'class') this.className = String(v);
    if (key === 'disabled') this.disabled = true;
    if (key === 'readonly') this.readOnly = true;
  }
  getAttribute(k: string) {
    return this.attributes[k.toLowerCase()] ?? null;
  }
  removeAttribute(k: string) {
    const key = k.toLowerCase();
    delete this.attributes[key];
    if (key === 'disabled') this.disabled = false;
    if (key === 'readonly') this.readOnly = false;
  }
  addEventListener() {}
  removeEventListener() {}
  focus() {}
}

export class MockDoc {
  nodeType = 9;
  nodeName = '#document';
  activeElement: MockEl | null = null;
  documentElement: MockEl;
  body: MockEl;
  constructor() {
    this.documentElement = new MockEl('html', this);
    this.body = new MockEl('body', this);
  }
  createElement(tag: string) {
    return new MockEl(tag, this);
  }
  createElementNS(_ns: string, tag: string) {
    return new MockEl(tag, this);
  }
  createTextNode(t: string) {
    const n = new MockEl('#text', this);
    n.nodeType = 3;
    n.nodeValue = t;
    n.textContent = t;
    return n;
  }
  addEventListener() {}
  removeEventListener() {}
}

export interface MountedTestRoot {
  doc: MockDoc;
  container: MockEl;
  root: Root;
  cleanup: () => void;
}

export function mountMockDom(): MountedTestRoot {
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const doc = new MockDoc();
  const container = new MockEl('div', doc);
  doc.body.appendChild(container);
  class MockIFrame {}
  vi.stubGlobal('document', doc);
  vi.stubGlobal('HTMLIFrameElement', MockIFrame);
  vi.stubGlobal('HTMLElement', MockEl);
  vi.stubGlobal('window', {
    document: doc,
    HTMLIFrameElement: MockIFrame,
    HTMLElement: MockEl,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    confirm: vi.fn(() => true),
  });
  const root = createRoot(container as unknown as HTMLElement);
  return {
    doc,
    container,
    root,
    cleanup: () => {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

export function collectNodes(
  root: MockEl,
  predicate: (el: MockEl) => boolean,
  out: MockEl[] = []
): MockEl[] {
  if (predicate(root)) out.push(root);
  for (const child of root.childNodes) collectNodes(child, predicate, out);
  return out;
}

export function collectByTag(root: MockEl, tag: string): MockEl[] {
  const upper = tag.toUpperCase();
  return collectNodes(root, (el) => el.tagName === upper);
}

export function getTextContent(el: MockEl): string {
  if (el.nodeType === 3) return el.nodeValue || '';
  return el.childNodes.map(getTextContent).join('') || el.textContent || '';
}

export function getReactProps(el: MockEl): Record<string, unknown> | undefined {
  const propsKey = Object.keys(el).find((k) => k.startsWith('__reactProps'));
  return propsKey ? (el[propsKey] as Record<string, unknown>) : undefined;
}

export function clickEl(el: MockEl) {
  const props = getReactProps(el);
  const onClick = props?.onClick as ((e: { preventDefault: () => void; stopPropagation: () => void }) => void) | undefined;
  onClick?.({ preventDefault: () => {}, stopPropagation: () => {} });
}

export function changeInput(el: MockEl, value: string) {
  el.value = value;
  const props = getReactProps(el);
  const onChange = props?.onChange as ((e: { target: { value: string } }) => void) | undefined;
  onChange?.({ target: { value } });
}

export function toggleCheckbox(el: MockEl, checked: boolean) {
  el.checked = checked;
  const props = getReactProps(el);
  const onChange = props?.onChange as ((e: { target: { checked: boolean } }) => void) | undefined;
  onChange?.({ target: { checked } });
}

export function submitForm(formEl: MockEl) {
  const props = getReactProps(formEl);
  const onSubmit = props?.onSubmit as ((e: { preventDefault: () => void }) => void) | undefined;
  onSubmit?.({ preventDefault: () => {} });
}
