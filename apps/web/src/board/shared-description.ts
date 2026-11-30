// A card's description written together: this tab's copy of the card's shared Yjs document, kept in step with
// the API's over the live connection. Edits made here are sent one batch at a time; the others' arrive as they
// are made. A copy stays until the API has every edit made in it, even once the dialog is closed, and opens
// again after each reconnection, sending what the API missed.
import { type LiveBytes, textChange } from '@flowboard/shared';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import * as Y from 'yjs';
import { liveSocket, onBoardWatched, watchedBoard } from '../live.ts';
import type { TextDelta } from './text-delta.ts';

/** The one shared type in each document; the API's documents have the same. */
const textKey = 'description';

/** The origin of edits typed in this tab; the undo manager's are this tab's too. */
const typed = Symbol('typed');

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
  };
  for (const listener of stateListeners.get(copy.cardId) ?? []) listener();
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
    publish(copy);
    send(copy);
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
    dropIfDone(copy);
  });
}

// The copy holds edits the API will not take: it starts again from the API's document, without them.
function refuse(copy: Copy, error: string): void {
  copy.doc.destroy();
  copy.queued = [];
  copy.unconfirmed = false;
  copy.ready = false;
  copy.live = false;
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
  copy.doc.destroy();
}

liveSocket.on('description:update', ({ cardId, update }) => {
  const copy = copies.get(cardId);
  if (copy !== undefined) Y.applyUpdate(copy.doc, bytes(update));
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
    publish(copy);
  }
});

onBoardWatched((boardId) => {
  for (const copy of copies.values()) if (copy.boardId === boardId) open(copy);
});

const notOpen: DescriptionState = { text: '', ready: false, live: false, pending: false, error: null, savedCount: 0 };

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

  return { ...state, edit, undo, redo, retry, onOtherChange };
}
