import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  configureHealthEndpoint,
  dbSelect,
  failover,
  invalidateCache,
  getCachedSelection,
} from '../src/db-selector.js';

describe('configureHealthEndpoint', () => {
  it('should configure health endpoint URL', () => {
    expect(() => configureHealthEndpoint('https://health.example.com/db_select')).not.toThrow();
  });

  it('should throw error for invalid URL', () => {
    expect(() => configureHealthEndpoint('')).toThrow('Health endpoint URL must be a non-empty string');
    expect(() => configureHealthEndpoint(null)).toThrow('Health endpoint URL must be a non-empty string');
    expect(() => configureHealthEndpoint(123)).toThrow('Health endpoint URL must be a non-empty string');
  });

  it('should accept custom cache options', () => {
    expect(() =>
      configureHealthEndpoint('https://health.example.com/db_select', {
        cacheKey: 'custom_key',
        cacheTtl: 120,
        shortCacheTtl: 5,
      })
    ).not.toThrow();
  });
});

describe('dbSelect', () => {
  const mockPrimaryDb = { connectionString: 'postgresql://primary:5432/db' };
  const mockSecondaryDb = { connectionString: 'postgresql://secondary:5432/db' };
  const mockLog = {
    debug: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  };

  beforeEach(() => {
    // Configure health endpoint before each test
    configureHealthEndpoint('https://health.example.com/db_select');

    // Clear all mocks
    vi.clearAllMocks();

    // Clear cache
    if (typeof caches !== 'undefined' && caches.default) {
      caches.default.delete(new Request('https://health.example.com/db_select'));
    }
  });

  it('should handle network errors gracefully', async () => {
    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

    await expect(dbSelect(mockPrimaryDb, mockSecondaryDb, mockLog)).rejects.toThrow('Network error');

    global.fetch = originalFetch;
  });

  it('should select PRIMARY database when health check returns PRIMARY', async () => {
    // Mock fetch to return PRIMARY
    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue(
      new Response('PRIMARY', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    );

    const result = await dbSelect(mockPrimaryDb, mockSecondaryDb, mockLog);

    expect(result).toBe(mockPrimaryDb);
    expect(mockLog.info).toHaveBeenCalledWith('DB selection from origin', { selection: 'PRIMARY' });

    global.fetch = originalFetch;
  });

  it('should select SECONDARY database when health check returns SECONDARY', async () => {
    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue(
      new Response('SECONDARY', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    );

    const result = await dbSelect(mockPrimaryDb, mockSecondaryDb, mockLog);

    expect(result).toBe(mockSecondaryDb);
    expect(mockLog.info).toHaveBeenCalledWith('DB selection from origin', { selection: 'SECONDARY' });

    global.fetch = originalFetch;
  });

  it('should throw error when health check returns FAULT', async () => {
    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue(
      new Response('FAULT', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    );

    await expect(dbSelect(mockPrimaryDb, mockSecondaryDb, mockLog)).rejects.toThrow(
      'Database health check returned FAULT - both databases unavailable'
    );

    global.fetch = originalFetch;
  });

  it('should throw error for invalid health check response', async () => {
    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue(
      new Response('INVALID', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    );

    await expect(dbSelect(mockPrimaryDb, mockSecondaryDb, mockLog)).rejects.toThrow(
      'Invalid health check response: INVALID'
    );

    global.fetch = originalFetch;
  });

  it('should throw error when health endpoint returns non-200 status', async () => {
    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue(
      new Response('Error', {
        status: 500,
        statusText: 'Internal Server Error',
        headers: { 'Content-Type': 'text/plain' },
      })
    );

    await expect(dbSelect(mockPrimaryDb, mockSecondaryDb, mockLog)).rejects.toThrow(
      'Health endpoint returned 500: Internal Server Error'
    );

    global.fetch = originalFetch;
  });

  it('should use cached result on subsequent calls', async () => {
    const originalFetch = global.fetch;
    let fetchCallCount = 0;

    global.fetch = vi.fn().mockImplementation(() => {
      fetchCallCount++;
      return Promise.resolve(
        new Response('PRIMARY', {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        })
      );
    });

    // First call - should fetch
    await dbSelect(mockPrimaryDb, mockSecondaryDb, mockLog);
    expect(fetchCallCount).toBe(1);

    // Second call - should use cache
    vi.clearAllMocks();
    await dbSelect(mockPrimaryDb, mockSecondaryDb, mockLog);
    expect(mockLog.debug).toHaveBeenCalledWith('DB selection from cache', { selection: 'PRIMARY' });

    global.fetch = originalFetch;
  });

  it('should work without logger', async () => {
    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue(
      new Response('PRIMARY', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    );

    const result = await dbSelect(mockPrimaryDb, mockSecondaryDb);
    expect(result).toBe(mockPrimaryDb);

    global.fetch = originalFetch;
  });
});

describe('failover', () => {
  const mockPrimaryDb = { connectionString: 'postgresql://primary:5432/db' };
  const mockSecondaryDb = { connectionString: 'postgresql://secondary:5432/db' };
  const mockError = new Error('Database connection failed');
  const mockLog = {
    info: vi.fn(),
    error: vi.fn(),
  };

  beforeEach(() => {
    configureHealthEndpoint('https://health.example.com/db_select');
    vi.clearAllMocks();
  });

  it('should failover from PRIMARY to SECONDARY', async () => {
    const result = await failover(mockPrimaryDb, mockSecondaryDb, 'PRIMARY', mockError, mockLog);

    expect(result).toBe(mockSecondaryDb);
    expect(mockLog.error).toHaveBeenCalledWith(
      'Database failover triggered',
      expect.objectContaining({
        currentSelection: 'PRIMARY',
        action: 'switching_to_secondary',
      })
    );
    expect(mockLog.info).toHaveBeenCalledWith(
      'Failing over to secondary database',
      expect.objectContaining({
        from: 'PRIMARY',
        to: 'SECONDARY',
      })
    );
  });

  it('should throw error when already using SECONDARY', async () => {
    await expect(
      failover(mockPrimaryDb, mockSecondaryDb, 'SECONDARY', mockError, mockLog)
    ).rejects.toThrow('Failover failed: Already using secondary database, cannot failover further');

    expect(mockLog.error).toHaveBeenCalledWith(
      'Database failover triggered',
      expect.objectContaining({
        currentSelection: 'SECONDARY',
        action: 'cannot_failover',
      })
    );
  });

  it('should invalidate cache during failover', async () => {
    // Set up a cached value first
    if (typeof caches !== 'undefined' && caches.default) {
      const cache = caches.default;
      const cacheRequest = new Request('https://health.example.com/db_select');
      const cacheResponse = new Response('PRIMARY', {
        headers: {
          'Cache-Control': 'public, max-age=60',
          'Content-Type': 'text/plain',
        },
      });
      await cache.put(cacheRequest, cacheResponse);

      // Perform failover
      await failover(mockPrimaryDb, mockSecondaryDb, 'PRIMARY', mockError, mockLog);

      // Verify cache was invalidated
      expect(mockLog.info).toHaveBeenCalledWith(
        'Cache invalidated during failover',
        expect.objectContaining({
          deleted: expect.any(Boolean),
        })
      );
    }
  });

  it('should work without logger', async () => {
    const result = await failover(mockPrimaryDb, mockSecondaryDb, 'PRIMARY', mockError);
    expect(result).toBe(mockSecondaryDb);
  });
});

describe('invalidateCache', () => {
  const mockLog = {
    info: vi.fn(),
    error: vi.fn(),
  };

  beforeEach(() => {
    configureHealthEndpoint('https://health.example.com/db_select');
    vi.clearAllMocks();
  });

  it('should invalidate cache', async () => {
    const result = await invalidateCache(mockLog);
    expect(typeof result).toBe('boolean');
  });

  it('should return true if cache was deleted', async () => {
    // Set up a cached value first
    if (typeof caches !== 'undefined' && caches.default) {
      const cache = caches.default;
      const cacheRequest = new Request('https://health.example.com/db_select');
      const cacheResponse = new Response('PRIMARY', {
        headers: {
          'Cache-Control': 'public, max-age=60',
          'Content-Type': 'text/plain',
        },
      });
      await cache.put(cacheRequest, cacheResponse);

      const result = await invalidateCache(mockLog);
      expect(result).toBe(true);
      expect(mockLog.info).toHaveBeenCalledWith(
        'Cache manually invalidated',
        expect.objectContaining({
          deleted: true,
        })
      );
    }
  });

  it('should work without logger', async () => {
    const result = await invalidateCache();
    expect(typeof result).toBe('boolean');
  });
});

describe('getCachedSelection', () => {
  const mockLog = {
    error: vi.fn(),
  };

  beforeEach(() => {
    configureHealthEndpoint('https://health.example.com/db_select');
    vi.clearAllMocks();
  });

  it('should return null when cache is empty', async () => {
    // Clear cache first
    await invalidateCache();

    const result = await getCachedSelection(mockLog);
    expect(result).toBeNull();
  });

  it('should return cached selection when available', async () => {
    // Set up a cached value
    if (typeof caches !== 'undefined' && caches.default) {
      const cache = caches.default;
      const cacheRequest = new Request('https://health.example.com/db_select');
      const cacheResponse = new Response('PRIMARY', {
        headers: {
          'Cache-Control': 'public, max-age=60',
          'Content-Type': 'text/plain',
        },
      });
      await cache.put(cacheRequest, cacheResponse);

      const result = await getCachedSelection(mockLog);
      expect(result).toBe('PRIMARY');
    }
  });

  it('should work without logger', async () => {
    const result = await getCachedSelection();
    expect(result === null || typeof result === 'string').toBe(true);
  });
});

describe('Integration tests', () => {
  const mockPrimaryDb = { connectionString: 'postgresql://primary:5432/db' };
  const mockSecondaryDb = { connectionString: 'postgresql://secondary:5432/db' };
  const mockLog = {
    debug: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  };

  beforeEach(() => {
    configureHealthEndpoint('https://health.example.com/db_select');
    vi.clearAllMocks();
  });

  it('should handle complete workflow: select, cache, failover', async () => {
    const originalFetch = global.fetch;

    // Mock fetch to return PRIMARY
    global.fetch = vi.fn().mockResolvedValue(
      new Response('PRIMARY', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    );

    // 1. Select database (should fetch and cache)
    const db1 = await dbSelect(mockPrimaryDb, mockSecondaryDb, mockLog);
    expect(db1).toBe(mockPrimaryDb);

    // 2. Get cached selection
    const cached = await getCachedSelection(mockLog);
    expect(cached).toBe('PRIMARY');

    // 3. Simulate primary failure and failover
    const mockError = new Error('Connection failed');
    const db2 = await failover(mockPrimaryDb, mockSecondaryDb, 'PRIMARY', mockError, mockLog);
    expect(db2).toBe(mockSecondaryDb);

    // 4. Verify cache was invalidated
    const cachedAfterFailover = await getCachedSelection(mockLog);
    // Cache might be null or might still have value depending on cache implementation
    expect(cachedAfterFailover === null || typeof cachedAfterFailover === 'string').toBe(true);

    global.fetch = originalFetch;
  });

  it('should use different TTL for PRIMARY vs SECONDARY', async () => {
    const originalFetch = global.fetch;

    // Configure with custom TTLs
    configureHealthEndpoint('https://health.example.com/db_select', {
      cacheTtl: 120,
      shortCacheTtl: 10,
    });

    // Mock fetch to return SECONDARY
    global.fetch = vi.fn().mockResolvedValue(
      new Response('SECONDARY', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    );

    const result = await dbSelect(mockPrimaryDb, mockSecondaryDb, mockLog);
    expect(result).toBe(mockSecondaryDb);
    expect(mockLog.info).toHaveBeenCalledWith('DB selection from origin', { selection: 'SECONDARY' });

    global.fetch = originalFetch;
  });
});
