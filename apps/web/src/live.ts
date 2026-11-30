// Live updates: one Socket.IO connection while the user is signed in, following the board on screen and the
// card open on it. A notice marks what changed as stale and TanStack Query reads it again, through the API and
// its checks; so does a reconnection, for the notices missed while away. Presence, who else is on the board and
// on which card, is kept here as the server last told it. Shared descriptions travel over the same connection
// (board/shared-description.ts).
import { type LiveClientEvents, type LiveServerEvents, liveSocketPath, type PresentMember } from '@flowboard/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { io, type Socket } from 'socket.io-client';
import { setLiveSocketId } from './api.ts';
import { boardQuery, boardsQuery, cardCommentsQuery } from './board/board-queries.ts';
import { moveKey } from './board/move-mutations.ts';

// Same origin, through the dev proxy in development; opened by useLiveConnection only.
const socket: Socket<LiveServerEvents, LiveClientEvents> = io({ path: liveSocketPath, autoConnect: false });

/** The connection, for the shared descriptions; opened and closed here only. */
export const liveSocket = socket;

/** The board on screen and the card open on it, both followed again after each reconnection. */
let followed: string | null = null;
let openCard: string | null = null;

/** The board the server has said this connection follows; null while none, and while disconnected. */
let watching: string | null = null;
const watchListeners = new Set<(boardId: string) => void>();

/** The board the server has said this connection follows, or null. */
export function watchedBoard(): string | null {
  return watching;
}

/** Calls `listener` each time the server confirms the connection follows a board, reconnections included. */
export function onBoardWatched(listener: (boardId: string) => void): () => void {
  watchListeners.add(listener);
  return () => watchListeners.delete(listener);
}

// The card goes once the board is followed: the server takes a card only on the board the connection follows.
function follow(boardId: string | null): void {
  watching = null;
  // A board not followed still loads, it just does not update itself.
  if (!socket.connected) return;
  socket.emit('board:watch', boardId, (answer) => {
    if (boardId === null || !answer.ok || followed !== boardId) return;
    watching = boardId;
    if (openCard !== null) socket.emit('card:open', openCard);
    for (const listener of watchListeners) listener(boardId);
  });
}

let presence: { boardId: string; members: PresentMember[] } | null = null;
const presenceListeners = new Set<() => void>();
const nobody: PresentMember[] = [];

function setPresence(next: typeof presence): void {
  presence = next;
  for (const listener of presenceListeners) listener();
}

function subscribePresence(listener: () => void): () => void {
  presenceListeners.add(listener);
  return () => presenceListeners.delete(listener);
}

/** Keeps the connection open while `signedIn`, and closes it on sign-out. Called once, by App. */
export function useLiveConnection(signedIn: boolean): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!signedIn) return;

    function handleConnect() {
      setLiveSocketId(socket.id);
      follow(followed);
    }

    // Until it is back, nobody is shown rather than people who may have gone.
    function handleDisconnect() {
      watching = null;
      setLiveSocketId(undefined);
      setPresence(null);
    }

    // Notices may have been missed while the connection was down: everything on screen is read again.
    function handleReconnect() {
      void queryClient.invalidateQueries({ queryKey: boardsQuery.queryKey });
      void queryClient.invalidateQueries({ queryKey: ['cards'] });
    }

    // The board, its list entry, its members and invitations all sit under ['boards', …]. While a move of the
    // user's is on its way they are only marked stale: its answer brings the board up to date, and a read now
    // would put the dragged card back for a moment.
    function handleBoardChanged({ boardId }: { boardId: string }) {
      const moving = queryClient.isMutating({ mutationKey: moveKey(boardId) }) > 0;
      void queryClient.invalidateQueries({ queryKey: boardsQuery.queryKey, refetchType: moving ? 'none' : 'active' });
    }

    function handleCommentsChanged({ boardId, cardId }: { boardId: string; cardId: string }) {
      void queryClient.invalidateQueries({ queryKey: cardCommentsQuery(cardId).queryKey });
      // The card's comment count.
      void queryClient.invalidateQueries({ queryKey: boardQuery(boardId).queryKey, exact: true });
    }

    // A page left closes the connection itself, so the others see the tab go at once; one restored from the
    // back-forward cache opens it again.
    function handlePageHide() {
      socket.disconnect();
    }

    function handlePageShow(event: PageTransitionEvent) {
      if (event.persisted) socket.connect();
    }

    socket.on('connect', handleConnect);
    socket.on('presence', setPresence);
    socket.on('disconnect', handleDisconnect);
    socket.io.on('reconnect', handleReconnect);
    socket.on('board:changed', handleBoardChanged);
    socket.on('comments:changed', handleCommentsChanged);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    socket.connect();
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      socket.off('connect', handleConnect);
      socket.off('presence', setPresence);
      socket.off('disconnect', handleDisconnect);
      socket.io.off('reconnect', handleReconnect);
      socket.off('board:changed', handleBoardChanged);
      socket.off('comments:changed', handleCommentsChanged);
      socket.disconnect();
      setLiveSocketId(undefined);
      setPresence(null);
    };
  }, [signedIn, queryClient]);
}

/** Follows the board while it is on screen. Called by BoardView. */
export function useLiveBoard(boardId: string): void {
  useEffect(() => {
    followed = boardId;
    follow(boardId);
    return () => {
      if (followed !== boardId) return;
      followed = null;
      follow(null);
    };
  }, [boardId]);
}

/** Tells the others on the board that this tab has the card open, while it is. Called by CardDialog. */
export function useLiveCard(cardId: string): void {
  useEffect(() => {
    openCard = cardId;
    if (socket.connected && followed !== null) socket.emit('card:open', cardId);
    return () => {
      if (openCard !== cardId) return;
      openCard = null;
      if (socket.connected && followed !== null) socket.emit('card:open', null);
    };
  }, [cardId]);
}

/** Who is on the board, the user included (`you`), with the cards they have open; nobody while not known. */
export function useBoardPresence(boardId: string): PresentMember[] {
  const current = useSyncExternalStore(subscribePresence, () => presence);
  return current?.boardId === boardId ? current.members : nobody;
}
