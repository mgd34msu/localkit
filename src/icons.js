import {
  Activity, Archive, ArrowDownToLine, ArrowLeft, ArrowRight, AudioLines, Braces,
  BriefcaseBusiness, Check, ChevronDown, ChevronRight, Clipboard, Clock3, Code2, Copy,
  Database, Ellipsis, File, FileText, FolderArchive, Gauge, Globe, Grid2X2, House, Image,
  ImagePlus, LayoutGrid, List, LockKeyhole, Menu, Moon, Palette, PanelLeftClose, Pin,
  Plus, QrCode, Search, Settings2, Share2, ShieldCheck, Sparkles, Star, Sun, Type,
  Upload, WandSparkles, Wifi, X, Zap, Hash, ScanText, Terminal, Scissors, RotateCw,
  Maximize2, FileSearch, Network, CircleHelp, Layers3, GraduationCap,
} from 'lucide';

const icons = {
  activity: Activity, archive: Archive, download: ArrowDownToLine, back: ArrowLeft, arrow: ArrowRight,
  media: AudioLines, braces: Braces, business: BriefcaseBusiness, check: Check,
  down: ChevronDown, chevron: ChevronRight, clipboard: Clipboard, clock: Clock3, developer: Code2,
  copy: Copy, data: Database, more: Ellipsis, file: File, pdf: FileText, files: FolderArchive,
  utilities: Gauge, globe: Globe, grid: Grid2X2, home: House, images: Image, imageplus: ImagePlus,
  layout: LayoutGrid, list: List, lock: LockKeyhole, menu: Menu, moon: Moon, design: Palette,
  sidebar: PanelLeftClose, pin: Pin, plus: Plus, qr: QrCode, search: Search, settings: Settings2,
  social: Share2, security: ShieldCheck, sparkles: Sparkles, star: Star, sun: Sun, text: Type,
  upload: Upload, wand: WandSparkles, wifi: Wifi, close: X, zap: Zap, hash: Hash,
  scan: ScanText, terminal: Terminal, scissors: Scissors, rotate: RotateCw, resize: Maximize2,
  inspect: FileSearch, network: Network, help: CircleHelp, layers: Layers3, career: GraduationCap,
};
export function icon(name, size = 20) {
  const elements = icons[name] || File;
  const children = elements.map(([tag, values]) => `<${tag} ${Object.entries(values).map(([key, val]) => `${key}="${val}"`).join(' ')}></${tag}>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${children}</svg>`;
}
