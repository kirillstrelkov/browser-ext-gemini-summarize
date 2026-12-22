set dotenv-load

# List available recipes
default:
    @just --list

# Run ESLint and unit tests
check:
    npm run lint
    npm test

# Build release zips for Firefox and Chrome
build:
    npm run release

# Prepare the Firefox extension directory in dist/ff-ext-gemini-summarize
build-ff:
    npm run dist:ff:prepare

# Validate the Firefox extension with Mozilla's web-ext linter
lint-ff: build-ff
    npx --yes web-ext lint --source-dir dist/ff-ext-gemini-summarize

# Submit and sign the Firefox extension on AMO (channel: listed | unlisted)
deploy-ff channel="listed": check lint-ff
    #!/usr/bin/env bash
    set -euo pipefail
    : "${AMO_JWT_ISSUER:?Set AMO_JWT_ISSUER in .env or environment (https://addons.mozilla.org/developers/addon/api/key/)}"
    : "${AMO_JWT_SECRET:?Set AMO_JWT_SECRET in .env or environment (https://addons.mozilla.org/developers/addon/api/key/)}"

    args=(
        --source-dir dist/ff-ext-gemini-summarize
        --artifacts-dir dist/ff-signed
        --channel "{{ channel }}"
        --api-key "$AMO_JWT_ISSUER"
        --api-secret "$AMO_JWT_SECRET"
    )

    if [[ -f amo-metadata.json ]]; then
        args+=(--amo-metadata amo-metadata.json)
    fi

    npx --yes web-ext sign "${args[@]}"
