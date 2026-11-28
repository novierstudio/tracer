import {
  CableIcon,
  MonitorIcon,
  PaletteIcon,
  PencilIcon,
  PowerIcon,
  ShapesIcon,
  TypeIcon,
} from 'lucide-react';
import type { Command } from '@/features/command/registry';
import { openDeviceConsole } from '@/features/inspector/windows';
import { ANNOTATION_COLORS, SHAPES, TEXT_SIZES, type Annotation } from '@/model';
import { editorStore } from '@/model/store';
import { annotationText, COLOR_LABELS, TEXT_SIZE_LABELS } from './annotations';
import { CABLE_LABELS } from './cables';
import { cableTool } from './cableTool';
import { editText } from './edit';

const selection = () => editorStore.getState().selection;
const topology = () => editorStore.getState().topology;
const only = <T>(ids: readonly T[]): T | undefined => (ids.length === 1 ? ids[0] : undefined);

const selectedDevice = () => {
  const id = only(selection().devices);
  return id === undefined ? undefined : topology().devices[id];
};

const selectedLink = () => {
  const id = only(selection().links);
  return id === undefined ? undefined : topology().links[id];
};

const selectedAnnotations = () =>
  selection().annotations.flatMap((id) => topology().annotations[id] ?? []);

/** Restyles every selected annotation `change` applies to, as one undo step. */
function restyle(change: (annotation: Annotation) => Annotation | undefined) {
  const editor = editorStore.getState();
  editor.beginGesture();
  for (const annotation of selectedAnnotations()) {
    const next = change(annotation);
    if (next) editor.updateAnnotation(next);
  }
  editor.endGesture();
}

/**
 * What the old right-click menus offered for the selection and the other surfaces lack: a device's
 * console and power, a link's cable, and an annotation's text, colour, size and shape.
 */
export const selectionCommands: readonly Command[] = [
  {
    id: 'device.openConsole',
    title: 'Open CLI or Desktop',
    group: 'Edit',
    keywords: ['console', 'terminal', 'command prompt', 'configure', 'device'],
    icon: MonitorIcon,
    enabled: () => selectedDevice() !== undefined,
    run: () => {
      const device = selectedDevice();
      if (device) openDeviceConsole(device.id);
    },
  },
  {
    id: 'device.power',
    title: 'Turn device on or off',
    group: 'Edit',
    keywords: ['power', 'switch on', 'switch off', 'shut down', 'boot'],
    icon: PowerIcon,
    enabled: () => selectedDevice() !== undefined,
    run: () => {
      const device = selectedDevice();
      if (device) {
        editorStore.getState().setPowered({ device: device.id, powered: !device.powered });
      }
    },
  },
  ...(['straight', 'crossover'] as const).map((cable): Command => ({
    id: `link.${cable}`,
    title: `Change cable to ${CABLE_LABELS[cable].toLowerCase()}`,
    group: 'Edit',
    keywords: ['link', 'cable', 'copper', 'wire'],
    icon: CableIcon,
    enabled: () => {
      const link = selectedLink();
      return link !== undefined && link.cable !== 'serial' && link.cable !== cable;
    },
    run: () => {
      const link = selectedLink();
      if (!link) return;
      const result = editorStore.getState().setLinkCable({ link: link.id, cable });
      if (!result.ok) cableTool.getState().notify('That cable does not fit these ports.');
    },
  })),
  {
    id: 'annotation.editText',
    title: 'Edit annotation text',
    group: 'Edit',
    keywords: ['note', 'label', 'rename area', 'words'],
    icon: PencilIcon,
    enabled: () => {
      const [annotation, ...rest] = selectedAnnotations();
      return (
        annotation !== undefined && rest.length === 0 && annotationText(annotation) !== undefined
      );
    },
    run: () => {
      const id = only(selection().annotations);
      if (id) editText(id);
    },
  },
  ...ANNOTATION_COLORS.map((color): Command => ({
    id: `annotation.color.${color}`,
    title: `Colour annotation ${COLOR_LABELS[color].toLowerCase()}`,
    group: 'Edit',
    keywords: ['color', 'note', 'area', 'shape', 'text'],
    icon: PaletteIcon,
    enabled: () => selectedAnnotations().some((annotation) => annotation.color !== color),
    run: () => restyle((annotation) => ({ ...annotation, color })),
  })),
  ...TEXT_SIZES.map((textSize): Command => ({
    id: `annotation.textSize.${textSize}`,
    title: `Text size ${TEXT_SIZE_LABELS[textSize].toLowerCase()}`,
    group: 'Edit',
    keywords: ['font', 'annotation', 'label', 'heading'],
    icon: TypeIcon,
    enabled: () =>
      selectedAnnotations().some(
        (annotation) => annotation.kind === 'text' && annotation.textSize !== textSize,
      ),
    run: () =>
      restyle((annotation) =>
        annotation.kind === 'text' ? { ...annotation, textSize } : undefined,
      ),
  })),
  ...SHAPES.map((shape): Command => ({
    id: `annotation.shape.${shape}`,
    title: `Change shape to ${shape}`,
    group: 'Edit',
    keywords: ['annotation', 'outline', 'rectangle', 'ellipse', 'circle'],
    icon: ShapesIcon,
    enabled: () =>
      selectedAnnotations().some(
        (annotation) => annotation.kind === 'shape' && annotation.shape !== shape,
      ),
    run: () =>
      restyle((annotation) => (annotation.kind === 'shape' ? { ...annotation, shape } : undefined)),
  })),
];
