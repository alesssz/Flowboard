// Cards' shared descriptions: one Yjs document per card, kept in memory while a connection has it open or a
// request is changing it, and saved with its trimmed text a moment after each change. The live connections'
// changes and the API's (PATCH) all go through here, so they merge into the same document.
import { type CursorPosition, cardDescriptionMaxLength, textChange } from '@flowboard/shared';
import * as Y from 'yjs';
import type { PrismaClient } from '../db/client.ts';

/** The one shared type in each document. */
const textKey = 'description';

/** An encoded relative position: an item's id, or the text's name, and which side it keeps to. */
const maxPositionBytes = 64;

/** A document's state is refused beyond this: the longest description in 4-byte characters, with room for Yjs' own. */
export const maxStateBytes = 128 * 1024;

export interface DescriptionListener {
  /** A document changed: `origin` is the id of the connection that sent the change, or null for the API. */
  changed(cardId: string, update: Uint8Array, origin: string | null): void;
  /** A document was saved after a connection's change: the board's cards read differently. */
  saved(boardId: string): void;
}

export interface Descriptions {
  /**
   * Opens the card's document for a connection that holds a copy with `stateVector` (empty for none): what
   * that copy lacks, and the document's state vector. Null when there is no such card. Close it with close().
   */
  open(cardId: string, stateVector: Uint8Array): Promise<{ update: Uint8Array; stateVector: Uint8Array } | null>;
  close(cardId: string): void;
  /** Applies a connection's change to a document it has open; the reason it is refused, changing nothing, or null. */
  change(cardId: string, update: Uint8Array, origin: string): string | null;
  /** Replaces the card's text, as the smallest change to its document, saved before it resolves; false for no card. */
  replace(cardId: string, text: string): Promise<boolean>;
  /** Saves every document with changes not yet saved; on shutdown. */
  flushAll(): Promise<void>;
  listen(listener: DescriptionListener): void;
}

interface Loaded {
  doc: Y.Doc;
  boardId: string;
  timer?: ReturnType<typeof setTimeout>;
  /** When the first change not yet saved was made; undefined while everything is saved. */
  dirtySince?: number;
  /** The last save, so the next one starts after it. */
  saving: Promise<void>;
}

interface Entry {
  /** Open connections and running requests: the document leaves memory when none is left, once saved. */
  users: number;
  ready: Promise<Loaded | null>;
  /** Set once ready, so a change is applied without waiting, in the order changes arrive. */
  loaded?: Loaded | null;
}

/** `saveDelay`: how long after a change a document is saved; never more than five times that after the first. */
export function createDescriptions(prisma: PrismaClient, { saveDelay = 1000 } = {}): Descriptions {
  const entries = new Map<string, Entry>();
  let listener: DescriptionListener | null = null;

  async function load(cardId: string): Promise<Loaded | null> {
    const card = await prisma.card.findUnique({
      where: { id: cardId },
      select: { description: true, descriptionState: true, column: { select: { boardId: true } } },
    });
    if (card === null) return null;
    const doc = new Y.Doc();
    if (card.descriptionState === null) {
      doc.getText(textKey).insert(0, card.description);
      // Saved before anyone gets a copy: every copy must descend from the same document, or merging them
      // would repeat the text.
      await prisma.card.updateMany({ where: { id: cardId }, data: { descriptionState: new Uint8Array(Y.encodeStateAsUpdate(doc)) } });
    } else {
      Y.applyUpdate(doc, card.descriptionState);
    }
    const loaded: Loaded = { doc, boardId: card.column.boardId, saving: Promise.resolve() };
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      listener?.changed(cardId, update, typeof origin === 'string' ? origin : null);
      schedule(cardId, loaded);
    });
    return loaded;
  }

  async function acquire(cardId: string): Promise<Loaded | null> {
    let entry = entries.get(cardId);
    if (entry === undefined) {
      const created: Entry = { users: 0, ready: load(cardId) };
      // A failed load is not kept: the next use tries again.
      created.ready.catch(() => {
        if (entries.get(cardId) === created) entries.delete(cardId);
      });
      entries.set(cardId, created);
      entry = created;
    }
    entry.users++;
    const current = entry;
    const loaded = await current.ready.catch((error: unknown) => {
      current.users--;
      throw error;
    });
    current.loaded = loaded;
    if (loaded === null) release(cardId);
    return loaded;
  }

  function release(cardId: string): void {
    const entry = entries.get(cardId);
    if (entry === undefined) return;
    entry.users--;
    if (entry.users > 0) return;
    void entry.ready
      .then(async (loaded) => {
        if (loaded !== null) await flush(cardId, loaded, true);
        evictIfUnused(cardId, entry);
      })
      .catch(() => {});
  }

  // Only once saved: a document whose save failed stays, and its save is tried again.
  function evictIfUnused(cardId: string, entry: Entry | undefined): void {
    if (entry === undefined || entry.users > 0 || entries.get(cardId) !== entry || entry.loaded?.dirtySince !== undefined) return;
    entries.delete(cardId);
    entry.loaded?.doc.destroy();
  }

  // A moment after the last change, or five delays after the first, while changes keep coming.
  function schedule(cardId: string, loaded: Loaded): void {
    const now = Date.now();
    loaded.dirtySince ??= now;
    clearTimeout(loaded.timer);
    loaded.timer = setTimeout(() => void flush(cardId, loaded, true), Math.min(saveDelay, loaded.dirtySince + 5 * saveDelay - now));
  }

  function flush(cardId: string, loaded: Loaded, notify: boolean): Promise<void> {
    clearTimeout(loaded.timer);
    if (loaded.dirtySince === undefined) return loaded.saving;
    loaded.dirtySince = undefined;
    loaded.saving = loaded.saving.then(async () => {
      try {
        // Read when the save runs, so it holds every change made until then.
        const data = { description: loaded.doc.getText(textKey).toString().trim(), descriptionState: new Uint8Array(Y.encodeStateAsUpdate(loaded.doc)) };
        const { count } = await prisma.card.updateMany({ where: { id: cardId }, data });
        if (count > 0 && notify) listener?.saved(loaded.boardId);
      } catch (error) {
        console.error(error);
        schedule(cardId, loaded);
        return;
      }
      const entry = entries.get(cardId);
      if (entry?.loaded === loaded && loaded.dirtySince === undefined) evictIfUnused(cardId, entry);
    });
    return loaded.saving;
  }

  return {
    async open(cardId, stateVector) {
      const loaded = await acquire(cardId);
      if (loaded === null) return null;
      try {
        return { update: Y.encodeStateAsUpdate(loaded.doc, stateVector), stateVector: Y.encodeStateVector(loaded.doc) };
      } catch {
        release(cardId);
        throw new Error('Not a state vector');
      }
    },

    close(cardId) {
      release(cardId);
    },

    change(cardId, update, origin) {
      // The connection opened it first, so it is loaded and kept while open.
      const loaded = entries.get(cardId)?.loaded;
      if (loaded === undefined || loaded === null) return 'This description is not open';
      const refusal = refusalOf(loaded.doc, update);
      if (refusal === null) Y.applyUpdate(loaded.doc, update, origin);
      return refusal;
    },

    async replace(cardId, text) {
      const loaded = await acquire(cardId);
      if (loaded === null) return false;
      try {
        const ytext = loaded.doc.getText(textKey);
        const change = textChange(ytext.toString(), text);
        if (change !== null) {
          loaded.doc.transact(() => {
            ytext.delete(change.index, change.deleteCount);
            ytext.insert(change.index, change.insert);
          });
        }
        // The request's own notice tells the board.
        await flush(cardId, loaded, false);
        return true;
      } finally {
        release(cardId);
      }
    },

    async flushAll() {
      await Promise.all(
        [...entries].map(async ([cardId, entry]) => {
          const loaded = await entry.ready.catch(() => null);
          if (loaded !== null) await flush(cardId, loaded, true);
        }),
      );
    },

    listen(next) {
      listener = next;
    },
  };
}

/**
 * Why `update` may not be applied to `doc`: tried on a copy, the result must be the description's text alone,
 * plain, complete and within the limits.
 */
function refusalOf(doc: Y.Doc, update: Uint8Array): string | null {
  const trial = new Y.Doc();
  try {
    Y.applyUpdate(trial, Y.encodeStateAsUpdate(doc));
    try {
      Y.applyUpdate(trial, update);
    } catch {
      return 'Not a change to this description';
    }
    if ([...trial.share.keys()].some((key) => key !== textKey)) return 'Not a change to this description';
    // Changes it depends on are missing: each tab sends its changes in order, one batch at a time.
    if (trial.store.pendingStructs !== null || trial.store.pendingDs !== null) return 'This change depends on others the server does not have';
    const text = trial.getText(textKey);
    if (text._map.size > 0) return 'Not a change to this description';
    for (let item = text._start; item !== null; item = item.right) {
      if (!item.deleted && !(item.content instanceof Y.ContentString)) return 'A description is plain text';
    }
    if (text.length > cardDescriptionMaxLength) return `A description is at most ${cardDescriptionMaxLength} characters`;
    if (Y.encodeStateAsUpdate(trial).byteLength > maxStateBytes) return 'This description has grown too large to change';
    return null;
  } finally {
    trial.destroy();
  }
}

/**
 * A cursor a connection sent: two encoded relative positions, each in the description's text. They may name
 * text the API does not have yet, so they are not looked up: whoever receives them places them when they can.
 */
export function isCursorPosition(value: unknown): value is CursorPosition {
  if (typeof value !== 'object' || value === null) return false;
  const { anchor, head } = value as Record<string, unknown>;
  return isPosition(anchor) && isPosition(head);
}

function isPosition(value: unknown): boolean {
  if (!(value instanceof Uint8Array) || value.byteLength > maxPositionBytes) return false;
  try {
    const position = Y.decodeRelativePosition(value);
    // In the text itself: after one of its items, or at its start or end by its name; never in a nested type.
    return position.type === null && (position.item !== null || position.tname === textKey);
  } catch {
    return false;
  }
}
