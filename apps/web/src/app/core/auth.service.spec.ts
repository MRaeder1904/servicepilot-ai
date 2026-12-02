import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from './auth.service';
import { apiErrorInterceptor } from './http';

describe('AuthService.init', () => {
  let http: HttpTestingController;
  let auth: AuthService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
  });

  afterEach(() => vi.restoreAllMocks());

  async function runInit(meStatus: number) {
    const done = auth.init();
    http.expectOne('/api/auth/csrf').flush({});
    http.expectOne('/api/system/info').flush({ mode: 'DEMO', version: '1.0.0' });
    await new Promise((resolve) => setTimeout(resolve)); // let init() continue to the session check
    http
      .expectOne('/api/auth/me')
      .flush({ statusCode: meStatus, code: 'X', message: 'Bitte melden Sie sich an.' }, { status: meStatus, statusText: 'Error' });
    await done;
  }

  it('treats "not signed in" (401, mapped by the interceptor) as normal and logs nothing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await runInit(401);
    expect(auth.user()).toBeNull();
    expect(log).not.toHaveBeenCalled();
  });

  it('still logs unexpected errors', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await runInit(500);
    expect(auth.user()).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
  });
});
