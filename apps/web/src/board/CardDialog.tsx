// A card's detail in a modal dialog, in two columns: the title, description and comments on the left, the
// details and Delete card on the right (below the title on a phone). Every field edits where it is.
import type { Board, Card, Column } from '@flowboard/shared';
import { type MouseEvent, type PointerEvent, useEffect, useId, useRef } from 'react';
import { useCanEdit } from './board-role.ts';
import { useBoardPresence, useLiveCard } from '../live.ts';
import { CardComments } from './CardComments.tsx';
import { CardDescriptionField, CardDetails, CardTitleField, DeleteCard } from './CardFields.tsx';
import { Presence } from './Presence.tsx';
import './CardDialog.css';

interface CardDialogProps {
  /** For its id, and the labels and members a card can be given. */
  board: Board;
  card: Card;
  column: Column;
  /** Called once the dialog has closed, by the close button, Escape or a click on the backdrop. */
  onClose: () => void;
  /** Once the API has deleted the card, before the dialog closes: its column, and the card after it, else before it. */
  onDeleted: (place: DeletedCardPlace) => void;
}

export interface DeletedCardPlace {
  columnId: string;
  /** Null when the column has no other card. */
  neighbourId: string | null;
}

export function CardDialog({ board, card, column, onClose, onDeleted }: CardDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pressedOnBackdrop = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  const commentsId = useId();
  const now = new Date();
  const canEdit = useCanEdit();
  useLiveCard(card.id);
  const onThisCard = useBoardPresence(board.id).filter((member) => member.cardIds.includes(card.id));

  // showModal(), not the open attribute: it makes the rest of the page inert, closes on Escape
  // and shows ::backdrop. The check skips StrictMode's second run, as showModal() on an open dialog throws.
  // The focus starts on Close, not in the title, which is a text area: a stray key would edit it.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog !== null && !dialog.open) {
      dialog.showModal();
      closeRef.current?.focus();
    }
  }, []);

  function handleCloseClick() {
    dialogRef.current?.close();
  }

  // `column` is still the one from before the deletion, so it has the card.
  function handleDeleted() {
    const index = column.cards.findIndex((other) => other.id === card.id);
    const neighbour = column.cards[index + 1] ?? column.cards[index - 1];
    onDeleted({ columnId: column.id, neighbourId: neighbour?.id ?? null });
    dialogRef.current?.close();
  }

  // The content fills the dialog, so only the backdrop targets the dialog element itself. Both the press
  // and the release must be there: a text selection dragged out of the content is not a click outside.
  function handleDialogPointerDown(event: PointerEvent<HTMLDialogElement>) {
    pressedOnBackdrop.current = event.target === event.currentTarget;
  }

  function handleDialogClick(event: MouseEvent<HTMLDialogElement>) {
    if (pressedOnBackdrop.current && event.target === event.currentTarget) dialogRef.current?.close();
  }

  return (
    <dialog
      ref={dialogRef}
      className="card-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onPointerDown={handleDialogPointerDown}
      onClick={handleDialogClick}
    >
      <div className="card-dialog__content">
        <button
          ref={closeRef}
          type="button"
          className="card-dialog__close"
          aria-label="Close"
          onClick={handleCloseClick}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>

        {/* Beside Close, over the details column. */}
        <div className="card-dialog__presence">
          <Presence members={board.members} present={onThisCard} label="Also on this card" alignEnd />
        </div>

        <div className="card-dialog__title">
          <CardTitleField boardId={board.id} card={card} column={column} titleId={titleId} />
        </div>

        <aside className="card-dialog__details" aria-label="Details">
          <CardDetails board={board} card={card} today={now} />
        </aside>

        <div className="card-dialog__description">
          <CardDescriptionField boardId={board.id} card={card} members={board.members} headingId={descriptionId} />
        </div>

        <section className="card-dialog__comments-section" aria-labelledby={commentsId}>
          <CardComments boardId={board.id} card={card} headingId={commentsId} now={now} />
        </section>

        {/* Last in the page's order, after the comments; drawn at the foot of the details column. */}
        {canEdit && (
          <div className="card-dialog__delete">
            <DeleteCard boardId={board.id} card={card} onDeleted={handleDeleted} />
          </div>
        )}
      </div>
    </dialog>
  );
}
