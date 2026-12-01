// Combining two computers' layouts, so a change made on one isn't lost when
// another, which hadn't seen it yet, syncs its own.
//
// Each synced layout says which synced version it was built from (its base).
// Given that version, mergeLayouts() works out what each computer changed
// since and keeps both: for each space, folder and pinned tab, its fields and
// where it sits come from whichever side changed them. Something deleted on
// one side stays only if the other changed it. Where both changed the same
// thing, this computer's version wins. Page titles aren't compared: each
// computer keeps its own.
//
// Without that version it's a plain combination: everything on either side
// is kept, so things deleted on one come back.

const FIELDS = {
  tab: ['url', 'customTitle', 'pollAdded'],
  folder: ['name', 'collapsed'],
  split: [],
  space: ['name', 'icon', 'color'],
};

// Every space and node by id, with the list it's in ('spaces', 'fav',
// 'space:<id>', 'folder:<id>' or 'split:<id>'), and each list's ids in order.
function index(layout) {
  const items = new Map();
  const lists = new Map();
  const add = (list, it) => {
    if (!lists.has(list)) lists.set(list, []);
    items.set(it.id, { ...it, list });
    lists.get(list).push(it.id);
  };
  const addNodes = (nodes, list) => {
    for (const n of nodes || []) {
      if (!n || !n.id || items.has(n.id)) continue;
      const kind = n.type === 'folder' || n.type === 'split' ? n.type : 'tab';
      add(list, { id: n.id, kind, src: n });
      if (n.children) addNodes(n.children, `${kind}:${n.id}`);
    }
  };
  for (const sp of layout?.spaces || []) {
    if (!sp || !sp.id || items.has(sp.id)) continue;
    add('spaces', { id: sp.id, kind: 'space', src: sp });
    addNodes(sp.pinned, `space:${sp.id}`);
  }
  addNodes(layout?.favorites, 'fav');
  return { items, lists };
}

// The longest run of ids two lists share in the same order.
function commonOrder(a, b) {
  const n = a.length, m = b.length;
  const len = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      len[i][j] = a[i] === b[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
    }
  }
  const out = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[i] === b[j]) { out.push(a[i]); i++; j++; }
    else if (len[i + 1][j] >= len[i][j + 1]) i++;
    else j++;
  }
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fieldsOf = it => FIELDS[it.kind].map(f => it.src[f] ?? null);
const changed = (it, was) => !same(fieldsOf(it), fieldsOf(was)) || it.list !== was.list;

// base: the version both were built from, or null if it isn't known.
// local wins where both changed the same thing, and gives the titles.
// Returns the layout, and how many of local's items remote's deletions took.
export function mergeLayouts(base, local, remote) {
  const B = index(base), L = index(local), R = index(remote);
  const known = !!base;
  const kept = new Map(); // id -> { kind, fields, list, from: L or R, title }
  let removed = 0;

  for (const id of new Set([...L.items.keys(), ...R.items.keys()])) {
    const b = B.items.get(id), l = L.items.get(id), r = R.items.get(id);
    // Deleted on one side: gone, unless the other side has changed it since.
    if (known && b && !(l && r)) {
      if (l && !changed(l, b)) { removed++; continue; }
      if (r && !changed(r, b)) continue;
    }
    const kind = (l || r).kind;
    const fields = {};
    FIELDS[kind].forEach((f, i) => {
      const lv = l && fieldsOf(l)[i], rv = r && fieldsOf(r)[i];
      fields[f] = !l ? rv : !r || !known || !b || !same(lv, fieldsOf(b)[i]) ? lv : rv;
    });
    const fromR = !l || (r && known && b && l.list === b.list && r.list !== b.list);
    kept.set(id, { id, kind, fields, list: (fromR ? r : l).list, from: fromR ? R : L, title: l?.src.title || r?.src.title || '' });
  }
  if (![...kept.values()].some(k => k.kind === 'space')) return { layout: structuredClone(local), removed: 0 };

  const ownerOf = list => (list.includes(':') ? list.slice(list.indexOf(':') + 1) : null);
  const usable = list => !ownerOf(list) || kept.has(ownerOf(list));
  const firstSpace = () => {
    for (const X of [L, R]) for (const id of X.lists.get('spaces') || []) if (kept.has(id)) return id;
  };
  // Its list's owner is gone (say, a folder deleted on the other computer):
  // it goes where that owner was, or to the first space.
  for (const k of kept.values()) {
    if (k.kind === 'space') continue;
    let list = k.list;
    for (let n = 0; n < 50 && list && !usable(list); n++) {
      const owner = ownerOf(list);
      list = (L.items.get(owner) || R.items.get(owner))?.list;
    }
    if (!list || !usable(list) || list === 'spaces' || (list === 'fav' && k.kind !== 'tab')) list = `space:${firstSpace()}`;
    k.list = list;
  }
  // A folder can't end up inside itself (moved into each other on two
  // computers): this computer's placement, or else the first space.
  for (const k of kept.values()) {
    if (k.kind !== 'folder') continue;
    const loops = () => {
      const seen = new Set();
      for (let list = k.list; list.startsWith('folder:');) {
        const owner = ownerOf(list);
        if (owner === k.id || seen.has(owner)) return true;
        seen.add(owner);
        list = kept.get(owner)?.list || '';
      }
      return false;
    };
    if (!loops()) continue;
    const l = L.items.get(k.id);
    if (l && usable(l.list)) Object.assign(k, { list: l.list, from: L });
    if (loops()) Object.assign(k, { list: `space:${firstSpace()}`, from: L });
  }

  // Each list's order: this computer's, unless only the other reordered it.
  // Items new to it go after their nearest neighbor in the list they came
  // from, passing over neighbors that sit elsewhere in the order kept.
  const members = new Map();
  for (const k of kept.values()) {
    if (!members.has(k.list)) members.set(k.list, new Set());
    members.get(k.list).add(k.id);
  }
  const order = new Map();
  for (const [list, ids] of members) {
    const seq = X => (X.lists.get(list) || []).filter(id => ids.has(id));
    const lSeq = seq(L), rSeq = seq(R), bSeq = seq(B);
    const common = s => s.filter(id => lSeq.includes(id) && rSeq.includes(id) && bSeq.includes(id));
    const rFirst = known && !same(common(rSeq), common(bSeq)) && same(common(lSeq), common(bSeq));
    const [first, second] = rFirst ? [rSeq, lSeq] : [lSeq, rSeq];
    const out = [...first];
    const anchors = new Map(); // source list -> its ids that are in the same order in first
    for (const id of [...second, ...ids]) {
      if (out.includes(id)) continue;
      const src = second.includes(id) ? second : kept.get(id).from.lists.get(list) || [];
      if (!anchors.has(src)) anchors.set(src, new Set(commonOrder(first.filter(x => src.includes(x)), src.filter(x => first.includes(x)))));
      const ok = anchors.get(src);
      let at = src.indexOf(id) === 0 ? 0 : out.length;
      for (let j = src.indexOf(id) - 1; j >= 0; j--) {
        const q = out.indexOf(src[j]);
        if (q >= 0 && (ok.has(src[j]) || !first.includes(src[j]))) { at = q + 1; break; }
      }
      out.splice(at, 0, id);
    }
    order.set(list, out);
  }

  const build = list => (order.get(list) || []).map(id => {
    const k = kept.get(id);
    const f = k.fields;
    if (k.kind === 'folder') return { id, type: 'folder', name: f.name, collapsed: !!f.collapsed, children: build(`folder:${id}`) };
    if (k.kind === 'split') return { id, type: 'split', children: build(`split:${id}`) };
    return { id, type: 'tab', url: f.url, title: k.title, customTitle: f.customTitle || '', ...(f.pollAdded ? { pollAdded: f.pollAdded } : {}) };
  });

  const ls = local.settings || {}, rs = remote.settings || {}, bs = base?.settings || {};
  const settings = {};
  for (const key of new Set([...Object.keys(ls), ...Object.keys(rs)])) {
    const useR = !(key in ls) || (known && key in rs && same(ls[key], bs[key]));
    settings[key] = structuredClone(useR ? rs[key] : ls[key]);
  }

  return {
    layout: {
      rev: local.rev,
      spaces: (order.get('spaces') || []).map(id => {
        const f = kept.get(id).fields;
        return { id, name: f.name, icon: f.icon, color: f.color, pinned: build(`space:${id}`) };
      }),
      favorites: build('fav').filter(n => n.type === 'tab'),
      settings,
    },
    removed,
  };
}

// Compares layouts by what they hold: not their revision, base or page
// titles, and not the order keys happen to be in.
export function contentKey(v) {
  if (Array.isArray(v)) return `[${v.map(contentKey).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).filter(k => k !== 'rev' && k !== 'base' && k !== 'title' && v[k] !== undefined).sort()
      .map(k => `${JSON.stringify(k)}:${contentKey(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}
