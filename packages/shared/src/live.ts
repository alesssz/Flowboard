// Live updates: the Socket.IO events between the API and the web app, and where they travel. Notices carry ids
// only, never a board's content: the web app reads that again through the API, which checks each request. The
// one exception is a card's description being written together: its Yjs changes and its writers' cursors travel
// between the members who have it open, each checked by the API on its way.

/** The Socket.IO path, under /api so it shares the API's origin and the dev proxy. */
export const liveSocketPath = '/api/socket.io';

/** Sent with each write: the writer's own connection, which the notice of that write skips. */
export const liveSocketHeader = 'X-Flowboard-Socket';

export type WatchAnswer = { ok: true } | { ok: false; error: string };

/**
 * A Yjs update or state vector. Sent as a Uint8Array; the API receives a Buffer, which is one, and the
 * browser an ArrayBuffer.
 */
export type LiveBytes = Uint8Array | ArrayBuffer;

/**
 * Where a cursor is in a description, as two encoded Yjs relative positions, which keep their place as the text
 * changes around them: the anchor, where the selection started, and the head, where the cursor is. Equal for a
 * caret.
 */
export interface CursorPosition {
  anchor: LiveBytes;
  head: LiveBytes;
}

/** Someone else's cursor in a description this tab has open. */
export interface DescriptionCursor {
  cardId: string;
  /** One per tab: a member may have the description open in several. */
  cursorId: string;
  /** Their member on the board: the board's members give the name and colour. */
  memberId: string;
  /** Null once it has left the field, or the description. */
  position: CursorPosition | null;
}

/**
 * The changes the opener lacks, and the API's state vector, from which the opener sends what the API lacks;
 * with the cursors of the others who have it open.
 */
export type DescriptionOpenAnswer =
  | { ok: true; update: LiveBytes; stateVector: LiveBytes; cursors: DescriptionCursor[] }
  | { ok: false; error: string };

/** Someone on the board, once however many tabs they have open. */
export interface PresentMember {
  /** Their member on the board: the board's members give the name and colour. */
  memberId: string;
  /** The cards they have open, one per tab at most. */
  cardIds: string[];
  /** The user who receives this. */
  you: boolean;
}

export interface LiveClientEvents {
  /** Follow the board's notices, and stop following any other; null stops following. */
  'board:watch': (boardId: string | null, answer: (result: WatchAnswer) => void) => void;
  /** The card this tab has open on the board it follows, or null once closed. */
  'card:open': (cardId: string | null) => void;
  /**
   * Join the card's shared description, on the board followed, with the state vector of the copy this tab
   * holds (empty for none). A tab may have a few open: the one on screen, and others still sending.
   */
  'description:open': (cardId: string, stateVector: LiveBytes, answer: (result: DescriptionOpenAnswer) => void) => void;
  /** Changes made in this tab to the description it has open, one batch at a time: owners and editors only. */
  'description:update': (cardId: string, update: LiveBytes, answer: (result: WatchAnswer) => void) => void;
  /**
   * Where this tab's cursor is in a description it has open, or null once it has left the field: owners and
   * editors only. Sent after the changes it refers to.
   */
  'description:cursor': (cardId: string, position: CursorPosition | null) => void;
  /** Leave the card's shared description. */
  'description:close': (cardId: string) => void;
}

export interface LiveServerEvents {
  /** Something on the board changed: its title, columns, cards, labels or members; or it is gone. */
  'board:changed': (notice: { boardId: string }) => void;
  /** A card's comments changed, and the card's comment count with them. */
  'comments:changed': (notice: { boardId: string; cardId: string }) => void;
  /** Who is on the board now, the receiver included; sent whenever someone comes, goes, or opens or closes a card. */
  presence: (notice: { boardId: string; members: PresentMember[] }) => void;
  /** Someone else changed the description of a card this tab has open. */
  'description:update': (change: { cardId: string; update: LiveBytes }) => void;
  /** Someone else's cursor moved in a description this tab has open, or left it; never the user's own tabs'. */
  'description:cursor': (cursor: DescriptionCursor) => void;
}
