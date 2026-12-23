/** 16px stroke icons, inlined so the app needs no icon dependency. */
const PATHS = {
  terminal: 'M2.5 3.5h11v9h-11z M5 6.5l2 1.5-2 1.5 M8.5 9.5h2.5',
  eye: 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  play: 'M5 3.5v9l7-4.5z',
  clock: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z M8 4.8V8l2.2 1.6',
  camera: 'M2.5 5h2.7l1-1.5h3.6l1 1.5h2.7v7.5h-11z M8 10.7a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z',
  download: 'M8 2.5v7 M5 7l3 3 3-3 M3 12.5h10',
  server: 'M2.5 3h11v4h-11z M2.5 9h11v4h-11z M5 5h.01 M5 11h.01',
  phone: 'M5 2h6v12H5z M7.3 12h1.4',
  layers: 'M8 2.5l6 3-6 3-6-3z M2 8.3l6 3 6-3 M2 11l6 3 6-3',
  spark: 'M8 2v3.5 M8 10.5V14 M2 8h3.5 M10.5 8H14 M4 4l2 2 M10 10l2 2 M12 4l-2 2 M6 10l-2 2',
  rocket: 'M9.5 3.5c1.5-1 3-1 4-1 0 1 0 2.5-1 4L8 11 5 8z M5 8H2.5l2-2.5H7 M8 11v2.5l2.5-2V9 M3 13l1.5-1.5',
  image: 'M2.5 3h11v10h-11z M2.5 11l3.5-3.5 2.5 2.5 2-2 3 3 M10.5 6h.01',
  box: 'M8 2l5.5 3v6L8 14l-5.5-3V5z M2.5 5L8 8l5.5-3 M8 8v6',
  bone: 'M8 5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z M8 5v5 M4.5 7h7 M8 10l-2.5 4 M8 10l2.5 4',
  grid: 'M2.5 2.5h4v4h-4z M9.5 2.5h4v4h-4z M2.5 9.5h4v4h-4z M9.5 9.5h4v4h-4z',
  archive: 'M2 3h12v3H2z M3 6v7h10V6 M6.5 8.5h3',
  settings: 'M3 4.5h6 M12 4.5h1 M10.5 6a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z M3 11.5h1 M7 11.5h6 M5.5 13a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  chevron: 'M6 4l4 4-4 4',
} as const

export type IconName = keyof typeof PATHS

export default function Icon({ name }: { name: IconName }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
