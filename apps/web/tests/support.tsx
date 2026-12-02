import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { vi } from 'vitest';

type Route = (request: RequestInit) => Response | Promise<Response>;

export function mockApi(routes: Record<string, Route>) {
  const mockedFetch = vi.fn(async (path: string, request: RequestInit = {}) => {
    const key = (request.method ?? 'GET') + ' ' + path;
    const handler = routes[key];
    if (!handler) throw new Error('Unexpected request: ' + key);
    return handler(request);
  });
  vi.stubGlobal('fetch', mockedFetch);
  return mockedFetch;
}

export function json(data: unknown, status = 200) {
  return () => Response.json(data, { status });
}

export function noContent() {
  return new Response(null, { status: 204 });
}

export function renderPage(element: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  const result = render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
  return { client, user: userEvent.setup(), ...result };
}
