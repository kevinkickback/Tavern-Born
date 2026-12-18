import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'

const readWorkflow = (name: string) =>
  readFile(resolve(process.cwd(), '.github', 'workflows', name), 'utf8')

describe('trusted workflow policy', () => {
  test.each([
    'success',
    'failure',
    'cancelled',
    'skipped',
    '',
    'unexpected',
    undefined,
  ])('required browser aggregate fails closed for result %s', async (result) => {
    const workflow = await readWorkflow('ci.yml')
    const aggregate = workflow.slice(workflow.indexOf('\n  e2e:'))
    expect(aggregate).toContain('needs: [changes, browser]')
    expect(aggregate).toContain('always() && !github.event.pull_request.draft')
    expect(workflow).toContain('fail-fast: false')
    expect(workflow).not.toContain('continue-on-error')
    expect(aggregate).toContain('run: node scripts/ci/check-results.ts browser')
    const env = { ...process.env }
    env.NEEDS_RESULTS = JSON.stringify({
      changes: { result: 'success', outputs: { mode: 'code' } },
      browser: { result },
    })
    const child = spawnSync(process.execPath, ['scripts/ci/check-results.ts', 'browser'], {
      env,
      encoding: 'utf8',
    })
    expect(child.error).toBeUndefined()
    expect(child.status).toBe(result === 'success' ? 0 : 1)
  })

  test('runs protected CI for pull requests targeting main without a custom merge workflow', async () => {
    const workflow = await readWorkflow('ci.yml')

    expect(workflow).toContain('pull_request:')
    expect(workflow).toContain('branches: [main]')
    expect(workflow).not.toContain('branches: [dev, main]')
    expect(workflow).toContain("if: '!github.event.pull_request.draft'")
    expect(workflow).toContain('name: Code checks, build & coverage')
    expect(workflow).toContain('name: Browser & desktop checks')
    expect(workflow).toContain(
      ['group: ci-pr-$', '{{ github.event.pull_request.number }}'].join(''),
    )
    expect(workflow).toContain('cancel-in-progress: true')
    const bundleIndex = workflow.indexOf('name: Enforce bundle budgets')
    const coverageIndex = workflow.indexOf('name: Merge coverage and enforce thresholds')
    expect(bundleIndex).toBeGreaterThanOrEqual(0)
    expect(coverageIndex).toBeGreaterThanOrEqual(0)
    expect(bundleIndex).toBeLessThan(coverageIndex)
    await expect(readWorkflow('merge.yml')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  test('starts a protected release from a merged version bump or recovery dispatch', async () => {
    const workflow = await readWorkflow('release.yml')

    expect(workflow).toContain('repository_dispatch:')
    expect(workflow).toContain('types: [release-requested]')
    expect(workflow).not.toContain('workflow_dispatch:')
    expect(workflow).not.toContain('replace_unpublished')
    expect(workflow).not.toContain('REPLACE_UNPUBLISHED')
    expect(workflow).not.toContain('release-merged')
    expect(workflow).not.toContain('rebuild-release')
    expect(workflow).toContain('\n  push:\n    branches: [main]\n    paths: [package.json]')
    expect(workflow).toContain("if: github.event_name == 'push'")
    expect(workflow).toContain('HEAD^:package.json')
    expect(workflow).toContain('HEAD^ HEAD -- README.md docs/changelog.md')
    expect(workflow).toContain('badge/Latest-v$version-')
    expect(workflow).toContain('commits/$SOURCE_SHA/pulls')
    expect(workflow).toContain('.merge_commit_sha')
    expect(workflow).toContain(
      'node scripts/check-release.mjs --previous-version "$before_version"',
    )
    expect(workflow).toContain("!cancelled() && (github.event_name == 'repository_dispatch'")
    expect(workflow).toContain("needs.release-pr.outputs.ready == 'true'")
    expect(workflow).toContain('A full main source SHA is required.')
    expect(workflow).toContain("github.rest.repos.getBranch({ owner, repo, branch: 'main' })")
    expect(workflow).toContain('branch.commit.sha !== sourceSha')
    expect(workflow).toContain('--published-tags-file release-metadata/published-tags.txt')
  })

  test('builds before safely creating a clean unpublished draft', async () => {
    const workflow = await readWorkflow('release.yml')

    expect(workflow).toContain('uses: ./.github/workflows/tauri-candidates.yml')
    expect(workflow).toContain('needs: [validate-source, release-state, sign-updates]')
    expect(workflow).toContain('name: Create draft from completed artifacts')
    expect(workflow).toContain(
      ['pattern: tauri-candidates-*-$', '{{ needs.validate-source.outputs.source_sha }}'].join(''),
    )
    expect(workflow).toContain('release-metadata/release-notes.md')
    expect(workflow).toContain('release-metadata/published-tags.txt')
    expect(workflow.match(/overwrite: true/g)).toHaveLength(2)
    expect(workflow).toContain('Verify the release asset inventory against the downloaded bytes')
    const assetNames = workflow
      .match(/\(\.files \| map\(\.name\) \| sort\) == \(\[([\s\S]*?)\] \| sort\)/)?.[1]
      .split(',')
      .map((name) => name.trim())
    expect(assetNames).toEqual([
      String.raw`"Tavern-Born-Setup-\($version).exe"`,
      String.raw`"Tavern-Born-\($version)-windows-x64-updater.nsis.zip"`,
      String.raw`"Tavern-Born-\($version)-windows-x64.zip"`,
      String.raw`"Tavern-Born-\($version)-arm64.dmg"`,
      String.raw`"Tavern-Born_\($version)_amd64.AppImage"`,
      String.raw`"tavern-born_\($version)_amd64.deb"`,
      '"latest.yml"',
      '"latest-linux.yml"',
      '"tauri-updates.json"',
    ])
    expect(workflow).toContain(
      ['test "$', '{#assets[@]}" -eq "$', '{#inventory_rows[@]}"'].join(''),
    )
    expect(workflow).toContain('Expected exactly one draft for $RELEASE_TAG')
    expect(workflow).toContain('draft(s) already exist for $RELEASE_TAG')
    expect(workflow).toContain('inspect and remove the unpublished tag before rerunning')
    expect(workflow).toContain('main changed while release artifacts were building')
    expect(workflow).toContain(
      ['initial_tag_state: $', '{{ steps.state.outputs.initial_tag_state }}'].join(''),
    )
    expect(workflow).toContain(
      ['initial_tag_sha: $', '{{ steps.state.outputs.initial_tag_sha }}'].join(''),
    )
    expect(workflow).not.toContain('initial_release_fingerprint')

    const buildJob = workflow.slice(
      workflow.indexOf('\n  build:'),
      workflow.indexOf('\n  publish-release:'),
    )
    const validateJob = workflow.slice(
      workflow.indexOf('\n  validate-source:'),
      workflow.indexOf('\n  release-state:'),
    )
    expect(validateJob).toContain('permissions:\n      contents: read')
    expect(validateJob).toContain('node scripts/check-release.mjs')
    expect(validateJob).not.toContain('contents: write')
    const fetchTagsIndex = validateJob.indexOf('Fetch published release tags')
    const validateReleaseIndex = validateJob.indexOf('Validate release version and changelog')
    const preserveNotesIndex = validateJob.indexOf('Preserve validated release notes')
    expect(fetchTagsIndex).toBeGreaterThan(-1)
    expect(fetchTagsIndex).toBeLessThan(validateReleaseIndex)
    expect(validateReleaseIndex).toBeLessThan(preserveNotesIndex)
    const fetchTagsStep = validateJob.slice(fetchTagsIndex, validateReleaseIndex)
    const validateReleaseStep = validateJob.slice(validateReleaseIndex, preserveNotesIndex)
    expect(fetchTagsStep).toContain('GH_TOKEN')
    expect(fetchTagsStep).not.toContain('scripts/check-release.mjs')
    expect(validateReleaseStep).toContain('scripts/check-release.mjs')
    expect(validateReleaseStep).not.toContain('GH_TOKEN')

    const releaseStateJob = workflow.slice(
      workflow.indexOf('\n  release-state:'),
      workflow.indexOf('\n  build:'),
    )
    expect(releaseStateJob).toContain('permissions:\n      contents: write')
    expect(releaseStateJob).not.toContain('actions/checkout')
    expect(releaseStateJob).not.toContain('scripts/check-release.mjs')

    expect(buildJob).toContain('permissions:\n      contents: read')
    expect(buildJob).not.toContain('GH_TOKEN')
    expect(buildJob).not.toContain('contents: write')

    const publishJob = workflow.slice(
      workflow.indexOf('\n  publish-release:'),
      workflow.indexOf('\n  verify-release:'),
    )
    expect(publishJob).not.toContain('actions/checkout')
    expect(publishJob).toContain('contents: write')
    expect(publishJob).not.toContain('REPLACE_UNPUBLISHED')
    expect(publishJob).not.toContain('assert_unchanged_draft')
    expect(publishJob).toContain('"$tag_sha" != "$INITIAL_TAG_SHA"')
    expect(publishJob).toContain('Tag $RELEASE_TAG changed after release preparation')
    expect(publishJob).toContain('Tag $RELEASE_TAG was created after release preparation')
    expect(publishJob).toContain('assert_no_releases()')
    expect(publishJob).toContain('assert_published_versions_unchanged()')
    expect(publishJob).toContain('Published stable releases changed while artifacts were building')
    expect(publishJob).toContain('A release for $RELEASE_TAG appeared while this run was active')
    expect(publishJob.match(/assert_no_releases/g)?.length).toBeGreaterThanOrEqual(3)
    expect(publishJob.match(/assert_published_versions_unchanged/g)?.length).toBeGreaterThanOrEqual(
      3,
    )
    expect(publishJob.match(/assert_current_main/g)?.length).toBeGreaterThanOrEqual(4)
    expect(publishJob).not.toContain(
      'gh api --method DELETE "repos/$GITHUB_REPOSITORY/git/refs/tags/$RELEASE_TAG"',
    )
    expect(publishJob).toContain('gh release create "$RELEASE_TAG" release-artifacts/*')
    expect(publishJob).toContain('Tag $RELEASE_TAG no longer points to $SOURCE_SHA')
    expect(publishJob).toContain('--draft --title "$RELEASE_TAG"')
    expect(publishJob).toContain('Tag $RELEASE_TAG moved during draft creation')
    expect(publishJob).toContain('[[ -f "$path" && ! -L "$path" ]]')
    expect(publishJob).toContain('sha256sum --check')
    expect(publishJob).not.toContain('gh api --method DELETE')
    expect(publishJob).not.toContain('gh api --method PATCH')
    expect(publishJob).not.toContain('gh release upload')

    const validateIndex = publishJob.indexOf(
      'Verify the release asset inventory against the downloaded bytes',
    )
    const attestIndex = publishJob.indexOf('Attest build provenance')
    const mutateIndex = publishJob.indexOf('Create draft from completed artifacts')
    const createDraftIndex = publishJob.indexOf('gh release create "$RELEASE_TAG"')
    const verifyCreatedTagIndex = publishJob.indexOf('Tag $RELEASE_TAG moved during draft creation')
    expect(validateIndex).toBeGreaterThan(-1)
    expect(validateIndex).toBeLessThan(attestIndex)
    expect(attestIndex).toBeLessThan(mutateIndex)
    expect(createDraftIndex).toBeGreaterThan(mutateIndex)
    expect(verifyCreatedTagIndex).toBeGreaterThan(createDraftIndex)

    expect(workflow).toContain('Uploaded draft assets differ from the tested cutover inventory.')
    expect(workflow).toContain('Release notes do not match the validated changelog.')
  })

  test('packages the shared Windows release only after protected publisher signing', async () => {
    const [release, candidates] = await Promise.all([
      readWorkflow('release.yml'),
      readWorkflow('tauri-candidates.yml'),
    ])
    const sign = release.slice(
      release.indexOf('\n  sign-windows-publisher:'),
      release.indexOf('\n  assemble-windows-upgrade:'),
    )
    const pack = release.slice(
      release.indexOf('\n  assemble-windows-upgrade:'),
      release.indexOf('\n  sign-updates:'),
    )
    expect(candidates).toContain('--shared-unsigned')
    expect(candidates).not.toContain('TAURI_SIGNING_PRIVATE_KEY')
    expect(sign).toContain('environment: tauri-release-signing')
    expect(sign).toContain('release-shared-windows-upgrade.mjs sign')
    expect(pack).toContain('needs: [validate-source, build, sign-windows-publisher]')
    expect(pack).toContain('release-shared-windows-upgrade.mjs attach')
    expect(pack).toContain('--require-shared')
    expect(pack).not.toContain('TAURI_SIGNING_PRIVATE_KEY')
    expect(release).toContain('needs: [validate-source, assemble-windows-upgrade]')
  })

  test('uses the same Windows Setup artifact name in packaging and staging', async () => {
    const scripts = await Promise.all(
      ['package-windows-cutover.mjs', 'stage-tauri-cutover.mjs'].map((file) =>
        readFile(resolve(process.cwd(), 'scripts', file), 'utf8'),
      ),
    )
    for (const script of scripts) expect(script).toContain(`Tavern-Born-Setup-\${version}.exe`)
  })

  test('embeds only the validated Included SRD pack in Tauri', async () => {
    const [config, build, embed, ci] = await Promise.all([
      readFile(resolve(process.cwd(), 'src-tauri/tauri.conf.json'), 'utf8'),
      readFile(resolve(process.cwd(), 'src-tauri/build.rs'), 'utf8'),
      readFile(resolve(process.cwd(), 'scripts/embed-tauri-srd.mjs'), 'utf8'),
      readWorkflow('ci.yml'),
    ])
    expect(JSON.parse(config).build.frontendDist).toBe('../dist-tauri')
    expect(build).toContain('scripts/embed-tauri-srd.mjs')
    expect(embed).toContain("new URL('../resources/srd', import.meta.url)")
    expect(embed).toContain('validateBundledSrdPack(packRoot')
    expect(ci).toContain('npm run check:bundle -- --require-srd')
  })

  test('pins every official action to an immutable commit', async () => {
    const workflows = await Promise.all(['ci.yml', 'release.yml'].map((name) => readWorkflow(name)))
    const actionUses = workflows.flatMap((workflow) =>
      [...workflow.matchAll(/uses:\s+(actions\/[^@\s]+)@([^\s#]+)/g)].map((match) => ({
        action: match[1],
        revision: match[2],
      })),
    )

    expect(actionUses.length).toBeGreaterThan(0)
    expect(actionUses.every(({ revision }) => /^[0-9a-f]{40}$/.test(revision))).toBe(true)
  })

  test('uses Node 24 for every repository-run Node step', async () => {
    const workflows = await Promise.all(['ci.yml', 'release.yml'].map((name) => readWorkflow(name)))
    const nodeVersions = workflows.flatMap((workflow) =>
      [
        ...workflow.matchAll(/uses: actions\/setup-node@[^\n]+\n\s+with:\n\s+node-version: (\d+)/g),
      ].map((match) => match[1]),
    )

    expect(nodeVersions.length).toBeGreaterThan(0)
    expect(nodeVersions.every((version) => version === '24')).toBe(true)
  })

  test('pins every Linux job to Ubuntu 26.04', async () => {
    const ciWorkflow = await readWorkflow('ci.yml')
    const releaseWorkflow = await readWorkflow('release.yml')
    const workflows = [ciWorkflow, releaseWorkflow]

    expect(workflows.every((workflow) => !workflow.includes('ubuntu-latest'))).toBe(true)
    expect(ciWorkflow.match(/runs-on: ubuntu-26\.04/g)).toHaveLength(6)
    const releaseLinuxRunners = releaseWorkflow.match(/runs-on: ubuntu[^\s]*/g) ?? []
    expect(releaseLinuxRunners.length).toBeGreaterThan(0)
    expect(releaseLinuxRunners.every((line) => line === 'runs-on: ubuntu-26.04')).toBe(true)
    expect(releaseWorkflow).toContain('uses: ./.github/workflows/tauri-candidates.yml')
  })
})
