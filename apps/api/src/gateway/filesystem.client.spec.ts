/**
 * Unit tests for FilesystemClient against the `POST /search` contract of the
 * filesystem agent (agents/filesystem, server/app.py and rag/search.py).
 *
 * The hits are synthetic, shaped like the agent's chunk records: shard
 * metadata plus `url`/`path` from its links config, `modified_at` and an
 * always-present `images` list.
 */

import { isSnippetId } from '@polder-ai/shared-types';

import type { AgentEndpointConfig } from '../config/configuration';

import { FilesystemClient } from './filesystem.client';

const cfg: AgentEndpointConfig = {
  endpoint: 'http://127.0.0.1:7777',
  timeoutMs: 5000,
  topK: 5,
};

const MEDIA_ID = 'c'.repeat(64);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function hit(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'expense-policy.pdf',
    domain: 'finance',
    root_key: 'shared',
    relpath: 'finance/expense-policy.pdf',
    abspath: '/srv/shares/finance/expense-policy.pdf',
    extension: 'pdf',
    mtime: 1_700_000_000,
    modified_at: '2023-11-14',
    created_at: '2023-01-02',
    url: 'file:///srv/shares/finance/expense-policy.pdf',
    path: '/srv/shares/finance/expense-policy.pdf',
    chunk_index: 3,
    chunk: '### expense-policy.pdf\n\nTravel expenses are reimbursed within 30 days.',
    doc_key: 'file:/srv/shares/finance/expense-policy.pdf',
    score: 0.71,
    images: [],
    ...over,
  };
}

describe('FilesystemClient', () => {
  let fetchMock: jest.SpyInstance;
  afterEach(() => fetchMock?.mockRestore());

  it('POSTs { query, top_k } to /search and maps hits to snippets', async () => {
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ hits: [hit()] }));
    const snippets = await new FilesystemClient(cfg).search('travel expenses', {
      requestId: 'req-7',
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:7777/search');
    expect(init.method).toBe('POST');
    // No `domains`: the agent routes the query to its shards itself.
    expect(JSON.parse(init.body as string)).toEqual({ query: 'travel expenses', top_k: 5 });
    expect((init.headers as Record<string, string>)['X-Request-ID']).toBe('req-7');

    expect(snippets).toEqual([
      {
        id: 'fs-0-3',
        source: 'filesystem',
        title: 'expense-policy.pdf',
        url: 'file:///srv/shares/finance/expense-policy.pdf',
        score: 0.71,
        text: '### expense-policy.pdf\n\nTravel expenses are reimbursed within 30 days.',
        metadata: {
          domain: 'finance',
          relpath: 'finance/expense-policy.pdf',
          path: '/srv/shares/finance/expense-policy.pdf',
          extension: 'pdf',
          modified_at: '2023-11-14',
          created_at: '2023-01-02',
        },
      },
    ]);
    // The id has the generic snippet-id shape the fusion service validates.
    expect(isSnippetId(snippets[0].id)).toBe(true);
  });

  it('honors a per-call topK', async () => {
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse({ hits: [] }));
    await expect(new FilesystemClient(cfg).search('q', { topK: 12 })).resolves.toEqual([]);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string).top_k).toBe(12);
  });

  it('maps images to /api/media/filesystem URLs and drops entries without a media_id', async () => {
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        hits: [
          hit({
            images: [
              {
                media_id: MEDIA_ID,
                file_name: 'image1.png',
                mime: 'image/png',
                caption: '',
                width: 640,
                height: 480,
              },
              { file_name: 'broken.png' },
            ],
          }),
        ],
      }),
    );
    const [snippet] = await new FilesystemClient(cfg).search('q');
    expect(snippet.images).toEqual([
      {
        id: MEDIA_ID,
        url: `/api/media/filesystem/${MEDIA_ID}`,
        fileName: 'image1.png',
        caption: '',
        mime: 'image/png',
        width: 640,
        height: 480,
      },
    ]);
  });

  it('keeps Snippet.images absent for an empty images list', async () => {
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ hits: [hit()] }));
    const [snippet] = await new FilesystemClient(cfg).search('q');
    expect(snippet).not.toHaveProperty('images');
  });

  it('falls back to relpath and abspath when title and path are missing', async () => {
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse({ hits: [hit({ title: '', path: undefined, url: undefined })] }),
      );
    const [snippet] = await new FilesystemClient(cfg).search('q');
    expect(snippet.title).toBe('finance/expense-policy.pdf');
    expect(snippet.url).toBe('');
    expect(snippet.metadata['path']).toBe('/srv/shares/finance/expense-policy.pdf');
  });

  it('applies the score floor', async () => {
    const floored = new FilesystemClient({ ...cfg, scoreFloor: 0.5 });
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse({ hits: [hit({ score: 0.9 }), hit({ score: 0.2, chunk_index: 4 })] }),
      );
    const snippets = await floored.search('q');
    expect(snippets.map((s) => s.id)).toEqual(['fs-0-3']);
  });

  it('surfaces a non-2xx answer (e.g. 422 for top_k above 50) as an error', async () => {
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse({}, 422));
    await expect(new FilesystemClient(cfg).search('q', { topK: 51 })).rejects.toThrow(/HTTP 422/);
  });
});
