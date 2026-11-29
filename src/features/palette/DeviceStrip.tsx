import { SearchIcon } from 'lucide-react';
import { useId, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  CATEGORY_LABELS,
  DEVICE_CATEGORIES,
  DEVICE_GROUPS,
  DEVICE_MODELS,
  portSummary,
  type DeviceCategory,
  type DeviceModel,
  type DeviceModelId,
} from '@/devices/catalog';
import { DeviceSprite } from '@/devices/icons';
import { canvasZoom, placeDevice } from '@/features/canvas/controller';
import { TILE } from '@/features/canvas/geometry';
import { cn } from '@/ui/cn';
import { Input } from '@/ui/input';

/** The drop payload is the catalog model id. */
export const DEVICE_DRAG_TYPE = 'application/x-tracer-device';

type Entry = { model: DeviceModel; summary: string; haystack: string };

const GROUP_LABELS = new Map<DeviceCategory, string>(
  DEVICE_GROUPS.flatMap((group) => group.categories.map((category) => [category, group.label])),
);

const ENTRIES: Entry[] = DEVICE_CATEGORIES.flatMap((category) =>
  DEVICE_MODELS.filter((model) => model.category === category).map((model) => {
    const summary = portSummary(model);
    const words = [
      model.name,
      GROUP_LABELS.get(model.category),
      CATEGORY_LABELS[model.category],
      model.hostnamePrefix,
      summary,
    ];
    return { model, summary, haystack: words.join(' ').toLowerCase() };
  }),
);

/**
 * The categories that hold a model, in catalog order under their group, each shown by its first
 * model's sprite.
 */
const GROUPS = DEVICE_GROUPS.flatMap((group) => {
  const categories = group.categories.flatMap((category: DeviceCategory) => {
    const first = ENTRIES.find((entry) => entry.model.category === category);
    return first ? [{ category, icon: first.model.icon }] : [];
  });
  return categories.length > 0 ? [{ label: group.label, categories }] : [];
});
const CATEGORIES = GROUPS.flatMap((group) => group.categories);

/** Every entry matching each word of the query, in catalog order. */
export function filterCatalog(query: string): Entry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return ENTRIES.filter((entry) => words.every((word) => entry.haystack.includes(word)));
}

/** A device dragged from the strip previews at the size it lands at, lifted to 90% as on the canvas. */
const LIFTED_SPRITE = (TILE + 8) * 0.9;

function previewSprite(event: DragEvent<HTMLElement>) {
  const art = event.currentTarget.querySelector('img, svg');
  if (!(art instanceof HTMLElement || art instanceof SVGElement)) return;
  const size = Math.round(Math.min(Math.max(LIFTED_SPRITE * canvasZoom(), 24), 160));
  const ghost = art.cloneNode(true) as HTMLElement | SVGElement;
  Object.assign(ghost.style, {
    position: 'fixed',
    top: '-1000px',
    left: '-1000px',
    width: `${size}px`,
    height: `${size}px`,
  });
  document.body.append(ghost);
  event.dataTransfer.setDragImage(ghost, size / 2, size / 2);
  setTimeout(() => ghost.remove());
}

type TileProps = {
  name: string;
  title: string;
  icon: ReactNode;
  drag?: { type: string; payload: string; sprite?: boolean };
  active?: boolean;
  onAdd: () => void;
};

// Clicking, or Enter on a focused tile, adds the item in the middle of the canvas view.
function Tile({ name, title, icon, drag, active, onAdd }: TileProps) {
  const onDragStart = (event: DragEvent<HTMLLIElement>) => {
    if (!drag) return;
    event.dataTransfer.setData(drag.type, drag.payload);
    event.dataTransfer.effectAllowed = 'copy';
    if (drag.sprite) previewSprite(event);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onAdd();
  };
  return (
    <li
      draggable={drag !== undefined}
      tabIndex={0}
      title={title}
      data-active={active || undefined}
      onDragStart={onDragStart}
      onClick={onAdd}
      onKeyDown={onKeyDown}
      className={cn(
        'flex w-[76px] shrink-0 flex-col items-center gap-1 rounded-md px-1 pt-1 pb-1.5 transition-colors outline-none hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent/40 data-active:bg-accent/12 data-active:text-accent-text',
        drag ? 'cursor-grab active:cursor-grabbing' : 'cursor-default',
      )}
    >
      <span className="flex size-10 items-center justify-center">{icon}</span>
      <span className="line-clamp-2 w-full text-center text-[11px] leading-[13px] break-words text-fg-1">
        {name}
      </span>
    </li>
  );
}

function DeviceTile({ entry: { model, summary } }: { entry: Entry }) {
  return (
    <Tile
      name={model.name}
      title={`${model.name} · ${summary}. Click to add it, or drag it onto the canvas.`}
      icon={<DeviceSprite name={model.icon} loading="lazy" className="size-10" />}
      drag={{ type: DEVICE_DRAG_TYPE, payload: model.id, sprite: true }}
      onAdd={() => placeDevice(model.id as DeviceModelId)}
    />
  );
}

const STEPS: Record<string, (index: number) => number> = {
  ArrowDown: (index) => index + 1,
  ArrowUp: (index) => index - 1,
  Home: () => 0,
  End: () => CATEGORIES.length - 1,
};

/**
 * The categories as Packet Tracer lists them: sprite and name, under their group's heading. A
 * listbox with one tab stop; the arrow keys, Home and End move the choice and the focus with it.
 * While a search runs no row is chosen, and choosing one clears it.
 */
function CategoryList({
  value,
  onChange,
}: {
  value: DeviceCategory | null;
  onChange: (category: DeviceCategory) => void;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const current = value ?? CATEGORIES[0]!.category;
  const onKeyDown = (event: KeyboardEvent) => {
    const step = STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    const index = CATEGORIES.findIndex((each) => each.category === current);
    const next = CATEGORIES[Math.min(Math.max(step(index), 0), CATEGORIES.length - 1)]!.category;
    onChange(next);
    list.current?.querySelector<HTMLElement>(`[data-category="${next}"]`)?.focus();
  };
  return (
    <div
      ref={list}
      role="listbox"
      aria-label="Device categories"
      onKeyDown={onKeyDown}
      className="w-44 shrink-0 overflow-y-auto overscroll-contain border-r border-line py-1 max-sm:w-36"
    >
      {GROUPS.map((group, index) => (
        <div key={group.label} role="group" aria-labelledby={`${id}-${index}`}>
          <div
            id={`${id}-${index}`}
            role="presentation"
            className="px-3 pt-1.5 pb-0.5 text-[10px] font-semibold tracking-wide text-fg-3 uppercase"
          >
            {group.label}
          </div>
          {group.categories.map(({ category, icon }) => (
            <div
              key={category}
              role="option"
              data-category={category}
              aria-selected={category === value}
              tabIndex={category === current ? 0 : -1}
              onClick={() => onChange(category)}
              className="mx-1 flex h-7 cursor-default items-center gap-2 rounded-md px-1.5 text-xs text-fg-1 outline-none select-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent/40 aria-selected:bg-accent/12 aria-selected:font-medium aria-selected:text-accent-text"
            >
              <DeviceSprite name={icon} className="size-6 shrink-0" />
              <span className="truncate">{CATEGORY_LABELS[category]}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

type DeviceStripProps = { inert?: boolean };

/**
 * The device box along the bottom of the canvas, as Packet Tracer lays it out: category buttons on
 * the left and the chosen category's models in a row beside them, with search over the catalog.
 */
export function DeviceStrip({ inert }: DeviceStripProps) {
  const [category, setCategory] = useState<DeviceCategory>(CATEGORIES[0]!.category);
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';
  const results = searching ? filterCatalog(query) : [];
  const title = searching ? 'Search results' : CATEGORY_LABELS[category];
  const shown = searching ? results : ENTRIES.filter((entry) => entry.model.category === category);

  return (
    <aside
      aria-label="Device palette"
      inert={inert}
      className="flex h-30 shrink-0 border-t border-line bg-surface-1"
    >
      <CategoryList
        value={searching ? null : category}
        onChange={(next) => {
          setCategory(next);
          setQuery('');
        }}
      />
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-9 shrink-0 items-center gap-3 px-3">
          <h2 className="truncate text-xs font-semibold text-fg-1 max-sm:sr-only">{title}</h2>
          <div className="relative ml-auto w-48 min-w-0 max-sm:w-full">
            <SearchIcon className="pointer-events-none absolute top-1.5 left-2 size-4 text-fg-3" />
            <Input
              type="search"
              placeholder="Search devices"
              aria-label="Search devices"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-7 pl-7 text-xs"
            />
          </div>
        </header>
        {searching && results.length === 0 ? (
          <p className="px-3 pt-3 text-xs text-fg-3">
            <span className="font-medium text-fg-2">No matching devices</span>. Try a device name, a
            category or a port type such as “serial”.
          </p>
        ) : (
          <ul aria-label={title} className="flex min-h-0 flex-1 gap-0.5 overflow-x-auto px-2 pb-1">
            {shown.map((entry) => (
              <DeviceTile key={entry.model.id} entry={entry} />
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
