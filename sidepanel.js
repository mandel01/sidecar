// Side panel UI. Reads state from chrome.storage.local, asks the background
// worker to make every change, and re-renders whenever storage or tabs change.

import { COLOR_HEX, GROUP_COLORS, ICON_PRESETS, FALLBACK_ICON, compactTitle, hostOf, faviconFor, walk, isNewTabUrl, SPEAKER_SVG, FOLDER_CLOSED_PATH } from './shared.js';

const $ = id => document.getElementById(id);
const els = {
  favorites: $('favorites'),
  spaceIcon: $('space-icon'),
  spaceName: $('space-name'),
  pinned: $('pinned'),
  tabList: $('tab-list'),
  spaces: $('spaces'),
  menu: $('menu'),
  toast: $('toast'),
  dialog: $('dialog'),
  dragChip: $('drag-chip'),
  dragKeep: $('drag-keep'),
  scroll: $('scroll'),
  scrollFloor: $('scroll-floor'),
};

const FOLDER_SVG = {
  closed: `<svg class="folder-icon" viewBox="0 0 16 16">${FOLDER_CLOSED_PATH}</svg>`,
  open: '<svg class="folder-icon" viewBox="0 0 16 16"><path d="M1.5 12.5v-8a1 1 0 0 1 1-1h4L8 5h5a1 1 0 0 1 1 1v1.5"/><path d="M1.5 12.5l1.8-4.3a1 1 0 0 1 .9-.7h10.3a.6.6 0 0 1 .55.85l-1.75 4.55a1 1 0 0 1-.9.6H2.5a1 1 0 0 1-1-1Z"/></svg>',
  // Closed, but some of its tabs are open (and still listed under it).
  partial: `<svg class="folder-icon" viewBox="0 0 16 16">${FOLDER_CLOSED_PATH}<circle class="dot" cx="5.8" cy="9.5" r="1.7"/><circle class="dot" cx="10.2" cy="9.5" r="1.7"/></svg>`,
};

let layout = null;
let runtime = null;
let tabs = new Map();
let windowId = null;
let editing = false;
let dirty = false;
let drag = null;
let pendingRename = null;
// Tabs picked with ⌘/Ctrl-click or ⇧-click, as "kind:id", plus where a ⇧-click range starts.
let selection = new Set();
let anchor = null;

// ---------------------------------------------------------------------------
// Data

async function send(msg) {
  const res = await chrome.runtime.sendMessage(msg);
  if (!res || !res.ok) {
    const err = new Error(res ? res.error : 'No response from background');
    toast(err.message);
    throw err;
  }
  return res.result;
}

async function refresh() {
  const got = await chrome.storage.local.get(['layout', 'runtime']);
  layout = got.layout || null;
  runtime = got.runtime || null;
  tabs = new Map((await chrome.tabs.query({})).map(t => [t.id, t]));
  render();
}

// Rows closed or deleted from the sidebar disappear at once, without waiting
// for the background (slow when Chrome is busy). Chrome reports the tab closed
// before the background has saved, and the redraw that follows would bring the
// row back grayed out, so they stay hidden until the saved state drops them,
// or 5 seconds pass (in case it never does).
const removing = new Map(); // entry or record id -> when hidden

function hideRow(row) {
  removing.set(row.dataset.id, Date.now());
  row.remove();
}

function stillThere(id) {
  if (runtime.tabs.some(r => r.id === id)) return true;
  let found = layout.favorites.some(f => f.id === id);
  for (const sp of layout.spaces) walk(sp.pinned, n => { if (n.id === id) found = true; });
  return found;
}

function hideRemoving() {
  const now = Date.now();
  for (const [id, at] of removing) {
    if (now - at > 5000 || !stillThere(id)) removing.delete(id);
    else document.querySelectorAll(`.row[data-id="${CSS.escape(id)}"], .fav[data-id="${CSS.escape(id)}"]`).forEach(r => r.remove());
  }
}

let refreshTimer = null;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, 40);
}

function currentSpace() {
  const id = runtime.windowSpace[windowId] || runtime.lastSpaceId;
  return layout.spaces.find(s => s.id === id) || layout.spaces[0];
}

const boundTab = entryId => {
  const b = runtime.bindings[entryId];
  return b ? tabs.get(b.tabId) : null;
};

function displayTitle(custom, live, storedTitle, url) {
  if (custom) return custom;
  const title = (live && live.title) || storedTitle;
  const u = (live && live.url) || url;
  if (layout.settings.compactTitles) return compactTitle(title, u);
  return title || hostOf(u) || 'New Tab';
}

const isActive = live => !!live && live.active && live.windowId === windowId;

// ---------------------------------------------------------------------------
// Rendering

function render() {
  if (!layout || !runtime) return;
  // A drag holds off re-rendering, so rows don't move under the pointer,
  // unless it has switched spaces on the way (see hoverSpace).
  if (editing || (drag && !drag.live)) {
    dirty = true;
    return;
  }
  dirty = false;
  const space = currentSpace();
  const scrollTop = els.scroll.scrollTop;
  document.documentElement.style.setProperty('--space', COLOR_HEX[space.color] || COLOR_HEX.grey);
  renderFavorites();
  renderHeader(space);
  renderPinned(space);
  renderUnpinned(space);
  renderSpaces(space);
  hideRemoving();
  renderSyncBanner();
  const muteBtn = $('mute-mode-btn');
  // Crossed out in Mute Mode; otherwise waves only while some tab is heard.
  const playing = [...tabs.values()].some(t => t.audible && !t.mutedInfo?.muted);
  muteBtn.classList.toggle('muted', !!runtime?.muteMode);
  muteBtn.classList.toggle('quiet', !runtime?.muteMode && !playing);
  muteBtn.title = runtime?.muteMode ? 'All tabs are muted, including new ones. Click to unmute them.' : 'Mute all tabs, including new ones';
  applySelection();
  applyScrollFloor(space, scrollTop);
  if (pendingRename) {
    const row = document.querySelector(`.row[data-id="${pendingRename}"]`);
    pendingRename = null;
    if (row) startRename(row);
  }
  applyReveal();
  if (drag) keepDragSource();
}

// A folder found in the command bar: scrolled to and highlighted for a moment.
// The space switch and unfolding come as a re-render, maybe after the message,
// so each render puts the highlight back until it's over.
let reveal = null;
let revealTimer = null;

function applyReveal() {
  if (!reveal) return;
  const row = document.querySelector(`.row[data-id="${reveal.id}"]`);
  if (!row) return;
  row.classList.add('revealed');
  row.scrollIntoView({ block: 'nearest' });
}

chrome.runtime.onMessage.addListener(msg => {
  if (msg?.type !== 'revealInSidebar' || msg.windowId !== windowId) return;
  document.querySelectorAll('.revealed').forEach(r => r.classList.remove('revealed'));
  reveal = { id: msg.id };
  applyReveal();
  clearTimeout(revealTimer);
  revealTimer = setTimeout(() => {
    reveal = null;
    document.querySelectorAll('.revealed').forEach(r => r.classList.remove('revealed'));
  }, 1600);
});

// Closing a folder near the bottom would pull everything below it up, and with
// little below it, scroll the list so the rows above it slide down. Instead the
// list keeps its height, with blank space at the bottom, so the folder stays
// where it was clicked. That space goes once it's scrolled out of view, or on
// switching spaces or hiding the panel.
let scrollFloor = null; // { spaceId, height }

function holdScroll() {
  const height = els.scroll.scrollHeight;
  scrollFloor = { spaceId: currentSpace().id, height: Math.max(height, scrollFloor?.height || 0) };
}

function applyScrollFloor(space, scrollTop) {
  if (scrollFloor && scrollFloor.spaceId !== space.id) scrollFloor = null;
  els.scrollFloor.style.height = '0px';
  if (!scrollFloor) return;
  // The unpinned area stretches and shrinks around the blank space, so adding
  // it doesn't add its full height: adjust until the list is as tall as before.
  let h = 0;
  for (let i = 0; i < 4; i++) {
    const short = scrollFloor.height - els.scroll.scrollHeight;
    if (!short) break;
    h = Math.max(0, h + short);
    els.scrollFloor.style.height = h + 'px';
  }
  els.scroll.scrollTop = scrollTop;
}

function dropScrollFloor() {
  scrollFloor = null;
  els.scrollFloor.style.height = '0px';
}

els.scroll.addEventListener('scroll', () => {
  const sc = els.scroll;
  if (scrollFloor && sc.scrollTop + sc.clientHeight <= sc.scrollHeight - els.scrollFloor.offsetHeight) dropScrollFloor();
}, { passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) dropScrollFloor(); });

function makeIcon(src) {
  const img = document.createElement('img');
  img.className = 'favicon';
  img.alt = '';
  img.src = src;
  img.addEventListener('error', () => { img.src = FALLBACK_ICON; }, { once: true });
  return img;
}

function tabRow({ kind, id, title, url, live, asleep, depth, action, actionTitle }) {
  const row = document.createElement('div');
  row.className = 'row tab';
  row.draggable = true;
  Object.assign(row.dataset, { kind, id, type: 'tab', url: url || '' });
  row.style.setProperty('--depth', depth || 0);
  if (isActive(live)) row.classList.add('active');
  if (asleep) row.classList.add('asleep');
  row.title = `${title}\n${(live && live.url) || url}`;

  const name = document.createElement('span');
  name.className = 'title';
  name.textContent = title;
  row.append(makeIcon(faviconFor(url, live)), name);

  const sound = soundButton(live);
  if (sound) row.append(sound);
  const btn = document.createElement('button');
  btn.className = 'hover-btn';
  btn.dataset.action = action;
  btn.title = actionTitle;
  btn.textContent = action === 'minimize' ? '−' : '×';
  row.append(btn);
  return row;
}

// The speaker from the bottom bar, on a tab making sound: with waves while it
// plays, crossed out in red once muted. Clicking it mutes or unmutes the tab.
// Silent tabs show nothing, muted or not.
function soundButton(live) {
  if (!live?.audible) return null;
  const muted = !!live.mutedInfo?.muted;
  const btn = Object.assign(document.createElement('button'), {
    className: `audible speaker${muted ? ' muted' : ''}`,
    innerHTML: SPEAKER_SVG,
    title: muted ? 'Unmute tab' : 'Mute tab',
  });
  btn.dataset.tabId = live.id; // dataset can't be assigned whole
  return btn;
}

// An unread count in a page title: "Inbox (3) - Gmail", "(2) Instagram". Up to
// three digits (or Gmail's "1,234"), so a year like "(2024)" doesn't count.
function unreadCount(title) {
  const m = (title || '').match(/(?:^|\s)\((\d{1,3}(?:,\d{3})*)\+?\)(?=\s|$)/);
  const n = m ? Number(m[1].replace(/,/g, '')) : 0;
  return n > 99 ? '99+' : n ? String(n) : '';
}

function renderFavorites() {
  els.favorites.replaceChildren(...layout.favorites.map(f => {
    const live = boundTab(f.id);
    const tile = document.createElement('div');
    tile.className = 'fav';
    tile.draggable = true;
    Object.assign(tile.dataset, { kind: 'fav', id: f.id, type: 'tab', url: f.url });
    tile.title = displayTitle(f.customTitle, live, f.title, f.url);
    if (live) tile.classList.add('open');
    if (isActive(live)) tile.classList.add('active');
    const img = makeIcon(faviconFor(f.url, live));
    img.className = '';
    tile.append(img);
    const unread = live && unreadCount(live.title);
    if (unread) tile.append(Object.assign(document.createElement('span'), { className: 'badge', textContent: unread }));
    const sound = soundButton(live);
    if (sound) tile.append(sound);
    // −, on hover: closes the tab, keeping the favorite (like a pinned tab's −).
    if (live) {
      const close = Object.assign(document.createElement('button'), { className: 'hover-btn', textContent: '−', title: 'Close tab' });
      close.dataset.action = 'minimize';
      tile.append(close);
    }
    return tile;
  }));
}

function renderHeader(space) {
  els.spaceIcon.textContent = space.icon || '';
  els.spaceName.textContent = space.name;
}

const hasOpenTab = nodes => nodes.some(n => n.children ? hasOpenTab(n.children) : !!boundTab(n.id));

// A split view: its two tabs side by side in one row. Each half clicks, renames
// and closes like a tab, but the pair drags as one.
function splitRow(section, id, halves, depth) {
  const wrap = document.createElement('div');
  wrap.className = 'split';
  wrap.draggable = true;
  Object.assign(wrap.dataset, { kind: 'split', id, type: 'split', section });
  wrap.style.setProperty('--depth', depth);
  for (const h of halves) h.draggable = false;
  if (halves.some(h => h.classList.contains('active'))) wrap.classList.add('active');
  wrap.append(...halves);
  return wrap;
}

// The tabs in the Polls folder that leave it after 30 days (see prunePolls in
// background.js): the first folder named Polls, while the setting is on.
let pollsCache = { layout: null, ids: new Set() };
function pollsFolderTabs() {
  if (pollsCache.layout === layout) return pollsCache.ids;
  let folder = null;
  if (layout.settings.pinPolls) {
    for (const sp of layout.spaces) {
      walk(sp.pinned, n => { if (!folder && n.type === 'folder' && n.name.trim().toLowerCase() === 'polls') folder = n; });
      if (folder) break;
    }
  }
  pollsCache = { layout, ids: new Set((folder?.children || []).filter(c => c.type === 'tab').map(c => c.id)) };
  return pollsCache.ids;
}
const POLL_DAYS = 30;

function pinnedRow(n, depth) {
  const live = boundTab(n.id);
  const row = tabRow({
    kind: 'pinned',
    id: n.id,
    title: displayTitle(n.customTitle, live, n.title, n.url),
    url: n.url,
    live,
    asleep: !live,
    depth,
    action: live ? 'minimize' : 'delete',
    actionTitle: live ? 'Close tab' : 'Remove pinned tab',
  });
  if (n.pollAdded && pollsFolderTabs().has(n.id)) {
    const at = new Date(n.pollAdded + POLL_DAYS * 86400_000);
    const sameYear = at.getFullYear() === new Date().getFullYear();
    row.title += `\nWill be removed on ${at.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })}`;
  }
  return row;
}

function recordRow(r) {
  const live = r.tabId != null ? tabs.get(r.tabId) : null;
  return tabRow({
    kind: 'tab',
    id: r.id,
    title: displayTitle(r.customTitle, live, r.title, r.url),
    url: r.url,
    live,
    asleep: !live,
    depth: 0,
    action: 'close',
    actionTitle: 'Close tab',
  });
}

// openOnly: inside a closed folder, list just the open tabs (and folders leading to them).
function renderNodes(nodes, depth, out, openOnly = false) {
  for (const n of nodes) {
    if (n.type === 'split') {
      if (openOnly && !hasOpenTab(n.children)) continue;
      out.append(splitRow('pinned', n.id, n.children.map(c => pinnedRow(c, 0)), depth));
    } else if (n.type === 'folder') {
      const partial = (openOnly || n.collapsed) && hasOpenTab(n.children);
      if (openOnly && !partial) continue;
      const state = partial ? 'partial' : n.collapsed ? 'closed' : 'open';
      const wrap = document.createElement('div');
      wrap.className = 'folder-wrap';
      wrap.dataset.folder = n.id;
      const row = document.createElement('div');
      row.className = 'row folder' + (state === 'open' ? '' : ' collapsed') + (partial ? ' partial' : '');
      row.draggable = true;
      Object.assign(row.dataset, { kind: 'pinned', id: n.id, type: 'folder' });
      row.style.setProperty('--depth', depth);
      row.innerHTML = `${FOLDER_SVG[state]}<span class="title"></span>`;
      row.querySelector('.title').textContent = n.name;
      wrap.append(row);
      if (state !== 'closed') renderNodes(n.children, depth + 1, wrap, partial);
      out.append(wrap);
    } else {
      if (openOnly && !boundTab(n.id)) continue;
      out.append(pinnedRow(n, depth));
    }
  }
}

function renderPinned(space) {
  els.pinned.replaceChildren();
  if (!space.pinned.length) {
    const hint = document.createElement('div');
    hint.className = 'empty-hint';
    hint.textContent = 'Drag tabs here to pin them';
    els.pinned.append(hint);
    return;
  }
  renderNodes(space.pinned, 0, els.pinned);
}

const isBlank = r => {
  const live = r.tabId != null ? tabs.get(r.tabId) : null;
  return isNewTabUrl((live && (live.url || live.pendingUrl)) || r.url || '');
};

function renderUnpinned(space) {
  const recs = runtime.tabs.filter(r => r.spaceId === space.id);
  const rows = [];
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (r.splitId && recs[i + 1]?.splitId === r.splitId) rows.push(splitRow('tab', r.splitId, [recordRow(r), recordRow(recs[++i])], 0));
    else if (!isBlank(r)) rows.push(recordRow(r)); // a blank New Tab isn't worth listing
  }
  els.tabList.replaceChildren(...rows);
}

function renderSpaces(space) {
  els.spaces.replaceChildren(...layout.spaces.map(sp => {
    const b = document.createElement('button');
    b.className = 'space-btn' + (sp.id === space.id ? ' current' : '');
    b.dataset.zone = 'space';
    b.dataset.spaceId = sp.id;
    b.title = sp.name;
    b.style.setProperty('--c', COLOR_HEX[sp.color] || COLOR_HEX.grey);
    if (sp.icon) b.textContent = sp.icon;
    else b.innerHTML = '<span class="dot"></span>';
    return b;
  }));
}

// ---------------------------------------------------------------------------
// Selecting several tabs: ⌘-click (Ctrl elsewhere) adds or removes one, ⇧-click
// adds a run of them. Pinned and unpinned tabs and folders, not favorites or
// split views.

const keyOf = row => `${row.dataset.kind}:${row.dataset.id}`;
const SELECTABLE = '#pinned .row.tab, #pinned .row.folder, #tab-list .row.tab';
const selectableRows = () => [...document.querySelectorAll(SELECTABLE)].filter(r => !r.closest('.split'));
const isSelectable = row => row.matches(SELECTABLE) && !row.closest('.split');

// Inside a folder that's selected too, so it goes wherever the folder goes.
function inSelectedFolder(row) {
  let wrap = row.parentElement.closest('.folder-wrap');
  if (wrap && wrap.dataset.folder === row.dataset.id) wrap = wrap.parentElement.closest('.folder-wrap');
  for (; wrap; wrap = wrap.parentElement.closest('.folder-wrap')) if (selection.has(`pinned:${wrap.dataset.folder}`)) return true;
  return false;
}

function applySelection() {
  const rows = selectableRows();
  const keys = new Set(rows.map(keyOf));
  for (const k of selection) if (!keys.has(k)) selection.delete(k);
  if (anchor && !keys.has(anchor)) anchor = null;
  for (const r of rows) r.classList.toggle('selected', selection.has(keyOf(r)));
}

function clearSelection() {
  selection.clear();
  anchor = null;
  applySelection();
}

function selectClick(row, range) {
  // The tab you're on counts as already picked, as in a file list.
  if (!selection.size) {
    const current = selectableRows().find(r => r.classList.contains('active'));
    if (current && current !== row) {
      selection.add(keyOf(current));
      anchor = keyOf(current);
    }
  }
  const rows = selectableRows();
  const from = rows.findIndex(r => keyOf(r) === anchor);
  if (range && from >= 0) {
    const to = rows.indexOf(row);
    for (const r of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) selection.add(keyOf(r));
  } else {
    const k = keyOf(row);
    if (selection.has(k)) selection.delete(k);
    else selection.add(k);
    anchor = k;
  }
  applySelection();
}

// The selected tabs in sidebar order, with their current URLs.
const selectedItems = () => selectableRows().filter(r => selection.has(keyOf(r)) && !inSelectedFolder(r)).map(r => {
  const { kind, id, type } = r.dataset;
  return { kind, id, folder: type === 'folder', url: lookup(kind, id)?.url || r.dataset.url };
});

// The tabs among the selected items, with folders opened up: { kind, id, url, open }.
function selectedTabs(items) {
  const out = [];
  for (const it of items) {
    if (it.kind === 'tab') {
      const r = runtime.tabs.find(x => x.id === it.id);
      out.push({ kind: 'tab', id: it.id, url: it.url, open: r?.tabId != null });
    } else if (!it.folder) {
      out.push({ kind: 'pinned', id: it.id, url: it.url, open: !!boundTab(it.id) });
    } else {
      walk(lookup('pinned', it.id)?.node.children || [], n => {
        if (n.type === 'tab') out.push({ kind: 'pinned', id: n.id, url: boundTab(n.id)?.url || n.url, open: !!boundTab(n.id) });
      });
    }
  }
  return out;
}

function multiMenu(x, y) {
  const items = selectedItems();
  const n = items.length;
  const refs = items.map(({ kind, id }) => ({ kind, id }));
  const space = currentSpace();
  const done = () => clearSelection();
  const pinnedIds = items.filter(i => i.kind === 'pinned').map(i => i.id);
  const tabsWord = k => k === 1 ? 'tab' : 'tabs';
  const TabsWord = k => k === 1 ? 'Tab' : 'Tabs';
  // With a folder in the selection, only what makes sense for folders too.
  const hasFolder = items.some(i => i.folder);
  const tabs = selectedTabs(items);
  const closable = tabs.filter(t => t.kind === 'tab' || t.open).map(({ kind, id }) => ({ kind, id }));
  // A split lands in the unpinned tabs unless both are pinned.
  const [a, b] = refs;
  // [moved tab, tab it joins, which side the moved one goes], keeping their order.
  const splitArgs = a?.kind === 'tab' || b?.kind !== 'tab' ? [b, a, 'right'] : [a, b, 'left'];
  showMenu(x, y, [
    tabs.length && { text: `Copy ${tabs.length} URLs`, run: () => navigator.clipboard.writeText(tabs.map(t => t.url).join('\n')).then(() => toast(`${tabs.length} URLs copied`)) },
    !hasFolder && { text: `Duplicate ${n} Tabs`, run: () => send({ type: 'duplicateMany', items: refs, windowId }) },
    { text: `New Folder with ${n} ${hasFolder ? 'Items' : 'Tabs'}`, run: async () => {
      done();
      pendingRename = await send({ type: 'folderFrom', items: refs, spaceId: space.id });
    } },
    !hasFolder && n === 2 && { text: 'Open in Split View', run: () => {
      done();
      const [item, target, side] = splitArgs;
      send({ type: 'split', item, target: { ...target, side }, windowId });
    } },
    spaceTargets(null, null, space.id, sp => {
      done();
      send({ type: 'moveMany', items: refs, target: { zone: 'space', spaceId: sp.id } }).then(smartSpaceToast);
    }),
    '-',
    closable.length && { text: `Close ${closable.length} ${TabsWord(closable.length)}`, danger: !pinnedIds.length, run: () => { done(); send({ type: 'closeMany', items: closable }); } },
    hasFolder && { text: `Delete ${n} Items`, danger: true, run: () => {
      if (!confirm(`Delete ${n} items, including everything in the folders?`)) return;
      done();
      send({ type: 'deleteMany', items: refs });
    } },
    !hasFolder && pinnedIds.length && { text: `Delete ${pinnedIds.length} Pinned ${TabsWord(pinnedIds.length)}`, danger: true, run: () => {
      if (!confirm(`Delete ${pinnedIds.length} pinned ${tabsWord(pinnedIds.length)}?`)) return;
      done();
      send({ type: 'deleteMany', items: pinnedIds.map(id => ({ kind: 'pinned', id })) });
    } },
  ]);
}

// ---------------------------------------------------------------------------
// Renaming

function startRename(row) {
  const titleEl = row.querySelector('.title');
  if (!titleEl) return;
  const { kind, id } = row.dataset;
  const item = lookup(kind, id);
  if (!item) return;
  editing = true;
  row.draggable = false;
  const input = document.createElement('input');
  input.className = 'rename';
  // Start from the title as shown, so it can be edited instead of retyped.
  const initial = item.renameValue || item.placeholder || '';
  input.value = initial;
  input.placeholder = item.placeholder || '';
  titleEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = commit => {
    if (done) return;
    done = true;
    editing = false;
    if (commit && input.value.trim() !== initial) {
      send({ type: 'rename', kind: item.renameKind, id, name: input.value });
    }
    render();
    if (!dirty) refresh();
  };
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', e => e.stopPropagation());
  input.addEventListener('dblclick', e => e.stopPropagation());
}

function renameSpaceInline() {
  const space = currentSpace();
  editing = true;
  const input = document.createElement('input');
  input.className = 'rename';
  input.value = space.name;
  els.spaceName.replaceChildren(input);
  input.focus();
  input.select();
  let done = false;
  const finish = commit => {
    if (done) return;
    done = true;
    editing = false;
    if (commit && input.value.trim()) send({ type: 'rename', kind: 'space', id: space.id, name: input.value });
    render();
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

// Finds the item behind a row, plus what renaming it means.
function lookup(kind, id) {
  if (kind === 'tab') {
    const r = runtime.tabs.find(x => x.id === id);
    if (!r) return null;
    const live = r.tabId != null ? tabs.get(r.tabId) : null;
    return { rec: r, live, url: (live && live.url) || r.url, renameKind: 'tab', renameValue: r.customTitle || '', placeholder: displayTitle('', live, r.title, r.url) };
  }
  if (kind === 'fav') {
    const f = layout.favorites.find(x => x.id === id);
    if (!f) return null;
    const live = boundTab(id);
    return { node: f, live, url: (live && live.url) || f.url, renameKind: 'entry', renameValue: f.customTitle || '', placeholder: displayTitle('', live, f.title, f.url) };
  }
  for (const sp of layout.spaces) {
    const found = findIn(sp.pinned, id);
    if (!found) continue;
    if (found.type === 'folder') return { node: found, folder: true, renameKind: 'folder', renameValue: found.name };
    const live = boundTab(id);
    return { node: found, live, url: (live && live.url) || found.url, renameKind: 'entry', renameValue: found.customTitle || '', placeholder: displayTitle('', live, found.title, found.url) };
  }
  return null;
}

function findIn(nodes, id) {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.children) {
      const f = findIn(n.children, id);
      if (f) return f;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Context menu

// items: '-' for a line, { label } for a heading, { text, run, danger } for an
// action, or { text, sub: items } for a submenu that opens beside it.
function showMenu(x, y, items) {
  const menu = els.menu;
  fillMenu(menu, items);
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px';
  menu.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
  // A right-click doesn't move keyboard focus into the side panel, so without
  // this, Esc goes to the web page and a click there doesn't reach the panel.
  menu.focus({ preventScroll: true });
}

// Clicking the web page or another window takes focus away from the panel.
window.addEventListener('blur', () => hideMenu());
document.addEventListener('visibilitychange', () => hideMenu());

// Some pages (Google Sheets, say) keep focus where it was when clicked, so the
// panel never hears about the click. Close once the pointer has been out of
// the panel for a moment; a quick overshoot and back keeps the menu.
let menuLeaveTimer = null;
document.addEventListener('mouseout', e => {
  if (e.relatedTarget || els.menu.hidden) return;
  clearTimeout(menuLeaveTimer);
  menuLeaveTimer = setTimeout(hideMenu, 400);
});
document.addEventListener('mouseover', () => clearTimeout(menuLeaveTimer));

function fillMenu(el, items) {
  el.replaceChildren();
  for (const it of items) {
    if (!it) continue;
    if (it === '-') {
      el.append(Object.assign(document.createElement('div'), { className: 'sep' }));
    } else if (it.label && !it.run) {
      el.append(Object.assign(document.createElement('div'), { className: 'label', textContent: it.label }));
    } else {
      const b = document.createElement('button');
      b.className = 'item' + (it.danger ? ' danger' : '') + (it.sub ? ' has-sub' : '');
      b.textContent = it.text;
      if (it.sub) {
        b.append(Object.assign(document.createElement('span'), { className: 'chevron', textContent: '›' }));
        // Pointing opens it after a moment, so passing over on the way to
        // another item doesn't; clicking opens it at once.
        b.addEventListener('mouseenter', () => {
          clearTimeout(submenuTimer);
          submenuTimer = setTimeout(() => showSubmenu(b, it.sub), SUBMENU_DELAY_MS);
        });
        b.addEventListener('mouseleave', () => clearTimeout(submenuTimer));
        b.addEventListener('click', () => showSubmenu(b, it.sub));
      } else {
        b.addEventListener('click', () => {
          hideMenu();
          it.run();
        });
        // Pointing at another item of the main menu closes its submenu.
        if (el === els.menu) b.addEventListener('mouseenter', closeSubmenu);
      }
      el.append(b);
    }
  }
}

// To the right of its item, or if the panel is too narrow, against the right
// edge just below the item, so the item stays visible.
// It lives inside the menu, so clicks in it don't count as clicks outside.
const SUBMENU_DELAY_MS = 300;
let submenuTimer = null;

function showSubmenu(btn, items) {
  closeSubmenu();
  if (els.menu.hidden || !btn.isConnected) return;
  const sub = Object.assign(document.createElement('div'), { className: 'submenu' });
  fillMenu(sub, items);
  els.menu.append(sub);
  btn.classList.add('open');
  const r = btn.getBoundingClientRect();
  const s = sub.getBoundingClientRect();
  let left = r.right + 4, top = r.top - 5;
  if (left + s.width > innerWidth - 4) {
    left = innerWidth - s.width - 4;
    top = r.bottom;
  }
  sub.style.left = left + 'px';
  sub.style.top = Math.max(4, Math.min(top, innerHeight - s.height - 4)) + 'px';
}

function closeSubmenu() {
  clearTimeout(submenuTimer);
  els.menu.querySelector('.submenu')?.remove();
  els.menu.querySelector('.has-sub.open')?.classList.remove('open');
}

function hideMenu() {
  closeSubmenu();
  els.menu.hidden = true;
}

// A "Move to space" submenu of the other spaces, or nothing if there are none.
function spaceTargets(kind, id, exclude, run = sp => send({ type: 'moveToSpace', kind, id, spaceId: sp.id }).then(smartSpaceToast)) {
  const others = layout.spaces.filter(sp => sp.id !== exclude);
  if (!others.length) return null;
  return { text: 'Move to Space', sub: others.map(sp => ({ text: `${sp.icon || '•'}  ${sp.name}`, run: () => run(sp) })) };
}

function copy(url) {
  navigator.clipboard.writeText(url).then(() => toast('URL copied'));
}

// A favorite's or pinned tab's saved URL.
function urlMenu(id, item) {
  return { text: 'URL', sub: [
    { text: 'Copy', run: () => copy(item.url) },
    { text: 'Edit…', run: () => editEntryUrl(id, item) },
    item.live && { text: 'Set to Current Page', run: () => send({ type: 'setEntryUrl', id }) },
  ] };
}

function rowMenu(row, x, y) {
  const { kind, id } = row.dataset;
  const item = lookup(kind, id);
  if (!item) return;
  const space = currentSpace();
  const rename = { text: 'Rename', run: () => startRename(row) };
  const splitEl = row.closest('.split');
  if (splitEl) return showMenu(x, y, splitHalfMenu(row, splitEl, item, space));

  if (kind === 'tab') {
    showMenu(x, y, [
      rename,
      { text: 'Copy URL', run: () => copy(item.url) },
      { text: 'Duplicate', run: () => send({ type: 'duplicateMany', items: [{ kind, id }], windowId }) },
      { text: 'Add to Favorites', run: () => send({ type: 'favorite', kind: 'tab', id }) },
      { text: 'Pin', run: () => send({ type: 'pinTab', id }) },
      spaceTargets('tab', id, space.id),
      '-',
      { text: 'Close', danger: true, run: () => send({ type: 'closeTab', id }) },
    ]);
  } else if (kind === 'fav') {
    showMenu(x, y, [
      { text: 'Rename', run: () => renameFavorite(id, item) },
      urlMenu(id, item),
      { text: 'Unfavorite', run: () => send({ type: 'unfavorite', id, windowId }) },
      '-',
      item.live && { text: 'Close', run: () => send({ type: 'minimize', id }) },
      { text: 'Delete', danger: true, run: () => send({ type: 'deleteEntry', id }) },
    ]);
  } else if (item.folder) {
    const tabs = selectedTabs([{ kind, id, folder: true }]);
    const open = tabs.filter(t => t.open).map(({ kind, id }) => ({ kind, id }));
    const word = k => k === 1 ? 'Tab' : 'Tabs';
    showMenu(x, y, [
      rename,
      { text: 'New Subfolder', run: () => newFolder(id) },
      tabs.length && { text: `Copy ${tabs.length} ${tabs.length === 1 ? 'URL' : 'URLs'}`, run: () => navigator.clipboard.writeText(tabs.map(t => t.url).join('\n')).then(() => toast(`${tabs.length} ${tabs.length === 1 ? 'URL' : 'URLs'} copied`)) },
      spaceTargets('pinned', id, space.id),
      '-',
      open.length && { text: `Close ${open.length} Open ${word(open.length)}`, run: () => send({ type: 'closeMany', items: open }) },
      { text: 'Delete', danger: true, run: () => confirmAction(`Delete “${item.node.name}” and everything in it?`, () => send({ type: 'deleteEntry', id })) },
    ]);
  } else {
    showMenu(x, y, [
      rename,
      urlMenu(id, item),
      { text: 'Duplicate', run: () => send({ type: 'duplicateMany', items: [{ kind, id }], windowId }) },
      { text: 'Add to Favorites', run: () => send({ type: 'favorite', kind: 'pinned', id }) },
      { text: 'Unpin', run: () => send({ type: 'unpin', id, windowId }) },
      spaceTargets('pinned', id, space.id),
      '-',
      item.live && { text: 'Close', run: () => send({ type: 'minimize', id }) },
      { text: 'Delete', danger: true, run: () => send({ type: 'deleteEntry', id }) },
    ]);
  }
}

// One side of a split view: this tab's own actions, then the pair's.
function splitHalfMenu(row, splitEl, item, space) {
  const { id } = row.dataset;
  const split = splitEl.dataset.id;
  const pinned = splitEl.dataset.section === 'pinned';
  const moveSplit = target => send({ type: 'move', item: { kind: 'split', id: split }, target: { spaceId: space.id, ...target } });
  return [
    { text: 'Rename', run: () => startRename(row) },
    pinned ? urlMenu(id, item) : { text: 'Copy URL', run: () => copy(item.url) },
    '-',
    { label: 'Split View' },
    { text: 'Swap Sides', run: () => send({ type: 'swapSplit', id: split }) },
    { text: 'Separate Split View', run: () => send({ type: 'unsplit', id: split }) },
    pinned
      ? { text: 'Unpin Split View', run: () => moveSplit({ zone: 'unpinned', position: 'start' }) }
      : { text: 'Pin Split View', run: () => moveSplit({ zone: 'pinned', position: 'end' }) },
    spaceTargets('split', split, space.id),
    '-',
    pinned && item.live && { text: 'Close Tab', run: () => send({ type: 'minimize', id }) },
    pinned && { text: 'Close Split View', run: () => send({ type: 'minimize', id: split }) },
    pinned && { text: 'Delete Tab', danger: true, run: () => send({ type: 'deleteEntry', id }) },
    pinned && { text: 'Delete Split View', danger: true, run: () => send({ type: 'deleteEntry', id: split }) },
    !pinned && { text: 'Close Tab', danger: true, run: () => send({ type: 'closeTab', id }) },
  ];
}

function spaceMenu(x, y, space) {
  const i = layout.spaces.findIndex(s => s.id === space.id);
  showMenu(x, y, [
    { text: 'Edit Space…', run: () => openSpaceDialog(space) },
    { text: 'New Folder', run: () => newFolder(null) },
    { text: 'Archive Unpinned Tabs', run: () => send({ type: 'clearSpace', spaceId: space.id }) },
    i > 0 && { text: 'Move Space Left', run: () => send({ type: 'reorderSpace', id: space.id, dir: -1 }) },
    i < layout.spaces.length - 1 && { text: 'Move Space Right', run: () => send({ type: 'reorderSpace', id: space.id, dir: 1 }) },
    layout.spaces.length > 1 && '-',
    layout.spaces.length > 1 && { text: 'Delete Space', danger: true, run: () => confirmDeleteSpace(space) },
  ]);
}

function renameFavorite(id, item) {
  const initial = item.renameValue || item.placeholder || '';
  const name = prompt('Name for this favorite (leave empty to use the page title):', initial);
  if (name !== null && name.trim() !== initial) send({ type: 'rename', kind: 'entry', id, name });
}

function editEntryUrl(id, item) {
  let url = prompt('URL:', item.node.url);
  if (url === null || !(url = url.trim())) return;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
  try {
    url = new URL(url).href;
  } catch {
    toast('That isn’t a valid URL');
    return;
  }
  send({ type: 'setEntryUrl', id, url });
}

async function newFolder(parentId) {
  const id = await send({ type: 'newFolder', spaceId: currentSpace().id, parentId });
  pendingRename = id;
}

function confirmAction(text, run) {
  if (confirm(text)) run();
}

function confirmDeleteSpace(space) {
  confirmAction(`Delete the space “${space.name}”? Its pinned tabs, folders and open tabs will be closed and removed.`,
    () => send({ type: 'deleteSpace', id: space.id }));
}

// ---------------------------------------------------------------------------
// Dialogs

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function openDialog(html, onClose) {
  const d = els.dialog;
  d.innerHTML = html;
  d.returnValue = '';
  d.onclose = () => onClose && onClose(d.returnValue, d);
  d.showModal();
  return d;
}

// The keyboard shortcut for the system emoji picker. A page can't open it
// itself, but it works in any text field.
const EMOJI_KEYS = /Mac/.test(navigator.platform) ? 'fn E or ⌃⌘Space' : /Win/.test(navigator.platform) ? 'Windows key + .' : '';

function openSpaceDialog(space) {
  const isNew = !space;
  const used = new Set(layout.spaces.map(s => s.color));
  const data = space || {
    name: '',
    icon: ICON_PRESETS[layout.spaces.length % ICON_PRESETS.length],
    color: GROUP_COLORS.find(c => !used.has(c)) || 'grey',
  };
  const d = openDialog(`
    <form method="dialog">
      <h2>${isNew ? 'New space' : 'Edit space'}</h2>
      <label>Name<input type="text" name="name" required maxlength="40" placeholder="e.g. Travel"></label>
      <label>Icon<input type="text" name="icon" placeholder="One emoji or letter"></label>
      <div class="field-hint">${EMOJI_KEYS ? `${EMOJI_KEYS} opens the emoji picker, or pick one:` : 'Type one, or pick one:'}</div>
      <div class="icon-grid">${ICON_PRESETS.map(i => `<button type="button" data-icon="${i}">${i}</button>`).join('')}</div>
      <div>Color</div>
      <div class="swatches" style="margin-top:6px">${GROUP_COLORS.map(c => `
        <label class="swatch" title="${c}" style="--c:${COLOR_HEX[c]}"><input type="radio" name="color" value="${c}"><span></span></label>`).join('')}
      </div>
      <div class="actions">
        <span class="spacer"></span>
        <button class="btn" value="cancel" formnovalidate>Cancel</button>
        <button class="btn primary" value="ok">${isNew ? 'Create' : 'Save'}</button>
      </div>
    </form>`, async (value, dlg) => {
    if (value !== 'ok') return;
    const f = dlg.querySelector('form');
    const payload = {
      name: f.elements.name.value.trim(),
      icon: f.elements.icon.value.trim(),
      color: f.elements.color.value || 'grey',
    };
    if (isNew) await send({ type: 'createSpace', windowId, ...payload });
    else await send({ type: 'updateSpace', id: space.id, ...payload });
  });
  const f = d.querySelector('form');
  f.elements.name.value = data.name;
  f.elements.icon.value = data.icon;
  // One character: what was just typed or picked replaces what was there. An
  // emoji can be several code points (skin tones, flags, families), so count
  // what shows as one.
  f.elements.icon.addEventListener('input', e => {
    const el = e.target;
    const chars = [...new Intl.Segmenter().segment(el.value)];
    if (chars.length < 2) return;
    // The one just before the cursor is the one just typed.
    const typed = chars.find(c => c.index + c.segment.length === el.selectionStart) || chars.at(-1);
    el.value = typed.segment;
  });
  f.querySelector(`input[value="${data.color}"]`).checked = true;
  d.querySelector('.icon-grid').addEventListener('click', e => {
    const b = e.target.closest('[data-icon]');
    if (b) f.elements.icon.value = b.dataset.icon;
  });
  f.elements.name.focus();
}

// ---------------------------------------------------------------------------
// Sync storage: Chrome allows Sidecar 100 KB. The background measures the
// layout before each save (runtime.sync.size). From 80% the sidebar warns, and
// a dismissed warning comes back once usage grows another 5 points. Over the
// limit, or when Chrome refuses a save, it can't be dismissed: changes stop
// reaching other computers until there's room again.

const SYNC_LIMIT = 100_000;
const kb = n => `${Math.round(n / 1000)} KB`;
const syncUsed = () => Math.max(runtime?.sync?.size || 0, runtime?.sync?.bytes || 0);

// No other device on this Chrome profile has synced lately (see checkDevices).
const quietText = at => `Your other devices haven’t synced since ${new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}. If you’ve been using them, Chrome sync may be paused: look for “Verify It’s You” on Chrome’s profile button.`;

function renderSyncBanner() {
  const banner = $('sync-banner');
  const sync = runtime?.sync || {};
  if (sync.conflict) {
    const text = Object.assign(document.createElement('span'), { className: 'text' });
    const choose = Object.assign(document.createElement('a'), { textContent: 'Choose' });
    choose.addEventListener('click', openSyncConflictDialog);
    text.append('Sync is paused: another computer sent changes that may undo some of yours. ', choose);
    banner.replaceChildren(text);
    banner.className = 'over';
    banner.hidden = false;
    return;
  }
  const used = syncUsed();
  const pct = Math.round(used / SYNC_LIMIT * 100);
  const over = sync.status === 'over' || used > SYNC_LIMIT;
  let dismissed = 0;
  try { dismissed = Number(localStorage.getItem('syncWarnDismissed')) || 0; } catch {}
  let quietDismissed = 0;
  try { quietDismissed = Number(localStorage.getItem('syncQuietDismissed')) || 0; } catch {}
  if (!over && sync.quiet && sync.quiet !== quietDismissed) {
    const text = Object.assign(document.createElement('span'), { className: 'text' });
    const settings = Object.assign(document.createElement('a'), { textContent: 'Sync settings' });
    settings.addEventListener('click', () => chrome.tabs.create({ url: 'chrome://settings/syncSetup' }));
    text.append(`${quietText(sync.quiet)} `, settings);
    const close = Object.assign(document.createElement('button'), { className: 'close', textContent: '×', title: 'Hide until another device syncs' });
    close.addEventListener('click', () => {
      try { localStorage.setItem('syncQuietDismissed', String(sync.quiet)); } catch {}
      banner.hidden = true;
    });
    banner.replaceChildren(text, close);
    banner.className = '';
    banner.hidden = false;
    return;
  }
  if (!over && (pct < 80 || pct < dismissed + 5)) {
    banner.hidden = true;
    return;
  }
  const titles = layout.settings.syncTitles !== false && sync.titleBytes > 2000
    ? ` Turning off “Sync page titles” would free about ${kb(sync.titleBytes)}.` : '';
  const text = document.createElement('span');
  text.className = 'text';
  text.append(over
    ? `Sync is paused: Sidecar is over Chrome’s 100 KB limit. Changes stay on this computer until you free some space.${titles} `
    : `Sync storage is ${pct}% full (${kb(used)} of 100 KB).${titles} `);
  const details = Object.assign(document.createElement('a'), { textContent: 'Details' });
  details.addEventListener('click', () => openSettingsDialog('sync'));
  text.append(details);
  banner.replaceChildren(text);
  if (!over) {
    const close = Object.assign(document.createElement('button'), { className: 'close', textContent: '×', title: 'Hide until it grows further' });
    close.addEventListener('click', () => {
      try { localStorage.setItem('syncWarnDismissed', String(pct)); } catch {}
      banner.hidden = true;
    });
    banner.append(close);
  }
  banner.className = over ? 'over' : '';
  banner.hidden = false;
}

// Saves spaces, pinned tabs, favorites and settings as a file (Settings → Export).
async function exportBackup() {
  const data = await send({ type: 'exportData' });
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `sidecar-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Another computer's layout that Sidecar won't combine without asking: it's
// been behind for a while, or its version of Sidecar doesn't say what it was
// built from (see takeRemote in background.js).
// What going from one layout to another would change: spaces, folders, pinned
// tabs and favorites added, removed, renamed, readdressed or moved, and
// settings. Something inside a folder or space that's added or removed with
// it counts toward that, not on its own.
function layoutChanges(from, to) {
  const spaceName = sp => `${sp.icon ? sp.icon + ' ' : ''}${sp.name}`;
  // id -> { n, type, owner (the folder or space holding it), path (where, by name) }
  const index = l => {
    const m = new Map();
    const visit = (nodes, owner, path) => {
      for (const n of nodes) {
        if (n.type === 'split') { visit(n.children, owner, path); continue; }
        m.set(n.id, { n, type: n.type === 'folder' ? 'folder' : 'tab', owner, path });
        if (n.type === 'folder') visit(n.children, n.id, [...path, n.name]);
      }
    };
    for (const sp of l.spaces) {
      m.set(sp.id, { n: sp, type: 'space', owner: null, path: [] });
      visit(sp.pinned, sp.id, [spaceName(sp)]);
    }
    visit(l.favorites, 'fav', ['★ Favorites']);
    return m;
  };
  const A = index(from), B = index(to);
  const label = e => e.type === 'space' ? spaceName(e.n) : e.type === 'folder' ? e.n.name : e.n.customTitle || e.n.title || hostOf(e.n.url);
  const tabsIn = (m, id) => [...m.values()].filter(e => e.type === 'tab' && inside(m, e, id)).length;
  const inside = (m, e, id) => { for (let o = e.owner; o; o = m.get(o)?.owner) if (o === id) return true; return false; };
  const item = (e, change, extra = {}) => ({ change, type: e.type, label: label(e), url: e.n.url, where: e.path.join(' › '), ...extra });
  const out = [];
  const onlyIn = (X, Y, change) => {
    for (const [id, e] of X) {
      if (Y.has(id) || (e.owner && e.owner !== 'fav' && !Y.has(e.owner))) continue; // goes with its folder or space
      out.push(item(e, change, e.type === 'tab' ? {} : { count: tabsIn(X, id) }));
    }
  };
  onlyIn(B, A, 'added');
  onlyIn(A, B, 'removed');
  for (const [id, b] of B) {
    const a = A.get(id);
    if (!a || a.type !== b.type) continue;
    const was = label(a), now = label(b);
    const named = b.type === 'tab' ? (a.n.customTitle || '') !== (b.n.customTitle || '') : was !== now;
    if (named) out.push(item(b, 'renamed', { was }));
    if (b.type === 'tab' && a.n.url !== b.n.url) out.push(item(b, 'readdressed', { was: a.n.url }));
    if (b.type !== 'space' && a.owner !== b.owner) out.push(item(b, 'moved', { was: a.path.join(' › ') }));
  }
  const differ = settingChanges(from.settings || {}, to.settings || {});
  if (differ.length) out.push({ change: 'settings', type: 'settings', label: 'Settings', detail: differ.join('; ') });
  return out;
}

// "Archive after: 12 → 24 hours", "Polls folder: off → on", by Settings' names.
const SETTING_NAMES = {
  archiveHours: 'Archive after', compactTitles: 'Compact tab names', groupTabsBySpace: 'Tab groups',
  googleSuggest: 'Google suggestions', smartSpaceRules: 'Smart Spaces rules', syncTitles: 'Sync page titles', pinPolls: 'Polls folder',
};
function settingChanges(a, b) {
  const show = (k, v) => k === 'archiveHours' ? (v ? `${v} hours` : 'never') : typeof v === 'boolean' ? (v ? 'on' : 'off') : null;
  const out = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
    const from = show(k, a[k]), to = show(k, b[k]);
    out.push(`${SETTING_NAMES[k] || k}${from != null && to != null ? `: ${from} → ${to}` : ' changed'}`);
  }
  return out;
}

// One computer's changes for a choice: a count line, then the list.
function changesBlock(who, changes) {
  const block = document.createElement('div');
  block.className = 'changes';
  const counts = ['added', 'removed', 'renamed', 'moved', 'readdressed']
    .map(c => [c, changes.filter(x => x.change === c).length]).filter(([, n]) => n)
    .map(([c, n]) => `${n} ${c === 'readdressed' ? 'new address' + (n === 1 ? '' : 'es') : c}`);
  if (changes.some(x => x.change === 'settings')) counts.push('settings');
  block.append(Object.assign(document.createElement('div'), { className: 'who', textContent: `${who}: ${counts.join(' · ') || 'no changes'}` }));
  if (!changes.length) return block;
  const list = document.createElement('ul');
  const MARK = { added: '+', removed: '−', renamed: '✎', moved: '→', readdressed: '✎', settings: '⚙' };
  for (const x of changes) {
    const li = document.createElement('li');
    li.className = x.change;
    li.append(Object.assign(document.createElement('span'), { className: 'mark', textContent: MARK[x.change] }));
    if (x.type === 'tab') li.append(makeIcon(faviconFor(x.url)));
    else if (x.type === 'folder') li.insertAdjacentHTML('beforeend', FOLDER_SVG.closed);
    else if (x.type === 'settings') li.append(Object.assign(document.createElement('span'), { className: 'favicon' }));
    const text = document.createElement('span');
    text.className = 'text';
    const what = x.type === 'space' ? 'Space ' : x.type === 'folder' ? 'Folder ' : '';
    text.append(Object.assign(document.createElement('span'), { className: 'name', textContent: `${what}${x.label}` }));
    const contents = x.count ? `, with ${x.count} ${x.count === 1 ? 'tab' : 'tabs'}` : '';
    const detail = x.change === 'renamed' ? `was “${x.was}”`
      : x.change === 'moved' ? `from ${x.was} to ${x.where}`
      : x.change === 'readdressed' ? `address changed from ${x.was}`
      : x.change === 'settings' ? x.detail
      : `${x.change === 'added' ? 'added' : 'removed'}${x.where ? ` in ${x.where}` : ''}${contents}`;
    text.append(Object.assign(document.createElement('span'), { className: 'detail', textContent: detail }));
    li.append(text);
    list.append(li);
  }
  block.append(list);
  return block;
}

function openSyncConflictDialog() {
  const c = runtime?.sync?.conflict;
  if (!c) return;
  const date = t => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const why = c.remoteBase
    ? `Another computer sent its changes, but it hadn’t synced since ${date(c.remoteBase)}, so it may not have seen your recent changes.`
    : 'Another computer sent its changes, but it’s running an older version of Sidecar, so it can’t say which of your changes it had seen.';
  const combine = c.baseRev
    ? `Keeps the changes made on both computers.${c.removed ? ` The other computer deleted ${c.removed} pinned ${c.removed === 1 ? 'item' : 'items'} you have here, which would go.` : ''}`
    : 'Keeps everything from both computers. Anything deleted on just one of them comes back.';
  const d = openDialog(`
    <form method="dialog" class="sync-conflict">
      <h2>Sync needs your choice</h2>
      <p>${escapeHtml(why)} Sync is paused until you choose.</p>
      <div class="backup"><button type="button" class="btn" data-act="backup">Export My Current Settings as Backup</button></div>
      <div class="choices">
        <button class="btn primary" value="combine">Combine Both</button>
        <p>${escapeHtml(combine)}</p>
        <div class="preview" data-for="combine"></div>
        <button class="btn" value="mine">Keep This Computer’s</button>
        <p>Every computer gets this one’s spaces, pinned tabs, favorites and settings. The other computer’s changes are dropped.</p>
        <div class="preview" data-for="mine"></div>
        <button class="btn" value="theirs">Use Theirs</button>
        <p>This computer takes the other one’s. Changes made here that it hadn’t seen are dropped.</p>
        <div class="preview" data-for="theirs"></div>
      </div>
      <div class="actions">
        <span class="spacer"></span>
        <button class="btn" value="later" formnovalidate>Later</button>
      </div>
    </form>`, value => {
    if (['mine', 'theirs', 'combine'].includes(value)) send({ type: 'resolveSync', choice: value });
  });
  d.querySelector('[data-act="backup"]').addEventListener('click', e => {
    exportBackup().then(() => { e.target.textContent = 'Backup Saved to Downloads'; });
  });
  // Under each choice, what it would change on each computer.
  send({ type: 'syncPreview' }).then(p => {
    if (!p || !d.open) return;
    const here = 'This computer', there = 'Other computer';
    const fill = (choice, blocks) => d.querySelector(`.preview[data-for="${choice}"]`)?.append(...blocks);
    fill('combine', [changesBlock(here, layoutChanges(p.local, p.combined)), changesBlock(there, layoutChanges(p.remote, p.combined))]);
    fill('mine', [changesBlock(here, []), changesBlock(there, layoutChanges(p.remote, p.local))]);
    fill('theirs', [changesBlock(here, layoutChanges(p.local, p.remote)), changesBlock(there, [])]);
  }).catch(() => {});
}

// Roughly how much of the synced data each space and Favorites account for:
// each compressed on its own, scaled so they add up to the total.
async function syncBreakdown(total) {
  const strip = n => (layout.settings.syncTitles === false ? JSON.stringify(n, (k, v) => (k === 'title' ? '' : v)) : JSON.stringify(n));
  const gz = async str => (await new Response(new Blob([str]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()).byteLength;
  const parts = [];
  for (const sp of layout.spaces) parts.push({ name: `${sp.icon ? sp.icon + ' ' : ''}${sp.name}`, n: await gz(strip(sp)) });
  if (layout.favorites.length) parts.push({ name: '★ Favorites', n: await gz(strip(layout.favorites)) });
  const sum = parts.reduce((a, p) => a + p.n, 0) || 1;
  return parts.map(p => ({ ...p, bytes: p.n / sum * total })).sort((a, b) => b.bytes - a.bytes);
}

// Addresses long enough that removing one makes a real difference: over 300
// characters, about five times a typical one. Compressed, they still take
// roughly a byte per character.
const LONG_URL = 300;
function longUrls() {
  const out = [];
  const visit = (nodes, where) => walk(nodes, n => {
    if (n.type === 'tab' && n.url.length > LONG_URL) out.push({ id: n.id, url: n.url, where });
  });
  visit(layout.favorites, '★ Favorites');
  for (const sp of layout.spaces) visit(sp.pinned, `${sp.icon ? sp.icon + ' ' : ''}${sp.name}`);
  return out.sort((a, b) => b.url.length - a.url.length);
}

function renderSyncDetails(d) {
  const box = d.querySelector('.sync-details');
  const sync = runtime.sync || {};
  const used = syncUsed();
  const pct = used / SYNC_LIMIT;
  const meter = Object.assign(document.createElement('div'), { className: 'sync-meter' + (pct > 1 || sync.status === 'over' ? ' over' : pct >= 0.8 ? ' near' : '') });
  meter.append(Object.assign(document.createElement('div'), { className: 'fill' }));
  meter.firstChild.style.width = `${Math.min(100, pct * 100)}%`;
  const breakdown = Object.assign(document.createElement('p'), { className: 'sync-breakdown' });
  const usedText = Object.assign(document.createElement('p'), { textContent: `${kb(used)} of 100 KB used` });
  box.replaceChildren(usedText, meter, breakdown);
  if (used) syncBreakdown(used).then(parts => {
    breakdown.textContent = parts.map(p => `${p.name} ${p.bytes < 1000 ? '<1 KB' : kb(p.bytes)}`).join(' · ');
  });
  const long = longUrls();
  if (!long.length) return;
  const list = Object.assign(document.createElement('div'), { className: 'long-urls' });
  list.append(Object.assign(document.createElement('p'), { textContent: `Very long addresses (each takes as much room as about ${Math.round(LONG_URL / 70)} or more ordinary ones):` }));
  for (const l of long) {
    const row = Object.assign(document.createElement('div'), { className: 'long', title: l.url });
    const del = Object.assign(document.createElement('button'), { type: 'button', className: 'btn', textContent: 'Delete', title: 'Delete this pinned tab' });
    del.addEventListener('click', async () => {
      await send({ type: 'deleteEntry', id: l.id });
      row.remove();
      if (!list.querySelector('.long')) list.remove();
    });
    row.append(
      Object.assign(document.createElement('span'), { className: 'u', textContent: `${l.where} › ${l.url.replace(/^https?:\/\/(www\.)?/, '')}` }),
      Object.assign(document.createElement('span'), { className: 'kb', textContent: `~${(l.url.length / 1000).toFixed(1)} KB` }),
      del,
    );
    list.append(row);
  }
  box.append(list);
}

function timeAgo(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

function openArchiveDialog() {
  const list = runtime.archived;
  const d = openDialog(`
    <h2>Archived tabs</h2>
    <p>Unpinned tabs you closed, cleared or left unused for ${layout.settings.archiveHours || '∞'} hours. Tabs open less than 30 seconds aren't kept. Click one to reopen it.</p>
    <div class="archive-list"></div>
    <div class="actions">
      ${list.length ? '<button class="btn danger" data-act="clear">Clear Archive</button>' : ''}
      <span class="spacer"></span>
      <button class="btn" data-act="close">Done</button>
    </div>`);
  const box = d.querySelector('.archive-list');
  if (!list.length) box.innerHTML = '<p style="padding:0 6px">Nothing archived yet.</p>';
  list.forEach((a, index) => {
    const row = document.createElement('div');
    row.className = 'row';
    const sp = layout.spaces.find(s => s.id === a.spaceId);
    const title = document.createElement('span');
    title.className = 'title';
    title.textContent = a.title || hostOf(a.url);
    const when = document.createElement('span');
    when.className = 'when';
    when.textContent = timeAgo(a.archivedAt);
    row.title = a.url;
    row.append(makeIcon(faviconFor(a.url)), title);
    if (sp && sp.icon) row.append(Object.assign(document.createElement('span'), { className: 'space-tag', textContent: sp.icon }));
    row.append(when);
    row.addEventListener('click', () => {
      d.close();
      send({ type: 'restoreArchived', index, windowId });
    });
    box.append(row);
  });
  d.querySelector('.actions').addEventListener('click', e => {
    const act = e.target.dataset.act;
    if (act === 'clear' && !confirm('Clear the Archive? This also clears Undo, and can’t be undone.')) return;
    if (act === 'clear') send({ type: 'clearArchive' });
    if (act) d.close();
  });
}

function openSettingsDialog(section) {
  const st = layout.settings;
  const sync = runtime.sync || {};
  const bm = runtime.bookmarks || {};
  const used = kb(syncUsed());
  const syncText = sync.status === 'ok' ? `Synced ${timeAgo(sync.at)} ago`
    : sync.status === 'over' ? `Sync is paused: ${used} is over Chrome’s 100 KB limit. Delete some pinned tabs or favorites, or turn off syncing page titles.`
    : sync.status === 'error' ? `Sync error: ${sync.error}`
    : sync.conflict ? 'Sync is paused until you choose what to keep (see the note above the space icons).' : 'Waiting to sync…';
  const statusText = sync.quiet && sync.status === 'ok' ? `${syncText}. ${quietText(sync.quiet)}` : syncText;
  const d = openDialog(`
    <form method="dialog">
      <h2>Settings</h2>
      <label>Archive unpinned tabs after<br>
        <input type="number" class="short" name="archiveHours" min="0" step="1"> hours of no use <span style="color:var(--muted)">(0 = never)</span>
      </label>
      <label class="check"><input type="checkbox" name="compactTitles"> Compact tab names (drop “ - Site name” endings)</label>
      <label class="check"><input type="checkbox" name="groupTabsBySpace"> Mirror spaces as tab groups in Chrome’s tab strip</label>
      <label class="check"><input type="checkbox" name="googleSuggest"> Google suggestions in the command bar (sends what you type there to Google)</label>

      <h3>Smart Spaces</h3>
      <p>Links from other apps, and bookmarks opened in a new tab, open in the space where that site is pinned. Rules decide first (the top match wins), e.g. zoom.us or docs.google.com/spreadsheets. Moving such a tab to another space soon after it opens adds a rule.</p>
      <div class="smart-rules"></div>
      <div class="actions" style="margin-top:6px">
        <button type="button" class="btn" data-act="add-rule">Add rule</button>
      </div>
      <label class="check"><input type="checkbox" name="pinPolls"> Pin scheduling polls in a Polls folder</label>
      <p>Doodle, When2meet, Outlook scheduling polls and the like go into the folder named Polls when you open them (one is made in the first space if there isn’t one), and each is deleted after 30 days there.</p>
      <p class="poll-warning" style="color:var(--danger)" hidden></p>

      <h3 class="sync-heading">Sync</h3>
      <p>Spaces, pinned tabs, folders, favorites and settings sync through your Chrome account. Unpinned tabs stay on each computer.</p>
      <div class="sync-details"></div>
      <label class="check"><input type="checkbox" name="syncTitles"> Sync page titles (the names websites give their pages)</label>
      <p>Turning this off saves room. Each computer still shows the page titles of tabs it has opened; for others it shows the site name until you open them there. Names you type in by renaming a tab always sync, either way.</p>
      <p class="sync-status"></p>
      <div class="actions" style="margin-top:6px">
        <button type="button" class="btn" data-act="sync">Sync now</button>
        <button type="button" class="btn" data-act="pull">Replace with synced layout</button>
      </div>

      <h3>iPhone &amp; iPad</h3>
      <p>Chrome on iOS can’t run extensions, but it does sync bookmarks. This keeps a copy of your favorites and pinned tabs in Other Bookmarks → Sidecar, one folder per space. Changes made inside that folder get overwritten.</p>
      <label class="check"><input type="checkbox" name="mirrorBookmarks"> Mirror to bookmarks from this computer <span style="color:var(--muted)">(turn on for one computer only)</span></label>
      <p class="bookmark-status" style="color:var(--muted)"></p>

      <h3>Backup</h3>
      <div class="actions" style="margin-top:6px">
        <button type="button" class="btn" data-act="export">Export…</button>
        <button type="button" class="btn" data-act="import">Import…</button>
        <button type="button" class="btn" data-act="arc">Import from Arc…</button>
        <input type="file" accept="application/json,.json" hidden>
      </div>

      <h3>Keyboard</h3>
      <p>⌘T / Ctrl+T opens a new tab in the current space, unless you give it to the command bar. Space switching, pin and favorite shortcuts can be changed on Chrome’s shortcuts page. Set “Switch to a recent tab” there too (⌘E recommended on a Mac) to flip between recent tabs like ⌘Tab, and “Command bar” (⌘T recommended) for an Arc-style command bar.</p>
      <div class="actions" style="margin-top:6px">
        <button type="button" class="btn" data-act="shortcuts">Edit shortcuts…</button>
      </div>

      <div class="actions">
        <span style="color:var(--muted);font-size:12px">Sidecar v${chrome.runtime.getManifest().version}</span>
        <span class="spacer"></span>
        <button class="btn" value="cancel" formnovalidate>Cancel</button>
        <button class="btn primary" value="ok">Save</button>
      </div>
    </form>`, (value, dlg) => {
    if (value !== 'ok') return;
    const f = dlg.querySelector('form');
    send({
      type: 'updateSettings',
      settings: {
        archiveHours: Number(f.elements.archiveHours.value),
        compactTitles: f.elements.compactTitles.checked,
        syncTitles: f.elements.syncTitles.checked,
        groupTabsBySpace: f.elements.groupTabsBySpace.checked,
        googleSuggest: f.elements.googleSuggest.checked,
        pinPolls: f.elements.pinPolls.checked,
        smartSpaceRules: [...dlg.querySelectorAll('.smart-rule')]
          .map(r => ({ site: r.querySelector('input').value.trim(), spaceId: r.querySelector('select').value }))
          .filter(r => r.site),
      },
    });
    if (f.elements.mirrorBookmarks.checked !== !!bm.enabled) {
      send({ type: 'setBookmarkMirror', enabled: f.elements.mirrorBookmarks.checked });
    }
  });
  const f = d.querySelector('form');
  f.elements.archiveHours.value = st.archiveHours;
  f.elements.compactTitles.checked = st.compactTitles;
  f.elements.syncTitles.checked = st.syncTitles !== false;
  f.elements.groupTabsBySpace.checked = st.groupTabsBySpace;
  f.elements.googleSuggest.checked = st.googleSuggest;
  f.elements.pinPolls.checked = !!st.pinPolls;
  // More than one folder named Polls: say which one polls will go in.
  const pollWarning = d.querySelector('.poll-warning');
  const showPollWarning = () => {
    const where = [];
    for (const sp of layout.spaces) {
      walk(sp.pinned, n => { if (n.type === 'folder' && n.name.trim().toLowerCase() === 'polls') where.push(sp.name); });
    }
    pollWarning.hidden = !f.elements.pinPolls.checked || where.length < 2;
    pollWarning.textContent = `You have ${where.length} folders named Polls (in ${[...new Set(where)].join(', ')}). New polls go into the first one in ${where[0]}, and only that one is cleared after 30 days. Rename or delete the others.`;
  };
  f.elements.pinPolls.addEventListener('change', showPollWarning);
  showPollWarning();
  const rules = d.querySelector('.smart-rules');
  const addRule = (site = '', spaceId = currentSpace().id) => {
    const row = Object.assign(document.createElement('div'), { className: 'smart-rule' });
    const input = Object.assign(document.createElement('input'), { type: 'text', value: site, placeholder: 'Site, e.g. zoom.us' });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); }); // not Cancel, the form's first button
    const select = document.createElement('select');
    select.append(...layout.spaces.map(sp => new Option(`${sp.icon || '•'} ${sp.name}`, sp.id, false, sp.id === spaceId)));
    const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'btn', textContent: '×', title: 'Remove rule' });
    remove.dataset.act = 'remove-rule';
    row.append(input, select, remove);
    rules.append(row);
    return input;
  };
  for (const r of st.smartSpaceRules || []) addRule(r.site, r.spaceId);
  f.elements.mirrorBookmarks.checked = !!bm.enabled;
  d.querySelector('.bookmark-status').textContent = !bm.enabled ? ''
    : bm.error ? `Bookmark error: ${bm.error}`
    : bm.at ? `Updated ${timeAgo(bm.at)} ago` : 'Waiting to update…';
  const status = d.querySelector('.sync-status');
  status.textContent = statusText;
  renderSyncDetails(d);
  if (section === 'sync') d.querySelector('.sync-heading').scrollIntoView({ block: 'start' });
  const file = d.querySelector('input[type=file]');

  d.addEventListener('click', async e => {
    const act = e.target.dataset && e.target.dataset.act;
    if (act === 'sync') {
      status.textContent = 'Syncing…';
      const s = await send({ type: 'syncNow' });
      status.textContent = s.status === 'ok' ? 'Synced just now.'
        : s.status === 'over' ? 'Sync is paused: still over Chrome’s 100 KB limit.' : `Sync error: ${s.error}`;
    } else if (act === 'pull') {
      if (confirm('Replace this computer’s spaces, pinned tabs and favorites with the last synced version?')) {
        await send({ type: 'pullSync' });
        d.close();
      }
    } else if (act === 'export') {
      await exportBackup();
    } else if (act === 'import') {
      file.click();
    } else if (act === 'arc') {
      chrome.tabs.create({ url: chrome.runtime.getURL('import.html') });
      d.close();
    } else if (act === 'add-rule') {
      addRule().focus();
    } else if (act === 'remove-rule') {
      e.target.closest('.smart-rule').remove();
    } else if (act === 'shortcuts') {
      chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
    }
  });
  file.addEventListener('change', async () => {
    const f0 = file.files[0];
    if (!f0) return;
    try {
      const data = JSON.parse(await f0.text());
      if (!confirm('Replace your spaces, pinned tabs and favorites with this backup? It will also sync to your other computers.')) return;
      await send({ type: 'importData', data });
      d.close();
      toast('Backup imported');
    } catch (err) {
      toast('Could not import: ' + err.message);
    }
  });
}

let toastTimer = null;
// action: an optional { text, run } button, e.g. Undo. Stays up longer with one.
function toast(text, action) {
  els.toast.replaceChildren(text);
  if (action) {
    const b = Object.assign(document.createElement('button'), { textContent: action.text });
    b.addEventListener('click', () => {
      els.toast.hidden = true;
      action.run();
    });
    els.toast.append(b);
  }
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, action ? 6000 : 2600);
}

// After a move that taught Smart Spaces a rule (see moveMany in background.js).
function smartSpaceToast(res) {
  if (!res?.sites) return;
  const what = res.sites.length === 1 ? res.sites[0] : `${res.sites.length} sites`;
  toast(`Smart Spaces: ${what} will open in ${res.space}`, { text: 'Undo', run: () => send({ type: 'setSmartSpaceRules', rules: res.before }) });
}

// ---------------------------------------------------------------------------
// Clicks

const rowOf = target => target.closest('.row[data-id], .fav[data-id]');

document.addEventListener('click', e => {
  if (!els.menu.contains(e.target)) hideMenu();
  if (editing || els.dialog.open) return;

  const sound = e.target.closest('.audible');
  if (sound) {
    send({ type: 'toggleMute', tabId: Number(sound.dataset.tabId) });
    return;
  }
  const row = rowOf(e.target);
  const btn = e.target.closest('.hover-btn');
  if (row && btn) {
    const { id } = row.dataset;
    const type = { minimize: 'minimize', delete: 'deleteEntry', close: 'closeTab' }[btn.dataset.action];
    if (type !== 'minimize') hideRow(row); // − keeps a pinned tab's row, just closes the tab
    send({ type, id });
    return;
  }
  if (row && (e.metaKey || e.ctrlKey || e.shiftKey) && isSelectable(row)) {
    selectClick(row, e.shiftKey);
    return;
  }
  if (row && selection.size) clearSelection();
  if (row) {
    if (row.dataset.type === 'folder') {
      holdScroll();
      send({ type: 'toggleFolder', id: row.dataset.id });
    }
    else send({ type: 'activate', kind: row.dataset.kind === 'tab' ? 'tab' : 'entry', id: row.dataset.id, windowId });
    return;
  }
  const spaceBtn = e.target.closest('.space-btn');
  if (spaceBtn) {
    send({ type: 'switchSpace', windowId, spaceId: spaceBtn.dataset.spaceId });
    return;
  }
  const id = e.target.closest('[id]')?.id;
  if (id === 'new-tab') send({ type: 'newTab', windowId });
  else if (id === 'clear-btn') send({ type: 'clearSpace', spaceId: currentSpace().id });
  else if (id === 'new-folder-btn') newFolder(null);
  else if (id === 'space-menu-btn') {
    const r = e.target.closest('button').getBoundingClientRect();
    spaceMenu(r.left, r.bottom + 4, currentSpace());
  } else if (id === 'add-space-btn') openSpaceDialog(null);
  else if (id === 'settings-btn') openSettingsDialog();
  else if (id === 'archive-btn') openArchiveDialog();
  else if (id === 'undo-btn') undo();
  else if (id === 'mute-mode-btn') {
    const on = !runtime?.muteMode;
    send({ type: 'setMuteMode', on }).then(() => toast(on ? 'All Tabs Muted' : 'All Tabs Unmuted'), () => {});
  }
});

// ---------------------------------------------------------------------------
// Undo (see background.js): the button, ⌘Z / Ctrl+Z while the sidebar has focus,
// and the command bar all step back through the same list.

const UNDO_KEY = /Mac/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z';

function showUndoLabel(label) {
  $('undo-btn').title = label ? `Undo: ${label} (${UNDO_KEY})` : `Undo: reopen the last closed tab (${UNDO_KEY})`;
}

function undo() {
  hideMenu();
  send({ type: 'undo', windowId }).then(text => text && toast(text), () => {});
}

// Middle-click closes, like a normal tab strip.
document.addEventListener('auxclick', e => {
  if (e.button !== 1) return;
  const row = rowOf(e.target);
  if (!row || row.dataset.type === 'folder') return;
  if (row.dataset.kind === 'tab') {
    send({ type: 'closeTab', id: row.dataset.id });
    hideRow(row);
  } else send({ type: 'minimize', id: row.dataset.id });
});

document.addEventListener('dblclick', e => {
  if (editing) return;
  if (e.target.closest('#space-name')) return renameSpaceInline();
  const row = rowOf(e.target);
  // Folders rename from the right-click menu only: they get double-clicked too often by accident.
  if (row && row.classList.contains('row') && row.dataset.type !== 'folder' && e.target.closest('.title')) startRename(row);
});

document.addEventListener('contextmenu', e => {
  if (editing) return;
  e.preventDefault();
  const row = rowOf(e.target);
  if (row && selection.size > 1 && selection.has(keyOf(row))) return multiMenu(e.clientX, e.clientY);
  if (row && selection.size) clearSelection();
  if (row) return rowMenu(row, e.clientX, e.clientY);
  const spaceBtn = e.target.closest('.space-btn');
  if (spaceBtn) {
    const sp = layout.spaces.find(s => s.id === spaceBtn.dataset.spaceId);
    if (sp) spaceMenu(e.clientX, e.clientY, sp);
    return;
  }
  if (e.target.closest('#pinned, #space-header')) {
    showMenu(e.clientX, e.clientY, [
      { text: 'New Folder', run: () => newFolder(null) },
      { text: 'Edit Space…', run: () => openSpaceDialog(currentSpace()) },
    ]);
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    hideMenu();
    endSpaceDrag(false);
    if (!editing && !els.dialog.open) clearSelection();
  }
  // Typing in a box keeps its own undo.
  const typing = editing || els.dialog.open || e.target.closest?.('input, textarea, [contenteditable]');
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z' && !typing) {
    e.preventDefault();
    undo();
  }
});

// Two-finger horizontal swipe switches spaces, like Arc.
let wheelAcc = 0;
let wheelLockUntil = 0;
let wheelResetTimer = null;
document.addEventListener('wheel', e => {
  if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.5 || els.dialog.open) return;
  clearTimeout(wheelResetTimer);
  wheelResetTimer = setTimeout(() => { wheelAcc = 0; }, 250);
  if (Date.now() < wheelLockUntil) return;
  wheelAcc += e.deltaX;
  if (Math.abs(wheelAcc) > 90) {
    send({ type: 'cycleSpace', windowId, dir: wheelAcc > 0 ? 1 : -1 });
    wheelAcc = 0;
    wheelLockUntil = Date.now() + 700;
  }
}, { passive: true });

// ---------------------------------------------------------------------------
// Drag and drop

let indicator = null;

function clearIndicator() {
  if (indicator) indicator.el.classList.remove(indicator.cls);
  indicator = null;
}

function computeDrop(e) {
  if (!drag) return null;
  // The divider is the natural place to drop when dragging a tab up to pin it.
  if (e.target.closest('#divider')) {
    return { el: els.pinned, cls: 'drop-zone', target: { zone: 'pinned', spaceId: currentSpace().id, position: 'end' } };
  }
  const zoneEl = e.target.closest('[data-zone]');
  if (!zoneEl) return null;
  const zone = zoneEl.dataset.zone;
  const spaceId = currentSpace().id;

  if (zone === 'space') {
    return { el: zoneEl, cls: 'drop-inside', target: { zone, spaceId: zoneEl.dataset.spaceId } };
  }
  if ((drag.type === 'folder' || drag.folderIds?.length) && zone !== 'pinned') return null;
  if (drag.type === 'split' && zone === 'favorites') return null;

  const row = rowOf(e.target);
  if (row && zoneEl.contains(row)) {
    if (row.dataset.id === drag.id || drag.keys?.has(keyOf(row))) return null;
    if (drag.type === 'folder' && row.closest(`[data-folder="${drag.id}"]`)) return null;
    if (drag.folderIds?.some(f => row.closest(`[data-folder="${f}"]`))) return null; // into itself
    // A split view takes drops only before or after it, as a whole.
    const splitEl = row.closest('.split');
    if (splitEl) {
      if (splitEl.dataset.id === drag.id) return null;
      const r = splitEl.getBoundingClientRect();
      const position = e.clientY - r.top < r.height / 2 ? 'before' : 'after';
      const halves = splitEl.querySelectorAll('.row');
      const refId = zone === 'pinned' ? splitEl.dataset.id : halves[position === 'before' ? 0 : 1].dataset.id;
      return { el: splitEl, cls: 'drop-' + position, target: { zone, spaceId, refId, position } };
    }
    const r = row.getBoundingClientRect();
    let position;
    if (row.classList.contains('fav')) {
      position = e.clientX - r.left < r.width / 2 ? 'before' : 'after';
    } else {
      const f = (e.clientY - r.top) / r.height;
      if (row.dataset.type === 'folder') {
        position = f < 0.28 ? 'before' : (f > 0.72 && row.classList.contains('collapsed') && !row.classList.contains('partial') ? 'after' : 'inside');
      } else if (drag.type === 'tab' && drag.kind !== 'fav' && f >= 0.4 && f <= 0.6) {
        // The middle of a tab makes a split view; which half picks the dragged tab's side.
        const side = e.clientX - r.left < r.width / 2 ? 'left' : 'right';
        return { el: row, cls: 'drop-split-' + side, target: { split: true, kind: row.dataset.kind, id: row.dataset.id, side } };
      } else {
        position = f < 0.5 ? 'before' : 'after';
      }
    }
    return { el: row, cls: 'drop-' + position, target: { zone, spaceId, refId: row.dataset.id, position } };
  }
  const atStart = !!e.target.closest('#new-tab');
  return { el: zoneEl, cls: 'drop-zone', target: { zone, spaceId, position: atStart ? 'start' : 'end' } };
}

// Chrome's default drag image is the whole row, centered where it was grabbed,
// which hides the drop line. Use a small icon + name chip instead. Its padding
// is transparent, so the chip itself shows below and right of the cursor.
// The chip lives offscreen permanently: adding elements during dragstart can
// cancel the drag.
const dragName = src => [...src.querySelectorAll('.title')].map(t => t.textContent).join(' | ') || src.title.split('\n')[0];

function setDragChip(e, src, name = dragName(src)) {
  const chip = els.dragChip;
  const icon = src.querySelector('.favicon, .folder-icon, img');
  chip.classList.toggle('folder', src.dataset.type === 'folder');
  const pill = document.createElement('div');
  const label = document.createElement('span');
  label.textContent = name;
  pill.append(...(icon ? [icon.cloneNode(true)] : []), label);
  chip.replaceChildren(pill);
  e.dataTransfer.setDragImage(chip, 0, 0);
}

document.addEventListener('dragstart', e => {
  const src = e.target.closest && e.target.closest('[draggable="true"][data-id]');
  if (!src || editing) return;
  hideMenu();
  const d = drag = { kind: src.dataset.kind, id: src.dataset.id, type: src.dataset.type };
  e.dataTransfer.effectAllowed = 'move';
  // Dragging one of several selected tabs takes them all.
  const multi = selection.size > 1 && selection.has(keyOf(src)) && selectedItems();
  if (multi) {
    Object.assign(d, {
      type: 'multi',
      items: multi.map(({ kind, id }) => ({ kind, id })),
      keys: new Set(selection),
      folderIds: multi.filter(i => i.folder).map(i => i.id),
    });
    const urls = multi.map(i => i.url).filter(Boolean); // folders have none
    e.dataTransfer.setData('text/uri-list', urls.join('\r\n'));
    e.dataTransfer.setData('text/plain', urls.join('\n'));
  } else if (src.dataset.url) {
    e.dataTransfer.setData('text/uri-list', src.dataset.url);
    e.dataTransfer.setData('text/plain', src.dataset.url);
  } else {
    e.dataTransfer.setData('text/plain', src.dataset.id);
  }
  setDragChip(e, src, multi ? `${multi.length} tabs` : undefined);
  // Changing layout during dragstart (body.dragging expands an empty Favorites bar)
  // makes Chrome cancel the drag, so wait a frame, and skip if it already ended.
  d.src = src;
  requestAnimationFrame(() => {
    if (drag === d) showDragging(true);
  });
});

// The dragging look: an expanded Favorites bar and dimmed source rows.
function showDragging(on) {
  document.body.classList.toggle('dragging', on);
  if (!on) {
    document.querySelectorAll('.drag-src').forEach(n => n.classList.remove('drag-src'));
    return;
  }
  drag.src.classList.add('drag-src');
  if (drag.keys) for (const r of selectableRows()) if (drag.keys.has(keyOf(r))) r.classList.add('drag-src');
}

// Holding a drag over another space's icon switches to that space, so the
// item can be dropped in place there. The sidebar then re-renders mid-drag,
// which would take the dragged row out of the page; Chrome sends dragend to
// that row, so it's kept, hidden, to still hear it.
const SPACE_HOVER_MS = 600;
let hoverSpace = null; // { id, timer }

function hoverOverSpace(id) {
  if (hoverSpace?.id === id) return;
  clearSpaceHover();
  if (!id || id === currentSpace().id) return;
  hoverSpace = { id, timer: setTimeout(() => {
    if (!drag || hoverSpace?.id !== id) return;
    drag.live = true;
    send({ type: 'switchSpace', windowId, spaceId: id });
  }, SPACE_HOVER_MS) };
}

function clearSpaceHover() {
  if (hoverSpace) clearTimeout(hoverSpace.timer);
  hoverSpace = null;
}

function keepDragSource() {
  if (!drag.src.isConnected) els.dragKeep.append(drag.src);
  if (indicator && !indicator.el.isConnected) indicator = null;
  if (document.body.classList.contains('dragging')) showDragging(true);
}

// In case dragend never arrives: the mouse moving again means the drag is over.
document.addEventListener('mousemove', () => {
  if (drag?.live) endDrag();
});

// Esc cancels a drag at once, but dragend only comes after macOS slides the
// drag image back, which takes a while. The cancel sends a dragleave with
// nowhere to go first, as does leaving the panel, so drop the drag look then.
// If the drag comes back in, dragover brings it back.
document.addEventListener('dragleave', e => {
  if (!drag || e.relatedTarget) return;
  clearSpaceHover();
  clearIndicator();
  showDragging(false);
});

document.addEventListener('dragover', e => {
  if (drag && !document.body.classList.contains('dragging')) showDragging(true);
  const drop = computeDrop(e);
  hoverOverSpace(drop?.target.zone === 'space' ? drop.target.spaceId : null);
  if (!drop) {
    clearIndicator();
    return;
  }
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  if (!indicator || indicator.el !== drop.el || indicator.cls !== drop.cls) {
    clearIndicator();
    drop.el.classList.add(drop.cls);
    indicator = drop;
  }
});

document.addEventListener('drop', e => {
  const drop = computeDrop(e);
  if (!drop) return;
  e.preventDefault();
  const item = { kind: drag.kind, id: drag.id };
  const items = drag.items;
  endDrag();
  if (items) {
    clearSelection();
    send({ type: 'moveMany', items, target: drop.target, windowId }).then(smartSpaceToast);
  } else if (drop.target.split) {
    const { split, ...target } = drop.target;
    send({ type: 'split', item, target, windowId });
  } else {
    send({ type: 'move', item, target: drop.target, windowId }).then(smartSpaceToast);
  }
});

// Space icons reorder by dragging, but only after holding one still for a
// moment, so a click that wobbles doesn't move a space. This follows the
// pointer itself rather than using drag and drop: an icon can't reliably be
// made draggable once the button is already down. While it runs, drag is set,
// which holds off re-rendering, so the icons under the pointer stay put.
const SPACE_HOLD_MS = 500;
let spaceHold = null;   // { id, x, y, pointerId, timer }: pressed, not held long enough yet
let spaceDrag = null;   // { id }: held, following the pointer
let swallowClick = false;

function spaceBtnFor(id) {
  return els.spaces.querySelector(`.space-btn[data-space-id="${id}"]`);
}

els.spaces.addEventListener('pointerdown', e => {
  const btn = e.button === 0 && !spaceDrag && e.target.closest('.space-btn');
  if (!btn || layout.spaces.length < 2) return;
  const hold = spaceHold = { id: btn.dataset.spaceId, x: e.clientX, y: e.clientY, pointerId: e.pointerId };
  hold.timer = setTimeout(() => {
    if (spaceHold !== hold) return;
    spaceHold = null;
    startSpaceDrag(hold);
  }, SPACE_HOLD_MS);
});

function startSpaceDrag({ id, x, y, pointerId }) {
  hideMenu();
  drag = { type: 'space', id };
  spaceDrag = { id };
  document.body.classList.add('space-dragging');
  // The drop line takes the color of the space being moved.
  const sp = layout.spaces.find(s => s.id === id);
  els.spaces.style.setProperty('--drop', COLOR_HEX[sp?.color] || COLOR_HEX.grey);
  spaceBtnFor(id)?.classList.add('held');
  moveSpaceDrag(x, y);
  try { els.spaces.setPointerCapture(pointerId); } catch {}
}

// The held icon stays put; a line between icons shows where it would land.
function moveSpaceDrag(x, y) {
  const btn = document.elementFromPoint(x, y)?.closest('.space-btn');
  if (!btn || btn.dataset.spaceId === spaceDrag.id) return clearIndicator();
  const r = btn.getBoundingClientRect();
  const position = x - r.left < r.width / 2 ? 'before' : 'after';
  const cls = 'drop-' + position;
  if (indicator?.el === btn && indicator.cls === cls) return;
  clearIndicator();
  btn.classList.add(cls);
  indicator = { el: btn, cls, target: { refId: btn.dataset.spaceId, position } };
}

function endSpaceDrag(drop) {
  if (!spaceDrag) return;
  const { id } = spaceDrag;
  const target = drop && indicator?.target;
  spaceDrag = null;
  document.body.classList.remove('space-dragging');
  els.spaces.style.removeProperty('--drop');
  spaceBtnFor(id)?.classList.remove('held');
  endDrag();
  if (target) send({ type: 'reorderSpace', id, ...target });
}

document.addEventListener('pointermove', e => {
  if (spaceDrag) moveSpaceDrag(e.clientX, e.clientY);
  else if (spaceHold && Math.hypot(e.clientX - spaceHold.x, e.clientY - spaceHold.y) > 4) cancelSpaceHold();
});

document.addEventListener('pointerup', () => {
  cancelSpaceHold();
  if (!spaceDrag) return;
  // The click that comes with letting go mustn't switch spaces.
  swallowClick = true;
  setTimeout(() => { swallowClick = false; });
  endSpaceDrag(true);
});

document.addEventListener('pointercancel', () => {
  cancelSpaceHold();
  endSpaceDrag(false);
});

document.addEventListener('click', e => {
  if (!swallowClick) return;
  swallowClick = false;
  e.stopPropagation();
  e.preventDefault();
}, true);

function cancelSpaceHold() {
  if (spaceHold) clearTimeout(spaceHold.timer);
  spaceHold = null;
}

function endDrag() {
  clearIndicator();
  clearSpaceHover();
  drag = null;
  els.dragKeep.replaceChildren();
  showDragging(false);
  if (dirty) refresh();
}

document.addEventListener('dragend', endDrag);

// ---------------------------------------------------------------------------
// Start

async function init() {
  windowId = (await chrome.windows.getCurrent()).id;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') scheduleRefresh();
    if (area === 'session' && changes.undoLabel) showUndoLabel(changes.undoLabel.newValue);
  });
  chrome.storage.session.get('undoLabel').then(({ undoLabel }) => showUndoLabel(undoLabel)).catch(() => showUndoLabel(''));
  for (const ev of [chrome.tabs.onUpdated, chrome.tabs.onActivated, chrome.tabs.onRemoved,
    chrome.tabs.onCreated, chrome.tabs.onAttached, chrome.tabs.onDetached]) {
    ev.addListener(scheduleRefresh);
  }
  await send({ type: 'ping' }).catch(() => {}); // wakes the worker so state exists
  await refresh();
}

init();
