import { PanelLeftCloseIcon, SearchIcon } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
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
import { placeDevice } from '@/features/canvas/controller';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';
import { Tooltip } from '@/ui/tooltip';
import { useCarry } from './carry';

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

/**
 * A model in the strip. Clicking it, or Enter or Space on it, adds the device in the middle of the
 * canvas view; carrying it with the pointer puts it where it is let go.
 */
function DeviceTile({ entry: { model, summary } }: { entry: Entry }) {
  const carry = useCarry(model);
  const add = () => placeDevice(model.id as DeviceModelId);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    add();
  };
  return (
    <li
      tabIndex={0}
      title={`${model.name} · ${summary}. Click to add it, or drag it onto the canvas.`}
      onClick={add}
      onKeyDown={onKeyDown}
      {...carry.handlers}
      className="flex w-full cursor-grab touch-pan-y flex-col items-center gap-1 rounded-lg border border-transparent px-1 pt-1.5 pb-1.5 transition-colors outline-none select-none hover:border-line hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent/40"
    >
      <span className="flex size-10 items-center justify-center">
        <DeviceSprite name={model.icon} loading="lazy" className="size-10" />
      </span>
      <span className="line-clamp-2 w-full text-center text-[11px] leading-[13px] break-words text-fg-1">
        {model.name}
      </span>
      {carry.overlay}
    </li>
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
      className="w-36 shrink-0 overflow-y-auto overscroll-contain border-r border-line py-1"
    >
      {GROUPS.map((group, index) => (
        <div key={group.label} role="group" aria-labelledby={`${id}-${index}`}>
          <div
            id={`${id}-${index}`}
            role="presentation"
            className="px-3 pt-1 pb-0.5 text-[10px] font-semibold tracking-wide text-fg-3 uppercase"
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
              className="mx-1 flex h-6.5 cursor-default items-center gap-2 rounded-md border border-transparent px-1.5 text-xs text-fg-1 outline-none select-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent/40 aria-selected:border-accent/20 aria-selected:bg-accent/12 aria-selected:font-medium aria-selected:text-accent-text"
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

type DeviceStripProps = { inert?: boolean; onCollapse: () => void; collapseShortcut: string };

/**
 * The collapsible left device palette: header with collapse control, catalog search, category
 * listbox on the left, and a responsive multi-column grid of device tiles on the right.
 */
export function DeviceStrip({ inert, onCollapse, collapseShortcut }: DeviceStripProps) {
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
      className="flex min-h-0 flex-1 flex-col bg-surface-1"
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="text-xs font-semibold text-fg-1">Devices</span>
        <Tooltip label="Hide device palette" shortcut={collapseShortcut}>
          <Button
            variant="ghost"
            size="icon-sm"
            className="ml-auto shrink-0"
            aria-label="Hide device palette"
            onClick={onCollapse}
          >
            <PanelLeftCloseIcon />
          </Button>
        </Tooltip>
      </div>
      <div className="shrink-0 border-b border-line px-2 py-2">
        <div className="relative">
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
      </div>
      <div className="flex min-h-0 flex-1">
        <CategoryList
          value={searching ? null : category}
          onChange={(next) => {
            setCategory(next);
            setQuery('');
          }}
        />
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain">
          <h2 className="shrink-0 px-2.5 pt-2 pb-1 text-[10px] font-semibold tracking-wide text-fg-3 uppercase">
            {title}
          </h2>
          {searching && results.length === 0 ? (
            <p className="px-2.5 pt-1 text-xs text-fg-3">
              <span className="font-medium text-fg-2">No matching devices</span>. Try a device
              name, a category or a port type such as “serial”.
            </p>
          ) : (
            <ul
              aria-label={title}
              className="grid grid-cols-[repeat(auto-fill,minmax(68px,1fr))] content-start gap-1 px-1.5 pb-2"
            >
              {shown.map((entry) => (
                <DeviceTile key={entry.model.id} entry={entry} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </aside>
  );
}
