import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { filterAppPaths, findAppBundles } from '../../src/lib/apps.js'

let root: string

beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dmcp-apps-')))
  fs.mkdirSync(path.join(root, 'A.app'), { recursive: true })
  fs.mkdirSync(path.join(root, 'Sub', 'B.app'), { recursive: true })
  fs.mkdirSync(path.join(root, 'Sub', 'notes'), { recursive: true })
  fs.mkdirSync(path.join(root, 'Other'), { recursive: true })
})

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

const empty = async () => ({ stdout: '', stderr: '', exitCode: 0, timedOut: false })

describe('filterAppPaths', () => {
  it('drops nested, system and node_modules bundles', () => {
    expect(
      filterAppPaths([
        '/Applications/Slack.app',
        '/Applications/Slack.app/Contents/Frameworks/Helper.app',
        '/System/Applications/Mail.app',
        '/Users/t/node_modules/x/Electron.app',
        '/Users/t/Applications/Foo.app',
      ]),
    ).toEqual(['/Applications/Slack.app', '/Users/t/Applications/Foo.app'])
  })

  it('drops Application Support helpers outside /Applications, frameworks and Contents/MacOS', () => {
    expect(
      filterAppPaths([
        '/Users/t/Library/Application Support/Foo/Helper.app',
        '/Applications/Library/Application Support/Bar.app',
        '/Library/Frameworks/X.framework/Y.app',
        '/Users/t/Z.app/Contents/MacOS/W',
      ]),
    ).toEqual(['/Applications/Library/Application Support/Bar.app'])
  })
})

describe('findAppBundles', () => {
  it('falls back to readdir plus one nested level when Spotlight returns nothing', async () => {
    const found = await findAppBundles([root], 5000, { mdfind: empty })
    expect(found.sort()).toEqual([path.join(root, 'A.app'), path.join(root, 'Sub', 'B.app')].sort())
  })

  it('uses mdfind output when present, passing one -onlyin per root', async () => {
    let args: string[] = []
    const found = await findAppBundles(['/r1', '/r2'], 5000, {
      mdfind: async (_c, a) => {
        args = a
        return { stdout: '/r1/X.app\n/r1/X.app/Contents/Y.app\n', stderr: '', exitCode: 0, timedOut: false }
      },
    })
    expect(found).toEqual(['/r1/X.app'])
    expect(args.filter((a) => a === '-onlyin')).toHaveLength(2)
  })
})
