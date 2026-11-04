/**
 * Unit tests for the API transport.
 *
 * Verifies that `apiInterceptor` (HttpClient) and `injectApiFetch` (raw
 * fetch) send the same gateway headers and credentials:
 *   - a fresh `X-Request-ID` per call (a caller's own id is kept),
 *   - `X-User-Id` from CURRENT_USER_ID once known, read at call time,
 *   - cookies (`withCredentials` / `credentials: 'include'`),
 * and that requests to any other host pass through untouched.
 *
 * Portable on purpose: plain stubs, no runner-specific spies.
 */

import { HttpClient, HttpHeaders, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { environment } from '../../environments/environment';
import { CURRENT_USER_ID } from '../services/identity.service';
import { type ApiFetch, apiInterceptor, injectApiFetch } from './api-transport';

const API = environment.apiBaseUrl;
const STORAGE_KEY = 'polder.uid';
const OTHER_HOST = 'https://example.invalid/data.json';

describe('apiInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;

  beforeEach(() => {
    localStorage.setItem(STORAGE_KEY, 'uid-stored');
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    backend.verify();
    localStorage.removeItem(STORAGE_KEY);
  });

  it('adds a request id, the stored user id and the cookies to API requests', () => {
    http.get(`${API}/api/threads`).subscribe();

    const req = backend.expectOne(`${API}/api/threads`);
    expect(req.request.headers.get('X-Request-ID')).toBeTruthy();
    expect(req.request.headers.get('X-User-Id')).toBe('uid-stored');
    expect(req.request.withCredentials).toBe(true);
    req.flush({ threads: [] });
  });

  it('gives every request its own request id', () => {
    http.get(`${API}/healthz`).subscribe();
    http.post(`${API}/api/ask`, { question: 'hi' }).subscribe();

    const [health, ask] = [
      backend.expectOne(`${API}/healthz`),
      backend.expectOne(`${API}/api/ask`),
    ];
    const ids = [health, ask].map((r) => r.request.headers.get('X-Request-ID'));
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBeTruthy();
    expect(ids[0]).not.toBe(ids[1]);
    expect(ask.request.body).toEqual({ question: 'hi' });
    health.flush({});
    ask.flush({});
  });

  it('keeps a request id the caller already set', () => {
    http
      .get(`${API}/api/threads`, { headers: new HttpHeaders({ 'X-Request-ID': 'req-own' }) })
      .subscribe();

    const req = backend.expectOne(`${API}/api/threads`);
    expect(req.request.headers.get('X-Request-ID')).toBe('req-own');
    req.flush({ threads: [] });
  });

  it('sends the user id IdentityService learned after the stored one', () => {
    TestBed.inject(CURRENT_USER_ID).set('uid-from-whoami');
    http.get(`${API}/api/threads`).subscribe();

    const req = backend.expectOne(`${API}/api/threads`);
    expect(req.request.headers.get('X-User-Id')).toBe('uid-from-whoami');
    req.flush({ threads: [] });
  });

  it('leaves X-User-Id out while no user id is known', () => {
    TestBed.inject(CURRENT_USER_ID).set(null);
    http.get(`${API}/api/whoami`).subscribe();

    const req = backend.expectOne(`${API}/api/whoami`);
    expect(req.request.headers.has('X-User-Id')).toBe(false);
    expect(req.request.headers.get('X-Request-ID')).toBeTruthy();
    req.flush({ userId: 'uid-new', newIdentity: true });
  });

  it('does not touch requests to other hosts', () => {
    http.get(OTHER_HOST).subscribe();

    const req = backend.expectOne(OTHER_HOST);
    expect(req.request.headers.has('X-Request-ID')).toBe(false);
    expect(req.request.headers.has('X-User-Id')).toBe(false);
    expect(req.request.withCredentials).toBe(false);
    req.flush({});
  });

  it('does not mistake a host that merely starts like the API for the API', () => {
    // e.g. https://127.0.0.1:30001 next to an API on https://127.0.0.1:3000
    const lookAlike = `${API}1/api/threads`;
    http.get(lookAlike).subscribe();

    const req = backend.expectOne(lookAlike);
    expect(req.request.headers.has('X-User-Id')).toBe(false);
    expect(req.request.withCredentials).toBe(false);
    req.flush({});
  });
});

describe('injectApiFetch', () => {
  interface FetchCall {
    url: string;
    init: RequestInit;
  }

  let calls: FetchCall[];
  let originalFetch: typeof fetch;

  beforeEach(() => {
    calls = [];
    originalFetch = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init: RequestInit = {}) => {
      calls.push({ url: String(input), init });
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as typeof fetch;
    localStorage.setItem(STORAGE_KEY, 'uid-stored');
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    localStorage.removeItem(STORAGE_KEY);
  });

  function apiFetch(): ApiFetch {
    return TestBed.runInInjectionContext(() => injectApiFetch());
  }

  function headersOf(call: FetchCall): Headers {
    return new Headers(call.init.headers);
  }

  it('adds the gateway headers and cookies next to the headers of the caller', async () => {
    const ac = new AbortController();
    await apiFetch()(`${API}/api/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: '{"question":"hi"}',
      signal: ac.signal,
    });

    expect(calls.length).toBe(1);
    const call = calls[0]!;
    expect(call.url).toBe(`${API}/api/chat/stream`);
    expect(call.init.method).toBe('POST');
    expect(call.init.body).toBe('{"question":"hi"}');
    expect(call.init.signal).toBe(ac.signal);
    expect(call.init.credentials).toBe('include');
    const headers = headersOf(call);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get('Accept')).toBe('text/event-stream');
    expect(headers.get('X-Request-ID')).toBeTruthy();
    expect(headers.get('X-User-Id')).toBe('uid-stored');
  });

  it('passes a multipart body through untouched', async () => {
    const fd = new FormData();
    fd.append('tool_id', 'pdf-origin');
    await apiFetch()(`${API}/api/documents/extract`, { method: 'POST', body: fd });

    const call = calls[0]!;
    expect(call.init.body).toBe(fd);
    // The browser adds the multipart boundary; we must not set a Content-Type.
    expect(headersOf(call).has('Content-Type')).toBe(false);
  });

  it('reads the user id at call time and uses a new request id per call', async () => {
    const f = apiFetch();
    await f(`${API}/healthz`);
    TestBed.inject(CURRENT_USER_ID).set('uid-from-whoami');
    await f(`${API}/healthz`);

    const [first, second] = calls.map(headersOf);
    expect(first!.get('X-User-Id')).toBe('uid-stored');
    expect(second!.get('X-User-Id')).toBe('uid-from-whoami');
    expect(first!.get('X-Request-ID')).not.toBe(second!.get('X-Request-ID'));
  });

  it('leaves requests to other hosts untouched', async () => {
    await apiFetch()(OTHER_HOST, { method: 'GET' });

    const call = calls[0]!;
    expect(call.init.credentials).toBeUndefined();
    expect(headersOf(call).has('X-Request-ID')).toBe(false);
    expect(headersOf(call).has('X-User-Id')).toBe(false);
  });
});
