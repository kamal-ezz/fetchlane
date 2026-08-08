const MIN_VISIBLE_EDGE_PX = 80;

export interface WorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function isVisibleOnAnyWorkArea(
  bounds: WorkArea,
  workAreas: readonly WorkArea[],
): boolean {
  return workAreas.some((area) => {
    const left = Math.max(bounds.x, area.x);
    const top = Math.max(bounds.y, area.y);
    const width = Math.min(bounds.x + bounds.width, area.x + area.width) - left;
    const height =
      Math.min(bounds.y + bounds.height, area.y + area.height) - top;
    return width > MIN_VISIBLE_EDGE_PX && height > MIN_VISIBLE_EDGE_PX;
  });
}
