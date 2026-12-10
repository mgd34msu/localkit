import {
  Activity, Archive, ArrowDownToLine, ArrowLeft, ArrowRight, AudioLines, Braces,
  BriefcaseBusiness, Check, ChevronDown, ChevronRight, Clipboard, Clock3, Code2, Copy,
  Database, Ellipsis, File, FileText, FolderArchive, Gauge, Globe, Grid2X2, House, Image,
  ImagePlus, LayoutGrid, List, LockKeyhole, Menu, Moon, Palette, PanelLeftClose, Pin,
  Plus, Printer, QrCode, Search, Settings2, Share2, ShieldCheck, Sparkles, Star, Sun, Type,
  Server, Upload, WandSparkles, Wifi, X, Zap, Hash, ScanText, Terminal, Scissors, RotateCw,
  Maximize2, FileSearch, Network, CircleHelp, Layers3, GraduationCap, Shuffle, Keyboard,
  CalendarDays, FolderOpen, ExternalLink,
  MousePointer2, Hand, Move, Brush, Eraser, Stamp, Bandage, PaintBucket, Blend, Pipette,
  Square, Circle, Slash, Crop, Highlighter, PenTool, Pencil, Captions, Hexagon, Frame,
  SlidersHorizontal, SlidersVertical, AudioWaveform, ChartColumn, Table, ArrowDownAZ,
  Funnel, CaseSensitive, AlignLeft, Music, Play, Pause, Undo2, Redo2, LockOpen, Eye,
  Grip, Spline, Waypoints, Sparkle, Wand2, SquareDashed, CircleDashed,
  Trash2, FlipHorizontal2, FlipVertical2, RotateCcw, ArrowUp, ArrowDown, EyeOff,
  Bold, Italic, Strikethrough, Code, Link2, ListOrdered,
  Video,
} from 'lucide';

const icons = {
  activity: Activity, archive: Archive, download: ArrowDownToLine, back: ArrowLeft, arrow: ArrowRight,
  media: AudioLines, braces: Braces, business: BriefcaseBusiness, check: Check,
  down: ChevronDown, chevron: ChevronRight, clipboard: Clipboard, clock: Clock3, developer: Code2,
  copy: Copy, data: Database, more: Ellipsis, file: File, pdf: FileText, files: FolderArchive,
  utilities: Gauge, globe: Globe, grid: Grid2X2, home: House, images: Image, imageplus: ImagePlus,
  layout: LayoutGrid, list: List, lock: LockKeyhole, menu: Menu, moon: Moon, design: Palette,
  sidebar: PanelLeftClose, pin: Pin, plus: Plus, printer: Printer, qr: QrCode, search: Search, settings: Settings2,
  social: Share2, security: ShieldCheck, sparkles: Sparkles, star: Star, sun: Sun, text: Type,
  upload: Upload, wand: WandSparkles, wifi: Wifi, close: X, zap: Zap, hash: Hash,
  scan: ScanText, terminal: Terminal, scissors: Scissors, rotate: RotateCw, resize: Maximize2,
  inspect: FileSearch, network: Network, help: CircleHelp, layers: Layers3, career: GraduationCap, homelab: Server, server: Server,
  shuffle: Shuffle, keyboard: Keyboard, calendar: CalendarDays, folder: FolderOpen, external: ExternalLink,
  cursor: MousePointer2, hand: Hand, move: Move, brush: Brush, eraser: Eraser, stamp: Stamp,
  heal: Bandage, bucket: PaintBucket, gradient: Blend, picker: Pipette, rect: Square,
  ellipse: Circle, line: Slash, crop: Crop, highlight: Highlighter, draw: PenTool,
  pen: Spline, pencil: Pencil, caption: Captions, polygon: Hexagon, transform: Frame,
  nodes: Waypoints, fx: SlidersHorizontal, eq: SlidersVertical, fades: AudioWaveform,
  chart: ChartColumn, pivot: Table, sort: ArrowDownAZ, filter: Funnel, textfx: CaseSensitive,
  background: Palette, music: Music, play: Play, pause: Pause, undo: Undo2, redo: Redo2,
  unlock: LockOpen, eye: Eye, grip: Grip, align: AlignLeft, magic: Sparkle, wand: Wand2,
  lasso: SquareDashed, selrect: SquareDashed, selellipse: CircleDashed,
  trash: Trash2, fliph: FlipHorizontal2, flipv: FlipVertical2, rotl: RotateCcw,
  uparr: ArrowUp, downarr: ArrowDown, eyeoff: EyeOff,
  bold: Bold, italic: Italic, strike: Strikethrough, code: Code, link: Link2, listordered: ListOrdered,
  video: Video, filetext: FileText, database: Database,
};
export function icon(name, size = 20) {
  const elements = icons[name] || File;
  const children = elements.map(([tag, values]) => `<${tag} ${Object.entries(values).map(([key, val]) => `${key}="${val}"`).join(' ')}></${tag}>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${children}</svg>`;
}
