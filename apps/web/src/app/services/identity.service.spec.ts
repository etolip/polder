/**
 * Unit tests for `IdentityService`.
 *
 * Covers:
 *   - localStorage round-trip on bootstrap (happy path).
 *   - Cookie-only restoration: empty localStorage -> userId is captured from
 *     the whoami response and written back to localStorage.
 *   - Header injection contract via ApiService is checked separately in
 *     api.service.spec.ts.
 */

import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { WhoAmIResponse } from '@polder-ai/shared-types';

import { environment } from '../../environments/environment';
import { IdentityService } from './identity.service';

const STORAGE_KEY = 'polder.uid';

describe('IdentityService', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.removeItem(STORAGE_KEY);
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withXhr()), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.removeItem(STORAGE_KEY);
  });

  it('seeds the userId signal from localStorage on construction', () => {
    localStorage.setItem(STORAGE_KEY, 'uid-stored');

    const svc = TestBed.inject(IdentityService);
    expect(svc.userId()).toBe('uid-stored');

    // The whoami round-trip still fires even though we already have an id.
    const req = http.expectOne(`${environment.apiBaseUrl}/api/whoami`);
    expect(req.request.method).toBe('GET');
    req.flush({ userId: 'uid-stored', newIdentity: false } as WhoAmIResponse);
  });

  it('captures the userId from whoami when localStorage is empty (cookie-only restore)', async () => {
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();

    const svc = TestBed.inject(IdentityService);
    expect(svc.userId()).toBeNull();

    const req = http.expectOne(`${environment.apiBaseUrl}/api/whoami`);
    req.flush({ userId: 'uid-from-be', newIdentity: false } as WhoAmIResponse);

    await svc.bootstrap();
    expect(svc.userId()).toBe('uid-from-be');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('uid-from-be');
  });

  it('writes a freshly minted identity back to localStorage', async () => {
    const svc = TestBed.inject(IdentityService);
    const req = http.expectOne(`${environment.apiBaseUrl}/api/whoami`);
    req.flush({ userId: 'uid-new', newIdentity: true } as WhoAmIResponse);

    await svc.bootstrap();
    expect(svc.userId()).toBe('uid-new');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('uid-new');
  });

  it('keeps the localStorage value when the bootstrap call fails', async () => {
    localStorage.setItem(STORAGE_KEY, 'uid-stored');

    const svc = TestBed.inject(IdentityService);
    const req = http.expectOne(`${environment.apiBaseUrl}/api/whoami`);
    req.error(new ProgressEvent('network'));

    await svc.bootstrap();
    expect(svc.userId()).toBe('uid-stored');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('uid-stored');
  });

  it('bootstrap() is idempotent (only one network call)', async () => {
    const svc = TestBed.inject(IdentityService);
    const req = http.expectOne(`${environment.apiBaseUrl}/api/whoami`);
    req.flush({ userId: 'uid-once', newIdentity: true } as WhoAmIResponse);

    await svc.bootstrap();
    await svc.bootstrap();
    // No second request — expectOne above already enforces the count.
    expect(svc.userId()).toBe('uid-once');
  });
});
