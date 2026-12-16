import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DatasetCase } from '../dataset/layout';
import { parseTable, tableState, type CaseTable } from '../dataset/table';
import type { CaseFlag } from '../dataset/progress';
import type { get } from '../state/store';

// The session drives the viewer, which needs WebGL; these tests only look at what the panel shows.
vi.mock('../session', () => new Proxy({}, { get: (_t, key) => (key === 'then' ? undefined : () => undefined), has: () => true }));

const { CasePanel, CaseDetailsView, slidesIn, slid, noteKey } = await import('./CasePanel');
const { useStore } = await import('../state/store');

type OpenDataset = NonNullable<ReturnType<typeof get>['dataset']>;
let ds: OpenDataset | null = null;
/** The name of the image on screen; by default the open case's own. */
let image: string | null = null;
/** The key Flag for discussion is bound to. */
let flagKey = 'shift+f';

const CSV = [
  'group,file,study,patient,source,label,level,scanner,size_mb,report',
  'g1,p1_0001_0000.mha,p1_0001,p1,SYNTH,PDAC,pathology,Synth A,1.0,"Line one, with comma',
  'line two"',
  'g1,p1_0002_0000.mha,p1_0002,p1,SYNTH,non-PDAC,radiology / 3yFU,Synth B,1.1,"<b>x</b> <img src=x onerror=alert(1)>"',
  // A case not in the folder, so patient and source differ between rows and are listed; group never differs.
  'g1,p9_0001_0000.mha,p9_0001,p9,OTHER,non-PDAC,radiology,Synth C,0.9,',
].join('\n');

const table = (text = CSV): CaseTable => tableState('cases.csv', parseTable(new TextEncoder().encode(text)));
const kase = (id: string): DatasetCase => ({ id, patient: id.split('_')[0], scan: id.split('_')[1], image: `task1/ImagesTr/${id}_0000.mha`, channels: 1 });

function open(over: { current?: string | null; opening?: boolean; table?: CaseTable; flags?: Record<string, CaseFlag>; image?: string } = {}) {
  const cases = ['p1_0001', 'p1_0002', 'p2_0001'].map(kase);
  ds = {
    name: 'task1',
    cases,
    patients: [
      { id: 'p1', cases: ['p1_0001', 'p1_0002'] },
      { id: 'p2', cases: ['p2_0001'] },
    ],
    current: over.current === undefined ? 'p1_0001' : over.current,
    start: 'own',
    labels: 'files',
    output: 'labels_corrected',
    progress: {},
    table: over.table ?? table(),
    flags: over.flags ?? {},
    droppedNotes: {},
    opening: over.opening ?? false,
  };
  image = over.image ?? (ds.current ? `${ds.current}_0000.mha` : null);
}

const render = () => renderToStaticMarkup(createElement(CaseDetailsView, { ds: ds!, image, flagKey }));
/** The text of the header alone. */
const head = (html: string) => (/<div class="casepanel-head">([\s\S]*?)<button/.exec(html)?.[1] ?? '').replace(/<[^>]+>/g, '');
const body = (html: string) => /<div class="casepanel-body">([\s\S]*)<\/div><\/aside>/.exec(html)?.[1] ?? '';

afterEach(() => {
  ds = null;
  image = null;
  flagKey = 'shift+f';
});

describe('the case details panel', () => {
  it('is not there without a dataset', () => {
    expect(renderToStaticMarkup(createElement(CasePanel))).toBe('');
  });

  it('is a landmark named Case details, never a second .panel', () => {
    open();
    const html = render();
    expect(html).toMatch(/^<aside class="casepanel" aria-label="Case details"/);
    expect(html).not.toMatch(/class="panel[ "]/);
  });

  it('shows the case id, what the table says and the report, as written', () => {
    open();
    const html = render();
    expect(head(html)).toBe('p1_0001');
    expect(html).toContain('title="p1_0001"');
    expect(html).toContain('From cases.csv');
    expect(html).toMatch(/<p class="case-status"><span>PDAC<\/span><span class="sr">\. <\/span><span class="level">level: pathology<\/span><\/p>/);
    expect(html).toContain('<dt>patient</dt><dd>p1</dd><dt>source</dt><dd>SYNTH</dd><dt>scanner</dt><dd>Synth A</dd>');
    for (const hidden of ['<dt>file', '<dt>study', '<dt>group', '<dt>size_mb', '<dt>label', '<dt>level', '<dt>report']) expect(html).not.toContain(hidden);
    expect(html).toMatch(/<h3 id="[^"]+">Report<\/h3><p class="case-report">Line one, with comma\nline two<\/p>/);
  });

  it('shows HTML-like text literally', () => {
    open({ current: 'p1_0002' });
    const html = render();
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt; &lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('<img');
  });

  it('says the case is not in the table', () => {
    open({ current: 'p2_0001' });
    expect(body(render())).toContain('cases.csv has no row for this case.');
  });

  it('says there is no table, and where to put one', () => {
    open({ table: { state: 'none', top: false } });
    const html = body(render());
    expect(html).toContain('No case table in this folder.');
    expect(html).toContain('Put a cases.csv in task1 to see each case&#x27;s details here.');
  });

  it('shows nothing of rows that differ', () => {
    open({ table: table(`${CSV}\ng1,p1_0001_0000.mha,p1_0001,p1,SYNTH,non-PDAC,radiology,Synth A,1.0,x`) });
    const html = body(render());
    expect(html).toContain('cases.csv has 2 rows for this case that differ.');
    expect(html).toContain('Fix the table, then open the folder again.');
    expect(html).not.toContain('PDAC');
    expect(html).not.toContain('<dl');
    expect(html).not.toContain('Report');
  });
});

describe('the case on screen and no other', () => {
  it('is blank while a case opens: no id, no fields, no empty copy', () => {
    open({ opening: true });
    const html = render();
    expect(head(html)).toBe('');
    expect(html).not.toContain('No case open');
    expect(body(html)).toBe('');
    // The flag keeps its place and its rest look.
    expect(html).toMatch(/<button[^>]*aria-label="Flag for discussion"[^>]*aria-pressed="false"/);
    expect(html).not.toContain('aria-disabled');
  });

  it('after a case fails to open, shows none of the case before and cannot flag', () => {
    // Case p1_0001 was on screen; p1_0002 failed to open, so no case is current.
    open({ current: null });
    const html = render();
    expect(head(html)).toBe('No case open');
    expect(html).not.toContain('p1_0001');
    expect(html).not.toContain('PDAC');
    expect(body(html)).toBe('');
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-tip="Open a case from the dataset to flag it\."/);
  });
});

describe('the case and its image', () => {
  it('shows nothing of a case whose image is not the one on screen, and cannot flag it', () => {
    // p1_0002 is named the case, but the image on screen is p2_0001's.
    open({ current: 'p1_0002', image: 'p2_0001_0000.mha', flags: { p1_0002: { at: 't', note: 'look here' } } });
    const html = render();
    expect(head(html)).toBe('');
    expect(html).not.toContain('p1_0002');
    expect(html).not.toContain('PDAC');
    expect(html).not.toContain('look here');
    expect(body(html)).toBe('');
    expect(html).toMatch(/aria-label="Flag for discussion"[^>]*aria-pressed="false"/);
  });
});

describe('the flag', () => {
  it('has one name, with its state in aria-pressed and its key in the tooltip', () => {
    open();
    let html = render();
    expect(html).toMatch(/<button[^>]*aria-label="Flag for discussion"[^>]*aria-pressed="false"[^>]*aria-keyshortcuts="Shift\+F"[^>]*data-tip="Flag for discussion {2}Shift\+F"/);
    expect(html).not.toContain('<textarea');
    open({ flags: { p1_0001: { at: 't' } } });
    html = render();
    expect(html).toMatch(/aria-label="Flag for discussion"[^>]*aria-pressed="true"/);
  });

  it('has no key chip and no aria-keyshortcuts when its key is cleared', () => {
    flagKey = '';
    open();
    const html = render();
    expect(html).not.toContain('aria-keyshortcuts');
    expect(html).toContain('data-tip="Flag for discussion"');
  });

  it('shows the note field only while flagged, with the note kept', () => {
    open({ flags: { p1_0001: { at: 't', note: 'Duct or vessel at the tail?' } } });
    const html = render();
    expect(html).toMatch(/<textarea[^>]*aria-label="Note for the discussion"/);
    expect(html).toMatch(/<textarea[^>]*placeholder="Add a note"/);
    expect(html).toMatch(/<textarea[^>]*maxLength="200"/);
    expect(html).toContain('>Duct or vessel at the tail?</textarea>');
    // The note comes first in the body, before the table.
    expect(body(html)).toMatch(/^<div class="casenote"><textarea/);
    // The helper line describes the field; it shows only while the field has focus (styles.css, e2e).
    const described = /<textarea[^>]*aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`<p class="casenote-help" id="${described}">Saved with your progress and sent with Zip for email. Leave out names and dates of birth.</p>`);
  });
});

describe('a key in the note', () => {
  const key = (k: string, more: { ctrlKey?: boolean; metaKey?: boolean; isComposing?: boolean; keyCode?: number } = {}) =>
    noteKey({ key: k, ctrlKey: false, metaKey: false, isComposing: false, keyCode: 0, ...more });

  it('Enter keeps the note, Mod+Enter keeps it and goes to the next case, Esc puts it back', () => {
    expect(key('Enter')).toBe('keep');
    expect(key('Enter', { ctrlKey: true })).toBe('keep and next');
    expect(key('Enter', { metaKey: true })).toBe('keep and next');
    expect(key('Escape')).toBe('put back');
    expect(key('a')).toBe('type');
  });

  // Turkish, Japanese or Chinese input: Enter and Esc confirm or cancel the word being composed.
  it('belongs to the input method while a word is composed: nothing is kept, put back or run', () => {
    for (const k of ['Enter', 'Escape', 'a']) {
      expect(key(k, { isComposing: true }), k).toBe('compose');
      // WebKit, as in the macOS app, ends the word on this Enter with isComposing already false.
      expect(key(k, { keyCode: 229 }), k).toBe('compose');
    }
    expect(key('Enter', { ctrlKey: true, isComposing: true })).toBe('compose');
    expect(key('Enter', { metaKey: true, keyCode: 229 })).toBe('compose');
  });
});

describe('the slide-in', () => {
  afterEach(() => {
    useStore.setState({ casePanelOpen: true });
    slid();
  });

  it('does not play when a dataset opens or a case changes', () => {
    open();
    useStore.setState({ dataset: ds, casePanelOpen: true });
    expect(slidesIn(false)).toBe(false);
    open({ current: 'p1_0002' });
    useStore.setState({ dataset: ds });
    expect(slidesIn(false)).toBe(false);
    useStore.setState({ dataset: null });
  });

  it('plays when the panel is unfolded, once, and not while a case is opening', () => {
    useStore.setState({ casePanelOpen: false });
    useStore.setState({ casePanelOpen: true });
    expect(slidesIn(true)).toBe(false);
    expect(slidesIn(false)).toBe(true);
    slid();
    expect(slidesIn(false)).toBe(false);
  });

  it('marks the panel that slides', () => {
    open();
    expect(renderToStaticMarkup(createElement(CaseDetailsView, { ds: ds!, image, flagKey, slide: true }))).toMatch(/^<aside class="casepanel" aria-label="Case details" data-slide="true"/);
    expect(render()).not.toContain('data-slide');
  });
});
