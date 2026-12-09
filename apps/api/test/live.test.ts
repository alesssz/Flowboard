// Live updates through real connections: who may connect and follow a board, which writes tell whom, who
// else is on a board, and a card's description written together, with its writers' cursors.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  type CursorPosition,
  type DescriptionCursor,
  type LiveBytes,
  type LiveClientEvents,
  type LiveServerEvents,
  liveSocketHeader,
  liveSocketPath,
  type PresentMember,
} from '@flowboard/shared';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createApp } from '../src/app.ts';
import { editorsOnly } from '../src/boards/access.ts';
import { createDescriptions } from '../src/live/descriptions.ts';
import { createLive } from '../src/live/live.ts';
import { createAccount, createBoard, createMemberAccount, memberCookie } from './fixtures.ts';
import { useTestApp } from './test-app.ts';

const { prisma } = useTestApp();

type Client = Socket<LiveServerEvents, LiveClientEvents>;

let server: Server;
let closeLive: () => Promise<void>;
let base: string;
let api: ReturnType<typeof request>;
const clients: Client[] = [];

beforeEach(async () => {
  await createMemberAccount(prisma);
  // Saved soon after a change, so the tests see what was saved without waiting long.
  const descriptions = createDescriptions(prisma, { saveDelay: 50 });
  const live = createLive(prisma, { descriptions });
  const app = createApp(prisma, { live: live.live, descriptions });
  server = createServer(app);
  live.attach(server);
  closeLive = live.close;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  api = request(base);
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await closeLive();
});

/**
 * A connection with these headers; rejects when it is refused: 'websocket error' (or 'xhr poll error' over
 * polling) for a handshake refused before the upgrade, the server's reason for one refused after it.
 */
function connect(headers: Record<string, string>, transport: 'websocket' | 'polling' = 'websocket'): Promise<Client> {
  const client: Client = io(base, { path: liveSocketPath, transports: [transport], extraHeaders: headers, reconnection: false, forceNew: true });
  clients.push(client);
  return new Promise((resolve, reject) => {
    client.on('connect', () => resolve(client));
    client.on('connect_error', reject);
  });
}

const asRobin = () => connect({ Cookie: memberCookie });

/** The next notice of that kind within a second, or 'none'. */
function nextNotice(client: Client, event: keyof LiveServerEvents, ms = 1000): Promise<unknown> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve('none'), ms);
    (client as Socket).once(event, (notice: unknown) => {
      clearTimeout(timer);
      resolve(notice);
    });
  });
}

/** The first presence the client is told of that passes `test`, within two seconds, or 'none'. */
function presenceWhere(client: Client, test: (members: PresentMember[]) => boolean, ms = 2000): Promise<PresentMember[] | 'none'> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      client.off('presence', listener);
      resolve('none');
    }, ms);
    function listener({ members }: { members: PresentMember[] }) {
      if (!test(members)) return;
      clearTimeout(timer);
      client.off('presence', listener);
      resolve(members);
    }
    client.on('presence', listener);
  });
}

const byMember = (members: PresentMember[] | 'none') => (members === 'none' ? members : [...members].sort((a, b) => a.memberId.localeCompare(b.memberId)));

/** The board, with Alex Moreno given an account and the editor role: someone else following it. */
async function boardWithAlex() {
  const fixture = await createBoard(prisma);
  const alex = await createAccount(prisma, 'Alex Moreno', 'alex@example.com');
  await prisma.member.update({ where: { id: fixture.members.alex.id }, data: { userId: alex.id, role: 'editor' } });
  return { ...fixture, alex };
}

describe('connecting', () => {
  it('refuses a connection without a session', async () => {
    await expect(connect({})).rejects.toThrow('Not signed in');
  });

  it('refuses a connection opened by a page of another site, before the upgrade', async () => {
    await expect(connect({ Cookie: memberCookie, Origin: 'https://evil.example' })).rejects.toThrow('websocket error');
    await expect(connect({ Cookie: memberCookie, Origin: 'https://evil.example' }, 'polling')).rejects.toThrow('xhr poll error');
  });

  // Over WebSocket only: Node's polling client does not send a Host header of the caller's.
  it("refuses a Host that is not the API's own, before the upgrade", async () => {
    await expect(connect({ Cookie: memberCookie, Host: 'evil.example' })).rejects.toThrow('websocket error');
  });

  it('accepts its own origin', async () => {
    const client = await connect({ Cookie: memberCookie, Origin: 'http://localhost:5873' });

    expect(client.connected).toBe(true);
  });
});

describe('board:watch', () => {
  it("follows a board of the user's, and refuses another user's as if it did not exist", async () => {
    const mine = await createBoard(prisma, 'Mine');
    const theirs = await createBoard(prisma, 'Theirs', { ofAnotherUser: true });
    const client = await asRobin();

    expect(await client.emitWithAck('board:watch', mine.board.id)).toEqual({ ok: true });
    expect(await client.emitWithAck('board:watch', theirs.board.id)).toEqual({ ok: false, error: `No board with id ${theirs.board.id}` });
  });

  it('closes a connection whose session has ended', async () => {
    const { board } = await createBoard(prisma);
    const client = await asRobin();
    const closed = new Promise((resolve) => client.on('disconnect', resolve));
    await prisma.session.deleteMany();

    expect(await client.emitWithAck('board:watch', board.id)).toEqual({ ok: false, error: 'Not signed in' });
    await closed;
  });
});

describe('notices', () => {
  it("tells the board's other followers that it changed, but not the connection that wrote", async () => {
    const { board, cards, alex } = await boardWithAlex();
    const writer = await asRobin();
    const otherTab = await asRobin();
    const alexClient = await connect({ Cookie: alex.cookie });
    for (const client of [writer, otherTab, alexClient]) await client.emitWithAck('board:watch', board.id);
    const heard = [writer, otherTab, alexClient].map((client) => nextNotice(client, 'board:changed'));

    const response = await api.patch(`/api/cards/${cards.first.id}`).set('Cookie', memberCookie).set(liveSocketHeader, writer.id ?? '').send({ title: 'Renamed' });

    expect(response.status).toBe(200);
    expect(await Promise.all(heard)).toEqual(['none', { boardId: board.id }, { boardId: board.id }]);
  });

  it("does not skip a connection the writer names but does not own", async () => {
    const { board, cards, alex } = await boardWithAlex();
    const alexClient = await connect({ Cookie: alex.cookie });
    await alexClient.emitWithAck('board:watch', board.id);
    const heard = nextNotice(alexClient, 'board:changed');

    await api.patch(`/api/cards/${cards.first.id}`).set('Cookie', memberCookie).set(liveSocketHeader, alexClient.id ?? '').send({ title: 'Renamed' });

    expect(await heard).toEqual({ boardId: board.id });
  });

  it("tells nothing to followers of another board, nor of a write that was refused", async () => {
    const first = await createBoard(prisma, 'First');
    const second = await createBoard(prisma, 'Second');
    const client = await asRobin();
    await client.emitWithAck('board:watch', second.board.id);
    const heard = nextNotice(client, 'board:changed', 500);

    await api.patch(`/api/cards/${first.cards.first.id}`).set('Cookie', memberCookie).send({ title: 'Renamed' });
    await api.patch(`/api/cards/${second.cards.first.id}`).set('Cookie', memberCookie).send({ title: '' });

    expect(await heard).toBe('none');
  });

  it("tells which card's comments changed", async () => {
    const { board, cards, alex } = await boardWithAlex();
    const alexClient = await connect({ Cookie: alex.cookie });
    await alexClient.emitWithAck('board:watch', board.id);
    const heard = nextNotice(alexClient, 'comments:changed');

    await api.post(`/api/cards/${cards.first.id}/comments`).set('Cookie', memberCookie).send({ body: 'Hello' });

    expect(await heard).toEqual({ boardId: board.id, cardId: cards.first.id });
  });

  it('tells a removed member once, then nothing more', async () => {
    const { board, cards, members, alex } = await boardWithAlex();
    const alexClient = await connect({ Cookie: alex.cookie });
    await alexClient.emitWithAck('board:watch', board.id);
    const told = nextNotice(alexClient, 'board:changed');

    await api.delete(`/api/members/${members.alex.id}`).set('Cookie', memberCookie);
    expect(await told).toEqual({ boardId: board.id });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const after = nextNotice(alexClient, 'board:changed', 500);
    await api.patch(`/api/cards/${cards.first.id}`).set('Cookie', memberCookie).send({ title: 'Renamed' });

    expect(await after).toBe('none');
  });

  it('tells the followers of a deleted board, which then has none', async () => {
    const { board, alex } = await boardWithAlex();
    const alexClient = await connect({ Cookie: alex.cookie });
    await alexClient.emitWithAck('board:watch', board.id);
    const told = nextNotice(alexClient, 'board:changed');

    await api.delete(`/api/boards/${board.id}`).set('Cookie', memberCookie);

    expect(await told).toEqual({ boardId: board.id });
    expect(alexClient.connected).toBe(true);
  });
});

describe('signing out', () => {
  it("closes the session's connections", async () => {
    const client = await asRobin();
    const closed = new Promise((resolve) => client.on('disconnect', resolve));

    await api.post('/api/auth/sign-out').set('Cookie', memberCookie);

    await closed;
    expect(client.connected).toBe(false);
  });
});

describe('presence', () => {
  it('tells everyone on the board who is there, once per member however many tabs, and which one is them', async () => {
    const { board, members, alex } = await boardWithAlex();
    const robinTabs = [await asRobin(), await asRobin()];
    for (const tab of robinTabs) await tab.emitWithAck('board:watch', board.id);
    const alexClient = await connect({ Cookie: alex.cookie });
    const seen = presenceWhere(alexClient, (present) => present.length === 2);

    await alexClient.emitWithAck('board:watch', board.id);

    expect(byMember(await seen)).toEqual(
      byMember([
        { memberId: members.robin.id, cardIds: [], you: false },
        { memberId: members.alex.id, cardIds: [], you: true },
      ]),
    );
  });

  it('shows the card each one has open, and only a card of the board followed', async () => {
    const { board, cards, members, alex } = await boardWithAlex();
    const other = await createBoard(prisma, 'Other');
    const robin = await asRobin();
    const alexClient = await connect({ Cookie: alex.cookie });
    await robin.emitWithAck('board:watch', board.id);
    await alexClient.emitWithAck('board:watch', board.id);
    const robinOf = (present: PresentMember[]) => present.find((member) => member.memberId === members.robin.id);

    const opened = presenceWhere(alexClient, (present) => robinOf(present)?.cardIds.length === 1);
    robin.emit('card:open', cards.first.id);
    expect(robinOf((await opened) as PresentMember[])?.cardIds).toEqual([cards.first.id]);

    const foreign = presenceWhere(alexClient, (present) => robinOf(present)?.cardIds[0] === other.cards.first.id, 500);
    robin.emit('card:open', other.cards.first.id);
    expect(await foreign).toBe('none');

    const closed = presenceWhere(alexClient, (present) => robinOf(present)?.cardIds.length === 0);
    robin.emit('card:open', null);
    expect(await closed).not.toBe('none');
  });

  it('takes away whoever closes, follows another board, or is removed', async () => {
    const { board, members, alex } = await boardWithAlex();
    const robin = await asRobin();
    await robin.emitWithAck('board:watch', board.id);
    const only = (memberId: string) => (present: PresentMember[]) => present.length === 1 && present[0]?.memberId === memberId;

    const alexTab = await connect({ Cookie: alex.cookie });
    await alexTab.emitWithAck('board:watch', board.id);
    const afterClosing = presenceWhere(robin, only(members.robin.id));
    alexTab.close();
    expect(await afterClosing).not.toBe('none');

    const alexOther = await connect({ Cookie: alex.cookie });
    await alexOther.emitWithAck('board:watch', board.id);
    const afterSwitching = presenceWhere(robin, only(members.robin.id));
    await alexOther.emitWithAck('board:watch', null);
    expect(await afterSwitching).not.toBe('none');

    await alexOther.emitWithAck('board:watch', board.id);
    const afterRemoval = presenceWhere(robin, only(members.robin.id));
    await api.delete(`/api/members/${members.alex.id}`).set('Cookie', memberCookie);
    expect(await afterRemoval).not.toBe('none');
  });
});

describe('description cursors', () => {
  /** Robin with two tabs and Alex with one, all on the first card's description. */
  async function threeTabs() {
    const fixture = await boardWithAlex();
    const robin = await asRobin();
    const robinOtherTab = await asRobin();
    const alexClient = await connect({ Cookie: fixture.alex.cookie });
    for (const client of [robin, robinOtherTab, alexClient]) await client.emitWithAck('board:watch', fixture.board.id);
    const mine = await openDescription(robin, fixture.cards.first.id);
    await openDescription(robinOtherTab, fixture.cards.first.id);
    const theirs = await openDescription(alexClient, fixture.cards.first.id);
    return { ...fixture, robin, robinOtherTab, alexClient, mine, theirs };
  }

  it("sends an editor's cursor to the others who have the description open, and to whoever opens it later, never to the user's own tabs", async () => {
    const { board, cards, members, alex, robin, robinOtherTab, alexClient, mine, theirs } = await threeTabs();
    const alexHeard = nextNotice(alexClient, 'description:cursor');
    const ownTabHeard = nextNotice(robinOtherTab, 'description:cursor', 300);

    robin.emit('description:cursor', cards.first.id, selection(mine.doc, 5, 8));

    const heard = (await alexHeard) as DescriptionCursor;
    expect(heard).toMatchObject({ cardId: cards.first.id, memberId: members.robin.id });
    expect(placed(heard.position, theirs.doc)).toEqual({ anchor: 5, head: 8 });
    expect(await ownTabHeard).toBe('none');

    const alexOtherTab = await connect({ Cookie: alex.cookie });
    await alexOtherTab.emitWithAck('board:watch', board.id);
    const late = await openDescription(alexOtherTab, cards.first.id);
    expect(late.answer.ok && late.answer.cursors).toEqual([{ ...heard, position: expect.anything() }]);
    expect(late.answer.ok && placed(late.answer.cursors[0]?.position ?? null, late.doc)).toEqual({ anchor: 5, head: 8 });
  });

  it('keeps a cursor at its place in the text as the others write before it', async () => {
    const { cards, robin, alexClient, mine, theirs } = await threeTabs();
    const alexHeard = nextNotice(alexClient, 'description:cursor');
    robin.emit('description:cursor', cards.first.id, selection(mine.doc, 4, 4));
    const heard = (await alexHeard) as DescriptionCursor;

    edit(theirs.doc, (text) => text.insert(0, 'Alex: '));

    expect(placed(heard.position, theirs.doc)).toEqual({ anchor: 10, head: 10 });
  });

  it('takes a cursor away when it leaves the field, the description is closed or the connection ends', async () => {
    const { cards, members, robin, alexClient, mine } = await threeTabs();
    const gone = { cardId: cards.first.id, memberId: members.robin.id, position: null };
    async function sendThenTakeAway(takeAway: () => void) {
      const shown = nextNotice(alexClient, 'description:cursor');
      robin.emit('description:cursor', cards.first.id, selection(mine.doc, 2, 2));
      expect(((await shown) as DescriptionCursor).position).not.toBeNull();
      const hidden = nextNotice(alexClient, 'description:cursor');
      takeAway();
      expect(await hidden).toMatchObject(gone);
    }

    await sendThenTakeAway(() => robin.emit('description:cursor', cards.first.id, null));
    await sendThenTakeAway(() => robin.emit('description:close', cards.first.id));
    await openDescription(robin, cards.first.id, mine.doc);
    await sendThenTakeAway(() => robin.close());
  });

  it("takes no cursor from a viewer, nor one that is not a place in the description's text", async () => {
    const { cards, members, robin, alexClient, mine, theirs } = await threeTabs();
    const other = new Y.Doc();
    const notInText = {
      anchor: Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(other.getText('other'), 0)),
      head: Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(other.getText('other'), 0)),
    };
    const robinHeard = nextNotice(robin, 'description:cursor', 300);
    const alexHeard = nextNotice(alexClient, 'description:cursor', 300);

    for (const wrong of [{ anchor: new Uint8Array([9, 9, 9]), head: new Uint8Array([9]) }, notInText, { anchor: 'a', head: 'b' }]) {
      robin.emit('description:cursor', cards.first.id, wrong as unknown as CursorPosition);
    }
    await prisma.member.update({ where: { id: members.alex.id }, data: { role: 'viewer' } });
    alexClient.emit('description:cursor', cards.first.id, selection(theirs.doc, 0, 0));

    expect(await alexHeard).toBe('none');
    expect(await robinHeard).toBe('none');
    expect(mine.text()).toBe('Line one\nLine two');
  });

  it('takes away the cursor of a writer who has become a viewer, at their next move', async () => {
    const { cards, members, robin, alexClient, theirs } = await threeTabs();
    const shown = nextNotice(robin, 'description:cursor');
    alexClient.emit('description:cursor', cards.first.id, selection(theirs.doc, 1, 1));
    expect(((await shown) as DescriptionCursor).position).not.toBeNull();

    await prisma.member.update({ where: { id: members.alex.id }, data: { role: 'viewer' } });
    const hidden = nextNotice(robin, 'description:cursor');
    alexClient.emit('description:cursor', cards.first.id, selection(theirs.doc, 2, 2));

    expect(await hidden).toMatchObject({ memberId: members.alex.id, position: null });
  });
});

const bytes = (value: LiveBytes) => (value instanceof ArrayBuffer ? new Uint8Array(value) : value);

/** A cursor in `doc`'s description from `anchor` to `head`, each kept to the character before it, as the web app sends it. */
function selection(doc: Y.Doc, anchor: number, head: number): CursorPosition {
  const at = (index: number) => Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(doc.getText('description'), index, -1));
  return { anchor: at(anchor), head: at(head) };
}

/** Where a cursor received falls in `doc`'s description, or null where it cannot be placed. */
function placed(position: CursorPosition | null, doc: Y.Doc) {
  if (position === null) return null;
  const at = (encoded: LiveBytes) => Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(bytes(encoded)), doc, false)?.index ?? null;
  return { anchor: at(position.anchor), head: at(position.head) };
}

/** A tab's copy of the card's description, opened through `client`: the answer, and the copy with what it sent. */
async function openDescription(client: Client, cardId: string, doc = new Y.Doc()) {
  const answer = await client.emitWithAck('description:open', cardId, Y.encodeStateVector(doc));
  if (answer.ok) Y.applyUpdate(doc, bytes(answer.update));
  return { answer, doc, text: () => doc.getText('description').toString() };
}

/** The update an edit of `doc` makes, as the tab would send it. */
function edit(doc: Y.Doc, change: (text: Y.Text) => void): Uint8Array {
  let update: Uint8Array = new Uint8Array();
  const capture = (made: Uint8Array) => (update = made);
  doc.on('update', capture);
  doc.transact(() => change(doc.getText('description')));
  doc.off('update', capture);
  return update;
}

/** Applies to `doc` every change the client is told of, from now on. */
function follow(client: Client, doc: Y.Doc): void {
  client.on('description:update', ({ update }) => Y.applyUpdate(doc, bytes(update)));
}

/** The card's description as the API answers it, once the next save has run. */
async function savedDescription(cardId: string): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, 200));
  return (await prisma.card.findUniqueOrThrow({ where: { id: cardId } })).description;
}

describe('shared descriptions', () => {
  it('opens a card of the board followed with its text, and no other card', async () => {
    const { board, cards } = await boardWithAlex();
    const other = await createBoard(prisma, 'Other');
    const theirs = await createBoard(prisma, 'Theirs', { ofAnotherUser: true });
    const robin = await asRobin();

    expect((await openDescription(robin, cards.first.id)).answer).toEqual({ ok: false, error: `No card with id ${cards.first.id}` });
    await robin.emitWithAck('board:watch', board.id);
    const opened = await openDescription(robin, cards.first.id);

    expect(opened.answer.ok).toBe(true);
    expect(opened.text()).toBe('Line one\nLine two');
    for (const card of [other.cards.first, theirs.cards.first]) {
      expect((await openDescription(robin, card.id)).answer).toEqual({ ok: false, error: `No card with id ${card.id}` });
    }
  });

  it("sends an editor's change to the others who have it open, not to its writer, then saves it and tells the board", async () => {
    const { board, cards, alex } = await boardWithAlex();
    const robin = await asRobin();
    const robinBoardTab = await asRobin();
    const alexClient = await connect({ Cookie: alex.cookie });
    for (const client of [robin, robinBoardTab, alexClient]) await client.emitWithAck('board:watch', board.id);
    const mine = await openDescription(robin, cards.first.id);
    const theirs = await openDescription(alexClient, cards.first.id);
    const heard = [robin, robinBoardTab].map((client) => nextNotice(client, 'description:update', 300));
    const alexHeard = nextNotice(alexClient, 'description:update');
    const boardTold = nextNotice(robinBoardTab, 'board:changed');

    const answer = await robin.emitWithAck('description:update', cards.first.id, edit(mine.doc, (text) => text.insert(text.length, '\nLine three')));

    expect(answer).toEqual({ ok: true });
    Y.applyUpdate(theirs.doc, bytes(((await alexHeard) as { update: LiveBytes }).update));
    expect(theirs.text()).toBe('Line one\nLine two\nLine three');
    expect(await Promise.all(heard)).toEqual(['none', 'none']);
    expect(await boardTold).toEqual({ boardId: board.id });
    expect(await savedDescription(cards.first.id)).toBe('Line one\nLine two\nLine three');
  });

  it('merges changes two editors make at the same time, in both copies and in what is saved', async () => {
    const { board, cards, alex } = await boardWithAlex();
    const robin = await asRobin();
    const alexClient = await connect({ Cookie: alex.cookie });
    for (const client of [robin, alexClient]) await client.emitWithAck('board:watch', board.id);
    const mine = await openDescription(robin, cards.first.id);
    const theirs = await openDescription(alexClient, cards.first.id);
    follow(robin, mine.doc);
    follow(alexClient, theirs.doc);

    const robinChange = edit(mine.doc, (text) => text.insert(0, 'Robin: '));
    const alexChange = edit(theirs.doc, (text) => text.insert(text.length, ' (Alex)'));
    await Promise.all([
      robin.emitWithAck('description:update', cards.first.id, robinChange),
      alexClient.emitWithAck('description:update', cards.first.id, alexChange),
    ]);

    expect(await savedDescription(cards.first.id)).toBe('Robin: Line one\nLine two (Alex)');
    expect(mine.text()).toBe('Robin: Line one\nLine two (Alex)');
    expect(theirs.text()).toBe('Robin: Line one\nLine two (Alex)');
  });

  it("lets a viewer read the description as it changes, and refuses the viewer's change", async () => {
    const { board, cards, members, alex } = await boardWithAlex();
    await prisma.member.update({ where: { id: members.alex.id }, data: { role: 'viewer' } });
    const robin = await asRobin();
    const alexClient = await connect({ Cookie: alex.cookie });
    for (const client of [robin, alexClient]) await client.emitWithAck('board:watch', board.id);
    const mine = await openDescription(robin, cards.first.id);
    const theirs = await openDescription(alexClient, cards.first.id);
    follow(alexClient, theirs.doc);
    const robinHeard = nextNotice(robin, 'description:update', 300);

    await robin.emitWithAck('description:update', cards.first.id, edit(mine.doc, (text) => text.insert(0, 'Read this. ')));
    const refused = await alexClient.emitWithAck('description:update', cards.first.id, edit(theirs.doc, (text) => text.delete(0, text.length)));

    expect(refused).toEqual({ ok: false, error: editorsOnly });
    expect(await robinHeard).toBe('none');
    expect(await savedDescription(cards.first.id)).toBe('Read this. Line one\nLine two');
  });

  it('refuses a change that is not plain text within the limit, and keeps the description as it was', async () => {
    const { board, cards } = await boardWithAlex();
    const robin = await asRobin();
    await robin.emitWithAck('board:watch', board.id);
    const send = (update: Uint8Array) => robin.emitWithAck('description:update', cards.first.id, update);
    const fresh = async () => (await openDescription(robin, cards.first.id)).doc;

    const notAChange = { ok: false, error: 'Not a change to this description' };
    const otherType = new Y.Doc();
    otherType.getMap('other').set('key', 'value');

    await fresh();
    expect(await send(new Uint8Array([1, 2, 3, 4, 5]))).toEqual(notAChange);
    expect(await send(Y.encodeStateAsUpdate(otherType))).toEqual(notAChange);
    expect(await send(edit(await fresh(), (text) => text.insert(0, 'Bold', { bold: true })))).toEqual({ ok: false, error: 'A description is plain text' });
    expect(await send(edit(await fresh(), (text) => text.insertEmbed(0, { image: 'x' })))).toEqual({ ok: false, error: 'A description is plain text' });
    expect(await send(edit(await fresh(), (text) => text.insert(0, 'x'.repeat(10_000))))).toEqual({
      ok: false,
      error: 'A description is at most 10000 characters',
    });

    expect((await openDescription(robin, cards.first.id)).text()).toBe('Line one\nLine two');
  });

  it('keeps several descriptions open on one connection, up to four, so one still sending is not cut off', async () => {
    const { board, columns, cards } = await boardWithAlex();
    const robin = await asRobin();
    await robin.emitWithAck('board:watch', board.id);
    const more = await Promise.all(
      ['Third', 'Fourth', 'Fifth'].map((title, index) => prisma.card.create({ data: { columnId: columns.done.id, title, position: index } })),
    );

    const closing = await openDescription(robin, cards.first.id);
    await openDescription(robin, cards.second.id);
    const sent = await robin.emitWithAck('description:update', cards.first.id, edit(closing.doc, (text) => text.insert(0, 'Last words. ')));
    await openDescription(robin, more[0]?.id ?? '');
    await openDescription(robin, more[1]?.id ?? '');

    expect(sent).toEqual({ ok: true });
    expect((await openDescription(robin, more[2]?.id ?? '')).answer).toEqual({ ok: false, error: 'Too many descriptions open at once' });
  });

  it('refuses changes once the description is closed, the member removed or the session ended', async () => {
    const { board, cards, members, alex } = await boardWithAlex();
    const robin = await asRobin();
    const alexClient = await connect({ Cookie: alex.cookie });
    for (const client of [robin, alexClient]) await client.emitWithAck('board:watch', board.id);
    const notOpen = { ok: false, error: 'This description is not open' };

    const closed = await openDescription(robin, cards.first.id);
    robin.emit('description:close', cards.first.id);
    expect(await robin.emitWithAck('description:update', cards.first.id, edit(closed.doc, (text) => text.insert(0, 'a')))).toEqual(notOpen);

    const removed = await openDescription(alexClient, cards.first.id);
    await api.delete(`/api/members/${members.alex.id}`).set('Cookie', memberCookie);
    expect(await alexClient.emitWithAck('description:update', cards.first.id, edit(removed.doc, (text) => text.insert(0, 'b')))).toEqual(notOpen);

    const ended = await openDescription(robin, cards.first.id);
    await prisma.session.deleteMany();
    expect(await robin.emitWithAck('description:update', cards.first.id, edit(ended.doc, (text) => text.insert(0, 'c')))).toEqual({
      ok: false,
      error: editorsOnly,
    });

    expect(await savedDescription(cards.first.id)).toBe('Line one\nLine two');
  });

  it('gives a PATCH of the description to whoever has it open, keeping what they write meanwhile', async () => {
    const { board, cards, alex } = await boardWithAlex();
    const alexClient = await connect({ Cookie: alex.cookie });
    await alexClient.emitWithAck('board:watch', board.id);
    const theirs = await openDescription(alexClient, cards.first.id);
    const unsent = edit(theirs.doc, (text) => text.insert(0, 'Alex: '));
    const heard = nextNotice(alexClient, 'description:update');

    const response = await api.patch(`/api/cards/${cards.first.id}`).set('Cookie', memberCookie).send({ description: 'Line one\nLine two\nLine three' });
    Y.applyUpdate(theirs.doc, bytes(((await heard) as { update: LiveBytes }).update));
    await alexClient.emitWithAck('description:update', cards.first.id, unsent);

    expect(response.body).toMatchObject({ description: 'Line one\nLine two\nLine three' });
    expect(theirs.text()).toBe('Alex: Line one\nLine two\nLine three');
    expect(await savedDescription(cards.first.id)).toBe('Alex: Line one\nLine two\nLine three');
  });

  it('keeps a copy from before the document left memory in step with it, without repeating the text', async () => {
    const { board, cards } = await boardWithAlex();
    const robin = await asRobin();
    await robin.emitWithAck('board:watch', board.id);
    const copy = await openDescription(robin, cards.first.id);
    robin.emit('description:close', cards.first.id);
    await savedDescription(cards.first.id);

    const again = await openDescription(robin, cards.first.id, copy.doc);
    await robin.emitWithAck('description:update', cards.first.id, edit(copy.doc, (text) => text.insert(text.length, '!')));

    expect(again.answer.ok).toBe(true);
    expect(copy.text()).toBe('Line one\nLine two!');
    expect(await savedDescription(cards.first.id)).toBe('Line one\nLine two!');
  });
});
