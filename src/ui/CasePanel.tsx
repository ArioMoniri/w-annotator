import { Flag } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { MAX_NOTE } from '../dataset/note';
import { detailsOf, onScreen, type CaseDetails } from '../dataset/table';
import { setFlagNote, toggleFlag } from '../session';
import { ariaKeys, formatCombo, useShortcuts } from '../state/shortcuts';
import { useStore, type get } from '../state/store';
import { caseMessage, splitId } from './caseText';
import { isMac } from './common';

type OpenDataset = NonNullable<ReturnType<typeof get>['dataset']>;

/** The note box grows with its text up to four lines, then scrolls. */
const NOTE_MAX_H = 88;

/**
 * True from the moment the panel is unfolded until it has mounted. The panel slides in only
 * then: never as a dataset opens, never on a case change.
 */
let unfolding = false;
useStore.subscribe((s, p) => {
  if (s.casePanelOpen && !p.casePanelOpen) unfolding = true;
});

/** Whether the panel mounting now slides in: just after it was unfolded, and not while a case opens. */
export function slidesIn(opening: boolean): boolean {
  return unfolding && !opening;
}

/** The panel has mounted; until the next unfold it does not slide. */
export function slid(): void {
  unfolding = false;
}

/**
 * The case details panel, left of the views while a dataset is open: the case on screen, its
 * flag for discussion and note, and what the dataset's own table says about it, as written.
 * It shows only the case on screen: while the next one opens it is blank, so one case's values
 * never sit beside another case's image. Everything renders as plain text.
 */
export function CasePanel() {
  const ds = useStore((s) => s.dataset);
  const image = useStore((s) => s.image?.name ?? null);
  const flagKey = useShortcuts((s) => s.bindings['dataset.flag']);
  const [slide] = useState(() => slidesIn(!!ds?.opening));
  useEffect(slid, []);
  return ds ? <CaseDetailsView ds={ds} image={image} flagKey={flagKey} slide={slide} /> : null;
}

/**
 * The panel for an open dataset; `image` is the name of the image on screen, `flagKey` the key
 * Flag for discussion is bound to, '' for none, and `slide` whether it slides in, having just
 * been unfolded. A case shows only while its own image is on screen; otherwise the panel is blank.
 */
export function CaseDetailsView({ ds, image, flagKey, slide = false }: { ds: OpenDataset; image: string | null; flagKey: string; slide?: boolean }) {
  const id = onScreen(ds, image)?.id ?? null;
  const details = detailsOf(ds, image);
  const flag = id ? ds.flags[id] : undefined;
  const unavailable = !ds.opening && !ds.current;
  const [head, tail] = id ? splitId(id) : ['', ''];
  const tip = unavailable ? 'Open a case from the dataset to flag it.' : flagKey ? `Flag for discussion  ${formatCombo(flagKey, isMac)}` : 'Flag for discussion';

  return (
    <aside className="casepanel" aria-label="Case details" data-slide={slide || undefined}>
      <div className="casepanel-head">
        {id ? (
          <span className="caseid" title={id}>
            <span className="start">{head}</span>
            {tail && <span className="end">{tail}</span>}
          </span>
        ) : (
          <span className="caseid none">{unavailable ? 'No case open' : ''}</span>
        )}
        <button
          className="iconbtn"
          aria-label="Flag for discussion"
          aria-pressed={!!flag}
          aria-disabled={unavailable || undefined}
          aria-keyshortcuts={flagKey ? ariaKeys(flagKey, isMac) : undefined}
          data-tip={tip}
          // At the panel's right edge, beside the image: the tip grows to the left, over the panel.
          data-tip-align="end"
          onClick={(e) => {
            if (id) void toggleFlag();
            // After a click the keyboard goes back to the tools, so a later Enter cannot unflag.
            if (e.detail > 0) e.currentTarget.blur();
          }}
        >
          <Flag size={16} fill={flag ? 'currentColor' : 'none'} />
        </button>
      </div>
      <div className="casepanel-body">
        {/* One field per case and Save to folder: another folder's note is never shown in, or written from, this one. */}
        {id && flag && <NoteField key={`${ds.output ?? ''}:${id}`} id={id} output={ds.output} note={flag.note ?? ''} />}
        {id && details && <Details details={details} dataset={ds.name} />}
      </div>
    </aside>
  );
}

function Details({ details, dataset }: { details: CaseDetails; dataset: string }) {
  const reportId = useId();
  const message = caseMessage(details, dataset);
  if (message) {
    return (
      <div className="case-message">
        <p>{message.line}</p>
        {message.next && <p className="next">{message.next}</p>}
      </div>
    );
  }
  if (details.state !== 'ok') return null;
  const { status, rows, report } = details;
  return (
    <>
      <section className="case-table">
        <p className="case-caption">From {details.name}</p>
        {status && (
          <p className="case-status">
            <span>{status.label}</span>
            {status.level && (
              <>
                <span className="sr">. </span>
                <span className="level">
                  {status.level.name}: {status.level.value}
                </span>
              </>
            )}
          </p>
        )}
        {rows.length > 0 && (
          <dl>
            {rows.map((r, i) => (
              <Row key={i} name={r.name} value={r.value} />
            ))}
          </dl>
        )}
      </section>
      {report !== undefined && (
        <section className="case-report-block" aria-labelledby={reportId}>
          <h3 id={reportId}>Report</h3>
          {report ? <p className="case-report">{report}</p> : <p className="case-report empty">No report for this case.</p>}
        </section>
      )}
    </>
  );
}

function Row({ name, value }: { name: string; value: string }) {
  return (
    <>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </>
  );
}

/**
 * What a key does in the note. While an input method composes a word (Turkish, Japanese, Chinese),
 * the key is the input method's: Enter or Esc confirms or cancels the word, and nothing else happens.
 * WebKit, as in the macOS app, sends the Enter that ends the word with keyCode 229 and isComposing false.
 */
export function noteKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; isComposing: boolean; keyCode: number }): 'compose' | 'keep' | 'keep and next' | 'put back' | 'type' {
  if (e.isComposing || e.keyCode === 229) return 'compose';
  if (e.key === 'Enter') return e.ctrlKey || e.metaKey ? 'keep and next' : 'keep';
  if (e.key === 'Escape') return 'put back';
  return 'type';
}

/**
 * The note of a flagged case: one line, shown wrapped. Enter or leaving the field keeps it and
 * writes the progress file; Esc puts it back as it was. Mod+Enter keeps it, then Done and next runs.
 * Keys typed in it stay in it, so Ctrl+Z, the layout keys or the fold key do not act on the app.
 * Text typed and not yet kept is kept when the field goes away, for the Save to folder it was typed for.
 */
function NoteField({ id, output, note }: { id: string; output: string | null; note: string }) {
  const [text, setText] = useState(note);
  const ref = useRef<HTMLTextAreaElement>(null);
  const helpId = useId();
  // What the field holds, and the note as it was last kept.
  const live = useRef({ text: note, kept: note });
  live.current.text = text;
  useEffect(
    () => () => {
      const { text, kept } = live.current;
      if (text !== kept && useStore.getState().dataset?.output === output) setFlagNote(text, id);
    },
    [id, output],
  );
  const keep = (value: string) => {
    live.current.kept = value;
    setFlagNote(value, id);
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, NOTE_MAX_H)}px`;
  }, [text]);
  return (
    <div className="casenote">
      <textarea
        ref={ref}
        rows={1}
        maxLength={MAX_NOTE}
        value={text}
        placeholder="Add a note"
        aria-label="Note for the discussion"
        aria-describedby={helpId}
        spellCheck={false}
        // A pasted line break is a space: the note is one line, only shown wrapped.
        onChange={(e) => setText(e.target.value.replace(/[\r\n\t]+/g, ' '))}
        onBlur={(e) => keep(e.currentTarget.value)}
        onKeyDown={(e) => {
          const act = noteKey({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode });
          if (act === 'keep and next') {
            // Kept before Done and next, which the app's own key handler runs next.
            keep(e.currentTarget.value);
            return;
          }
          e.stopPropagation();
          if (act === 'keep') {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (act === 'put back') {
            e.currentTarget.value = note;
            setText(note);
            e.currentTarget.blur();
          }
        }}
      />
      <p className="casenote-help" id={helpId}>
        Saved with your progress and sent with Zip for email. Leave out names and dates of birth.
      </p>
    </div>
  );
}
