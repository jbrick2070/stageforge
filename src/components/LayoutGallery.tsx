import { memo, useRef, useState } from 'react';
import { easyPhoneReady, easyPlatforms, easySlotPoints, easyTotals, slotOccupiedLetter, type EasyRecipe } from '../data/easyBuild';
import { FAVOURITE_LAYOUT_IDS, LAYOUT_LIBRARY } from '../data/layoutLibrary';
import './LayoutGallery.css';

interface GalleryPosition { query: string; category: string; page: number }

interface LayoutGalleryProps {
  position: GalleryPosition;
  onPosition: (next: GalleryPosition) => void;
  onPick: (recipe: EasyRecipe) => void;
  onBack: () => void;
  phone: boolean;
}

const categories = [...new Set(LAYOUT_LIBRARY.map((item) => item.category))];
const FAVOURITE_SET = new Set<string>(FAVOURITE_LAYOUT_IDS);
const BY_ID = new Map(LAYOUT_LIBRARY.map((item) => [item.id, item]));
const DEFAULT_ORDER = [
  ...FAVOURITE_LAYOUT_IDS.flatMap((id) => {
    const item = BY_ID.get(id);
    return item ? [item] : [];
  }),
  ...LAYOUT_LIBRARY.filter((item) => !FAVOURITE_SET.has(item.id)),
];
const pageSize = 6;
const colors: Record<string, string> = {
  b: '#65e9ce', w: '#a8baff', l: '#fd98c4', s: '#ffffff',
  f: '#fd98c4', k: '#f7bd75', h: '#d3dbe8', p: '#65e9ce',
};

// Use the same world coordinates as the placement editor. Positive Z faces the audience.
const Plan = memo(function Plan({ recipe }: { recipe: EasyRecipe }) {
  const decks = easyPlatforms(recipe);
  const points = easySlotPoints(recipe);
  const xs = decks.flatMap((p) => [p.x - p.width / 2, p.x + p.width / 2]);
  const zs = decks.flatMap((p) => [p.z - p.depth / 2, p.z + p.depth / 2]);
  for (const { x, z } of points) {
    xs.push(x);
    zs.push(z);
  }
  for (const [, kind, x, z, size] of recipe.pieces ?? []) {
    if (!['s', 't', 'a', 'm'].includes(kind)) continue;
    const extent = (kind === 'a' ? 3.5 : 0.5) * size;
    xs.push((x - extent) / 100, (x + extent) / 100);
    zs.push(z / 100);
  }
  const left = Math.min(...xs);
  const top = Math.min(...zs);
  const width = Math.max(...xs) - left;
  const depth = Math.max(...zs) - top;
  const r = Math.max(width, depth) * 0.019;
  const pad = 3 * r;
  return (
    <svg aria-hidden="true" className="layout-plan" viewBox={`${left - pad} ${top - pad} ${width + 2 * pad} ${depth + 2 * pad}`}>
      {decks.map((p, i) => (
        <rect key={p.id} x={p.x - p.width / 2} y={p.z - p.depth / 2} width={p.width} height={p.depth}
          fill={p.height > decks[0].height ? '#506d86' : i ? '#30485a' : '#202f3c'} stroke="#7b96a9" strokeWidth={r * 0.3} />
      ))}
      {recipe.pieces?.map(([id, kind, x, z, size]) => {
        if (!['s', 't', 'a', 'm'].includes(kind)) return null;
        const radius = Math.max(1.3 * r, size / 200);
        return kind === 'a' ? (
          <path key={id} d={`M${x/100 - 3.5*size/100} ${z/100} h${7*size/100}`} stroke="#f0a66a" strokeWidth={r} />
        ) : <circle key={id} cx={x/100} cy={z/100} r={radius} fill="#f0a66a" />;
      })}
      {recipe.rows.map((_, row) => {
        const slots = points.filter(({ ref }) => ref.kind === 'row' && ref.row === row);
        const path = slots.map(({ x, z }) => `${x} ${z}`).join(' L');
        return <path key={row} d={`M${path}${recipe.truss === 'ring' ? ' Z' : ''}`} stroke="#7590a1" strokeWidth={r * 0.52} fill="none" />;
      })}
      {points.map(({ x, z, ref }, i) => {
        const part = slotOccupiedLetter(recipe, ref);
        if (!part) return null;
        return ref.kind === 'floor'
          ? <rect key={i} x={x - r} y={z - r} width={2 * r} height={2 * r} fill={colors[part]} />
          : <circle key={i} cx={x} cy={z} r={r} fill={colors[part]} />;
      })}
    </svg>
  );
});

export default function LayoutGallery({ onPick, onBack, phone, position, onPosition }: LayoutGalleryProps) {
  const [query, setQuery] = useState(position.query);
  const [category, setCategory] = useState(position.category);
  const [page, setPage] = useState(position.page);
  const [brokenPictures, setBrokenPictures] = useState<ReadonlySet<string>>(() => new Set());
  const firstCard = useRef<HTMLButtonElement>(null);
  const changePage = (next: number) => {
    setPage(next);
    requestAnimationFrame(() => firstCard.current?.focus());
  };
  const trimmed = query.trim().toLowerCase();
  const terms = trimmed ? trimmed.split(/\s+/) : [];
  const source = !trimmed && !category ? DEFAULT_ORDER : LAYOUT_LIBRARY;
  const matches = source.filter(({ title, category: group, description, recipe }) => {
    if (category && category !== group) return false;
    if (!terms.length) return true;
    const text = [title, group, description, recipe.room, recipe.stage, recipe.truss,
      recipe.truss === 'v' ? 'chevron' : recipe.truss === 'ring' ? 'circle' : 'bar',
      recipe.sides ? 'side screens' : '', `${recipe.widthM}m`].join(' ').toLowerCase();
    return terms.every((term) => term === 'phone' ? easyPhoneReady(recipe) : text.includes(term));
  });
  const start = page * pageSize;
  const visible = matches.slice(start, start + pageSize);
  return (
    <section className="layout-gallery" data-testid="layout-gallery" aria-label="Stage layout library">
      <div className="layout-toolbar">
        <button type="button" className="easy-btn" onClick={() => { onPosition({ query, category, page }); onBack(); }} data-testid="layout-back">‹ Back to starters</button>
        <span role="status" data-testid="layout-count">
          {matches.length ? `${start + 1}–${start + visible.length} of ${matches.length}` : '0 layouts'}
        </span>
      </div>
      <div className="layout-filters">
        <input type="search" aria-label="Search layouts" placeholder="Search layouts or rooms" data-testid="layout-search"
          value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} />
        <select aria-label="Layout category" data-testid="layout-category" value={category}
          onChange={(e) => { setCategory(e.target.value); setPage(0); }}>
          <option value="">All categories</option>
          {categories.map((group) => <option key={group} value={group}>{group}</option>)}
        </select>
      </div>
      {matches.length === 0 && (
        <div className="layout-toolbar">
          <span>{phone && trimmed === 'phone' ? 'No matching layouts. Choose Back to starters, then Start empty.' : 'No matching layouts'}</span>
          <button type="button" className="easy-btn" onClick={() => { setQuery(''); setCategory(''); setPage(0); }}>
            Clear filters
          </button>
        </div>
      )}
      <div className="layout-results">
        {visible.map(({ id, title, description, recipe }, index) => {
          const { lights } = easyTotals(recipe);
          return (
            <button type="button" key={id} data-testid={`layout-pick-${id}`} className="layout-choice"
              ref={index === 0 ? firstCard : undefined} onClick={() => { onPosition({ query, category, page }); onPick(recipe); }}>
              {FAVOURITE_SET.has(id) && !brokenPictures.has(id) ? (
                <img
                  className="layout-picture"
                  src={`${import.meta.env.BASE_URL}kits/layout-${id}.webp`}
                  alt=""
                  width={480}
                  height={270}
                  loading="lazy"
                  decoding="async"
                  onError={() => setBrokenPictures((prev) => {
                    if (prev.has(id)) return prev;
                    const next = new Set(prev);
                    next.add(id);
                    return next;
                  })}
                />
              ) : (
                <Plan recipe={recipe} />
              )}
              <span className="layout-copy">
                <strong>{title}</strong>
                <span>{description}</span>
                <span className="layout-meta">{recipe.room} · {recipe.widthM} m · {lights} {lights === 1 ? 'light' : 'lights'}</span>
                {phone && <span>{easyPhoneReady(recipe) ? 'Runs well on phones' : 'Best on a computer'}</span>}
              </span>
            </button>
          );
        })}
      </div>
      {matches.length > pageSize && (
        <div className="layout-toolbar">
          <button type="button" className="easy-btn" data-testid="layout-prev" disabled={!page}
            onClick={() => changePage(page - 1)}>Previous</button>
          <span>Page {page + 1} of {Math.ceil(matches.length / pageSize)}</span>
          <button type="button" className="easy-btn" data-testid="layout-next" disabled={start + pageSize >= matches.length}
            onClick={() => changePage(page + 1)}>Next</button>
        </div>
      )}
      {typeof window !== 'undefined' && window.location.protocol === 'https:' && (
        <details className="layout-sources">
          <summary>More stage plans and MVR files</summary>
          <p>Visit the original libraries for rig files and design references. Check each creator’s terms before sharing a file or including it in a project.</p>
          <ul>
            <li><a href="https://www.gdtf.eu/mvr/examples/" target="_blank" rel="noopener noreferrer">GDTF Hub</a> · sample concert rigs</li>
            <li><a href="https://www.mvr-lib.com/" target="_blank" rel="noopener noreferrer">MVR-Lib</a> · community stages</li>
            <li><a href="https://voidstudio.live/progetti" target="_blank" rel="noopener noreferrer">VOID Studio</a> · club to stadium designs</li>
            <li><a href="https://github.com/JMLutra/MVR-Stash" target="_blank" rel="noopener noreferrer">MVR-Stash</a> · festival and floor packages</li>
            <li><a href="https://www.livedesignonline.com/news/check-out-live-design-light-plot-library" target="_blank" rel="noopener noreferrer">Live Design</a> · lighting plots for inspiration</li>
          </ul>
        </details>
      )}
    </section>
  );
}
