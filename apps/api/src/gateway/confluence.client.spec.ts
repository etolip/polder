/**
 * Unit tests for ConfluenceClient.
 *
 * Mocks the global fetch with hand-rolled responses paraphrased from
 * the documented contract. No real agent data is read.
 */

import { isSnippetId } from '@polder-ai/shared-types';

import { ConfluenceClient } from './confluence.client';
import type { AgentEndpointConfig } from '../config/configuration';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const cfg: AgentEndpointConfig = {
  endpoint: 'http://127.0.0.1:8000',
  timeoutMs: 5000,
  topK: 3,
};

describe('ConfluenceClient', () => {
  let fetchMock: jest.SpyInstance;

  afterEach(() => {
    fetchMock?.mockRestore();
  });

  it('calls POST /search once and maps sources to Snippet shape', async () => {
    const client = new ConfluenceClient(cfg);
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        sources: [
          {
            idx: 1,
            title: 'Onboarding handbook',
            space_key: 'HANDBOOK',
            page_id: 'p-42',
            url: 'http://127.0.0.1:8000/page/42',
            score: 0.83,
            snippet: 'Welcome to the handbook.',
          },
        ],
      }),
    );

    const snippets = await client.search('how does onboarding work?', { requestId: 'req-1' });
    expect(snippets).toHaveLength(1);
    expect(snippets[0]).toEqual({
      id: 'conf-1',
      source: 'confluence',
      title: 'Onboarding handbook',
      url: 'http://127.0.0.1:8000/page/42',
      score: 0.83,
      text: 'Welcome to the handbook.',
      metadata: { page_id: 'p-42', space_key: 'HANDBOOK' },
    });
    // The id has the generic snippet-id shape the fusion service validates.
    expect(isSnippetId(snippets[0].id)).toBe(true);
    // Single retrieval call — no /ask job, no polling.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:8000/search');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      query: 'how does onboarding work?',
      top_k: 3,
    });
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Request-ID']).toBe('req-1');
  });

  it('forwards a per-call topK override', async () => {
    const client = new ConfluenceClient(cfg);
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ sources: [] }));

    await client.search('q', { topK: 7 });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string).top_k).toBe(7);
  });

  it('maps source images[] to Snippet.images via the /api/media/confluence proxy URL', async () => {
    const client = new ConfluenceClient(cfg);
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        sources: [
          {
            idx: 1,
            title: 'Set up an email signature',
            space_key: 'HANDBOOK',
            page_id: 'p-1',
            url: 'http://127.0.0.1:8000/page/1',
            score: 0.9,
            snippet: 'Step-by-step guide with screenshots.',
            images: [
              {
                media_id: 'a'.repeat(64),
                file_name: 'step1.png',
                mime: 'image/png',
                caption: 'Step 1: open the mail client',
                width: 800,
                height: 600,
              },
              // No media_id — must be dropped defensively, not crash.
              { file_name: 'broken.png' },
            ],
          },
        ],
      }),
    );

    const snippets = await client.search('how do I set up an email signature?');
    expect(snippets).toHaveLength(1);
    expect(snippets[0].images).toEqual([
      {
        id: 'a'.repeat(64),
        url: `/api/media/confluence/${'a'.repeat(64)}`,
        fileName: 'step1.png',
        caption: 'Step 1: open the mail client',
        mime: 'image/png',
        width: 800,
        height: 600,
      },
    ]);
  });

  it('leaves Snippet.images undefined when the source has no images field', async () => {
    const client = new ConfluenceClient(cfg);
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        sources: [
          {
            idx: 1,
            title: 'Text-only page',
            space_key: 'HANDBOOK',
            page_id: 'p-2',
            url: 'http://127.0.0.1:8000/page/2',
            score: 0.7,
            snippet: 'No images here.',
          },
        ],
      }),
    );

    const snippets = await client.search('q');
    expect(snippets[0].images).toBeUndefined();
  });

  it('leaves Snippet.images undefined when the source has an empty images array', async () => {
    const client = new ConfluenceClient(cfg);
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        sources: [
          {
            idx: 1,
            title: 'Page with an empty images field',
            space_key: 'HANDBOOK',
            page_id: 'p-3',
            url: 'http://127.0.0.1:8000/page/3',
            score: 0.6,
            snippet: 'Text.',
            images: [],
          },
        ],
      }),
    );

    const snippets = await client.search('q');
    expect(snippets[0].images).toBeUndefined();
  });

  it('returns an empty list when the agent found nothing', async () => {
    const client = new ConfluenceClient(cfg);
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ sources: [] }));
    await expect(client.search('q')).resolves.toEqual([]);
  });

  it('throws on a non-2xx /search response', async () => {
    const client = new ConfluenceClient(cfg);
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse({}, 500));
    await expect(client.search('q')).rejects.toThrow(/confluence \/search returned HTTP 500/);
  });
});
