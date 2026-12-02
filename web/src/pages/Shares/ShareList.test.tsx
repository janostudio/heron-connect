/**
 * @vitest-environment jsdom
 */
// The shares page answers "what did I hand out, is it still working, who got
// it". The behaviours pinned here are the ones a user acts on: a dead link
// stays visible but flagged, revoking removes the row, pinning reaches the
// server, the related-conversation panel is populated, and a second page is
// appended rather than replacing the first.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import '@/i18n';
import type { ShareInfo } from '@/api/share';

const { listShares, revokeShare, setSharePinned, listSessions } = vi.hoisted(() => ({
  listShares: vi.fn(),
  revokeShare: vi.fn(),
  setSharePinned: vi.fn(),
  listSessions: vi.fn(),
}));

vi.mock('@/api/share', async () => {
  const actual = await vi.importActual<typeof import('@/api/share')>('@/api/share');
  return {
    ...actual,
    listShares: (...args: unknown[]) => listShares(...args),
    revokeShare: (...args: unknown[]) => revokeShare(...args),
    setSharePinned: (...args: unknown[]) => setSharePinned(...args),
  };
});

// The page reuses the real session helpers (titles, sorting), so only the
// network call is replaced.
vi.mock('@/api/sessions', async () => {
  const actual = await vi.importActual<typeof import('@/api/sessions')>('@/api/sessions');
  return {
    ...actual,
    listSessions: (...args: unknown[]) => listSessions(...args),
  };
});

const { default: ShareList } = await import('./ShareList');

const LIVE: ShareInfo = {
  token: 'tok-live',
  url: '/api/v1/share/tok-live',
  project: 'proj-a',
  path: 'reports/q3.md',
  file_name: 'q3.md',
  created_at: 1_760_000_000,
  available: true,
  size: 2048,
  mod_time: 1_760_000_000,
  session_id: 'fs_one',
  session_name: 'quarterly review',
};

const DEAD: ShareInfo = {
  token: 'tok-dead',
  url: '/api/v1/share/tok-dead',
  project: 'proj-b',
  path: 'reports/old.md',
  file_name: 'old.md',
  created_at: 1_760_000_100,
  available: false,
  origin: 'cli',
};

/** Build the shape listShares resolves with, defaulting the derived parts. */
function page(shares: ShareInfo[], over: Partial<ReturnType<typeof basePage>> = {}) {
  return { ...basePage(shares, over.total), ...over };
}

function basePage(shares: ShareInfo[], total?: number) {
  const missing = shares.filter((s) => s.available === false).length;
  return {
    shares,
    total: total ?? shares.length,
    projects: [{ project: 'proj-a', count: 1 }, { project: 'proj-b', count: 1 }],
    counts: {
      total: total ?? shares.length,
      available: (total ?? shares.length) - missing,
      missing,
    },
  };
}

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  listShares.mockReset();
  revokeShare.mockReset();
  setSharePinned.mockReset();
  listSessions.mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
  vi.restoreAllMocks();
});

async function render() {
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <MemoryRouter>
        <ShareList />
      </MemoryRouter>,
    );
  });
}

const rows = () => container.querySelectorAll('[data-testid="share-row"]');
const click = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

describe('ShareList', () => {
  it('keeps a link whose file is gone, marked as missing', async () => {
    listShares.mockResolvedValue(page([DEAD, LIVE]));
    await render();

    expect(rows().length).toBe(2);
    // The dead record must not be dropped: it is precisely the one the user
    // has to come back and revoke.
    expect(container.querySelectorAll('[data-testid="share-missing"]').length).toBe(1);
    expect(container.querySelectorAll('[data-testid="share-available"]').length).toBe(1);
  });

  it('removes the row after a revoke succeeds', async () => {
    listShares
      .mockResolvedValueOnce(page([DEAD, LIVE]))
      .mockResolvedValueOnce(page([DEAD]));
    revokeShare.mockResolvedValue(undefined);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await render();

    const buttons = container.querySelectorAll('[data-testid="share-revoke"]');
    expect(buttons.length).toBe(2);
    await click(buttons[1]);

    expect(revokeShare).toHaveBeenCalledWith('tok-live');
    expect(rows().length).toBe(1);
  });

  it('does not revoke when the confirmation is dismissed', async () => {
    listShares.mockResolvedValue(page([LIVE]));
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await render();

    await click(container.querySelector('[data-testid="share-revoke"]'));

    expect(revokeShare).not.toHaveBeenCalled();
    expect(rows().length).toBe(1);
  });

  it('pins a link through the API and reloads', async () => {
    listShares
      .mockResolvedValueOnce(page([LIVE]))
      .mockResolvedValueOnce(page([LIVE]));
    setSharePinned.mockResolvedValue({ token: 'tok-live', pinned_at: 1_760_000_500 });
    await render();

    await click(container.querySelector('[data-testid="share-pin"]'));

    // The row was not pinned, so the call must ask to pin it.
    expect(setSharePinned).toHaveBeenCalledWith('tok-live', true);
    expect(listShares).toHaveBeenCalledTimes(2);
  });

  it('shows the conversations that mention the file name', async () => {
    listShares.mockResolvedValue(page([LIVE]));
    listSessions.mockResolvedValue({
      sessions: [{
        id: 'fs_one',
        session_key: 'web:one',
        name: 'quarterly review',
        platform: 'web',
        agent_type: 'codebuddy',
        active: false,
        live: false,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
        history_count: 4,
        last_message: null,
        match_snippet: '…wrote reports/q3.md…',
      }],
      active_keys: {},
    });
    await render();

    await click(container.querySelector('[data-testid="share-related"]'));

    // The search is by file name, which is what agents tend to mention.
    expect(listSessions).toHaveBeenCalledWith('proj-a', 'q3.md');
    expect(container.textContent).toContain('quarterly review');
    expect(container.textContent).toContain('wrote reports/q3.md');
  });

  it('appends the next page instead of replacing the first', async () => {
    listShares
      .mockResolvedValueOnce(page([LIVE], { total: 2 }))
      .mockResolvedValueOnce(page([DEAD], { total: 2 }));
    await render();

    expect(rows().length).toBe(1);
    await click(container.querySelector('[data-testid="shares-load-more"]'));

    // Second request asks for what is already shown, and the result lands
    // below the first page.
    expect(listShares).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 1, limit: 50 }));
    expect(rows().length).toBe(2);
  });

  it('shows the empty state when nothing has been shared', async () => {
    listShares.mockResolvedValue(page([]));
    await render();

    expect(container.querySelector('[data-testid="shares-empty"]')).not.toBeNull();
    expect(rows().length).toBe(0);
  });

  it('distinguishes "filtered everything out" from "nothing shared"', async () => {
    listShares
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page([]));
    await render();

    await click(container.querySelector('[data-testid="share-status-missing"]'));

    // Telling a user who just applied a filter that nothing was ever shared
    // hides the filter they need to clear.
    expect(container.querySelector('[data-testid="shares-no-match"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="shares-empty"]')).toBeNull();
  });
});
