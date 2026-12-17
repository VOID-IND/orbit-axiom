const PATHS = {
  plus: "M8 3v10M3 8h10",
  search: "M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm4-1 3 3",
  star: "m8 2 1.8 3.7 4 .6-2.9 2.8.7 4L8 11.2 4.4 13.1l.7-4L2.2 6.3l4-.6L8 2Z",
  archive: "M2.5 4h11v3h-11V4Zm1 3v6h9V7M6.5 9.5h3",
  trash: "M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.5 8.5h6l.5-8.5M7 7v4M9 7v4",
  folder: "M2 4.5A1.5 1.5 0 0 1 3.5 3H6l1.5 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z",
  clock: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12Zm0-9.5V8l2.5 1.5",
  template: "M2.5 2.5h11v3h-11v-3Zm0 5h4.5v6H2.5v-6Zm6.5 0h4.5v6H9v-6Z",
  grid: "M2.5 2.5h4.5v4.5H2.5V2.5Zm6.5 0h4.5v4.5H9V2.5ZM2.5 9H7v4.5H2.5V9Zm6.5 0h4.5v4.5H9V9Z",
  import: "M8 2.5v8m-3-3 3 3 3-3M3 13.5h10",
  more: "M3.5 8h.01M8 8h.01M12.5 8h.01",
  back: "M9.5 3.5 5 8l4.5 4.5",
  copy: "M5.5 5.5h7v8h-7v-8ZM3.5 10.5v-8h7",
  restore: "M3 8a5 5 0 1 0 1.6-3.7M3 2.5v3h3",
  tag: "M2.5 8.5V3h5.5l6 6-5.5 5.5-6-6Zm3-3.5h.01",
  close: "M4 4l8 8M12 4l-8 8",
  check: "m3.5 8.5 3 3 6-7",
  chevron: "m4.5 6.5 3.5 3.5 3.5-3.5",
  export: "M8 10.5v-8m-3 3 3-3 3 3M3 13.5h10",
  sidebar: "M2.5 3h11v10h-11V3Zm3.5 0v10",
  inspector: "M2.5 3h11v10h-11V3Zm7.5 0v10",
  undo: "M5.5 4 2.5 7l3 3M3 7h6.5a3.5 3.5 0 0 1 0 7H8",
  redo: "M10.5 4l3 3-3 3M13 7H6.5a3.5 3.5 0 0 0 0 7H8",
  layout: "M2.5 2.5h4v3h-4v-3Zm7 8h4v3h-4v-3Zm-7 0h4v3h-4v-3ZM4.5 5.5v5m0-2.5h7v2.5",
  diagram: "M2.5 3h4v3h-4V3Zm7 7h4v3h-4v-3Zm0-7h4v3h-4V3ZM6.5 4.5h3M11.5 6v4M4.5 6v4.5h5",
  maximize: "M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10",
  minimize: "M6 2.5V6H2.5M10 2.5V6h3.5M13.5 10H10v3.5M2.5 10H6v3.5",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}
