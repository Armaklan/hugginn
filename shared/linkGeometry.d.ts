export interface LinkPoint {
  x: number;
  y: number;
}

export interface LinkBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface LinkEndpointDescriptor {
  bounds: LinkBounds;
  ellipse: boolean;
}

export type LinkEndpointResolver = (id: string) => LinkEndpointDescriptor | null;

export interface LinkArrow {
  tip: LinkPoint;
  points: [number, number][];
}

export interface LinkGeometry {
  start: LinkPoint;
  end: LinkPoint;
  control: LinkPoint;
  /** Tracé SVG « M … Q … … », tronqué sous les flèches éventuelles. */
  path: string;
  labelPoint: LinkPoint;
  fromArrow: LinkArrow | null;
  toArrow: LinkArrow | null;
  bounds: LinkBounds;
  color: string;
  strokeWidth: number;
  dashed: boolean;
  label: string;
  fontSize: number;
}

export const LINK_DEFAULT_COLOR: string;
export const LINK_DEFAULT_STROKE_WIDTH: number;
export const LINK_DEFAULT_CURVE: number;
export const LINK_DEFAULT_FONT_SIZE: number;
export const LINK_MAX_CURVE: number;

export function isEllipseElement(element: { type?: string; data?: { shape?: string } } | null | undefined): boolean;
export function getAnchorPoint(bounds: LinkBounds, ellipse: boolean, dx: number, dy: number): LinkPoint;
export function computeLinkGeometry(
  link: { data?: { [key: string]: any } } | null | undefined,
  resolveEndpoint: LinkEndpointResolver,
): LinkGeometry | null;
export function collectAttachedLinkIds(
  elements: Array<{ id: string; type?: string; data?: { [key: string]: any } }>,
  ids: string[],
): string[];
