# imm

**iCloud Media Mover**: a Mac app that moves big photos and videos out of Apple Photos and onto a drive you own.

**This is an early version.** Its tests use only made-up photo libraries, on macOS 26. Keep another backup of anything you care about.

## How it works

1. **Library.** Your photos and videos are listed biggest first, beside a large viewer. Filter by kind or by date, or take the oldest months or years. Go through them with the arrow keys and choose what happens to each one:
   - **A, Move:** copied to the drive and checked. It stays in Photos.
   - **S, Move & delete:** copied, checked, then removed from Photos.
   - **D, Delete:** removed from Photos with no copy anywhere.
   - **X** takes the item off the list again.

   Space plays or pauses a video and M mutes it. P turns autoplay on or off: when it is on, each video starts once you stop on it. The next few videos on this Mac are made ready before you reach them. Return enlarges the viewer, F fills the screen and Esc goes back. Looking through items never downloads anything from iCloud, so a video whose original is only there shows its picture and does not play.
2. **Action.** Choose the drive, and change many items at once if you want to. Items that move need a folder on another drive. imm refuses this Mac's own disk, iCloud Drive, read-only drives and disk images.
3. **Review.** A dry run that changes nothing: every item under what will happen to it, what gets downloaded, what is skipped or kept and why. You can still change an item here. It stays where it is listed, and imm checks the plan again. Deletions with no copy have their own list and need their own tick.
4. **Progress.** Work runs in chunks of up to 500 items. Every file is read back from the drive and compared before it counts as copied. After a chunk is copied, macOS asks you once to confirm its removal and the run waits for your answer. You can pause, and an interrupted run picks up where it stopped. Deletions run last.
5. **Done.** What was copied and removed, what was not and why, and where the copies are.

Edited photos, Live Photos and RAW pairs are copied with all their files. imm keeps items in Photos when it cannot tell that removing them is safe, such as photos in a Shared Photo Library and bursts.

A map of what takes up space, the history of your runs and the folder layout are under **More**.

imm reads the library called "Photos Library" in your Pictures folder, and no other.

## Before you remove anything

- **With iCloud Photos on, removing a photo deletes it from iCloud and from every device you use.** Photos keeps removed items in Recently Deleted for up to 30 days, and you can get them back from there. After that they are gone.
- iCloud space comes back only after Recently Deleted is emptied.
- One drive is one copy. Drives fail, so keep a second copy before you remove the originals.
- Items that are only in iCloud are downloaded while they are copied, so the Mac needs to be online and have some free space.
- Album names, favourites and locations are saved in a small `.photos.json` file beside each copy. Captions and faces are not.

## Install

1. Download the `.dmg` from Releases, open it, and drag the app to Applications.
2. Open the app once. Apple has not checked this app, so macOS says it cannot verify it. Click **Done**, not Move to Trash.
3. Open System Settings > Privacy & Security, scroll down to Security, and click **Open Anyway**. The button is there for about an hour after step 2. Type your Mac password.

This is [Apple's own route](https://support.apple.com/en-us/102445) for apps it has not checked. Apple also warns that it is a common way to get malware, so only do it for downloads you trust. `SHA256SUMS.txt` in each release lets you check that your download is the published file:

```bash
shasum -a 256 ~/Downloads/imm-*.dmg
```

If the app says macOS will not let it read your library, turn it on under System Settings > Privacy & Security > Full Disk Access, then quit and reopen it. The first time you review a run, macOS also asks to let imm use Photos: choose full access. You may have to do both again after each update.

**Works on:** Macs with Apple silicon (M1 or later) and macOS 13 to 26. It does not run on Intel Macs. Only macOS 26 has been tested. The app refuses to read a library on a newer macOS until a version has been tested there.

## Privacy

The app has no account, no tracking and no update check. It makes no network connections of its own; Photos downloads items from iCloud when they are copied.

## Build it yourself

You need a Mac with Apple silicon, Apple's Command Line Tools and Node 24 or later.

```bash
npm ci
npx install-electron
npm run build
npm test
npm run package        # writes release.noindex/imm-<version>.dmg
npm run check:package  # opens the built app hidden, with a made-up library
```

`npm run dev` starts the app for development. [AGENTS.md](AGENTS.md) has the rules for changes.

### Release

1. Change `version` in `package.json` and merge it to `main`.
2. Run the **Build draft release** workflow by hand. It tests, builds and checks the app on GitHub's own Mac runners and makes a draft release. Nothing is published by a push or a tag.
3. Read the draft, then publish it.

Builds are signed ad hoc by default. With an Apple Developer Program membership, set `MAC_SIGNING_IDENTITY` to the name in your Developer ID Application certificate, without the `Developer ID Application:` prefix, and give electron-builder its [notarization credentials](https://www.electron.build/docs/features/code-signing/code-signing-mac); the build is then notarized and opens without the steps above.

## Licence

[MIT](LICENSE). Other people's work inside the app is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The place data in the app comes from [GeoNames](https://www.geonames.org) under CC BY 4.0.

This app is not made or endorsed by Apple. iCloud, Photos and macOS are trademarks of Apple Inc.
