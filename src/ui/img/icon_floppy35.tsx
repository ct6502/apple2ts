import type { CSSProperties } from "react"

// A 3.5" microfloppy drawn "inverse": one solid body path with the metal shutter
// and the label window knocked out (even-odd fill). Font Awesome's solid floppy
// reads as a 5.25" disk, so this keeps the 3.5" shape (square body, clipped
// bottom-right corner, top-edge shutter) without copying that glyph. The SVG box
// matches an `size="lg"` FontAwesome icon so the tab is not shorter than its
// neighbours, and the body runs almost the full height of that box so its bottom
// edge lines up with the icons on either side. It sits one pixel lower than the
// box so the body bottom matches the neighbouring Font Awesome tabs exactly.
//
// The same glyph is reused as the card badge of an Apple2GTS item, where a
// smaller box (`1.25em`, the size of a Font Awesome `lg` icon) is passed in.
export const Floppy35Icon = ({ style }: { style?: CSSProperties }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 32 32"
    style={{ width: "1.81em", height: "1.81em", ...style }}
    fill="currentColor"
    stroke="none"
    aria-hidden="true"
    role="img">
    <path
      fillRule="evenodd"
      d="M8 2.2h16.6a3.6 3.6 0 0 1 3.6 3.6v17.4l-4.2 4.2H8a3.6 3.6 0 0 1-3.6-3.6V5.8a3.6 3.6 0 0 1 3.6-3.6ZM18 4h6.6a.9.9 0 0 1 .9.9v2.2a.9.9 0 0 1-.9.9H18a.9.9 0 0 1-.9-.9V4.9a.9.9 0 0 1 .9-.9ZM9.4 20.2h14.2a1 1 0 0 1 1 1v4.2a1 1 0 0 1-1 1H9.4a1 1 0 0 1-1-1v-4.2a1 1 0 0 1 1-1Z"
    />
  </svg>
)

export const floppy35 = <Floppy35Icon style={{ transform: "translateY(1px)" }} />

