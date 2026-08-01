import {
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Folder,
  History,
  Info,
  List,
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";

export type IconName =
  | "pause"
  | "close"
  | "play"
  | "retry"
  | "folder"
  | "trash"
  | "copy"
  | "info"
  | "chevron-down"
  | "chevron-right"
  | "plus"
  | "download"
  | "list"
  | "history"
  | "settings"
  | "window-minimize"
  | "window-maximize"
  | "window-restore"
  | "window-close";

interface IconProps {
  name: IconName;
  size?: number;
}

const icons: Record<IconName, LucideIcon> = {
  pause: Pause,
  close: X,
  play: Play,
  retry: RotateCcw,
  folder: Folder,
  trash: Trash2,
  copy: Copy,
  info: Info,
  "chevron-down": ChevronDown,
  "chevron-right": ChevronRight,
  plus: Plus,
  download: Download,
  list: List,
  history: History,
  settings: Settings2,
  "window-minimize": Minus,
  "window-maximize": Maximize2,
  "window-restore": Minimize2,
  "window-close": X,
};

export default function Icon({ name, size = 16 }: IconProps) {
  const Glyph = icons[name];

  return <Glyph aria-hidden="true" size={size} strokeWidth={1.8} />;
}
