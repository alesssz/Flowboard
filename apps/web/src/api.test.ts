// Requests to the API, with fetch replaced: what each failure becomes, and the writer's header on writes.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError, fetchJson, isClientError, sendEmpty, sendJson, setLiveSocketId } from './api.ts';

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal('fetch', fetchMock);

afterEach(() => {
  fetchMock.mockReset();
  setLiveSocketId(undefined);
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('fetchJson', () => {
  it('reads /api plus the path, and gives the JSON', async () => {
    fetchMock.mockResolvedValue(json(200, [{ id: 'b1' }]));

    expect(await fetchJson('/boards')).toEqual([{ id: 'b1' }]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/boards');
  });

  it("throws the API's own message, with the status", async () => {
    fetchMock.mockResolvedValue(json(404, { error: 'Not Found', message: 'No board with id x' }));

    const error = await fetchJson('/boards/x').catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ status: 404, message: 'No board with id x' });
    expect(isClientError(error)).toBe(true);
  });

  it('names the status when the answer has no JSON, as the dev proxy while the API is down', async () => {
    fetchMock.mockResolvedValue(new Response('Bad gateway', { status: 502 }));

    const error = await fetchJson('/boards').catch((thrown: unknown) => thrown);

    expect(error).toMatchObject({ status: 502, message: 'The server responded with status 502' });
    expect(isClientError(error)).toBe(false);
  });

  it('says the server cannot be reached when fetch itself fails, whatever the browser calls it', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(fetchJson('/boards')).rejects.toThrow('The server cannot be reached');
  });

  it('gives an abort back as it is, for TanStack Query to see', async () => {
    const controller = new AbortController();
    controller.abort();
    const abort = new DOMException('The operation was aborted.', 'AbortError');
    fetchMock.mockRejectedValue(abort);

    await expect(fetchJson('/boards', controller.signal)).rejects.toBe(abort);
  });
});

describe('writes', () => {
  it('send JSON, and name the live connection when there is one', async () => {
    fetchMock.mockResolvedValue(json(200, { id: 'c1' }));
    setLiveSocketId('socket-1');

    await sendJson('PATCH', '/cards/c1', { title: 'New' });

    const init = fetchMock.mock.calls[0]?.[1];
    expect(init).toMatchObject({ method: 'PATCH', body: '{"title":"New"}' });
    expect(init?.headers).toMatchObject({ 'Content-Type': 'application/json', 'X-Flowboard-Socket': 'socket-1' });
  });

  it('name no connection without one, and need no body back from a 204', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await expect(sendEmpty('DELETE', '/cards/c1')).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[0]?.[1]?.headers).not.toHaveProperty('X-Flowboard-Socket');
  });
});
