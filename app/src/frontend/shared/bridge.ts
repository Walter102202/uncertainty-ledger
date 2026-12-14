// The real connection to the server. Only the screens import it; the tests use makeApi with a fake.
import { invoke } from '@forge/bridge';
import { makeApi } from './api';

export const api = makeApi((name, payload) => invoke(name, payload as Record<string, unknown>) as Promise<unknown>);
