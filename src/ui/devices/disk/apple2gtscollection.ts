// Curated Apple IIgs titles shown in the "Show Apple2GTS Collection" tab of the
// disk collection dialog and the retro disk menu.
//
// These are the IIgs releases, so they are self-contained definitions instead of
// a view over diskimages.ts: the IIgs edition often has its own disk image,
// cover screenshot and archive source that differ from the Apple II release.
// Add new titles in the order they should be listed (the tab can still be
// re-sorted by the user like the other tabs). These disks run at 2.8 MHz
// unless params pins a faster clock (the Generic GS/OS 6.0.1 volume needs 14.3
// MHz to come up). A title that needs the other system ROM sets romVersion:
// "01"; otherwise the loader boots it on ROM 03.

// The What is the Apple IIGS? launcher installs as one archive holding the boot
// volume plus the B..G volumes. A bay value can pin one archive member with the
// "<archive url>::<member>" syntax, so the launcher is mounted the same way it is
// on real hardware: A_Boot.po boots from S7,D1 and B..G are the S7,D2 changer,
// whose standby volumes are published as SmartPort units 3..7 (harddriveextra.ts)
// so the launcher sees volumes A..G.
const WITA2GS_ARCHIVE = "https://apple2mirror.com/iigs/ninjaforce/wita2gs_0_81.zip"
const wita2gsMember = (name: string) => `${WITA2GS_ARCHIVE}::${name}`

export const apple2gtsCollection: DiskCollectionItem[] = [
  {
    type: "apple2gts",
    title: "What is the Apple IIgs Launcher",
    lastUpdated: new Date(0),
    diskUrl: {
      s7d1: wita2gsMember("A_Boot.po"),
      s7d2: [
        wita2gsMember("B_Action Games.hdv"),
        wita2gsMember("C_Adventure and Sim Games.hdv"),
        wita2gsMember("D_Board Games and RPGs.hdv"),
        wita2gsMember("E_Sports and Unreleased Games.hdv"),
        wita2gsMember("F_Demos.hdv"),
        wita2gsMember("G_Games with Path Mods.hdv"),
      ],
    },
    imageUrl: "disks/wita2gs.png",
    detailsUrl: "https://www.ninjaforce.com/html/news.html",
    // The collection preselected an OS/ROM per title: boot it on ROM 01, the
    // revision its titles are built for. ROM 03 breaks several titles (see the
    // v0.8.0 release notes) and Wolfenstein 3D aborts after its splash there.
    params: "speed=2.8mhz",
    romVersion: "01",
    // Size of the shared archive; each bay then holds one of its members.
    fileSize: 123742840,
  },
  {
    type: "apple2gts",
    title: "Tass Time GS",
    lastUpdated: new Date(0),
    diskUrl: "https://archive.org/download/a2gs_Tass_Times_In_Tonetown_1986_Activision/Tass_Times_In_Tonetown_1986_Activision.2mg",
    imageUrl: "disks/Tass%20Time%20GS.png",
    detailsUrl: "https://www.mobygames.com/game/90/tass-times-in-tonetown/",
    // 2IMG-wrapped 800K ProDOS 3.5" image.
    params: "speed=2.8mhz",
    fileSize: 819274,
  },
  {
    type: "apple2gts",
    title: "Xmas Demo 1990",
    lastUpdated: new Date(0),
    diskUrl: {
      s7d1: "XMASDEMO_HD.zip",
    },
    imageUrl: "disks/Xmas%20Demo%201990.jpg",
    detailsUrl: "https://www.ninjaforce.com/html/special_demoscene_xmas.html",
    // 2IMG-wrapped 800K ProDOS 3.5" demo, booted directly from S7,D1.
    params: "speed=2.8mhz",
    fileSize: 819264,
  },
  {
    type: "apple2gts",
    title: "Rastan",
    lastUpdated: new Date(0),
    diskUrl: {
      s5d1: "https://archive.org/download/wozaday_Rastan/00playable.woz",
      s5d2: "https://archive.org/download/wozaday_Rastan/00playable2.woz",
    },
    imageUrl: "disks/Rastan.png",
    detailsUrl: "https://www.mobygames.com/game/1883/rastan/",
    // 800K 3.5" WOZ image (the second disk has the same size).
    params: "speed=2.8mhz",
    fileSize: 1296132,
  },
  {
    type: "apple2gts",
    title: "Print Shop IIgs",
    lastUpdated: new Date(0),
    diskUrl: "https://archive.org/download/a2gs_Print_Shop_1987_Broderbund/Print_Shop_1987_Broderbund.2mg",
    imageUrl: "disks/Print%20Shop%20IIgs.jpg",
    detailsUrl: "https://artsandculture.google.com/asset/computer-software-apple-iigs-the-print-shop-companion/rQFtoY2wrK6Edw",
    // 2IMG-wrapped 800K ProDOS 3.5" image.
    fileSize: 819264,
  },
  {
    type: "apple2gts",
    title: "Generic GS/OS 6.0.1 (Silverwand)",
    lastUpdated: new Date(0),
    diskUrl: {
      s7d1: "GGSHD1.hdv.zip",
      s7d2: "GGSHD2.hdv.zip",
    },
    imageUrl: "disks/Generic-GS-601.png",
    detailsUrl: "https://sites.google.com/view/silverwandsoftware/apple-ii-forever",
    // Silverwand Software's generic GS/OS 6.0.1 volume (2026-06-20 build) boots
    // from the two 32 MB SmartPort drives and needs the accelerated clock to
    // come up in time.
    params: "speed=14.3mhz",
    fileSize: 33553920,
  },
  {
    type: "apple2gts",
    title: "GS/OS 6.0.4 HD",
    lastUpdated: new Date(0),
    diskUrl: "GSOS604.hdv.zip",
    imageUrl: "disks/GS-OS-604.gif",
    detailsUrl: "https://www.whatisthe2gs.apple2.org.za/",
    // "What is the Apple IIGS?" 32 MB GS/OS 6.0.4 startup volume with the Finder
    // and freeware games; bundled locally and mounted as S7,D1.
    params: "speed=14.3mhz",
    fileSize: 33553920,
  },
  {
    type: "apple2gts",
    title: "DreamGrafix",
    lastUpdated: new Date(0),
    diskUrl: {
      s7d1: "SystemDisk.po.zip",
      s5d2: "https://mirrors.apple2.org.za/ftp.apple.asimov.net/images/gs/graphics/Dream_Grafix.zip",
    },
    imageUrl: "disks/Dream%20Grafx.png",
    detailsUrl: "https://www.whatisthe2gs.apple2.org.za/dream-grafix/",
    // The lite GS/OS system disk boots S7,D1 and DreamGrafix itself is the 800K
    // 2IMG on S5,D2. DreamGrafix needs ROM 01 and the accelerated clock.
    params: "speed=14.3mhz",
    romVersion: "01",
    fileSize: 819264,
  },
  {
    type: "apple2gts",
    title: "Ms Pac-Man GS",
    lastUpdated: new Date(0),
    diskUrl: {
      s5d1: "https://arqyv.net/catalog/36f5de74c3dacb54b2cf5ccf20492a45/disks/MsPacMan.2mg",
    },
    imageUrl: "https://a2gsemu-ia.pages.dev/proxy/url/https%3A%2F%2Fwhatisthe2gs.com%2Fassets%2Ftitles%2Fms-pac-man-gs%2Fcover.png",
    detailsUrl: "https://github.com/jawaidbazyar2/mspacman",
    // 2IMG-wrapped 800K ProDOS 3.5" image.
    params: "speed=14.3mhz",
    fileSize: 819264,
  },
  {
    type: "apple2gts",
    title: "Music Construction Set",
    lastUpdated: new Date(0),
    diskUrl: "https://archive.org/download/wozaday_Music_Construction_Set_IIgs/00playable.woz",
    imageUrl: "disks/Music%20Construction%20Set.png",
    detailsUrl: "https://en.wikipedia.org/wiki/Music_Construction_Set",
    // 800K 3.5" WOZ image (MCS on the IIgs).
    params: "speed=2.8mhz",
    fileSize: 1296714,
  },
  {
    type: "apple2gts",
    title: "Music Studio 2.0",
    lastUpdated: new Date(0),
    diskUrl: {
      s5d1: "https://archive.org/download/wozaday_The_Music_Studio_IIgs/00playable.woz",
      s5d2: "https://archive.org/download/wozaday_The_Music_Studio_IIgs/00playable2.woz",
    },
    imageUrl: "disks/Music%20Studio%202.0.png",
    detailsUrl: "https://erolfi.wordpress.com/a2-the-music-studio/",
    // 800K 3.5" WOZ images (the second disk differs by a few bytes).
    params: "speed=2.8mhz",
    fileSize: 1296337,
  },
  {
    type: "apple2gts",
    title: "SilkyGS (2026)",
    lastUpdated: new Date(0),
    diskUrl: {
      s7d1: "SystemDisk.po.zip",
      s7d2: "https://github.com/lscharen/silky-gs/releases/download/v0.0.2/SilkyGS.2mg",
    },
    imageUrl: "https://whatisthe2gs.com/assets/titles/silkygs-port-pack/shot1.png",
    detailsUrl: "https://whatisthe2gs.com/silkygs-port-pack/",
    // 8 MB 2IMG game collection on S7,D2, booted from the lite GS/OS system disk.
    params: "speed=14.3mhz",
    fileSize: 8388672,
  },
  {
    type: "apple2gts",
    title: "Your Tour of the Apple IIGS (1986)",
    lastUpdated: new Date(0),
    diskUrl: {
      s7d1: "Tour%20of%20the%20Apple%20IIgs.2mg.zip",
    },
    imageUrl: "disks/Tour%20of%20the%20Apple%20IIgs.png",
    detailsUrl: "https://www.whatisthe2gs.apple2.org.za/your-tour-of-the-apple-iigs.html",
    // 800K 2IMG of the guided tour, booted directly from S7,D1. This 1986
    // program is a 2.8 MHz-era title, so it stays at normal GS speed.
    params: "speed=2.8mhz",
    fileSize: 819264,
  },
  {
    type: "apple2gts",
    title: "Conquer GS (2026)",
    lastUpdated: new Date(0),
    diskUrl: {
      s7d1: "https://github.com/portwally/Conquer-GS/releases/download/v1.3/ConquerGS-1.3.po",
    },
    imageUrl: "disks/ConquerGS.png",
    detailsUrl: "https://portwally.github.io/Conquer-GS/index.html",
    // 800K ProDOS 8 strategy game, booted directly from S7,D1.
    params: "speed=14.3mhz",
    fileSize: 819200,
  },
  {
    type: "apple2gts",
    title: "Ultima VI GS Remix (2026)",
    lastUpdated: new Date(0),
    diskUrl: {
      s7d1: "SystemDisk.po.zip",
      s7d2: "ultima6.po.zip",
    },
    imageUrl: "disks/Ultima%20VI.png",
    detailsUrl: "https://ballmerpeak.org/ultima6/",
    // The game volume carries no PRODOS/SYSTEM, so boot the lite GS/OS system
    // disk from S7,D1 and keep the game in S7,D2 (open ULTIMA6 on the desktop).
    params: "speed=14.3mhz",
    fileSize: 8388608,
  },
  {
    type: "apple2gts",
    title: "GS/OS95 (2026)",
    lastUpdated: new Date(0),
    diskUrl: {
      s7d1: "GSOS95_System.hdv.zip",
    },
    imageUrl: "disks/GSOS95.png",
    detailsUrl: "https://github.com/8-Bit-Shack/gsos95",
    // v2.2.5 system HDV. Bundled compressed: the 32 MB release asset is too
    // large to download through the browser's CORS proxy.
    params: "speed=14.3mhz",
    fileSize: 33553920,
  },
  {
    type: "apple2gts",
    title: "Wolfenstein 3D IIgs (2026)",
    lastUpdated: new Date(0),
    diskUrl: {
      s7d1: "https://github.com/Webifi/iigs-wolfenstein3d/releases/download/v0.2.0/wolf-hd.hdv",
    },
    imageUrl: "disks/wolf3d.png",
    detailsUrl: "https://github.com/Webifi/iigs-wolfenstein3d",
    // 2.4 MB SmartPort HDV of the 2026 IIgs port, booted directly from S7,D1.
    // The port needs the accelerated clock. Pin the tag: v0.2.0 is a GitHub
    // prerelease, so "releases/latest/download" currently resolves to 404.
    params: "speed=14.3mhz",
    fileSize: 2527232,
  },
  {
    type: "apple2gts",
    title: "DOOM IIgs (2026)",
    lastUpdated: new Date(0),
    diskUrl: {
      s7d1: "https://github.com/Webifi/iigs-doom/releases/latest/download/doom-hd.hdv",
    },
    imageUrl: "disks/doom.png",
    detailsUrl: "https://github.com/Webifi/iigs-doom",
    // 2.5 MB SmartPort HDV of the 2026 IIgs port (v1.5), booted directly from
    // S7,D1. The port needs the accelerated clock.
    params: "speed=14.3mhz",
    fileSize: 2658304,
  },
]

export const isApple2gtsCollectionDisk = (disk: DiskCollectionItem): boolean =>
  disk.type === "apple2gts"
