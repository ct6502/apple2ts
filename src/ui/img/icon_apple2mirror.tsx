// The Apple II Mirror logo is the classic rainbow Apple mark used by
// https://apple2mirror.com/ (favicon-192.png): a six-stripe apple with a green
// leaf and dark outline. Drawn as an SVG so it stays crisp in the menu and in
// the dialog header.
const APPLE_BODY_PATH = "M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09z"
const APPLE_LEAF_PATH = "M15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"

export const svgApple2MirrorLogo = (
  <svg
    className="svg-inline--fa"
    style={{
      marginTop: "0",
      marginLeft: "0",
      marginRight: "0",
      width: "22px",
      height: "22px",
      verticalAlign: "middle",
    }}
    viewBox="0 0 24 24"
    aria-label="Apple II Mirror">
    <defs>
      <clipPath id="a2m-apple-body-clip">
        <path d={APPLE_BODY_PATH} />
      </clipPath>
    </defs>
    <path d={APPLE_LEAF_PATH} fill="#35a331" stroke="#1f5d1b" strokeWidth="0.55" />
    <g clipPath="url(#a2m-apple-body-clip)">
      <rect x="0" y="5.4" width="24" height="2.75" fill="#2fae31" />
      <rect x="0" y="8.15" width="24" height="2.75" fill="#f5e500" />
      <rect x="0" y="10.9" width="24" height="2.75" fill="#f59100" />
      <rect x="0" y="13.65" width="24" height="2.75" fill="#e2231a" />
      <rect x="0" y="16.4" width="24" height="2.75" fill="#b3148f" />
      <rect x="0" y="19.15" width="24" height="2.9" fill="#0b5bd1" />
    </g>
    <path d={APPLE_BODY_PATH} fill="none" stroke="#222222" strokeWidth="0.8" strokeLinejoin="round" />
  </svg>
)
