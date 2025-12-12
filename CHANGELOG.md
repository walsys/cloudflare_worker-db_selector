# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2024-12-11

### Added
- Initial release of `@walsys/cloudflare_worker-db_selector`
- `dbSelect()` function for automatic database selection based on health checks
- `failover()` function for automatic failover to secondary database
- `invalidateCache()` function for manual cache invalidation
- `getCachedSelection()` function for monitoring cached selection
- Cloudflare Cache API integration with 60-second TTL
- Comprehensive JSDoc documentation
- TypeScript type definitions via JSDoc
- Support for optional logging integration
- Full test suite with Vitest
- Comprehensive README with examples
- MIT license

### Features
- Health check-based database selection
- Intelligent caching (60s TTL)
- Automatic failover on primary database failure
- Zero dependencies
- Cloudflare Workers native implementation
- Hyperdrive support

[1.0.0]: https://github.com/walsys/cloudflare_worker-db_selector/releases/tag/v1.0.0
