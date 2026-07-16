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
  | "settings";

interface IconProps {
  name: IconName;
  size?: number;
}

const paths: Record<IconName, React.ReactNode> = {
  pause: <><path d="M6 4v16M18 4v16" /></>,
  close: <><path d="m5 5 14 14M19 5 5 19" /></>,
  play: <path d="m8 5 11 7-11 7Z" />,
  retry: <><path d="M20 11a8 8 0 1 0-2.35 5.65" /><path d="M20 5v6h-6" /></>,
  folder: <path d="M3 7h7l2 2h9v10H3Z" />,
  trash: <><path d="M4 7h16M9 3h6l1 4H8ZM7 7l1 14h8l1-14" /></>,
  copy: <><rect x="8" y="8" width="11" height="11" rx="1" /><path d="M16 8V5H5v11h3" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7h.01" /></>,
  "chevron-down": <path d="m6 9 6 6 6-6" />,
  "chevron-right": <path d="m9 6 6 6-6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19 13.5v-3l-2-.7a7 7 0 0 0-.7-1.7l.9-1.9-2.1-2.1-1.9.9a7 7 0 0 0-1.7-.7L10.5 2h-3l-.7 2a7 7 0 0 0-1.7.7l-1.9-.9-2.1 2.1.9 1.9a7 7 0 0 0-.7 1.7l-2 .7v3l2 .7a7 7 0 0 0 .7 1.7l-.9 1.9 2.1 2.1 1.9-.9a7 7 0 0 0 1.7.7l.7 2h3l.7-2a7 7 0 0 0 1.7-.7l1.9.9 2.1-2.1-.9-1.9a7 7 0 0 0 .7-1.7Z" transform="translate(2.25 0) scale(.8)" /></>,
};

export default function Icon({ name, size = 16 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[name]}
    </svg>
  );
}
