import { ChevronDown, ChevronRight, Ellipsis, Eye, EyeOff, Image as ImageIcon, Layers, Sun, SunDim } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { IMAGE_ROW, fileRows, type FileRow } from '../mask/collection';
import { REVEAL_LABEL, isTauri, revealFile } from '../platform';
import { MAX_SEQUENCE, SEQUENCE_TYPES } from '../files/sequence';
import { closeImage, closeMask, saveMaskById, setActiveMask, setImageDimmed, setMaskVisible, setSequence } from '../session';
import { set, toast, useStore } from '../state/store';
import { useDismiss } from './common';
import { pickScanForMask } from './files';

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
          {row.sequence && (
            <span className="seq" data-testid="sequence" title={`Sequence: ${row.sequence}`} onDoubleClick={() => setNaming(true)}>
              {row.sequence}
            </span>
          )}
        </>
      )}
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
            </>
          )}
          {image && (
            <button className="item" role="menuitem" onClick={pick(() => setNaming(true))}>
              Sequence type…
            </button>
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
 * Where the annotator writes the image's sequence type. Common types are
 * offered as they type; any text is kept. Enter or leaving the field keeps it,
 * Escape leaves it as it was, and empty text clears it.
 */
function SequenceInput({ value, done }: { value: string; done: (text: string | null) => void }) {
  const finished = useRef(false);
  const finish = (text: string | null) => {
    if (finished.current) return;
    finished.current = true;
    done(text);
  };
  return (
    <>
      <input
        className="rename"
        aria-label="Sequence type"
        placeholder="T1, T2, FLAIR…"
        list="sequence-types"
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
      <datalist id="sequence-types">
        {SEQUENCE_TYPES.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
    </>
  );
}

/**
 * What is open: the image and every mask on it. One mask is being edited; the
 * others are drawn as outlines so two masks can be compared.
 */
export function FilesSection() {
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
}
