# Sidecar: spaces and vertical tabs for Chrome

A Chrome extension inspired by the Arc Browser's sidebar.

<img src="docs/demo.gif" width="720" alt="Sidecar demo: favorites, switching between Home, Work and Travel spaces, folders, pinning and renaming a tab, the command bar, and split view">

- **Vertical tabs** in Chrome's side panel, with compact names ("Inbox (3) - me@gmail.com - Gmail" shows as "Inbox (3)"). Double-click any name to rename it. Leave the name empty to go back to the page title.
- **Pinned tabs** sit above the line and are kept until you delete them.
  - Open: hover shows **−**, which closes the tab but keeps it pinned.
  - Not open: hover shows **×**, which deletes the pinned tab.
- **Unpinned tabs** sit below the line and are archived after **12 hours** without use. You can change the time in Settings. Closing one (× or `⌘W`) archives it too, unless it was open less than **30 seconds**, so quick lookups don't clutter the Archive. To get one back, open the Archive (box icon, bottom left).
- **Folders** in the pinned section can be nested. Create one with the folder button in the header or from the right-click menu. Click a folder to open or close it. A closed folder still lists any of its tabs that are open, and its icon shows two gray dots.
- **Drag and drop** works for tabs and folders: reorder them, drop them into folders, drag across the line to pin or unpin, drag up to Favorites, or drop onto a space icon at the bottom to move them to that space and switch to it. To drop into a particular place in another space, hold the item over its icon for a moment until the sidebar switches to it.
- **Split view** shows two tabs side by side, using Chrome's own split view (Chrome 155 or newer). Drag a tab onto the **middle** of another tab. The half of the row you drop on is the side it goes on, and dropping near a row's top or bottom edge still just reorders. A split shows as one row with both tabs and drags as one piece.
  - In the pinned section, a split is kept with its left/right order, and it syncs. Closing one side keeps the pair, and clicking either side reopens both.
  - In the unpinned section, both tabs are archived together once neither has been used for the archive time.
  - Right-click either side for *Swap Sides*, *Separate Split View*, pin/unpin and move to space. Separating or swapping with Chrome's own controls updates the sidebar too.
- **Spaces** each have their own name, emoji icon and color, and the sidebar is tinted with the space's color. Switch spaces by clicking the icons at the bottom, swiping sideways with two fingers on the sidebar, or pressing `Alt+Shift+←/→`. To reorder them, hold a space icon until it grows, then drag it.
- **Favorites** appear in every space, as icons at the top. An open favorite whose page title has an unread count (Gmail, Instagram and the like) shows the number on its icon.
- **Sound**: a speaker shows on a tab playing sound, crossed out in red once it's muted. Click it to mute or unmute the tab. The speaker next to Undo mutes every tab, including ones you open later, and turns red while that's on. Click it again to unmute them all. The command bar has *Mute All Tabs* and *Unmute All Tabs* too.
- **Undo** (curved arrow, bottom left, or `⌘Z` / `Ctrl+Z` while the sidebar has focus) steps back through your last 20 actions: closing, archiving or deleting tabs and folders, pinning, splitting, moving, renaming, and so on. Closed tabs come back with their history. Hover the button to see what it will undo. When there's nothing left, it reopens the last closed tab, like `⌘⇧T`. The list is kept on each computer and cleared when Chrome restarts.
- **Sync**: spaces, pinned tabs, folders, favorites and settings follow you to every computer signed into the same Chrome profile.

## Installing

Chrome runs Sidecar straight from a local copy of this repo.

### Before you install

Do these in Chrome first, in every profile you'll use Sidecar in:

1. **Sign into Chrome** with your Google account. Sidecar's sync only works if you're signed in before installing it.
2. **Check sync is on.** Open `chrome://settings/syncSetup` (on some Chrome versions, click your name/profile there first) and go to *Manage what you sync*:
   - **Extensions** must be on. This is where Sidecar's spaces, pinned tabs, favorites and settings sync.
   - **Bookmarks** needs to be on only if you use the [iPhone bookmarks mirror](#iphone-and-ipad).
   - **History and tabs** needs to be on only for phones to count toward the [warning when Chrome sync is paused](#sync-what-syncs-and-how-secure-it-is).
3. **Reopen tabs on startup.** Settings → *On startup* → **Continue where you left off** (`chrome://settings/onStartup`). Without it, your open tabs don't come back after Chrome restarts.

### Install

1. Clone the repo. The usual location is `~/Code/sidecar`, but any folder works and it can be different on each computer:
   ```
   git clone https://github.com/mandel01/sidecar.git ~/Code/sidecar
   ```
   (or `gh repo clone mandel01/sidecar ~/Code/sidecar`)
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the cloned folder (the one that contains `manifest.json`).
4. Click the puzzle-piece icon in the toolbar and **pin** Sidecar, then click its icon to open the sidebar.
   `⌥⇧S` (Mac) or `Alt+Shift+S` (Windows/Linux) also opens it.
5. Recommended on a Mac: open `chrome://extensions/shortcuts` and set these Sidecar shortcuts (see [Keyboard shortcuts](#keyboard-shortcuts)):
   - *Open the sidebar*: `⌘S`
   - *Command bar*: `⌘T`
   - *Switch to a recent tab*: `⌘E`
6. Optional: put the side panel on the left. Go to Settings → *Appearance* → *Side panel* → **Show on left** (`chrome://settings/appearance`).

On first run, every tab you already have open goes into a "Home" space.

**Coming from Arc?** In Arc, open the Arc menu → Settings → Advanced → **Export Data**. Then in Sidecar, open Settings → **Import from Arc…** (or type it in the command bar) and choose the exported file. Pick a Sidecar space for each Arc space (or a new one), tick the links to bring over, and click Import. Arc's favorites become Sidecar favorites. Arc doesn't export page titles, so imported tabs show the site's name until you open them. The page shows how much of Sidecar's sync storage the result would use, which fits about a thousand pinned tabs and favorites in all.

## Installing on more computers

1. **Back up first.** On the computer that already has Sidecar, open Settings → *Export…* in **each profile** and keep the files. If something goes wrong on the new computer, *Import…* puts the layout back.
2. On the new computer, follow [Before you install](#before-you-install) and [Install](#install), signed into the **same Google account** as on the first computer. Do this for each profile.

Your spaces, pinned tabs and favorites appear within a few seconds. They sync through Chrome, not through git; the repo only carries the code.

The extension ID stays `gkaleojfpcipaofanpfapmknhmfaeeko` on every computer because of the `key` in `manifest.json`. Chrome only shares sync data between copies of the same extension ID, so **do not remove that key**.

**Updating:** on each computer, run `git pull` in the repo folder, then click the ↻ reload button on the Sidecar card in `chrome://extensions`. The version number on that card goes up with every commit, so comparing it across computers shows whether one is out of date.

**Moving the folder:** Chrome remembers where it loaded Sidecar from, so after moving the folder you have to remove Sidecar and **Load unpacked** again. Synced data comes back, but that computer's unpinned and archived tabs are lost, so use Settings → *Export…* first if you want a backup.

## Sync: what syncs and how secure it is

| Syncs to all computers | Stays on this computer |
|---|---|
| Spaces (name, icon, color, order) | Unpinned tabs |
| Pinned tabs and folders | Which tabs are currently open |
| Favorites | Archived tabs |
| Settings | |

- Sync goes through `chrome.storage.sync`, so it uses your Google account's Chrome Sync. Your layout isn't sent to any other server. The only request Sidecar makes on its own is the command bar's Google suggestions, which send what you type there to Google; turn them off in Settings.
- Data is encrypted in transit and at rest by Google. For **end-to-end encryption**, where Google can't read it, set a sync passphrase: Settings → *You and Google* → *Sync and Google services* → *Encryption options* → **Encrypt synced data with your own sync passphrase**. That covers extension data as well as bookmarks and passwords.
- Changes made on different computers are combined, so a computer that's been off for a while doesn't undo what you changed elsewhere. If both changed the same thing, the computer that syncs it in second keeps its own version. If a computer more than a week behind (or one running an older Sidecar) sends changes, sync pauses and the sidebar asks whether to combine both, keep this computer's, or use theirs, with a button to export a backup first.
- Chrome allows 100 KB of sync storage. The layout is compressed, so about a thousand pinned tabs and favorites fit. Settings → Sync shows how much is used and where it goes, and lists any very long addresses. From 80% full, a note above the bottom bar warns you. Over the limit, sync pauses until you free some space, for example by deleting pinned tabs or turning off *Sync page titles*.
- If none of your other devices on this Chrome profile has synced in a week, a note says Chrome sync may be paused. Check for **Verify It's You** on Chrome's profile button. Other computers count when they run Sidecar; phones count when *History and tabs* sync is on.
- **Backups:** Settings → *Export…* saves a JSON file, and *Import…* restores it. *Replace with synced layout* forces this computer to take the synced version.

## iPhone and iPad

Chrome on iOS can't run extensions, but it does sync bookmarks. Turn on Settings → *Mirror to bookmarks from this computer* and Sidecar keeps a copy of your layout in **Other Bookmarks → Sidecar**:

```
Sidecar/
  ★ Favorites/
  🏠 Home/        ← one folder per space, with its pinned tabs and folders
  💼 Work/
```

- It updates a few seconds after any change, and Chrome syncs the bookmarks to your phone. Unpinned and archived tabs aren't included.
- Sidecar owns that folder, so anything you change inside it, on the phone or in the bookmark manager, gets overwritten. Nothing outside it is touched.
- Turn it on for **one computer only**. The layout is the same everywhere, and two computers rewriting the same folder can make bookmark sync create duplicates.
- Turning it off stops the updates and leaves the folder where it is. Delete the folder yourself if you no longer want it.

## Keyboard shortcuts

| Action | Default |
|---|---|
| New tab in the current space | `⌘T` / `Ctrl+T` (built into Chrome, unless you give it to the command bar) |
| Open the sidebar | `Alt+Shift+S` (`⌥⇧S` on Mac) |
| Next / previous space | `Alt+Shift+→` / `Alt+Shift+←` |
| Pin / unpin the current tab | `⌘.` on Mac, `Alt+Shift+D` elsewhere |
| Add / remove the current tab from Favorites | (not set) |
| Switch to a recent tab | (not set; `⌘E` recommended) |
| Command bar | (not set; `⌘T` recommended) |

To change any of these, go to `chrome://extensions/shortcuts`, or Settings → *Edit shortcuts…*. On a Mac, `Alt` is `⌥ Option`.

**Switching between recent tabs** works like `⌘Tab`. First set *Switch to a recent tab* to `⌘E` in `chrome://extensions/shortcuts` on each computer. Then hold `⌘` and press `E` to see your open tabs, most recently used first. Press `E` again to move down the list, and let go of `⌘` to switch. Press `W` (still holding `⌘`) to close the selected tab and keep going with the rest.

**The command bar:** set *Command bar* to `⌘T` in `chrome://extensions/shortcuts` on each computer, then press it to open a box at the top of the window. Type an address to go there, or words to search (both open in a new tab), find an open, pinned or archived tab (or a pinned folder, which opens in the sidebar; an archived tab comes back in its old space), or run a command on the current tab: Copy Current URL, Duplicate, Pin, Rename, Move Tab to a space, Split View, Zoom, Screenshot Page (just the page, saved to Downloads), Video Miniplayer (Picture in Picture), Undo, and more. Use `↑`/`↓` to choose and `Enter` to run; `Esc` closes it. If you'd rather keep `⌘T` for Chrome's plain new tab, give the command bar another shortcut, or leave it unset.

**Clearing data** from the command bar: *Clear Cookies for This Site* signs you out of the site and deletes what it has stored (cookies go for the whole domain, so on mail.google.com it's all of Google). *Clear Cache for This Site* keeps you signed in. *Clear Browsing Data…* opens Chrome's own page. Chrome's page doesn't touch Sidecar's Archive, so use *Clear Archive* for that. It also clears the Undo list, and can't be undone. *Clear All Browsing Data and Sidecar's Archive* does both at once: history, cookies, cache, site data and the downloads list for every site, plus the Archive and Undo list. It asks first. Bookmarks, passwords, autofill, open tabs and your spaces stay.

**Recommended on a Mac:** set *Open the sidebar* to `⌘S`. Chrome won't let an extension claim one of its own shortcuts by default (`⌘S` is Save Page), so you have to set it by hand in `chrome://extensions/shortcuts`. Do this on each computer, and again whenever you remove and reinstall Sidecar.

In the sidebar: **click** a tab to open it, **middle-click** to close it, **double-click** its name to rename (folders: right-click → *Rename*), and **right-click** for more options (copy URL, move to space, change a pinned URL, and so on).

## How it maps onto Chrome

- **New tabs** (`⌘T`, links, anything) join the space of the window they open in. Links open in the same space as the tab they came from.
- **Smart Spaces:** links from other apps, and bookmarks opened in a new tab, open in the space where that site is pinned. Move one to another space soon after it opens and Sidecar remembers that as a rule; rules can also be added and removed in Settings.
- **Polls folder** (off by default; turn on in Settings): scheduling polls you open (Doodle, When2meet, Outlook and similar) are pinned at the bottom of your Polls folder, in whichever space it's in, and each is deleted after 30 days there.
- **New Tab page:** Sidecar replaces Chrome's New Tab page with a plain blank one, so the bookmarks bar doesn't pop in and out every time you press `⌘T`. The cursor still goes to the address bar. The first time, Chrome asks whether to keep the change; click **Keep it**. You lose Chrome's own New Tab page (Google search box and shortcut tiles).
- **Tab groups:** each space also appears as a tab group in Chrome's top tab strip. The current space's group is expanded and the others are collapsed, which keeps the strip tidy. If you click a tab from another space in the strip, the sidebar switches to that space. You can turn this off in Settings.
- **Pinned tabs** keep their "home" URL. If a pinned tab has navigated somewhere else and you want the new page to be its home, right-click → *URL* → *Set to Current Page*. To type a home URL yourself, use *URL* → *Edit…*. Favorites work the same way. If the tab is open, it goes to the new URL.
- **Restarting Chrome:** with **Continue where you left off** set (see [Before you install](#before-you-install)), Sidecar matches restored tabs back to their spaces and pinned entries. Unpinned tabs that weren't restored stay listed, dimmed, and reopen when you click them.
- **Multiple windows:** each window can be on a different space.
- **Split views made in Chrome** (for example right-click a tab → split view) show up as a split in the sidebar when both tabs are in the same section of the same space. A pinned tab split with a tab it opened (say, *Open link in split view*) becomes a pinned split; drag it below the line if you don't want to keep it. A pinned tab split with any other unpinned tab stays as two separate rows.

## Floating video player

Chrome's picture-in-picture floats a video in a small window while you switch tabs. Sidecar can't start it on its own when you leave a tab, so you start it yourself, once for each video you want to float:

1. Play a video or audio file with sound in Chrome.
2. Click the **Media controls** button <img src="docs/media-controls.svg" height="18" alt="Media controls button"> in Chrome's toolbar, at the top right. It only appears while something is playing.
3. In the small media panel that opens, click the **Picture-in-picture** button <img src="docs/picture-in-picture.svg" height="18" alt="Picture-in-picture button">.

The video moves to a small window that stays in front of all your other windows, including other apps on a Mac, while you switch tabs and spaces. Drag it to move it, and drag a corner to resize it. To put the video back in its tab, use the back-to-tab button in the floating window; to stop it, close the window. (Note that your icons might look slightly different from the ones drawn here.)

If you use the [command bar](#keyboard-shortcuts), type *Video* instead: it floats the video playing in the current tab.

## Separate logins per space

Chrome extensions can't keep separate cookies or logins per space. Use **Chrome profiles** instead:

- Create a profile per identity, for example *Personal* and *Work*, from the profile icon → **Add**.
- Install Sidecar in each profile with **Load unpacked**, pointing at the same folder.
- Each profile has its own spaces, pinned tabs and favorites, and syncs through whatever Google account that profile is signed into.

So instead of "assign this space to the Work profile", you put your work spaces in the Work profile's window.

## Limitations

- Sync storage holds about a thousand pinned tabs and favorites in total (Chrome allows 100 KB). Sidecar warns from 80% full, and Settings → Sync shows how much is used.
- Chrome's horizontal tab strip can't be hidden by an extension. Collapsing spaces into tab groups is the closest available option.
- The sidebar is Chrome's side panel, so it opens per window. Use the keyboard shortcut or the toolbar icon to open it.
- Favicons for tabs that aren't open come from Chrome's favicon cache. A site you've never visited on this computer shows a globe until you open it once.
- Chrome-pinned tabs (Chrome's own pin) can't be put in tab groups, so they never move into a space's group.
- Chrome doesn't let extensions read or set where a split view's divider sits, so a pinned split keeps which tab is on which side but always reopens at Chrome's default width.

## Files

| File | Purpose |
|---|---|
| `manifest.json` | Extension definition, permissions, shortcuts, fixed ID key |
| `background.js` | Service worker: owns all state, tab events, space switching, tab groups, auto-archive, sync |
| `sidepanel.html` / `.css` / `.js` | The sidebar UI |
| `shared.js` | Helpers shared by both: colors, layout normalization, tree helpers, title compaction |
| `newtab.html` | Blank New Tab page |
| `switcher.html` / `.css` / `.js` | Recent-tab switcher window (`⌘E`) |
| `commandbar.html` / `.css` / `.js` | Command bar window (`⌘T` recommended) |
| `import.html` / `.css` / `.js` | Import from Arc page |
| `syncmerge.js` | Combines two computers' layouts when syncing |
| `arcimport.js` | Reads Arc's export and merges the chosen links into the layout (used by the import page and the service worker) |
| `icons/` | Toolbar and extension icons |
| `docs/` | Images used in this README (not loaded by Chrome) |

## License

[MIT](LICENSE). A personal project, shared as is: no support, and breaking changes can happen at any time. Use at your own risk.
