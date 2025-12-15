# Publishing Guide

This guide covers how to publish new versions of `@walsys/cloudflare_worker-db_selector` to npm.

## Automated Publishing (Recommended)

The repository includes a GitHub Actions workflow that automatically publishes to npm when changes are pushed to the main branch. The workflow:

- Runs all tests to ensure quality
- Automatically detects if the version needs bumping
- Increments the patch version if the current version matches the published version
- Commits the version bump with `[skip ci]` to prevent recursive triggers
- Publishes to npm using OIDC authentication

**To publish**: Simply push or merge changes to the `main` branch. The workflow handles the rest.

## Manual Publishing (Advanced)

If you need to manually publish (e.g., for major/minor releases), follow these steps:

### Prerequisites

1. **npm Account**: You need an npm account with publish access to the `@walsys` scope
2. **npm Login**: Run `npm login` and authenticate
3. **Git Access**: Push access to the GitHub repository
4. **Clean Working Directory**: Ensure all changes are committed

## Pre-Publishing Checklist

- [ ] All tests pass (`npm test`)
- [ ] CHANGELOG.md is updated with new version
- [ ] README.md is up to date
- [ ] Version number follows [Semantic Versioning](https://semver.org/)
- [ ] All dependencies are correct in package.json

## Version Numbering

Follow [Semantic Versioning](https://semver.org/):

- **MAJOR** (1.0.0 → 2.0.0): Breaking changes
- **MINOR** (1.0.0 → 1.1.0): New features, backwards compatible
- **PATCH** (1.0.0 → 1.0.1): Bug fixes, backwards compatible

## Publishing Steps

### 1. Update Version Number

```bash
# For patch release (bug fixes)
npm version patch

# For minor release (new features)
npm version minor

# For major release (breaking changes)
npm version major
```

This will:
- Update `package.json` version
- Create a git commit with the version number
- Create a git tag

### 2. Update CHANGELOG.md

Add a new section for the version:

```markdown
## [1.0.1] - 2024-12-11

### Fixed
- Bug fix description

### Added
- New feature description

[1.0.1]: https://github.com/walsys/cloudflare_worker-db_selector/releases/tag/v1.0.1
```

Commit the changes:

```bash
git add CHANGELOG.md
git commit --amend --no-edit
```

### 3. Run Tests

```bash
npm test
```

Ensure all tests pass before publishing.

### 4. Publish to npm

```bash
npm publish
```

**Note**: The GitHub Actions workflow handles the `--access public` flag automatically. For manual publishing, you may need to add `--access public` for the first release of a scoped package.

### 5. Push to GitHub

```bash
git push origin main
git push origin --tags
```

### 6. Create GitHub Release

1. Go to https://github.com/walsys/cloudflare_worker-db_selector/releases/new
2. Select the tag you just created
3. Set release title to version number (e.g., "v1.0.1")
4. Copy relevant section from CHANGELOG.md to release notes
5. Click "Publish release"

## Verification

After publishing, verify the package:

1. **Check npm**: Visit https://www.npmjs.com/package/@walsys/cloudflare_worker-db_selector
2. **Test Installation**:
   ```bash
   npm install @walsys/cloudflare_worker-db_selector@latest
   ```
3. **Check Documentation**: Ensure README renders correctly on npm

## Rollback

If you need to rollback a published version:

```bash
# Deprecate the problematic version
npm deprecate @walsys/cloudflare_worker-db_selector@1.0.1 "Version has critical bug, use 1.0.2+"

# Publish a new fixed version
npm version patch
npm publish --access public
```

**Note**: You cannot unpublish a version after 72 hours, only deprecate it.

## Common Issues

### Authentication Error

```bash
npm login
```

Make sure you're logged in with an account that has access to the @walsys scope.

### Version Already Exists

If you get "Cannot publish over existing version", you need to increment the version:

```bash
npm version patch
npm publish --access public
```

### Access Denied

Contact the package maintainer to grant you publish access to the @walsys scope.

## Best Practices

1. **Test Before Publishing**: Always run tests and manually verify functionality
2. **Semantic Versioning**: Follow SemVer strictly
3. **Changelog**: Keep CHANGELOG.md up to date
4. **Git Tags**: Always create git tags for releases
5. **Release Notes**: Write clear release notes on GitHub
6. **Breaking Changes**: Document breaking changes clearly
7. **Deprecation**: Give users time before removing features

## Support

For issues with publishing:
- Check npm documentation: https://docs.npmjs.com/
- Contact package maintainers
- Review GitHub Actions (if CI/CD is set up)
