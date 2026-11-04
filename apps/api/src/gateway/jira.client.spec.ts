/**
 * Unit tests for JiraClient.
 *
 * Sample hits paraphrased from the documented /search contract — no real
 * agent data is read.
 */

import { isSnippetId } from '@polder-ai/shared-types';

import { JiraClient } from './jira.client';
import type { AgentEndpointConfig } from '../config/configuration';

const cfg: AgentEndpointConfig = {
  endpoint: 'http://127.0.0.1:8002',
  timeoutMs: 5000,
  topK: 5,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('JiraClient', () => {
  let fetchMock: jest.SpyInstance;
  afterEach(() => fetchMock?.mockRestore());

  it('maps /search hits to Snippet shape, deriving url + id from envelope deeplink_base + issue_key', async () => {
    const client = new JiraClient(cfg);
    // FAISS-shard hits do NOT include `url` or `n` — the agent ships
    // `deeplink_base` on the envelope and the gateway composes per-hit url
    // and id from issue_key + chunk_index.
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        hits: [
          {
            issue_key: 'PROJ-12',
            project_key: 'PROJ',
            status: 'Done',
            updated: '2026-04-01',
            summary: 'Fix login bug',
            score: 0.71,
            chunk: 'Reproduce the login bug by...',
            chunk_index: 0,
          },
        ],
        deeplink_base: 'http://127.0.0.1:8002/browse/',
      }),
    );

    const result = await client.search('login bug', { requestId: 'r-2' });
    expect(result).toEqual([
      {
        id: 'jira-PROJ-12-0',
        source: 'jira',
        title: 'Fix login bug',
        url: 'http://127.0.0.1:8002/browse/PROJ-12',
        score: 0.71,
        text: 'Reproduce the login bug by...',
        metadata: { issue_key: 'PROJ-12', project_key: 'PROJ', status: 'Done' },
      },
    ]);
    // The id has the generic snippet-id shape the fusion service validates.
    expect(isSnippetId(result[0].id)).toBe(true);
    const call = fetchMock.mock.calls[0];
    expect(call[0]).toBe('http://127.0.0.1:8002/search');
    const headers = (call[1] as RequestInit).headers as Record<string, string>;
    expect(headers['X-Request-ID']).toBe('r-2');
  });

  it('maps hit images[] source_url to SnippetImage.sourceUrl, omitting it when absent', async () => {
    const client = new JiraClient(cfg);
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        hits: [
          {
            issue_key: 'PROJ-7',
            project_key: 'PROJ',
            status: 'Open',
            updated: '2026-08-01',
            summary: 'Screenshot of the crash',
            score: 0.9,
            chunk: 'See the attachment.',
            chunk_index: 0,
            images: [
              {
                media_id: 'a'.repeat(64),
                file_name: 'screen shot.png',
                mime: 'image/png',
                caption: 'Crash dialog',
                width: 800,
                height: 600,
                // Built query-time by the agent from deeplink.attachment_base_url.
                source_url:
                  'https://jira.example.test/secure/attachment/78512564/screen%20shot.png',
              },
              // Old-shard entry: no source_url → sourceUrl key must stay absent.
              {
                media_id: 'b'.repeat(64),
                file_name: 'old.png',
                mime: 'image/png',
              },
              // No media_id — dropped defensively, not crashed on.
              { file_name: 'broken.png' },
            ],
          },
        ],
        deeplink_base: 'http://127.0.0.1:8002/browse',
      }),
    );

    const result = await client.search('crash screenshot');
    expect(result).toHaveLength(1);
    expect(result[0].images).toEqual([
      {
        id: 'a'.repeat(64),
        url: `/api/media/jira/${'a'.repeat(64)}`,
        fileName: 'screen shot.png',
        caption: 'Crash dialog',
        mime: 'image/png',
        width: 800,
        height: 600,
        sourceUrl: 'https://jira.example.test/secure/attachment/78512564/screen%20shot.png',
      },
      {
        id: 'b'.repeat(64),
        url: `/api/media/jira/${'b'.repeat(64)}`,
        fileName: 'old.png',
        caption: null,
        mime: 'image/png',
        width: null,
        height: null,
      },
    ]);
    expect(result[0].images?.[1]).not.toHaveProperty('sourceUrl');
  });

  it('leaves Snippet.images undefined when the hit has no images field', async () => {
    const client = new JiraClient(cfg);
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        hits: [
          {
            issue_key: 'PROJ-8',
            project_key: 'PROJ',
            status: 'Open',
            updated: '2026-08-01',
            summary: 'Text-only issue',
            score: 0.8,
            chunk: 'No images.',
            chunk_index: 0,
          },
        ],
        deeplink_base: 'http://127.0.0.1:8002/browse',
      }),
    );

    const result = await client.search('q');
    expect(result[0].images).toBeUndefined();
  });

  it('throws when /search returns non-2xx', async () => {
    const client = new JiraClient(cfg);
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse({}, 503));
    await expect(client.search('x')).rejects.toThrow(/HTTP 503/);
  });
});
