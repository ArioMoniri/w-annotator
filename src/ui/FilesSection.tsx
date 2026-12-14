import { ChevronDown, ChevronRight, Ellipsis, Eye, EyeOff, Image as ImageIcon, Layers, Sun, SunDim } from 'lucide-react';
import { memo, useCallback, useRef, useState } from 'react';
import { IMAGE_ROW, fileRows, type FileRow } from '../mask/collection';
import { REVEAL_LABEL, isTauri, revealFile } from '../platform';
import { MAX_SEQUENCE, SEQUENCE_TYPES } from '../files/sequence';
import { WHOLE_MASK_OFF, closeImage, closeMask, eraseAllMask, isGuestView, saveMaskById, setActiveMask, setImageDimmed, setMaskVisible, setSequence } from '../session';
import { set, toast, useStore } from '../state/store';
import { useDismiss } from './common';
import { pickScanForMask } from './files';
import { EMPTY_MASK, anyPainted, eraseAllBlock } from './measures';

async function reveal(path: string): Promise<void> {
  if (!(await revealFile(path))) toast('error', "Couldn't show the file. It may have been moved.");
}

function Row({ row }: { row: FileRow }) {
  const [menu, setMenu] = useState(false);
  const [naming, setNaming] = useState(false);
  const [anchor, setAnchor] = useState<React.CSSProperties>({});
  const close = useCallback(() => setMenu(false), []);
  const ref = useDismiss<HTMLDivElement>(menu, close);
  const image = row.kind === 'image';
  // An image of segment labels was most likely meant as a mask.
  const labels = useStore((s) => !!s.image?.labels) && image;
  const pick = (fn: () => void) => () => {
    setMenu(false);
    fn();
  };
  const canReveal = isTauri && !!row.path;
  // Erase all is for the mask being edited only. The stats are of that mask.
  const eraseBlock = useStore((s) => eraseAllBlock({ guest: !!s.room && isGuestView(), painted: anyPainted(s.stats) }));
  const eyeLabel = image ? (row.visible ? 'Dim image' : 'Show image at full brightness') : row.visible ? 'Hide' : 'Show';

  return (
    <div className="filerow" data-file={row.id} data-kind={row.kind} data-active={row.active} data-hidden={!row.visible}>
      {image ? (
        <span className="mark" aria-hidden />
      ) : (
        <button
          className="mark"
          role="radio"
          aria-checked={row.active}
          aria-label={`Edit ${row.label}`}
          title={row.active ? 'Being edited' : 'Edit this mask'}
          onClick={() => setActiveMask(row.id)}
        />
      )}
      <span className="kind" style={row.color ? { color: row.color } : undefined} aria-hidden>
        {image ? <ImageIcon size={14} /> : <Layers size={14} />}
      </span>
      {naming ? (
        <SequenceInput
          value={row.sequence ?? ''}
          done={(text) => {
            setNaming(false);
            if (text !== null) setSequence(text);
          }}
        />
      ) : (
        <>
          <span className="name" title={row.detail}>
            {row.label}
            {row.dirty && (
              <span className="unsaved" role="img" aria-label="Unsaved changes">
                {' '}
                •
              </span>
            )}
          </span>
        </>
      )}
      {image && !naming && <SequenceChip value={row.sequence} write={() => setNaming(true)} />}
      <button
        className="iconbtn sm act"
        data-on={!row.visible}
        aria-label={eyeLabel}
        aria-pressed={!row.visible}
        data-tip={eyeLabel}
        data-tip-side="top"
        onClick={() => (image ? setImageDimmed(row.visible) : setMaskVisible(row.id, !row.visible))}
      >
        {image ? row.visible ? <Sun size={14} /> : <SunDim size={14} /> : row.visible ? <Eye size={14} /> : <EyeOff size={14} />}
      </button>
      <button
        className="iconbtn sm act"
        data-on={menu}
        aria-label={`More for ${row.label}`}
        aria-haspopup="menu"
        onClick={(e) => {
          const r = (e.currentTarget.closest('.filerow') as HTMLElement).getBoundingClientRect();
          setAnchor({ position: 'fixed', top: r.bottom - 2, right: window.innerWidth - r.right + 4 });
          setMenu(!menu);
        }}
      >
        <Ellipsis size={14} />
      </button>
      {menu && (
        <div className="menu" role="menu" ref={ref} style={anchor}>
          {!image && (
            <>
              <button className="item" role="menuitem" disabled={row.active} onClick={pick(() => setActiveMask(row.id))}>
                Make active
              </button>
              <button className="item" role="menuitem" onClick={pick(() => void saveMaskById(row.id))}>
                Save…
              </button>
              {row.active && (
                <button
                  className="item"
                  role="menuitem"
                  disabled={eraseBlock !== null}
                  // A title, not a drawn tip: the menu scrolls, so a tip drawn beside it would be cut off.
                  title={eraseBlock === 'guest' ? WHOLE_MASK_OFF : eraseBlock === 'empty' ? EMPTY_MASK : undefined}
                  onClick={pick(() => void eraseAllMask())}
                >
                  Erase all…
                </button>
              )}
            </>
          )}
          {labels && (
            <button className="item" role="menuitem" onClick={pick(pickScanForMask)}>
              Use as mask on a scan…
            </button>
          )}
          {canReveal && (
            <button className="item" role="menuitem" onClick={pick(() => void reveal(row.path!))}>
              {REVEAL_LABEL}
            </button>
          )}
          <hr />
          <button className="item" role="menuitem" onClick={pick(() => (image ? closeImage() : closeMask(row.id)))}>
            {image ? 'Close image' : 'Close'}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * The image's sequence type, always on its row: a quiet "Type" until one is
 * set. A click lists the usual types; Other… opens a field for any text, and
 * Clear takes it away.
 */
function SequenceChip({ value, write }: { value?: string | null; write: () => void }) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<React.CSSProperties>({});
  const close = useCallback(() => setOpen(false), []);
  const chip = useRef<HTMLButtonElement>(null);
  const ref = useDismiss<HTMLDivElement>(open, close, () => chip.current);
  const choose = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  return (
    <>
      <button
        ref={chip}
        className="seq"
        data-testid="sequence"
        data-set={!!value}
        data-on={open}
        aria-label={value ? `Sequence type: ${value}` : 'Sequence type'}
        aria-haspopup="menu"
        aria-expanded={open}
        title={value ? `Sequence: ${value}` : 'Set the sequence type'}
        onClick={(e) => {
          const r = (e.currentTarget.closest('.filerow') as HTMLElement).getBoundingClientRect();
          // Below the row, scrolling when the window is short.
          setAnchor({ position: 'fixed', top: r.bottom - 2, right: window.innerWidth - r.right + 4, maxHeight: Math.max(160, window.innerHeight - r.bottom - 8), overflowY: 'auto' });
          setOpen(!open);
        }}
      >
        {value ?? 'Type'}
      </button>
      {open && (
        <div className="menu" role="menu" aria-label="Sequence type" ref={ref} style={anchor}>
          {SEQUENCE_TYPES.map((t) => (
            <button key={t} className="item" role="menuitemradio" aria-checked={t === value} onClick={choose(() => setSequence(t))}>
              {t}
            </button>
          ))}
          <hr />
          <button className="item" role="menuitem" onClick={choose(write)}>
            Other…
          </button>
          {value && (
            <button className="item" role="menuitem" onClick={choose(() => setSequence(''))}>
              Clear
            </button>
          )}
        </div>
      )}
    </>
  );
}

/**
 * Where the annotator writes a sequence type that is not in the list. Enter or
 * leaving the field keeps it, Escape leaves it as it was, and empty text clears it.
 */
function SequenceInput({ value, done }: { value: string; done: (text: string | null) => void }) {
  const finished = useRef(false);
  const finish = (text: string | null) => {
    if (finished.current) return;
    finished.current = true;
    done(text);
  };
  return (
    <input
      className="rename"
      aria-label="Sequence type"
      placeholder="Any sequence"
      maxLength={MAX_SEQUENCE}
      defaultValue={value}
      autoFocus
      onFocus={(e) => e.target.select()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish((e.target as HTMLInputElement).value);
        if (e.key === 'Escape') finish(null);
      }}
    />
  );
}

/**
 * What is open: the image and every mask on it. One mask is being edited; the
 * others are drawn as outlines so two masks can be compared. Memoised like the
 * dataset list: it takes no props and reads the store itself.
 */
export const FilesSection = memo(function FilesSection() {
  const open = useStore((s) => s.filesOpen);
  const image = useStore((s) => s.image);
  const masks = useStore((s) => s.masks);
  const activeMask = useStore((s) => s.activeMask);
  const maskName = useStore((s) => s.maskName);
  const dirty = useStore((s) => s.dirty);
  const maskHidden = useStore((s) => s.maskHidden);
  const imageDimmed = useStore((s) => s.imageDimmed);
  const rows = fileRows({ image, masks, activeMask, maskName, dirty, maskHidden, imageDimmed });
  const imageRow = rows.find((r) => r.id === IMAGE_ROW);
  const maskRows = rows.filter((r) => r.kind === 'mask');

  return (
    <section className="files" aria-label="Files" data-open={open}>
      <button className="files-head" aria-expanded={open} onClick={() => set({ filesOpen: !open })}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span>Files</span>
        {!open && <span className="count">{rows.length}</span>}
      </button>
      {open && (
        <div className="filelist">
          {imageRow && <Row row={imageRow} />}
          <div role="radiogroup" aria-label="Mask being edited">
            {maskRows.map((row) => (
              <Row key={row.id} row={row} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
});
