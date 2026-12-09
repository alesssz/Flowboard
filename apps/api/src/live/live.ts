// Live updates over Socket.IO, on the API's own HTTP server: who may connect (a session, and the API's own
// Host and Origin), which board each connection follows (one, of the user's) and which card its tab has open,
// the notices writes send, who else is on each board, and the changes and cursors in a card's description
// written together. Notices carry ids only: what changed is read again through the API, which checks every
// request; a description's changes and cursors go only to the connections that have it open, after their own
// checks.
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { TLSSocket } from 'node:tls';
import {
  type CursorPosition,
  type DescriptionCursor,
  type LiveClientEvents,
  type LiveServerEvents,
  liveSocketHeader,
  liveSocketPath,
} from '@flowboard/shared';
import type { Request, Response } from 'express';
import { Server } from 'socket.io';
import { signedInUser } from '../auth/require-session.ts';
import { readSessionFrom, type SessionSource } from '../auth/sessions.ts';
import { editorsOnly } from '../boards/access.ts';
import type { PrismaClient } from '../db/client.ts';
import { isAllowedHost, isAllowedOrigin } from '../security.ts';
import { createDescriptions, type Descriptions, isCursorPosition, maxStateBytes } from './descriptions.ts';

/** Who made a write: their notice skips the connection they made it from, named by liveSocketHeader. */
export interface Writer {
  userId: string;
  socketId: string | undefined;
}

export interface Live {
  /** Tells the board's other followers that it changed; nothing for a board the write did not find (null). */
  boardChanged(boardId: string | null, writer: Writer): void;
  /** Tells the board's other followers that a card's comments changed. */
  commentsChanged(boardId: string, cardId: string, writer: Writer): void;
  /** After a board is deleted: its followers are told, then stop following it. */
  boardDeleted(boardId: string, writer: Writer): void;
  /** After a member's account leaves a board: its connections stop following it. */
  boardLeft(boardId: string, userId: string): void;
  /** After sign-out: the session's connections close. */
  sessionEnded(sessionId: string): void;
}

/** For an app without live updates, such as the one the HTTP tests drive. */
export const noLive: Live = {
  boardChanged: () => {},
  commentsChanged: () => {},
  boardDeleted: () => {},
  boardLeft: () => {},
  sessionEnded: () => {},
};

/** The writer of the request a route answers: the signed-in user, and the connection they named. */
export function writerOf(req: Request, res: Response): Writer {
  return { userId: signedInUser(res).id, socketId: req.get(liveSocketHeader) };
}

interface SocketData {
  userId: string;
  sessionId: string;
  /** The board the connection follows, and the user's member on it; unset while it follows none. */
  boardId?: string;
  memberId?: string;
  /** The card the tab has open, on that board. */
  cardId?: string;
  /** The cards whose shared description the tab has open, on that board: the one on screen, and any still sending. */
  descriptionCardIds: Set<string>;
  /** Names this tab's cursors to the others: not the connection's id, which a request may name as its own. */
  cursorId: string;
  /** Where this tab's cursor is, by card, in the descriptions it has open. */
  cursors: Map<string, CursorPosition>;
}

/** The largest message is a description's changes, at most a whole document: anything bigger is not read. */
const MAX_MESSAGE_BYTES = maxStateBytes + 4 * 1024;

const room = (boardId: string) => `board:${boardId}`;
const descriptionRoom = (cardId: string) => `description:${cardId}`;

/** Descriptions a connection may have open at once, each a document the API keeps in memory. */
const MAX_OPEN_DESCRIPTIONS = 4;

const isBytes = (value: unknown): value is Uint8Array => value instanceof Uint8Array;

/** An id the browser sent, before it reaches a query: a string of a plausible length. */
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 100;

interface LiveOptions {
  allowedHosts?: readonly string[];
  /** The cards' shared descriptions, which the app's routes change too: one for both. */
  descriptions?: Descriptions;
}

/** Live updates for `prisma`'s boards, listening once attach() has the HTTP server; close() with it. */
export function createLive(prisma: PrismaClient, { allowedHosts = [], descriptions = createDescriptions(prisma) }: LiveOptions = {}) {
  const io = new Server<LiveClientEvents, LiveServerEvents, Record<string, never>, SocketData>({
    path: liveSocketPath,
    serveClient: false,
    maxHttpBufferSize: MAX_MESSAGE_BYTES,
    // The API's own Host, against DNS rebinding, and Origin, against another site opening a connection with the
    // user's cookie (which SameSite=Lax already keeps out of cross-site handshakes); refused before any upgrade.
    allowRequest: (req, callback) => {
      callback(null, isAllowedHost(hostnameOf(req), allowedHosts) && isAllowedOrigin(req.headers.origin, allowedHosts));
    },
  });

  type LiveSocket = NonNullable<ReturnType<typeof io.sockets.sockets.get>>;

  // Rooms are in this process's memory (one API process), so the board's connections are read directly.
  function followers(boardId: string): LiveSocket[] {
    return [...(io.sockets.adapter.rooms.get(room(boardId)) ?? [])].flatMap((id) => io.sockets.sockets.get(id) ?? []);
  }

  /**
   * Tells everyone on the board who else is there: a member once however many tabs they have, with the cards
   * they have open. Member ids only, which the board the browser holds turns into names.
   */
  function sendPresence(boardId: string): void {
    const sockets = followers(boardId);
    const members = new Map<string, { userId: string; cardIds: Set<string> }>();
    for (const socket of sockets) {
      const { memberId, userId, cardId } = socket.data;
      if (memberId === undefined) continue;
      const entry = members.get(memberId) ?? { userId, cardIds: new Set<string>() };
      if (cardId !== undefined) entry.cardIds.add(cardId);
      members.set(memberId, entry);
    }
    for (const socket of sockets) {
      socket.emit('presence', {
        boardId,
        members: [...members].map(([memberId, { userId, cardIds }]) => ({ memberId, cardIds: [...cardIds], you: userId === socket.data.userId })),
      });
    }
  }

  /** The others with the card's description open: other users' connections, not the user's other tabs. */
  function peers(socket: LiveSocket, cardId: string): LiveSocket[] {
    return [...(io.sockets.adapter.rooms.get(descriptionRoom(cardId)) ?? [])].flatMap((id) => {
      const peer = io.sockets.sockets.get(id);
      return peer === undefined || peer.data.userId === socket.data.userId ? [] : [peer];
    });
  }

  function cursorOf(socket: LiveSocket, cardId: string): DescriptionCursor | null {
    const position = socket.data.cursors.get(cardId);
    const { memberId, cursorId } = socket.data;
    return position === undefined || memberId === undefined ? null : { cardId, cursorId, memberId, position };
  }

  /** Puts the socket's cursor in the description at `position`, or takes it away, and tells the others. */
  function placeCursor(socket: LiveSocket, cardId: string, position: CursorPosition | null): void {
    if (position !== null) socket.data.cursors.set(cardId, position);
    else if (!socket.data.cursors.delete(cardId)) return;
    const { memberId, cursorId } = socket.data;
    if (memberId === undefined) return;
    for (const peer of peers(socket, cardId)) peer.emit('description:cursor', { cardId, cursorId, memberId, position });
  }

  /** Leaves that shared description, if the socket has it open. */
  async function closeDescription(socket: LiveSocket, cardId: string): Promise<void> {
    if (!socket.data.descriptionCardIds.delete(cardId)) return;
    placeCursor(socket, cardId, null);
    descriptions.close(cardId);
    await socket.leave(descriptionRoom(cardId));
  }

  /** Whether the socket's session is still on, with an owner's or editor's role on the board, and the card on it. */
  async function mayWrite(socket: LiveSocket, boardId: string, cardId: string): Promise<boolean> {
    const { userId, sessionId } = socket.data;
    const editable = await prisma.card.count({
      where: {
        id: cardId,
        column: {
          boardId,
          board: {
            members: {
              some: { userId, role: { in: ['owner', 'editor'] }, user: { sessions: { some: { id: sessionId, expiresAt: { gt: new Date() } } } } },
            },
          },
        },
      },
    });
    return editable > 0;
  }

  async function closeDescriptions(socket: LiveSocket): Promise<void> {
    for (const cardId of [...socket.data.descriptionCardIds]) await closeDescription(socket, cardId);
  }

  /** Stops following the board the socket follows, if any, and tells the ones left. */
  async function unfollow(socket: LiveSocket): Promise<void> {
    const { boardId } = socket.data;
    if (boardId === undefined) return;
    await closeDescriptions(socket);
    socket.data.boardId = undefined;
    socket.data.memberId = undefined;
    socket.data.cardId = undefined;
    await socket.leave(room(boardId));
    sendPresence(boardId);
  }

  io.use(async (socket, next) => {
    const session = await readSessionFrom(prisma, sourceOf(socket.request));
    if (session === null) {
      next(new Error('Not signed in'));
      return;
    }
    socket.data.userId = session.user.id;
    socket.data.sessionId = session.id;
    socket.data.descriptionCardIds = new Set();
    socket.data.cursorId = randomUUID();
    socket.data.cursors = new Map();
    next();
  });

  io.on('connection', (socket) => {
    socket.on('board:watch', async (boardId, answer) => {
      if (typeof answer !== 'function') return;
      try {
        // The session is read again, so a connection that outlived its session follows nothing.
        if ((await readSessionFrom(prisma, sourceOf(socket.request))) === null) {
          answer({ ok: false, error: 'Not signed in' });
          socket.disconnect(true);
          return;
        }
        await unfollow(socket);
        if (boardId === null) {
          answer({ ok: true });
          return;
        }
        const member = isId(boardId)
          ? await prisma.member.findFirst({ where: { boardId, userId: socket.data.userId }, select: { id: true } })
          : null;
        if (member === null) {
          answer({ ok: false, error: `No board with id ${String(boardId)}` });
          return;
        }
        socket.data.boardId = boardId;
        socket.data.memberId = member.id;
        await socket.join(room(boardId));
        answer({ ok: true });
        sendPresence(boardId);
      } catch (error) {
        console.error(error);
        answer({ ok: false, error: 'The server could not follow the board' });
      }
    });

    // Only a card on the board the connection follows; anything else closes nothing and opens nothing.
    socket.on('card:open', async (cardId) => {
      const { boardId } = socket.data;
      if (boardId === undefined) return;
      try {
        if (cardId === null) {
          socket.data.cardId = undefined;
        } else if (isId(cardId) && (await prisma.card.count({ where: { id: cardId, column: { boardId } } })) > 0) {
          socket.data.cardId = cardId;
        } else {
          return;
        }
        // The board may have changed while the card was looked up.
        if (socket.data.boardId === boardId) sendPresence(boardId);
      } catch (error) {
        console.error(error);
      }
    });

    // Description messages run one after another, so a change never meets a document still opening or closing.
    let descriptionQueue = Promise.resolve();
    function inTurn(task: () => Promise<void>): void {
      descriptionQueue = descriptionQueue.then(task).catch((error: unknown) => console.error(error));
    }

    socket.on('description:open', (cardId, stateVector, answer) => {
      if (typeof answer !== 'function') return;
      inTurn(async () => {
        const { boardId } = socket.data;
        const refused = { ok: false as const, error: `No card with id ${String(cardId)}` };
        if (boardId === undefined || !isId(cardId) || !isBytes(stateVector)) {
          answer(refused);
          return;
        }
        // Opened again after a reconnection or a refusal: the copy's state vector may have changed.
        await closeDescription(socket, cardId);
        if (socket.data.descriptionCardIds.size >= MAX_OPEN_DESCRIPTIONS) {
          answer({ ok: false, error: 'Too many descriptions open at once' });
          return;
        }
        if ((await prisma.card.count({ where: { id: cardId, column: { boardId } } })) === 0) {
          answer(refused);
          return;
        }
        let opened: Awaited<ReturnType<Descriptions['open']>>;
        try {
          opened = await descriptions.open(cardId, stateVector);
        } catch (error) {
          console.error(error);
          answer({ ok: false, error: 'The server could not open the description' });
          return;
        }
        if (opened === null) {
          answer(refused);
          return;
        }
        // The board may have been left while the document loaded.
        if (socket.data.boardId !== boardId) {
          descriptions.close(cardId);
          answer(refused);
          return;
        }
        socket.data.descriptionCardIds.add(cardId);
        const cursors = peers(socket, cardId).flatMap((peer) => cursorOf(peer, cardId) ?? []);
        await socket.join(descriptionRoom(cardId));
        answer({ ok: true, ...opened, cursors });
      });
    });

    socket.on('description:update', (cardId, update, answer) => {
      if (typeof answer !== 'function') return;
      inTurn(async () => {
        const { boardId } = socket.data;
        if (boardId === undefined || !isId(cardId) || !socket.data.descriptionCardIds.has(cardId) || !isBytes(update)) {
          answer({ ok: false, error: 'This description is not open' });
          return;
        }
        // Read again for every change: the session, the role and the card may all have gone since it opened.
        if (!(await mayWrite(socket, boardId, cardId))) {
          answer({ ok: false, error: editorsOnly });
          return;
        }
        // Closed while the check ran, by a board left or a member removed.
        if (!socket.data.descriptionCardIds.has(cardId)) {
          answer({ ok: false, error: 'This description is not open' });
          return;
        }
        const refusal = descriptions.change(cardId, update, socket.id);
        answer(refusal === null ? { ok: true } : { ok: false, error: refusal });
      });
    });

    // Cursors move with every key: while one waits its turn, a newer one for the same card replaces it.
    const waitingCursors = new Map<string, unknown>();

    socket.on('description:cursor', (cardId, position) => {
      if (!isId(cardId) || !socket.data.descriptionCardIds.has(cardId)) return;
      const queued = waitingCursors.has(cardId);
      waitingCursors.set(cardId, position);
      if (queued) return;
      inTurn(async () => {
        const latest = waitingCursors.get(cardId);
        waitingCursors.delete(cardId);
        const { boardId } = socket.data;
        if (boardId === undefined || !socket.data.descriptionCardIds.has(cardId)) return;
        if (latest === null) {
          placeCursor(socket, cardId, null);
          return;
        }
        if (!isCursorPosition(latest)) return;
        // As for a change: a cursor says the tab is writing, so a viewer's, or one whose role or session has
        // gone, is taken away instead.
        const writer = await mayWrite(socket, boardId, cardId);
        if (!socket.data.descriptionCardIds.has(cardId)) return;
        placeCursor(socket, cardId, writer ? latest : null);
      });
    });

    socket.on('description:close', (cardId) => {
      inTurn(async () => {
        if (isId(cardId)) await closeDescription(socket, cardId);
      });
    });

    // The connection has left its rooms by now; the others on its board are told.
    socket.on('disconnect', () => {
      for (const cardId of socket.data.descriptionCardIds) {
        placeCursor(socket, cardId, null);
        descriptions.close(cardId);
      }
      socket.data.descriptionCardIds.clear();
      if (socket.data.boardId !== undefined) sendPresence(socket.data.boardId);
    });
  });

  // The writer's connection is skipped only when it is theirs: a header naming someone else's changes nothing.
  function others(boardId: string, writer: Writer) {
    const own = writer.socketId === undefined ? undefined : io.sockets.sockets.get(writer.socketId);
    return own?.data.userId === writer.userId ? io.to(room(boardId)).except(own.id) : io.to(room(boardId));
  }

  descriptions.listen({
    changed(cardId, update, origin) {
      const target = io.to(descriptionRoom(cardId));
      (origin === null ? target : target.except(origin)).emit('description:update', { cardId, update });
    },
    saved(boardId) {
      io.to(room(boardId)).emit('board:changed', { boardId });
    },
  });

  const live: Live = {
    boardChanged(boardId, writer) {
      if (boardId !== null) others(boardId, writer).emit('board:changed', { boardId });
    },
    commentsChanged(boardId, cardId, writer) {
      others(boardId, writer).emit('comments:changed', { boardId, cardId });
    },
    boardDeleted(boardId, writer) {
      others(boardId, writer).emit('board:changed', { boardId });
      for (const socket of followers(boardId)) void unfollow(socket);
    },
    boardLeft(boardId, userId) {
      for (const socket of followers(boardId)) if (socket.data.userId === userId) void unfollow(socket);
    },
    sessionEnded(sessionId) {
      for (const socket of io.sockets.sockets.values()) if (socket.data.sessionId === sessionId) socket.disconnect(true);
    },
  };

  return {
    live,
    /** Starts accepting connections on the API's HTTP server. */
    attach(server: HttpServer): void {
      io.attach(server);
    },
    /** Closes every connection, and the HTTP server with them, then saves the descriptions they changed. */
    async close(): Promise<void> {
      await new Promise<void>((resolve) => {
        void io.close(() => resolve());
      });
      await descriptions.flushAll();
    },
  };
}

// The handshake is a plain Node request: Express is not in front of it.
function sourceOf(req: IncomingMessage): SessionSource {
  return { cookie: req.headers.cookie, protocol: (req.socket as TLSSocket).encrypted ? 'https' : 'http', hostname: hostnameOf(req) ?? '' };
}

function hostnameOf(req: IncomingMessage): string | undefined {
  const host = req.headers.host;
  if (host === undefined) return undefined;
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return undefined;
  }
}
