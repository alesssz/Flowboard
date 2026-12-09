// A card's description written together: this tab's copy of the card's shared Yjs document, kept in step with
// the API's over the live connection. Edits made here are sent one batch at a time; the others' arrive as they
// are made. A copy stays until the API has every edit made in it, even once the dialog is closed, and opens
// again after each reconnection, sending what the API missed. The others' cursors come with it, and this tab's
// goes after the edits it refers to.
import { type CursorPosition, type DescriptionCursor, type LiveBytes, textChange } from '@flowboard/shared';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import * as Y from 'yjs';
import { liveSocket, onBoardWatched, watchedBoard } from '../live.ts';
import type { TextDelta } from './text-delta.ts';

/** The one shared type in each document; the API's documents have the same. */
const textKey = 'description';

/** The origin of edits typed in this tab; the undo manager's are this tab's too. */
const typed = Symbol('typed');

/** This tab's cursor is sent at most this often, in milliseconds, while it moves. */
const cursorInterval = 50;

/** Someone else's cursor, placed in the text as it stands. */
export interface OtherCursor {
  cursorId: string;
  memberId: string;
  anchor: number;
  head: number;
  /** Grows each time they move it: not when the text moves it. */
  moves: number;
}

/** A selection in the field, as the textarea gives it. */
export interface FieldSelection {
  start: number;
  end: number;
  direction: 'forward' | 'backward' | 'none';
}

export interface DescriptionState {
  text: string;
  /** The API's copy has been received once: edits can be made, and kept while the connection is down. */
  ready: boolean;
  /** In step with the API now; false while connecting or reconnecting. */
  live: boolean;
  /** Edits made here that the API has not confirmed yet. */
  pending: boolean;
  /** Why the API refused this tab's last edits, which were dropped. */
  error: string | null;
  /** Grows each time the API confirms every edit made here: for "Saved". */
  savedCount: number;
  /** The others' cursors that can be placed in the text this tab has. */
  cursors: OtherCursor[];
}

interface Placed {
  anchor: Y.RelativePosition;
  head: Y.RelativePosition;
}

interface ReceivedCursor {
  memberId: string;
  /** The latest; it may name text not here yet, until the edits it follows arrive. */
  latest: Placed;
  /** The one before, where the cursor stays meanwhile. */
  previous: Placed | null;
  moves: number;
}

interface Copy {
  boardId: string;
  cardId: string;
  doc: Y.Doc;
  text: Y.Text;
  undo: Y.UndoManager;
  /** Fields mounted on it: once none, the copy goes as soon as the API has all its edits. */
  users: number;
  /** Raised by each opening, so an answer meant for an earlier one is ignored. */
  opening: number;
  ready: boolean;
  live: boolean;
  /** Edits made here since the API last confirmed them all. */
  unconfirmed: boolean;
  sending: boolean;
  queued: Uint8Array[];
  error: string | null;
  savedCount: number;
  /** The others', by cursor id. */
  others: Map<string, ReceivedCursor>;
  /** Where this tab's cursor is, to be sent; null while it is not in the field. */
  own: CursorPosition | null;
  /** What the API last had of it; undefined when it has nothing, after each opening. */
  sentOwn: CursorPosition | null | undefined;
  cursorTimer: ReturnType<typeof setTimeout> | undefined;
  state: DescriptionState;
}

const copies = new Map<string, Copy>();

// By card rather than on the copy: a field subscribes in its first render, before its effect makes the copy.
const stateListeners = new Map<string, Set<() => void>>();
/** Told of every change not typed in this tab, while the field still shows the text before it. */
const changeListeners = new Map<string, Set<(delta: TextDelta) => void>>();

function listen<T>(listeners: Map<string, Set<T>>, cardId: string, listener: T): () => void {
  const set = listeners.get(cardId) ?? new Set<T>();
  listeners.set(cardId, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0 && listeners.get(cardId) === set) listeners.delete(cardId);
  };
}

const bytes = (value: LiveBytes) => (value instanceof ArrayBuffer ? new Uint8Array(value) : value);

function publish(copy: Copy): void {
  copy.state = {
    text: copy.text.toString(),
    ready: copy.ready,
    live: copy.live,
    pending: copy.unconfirmed,
    error: copy.error,
    savedCount: copy.savedCount,
    cursors: [...copy.others].flatMap(([cursorId, cursor]) => {
      const at = place(copy, cursor.latest) ?? (cursor.previous === null ? null : place(copy, cursor.previous));
      return at === null ? [] : [{ cursorId, memberId: cursor.memberId, moves: cursor.moves, ...at }];
    }),
  };
  for (const listener of stateListeners.get(copy.cardId) ?? []) listener();
}

/** Where a cursor falls in the copy's text; null while it names text the copy does not have. */
function place(copy: Copy, { anchor, head }: Placed): { anchor: number; head: number } | null {
  const at = (position: Y.RelativePosition) => {
    // A name other than the text's would add that type to the copy.
    if (position.tname !== null && position.tname !== textKey) return null;
    const absolute = Y.createAbsolutePositionFromRelativePosition(position, copy.doc, false);
    return absolute?.type === copy.text ? absolute.index : null;
  };
  const anchorIndex = at(anchor);
  const headIndex = at(head);
  return anchorIndex === null || headIndex === null ? null : { anchor: anchorIndex, head: headIndex };
}

function decode({ anchor, head }: CursorPosition): Placed | null {
  try {
    return { anchor: Y.decodeRelativePosition(bytes(anchor)), head: Y.decodeRelativePosition(bytes(head)) };
  } catch {
    return null;
  }
}

function receiveCursor(copy: Copy, { cursorId, memberId, position }: DescriptionCursor): void {
  const placed = position === null ? null : decode(position);
  if (placed === null) {
    copy.others.delete(cursorId);
    return;
  }
  const before = copy.others.get(cursorId);
  copy.others.set(cursorId, { memberId, latest: placed, previous: before?.latest ?? null, moves: (before?.moves ?? 0) + 1 });
}

const sameBytes = (a: LiveBytes, b: LiveBytes) => {
  const x = bytes(a);
  const y = bytes(b);
  return x.byteLength === y.byteLength && x.every((byte, index) => byte === y[index]);
};

const samePosition = (a: CursorPosition | null, b: CursorPosition | null | undefined) =>
  a === null || b === null || b === undefined ? a === b : sameBytes(a.anchor, b.anchor) && sameBytes(a.head, b.head);

// After the edits it may refer to: only once none is waiting to be sent, and at most once an interval.
function sendCursor(copy: Copy): void {
  if (!copy.live || copy.queued.length > 0 || copy.cursorTimer !== undefined || samePosition(copy.own, copy.sentOwn)) return;
  copy.sentOwn = copy.own;
  liveSocket.emit('description:cursor', copy.cardId, copy.own);
  copy.cursorTimer = setTimeout(() => {
    copy.cursorTimer = undefined;
    sendCursor(copy);
  }, cursorInterval);
}

/** A new document for the copy: on creation, and when the API refuses its edits. */
function attachDocument(copy: Copy): void {
  const doc = new Y.Doc();
  const text = doc.getText(textKey);
  const undo = new Y.UndoManager(text, { trackedOrigins: new Set([typed]) });
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === typed || origin === undo) {
      copy.queued.push(update);
      copy.unconfirmed = true;
      send(copy);
    }
    publish(copy);
  });
  text.observe((event, transaction) => {
    if (transaction.origin === typed) return;
    for (const listener of changeListeners.get(copy.cardId) ?? []) listener(event.delta as TextDelta);
  });
  Object.assign(copy, { doc, text, undo });
}

function createCopy(boardId: string, cardId: string): Copy {
  const copy = {
    boardId,
    cardId,
    users: 0,
    opening: 0,
    ready: false,
    live: false,
    unconfirmed: false,
    sending: false,
    queued: [],
    error: null,
    savedCount: 0,
    others: new Map(),
    own: null,
    sentOwn: undefined,
    cursorTimer: undefined,
  } as unknown as Copy;
  // doc, text and undo, which refer back to the copy.
  attachDocument(copy);
  publish(copy);
  return copy;
}

/** Joins the API's document: what this copy lacks comes back, then what the API lacks is sent. */
function open(copy: Copy): void {
  if (!liveSocket.connected || watchedBoard() !== copy.boardId) return;
  const opening = ++copy.opening;
  copy.live = false;
  copy.sending = false;
  copy.sentOwn = undefined;
  liveSocket.emit('description:open', copy.cardId, Y.encodeStateVector(copy.doc), (answer) => {
    if (opening !== copy.opening) return;
    if (!answer.ok) {
      copy.error = answer.error;
      publish(copy);
      return;
    }
    Y.applyUpdate(copy.doc, bytes(answer.update));
    // Everything the API lacks, edits sent before a disconnection and never confirmed included.
    copy.queued = copy.unconfirmed ? [Y.encodeStateAsUpdate(copy.doc, bytes(answer.stateVector))] : [];
    copy.ready = true;
    copy.live = true;
    copy.others.clear();
    for (const cursor of answer.cursors) receiveCursor(copy, cursor);
    publish(copy);
    send(copy);
    sendCursor(copy);
  });
}

function send(copy: Copy): void {
  if (copy.sending || !copy.live || copy.queued.length === 0) return;
  const batch = Y.mergeUpdates(copy.queued);
  copy.queued = [];
  copy.sending = true;
  const opening = copy.opening;
  liveSocket.emit('description:update', copy.cardId, batch, (answer) => {
    if (opening !== copy.opening) return;
    copy.sending = false;
    if (!answer.ok) {
      refuse(copy, answer.error);
      return;
    }
    if (copy.queued.length === 0) {
      copy.unconfirmed = false;
      copy.savedCount++;
    }
    publish(copy);
    send(copy);
    sendCursor(copy);
    dropIfDone(copy);
  });
  // Held back while these edits waited: the others can place it now, as it comes after them.
  sendCursor(copy);
}

// The copy holds edits the API will not take: it starts again from the API's document, without them.
function refuse(copy: Copy, error: string): void {
  copy.doc.destroy();
  copy.queued = [];
  copy.unconfirmed = false;
  copy.ready = false;
  copy.live = false;
  // It may name the text refused.
  copy.own = null;
  attachDocument(copy);
  copy.error = error;
  publish(copy);
  open(copy);
}

function dropIfDone(copy: Copy): void {
  if (copy.users > 0 || copy.unconfirmed || copies.get(copy.cardId) !== copy) return;
  if (liveSocket.connected) liveSocket.emit('description:close', copy.cardId);
  forget(copy);
}

function forget(copy: Copy): void {
  copies.delete(copy.cardId);
  copy.opening++;
  clearTimeout(copy.cursorTimer);
  copy.doc.destroy();
}

liveSocket.on('description:update', ({ cardId, update }) => {
  const copy = copies.get(cardId);
  if (copy !== undefined) Y.applyUpdate(copy.doc, bytes(update));
});

liveSocket.on('description:cursor', (cursor) => {
  const copy = copies.get(cursor.cardId);
  if (copy === undefined) return;
  receiveCursor(copy, cursor);
  publish(copy);
});

liveSocket.on('disconnect', (reason) => {
  for (const copy of [...copies.values()]) {
    // Closed by the app, on sign-out or on leaving the page: edits left unconfirmed in a closed card are
    // dropped rather than sent later, perhaps for whoever signs in next.
    if (reason === 'io client disconnect' && copy.users === 0) {
      forget(copy);
      continue;
    }
    // Answers to what was sent are lost with the connection: opening again sends it all.
    copy.opening++;
    copy.live = false;
    copy.sending = false;
    // They may have gone meanwhile: the next opening brings those still there.
    copy.others.clear();
    publish(copy);
  }
});

onBoardWatched((boardId) => {
  for (const copy of copies.values()) if (copy.boardId === boardId) open(copy);
});

const notOpen: DescriptionState = { text: '', ready: false, live: false, pending: false, error: null, savedCount: 0, cursors: [] };

/**
 * The card's description as it is being written, by this tab and the others; null until the API's copy has
 * arrived, while the card's saved text stands in. Edits go through edit(), with where the cursor ends up.
 */
export function useSharedDescription(boardId: string, cardId: string) {
  useEffect(() => {
    let copy = copies.get(cardId);
    if (copy === undefined) {
      copy = createCopy(boardId, cardId);
      copies.set(cardId, copy);
      open(copy);
    }
    copy.users++;
    const held = copy;
    return () => {
      held.users--;
      if (held.users === 0) {
        held.own = null;
        sendCursor(held);
      }
      dropIfDone(held);
    };
  }, [boardId, cardId]);

  const subscribe = useCallback((listener: () => void) => listen(stateListeners, cardId, listener), [cardId]);
  const state = useSyncExternalStore(subscribe, () => copies.get(cardId)?.state ?? notOpen);

  const edit = useCallback(
    (next: string, caret: number) => {
      const copy = copies.get(cardId);
      if (copy === undefined || !copy.ready) return;
      const change = textChange(copy.text.toString(), next, caret);
      if (change === null) return;
      copy.error = null;
      copy.doc.transact(() => {
        copy.text.delete(change.index, change.deleteCount);
        copy.text.insert(change.index, change.insert);
      }, typed);
    },
    [cardId],
  );

  /**
   * Where this tab's cursor is now, or null once it has left the field; each end is kept to the character
   * before it, so that others' typing right at the cursor lands after it, as in the field.
   */
  const moveCursor = useCallback(
    (selection: FieldSelection | null) => {
      const copy = copies.get(cardId);
      if (copy === undefined || !copy.ready) return;
      if (selection === null) {
        copy.own = null;
      } else {
        const at = (index: number) =>
          Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(copy.text, Math.min(index, copy.text.length), -1));
        const backward = selection.direction === 'backward';
        copy.own = { anchor: at(backward ? selection.end : selection.start), head: at(backward ? selection.start : selection.end) };
      }
      sendCursor(copy);
    },
    [cardId],
  );

  const undo = useCallback(() => copies.get(cardId)?.undo.undo(), [cardId]);
  const redo = useCallback(() => copies.get(cardId)?.undo.redo(), [cardId]);

  /** Opens again, after a refusal or an answer that never came. */
  const retry = useCallback(() => {
    const copy = copies.get(cardId);
    if (copy === undefined) return;
    copy.error = null;
    publish(copy);
    open(copy);
  }, [cardId]);

  /** Calls `listener` with every change not typed in this tab, before the field shows it. */
  const onOtherChange = useCallback((listener: (delta: TextDelta) => void) => listen(changeListeners, cardId, listener), [cardId]);

  return { ...state, edit, moveCursor, undo, redo, retry, onOtherChange };
}
