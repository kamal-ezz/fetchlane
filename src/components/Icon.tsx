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

const icons = import.meta.glob<string>("../assets/icons/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});

export default function Icon({ name, size = 16 }: IconProps) {
  const source = icons[`../assets/icons/${name}.svg`];
  if (!source) return null;

  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        display: "inline-block",
        flex: "none",
        backgroundColor: "currentColor",
        maskImage: `url("${source}")`,
        maskPosition: "center",
        maskRepeat: "no-repeat",
        maskSize: "contain",
        WebkitMaskImage: `url("${source}")`,
        WebkitMaskPosition: "center",
        WebkitMaskRepeat: "no-repeat",
        WebkitMaskSize: "contain",
      }}
    />
  );
}
