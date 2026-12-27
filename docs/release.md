# Releasing Kaori

The Worker, npm package and Raycast Store listing have separate release steps. Publish the API and site first so the clients have a working service. The checks below prepare files locally. A passing check cannot confirm the production account, a Store submission or a real clipboard operation.

## Check a clean checkout

Use the pnpm version in [package.json](../package.json) and a current Node.js LTS release. The catalog and evaluation vectors are already in the repository. The offline build and benchmark need no model keys or subscriptions.

```sh
pnpm install --frozen-lockfile
pnpm peers check
pnpm audit
pnpm typecheck
pnpm test
pnpm build
pnpm validate:bundle
node tools/factory/display-captions.mjs
pnpm factory:eval --gate
pnpm benchmark
```

Check the [benchmark](benchmark.md) for SIMD parity, latency, and semantic/lexical scores on the 216 frozen golden queries. The standalone evaluation gate compares with the scores in the local manifest. For later releases, [compare with the previous release](catalog-factory.md#regression-checks) before promoting a candidate.

Rebuild in a temporary directory. Compare the hashes or the files themselves. The test suite also recompiles the [WebAssembly source](../apps/api/src/dot.wat) and checks the committed binary. Run `pnpm --filter @kaori/api build:wasm` if you intentionally change that source.

```sh
out=$(mktemp -d)
pnpm factory:bundle --output="$out/bundle"
cmp data/published/catalog.json "$out/bundle/catalog.json"
cmp data/published/vectors_int8.bin "$out/bundle/vectors_int8.bin"
cmp data/published/manifest.json "$out/bundle/manifest.json"
cmp NOTICE apps/web/dist/notice.txt
pnpm --filter @kaori/api exec wrangler deploy --env="" --dry-run --outdir="$out/worker"
pnpm --filter @kaori/api exec wrangler deploy --env="" --dry-run --outfile="$out/worker.bundle"
pnpm --filter @kaori/api exec wrangler check startup --env="" --worker="$out/worker.bundle" --outfile="$out/startup.cpuprofile"
```

Inspect the bindings and the size of the output. Check [Worker limits](https://developers.cloudflare.com/workers/platform/limits/) for the target account. A local startup profile and warm ranking timings cannot establish production CPU usage. Exercise the five language routes and `/notice.txt` with `pnpm dev:api`. Local development uses keyword fallback without a live AI binding. See the [API contract](data-contract.md#http-api).

Include the matching display files (`data/factory/display-captions.json` and `data/factory/latest-memes.json`, see [hosted pipeline](growth.md)) in a release and its rollback. Check that localized queries return `display_lang`, the translated caption and category label with the same IDs and scores as the original API. Check the homepage against the latest verified list in each language. Use the public API origin for packaged clients and keep any loopback preview builds local.

With Chrome installed, run `pnpm --filter @kaori/web test:browse` after building the site. To exercise WebKit, run the same command with `--webkit` and point `WEBKIT_EXECUTABLE_PATH` at a compatible Playwright WebKit executable if needed. These tests use the built pages, local API and a substitute clipboard. Check the real clipboard separately.

## Prepare clients without publishing

The CLI archive contains the executable, package manifest, README and MIT license. Use a temporary install prefix to leave global commands untouched.

```sh
out=$(mktemp -d)
(cd apps/cli && npm pack --pack-destination "$out")
version=$(node -p "require('./apps/cli/package.json').version")
archive="$out/byungi-kaori-$version.tgz"
npm install --prefix "$out/check" --no-save --ignore-scripts "$archive"
"$out/check/node_modules/.bin/kaori" --version
"$out/check/node_modules/.bin/kao" "고마워" -1 --url http://127.0.0.1:8787
shasum -a 256 "$archive"
```

Prepare the [standalone Raycast source and local install file](../apps/raycast/STORE.md). Keep the npm lockfile with the exported source. Check the logged-in Raycast author, native paste, clipboard and local inbox with a temporary file. Capture the actual Raycast window before submission.

## After release approval

Coordinate a manual catalog release with the [biweekly job](growth.md#hosted-biweekly-updates). Its generation step checks that production matches the manifest on `main` before spending money. Merging a new catalog alone does not deploy it. Record any difference first, check that the release includes intervening updates, and verify that `main` and the live bundle agree again before the next run. Avoid publishing two versions concurrently.

1. **Record the current release.** Save the active Worker deployment ID, serving bundle, corresponding source revision, site assets and enabled installation links. Check `GET /v1/health` before making any changes.
2. **Confirm the targets.** Verify the Cloudflare account, `kaori.byungi.dev` route, AI binding, static assets and `kaori-telemetry` D1 binding in [Wrangler configuration](../apps/api/wrangler.jsonc). Review the [existing tables](../apps/api/migrations/0001_telemetry.sql) and apply the additive [browse migration](../apps/api/migrations/0002_browse.sql) to the intended database before enabling browse telemetry. It leaves search and copy history intact. An old Worker can run with the extra table.
3. **Release the Worker and site together.** Build the tested revision with the intended public origin and installation flags. Run `pnpm --filter @kaori/api exec wrangler deploy --env=""` only for the approved publication. The default environment targets the custom domain. Verify the new bundle version, count, model and dimensions against the [manifest](../data/published/manifest.json).
4. **Verify live behavior.** Check all five routes, the credits file, keyboard navigation, narrow screens and copy. A health response only confirms binding presence. Run a small authorized search sample with `DNT: 1`, inspect `X-Kaori-Mode` and `X-Kaori-Bundle`, and compare semantic results with the candidate. Monitor CPU, memory, model errors, fallback frequency and D1 failures. Keep sensitive data out of searches.
5. **Release the CLI.** Confirm the npm identity, package scope, version availability and authentication requirements. Run `npm publish "$archive" --access public` with the verified archive from the temporary directory above. Check the registry checksum and test a fresh install of that version. Verify both commands before enabling the npm link.
6. **Publish Raycast updates separately.** Deploy the Worker first. The extension fails without its `/v1/raycast` route. Follow the [submission instructions](../apps/raycast/STORE.md). After review, open the [Store listing](https://www.raycast.com/byungi/kaori) and check search, paste and copy in the installed command.

### Site settings

`KAORI_SITE_URL` is an HTTP(S) origin used for canonical URLs and the sitemap. It defaults to the homepage. Set the following two variables in the build process for each channel that is already live. Leave the others unset. The site shows a source link for pending channels.

| Build variable | Value after verification |
| --- | --- |
| `KAORI_NPM_LIVE` | `1` enables copying the npm install command. |
| `KAORI_RAYCAST_URL` | The actual HTTPS listing URL under `www.raycast.com/<author>/<extension>`. |

The biweekly workflow reads the repository variable `KAORI_RAYCAST_URL`. For a manual production build, pass both live settings explicitly.

```sh
KAORI_NPM_LIVE=1 KAORI_RAYCAST_URL=https://www.raycast.com/byungi/kaori pnpm --filter @kaori/web... run build
```

Check the Store link and npm command on all five locales before and after deploying. Keep the [Raycast heading](../README.md#raycast) for older site links. A manual workflow run with publishing disabled only tests the build.

## Rollback

For an isolated browse UI issue, build the site with `KAORI_BROWSE=0` to hide the entry point and open saved browse URLs in ordinary search. This setting only affects the site. A build with a pre-taxonomy manifest also hides browsing automatically. Check home, search and copy in each locale.

If searches fail, responses are mismatched or resource errors rise, restore the previous Worker deployment including its assets. Verify the [health endpoint](https://kaori.byungi.dev/v1/health) and test both semantic search and fallback. Restore the matching source, catalog, manifest and vectors together when rebuilding. Keep D1 events intact. Cached client results may persist until they expire, including up to 24 hours in Raycast.

If a client package is faulty, disable its install link on the next site build and prepare a corrected version. For Raycast, also clear the repository variable so a later catalog release keeps the source link. Keep the original tarball and its checksum for diagnosis. An API rollback does not undo a client publication.
