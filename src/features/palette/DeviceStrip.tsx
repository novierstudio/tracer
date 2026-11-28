import { CableIcon, RouterIcon, SearchIcon, StickyNoteIcon, type LucideIcon } from 'lucide-react';
import { useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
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
import { formatShortcut } from '@/app/shell/shortcuts';
import { ANNOTATION_TOOLS, type AnnotationTool } from '@/features/canvas/annotations';
import { CableSwatch, CABLE_TOOLBAR_LABELS } from '@/features/canvas/CableSwatch';
import { CABLE_CHOICES, type CableChoice } from '@/features/canvas/cables';
import { cableTool, useCableTool } from '@/features/canvas/cableTool';
import { addAnnotationAt, canvasZoom, placeDevice, viewCentre } from '@/features/canvas/controller';
import { TILE } from '@/features/canvas/geometry';
import { cn } from '@/ui/cn';
import { Input } from '@/ui/input';
import { Tooltip } from '@/ui/tooltip';

export const PALETTE_SECTIONS = ['devices', 'connections', 'annotate'] as const;
export type PaletteSection = (typeof PALETTE_SECTIONS)[number];

/** The drop payload is the catalog model id. */
export const DEVICE_DRAG_TYPE = 'application/x-tracer-device';
/** The drop payload is the annotation tool, such as `area`. */
export const ANNOTATION_DRAG_TYPE = 'application/x-tracer-annotation';

export const SECTION_INFO: Record<PaletteSection, { label: string; icon: LucideIcon }> = {
  devices: { label: 'Devices', icon: RouterIcon },
  connections: { label: 'Connections', icon: CableIcon },
  annotate: { label: 'Annotate', icon: StickyNoteIcon },
};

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

/** The categories that hold a model, in catalog order, each shown by its first model's sprite. */
const CATEGORIES = DEVICE_CATEGORIES.flatMap((category) => {
  const first = ENTRIES.find((entry) => entry.model.category === category);
  return first ? [{ category, icon: first.model.icon }] : [];
});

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

const CABLE_HINTS: Record<CableChoice, string> = {
  auto: 'Picks the right cable for each pair of ports',
  straight: 'Copper straight-through',
  crossover: 'Copper crossover',
  fiber: 'Fiber optic',
  coaxial: 'Coaxial, to a cable modem',
  serial: 'Serial DCE/DTE',
  console: 'Console, to reach a CLI from a PC',
  phone: 'Phone line, to a DSL modem',
};

function CableTile({ cable }: { cable: CableChoice }) {
  const active = useCableTool((state) => state.step !== null && state.cable === cable);
  const label = CABLE_TOOLBAR_LABELS[cable];
  return (
    <Tile
      name={label}
      title={`${CABLE_HINTS[cable]}. Click it, then click two devices to connect them.`}
      icon={
        <span className="flex scale-[1.6] items-center">
          <CableSwatch cable={cable} />
        </span>
      }
      active={active}
      onAdd={() => cableTool.getState().chooseCable(cable)}
    />
  );
}

const ANNOTATE_ORDER: AnnotationTool[] = ['note', 'text', 'area', 'rectangle', 'ellipse'];

function AnnotationTile({ tool }: { tool: AnnotationTool }) {
  const { label, summary, icon: Icon, shortcut } = ANNOTATION_TOOLS[tool];
  return (
    <Tile
      name={label}
      title={`${summary}${shortcut ? ` · ${formatShortcut(shortcut)}` : ''}. Click to add one mid-view, or drag it to a spot.`}
      icon={<Icon className={cn('size-6', tool === 'note' ? 'text-warn' : 'text-fg-2')} />}
      drag={{ type: ANNOTATION_DRAG_TYPE, payload: tool }}
      onAdd={() => {
        const at = viewCentre();
        if (at) addAnnotationAt(tool, at);
      }}
    />
  );
}

function CategoryButton({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string;
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip label={label} side="top">
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        onClick={onClick}
        className="flex size-8 cursor-default items-center justify-center rounded-md text-fg-2 transition-colors outline-none hover:bg-surface-2 hover:text-fg-1 focus-visible:ring-2 focus-visible:ring-accent/40 aria-pressed:bg-accent/12 aria-pressed:text-accent-text aria-pressed:ring-1 aria-pressed:ring-accent/40"
      >
        {children}
      </button>
    </Tooltip>
  );
}

type DeviceStripProps = {
  section: PaletteSection;
  onSectionChange: (section: PaletteSection) => void;
  inert?: boolean;
};

/**
 * The device box along the bottom of the canvas, as Packet Tracer lays it out: category buttons on
 * the left and the chosen category's models in a row beside them, with search over the catalog.
 */
export function DeviceStrip({ section, onSectionChange, inert }: DeviceStripProps) {
  const [category, setCategory] = useState<DeviceCategory>(CATEGORIES[0]!.category);
  const [query, setQuery] = useState('');
  const searching = section === 'devices' && query.trim() !== '';
  const results = searching ? filterCatalog(query) : [];
  const title = searching
    ? 'Search results'
    : section === 'devices'
      ? CATEGORY_LABELS[category]
      : SECTION_INFO[section].label;
  const show = (next: PaletteSection, nextCategory?: DeviceCategory) => {
    if (nextCategory) setCategory(nextCategory);
    setQuery('');
    onSectionChange(next);
  };

  let items: ReactNode;
  if (searching) {
    items = results.map((entry) => <DeviceTile key={entry.model.id} entry={entry} />);
  } else if (section === 'devices') {
    items = ENTRIES.filter((entry) => entry.model.category === category).map((entry) => (
      <DeviceTile key={entry.model.id} entry={entry} />
    ));
  } else if (section === 'connections') {
    items = CABLE_CHOICES.map((cable) => <CableTile key={cable} cable={cable} />);
  } else {
    items = ANNOTATE_ORDER.map((tool) => <AnnotationTile key={tool} tool={tool} />);
  }

  return (
    <aside
      aria-label="Device palette"
      inert={inert}
      className="flex h-30 shrink-0 border-t border-line bg-surface-1"
    >
      <nav
        aria-label="Device categories"
        className="grid shrink-0 grid-cols-6 content-center gap-0.5 border-r border-line px-1.5"
      >
        {CATEGORIES.map(({ category: each, icon }) => (
          <CategoryButton
            key={each}
            label={CATEGORY_LABELS[each]}
            pressed={!searching && section === 'devices' && category === each}
            onClick={() => show('devices', each)}
          >
            <DeviceSprite name={icon} className="size-7" />
          </CategoryButton>
        ))}
        {(['connections', 'annotate'] as const).map((each) => {
          const { label, icon: Icon } = SECTION_INFO[each];
          return (
            <CategoryButton
              key={each}
              label={label}
              pressed={section === each}
              onClick={() => show(each)}
            >
              <Icon strokeWidth={1.75} className="size-[18px]" />
            </CategoryButton>
          );
        })}
      </nav>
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
              onChange={(event) => {
                setQuery(event.target.value);
                if (section !== 'devices') onSectionChange('devices');
              }}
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
            {items}
          </ul>
        )}
      </section>
    </aside>
  );
}
