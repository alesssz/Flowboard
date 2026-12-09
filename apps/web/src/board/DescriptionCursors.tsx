// The others' cursors over a card's description field: their selections tinted and a caret in each one's colour,
// with their name for a moment after they move it, and while the caret's head is hovered. Drawn on the field's
// own box and text, so it wraps where the field does.
import type { Member } from '@flowboard/shared';
import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { overlayParts } from './description-cursors.ts';
import type { OtherCursor } from './shared-description.ts';
import './DescriptionCursors.css';

/** How long a name shows after its cursor moves, in milliseconds. */
const NAME_MS = 2000;

interface DescriptionCursorsProps {
  text: string;
  cursors: OtherCursor[];
  /** The board's members, which give the cursors their names and colours. */
  members: Member[];
}

export function DescriptionCursors({ text, cursors, members }: DescriptionCursorsProps) {
  // A member who joined since the board was read has no name yet: shown once it is read again.
  const shown = cursors.flatMap((cursor) => {
    const member = members.find((one) => one.id === cursor.memberId);
    return member === undefined ? [] : [{ ...cursor, member }];
  });
  if (shown.length === 0) return null;
  const byId = new Map(shown.map((cursor) => [cursor.cursorId, cursor]));

  return (
    <div className="card-field__text card-field__text--description description-cursors" aria-hidden="true">
      {overlayParts(text, shown).map((part, index) => {
        if (part.kind === 'caret') {
          const cursor = byId.get(part.cursorId);
          return cursor === undefined ? null : <Caret key={part.cursorId} member={cursor.member} moves={cursor.moves} />;
        }
        // One tint per selection over it, nested, so shared text shows both colours.
        const drawn = part.selectedBy.reduceRight<ReactNode>(
          (inner, cursorId) => (
            <span className="description-cursors__selection" data-color={byId.get(cursorId)?.member.color}>
              {inner}
            </span>
          ),
          part.text,
        );
        return <Fragment key={`text-${index}`}>{drawn}</Fragment>;
      })}
      {/* A last line with nothing on it but a caret would have no height. */}
      {(text === '' || text.endsWith('\n')) && ' '}
    </div>
  );
}

interface CaretProps {
  member: Member;
  /** Grows with each move of theirs, which shows the name again. */
  moves: number;
}

function Caret({ member, moves }: CaretProps) {
  const [quietSince, setQuietSince] = useState<number | null>(null);
  const caretRef = useRef<HTMLSpanElement>(null);
  const nameRef = useRef<HTMLSpanElement>(null);

  // Near the field's right edge the name opens to the left, so it never widens the dialog. After every render:
  // any change to the text may move the caret.
  useLayoutEffect(() => {
    const caret = caretRef.current;
    const name = nameRef.current;
    const layer = caret?.offsetParent;
    if (caret === null || name === null || !(layer instanceof HTMLElement)) return;
    name.dataset.side = caret.offsetLeft + name.offsetWidth > layer.clientWidth ? 'left' : 'right';
  });

  useEffect(() => {
    const timer = setTimeout(() => setQuietSince(moves), NAME_MS);
    return () => clearTimeout(timer);
  }, [moves]);

  return (
    <span ref={caretRef} className={`description-cursor${quietSince === moves ? '' : ' description-cursor--moved'}`} data-color={member.color}>
      <span className="description-cursor__head" />
      <span ref={nameRef} className="description-cursor__name">
        {member.name}
      </span>
    </span>
  );
}
