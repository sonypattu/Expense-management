import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { HealthService } from './health.service';

describe('HealthService', () => {
  let service: HealthService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(HealthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reports ok when the API is healthy', async () => {
    const result = firstValueFrom(service.status());
    http.expectOne('/api/v1/health').flush({ status: 'ok', db: 'ok' });
    expect(await result).toBe('ok');
  });

  it('reports degraded when the database is down (503)', async () => {
    const result = firstValueFrom(service.status());
    http
      .expectOne('/api/v1/health')
      .flush({ status: 'degraded', db: 'down' }, { status: 503, statusText: 'Service Unavailable' });
    expect(await result).toBe('degraded');
  });

  it('reports offline when the API cannot be reached', async () => {
    const result = firstValueFrom(service.status());
    http.expectOne('/api/v1/health').error(new ProgressEvent('error'));
    expect(await result).toBe('offline');
  });
});
