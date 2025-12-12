/**
 * Database Selector and Failover Library for Cloudflare Workers
 *
 * Provides automatic database selection and failover between primary and secondary
 * Hyperdrive connections based on health checks. Uses Cloudflare Cache API for
 * efficient caching of health check results.
 *
 * @module @walsys/cloudflare_worker-db_selector
 */

const CACHE_KEY = 'db_selector_health_check';
const CACHE_TTL = 60; // 60 seconds
let HEALTH_ENDPOINT = null; // Must be configured via configureHealthEndpoint()

/**
 * Configures the health check endpoint URL.
 * Must be called before using dbSelect().
 *
 * @param {string} url - The health check endpoint URL
 * @throws {Error} If url is not a valid string
 *
 * @example
 * import { configureHealthEndpoint } from '@walsys/cloudflare_worker-db_selector';
 *
 * configureHealthEndpoint('https://health.example.com/db_select');
 */
export function configureHealthEndpoint(url) {
  if (!url || typeof url !== 'string') {
    throw new Error('Health endpoint URL must be a non-empty string');
  }
  HEALTH_ENDPOINT = url;
}

/**
 * Database selection result from health check
 * @typedef {'PRIMARY' | 'SECONDARY' | 'FAULT'} DbSelection
 */

/**
 * Hyperdrive binding interface
 * @typedef {Object} HyperdriveBinding
 * @property {string} connectionString - PostgreSQL connection string
 */

/**
 * Selects the appropriate Hyperdrive database connection based on health check.
 * Uses Cloudflare Cache API (default TTL 60s) for efficient health check caching;
 * TTL is reduced to 5s when the health endpoint returns 'SECONDARY'.
 *
 * The health check endpoint should return one of three values:
 * - 'PRIMARY': Use the primary database
 * - 'SECONDARY': Use the secondary database
 * - 'FAULT': Both databases are unavailable (throws error)
 *
 * @param {HyperdriveBinding} primaryDb - Primary Hyperdrive binding
 * @param {HyperdriveBinding} secondaryDb - Secondary Hyperdrive binding
 * @param {Object} [log] - Optional logger instance (supports debug, info, error methods)
 * @returns {Promise<HyperdriveBinding>} The selected Hyperdrive connection
 * @throws {Error} If FAULT status or invalid response is received
 *
 * @example
 * import { dbSelect, configureHealthEndpoint } from '@walsys/cloudflare_worker-db_selector';
 *
 * configureHealthEndpoint('https://health.example.com/db_select');
 *
 * const selectedDb = await dbSelect(
 *   env.HYPERDRIVE_PRIMARY,
 *   env.HYPERDRIVE_SECONDARY,
 *   log
 * );
 *
 * const client = postgres(selectedDb.connectionString);
 */
export async function dbSelect(primaryDb, secondaryDb, log = null) {
  if (!HEALTH_ENDPOINT) {
    throw new Error('Health endpoint not configured. Call configureHealthEndpoint() first.');
  }

  try {
    // Try to get from cache first
    const cache = caches.default;
    const cacheUrl = new URL(HEALTH_ENDPOINT);
    const cacheRequest = new Request(cacheUrl.toString(), {
      method: 'GET',
    });

    let cachedResponse = await cache.match(cacheRequest);
    let selection;

    if (cachedResponse) {
      const cachedText = await cachedResponse.text();
      selection = cachedText.trim();
      log?.debug?.('DB selection from cache', { selection });
    } else {
      // Fetch from origin
      log?.debug?.('Cache miss, fetching from health endpoint');
      const response = await fetch(HEALTH_ENDPOINT, {
        method: 'GET',
        headers: {
          'Accept': 'text/plain',
        },
      });

      if (!response.ok) {
        throw new Error(`Health endpoint returned ${response.status}: ${response.statusText}`);
      }

      const responseText = await response.text();
      selection = responseText.trim();

      log?.info?.('DB selection from origin', { selection });

      // Use a shorter cache TTL when secondary is selected to allow faster
      // re-checking of the primary DB. Default TTL is kept for primary/other.
      const ttl = selection === 'SECONDARY' ? 5 : CACHE_TTL;

      const cacheResponse = new Response(selection, {
        headers: {
          'Cache-Control': `public, max-age=${ttl}`,
          'Content-Type': 'text/plain',
        },
      });

      await cache.put(cacheRequest, cacheResponse);
      log?.debug?.('Stored selection in cache', { ttl });
    }

    // Validate selection
    if (selection === 'FAULT') {
      throw new Error('Database health check returned FAULT - both databases unavailable');
    }

    if (selection !== 'PRIMARY' && selection !== 'SECONDARY') {
      throw new Error(`Invalid health check response: ${selection}`);
    }

    // Return the appropriate database
    const selectedDb = selection === 'PRIMARY' ? primaryDb : secondaryDb;
    log?.info?.('Database selected', {
      selection,
      connectionPreview: selectedDb.connectionString.substring(0, 30) + '...'
    });

    return selectedDb;
  } catch (error) {
    log?.error?.('Error in dbSelect', { error: error.message, stack: error.stack });
    throw error;
  }
}

/**
 * Handles database failover when primary DB fails.
 * Clears the cache and returns the secondary database if the current selection is PRIMARY.
 *
 * This function implements a simple failover strategy:
 * - If currently using PRIMARY and it fails, switch to SECONDARY
 * - If currently using SECONDARY and it fails, throw error (no further failover)
 * - Always clears the health check cache to force a fresh check on next request
 *
 * @param {HyperdriveBinding} primaryDb - Primary Hyperdrive binding
 * @param {HyperdriveBinding} secondaryDb - Secondary Hyperdrive binding
 * @param {DbSelection} currentSelection - The current DB selection that failed ('PRIMARY' or 'SECONDARY')
 * @param {Error} error - The error that triggered the failover
 * @param {Object} [log] - Optional logger instance (supports info, error methods)
 * @returns {Promise<HyperdriveBinding>} The secondary Hyperdrive connection
 * @throws {Error} If currentSelection is not PRIMARY (already using secondary, cannot failover further)
 *
 * @example
 * import { dbSelect, failover } from '@walsys/cloudflare_worker-db_selector';
 *
 * let currentSelection = 'PRIMARY';
 * try {
 *   const db = await dbSelect(env.HYPERDRIVE_PRIMARY, env.HYPERDRIVE_SECONDARY, log);
 *   // Use database...
 * } catch (error) {
 *   if (currentSelection === 'PRIMARY') {
 *     const failoverDb = await failover(
 *       env.HYPERDRIVE_PRIMARY,
 *       env.HYPERDRIVE_SECONDARY,
 *       currentSelection,
 *       error,
 *       log
 *     );
 *     // Retry with failoverDb...
 *   }
 * }
 */
export async function failover(primaryDb, secondaryDb, currentSelection, error, log = null) {
  try {
    // Clear the cache to avoid subsequent failures
    const cache = caches.default;
    const cacheUrl = new URL(HEALTH_ENDPOINT);
    const cacheRequest = new Request(cacheUrl.toString(), {
      method: 'GET',
    });

    const deleted = await cache.delete(cacheRequest);
    log?.info?.('Cache invalidated during failover', { deleted, key: CACHE_KEY });

    // Log the failover event
    log?.error?.('Database failover triggered', {
      currentSelection,
      error: error.message,
      stack: error.stack,
      action: currentSelection === 'PRIMARY' ? 'switching_to_secondary' : 'cannot_failover',
    });

    // Only failover if current selection was PRIMARY
    if (currentSelection === 'PRIMARY') {
      log?.info?.('Failing over to secondary database', {
        from: 'PRIMARY',
        to: 'SECONDARY',
      });
      return secondaryDb;
    } else {
      // If we were already using secondary, we can't failover further
      throw new Error('Failover failed: Already using secondary database, cannot failover further');
    }
  } catch (failoverError) {
    log?.error?.('Error during failover', {
      originalError: error.message,
      failoverError: failoverError.message,
      stack: failoverError.stack,
    });
    throw failoverError;
  }
}

/**
 * Invalidates the database selection cache.
 * Useful for manually triggering a fresh health check, typically called after
 * resolving database issues or during maintenance operations.
 *
 * @param {Object} [log] - Optional logger instance (supports info, error methods)
 * @returns {Promise<boolean>} True if cache was invalidated, false otherwise
 *
 * @example
 * import { invalidateCache } from '@walsys/cloudflare_worker-db_selector';
 *
 * // After fixing database issues, force a fresh health check
 * const wasCleared = await invalidateCache(log);
 * if (wasCleared) {
 *   console.log('Cache cleared, next request will fetch fresh health status');
 * }
 */
export async function invalidateCache(log = null) {
  try {
    const cache = caches.default;
    const cacheUrl = new URL(HEALTH_ENDPOINT);
    const cacheRequest = new Request(cacheUrl.toString(), {
      method: 'GET',
    });

    const deleted = await cache.delete(cacheRequest);
    log?.info?.('Cache manually invalidated', { deleted, key: CACHE_KEY });

    return deleted;
  } catch (error) {
    log?.error?.('Error invalidating cache', { error: error.message, stack: error.stack });
    throw error;
  }
}

/**
 * Gets the current selection from cache without making a new health check request.
 * Useful for monitoring and debugging purposes.
 *
 * @param {Object} [log] - Optional logger instance
 * @returns {Promise<DbSelection|null>} The cached selection or null if not cached
 *
 * @example
 * import { getCachedSelection } from '@walsys/cloudflare_worker-db_selector';
 *
 * const cached = await getCachedSelection(log);
 * if (cached) {
 *   console.log('Currently using:', cached);
 * } else {
 *   console.log('No cached selection, will fetch on next dbSelect call');
 * }
 */
export async function getCachedSelection(log = null) {
  try {
    const cache = caches.default;
    const cacheUrl = new URL(HEALTH_ENDPOINT);
    const cacheRequest = new Request(cacheUrl.toString(), {
      method: 'GET',
    });

    const cachedResponse = await cache.match(cacheRequest);
    if (cachedResponse) {
      const selection = await cachedResponse.text();
      return selection.trim();
    }
    return null;
  } catch (error) {
    log?.error?.('Error getting cached selection', { error: error.message });
    return null;
  }
}
